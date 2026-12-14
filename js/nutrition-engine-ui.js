// AZM 2.0 N1 – Ernährungsengine in der BESTEHENDEN Ernährungsoberfläche (Essen-Tab). Wird nur bei NUTRITION_ENGINE_UI
// (js/n1-dev-config.js) per import() aus js/nutrition.js geladen; ohne Schalter wird dieses Modul nie geladen.
//
// Grundsätze:
//  * Die deterministische Engine (js/nutrition-engine/) entscheidet. Ihre Texte (N_TEXTS) sind verbindlich; ein KI-Text
//    erscheint höchstens als gekennzeichneter Zusatz (nur mit NUTRITION_AI_CLIENT, Transport simuliert, kein Netz).
//  * Safety zuerst: Vor jeder automatischen Berechnung fragt das Modul js/safety-gate.js (nutritionAccess). Gesperrt →
//    bestehende Safety-Anzeige (showNutritionBlock), keine Umgehung. Die Engine erhält dieselbe Entscheidung als Eingabe.
//  * Nichts wird ohne ausdrückliche Bestätigung übernommen: Tagesziele (state.nutrition.targets), Wochenplan
//    (state.mealPlan, Datenform wie js/mealplan.js), Mahlzeitentausch und Trend-Anpassung.
//  * Alle Planwerte sind Schätzungen („geschätzt“); vom Nutzer Erfasstes ist „dokumentiert“.
//  * Lebensmittel: Produktivbetrieb nur freigegebene Daten (heute keine → NO_RELEASED_FOODS). Entwürfe/simulierte Daten
//    nur im Testbetrieb (NUTRITION_TEST_FOODS), deutlich gekennzeichnet.
// Alle Anzeigetexte dieses Moduls außerhalb von N_TEXTS: ENTWURF (fachlich/sprachlich ungeprüft).
import { h, openSheet, toast } from './ui.js';
import * as S from './store.js';
import * as SG from './safety-gate.js';
import * as NR from './nutrition-rules.js';
import * as F from './nutrition.js';
import * as NE from './nutrition-engine/index.js';
import { SIM_FOODS } from './nutrition-engine/sim-foods.js';
import { assessReadiness } from './training-engine/adaptation.js';
import { NUTRITION_TEST_FOODS, NUTRITION_AI_CLIENT } from './n1-dev-config.js';
import { AZM_COACH_UI } from './n2-dev-config.js';

export const N1_BANNER = 'Ernährungsengine · intern · nicht freigegeben · Schätzung';
export const TEST_FOODS_LABEL = 'Testbetrieb · Lebensmitteldaten nicht freigegeben';
export const AI_EXTRA_LABEL = 'Zusatz (KI, simuliert) – maßgeblich ist der Engine-Text';

const DAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
const DAYS_SHORT = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
/** @type {Record<string, string>} */
const DAY_TYPE = { training: 'Trainingstag', rest: 'Ruhetag' };
/** @type {Record<string, string>} */
const SLOT_LABEL = { breakfast: 'Frühstück', lunch: 'Mittag', dinner: 'Abend', snack: 'Snack' };
/** @type {[string, string][]} */
const GOALS = [['gain', 'Muskeln aufbauen'], ['keep', 'Gewicht halten'], ['lose', 'Abnehmen']];
// Entwurf: Abrechnungsmodus (genau einer; keine Doppelzählung).
/** @type {Record<string, {label: string, text: string}>} */
const MODES = {
  PAL_INCLUDES_TRAINING: { label: 'Aktivität inkl. Training',
    text: 'Dein Training steckt im Aktivitätswert (PAL). Einzelne Trainingseinheiten werden nicht zusätzlich addiert.' },
  BASE_PAL_PLUS_TRAINING: { label: 'Grundaktivität + geplante Einheiten',
    text: 'Grundaktivität ohne Sport plus die geschätzte Energie der geplanten Einheiten aus deinem Trainingsplan. Dafür braucht es einen Trainingsplan mit festen Tagen.' },
};
/** @type {[number, string][]} */
const PAL_OPTIONS = [[1.4, 'überwiegend sitzend'], [1.6, 'leicht aktiv'], [1.8, 'aktiv'], [2.0, 'sehr aktiv'], [2.2, 'sehr aktiv mit viel Sport']];
/** @type {[number, string][]} */
const BASE_PAL_OPTIONS = [[1.4, 'sitzend'], [1.5, 'sitzend, etwas Gehen'], [1.6, 'leicht aktiv'], [1.7, 'aktiv'], [1.8, 'aktiv'], [2.0, 'körperliche Arbeit']];

// C-179: Texte für Codes der Mahlzeitenplanung/Ausschlüsse stammen zentral aus der Engine (NE.MEAL_TEXTS, NE.EXCLUSION_TEXTS).
/** @param {string} code */
const mealText = (code) => NE.mealTextOf(code) || NE.textOf(code) || `Nicht möglich (Code ${code}).`;
/** @param {string} code */
const exclText = (code) => NE.exclusionTextOf(code) || `Angabe ungeklärt (Code ${code}).`;
/** @type {[string, string][]} */
const WIZARD_DIETS = [['all', 'Ich esse alles'], ['nopork', 'Kein Schweinefleisch'], ['pesc', 'Pescetarisch'], ['veg', 'Vegetarisch'], ['vegan', 'Vegan']];
/** H_DEV (Entwurf): Ein Ernährungstag gilt für den Trend als vollständig, wenn mindestens 3 verschiedene Mahlzeiten erfasst sind. */
export const H_DEV_COMPLETE_DAY_MEALS = 3;

/** Modulzustand (flüchtig, nicht gespeichert). @type {any} */
const U = { rerender: () => {}, week: null, sel: 0, testDb: 'sim', explainAi: null, msg: null, details: false };

/** @param {{ rerender: () => void }} o */
export function init(o) { U.rerender = o && typeof o.rerender === 'function' ? o.rerender : U.rerender; }

const isObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (/** @type {any} */ v) => typeof v === 'number' && Number.isFinite(v);
const fmt = (/** @type {number} */ v, d = 0) => Number(v).toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const r0 = (/** @type {number} */ v) => Math.round(v || 0);
const st = () => /** @type {any} */ (S.state);
const nut = () => /** @type {any} */ (F.N());

/** Bestehende Kartenklassen (L2c). @param {string} code @param {...any} children */
const card = (code, ...children) => h('div', { class: 'card stack', 'data-code': code }, ...children);
/** @param {string} label @param {boolean} on @param {() => void} fn @param {Record<string, string>} [attrs] */
const chip = (label, on, fn, attrs = {}) => h('button', { class: `chip ${on ? 'sel' : ''}`, onclick: fn, ...attrs }, label);
/** Verbindlicher Engine-Text. @param {string} code @param {string|null} [text] @param {string} [cls] */
const engineText = (code, text, cls = '') => h('p', { class: `small ${cls}`.trim(), 'data-n1-text': code }, text || NE.textOf(code) || code);

// ───────────────────────── Einstellungen ─────────────────────────
/** Mahlzeitenzahlen, die auch der Ernährungsplan-Assistent kennt (js/mealplan.js MEALCOUNT). */
export const MEAL_COUNTS = Object.freeze([3, 4, 5]);
/**
 * Gespeicherte Engine-Einstellungen mit Standardwerten. Genau ein Abrechnungsmodus.
 * Eine Quelle je Angabe (keine doppelte Eingabe, keine widersprüchliche Anzeige):
 *  * Ziel: Bedarfsrechner (state.nutrition.profile.goal); nur ohne Bedarfsrechner-Profil die eigene Engine-Einstellung.
 *  * Mahlzeiten pro Tag: Ernährungsplan-Assistent (state.mealPlanAnswers.meals); sonst die Engine-Einstellung.
 *  * Größe, Gewicht, Alter, Geschlecht: Bedarfsrechner (targetsInput).
 *  * PAL/Abrechnungsmodus und Anpassung: nur hier (state.nutrition.engineSettings).
 */
export function settings() {
  const n = nut();
  const s = isObj(n.engineSettings) ? n.engineSettings : {};
  const prof = isObj(n.profile) ? n.profile : {};
  const mpa = isObj(st().mealPlanAnswers) ? st().mealPlanAnswers : {};
  const goals = GOALS.map((g) => g[0]);
  const meals = (/** @type {any} */ v) => Number.isInteger(v) && v >= 3 && v <= 6;
  return {
    mode: s.mode === 'BASE_PAL_PLUS_TRAINING' ? 'BASE_PAL_PLUS_TRAINING' : 'PAL_INCLUDES_TRAINING',
    pal: num(s.pal) ? s.pal : 1.6,
    basePal: num(s.basePal) ? s.basePal : 1.5,
    goal: goals.includes(prof.goal) ? prof.goal : goals.includes(s.goal) ? s.goal : 'keep',
    goalSource: goals.includes(prof.goal) ? 'profile' : goals.includes(s.goal) ? 'engine' : 'default',
    mealsPerDay: meals(mpa.meals) ? mpa.meals : meals(s.mealsPerDay) ? s.mealsPerDay : 4,
    adjustment: isObj(s.adjustment) && num(s.adjustment.deltaKcal) && s.adjustment.confirmed === true ? s.adjustment : null,
  };
}
/**
 * Einstellungen ändern (auch vom gemeinsamen Coach, N2). Ziel und Mahlzeitenzahl werden in ihrer gemeinsamen Quelle
 * gespeichert (Bedarfsrechner-Profil bzw. Assistenten-Antworten), damit Essen-Tab, Bedarfsrechner, Assistent und Coach
 * dieselbe Angabe zeigen. Ein geändertes Ziel macht berechnete Tagesziele des Bedarfsrechners sichtbar „veraltet“ (nichts still).
 * @param {any} patch
 */
export function setSettings(patch) {
  const { goalSource: _g, ...cur } = settings();
  const next = { ...cur, ...patch };
  const n = nut();
  if (patch.goal !== undefined && isObj(n.profile) && n.profile.goal !== patch.goal) n.profile = { ...n.profile, goal: patch.goal, goalAt: Date.now() };
  if (patch.mealsPerDay !== undefined && isObj(st().mealPlanAnswers)) st().mealPlanAnswers = { ...st().mealPlanAnswers, meals: patch.mealsPerDay };
  n.engineSettings = next;
  U.week = null; U.explainAi = null;
  S.save();
  U.rerender();
}
/** Energie-Eingabe: nie pal UND basePal zugleich. @param {any} s */
export const energyInput = (s) => (s.mode === 'BASE_PAL_PLUS_TRAINING' ? { mode: s.mode, basePal: s.basePal } : { mode: s.mode, pal: s.pal });

// ───────────────────────── Eingaben aus der App ─────────────────────────
/** Wochenzusammenfassung aus dem Plan der Trainingsengine (state.azmEngine.plan), sonst null. */
export function trainingSummary() {
  const e = st().azmEngine;
  const plan = isObj(e) && isObj(e.plan) ? e.plan : null;
  if (!plan) return null;
  // Gespeicherter Plan = buildWeekPlan-Ergebnis, Cardio ggf. unter plan.cardio (Blöcke/Slots wie buildConcurrentWeekPlan).
  const c = isObj(plan.cardio) && Array.isArray(plan.cardio.blocks) ? plan.cardio : null;
  const src = c ? { ok: plan.ok, strength: plan, cardioBlocks: c.blocks, slots: Array.isArray(c.slots) ? c.slots : [] } : plan;
  try { const sum = /** @type {any} */ (NE.trainingWeekSummary(src)); return sum.ok ? sum : null; } catch { return null; }
}

const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Bereitschaft aus dem heutigen Check-in der Trainingsengine (falls vorhanden). Darf Ziele nie erhöhen. */
export function readiness() {
  const e = st().azmEngine;
  const list = isObj(e) && Array.isArray(e.checkins) ? e.checkins.filter((/** @type {any} */ c) => isObj(c) && c.phase === 'pre' && typeof c.recordedAt === 'string' && localDate(new Date(c.recordedAt)) === localDate()) : [];
  if (!list.length) return undefined;
  const rec = list[list.length - 1];
  let n = true;
  try { n = !!SG.currentNotice(S.state); } catch { n = true; }
  try {
    return assessReadiness({ safety: { released: !n, profileConfirmed: !n, painOrWarning: n }, phase: (e.plan && e.plan.phase) || 'regular', session: { sessionId: rec.sessionId, plannedStart: rec.recordedAt }, preCheckin: rec, safetyReports: [] });
  } catch { return undefined; }
}

/** Sicherheitsangaben des Bedarfsrechners als Engine-Flags (bestätigt = confirmedAt vorhanden). */
function safetyFlags() {
  const p = nut().profile;
  if (!isObj(p) || !isObj(p.safety)) return null;
  return { ...Object.fromEntries(NR.SAFETY_FLAGS.map((k) => [k, p.safety[k]])), confirmed: num(p.safety.confirmedAt) };
}

/**
 * Entscheidung des App-Gates als Engine-Eingabe. Maßgeblich bleibt js/safety-gate.js: Nur „none“ (Prüfung aktiv, nicht
 * gesperrt) wird als gleichwertige freie Eingabe weitergegeben; „off“ bleibt „off“ (keine Entwarnung). Gesperrte Fälle
 * erreichen die Engine nicht (bestehende Safety-Anzeige).
 * @param {any} access nutritionAccess-Ergebnis
 */
const accessInput = (access) => (access.category === 'none' ? { integration: true, notice: null, tech: null, profile: { state: 'none' } } : { integration: false });

/** Vollständige Engine-Eingabe für planTargets. @param {any} s @param {any} access @param {any} [adjustment] */
export function targetsInput(s, access, adjustment = s.adjustment) {
  const p = isObj(nut().profile) ? nut().profile : {};
  const training = trainingSummary();
  const rd = readiness();
  return {
    profile: { sex: p.sex, age: p.age, height: p.height, weight: p.weight, goal: s.goal },
    safety: { flags: safetyFlags(), access: accessInput(access) },
    purpose: 'targets', energy: energyInput(s), mealsPerDay: s.mealsPerDay,
    ...(training ? { training } : {}), ...(rd ? { readiness: rd } : {}),
    ...(training && typeof training.trainingGoal === 'string' ? { trainingGoal: training.trainingGoal } : {}),
    ...(adjustment ? { adjustment: { deltaKcal: adjustment.deltaKcal, confirmed: true } } : {}),
  };
}

// ───────────────────────── Abschnitt ─────────────────────────
/** @param {'food'|'mealplan'} where */
export function section(where) {
  if (where !== 'food') return null;
  try { return foodSection(); } catch (e) {
    console.error(e);
    return card('N1_ERROR', h('p', { class: 'small warn' }, 'Die Ernährungsengine kann gerade nicht angezeigt werden. Dein Tagebuch bleibt nutzbar.'));
  }
}

function foodSection() {
  const wrap = h('div', { class: 'stack', 'data-n1': 'food', 'data-n1-test-foods': NUTRITION_TEST_FOODS ? '1' : '0' });
  const s = settings();
  wrap.append(h('div', { class: 'group-label', 'data-code': 'N1_BANNER' }, N1_BANNER));
  // Rückmeldung genau einmal anzeigen (nächstes Neuzeichnen blendet sie aus).
  if (U.msg) { wrap.append(h('p', { class: `small ${U.msg.kind === 'ok' ? 'ok' : 'warn'}`, 'data-n1-msg': U.msg.code }, U.msg.text)); U.msg = null; }
  const access = SG.nutritionAccess(S.state, 'targets');
  if (access.blocked) { wrap.append(blockedCard('N1_TARGETS', access, 'targets')); return wrap; }
  const r = /** @type {any} */ (NE.planTargets(targetsInput(s, access)));
  // Beta-Wunsch Hussein (14.12.): kurz statt Liste – heutiges Ziel und nur dann eine Frage, wenn es etwas zu bestätigen gibt.
  // Alle Einstellungen, Wochenübersicht, Mahlzeitenplan und Verlauf unter „Details anzeigen“.
  if (!U.details) {
    wrap.append(summaryCard(r, s));
    return wrap;
  }
  wrap.append(targetsCard(r, s, access));
  wrap.append(mealCard(r, s));
  wrap.append(trendCard(r, s));
  wrap.append(detailsButton());
  return wrap;
}
const detailsButton = () => h('button', { class: 'btn ghost block small', 'data-action': 'n1-details', 'data-open': U.details ? '1' : '0', onclick: () => { U.details = !U.details; U.rerender(); } },
  U.details ? 'Weniger anzeigen' : 'Details anzeigen');
/** Kurzansicht: heutiges Engine-Ziel; Übernahme- bzw. Anpassungsvorschlag nur, wenn es einen gibt. @param {any} r @param {any} s */
function summaryCard(r, s) {
  const c = h('div', { class: 'card stack', 'data-code': 'N1_SUMMARY', 'data-n1-state': r.ok ? 'OK' : r.code }, h('h2', {}, 'Dein Ziel heute'));
  if (!r.ok) { c.append(engineText(r.code, r.text, 'warnbox'), detailsButton()); return c; }
  const d = r.days[S.weekdayIndex()] || r.days[0];
  c.append(h('div', { class: 'row between', 'data-n1-today': d.dayType },
    h('strong', {}, `${fmt(d.kcal)} kcal`), h('span', { class: 'small muted' }, `${DAY_TYPE[d.dayType]} · geschätzt`)),
  h('p', { class: 'small' }, `Eiweiß ${d.protein} g · Kohlenhydrate ${d.carbs} g · Fett ${d.fat} g`));
  const t = nut().targets;
  const a = averageTargets(r);
  const applied = isObj(t) && isObj(t.origin) && t.origin.kind === 'nutrition_engine' && Math.round(t.kcal) === Math.round(a.kcal);
  if (applied) c.append(h('p', { class: 'small ok', 'data-n1-current': 'engine' }, '✓ Deine Tagesziele kommen aus der Engine.'));
  else c.append(h('p', { class: 'small', 'data-n1-current': t ? 'other' : 'none' }, t ? `Die Engine empfiehlt im Schnitt ${fmt(a.kcal)} kcal, deine Tagesziele weichen ab. Übernehmen?` : 'Du hast noch keine Tagesziele. Die Werte der Engine übernehmen?'),
    h('button', { class: 'btn primary block', 'data-action': 'n1-apply', onclick: () => confirmApply(r, s) }, 'Übernehmen …'));
  // Anpassung aus dem Gewichtsverlauf: nur als Frage, wenn die Engine eine vorschlägt.
  const cur = isObj(t) && num(t.kcal) ? t.kcal : a.kcal;
  const tr = /** @type {any} */ (NE.analyzeTrend({ goal: s.goal, asOf: S.dayKey(), currentTargetKcal: cur, estimatedTee: r.energy.avgTee, weights: weightsFromApp(), intake: intakeFromApp() }));
  if (tr.code === 'TREND_PROPOSAL' && tr.proposal) {
    c.append(h('div', { class: 'stack', 'data-n1-proposal': String(tr.proposal.deltaKcal) },
      h('p', { class: 'small' }, `Dein Gewichtsverlauf spricht für eine Anpassung: ${fmt(tr.proposal.kcalFrom)} → ${fmt(tr.proposal.kcalTo)} kcal pro Tag (geschätzt).`),
      h('button', { class: 'btn primary block', 'data-action': 'n1-trend-accept', onclick: () => confirmTrend(tr, s) }, 'Anpassung übernehmen …'),
      h('button', { class: 'btn block', 'data-action': 'n1-trend-decline', onclick: () => { NE.confirmTrendProposal(tr, 'decline'); setMsg('ok', 'DECLINED', 'Vorschlag abgelehnt – deine Ziele bleiben unverändert.'); U.rerender(); } }, 'Ablehnen')));
  }
  c.append(detailsButton());
  return c;
}

/** Safety-Sperre: verbindlicher Engine-Text + bestehende Safety-Anzeige (keine Umgehung). @param {string} code @param {any} access @param {string} purpose */
function blockedCard(code, access, purpose) {
  return h('div', { class: 'card stack', 'data-code': code, 'data-n1-state': 'SAFETY_BLOCKED', 'data-nutrition-code': access.code, 'data-nutrition-category': access.category },
    h('h2', {}, purpose === 'targets' ? 'Ziele aus der Ernährungsengine' : 'Mahlzeitenplan aus der Engine'),
    engineText('SAFETY_BLOCKED', NE.N_TEXTS.SAFETY_BLOCKED, 'warnbox'),
    h('button', { class: 'btn block', 'data-action': 'n1-safety-info', onclick: () => SG.showNutritionBlock(access) }, 'Sicherheitshinweis anzeigen'));
}

// ───────────────────────── Ziele ─────────────────────────
/** @param {any} r @param {any} s @param {any} access */
function targetsCard(r, s, access) {
  const c = h('div', { class: 'card stack', 'data-code': 'N1_TARGETS', 'data-n1-state': r.ok ? 'OK' : r.code, 'data-accounting': s.mode });
  c.append(h('h2', {}, 'Ziele aus der Ernährungsengine'));
  // Abrechnungsmodus: genau einer.
  c.append(h('div', { class: 'group-label' }, 'Wie zählt dein Training?'),
    h('div', { class: 'chips' }, Object.entries(MODES).map(([k, m]) => chip(m.label, s.mode === k, () => setSettings({ mode: k }), { 'data-mode': k }))),
    h('p', { class: 'small muted', 'data-n1-mode-text': s.mode }, MODES[s.mode].text));
  const opts = s.mode === 'BASE_PAL_PLUS_TRAINING' ? BASE_PAL_OPTIONS : PAL_OPTIONS;
  const cur = s.mode === 'BASE_PAL_PLUS_TRAINING' ? s.basePal : s.pal;
  c.append(h('div', { class: 'group-label' }, s.mode === 'BASE_PAL_PLUS_TRAINING' ? 'Grundaktivität ohne Sport (PAL)' : 'Aktivität inklusive Training (PAL)'),
    h('div', { class: 'chips' }, opts.map(([v, l]) => chip(`${fmt(v, 1)} · ${l}`, cur === v, () => setSettings(s.mode === 'BASE_PAL_PLUS_TRAINING' ? { basePal: v } : { pal: v }), { 'data-pal': String(v) }))),
    h('div', { class: 'group-label' }, 'Ziel'),
    goalControl(s),
    h('div', { class: 'group-label' }, 'Mahlzeiten pro Tag'),
    h('div', { class: 'chips' }, MEAL_COUNTS.map((m) => chip(String(m), s.mealsPerDay === m, () => setSettings({ mealsPerDay: m }), { 'data-meals': String(m) }))),
    basisNote());

  if (!r.ok) {
    c.append(engineText(r.code, r.text, 'warnbox'));
    if (['MISSING_SAFETY_INFO', 'NOT_SUPPORTED', 'MINOR', 'INVALID_INPUT'].includes(r.code)) c.append(h('button', { class: 'btn primary block', 'data-action': 'n1-questionnaire', onclick: () => F.runQuestionnaire() }, 'Angaben im Bedarfsrechner prüfen'));
    if (r.code === 'GOAL_NOT_ALLOWED') c.append(h('button', { class: 'btn block', 'data-action': 'n1-goal-keep', onclick: () => setSettings({ goal: 'keep', adjustment: null }) }, '„Gewicht halten“ wählen'));
    if (r.code === 'ADJUSTMENT_REJECTED') c.append(h('button', { class: 'btn block', 'data-action': 'n1-adjust-reset', onclick: () => setSettings({ adjustment: null }) }, 'Anpassung zurücksetzen'));
    if (r.code === 'SAFETY_BLOCKED' && access.category === 'off') c.append(h('p', { class: 'small muted', 'data-n1-off': '1' }, 'Die Sicherheitsprüfung im Browser ist nicht aktiv. Ohne sie berechnet die Engine keine automatischen Ziele.'));
    return c;
  }
  const e = r.energy;
  c.append(h('div', { class: 'stack', 'data-n1-energy': '1' },
    h('div', { class: 'row between small' }, h('span', {}, 'Grundumsatz (Mifflin-St Jeor)'), h('span', { 'data-n1-bmr': String(e.bmr) }, `${fmt(e.bmr)} kcal · geschätzt`)),
    h('div', { class: 'row between small' }, h('span', {}, `Gesamtbedarf (PAL ${fmt(e.pal, 1)})`), h('span', { 'data-n1-tee': String(e.avgTee) }, `${fmt(e.avgTee)} kcal/Tag · geschätzt`)),
    e.goalDeltaKcal ? h('div', { class: 'row between small' }, h('span', {}, 'Ziel-Anpassung'), h('span', {}, `${e.goalDeltaKcal > 0 ? '+' : ''}${fmt(e.goalDeltaKcal)} kcal`)) : null));
  const training = trainingSummary();
  c.append(h('p', { class: 'small muted', 'data-n1-training': training && training.weekdaysKnown ? 'plan' : 'none' },
    training && training.weekdaysKnown ? 'Trainingstage aus deinem Trainingsplan (Trainingsengine, geplante Werte).' : 'Kein Trainingsplan mit festen Tagen – alle Tage bekommen dieselben Ziele.'));
  // Wochenübersicht je Tag (Index = Wochentag der Trainingsengine, 0 = Montag).
  c.append(h('div', { class: 'stack', 'data-n1-days': '1' }, r.days.map((/** @type {any} */ d, /** @type {number} */ i) => h('div', { class: 'row between small', 'data-day': String(i), 'data-day-type': d.dayType },
    h('span', {}, h('strong', {}, DAYS_SHORT[i]), ` · ${DAY_TYPE[d.dayType]}`),
    h('span', {}, `${fmt(d.kcal)} kcal · E ${d.protein} · KH ${d.carbs} · F ${d.fat} g`)))));
  c.append(h('p', { class: 'small muted' }, `Ballaststoffe mindestens ${r.days[0].fiber} g · alle Werte geschätzt`));
  // Verbindliche Engine-Texte (alle Codes).
  c.append(h('div', { class: 'stack', 'data-n1-explanations': r.codes.join(' ') }, r.explanations.map((/** @type {any} */ x) => engineText(x.code, x.text, 'muted'))));
  if (NUTRITION_AI_CLIENT) c.append(aiExplain(r, access));
  c.append(sourcesBlock(r));
  const t = nut().targets;
  const applied = isObj(t) && isObj(t.origin) && t.origin.kind === 'nutrition_engine';
  c.append(h('p', { class: 'small muted', 'data-n1-current': applied ? 'engine' : t ? 'other' : 'none' },
    applied ? `Deine Tagesziele stammen aus der Engine (${t.origin.date}, geschätzt).` : t ? 'Deine Tagesziele stammen aus dem Bedarfsrechner oder sind eigene Werte. Sie bleiben, bis du übernimmst.' : 'Du hast noch keine Tagesziele.'),
    h('button', { class: 'btn primary block', 'data-action': 'n1-apply', onclick: () => confirmApply(r, s) }, 'Als Tagesziele übernehmen …'));
  return c;
}

/**
 * Ziel: mit gemeinsamem Coach nur Anzeige + „ändern“ (eine Eingabestelle für Training und Ernährung), sonst Auswahl.
 * Gespeichert wird immer im Bedarfsrechner-Profil (settings/setSettings). @param {any} s
 */
function goalControl(s) {
  const label = (GOALS.find((g) => g[0] === s.goal) || ['', s.goal])[1];
  if (AZM_COACH_UI) return h('div', { class: 'list-row small', 'data-n1-goal': s.goal, 'data-goal-source': s.goalSource },
    h('span', { class: 'grow' }, label, h('span', { class: 'muted' }, s.goalSource === 'profile' ? ' · aus dem Bedarfsrechner' : '')),
    h('a', { class: 'btn small', href: '#/settings', 'data-action': 'n1-goal-change' }, 'ändern'));
  return h('div', { class: 'stack' },
    h('div', { class: 'chips' }, GOALS.map(([k, l]) => chip(l, s.goal === k, () => setSettings({ goal: k, adjustment: null }), { 'data-goal': k }))),
    s.goalSource === 'profile' ? h('p', { class: 'small muted', 'data-goal-source': 'profile' }, 'Gleiches Ziel wie im Bedarfsrechner – eine Änderung gilt für beide.') : null);
}
/** Größe/Gewicht stammen aus dem Bedarfsrechner; weicht die letzte Wiegung ab, nur Hinweis + „ändern“ (nichts still). */
export function weightBasis() {
  const p = isObj(nut().profile) ? nut().profile : {};
  const bw = Array.isArray(st().bodyweight) ? st().bodyweight.filter((/** @type {any} */ b) => isObj(b) && num(b.kg) && typeof b.date === 'string') : [];
  const last = bw.length ? bw.slice().sort((/** @type {any} */ a, /** @type {any} */ b) => a.date.localeCompare(b.date))[bw.length - 1] : null;
  const profKg = num(p.weight) ? p.weight : null;
  const since = num(p.at) ? S.dayKey(p.at) : null;
  const newer = !!last && profKg !== null && Math.round(last.kg * 10) !== Math.round(profKg * 10) && (!since || last.date > since);
  return { profileKg: profKg, profileDate: since, lastKg: last ? last.kg : null, lastDate: last ? last.date : null, differs: newer };
}
/** Bestehenden Bedarfsrechner öffnen (eine Eingabestelle für Größe, Gewicht, Alter, Ziel). */
export const openQuestionnaire = () => F.runQuestionnaire();
function basisNote() {
  const w = weightBasis();
  if (w.profileKg === null) return null;
  return h('div', { class: 'stack', 'data-n1-basis': w.differs ? 'differs' : 'ok' },
    h('p', { class: 'small muted' }, `Berechnet mit ${fmt(w.profileKg, 1)} kg und deinen weiteren Angaben aus dem Bedarfsrechner.`),
    w.differs ? h('div', { class: 'list-row small' }, h('span', { class: 'grow warn' }, `Letzte Wiegung: ${fmt(/** @type {number} */ (w.lastKg), 1)} kg – im Bedarfsrechner aktualisieren?`),
      h('button', { class: 'btn small', 'data-action': 'n1-basis-update', onclick: () => F.runQuestionnaire() }, 'ändern')) : null);
}

/** Wochendurchschnitt als einzelnes Tagesziel (state.nutrition.targets hat genau ein Ziel). @param {any} r */
export function averageTargets(r) {
  const kcal = Math.round(r.weekly.kcal / 7);
  const protein = r.days[0].protein; const fat = r.days[0].fat;
  // KH abrunden: die Makros überschreiten das Ziel nie (checkTargets 'manual').
  const carbs = Math.max(0, Math.floor((kcal - 4 * protein - 9 * fat) / 4));
  return { kcal, protein, carbs, fat };
}
/** @param {any} r */
function byDayType(r) {
  /** @type {Record<string, any>} */
  const out = {};
  for (const d of r.days) if (!out[d.dayType]) out[d.dayType] = { kcal: d.kcal, protein: d.protein, carbs: d.carbs, fat: d.fat };
  return out;
}
/** @param {any} r @param {any} s */
function confirmApply(r, s) {
  const a = averageTargets(r);
  const bt = byDayType(r);
  openSheet('Tagesziele übernehmen?', (/** @type {() => void} */ close) => h('div', { class: 'stack', 'data-code': 'N1_APPLY_CONFIRM' },
    h('p', {}, `Übernommen wird der Wochendurchschnitt: ${fmt(a.kcal)} kcal · ${a.protein} g Eiweiß · ${a.carbs} g Kohlenhydrate · ${a.fat} g Fett.`),
    bt.training && bt.rest ? h('p', { class: 'small muted' }, `Trainingstag ${fmt(bt.training.kcal)} kcal, Ruhetag ${fmt(bt.rest.kcal)} kcal – die Tagesunterschiede bleiben hier in der Engine-Ansicht sichtbar.`) : null,
    engineText('OK_ESTIMATED', NE.N_TEXTS.OK_ESTIMATED, 'muted'),
    h('p', { class: 'small muted' }, 'Deine bisherigen Tagesziele werden ersetzt. Eigene Werte kannst du danach jederzeit wieder eintragen.'),
    h('button', { class: 'btn primary block', 'data-action': 'n1-apply-confirm', onclick: () => { close(); applyTargets(r, s); } }, 'Übernehmen'),
    h('button', { class: 'btn block', 'data-action': 'n1-apply-cancel', onclick: close }, 'Abbrechen')));
}
/** Nach Bestätigung: Ziel schreiben, Herkunft festhalten (auch vom Coach, N2). @param {any} r @param {any} s @returns {{ok: boolean, code: string}} */
export function applyTargets(r, s) {
  // Erneute Prüfung unmittelbar vor dem Schreiben (Lage kann sich geändert haben).
  const access = SG.nutritionAccess(S.state, 'targets');
  if (access.blocked) { SG.showNutritionBlock(access); return { ok: false, code: 'SAFETY_BLOCKED' }; }
  const fresh = /** @type {any} */ (NE.planTargets(targetsInput(s, access)));
  if (!fresh.ok) { setMsg('block', fresh.code, fresh.text || fresh.code); U.rerender(); return { ok: false, code: fresh.code }; }
  const a = averageTargets(fresh);
  const chk = NR.checkTargets(a, 'manual');
  if (!chk.ok) { setMsg('block', 'MACROS_INCONSISTENT', NE.N_TEXTS.MACROS_INCONSISTENT); U.rerender(); return { ok: false, code: 'MACROS_INCONSISTENT' }; }
  // C-178: eigener Status 'engine' (js/nutrition.js targetsStatus); die Herkunft steht in origin.
  nut().targets = { ...a, source: 'engine', at: Date.now(), origin: originOf(fresh, s) };
  S.save();
  setMsg('ok', 'N1_TARGETS_APPLIED', 'Tagesziele aus der Engine übernommen (geschätzt).');
  U.rerender();
  return { ok: true, code: 'N1_TARGETS_APPLIED' };
}
/** @param {any} r @param {any} s */
const originOf = (r, s) => ({
  kind: 'nutrition_engine', engineVersion: r.engineVersion, contractVersion: r.contractVersion, estimated: true, released: false,
  date: S.dayKey(), basis: 'weekly_average', accounting: r.accounting.mode, goal: s.goal, mealsPerDay: s.mealsPerDay,
  byDayType: byDayType(r), adjustmentKcal: s.adjustment ? s.adjustment.deltaKcal : 0,
});
/** @param {string} kind @param {string} code @param {string} text */
function setMsg(kind, code, text) { U.msg = { kind, code, text }; }

/** Quellen mit Prüfstatus; Produkt-Heuristiken (H_DEV) und Mikronährstoff-Referenzen. @param {any} r */
function sourcesBlock(r) {
  const params = /** @type {Record<string, any>} */ (NE.PARAMS);
  const hdev = r.paramIds.filter((/** @type {string} */ id) => params[id] && params[id].hDev);
  const micros = r.micros && r.micros.ok ? r.micros.items : [];
  return h('details', { class: 'stack', 'data-code': 'N1_SOURCES' },
    h('summary', { class: 'small' }, `Quellen und Annahmen (${r.sources.length} Quellen, ${hdev.length} AZM-Annahmen)`),
    r.sources.map((/** @type {string} */ id) => {
      const src = /** @type {any} */ (NE.sourceById(id));
      if (!src) return null;
      const label = /** @type {Record<string, string>} */ (NE.STATUS_LABEL)[src.status];
      return h('div', { class: 'small', 'data-source': id, 'data-status': src.status },
        h('div', {}, src.citation.length > 140 ? src.citation.slice(0, 137) + '…' : src.citation), h('div', { class: src.status === 'CITED_NOT_VERIFIED' ? 'warn' : 'muted' }, label));
    }),
    hdev.length ? h('div', { class: 'small muted', 'data-n1-hdev': hdev.join(' ') }, `AZM-Annahmen ohne Quelle (Entwicklung, nicht freigegeben): ${hdev.join(', ')}`) : null,
    micros.length ? h('div', { class: 'group-label' }, 'Referenzwerte Mikronährstoffe (Orientierung, keine Supplementempfehlung)') : null,
    micros.map((/** @type {any} */ m) => h('div', { class: 'row between small', 'data-micro': m.key, 'data-status': m.status },
      h('span', {}, m.label), h('span', { class: m.unverified ? 'warn' : 'muted' }, `${m.kind === 'max' ? 'höchstens ' : ''}${m.value === null ? '–' : fmt(m.value, m.value % 1 ? 1 : 0)} ${m.unit} · ${m.display}`))));
}

// ───────────────────────── KI-Zusatz (nur Schalter, simuliert) ─────────────────────────
/** Simulierter Adapter (kein Netz): Erklärung ohne Zahlen bzw. erste Kandidaten-ID. @param {any} ctx */
const simulatedModel = (ctx) => (ctx.task === 'nutrition_explanation'
  ? { text: 'Kurz erklärt: Die Ziele sind Schätzungen aus Formeln. Training und Ruhetage werden nur auf eine Weise gezählt. Maßgeblich ist der Text der Engine.', referencedCodes: [ctx.payload.decision] }
  : { selectedCandidateId: ctx.payload.candidates[0].candidateId, rationaleCodes: ['VARIETY'], text: 'Diese Variante bringt etwas Abwechslung in die Woche.' });
const safetyRevision = () => { const p = nut().profile; return `nutrition-local:${isObj(p) && num(p.at) ? p.at : 0}`; };
/** @param {any} r @param {any} access */
function aiExplain(r, access) {
  const box = h('div', { class: 'stack', 'data-code': 'N1_AI_EXPLAIN' });
  if (U.explainAi && U.explainAi.key === r.codes.join(' ')) {
    const x = U.explainAi.step;
    box.append(x.used ? h('p', { class: 'small muted', 'data-n1-ai': 'used' }, h('strong', {}, AI_EXTRA_LABEL + ': '), x.result.text)
      : h('p', { class: 'small muted', 'data-n1-ai': x.code }, 'Keine KI-Erklärung – es gilt der Engine-Text.'));
  } else {
    box.append(h('button', { class: 'btn ghost block', 'data-action': 'n1-ai-explain', onclick: () => {
      const binding = { safetyRevision: safetyRevision(), planVersion: `targets:${r.engineVersion}` };
      const ctx = NE.buildNutritionAiContext('nutrition_explanation', { decision: r.code, codes: r.codes }, binding);
      const step = NE.runNutritionAiStep(ctx, { enabled: true, quotaReserved: true, currentBinding: binding, safetyBlocked: access.blocked === true, callModel: simulatedModel });
      U.explainAi = { key: r.codes.join(' '), step }; U.rerender();
    } }, 'Erklärung als KI-Zusatz (simuliert)'));
  }
  return box;
}

// ───────────────────────── Mahlzeitenplan ─────────────────────────
/** Lebensmitteldatenbank: Produktivbetrieb nur freigegebene echte Daten; Testbetrieb simuliert oder Quell-Entwürfe. */
function foodDb() {
  if (!NUTRITION_TEST_FOODS) return { db: /** @type {any[]} */ (NE.realFoods()), testMode: false, label: 'real' };
  return U.testDb === 'draft' ? { db: /** @type {any[]} */ (NE.realFoods()), testMode: true, label: 'draft' } : { db: /** @type {any[]} */ (/** @type {unknown} */ (SIM_FOODS)), testMode: true, label: 'sim' };
}
/** Ausschlüsse aus den bestehenden Assistenten-Antworten (state.mealPlanAnswers) und der Safety-Entscheidung. @param {any} mealAccess */
export function exclusions(mealAccess) {
  const a = isObj(st().mealPlanAnswers) ? st().mealPlanAnswers : {};
  return /** @type {any} */ (NE.buildExclusions({ mealPlanAnswers: { diet: a.diet, foodAllergy: a.foodAllergy, extra: a.extra }, safetyAccess: mealAccess }));
}

/** @param {any} r @param {any} s */
function mealCard(r, s) {
  const c = h('div', { class: 'card stack', 'data-code': 'N1_MEALS' }, h('h2', {}, 'Mahlzeitenplan aus der Engine'));
  if (!r.ok) { c.setAttribute('data-n1-state', 'NO_TARGETS'); c.append(h('p', { class: 'small muted' }, 'Für einen Mahlzeitenplan braucht die Engine gültige Tagesziele (siehe oben).')); return c; }
  const mealAccess = SG.nutritionAccess(S.state, 'meal_plan');
  if (mealAccess.blocked) return blockedCard('N1_MEALS', mealAccess, 'meal_plan');
  const ex = exclusions(mealAccess);
  if (ex.blockAutomatic) {
    c.setAttribute('data-n1-state', 'EXCLUSIONS_BLOCKED'); c.setAttribute('data-n1-reasons', ex.unresolved.map((/** @type {any} */ u) => u.code).join(' '));
    c.append(h('p', { class: 'small warnbox', 'data-n1-text': 'EXCLUSIONS_BLOCKED' }, mealText('EXCLUSIONS_BLOCKED')));
    const seen = new Set();
    for (const u of ex.unresolved) {
      const code = String(u.code).split(':')[0];
      if (seen.has(code)) continue; seen.add(code);
      c.append(h('p', { class: 'small', 'data-n1-reason': code }, exclText(code)));
    }
    const a = isObj(st().mealPlanAnswers) ? st().mealPlanAnswers : {};
    if (seen.has('DIET_MISSING')) c.append(h('div', { class: 'group-label' }, 'Deine Ernährungsform'), h('div', { class: 'chips' }, WIZARD_DIETS.map(([k, l]) => chip(l, a.diet === k, () => setAnswer({ diet: k }), { 'data-diet': k }))));
    if (seen.has('ALLERGY_ANSWER_MISSING')) c.append(h('div', { class: 'group-label' }, 'Hast du eine Lebensmittelallergie?'),
      h('div', { class: 'chips' }, chip('Nein', false, () => setAnswer({ foodAllergy: false }), { 'data-allergy': 'no' }), chip('Ja', false, () => setAnswer({ foodAllergy: true, foodAllergyAt: Date.now() }), { 'data-allergy': 'yes' })));
    if (['FREE_TEXT_ALLERGY', 'FREE_TEXT_UNMAPPED', 'FREE_TEXT_MEDICAL'].some((x) => seen.has(x))) c.append(h('p', { class: 'small muted' }, 'Den Freitext änderst du im Ernährungsplan-Assistenten.'));
    return c;
  }
  const fd = foodDb();
  if (NUTRITION_TEST_FOODS) {
    c.append(h('div', { class: 'group-label', 'data-code': 'N1_TEST_FOODS' }, TEST_FOODS_LABEL),
      h('div', { class: 'chips' }, chip('Simulierte Lebensmittel', fd.label === 'sim', () => { U.testDb = 'sim'; U.week = null; U.rerender(); }, { 'data-db': 'sim' }),
        chip('Quell-Entwürfe (USDA, ungeprüft)', fd.label === 'draft', () => { U.testDb = 'draft'; U.week = null; U.rerender(); }, { 'data-db': 'draft' })));
  }
  const usable = /** @type {any} */ (NE.usableFoods(fd.db, { testMode: fd.testMode }));
  if (!usable.ok) {
    c.setAttribute('data-n1-state', 'NO_RELEASED_FOODS');
    c.append(h('p', { class: 'small warnbox', 'data-n1-text': 'NO_RELEASED_FOODS' }, mealText('NO_RELEASED_FOODS')));
    return c;
  }
  const opts = { testMode: fd.testMode, safetyAccess: mealAccess };
  const key = JSON.stringify([fd.label, r.days.map((/** @type {any} */ d) => [d.dayType, d.kcal, d.protein, d.fat, d.carbs, d.mealsPerDay]), ex]);
  if (U.week && U.week.key !== key) U.week = null;
  c.append(h('p', { class: 'small muted' }, 'Deterministisch aus deinen Tageszielen und Ausschlüssen berechnet. Alle Mengen und Nährwerte sind geschätzt.'));
  if (!U.week) {
    c.setAttribute('data-n1-state', 'READY');
    c.append(h('button', { class: 'btn primary block', 'data-action': 'n1-plan-week', onclick: () => {
      const res = /** @type {any} */ (NE.planWeek(r.days.slice(), fd.db, ex, opts));
      U.week = { key, res, days: res.ok ? res.days.slice() : null, ai: null };
      U.sel = S.weekdayIndex(); U.rerender();
    } }, 'Wochenplan berechnen'));
    return c;
  }
  const res = U.week.res;
  c.setAttribute('data-n1-state', res.ok ? 'PLANNED' : res.code);
  if (!res.ok) {
    // C-179: kein Fehlerbild – verständlich erklären, welche Tage betroffen sind und was du tun kannst.
    const fails = /** @type {any[]} */ (res.failures || []);
    const byCode = [...new Set(fails.map((f) => f.code))];
    const okDays = fails.length ? 7 - fails.length : 0;
    c.append(h('p', { class: 'note small', 'data-n1-text': res.code }, mealText(res.code)),
      fails.length ? h('p', { class: 'small', 'data-n1-fail-days': fails.map((f) => f.dayIndex).join(',') },
        `Nicht planbar: ${fails.map((f) => DAYS[f.dayIndex]).join(', ')}.${okDays > 0 ? ` Die anderen ${okDays} Tage wären möglich gewesen.` : ''}`) : null,
      ...byCode.map((code) => h('div', { class: 'stack', 'data-n1-fail-code': code },
        h('p', { class: 'small' }, mealText(code)),
        /** @type {any} */ (NE.MEAL_HINTS)[code] ? h('p', { class: 'small muted' }, /** @type {any} */ (NE.MEAL_HINTS)[code]) : null)),
      ...fails.map((f) => h('span', { hidden: true, 'data-n1-fail-day': String(f.dayIndex), 'data-n1-fail-code': f.code })),
      h('div', { class: 'group-label' }, 'Andere Mahlzeitenzahl versuchen'),
      h('div', { class: 'chips' }, MEAL_COUNTS.map((m) => chip(String(m), s.mealsPerDay === m, () => setSettings({ mealsPerDay: m }), { 'data-meals-retry': String(m) }))),
      h('button', { class: 'btn block', 'data-action': 'n1-plan-reset', onclick: () => { U.week = null; U.rerender(); } }, 'Zurück'));
    return c;
  }
  const days = U.week.days;
  const plan = days[U.sel];
  if (plan.dataStatus !== 'released') c.append(h('p', { class: 'small warn', 'data-n1-data-status': plan.dataStatus }, fd.label === 'sim' ? 'Simulierte Testlebensmittel – keine echten Nährwerte.' : 'Lebensmitteldaten: Quell-Entwurf, fachlich nicht freigegeben.'));
  c.append(h('div', { class: 'wd-pick' }, DAYS_SHORT.map((d, i) => h('button', { class: `btn ${i === U.sel ? 'primary' : ''}`, 'data-n1-day': String(i), onclick: () => { U.sel = i; U.rerender(); } }, d))));
  c.append(h('div', { class: 'row between', 'data-n1-plan-day': String(U.sel), 'data-day-type': plan.dayType, 'data-revision': plan.revision },
    h('strong', {}, `${DAYS[U.sel]} · ${DAY_TYPE[plan.dayType]}`),
    h('span', { class: 'small muted' }, `${fmt(r0(plan.totals.kcal))} / ${fmt(plan.targets.kcal)} kcal · geschätzt`)));
  for (const m of plan.meals) {
    c.append(h('div', { class: 'stack', 'data-n1-meal': String(m.slotIndex), 'data-slot': m.slot },
      h('div', { class: 'row between' }, h('span', { class: 'group-label' }, SLOT_LABEL[m.slot] || m.slot), h('span', { class: 'small muted' }, `${fmt(r0(m.totals.kcal))} kcal · E ${r0(m.totals.protein)} g`)),
      m.items.map((/** @type {any} */ it) => h('div', { class: 'list-row small', 'data-food': it.foodId },
        h('span', { class: 'grow' }, it.name_de), h('span', { class: 'muted' }, `${it.grams} g · ${fmt(r0(it.kcal))} kcal`))),
      h('button', { class: 'btn ghost block', 'data-action': 'n1-alt', 'data-slot-index': String(m.slotIndex), onclick: () => showAlternatives(r, ex, fd, opts, U.sel, m.slotIndex) }, 'Alternativen anzeigen')));
  }
  c.append(h('p', { class: 'small muted' }, `Tag: ${fmt(r0(plan.totals.kcal))} kcal · ${r0(plan.totals.protein)} g Eiweiß · ${r0(plan.totals.carbs)} g KH · ${r0(plan.totals.fat)} g Fett (geschätzt)`),
    h('button', { class: 'btn primary block', 'data-action': 'n1-save-week', onclick: () => confirmSaveWeek(days, fd) }, 'In meinen Ernährungsplan übernehmen …'),
    h('button', { class: 'btn ghost block', 'data-action': 'n1-plan-reset', onclick: () => { U.week = null; U.rerender(); } }, 'Plan verwerfen'));
  return c;
}
/** Fehlende Assistenten-Antwort ergänzen (gleiche Felder wie js/mealplan.js). @param {any} patch */
function setAnswer(patch) {
  st().mealPlanAnswers = { ...(isObj(st().mealPlanAnswers) ? st().mealPlanAnswers : {}), ...patch };
  S.save(); U.week = null; U.rerender();
}

/** Vorab geprüfte Alternativen der Engine; Übernahme nur nach Auswahl. */
function showAlternatives(/** @type {any} */ r, /** @type {any} */ ex, /** @type {any} */ fd, /** @type {any} */ opts, /** @type {number} */ di, /** @type {number} */ slotIndex) {
  const plan = U.week.days[di];
  const targets = r.days[di];
  const alts = /** @type {any} */ (NE.mealAlternatives(plan, slotIndex, targets, fd.db, ex, opts));
  /** @type {any} */
  let ai = null;
  const meal = plan.meals.find((/** @type {any} */ m) => m.slotIndex === slotIndex);
  const body = (/** @type {() => void} */ close) => {
    const box = h('div', { class: 'stack', 'data-code': 'N1_ALTERNATIVES', 'data-n1-state': alts.ok ? 'OK' : alts.code });
    box.append(h('p', { class: 'small muted' }, `${DAYS[di]} · ${SLOT_LABEL[meal.slot] || meal.slot}: Jede Alternative wurde von der Engine gegen dein Tagesziel und deine Ausschlüsse geprüft. Mengen geschätzt.`));
    if (!alts.ok) { box.append(h('p', { class: 'small warnbox', 'data-n1-text': alts.code }, mealText(alts.code))); return box; }
    if (NUTRITION_AI_CLIENT) {
      if (ai) box.append(ai.used ? h('p', { class: 'small muted', 'data-n1-ai': 'used', 'data-n1-ai-pick': ai.result.selectedCandidateId }, h('strong', {}, AI_EXTRA_LABEL + ': '), ai.text || 'Auswahl ohne Begründung.')
        : h('p', { class: 'small muted', 'data-n1-ai': ai.code }, 'Keine KI-Auswahl – die Liste der Engine gilt.'));
      else box.append(h('button', { class: 'btn ghost block', 'data-action': 'n1-ai-pick', onclick: () => {
        const binding = { safetyRevision: safetyRevision(), planVersion: plan.revision };
        const ctx = NE.buildNutritionAiContext('meal_alternative_selection', alts, binding);
        const step = /** @type {any} */ (NE.runNutritionAiStep(ctx, { enabled: true, quotaReserved: true, currentBinding: binding, callModel: simulatedModel }));
        ai = step.used ? { ...step, text: simulatedModel(ctx).text } : step;
        openSheet('Alternativen', body);
      } }, 'KI-Vorschlag als Zusatz (simuliert)'));
    }
    for (const cnd of alts.candidates) {
      const picked = ai && ai.used && ai.result.selectedCandidateId === cnd.candidateId;
      box.append(h('div', { class: 'card stack', 'data-candidate': cnd.candidateId, 'data-n1-ai-picked': picked ? '1' : '0' },
        h('div', { class: 'small' }, cnd.meal.items.map((/** @type {any} */ it) => `${it.name_de} ${it.grams} g`).join(' · ')),
        h('div', { class: 'small muted' }, `Mahlzeit ${fmt(r0(cnd.meal.totals.kcal))} kcal · Tag ${fmt(r0(cnd.dayTotals.kcal))} kcal (geschätzt)`),
        picked ? h('div', { class: 'small muted' }, 'KI-Zusatz: diese Variante vorgeschlagen') : null,
        h('button', { class: 'btn block', 'data-action': 'n1-alt-apply', onclick: () => {
          const res = /** @type {any} */ (NE.applyMealAlternative(U.week.days[di], alts, cnd.candidateId, targets));
          close();
          if (!res.ok) { setMsg('block', res.code, mealText(res.code)); U.rerender(); return; }
          U.week.days = U.week.days.map((/** @type {any} */ d, /** @type {number} */ i) => (i === di ? res.plan : d));
          toast('Mahlzeit getauscht');
          U.rerender();
        } }, 'Diese Variante übernehmen')));
    }
    return box;
  };
  openSheet('Alternativen', body);
}

/** Engine-Wochenplan in das bestehende Format von js/mealplan.js (state.mealPlan) umwandeln. Werte bleiben „geschätzt“. @param {any[]} days @param {any} fd */
export function toMealPlan(days, fd) {
  const test = fd.label !== 'real';
  return {
    name: 'Engine-Wochenplan (Entwurf)',
    summary: `Geschätzt aus der Ernährungsengine, nicht freigegeben.${test ? fd.label === 'sim' ? ' Testbetrieb: simulierte Lebensmittel.' : ' Testbetrieb: ungeprüfte Lebensmitteldaten.' : ''}`,
    days: days.map((d) => ({ meals: d.meals.map((/** @type {any} */ m) => ({
      id: S.uid(), meal: m.slot, title: m.items.slice(0, 3).map((/** @type {any} */ it) => it.name_de).join(', ') + (m.items.length > 3 ? ' …' : ''),
      items: m.items.map((/** @type {any} */ it) => ({ name: it.name_de, grams: it.grams, kcal: it.kcal, protein: it.protein, carbs: it.carbs, fat: it.fat, foodId: it.foodId, estimated: true })),
      estimated: true, source: 'nutrition_engine',
    })) })),
    shopping: {}, createdAt: Date.now(), estimated: true, source: 'nutrition_engine',
    engine: { version: NE.MEALS_ENGINE_VERSION, revisions: days.map((d) => d.revision), dataStatus: days.every((d) => d.dataStatus === 'released') ? 'released' : 'draft_test_only', testFoods: fd.label },
  };
}
/** @param {any[]} days @param {any} fd */
function confirmSaveWeek(days, fd) {
  const has = isObj(st().mealPlan) && Array.isArray(st().mealPlan.days) && st().mealPlan.days.some((/** @type {any} */ d) => d && Array.isArray(d.meals) && d.meals.length);
  openSheet('In Ernährungsplan übernehmen?', (/** @type {() => void} */ close) => h('div', { class: 'stack', 'data-code': 'N1_SAVE_CONFIRM' },
    h('p', {}, 'Der Engine-Wochenplan wird als dein Ernährungsplan gespeichert (mit Einkaufsliste). Alle Mengen und Nährwerte sind geschätzt.'),
    has ? h('p', { class: 'small warn' }, 'Dein bisheriger Ernährungsplan wird ersetzt.') : null,
    fd.label !== 'real' ? h('p', { class: 'small warn' }, TEST_FOODS_LABEL) : null,
    h('p', { class: 'small muted' }, 'Zutaten sind nicht auf Allergene geprüft. Prüfe sie bitte immer selbst.'),
    h('button', { class: 'btn primary block', 'data-action': 'n1-save-confirm', onclick: () => {
      close();
      st().mealPlan = toMealPlan(days, fd);
      S.save();
      U.week = null;
      setMsg('ok', 'N1_WEEK_SAVED', 'Wochenplan übernommen – siehe Ernährungsplan.');
      location.hash = '#/mealplan';
      U.rerender();
    } }, 'Übernehmen'),
    h('button', { class: 'btn block', 'data-action': 'n1-save-cancel', onclick: close }, 'Abbrechen')));
}

// ───────────────────────── Trend ─────────────────────────
/** Dokumentierte Wiegungen (state.bodyweight: vom Nutzer eingetragen). */
export function weightsFromApp() {
  const bw = Array.isArray(st().bodyweight) ? st().bodyweight : [];
  return bw.filter((/** @type {any} */ b) => isObj(b) && typeof b.date === 'string' && num(b.kg)).map((/** @type {any} */ b) => ({ date: b.date, kg: b.kg, source: 'documented' }));
}
/** Dokumentierte Tageszufuhr aus dem Tagebuch (state.nutrition.log). Vollständig = mindestens H_DEV_COMPLETE_DAY_MEALS Mahlzeiten. */
export function intakeFromApp() {
  const log = Array.isArray(nut().log) ? nut().log : [];
  /** @type {Map<string, any[]>} */
  const byDay = new Map();
  for (const e of log) if (isObj(e) && !e.deleted && typeof e.date === 'string') byDay.set(e.date, [...(byDay.get(e.date) || []), e]);
  return [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, list]) => {
    const t = NE.loggedTotals(list);
    const meals = new Set(list.map((e) => e.meal)).size;
    return { date, kcal: t.kcal, source: 'documented', complete: meals >= H_DEV_COMPLETE_DAY_MEALS, aiEstimatedSources: t.aiEstimatedSources };
  });
}

/** @param {any} r @param {any} s */
function trendCard(r, s) {
  const c = h('div', { class: 'card stack', 'data-code': 'N1_TREND' }, h('h2', {}, 'Verlauf und Anpassung'));
  if (!r.ok) { c.setAttribute('data-n1-state', 'NO_TARGETS'); c.append(h('p', { class: 'small muted' }, 'Die Auswertung braucht gültige Engine-Ziele (siehe oben).')); return c; }
  const t = nut().targets;
  const cur = isObj(t) && num(t.kcal) ? t.kcal : averageTargets(r).kcal;
  const weights = weightsFromApp();
  const intake = intakeFromApp();
  const tr = /** @type {any} */ (NE.analyzeTrend({ goal: s.goal, asOf: S.dayKey(), currentTargetKcal: cur, estimatedTee: r.energy.avgTee, weights, intake }));
  c.setAttribute('data-n1-state', tr.code);
  c.append(engineText(tr.code, tr.text, tr.code === 'TREND_PROPOSAL' || tr.code === 'TREND_ON_TRACK' ? '' : 'warnbox'));
  const w = tr.weights || {};
  const it = tr.intake || {};
  const aiDays = intake.filter((x) => x.aiEstimatedSources > 0).length;
  c.append(h('div', { class: 'stack', 'data-n1-trend-data': '1' },
    h('div', { class: 'row between small', 'data-n1-weights': String(w.documented ?? 0) }, h('span', {}, 'Wiegungen (dokumentiert, letzte 28 Tage)'), h('span', {}, `${w.documented ?? 0}${w.spanDays !== undefined ? ` · über ${w.spanDays} Tage` : ''}`)),
    h('div', { class: 'row between small', 'data-n1-intake': String(it.documentedDays ?? '–') }, h('span', {}, 'Vollständig dokumentierte Ernährungstage'), h('span', {}, it.documentedDays !== undefined ? String(it.documentedDays) : '–')),
    tr.rate ? h('div', { class: 'row between small', 'data-n1-rate': String(tr.rate.observedPctPerWeek) }, h('span', {}, 'Gewichtsveränderung (aus dokumentierten Wiegungen)'),
      h('span', {}, `${fmt(tr.rate.observedPctPerWeek, 2)} % pro Woche · Ziel ${fmt(tr.rate.min, 2)} bis ${fmt(tr.rate.max, 2)} %`)) : null,
    h('div', { class: 'row between small' }, h('span', {}, 'Bedarf und Ziel'), h('span', { class: 'muted' }, `${fmt(r.energy.avgTee)} / ${fmt(cur)} kcal · geschätzt`)),
    h('p', { class: 'small muted' }, `Dokumentiert = von dir eingetragen; geschätzt = berechnet. Nur dokumentierte Werte zählen. Ein Tag gilt als vollständig, wenn mindestens ${H_DEV_COMPLETE_DAY_MEALS} Mahlzeiten eingetragen sind (Annahme, Entwurf).${aiDays ? ` ${aiDays} Tag(e) enthalten Einträge aus Foto/Text-Analyse.` : ''}`)));
  if (tr.code === 'TREND_PROPOSAL' && tr.proposal) {
    for (const x of (tr.codes || []).filter((/** @type {string} */ k) => k !== 'TREND_PROPOSAL')) c.append(engineText(x, null, 'warn'));
    c.append(h('p', { 'data-n1-proposal': String(tr.proposal.deltaKcal) }, `Vorschlag: ${fmt(tr.proposal.kcalFrom)} → ${fmt(tr.proposal.kcalTo)} kcal pro Tag (geschätzt)`),
      h('button', { class: 'btn primary block', 'data-action': 'n1-trend-accept', onclick: () => confirmTrend(tr, s) }, 'Vorschlag übernehmen …'),
      h('button', { class: 'btn block', 'data-action': 'n1-trend-decline', onclick: () => { NE.confirmTrendProposal(tr, 'decline'); setMsg('ok', 'DECLINED', 'Vorschlag abgelehnt – deine Ziele bleiben unverändert.'); U.rerender(); } }, 'Ablehnen'));
  }
  if (s.adjustment) c.append(h('p', { class: 'small muted', 'data-n1-adjustment': String(s.adjustment.deltaKcal) }, `Bestätigte Anpassung: ${s.adjustment.deltaKcal > 0 ? '+' : ''}${fmt(s.adjustment.deltaKcal)} kcal pro Tag.`),
    h('button', { class: 'btn ghost block', 'data-action': 'n1-adjust-reset', onclick: () => setSettings({ adjustment: null }) }, 'Anpassung zurücksetzen'));
  return c;
}
/** @param {any} tr @param {any} s */
function confirmTrend(tr, s) {
  openSheet('Anpassung übernehmen?', (/** @type {() => void} */ close) => h('div', { class: 'stack', 'data-code': 'N1_TREND_CONFIRM' },
    engineText('TREND_PROPOSAL', NE.N_TEXTS.TREND_PROPOSAL),
    h('p', {}, `Neues Ziel: ${fmt(tr.proposal.kcalTo)} kcal pro Tag (bisher ${fmt(tr.proposal.kcalFrom)}).`),
    h('p', { class: 'small muted' }, 'Stammen deine Tagesziele aus der Engine, werden sie mit angepasst.'),
    h('button', { class: 'btn primary block', 'data-action': 'n1-trend-confirm', onclick: () => { close(); acceptTrendProposal(tr, s); } }, 'Übernehmen'),
    h('button', { class: 'btn block', 'data-action': 'n1-trend-cancel', onclick: close }, 'Abbrechen')));
}

/**
 * Bestätigten Trend-Vorschlag übernehmen (confirmTrendProposal → planTargets mit Anpassung). Auch vom Coach (N2) genutzt.
 * @param {any} tr analyzeTrend-Ergebnis @param {any} s settings() @returns {{ok: boolean, code: string}}
 */
export function acceptTrendProposal(tr, s) {
  const conf = NE.confirmTrendProposal(tr, 'accept');
  if (!conf.ok || !conf.adjustment) { setMsg('block', conf.code, 'Kein Vorschlag vorhanden.'); U.rerender(); return { ok: false, code: conf.code }; }
  const adj = { deltaKcal: (s.adjustment ? s.adjustment.deltaKcal : 0) + conf.adjustment.deltaKcal, confirmed: true, at: S.dayKey() };
  const access = SG.nutritionAccess(S.state, 'targets');
  if (access.blocked) { SG.showNutritionBlock(access); return { ok: false, code: 'SAFETY_BLOCKED' }; }
  const res = /** @type {any} */ (NE.planTargets(targetsInput(s, access, adj)));
  if (!res.ok) { setMsg('block', res.code, res.text || res.code); U.rerender(); return { ok: false, code: res.code }; }
  nut().engineSettings = { ...settings(), adjustment: adj };
  const t = nut().targets;
  if (isObj(t) && isObj(t.origin) && t.origin.kind === 'nutrition_engine') nut().targets = { ...averageTargets(res), source: 'engine', at: Date.now(), origin: originOf(res, { ...s, adjustment: adj }) };
  S.save(); U.week = null;
  setMsg('ok', 'ADJUSTMENT_APPLIED', NE.N_TEXTS.ADJUSTMENT_APPLIED);
  U.rerender();
  return { ok: true, code: 'ADJUSTMENT_APPLIED' };
}

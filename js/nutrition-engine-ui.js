// AZM 2.0 N1 – Das EINE Ernährungsmodell im Essen-Tab (Bedarfsrechner = Eingabemaske, Engine = Rechenweg).
// Wird statisch von js/nutrition.js geladen; der Abschnitt „Details“ erscheint nur mit NUTRITION_ENGINE_UI (js/n1-dev-config.js).
//
// Grundsätze:
//  * Genau EIN Energiemodell: Mifflin-St Jeor × Aktivitätswert (js/nutrition-engine/). Die Antworten des Bedarfsrechners
//    werden deterministisch auf den Aktivitätswert abgebildet (NE.palFromActivity, Tabelle in js/nutrition-engine/energy.js).
//    Die App zeigt genau EIN Tagesziel: den Wert für heute (Trainings- oder Ruhetag laut dem einen Trainingsplan).
//    state.nutrition.targets enthält genau diese Zahlen (targetsRecord); Wochenwerte nur unter „Details“.
//  * Safety zuerst: Vor jeder automatischen Berechnung fragt das Modul js/safety-gate.js (nutritionAccess). Gesperrt →
//    bestehende Safety-Anzeige (showNutritionBlock), keine Umgehung. Die Engine erhält dieselbe Entscheidung als Eingabe.
//  * Nichts ändert sich still: Neues Tagesziel nur nach einem Tipp (Vorschlag mit Begründung) – Ausnahme Zielwechsel:
//    Der Zielwechsel selbst ist die Bestätigung (Coach: „Bestätigen und übernehmen“); das neue Tagesziel wird sofort
//    berechnet und mit einer Zeile Begründung angezeigt („Weil dein Ziel jetzt … ist: x kcal statt y kcal“).
//    Eigene Werte (source 'manual') ändert AZM nie.
//  * Alle Planwerte sind Schätzungen; vom Nutzer Erfasstes ist „dokumentiert“.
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

export const N1_BANNER = 'Schätzung, keine ärztliche Beratung';
export const TEST_FOODS_LABEL = 'Testbetrieb: Testdaten, keine geprüften Nährwerte';
export const AI_EXTRA_LABEL = 'Zusatz (KI, simuliert) – maßgeblich ist die Berechnung';

const DAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
const DAYS_SHORT = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
/** @type {Record<string, string>} */
const DAY_TYPE = { training: 'Trainingstag', rest: 'Ruhetag' };
/** @type {Record<string, string>} */
const SLOT_LABEL = { breakfast: 'Frühstück', lunch: 'Mittag', dinner: 'Abend', snack: 'Snack' };
/** @type {[string, string][]} */
const GOALS = [['gain', 'Muskeln aufbauen'], ['keep', 'Gewicht halten'], ['lose', 'Abnehmen']];
/** @param {string} g */
export const goalLabel = (g) => (GOALS.find((x) => x[0] === g) || ['', g])[1];
/** @type {Record<string, string>} */
const ACTIVITY_LABEL = { sitting: 'überwiegend sitzend', light: 'leicht aktiv', active: 'aktiv', very: 'sehr aktiv' };
/** Abrechnungsmodus (genau einer; keine Doppelzählung). @type {Record<string, {label: string, text: string}>} */
const MODES = {
  PAL_INCLUDES_TRAINING: { label: 'Training im Faktor enthalten',
    text: 'Dein Training steckt schon im Faktor für Alltag und Training. Einzelne Einheiten werden nicht zusätzlich gezählt.' },
  BASE_PAL_PLUS_TRAINING: { label: 'Alltag plus einzelne Einheiten',
    text: 'Alltag ohne Sport plus die geschätzte Energie jeder geplanten Einheit aus deinem Trainingsplan. Dafür braucht es einen Trainingsplan mit festen Tagen und Dauer.' },
};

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

/** Trainingstage laut dem EINEN Plan (S.planWeekdays/planSource; der Engine-Plan ersetzt den eigenen Plan). */
export function planSessions() {
  try {
    const source = S.planSource();
    if (!source) return null;
    const weekdays = S.planWeekdays();
    return weekdays.length ? { count: weekdays.length, weekdays, source } : null;
  } catch { return null; }
}

/**
 * Aktivitätswert aus dem Bedarfsrechner: Alltag (profile.activity) + Training pro Woche (aus dem Plan, sonst
 * profile.sessions). Abbildung: NE.palFromActivity (dokumentiert in js/nutrition-engine/energy.js). null = Alltag unbekannt.
 */
export function activityBasis() {
  const p = isObj(nut().profile) ? nut().profile : {};
  if (!Object.prototype.hasOwnProperty.call(NE.ACTIVITY_PAL, p.activity)) return null;
  const plan = planSessions();
  const sessions = plan ? plan.count : Number.isInteger(p.sessions) ? p.sessions : 0;
  const r = /** @type {any} */ (NE.palFromActivity(p.activity, sessions));
  return r.ok ? { ...r, sessionsSource: plan ? plan.source : Number.isInteger(p.sessions) ? 'answer' : 'none' } : null;
}

/**
 * Gespeicherte Einstellungen mit Standardwerten. Genau ein Abrechnungsmodus.
 * Eine Quelle je Angabe (keine doppelte Eingabe, keine widersprüchliche Anzeige):
 *  * Ziel: Bedarfsrechner (state.nutrition.profile.goal); nur ohne Bedarfsrechner-Profil die eigene Einstellung.
 *  * Mahlzeiten pro Tag: Ernährungsplan-Assistent (state.mealPlanAnswers.meals); sonst die eigene Einstellung.
 *  * Größe, Gewicht, Alter, Geschlecht: Bedarfsrechner (targetsInput).
 *  * Aktivitätswert: aus den Bedarfsrechner-Antworten (activityBasis); nur ohne Antwort der gespeicherte bzw. Standardwert.
 *  * Anpassung aus dem Gewichtsverlauf: nur hier (state.nutrition.engineSettings), nur nach Bestätigung.
 */
export function settings() {
  const n = nut();
  const s = isObj(n.engineSettings) ? n.engineSettings : {};
  const prof = isObj(n.profile) ? n.profile : {};
  const mpa = isObj(st().mealPlanAnswers) ? st().mealPlanAnswers : {};
  const goals = GOALS.map((g) => g[0]);
  const meals = (/** @type {any} */ v) => Number.isInteger(v) && v >= 3 && v <= 6;
  const act = activityBasis();
  return {
    mode: s.mode === 'BASE_PAL_PLUS_TRAINING' ? 'BASE_PAL_PLUS_TRAINING' : 'PAL_INCLUDES_TRAINING',
    pal: act ? act.pal : num(s.pal) ? s.pal : 1.6,
    basePal: act ? act.basePal : num(s.basePal) ? s.basePal : 1.5,
    palSource: act ? 'activity' : num(s.pal) ? 'stored' : 'default',
    activity: act,
    goal: goals.includes(prof.goal) ? prof.goal : goals.includes(s.goal) ? s.goal : 'keep',
    goalSource: goals.includes(prof.goal) ? 'profile' : goals.includes(s.goal) ? 'engine' : 'default',
    mealsPerDay: meals(mpa.meals) ? mpa.meals : meals(s.mealsPerDay) ? s.mealsPerDay : 4,
    adjustment: isObj(s.adjustment) && num(s.adjustment.deltaKcal) && s.adjustment.confirmed === true ? s.adjustment : null,
  };
}
/**
 * Einstellungen ändern (auch vom gemeinsamen Coach, N2). Ziel und Mahlzeitenzahl werden in ihrer gemeinsamen Quelle
 * gespeichert (Bedarfsrechner-Profil bzw. Assistenten-Antworten), damit Essen-Tab, Bedarfsrechner, Assistent und Coach
 * dieselbe Angabe zeigen. Zielwechsel: Tagesziel sofort aus demselben Modell neu berechnen und mit Begründung anzeigen
 * (recalcForGoal); eigene Werte bleiben.
 * @param {any} patch
 */
export function setSettings(patch) {
  const before = settings();
  const { goalSource: _g, palSource: _p, activity: _a, ...cur } = before;
  const next = { ...cur, ...patch };
  const n = nut();
  const oldTargets = isObj(n.targets) ? { ...n.targets } : null;
  if (patch.goal !== undefined && isObj(n.profile) && n.profile.goal !== patch.goal) n.profile = { ...n.profile, goal: patch.goal, goalAt: Date.now() };
  if (patch.mealsPerDay !== undefined && isObj(st().mealPlanAnswers)) st().mealPlanAnswers = { ...st().mealPlanAnswers, meals: patch.mealsPerDay };
  n.engineSettings = next;
  U.week = null; U.explainAi = null;
  if (patch.goal !== undefined && patch.goal !== before.goal) recalcForGoal(patch.goal, oldTargets);
  S.save();
  U.rerender();
}
/** Energie-Eingabe: nie pal UND basePal zugleich. @param {any} s */
export const energyInput = (s) => (s.mode === 'BASE_PAL_PLUS_TRAINING' ? { mode: s.mode, basePal: s.basePal } : { mode: s.mode, pal: s.pal });

// ───────────────────────── Eingaben aus der App ─────────────────────────
/**
 * Wochenzusammenfassung des EINEN Trainingsplans: Plan der Trainingsengine (mit Minuten), sonst die Trainingstage des
 * eigenen App-Plans (nur Tagesart), sonst null.
 */
export function trainingSummary() {
  const e = st().azmEngine;
  const plan = isObj(e) && isObj(e.plan) ? e.plan : null;
  if (plan) {
    // Gespeicherter Plan = buildWeekPlan-Ergebnis, Cardio ggf. unter plan.cardio (Blöcke/Slots wie buildConcurrentWeekPlan).
    const c = isObj(plan.cardio) && Array.isArray(plan.cardio.blocks) ? plan.cardio : null;
    const src = c ? { ok: plan.ok, strength: plan, cardioBlocks: c.blocks, slots: Array.isArray(c.slots) ? c.slots : [] } : plan;
    try { const sum = /** @type {any} */ (NE.trainingWeekSummary(src)); if (sum.ok) return sum; } catch { /* weiter mit dem App-Plan */ }
  }
  const ps = planSessions();
  if (!ps) return null;
  const sum = /** @type {any} */ (NE.trainingSummaryFromWeekdays(ps.weekdays));
  return sum.ok ? sum : null;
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

/**
 * Vollständige Engine-Eingabe für planTargets.
 * o.readiness === false: ohne Tagesform (das gespeicherte Tagesziel hängt nicht vom heutigen Check-in ab).
 * o.weight: anderes Gewicht (Vorschau „Ziel neu berechnen“ mit neuer Wiegung).
 * @param {any} s @param {any} access @param {any} [adjustment] @param {{readiness?: boolean, weight?: number}} [o]
 */
export function targetsInput(s, access, adjustment = s.adjustment, o = {}) {
  const p = isObj(nut().profile) ? nut().profile : {};
  const training = trainingSummary();
  const rd = o.readiness === false ? undefined : readiness();
  return {
    profile: { sex: p.sex, age: p.age, height: p.height, weight: num(o.weight) ? o.weight : p.weight, goal: s.goal },
    safety: { flags: safetyFlags(), access: accessInput(access) },
    purpose: 'targets', energy: energyInput(s), mealsPerDay: s.mealsPerDay,
    ...(training ? { training } : {}), ...(rd ? { readiness: rd } : {}),
    ...(training && typeof training.trainingGoal === 'string' ? { trainingGoal: training.trainingGoal } : {}),
    ...(adjustment ? { adjustment: { deltaKcal: adjustment.deltaKcal, confirmed: true } } : {}),
  };
}

// ───────────────────────── Das eine Modell ─────────────────────────
/**
 * Wochenziele des einen Modells (ohne Tagesform). Gesperrt → { ok: false, code: 'SAFETY_BLOCKED' }.
 * @param {any} [s] @param {any} [access] @param {{weight?: number}} [o]
 */
export function model(s = settings(), access = SG.nutritionAccess(S.state, 'targets'), o = {}) {
  if (access.blocked) return { ok: false, code: 'SAFETY_BLOCKED', text: NE.N_TEXTS.SAFETY_BLOCKED, access };
  return /** @type {any} */ (NE.planTargets(targetsInput(s, access, s.adjustment, { readiness: false, ...o })));
}

/** Wochendurchschnitt (nur für Details, Trend und Vergleich). @param {any} r */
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
/** @param {any} r @param {any} s @param {{weight?: number}} [o] */
const originOf = (r, s, o = {}) => {
  const p = isObj(nut().profile) ? nut().profile : {};
  const act = s.activity || null;
  return {
    kind: 'nutrition_engine', engineVersion: r.engineVersion, contractVersion: r.contractVersion, estimated: true, released: false,
    date: S.dayKey(), basis: 'day_type', accounting: r.accounting.mode, goal: s.goal, mealsPerDay: s.mealsPerDay,
    byDayType: byDayType(r), dayTypes: r.days.map((/** @type {any} */ d) => d.dayType), avgKcal: averageTargets(r).kcal,
    pal: r.energy.pal, weight: num(o.weight) ? o.weight : p.weight, activity: act ? act.activity : null, sessions: act ? act.sessions : null,
    adjustmentKcal: s.adjustment ? s.adjustment.deltaKcal : 0,
  };
};
/**
 * Gespeichertes Tagesziel aus dem Modell: Werte für HEUTE (Trainings- oder Ruhetag), Wochentagsarten und beide Tageswerte
 * in origin (js/nutrition.js stellt bei Tageswechsel ohne Neuberechnung auf die passende Tagesart um).
 * @param {any} r @param {any} s @param {{weight?: number}} [o]
 */
export function targetsRecord(r, s, o = {}) {
  const d = r.days[S.weekdayIndex()] || r.days[0];
  return { kcal: d.kcal, protein: d.protein, carbs: d.carbs, fat: d.fat, source: 'engine', at: Date.now(), day: S.dayKey(), origin: originOf(r, s, o) };
}
/** Tagesziel schreiben (nur nach Bestätigung bzw. bestätigtem Zielwechsel). @param {any} r @param {any} s @param {{weight?: number}} [o] */
function writeTargets(r, s, o = {}) {
  const rec = targetsRecord(r, s, o);
  const chk = NR.checkTargets(rec, 'manual');
  if (!chk.ok) return { ok: false, code: 'MACROS_INCONSISTENT' };
  nut().targets = rec;
  return { ok: true, code: 'N1_TARGETS_APPLIED', targets: rec };
}

/** Hinweis nach einer sofort übernommenen Änderung (Zielwechsel); bleibt am selben Tag sichtbar, bis „OK“. @param {any} c */
function setChange(c) { nut().targetsChange = { ...c, day: S.dayKey(), at: Date.now() }; }
/** @returns {any} */
export function currentChange() {
  const c = nut().targetsChange;
  return isObj(c) && c.day === S.dayKey() && !c.dismissed ? c : null;
}
export function dismissChange() { const c = nut().targetsChange; if (isObj(c)) { nut().targetsChange = { ...c, dismissed: true }; S.save({ silent: true }); } U.rerender(); }

/**
 * Zielwechsel (Coach „Bestätigen und übernehmen“ oder Zielauswahl im Essen-Tab): Das Tagesziel wird aus demselben Modell
 * neu berechnet und SOFORT übernommen – der bestätigte Zielwechsel zählt als Bestätigung. Die Änderung wird mit einer
 * Zeile Begründung angezeigt. Eigene Werte bleiben unverändert (nur Hinweis mit „Neu berechnen“).
 * @param {string} goal @param {any} oldTargets
 */
function recalcForGoal(goal, oldTargets) {
  const label = goalLabel(goal);
  if (!oldTargets) return;
  if (oldTargets.source === 'manual') {
    setChange({ kind: 'goal_manual', title: 'Neues Ziel', text: `Dein Ziel ist jetzt „${label}“. Deine eigenen Tageswerte bleiben unverändert.`, reason: 'Eigene Werte ändert AZM nie automatisch. Tippe auf „Neu berechnen“, wenn AZM dein Tagesziel berechnen soll.', offerRecalc: true });
    return;
  }
  const r = model();
  if (!r.ok) {
    setChange({ kind: 'goal_blocked', title: 'Neues Ziel', text: `Für „${label}“ berechnet AZM gerade kein automatisches Tagesziel. Dein bisheriges Tagesziel (${fmt(oldTargets.kcal)} kcal) bleibt.`, reason: r.text || NE.textOf(r.code) || '' });
    return;
  }
  const w = writeTargets(r, settings());
  if (!w.ok) return;
  const to = w.targets.kcal;
  setChange({ kind: 'goal', title: 'Neues Tagesziel', from: oldTargets.kcal, to,
    text: `Dein Tagesziel heute: ${fmt(to)} kcal.`, reason: `Weil dein Ziel jetzt „${label}“ ist: ${fmt(to)} kcal statt ${fmt(oldTargets.kcal)} kcal.` });
}

/**
 * Vorschau für einen Zielwechsel (z. B. im Bestätigungsdialog des Coaches), ändert nichts.
 * null = kein berechnetes Tagesziel (keins, eigene Werte, gesperrt oder Ziel nicht automatisch planbar).
 * @param {string} goal gain|keep|lose @returns {{from: number, to: number, text: string} | null}
 */
export function previewGoal(goal) {
  const t = nut().targets;
  if (!isObj(t) || t.source === 'manual' || !GOALS.some((g) => g[0] === goal)) return null;
  const s = { ...settings(), goal, adjustment: null };
  const r = model(s);
  if (!r.ok) return null;
  const to = targetsRecord(r, s).kcal;
  return { from: t.kcal, to, text: `Dein Tagesziel heute wird dann ${fmt(to)} kcal statt ${fmt(t.kcal)} kcal (Ziel „${goalLabel(goal)}“).` };
}

/** Größe/Gewicht stammen aus dem Bedarfsrechner; neuere Wiegung → Vorschlag ab 1 kg Unterschied (nichts still). */
export function weightBasis() {
  const p = isObj(nut().profile) ? nut().profile : {};
  const bw = Array.isArray(st().bodyweight) ? st().bodyweight.filter((/** @type {any} */ b) => isObj(b) && num(b.kg) && typeof b.date === 'string') : [];
  const last = bw.length ? bw.slice().sort((/** @type {any} */ a, /** @type {any} */ b) => a.date.localeCompare(b.date))[bw.length - 1] : null;
  const profKg = num(p.weight) ? p.weight : null;
  const since = num(p.at) ? S.dayKey(p.at) : null;
  const newer = !!last && profKg !== null && Math.round(last.kg * 10) !== Math.round(profKg * 10) && (!since || last.date > since);
  const delta = newer ? Math.round((last.kg - /** @type {number} */ (profKg)) * 10) / 10 : 0;
  return { profileKg: profKg, profileDate: since, lastKg: last ? last.kg : null, lastDate: last ? last.date : null, differs: newer, delta, suggest: newer && Math.abs(delta) >= 1 };
}
/** Bestehenden Bedarfsrechner öffnen (eine Eingabestelle für Größe, Gewicht, Alter, Ziel). */
export const openQuestionnaire = () => F.runQuestionnaire();

/**
 * Vorschlag „Ziel neu berechnen (neues Gewicht x kg)“: neuere Wiegung weicht um mindestens 1 kg von der Grundlage ab.
 * Nur bei berechneten Zielen (eigene Werte bleiben), nur wenn nicht gesperrt.
 */
export function weightSuggestion() {
  const w = weightBasis();
  if (!w.suggest || w.lastKg === null) return null;
  const t = nut().targets;
  if (!isObj(t) || t.source === 'manual') return null;
  const s = settings();
  const r = model(s, undefined, { weight: w.lastKg });
  if (!r.ok) return null;
  const rec = targetsRecord(r, s, { weight: w.lastKg });
  return { kind: 'weight', kg: w.lastKg, from: t.kcal, to: rec.kcal, title: `Ziel neu berechnen (neues Gewicht ${fmt(w.lastKg, 1)} kg)`,
    text: rec.kcal === t.kcal ? `Dein Tagesziel bliebe bei ${fmt(t.kcal)} kcal, die Grundlage wäre aber aktuell.` : `Neues Tagesziel: ${fmt(rec.kcal)} kcal statt ${fmt(t.kcal)} kcal.`,
    reason: `Deine letzte Wiegung (${fmt(w.lastKg, 1)} kg) weicht um ${fmt(Math.abs(w.delta), 1)} kg von der Grundlage deines Ziels (${fmt(/** @type {number} */ (w.profileKg), 1)} kg) ab.` };
}
/** Nach einem Tipp: Gewicht übernehmen und Tagesziel neu berechnen. */
export function applyWeightSuggestion() {
  const sug = weightSuggestion();
  if (!sug) return { ok: false, code: 'NO_PROPOSAL' };
  const n = nut();
  n.profile = { ...n.profile, weight: sug.kg, weightAt: Date.now(), at: Date.now() };
  const r = model();
  if (!r.ok) { S.save(); U.rerender(); return { ok: false, code: r.code }; }
  const w = writeTargets(r, settings());
  S.save(); U.rerender();
  if (w.ok) toast(`Tagesziel neu berechnet: ${fmt(w.targets.kcal)} kcal`);
  return w;
}

/**
 * Unterschied zwischen gespeichertem Tagesziel und dem einen Modell (ältere Berechnung, geänderte Angaben, geänderter
 * Trainingsplan). Nur Vorschlag; übernommen wird erst nach einem Tipp (applyUpdate). Eigene Werte: kein Vorschlag.
 */
export function pendingUpdate() {
  const t = nut().targets;
  if (!isObj(t) || t.source === 'manual' || t.bariatric === true) return null;
  const s = settings();
  const r = model(s);
  if (!r.ok) return null;
  const rec = targetsRecord(r, s);
  const legacy = !(t.source === 'engine' && isObj(t.origin) && t.origin.kind === 'nutrition_engine');
  const same = ['kcal', 'protein', 'carbs', 'fat'].every((k) => t[k] === /** @type {any} */ (rec)[k]);
  if (!legacy && same) return null;
  const o = legacy ? {} : t.origin;
  const p = isObj(nut().profile) ? nut().profile : {};
  const ps = planSessions();
  let reason = 'Weil sich deine Angaben geändert haben.';
  if (legacy) reason = 'AZM rechnet jetzt mit einem einzigen Modell aus deinen Angaben. Dein bisheriges Ziel stammt aus einer älteren Berechnung.';
  else if (o.goal !== s.goal) reason = `Weil dein Ziel jetzt „${goalLabel(s.goal)}“ ist.`;
  else if (num(o.weight) && num(p.weight) && o.weight !== p.weight) reason = `Weil dein Gewicht jetzt ${fmt(p.weight, 1)} kg ist (vorher ${fmt(o.weight, 1)} kg).`;
  else if (!Array.isArray(o.dayTypes)) reason = 'Weil sich dein Tagesziel jetzt nach Trainings- und Ruhetagen richtet.';
  else if (o.dayTypes.join() !== rec.origin.dayTypes.join() || (o.sessions !== rec.origin.sessions && ps)) reason = ps ? `Weil dein Trainingsplan jetzt ${ps.count} Trainingstage pro Woche hat.` : 'Weil sich dein Trainingsplan geändert hat.';
  else if (o.pal !== rec.origin.pal) reason = 'Weil sich deine Angabe zum Alltag geändert hat.';
  else if ((o.adjustmentKcal || 0) !== (rec.origin.adjustmentKcal || 0)) reason = 'Weil sich die bestätigte Anpassung geändert hat.';
  return { kind: 'update', legacy, from: t.kcal, to: rec.kcal, title: 'Tagesziel aktualisieren',
    text: rec.kcal === t.kcal ? `Dein Tagesziel bleibt bei ${fmt(rec.kcal)} kcal, Eiweiß, Kohlenhydrate und Fett ändern sich leicht.` : `Neues Tagesziel: ${fmt(rec.kcal)} kcal statt ${fmt(t.kcal)} kcal.`, reason };
}
/** Nach einem Tipp: Tagesziel aus dem Modell übernehmen. */
export function applyUpdate() {
  const access = SG.nutritionAccess(S.state, 'targets');
  if (access.blocked) { SG.showNutritionBlock(access); return { ok: false, code: 'SAFETY_BLOCKED' }; }
  const s = settings();
  const r = model(s, access);
  if (!r.ok) { setMsg('block', r.code, r.text || r.code); U.rerender(); return { ok: false, code: r.code }; }
  const w = writeTargets(r, s);
  S.save(); U.rerender();
  if (w.ok) toast(`Tagesziel übernommen: ${fmt(w.targets.kcal)} kcal`);
  return w;
}

/**
 * Trend-Vorschlag (±100 kcal, nur nach Bestätigung). Grundlage: Wochendurchschnitt des gespeicherten Ziels.
 * @param {any} [r] Modell-Ergebnis @param {any} [s]
 */
export function trendFor(r = model(), s = settings()) {
  if (!r || !r.ok) return null;
  const t = nut().targets;
  const cur = isObj(t) && isObj(t.origin) && num(t.origin.avgKcal) ? t.origin.avgKcal : isObj(t) && num(t.kcal) ? t.kcal : averageTargets(r).kcal;
  return /** @type {any} */ (NE.analyzeTrend({ goal: s.goal, asOf: S.dayKey(), currentTargetKcal: cur, estimatedTee: r.energy.avgTee, weights: weightsFromApp(), intake: intakeFromApp() }));
}

/**
 * Höchstens EIN Vorschlag für den Essen-Tab (und eine Zeile für die Startseite), deterministisch. Reihenfolge:
 *  1. eben übernommene Änderung (Zielwechsel) – muss sichtbar sein, weil sie sofort galt
 *  2. neue Wiegung ≥ 1 kg → „Ziel neu berechnen (neues Gewicht x kg)“
 *  3. Tagesziel weicht vom Modell ab (ältere Berechnung, Ziel/Plan/Angaben geändert) → „Tagesziel aktualisieren“
 *  4. Gewichtsverlauf → Anpassung ±100 kcal (Bestätigung im bestehenden Dialog)
 *  5. Rest für heute: Eiweiß bzw. Kalorien mit Lebensmittelbeispiel (F.intakeHint)
 * Gesperrt (Safety) → nur 1., sonst nichts.
 * @returns {null | {kind: string, title: string, text: string, reason: string, action?: {label: string, run: () => void, code: string}, dismiss?: () => void}}
 */
export function suggestion() {
  const ch = currentChange();
  if (ch) return { kind: ch.kind, title: ch.title || 'Neues Tagesziel', text: ch.text, reason: ch.reason,
    action: ch.offerRecalc ? { label: 'Neu berechnen', code: 'nutri-recalc', run: () => { dismissChange(); F.runQuestionnaire(); } } : undefined, dismiss: dismissChange };
  const access = SG.nutritionAccess(S.state, 'targets');
  if (access.blocked) return null;
  const ws = weightSuggestion();
  if (ws) return { ...ws, action: { label: 'Ziel neu berechnen', code: 'nutri-weight-apply', run: () => applyWeightSuggestion() } };
  const up = pendingUpdate();
  if (up) return { ...up, action: { label: 'Übernehmen', code: 'nutri-update-apply', run: () => applyUpdate() } };
  const s = settings();
  const r = model(s, access);
  const tr = trendFor(r, s);
  if (tr && tr.code === 'TREND_PROPOSAL' && tr.proposal) {
    const d = tr.proposal.deltaKcal;
    return { kind: 'trend', title: `Kalorienziel ${d > 0 ? '+' : '−'}${fmt(Math.abs(d))} kcal pro Tag?`,
      text: `Dein Gewicht entwickelt sich ${d > 0 ? 'schneller nach unten' : 'schneller nach oben'} als für „${goalLabel(s.goal)}“ vorgesehen.`,
      reason: `Gewichtsverlauf: ${fmt(tr.rate.observedPctPerWeek, 2)} % pro Woche, vorgesehen ${fmt(tr.rate.min, 2)} bis ${fmt(tr.rate.max, 2)} %. Die Änderung gilt erst nach deiner Bestätigung.`,
      action: { label: 'Anpassung prüfen …', code: 'n1-trend-accept', run: () => confirmTrend(tr, s) } };
  }
  const hint = F.intakeHint();
  return hint ? { kind: 'meal', title: 'Für heute', text: hint.text, reason: hint.reason } : null;
}

// ───────────────────────── Abschnitt ─────────────────────────
/** @param {'food'|'mealplan'} where */
export function section(where) {
  if (where !== 'food') return null;
  try { return foodSection(); } catch (e) {
    console.error(e);
    return card('N1_ERROR', h('p', { class: 'small warn' }, 'Die Details zu deinem Tagesziel können gerade nicht angezeigt werden. Dein Tagebuch bleibt nutzbar.'));
  }
}

function foodSection() {
  const wrap = h('div', { class: 'stack', 'data-n1': 'food', 'data-n1-test-foods': NUTRITION_TEST_FOODS ? '1' : '0' });
  const s = settings();
  // Ein einziger, dezenter Hinweis statt interner Kennzeichnung.
  wrap.append(h('p', { class: 'small muted', 'data-code': 'N1_BANNER' }, N1_BANNER));
  // Rückmeldung genau einmal anzeigen (nächstes Neuzeichnen blendet sie aus).
  if (U.msg) { wrap.append(h('p', { class: `small ${U.msg.kind === 'ok' ? 'ok' : 'warn'}`, 'data-n1-msg': U.msg.code }, U.msg.text)); U.msg = null; }
  const access = SG.nutritionAccess(S.state, 'targets');
  if (access.blocked) { wrap.append(blockedCard('N1_TARGETS', access, 'targets')); return wrap; }
  const r = model(s, access);
  // Eingeklappt: nur „So entsteht dein Ziel“ + „Details“. Wochenübersicht, Einstellungen, Mahlzeitenplan und Verlauf in den Details.
  if (!U.details) {
    wrap.append(summaryCard(r));
    return wrap;
  }
  wrap.append(targetsCard(r, s, access));
  wrap.append(mealCard(r, s));
  wrap.append(trendCard(r, s));
  wrap.append(detailsButton());
  return wrap;
}
const detailsButton = () => h('button', { class: 'btn ghost block small', 'data-action': 'n1-details', 'data-open': U.details ? '1' : '0', onclick: () => { U.details = !U.details; U.rerender(); } },
  U.details ? 'Details ausblenden' : 'Details');
/** Eingeklappte Kurzfassung (das Tagesziel selbst steht oben im Essen-Tab). @param {any} r */
function summaryCard(r) {
  const c = h('div', { class: 'card stack', 'data-code': 'N1_SUMMARY', 'data-n1-state': r.ok ? 'OK' : r.code });
  if (!r.ok) { c.append(engineText(r.code, r.text, 'warnbox')); c.append(detailsButton()); return c; }
  c.append(h('p', { class: 'small muted' }, `So entsteht dein Ziel: Grundumsatz aus Größe, Gewicht, Alter und Geschlecht, mal einem Faktor für Alltag und Training (${fmt(r.energy.pal, 1)}), angepasst an dein Ziel.`),
    detailsButton());
  return c;
}

/** Safety-Sperre: verbindlicher Engine-Text + bestehende Safety-Anzeige (keine Umgehung). @param {string} code @param {any} access @param {string} purpose */
function blockedCard(code, access, purpose) {
  return h('div', { class: 'card stack', 'data-code': code, 'data-n1-state': 'SAFETY_BLOCKED', 'data-nutrition-code': access.code, 'data-nutrition-category': access.category },
    h('h2', {}, purpose === 'targets' ? 'Automatisches Tagesziel' : 'Mahlzeitenplan'),
    engineText('SAFETY_BLOCKED', NE.N_TEXTS.SAFETY_BLOCKED, 'warnbox'),
    h('button', { class: 'btn block', 'data-action': 'n1-safety-info', onclick: () => SG.showNutritionBlock(access) }, 'Sicherheitshinweis anzeigen'));
}

// ───────────────────────── Ziele (Details) ─────────────────────────
/** @param {any} r @param {any} s @param {any} access */
function targetsCard(r, s, access) {
  const c = h('div', { class: 'card stack', 'data-code': 'N1_TARGETS', 'data-n1-state': r.ok ? 'OK' : r.code, 'data-accounting': s.mode });
  c.append(h('h2', {}, 'So entsteht dein Tagesziel'));
  c.append(activityNote(s));
  if (s.mode === 'BASE_PAL_PLUS_TRAINING') c.append(h('p', { class: 'small muted', 'data-n1-mode-text': s.mode }, MODES[s.mode].text),
    h('button', { class: 'btn small block', 'data-mode': 'PAL_INCLUDES_TRAINING', onclick: () => setSettings({ mode: 'PAL_INCLUDES_TRAINING' }) }, 'Einfache Berechnung verwenden'));
  else c.append(h('p', { class: 'small muted', 'data-n1-mode-text': s.mode }, MODES[s.mode].text));
  c.append(h('div', { class: 'group-label' }, 'Ziel'),
    goalControl(s),
    h('div', { class: 'group-label' }, 'Mahlzeiten pro Tag'),
    h('div', { class: 'chips' }, MEAL_COUNTS.map((m) => chip(String(m), s.mealsPerDay === m, () => setSettings({ mealsPerDay: m }), { 'data-meals': String(m) }))),
    basisNote());

  if (!r.ok) {
    c.append(engineText(r.code, r.text, 'warnbox'));
    if (['MISSING_SAFETY_INFO', 'NOT_SUPPORTED', 'MINOR', 'INVALID_INPUT'].includes(r.code)) c.append(h('button', { class: 'btn primary block', 'data-action': 'n1-questionnaire', onclick: () => F.runQuestionnaire() }, 'Angaben im Bedarfsrechner prüfen'));
    if (r.code === 'GOAL_NOT_ALLOWED') c.append(h('button', { class: 'btn block', 'data-action': 'n1-goal-keep', onclick: () => setSettings({ goal: 'keep', adjustment: null }) }, '„Gewicht halten“ wählen'));
    if (r.code === 'ADJUSTMENT_REJECTED') c.append(h('button', { class: 'btn block', 'data-action': 'n1-adjust-reset', onclick: () => setSettings({ adjustment: null }) }, 'Anpassung zurücksetzen'));
    if (r.code === 'SAFETY_BLOCKED' && access.category === 'off') c.append(h('p', { class: 'small muted', 'data-n1-off': '1' }, 'Die Sicherheitsprüfung im Browser ist nicht aktiv. Ohne sie berechnet AZM keine automatischen Ziele.'));
    if (r.code === 'TRAINING_SUMMARY_REQUIRED' && s.mode === 'BASE_PAL_PLUS_TRAINING') c.append(h('p', { class: 'small muted' }, 'Mit „Einfache Berechnung verwenden“ zählt dein Training im Faktor.'));
    return c;
  }
  const e = r.energy;
  c.append(h('div', { class: 'stack', 'data-n1-energy': '1' },
    h('div', { class: 'row between small' }, h('span', {}, 'Grundumsatz'), h('span', { 'data-n1-bmr': String(e.bmr) }, `${fmt(e.bmr)} kcal · geschätzt`)),
    h('div', { class: 'row between small' }, h('span', {}, `Bedarf mit Alltag und Training (× ${fmt(e.pal, 1)})`), h('span', { 'data-n1-tee': String(e.avgTee) }, `${fmt(e.avgTee)} kcal/Tag · geschätzt`)),
    e.goalDeltaKcal ? h('div', { class: 'row between small' }, h('span', {}, `Für dein Ziel „${goalLabel(s.goal)}“`), h('span', {}, `${e.goalDeltaKcal > 0 ? '+' : ''}${fmt(e.goalDeltaKcal)} kcal`)) : null));
  const training = trainingSummary();
  c.append(h('p', { class: 'small muted', 'data-n1-training': training && training.weekdaysKnown ? 'plan' : 'none' },
    training && training.weekdaysKnown ? 'Trainings- und Ruhetage aus deinem Trainingsplan.' : 'Kein Trainingsplan mit festen Tagen – alle Tage bekommen dasselbe Ziel.'));
  // Wochenübersicht je Tag (Index = Wochentag, 0 = Montag).
  const avg = averageTargets(r);
  c.append(h('div', { class: 'stack', 'data-n1-days': '1' }, r.days.map((/** @type {any} */ d, /** @type {number} */ i) => h('div', { class: `row between small ${i === S.weekdayIndex() ? 'strong' : ''}`, 'data-day': String(i), 'data-day-type': d.dayType },
    h('span', {}, h('strong', {}, DAYS_SHORT[i]), ` · ${DAY_TYPE[d.dayType]}`),
    h('span', {}, `${fmt(d.kcal)} kcal · E ${d.protein} · KH ${d.carbs} · F ${d.fat} g`)))));
  c.append(h('p', { class: 'small muted', 'data-n1-avg': String(avg.kcal) }, `Im Schnitt ${fmt(avg.kcal)} kcal pro Tag · Ballaststoffe mindestens ${r.days[0].fiber} g · alle Werte geschätzt`));
  // Verbindliche Engine-Texte (alle Codes).
  c.append(h('div', { class: 'stack', 'data-n1-explanations': r.codes.join(' ') }, r.explanations.map((/** @type {any} */ x) => engineText(x.code, x.text, 'muted'))));
  if (NUTRITION_AI_CLIENT) c.append(aiExplain(r, access));
  c.append(sourcesBlock(r));
  const t = nut().targets;
  const up = pendingUpdate();
  const current = isObj(t) && t.source === 'manual' ? 'manual' : isObj(t) && !up ? 'engine' : t ? 'other' : 'none';
  c.append(h('p', { class: 'small muted', 'data-n1-current': current },
    current === 'engine' ? 'Dein Tagesziel oben kommt aus dieser Berechnung.' : current === 'manual' ? 'Oben stehen deine eigenen Werte. Sie bleiben, bis du übernimmst.' : t ? 'Dein Tagesziel oben stammt aus einer älteren Berechnung. Es bleibt, bis du übernimmst.' : 'Du hast noch kein Tagesziel.'));
  if (current !== 'engine') c.append(h('button', { class: 'btn primary block', 'data-action': 'n1-apply', onclick: () => confirmApply(r, s) }, 'Als Tagesziel übernehmen …'));
  return c;
}

/** Alltag und Training in Alltagssprache (keine Fachbegriffe). @param {any} s */
function activityNote(s) {
  const a = s.activity;
  if (!a) return h('div', { class: 'list-row small', 'data-n1-activity': 'unknown' },
    h('span', { class: 'grow' }, `Alltag noch nicht angegeben – gerechnet wird mit einem mittleren Faktor (${fmt(s.pal, 1)}).`),
    h('button', { class: 'btn small', 'data-action': 'n1-activity', onclick: () => F.runQuestionnaire() }, 'angeben'));
  const src = a.sessionsSource === 'engine' || a.sessionsSource === 'custom' ? ' (aus deinem Trainingsplan)' : a.sessionsSource === 'answer' ? ' (deine Angabe)' : '';
  return h('div', { class: 'list-row small', 'data-n1-activity': a.activity, 'data-n1-pal': String(a.pal), 'data-sessions-source': a.sessionsSource },
    h('span', { class: 'grow' }, `Alltag ${ACTIVITY_LABEL[a.activity]}, ${a.sessions} Trainingstag${a.sessions === 1 ? '' : 'e'} pro Woche${src} → Faktor ${fmt(a.pal, 1)}`));
}

/**
 * Ziel: mit gemeinsamem Coach nur Anzeige + „ändern“ (eine Eingabestelle für Training und Ernährung), sonst Auswahl.
 * Gespeichert wird immer im Bedarfsrechner-Profil (settings/setSettings). @param {any} s
 */
function goalControl(s) {
  const label = goalLabel(s.goal);
  if (AZM_COACH_UI) return h('div', { class: 'list-row small', 'data-n1-goal': s.goal, 'data-goal-source': s.goalSource },
    h('span', { class: 'grow' }, label, h('span', { class: 'muted' }, s.goalSource === 'profile' ? ' · aus dem Bedarfsrechner' : '')),
    h('a', { class: 'btn small', href: '#/settings', 'data-action': 'n1-goal-change' }, 'ändern'));
  return h('div', { class: 'stack' },
    h('div', { class: 'chips' }, GOALS.map(([k, l]) => chip(l, s.goal === k, () => setSettings({ goal: k, adjustment: null }), { 'data-goal': k }))),
    s.goalSource === 'profile' ? h('p', { class: 'small muted', 'data-goal-source': 'profile' }, 'Gleiches Ziel wie im Bedarfsrechner – eine Änderung gilt für beide.') : null);
}
function basisNote() {
  const w = weightBasis();
  if (w.profileKg === null) return null;
  return h('div', { class: 'stack', 'data-n1-basis': w.differs ? 'differs' : 'ok' },
    h('p', { class: 'small muted' }, `Berechnet mit ${fmt(w.profileKg, 1)} kg und deinen weiteren Angaben aus dem Bedarfsrechner.`),
    w.differs ? h('div', { class: 'list-row small' }, h('span', { class: 'grow warn' }, `Letzte Wiegung: ${fmt(/** @type {number} */ (w.lastKg), 1)} kg.`),
      w.suggest && weightSuggestion() ? h('button', { class: 'btn small', 'data-action': 'n1-basis-update', onclick: () => applyWeightSuggestion() }, 'Ziel neu berechnen')
        : h('button', { class: 'btn small', 'data-action': 'n1-basis-update', onclick: () => F.runQuestionnaire() }, 'ändern')) : null);
}

/** @param {any} r @param {any} s */
function confirmApply(r, s) {
  const rec = targetsRecord(r, s);
  const bt = byDayType(r);
  openSheet('Tagesziel übernehmen?', (/** @type {() => void} */ close) => h('div', { class: 'stack', 'data-code': 'N1_APPLY_CONFIRM' },
    h('p', {}, `Dein Tagesziel heute: ${fmt(rec.kcal)} kcal · ${rec.protein} g Eiweiß · ${rec.carbs} g Kohlenhydrate · ${rec.fat} g Fett.`),
    bt.training && bt.rest ? h('p', { class: 'small muted' }, `An Trainingstagen ${fmt(bt.training.kcal)} kcal, an Ruhetagen ${fmt(bt.rest.kcal)} kcal. AZM stellt jeden Tag automatisch auf den passenden Wert um.`) : null,
    engineText('OK_ESTIMATED', NE.N_TEXTS.OK_ESTIMATED, 'muted'),
    h('p', { class: 'small muted' }, 'Dein bisheriges Tagesziel wird ersetzt. Eigene Werte kannst du danach jederzeit wieder eintragen.'),
    h('button', { class: 'btn primary block', 'data-action': 'n1-apply-confirm', onclick: () => { close(); applyTargets(r, s); } }, 'Übernehmen'),
    h('button', { class: 'btn block', 'data-action': 'n1-apply-cancel', onclick: close }, 'Abbrechen')));
}
/** Nach Bestätigung: Ziel schreiben, Herkunft festhalten (auch vom Coach, N2). @param {any} r @param {any} s @returns {{ok: boolean, code: string}} */
export function applyTargets(r, s) {
  // Erneute Prüfung unmittelbar vor dem Schreiben (Lage kann sich geändert haben).
  const access = SG.nutritionAccess(S.state, 'targets');
  if (access.blocked) { SG.showNutritionBlock(access); return { ok: false, code: 'SAFETY_BLOCKED' }; }
  const fresh = model(settings(), access);
  if (!fresh.ok) { setMsg('block', fresh.code, fresh.text || fresh.code); U.rerender(); return { ok: false, code: fresh.code }; }
  // C-178: eigener Status 'engine' (js/nutrition.js targetsStatus); die Herkunft steht in origin.
  const w = writeTargets(fresh, settings());
  if (!w.ok) { setMsg('block', 'MACROS_INCONSISTENT', NE.N_TEXTS.MACROS_INCONSISTENT); U.rerender(); return { ok: false, code: 'MACROS_INCONSISTENT' }; }
  S.save();
  setMsg('ok', 'N1_TARGETS_APPLIED', 'Tagesziel übernommen (Schätzung).');
  U.rerender();
  return { ok: true, code: 'N1_TARGETS_APPLIED' };
}
/** @param {string} kind @param {string} code @param {string} text */
function setMsg(kind, code, text) { U.msg = { kind, code, text }; }

/** Quellen mit Prüfstatus; Produkt-Heuristiken (H_DEV) und Mikronährstoff-Referenzen. @param {any} r */
function sourcesBlock(r) {
  const params = /** @type {Record<string, any>} */ (NE.PARAMS);
  const hdev = r.paramIds.filter((/** @type {string} */ id) => params[id] && params[id].hDev);
  const micros = r.micros && r.micros.ok ? r.micros.items : [];
  return h('details', { class: 'stack', 'data-code': 'N1_SOURCES' },
    h('summary', { class: 'small' }, `Quellen und Annahmen (${r.sources.length} Quellen, ${hdev.length} Annahmen von AZM)`),
    r.sources.map((/** @type {string} */ id) => {
      const src = /** @type {any} */ (NE.sourceById(id));
      if (!src) return null;
      const label = /** @type {Record<string, string>} */ (NE.STATUS_LABEL)[src.status];
      return h('div', { class: 'small', 'data-source': id, 'data-status': src.status },
        h('div', {}, src.citation.length > 140 ? src.citation.slice(0, 137) + '…' : src.citation), h('div', { class: src.status === 'CITED_NOT_VERIFIED' ? 'warn' : 'muted' }, label));
    }),
    hdev.length ? h('div', { class: 'small muted', 'data-n1-hdev': hdev.join(' ') }, `${hdev.length} Annahme${hdev.length === 1 ? '' : 'n'} von AZM ohne eigene Quelle`) : null,
    micros.length ? h('div', { class: 'group-label' }, 'Referenzwerte Mikronährstoffe (Orientierung, keine Supplementempfehlung)') : null,
    micros.map((/** @type {any} */ m) => h('div', { class: 'row between small', 'data-micro': m.key, 'data-status': m.status },
      h('span', {}, m.label), h('span', { class: m.unverified ? 'warn' : 'muted' }, `${m.kind === 'max' ? 'höchstens ' : ''}${m.value === null ? '–' : fmt(m.value, m.value % 1 ? 1 : 0)} ${m.unit} · ${m.display}`))));
}

// ───────────────────────── KI-Zusatz (nur Schalter, simuliert) ─────────────────────────
/** Simulierter Adapter (kein Netz): Erklärung ohne Zahlen bzw. erste Kandidaten-ID. @param {any} ctx */
const simulatedModel = (ctx) => (ctx.task === 'nutrition_explanation'
  ? { text: 'Kurz erklärt: Die Ziele sind Schätzungen aus Formeln. Training und Ruhetage werden nur auf eine Weise gezählt. Maßgeblich ist der berechnete Text.', referencedCodes: [ctx.payload.decision] }
  : { selectedCandidateId: ctx.payload.candidates[0].candidateId, rationaleCodes: ['VARIETY'], text: 'Diese Variante bringt etwas Abwechslung in die Woche.' });
const safetyRevision = () => { const p = nut().profile; return `nutrition-local:${isObj(p) && num(p.at) ? p.at : 0}`; };
/** @param {any} r @param {any} access */
function aiExplain(r, access) {
  const box = h('div', { class: 'stack', 'data-code': 'N1_AI_EXPLAIN' });
  if (U.explainAi && U.explainAi.key === r.codes.join(' ')) {
    const x = U.explainAi.step;
    box.append(x.used ? h('p', { class: 'small muted', 'data-n1-ai': 'used' }, h('strong', {}, AI_EXTRA_LABEL + ': '), x.result.text)
      : h('p', { class: 'small muted', 'data-n1-ai': x.code }, 'Keine KI-Erklärung – es gilt der berechnete Text.'));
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
  const c = h('div', { class: 'card stack', 'data-code': 'N1_MEALS' }, h('h2', {}, 'Mahlzeitenplan (Vorschlag)'));
  if (!r.ok) { c.setAttribute('data-n1-state', 'NO_TARGETS'); c.append(h('p', { class: 'small muted' }, 'Für einen Mahlzeitenplan braucht es ein gültiges Tagesziel (siehe oben).')); return c; }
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
  c.append(h('p', { class: 'small muted' }, 'Aus deinem Tagesziel und deinen Ausschlüssen berechnet. Alle Mengen und Nährwerte sind geschätzt.'));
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
  if (plan.dataStatus !== 'released') c.append(h('p', { class: 'small warn', 'data-n1-data-status': plan.dataStatus }, fd.label === 'sim' ? 'Simulierte Testlebensmittel – keine echten Nährwerte.' : 'Lebensmitteldaten: noch nicht geprüft (nur Testbetrieb).'));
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
    box.append(h('p', { class: 'small muted' }, `${DAYS[di]} · ${SLOT_LABEL[meal.slot] || meal.slot}: Jede Alternative wurde von AZM gegen dein Tagesziel und deine Ausschlüsse geprüft. Mengen geschätzt.`));
    if (!alts.ok) { box.append(h('p', { class: 'small warnbox', 'data-n1-text': alts.code }, mealText(alts.code))); return box; }
    if (NUTRITION_AI_CLIENT) {
      if (ai) box.append(ai.used ? h('p', { class: 'small muted', 'data-n1-ai': 'used', 'data-n1-ai-pick': ai.result.selectedCandidateId }, h('strong', {}, AI_EXTRA_LABEL + ': '), ai.text || 'Auswahl ohne Begründung.')
        : h('p', { class: 'small muted', 'data-n1-ai': ai.code }, 'Keine KI-Auswahl – die berechnete Liste gilt.'));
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
    name: 'Wochenplan (Vorschlag)',
    summary: `Geschätzt aus deinem Tagesziel.${test ? fd.label === 'sim' ? ' Testbetrieb: simulierte Lebensmittel.' : ' Testbetrieb: ungeprüfte Lebensmitteldaten.' : ''}`,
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
    h('p', {}, 'Der Wochenplan wird als dein Ernährungsplan gespeichert (mit Einkaufsliste). Alle Mengen und Nährwerte sind geschätzt.'),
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
  if (!r.ok) { c.setAttribute('data-n1-state', 'NO_TARGETS'); c.append(h('p', { class: 'small muted' }, 'Die Auswertung braucht ein gültiges Tagesziel (siehe oben).')); return c; }
  const t = nut().targets;
  const cur = isObj(t) && isObj(t.origin) && num(t.origin.avgKcal) ? t.origin.avgKcal : isObj(t) && num(t.kcal) ? t.kcal : averageTargets(r).kcal;
  const intake = intakeFromApp();
  const tr = /** @type {any} */ (trendFor(r, s));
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
    h('div', { class: 'row between small' }, h('span', {}, 'Bedarf und Ziel im Schnitt'), h('span', { class: 'muted' }, `${fmt(r.energy.avgTee)} / ${fmt(cur)} kcal · geschätzt`)),
    h('p', { class: 'small muted' }, `Dokumentiert = von dir eingetragen; geschätzt = berechnet. Nur dokumentierte Werte zählen. Ein Tag gilt als vollständig, wenn mindestens ${H_DEV_COMPLETE_DAY_MEALS} Mahlzeiten eingetragen sind (Annahme von AZM).${aiDays ? ` ${aiDays} Tag(e) enthalten Einträge aus Foto/Text-Analyse.` : ''}`)));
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
    h('p', { class: 'small muted' }, 'Dein berechnetes Tagesziel wird mit angepasst; eigene Werte bleiben.'),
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
  const res = /** @type {any} */ (NE.planTargets(targetsInput(s, access, adj, { readiness: false })));
  if (!res.ok) { setMsg('block', res.code, res.text || res.code); U.rerender(); return { ok: false, code: res.code }; }
  const { goalSource: _g, palSource: _p, activity: _a, ...cur } = settings();
  nut().engineSettings = { ...cur, adjustment: adj };
  const t = nut().targets;
  // Berechnetes Tagesziel wird mit angepasst; eigene Werte (manual) bleiben unverändert.
  if (isObj(t) && t.source !== 'manual') writeTargets(res, settings());
  S.save(); U.week = null;
  setMsg('ok', 'ADJUSTMENT_APPLIED', NE.N_TEXTS.ADJUSTMENT_APPLIED);
  U.rerender();
  return { ok: true, code: 'ADJUSTMENT_APPLIED' };
}

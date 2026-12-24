// AZM 2.0 N2 – Gemeinsamer AZM-Coach (Training + Ernährung) in der BESTEHENDEN Navigation: Karte auf Start und Fortschritt,
// Ansicht #/coach. Wird nur bei AZM_COACH_UI (js/n2-dev-config.js) per import() aus js/app.js geladen.
//
// Grundsätze:
//  * Die Engines entscheiden (Trainingsengine, Ernährungsengine); der Coach (js/azm-coach/) bündelt, ordnet und löst Widersprüche.
//    Verbindliche Texte stammen aus den Engines; Coach-Texte sind Überschriften (Entwurf).
//  * Keine doppelten Eingaben: gespeicherte Einstellungen (state.nutrition.engineSettings, state.azmEngine.request) werden
//    wiederverwendet; das gemeinsame Ziel wird daraus vorbelegt.
//  * Nichts ohne Bestätigung: jeder umsetzbare Vorschlag läuft über einen Bestätigungsdialog (confirmSheet) und dann über
//    die BESTEHENDEN Wege (Training: azm-engine-ui → azm-integration commitPlan; Ernährung: nutrition-engine-ui).
//  * Safety zuerst: offene Sicherheitslage → nur der Hinweis, keine anderen Vorschläge.
//  * Kein Netz, keine KI.
// Alle Anzeigetexte dieses Moduls: ENTWURF (fachlich/sprachlich ungeprüft).
import { h, confirmSheet } from './ui.js';
import * as S from './store.js';
import * as SG from './safety-gate.js';
import * as CO from './azm-coach/index.js';
import * as NE from './nutrition-engine/index.js';
import * as EUI from './azm-engine-ui.js';
import * as NUI from './nutrition-engine-ui.js';

export const N2_BANNER = 'AZM Coach · Schätzung, keine ärztliche Beratung';
const DAYS_SHORT = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const DAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
/** @type {Record<string, string>} */
const TYPE_LABEL = { full_a: 'Ganzkörper A', full_b: 'Ganzkörper B', full_c: 'Ganzkörper C', upper_a: 'Oberkörper A', upper_b: 'Oberkörper B', lower_a: 'Unterkörper A', lower_b: 'Unterkörper B', push: 'Drücken', pull: 'Ziehen', legs: 'Beine' };
/** @type {Record<string, string>} */
const KIND_LABEL = { rest: 'Ruhetag', strength_only: 'Kraft', cardio_only: 'Ausdauer', combined: 'Kraft + Ausdauer', unknown: 'Tage offen', none: 'kein Intelligenter Plan' };
/** @type {Record<string, string>} */
const DAY_TYPE = { training: 'Trainingstag', rest: 'Ruhetag' };
/** @type {Record<string, string>} */
const SOURCE_LABEL = { training: 'Training', nutrition: 'Ernährung', safety: 'Sicherheit', coach: 'Coach' };
/** @type {Record<string, string>} */
const BASIS = { documented: 'dokumentiert', derived: 'aus dokumentierten Werten berechnet', estimated: 'geschätzt' };
/** @type {Record<string, string>} */
const PERF_LABEL = { improving: 'Verbesserung beobachtet', dropping: 'Leistungsrückgang beobachtet', mixed: 'gemischtes Bild', stable: 'stabil', insufficient: 'noch zu wenig vergleichbare Einheiten' };
/** @type {Record<string, string>} */
const GOAL_LABEL_T = { hypertrophy: 'Muskelaufbau', max_strength: 'Kraft', general_fitness: 'Fit & gesund', local_endurance: 'Kraftausdauer' };
/** @type {Record<string, string>} */
const GOAL_LABEL_N = { gain: 'Muskeln aufbauen', keep: 'Gewicht halten', lose: 'Abnehmen' };

/** Modulzustand (flüchtig). @type {any} */
const U = { rerender: () => {}, goal: null, tgoal: null, ngoal: null, msg: null, busy: false, goalOpen: false };

/** @param {{ rerender: () => void }} o */
export function init(o) {
  U.rerender = o && typeof o.rerender === 'function' ? o.rerender : U.rerender;
  // Dialoge der Trainingsengine (Check-in, Ausdauer, Phasenende) zeichnen auch ohne AZM_ENGINE_UI neu.
  EUI.ensureRerender(() => U.rerender());
  // Die bestehenden Module (azm-engine-ui, nutrition-engine-ui) behalten ihre eigene Initialisierung durch app.js/nutrition.js;
  // der Coach zeichnet nach jeder Übernahme selbst neu.
}

const isObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (/** @type {any} */ v) => typeof v === 'number' && Number.isFinite(v);
const fmt = (/** @type {number} */ v, d = 0) => Number(v).toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const st = () => /** @type {any} */ (S.state);
/** @param {string} kind @param {string} text */
const basisTag = (kind, text = BASIS[kind]) => h('span', { class: 'pill', 'data-basis': kind }, text);

/** Abschnitt für Start, Fortschritt oder die Coach-Ansicht. @param {'home'|'progress'|'view'} where @returns {HTMLElement|null} */
export function section(where) {
  try {
    const m = model();
    // Beta-Wunsch Hussein (14.12.): Coach fragt einmal nach dem Ziel (Start), danach kein eigener Bereich mehr –
    // Vorschläge erscheinen dort, wo sie hingehören (Training bzw. Essen); Ziel ändern im Profil.
    if (where === 'home') return st().settings && st().settings.coachAsked ? null : onboardingCard(m);
    if (where === 'progress') return null;
    if (where === 'training') return contextCard(m, 'training');
    if (where === 'food') return contextCard(m, 'nutrition');
    if (where === 'profile') return profileGoalCard(m);
    if (where === 'view') return coachView(m);
  } catch (e) {
    console.error(e);
    return h('div', { class: 'card small', 'data-code': 'N2_ERROR' }, 'Coach: Anzeige derzeit nicht möglich. Training und Ernährung bleiben nutzbar.');
  }
  return null;
}

// ───────────────────────── Modell (nur Engine-/Coach-Aufrufe, keine eigene Rechnung) ─────────────────────────
function model() {
  const eng = EUI.engineState();
  const req = EUI.storedRequest();
  const ns = NUI.settings();
  const access = /** @type {any} */ (SG.nutritionAccess(S.state, 'targets'));
  const notice = SG.currentNotice(S.state);
  const asOf = S.dayKey();
  // Gemeinsames Ziel: gewählt (noch nicht übernommen) › aus gespeicherten Einstellungen › nur aus dem Training.
  const inferred = /** @type {any} */ (CO.inferGoal(req.goal, ns.goal));
  const fallback = /** @type {any} */ (CO.inferGoal(req.goal, null));
  const coachGoal = U.goal || (inferred.ok ? inferred.coachGoal : fallback.ok ? fallback.coachGoal : 'general_fitness');
  // Ohne neue Wahl gelten die gespeicherten Einzelziele (inferGoal hat sie bereits gegen das Coach-Ziel geprüft).
  // Feinauswahl (Trainingsschwerpunkt/Ernährung) nur innerhalb der zum Coach-Ziel erlaubten Werte (GOAL_MAP, H_DEV).
  const ov = { ...(U.tgoal ? { trainingGoal: U.tgoal } : {}), ...(U.ngoal ? { nutritionGoal: U.ngoal } : {}) };
  const sel = /** @type {any} */ (!U.goal && !U.tgoal && !U.ngoal && inferred.ok ? inferred : CO.resolveGoal(coachGoal, ov));
  // Unzulässige Feinauswahl: sichtbarer Grund, Übersicht mit dem Standard des Coach-Ziels (nichts gespeichert).
  const goalInvalid = sel.ok ? null : sel;
  const goal = /** @type {any} */ (sel.ok ? sel : CO.resolveGoal(coachGoal));
  const storedConsistent = inferred.ok === true;
  const preview = !storedConsistent || goal.nutritionGoal !== ns.goal || goal.trainingGoal !== req.goal;
  // Ernährungs-Eingabe exakt wie im Essen-Tab (gleiche gespeicherte Einstellungen; Safety-Entscheidung des App-Gates).
  const ti = /** @type {any} */ (NUI.targetsInput(ns, access));
  const plan = eng.plan && eng.plan.ok ? eng.plan : null;
  // Der EINE Plan: ohne Engine-Plan gelten die Trainingstage des eigenen Wochenplans (wie Start, Kalender und Essen-Tab).
  const customDays = plan ? undefined : S.week().map((/** @type {any} */ id, /** @type {number} */ i) => (id ? { weekday: i, name: (S.dayById(id) || { name: 'Training' }).name } : null)).filter(Boolean);
  const week = /** @type {any} */ (CO.buildJointWeek({
    coachGoal, goalOverride: { trainingGoal: goal.trainingGoal, nutritionGoal: goal.nutritionGoal },
    training: { plan, ...(customDays && customDays.length ? { customDays } : {}) }, energy: ti.energy,
    nutrition: { profile: { sex: ti.profile.sex, age: ti.profile.age, height: ti.profile.height, weight: ti.profile.weight }, safety: ti.safety, mealsPerDay: ti.mealsPerDay,
      ...(ti.readiness ? { readiness: ti.readiness } : {}), ...(!preview && ti.adjustment ? { adjustment: ti.adjustment } : {}) },
    mealPlan: st().mealPlan,
  }));
  // Aktuell gültige Engine-Ziele (gespeicherte Einstellungen) – Grundlage des Trends wie im Essen-Tab.
  const current = access.blocked ? null : /** @type {any} */ (NE.planTargets(ti));
  const t = st().nutrition && st().nutrition.targets;
  const curKcal = isObj(t) && num(t.kcal) ? t.kcal : current && current.ok ? NUI.averageTargets(current).kcal : undefined;
  const exposures = EUI.documentedExposures();
  const sessionDates = [...(Array.isArray(st().sessions) ? st().sessions : []).filter((/** @type {any} */ s) => s && num(s.start)).map((/** @type {any} */ s) => S.dayKey(s.start)),
    ...exposures.map((/** @type {any} */ x) => x.performedOn)];
  const today = EUI.todayReadiness();
  const intake = NUI.intakeFromApp();
  const progress = /** @type {any} */ (CO.evaluateProgress({
    asOf, nutritionGoal: ns.goal, currentTargetKcal: curKcal, estimatedTee: current && current.ok ? current.energy.avgTee : undefined,
    weights: NUI.weightsFromApp(), intake, exposures,
    // Trainingstage aus dem EINEN Plan (Engine- oder eigener Plan); Boxen u. a. zählt über sessionDates mit, wenn erfasst.
    trainingDays: S.planWeekdays(),
    sessionDates, checkins: eng.checkins, ...(today ? { readiness: today.readiness } : {}),
    ...(plan ? { strengthSessions: EUI.strengthSessions(), consumedSessionIds: Array.isArray(plan.consumedSessionIds) ? plan.consumedSessionIds : [] } : {}),
  }));
  const progressions = plan ? EUI.progressionDecisions() : [];
  const rec = /** @type {any} */ (CO.recommend({
    goal, stored: { trainingGoal: req.goal, nutritionGoal: ns.goal },
    safety: { trainingBlocked: !!notice, nutritionBlocked: access.blocked === true, nutritionCode: access.code },
    week, progress, training: { plan, planVersion: eng.planVersion, safetyRevision: eng.safetyRevision, phaseDays: plan ? EUI.phaseDays(plan) : null },
    progressions: progressions.map((/** @type {any} */ p) => ({ exerciseId: p.exerciseId, name: p.name, decision: p.decision })), currentTargets: t,
  }));
  return { eng, req, ns, access, notice, asOf, goal, goalInvalid, coachGoal, inferred, storedConsistent, preview, week, current, progress, progressions, rec, today, intake };
}

// ───────────────────────── Start: Karte ─────────────────────────
/** @param {any} m */
function homeCard(m) {
  const wd = S.weekdayIndex();
  const d = m.week.ok ? m.week.days[wd] : null;
  const n = m.rec.proposals.filter((/** @type {any} */ p) => p.requiresConfirmation).length;
  return h('div', { class: 'card stack', 'data-code': 'N2_HOME' },
    h('div', { class: 'row between' }, h('h2', {}, 'AZM Coach'), h('span', { class: 'pill' }, 'Entwurf')),
    h('p', { class: 'small muted' }, 'Training und Ernährung gemeinsam – AZM schlägt vor, du bestätigst.'),
    d ? h('div', { class: 'list-row small', 'data-n2-today': d.nutrition ? d.nutrition.dayType : 'none' },
      h('span', { class: 'grow' }, `Heute: ${trainingLine(m, d)}`),
      h('span', {}, d.nutrition ? `${fmt(d.nutrition.kcal)} kcal · geschätzt` : 'Ernährungsziele offen')) : null,
    m.rec.dominant === 'safety' ? h('p', { class: 'warnbox small', 'data-code': 'N2_HOME_SAFETY' }, 'Sicherheitshinweis offen – der Coach macht bis dahin keine anderen Vorschläge.')
      : h('p', { class: 'small', 'data-n2-proposals': String(n) }, n ? `${n} Vorschlag${n === 1 ? '' : 'e'} zum Bestätigen` : 'Keine offenen Vorschläge.'),
    h('a', { class: 'btn primary block', href: '#/coach', 'data-action': 'n2-open' }, 'Coach öffnen'));
}

// ───────────────────────── Einmalige Zielfrage, Profil, Vorschläge im Kontext ─────────────────────────
const markAsked = () => { const x = st(); x.settings = { ...(x.settings || {}), coachAsked: true }; S.save(); };
/** @param {any} m */
const goalProposal = (m) => m.rec.proposals.find((/** @type {any} */ p) => p.action && p.action.kind === 'set_goals') || null;
/** @param {any} m */
function goalActions(m, onDone) {
  const gp = goalProposal(m);
  return gp ? h('button', { class: 'btn primary block', 'data-action': 'n2-goal-apply', disabled: U.busy, onclick: () => confirmProposal(m, gp, onDone) }, 'Ziel übernehmen')
    : h('button', { class: 'btn primary block', 'data-action': 'n2-goal-ok', onclick: () => { onDone(); U.rerender(); } }, 'Passt so');
}
/** Start, nur einmal: Ziel wählen, danach meldet sich der Coach nur noch im Training und beim Essen. @param {any} m */
function onboardingCard(m) {
  const c = goalCard(m, 'Was ist dein Ziel?');
  c.setAttribute('data-code', 'N2_ONBOARDING');
  c.append(h('p', { class: 'small muted' }, 'Einmalig. Danach macht der Coach seine Vorschläge direkt im Training und beim Essen. Ändern kannst du das Ziel jederzeit im Profil.'),
    goalActions(m, markAsked),
    h('button', { class: 'btn ghost block small', 'data-action': 'n2-goal-later', onclick: () => { markAsked(); U.rerender(); } }, 'Später im Profil'));
  return c;
}
/** Profil: Ziel ändern. @param {any} m */
function profileGoalCard(m) {
  // Beta 15.12.: im Profil eingeklappt; offen bei Änderung/Meldung oder nach „Mehr anzeigen“.
  const open = U.goalOpen || !!U.msg || m.preview || !m.storedConsistent || !!m.goalInvalid;
  if (!open) {
    return h('div', { class: 'card stack', 'data-code': 'N2_PROFILE_GOAL', 'data-collapsed': '1' }, h('h2', {}, 'Dein Ziel'),
      h('p', { class: 'small' }, /** @type {any} */ (CO.GOAL_MAP)[m.coachGoal] ? /** @type {any} */ (CO.GOAL_MAP)[m.coachGoal].label : String(m.coachGoal || '–')),
      h('button', { class: 'btn small ghost', 'data-action': 'n2-goal-more', onclick: () => { U.goalOpen = true; U.rerender(); } }, 'Mehr anzeigen'));
  }
  const c = goalCard(m, 'Dein Ziel');
  c.append(h('button', { class: 'btn small ghost', 'data-action': 'n2-goal-less', onclick: () => { U.goalOpen = false; U.rerender(); } }, 'Weniger anzeigen'));
  c.setAttribute('data-code', 'N2_PROFILE_GOAL');
  if (U.msg) { c.append(h('p', { class: U.msg.kind === 'ok' ? 'note' : 'warnbox', 'data-n2-msg': U.msg.code }, U.msg.text)); U.msg = null; }
  c.append(goalActions(m, markAsked));
  return c;
}
/**
 * Vorschläge des Coaches im passenden Tab. Training: Trainings- und Sicherheitsvorschläge (Steigerungen stehen an der Übung);
 * Essen: Ernährungs- und Sicherheitsvorschläge. Ohne Vorschlag keine Karte.
 * @param {any} m @param {'training'|'nutrition'} area
 */
function contextCard(m, area) {
  const list = m.rec.proposals.filter((/** @type {any} */ p) => (p.source === area || p.source === 'safety')
    && !(p.action && p.action.kind === 'commitPlan' && p.action.planKind === 'progression')
    && !(p.action && (p.action.kind === 'trend_adjustment' || p.action.kind === 'apply_targets'))); // stehen an der Übung bzw. in „Dein Ziel heute“
  const msg = U.msg; if (msg) U.msg = null;
  const em = U.busy ? null : EUI.takeMessage('coach');
  if (!list.length && !msg && !em) return null;
  const c = h('div', { class: 'card stack', 'data-code': area === 'training' ? 'N2_TRAINING_PROPOSALS' : 'N2_FOOD_PROPOSALS' }, h('h2', {}, 'Coach'));
  for (const x of [msg, em]) if (x) c.append(h('p', { class: x.kind === 'ok' ? 'note' : 'warnbox', 'data-n2-msg': x.code || '' }, x.text));
  for (const p of list) {
    const here = p.action && p.action.kind === 'navigate' && p.action.hash === `#/${area === 'training' ? 'training' : 'food'}`;
    c.append(h('div', { class: 'stack', 'data-proposal': p.id, 'data-source': p.source },
      h('strong', {}, p.title),
      h('p', { class: p.source === 'safety' ? 'warnbox small' : 'small', 'data-binding': p.bindingCode }, p.bindingText),
      here ? null : actionButton(m, p)));
  }
  return c;
}

// ───────────────────────── Fortschritt: Karte ─────────────────────────
/** @param {any} m */
function progressCard(m) {
  return h('div', { class: 'card stack', 'data-code': 'N2_PROGRESS_CARD' },
    h('div', { class: 'row between' }, h('h2', {}, 'Gemeinsamer Fortschritt'), h('span', { class: 'pill' }, 'Coach')),
    progressRows(m),
    h('a', { class: 'btn block', href: '#/coach', 'data-action': 'n2-open-progress' }, 'Im Coach ansehen'));
}

// ───────────────────────── Coach-Ansicht ─────────────────────────
/** @param {any} m */
function coachView(m) {
  const page = h('div', { class: 'page', 'data-n2': 'coach' },
    h('div', { class: 'top' }, h('a', { class: 'btn ghost', href: '#/' }, '‹ Start'), h('h1', {}, 'Coach')),
    h('div', { class: 'light-banner small', 'data-code': 'N2_BANNER' }, N2_BANNER));
  if (U.msg) { page.append(h('p', { class: U.msg.kind === 'ok' ? 'note' : 'warnbox', 'data-n2-msg': U.msg.code }, U.msg.text)); U.msg = null; }
  // Rückmeldungen der Engine-Dialoge (nicht während einer laufenden Übernahme – die liest apply() selbst).
  const em = U.busy ? null : EUI.takeMessage('coach');
  if (em) page.append(h('p', { class: em.kind === 'ok' ? 'note' : 'warnbox', 'data-n2-msg': em.code || '' }, em.text));
  page.append(goalCard(m), proposalsCard(m), logCard(m), todayCard(m), weekCard(m), jointProgressCard(m), rulesCard());
  return page;
}

/** @param {any} m */
function goalCard(m, title = 'Gemeinsames Ziel') {
  const c = h('div', { class: 'card stack', 'data-code': 'N2_GOAL', 'data-goal': m.coachGoal, 'data-preview': m.preview ? '1' : '0' },
    h('h2', {}, title),
    h('div', { class: 'chips' }, CO.COACH_GOALS.map((g) => h('button', { class: `chip ${g === m.coachGoal ? 'sel' : ''}`, 'data-coach-goal': g,
      onclick: () => { U.goal = g; U.tgoal = null; U.ngoal = null; U.rerender(); } }, /** @type {any} */ (CO.GOAL_MAP)[g].label))),
    goalDetail(m, 'training'), goalDetail(m, 'nutrition'));
  if (m.goalInvalid) c.append(h('p', { class: 'warnbox small', 'data-code': 'N2_GOAL_INVALID', 'data-reason': m.goalInvalid.code }, m.goalInvalid.text || 'Diese Kombination ist nicht möglich.'));
  if (!m.storedConsistent) c.append(h('p', { class: 'warnbox small', 'data-code': 'N2_GOALS_INCONSISTENT' }, m.inferred.text));
  if (m.preview) c.append(h('p', { class: 'small muted', 'data-code': 'N2_GOAL_PREVIEW' }, `Gespeichert: Training „${GOAL_LABEL_T[m.req.goal] || m.req.goal}“, Ernährung „${GOAL_LABEL_N[m.ns.goal] || m.ns.goal}“. Die Übersicht zeigt eine Vorschau mit dem gewählten Ziel; übernommen wird erst über den Vorschlag unten.`));
  else c.append(h('p', { class: 'small muted' }, `Vorbelegt aus deinen gespeicherten Angaben – keine doppelte Eingabe. Ernährung: ${m.ns.goalSource === 'profile' ? 'Bedarfsrechner' : 'Ernährungsengine'}, Training: Planungsangaben im Tab Training. Eine Änderung hier gilt für beide.`));
  // Gleiche Datengrundlage wie der Essen-Tab: Gewicht aus dem Bedarfsrechner; abweichende letzte Wiegung nur als Hinweis.
  const wb = /** @type {any} */ (NUI.weightBasis());
  if (wb.profileKg !== null) c.append(h('div', { class: 'list-row small', 'data-n2-weight-basis': wb.differs ? 'differs' : 'ok' },
    h('span', { class: 'grow' }, `Ernährungsziele berechnet mit ${fmt(wb.profileKg, 1)} kg${wb.differs ? ` · letzte Wiegung ${fmt(wb.lastKg, 1)} kg` : ''}`),
    wb.differs ? h('button', { class: 'btn small', 'data-action': 'n2-weight-basis', onclick: () => NUI.openQuestionnaire() }, 'ändern') : null));
  return c;
}

/**
 * Eine Zeile je Bereich: gewählter Wert und – wenn das Coach-Ziel mehrere zulässt – Auswahl. Gespeichert wird nur über den
 * Vorschlag „Gemeinsames Ziel übernehmen“ (Training: Planungsanfrage; Ernährung: Bedarfsrechner-Profil = gleiche Quelle wie Essen-Tab).
 * @param {any} m @param {'training'|'nutrition'} area
 */
function goalDetail(m, area) {
  const map = /** @type {any} */ (CO.GOAL_MAP)[m.coachGoal];
  const opts = map ? (area === 'training' ? map.training : map.nutrition) : [];
  const labels = area === 'training' ? GOAL_LABEL_T : GOAL_LABEL_N;
  const cur = area === 'training' ? m.goal.trainingGoal : m.goal.nutritionGoal;
  const row = h('div', { class: 'list-row small' }, h('span', { class: 'grow' }, area === 'training' ? 'Training' : 'Ernährung'),
    h('span', area === 'training' ? { 'data-n2-tgoal': cur || '' } : { 'data-n2-ngoal': cur || '' }, labels[cur] || cur || '–'));
  if (opts.length < 2) return row;
  return h('div', { class: 'stack' }, row, h('div', { class: 'chips', 'data-n2-goal-detail': area }, opts.map((/** @type {string} */ g) => h('button', { class: `chip ${g === cur ? 'sel' : ''}`, 'data-goal-option': g,
    onclick: () => { if (!U.goal) U.goal = m.coachGoal; if (area === 'training') U.tgoal = g; else U.ngoal = g; U.rerender(); } }, labels[g] || g))));
}

/** @param {any} m @param {any} d */
function trainingLine(m, d) {
  if (m.week.training.ok) {
    if (m.week.training.source === 'custom_plan') return d.training.sessions.length ? `${d.training.sessions.map((/** @type {any} */ s) => s.name).join(', ')} (eigener Plan)` : 'Ruhetag (eigener Plan)';
    if (!d.training.sessions.length) return d.training.kind === 'cardio_only' ? 'Ausdauer' : 'Ruhetag';
    return d.training.sessions.map((/** @type {any} */ s) => `${TYPE_LABEL[s.type] || s.type}${s.minutesTypical ? ` · ca. ${s.minutesTypical} Min` : ''}`).join(', ') + (d.training.kind === 'combined' ? ' + Ausdauer' : '');
  }
  // Ohne Intelligenten Plan: bestehender eigener Plan.
  const tp = S.todayPlan();
  return tp.today ? `${tp.today.name} (eigener Plan)` : 'Ruhetag (eigener Plan)';
}

/** @param {any} m */
function todayCard(m) {
  const wd = S.weekdayIndex();
  const d = m.week.ok ? m.week.days[wd] : null;
  const c = h('div', { class: 'card stack', 'data-code': 'N2_TODAY', 'data-weekday': String(wd) }, h('h2', {}, `Heute · ${DAYS[wd]}`));
  if (!d) return c;
  c.append(h('div', { class: 'list-row', 'data-n2-today-training': d.training.kind },
    h('span', { class: 'grow' }, h('div', { class: 'small muted' }, 'Training'), h('div', {}, trainingLine(m, d))),
    basisTag('planned', m.week.training.engine ? 'Intelligenter Plan' : 'Eigener Plan')));
  const logged = m.intake.find((/** @type {any} */ x) => x.date === m.asOf);
  c.append(h('div', { class: 'list-row', 'data-n2-today-nutrition': d.nutrition ? d.nutrition.dayType : m.week.nutrition.code },
    h('span', { class: 'grow' }, h('div', { class: 'small muted' }, d.nutrition ? `Ernährung · ${DAY_TYPE[d.nutrition.dayType]}` : 'Ernährung'),
      h('div', {}, d.nutrition ? `${fmt(d.nutrition.kcal)} kcal · E ${d.nutrition.protein} · KH ${d.nutrition.carbs} · F ${d.nutrition.fat} g` : nutritionBlockText(m))),
    d.nutrition ? basisTag('estimated') : null));
  if (logged) c.append(h('div', { class: 'list-row small', 'data-n2-today-logged': String(Math.round(logged.kcal)) }, h('span', { class: 'grow' }, 'Bisher eingetragen'), h('span', {}, `${fmt(logged.kcal)} kcal`), basisTag('documented')));
  c.append(h('div', { class: 'list-row small', 'data-n2-today-meals': d.meals ? String(d.meals.planned) : '0' },
    h('span', { class: 'grow' }, 'Mahlzeiten geplant'), h('span', {}, d.meals && d.meals.planned ? `${d.meals.planned} · ${d.meals.titles.slice(0, 2).join(', ')}` : 'keine')));
  const ck = m.today;
  c.append(h('div', { class: 'stack', 'data-n2-checkin': ck ? ck.readiness.decision : 'none' },
    h('div', { class: 'list-row small' }, h('span', { class: 'grow' }, 'Check-in heute'), h('span', {}, ck ? 'erfasst' : 'noch nicht'), ck ? basisTag('documented') : null),
    ck ? h('p', { class: ck.readiness.decision === 'SAFETY_BLOCK' || ck.readiness.decision === 'EMERGENCY_STOP' ? 'warnbox small' : 'small muted' }, ck.readiness.explanation.join(' ')) : null));
  if (d.nutrition && m.week.nutrition.targets.readiness && m.week.nutrition.targets.readiness.conservative) c.append(h('p', { class: 'small muted' }, NE.N_TEXTS.READINESS_CONSERVATIVE));
  return c;
}

/** @param {any} m */
function nutritionBlockText(m) {
  if (m.access.blocked) return 'Gesperrt (Sicherheitsprüfung) – dein Tagebuch bleibt nutzbar.';
  const t = m.week.nutrition;
  const fields = missingFields(t.targets);
  if (t.code === 'INVALID_INPUT' && fields.length) return `Diese Angaben fehlen oder passen nicht: ${fields.join(', ')}. Bitte im Bedarfsrechner (Tab Essen) prüfen.`;
  return t.text || NE.textOf(t.code) || 'Keine Ziele berechenbar.';
}

/** Fehlertext; bei fehlenden/ungültigen Angaben mit den betroffenen Feldern. @param {any} r */
function failText(r) {
  const f = missingFields(r);
  if (r && r.code === 'INVALID_INPUT' && f.length) return `Diese Angaben fehlen oder passen nicht: ${f.join(', ')}. Bitte im Bedarfsrechner (Tab Essen) prüfen.`;
  return (r && (NE.textOf(r.code))) || 'Nicht übernommen.';
}
/** Verständliche Feldnamen für fehlende/ungültige Angaben (statt nur „Einige Angaben fehlen“). @type {Record<string, string>} */
const FIELD_LABEL = { sex: 'Geschlecht', age: 'Alter', height: 'Größe', weight: 'Körpergewicht', goal: 'Ziel', activity: 'Alltagsaktivität', pal: 'Alltagsaktivität',
  basePal: 'Alltagsaktivität', sessions: 'Trainings pro Woche', training: 'Trainingsplan', mealsPerDay: 'Mahlzeiten pro Tag', profile: 'Körperdaten (Geschlecht, Alter, Größe, Gewicht)', bariatricPhase: 'Zeit seit der OP' };
/** @param {any} r Engine-Ergebnis mit reasons[{field}] oder fields[] @returns {string[]} */
export function missingFields(r) {
  if (!r || typeof r !== 'object') return [];
  const raw = [...(Array.isArray(r.reasons) ? r.reasons.map((/** @type {any} */ x) => x && x.field) : []), ...(Array.isArray(r.fields) ? r.fields : [])];
  return [...new Set(raw.filter((f) => typeof f === 'string' && FIELD_LABEL[f]).map((f) => FIELD_LABEL[f]))];
}

/** @param {any} m */
function weekCard(m) {
  const wd = S.weekdayIndex();
  const c = h('div', { class: 'card stack', 'data-code': 'N2_WEEK', 'data-accounting': m.week.ok ? m.week.accounting.mode : '' },
    h('h2', {}, 'Woche'),
    h('p', { class: 'small muted' }, m.week.ok && m.week.accounting.mode === 'BASE_PAL_PLUS_TRAINING'
      ? 'Energie: Grundaktivität + geplante Einheiten aus dem Trainingsplan (einmal gezählt).'
      : 'Energie: Aktivität inkl. Training (PAL) – Einheiten werden nicht zusätzlich gezählt.'));
  if (!m.week.ok) { c.append(h('p', { class: 'warnbox small' }, 'Die Woche lässt sich mit diesen Einstellungen nicht bilden.')); return c; }
  c.append(h('div', { 'data-n2-days': '1' }, m.week.days.map((/** @type {any} */ d, /** @type {number} */ i) => h('div', { class: `list-row small ${i === wd ? 'today' : ''}`, 'data-day': String(i), 'data-kind': d.training.kind, 'data-day-type': d.nutrition ? d.nutrition.dayType : '' },
    h('strong', { style: 'width:30px;flex:none' }, DAYS_SHORT[i]),
    h('span', { class: 'grow' },
      h('div', {}, m.week.training.ok ? (d.training.sessions.length ? d.training.sessions.map((/** @type {any} */ s) => s.name || TYPE_LABEL[s.type] || s.type).join(', ') : KIND_LABEL[d.training.kind] || d.training.kind) : '–'),
      h('div', { class: 'muted' }, d.nutrition ? `${DAY_TYPE[d.nutrition.dayType]} · ${fmt(d.nutrition.kcal)} kcal` : 'Ernährungsziele offen')),
    d.meals && d.meals.planned ? h('span', { class: 'pill', title: 'Mahlzeiten geplant' }, `${d.meals.planned} Mahlz.`) : null))));
  if (m.week.training.source === 'custom_plan') c.append(h('p', { class: 'small muted', 'data-code': 'N2_CUSTOM_PLAN' }, 'Trainings- und Ruhetage aus deinem eigenen Plan.'));
  else if (!m.week.training.ok) c.append(h('p', { class: 'small muted', 'data-code': 'N2_NO_ENGINE_PLAN' }, 'Kein Intelligenter Plan – alle Tage bekommen dieselben Ernährungsziele. Den Plan erstellst du im Tab Training.'));
  if (m.week.codes.includes('TRAINING_GOAL_DIFFERS')) c.append(h('p', { class: 'small muted' }, 'Hinweis: Der gespeicherte Trainingsplan wurde für ein anderes Trainingsziel erstellt.'));
  c.append(h('p', { class: 'small muted' }, 'Alle Ernährungswerte geschätzt; Trainingstage aus deinem Plan.'));
  return c;
}

/** Zeile: Bezeichnung + Wert (zweizeilig) + Grundlage. @param {string} label @param {string} value @param {any} tag @param {Record<string, string>} attrs */
const row2 = (label, value, tag, attrs) => h('div', { class: 'list-row small', ...attrs },
  h('span', { class: 'grow' }, h('div', { class: 'muted' }, label), h('div', {}, value)), tag);

/** @param {any} m */
function progressRows(m) {
  const p = m.progress;
  const w = p.weight; const a = p.adherence; const pf = p.performance;
  const rate = w.ratePctPerWeek !== null ? ` · ${w.ratePctPerWeek > 0 ? '+' : ''}${fmt(w.ratePctPerWeek, 2)} % pro Woche` : '';
  return h('div', { 'data-code': 'N2_PROGRESS_ROWS' },
    row2('Gewicht (letzte Wiegung)', `${w.lastDocumented ? `${fmt(w.lastDocumented.kg, 1)} kg` : 'noch keine Wiegung'}${rate}`,
      basisTag(w.ratePctPerWeek !== null ? 'derived' : 'documented', w.ratePctPerWeek !== null ? 'berechnet' : 'dokumentiert'), { 'data-n2-weight': w.code, 'data-documented': String(w.documentedCount) }),
    row2('Leistung', PERF_LABEL[pf.status] || pf.status, basisTag('documented'), { 'data-n2-performance': pf.status }),
    row2(`Training (letzte ${a.windowDays} Tage)`, a.training.planned === null ? `${a.training.done} erledigt` : `${a.training.done} von ${a.training.planned} geplant`, basisTag('documented'),
      { 'data-n2-adherence': a.training.pct === null ? '' : String(a.training.pct) }),
    row2(`Ernährung (letzte ${a.windowDays} Tage)`, `${a.nutrition.loggedDays} Tage eingetragen · ${a.nutrition.completeDays} vollständig`, basisTag('documented'), { 'data-n2-nutrition-days': String(a.nutrition.loggedDays) }));
}

/** @param {any} m */
function jointProgressCard(m) {
  const p = m.progress;
  const c = h('div', { class: 'card stack', 'data-code': 'N2_PROGRESS' }, h('h2', {}, 'Fortschritt gemeinsam'), progressRows(m));
  c.append(h('p', { class: 'small', 'data-n1-text': p.weight.code }, p.weight.text || ''));
  if (p.weight.estimatedExcluded) c.append(h('p', { class: 'small muted', 'data-n2-estimated-excluded': String(p.weight.estimatedExcluded) }, `${p.weight.estimatedExcluded} geschätzte Gewichtswerte nicht verwendet – nur dokumentierte zählen.`));
  if (p.fatigue.reported) c.append(h('p', { class: 'small', 'data-n2-fatigue': String(p.fatigue.count) }, `Ungewöhnliche Ermüdung gemeldet (${p.fatigue.count}× in 7 Tagen, dokumentiert).`));
  if (p.performance.tracks.length) c.append(h('details', { class: 'small' }, h('summary', {}, `Übungen mit Verlauf (${p.performance.tracks.length})`),
    p.performance.tracks.map((/** @type {any} */ t) => h('div', { class: 'list-row small', 'data-track': t.exerciseId }, h('span', { class: 'grow' }, t.exerciseId), h('span', { class: 'muted' }, `${t.regularExposures} Einheiten · ${t.documentedBests} Bestwerte`)))));
  c.append(h('p', { class: 'small muted' }, 'Dokumentiert = von dir eingetragen · berechnet = aus dokumentierten Werten abgeleitet · geschätzt = Formel/Annahme. Keine Diagnose.'));
  return c;
}

// ───────────────────────── Erfassen (C-150): bestehende Dialoge der Trainingsengine ─────────────────────────
/**
 * Bedienwege im Coach: Check-in nach der Einheit, Ausdauer erfassen, reduzierte Phase beenden. Es sind dieselben Dialoge und
 * Speicherwege wie im Tab Training (azm-engine-ui); Planänderungen nur nach Bestätigung über commitPlan. Ohne Engine-Plan: Hinweis.
 * @param {any} m
 */
function logCard(m) {
  const c = h('div', { class: 'card stack', 'data-code': 'N2_LOG' }, h('h2', {}, 'Erfassen'));
  const plan = m.eng.plan && m.eng.plan.ok ? m.eng.plan : null;
  if (m.rec.dominant === 'safety') { c.append(h('p', { class: 'small muted' }, 'Bitte zuerst die Sicherheitslage klären.')); return c; }
  const open = /** @type {any[]} */ (EUI.openPostSessions());
  c.append(h('div', { class: 'group-label' }, 'Nach dem Training'));
  if (open.length) {
    c.append(h('p', { class: 'small muted' }, 'Freiwillig, bis 24 Stunden nach dem Ende: Ermüdung, Beschwerden und Anstrengung der Einheit. Automatisch geändert wird nichts.'));
    for (const sess of open) c.append(h('div', { class: 'list-row small', 'data-n2-post': sess.sessionId }, h('span', { class: 'grow' }, sess.label),
      h('button', { class: 'btn small', 'data-action': 'n2-post-open', onclick: () => EUI.openPostCheckin(sess, 'coach') }, 'Einschätzen')));
  } else c.append(h('p', { class: 'small muted', 'data-n2-post': 'none' }, 'Keine Einheit in den letzten 24 Stunden mit bekanntem Ende.'));
  if (!plan) { c.append(h('p', { class: 'small muted' }, 'Sätze, Ausdauer und Phasen erfasst du, sobald es einen Intelligenten Plan gibt (Tab Training).')); return c; }
  c.append(h('div', { class: 'list-row small' }, h('span', { class: 'grow' }, 'Krafteinheit mit Sätzen, Reserve, Schmerz und Muskelversagen'),
    h('a', { class: 'btn small', href: '#/training', 'data-action': 'n2-log-strength' }, 'Im Training')));
  const blocks = /** @type {any[]} */ (EUI.cardioBlocks());
  if (blocks.length) {
    c.append(h('div', { class: 'group-label' }, 'Ausdauer'));
    for (const b of blocks) c.append(h('div', { class: 'list-row small', 'data-n2-cardio': b.block.blockId },
      h('span', { class: 'grow' }, `${b.weekday === null ? 'Einheit' : DAYS[b.weekday]}: ${b.minutes ?? '–'} Min Hauptteil`),
      h('button', { class: 'btn small', 'data-action': 'n2-cardio-log', onclick: () => EUI.openCardioLog(plan, b.block, 'coach') }, 'Erfassen')));
    const logs = /** @type {any[]} */ (EUI.documentedCardioLogs());
    if (logs.length) c.append(h('p', { class: 'small muted', 'data-n2-cardio-logs': String(logs.length) }, `${logs.length} Ausdauer-Einheit${logs.length === 1 ? '' : 'en'} erfasst (dokumentiert).`));
  }
  if (plan.phase === 'deload' || plan.phase === 'reentry') {
    const d = EUI.phaseDays(plan);
    c.append(h('div', { class: 'group-label' }, plan.phase === 'deload' ? 'Entlastungswoche' : 'Wiedereinstieg'),
      h('p', { class: 'small', 'data-n2-phase': plan.phase }, `${plan.phase === 'deload' ? 'Entlastung' : 'Wiedereinstieg'} aktiv${d !== null ? ` seit ${d} Tag${d === 1 ? '' : 'en'}` : ''}.`),
      h('button', { class: 'btn block', 'data-action': 'n2-phase-end-open', disabled: U.busy, onclick: () => EUI.openEndPhase(plan.phase, 'coach') }, plan.phase === 'deload' ? 'Entlastung beenden …' : 'Wiedereinstieg abschließen …'));
  }
  return c;
}

// ───────────────────────── Vorschläge ─────────────────────────
/** @param {any} m */
function proposalsCard(m) {
  const r = m.rec;
  const c = h('div', { class: 'card stack', 'data-code': 'N2_PROPOSALS', 'data-dominant': r.dominant || '' }, h('h2', {}, 'Vorschläge'));
  if (!r.proposals.length) c.append(h('p', { class: 'small muted', 'data-code': 'N2_NO_PROPOSALS' }, 'Aktuell keine Vorschläge. AZM meldet sich, sobald es genug Daten dafür gibt.'));
  for (const p of r.proposals) {
    c.append(h('div', { class: 'stack', 'data-proposal': p.id, 'data-source': p.source, 'data-confirm': p.requiresConfirmation ? '1' : '0' },
      h('div', { class: 'row between' }, h('strong', {}, p.title), h('span', { class: 'pill' }, SOURCE_LABEL[p.source] || p.source)),
      h('p', { class: p.source === 'safety' ? 'warnbox small' : 'small', 'data-binding': p.bindingCode }, p.bindingText),
      p.conflictsResolved.length ? h('p', { class: 'small muted', 'data-resolved': p.conflictsResolved.join(' ') }, p.conflictsResolved.map((/** @type {string} */ id) => CO.ruleText(id)).join(' ')) : null,
      actionButton(m, p)));
  }
  if (r.suppressed.length) {
    c.append(h('details', { class: 'small', 'data-code': 'N2_SUPPRESSED' }, h('summary', {}, `Zurückgestellt (${r.suppressed.length})`),
      r.suppressed.map((/** @type {any} */ s) => h('div', { class: 'list-row small', 'data-suppressed': s.id, 'data-rule': s.rule },
        h('span', { class: 'grow' }, s.title, h('br'), h('span', { class: 'muted' }, s.ruleText)), h('span', { class: 'pill' }, 'Regel')))));
  }
  c.append(h('p', { class: 'small muted' }, 'Nichts wird automatisch geändert. Jede Änderung gilt erst nach deiner Bestätigung.'));
  return c;
}

/** @param {any} m @param {any} p */
function actionButton(m, p) {
  const a = p.action;
  if (a.kind === 'open_safety') return h('button', { class: 'btn block', 'data-action': 'n2-safety', onclick: () => {
    if (m.access.blocked) SG.showNutritionBlock(m.access); else if (m.notice) SG.showSafety(m.notice, null, []); else location.hash = '#/training';
  } }, 'Sicherheitshinweis ansehen');
  if (a.kind === 'navigate') return h('a', { class: 'btn block', href: a.hash, 'data-action': 'n2-navigate' }, 'Zum Tab Training');
  if (!p.requiresConfirmation) return null;
  return h('button', { class: 'btn primary block', 'data-action': 'n2-apply', 'data-apply': p.id, disabled: U.busy, onclick: () => confirmProposal(m, p) }, 'Übernehmen …');
}

/** Ein Bestätigungsdialog je Vorschlag; danach bestehender Übernahmeweg. @param {any} m @param {any} p */
function confirmProposal(m, p, onDone = null) {
  const text = `${p.bindingText} ${p.action.kind === 'set_goals' ? 'Ein bestehender Trainingsplan bleibt, bis du ihn im Tab Training neu erstellst.' : ''} Die Änderung gilt erst nach deiner Bestätigung.`.replace(/\s+/g, ' ').trim();
  confirmSheet(p.title, text, 'Bestätigen und übernehmen', () => { if (onDone) onDone(); apply(m, p); });
}

/** @param {string} kind @param {string} code @param {string} text */
const setMsg = (kind, code, text) => { U.msg = { kind, code, text }; };

/** @param {any} m @param {any} p */
async function apply(m, p) {
  const conf = /** @type {any} */ (CO.confirmProposal(p, 'accept'));
  if (!conf.ok || !conf.action) { setMsg('block', conf.code, 'Nichts übernommen.'); U.rerender(); return; }
  const a = conf.action;
  if (U.busy) return;
  U.busy = true;
  try {
    if (a.kind === 'set_goals') {
      NUI.setSettings({ goal: a.nutritionGoal, adjustment: null });
      EUI.setRequestGoal(a.trainingGoal);
      U.goal = null; U.tgoal = null; U.ngoal = null;
      setMsg('ok', 'N2_GOALS_SET', 'Gemeinsames Ziel übernommen (Training und Ernährung).');
    } else if (a.kind === 'commitPlan' && a.planKind === 'deload') {
      const r = /** @type {any} */ (await EUI.acceptAdaptation('deload', p.engineResult, p.candidate, EUI.newDecisionId(), 'coach'));
      const msg = EUI.takeMessage('coach');
      if (r && r.applied) setMsg('ok', 'N2_DELOAD_APPLIED', msg ? msg.text : 'Entlastungswoche übernommen.');
      else setMsg('block', (msg && msg.code) || 'NOT_APPLIED', msg ? msg.text : 'Nicht übernommen.');
    } else if (a.kind === 'commitPlan' && a.planKind === 'phase_end') {
      const r = /** @type {any} */ (await EUI.endPhase(a.phase, EUI.newDecisionId(), 'coach'));
      const msg = EUI.takeMessage('coach');
      if (r && r.applied) setMsg('ok', 'N2_PHASE_END_APPLIED', msg ? msg.text : 'Zurück zum regulären Plan.');
      else setMsg('block', (msg && msg.code) || 'NOT_APPLIED', msg ? msg.text : 'Nicht übernommen.');
    } else if (a.kind === 'commitPlan' && a.planKind === 'progression') {
      const pr = m.progressions.find((/** @type {any} */ x) => x.exerciseId === a.exerciseId);
      const r = pr ? /** @type {any} */ (await EUI.acceptProgression(pr.exerciseId, pr.proto, pr.decision, EUI.newDecisionId(), 'coach')) : null;
      const msg = EUI.takeMessage('coach');
      if (r && r.applied) setMsg('ok', 'N2_PROGRESSION_APPLIED', msg ? msg.text : 'Steigerung übernommen.');
      else setMsg('block', (msg && msg.code) || 'NOT_APPLIED', msg ? msg.text : 'Nicht übernommen.');
    } else if (a.kind === 'trend_adjustment') {
      const r = NUI.acceptTrendProposal(m.progress.weight.trend, NUI.settings());
      setMsg(r.ok ? 'ok' : 'block', r.code, r.ok ? NE.N_TEXTS.ADJUSTMENT_APPLIED : failText(r));
    } else if (a.kind === 'apply_targets') {
      const r = m.current && m.current.ok ? NUI.applyTargets(m.current, NUI.settings()) : { ok: false, code: m.current ? m.current.code : 'SAFETY_BLOCKED' };
      setMsg(r.ok ? 'ok' : 'block', r.code, r.ok ? 'Tagesziele übernommen (geschätzt).' : failText(r));
    } else setMsg('block', 'UNKNOWN_ACTION', 'Nicht übernommen.');
  } catch (e) {
    console.error(e);
    setMsg('block', 'ERROR', 'Technischer Fehler – nichts übernommen.');
  } finally { U.busy = false; U.rerender(); }
}

function rulesCard() {
  return h('div', { class: 'card stack', 'data-code': 'N2_RULES' }, h('details', { class: 'small' }, h('summary', {}, 'Wie der Coach Widersprüche auflöst'),
    h('div', { class: 'stack' }, CO.CONFLICT_RULES.map((r) => h('p', { class: 'small', 'data-rule': r.id }, r.text, ' ', h('span', { class: 'pill' }, r.status === 'H_DEV' ? 'Entwurf' : r.status)))),
    h('p', { class: 'small muted' }, 'Regeln von AZM (Entwurf), fachlich noch nicht geprüft. Ziele und Gewichte berechnet AZM nach festen Regeln, nicht die KI.')));
}

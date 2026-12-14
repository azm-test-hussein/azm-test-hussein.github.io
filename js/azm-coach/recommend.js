// AZM 2.0 N2 – Handlungsvorschläge des gemeinsamen Coaches. Rein, deterministisch, ohne DOM/Netz/KI.
// Vorschläge stammen ausschließlich aus den Engines (Trainingsengine: Entlastung, Steigerung, Bereitschaft;
// Ernährungsengine: Trend-Anpassung, Tagesziele; Bridge: Zielverträglichkeit). Der Coach berechnet keine eigenen Ziele/Lasten.
// Er ordnet, löst Widersprüche nach festen Regeln (CONFLICT_RULES, Produkt-Heuristik H_DEV) und bindet jeden Vorschlag an
// den verbindlichen Engine-Text. Nichts wird automatisch angewendet: jeder umsetzbare Vorschlag braucht eine Bestätigung.
import { planDeload, READINESS_TEXT } from '../training-engine/adaptation.js';
import { N_TEXTS } from '../nutrition-engine/contracts.js';
import { goalCompatibility } from '../nutrition-engine/bridge.js';
import { GOAL_MAP, GOAL_TEXTS } from './goals.js';

/** Konfliktregeln (Reihenfolge = Vorrang). Alle Produkt-Heuristiken (H_DEV, nicht freigegeben). */
export const CONFLICT_RULES = Object.freeze([
  Object.freeze({ id: 'SAFETY_DOMINATES', status: 'H_DEV', text: 'Eine offene Sicherheitslage geht allem vor: solange sie besteht, macht der Coach keine anderen Vorschläge.' }),
  Object.freeze({ id: 'GOAL_FIRST', status: 'H_DEV', text: 'Erst das gemeinsame Ziel klären: Ernährungsanpassungen hängen vom Ziel ab und warten so lange.' }),
  Object.freeze({ id: 'RECOVERY_NO_DEFICIT', status: 'H_DEV', text: 'In einer Entlastungs- oder Erholungsphase schlägt der Coach in dieser Woche keine Kalorienreduktion vor.' }),
  Object.freeze({ id: 'NO_FAT_LOSS_WHILE_DECLINING', status: 'H_DEV', text: 'Bei Leistungsrückgang zusammen mit gemeldeter Ermüdung wird keine Kalorienreduktion und kein Wechsel auf „Abnehmen“ vorgeschlagen.' }),
  Object.freeze({ id: 'DELOAD_NO_PROGRESSION', status: 'H_DEV', text: 'Während einer Entlastung, eines Wiedereinstiegs oder wenn heute keine Steigerung vorgesehen ist, gibt es keinen Steigerungsvorschlag.' }),
  Object.freeze({ id: 'GAIN_TOO_FAST_NUTRITION_FIRST', status: 'H_DEV', text: 'Beim Ziel Muskelaufbau und zu schnell steigendem Gewicht kommt die Ernährungsanpassung zuerst.' }),
]);
const RULE = Object.fromEntries(CONFLICT_RULES.map((r) => [r.id, r]));
export const ruleText = (/** @type {string} */ id) => (RULE[id] ? RULE[id].text : null);

/** Grundpriorität je Vorschlagsart (kleiner = wichtiger). H_DEV. */
export const PRIORITY = Object.freeze({ safety_review: 0, goal_align: 10, training_readiness: 15, training_deload: 20, training_phase_end: 22, training_replan: 25, nutrition_trend: 30, training_progression: 40, nutrition_apply_targets: 50 });

const isObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** Zahl in deutscher Schreibweise (Tausenderpunkt, Dezimalkomma), deterministisch ohne Locale. @param {number} n */
export const deNum = (n) => { const [a, b] = String(n).split('.'); return a.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (b ? ',' + b : ''); };
const CAUTION = ['RECOVERY_REVIEW', 'ACUTE_ADJUSTMENT', 'USER_REQUEST'];
const SAFETY_DECISIONS = ['SAFETY_BLOCK', 'EMERGENCY_STOP'];

/**
 * @param {string} id @param {string} kind @param {'training'|'nutrition'|'safety'|'coach'} source @param {string} title
 * @param {string} bindingText @param {string} bindingCode @param {any} action @param {boolean} requiresConfirmation @param {any} [extra]
 */
const proposal = (id, kind, source, title, bindingText, bindingCode, action, requiresConfirmation, extra = {}) => ({
  id, kind, source, title, bindingText, bindingCode, bindingSource: source === 'nutrition' ? 'nutrition_engine' : source === 'training' ? 'training_engine' : source === 'safety' ? 'safety' : 'bridge',
  action: Object.freeze(action), requiresConfirmation, automaticChange: false, priority: /** @type {any} */ (PRIORITY)[kind], conflictsResolved: /** @type {string[]} */ ([]), ...extra,
});

/**
 * Vorschläge bilden.
 * input = { goal (resolveGoal-Ergebnis), stored: { trainingGoal, nutritionGoal }, safety: { trainingBlocked, nutritionBlocked, nutritionCode? },
 *   week (buildJointWeek), progress (evaluateProgress), training: { plan, planVersion, safetyRevision, phaseDays? },
 *   progressions?: [{ exerciseId, name, decision }] (recommendProgression), currentTargets?: state.nutrition.targets }
 * @param {any} input
 */
export function recommend(input) {
  const i = isObj(input) ? input : {};
  const goal = isObj(i.goal) ? i.goal : null;
  const stored = isObj(i.stored) ? i.stored : {};
  const safety = isObj(i.safety) ? i.safety : {};
  const progress = isObj(i.progress) && i.progress.ok ? i.progress : null;
  const week = isObj(i.week) && i.week.ok ? i.week : null;
  const training = isObj(i.training) ? i.training : {};
  const plan = isObj(training.plan) && training.plan.ok === true ? training.plan : null;
  const rd = progress ? progress.readiness : { decision: null, conservative: false, progressionAllowed: null };
  /** @type {any[]} */ const all = [];

  // ── Sicherheit ──
  const deload = progress ? progress.deload : null;
  const safetyHit = safety.trainingBlocked === true || safety.nutritionBlocked === true || SAFETY_DECISIONS.includes(rd.decision) || !!(deload && deload.code === 'SAFETY_REVIEW_FIRST');
  if (safetyHit) {
    const code = rd.decision === 'EMERGENCY_STOP' ? 'EMERGENCY_STOP' : safety.trainingBlocked || SAFETY_DECISIONS.includes(rd.decision) || (deload && deload.code === 'SAFETY_REVIEW_FIRST') ? 'SAFETY_BLOCK' : 'SAFETY_BLOCKED';
    const text = code === 'SAFETY_BLOCKED' ? N_TEXTS.SAFETY_BLOCKED : /** @type {any} */ (READINESS_TEXT)[code];
    all.push(proposal('safety_review', 'safety_review', 'safety', 'Zuerst die Sicherheitslage klären', text, code, { engine: 'safety', kind: 'open_safety' }, false));
  }

  // ── Ziel ──
  if (goal && goal.ok) {
    const tDiff = typeof stored.trainingGoal === 'string' && stored.trainingGoal !== goal.trainingGoal;
    const nDiff = typeof stored.nutritionGoal === 'string' && stored.nutritionGoal !== goal.nutritionGoal;
    if (tDiff || nDiff) {
      const compat = typeof stored.trainingGoal === 'string' && typeof stored.nutritionGoal === 'string' ? goalCompatibility(stored.trainingGoal, stored.nutritionGoal) : null;
      const mismatch = !!compat && compat.compatible === false;
      all.push(proposal('goal_align', 'goal_align', 'coach', `Gemeinsames Ziel übernehmen: ${/** @type {any} */ (GOAL_MAP)[goal.coachGoal].label}`,
        mismatch ? N_TEXTS.GOAL_MISMATCH_TRAINING : GOAL_TEXTS.GOAL_OK, mismatch ? 'GOAL_MISMATCH_TRAINING' : 'GOAL_OK',
        { engine: 'both', kind: 'set_goals', trainingGoal: goal.trainingGoal, nutritionGoal: goal.nutritionGoal, from: { trainingGoal: stored.trainingGoal ?? null, nutritionGoal: stored.nutritionGoal ?? null } }, true,
        { switchesToLoss: nDiff && goal.nutritionGoal === 'lose' }));
    }
    const planGoal = plan && isObj(plan.request) ? plan.request.goal : null;
    if (plan && planGoal && planGoal !== goal.trainingGoal) {
      all.push(proposal('training_replan', 'training_replan', 'training', 'Trainingsplan zum Ziel neu erstellen', 'Der gespeicherte Trainingsplan wurde für ein anderes Trainingsziel erstellt. Ein neuer Plan entsteht nur im Tab Training und erst nach deiner Bestätigung.', 'TRAINING_GOAL_DIFFERS',
        { engine: 'training', kind: 'navigate', hash: '#/training' }, false));
    }
  }

  // ── Bereitschaft (Info) ──
  if (CAUTION.includes(rd.decision)) all.push(proposal('training_readiness', 'training_readiness', 'training', 'Heute vorsichtig trainieren', /** @type {any} */ (READINESS_TEXT)[rd.decision], rd.decision, { engine: 'training', kind: 'navigate', hash: '#/training' }, false));

  // ── Entlastung (Trainingsengine) ──
  let deloadProposal = null;
  if (deload && deload.candidate === true && deload.form === 'GENERAL_DELOAD_OPTION' && plan && !plan.phase) {
    const dl = /** @type {any} */ (planDeload(plan, { planVersion: String(training.planVersion ?? ''), safetyRevision: String(training.safetyRevision ?? 'lokal'), trigger: deload, durationDays: 7 }));
    if (dl && dl.ok) {
      deloadProposal = proposal('training_deload', 'training_deload', 'training', `Entlastungswoche: Arbeitssätze ${dl.weeklySets.before} → ${dl.weeklySets.after}`, dl.explanation.join(' '), dl.code,
        { engine: 'training', kind: 'commitPlan', planKind: 'deload', durationDays: 7 }, true, { engineResult: dl, candidate: deload });
      all.push(deloadProposal);
    }
  }

  // ── Ende der Entlastung (C-150/C-163): nach der gewählten Dauer Überprüfung anbieten (Engine: reviewAfter, nie automatisch) ──
  const phaseDays = Number.isInteger(training.phaseDays) ? training.phaseDays : null;
  if (plan && plan.phase === 'deload' && phaseDays !== null) {
    const dur = Number.isInteger(plan.phaseDurationDays) ? plan.phaseDurationDays : 7;
    if (phaseDays >= dur) {
      all.push(proposal('training_phase_end', 'training_phase_end', 'training', 'Entlastungswoche beenden',
        `Die Entlastung läuft seit ${phaseDays} Tagen (vorgesehen: ${dur}). Zurück zum regulären Plan: Sätze und Reserve wie vorher, Lasten werden in der ersten Einheit geprüft, nicht automatisch erhöht. Gilt erst nach deiner Bestätigung.`,
        'DELOAD_REVIEW_DUE', { engine: 'training', kind: 'commitPlan', planKind: 'phase_end', phase: 'deload' }, true));
    }
  }

  // ── Steigerungen (Trainingsengine) ──
  for (const p of Array.isArray(i.progressions) ? i.progressions : []) {
    const dec = p && p.decision;
    if (!dec || dec.decision !== 'PROPOSE_LOAD_INCREASE' || !dec.proposal) continue;
    all.push(proposal(`training_progression:${p.exerciseId}`, 'training_progression', 'training', `${p.name || p.exerciseId}: ${deNum(dec.proposal.currentLoad)} → ${deNum(dec.proposal.nextLoad)} ${dec.proposal.unit}`,
      (Array.isArray(dec.explanation) ? dec.explanation : [String(dec.explanation || '')]).join(' '), dec.decision, { engine: 'training', kind: 'commitPlan', planKind: 'progression', exerciseId: p.exerciseId }, true, { engineResult: dec }));
  }

  // ── Ernährung: Trend-Anpassung ──
  const w = progress ? progress.weight : null;
  if (w && w.proposal && w.code === 'TREND_PROPOSAL') {
    const codes = Array.isArray(w.trend.codes) ? w.trend.codes : ['TREND_PROPOSAL'];
    all.push(proposal('nutrition_trend', 'nutrition_trend', 'nutrition', `Kalorienziel ${deNum(w.proposal.kcalFrom)} → ${deNum(w.proposal.kcalTo)} kcal pro Tag`,
      codes.map((/** @type {string} */ c) => /** @type {any} */ (N_TEXTS)[c]).filter(Boolean).join(' '), 'TREND_PROPOSAL',
      { engine: 'nutrition', kind: 'trend_adjustment', deltaKcal: w.proposal.deltaKcal, kcalFrom: w.proposal.kcalFrom, kcalTo: w.proposal.kcalTo }, true, { reducesCalories: w.proposal.deltaKcal < 0 }));
  }
  // ── Ernährung: Tagesziele übernehmen ──
  const t = week && week.nutrition.ok ? week.nutrition.targets : null;
  if (t && !safety.nutritionBlocked) {
    const cur = isObj(i.currentTargets) ? i.currentTargets : null;
    const o = cur && isObj(cur.origin) ? cur.origin : null;
    const fromEngine = !!o && o.kind === 'nutrition_engine';
    const stale = fromEngine && (o.accounting !== t.accounting.mode || o.goal !== (goal && goal.ok ? goal.nutritionGoal : o.goal));
    if (!fromEngine || stale) all.push(proposal('nutrition_apply_targets', 'nutrition_apply_targets', 'nutrition', `Tagesziele aus der Ernährungsengine übernehmen (Ø ${deNum(Math.round(t.weekly.kcal / 7))} kcal)`,
      N_TEXTS.OK_ESTIMATED, 'OK_ESTIMATED', { engine: 'nutrition', kind: 'apply_targets' }, true, { stale }));
  }

  // ── Konfliktauflösung ──
  /** @type {any[]} */ const suppressed = [];
  const suppress = (/** @type {any} */ p, /** @type {string} */ rule, /** @type {any} */ by) => {
    suppressed.push(Object.freeze({ id: p.id, kind: p.kind, source: p.source, title: p.title, rule, ruleText: ruleText(rule), by: by ? by.id : null }));
    if (by && !by.conflictsResolved.includes(rule)) by.conflictsResolved.push(rule);
    return false;
  };
  let live = all.slice();
  const safetyP = live.find((p) => p.kind === 'safety_review');
  if (safetyP) live = live.filter((p) => p === safetyP || suppress(p, 'SAFETY_DOMINATES', safetyP));
  const goalP = live.find((p) => p.kind === 'goal_align');
  if (goalP) live = live.filter((p) => !(p.kind === 'nutrition_trend' || p.kind === 'nutrition_apply_targets') || suppress(p, 'GOAL_FIRST', goalP));
  const recovery = live.find((p) => p.kind === 'training_deload' || p.kind === 'training_readiness') || null;
  const inRecoveryPhase = !!plan && (plan.phase === 'deload' || plan.phase === 'reentry');
  if (recovery || inRecoveryPhase || rd.conservative) {
    live = live.filter((p) => !(p.kind === 'nutrition_trend' && p.reducesCalories) || suppress(p, 'RECOVERY_NO_DEFICIT', recovery));
  }
  const declining = !!progress && progress.performance.drops > 0 && progress.fatigue.reported;
  if (declining) {
    live = live.filter((p) => !((p.kind === 'nutrition_trend' && p.reducesCalories) || (p.kind === 'goal_align' && p.switchesToLoss)) || suppress(p, 'NO_FAT_LOSS_WHILE_DECLINING', live.find((x) => x.kind === 'training_deload') || null));
  }
  const noProg = live.find((p) => p.kind === 'training_deload') || null;
  if (noProg || inRecoveryPhase || rd.progressionAllowed === false) {
    live = live.filter((p) => p.kind !== 'training_progression' || suppress(p, 'DELOAD_NO_PROGRESSION', noProg));
  }
  if (goal && goal.ok && goal.nutritionGoal === 'gain' && w && w.risingTooFast) {
    const nt = live.find((p) => p.kind === 'nutrition_trend');
    if (nt) { nt.priority = PRIORITY.goal_align + 1; nt.conflictsResolved.push('GAIN_TOO_FAST_NUTRITION_FIRST'); }
  }
  const sorted = live.sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((p) => Object.freeze({ ...p, conflictsResolved: Object.freeze(p.conflictsResolved.slice()) }));
  return Object.freeze({
    proposals: Object.freeze(sorted),
    suppressed: Object.freeze(suppressed.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))),
    dominant: safetyP ? 'safety' : null,
    rulesApplied: Object.freeze([...new Set(suppressed.map((s) => s.rule).concat(sorted.flatMap((p) => p.conflictsResolved)))].sort()),
    automaticChange: false,
  });
}

/**
 * Bestätigung prüfen: ein umsetzbarer Vorschlag gilt nur mit ausdrücklicher Zustimmung. Ergebnis = Aktionsbeschreibung für die App.
 * @param {any} p Vorschlag @param {'accept'|'decline'} choice
 */
export function confirmProposal(p, choice) {
  if (!isObj(p) || !isObj(p.action)) return Object.freeze({ ok: false, code: 'PROPOSAL_INVALID', action: null });
  if (p.requiresConfirmation !== true) return Object.freeze({ ok: false, code: 'NOTHING_TO_APPLY', action: null });
  if (choice !== 'accept') return Object.freeze({ ok: true, code: 'DECLINED', action: null });
  return Object.freeze({ ok: true, code: 'CONFIRMED', action: p.action, proposalId: p.id, confirmed: true });
}

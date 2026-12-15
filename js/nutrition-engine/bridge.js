// AZM 2.0 N1 – Brücke Trainingsengine ↔ Ernährungsengine. Reine, versionierte Datenverträge.
// Liest nur Ergebnisobjekte der Trainingsengine (buildWeekPlan, buildConcurrentWeekPlan, assessReadiness); ruft sie nicht auf.
import { GOAL_CATALOG } from '../training-engine/policy.js';
import { BRIDGE_CONTRACT_VERSION, NUTRITION_GOALS, N_CODES } from './contracts.js';

/**
 * Zielabbildung Training → Ernährung. Nur Vorschlag und Verträglichkeit; das Ernährungsziel wählt immer die Person.
 * Erster Eintrag = Vorschlag. Zuordnung ist Produktlogik (H_DEV, keine Zahlen).
 */
export const TRAINING_TO_NUTRITION_GOAL = Object.freeze({
  hypertrophy: Object.freeze(['gain', 'keep']),
  max_strength: Object.freeze(['keep', 'gain']),
  local_endurance: Object.freeze(['keep']),
  general_fitness: Object.freeze(['keep', 'lose']),
  maintenance: Object.freeze(['keep']),
  fat_loss_support: Object.freeze(['lose', 'keep']),
  return_to_training: Object.freeze(['keep']),
  healthy_aging: Object.freeze(['keep']),
});

/** @param {string} trainingGoal @param {string} nutritionGoal */
export function goalCompatibility(trainingGoal, nutritionGoal) {
  const list = /** @type {Record<string, readonly string[]>} */ (TRAINING_TO_NUTRITION_GOAL)[trainingGoal];
  if (!list || !GOAL_CATALOG.includes(trainingGoal)) return { known: false, compatible: null, suggested: null, code: 'TRAINING_GOAL_UNKNOWN', automaticChange: false };
  if (!NUTRITION_GOALS.includes(nutritionGoal)) return { known: true, compatible: null, suggested: list[0], code: N_CODES.INVALID_INPUT, automaticChange: false };
  const compatible = list.includes(nutritionGoal);
  return { known: true, compatible, suggested: list[0], code: compatible ? 'GOALS_COMPATIBLE' : N_CODES.GOAL_MISMATCH_TRAINING, automaticChange: false };
}

const r1 = (/** @type {number} */ x) => Math.round(x * 10) / 10;

/**
 * Wochenbelastung aus einem Plan der Trainingsengine (geplante Werte, keine Ist-Werte).
 * plan: Ergebnis buildWeekPlan (ok) oder buildConcurrentWeekPlan (ok, mit .strength).
 * Ergebnis-Tage: weekday 0–6 wie in der Trainingsengine; kind rest|strength_only|cardio_only|combined.
 * @param {any} plan
 */
export function trainingWeekSummary(plan) {
  const base = { version: BRIDGE_CONTRACT_VERSION, plannedOnly: true };
  if (!plan || typeof plan !== 'object' || plan.ok !== true) return Object.freeze({ ...base, ok: false, code: 'TRAINING_PLAN_NOT_OK', weekdaysKnown: false, days: null, totals: null });
  const concurrent = !!(plan.strength && Array.isArray(plan.strength.sessions));
  const strength = concurrent ? plan.strength : plan;
  const sessions = Array.isArray(strength.sessions) ? strength.sessions : [];
  const known = sessions.every((/** @type {any} */ s) => Number.isInteger(s.weekday) && s.weekday >= 0 && s.weekday <= 6);
  /** @type {{weekday: number, kind: string, strengthMinutes: number|null, cardioMinutes: {easy: number, moderate: number}}[]} */
  const days = [0, 1, 2, 3, 4, 5, 6].map((d) => ({ weekday: d, kind: 'rest', strengthMinutes: 0, cardioMinutes: { easy: 0, moderate: 0 } }));
  let strengthMinutes = 0; let unknownMinutes = false;
  for (const s of sessions) {
    const sec = s && s.timeline && s.timeline.seconds ? s.timeline.seconds.typical : null;
    const min = typeof sec === 'number' && Number.isFinite(sec) && sec > 0 ? r1(sec / 60) : null;
    if (min === null) unknownMinutes = true; else strengthMinutes += min;
    if (!known) continue;
    const day = days[s.weekday];
    day.kind = 'strength_only';
    day.strengthMinutes = min === null || day.strengthMinutes === null ? null : r1(day.strengthMinutes + min);
  }
  let cardioEasy = 0; let cardioModerate = 0; let cardioBlocks = 0;
  if (concurrent && Array.isArray(plan.cardioBlocks)) {
    for (const b of plan.cardioBlocks) {
      const slot = (plan.slots || []).find((/** @type {any} */ x) => x.slotId === b.slotId);
      cardioBlocks++;
      let e = 0; let m = 0;
      for (const seg of b.segments || []) {
        if (!seg.active) continue;
        if (seg.intensity === 'moderate') m += seg.durationSec / 60; else e += seg.durationSec / 60;
      }
      cardioEasy += e; cardioModerate += m;
      if (slot && Number.isInteger(slot.weekday)) {
        const day = days[slot.weekday];
        day.cardioMinutes = { easy: r1(day.cardioMinutes.easy + e), moderate: r1(day.cardioMinutes.moderate + m) };
        day.kind = day.kind === 'strength_only' || day.kind === 'combined' ? 'combined' : 'cardio_only';
      }
    }
  }
  return Object.freeze({
    ...base, ok: true, code: known ? 'OK' : N_CODES.TRAINING_DAYS_UNKNOWN, source: concurrent ? 'concurrent_plan' : 'week_plan',
    weekdaysKnown: known, minutesKnown: !unknownMinutes, days: known ? days : null,
    totals: { sessions: sessions.length, strengthMinutes: unknownMinutes ? null : r1(strengthMinutes), cardioMinutes: { easy: r1(cardioEasy), moderate: r1(cardioModerate) }, cardioBlocks },
    trainingGoal: strength.request && typeof strength.request.goal === 'string' ? strength.request.goal : null,
  });
}

/** Formale Prüfung einer Trainingszusammenfassung (Vertragsversion, Tagesform). @param {any} s */
export function validateTrainingSummary(s) {
  if (!s || typeof s !== 'object' || s.version !== BRIDGE_CONTRACT_VERSION || s.ok !== true) return ['SUMMARY_INVALID'];
  if (!s.weekdaysKnown) return [];
  if (!Array.isArray(s.days) || s.days.length !== 7) return ['DAYS_INVALID'];
  const issues = [];
  for (let i = 0; i < 7; i++) {
    const d = s.days[i];
    if (!d || d.weekday !== i || !['rest', 'strength_only', 'cardio_only', 'combined'].includes(d.kind)) issues.push(`day:${i}`);
    else if (!(d.strengthMinutes === null || (typeof d.strengthMinutes === 'number' && d.strengthMinutes >= 0)) || !d.cardioMinutes
      || !(d.cardioMinutes.easy >= 0) || !(d.cardioMinutes.moderate >= 0)) issues.push(`minutes:${i}`);
  }
  return issues;
}

/** Ernährungs-Tagesart aus der Trainings-Tagesart. @param {string} kind @returns {'training'|'rest'} */
export const dayTypeOf = (kind) => (kind === 'rest' ? 'rest' : 'training');

const CONSERVATIVE = Object.freeze(['EMERGENCY_STOP', 'SAFETY_BLOCK', 'PAUSED', 'RECOVERY_REVIEW', 'ACUTE_ADJUSTMENT', 'USER_REQUEST', 'DATA_REVIEW']);
/**
 * Bereitschaft (assessReadiness) → Ernährungshinweis. Darf nie Ziele erhöhen; höchstens vorsichtiger (Trainingstage wie Ruhetage).
 * @param {any} readiness
 */
export function readinessToNutrition(readiness) {
  const decision = readiness && typeof readiness.decision === 'string' ? readiness.decision : null;
  if (!decision) return Object.freeze({ version: BRIDGE_CONTRACT_VERSION, decision: null, conservative: false, treatTrainingAsRest: false, blockAutomation: false, raiseAllowed: false, code: 'READINESS_UNKNOWN' });
  const conservative = CONSERVATIVE.includes(decision);
  return Object.freeze({
    version: BRIDGE_CONTRACT_VERSION, decision, conservative, treatTrainingAsRest: conservative,
    blockAutomation: decision === 'EMERGENCY_STOP', raiseAllowed: false,
    code: conservative ? N_CODES.READINESS_CONSERVATIVE : 'READINESS_NO_EFFECT',
  });
}

/**
 * Wochenzusammenfassung aus den Trainingstagen des EINEN Plans (eigener App-Plan ohne Minutenangaben).
 * Nur Tagesart (Training/Ruhe); Minuten unbekannt (null) → für den Modus PAL_INCLUDES_TRAINING ausreichend,
 * der Basis-Modus verlangt weiterhin einen Plan mit Minuten (TRAINING_SUMMARY_REQUIRED).
 * @param {number[]} weekdays Wochentage 0–6 (0 = Montag)
 */
export function trainingSummaryFromWeekdays(weekdays) {
  const set = new Set((Array.isArray(weekdays) ? weekdays : []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6));
  if (!set.size) return Object.freeze({ version: BRIDGE_CONTRACT_VERSION, plannedOnly: true, ok: false, code: 'TRAINING_PLAN_NOT_OK', weekdaysKnown: false, days: null, totals: null });
  const days = [0, 1, 2, 3, 4, 5, 6].map((d) => (set.has(d)
    ? { weekday: d, kind: 'strength_only', strengthMinutes: null, cardioMinutes: { easy: 0, moderate: 0 } }
    : { weekday: d, kind: 'rest', strengthMinutes: 0, cardioMinutes: { easy: 0, moderate: 0 } }));
  return Object.freeze({ version: BRIDGE_CONTRACT_VERSION, plannedOnly: true, ok: true, code: 'OK', source: 'app_plan', weekdaysKnown: true, minutesKnown: false, days,
    totals: { sessions: set.size, strengthMinutes: null, cardioMinutes: { easy: 0, moderate: 0 }, cardioBlocks: 0 }, trainingGoal: null });
}

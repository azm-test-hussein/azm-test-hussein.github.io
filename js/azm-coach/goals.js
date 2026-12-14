// AZM 2.0 N2 – Gemeinsames Zielmodell des AZM-Coaches (Training + Ernährung). Rein: kein DOM, kein Netz, kein Zufall, keine Uhrzeit.
// Ein Coach-Ziel wird einheitlich auf ein Trainingsziel (Trainingsengine, nur Ziele MIT Planungsregeln) und ein Ernährungsziel
// (Ernährungsengine) abgebildet. Widersprüchliche Kombinationen werden mit Code abgelehnt; die Verträglichkeit prüft die
// Ernährungsbrücke (goalCompatibility) – der Coach erfindet keine eigene Regel dafür. Zuordnung = Produktlogik (H_DEV).
import { GOALS_WITH_POLICY } from '../training-engine/policy.js';
import { goalCompatibility } from '../nutrition-engine/bridge.js';
import { NUTRITION_GOALS } from '../nutrition-engine/contracts.js';

export const COACH_VERSION = 'n2-coach-0.1.0-dev';
export const COACH_RELEASED = false;
export const COACH_GOALS = Object.freeze(['muscle_gain', 'maintain', 'fat_loss', 'general_fitness']);

/**
 * Coach-Ziel → zulässige Trainings-/Ernährungsziele; erster Eintrag = Standard. H_DEV (Produktlogik, keine Zahlen).
 * „Halten“ und „Fett verlieren“ nutzen general_fitness, weil maintenance/fat_loss_support (noch) keine Planungsregeln haben.
 * @type {Readonly<Record<string, Readonly<{label: string, training: readonly string[], nutrition: readonly string[], status: string}>>>}
 */
export const GOAL_MAP = Object.freeze({
  muscle_gain: Object.freeze({ label: 'Muskeln aufbauen', training: Object.freeze(['hypertrophy', 'max_strength']), nutrition: Object.freeze(['gain', 'keep']), status: 'H_DEV' }),
  maintain: Object.freeze({ label: 'Gewicht und Form halten', training: Object.freeze(['general_fitness', 'hypertrophy', 'max_strength', 'local_endurance']), nutrition: Object.freeze(['keep']), status: 'H_DEV' }),
  fat_loss: Object.freeze({ label: 'Fett verlieren', training: Object.freeze(['general_fitness']), nutrition: Object.freeze(['lose', 'keep']), status: 'H_DEV' }),
  general_fitness: Object.freeze({ label: 'Fit und gesund', training: Object.freeze(['general_fitness', 'local_endurance']), nutrition: Object.freeze(['keep']), status: 'H_DEV' }),
});

export const GOAL_CODES = Object.freeze({
  OK: 'GOAL_OK',
  COACH_GOAL_UNKNOWN: 'COACH_GOAL_UNKNOWN',
  TRAINING_GOAL_NOT_ALLOWED: 'TRAINING_GOAL_NOT_ALLOWED',
  NUTRITION_GOAL_NOT_ALLOWED: 'NUTRITION_GOAL_NOT_ALLOWED',
  TRAINING_GOAL_NO_POLICY: 'TRAINING_GOAL_NO_POLICY',
  GOALS_INCONSISTENT: 'GOALS_INCONSISTENT',
  GOAL_NOT_INFERABLE: 'GOAL_NOT_INFERABLE',
});

/** Deutsche Klartexte (Entwurf). @type {Readonly<Record<string, string>>} */
export const GOAL_TEXTS = Object.freeze({
  GOAL_OK: 'Trainings- und Ernährungsziel passen zusammen.',
  COACH_GOAL_UNKNOWN: 'Dieses Ziel kennt der Coach nicht.',
  TRAINING_GOAL_NOT_ALLOWED: 'Dieses Trainingsziel passt nicht zum gewählten Gesamtziel.',
  NUTRITION_GOAL_NOT_ALLOWED: 'Dieses Ernährungsziel passt nicht zum gewählten Gesamtziel.',
  TRAINING_GOAL_NO_POLICY: 'Für dieses Trainingsziel gibt es noch keine Planungsregeln.',
  GOALS_INCONSISTENT: 'Trainingsziel und Ernährungsziel widersprechen sich. Der Coach ändert nichts automatisch – bitte ein gemeinsames Ziel wählen.',
  GOAL_NOT_INFERABLE: 'Aus deinen gespeicherten Einstellungen lässt sich kein gemeinsames Ziel ableiten.',
});

/**
 * Coach-Ziel auflösen. override = { trainingGoal?, nutritionGoal? } (z. B. gespeicherte Einstellungen). Inkonsistente
 * Kombinationen werden nie still korrigiert.
 * @param {string} coachGoal @param {{trainingGoal?: string|null, nutritionGoal?: string|null}} [override]
 */
export function resolveGoal(coachGoal, override = {}) {
  const fail = (/** @type {string} */ code, /** @type {any} */ extra = {}) => Object.freeze({ ok: false, code, text: GOAL_TEXTS[code], coachGoal, trainingGoal: null, nutritionGoal: null, automaticChange: false, ...extra });
  const m = /** @type {any} */ (GOAL_MAP)[coachGoal];
  if (!COACH_GOALS.includes(coachGoal) || !m) return fail(GOAL_CODES.COACH_GOAL_UNKNOWN);
  const o = override && typeof override === 'object' ? override : {};
  const trainingGoal = typeof o.trainingGoal === 'string' ? o.trainingGoal : m.training[0];
  const nutritionGoal = typeof o.nutritionGoal === 'string' ? o.nutritionGoal : m.nutrition[0];
  if (!m.training.includes(trainingGoal)) return fail(GOAL_CODES.TRAINING_GOAL_NOT_ALLOWED, { requested: { trainingGoal, nutritionGoal } });
  if (!GOALS_WITH_POLICY.includes(trainingGoal)) return fail(GOAL_CODES.TRAINING_GOAL_NO_POLICY, { requested: { trainingGoal, nutritionGoal } });
  if (!NUTRITION_GOALS.includes(nutritionGoal) || !m.nutrition.includes(nutritionGoal)) return fail(GOAL_CODES.NUTRITION_GOAL_NOT_ALLOWED, { requested: { trainingGoal, nutritionGoal } });
  const compat = goalCompatibility(trainingGoal, nutritionGoal);
  if (compat.compatible !== true) return fail(GOAL_CODES.GOALS_INCONSISTENT, { requested: { trainingGoal, nutritionGoal }, bridgeCode: compat.code });
  return Object.freeze({ ok: true, code: GOAL_CODES.OK, text: GOAL_TEXTS.GOAL_OK, coachGoal, label: m.label, trainingGoal, nutritionGoal, bridgeCode: compat.code, automaticChange: false, status: 'H_DEV' });
}

/**
 * Gemeinsames Ziel aus gespeicherten Einzelzielen ableiten (Vorbelegung, keine doppelte Eingabe).
 * Reihenfolge COACH_GOALS ist deterministisch; das erste passende Ziel, bei dem beide Werte Standard sind, gewinnt, sonst das erste zulässige.
 * @param {string|null|undefined} trainingGoal @param {string|null|undefined} nutritionGoal
 */
export function inferGoal(trainingGoal, nutritionGoal) {
  /** @type {any[]} */ const hits = [];
  for (const g of COACH_GOALS) {
    const r = resolveGoal(g, { trainingGoal: trainingGoal || undefined, nutritionGoal: nutritionGoal || undefined });
    if (r.ok) hits.push(r);
  }
  if (!hits.length) {
    const compat = trainingGoal && nutritionGoal ? goalCompatibility(trainingGoal, nutritionGoal) : null;
    return Object.freeze({ ok: false, code: compat && compat.compatible === false ? GOAL_CODES.GOALS_INCONSISTENT : GOAL_CODES.GOAL_NOT_INFERABLE,
      text: GOAL_TEXTS[compat && compat.compatible === false ? GOAL_CODES.GOALS_INCONSISTENT : GOAL_CODES.GOAL_NOT_INFERABLE], coachGoal: null, trainingGoal: trainingGoal || null, nutritionGoal: nutritionGoal || null, automaticChange: false });
  }
  const pref = hits.find((r) => /** @type {any} */ (GOAL_MAP)[r.coachGoal].training[0] === r.trainingGoal && /** @type {any} */ (GOAL_MAP)[r.coachGoal].nutrition[0] === r.nutritionGoal);
  return pref || hits[0];
}

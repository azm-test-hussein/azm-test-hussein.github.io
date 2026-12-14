// AZM Trainingsengine (P2) – Verträge. Die Engine ist NICHT freigegeben (ENGINE_RELEASED = false).
import { EXPERIENCE, GOAL_CATALOG } from './policy.js';
// Rein: kein DOM, kein Netz, kein Zufall, keine Uhrzeit in der Logik.

export const ENGINE_VERSION = 'engine-0.2.0-dev';
export const ENGINE_RELEASED = false;
/** Gemeinsamer Zielkatalog (Master §6); geändert in P2 (vorher strength/endurance). */
export const GOALS = GOAL_CATALOG;
export const LOCATIONS = Object.freeze(['gym', 'home', 'bodyweight']);
/** Gleiche Schlüssel wie HOME_EQUIP in js/catalog.js. */
export const HOME_TOKENS = Object.freeze(['db', 'bench', 'bb', 'bar', 'dip', 'kb', 'band', 'rope', 'tread', 'cross', 'bike', 'rower']);
export const CODES = Object.freeze({
  ENGINE_NOT_RELEASED: 'ENGINE_NOT_RELEASED',
  SAFETY_NOT_RELEASED: 'SAFETY_NOT_RELEASED',
  EXCLUSIONS_UNRESOLVED: 'EXCLUSIONS_UNRESOLVED',
  NO_VERIFIED_EXERCISES: 'NO_VERIFIED_EXERCISES',
  INPUT_INVALID: 'INPUT_INVALID',
  OK_DRAFT_ONLY: 'OK_DRAFT_ONLY',
  MEDICAL_REASON_NEVER_AUTO: 'MEDICAL_REASON_NEVER_AUTO',
  EXERCISE_UNKNOWN: 'EXERCISE_UNKNOWN',
  SIDE_MODE_UNKNOWN: 'SIDE_MODE_UNKNOWN',
  TIMING_NOT_MODELED: 'TIMING_NOT_MODELED',
  GOAL_POLICY_MISSING: 'GOAL_POLICY_MISSING',
  REVIEW_REQUIRED_7_DAYS: 'REVIEW_REQUIRED_7_DAYS',
  TIME_CONFLICT: 'TIME_CONFLICT',
  TIME_BUDGET_RISK: 'TIME_BUDGET_RISK',
  TIME_ESTIMATE_UNKNOWN: 'TIME_ESTIMATE_UNKNOWN',
  OK_SIMULATED_CATALOG: 'OK_SIMULATED_CATALOG',
  EQUIPMENT_INSUFFICIENT: 'EQUIPMENT_INSUFFICIENT',
  HARD_LIMIT_NOT_GUARANTEED: 'HARD_LIMIT_NOT_GUARANTEED',
});

/**
 * @typedef {{ exerciseIds: string[], familyIds: string[], unresolved: any[] }} EngineExclusions
 * @typedef {{ location: 'gym'|'home'|'bodyweight', home: string[] }} EngineEquipment
 * @typedef {{ decisionRef: string|null, released: boolean }} EngineSafety  // released kommt nur von außen (Safety-Core); die Engine setzt es nie.
 * @typedef {{ accountRef: string, goal: string, daysPerWeek: number, sessionMinutes: number,
 *   equipment: EngineEquipment, exclusions: EngineExclusions, preferences?: { disliked?: string[] }, safety: EngineSafety }} EngineRequest
 * @typedef {{ ok: boolean, code: string, issues?: string[], plan?: any }} EngineResult
 */

/** @param {any} o */
const plain = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
/** @param {any} a */
const strList = (a) => Array.isArray(a) && a.every((x) => typeof x === 'string');

/** Prüft eine Engine-Anfrage formal. @returns {{ok: boolean, issues: string[]}} */
/** @param {any} req */
export function validateEngineRequest(req) {
  const issues = [];
  if (!plain(req)) return { ok: false, issues: ['REQUEST_NOT_OBJECT'] };
  if (typeof req.accountRef !== 'string' || !req.accountRef) issues.push('accountRef');
  if (!GOALS.includes(req.goal)) issues.push('goal');
  if (!Number.isInteger(req.daysPerWeek) || req.daysPerWeek < 1 || req.daysPerWeek > 7) issues.push('daysPerWeek');
  if (!Number.isFinite(req.sessionMinutes) || req.sessionMinutes < 10 || req.sessionMinutes > 240) issues.push('sessionMinutes');
  const e = req.equipment;
  if (!plain(e) || !LOCATIONS.includes(e.location) || !strList(e.home) || e.home.some((/** @type {any} */ t) => !HOME_TOKENS.includes(t))) issues.push('equipment');
  else if (e.location === 'bodyweight' && e.home.length) issues.push('equipment.home');
  const x = req.exclusions;
  if (!plain(x) || !strList(x.exerciseIds) || !strList(x.familyIds) || !Array.isArray(x.unresolved)) issues.push('exclusions');
  if (req.preferences !== undefined && (!plain(req.preferences) || (req.preferences.disliked !== undefined && !strList(req.preferences.disliked)))) issues.push('preferences');
  const s = req.safety;
  if (!plain(s) || typeof s.released !== 'boolean' || !(s.decisionRef === null || typeof s.decisionRef === 'string')) issues.push('safety');
  // P2: optionale Felder
  if (req.experience !== undefined && !EXPERIENCE.includes(req.experience)) issues.push('experience');
  if (req.trainingDays !== undefined && !(Array.isArray(req.trainingDays) && req.trainingDays.length === req.daysPerWeek
    && req.trainingDays.every((/** @type {any} */ d) => Number.isInteger(d) && d >= 0 && d <= 6) && new Set(req.trainingDays).size === req.trainingDays.length)) issues.push('trainingDays');
  if (req.hardLimitMinutes !== undefined && !(Number.isFinite(req.hardLimitMinutes) && req.hardLimitMinutes >= 10 && req.hardLimitMinutes <= 240)) issues.push('hardLimitMinutes');
  if (req.preferences !== undefined && plain(req.preferences) && req.preferences.priorityGroups !== undefined && !strList(req.preferences.priorityGroups)) issues.push('preferences.priorityGroups');
  if (req.history !== undefined && !(plain(req.history) && typeof req.history.asOf === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.history.asOf) && Array.isArray(req.history.exposures))) issues.push('history');
  return { ok: issues.length === 0, issues };
}

/** Ausstattung der Anfrage → HOME_EQUIP-Liste wie im Alt-Modell (null = Studio). */
/** @param {any} equipment @returns {string[]|null} */
export const haveOf = (equipment) => equipment.location === 'gym' ? null : equipment.location === 'bodyweight' ? [] : equipment.home.slice();

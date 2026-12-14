// Deterministische Kandidatenauswahl aus der Exercise Database 2.0 (rein, ohne Seiteneffekte).
import * as DEFAULT_DB from '../exercise-db.js';
import { CODES } from './contracts.js';

const MEDICAL = ['medical', 'pain', 'injury', 'contraindication'];
/** @param {any} a @param {any} b */
const byIdSort = (a, b) => (a.exerciseId < b.exerciseId ? -1 : a.exerciseId > b.exerciseId ? 1 : 0);
/** @param {any} ex @param {any} x */
const excluded = (ex, x) => !!x && ((x.exerciseIds || []).includes(ex.exerciseId) || (x.familyIds || []).includes(ex.familyId));
/** @param {any} db @param {any} ex */
const view = (db, ex) => ({ exerciseId: ex.exerciseId, familyId: ex.familyId, name: ex.names.de, reviewStatus: ex.provenance.status, unreviewed: !db.recommendable(ex) });

/**
 * @param {any} db Exercise-DB-Modul (Standard: js/exercise-db.js)
 * @param {{pattern?: string, familyId?: string, category?: string, have?: string[]|null, exclusions?: {exerciseIds: string[], familyIds: string[], unresolved: any[]}, mode: 'automatic'|'manual_browse'}} q
 */
export function selectCandidates(db = DEFAULT_DB, q) {
  const mode = q && q.mode;
  if (mode !== 'automatic' && mode !== 'manual_browse') return { ok: false, code: CODES.INPUT_INVALID, candidates: [] };
  // Automatisch: ungeklärte Ausschlüsse sperren (fail closed, M12 §2.6).
  if (mode === 'automatic' && (!q.exclusions || !Array.isArray(q.exclusions.unresolved) || q.exclusions.unresolved.length)) return { ok: false, code: CODES.EXCLUSIONS_UNRESOLVED, candidates: [] };
  const have = q.have === undefined ? null : q.have;
  const list = db.exercises().filter((/** @type {any} */ ex) =>
    (!q.pattern || ex.movement.primaryPattern === q.pattern || ex.movement.secondaryPatterns.includes(q.pattern))
    && (!q.familyId || ex.familyId === q.familyId)
    && (!q.category || ex.category === q.category)
    && ex.provenance.status !== 'deprecated'
    && !excluded(ex, q.exclusions)
    && db.fitsEquipment(ex, have)).slice().sort(byIdSort);
  if (mode === 'automatic') {
    const ok = list.filter((/** @type {any} */ ex) => db.recommendable(ex));
    return ok.length ? { ok: true, code: 'OK', candidates: ok.map((/** @type {any} */ ex) => view(db, ex)) } : { ok: false, code: CODES.NO_VERIFIED_EXERCISES, candidates: [] };
  }
  return { ok: true, code: list.some((/** @type {any} */ ex) => !db.recommendable(ex)) ? CODES.OK_DRAFT_ONLY : 'OK', candidates: list.map((/** @type {any} */ ex) => view(db, ex)) };
}

/**
 * Direkte Ersatzoptionen (eine Kante, nie transitiv, kein Lasttransfer). Medizinische Gründe: nie automatisch.
 * @param {{have?: string[]|null, exclusions?: any}} [opts]
 */
/** @param {any} db @param {string} exerciseId @param {string} reason @param {any} [opts] */
export function substitutionOptions(db = DEFAULT_DB, exerciseId, reason, opts = {}) {
  if (MEDICAL.includes(reason)) return { ok: false, code: CODES.MEDICAL_REASON_NEVER_AUTO, options: [] };
  if (!db.byId(exerciseId)) return { ok: false, code: CODES.EXERCISE_UNKNOWN, options: [] };
  if (!db.EDGE_REASONS.includes(reason)) return { ok: false, code: CODES.INPUT_INVALID, options: [] };
  const have = opts.have === undefined ? null : opts.have;
  /** @type {any[]} */
  const options = db.edgesFrom(exerciseId, 'substitution', reason)
    .map((/** @type {any} */ e) => ({ edge: e, ex: db.byId(e.to) }))
    .filter((/** @type {any} */ { ex }) => ex && ex.provenance.status !== 'deprecated' && !excluded(ex, opts.exclusions) && db.fitsEquipment(ex, have))
    .sort((/** @type {any} */ a, /** @type {any} */ b) => byIdSort(a.ex, b.ex))
    .map((/** @type {any} */ { edge, ex }) => ({ ...view(db, ex), edgeId: edge.edgeId, edgeStatus: edge.status, loadTransfer: false }));
  return { ok: true, code: options.some((/** @type {any} */ o) => o.unreviewed || o.edgeStatus !== 'verified') ? CODES.OK_DRAFT_ONLY : 'OK', options };
}

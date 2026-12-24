// AZM 2.0 Coach – „Weniger Zeit heute“: Einheit deterministisch auf 20/30/45 Minuten kürzen.
// Rein (kein DOM, kein Netz, keine KI). Reihenfolge der Kürzung (H_DEV, fachlich nicht freigegeben):
//  1. Sätze bei Zusatz- und Nebenübungen auf 2 senken (von hinten),
//  2. Zusatzübungen, dann Nebenübungen weglassen (von hinten),
//  3. erst zuletzt Sätze der Hauptübungen auf 2 senken. Hauptübungen werden nie weggelassen.
// Der gespeicherte Plan bleibt unverändert; gekürzt wird nur die heutige Einheit.
import { COMPOUND_PATTERNS } from '../training-engine/policy.js';

export const TIME_OPTIONS = Object.freeze([20, 30, 45]);
export const H_DEV_TIME = Object.freeze({
  workSecPerSet: Object.freeze({ value: 45, status: 'H_DEV', note: 'Dauer eines Arbeitssatzes.' }),
  setupSecPerExercise: Object.freeze({ value: 60, status: 'H_DEV', note: 'Wechsel/Einstellen je Übung.' }),
  defaultRestSec: Object.freeze({ value: 90, status: 'H_DEV' }),
  minSets: Object.freeze({ value: 2, status: 'H_DEV', note: 'Weniger Sätze werden nicht vorgeschlagen.' }),
  defaultCardioMin: Object.freeze({ value: 20, status: 'H_DEV' }),
});

/** Rang: 0 = Hauptübung, 1 = Nebenübung, 2 = Zusatzübung. */
export const ROLE_RANK = Object.freeze({ main: 0, secondary: 1, accessory: 2 });
const ISOLATION_SMALL = ['elbow_flexion', 'elbow_extension', 'ankle_plantarflexion', 'ankle_dorsiflexion', 'wrist_flexion', 'trunk_flexion', 'trunk_rotation',
  'anti_extension', 'anti_rotation', 'anti_lateral_flexion', 'shoulder_abduction', 'shoulder_rotation_external', 'shoulder_horizontal_abduction', 'hip_abduction', 'hip_adduction', 'scapular_elevation'];

/** Rolle aus dem Bewegungsmuster (Katalog). Unbekannt → null. @param {string|null|undefined} pattern */
export function roleOfPattern(pattern) {
  if (typeof pattern !== 'string' || !pattern) return null;
  if (COMPOUND_PATTERNS.includes(pattern)) return 'main';
  if (ISOLATION_SMALL.includes(pattern)) return 'accessory';
  return 'secondary';
}

const isObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** Sekunden einer Übung. @param {{sets: number, restSec?: number|null, cardioMin?: number|null}} it @param {number} [sets] */
export function itemSeconds(it, sets = it.sets) {
  if (typeof it.cardioMin === 'number' && it.cardioMin > 0) return Math.round(it.cardioMin * 60);
  const rest = typeof it.restSec === 'number' && it.restSec > 0 ? Math.min(it.restSec, 300) : H_DEV_TIME.defaultRestSec.value;
  const n = Math.max(0, sets);
  return n ? H_DEV_TIME.setupSecPerExercise.value + n * H_DEV_TIME.workSecPerSet.value + (n - 1) * rest : 0;
}
/** Geschätzte Minuten (auf 5 gerundet, mindestens 5). @param {any[]} items */
export function estimateMinutes(items) {
  const sec = (Array.isArray(items) ? items : []).reduce((a, it) => a + itemSeconds(it), 0);
  return Math.max(5, Math.round(sec / 300) * 5);
}

/**
 * Einheit kürzen.
 * items = [{ key, name, role: 'main'|'secondary'|'accessory', sets, restSec?, cardioMin? }] in Reihenfolge der Einheit.
 * Ergebnis: { ok, budget, minutesBefore, minutesAfter, fits, keep: [{key, sets}], changes: [{key, name, kind: 'sets'|'drop', from?, to?}] }
 * @param {any[]} input @param {number} budget Minuten
 */
export function shortenForTime(input, budget) {
  const items = (Array.isArray(input) ? input : []).filter(isObj).map((it, idx) => ({
    key: it.key, name: String(it.name || ''), idx, rank: /** @type {any} */ (ROLE_RANK)[it.role] ?? 1,
    sets: Number.isInteger(it.sets) && it.sets > 0 ? it.sets : 1, origSets: Number.isInteger(it.sets) && it.sets > 0 ? it.sets : 1,
    restSec: it.restSec, cardioMin: it.cardioMin, dropped: false }));
  if (!Number.isFinite(budget) || budget <= 0 || !items.length) return Object.freeze({ ok: false, code: 'INPUT_INVALID' });
  // Mindestens eine Hauptübung schützen: gibt es keine, gilt die erste Übung als Hauptübung.
  if (!items.some((x) => x.rank === 0)) items[0].rank = 0;
  const limit = budget * 60;
  const total = () => items.reduce((a, it) => a + (it.dropped ? 0 : itemSeconds(it)), 0);
  const before = estimateMinutes(items);
  const minS = H_DEV_TIME.minSets.value;
  const back = (/** @type {number} */ rank) => items.filter((x) => x.rank === rank && !x.dropped).sort((a, b) => b.idx - a.idx);
  // 1. Sätze bei Zusatz-, dann Nebenübungen senken.
  for (const rank of [2, 1]) for (const it of back(rank)) { while (total() > limit && it.sets > minS && !(typeof it.cardioMin === 'number' && it.cardioMin > 0)) it.sets--; }
  // 2. Zusatz-, dann Nebenübungen weglassen (immer mindestens eine Übung behalten).
  for (const rank of [2, 1]) for (const it of back(rank)) { if (total() > limit && items.filter((x) => !x.dropped).length > 1) it.dropped = true; }
  // Übungen, die gekürzt, aber nicht nötig waren: nicht mehr kürzen als nötig (Sätze zurückgeben, solange es passt).
  for (const it of items.slice().sort((a, b) => a.rank - b.rank || a.idx - b.idx)) {
    if (it.dropped) continue;
    while (it.sets < it.origSets && total() + itemSeconds(it, it.sets + 1) - itemSeconds(it) <= limit) it.sets++;
  }
  // 3. Zuletzt Sätze der Hauptübungen senken (von hinten).
  for (const it of back(0)) { while (total() > limit && it.sets > minS && !(typeof it.cardioMin === 'number' && it.cardioMin > 0)) it.sets--; }
  const changes = items.filter((it) => it.dropped || it.sets !== it.origSets).map((it) => (it.dropped
    ? Object.freeze({ key: it.key, name: it.name, kind: 'drop' })
    : Object.freeze({ key: it.key, name: it.name, kind: 'sets', from: it.origSets, to: it.sets })));
  const after = Math.max(5, Math.round(total() / 300) * 5);
  return Object.freeze({ ok: true, code: changes.length ? 'SHORTENED' : 'FITS_ALREADY', budget, minutesBefore: before, minutesAfter: after, fits: total() <= limit,
    keep: Object.freeze(items.filter((it) => !it.dropped).map((it) => Object.freeze({ key: it.key, sets: it.sets }))), changes: Object.freeze(changes), automaticChange: false });
}

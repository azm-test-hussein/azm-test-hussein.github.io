// AZM Trainingsengine – P3 Trainingshistorie (Master §8, M07 §5, M08/M09 Logtrennung).
// Strikte Validierung von Vergleichsschlüssel, Kalenderdatum, Satz- und RIR-Angaben.
// Rohlogs werden nie verändert (PROG-02); jede Bewertung ist eine reine Funktion. Datum kommt immer von außen (asOf).
import { REFERENCE_MAX_AGE_DAYS } from './policy.js';

export const HISTORY_SCHEMA_VERSION = 'history-0.2.0-dev';
export const REST_TOLERANCE_PCT = 15; // Master §8 / M07 §5.1 (H)
export const TECHNIQUE = Object.freeze(['confirmed', 'unsure', 'not_ok']);
export const PAIN = Object.freeze(['none_confirmed', 'present', 'unknown']);
export const RIR_CONFIDENCE = Object.freeze(['low', 'medium', 'high']);
export const EXPOSURE_KINDS = Object.freeze(['regular', 'deload', 'reentry', 'adjusted', 'calibration']);
export const EXPOSURE_STATUS = Object.freeze(['completed', 'aborted']);
export const SET_KINDS = Object.freeze(['work', 'warmup']);
export const LOAD_SEMANTICS = Object.freeze(['total_external', 'per_hand', 'machine_displayed', 'bodyweight', 'bodyweight_plus_external', 'assistance', 'band_level']);
export const EXTERNAL_CONSTANT = Object.freeze(['total_external', 'per_hand', 'machine_displayed']);
export const UNITS = Object.freeze(['kg', 'lb', 'band_level', 'none']);
export const SIDE_CONTEXTS = Object.freeze(['bilateral', 'per_side_sequential', 'total_alternating']);
const TRACK_FIELDS = Object.freeze(['exerciseId', 'variantVersion', 'equipmentInstance', 'loadSemantics', 'unit', 'sideContext']);
const KEY_FIELDS = Object.freeze([...TRACK_FIELDS, 'protocolVersion', 'sets', 'targetKind', 'repMin', 'repMax', 'targetRir', 'restSec', 'orderSlot']);

const str = (/** @type {any} */ v) => typeof v === 'string' && v.length > 0 && v.length <= 120;
const int = (/** @type {any} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Number.isInteger(v) && v >= lo && v <= hi;
const num = (/** @type {any} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;

/** Echtes Kalenderdatum JJJJ-MM-TT (kein 30.02., kein Überlauf). @param {any} d */
export function isCalendarDate(d) {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const [y, m, day] = d.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, day));
  return y >= 2000 && y <= 2100 && t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === day;
}
/** Ganze Kalendertage a → b. Nur für gültige Daten. @param {string} a @param {string} b */
export const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);

/** Strikte Prüfung des Vergleichsprotokolls. @param {any} p @returns {string[]} */
export function validateProtocol(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return ['PROTOCOL_NOT_OBJECT'];
  const f = [];
  if (!str(p.exerciseId)) f.push('exerciseId');
  if (!int(p.variantVersion, 1, 1000)) f.push('variantVersion');
  if (!str(p.equipmentInstance)) f.push('equipmentInstance');
  if (!LOAD_SEMANTICS.includes(p.loadSemantics)) f.push('loadSemantics');
  if (!UNITS.includes(p.unit)) f.push('unit');
  else if (EXTERNAL_CONSTANT.includes(p.loadSemantics) && !['kg', 'lb'].includes(p.unit)) f.push('unit');
  if (!SIDE_CONTEXTS.includes(p.sideContext)) f.push('sideContext');
  if (!str(p.protocolVersion)) f.push('protocolVersion');
  if (!int(p.sets, 1, 20)) f.push('sets');
  if (p.targetKind !== 'reps') f.push('targetKind');
  if (!int(p.repMin, 1, 100) || !int(p.repMax, 1, 100) || p.repMin > p.repMax) f.push('repRange');
  if (!int(p.targetRir, 1, 5)) f.push('targetRir');
  if (!int(p.restSec, 0, 900)) f.push('restSec');
  if (!str(p.orderSlot)) f.push('orderSlot');
  if (p.rirMin !== undefined && (!int(p.rirMin, 1, 5) || p.rirMin > p.targetRir)) f.push('rirMin');
  return f;
}

/** Vergleichsschlüssel (Master §8). Ungültiges Protokoll → null (nie ein Teilschlüssel). @param {any} p */
export function comparisonKey(p) {
  if (validateProtocol(p).length) return null;
  return KEY_FIELDS.map((k) => k + '=' + String(p[k])).join('|');
}
/** Spur = gleiche Übung, Variante, Geräteinstanz, Lastsemantik, Einheit, Seitenkontext (M07 §5.1). @param {any} p */
export function trackKey(p) {
  if (!p || typeof p !== 'object') return null;
  for (const k of TRACK_FIELDS) if (p[k] === undefined || p[k] === null || p[k] === '') return null;
  return TRACK_FIELDS.map((k) => k + '=' + String(p[k])).join('|');
}

/**
 * Satzlog. RIR ganzzahlig 0–10 oder null; „5+“ = { rir: 5, rirAtLeast: true }. Fehler je Feld.
 * @param {any} s
 */
export function validateSetLog(s) {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return ['SET_NOT_OBJECT'];
  const f = [];
  if (s.kind !== undefined && !SET_KINDS.includes(s.kind)) f.push('kind');
  if (!int(s.reps, 0, 200)) f.push('reps');
  if (!num(s.load, 0, 2000)) f.push('load');
  if (!(s.rir === null || int(s.rir, 0, 10))) f.push('rir');
  if (s.rirAtLeast !== undefined && typeof s.rirAtLeast !== 'boolean') f.push('rirAtLeast');
  if (s.rirConfidence !== undefined && s.rirConfidence !== null && !RIR_CONFIDENCE.includes(s.rirConfidence)) f.push('rirConfidence');
  if (!TECHNIQUE.includes(s.technique)) f.push('technique');
  if (!PAIN.includes(s.pain)) f.push('pain');
  if (!(s.restSec === null || num(s.restSec, 0, 3600))) f.push('restSec');
  // C-174: Muskelversagen ja/nein oder null = unbekannt (nie erfinden). Unbekannt ist zulässig, zählt aber nicht als Vergleich.
  if (!(s.failure === null || typeof s.failure === 'boolean')) f.push('failure');
  return f;
}

/** Widersprüchliche RIR-Angaben (konservativ). @param {any} s */
export function rirContradiction(s) {
  if (s.rirAtLeast === true && s.rir !== 5) return 'RIR_PLUS_NOT_5';
  if (s.failure === true && (s.rirAtLeast === true || (typeof s.rir === 'number' && s.rir > 0))) return 'FAILURE_WITH_RESERVE';
  return null;
}
/** Mindestreserve eines Satzes (5+ → 5), null wenn unbekannt. @param {any} s */
export const rirFloor = (s) => (typeof s.rir === 'number' ? s.rir : null);

/** Exposition (eine Übung in einer Einheit). @param {any} x */
export function validateExposure(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return ['EXPOSURE_NOT_OBJECT'];
  const f = [];
  if (!str(x.exposureId)) f.push('exposureId');
  if (!isCalendarDate(x.performedOn)) f.push('performedOn');
  if (!EXPOSURE_KINDS.includes(x.kind)) f.push('kind');
  if (!EXPOSURE_STATUS.includes(x.status)) f.push('status');
  if (validateProtocol(x.protocol).length) f.push('protocol');
  if (!int(x.revision ?? 1, 1, 100000)) f.push('revision');
  if (!Array.isArray(x.sets) || !x.sets.length || x.sets.length > 60) f.push('sets');
  else x.sets.forEach((/** @type {any} */ s, /** @type {number} */ i) => validateSetLog(s).forEach((e) => f.push(`sets[${i}].${e}`)));
  return f;
}

/**
 * Duplikate und Konflikte (M07 §5.2, T50/T51): gleiche exposureId + gleicher Inhalt → einmal;
 * gleiche ID mit abweichendem Inhalt: höchste eindeutige Revision gewinnt, gleiche Revision mit anderem Inhalt → Konflikt.
 * Gelöschte Expositionen (deleted:true) entfallen. Eingaben werden nicht verändert.
 * @param {any[]} list
 */
/** Schlüsselreihenfolge-unabhängiger Vergleich (Server-JSONB ordnet Schlüssel um; gleicher Inhalt ≠ Konflikt). @param {any} v @returns {string} */
function canon(v) {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}
export function dedupeExposures(list) {
  /** @type {Map<string, any>} */ const byId = new Map();
  /** @type {string[]} */ const conflicts = []; let duplicates = 0;
  for (const x of Array.isArray(list) ? list : []) {
    if (!x || typeof x !== 'object' || !str(x.exposureId)) continue;
    const prev = byId.get(x.exposureId);
    if (!prev) { byId.set(x.exposureId, x); continue; }
    const rx = x.revision ?? 1; const rp = prev.revision ?? 1;
    if (canon(prev) === canon(x)) { duplicates++; continue; }
    if (rx === rp) { if (!conflicts.includes(x.exposureId)) conflicts.push(x.exposureId); continue; }
    if (rx > rp) byId.set(x.exposureId, x);
  }
  const out = [...byId.values()].filter((x) => x.deleted !== true);
  return { exposures: out, duplicates, conflicts };
}

/** Chronologisch nach Datum, dann stabiler ID (M07 §5.2). @param {any[]} list */
export const chronological = (list) => list.slice().sort((a, b) => (a.performedOn < b.performedOn ? -1 : a.performedOn > b.performedOn ? 1 : a.exposureId < b.exposureId ? -1 : a.exposureId > b.exposureId ? 1 : 0));

/**
 * Bewertung einer Exposition gegen das geplante Protokoll. Sammelt ALLE Befunde, nichts wird verdeckt.
 * Klassen: safety (Schmerz/unbekannter Schmerz/Technik/Versagen/Abbruch), data (Daten unvollständig/nicht vergleichbar),
 * performance (unter Spanne/Reserve), top (alle Sätze am oberen Ziel mit Reserve).
 * @param {any} x @param {any} protocol @param {string} asOf
 */
export function assessExposure(x, protocol, asOf) {
  /** @type {string[]} */
  const safety = [];
  /** @type {string[]} */
  const data = [];
  /** @type {string[]} */
  const perf = [];
  const add = (/** @type {string[]} */ a, /** @type {string} */ c) => { if (!a.includes(c)) a.push(c); };
  const v = validateExposure(x);
  if (v.length) add(data, 'EXPOSURE_INVALID');
  if (x && isCalendarDate(x.performedOn) && isCalendarDate(asOf) && daysBetween(x.performedOn, asOf) < 0) add(data, 'FUTURE_DATE');
  const sets = Array.isArray(x && x.sets) ? x.sets.filter((/** @type {any} */ s) => s && typeof s === 'object') : [];
  // Sicherheitsrelevante Angaben werden auch bei sonst ungültigen Daten ausgewertet (nie verdecken).
  for (const s of sets) {
    if (s.pain === 'present') add(safety, 'PAIN_REPORTED');
    else if (s.pain !== 'none_confirmed') add(safety, 'PAIN_STATUS_UNKNOWN');
    if (s.kind === 'warmup') continue;
    if (s.technique === 'not_ok') add(safety, 'TECHNIQUE_NOT_OK');
    else if (s.technique !== 'confirmed') add(safety, 'TECHNIQUE_UNCONFIRMED');
    if (s.failure === true) add(safety, 'FAILURE_REPORTED');
    else if (s.failure !== false) add(data, 'FAILURE_STATUS_UNKNOWN');
  }
  if (x && x.status === 'aborted') add(safety, 'EXPOSURE_ABORTED');
  if (x && x.kind !== 'regular') add(data, 'NOT_REGULAR_' + String(x.kind).toUpperCase());
  const pKey = comparisonKey(protocol);
  if (!pKey) add(data, 'PLANNED_PROTOCOL_INVALID');
  else if (!x || comparisonKey(x.protocol) !== pKey) add(data, 'NOT_COMPARABLE_PROTOCOL');
  const work = sets.filter((/** @type {any} */ s) => s.kind !== 'warmup');
  if (protocol && work.length !== protocol.sets) add(data, 'SETS_INCOMPLETE');
  const loads = new Set(work.map((/** @type {any} */ s) => Math.round(Number(s.load) * 1000)));
  if (loads.size > 1) add(data, 'LOAD_NOT_CONSTANT');
  const rirMin = protocol && int(protocol.rirMin, 1, 5) ? protocol.rirMin : null;
  if (rirMin === null) add(data, 'TARGET_RESERVE_MISSING');
  work.forEach((/** @type {any} */ s, /** @type {number} */ i) => {
    if (validateSetLog(s).length) add(data, 'SET_INVALID');
    const c = rirContradiction(s); if (c) add(data, 'RIR_CONTRADICTORY');
    if (s.rir === null || s.rir === undefined) add(data, 'RIR_MISSING');
    if (s.rirConfidence === 'low') add(data, 'RIR_CONFIDENCE_LOW');
    else if (!RIR_CONFIDENCE.includes(s.rirConfidence)) add(data, 'RIR_CONFIDENCE_UNKNOWN');
    if (i > 0) {
      if (s.restSec === null || s.restSec === undefined) add(data, 'REST_MISSING');
      else if (protocol && Math.abs(s.restSec - protocol.restSec) * 100 > REST_TOLERANCE_PCT * protocol.restSec) add(data, 'REST_NOT_COMPARABLE');
    }
    if (protocol && int(s.reps, 0, 200)) {
      if (s.reps < protocol.repMin) add(perf, 'BELOW_REP_MIN');
      if (s.reps < protocol.repMax) add(perf, 'TOP_NOT_REACHED');
    }
    const r = rirFloor(s);
    if (rirMin !== null && r !== null && r < rirMin && !c) add(perf, 'RESERVE_BELOW_TARGET');
  });
  const load = loads.size === 1 && work.length ? Number(work[0].load) : null;
  const underperformance = perf.includes('BELOW_REP_MIN') || perf.includes('RESERVE_BELOW_TARGET');
  const cls = safety.length ? 'safety' : data.length ? 'data' : underperformance ? 'underperformance' : perf.includes('TOP_NOT_REACHED') ? 'in_range' : 'top';
  return { exposureId: x && x.exposureId, performedOn: x && x.performedOn, class: cls, codes: [...safety, ...data, ...perf], safety, data, performance: perf, load };
}

/**
 * Last-Referenz (LOAD-01, PROG-04, Master §8): nur aus der NEUESTEN Exposition der Spur, wenn sie regulär, abgeschlossen,
 * vollständig, vergleichbar, mit konstanter positiver Last, bestätigter Technik und ausdrücklicher Schmerzfreiheit ist
 * und höchstens 28 Tage zurückliegt. Eine jüngere ungeeignete Exposition wird NICHT übersprungen.
 * @param {any[]} exposures @param {any} protocol @param {string} asOf
 */
export function findReference(exposures, protocol, asOf) {
  const key = comparisonKey(protocol);
  if (!key) return { reference: null, code: 'PROTOCOL_INVALID' };
  if (!isCalendarDate(asOf)) return { reference: null, code: 'AS_OF_INVALID' };
  const d = dedupeExposures(exposures);
  const track = trackKey(protocol);
  const onTrack = chronological(d.exposures.filter((x) => trackKey(x.protocol) === track && isCalendarDate(x.performedOn) && daysBetween(x.performedOn, asOf) >= 0));
  if (d.conflicts.some((id) => onTrack.some((x) => x.exposureId === id))) return { reference: null, code: 'SYNC_CONFLICT' };
  if (!onTrack.length) return { reference: null, code: 'NO_COMPARABLE_REFERENCE' };
  const last = onTrack[onTrack.length - 1];
  const age = daysBetween(last.performedOn, asOf);
  if (age > REFERENCE_MAX_AGE_DAYS) return { reference: null, code: 'REFERENCE_TOO_OLD', ageDays: age };
  const a = assessExposure(last, { ...protocol, rirMin: protocol.rirMin ?? protocol.targetRir }, asOf);
  const blocking = a.codes.filter((c) => !['TOP_NOT_REACHED', 'BELOW_REP_MIN', 'RESERVE_BELOW_TARGET', 'RIR_CONFIDENCE_UNKNOWN', 'RIR_MISSING', 'RIR_CONFIDENCE_LOW', 'TARGET_RESERVE_MISSING'].includes(c));
  if (blocking.length) return { reference: null, code: 'NEWEST_EXPOSURE_UNSUITABLE', exposureId: last.exposureId, codes: blocking };
  if (!(a.load !== null && a.load > 0)) return { reference: null, code: 'LOAD_NOT_POSITIVE' };
  return { reference: { exposureId: last.exposureId, performedOn: last.performedOn, load: a.load, unit: protocol.unit, ageDays: age }, code: 'OK' };
}

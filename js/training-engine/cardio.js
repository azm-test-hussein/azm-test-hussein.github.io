// AZM Trainingsengine – P5 Cardio-Integration (intern, nicht freigegeben). Grundlage M11, Master §10.
// V0.1: nur leichte/moderate kontinuierliche Ausdauer. HIIT/SIT gesperrt (auch per Freitext). Sprechtest und eigene
// Anstrengungsskala als Führung; Puls nur als Kontext, keine Pulsverordnung. Keine Kalorien, keine Fettverbrennungsversprechen.
// Cardio-Leistungsdaten getrennt von Kraft-Expositionen; kein e1RM, keine Kraftprogression für Ausdauer.
// Rein: keine Uhr, kein Zufall.
import { haveOf } from './contracts.js';
import { daysBetween, isCalendarDate } from './history.js';
import { buildWeekPlan } from './planner.js';
import { displayMinutes } from './timeline.js';
import { instantMs, openSafetyReports } from './adaptation.js';

export const CARDIO_VERSION = 'cardio-0.1.0-dev';
export const CARDIO_RELEASED = false;
/** HIIT-Gate (HIIT-02): bis zur fachlichen Freigabe aus. Moderate Intervalle brauchen eigene Protokollfreigabe. */
export const HIIT_ENABLED = false;
export const MODERATE_INTERVALS_RELEASED = false;
/** Individuelle Pulsvorgaben (INT-08) nicht freigegeben. */
export const HR_TARGETS_RELEASED = false;

export const CARDIO_PREFERENCES = Object.freeze(['none', 'included', 'separate', 'mixed', 'unknown']);
export const CARDIO_GOALS = Object.freeze(['aerobic_fitness', 'performance', 'health_activity', 'maintenance', 'fat_loss_support']);
export const CARDIO_PRIORITIES = Object.freeze(['strength', 'endurance', 'equal']);
export const INTENTS = Object.freeze(['easy', 'moderate', 'vigorous', 'unknown']);
export const TALK_TEST = Object.freeze({ easy_talk: 'easy', talk_not_sing: 'moderate', few_words: 'vigorous', unknown: 'unknown' });
export const EFFORT_SCALES = Object.freeze({ aerobic_effort_0_10: [0, 10], borg_6_20: [6, 20], session_rpe_0_10: [0, 10] });
export const HR_SOURCES = Object.freeze({ hrMax: ['qualified_measurement', 'age_estimate', 'observed_peak', 'unknown'], hrRest: ['documented_rest_measurement', 'unknown'] });
/** H-Entwicklungswerte (M11 §9.2/§10.3/§6.2): Aufwärmen/Ausklang/Setup/Puffer aus dem M11-Rechenbeispiel, Progressionsfenster. */
export const CARDIO_DEV_H = Object.freeze({
  warmupSec: 180, cooldownSec: 180, setupSec: 60, bufferSec: 120, maxSegments: 50, maxSegmentSec: 4 * 3600, maxMainMinutes: 180,
  progression: { windowDays: 14, maxStepMin: 5, stepDivisorSec: 600 }, separationSoftSec: 3 * 3600,
  hrrClassification: { moderate: [0.40, 0.59], vigorous: [0.60, 0.89], status: 'ACSM_CLASSIFICATION_CONTEXT_ONLY' },
  status: 'H_DEV_DEFAULT_NOT_RELEASED', ref: 'M11§6.2;M11§9.2;M11§10.3;MASTER§10',
});
const FORBIDDEN_TEXT = /(all[\s-]?out|sprint|\bsit\b|tabata|\bhiit\b|maximal|vollgas)/i;

const isObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (/** @type {any} */ v) => typeof v === 'string' && v.length > 0 && v.length <= 200;
const int = (/** @type {any} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Number.isInteger(v) && v >= lo && v <= hi;
const fin = (/** @type {any} */ v) => typeof v === 'number' && Number.isFinite(v);
const stable = (/** @type {any} */ v) => JSON.stringify(v, (_k, x) => (isObj(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const toSec = (/** @type {string} */ hhmm) => Number(hhmm.slice(0, 2)) * 3600 + Number(hhmm.slice(3)) * 60;

// ───────────────────────── Intensität ─────────────────────────
/** Anstrengungsangabe prüfen: Skala Pflicht; RIR/Satz-RPE ist keine aerobe Skala (INT-01). @param {any} e */
export function validateEffort(e) {
  if (!isObj(e) || !('scaleId' in e)) return 'CARDIO_SCALE_MISMATCH';
  const range = /** @type {any} */ (EFFORT_SCALES)[e.scaleId];
  if (!range) return 'CARDIO_SCALE_MISMATCH';
  if (!int(e.value, range[0], range[1])) return 'CARDIO_EFFORT_INVALID';
  return null;
}
/**
 * Beobachtete Intensität aus Sprechtest und aerober 0–10-Skala (M11 §4.1). Borg 6–20 wird nicht umgerechnet.
 * @param {{ talkTest?: string, effort?: any }} o
 */
export function classifyIntensity(o) {
  /** @type {string[]} */ const codes = [];
  const talk = o && o.talkTest !== undefined ? (/** @type {any} */ (TALK_TEST)[o.talkTest] ?? null) : 'unknown';
  if (talk === null) codes.push('TALK_TEST_INVALID');
  /** @type {string} */ let eff = 'unknown';
  if (o && o.effort !== undefined) {
    const bad = validateEffort(o.effort);
    if (bad) codes.push(bad);
    else if (o.effort.scaleId === 'aerobic_effort_0_10') eff = o.effort.value >= 7 ? 'vigorous' : o.effort.value >= 5 ? 'moderate' : 'below_moderate';
    else codes.push('SCALE_NOT_CONVERTED');
  }
  const t = talk || 'unknown';
  if (t !== 'unknown' && eff !== 'unknown' && !(t === eff || (t === 'easy' && eff === 'below_moderate'))) return { intent: 'unknown', codes: [...codes, 'CARDIO_INTENSITY_CONFLICT'], review: true };
  const intent = t !== 'unknown' ? t : eff === 'below_moderate' ? 'easy' : eff;
  return { intent, codes, review: codes.length > 0, measuredThreshold: false };
}

// ───────────────────────── Herzfrequenz (nur Kontext) ─────────────────────────
/** Tanaka-Schätzung (C11): 208 − 0,7 × Alter. Herkunft age_estimate, nie als gemessene HFmax. @param {number} ageYears */
export function hrMaxEstimate(ageYears) {
  if (!int(ageYears, 18, 120)) return { ok: false, code: 'AGE_INVALID_OR_UNSUPPORTED' };
  return { ok: true, bpm: Math.round((208 - 0.7 * ageYears) * 10) / 10, source: 'age_estimate', formula: 'tanaka_208_minus_0.7_age', usableForPrescription: false, ruleRefs: ['INT-06'] };
}
/** @param {any} ref */
function hrRefIssue(ref) {
  if (!isObj(ref) || !isObj(ref.hrMax) || !fin(ref.hrMax.bpm) || ref.hrMax.bpm <= 0 || !HR_SOURCES.hrMax.includes(ref.hrMax.source)) return 'HR_REFERENCE_INVALID';
  if (ref.hrMax.source === 'observed_peak' || ref.hrMax.source === 'unknown') return 'HR_MAX_NOT_MEASURED';
  return null;
}
/**
 * Rechenwerte: HRR = HFmax − Ruhe-HF, Ziel = Ruhe + p·HRR; %HFmax = p·HFmax (INT-07). Getrennte Semantik.
 * @param {any} ref { hrMax: {bpm, source}, hrRest: {bpm, source} } @param {number} fraction 0..1
 */
export function hrReserveTarget(ref, fraction) {
  const bad = hrRefIssue(ref); if (bad) return { ok: false, code: bad };
  if (!fin(fraction) || fraction < 0 || fraction > 1) return { ok: false, code: 'HR_FRACTION_INVALID' };
  if (!isObj(ref.hrRest) || !fin(ref.hrRest.bpm) || ref.hrRest.bpm <= 0 || ref.hrRest.source !== 'documented_rest_measurement') return { ok: false, code: 'HR_REST_NOT_DOCUMENTED' };
  if (!(ref.hrMax.bpm > ref.hrRest.bpm)) return { ok: false, code: 'HR_REFERENCE_INVALID' };
  const hrr = ref.hrMax.bpm - ref.hrRest.bpm;
  return { ok: true, semantics: 'heart_rate_reserve', hrr, targetBpm: Math.round((ref.hrRest.bpm + fraction * hrr) * 10) / 10, hrMaxSource: ref.hrMax.source };
}
/** @param {any} ref @param {number} fraction */
export function hrMaxFraction(ref, fraction) {
  const bad = hrRefIssue(ref); if (bad) return { ok: false, code: bad };
  if (!fin(fraction) || fraction < 0 || fraction > 1) return { ok: false, code: 'HR_FRACTION_INVALID' };
  return { ok: true, semantics: 'percent_hrmax', targetBpm: Math.round(fraction * ref.hrMax.bpm * 10) / 10, hrMaxSource: ref.hrMax.source };
}
/**
 * Pulsangaben als Orientierung. Verordnung nur bei Freigabe + qualifizierter Messung + dokumentierter Ruhe-HF + zuverlässigem
 * Messkontext + kein HF-beeinflussender Faktor. Sonst HR_TARGET_UNSUPPORTED (keine Ersetzung).
 * @param {any} ref @param {{ hrAffectingFactor?: boolean|null, reliability?: string }} [o]
 */
export function hrGuidance(ref, o = {}) {
  /** @type {string[]} */ const codes = [];
  const r = hrReserveTarget(ref, DEV_RANGE[0]);
  if (!r.ok) return { prescription: null, context: null, code: r.code, codes: ['HR_TARGET_UNSUPPORTED'] };
  const lo = /** @type {number} */ (r.targetBpm); const hi = /** @type {number} */ (/** @type {any} */ (hrReserveTarget(ref, DEV_RANGE[1])).targetBpm);
  if (ref.hrMax.source !== 'qualified_measurement') codes.push('HR_MAX_ESTIMATED');
  if (o.hrAffectingFactor !== false) codes.push('HR_AFFECTING_FACTOR_UNCLEAR');
  if (o.reliability !== 'confirmed') codes.push('HR_RELIABILITY_UNKNOWN');
  if (!HR_TARGETS_RELEASED) codes.push('HR_TARGETS_NOT_RELEASED');
  return { prescription: null, code: 'HR_TARGET_UNSUPPORTED', codes, context: { label: 'Orientierung (HRR-Klassifikation moderat 40–59 %), keine Vorgabe, nicht Zone 2', moderateBpm: [lo, hi], source: CARDIO_DEV_H.hrrClassification.status } };
}
const DEV_RANGE = CARDIO_DEV_H.hrrClassification.moderate;
/**
 * Widerspruch Anstrengung ↔ Puls (INT-09): hohe Anstrengung bei Puls unter moderater Klassifikation oder umgekehrt → Review,
 * nie beschleunigen. @param {string} intent @param {number} meanHrBpm @param {any} ref
 */
export function intensityHrConflict(intent, meanHrBpm, ref) {
  const lo = hrReserveTarget(ref, CARDIO_DEV_H.hrrClassification.moderate[0]); const vig = hrReserveTarget(ref, CARDIO_DEV_H.hrrClassification.vigorous[0]);
  if (!lo.ok || !vig.ok || !fin(meanHrBpm) || meanHrBpm <= 0) return { code: 'HR_CONTEXT_UNAVAILABLE', conflict: null };
  const conflict = (intent === 'vigorous' && meanHrBpm < /** @type {number} */ (lo.targetBpm)) || (intent === 'easy' && meanHrBpm >= /** @type {number} */ (vig.targetBpm));
  return { code: conflict ? 'CARDIO_INTENSITY_CONFLICT' : 'NO_CONFLICT', conflict, action: conflict ? 'REVIEW_NO_ACCELERATION' : null };
}

// ───────────────────────── Block, Segmente, Zeit ─────────────────────────
const SEG_KINDS = ['warmup', 'work', 'recovery', 'cooldown'];
/**
 * Segmente prüfen (vor jeder Summation) und Zeiten berechnen. Segmente sind kanonisch; Summen werden berechnet.
 * @param {any} block { method, segments: [{id, kind, durationSec, intensity, active}], setupSec?, bufferSec?, totalDurationSec? }
 */
export function cardioTimeline(block) {
  if (!isObj(block) || !Array.isArray(block.segments) || block.segments.length < 1 || block.segments.length > CARDIO_DEV_H.maxSegments) return { ok: false, code: 'CARDIO_SEGMENT_INVALID' };
  for (const s of block.segments) {
    if (!isObj(s) || !SEG_KINDS.includes(s.kind) || !int(s.durationSec, 1, CARDIO_DEV_H.maxSegmentSec) || !INTENTS.includes(s.intensity) || typeof s.active !== 'boolean') return { ok: false, code: 'CARDIO_SEGMENT_INVALID' };
  }
  for (const k of ['setupSec', 'bufferSec']) if (block[k] !== undefined && !int(block[k], 0, 3600)) return { ok: false, code: 'CARDIO_SEGMENT_INVALID' };
  const executionSec = block.segments.reduce((/** @type {number} */ n, /** @type {any} */ s) => n + s.durationSec, 0);
  const activeSec = block.segments.filter((/** @type {any} */ s) => s.active).reduce((/** @type {number} */ n, /** @type {any} */ s) => n + s.durationSec, 0);
  /** @type {Record<string, number>} */ const activeByIntensity = {};
  for (const s of block.segments) if (s.active) activeByIntensity[s.intensity] = (activeByIntensity[s.intensity] || 0) + s.durationSec;
  const workSec = block.segments.filter((/** @type {any} */ s) => s.kind === 'work').reduce((/** @type {number} */ n, /** @type {any} */ s) => n + s.durationSec, 0);
  const totalSec = executionSec + (block.setupSec || 0) + (block.bufferSec || 0);
  if (block.totalDurationSec !== undefined && block.totalDurationSec !== totalSec && block.totalDurationSec !== executionSec) return { ok: false, code: 'CARDIO_DURATION_MISMATCH', executionSec, totalSec };
  return { ok: true, code: 'OK', executionSec, activeSec, passiveSec: executionSec - activeSec, workSec, activeByIntensity, totalSec, intervalCount: block.segments.filter((/** @type {any} */ s) => s.kind === 'work').length };
}
/**
 * Freigabe-Gate eines Blocks (HIIT-01…03): nur kontinuierlich leicht/moderat; Freitext mit intensiven Begriffen → abgelehnt.
 * @param {any} block
 */
export function cardioBlockGate(block) {
  const texts = isObj(block) ? [block.freeText, block.label, block.protocolId].filter((x) => typeof x === 'string') : [];
  if (texts.some((t) => FORBIDDEN_TEXT.test(t))) return { ok: false, code: 'SIT_NOT_SUPPORTED' };
  if (!isObj(block) || !['continuous', 'interval'].includes(block.method)) return { ok: false, code: 'CARDIO_METHOD_INVALID' };
  const tl = cardioTimeline(block); if (!tl.ok) return { ok: false, code: tl.code };
  const work = block.segments.filter((/** @type {any} */ s) => s.kind === 'work');
  if (work.some((/** @type {any} */ s) => s.intensity === 'vigorous')) return { ok: false, code: 'HIIT_NOT_AVAILABLE', enabled: HIIT_ENABLED };
  if (work.some((/** @type {any} */ s) => s.intensity === 'unknown')) return { ok: false, code: 'CARDIO_INTENSITY_INVALID' };
  if (block.method === 'interval') return { ok: false, code: MODERATE_INTERVALS_RELEASED ? 'OK' : 'MODERATE_INTERVALS_NOT_RELEASED' };
  if (work.length !== 1) return { ok: false, code: 'CARDIO_SEGMENT_INVALID' };
  return { ok: true, code: 'OK', timeline: tl };
}

// ───────────────────────── Modalitäten ─────────────────────────
/**
 * Verifizierte Cardio-Modalitäten nach Ausstattung, Ort, Ausschlüssen. Kein medizinischer Tausch, keine Umrechnung (CT-10).
 * @param {any} db @param {any} req { equipment, exclusions, cardio: { excludedModalityIds?, outdoorAvailable?, poolAvailable? } }
 */
export function cardioModalities(db, req) {
  const have = haveOf(req.equipment); const x = req.exclusions || { exerciseIds: [], familyIds: [] }; const c = req.cardio || {};
  /** @type {Record<string, number>} */ const dropped = {};
  const drop = (/** @type {string} */ k) => { dropped[k] = (dropped[k] || 0) + 1; return false; };
  const ex = new Set(c.excludedModalityIds || []);
  const pool = db.exercises().filter((/** @type {any} */ e) => {
    if (e.category !== 'cardio') return false;
    if (!db.recommendable(e)) return drop('NOT_VERIFIED');
    if (x.exerciseIds.includes(e.exerciseId) || x.familyIds.includes(e.familyId) || ex.has(e.exerciseId)) return drop('CARDIO_EXCLUDED');
    if (!e.cardioProfile || !e.cardioProfile.supportedMethods.includes('steady_state')) return drop('METHOD_NOT_SUPPORTED');
    const loc = e.cardioProfile.location;
    if (loc === 'outdoor' && c.outdoorAvailable !== true) return drop('OUTDOOR_NOT_CONFIRMED');
    if (loc === 'pool' && c.poolAvailable !== true) return drop('POOL_NOT_CONFIRMED');
    if (loc !== 'outdoor' && !db.fitsEquipment(e, have)) return drop('CARDIO_EQUIPMENT_MISMATCH');
    return true;
  }).sort((/** @type {any} */ a, /** @type {any} */ b) => (a.exerciseId < b.exerciseId ? -1 : 1));
  return { pool, dropped };
}

/**
 * C-175: Cardio-Teil eines gespeicherten Plans (plan.cardio) gegen den Katalog prüfen, bevor er übernommen wird.
 * Jede Modalität (cardio.modality.exerciseId und blocks[].modalityId) muss im Katalog existieren, Kategorie „cardio“ haben,
 * empfehlbar sein (fachlich geprüft bzw. simuliert im Testbetrieb) und kontinuierliche Ausdauer unterstützen; jeder Block
 * muss das Freigabe-Gate bestehen. „kein Cardio“ ohne Blöcke ist gültig. Gleiche Regeln wie cardioModalities/cardioBlockGate.
 * @param {any} cardio @param {any} db
 * @returns {{ok: boolean, code: string, path?: string}}
 */
export function validateCardioPlanModalities(cardio, db) {
  if (cardio === null || cardio === undefined) return { ok: true, code: 'OK' };
  if (!isObj(cardio)) return { ok: false, code: 'CARDIO_PLAN_INVALID', path: 'cardio' };
  const blocks = cardio.blocks === undefined ? [] : cardio.blocks;
  if (!Array.isArray(blocks)) return { ok: false, code: 'CARDIO_PLAN_INVALID', path: 'cardio.blocks' };
  if (cardio.preference === 'none') return blocks.length ? { ok: false, code: 'CARDIO_PLAN_INVALID', path: 'cardio.blocks' } : { ok: true, code: 'OK' };
  /** @type {[string, any][]} */
  const ids = [];
  if (cardio.modality !== null && cardio.modality !== undefined) ids.push(['cardio.modality', isObj(cardio.modality) ? cardio.modality.exerciseId : null]);
  blocks.forEach((/** @type {any} */ b, /** @type {number} */ i) => ids.push([`cardio.blocks[${i}].modalityId`, isObj(b) ? b.modalityId : null]));
  for (const [path, id] of ids) {
    const e = typeof id === 'string' && db && typeof db.byId === 'function' ? db.byId(id) : null;
    if (!e) return { ok: false, code: 'CARDIO_MODALITY_UNKNOWN', path };
    if (e.category !== 'cardio') return { ok: false, code: 'CARDIO_MODALITY_NOT_CARDIO', path };
    if (!db.recommendable(e)) return { ok: false, code: 'CARDIO_MODALITY_NOT_ALLOWED', path };
    if (!e.cardioProfile || !Array.isArray(e.cardioProfile.supportedMethods) || !e.cardioProfile.supportedMethods.includes('steady_state')) return { ok: false, code: 'CARDIO_MODALITY_NOT_ALLOWED', path };
  }
  for (let i = 0; i < blocks.length; i++) {
    const g = cardioBlockGate(blocks[i]);
    if (!g.ok) return { ok: false, code: g.code, path: `cardio.blocks[${i}]` };
  }
  return { ok: true, code: 'OK' };
}

// ───────────────────────── Logs, Dosis, Leistungsdaten ─────────────────────────
const LOG_STATUS = ['completed', 'partial', 'stopped', 'skipped', 'unknown'];
/** @param {any} l */
export function validateCardioLog(l) {
  if (!isObj(l)) return ['LOG_NOT_OBJECT'];
  const f = [];
  for (const k of ['logId', 'blockId', 'protocolId', 'modalityId', 'planRevision', 'slotId']) if (!str(l[k])) f.push(k);
  if (!isCalendarDate(l.localDate)) f.push('localDate');
  if (!LOG_STATUS.includes(l.status)) f.push('status');
  if (!['regular', 'deload', 'reentry', 'adjusted', 'calibration'].includes(l.phase)) f.push('phase');
  if (l.revision !== undefined && !int(l.revision, 1, 1e6)) f.push('revision');
  if (l.status !== 'skipped') {
    if (instantMs(l.startedAt) === null || instantMs(l.endedAt) === null || /** @type {number} */ (instantMs(l.endedAt)) <= /** @type {number} */ (instantMs(l.startedAt))) f.push('startedAt/endedAt');
    if (!Array.isArray(l.actualSegments) || l.actualSegments.some((/** @type {any} */ s) => !isObj(s) || !int(s.durationSec, 1, CARDIO_DEV_H.maxSegmentSec) || !INTENTS.includes(s.intensity) || typeof s.active !== 'boolean')) f.push('actualSegments');
    if (l.mainEffort !== undefined && l.mainEffort !== null && validateEffort(l.mainEffort)) f.push('mainEffort');
    if (l.talkTest !== undefined && !(l.talkTest in TALK_TEST)) f.push('talkTest');
    if (!['explicit_none', 'reported', 'unsure', 'unknown'].includes(l.symptomStatus)) f.push('symptomStatus');
    if (!['as_planned', 'harder_than_planned', 'poor', 'unknown'].includes(l.tolerance)) f.push('tolerance');
    if (!(l.disruptiveFatigue === null || typeof l.disruptiveFatigue === 'boolean')) f.push('disruptiveFatigue');
    if (l.performance !== undefined && (!isObj(l.performance) || Object.values(l.performance).some((v) => !(v === null || (fin(v) && /** @type {number} */ (v) >= 0))))) f.push('performance');
  }
  return f;
}
/** Doppelte Logs/Importe einmal zählen; gleiche Revision mit anderem Inhalt → Konflikt; gelöscht entfernt. @param {any[]} logs */
export function dedupeCardioLogs(logs) {
  /** @type {Map<string, any[]>} */ const m = new Map(); const invalid = [];
  for (const l of Array.isArray(logs) ? logs : []) { const v = validateCardioLog(l); if (v.length) { invalid.push({ logId: isObj(l) ? l.logId : null, issues: v }); continue; } const a = m.get(l.logId) || []; a.push(l); m.set(l.logId, a); }
  /** @type {any[]} */ const out = []; /** @type {string[]} */ const conflicts = []; let duplicates = 0;
  for (const [id, a] of m) {
    const mx = Math.max(...a.map((x) => x.revision || 1)); const top = a.filter((x) => (x.revision || 1) === mx);
    const u = new Set(top.map(stable)); duplicates += top.length - u.size;
    if (u.size > 1) { conflicts.push(id); continue; }
    if (top[0].deleted === true) continue;
    out.push(top[0]);
  }
  out.sort((x, y) => (x.localDate < y.localDate ? -1 : x.localDate > y.localDate ? 1 : (instantMs(x.startedAt) || 0) - (instantMs(y.startedAt) || 0)));
  return { logs: out, duplicates, conflicts, invalid };
}
/** Tempo/Geschwindigkeit nur bei Distanz und aktiver Dauer > 0 (C11-089/090). @param {number|null} distanceM @param {number|null} activeSec */
export function paceAndSpeed(distanceM, activeSec) {
  if (!fin(distanceM) || !fin(activeSec) || /** @type {number} */ (distanceM) <= 0 || /** @type {number} */ (activeSec) <= 0) return { ok: false, code: 'PACE_NOT_COMPUTABLE', speedKmh: null, paceSecPerKm: null };
  const km = /** @type {number} */ (distanceM) / 1000;
  return { ok: true, speedKmh: Math.round((km / (/** @type {number} */ (activeSec) / 3600)) * 100) / 100, paceSecPerKm: Math.round((/** @type {number} */ (activeSec) / km) * 10) / 10 };
}
/**
 * WHO-Information (DOSE-01…03): moderate + 2 × intensive bekannte aktive Minuten, keine Doppelzählung (gleiche Aktivität
 * aus mehreren Quellen einmal; überlappende Zeiträume einmal; Widerspruch → unklar). Kein Soll, kein Nachholziel.
 * @param {any[]} activities [{ activityId, startedAt, endedAt, segments: [{durationSec, intensity, active, classificationStatus}] }]
 */
export function weeklyDose(activities) {
  /** @type {Map<string, any[]>} */ const m = new Map(); let invalid = 0;
  for (const a of Array.isArray(activities) ? activities : []) {
    if (!isObj(a) || !str(a.activityId) || !Array.isArray(a.segments) || a.segments.some((/** @type {any} */ s) => !isObj(s) || !int(s.durationSec, 1, CARDIO_DEV_H.maxSegmentSec))) { invalid++; continue; }
    const arr = m.get(a.activityId) || []; arr.push(a); m.set(a.activityId, arr);
  }
  let moderateSec = 0; let vigorousSec = 0; let unknownSec = 0; let lightSec = 0; /** @type {string[]} */
  const unclear = [];
  /** @type {any[]} */
  const spans = [];
  for (const [id, arr] of m) {
    if (new Set(arr.map((a) => stable(a.segments))).size > 1) { unclear.push(id); continue; }
    const a = arr[0]; const s0 = instantMs(a.startedAt); const s1 = instantMs(a.endedAt);
    if (s0 !== null && s1 !== null && spans.some(([p, q]) => s0 < q && s1 > p)) { unclear.push(id); continue; } // überlappende Quelle → nicht doppelt
    if (s0 !== null && s1 !== null) spans.push([s0, s1]);
    for (const s of a.segments) {
      if (!s.active) continue;
      if (s.classificationStatus === 'unknown' || s.intensity === 'unknown') unknownSec += s.durationSec;
      else if (s.intensity === 'moderate') moderateSec += s.durationSec;
      else if (s.intensity === 'vigorous') vigorousSec += s.durationSec;
      else lightSec += s.durationSec;
    }
  }
  const mm = (/** @type {number} */ x) => Math.round((x / 60) * 10) / 10;
  return { moderateMin: mm(moderateSec), vigorousMin: mm(vigorousSec), lightMin: mm(lightSec), unknownMin: mm(unknownSec), equivalentModerateMin: mm(moderateSec + 2 * vigorousSec),
    complete: unknownSec === 0 && unclear.length === 0 && invalid === 0, unclearActivityIds: unclear, invalid, info: 'WHO: 150–300 moderate bzw. 75–150 intensive Minuten pro Woche als Information, kein Pflicht- oder Nachholziel',
    calories: null, ruleRefs: ['DOSE-01', 'DOSE-02', 'DOSE-03', 'FAT-02'] };
}
/**
 * Cardio-Leistungsdaten getrennt je Protokoll (PROG-02): Dauer, Distanz/Tempo, Anstrengung. Deskriptiv, keine Fitnessdiagnose.
 * @param {any[]} logs @param {string} protocolId
 */
export function cardioPerformance(logs, protocolId) {
  const d = dedupeCardioLogs(logs);
  const rows = d.logs.filter((l) => l.protocolId === protocolId && l.status === 'completed' && l.phase === 'regular').map((l) => {
    const active = l.actualSegments.filter((/** @type {any} */ s) => s.active).reduce((/** @type {number} */ n, /** @type {any} */ s) => n + s.durationSec, 0);
    const p = l.performance || {};
    return { logId: l.logId, localDate: l.localDate, activeSec: active, ...paceAndSpeed(p.distanceM ?? null, active), effort: l.mainEffort || null, talkTest: l.talkTest || 'unknown', meanHrBpm: p.meanHrBpm ?? null };
  });
  return { protocolId, sessions: rows, separateFromStrength: true, e1rm: null, note: 'Deskriptiv; Puls allein ist kein Fitnessnachweis', conflicts: d.conflicts };
}

// ───────────────────────── Progression (M11 §6.2/§10.2) ─────────────────────────
/** Schritt in Minuten: min(5, floor(Hauptteil-Sekunden / 600)); < 1 → halten. @param {number} mainSec */
export const cardioStepMinutes = (mainSec) => Math.min(CARDIO_DEV_H.progression.maxStepMin, Math.floor(mainSec / CARDIO_DEV_H.progression.stepDivisorSec));
export const CARDIO_TEXT = Object.freeze({
  STOP_EMERGENCY_LOCAL: 'Sofort stoppen und Notfallhinweis beachten.', HOLD_OR_REVIEW_SAFETY: 'Keine Steigerung: Sicherheitslage oder Ermüdung ungeklärt.',
  HOLD_PHASE: 'Keine Steigerung in Entlastung, Wiedereinstieg oder Pause.', REVIEW_METHOD: 'Steigerung nur für leichte/moderate kontinuierliche Einheiten.',
  HOLD_MAINTENANCE: 'Dauer bleibt: kein Steigerungswunsch.', REVIEW_BASELINE: 'Keine vergleichbare Ausgangsbasis.', HOLD_REVIEW: 'Letzte Einheit unvollständig, unklar oder nicht gut verträglich.',
  HOLD_INSUFFICIENT_DATA: 'Noch keine zwei passenden Einheiten an verschiedenen Tagen in 14 Tagen.', REVIEW_CONFLICT: 'Andere Steigerung oder ungeklärte Kraftbelastung zuerst klären.',
  HOLD_SMALL_STEP: 'Hauptteil zu kurz für einen ganzen Minutenschritt: Dauer bleibt.', HOLD_TIME_OR_CONFLICT: 'Längere Dauer passt nicht ins Zeitbudget: Dauer bleibt.',
  PROPOSE_DURATION_INCREASE: 'Vorschlag: Hauptteil etwas länger bei gleicher Intensität. Wird erst nach deiner Bestätigung übernommen.',
});
/**
 * @param {any} c { safety, readinessDecision, safetyReports?, phase, block, progressionOptIn, logs, asOf, planRevision, profileRevision,
 *   time: { budgetSec, kind: 'flexible'|'hard', otherTypicalSec, otherLongSec }, competingProposal?: boolean }
 */
export function proposeCardioProgression(c) {
  const out = (/** @type {string} */ code, /** @type {any} */ extra = {}) => ({ code, explanation: [/** @type {any} */ (CARDIO_TEXT)[code]], requiresUserConfirmation: code === 'PROPOSE_DURATION_INCREASE', automaticChange: false, released: CARDIO_RELEASED, ruleVersion: CARDIO_VERSION, ...extra });
  const s = (c && c.safety) || {};
  if (s.acuteRedFlag === true) return out('STOP_EMERGENCY_LOCAL');
  if (s.released !== true || s.profileConfirmed !== true || s.painOrWarning !== false || openSafetyReports(c.safetyReports || []).blocked) return out('HOLD_OR_REVIEW_SAFETY', { codes: ['CARDIO_SAFETY_REVIEW'] });
  if (!['REGULAR', 'CONTEXT_ONLY'].includes(c.readinessDecision)) return out('HOLD_OR_REVIEW_SAFETY', { codes: ['READINESS_' + String(c.readinessDecision)] });
  if (c.phase !== 'regular' || !c.block || c.block.phase !== 'regular') return out('HOLD_PHASE');
  const g = cardioBlockGate(c.block);
  if (!g.ok || c.block.method !== 'continuous') return out('REVIEW_METHOD', { codes: [g.code] });
  if (c.progressionOptIn !== true) return out('HOLD_MAINTENANCE');
  if (!isCalendarDate(c.asOf) || !str(c.planRevision) || !str(c.profileRevision)) return out('REVIEW_BASELINE', { codes: ['CONTEXT_INVALID'] });
  const d = dedupeCardioLogs(c.logs);
  if (d.conflicts.length) return out('HOLD_REVIEW', { codes: ['LOG_DUPLICATE_OR_CONFLICT'] });
  const block = c.block; const main = block.segments.find((/** @type {any} */ x) => x.kind === 'work');
  const mine = d.logs.filter((l) => l.blockId === block.blockId && l.status !== 'skipped'); // skipped: weder Null noch Erfolg
  if (mine.some((l) => daysBetween(l.localDate, c.asOf) < 0)) return out('HOLD_REVIEW', { codes: ['LOG_IN_FUTURE'] });
  if (!mine.length) return out('REVIEW_BASELINE');
  const latest = mine[mine.length - 1];
  /** @param {any} l */
  const qualifies = (l) => {
    const mainActual = l.actualSegments.find((/** @type {any} */ x) => x.plannedId === main.id);
    const cls = classifyIntensity({ talkTest: l.talkTest, effort: l.mainEffort || undefined });
    return l.status === 'completed' && l.phase === 'regular' && l.confirmed === true && l.planRevision === c.planRevision && l.protocolId === block.protocolId
      && mainActual && mainActual.durationSec >= main.durationSec && cls.intent === main.intensity && !cls.review
      && l.symptomStatus === 'explicit_none' && l.tolerance === 'as_planned' && l.disruptiveFatigue === false;
  };
  if (latest.symptomStatus === 'reported' || latest.symptomStatus === 'unsure') return out('HOLD_OR_REVIEW_SAFETY', { codes: ['SYMPTOM_IN_LATEST_LOG'] });
  if (latest.disruptiveFatigue === true) return out('HOLD_OR_REVIEW_SAFETY', { codes: ['DISRUPTIVE_FATIGUE'] });
  if (!qualifies(latest)) return out('HOLD_REVIEW', { codes: ['LATEST_NOT_QUALIFIED'], logId: latest.logId });
  const recent = mine.filter((l) => daysBetween(l.localDate, c.asOf) <= CARDIO_DEV_H.progression.windowDays - 1);
  // Neueste zwei an verschiedenen Tagen, ohne Überspringen einer nicht qualifizierten jüngeren Einheit.
  /** @type {any[]} */ const picked = [];
  for (let i = recent.length - 1; i >= 0 && picked.length < 2; i--) {
    const l = recent[i];
    if (picked.length && picked[0].localDate === l.localDate) continue; // gleicher Tag zählt nicht doppelt
    if (!qualifies(l)) return out('HOLD_REVIEW', { codes: ['INTERMEDIATE_NOT_QUALIFIED'], logId: l.logId });
    picked.push(l);
  }
  if (picked.length < 2) return out('HOLD_INSUFFICIENT_DATA');
  if (c.competingProposal === true) return out('REVIEW_CONFLICT');
  const step = cardioStepMinutes(main.durationSec);
  if (step < 1) return out('HOLD_SMALL_STEP', { stepMin: 0 });
  const newMain = main.durationSec + 60 * step;
  const t = c.time || {};
  if (!int(t.budgetSec, 60, 6 * 3600) || !['flexible', 'hard'].includes(t.kind) || !int(t.otherTypicalSec, 0, 6 * 3600) || !int(t.otherLongSec, 0, 6 * 3600)) return out('HOLD_TIME_OR_CONFLICT', { codes: ['TIME_ESTIMATE_UNKNOWN'] });
  const tl = cardioTimeline({ ...block, totalDurationSec: undefined, segments: block.segments.map((/** @type {any} */ x) => (x.id === main.id ? { ...x, durationSec: newMain } : x)) });
  if (!tl.ok) return out('HOLD_TIME_OR_CONFLICT', { codes: [tl.code] });
  const typical = t.otherTypicalSec + /** @type {number} */ (tl.totalSec); const long = t.otherLongSec + /** @type {number} */ (tl.totalSec);
  if (typical > t.budgetSec || (t.kind === 'hard' && long > t.budgetSec)) return out('HOLD_TIME_OR_CONFLICT', { codes: ['CARDIO_TIME_EXCEEDED'], typicalSec: typical, longSec: long });
  return out('PROPOSE_DURATION_INCREASE', { proposal: { proposalId: ['cardio', block.blockId, c.planRevision, c.profileRevision, picked.map((l) => l.logId).sort().join(',')].join('|'), type: 'increase_main_duration',
    basePlanRevision: c.planRevision, baseProfileRevision: c.profileRevision, slotId: block.slotId, blockId: block.blockId, protocolId: block.protocolId, evidenceLogIds: picked.map((l) => l.logId).reverse(),
    changes: { workDurationSec: { from: main.durationSec, to: newMain } }, stepMin: step, onlyOneVariable: true, reasonCodes: ['TWO_COMPARABLE_SESSIONS', 'TIME_FITS', 'PROGRESSION_OPT_IN'], ruleVersion: CARDIO_VERSION,
    timeRisk: long > t.budgetSec ? 'LONG_SCENARIO_OVER_BUDGET' : null } });
}
/**
 * Übernahme mit erneuter Prüfung (C11-084/085): gleiche proposalId nur einmal; geänderte Plan-/Profilrevision → stale.
 * @param {any} proposal @param {{ planRevision: string, profileRevision: string, appliedProposalIds?: string[], safety: any }} current @param {'accept'|'reject'} choice
 */
export function applyCardioProposal(proposal, current, choice) {
  if (!isObj(proposal) || !str(proposal.proposalId)) return { applied: false, code: 'PROPOSAL_INVALID' };
  if ((current.appliedProposalIds || []).includes(proposal.proposalId)) return { applied: false, code: 'PROPOSAL_ALREADY_APPLIED' };
  if (choice === 'reject') return { applied: false, code: 'REJECTED_BY_USER', planUnchanged: true };
  if (choice !== 'accept') return { applied: false, code: 'CHOICE_INVALID' };
  const s = current.safety || {};
  if (s.released !== true || s.profileConfirmed !== true || s.painOrWarning !== false) return { applied: false, code: 'CARDIO_SAFETY_REVIEW' };
  if (current.planRevision !== proposal.basePlanRevision || current.profileRevision !== proposal.baseProfileRevision) return { applied: false, code: 'PROPOSAL_STALE' };
  return { applied: true, code: 'APPLIED', proposalId: proposal.proposalId, newWorkDurationSec: proposal.changes.workDurationSec.to, confirmationCounterReset: true, historyUnchanged: true };
}

// ───────────────────────── Wochenplanung Kraft + Ausdauer ─────────────────────────
/** @param {any} slot */
function slotIssue(slot) {
  if (!isObj(slot) || !str(slot.slotId) || !int(slot.weekday, 0, 6)) return 'SLOT_INVALID';
  if (slot.confirmed !== true) return 'CARDIO_SLOT_NOT_CONFIRMED';
  if (!Array.isArray(slot.allowedBlocks) || !slot.allowedBlocks.length || slot.allowedBlocks.some((/** @type {any} */ b) => !['strength', 'cardio'].includes(b))) return 'SLOT_INVALID';
  if (!int(slot.budgetMinutes, 10, 240) || !['flexible', 'hard'].includes(slot.budgetKind)) return 'SLOT_BUDGET_INVALID';
  if (slot.localStart !== null && slot.localStart !== undefined && !HHMM.test(slot.localStart)) return 'SLOT_TIME_INVALID';
  return null;
}
/** Cardio-Block erzeugen (kontinuierlich): Aufwärmen, Hauptteil, Ausklang. @param {any} o */
function makeBlock(o) {
  return { blockId: `cardio_${o.slotId}`, slotId: o.slotId, planRevision: o.planRevision, modalityId: o.modality.exerciseId, variantRevision: o.modality.variantVersion, protocolId: `${o.modality.exerciseId}|${o.intent}|continuous`,
    method: 'continuous', phase: o.phase, intensityIntent: { method: 'perceived_effort', scaleId: 'aerobic_effort_0_10', range: o.intent === 'moderate' ? [5, 6] : null, talkIntent: o.intent === 'moderate' ? 'talk_not_sing' : 'easy_talk', physiologicalZone: null, zoneLabel: o.intent === 'moderate' ? null : 'leicht (Zone-2-orientiert, nicht gemessen)', heartRateTarget: null },
    segments: [{ id: 's1', kind: 'warmup', durationSec: CARDIO_DEV_H.warmupSec, intensity: 'easy', active: true }, { id: 's2', kind: 'work', durationSec: o.mainMinutes * 60, intensity: o.intent, active: true }, { id: 's3', kind: 'cooldown', durationSec: CARDIO_DEV_H.cooldownSec, intensity: 'easy', active: true }],
    setupSec: CARDIO_DEV_H.setupSec, bufferSec: o.combined ? 0 : CARDIO_DEV_H.bufferSec, bufferNote: o.combined ? 'Puffer bereits im Kraftteil enthalten (nicht doppelt)' : null, ruleVersion: CARDIO_VERSION };
}
export const DAY_KINDS = Object.freeze(['rest', 'strength_only', 'cardio_only', 'combined']);

/**
 * Kombinierte Wochenplanung (M11 §10.1). Kraftplan aus buildWeekPlan, Cardio nur in bestätigten Slots, keine Zusatztage.
 * req.cardio = { preference, goal, priority, intent: 'easy'|'moderate', mainMinutes, baselineSource, progressionOptIn?, preferredModalityIds?,
 *   excludedModalityIds?, hiitRequested?, freeText?, outdoorAvailable?, poolAvailable?, slots: [...], restDays?: number[] }
 * @param {any} req @param {any} db
 */
export function buildConcurrentWeekPlan(req, db) {
  const base = { cardioVersion: CARDIO_VERSION, released: CARDIO_RELEASED, releasable: false, productionUse: 'BLOCKED_ENGINE_NOT_RELEASED' };
  const c = req && req.cardio;
  const s = (req && req.safety) || {};
  if (s.acuteRedFlag === true) return { ok: false, code: 'STOP_EMERGENCY_LOCAL', ...base };
  if (s.released !== true) return { ok: false, code: 'CARDIO_SAFETY_REVIEW', ...base };
  if (!isObj(c) || !CARDIO_PREFERENCES.includes(c.preference) || c.preference === 'unknown') return { ok: false, code: 'CARDIO_PREF_MISSING', ...base, note: 'Rückfrage, kein Standardwert' };
  if (req.phase === 'paused') return { ok: false, code: 'PROGRAM_PAUSED', ...base, note: 'Kein Plan mit leeren Trainingstagen' };
  const { cardio: _c, ...strengthReq } = req;
  // Hartes Limit (Entwicklungsannahme C-128): Slot-Budget ist maßgeblich.
  const strength = /** @type {any} */ (buildWeekPlan(strengthReq, db));
  if (!strength.ok) return { ok: false, code: 'STRENGTH_PLAN_FAILED', strengthCode: strength.code, strength, ...base };
  /** @type {any[]} */ const reasons = [];
  if (c.preference === 'none') return { ok: true, code: 'OK_STRENGTH_ONLY', ...base, strength, cardioBlocks: [], days: dayTable(strength, [], c.restDays), reasons: [{ code: 'CARDIO_PREFERENCE_NONE', ruleRefs: ['MASTER§10'] }] };
  if (c.hiitRequested === true) reasons.push({ code: 'HIIT_NOT_AVAILABLE', ruleRefs: ['HIIT-02'] });
  if (typeof c.freeText === 'string' && FORBIDDEN_TEXT.test(c.freeText)) return { ok: false, code: 'SIT_NOT_SUPPORTED', ...base };
  if (!['easy', 'moderate'].includes(c.intent)) return { ok: false, code: c.intent === 'vigorous' ? 'HIIT_NOT_AVAILABLE' : 'CARDIO_INTENSITY_INVALID', ...base };
  if (!int(c.mainMinutes, 1, CARDIO_DEV_H.maxMainMinutes) || !['user_reported', 'history', 'user_chosen'].includes(c.baselineSource)) return { ok: false, code: 'CLARIFY_BASELINE', ...base, note: 'Keine erfundene Startdauer: Ausgangslage erfragen (PROG-01, PROG-03)' };
  if (c.goal !== undefined && c.goal !== null && !CARDIO_GOALS.includes(c.goal)) return { ok: false, code: 'CARDIO_GOAL_INVALID', ...base };
  if (c.goal === 'fat_loss_support') reasons.push({ code: 'NO_FAT_LOSS_PROMISE_NO_CALORIES', ruleRefs: ['FAT-01', 'FAT-02'] });
  const slots = Array.isArray(c.slots) ? c.slots : [];
  for (const sl of slots) { const si = slotIssue(sl); if (si) return { ok: false, code: si, slotId: isObj(sl) ? sl.slotId : null, ...base }; }
  if (new Set(slots.map((/** @type {any} */ x) => x.slotId)).size !== slots.length) return { ok: false, code: 'SLOT_INVALID', ...base };
  // Kraftsitzungen müssen in bestätigten Kraft-Slots liegen (keine erfundenen Tage).
  const sessions = strength.sessions;
  if (sessions.some((/** @type {any} */ x) => x.weekday === null)) return { ok: false, code: 'TRAINING_DAYS_REQUIRED', ...base };
  /** @type {Map<number, any>} */ const strengthSlotByDay = new Map();
  for (const ss of sessions) {
    const sl = slots.find((/** @type {any} */ x) => x.weekday === ss.weekday && x.allowedBlocks.includes('strength'));
    if (!sl) return { ok: false, code: 'STRENGTH_DAY_NOT_IN_CONFIRMED_SLOT', weekday: ss.weekday, ...base };
    strengthSlotByDay.set(ss.weekday, sl);
  }
  const rest = new Set(Array.isArray(c.restDays) ? c.restDays : []);
  // Cardio-Slots je Präferenz.
  const combinedSlots = slots.filter((/** @type {any} */ x) => x.allowedBlocks.includes('cardio') && x.allowedBlocks.includes('strength') && [...strengthSlotByDay.values()].includes(x));
  const cardioOnly = slots.filter((/** @type {any} */ x) => x.allowedBlocks.length === 1 && x.allowedBlocks[0] === 'cardio');
  if (c.preference === 'included' && cardioOnly.length) return { ok: false, code: 'PREFERENCE_SLOT_CONFLICT', ...base, note: '„included“ mit separatem Cardio-Slot: ausdrückliche Wahl „mixed“ nötig' };
  if (c.preference === 'separate' && combinedSlots.length) return { ok: false, code: 'PREFERENCE_SLOT_CONFLICT', ...base, note: '„separate“ mit kombiniertem Slot: Slots oder Präferenz anpassen' };
  const targets = c.preference === 'included' ? combinedSlots : c.preference === 'separate' ? cardioOnly : [...combinedSlots, ...cardioOnly];
  if (!targets.length) return { ok: false, code: 'CARDIO_SLOT_NOT_CONFIRMED', ...base };
  for (const t of targets) if (rest.has(t.weekday)) return { ok: false, code: 'DAY_KIND_MISMATCH', weekday: t.weekday, ...base };
  if (combinedSlots.some((/** @type {any} */ x) => targets.includes(x)) && !CARDIO_PRIORITIES.includes(c.priority)) return { ok: false, code: 'CARDIO_PRIORITY_MISSING', ...base, note: 'Kraft- und Ausdauerpriorität ausdrücklich wählen (CT-02)' };
  const { pool, dropped } = cardioModalities(db, req);
  if (!pool.length) return { ok: false, code: 'REVIEW_NO_CANDIDATE', dropped, ...base };
  const pref = Array.isArray(c.preferredModalityIds) ? c.preferredModalityIds : [];
  if (pref.some((/** @type {any} */ id) => !db.byId(id) || db.byId(id).category !== 'cardio')) return { ok: false, code: 'CARDIO_MODALITY_UNKNOWN', ...base };
  const ranked = pool.slice().sort((/** @type {any} */ a, /** @type {any} */ b) => {
    const ia = pref.indexOf(a.exerciseId); const ib = pref.indexOf(b.exerciseId);
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || (a.exerciseId < b.exerciseId ? -1 : 1);
  });
  if (pref.length && !pref.some((/** @type {any} */ id) => pool.some((/** @type {any} */ p) => p.exerciseId === id))) reasons.push({ code: 'PREFERRED_MODALITY_UNAVAILABLE', dropped });
  const modality = ranked[0];
  const planRevision = String(req.planRevision || 'plan-dev');
  /** @type {any[]} */ const blocks = []; /** @type {any[]} */ const slotResults = [];
  for (const t of targets.slice().sort((/** @type {any} */ a, /** @type {any} */ b) => a.weekday - b.weekday || (a.slotId < b.slotId ? -1 : 1))) {
    const combined = combinedSlots.includes(t);
    const block = makeBlock({ slotId: t.slotId, planRevision, modality, intent: c.intent, mainMinutes: c.mainMinutes, phase: req.phase === 'deload' ? 'deload' : 'regular', combined });
    const g = cardioBlockGate(block); if (!g.ok) return { ok: false, code: g.code, ...base };
    const cSec = /** @type {number} */ (/** @type {any} */ (g.timeline).totalSec);
    const ss = combined ? sessions.find((/** @type {any} */ x) => x.weekday === t.weekday) : null;
    const typical = (ss ? ss.timeline.seconds.typical : 0) + cSec; const long = (ss ? ss.timeline.seconds.long : 0) + cSec;
    const budget = t.budgetMinutes * 60;
    const status = typical > budget ? 'CARDIO_TIME_EXCEEDED' : t.budgetKind === 'hard' && long > budget ? 'CARDIO_TIME_EXCEEDED' : long > budget ? 'TIME_BUDGET_RISK' : 'FITS';
    const order = !combined ? ['cardio'] : c.priority === 'endurance' ? ['cardio', 'strength'] : c.priority === 'strength' ? ['strength', 'cardio'] : null;
    /** @type {string[]} */ const notes = [];
    if (combined && c.priority === 'endurance') notes.push('STRENGTH_PERFORMANCE_MAY_BE_LOWER_AFTER_CARDIO');
    if (combined && c.priority === 'equal') notes.push('ORDER_USER_CHOICE_OR_SEPARATE_SLOTS');
    if (ss && c.intent === 'moderate' && ss.exercises.some((/** @type {any} */ e) => e.pattern === 'knee_dominant') && ['stationary_bike', 'stationary_bike_upright', 'stationary_bike_recumbent', 'stair_climber', 'treadmill_run', 'run_outdoor'].some((id) => modality.exerciseId.endsWith(id))) notes.push('LOCAL_OVERLAP_INFO');
    blocks.push(block);
    slotResults.push({ slotId: t.slotId, weekday: t.weekday, kind: combined ? 'combined' : 'cardio_only', order, orderOptions: combined && !order ? [['strength', 'cardio'], ['cardio', 'strength']] : null,
      seconds: { typical, long }, minutes: { typical: displayMinutes(typical), long: displayMinutes(long) }, budgetMinutes: t.budgetMinutes, budgetKind: t.budgetKind, status, notes,
      options: status === 'CARDIO_TIME_EXCEEDED' ? ['SEPARATE_CONFIRMED_SLOT', 'SHORTER_MAIN_BY_USER_CHOICE', 'LARGER_SLOT_BUDGET'] : [], autoShortened: false });
  }
  const separation = sameDaySeparation(slots, strength, blocks);
  const days = dayTable(strength, slotResults, c.restDays);
  const fits = slotResults.every((r) => r.status !== 'CARDIO_TIME_EXCEEDED') && !separation.some((x) => x.code === 'SLOT_OVERLAP');
  if (req.phase === 'deload') reasons.push({ code: 'NO_EXTRA_CARDIO_IN_DELOAD', option: 'SHORTER_EASY_MAIN_BY_USER_CHOICE', ruleRefs: ['PROG-12'] });
  const plannedModerate = c.intent === 'moderate' ? blocks.length * c.mainMinutes : 0;
  return { ok: fits, code: fits ? 'OK_CONCURRENT_SIMULATED' : 'NO_FEASIBLE_PLAN', ...base, strength, modality: { exerciseId: modality.exerciseId, name: modality.names.de, simulated: !!(modality.provenance && modality.provenance.simulated) },
    cardioBlocks: blocks, slots: slotResults, separation, days, plannedDose: { plannedModerateMin: plannedModerate, plannedOnly: true, info: 'Geplante Minuten, keine Ist-Dosis, kein Pflichtziel' },
    options: fits ? [] : ['SEPARATE_CONFIRMED_SLOT', 'SHORTER_MAIN_BY_USER_CHOICE', 'LARGER_SLOT_BUDGET', 'ASK_USER'], reasons: [...reasons, { code: 'CARDIO_NO_EXTRA_DAYS', ruleRefs: ['CT-08'] }, { code: 'INTENSITY_BY_TALK_TEST_AND_EFFORT', ruleRefs: ['INT-01', 'INT-02', 'INT-04'] }] };
}
/** Tagesarten (CT-09). @param {any} strength @param {any[]} slotResults @param {any} restDays */
function dayTable(strength, slotResults, restDays) {
  const rest = new Set(Array.isArray(restDays) ? restDays : []);
  return [0, 1, 2, 3, 4, 5, 6].map((d) => {
    const st = strength.sessions.some((/** @type {any} */ x) => x.weekday === d);
    const cardio = slotResults.some((r) => r.weekday === d);
    const comb = slotResults.some((r) => r.weekday === d && r.kind === 'combined');
    return { weekday: d, kind: comb ? 'combined' : st && cardio ? 'combined' : st ? 'strength_only' : cardio ? 'cardio_only' : 'rest', declaredRest: rest.has(d) };
  });
}
/**
 * Abstand zwischen Einheiten am selben Tag: Ende der ersten bis Beginn der zweiten (C11-009). Unbekannt → SEPARATION_UNKNOWN.
 * ≥ 3 h nur weiches Merkmal (CT-06). @param {any[]} slots @param {any} strength @param {any[]} blocks
 */
function sameDaySeparation(slots, strength, blocks) {
  /** @type {any[]} */ const res = [];
  const used = slots.filter((/** @type {any} */ sl) => blocks.some((b) => b.slotId === sl.slotId) || strength.sessions.some((/** @type {any} */ x) => x.weekday === sl.weekday && sl.allowedBlocks.includes('strength')));
  for (let d = 0; d < 7; d++) {
    const day = used.filter((/** @type {any} */ x) => x.weekday === d);
    for (let i = 0; i < day.length; i++) for (let j = i + 1; j < day.length; j++) res.push(slotSeparation(day[i], day[j]));
  }
  return res;
}
/** @param {any} a @param {any} b slot mit localStart und budgetMinutes (Dauer = Budget) */
export function slotSeparation(a, b) {
  if (!a.localStart || !b.localStart) return { slots: [a.slotId, b.slotId], code: 'SEPARATION_UNKNOWN', gapSec: null };
  const [x, y] = toSec(a.localStart) <= toSec(b.localStart) ? [a, b] : [b, a];
  const gap = toSec(y.localStart) - (toSec(x.localStart) + (x.durationMinutes ?? x.budgetMinutes) * 60);
  if (gap < 0) return { slots: [x.slotId, y.slotId], code: 'SLOT_OVERLAP', gapSec: gap };
  return { slots: [x.slotId, y.slotId], code: 'SEPARATED', gapSec: gap, softPreferenceMet: gap >= CARDIO_DEV_H.separationSoftSec, safetyGuarantee: false };
}

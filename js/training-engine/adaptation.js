// AZM Trainingsengine – P4 Adaptive Trainingssteuerung (intern, nicht freigegeben).
// Check-ins (M09 §4), Bereitschaft (M09 §7), Deload-Detektor (Master §9, M08 §5.3, M09 §8), Deload-/Wiedereinstiegs-
// planung (M08 §5.4/§6), Programmphasen (Master §3.4), Stagnation vs. Gerätelimit (M07 §7), Regenerationsplanung der Woche,
// Anpassungsvorschläge (Volumen/Frequenz/Intensität) mit Versionsbindung und erneuter Sicherheitsprüfung vor Übernahme.
// Keine Recovery-/Ermüdungsscores, keine Diagnosen, keine automatische Übernahme. Fehlend bleibt unbekannt.
// Rein: keine Uhr, kein Zufall (Zeitpunkte kommen als Eingabe).
import { daysBetween, dedupeExposures, isCalendarDate, rirFloor } from './history.js';
import { planSessionTimeline, buildWeekPlan } from './planner.js';
import { displayMinutes } from './timeline.js';
import { sessionPerformanceSignal } from './performance.js';

export const ADAPTATION_VERSION = 'adaptation-0.2.0-dev';
export const ADAPTATION_RELEASED = false;
export const PROGRAM_PHASES = Object.freeze(['draft', 'regular', 'review_pending', 'deload_proposed', 'deload', 'paused', 'reentry_proposed', 'reentry', 'archived']);
/** Zulässige Übergänge (M08 §6/§7.1): Übernahme nur nach Nutzerbestätigung; Safety-Sperre ist überlagernder Status, keine Phase. */
export const PHASE_TRANSITIONS = Object.freeze({
  draft: ['regular', 'archived'], regular: ['review_pending', 'paused', 'archived'], review_pending: ['regular', 'deload_proposed', 'paused', 'reentry_proposed'],
  deload_proposed: ['deload', 'regular'], deload: ['review_pending'], paused: ['reentry_proposed', 'archived'], reentry_proposed: ['reentry', 'paused'], reentry: ['review_pending'], archived: [],
});
/** Bestätigungspflichtige Zielphasen. */
const CONFIRM_TO = ['deload', 'reentry', 'paused', 'regular', 'archived'];
/** H-Entwicklungswerte (Master §9, M08 §5.4, M09 §4.3/§7.3). Nicht freigegeben. */
export const DEV_H = Object.freeze({
  deloadSetFactor: 0.6, deloadRirMin: 4, deloadRirMaxMin: 5, deloadDurationDays: [5, 6, 7],
  reentrySetFactor: 0.75, reentryRirMin: 3,
  acuteRirMin: 3, acuteRirMaxMin: 4,
  detectorWindowDays: 14, postCheckinMaxHours: 24, preCheckinMaxHours: 12, interruptionDays: 28, reviewWeeks: [4, 6],
  status: 'H_DEV_DEFAULT_NOT_RELEASED', ref: 'MASTER§9;DEL-11;DEL-12;DEL-18;REC-25;M09§4.3;M09§7.3',
});

// ───────────────────────── Hilfen ─────────────────────────
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
/** Zeitpunkt mit Zone (Z oder ±hh:mm) → ms, sonst null. @param {any} v */
export function instantMs(v) {
  if (typeof v !== 'string' || !ISO_INSTANT.test(v) || !isCalendarDate(v.slice(0, 10))) return null;
  const t = Date.parse(v); return Number.isFinite(t) ? t : null;
}
const HOUR = 3600 * 1000;
/** @param {any} v @param {readonly any[]} list */
const oneOf = (v, list) => list.includes(v);
const isObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (/** @type {any} */ v) => typeof v === 'string' && v.length > 0 && v.length <= 200;
const int = (/** @type {any} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Number.isInteger(v) && v >= lo && v <= hi;
const stable = (/** @type {any} */ v) => JSON.stringify(v, (_k, x) => (isObj(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));

// ───────────────────────── Check-ins (M09 §4) ─────────────────────────
export const CHECKIN_ENUMS = Object.freeze({
  phase: ['pre', 'post'],
  sleepQuality: ['good', 'usual', 'poor', 'unknown'],
  fatigue: ['usual', 'mild', 'unusual', 'severe', 'unknown'],
  stress: ['usual', 'elevated', 'high', 'unknown'],
  readiness: ['usual_or_better', 'somewhat_lower', 'much_lower', 'unknown'],
  sorenessStatus: ['none_reported', 'reported', 'unknown'],
  sorenessLevel: ['mild', 'moderate', 'strong', 'unknown'],
  recoveryConcern: ['none', 'unusual_fatigue', 'unknown'],
  scope: ['local', 'general', 'unknown'],
  userIntent: ['regular', 'easier', 'pause', 'unknown'],
  symptomStatus: ['explicit_none', 'reported', 'unsure', 'unknown'],
  alternativeExplanation: ['none_reported', 'equipment_change', 'shorter_rest', 'time_pressure', 'technique_change', 'new_exercise', 'load_change', 'other_or_unclear', 'unknown'],
});
const CHECKIN_KEYS = ['checkinId', 'sessionId', 'phase', 'recordedAt', 'originalRecordedAt', 'revision', 'deleted', 'sleepMinutes', 'sleepQuality', 'fatigue', 'stress', 'readiness',
  'soreness', 'recoveryConcern', 'affectsTraining', 'scope', 'userIntent', 'symptomStatus', 'alternativeExplanation', 'sessionRpe'];

/**
 * Freiwilliges Check-in streng prüfen. Alle Wellness-Felder optional; fehlend = unbekannt (nie „gut“). Unbekannte Felder abgelehnt.
 * @param {any} c @returns {string[]}
 */
export function validateCheckin(c) {
  if (!isObj(c)) return ['CHECKIN_NOT_OBJECT'];
  const f = [];
  for (const k of Object.keys(c)) if (!CHECKIN_KEYS.includes(k)) f.push('unknownField:' + k);
  if (!str(c.checkinId)) f.push('checkinId');
  if (!str(c.sessionId)) f.push('sessionId');
  if (!oneOf(c.phase, CHECKIN_ENUMS.phase)) f.push('phase');
  if (instantMs(c.recordedAt) === null) f.push('recordedAt');
  if (c.originalRecordedAt !== undefined && instantMs(c.originalRecordedAt) === null) f.push('originalRecordedAt');
  if (c.revision !== undefined && !int(c.revision, 1, 1e6)) f.push('revision');
  if (c.deleted !== undefined && typeof c.deleted !== 'boolean') f.push('deleted');
  if (c.sleepMinutes !== undefined && c.sleepMinutes !== null && !int(c.sleepMinutes, 0, 1440)) f.push('sleepMinutes');
  for (const k of ['sleepQuality', 'fatigue', 'stress', 'readiness', 'recoveryConcern', 'scope', 'userIntent', 'symptomStatus', 'alternativeExplanation']) {
    if (c[k] !== undefined && !oneOf(c[k], /** @type {any} */ (CHECKIN_ENUMS)[k])) f.push(k);
  }
  if (c.affectsTraining !== undefined && c.affectsTraining !== null && typeof c.affectsTraining !== 'boolean') f.push('affectsTraining');
  if (c.soreness !== undefined) {
    const s = c.soreness;
    if (!isObj(s) || !oneOf(s.status, CHECKIN_ENUMS.sorenessStatus) || (s.regions !== undefined && !Array.isArray(s.regions))) f.push('soreness');
    else {
      const regs = s.regions || [];
      if (regs.length > 30 || (s.status !== 'reported' && regs.length)) f.push('soreness.regions');
      for (const r of regs) if (!isObj(r) || !str(r.region) || !oneOf(r.level, CHECKIN_ENUMS.sorenessLevel) || !(r.affectsMovement === null || typeof r.affectsMovement === 'boolean')) { f.push('soreness.region'); break; }
    }
  }
  if (c.sessionRpe !== undefined && !(isObj(c.sessionRpe) && c.sessionRpe.scaleId === 'session_rpe_0_10' && int(c.sessionRpe.value, 0, 10))) f.push('sessionRpe');
  if (c.phase === 'pre' && c.alternativeExplanation !== undefined) f.push('alternativeExplanation.prePhase');
  return f;
}
/** Effektiver Zeitpunkt (Korrekturen behalten den Originalzeitpunkt, M09 §8.2). @param {any} c */
export const checkinTime = (c) => instantMs(c.originalRecordedAt !== undefined ? c.originalRecordedAt : c.recordedAt);

/**
 * Check-ins deduplizieren: gleiches checkinId+Revision identisch → einmal; höhere Revision gewinnt; gleiche Revision mit
 * anderem Inhalt → Konflikt; Korrektur mit geändertem Originalzeitpunkt → Konflikt; gelöscht → entfernt; ungültig → separat.
 * @param {any[]} list
 */
export function dedupeCheckins(list) {
  /** @type {Map<string, any[]>} */ const byId = new Map();
  /** @type {any[]} */ const invalid = [];
  for (const c of Array.isArray(list) ? list : []) {
    const issues = validateCheckin(c);
    if (issues.length) { invalid.push({ checkinId: isObj(c) && typeof c.checkinId === 'string' ? c.checkinId : null, issues }); continue; }
    const a = byId.get(c.checkinId) || []; a.push(c); byId.set(c.checkinId, a);
  }
  /** @type {any[]} */ const out = []; /** @type {string[]} */ const conflicts = []; let duplicates = 0;
  for (const [id, versions] of [...byId.entries()].sort((x, y) => (x[0] < y[0] ? -1 : 1))) {
    const rev = (/** @type {any} */ c) => c.revision || 1;
    const maxRev = Math.max(...versions.map(rev));
    const top = versions.filter((c) => rev(c) === maxRev);
    const uniq = [...new Set(top.map(stable))];
    duplicates += top.length - uniq.length;
    if (uniq.length > 1) { conflicts.push(id); continue; }
    const first = versions.find((c) => rev(c) === Math.min(...versions.map(rev)));
    const cur = top[0];
    if (maxRev > 1 && first !== cur && checkinTime(cur) !== instantMs(first.recordedAt)) { conflicts.push(id); continue; }
    if (cur.deleted === true) continue;
    out.push(cur);
  }
  // Mehrere verschiedene Check-ins derselben Einheit/Phase mit widersprüchlichen Kernangaben → Konflikt je Einheit.
  /** @type {Map<string, any[]>} */ const bySession = new Map();
  for (const c of out) { const k = c.sessionId + '|' + c.phase; const a = bySession.get(k) || []; a.push(c); bySession.set(k, a); }
  /** @type {string[]} */ const sessionConflicts = [];
  for (const [k, a] of bySession) {
    if (a.length < 2) continue;
    const core = (/** @type {any} */ c) => stable([c.recoveryConcern, c.affectsTraining, c.symptomStatus, c.fatigue, c.readiness, c.userIntent, c.scope, c.alternativeExplanation]);
    if (new Set(a.map(core)).size > 1) sessionConflicts.push(k);
  }
  return { checkins: out, duplicates, conflicts, sessionConflicts, invalid };
}

/**
 * Zeitliche Zuordnung eines Check-ins zur Einheit (M09 §4.3): post 0–24 h nach tatsächlichem Ende; pre ≤ 12 h vor Beginn.
 * @param {any} session { startedAt?, plannedStart?, endedAt? } @param {any} c
 */
export function checkinTiming(session, c) {
  const t = checkinTime(c);
  if (t === null) return { code: 'CHECKIN_TIME_INVALID', usable: false };
  if (c.phase === 'post') {
    const end = instantMs(session && session.endedAt);
    if (end === null) return { code: 'SESSION_END_UNKNOWN', usable: false };
    if (t < end) return { code: 'POST_BEFORE_SESSION_END', usable: false };
    if (t - end > DEV_H.postCheckinMaxHours * HOUR) return { code: 'POST_CHECKIN_LATE', usable: false, stored: true, reviewOnly: true };
    return { code: 'WITHIN_WINDOW', usable: true, hoursAfterEnd: Math.round(((t - end) / HOUR) * 100) / 100 };
  }
  const start = instantMs(session && (session.startedAt || session.plannedStart));
  if (start === null) return { code: 'SESSION_START_UNKNOWN', usable: false };
  if (t > start) return { code: 'PRE_AFTER_SESSION_START', usable: false };
  if (start - t > DEV_H.preCheckinMaxHours * HOUR) return { code: 'PRE_CHECKIN_STALE', usable: false };
  return { code: 'WITHIN_WINDOW', usable: true };
}

// ───────────────────────── Offene Sicherheitsmeldungen ─────────────────────────
/**
 * Offene Schmerz-/Sicherheitsmeldungen werden nie durch Zeitablauf, gute Check-ins oder neue Einheiten aufgelöst.
 * Aufgelöst gilt nur ein Eintrag mit status 'resolved_by_safety_flow' und Referenz auf den Safety-Flow.
 * @param {any[]} reports [{ reportId, kind: 'pain'|'symptom'|'safety_warning', status, resolution?: { safetyFlowRef, resolvedAt } }]
 */
export function openSafetyReports(reports) {
  const list = Array.isArray(reports) ? reports : [];
  const open = []; const invalid = [];
  for (const r of list) {
    if (!isObj(r) || !str(r.reportId)) { invalid.push(r); continue; }
    const resolved = r.status === 'resolved_by_safety_flow' && isObj(r.resolution) && str(r.resolution.safetyFlowRef) && instantMs(r.resolution.resolvedAt) !== null;
    if (!resolved) open.push(r.reportId);
  }
  return { open, invalidCount: invalid.length, blocked: open.length > 0 || invalid.length > 0, autoResolution: false };
}

// ───────────────────────── Bereitschaft (M09 §7.1/§7.2) ─────────────────────────
export const READINESS_TEXT = Object.freeze({
  EMERGENCY_STOP: 'Sofort stoppen und Notfallhinweis beachten. Keine Trainingsplanung.',
  SAFETY_BLOCK: 'Keine automatische Belastung: Sicherheits- oder Schmerzmeldung ist offen bzw. unklar. Bitte den Sicherheitsablauf nutzen.',
  DATA_REVIEW: 'Angaben unvollständig, widersprüchlich oder veraltet. Keine automatische Änderung.',
  PAUSED: 'Programm pausiert. Kein automatischer Wiedereinstieg.',
  USER_REQUEST: 'Dein Wunsch nach Pause oder leichterer Einheit wird übernommen, sobald du die Vorschau bestätigst.',
  RECOVERY_REVIEW: 'Deutlich niedrigere Bereitschaft oder starke Ermüdung gemeldet: heute keine Steigerung. Pause oder Überprüfung anbieten.',
  ACUTE_ADJUSTMENT: 'Ungewöhnliche Ermüdung mit Einfluss aufs Training: heute keine Steigerung. Eine leichtere Einheit ist als Vorschau möglich.',
  CONTEXT_ONLY: 'Hinweise (z. B. Schlaf, Stress, leichter Muskelkater) werden angezeigt, ändern aber nichts automatisch.',
  REGULAR: 'Reguläres Training nach Plan. Das ist keine Aussage über vollständige Erholung.',
});
/**
 * @param {any} ctx { safety: {acuteRedFlag?, released, profileConfirmed, painOrWarning}, safetyReports?: any[], phase, session: {sessionId, plannedStart|startedAt}, preCheckin?: any }
 */
export function assessReadiness(ctx) {
  const c = ctx || {}; const s = c.safety || {};
  /** @type {string[]} */ const codes = [];
  const r = (/** @type {string} */ decision, /** @type {any} */ extra = {}) => ({ decision, codes, explanation: [/** @type {any} */ (READINESS_TEXT)[decision]], progressionAllowed: decision === 'REGULAR' || decision === 'CONTEXT_ONLY', automaticChange: false, released: ADAPTATION_RELEASED, ruleRefs: ['REC-01', 'REC-05', 'REC-13', 'M09§7.2'], ...extra });
  if (s.acuteRedFlag === true) { codes.push('ACUTE_RED_FLAG'); return r('EMERGENCY_STOP'); }
  if (s.released !== true || s.profileConfirmed !== true || s.painOrWarning !== false) { codes.push('SAFETY_NOT_CLEARED'); return r('SAFETY_BLOCK'); }
  const sr = openSafetyReports(c.safetyReports || []);
  if (sr.blocked) { codes.push('OPEN_SAFETY_REPORT'); return r('SAFETY_BLOCK', { openReports: sr.open }); }
  const pre = c.preCheckin;
  if (pre !== undefined && pre !== null) {
    const v = validateCheckin(pre);
    if (v.length || pre.phase !== 'pre') { codes.push('CHECKIN_INVALID'); return r('DATA_REVIEW', { issues: v }); }
    if (pre.sessionId !== (c.session && c.session.sessionId)) { codes.push('CHECKIN_OTHER_SESSION'); return r('DATA_REVIEW'); }
    if (pre.symptomStatus === 'reported' || pre.symptomStatus === 'unsure') { codes.push(pre.symptomStatus === 'reported' ? 'SYMPTOM_REPORTED' : 'SYMPTOM_UNSURE'); return r('SAFETY_BLOCK'); }
  }
  if (c.phase === 'paused') { codes.push('PHASE_PAUSED'); return r('PAUSED'); }
  if (!oneOf(c.phase, PROGRAM_PHASES)) { codes.push('PHASE_UNKNOWN'); return r('DATA_REVIEW'); }
  const timing = pre ? checkinTiming(c.session, pre) : { code: 'NO_CHECKIN', usable: false };
  if (pre) codes.push('PRECHECKIN_' + timing.code);
  const use = timing.usable ? pre : null; // veraltetes Check-in zählt nicht (weder positiv noch negativ)
  if (use && use.userIntent === 'pause') { codes.push('USER_WANTS_PAUSE'); return r('USER_REQUEST', { option: 'pause' }); }
  if (use && use.userIntent === 'easier') { codes.push('USER_WANTS_EASIER'); return r('USER_REQUEST', { option: 'acute_adjustment_preview' }); }
  if (use && (use.fatigue === 'severe' || use.readiness === 'much_lower')) { codes.push(use.fatigue === 'severe' ? 'FATIGUE_SEVERE' : 'READINESS_MUCH_LOWER'); return r('RECOVERY_REVIEW', { options: ['pause', 'review'] }); }
  const movement = use && use.soreness && use.soreness.status === 'reported' && (use.soreness.regions || []).some((/** @type {any} */ x) => x.affectsMovement === true);
  if (use && ((use.fatigue === 'unusual' && use.affectsTraining === true) || (use.recoveryConcern === 'unusual_fatigue' && use.affectsTraining === true) || movement)) {
    codes.push(movement ? 'LOCAL_MOVEMENT_LIMITED' : 'UNUSUAL_FATIGUE_AFFECTS_TRAINING');
    return r('ACUTE_ADJUSTMENT', { scope: movement ? 'local' : (use.scope || 'unknown'), options: ['acute_adjustment_preview', 'skip_affected_movement', 'pause'] });
  }
  /** @type {string[]} */ const ctxCodes = [];
  if (use) {
    if (use.sleepQuality === 'poor') ctxCodes.push('SLEEP_POOR');
    if (use.stress === 'elevated' || use.stress === 'high') ctxCodes.push('STRESS_' + use.stress.toUpperCase());
    if (use.fatigue === 'mild' || use.fatigue === 'unusual') ctxCodes.push('FATIGUE_' + use.fatigue.toUpperCase());
    if (use.readiness === 'somewhat_lower') ctxCodes.push('READINESS_SOMEWHAT_LOWER');
    if (use.soreness && use.soreness.status === 'reported') ctxCodes.push('SORENESS_REPORTED');
    if (use.sleepMinutes !== undefined && use.sleepMinutes !== null) ctxCodes.push('SLEEP_MINUTES_RECORDED');
  }
  codes.push(...ctxCodes);
  if (ctxCodes.some((x) => x !== 'SLEEP_MINUTES_RECORDED')) return r('CONTEXT_ONLY');
  return r('REGULAR', { wellnessUnknown: !use });
}

// ───────────────────────── Belastung (Rohsummen) ─────────────────────────
/**
 * Trainingsbelastung als Rohsummen (REC-13: kein verdichteter Ermüdungsscore). Getrennt nach Einheitenart und Lastsemantik.
 * @param {any[]} exposures @param {string} from @param {string} to
 */
export function trainingLoadSummary(exposures, from, to) {
  if (!isCalendarDate(from) || !isCalendarDate(to) || daysBetween(from, to) < 0) return { ok: false, code: 'RANGE_INVALID' };
  const d = dedupeExposures(exposures);
  /** @type {Record<string, any>} */ const byKind = {};
  /** @type {Record<string, number>} */ const volumeLoadBySemantics = {};
  /** @type {Record<string, number>} */ const rirHistogram = {};
  /** @type {Set<string>} */ const days = new Set();
  let unknownRir = 0;
  for (const x of d.exposures) {
    if (!isCalendarDate(x.performedOn) || daysBetween(from, x.performedOn) < 0 || daysBetween(x.performedOn, to) < 0) continue;
    days.add(x.performedOn);
    const k = byKind[x.kind] || (byKind[x.kind] = { exposures: 0, workSets: 0, reps: 0, aborted: 0 });
    k.exposures++; if (x.status === 'aborted') k.aborted++;
    for (const s of x.sets || []) {
      if (!s || s.kind === 'warmup') continue;
      k.workSets++; k.reps += Number.isInteger(s.reps) ? s.reps : 0;
      const sem = x.protocol && x.protocol.loadSemantics;
      if (['total_external', 'per_hand', 'machine_displayed'].includes(sem) && typeof s.load === 'number') volumeLoadBySemantics[sem + ':' + x.protocol.unit] = (volumeLoadBySemantics[sem + ':' + x.protocol.unit] || 0) + s.load * (s.reps || 0);
      const r = rirFloor(s); if (r === null) unknownRir++; else { const key = s.rirAtLeast ? '5+' : String(r); rirHistogram[key] = (rirHistogram[key] || 0) + 1; }
    }
  }
  return { ok: true, code: 'OK', from, to, trainingDays: days.size, byKind, volumeLoadBySemantics, rirHistogram, unknownRir, score: null, conflicts: d.conflicts, note: 'Rohsummen, kein Ermüdungs- oder Erholungsscore (REC-13)', duplicatesIgnored: d.duplicates };
}

/**
 * Leistungsentwicklung je Spur: Stagnation von Gerätelimit trennen (M07 §7, PROG-14). Keine automatische Änderung.
 * @param {any} progression Ergebnis recommendProgression @param {any} trend Ergebnis trendAssessment
 */
export function classifyStagnation(progression, trend) {
  const p = progression ? progression.decision : null; const t = trend ? trend.code : null;
  /** @type {string} */
  let kind;
  /** @type {string[]} */
  let options;
  if (p === 'BLOCK_AUTOMATIC_PROGRESSION' || p === 'REVIEW_DATA') { kind = 'blocked_or_data'; options = ['SAFETY_OR_DATA_REVIEW']; }
  else if (p === 'EQUIPMENT_LIMIT' || p === 'STEP_TOO_LARGE' || t === 'EQUIPMENT_LIMIT' || t === 'STEP_TOO_LARGE') { kind = 'equipment_limit'; options = ['SMALLER_LOAD_STEPS_IF_AVAILABLE', 'REP_RANGE_REVIEW', 'VARIANT_REVIEW']; }
  else if (t === 'AT_REP_CAP' || p === 'REVIEW_VARIANT') { kind = 'at_rep_cap'; options = ['VARIANT_REVIEW', 'REP_RANGE_REVIEW']; }
  else if (t === 'MAINTENANCE' || p === 'HOLD' && progression && progression.codes && progression.codes.includes('MAINTENANCE_INTENT')) { kind = 'maintenance'; options = []; }
  else if (t === 'RECOVERY_REVIEW' || p === 'RECOVERY_REVIEW') { kind = 'recovery_context'; options = ['RECOVERY_REVIEW']; }
  else if (t === 'POSSIBLE_PLATEAU') { kind = 'possible_plateau'; options = ['CHECKLIST_REVIEW', 'TECHNIQUE_REVIEW', 'RIR_CALIBRATION_REVIEW', 'WEEKLY_VOLUME_REVIEW', 'VARIANT_REVIEW']; }
  else if (t === 'OBSERVED_IMPROVEMENT' || p === 'PROPOSE_LOAD_INCREASE') { kind = 'progressing'; options = []; }
  else { kind = 'insufficient_or_uncertain'; options = []; }
  return { kind, progressionDecision: p, trend: t, options, plateauIsDiagnosis: false, automaticVolumeChange: false, automaticDeload: false, automaticExerciseChange: false,
    checklist: kind === 'possible_plateau' ? ['Trainingskonstanz', 'Logs', 'Pausen', 'Technik', 'RIR-Einschätzung', 'Lastschritte', 'Ziel', 'Erholung und Belastung'] : [], ruleRefs: ['PROG-14', 'PROG-15', 'M07§7'] };
}
/** Abwärtskompatible Kurzform (P3). @param {any} progression @param {any} trend */
export function adaptiveSignal(progression, trend) {
  const c = classifyStagnation(progression, trend);
  return { released: ADAPTATION_RELEASED, progressionDecision: c.progressionDecision, trend: c.trend, stagnation: c.kind, automaticVolumeChange: false, automaticExerciseChange: false, automaticDeload: false, nextStep: 'USER_REVIEW', ruleRefs: ['PROG-15', 'DEL-07', 'REC-28'] };
}

// ───────────────────────── Deload-Detektor (einmal implementiert) ─────────────────────────
const DROP_SIGNALS = ['comparable_performance_drop', 'reserve_below_target'];
/**
 * Gemeinsamer Detektor (Master §9, M08 §5.3, M09 §8.2). Nur Option.
 * sessions: [{ sessionId, domain: 'strength'|'cardio', localDate, startedAt, endedAt, mode, status, revision?, performanceSignal, painOrSafetyEvent }]
 * checkins: Post-Check-ins (Zuordnung über sessionId, 0–24 h nach endedAt).
 * opts.exposures (C-147): Kraft-Expositionen mit sessionId → Leistungssignal wird daraus abgeleitet (sessionPerformanceSignal).
 * @param {any[]} sessions @param {any[]} checkins @param {string} asOf @param {{ domain?: string, consumedSessionIds?: string[], safetyReports?: any[], exposures?: any[] }} [opts]
 */
export function deloadCandidate(sessions, checkins, asOf, opts = {}) {
  const domain = opts.domain || 'strength';
  const base = { candidate: false, domain, automaticChange: false, requiresUserConfirmation: false, ruleRefs: ['DEL-05', 'DEL-06', 'DEL-07', 'REC-25', 'REC-26', 'REC-27', 'REC-28', 'MASTER§9'] };
  if (!isCalendarDate(asOf)) return { ...base, code: 'AS_OF_INVALID' };
  if (!['strength', 'cardio'].includes(domain)) return { ...base, code: 'DOMAIN_INVALID' };
  const sr = openSafetyReports(opts.safetyReports || []);
  if (sr.blocked) return { ...base, code: 'SAFETY_REVIEW_FIRST', openReports: sr.open };
  const consumed = new Set(opts.consumedSessionIds || []);
  const ck = dedupeCheckins(checkins);
  /** @type {any[]} */ const review = []; /** @type {string[]} */ const excluded = []; /** @type {any[]} */ const events = [];
  /** @type {Map<string, any[]>} */ const sById = new Map();
  /** @type {any[]} */ const derived = [];
  for (const s0 of Array.isArray(sessions) ? sessions : []) {
    if (!isObj(s0) || !str(s0.sessionId)) { review.push({ code: 'SESSION_INVALID' }); continue; }
    // C-147: Bei vorhandenen Expositionen wird das Leistungssignal abgeleitet; eine Client-Angabe wird dann nicht verwendet.
    let s = s0;
    if (Array.isArray(opts.exposures) && (s0.domain || 'strength') === 'strength') {
      const sig = sessionPerformanceSignal(s0.sessionId, opts.exposures, asOf);
      derived.push({ sessionId: s0.sessionId, signal: sig.signal, providedSignal: s0.performanceSignal ?? null });
      s = { ...s0, performanceSignal: sig.signal === 'not_comparable' ? 'unknown' : sig.signal };
    }
    if ((s.domain || 'strength') !== domain) continue; // Kraft und Cardio getrennt (kein addierter Score)
    const a = sById.get(s.sessionId) || []; a.push(s); sById.set(s.sessionId, a);
  }
  /** @type {any[]} */ const uniq = [];
  for (const [id, a] of sById) {
    const maxRev = Math.max(...a.map((x) => x.revision || 1)); const top = a.filter((x) => (x.revision || 1) === maxRev);
    if (new Set(top.map(stable)).size > 1) { review.push({ sessionId: id, code: 'SESSION_CONFLICT' }); continue; }
    uniq.push(top[0]);
  }
  for (const s of uniq.sort((x, y) => (x.localDate < y.localDate ? -1 : x.localDate > y.localDate ? 1 : x.sessionId < y.sessionId ? -1 : 1))) {
    if (!isCalendarDate(s.localDate)) { review.push({ sessionId: s.sessionId, code: 'SESSION_DATE_INVALID' }); continue; }
    const age = daysBetween(s.localDate, asOf);
    if (age < 0) { review.push({ sessionId: s.sessionId, code: 'SESSION_IN_FUTURE' }); continue; }
    if (age > DEV_H.detectorWindowDays - 1) continue;
    if (s.painOrSafetyEvent === true) return { ...base, code: 'SAFETY_REVIEW_FIRST', sessionId: s.sessionId };
    const posts = ck.checkins.filter((c) => c.sessionId === s.sessionId && c.phase === 'post');
    if (posts.some((c) => c.symptomStatus === 'reported' || c.symptomStatus === 'unsure')) return { ...base, code: 'SAFETY_REVIEW_FIRST', sessionId: s.sessionId };
    if (consumed.has(s.sessionId)) { excluded.push(s.sessionId); continue; }
    if (s.painOrSafetyEvent !== false) { review.push({ sessionId: s.sessionId, code: 'SAFETY_STATUS_UNKNOWN' }); continue; }
    if (s.mode !== 'regular' || s.status !== 'completed') { excluded.push(s.sessionId); continue; }
    if (!DROP_SIGNALS.includes(s.performanceSignal)) { if (s.performanceSignal === 'unknown' || s.performanceSignal === undefined) review.push({ sessionId: s.sessionId, code: 'PERFORMANCE_SIGNAL_UNKNOWN' }); else excluded.push(s.sessionId); continue; }
    if (ck.sessionConflicts.includes(s.sessionId + '|post') || ck.conflicts.some((id) => (Array.isArray(checkins) ? checkins : []).some((c) => isObj(c) && c.checkinId === id && c.sessionId === s.sessionId))) { review.push({ sessionId: s.sessionId, code: 'CHECKIN_CONFLICT' }); continue; }
    if (!posts.length) { review.push({ sessionId: s.sessionId, code: 'POST_CHECKIN_MISSING' }); continue; }
    const p = posts[0]; const tm = checkinTiming(s, p);
    if (!tm.usable) { review.push({ sessionId: s.sessionId, code: tm.code }); continue; }
    if (p.recoveryConcern !== 'unusual_fatigue' || p.affectsTraining !== true) { if (p.recoveryConcern === 'unknown' || p.affectsTraining === null || p.affectsTraining === undefined) review.push({ sessionId: s.sessionId, code: 'FATIGUE_REPORT_UNCLEAR' }); else excluded.push(s.sessionId); continue; }
    if (p.alternativeExplanation !== 'none_reported') { review.push({ sessionId: s.sessionId, code: p.alternativeExplanation === undefined || p.alternativeExplanation === 'unknown' || p.alternativeExplanation === 'other_or_unclear' ? 'ALTERNATIVE_EXPLANATION_UNCLEAR' : 'ALTERNATIVE_EXPLANATION_KNOWN' }); continue; }
    events.push({ sessionId: s.sessionId, localDate: s.localDate, scope: p.scope || 'unknown' });
  }
  /** @type {any[]} */ const perDay = [];
  for (const e of events) if (!perDay.some((x) => x.localDate === e.localDate)) perDay.push(e);
  const candidate = perDay.length >= 2;
  const scopes = new Set(perDay.map((e) => e.scope));
  const form = !candidate ? null : scopes.size === 1 && scopes.has('local') ? 'LOCAL_REVIEW_FIRST' : scopes.size === 1 && scopes.has('general') ? 'GENERAL_DELOAD_OPTION' : 'REVIEW_SCOPE_UNCLEAR';
  return { ...base, candidate, code: candidate ? 'DELOAD_CANDIDATE_OPTION' : review.length ? 'RECOVERY_REVIEW' : 'NO_DELOAD_CANDIDATE', form,
    qualifyingSessionIds: perDay.map((e) => e.sessionId), derivedSignals: derived, consumesSessionIds: candidate ? perDay.map((e) => e.sessionId) : [], excludedSessionIds: excluded, review, requiresUserConfirmation: candidate,
    checkinIssues: { duplicates: ck.duplicates, conflicts: ck.conflicts, invalid: ck.invalid.length } };
}

// ───────────────────────── Reduzierte Einheiten (Deload/Wiedereinstieg/akut) ─────────────────────────
const ITEM_KEYS = ['exerciseId', 'sets', 'rirRange', 'restSec', 'repsForTime', 'loadSemantics'];
/** Strenge Eingabeprüfung der Vorschau. @param {any} items @returns {string[]} */
export function validateReductionItems(items) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 30) return ['ITEMS_INVALID'];
  /** @type {string[]} */ const f = []; const seen = new Set();
  items.forEach((it, i) => {
    if (!isObj(it)) { f.push(`items[${i}]`); return; }
    for (const k of Object.keys(it)) if (!ITEM_KEYS.includes(k)) f.push(`items[${i}].unknownField:${k}`);
    if (!str(it.exerciseId)) f.push(`items[${i}].exerciseId`); else if (seen.has(it.exerciseId)) f.push(`items[${i}].exerciseIdDuplicate`); else seen.add(it.exerciseId);
    if (!int(it.sets, 1, 20)) f.push(`items[${i}].sets`);
    if (!Array.isArray(it.rirRange) || it.rirRange.length !== 2 || !int(it.rirRange[0], 0, 10) || !int(it.rirRange[1], 0, 10) || it.rirRange[0] > it.rirRange[1]) f.push(`items[${i}].rirRange`);
    if (!int(it.restSec, 0, 900)) f.push(`items[${i}].restSec`);
    if (it.repsForTime !== undefined && !int(it.repsForTime, 1, 100)) f.push(`items[${i}].repsForTime`);
  });
  return f;
}
/** @param {any} src */
const sourceIssue = (src) => (!isObj(src) || !str(src.planVersion) ? 'SOURCE_PLAN_MISSING' : src.mode !== 'regular' ? 'SOURCE_NOT_REGULAR' : null);

/**
 * Vorschau einer reduzierten Einheit. deload: max(1, floor(n·0,6)), RIR [max(4,min), max(5,max,neuMin)];
 * reentry: max(1, floor(n·0,75)), RIR-Untergrenze ≥ 3, Last kalibrieren; Pausen unverändert; keine automatische Laständerung.
 * Quelle muss eine reguläre Planversion sein (keine bereits reduzierte Woche).
 * @param {'deload'|'reentry'} mode @param {any[]} items @param {{planVersion: string, mode: string}} [sourcePlan]
 */
export function reducedSessionPreview(mode, items, sourcePlan) {
  if (!['deload', 'reentry'].includes(mode)) return { ok: false, code: 'MODE_INVALID' };
  const si = sourceIssue(sourcePlan); if (si) return { ok: false, code: si };
  const issues = validateReductionItems(items); if (issues.length) return { ok: false, code: 'INPUT_INVALID', issues };
  const factor = mode === 'deload' ? DEV_H.deloadSetFactor : DEV_H.reentrySetFactor;
  const out = items.map((it) => {
    const sets = Math.max(1, Math.floor(it.sets * factor));
    const lo = Math.max(it.rirRange[0], mode === 'deload' ? DEV_H.deloadRirMin : DEV_H.reentryRirMin);
    const hi = Math.max(it.rirRange[1], mode === 'deload' ? DEV_H.deloadRirMaxMin : lo, lo);
    return { exerciseId: it.exerciseId, setsBefore: it.sets, sets, realReduction: sets < it.sets, actualReductionPct: Math.round((1 - sets / it.sets) * 1000) / 10,
      rirRangeBefore: it.rirRange, rirRange: [lo, hi], restSec: it.restSec, load: { mode: mode === 'reentry' ? 'calibrate' : 'review', automatic: false, note: mode === 'deload' ? 'Lastreduktion (DEL-13) offen: nur Review/Kalibrierung' : 'Neu kalibrieren, keine automatische Rückkehr zur alten Last' } };
  });
  const noReal = out.every((x) => !x.realReduction);
  return { ok: true, code: noReal ? 'NO_REAL_REDUCTION_REVIEW' : 'PREVIEW_ONLY', mode, sourcePlanVersion: /** @type {any} */ (sourcePlan).planVersion, items: out, applied: false, requiresUserConfirmation: true, logSeparately: true,
    ruleRefs: mode === 'deload' ? ['DEL-11', 'DEL-12', 'DEL-13', 'DEL-15', 'DEL-19'] : ['DEL-18', 'DEL-19', 'REC-29'] };
}

/**
 * Akute leichtere Einheit (M09 §7.3): Option A Sätze max(1, n−1) nur ab 2 Sätzen; Option B RIR [max(min,3), max(max,4,neuMin)].
 * Pausen nie kürzer, keine Laständerung, frei werdende Zeit wird nicht gefüllt. Ergebnis wird als 'adjusted' protokolliert.
 * @param {any[]} items @param {{ options: ('A'|'B')[], sourcePlan: any, scopeExerciseIds?: string[] }} o
 */
export function acuteAdjustmentPreview(items, o) {
  const si = sourceIssue(o && o.sourcePlan); if (si) return { ok: false, code: si };
  const issues = validateReductionItems(items); if (issues.length) return { ok: false, code: 'INPUT_INVALID', issues };
  const opts = (o && Array.isArray(o.options) ? o.options : []);
  if (!opts.length || opts.some((x) => !['A', 'B'].includes(x))) return { ok: false, code: 'OPTION_INVALID' };
  const scope = o.scopeExerciseIds ? new Set(o.scopeExerciseIds) : null;
  if (scope && [...scope].some((id) => !items.some((it) => it.exerciseId === id))) return { ok: false, code: 'SCOPE_INVALID' };
  const out = items.map((it) => {
    const inScope = !scope || scope.has(it.exerciseId);
    const sets = inScope && opts.includes('A') && it.sets >= 2 ? it.sets - 1 : it.sets;
    const lo = inScope && opts.includes('B') ? Math.max(it.rirRange[0], DEV_H.acuteRirMin) : it.rirRange[0];
    const hi = inScope && opts.includes('B') ? Math.max(it.rirRange[1], DEV_H.acuteRirMaxMin, lo) : it.rirRange[1];
    return { exerciseId: it.exerciseId, inScope, setsBefore: it.sets, sets, rirRangeBefore: it.rirRange, rirRange: [lo, hi], restSec: it.restSec, load: { automatic: false } };
  });
  const changed = out.some((x) => x.sets !== x.setsBefore || x.rirRange[0] !== x.rirRangeBefore[0] || x.rirRange[1] !== x.rirRangeBefore[1]);
  return { ok: true, code: changed ? 'PREVIEW_ONLY' : 'NO_MEANINGFUL_REDUCTION_OFFER_PAUSE_OR_REVIEW', mode: 'adjusted', items: out, applied: false, requiresUserConfirmation: true, freedTimeFilled: false,
    countsForProgression: false, ruleRefs: ['M09§7.3', 'REC-13', 'DEL-19'] };
}

// ───────────────────────── Wochenplanung: Deload / Wiedereinstieg ─────────────────────────
/** @param {any} weekPlan */
const planIssue = (weekPlan) => (!isObj(weekPlan) || weekPlan.ok !== true || !Array.isArray(weekPlan.sessions) ? 'SOURCE_PLAN_INVALID' : weekPlan.phase && weekPlan.phase !== 'regular' ? 'SOURCE_NOT_REGULAR' : null);
/** @param {any} s @param {any[]} reduced */
function reducedSession(s, reduced) {
  const ex = s.exercises.map((/** @type {any} */ e) => { const r = reduced.find((x) => x.exerciseId === e.exerciseId); return { ...e, sets: r.sets, rirRange: r.rirRange, targetRir: r.rirRange[0], load: { ...r.load, unit: e.load.unit } }; });
  const tl = planSessionTimeline(ex);
  const mins = (/** @type {any} */ t) => ({ short: displayMinutes(t.totals.short), typical: displayMinutes(t.totals.typical), long: displayMinutes(t.totals.long) });
  return { index: s.index, weekday: s.weekday, type: s.type, exercises: ex.map((/** @type {any} */ e) => ({ exerciseId: e.exerciseId, name: e.name, sets: e.sets, setsBefore: s.exercises.find((/** @type {any} */ x) => x.exerciseId === e.exerciseId).sets, repRange: e.repRange, rirRange: e.rirRange, restSec: e.restSec, load: e.load })),
    minutesBefore: s.timeline.minutes, minutesAfter: tl.code === 'OK' ? mins(tl) : null, timelineCode: tl.code, freedTimeFilled: false };
}
/** Stabile Vorschlags-ID ohne Hash. @param {string[]} parts */
const proposalId = (parts) => parts.map((x) => String(x)).join('|');

/**
 * Deload-Woche planen (M08 §5.4): Tage beibehalten, Sätze/Reserve reduzieren, Pausen und Aufwärmen erhalten, Zeit neu rechnen.
 * Dauer 5–7 Tage (H) als Nutzerwahl; ohne Wahl → Rückfrage. Kein Ersatzcardio (PROG-12). Nur Vorschlag.
 * @param {any} weekPlan buildWeekPlan-Ergebnis (regulär) @param {{ planVersion: string, safetyRevision: string, durationDays?: number, trigger?: any, userRequested?: boolean }} o
 */
export function planDeload(weekPlan, o) {
  const pi = planIssue(weekPlan); if (pi) return { ok: false, code: pi };
  if (!isObj(o) || !str(o.planVersion) || !str(o.safetyRevision)) return { ok: false, code: 'VERSION_BINDING_MISSING' };
  if (!(o.trigger && o.trigger.candidate === true) && o.userRequested !== true) return { ok: false, code: 'NO_TRIGGER_OR_USER_REQUEST', note: 'Kein kalenderbasierter Deload-Zwang (Master §9)' };
  if (!DEV_H.deloadDurationDays.includes(/** @type {number} */ (o.durationDays))) return { ok: false, code: 'DURATION_CHOICE_REQUIRED', options: DEV_H.deloadDurationDays, note: 'H 5–7 Tage, danach Review' };
  const sessions = weekPlan.sessions.map((/** @type {any} */ s) => {
    const pv = reducedSessionPreview('deload', s.exercises.map((/** @type {any} */ e) => ({ exerciseId: e.exerciseId, sets: e.sets, rirRange: e.rirRange, restSec: e.restSec })), { planVersion: o.planVersion, mode: 'regular' });
    return pv.ok ? reducedSession(s, /** @type {any[]} */ (pv.items)) : { index: s.index, code: pv.code };
  });
  if (sessions.some((/** @type {any} */ s) => s.code)) return { ok: false, code: 'SESSION_PREVIEW_FAILED', sessions };
  const before = sumSets(weekPlan.sessions); const after = sessions.reduce((/** @type {number} */ n, /** @type {any} */ s) => n + s.exercises.reduce((/** @type {number} */ m, /** @type {any} */ e) => m + e.sets, 0), 0);
  return { ok: true, code: after < before ? 'DELOAD_PROPOSAL' : 'NO_REAL_REDUCTION_REVIEW', proposal: { proposalId: proposalId(['deload', o.planVersion, o.safetyRevision, String(o.durationDays)]), type: 'deload',
    basePlanVersion: o.planVersion, baseSafetyRevision: o.safetyRevision, targetPhase: 'deload', durationDays: o.durationDays, reviewAfter: true },
  sessions, weeklySets: { before, after }, trainingDaysUnchanged: true, cardioAdded: false, applied: false, requiresUserConfirmation: true, released: ADAPTATION_RELEASED,
  explanation: ['Leichtere Woche als Vorschlag: weniger Sätze, mehr Reserve, gleiche Pausen und Tage. Wird erst nach deiner Bestätigung übernommen.', 'Keine Lastvorgabe in kg: Last wird geprüft oder neu kalibriert.'],
  ruleRefs: ['DEL-11', 'DEL-12', 'DEL-13', 'DEL-15', 'DEL-16', 'PROG-12', 'MASTER§9'] };
}
/** @param {any[]} sessions */
const sumSets = (sessions) => sessions.reduce((n, s) => n + s.exercises.reduce((/** @type {number} */ m, /** @type {any} */ e) => m + e.sets, 0), 0);

/**
 * Wiedereinstieg nach Unterbrechung (Master §9, DEL-18): nur nach bestätigter Bereitschaft und Sicherheitsprüfung, nie durch Zeitablauf.
 * @param {any} weekPlan @param {{ planVersion: string, safetyRevision: string, lastTrainingDate: string, asOf: string, readinessConfirmed?: boolean, safety: any, safetyReports?: any[] }} o
 */
export function planReentry(weekPlan, o) {
  const pi = planIssue(weekPlan); if (pi) return { ok: false, code: pi };
  if (!isObj(o) || !str(o.planVersion) || !str(o.safetyRevision)) return { ok: false, code: 'VERSION_BINDING_MISSING' };
  const s = o.safety || {};
  if (s.acuteRedFlag === true || s.released !== true || s.profileConfirmed !== true || s.painOrWarning !== false || openSafetyReports(o.safetyReports || []).blocked) return { ok: false, code: 'SAFETY_BLOCK' };
  if (!isCalendarDate(o.lastTrainingDate) || !isCalendarDate(o.asOf) || daysBetween(o.lastTrainingDate, o.asOf) < 0) return { ok: false, code: 'DATES_INVALID' };
  if (o.readinessConfirmed !== true) return { ok: false, code: 'READINESS_CONFIRMATION_REQUIRED', note: 'Kein Wiedereinstieg allein durch Zeitablauf (REC-29)' };
  const gap = daysBetween(o.lastTrainingDate, o.asOf);
  const sessions = weekPlan.sessions.map((/** @type {any} */ ss) => {
    const pv = /** @type {any} */ (reducedSessionPreview('reentry', ss.exercises.map((/** @type {any} */ e) => ({ exerciseId: e.exerciseId, sets: e.sets, rirRange: e.rirRange, restSec: e.restSec })), { planVersion: o.planVersion, mode: 'regular' }));
    return reducedSession(ss, pv.items);
  });
  return { ok: true, code: 'REENTRY_PROPOSAL', gapDays: gap, interruption: gap > DEV_H.interruptionDays, proposal: { proposalId: proposalId(['reentry', o.planVersion, o.safetyRevision, o.asOf]), type: 'reentry', basePlanVersion: o.planVersion, baseSafetyRevision: o.safetyRevision, targetPhase: 'reentry' },
    sessions, loadPolicy: 'calibrate', noMakeUp: true, applied: false, requiresUserConfirmation: true, released: ADAPTATION_RELEASED,
    explanation: ['Wiedereinstieg mit weniger Sätzen und mehr Reserve. Lasten werden neu ermittelt, nicht automatisch auf das alte Niveau gesetzt.', 'Kein Nachholen ausgefallener Einheiten.'],
    ruleRefs: ['DEL-18', 'DEL-19', 'REC-29', 'MASTER§9'] };
}

// ───────────────────────── Frequenz / Volumen / Intensität ─────────────────────────
/**
 * Frequenzänderung nur als ausdrücklich gewählte neue Tagesmenge (DEL-16): neuer Plan wird deterministisch erzeugt und als
 * Vorschlag an Plan-/Sicherheitsrevision gebunden. Keine Zusatztage, kein Nachholen.
 * @param {any} req ursprüngliche Planungsanfrage @param {number[]} newTrainingDays @param {any} db @param {{ planVersion: string, safetyRevision: string }} o
 */
export function frequencyChangeProposal(req, newTrainingDays, db, o) {
  if (!isObj(o) || !str(o.planVersion) || !str(o.safetyRevision)) return { ok: false, code: 'VERSION_BINDING_MISSING' };
  if (!Array.isArray(newTrainingDays) || !newTrainingDays.length || newTrainingDays.some((d) => !int(d, 0, 6)) || new Set(newTrainingDays).size !== newTrainingDays.length) return { ok: false, code: 'DAYS_INVALID' };
  const plan = /** @type {any} */ (buildWeekPlan({ ...req, daysPerWeek: newTrainingDays.length, trainingDays: newTrainingDays.slice().sort((a, b) => a - b) }, db));
  if (!plan.ok) return { ok: false, code: 'PLAN_NOT_FEASIBLE', planCode: plan.code, options: plan.options || [] };
  return { ok: true, code: 'FREQUENCY_CHANGE_PROPOSAL', proposal: { proposalId: proposalId(['frequency', o.planVersion, o.safetyRevision, newTrainingDays.join(',')]), type: 'frequency_change', basePlanVersion: o.planVersion, baseSafetyRevision: o.safetyRevision },
    daysBefore: req.trainingDays || null, daysAfter: newTrainingDays, plan, applied: false, requiresUserConfirmation: true, ruleRefs: ['DEL-16', 'FREQ-01'] };
}

/**
 * Anpassungsoptionen aus den Signalen ableiten (nur Optionen, keine Zahlen ohne Regel). Rangfolge M09 §7.1.
 * @param {{ readiness?: any, deload?: any, stagnation?: any[], phase?: string }} s
 */
export function adaptationOptions(s) {
  /** @type {any[]} */ const options = [];
  const rd = s.readiness ? s.readiness.decision : null;
  if (rd === 'EMERGENCY_STOP' || rd === 'SAFETY_BLOCK') return { code: rd, options: [{ kind: 'safety_flow', automatic: false }], progressionAllowed: false };
  if (rd === 'DATA_REVIEW') return { code: rd, options: [{ kind: 'complete_data', automatic: false }], progressionAllowed: false };
  if (s.phase === 'paused') return { code: 'PAUSED', options: [{ kind: 'reentry_when_ready', automatic: false }], progressionAllowed: false };
  if (rd === 'USER_REQUEST' || rd === 'ACUTE_ADJUSTMENT' || rd === 'RECOVERY_REVIEW') options.push({ dimension: 'session', kind: rd === 'RECOVERY_REVIEW' ? 'pause_or_review' : 'acute_adjustment_preview', intensity: 'more_reserve', volume: 'fewer_sets', automatic: false });
  if (s.deload && s.deload.candidate) options.push({ dimension: 'week', kind: s.deload.form === 'LOCAL_REVIEW_FIRST' ? 'local_review' : 'deload_week_option', volume: 'reduce_sets_0.6_H', intensity: 'rir_4_5_H', frequency: 'unchanged_or_user_choice', automatic: false });
  for (const st of s.stagnation || []) {
    if (st.kind === 'possible_plateau') options.push({ dimension: 'exercise', kind: 'plateau_checklist', volume: 'weekly_review_no_automatic_increase', automatic: false });
    if (st.kind === 'equipment_limit') options.push({ dimension: 'exercise', kind: 'equipment_limit', intensity: 'smaller_steps_or_rep_range', automatic: false });
  }
  options.push({ dimension: 'week', kind: 'frequency_change_by_user_choice', automatic: false });
  const progressionAllowed = (rd === null || rd === 'REGULAR' || rd === 'CONTEXT_ONLY') && !(s.deload && s.deload.candidate);
  return { code: options.length > 1 ? 'OPTIONS' : 'REGULAR', options, progressionAllowed, automaticChange: false, ruleRefs: ['M09§7.1', 'DEL-07', 'PROG-15'] };
}

// ───────────────────────── Regenerationsplanung der Woche ─────────────────────────
/**
 * Prüft aufeinanderfolgende Trainingstage mit gleichen direkt belasteten Muskelgruppen (Information, kein Verbot, keine
 * erfundenen Stundenwerte) und schlägt – falls möglich – eine Reihenfolge der Einheiten auf denselben Tagen mit weniger
 * Überschneidungen vor. Ruhetage des Nutzers bleiben unverändert.
 * @param {any} weekPlan @param {any} db
 */
export function recoveryPlanCheck(weekPlan, db) {
  const pi = planIssue(weekPlan); if (pi) return { ok: false, code: pi };
  const ss = weekPlan.sessions;
  if (ss.some((/** @type {any} */ s) => !int(s.weekday, 0, 6))) return { ok: false, code: 'WEEKDAYS_UNKNOWN', note: 'Ohne Wochentage keine Aussage über aufeinanderfolgende Tage' };
  const groups = ss.map((/** @type {any} */ s) => new Set(s.exercises.flatMap((/** @type {any} */ e) => { const x = db.byId(e.exerciseId); return x ? db.statsGroups(x).main : []; })));
  const days = ss.map((/** @type {any} */ s) => s.weekday);
  /** @param {number[]} order */
  const overlaps = (order) => {
    /** @type {any[]} */ const res = [];
    for (let i = 0; i < days.length; i++) for (let j = 0; j < days.length; j++) {
      if (((days[i] + 1) % 7) !== days[j]) continue;
      const a = groups[order[i]]; const b = groups[order[j]];
      const shared = [...a].filter((g) => b.has(g)).sort();
      if (shared.length) res.push({ dayA: days[i], dayB: days[j], sessionA: ss[order[i]].type, sessionB: ss[order[j]].type, sharedGroups: shared });
    }
    return res;
  };
  const ident = ss.map((/** @type {any} */ _s, /** @type {number} */ i) => i);
  const current = overlaps(ident);
  /** @type {number[][]} */ const perms = [];
  const perm = (/** @type {number[]} */ a, /** @type {number[]} */ rest) => { if (!rest.length) { perms.push(a); return; } rest.forEach((x, k) => perm([...a, x], rest.filter((_y, m) => m !== k))); };
  if (ss.length <= 6) perm([], ident);
  const score = (/** @type {any[]} */ o) => o.reduce((n, x) => n + x.sharedGroups.length, 0);
  let best = ident; let bestO = current;
  for (const p of perms) { const o = overlaps(p); if (score(o) < score(bestO)) { best = p; bestO = o; } }
  const improved = score(bestO) < score(current);
  return { ok: true, code: current.length ? 'CONSECUTIVE_DAY_OVERLAP_INFO' : 'NO_CONSECUTIVE_OVERLAP', consecutiveOverlaps: current,
    reorderOption: improved ? { order: days.map((/** @type {number} */ d, /** @type {number} */ i) => ({ weekday: d, sessionType: ss[best[i]].type })).sort((/** @type {any} */ a, /** @type {any} */ b) => a.weekday - b.weekday), consecutiveOverlaps: bestO, requiresUserConfirmation: true } : null,
    note: 'Information zur Planung, keine Regenerationsdauer und kein Verbot (keine erfundenen Stundenwerte)', score: null, ruleRefs: ['REC-13', 'C-136'] };
}

// ───────────────────────── Programmphasen ─────────────────────────
export const PHASE_REASON_TEXT = Object.freeze({
  USER_REQUEST: 'auf deinen Wunsch', DELOAD_CANDIDATE: 'wiederholte Ermüdung mit Leistungsabfall gemeldet', REVIEW_DUE: 'geplante Überprüfung',
  INTERRUPTION: 'Trainingsunterbrechung', READINESS_CONFIRMED: 'Bereitschaft bestätigt', DELOAD_FINISHED: 'Entlastung abgeschlossen', REENTRY_FINISHED: 'Wiedereinstieg abgeschlossen',
});
/**
 * Phasenwechsel prüfen und nachvollziehbar protokollieren. Bestätigungspflichtig sind Wechsel in deload/reentry/paused/regular/archived.
 * @param {string} from @param {string} to @param {{ userConfirmed?: boolean, safetyHold?: boolean, reasonCode?: string, at?: string }} [o]
 */
export function transitionPhase(from, to, o = {}) {
  if (!PROGRAM_PHASES.includes(from) || !PROGRAM_PHASES.includes(to)) return { ok: false, code: 'PHASE_UNKNOWN' };
  if (o.safetyHold === true && ['regular', 'deload', 'reentry'].includes(to)) return { ok: false, code: 'SAFETY_HOLD_ACTIVE' };
  if (!(/** @type {any} */ (PHASE_TRANSITIONS)[from]).includes(to)) return { ok: false, code: 'TRANSITION_NOT_ALLOWED' };
  if (CONFIRM_TO.includes(to) && o.userConfirmed !== true) return { ok: false, code: 'USER_CONFIRMATION_REQUIRED' };
  const reason = o.reasonCode && /** @type {any} */ (PHASE_REASON_TEXT)[o.reasonCode] ? o.reasonCode : null;
  return { ok: true, code: 'OK', from, to, record: { from, to, reasonCode: reason, reasonText: reason ? /** @type {any} */ (PHASE_REASON_TEXT)[reason] : null, at: instantMs(o.at) !== null ? o.at : null, userConfirmed: o.userConfirmed === true } };
}
/**
 * Geplantes Review (H 4–6 Wochen): nur Gesprächsanlass, kein kalenderbasierter Deload.
 * @param {{ phase: string, phaseSince: string, reviewWeeks?: number }} program @param {string} asOf
 */
export function programReview(program, asOf) {
  if (!isObj(program) || !PROGRAM_PHASES.includes(program.phase) || !isCalendarDate(program.phaseSince) || !isCalendarDate(asOf)) return { code: 'INPUT_INVALID' };
  const weeks = program.reviewWeeks === undefined ? null : program.reviewWeeks;
  if (weeks === null) return { code: 'REVIEW_INTERVAL_CHOICE_REQUIRED', options: DEV_H.reviewWeeks };
  if (!int(weeks, DEV_H.reviewWeeks[0], DEV_H.reviewWeeks[1])) return { code: 'REVIEW_INTERVAL_INVALID', options: DEV_H.reviewWeeks };
  const d = daysBetween(program.phaseSince, asOf);
  if (d < 0) return { code: 'INPUT_INVALID' };
  return { code: program.phase === 'regular' && d >= weeks * 7 ? 'PLANNED_REVIEW_DUE' : 'NO_REVIEW_DUE', daysInPhase: d, automaticDeload: false, ruleRefs: ['MASTER§9', 'DEL-03'] };
}

// ───────────────────────── Übernahme mit erneuter Prüfung ─────────────────────────
/**
 * Vorschlag übernehmen oder ablehnen. Vorher erneut: Sicherheitslage, offene Meldungen, Plan-/Sicherheitsrevision, Phase,
 * Idempotenz (gleiche proposalId nur einmal, auch offline/erneut gesendet). Historie bleibt unverändert.
 * @param {any} proposal { proposalId, type, basePlanVersion, baseSafetyRevision, targetPhase? }
 * @param {any} current { planVersion, safetyRevision, safety, safetyReports?, phase, appliedProposalIds?: string[] }
 * @param {'accept'|'reject'} choice
 */
export function applyAdaptation(proposal, current, choice) {
  if (!isObj(proposal) || !str(proposal.proposalId) || !str(proposal.type)) return { applied: false, code: 'PROPOSAL_INVALID' };
  if (!['accept', 'reject'].includes(choice)) return { applied: false, code: 'CHOICE_INVALID' };
  const c = current || {};
  if ((c.appliedProposalIds || []).includes(proposal.proposalId)) return { applied: false, code: 'PROPOSAL_ALREADY_APPLIED' };
  if (choice === 'reject') return { applied: false, code: 'REJECTED_BY_USER', planUnchanged: true, historyUnchanged: true };
  const s = c.safety || {};
  if (s.acuteRedFlag === true || s.released !== true || s.profileConfirmed !== true || s.painOrWarning !== false || openSafetyReports(c.safetyReports || []).blocked) return { applied: false, code: 'SAFETY_BLOCK' };
  if (c.planVersion !== proposal.basePlanVersion || c.safetyRevision !== proposal.baseSafetyRevision) return { applied: false, code: 'PROPOSAL_STALE' };
  if (proposal.targetPhase) {
    const via = proposal.targetPhase === 'deload' ? 'deload_proposed' : proposal.targetPhase === 'reentry' ? 'reentry_proposed' : null;
    if (via && c.phase !== via) return { applied: false, code: 'PHASE_MISMATCH', expected: via, actual: c.phase };
    const t = transitionPhase(c.phase, proposal.targetPhase, { userConfirmed: true, reasonCode: 'USER_REQUEST' });
    if (!t.ok) return { applied: false, code: t.code };
    return { applied: true, code: 'APPLIED', proposalId: proposal.proposalId, phase: proposal.targetPhase, transition: t.record, historyUnchanged: true };
  }
  return { applied: true, code: 'APPLIED', proposalId: proposal.proposalId, historyUnchanged: true };
}

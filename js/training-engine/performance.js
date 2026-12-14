// AZM Trainingsengine – P3 Leistungsauswertung: vergleichbare Leistungen, dokumentierte Bestleistungen,
// Trend-/Plateau-Hinweis (M07 §7.1) und e1RM-Modell (initial deaktiviert, M07 §6). Keine Diagnosen (PROG-22).
import { assessExposure, chronological, comparisonKey, daysBetween, dedupeExposures, isCalendarDate, rirFloor, trackKey } from './history.js';

export const PERFORMANCE_VERSION = 'performance-0.1.0-dev';
export const E1RM_ENABLED = false;
export const PLATEAU_CONFIG = Object.freeze({ exposures: 6, minSpanDays: 21, maxWindowDays: 56, maxGapDays: 28, status: 'H_DEV_DEFAULT_NOT_RELEASED', ref: 'M07§7.1;PROG-20;PROG-21' });

/** Nur reguläre, abgeschlossene Arbeitssätze mit bestätigter Technik und Schmerzfreiheit zählen (PROG-10, DEL-19, REC-23). @param {any} x */
const regularDone = (x) => x && x.kind === 'regular' && x.status === 'completed' && isCalendarDate(x.performedOn);
/** @param {any} s */
const cleanWorkSet = (s) => s && s.kind !== 'warmup' && s.technique === 'confirmed' && s.pain === 'none_confirmed' && s.failure === false && Number.isInteger(s.reps) && typeof s.load === 'number' && Number.isFinite(s.load);

/**
 * Dokumentierte Bestleistungen je Spur (keine 1RM-Behauptung, kein e1RM): je Wiederholungszahl die höchste Last,
 * je Last die meisten Wiederholungen, höchste Volumenlast einer Exposition (nur gleiche Lastsemantik).
 * Aufwärm-, Deload-, Reentry-, angepasste, Kalibrierungs- und abgebrochene Einheiten zählen nicht.
 * @param {any[]} exposures @param {any} protocol nur Spurfelder nötig
 */
export function personalBests(exposures, protocol) {
  const track = trackKey(protocol);
  if (!track) return { ok: false, code: 'TRACK_INVALID' };
  const d = dedupeExposures(exposures);
  const list = chronological(d.exposures.filter((x) => trackKey(x.protocol) === track && regularDone(x)));
  /** @type {Record<string, any>} */ const loadByReps = {};
  /** @type {Record<string, any>} */ const repsByLoad = {};
  /** @type {any} */ let volume = null;
  for (const x of list) {
    let vol = 0; let valid = true;
    for (const s of x.sets) {
      if (s.kind === 'warmup') continue;
      if (!cleanWorkSet(s)) { valid = false; continue; }
      vol += s.load * s.reps;
      const r = String(s.reps); const l = String(Math.round(s.load * 1000) / 1000);
      if (!loadByReps[r] || s.load > loadByReps[r].load) loadByReps[r] = { load: s.load, exposureId: x.exposureId, performedOn: x.performedOn };
      if (!repsByLoad[l] || s.reps > repsByLoad[l].reps) repsByLoad[l] = { reps: s.reps, exposureId: x.exposureId, performedOn: x.performedOn };
    }
    if (valid && (!volume || vol > volume.value)) volume = { value: vol, unit: protocol.unit, exposureId: x.exposureId, performedOn: x.performedOn };
  }
  return { ok: true, code: list.length ? 'OK' : 'NO_REGULAR_HISTORY', label: 'dokumentierte Satzbestleistung, kein gemessenes 1RM', loadByReps, repsByLoad, bestVolumeLoad: volume, exposuresCounted: list.length, duplicatesIgnored: d.duplicates };
}

/**
 * Vergleichbare Leistungsreihe: aufeinanderfolgende reguläre Expositionen mit identischem Vergleichsschlüssel.
 * Nicht vergleichbare oder ungültige Einheiten unterbrechen die Reihe (kein Überspringen, M07 §7.1).
 * @param {any[]} exposures @param {any} protocol @param {string} asOf
 */
export function comparableSeries(exposures, protocol, asOf) {
  const key = comparisonKey(protocol); const track = trackKey(protocol);
  if (!key) return { ok: false, code: 'PROTOCOL_INVALID', series: [] };
  const d = dedupeExposures(exposures);
  const list = chronological(d.exposures.filter((x) => trackKey(x.protocol) === track));
  /** @type {any[]} */ let series = []; /** @type {any[]} */ const breaks = [];
  for (const x of list) {
    const a = assessExposure(x, protocol, asOf);
    const ok = x.kind === 'regular' && a.safety.length === 0 && a.data.length === 0 && comparisonKey(x.protocol) === key;
    if (!ok) { if (series.length) breaks.push({ exposureId: x.exposureId, codes: a.codes }); series = []; continue; }
    const prev = series[series.length - 1];
    if (prev && Math.round(prev.load * 1000) !== Math.round(/** @type {number} */ (a.load) * 1000)) { breaks.push({ exposureId: x.exposureId, codes: ['LOAD_CHANGED'] }); series = []; }
    const work = x.sets.filter((/** @type {any} */ s) => s.kind !== 'warmup');
    series.push({ exposureId: x.exposureId, performedOn: x.performedOn, load: a.load, reps: work.map((/** @type {any} */ s) => s.reps), rir: work.map((/** @type {any} */ s) => rirFloor(s)), rirExact: work.every((/** @type {any} */ s) => s.rirAtLeast !== true) });
  }
  return { ok: true, code: 'OK', series, breaks, conflicts: d.conflicts };
}

/** @param {number[]} a */
const median = (a) => { const s = a.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/**
 * Trend-/Plateau-Hinweis (M07 §7.1). Ergebnis ist ein Gesprächsanlass, nie Diagnose oder automatische Änderung.
 * ctx: { maintenanceIntent?, stepLimit?: 'EQUIPMENT_LIMIT'|'STEP_TOO_LARGE'|null, recoveryPhase?: boolean }
 * @param {any[]} exposures @param {any} protocol @param {string} asOf @param {any} [ctx]
 */
export function trendAssessment(exposures, protocol, asOf, ctx = {}) {
  if (ctx.maintenanceIntent === true) return { code: 'MAINTENANCE', plateau: false };
  if (ctx.recoveryPhase === true) return { code: 'RECOVERY_REVIEW', plateau: false };
  const cs = comparableSeries(exposures, protocol, asOf);
  if (!cs.ok) return { code: 'INSUFFICIENT_HISTORY', plateau: false, detail: cs.code };
  if ((cs.conflicts || []).length) return { code: 'REVIEW_DATA', plateau: false, detail: 'SYNC_CONFLICT' };
  const all = cs.series;
  // Letzte sechs direkt aufeinanderfolgende, im 56-Tage-Fenster, keine Lücke > 28 Tage.
  const s = all.slice(-PLATEAU_CONFIG.exposures);
  if (s.length < PLATEAU_CONFIG.exposures) return { code: 'INSUFFICIENT_HISTORY', plateau: false, comparable: s.length };
  const span = daysBetween(s[0].performedOn, s[s.length - 1].performedOn);
  if (span < PLATEAU_CONFIG.minSpanDays || span > PLATEAU_CONFIG.maxWindowDays) return { code: 'INSUFFICIENT_HISTORY', plateau: false, spanDays: span };
  for (let i = 1; i < s.length; i++) if (daysBetween(s[i - 1].performedOn, s[i].performedOn) > PLATEAU_CONFIG.maxGapDays) return { code: 'INSUFFICIENT_HISTORY', plateau: false, detail: 'GAP_TOO_LONG' };
  if (s.some((e) => !e.rirExact || e.rir.some((/** @type {any} */ r) => r === null || r > 4))) return { code: 'INSUFFICIENT_HISTORY', plateau: false, detail: 'RIR_NOT_EXACT_0_4' };
  const R = s.map((e) => e.reps.reduce((/** @type {number} */ a, /** @type {number} */ b) => a + b, 0));
  const Q = s.map((e) => median(e.rir));
  const eR = median(R.slice(0, 3)); const rR = median(R.slice(3)); const eQ = median(Q.slice(0, 3)); const rQ = median(Q.slice(3));
  const atCap = s[s.length - 1].reps.every((/** @type {number} */ r) => r >= protocol.repMax);
  const base = { plateau: false, earlier: { reps: eR, rir: eQ }, recent: { reps: rR, rir: rQ }, exposureIds: s.map((e) => e.exposureId) };
  if (atCap && ctx.stepLimit) return { ...base, code: ctx.stepLimit, detail: 'AT_REP_CAP' };
  if (rR > eR && rQ >= eQ) return { ...base, code: 'OBSERVED_IMPROVEMENT' };
  if (rR > eR && rQ < eQ) return { ...base, code: 'MIXED_SIGNAL' };
  if (rR === eR && rQ > eQ) return { ...base, code: 'EFFORT_IMPROVEMENT_POSSIBLE' };
  if (rR < eR || rQ < eQ) return { ...base, code: 'PERFORMANCE_REVIEW' };
  const identical = s.every((e) => JSON.stringify(e.reps) === JSON.stringify(s[0].reps) && JSON.stringify(e.rir) === JSON.stringify(s[0].rir));
  if (!identical) return { ...base, code: 'TREND_UNCERTAIN' };
  if (atCap) return { ...base, code: 'AT_REP_CAP' };
  return { ...base, code: 'POSSIBLE_PLATEAU', plateau: true, checklist: ['Trainingskonstanz', 'Logs', 'Pausen', 'Technik', 'RIR-Einschätzung', 'Laststufen', 'Ziel', 'Erholung'], automaticChange: false, ruleRefs: ['PROG-20', 'PROG-21', 'PROG-22', 'DEL-07'] };
}

/**
 * e1RM-Modell (M07 §6). Standardmäßig deaktiviert; nur mit ausdrücklicher Freigabe (opts.enabled) und eligibility.
 * Nie Lastvorgabe, nie Rekord.
 * @param {any} set @param {any} ctx { exerciseVerified, e1rmApproved, loadSemantics, firstPlannedWorkSet, kind } @param {{enabled?: boolean}} [opts]
 */
export function estimateE1rm(set, ctx, opts = {}) {
  // opts.enabled nur für Tests/Modellprüfung; produktiv gilt E1RM_ENABLED (false).
  const enabled = E1RM_ENABLED || opts.enabled === true;
  if (!enabled) return { enabled: false, value: null, code: 'E1RM_DISABLED' };
  const c = ctx || {}; const s = set || {};
  const eligible = c.exerciseVerified === true && c.e1rmApproved === true && ['total_external', 'per_hand'].includes(c.loadSemantics) && c.firstPlannedWorkSet === true && c.kind === 'regular'
    && s.technique === 'confirmed' && s.pain === 'none_confirmed' && s.failure === false && s.rirAtLeast !== true && Number.isInteger(s.rir) && s.rir >= 0 && s.rir <= 3
    && ['medium', 'high'].includes(s.rirConfidence) && typeof s.load === 'number' && Number.isFinite(s.load) && s.load > 0 && Number.isInteger(s.reps);
  if (!eligible) return { enabled: true, value: null, code: 'E1RM_NOT_ELIGIBLE' };
  const n = s.reps + s.rir;
  if (n < 2 || n > 10) return { enabled: true, value: null, code: 'E1RM_NOT_ELIGIBLE', n };
  return { enabled: true, code: 'OK', n, epley: s.load * (1 + n / 30), brzycki: s.load * 36 / (37 - n), primary: 'epley_modified', label: 'Modellschätzung, kein Rekord, keine Lastvorgabe', ruleRefs: ['PROG-16', 'PROG-17', 'PROG-18'] };
}

// ───────────────────────── C-147: Leistungssignal je Einheit aus Expositionen (M08 §5.3 Präzisierung, M09 §8, REC-24) ─────────────────────────
/** Für das Signal zählt eine Exposition nur ohne Sicherheits- und Datenbefund (vergleichbare Pausen/RIR/Technik). Leistungscodes sind erlaubt. @param {any} a */
const usable = (a) => a.safety.length === 0 && a.data.length === 0;
/** @param {any} x */
const workOf = (x) => x.sets.filter((/** @type {any} */ s) => s.kind !== 'warmup');
/** @param {number[]} a */
const sum = (a) => a.reduce((n, v) => n + v, 0);

/**
 * Vergleich einer Exposition mit ihrer unmittelbar vorherigen vergleichbaren Exposition derselben Spur (≤ 28 Tage, kein Überspringen
 * einer ungeeigneten Zwischen-Exposition). Rückgang nur bei gleicher Last mit weniger Wiederholungen OHNE höhere Reserve als Kompensation,
 * oder unterschrittene Zielreserve bei gleicher Anforderung. Last-/Übungswechsel sind nie Rückgang (REC-24).
 * @param {any} x @param {any[]} all deduplizierte Expositionen @param {string} asOf
 */
export function exposureComparison(x, all, asOf) {
  const out = (/** @type {string} */ signal, /** @type {any} */ extra = {}) => ({ exposureId: x && x.exposureId, track: x && x.protocol ? trackKey(x.protocol) : null, signal, ...extra });
  if (!x || x.kind !== 'regular' || x.status !== 'completed') return out('not_comparable', { codes: ['NOT_REGULAR_COMPLETED'] });
  const key = comparisonKey(x.protocol);
  if (!key) return out('not_comparable', { codes: ['PROTOCOL_INVALID'] });
  const cur = assessExposure(x, x.protocol, asOf);
  if (!usable(cur)) return out('not_comparable', { codes: [...cur.safety, ...cur.data] });
  const track = trackKey(x.protocol);
  const earlier = chronological(all.filter((y) => y !== x && y.exposureId !== x.exposureId && trackKey(y.protocol) === track && isCalendarDate(y.performedOn) && y.performedOn < x.performedOn));
  const prev = earlier[earlier.length - 1];
  if (!prev) return out('not_comparable', { codes: ['NO_PREVIOUS_EXPOSURE'] });
  if (daysBetween(prev.performedOn, x.performedOn) > REFERENCE_MAX_AGE_DAYS_PERF) return out('not_comparable', { codes: ['PREVIOUS_TOO_OLD'], previousId: prev.exposureId });
  if (prev.kind !== 'regular' || prev.status !== 'completed' || comparisonKey(prev.protocol) !== key) return out('not_comparable', { codes: ['PREVIOUS_NOT_COMPARABLE'], previousId: prev.exposureId });
  const pa = assessExposure(prev, prev.protocol, asOf);
  if (!usable(pa)) return out('not_comparable', { codes: ['PREVIOUS_UNSUITABLE'], previousId: prev.exposureId });
  if (cur.performance.includes('RESERVE_BELOW_TARGET')) return out('reserve_below_target', { previousId: prev.exposureId, codes: ['RESERVE_BELOW_TARGET'] });
  if (cur.load === null || pa.load === null || Math.round(cur.load * 1000) !== Math.round(pa.load * 1000)) return out(cur.load !== null && pa.load !== null && cur.load > pa.load ? 'load_increased' : 'not_comparable', { codes: ['LOAD_CHANGED'], previousId: prev.exposureId });
  const w = workOf(x); const pw = workOf(prev);
  const reps = sum(w.map((/** @type {any} */ s) => s.reps)); const prevReps = sum(pw.map((/** @type {any} */ s) => s.reps));
  const rir = w.map((/** @type {any} */ s) => rirFloor(s)); const prevRir = pw.map((/** @type {any} */ s) => rirFloor(s));
  const rirKnown = rir.every((/** @type {any} */ v) => v !== null) && prevRir.every((/** @type {any} */ v) => v !== null);
  const higherReserve = rirKnown && sum(/** @type {number[]} */ (rir)) > sum(/** @type {number[]} */ (prevRir));
  if (reps < prevReps) {
    if (!rirKnown) return out('not_comparable', { codes: ['RIR_NOT_COMPARABLE'], previousId: prev.exposureId });
    if (higherReserve) return out('fewer_reps_with_more_reserve', { previousId: prev.exposureId, reps, prevReps });
    return out('comparable_performance_drop', { previousId: prev.exposureId, reps, prevReps, load: cur.load });
  }
  return out(reps > prevReps ? 'improved' : 'stable', { previousId: prev.exposureId, reps, prevReps });
}
const REFERENCE_MAX_AGE_DAYS_PERF = 28;

/**
 * Leistungssignal einer Kraft-Einheit (Eingang des Deload-Detektors). Zuordnung nur über exposure.sessionId.
 * Ergebnis: comparable_performance_drop | reserve_below_target | mixed | no_drop | not_comparable. Gemischte Signale zählen nicht.
 * @param {string} sessionId @param {any[]} exposures @param {string} asOf
 */
export function sessionPerformanceSignal(sessionId, exposures, asOf) {
  const d = dedupeExposures(exposures);
  const mine = d.exposures.filter((x) => x.sessionId === sessionId);
  if (d.conflicts.some((id) => (exposures || []).some((x) => x && x.exposureId === id && x.sessionId === sessionId))) return { sessionId, signal: 'not_comparable', code: 'SYNC_CONFLICT', tracks: [] };
  if (!mine.length) return { sessionId, signal: 'not_comparable', code: 'NO_EXPOSURES_FOR_SESSION', tracks: [] };
  const tracks = mine.map((x) => exposureComparison(x, d.exposures, asOf));
  const drops = tracks.filter((t) => t.signal === 'comparable_performance_drop' || t.signal === 'reserve_below_target');
  const ups = tracks.filter((t) => t.signal === 'improved' || t.signal === 'load_increased');
  const comparable = tracks.filter((t) => t.signal !== 'not_comparable');
  let signal;
  if (drops.length && ups.length) signal = 'mixed';
  else if (drops.some((t) => t.signal === 'comparable_performance_drop')) signal = 'comparable_performance_drop';
  else if (drops.length) signal = 'reserve_below_target';
  else signal = comparable.length ? 'no_drop' : 'not_comparable';
  return { sessionId, signal, code: 'DERIVED_FROM_EXPOSURES', tracks, ruleRefs: ['M08§5.3', 'REC-24', 'MASTER§9'] };
}

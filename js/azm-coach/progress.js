// AZM 2.0 N2 – Gemeinsame Auswertung des DOKUMENTIERTEN Verlaufs (Gewicht, Leistung, Umsetzung, Bereitschaft).
// Rein und deterministisch (Stichtag asOf kommt von außen). Jede Aussage trägt ihre Grundlage:
//  documented = von der Person erfasst · derived = aus dokumentierten Werten durch eine Engine abgeleitet · estimated = geschätzt.
// Ausgewertet wird ausschließlich mit den Engine-Funktionen (trend.analyzeTrend, performance.*, adaptation.*); der Coach
// rechnet keine eigenen Ziele, Raten oder Lasten.
import { analyzeTrend } from '../nutrition-engine/trend.js';
import { readinessToNutrition } from '../nutrition-engine/bridge.js';
import { N_TEXTS } from '../nutrition-engine/contracts.js';
import { personalBests, trendAssessment, sessionPerformanceSignal } from '../training-engine/performance.js';
import { assessReadiness, deloadCandidate, READINESS_TEXT } from '../training-engine/adaptation.js';
import { dedupeExposures, trackKey, isCalendarDate, daysBetween, chronological } from '../training-engine/history.js';

/** Produkt-Heuristiken der Auswertung (H_DEV, keine Freigabe). */
export const H_DEV_PROGRESS = Object.freeze({
  adherenceWindowDays: Object.freeze({ value: 14, status: 'H_DEV', note: 'Fenster für Umsetzung (Training/Ernährung).' }),
  fatigueWindowDays: Object.freeze({ value: 7, status: 'H_DEV', note: 'Fenster für gemeldete Ermüdung.' }),
});
export const BASIS = Object.freeze({ DOCUMENTED: 'documented', DERIVED: 'derived', ESTIMATED: 'estimated' });

const isObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** Wochentag 0 = Montag (wie Trainingsengine). @param {string} d */
const weekdayOf = (d) => (new Date(Date.parse(d + 'T00:00:00Z')).getUTCDay() + 6) % 7;
/** @param {string} asOf @param {number} back */
const dayList = (asOf, back) => Array.from({ length: back }, (_, k) => new Date(Date.parse(asOf + 'T00:00:00Z') - (back - 1 - k) * 864e5).toISOString().slice(0, 10));

/**
 * Leistung (dokumentierte Expositionen): Trend je Spur, dokumentierte Bestleistungen, Signale der letzten Einheiten.
 * @param {any[]} exposures @param {string} asOf
 */
export function performanceOverview(exposures, asOf) {
  const d = dedupeExposures(Array.isArray(exposures) ? exposures : []);
  /** @type {Map<string, any>} */ const latest = new Map();
  for (const x of chronological(d.exposures)) { const k = x && x.protocol ? trackKey(x.protocol) : null; if (k) latest.set(k, x); }
  const tracks = [...latest.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([track, x]) => {
    const trend = /** @type {any} */ (trendAssessment(d.exposures, x.protocol, asOf));
    const pb = /** @type {any} */ (personalBests(d.exposures, x.protocol));
    return { track, exerciseId: x.protocol.exerciseId, trend: trend.code, plateau: trend.plateau === true, documentedBests: pb.ok ? Object.keys(pb.loadByReps).length : 0, regularExposures: pb.ok ? pb.exposuresCounted : 0, basis: BASIS.DERIVED };
  });
  const recentSessions = [...new Set(d.exposures.filter((x) => x && typeof x.sessionId === 'string' && isCalendarDate(x.performedOn) && daysBetween(x.performedOn, asOf) >= 0 && daysBetween(x.performedOn, asOf) < H_DEV_PROGRESS.adherenceWindowDays.value).map((x) => x.sessionId))].sort();
  const signals = recentSessions.map((id) => { const s = /** @type {any} */ (sessionPerformanceSignal(id, d.exposures, asOf)); return { sessionId: id, signal: s.signal }; });
  const drops = signals.filter((s) => s.signal === 'comparable_performance_drop' || s.signal === 'reserve_below_target').length;
  const ups = tracks.filter((t) => t.trend === 'OBSERVED_IMPROVEMENT').length;
  const comparable = signals.filter((s) => s.signal !== 'not_comparable').length;
  const status = drops && ups ? 'mixed' : drops ? 'dropping' : ups ? 'improving' : comparable || tracks.some((t) => t.trend !== 'INSUFFICIENT_HISTORY') ? 'stable' : 'insufficient';
  return Object.freeze({ status, tracks, signals, drops, improvements: ups, comparableSessions: comparable, plateaus: tracks.filter((t) => t.plateau).length,
    documentedExposures: d.exposures.length, basis: BASIS.DOCUMENTED, ruleRefs: ['M07§7.1', 'REC-24'] });
}

/**
 * Umsetzung: Einheiten erledigt vs. geplant (Plan-Wochentage im Fenster) und dokumentierte Ernährungstage.
 * @param {{asOf: string, trainingDays?: number[], sessionDates?: string[], intake?: any[], windowDays?: number}} o
 */
export function adherenceOverview(o) {
  const n = Number.isInteger(o.windowDays) && /** @type {number} */ (o.windowDays) > 0 ? /** @type {number} */ (o.windowDays) : H_DEV_PROGRESS.adherenceWindowDays.value;
  const days = dayList(o.asOf, n);
  const planned = Array.isArray(o.trainingDays) && o.trainingDays.length ? days.filter((d) => /** @type {number[]} */ (o.trainingDays).includes(weekdayOf(d))).length : null;
  const doneSet = new Set((Array.isArray(o.sessionDates) ? o.sessionDates : []).filter((d) => typeof d === 'string' && days.includes(d)));
  const done = doneSet.size;
  const intake = Array.isArray(o.intake) ? o.intake.filter((e) => isObj(e) && days.includes(e.date) && e.source === 'documented') : [];
  return Object.freeze({
    windowDays: n,
    training: Object.freeze({ planned, done, pct: planned ? Math.min(100, Math.round((done / planned) * 100)) : null, basis: BASIS.DOCUMENTED, plannedBasis: 'plan' }),
    nutrition: Object.freeze({ loggedDays: intake.length, completeDays: intake.filter((e) => e.complete === true).length, windowDays: n, basis: BASIS.DOCUMENTED }),
  });
}

/**
 * Gemeldete Ermüdung (Check-ins) im Fenster: Post „unusual_fatigue“ mit Einfluss aufs Training oder Pre „severe/unusual“.
 * @param {any[]} checkins @param {string} asOf
 */
export function fatigueOverview(checkins, asOf) {
  const list = (Array.isArray(checkins) ? checkins : []).filter((c) => isObj(c) && typeof c.recordedAt === 'string' && isCalendarDate(c.recordedAt.slice(0, 10))
    && daysBetween(c.recordedAt.slice(0, 10), asOf) >= 0 && daysBetween(c.recordedAt.slice(0, 10), asOf) < H_DEV_PROGRESS.fatigueWindowDays.value);
  const hits = list.filter((c) => (c.phase === 'post' && c.recoveryConcern === 'unusual_fatigue' && c.affectsTraining === true) || (c.phase === 'pre' && (c.fatigue === 'severe' || (c.fatigue === 'unusual' && c.affectsTraining === true))));
  return Object.freeze({ reported: hits.length > 0, count: hits.length, checkinIds: hits.map((c) => c.checkinId).sort(), basis: BASIS.DOCUMENTED });
}

/**
 * Gesamtauswertung.
 * input = { asOf, nutritionGoal, currentTargetKcal?, estimatedTee?, weights, intake, exposures, trainingDays, sessionDates,
 *   checkins, readinessContext? (Eingabe für assessReadiness) | readiness?, strengthSessions?, consumedSessionIds?, safetyReports? }
 * @param {any} input
 */
export function evaluateProgress(input) {
  const i = isObj(input) ? input : {};
  if (!isCalendarDate(i.asOf)) return Object.freeze({ ok: false, code: 'AS_OF_INVALID' });
  // Gewicht/Zufuhr: Trend der Ernährungsengine (nur dokumentierte Werte zählen; geschätzte werden ausgewiesen, nie verwendet).
  /** @type {any[]} */
  const weights = Array.isArray(i.weights) ? i.weights : [];
  const tr = /** @type {any} */ (analyzeTrend({ goal: i.nutritionGoal, asOf: i.asOf, currentTargetKcal: i.currentTargetKcal, estimatedTee: i.estimatedTee, weights, intake: Array.isArray(i.intake) ? i.intake : [] }));
  const docWeights = weights.filter((w) => isObj(w) && w.source === 'documented');
  const last = docWeights.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).pop() || null;
  const weight = Object.freeze({
    code: tr.code, text: tr.text || N_TEXTS[/** @type {keyof typeof N_TEXTS} */ (tr.code)] || null,
    documentedCount: tr.weights ? tr.weights.documented : docWeights.length, estimatedExcluded: tr.weights ? tr.weights.estimatedExcluded : weights.length - docWeights.length,
    lastDocumented: last ? { date: last.date, kg: last.kg, basis: BASIS.DOCUMENTED } : null,
    ratePctPerWeek: tr.rate ? tr.rate.observedPctPerWeek : null, rateRange: tr.rate ? [tr.rate.min, tr.rate.max] : null,
    rateBasis: tr.rate ? BASIS.DERIVED : null, targetBasis: BASIS.ESTIMATED,
    risingTooFast: !!(tr.rate && i.nutritionGoal === 'gain' && tr.rate.observedPctPerWeek > tr.rate.max),
    proposal: tr.proposal || null, trend: tr,
  });
  const performance = performanceOverview(i.exposures, i.asOf);
  const adherence = adherenceOverview({ asOf: i.asOf, trainingDays: i.trainingDays, sessionDates: i.sessionDates, intake: i.intake });
  const fatigue = fatigueOverview(i.checkins, i.asOf);
  let rd = null;
  if (isObj(i.readiness)) rd = i.readiness; else if (isObj(i.readinessContext)) rd = assessReadiness(i.readinessContext);
  const rn = readinessToNutrition(rd);
  const readiness = Object.freeze({ decision: rd ? rd.decision : null, known: !!rd, conservative: rn.conservative, progressionAllowed: rd ? rd.progressionAllowed === true : null,
    text: rd ? /** @type {any} */ (READINESS_TEXT)[rd.decision] || null : null, basis: BASIS.DOCUMENTED, raw: rd });
  const deload = Array.isArray(i.strengthSessions)
    ? deloadCandidate(i.strengthSessions, Array.isArray(i.checkins) ? i.checkins : [], i.asOf, { exposures: Array.isArray(i.exposures) ? i.exposures : [], safetyReports: Array.isArray(i.safetyReports) ? i.safetyReports : [], consumedSessionIds: Array.isArray(i.consumedSessionIds) ? i.consumedSessionIds : [] })
    : null;
  return Object.freeze({ ok: true, code: 'PROGRESS_OK', asOf: i.asOf, weight, performance, adherence, fatigue, readiness, deload,
    labels: Object.freeze({ documented: 'dokumentiert', derived: 'aus dokumentierten Werten berechnet', estimated: 'geschätzt' }) });
}

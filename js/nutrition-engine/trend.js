// AZM 2.0 N1 – Anpassung aus dokumentiertem Verlauf (Gewicht, Zufuhr). Nur Vorschläge; gilt erst nach Bestätigung.
// „documented“ = von der Person erfasst/gemessen; „estimated“ = geschätzt/abgeleitet. Nur documented zählt für Entscheidungen.
// Keine Umrechnung über „kcal pro kg“ (statische 3.500-kcal-Regel ist ungenau, HALL_2011) – stattdessen kleine Schritte.
import { N_CODES, N_TEXTS } from './contracts.js';
import { param, sourcesOf } from './knowledge.js';
import { goalRate, withinAdjustmentBounds } from './targets.js';

export const TREND_VERSION = 'n1-trend-0.1.0-dev';
export const VALUE_SOURCES = Object.freeze(['documented', 'estimated']);

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** @param {string} s */
const dayNum = (s) => { const t = Date.parse(s + 'T00:00:00Z'); return Number.isFinite(t) ? Math.round(t / 86400000) : null; };
const num = (/** @type {any} */ v) => typeof v === 'number' && Number.isFinite(v);

/**
 * Lineare Regression y = a + b·x (kleinste Quadrate). @param {number[]} xs @param {number[]} ys
 */
export function linearRegression(xs, ys) {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n; const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0; let sxx = 0;
  for (let k = 0; k < n; k++) { sxy += (xs[k] - mx) * (ys[k] - my); sxx += (xs[k] - mx) ** 2; }
  const slope = sxx > 0 ? sxy / sxx : 0;
  return { slope, intercept: my - slope * mx, meanX: mx, meanY: my };
}

/**
 * Trend auswerten und ggf. einen begrenzten Vorschlag machen.
 * input = { goal, asOf: 'YYYY-MM-DD', currentTargetKcal, estimatedTee,
 *   weights: [{date, kg, source: 'documented'|'estimated'}], intake: [{date, kcal, source, complete: boolean}] }
 * @param {any} input
 */
export function analyzeTrend(input) {
  const i = input && typeof input === 'object' ? input : {};
  const paramIds = ['trendMinDays', 'trendMinWeighIns', 'trendWindowDays', 'trendMinIntakeDays', 'trendAdherencePct', 'trendStepKcal', 'trendMaxJumpPctPerDay'];
  const res = (/** @type {string} */ code, /** @type {any} */ extra = {}) => ({
    version: TREND_VERSION, code, text: /** @type {Record<string, string>} */ (N_TEXTS)[code] || null, proposal: null, estimated: true,
    requiresUserConfirmation: true, applied: false, ...extra, sources: [...new Set(['HALL_2011', ...sourcesOf(paramIds), ...(extra.rate && extra.rate.source ? [extra.rate.source] : [])])].sort(),
  });
  const asOf = typeof i.asOf === 'string' && DATE.test(i.asOf) ? dayNum(i.asOf) : null;
  if (!['gain', 'keep', 'lose'].includes(i.goal) || asOf === null || !num(i.currentTargetKcal) || !num(i.estimatedTee)) return res(N_CODES.INVALID_INPUT);
  const from = asOf - param('trendWindowDays') + 1;
  // Gewichte: nur dokumentierte im Fenster; geschätzte werden gezählt, aber nie verwendet.
  /** @type {Map<number, number>} */ const byDay = new Map();
  let estimatedWeights = 0; let conflict = false; let ignored = 0;
  for (const w of Array.isArray(i.weights) ? i.weights : []) {
    const d = w && typeof w.date === 'string' && DATE.test(w.date) ? dayNum(w.date) : null;
    if (d === null || !num(w.kg) || w.kg <= 0 || !VALUE_SOURCES.includes(w.source)) { ignored++; continue; }
    if (d < from || d > asOf) { ignored++; continue; }
    if (w.source !== 'documented') { estimatedWeights++; continue; }
    if (byDay.has(d) && byDay.get(d) !== w.kg) conflict = true;
    byDay.set(d, w.kg);
  }
  const pts = [...byDay.entries()].sort((a, b) => a[0] - b[0]);
  const weightsInfo = { documented: pts.length, estimatedExcluded: estimatedWeights, ignored, method: 'linear_regression', documentedOnly: true };
  if (conflict) return res(N_CODES.TREND_DATA_CONFLICT, { weights: weightsInfo });
  for (let k = 1; k < pts.length; k++) {
    const [d0, w0] = pts[k - 1]; const [d1, w1] = pts[k];
    if ((Math.abs(w1 - w0) / w0) * 100 / Math.max(1, d1 - d0) > param('trendMaxJumpPctPerDay')) return res(N_CODES.TREND_DATA_CONFLICT, { weights: weightsInfo });
  }
  if (pts.length < param('trendMinWeighIns')) return res(N_CODES.TREND_INSUFFICIENT_WEIGHTS, { weights: weightsInfo });
  const span = pts[pts.length - 1][0] - pts[0][0];
  if (span < param('trendMinDays')) return res(N_CODES.TREND_SPAN_TOO_SHORT, { weights: { ...weightsInfo, spanDays: span } });
  const reg = linearRegression(pts.map((x) => x[0] - pts[0][0]), pts.map((x) => x[1]));
  const ratePct = Math.round(((reg.slope * 7) / reg.meanY) * 100 * 100) / 100; // % Körpergewicht pro Woche
  const rate = { ...goalRate(i.goal), observedPctPerWeek: ratePct, smoothedMeanKg: Math.round(reg.meanY * 10) / 10 };
  paramIds.push(rate.paramId);
  const weights = { ...weightsInfo, spanDays: span };

  // Zufuhr: nur vollständige, dokumentierte Tage.
  /** @type {Map<number, number>} */ const intakeDays = new Map(); let estimatedIntake = 0;
  for (const e of Array.isArray(i.intake) ? i.intake : []) {
    const d = e && typeof e.date === 'string' && DATE.test(e.date) ? dayNum(e.date) : null;
    if (d === null || d < from || d > asOf || !num(e.kcal) || e.kcal < 0) continue;
    if (e.source !== 'documented' || e.complete !== true) { estimatedIntake++; continue; }
    intakeDays.set(d, e.kcal);
  }
  const vals = [...intakeDays.values()];
  const intake = { documentedDays: vals.length, estimatedOrIncompleteExcluded: estimatedIntake, meanDocumentedKcal: vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null };
  if (vals.length < param('trendMinIntakeDays')) return res(N_CODES.TREND_INTAKE_INSUFFICIENT, { weights, rate, intake });
  const gap = Math.abs(/** @type {number} */ (intake.meanDocumentedKcal) - i.currentTargetKcal) / i.currentTargetKcal * 100;
  if (gap > param('trendAdherencePct')) return res(N_CODES.TREND_ADHERENCE_GAP, { weights, rate, intake: { ...intake, deviationPct: Math.round(gap * 10) / 10 } });

  const step = param('trendStepKcal');
  let dir = 0;
  if (ratePct < rate.min) dir = +1; else if (ratePct > rate.max) dir = -1;
  if (dir === 0) return res(N_CODES.TREND_ON_TRACK, { weights, rate, intake });
  const opposite = (i.goal === 'lose' && ratePct > 0) || (i.goal === 'gain' && ratePct < 0);
  const to = i.currentTargetKcal + dir * step;
  paramIds.push('minKcal', 'lossMax', 'gainShareMax', 'trendKeepMaxPct');
  if (!withinAdjustmentBounds(i.goal, i.estimatedTee, to)) return res(N_CODES.TREND_LIMIT_REACHED, { weights, rate, intake });
  const codes = opposite ? [N_CODES.TREND_DIRECTION_OPPOSITE, N_CODES.TREND_PROPOSAL] : [N_CODES.TREND_PROPOSAL];
  return res(N_CODES.TREND_PROPOSAL, { weights, rate, intake, codes, explanations: codes.map((c) => /** @type {Record<string, string>} */ (N_TEXTS)[c]),
    proposal: Object.freeze({ kcalFrom: i.currentTargetKcal, kcalTo: to, deltaKcal: dir * step, requiresUserConfirmation: true, applied: false }) });
}

/**
 * Vorschlag übernehmen – nur mit ausdrücklicher Bestätigung. Ergebnis ist die Eingabe für planTargets({ adjustment }).
 * @param {any} trendResult @param {'accept'|'decline'} choice
 */
export function confirmTrendProposal(trendResult, choice) {
  const p = trendResult && trendResult.proposal;
  if (!p || trendResult.code !== N_CODES.TREND_PROPOSAL) return { ok: false, code: 'NO_PROPOSAL', adjustment: null };
  if (choice !== 'accept') return { ok: true, code: 'DECLINED', adjustment: null };
  return { ok: true, code: 'ACCEPTED', adjustment: Object.freeze({ deltaKcal: p.deltaKcal, confirmed: true }) };
}

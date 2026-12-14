// AZM Trainingsengine (P2) – Timeline: einzige Zeitautorität (Master §7, M04 §6).
// Jedes Ereignis wird genau einmal gezählt. Keine Default-0 für fehlende Metadaten (TIME-09).
import { SCENARIO_KEYS, TIME_SCENARIOS } from './policy.js';

/**
 * Ereignis:
 *  { type, exerciseId?, fixedSec?: number, secByScenario?: {short,typical,long}, scenarioField?: 'changeSec'|'generalWarmupSec'|'bufferSec',
 *    reps?: number, holdSec?: number, sides?: 1|2, repTimeSec?: number|null, unknown?: string }
 * Typen: general_warmup, setup, warmup_set, warmup_rest, work_set, rest, recovery, buffer
 * @typedef {{type: string, exerciseId?: string, fixedSec?: number, secByScenario?: Record<string, number>, scenarioField?: string,
 *   reps?: number, holdSec?: number, sides?: number, repTimeSec?: number|null, unknown?: string}} TimelineEvent
 */
export const EVENT_TYPES = Object.freeze(['general_warmup', 'setup', 'warmup_set', 'warmup_rest', 'work_set', 'rest', 'recovery', 'buffer']);

const finite = (/** @type {any} */ n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;

/** Dauer eines Ereignisses im Szenario; null = unbekannt. @param {TimelineEvent} e @param {string} key */
export function eventSeconds(e, key) {
  const s = /** @type {any} */ (TIME_SCENARIOS)[key];
  if (e.unknown) return null;
  if (e.fixedSec !== undefined) return finite(e.fixedSec) ? e.fixedSec : null;
  if (e.secByScenario) return finite(e.secByScenario[key]) ? e.secByScenario[key] : null;
  if (e.scenarioField) return finite(s[e.scenarioField]) ? s[e.scenarioField] : null;
  const sides = e.sides === 2 ? 2 : 1;
  const switchSec = sides === 2 ? s.sideSwitchSec : 0;
  if (e.holdSec !== undefined) return finite(e.holdSec) ? e.holdSec * sides + switchSec : null;
  if (e.reps !== undefined) {
    if (!finite(e.reps)) return null;
    const rep = e.repTimeSec === null || e.repTimeSec === undefined ? s.repSec : e.repTimeSec;
    return finite(rep) ? e.reps * rep * sides + switchSec : null;
  }
  return null;
}

/**
 * Summiert Ereignisse je Szenario. Unbekanntes Ereignis → TIME_ESTIMATE_UNKNOWN (kein Pass).
 * @param {TimelineEvent[]} events
 */
export function computeTimeline(events) {
  /** @type {Record<string, number|null>} */
  const totals = {};
  /** @type {Record<string, Record<string, number>>} */
  const byType = {};
  /** @type {string[]} */
  const unknown = [];
  for (const key of SCENARIO_KEYS) {
    let sum = 0; let bad = false;
    /** @type {Record<string, number>} */
    const t = {};
    for (const e of events) {
      if (!EVENT_TYPES.includes(e.type)) { bad = true; if (!unknown.includes('EVENT_TYPE:' + e.type)) unknown.push('EVENT_TYPE:' + e.type); continue; }
      const sec = eventSeconds(e, key);
      if (sec === null) { bad = true; const u = (e.unknown || 'MISSING_METADATA') + ':' + (e.exerciseId || e.type); if (!unknown.includes(u)) unknown.push(u); continue; }
      sum += sec; t[e.type] = (t[e.type] || 0) + sec;
    }
    totals[key] = bad ? null : sum;
    byType[key] = t;
  }
  return { code: unknown.length ? 'TIME_ESTIMATE_UNKNOWN' : 'OK', totals, byType, unknown, eventCount: events.length };
}

/** Anzeige: volle Minuten aufgerundet (Entscheidung erfolgt in Sekunden, M04 §6.2). @param {number|null} sec */
export const displayMinutes = (sec) => sec === null ? null : Math.ceil(sec / 60);

/**
 * Budgetbewertung (Master §7, M04 T20–T22):
 *  typical > Zeitbudget → TIME_CONFLICT (immer);
 *  hartes Limit gesetzt und long > hartes Limit → HARD_LIMIT_NOT_GUARANTEED (kein automatischer Pass);
 *  long > Zeitbudget ohne hartes Limit → TIME_BUDGET_RISK (Plan zulässig, Risiko sichtbar, keine Garantie).
 * @param {{code: string, totals: Record<string, number|null>}} tl @param {number} budgetSec @param {number|null} [hardSec]
 */
export function evaluateBudget(tl, budgetSec, hardSec = null) {
  if (tl.code !== 'OK') return { status: 'TIME_ESTIMATE_UNKNOWN', autoFit: false };
  const typical = /** @type {number} */ (tl.totals.typical); const long = /** @type {number} */ (tl.totals.long);
  if (typical > budgetSec) return { status: 'TIME_CONFLICT', autoFit: false, overBySec: typical - budgetSec };
  if (hardSec !== null && typical > hardSec) return { status: 'TIME_CONFLICT', autoFit: false, overBySec: typical - hardSec };
  if (hardSec !== null && long > hardSec) return { status: 'HARD_LIMIT_NOT_GUARANTEED', autoFit: false, overBySec: long - hardSec };
  if (long > budgetSec) return { status: 'TIME_BUDGET_RISK', autoFit: true, riskBySec: long - budgetSec };
  return { status: 'FITS', autoFit: true };
}

/**
 * Ereignisse einer geplanten Einheit (seriell, Überlappung 0).
 * Pro Übung: Setup/Wechsel → Warm-up-Sätze mit Pausen → n Arbeitssätze mit n−1 Pausen → finale Erholung nur, wenn etwas folgt.
 * @param {any} session { generalWarmup: boolean, exercises: [{exerciseId, sides, repTimeSec, sets, repsForTime, holdSec?, restSec, warmup: {sets:[{reps}], restsSec:number[]}, timeUnknown?}] }
 */
export function sessionEvents(session) {
  /** @type {TimelineEvent[]} */
  const ev = [];
  if (session.generalWarmup) ev.push({ type: 'general_warmup', scenarioField: 'generalWarmupSec' });
  const list = session.exercises || [];
  list.forEach((/** @type {any} */ x, /** @type {number} */ i) => {
    const base = { exerciseId: x.exerciseId, sides: x.sides, repTimeSec: x.repTimeSec };
    const unk = x.timeUnknown ? { unknown: x.timeUnknown } : {};
    ev.push({ type: 'setup', exerciseId: x.exerciseId, scenarioField: 'changeSec' });
    const w = x.warmup || { sets: [], restsSec: [] };
    w.sets.forEach((/** @type {any} */ s, /** @type {number} */ k) => {
      ev.push({ type: 'warmup_set', ...base, ...unk, reps: s.reps });
      ev.push({ type: 'warmup_rest', exerciseId: x.exerciseId, fixedSec: w.restsSec[k] });
    });
    for (let k = 0; k < x.sets; k++) {
      ev.push(x.holdSec !== undefined ? { type: 'work_set', ...base, ...unk, holdSec: x.holdSec } : { type: 'work_set', ...base, ...unk, reps: x.repsForTime });
      if (k < x.sets - 1) ev.push({ type: 'rest', exerciseId: x.exerciseId, fixedSec: x.restSec });
    }
    if (i < list.length - 1) ev.push({ type: 'recovery', exerciseId: x.exerciseId, fixedSec: x.restSec });
  });
  if (session.buffer !== false) ev.push({ type: 'buffer', scenarioField: 'bufferSec' });
  return ev;
}

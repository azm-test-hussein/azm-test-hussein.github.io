// AZM Trainingsengine – P3 Progressionsengine (Master §8, M07 §4/§9, M02, M03, M08 DEL-18/19, M09 REC-29/32).
// Deterministische Entscheidung je Übungsspur. Vorschläge ändern nie die Historie und brauchen Nutzerbestätigung (PROG-09).
// Rein: keine Uhrzeit, kein Zufall. Freigabe: PROGRESSION_RELEASED = false.
import * as DEFAULT_DB from '../exercise-db.js';
import { REFERENCE_MAX_AGE_DAYS } from './policy.js';
import { EXTERNAL_CONSTANT, assessExposure, chronological, comparisonKey, daysBetween, dedupeExposures, isCalendarDate, rirFloor, trackKey, validateProtocol } from './history.js';

export const PROGRESSION_VERSION = 'progression-0.1.0-dev';
export const PROGRESSION_RELEASED = false;
export const PROGRESSION_CONFIG = Object.freeze({ maxStepPct: 5, confirmations: 2, referenceMaxAgeDays: REFERENCE_MAX_AGE_DAYS, status: 'H_DEV_DEFAULT_NOT_RELEASED', ref: 'MASTER§8;PROG-05;PROG-07' });
export const DECISIONS = Object.freeze(['BLOCK_AUTOMATIC_PROGRESSION', 'REVIEW_DATA', 'REVIEW_VARIANT', 'CALIBRATE', 'RECOVERY_REVIEW', 'REVIEW_LOAD', 'HOLD', 'EQUIPMENT_LIMIT', 'STEP_TOO_LARGE', 'PROPOSE_LOAD_INCREASE']);
const LB = 0.45359237;

/** Regel-IDs je Entscheidung (Begründung). */
const RULES = {
  BLOCK_AUTOMATIC_PROGRESSION: ['PROG-01', 'REC-10', 'REC-32', 'DEL-03'], REVIEW_DATA: ['PROG-03', 'PROG-23', 'PROG-24', 'M07§5.1'],
  REVIEW_VARIANT: ['PROG-11', 'PROG-12', 'M07§4.3'], CALIBRATE: ['PROG-04', 'LOAD-04', 'MASTER§8'], RECOVERY_REVIEW: ['DEL-17', 'DEL-18', 'REC-29'],
  REVIEW_LOAD: ['PROG-08', 'PROG-13', 'EFF-02'], HOLD: ['PROG-05', 'PROG-06', 'PROG-13'], EQUIPMENT_LIMIT: ['PROG-07', 'PROG-14'],
  STEP_TOO_LARGE: ['PROG-07', 'PROG-14'], PROPOSE_LOAD_INCREASE: ['PROG-05', 'PROG-06', 'PROG-07', 'PROG-09'],
};

/**
 * Real verfügbare Laststufen (M07 §4.2): endlich, positiv, gleiche bestätigte Einheit; sortiert, eindeutig (in Milli-Einheiten).
 * @param {any} spec { unit: 'kg'|'lb', values: number[], confirmed: true }
 * @param {string} unit Einheit des Protokolls
 */
export function normalizeLoads(spec, unit) {
  if (!spec || typeof spec !== 'object' || spec.confirmed !== true) return { ok: false, code: 'LOADS_NOT_CONFIRMED' };
  if (!['kg', 'lb'].includes(spec.unit)) return { ok: false, code: 'LOAD_UNIT_UNKNOWN' };
  if (spec.unit !== unit) return { ok: false, code: 'LOAD_UNIT_MISMATCH' };
  if (!Array.isArray(spec.values) || !spec.values.length) return { ok: false, code: 'LOADS_EMPTY' };
  if (spec.values.some((/** @type {any} */ v) => typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > 2000)) return { ok: false, code: 'LOAD_VALUE_INVALID' };
  const milli = [...new Set(spec.values.map((/** @type {number} */ v) => Math.round(v * 1000)))].sort((a, b) => a - b);
  return { ok: true, code: 'OK', milli, values: milli.map((m) => m / 1000), duplicatesRemoved: spec.values.length - milli.length };
}
/** lb → kg nur bei bestätigter Einheit (M07 §4.2). @param {number} lb */
export const lbToKg = (lb) => lb * LB;

/**
 * Nächste Stufe mit Ganzzahlvergleich 100·(next−cur) ≤ cap·cur (Milli-Einheiten, keine Gleitkommarundung).
 * @param {number} current @param {number[]} milli sortierte Stufen @param {number} capPct
 */
export function nextLoadStep(current, milli, capPct) {
  const c = Math.round(current * 1000);
  if (!(c > 0)) return { code: 'LOAD_NOT_POSITIVE' };
  if (!milli.includes(c)) return { code: 'CURRENT_LOAD_NOT_AVAILABLE' };
  const n = milli.find((m) => m > c);
  if (n === undefined) return { code: 'EQUIPMENT_LIMIT' };
  if (!Number.isSafeInteger(100 * n) || !Number.isSafeInteger(capPct * c)) return { code: 'OVERFLOW' };
  if (100 * (n - c) > capPct * c) return { code: 'STEP_TOO_LARGE', candidate: n / 1000, deltaPct: (100 * (n - c)) / c };
  return { code: 'OK', next: n / 1000, deltaPct: (100 * (n - c)) / c };
}
/** Größte verfügbare niedrigere Stufe (Reduktion nur als Option nach Review). @param {number} current @param {number[]} milli */
export function lowerLoadStep(current, milli) {
  const c = Math.round(current * 1000);
  const lower = milli.filter((m) => m < c);
  return lower.length ? { code: 'OK', lower: lower[lower.length - 1] / 1000 } : { code: 'NO_LOWER_STEP' };
}

/** @param {string} decision @param {any} extra */
/** Nutzerlesbare Begründung je Entscheidung (Deutsch, keine Diagnose, keine Physiologie). */
export const DECISION_TEXT = Object.freeze({
  BLOCK_AUTOMATIC_PROGRESSION: 'Keine automatische Laständerung: Die Sicherheitslage ist nicht geklärt oder es wurden Schmerzen gemeldet.',
  REVIEW_DATA: 'Keine Laständerung: Die Trainingsdaten sind unvollständig, unklar oder widersprüchlich und müssen ergänzt werden.',
  REVIEW_VARIANT: 'Keine Laststeigerung über Gewicht möglich: Eine schwierigere Variante oder mehr Wiederholungen müssen gemeinsam geprüft werden.',
  CALIBRATE: 'Keine Lastvorgabe: Es gibt keine geeignete, aktuelle Vergleichseinheit. Die Arbeitslast wird neu ermittelt.',
  RECOVERY_REVIEW: 'Keine Steigerung: Entlastungs-, Wiedereinstiegs- oder Pausenphase bzw. fehlende Bereitschaft.',
  REVIEW_LOAD: 'Last überprüfen: Leistung, Reserve oder Technik lagen unter dem Ziel. Eine niedrigere Last ist nur nach Bestätigung möglich.',
  HOLD: 'Last beibehalten: Die Voraussetzungen für eine Steigerung sind noch nicht erfüllt.',
  EQUIPMENT_LIMIT: 'Last beibehalten: Es ist keine höhere Gewichtsstufe verfügbar.',
  STEP_TOO_LARGE: 'Last beibehalten: Die nächste verfügbare Gewichtsstufe wäre ein zu großer Sprung (über 5 %).',
  PROPOSE_LOAD_INCREASE: 'Vorschlag: nächste verfügbare Gewichtsstufe. Wird erst nach deiner Bestätigung übernommen.',
});
/** Begründungen je Code (Präfix-Codes über Präfix). */
export const CODE_TEXT = Object.freeze({
  PAIN_REPORTED: 'Schmerz gemeldet.', PAIN_REPORTED_IN_HISTORY: 'Schmerz in den letzten 28 Tagen gemeldet.', PAIN_STATUS_UNKNOWN: 'Schmerzangabe fehlt oder ist unklar.',
  PAIN_OR_WARNING_ACTIVE: 'Aktive Warnung oder Schmerzangabe im Profil.', PAIN_OR_WARNING_UNKNOWN: 'Warn-/Schmerzstatus unbekannt.', SAFETY_NOT_RELEASED: 'Training ist nicht freigegeben.',
  SAFETY_PROFILE_UNCONFIRMED: 'Sicherheitsprofil nicht bestätigt.', EXERCISE_EXCLUDED: 'Übung ist ausgeschlossen.', EXCLUSION_STATUS_UNKNOWN: 'Ausschlussstatus unbekannt.',
  TECHNIQUE_NOT_OK: 'Technik nicht sauber.', TECHNIQUE_UNCONFIRMED: 'Technik nicht bestätigt.', FAILURE_REPORTED: 'Muskelversagen gemeldet.', FAILURE_STATUS_UNKNOWN: 'Angabe zum Muskelversagen fehlt.', EXPOSURE_ABORTED: 'Einheit abgebrochen.',
  SETS_INCOMPLETE: 'Nicht alle geplanten Arbeitssätze erfasst.', LOAD_NOT_CONSTANT: 'Last innerhalb der Arbeitssätze nicht konstant.', RIR_MISSING: 'Reserve (RIR) fehlt.',
  RIR_CONTRADICTORY: 'Reserveangabe widersprüchlich.', RIR_CONFIDENCE_LOW: 'Reserveangabe unsicher.', RIR_CONFIDENCE_UNKNOWN: 'Sicherheit der Reserveangabe fehlt.',
  TARGET_RESERVE_MISSING: 'Zielreserve im Plan fehlt.', REST_MISSING: 'Pause fehlt.', REST_NOT_COMPARABLE: 'Pause weicht mehr als 15 % ab.', SET_INVALID: 'Satzdaten ungültig.',
  BELOW_REP_MIN: 'Untere Wiederholungsgrenze nicht erreicht.', TOP_NOT_REACHED: 'Obere Wiederholungsgrenze noch nicht in allen Sätzen erreicht.', RESERVE_BELOW_TARGET: 'Reserve unter Ziel.',
  NOT_COMPARABLE_PROTOCOL: 'Plan/Protokoll geändert.', PROTOCOL_CHANGED: 'Plan/Protokoll geändert.', INTERRUPTION_DETECTED: 'Trainingsunterbrechung über 28 Tage.',
  NO_REFERENCE: 'Keine Vergleichseinheit.', SYNC_CONFLICT: 'Widersprüchliche Datensätze (Synchronisierung).', EXPOSURE_DATE_INVALID_OR_FUTURE: 'Datum ungültig oder in der Zukunft.',
  TWO_QUALIFIED_EXPOSURES: 'Zwei vergleichbare Einheiten an verschiedenen Tagen mit voller Wiederholungszahl und Zielreserve.', SMALLEST_AVAILABLE_STEP: 'Kleinste verfügbare Steigerung gewählt.',
  SAME_LOCAL_DAY: 'Beide Einheiten am selben Tag.', NOT_A_PLATEAU: 'Kein Plateau, sondern Grenze der Gewichtsstufen.', STEP_TOO_LARGE: 'Nächste Stufe über 5 %.', EQUIPMENT_LIMIT: 'Keine höhere Stufe vorhanden.', REFERENCE_TOO_OLD: 'Letzte Vergleichseinheit älter als 28 Tage.', SERIES_NOT_QUALIFIED: 'Noch keine zwei geeigneten Einheiten in Folge.', SERIES_INTERRUPTED: 'Vergleichsserie unterbrochen.', MAINTENANCE_INTENT: 'Erhaltungsziel gewählt.',
  LOADS_NOT_CONFIRMED: 'Verfügbare Gewichtsstufen nicht bestätigt.', LOAD_UNIT_MISMATCH: 'Einheit der Gewichtsstufen passt nicht.', LOAD_VALUE_INVALID: 'Gewichtsstufe ungültig.',
  CURRENT_LOAD_NOT_AVAILABLE: 'Aktuelle Last nicht in den Gewichtsstufen.', USER_NOT_READY: 'Nicht bereit gemeldet.', EXERCISE_NOT_VERIFIED: 'Übung nicht fachlich geprüft.', EXERCISE_UNKNOWN: 'Übung unbekannt.',
});
const CODE_PREFIX_TEXT = Object.freeze({ PREVIOUS_: 'Vorherige Einheit nicht geeignet.', NOT_REGULAR_: 'Keine reguläre Einheit.', PROGRAM_PHASE_: 'Programmphase lässt keine Steigerung zu.', LAST_EXPOSURE_: 'Letzte Einheit war Entlastung/Wiedereinstieg.' });
/** @param {string} decision @param {string[]} codes */
export function explain(decision, codes) {
  /** @type {string[]} */
  const lines = [DECISION_TEXT[/** @type {keyof typeof DECISION_TEXT} */ (decision)] || decision];
  for (const c of codes || []) {
    const t = CODE_TEXT[/** @type {keyof typeof CODE_TEXT} */ (c)] || Object.entries(CODE_PREFIX_TEXT).find(([k]) => c.startsWith(k))?.[1];
    if (t && !lines.includes(t)) lines.push(t);
  }
  return lines;
}
/** @param {string} decision @param {any} extra */
const out = (decision, extra) => ({ decision, version: PROGRESSION_VERSION, released: PROGRESSION_RELEASED, ruleRefs: RULES[/** @type {keyof typeof RULES} */ (decision)], requiresUserConfirmation: decision === 'PROPOSE_LOAD_INCREASE' || decision === 'REVIEW_LOAD', ...extra, explanation: explain(decision, (extra && extra.codes) || []) });

/**
 * Progressionsentscheidung für eine Übungsspur (M07 §9, Reihenfolge verbindlich).
 * ctx = {
 *   safety: { released: boolean, painOrWarning: boolean, excluded: boolean, profileConfirmed: boolean },
 *   protocol,                         // geplantes Protokoll inkl. rirMin
 *   exposures: [],                    // Rohlogs (werden nicht verändert)
 *   availableLoads: { unit, values, confirmed },
 *   asOf: 'JJJJ-MM-TT', programPhase: 'regular'|'deload'|'paused'|'reentry', readiness: 'ok'|'not_ready'|'unknown'|undefined,
 *   maintenanceIntent?: boolean, planVersion?: string
 * }
 * @param {any} ctx @param {any} [db]
 */
export function recommendProgression(ctx, db = DEFAULT_DB) {
  const c = ctx && typeof ctx === 'object' ? ctx : {};
  const s = c.safety || {};
  const p = c.protocol;
  /** @type {string[]} */ const codes = [];
  // 1) Sicherheit zuerst (PROG-01). Ungeklärte Sicherheitslage = keine Automatik.
  if (s.released !== true) codes.push('SAFETY_NOT_RELEASED');
  if (s.profileConfirmed !== true) codes.push('SAFETY_PROFILE_UNCONFIRMED');
  if (s.painOrWarning !== false) codes.push(s.painOrWarning === true ? 'PAIN_OR_WARNING_ACTIVE' : 'PAIN_OR_WARNING_UNKNOWN');
  if (s.excluded !== false) codes.push(s.excluded === true ? 'EXERCISE_EXCLUDED' : 'EXCLUSION_STATUS_UNKNOWN');
  if (codes.length) return out('BLOCK_AUTOMATIC_PROGRESSION', { codes });
  // 2) Konfiguration, Identität, Datum, Sync.
  const pErr = validateProtocol(p);
  if (pErr.length) return out('REVIEW_DATA', { codes: ['PROTOCOL_INVALID'], fields: pErr });
  if (!(Number.isInteger(p.rirMin) && p.rirMin >= 1 && p.rirMin <= p.targetRir)) return out('REVIEW_DATA', { codes: ['TARGET_RESERVE_MISSING'] });
  if (!isCalendarDate(c.asOf)) return out('REVIEW_DATA', { codes: ['AS_OF_INVALID'] });
  const ex = db.byId(p.exerciseId);
  if (!ex) return out('REVIEW_DATA', { codes: ['EXERCISE_UNKNOWN'] });
  if (ex.load.semantics !== p.loadSemantics || ex.movement.sideMode !== p.sideContext) return out('REVIEW_DATA', { codes: ['PROTOCOL_CATALOG_MISMATCH'] });
  const d = dedupeExposures(c.exposures);
  const track = trackKey(p);
  const all = d.exposures.filter((x) => trackKey(x && x.protocol) === track);
  if (d.conflicts.some((id) => all.some((x) => x.exposureId === id))) return out('REVIEW_DATA', { codes: ['SYNC_CONFLICT'], conflicts: d.conflicts });
  const badDate = all.filter((x) => !isCalendarDate(x.performedOn) || daysBetween(x.performedOn, c.asOf) < 0);
  if (badDate.length) return out('REVIEW_DATA', { codes: ['EXPOSURE_DATE_INVALID_OR_FUTURE'], exposureIds: badDate.map((x) => x.exposureId) });
  const onTrack = chronological(all);
  // Schmerzmeldung in einer Exposition der Spur innerhalb des Referenzfensters: Sperre (kein Ablauf durch Zeit allein).
  const recentPain = onTrack.filter((x) => daysBetween(x.performedOn, c.asOf) <= REFERENCE_MAX_AGE_DAYS && (x.sets || []).some((/** @type {any} */ st) => st && st.pain === 'present'));
  if (recentPain.length) return out('BLOCK_AUTOMATIC_PROGRESSION', { codes: ['PAIN_REPORTED_IN_HISTORY'], exposureIds: recentPain.map((x) => x.exposureId) });
  // 3) Variante/Katalog freigegeben?
  if (!db.recommendable(ex)) return out('REVIEW_VARIANT', { codes: ['EXERCISE_NOT_VERIFIED'] });
  // 4) Referenz vorhanden und aktuell?
  if (!onTrack.length) return out('CALIBRATE', { codes: ['NO_REFERENCE'], load: null, calibration: calibrationTask(p) });
  const last = onTrack[onTrack.length - 1];
  const age = daysBetween(last.performedOn, c.asOf);
  if (age > REFERENCE_MAX_AGE_DAYS) return out('CALIBRATE', { codes: ['REFERENCE_TOO_OLD', 'INTERRUPTION_DETECTED'], ageDays: age, load: null, calibration: calibrationTask(p), reentry: { option: 'REENTRY_REVIEW', ruleRefs: ['DEL-18', 'REC-29'], note: 'Wiedereinstieg nur mit Bestätigung und neuer Kalibrierung' } });
  // 5) Erholungs-/Programmzustand (M08/M09).
  if (c.programPhase && c.programPhase !== 'regular') return out('RECOVERY_REVIEW', { codes: ['PROGRAM_PHASE_' + String(c.programPhase).toUpperCase()] });
  if (c.readiness === 'not_ready') return out('RECOVERY_REVIEW', { codes: ['USER_NOT_READY'] });
  if (last.kind === 'deload' || last.kind === 'reentry') return out('RECOVERY_REVIEW', { codes: ['LAST_EXPOSURE_' + last.kind.toUpperCase(), 'NO_AUTOMATIC_RETURN_TO_PRIOR_LOAD'], exposureIds: [last.exposureId] });
  // 6–8) Neueste Exposition bewerten (nie still übergehen).
  const a = assessExposure(last, p, c.asOf);
  const base = { exposureIds: [last.exposureId], assessment: a };
  // Unbekannter Schmerzstatus hat Vorrang (nie als „schmerzfrei“ deuten, T13); alle Befunde bleiben in codes sichtbar.
  if (a.safety.includes('PAIN_STATUS_UNKNOWN')) return out('REVIEW_DATA', { codes: a.codes, ...base });
  if (a.safety.includes('TECHNIQUE_NOT_OK') || a.safety.includes('FAILURE_REPORTED')) return out('REVIEW_LOAD', { codes: a.codes, ...base, ...lowerOption(c, p, a) });
  if (a.safety.includes('TECHNIQUE_UNCONFIRMED')) return out('REVIEW_DATA', { codes: a.codes, ...base });
  if (a.safety.includes('EXPOSURE_ABORTED') || last.kind === 'adjusted' || last.kind === 'calibration') return out('HOLD', { codes: ['SERIES_INTERRUPTED', ...a.codes], ...base, load: a.load });
  if (a.data.includes('NOT_COMPARABLE_PROTOCOL')) return out('CALIBRATE', { codes: ['PROTOCOL_CHANGED', ...a.codes], ...base, load: null, calibration: calibrationTask(p) });
  if (a.data.length) return out('REVIEW_DATA', { codes: a.codes, ...base });
  if (a.class === 'underperformance') return out('REVIEW_LOAD', { codes: a.codes, ...base, load: a.load, ...lowerOption(c, p, a) });
  // 9) Erhaltungsziel.
  if (c.maintenanceIntent === true) return out('HOLD', { codes: ['MAINTENANCE_INTENT'], ...base, load: a.load });
  // 10) Nicht-externe Lasttypen: Wiederholungen bzw. Variante, nie kg-Prozent (PROG-11/12).
  if (!EXTERNAL_CONSTANT.includes(p.loadSemantics)) {
    if (a.class === 'top') return out('REVIEW_VARIANT', { codes: ['TOP_OF_RANGE_NON_EXTERNAL_LOAD'], ...base, harderVariants: db.edgesFrom(p.exerciseId, 'progression', 'preference').map((/** @type {any} */ e) => e.to) });
    return out('HOLD', { codes: ['NON_EXTERNAL_LOAD_REPS_WITHIN_RANGE'], ...base, repOption: repOption(last, p) });
  }
  // 11) Zwei unmittelbar aufeinanderfolgende qualifizierte Expositionen an verschiedenen Tagen auf gleicher Last.
  if (a.class !== 'top') return out('HOLD', { codes: ['TOP_NOT_REACHED'], ...base, load: a.load, repOption: repOption(last, p) });
  const prev = onTrack[onTrack.length - 2];
  if (!prev) return out('HOLD', { codes: ['NEED_SECOND_CONFIRMATION'], ...base, load: a.load });
  const b = assessExposure(prev, p, c.asOf);
  const pair = { exposureIds: [prev.exposureId, last.exposureId], assessment: a, previousAssessment: b };
  if (prev.kind !== 'regular' || b.class !== 'top') return out('HOLD', { codes: ['SERIES_NOT_QUALIFIED', ...b.codes.map((x) => 'PREVIOUS_' + x)], ...pair, load: a.load });
  if (prev.performedOn === last.performedOn) return out('HOLD', { codes: ['SAME_LOCAL_DAY'], ...pair, load: a.load });
  if (Math.round(/** @type {number} */ (b.load) * 1000) !== Math.round(/** @type {number} */ (a.load) * 1000)) return out('HOLD', { codes: ['LOAD_CHANGED_SERIES_RESET'], ...pair, load: a.load });
  // 12) Reale nächste Stufe.
  const L = normalizeLoads(c.availableLoads, p.unit);
  if (!L.ok) return out('REVIEW_DATA', { codes: [L.code], ...pair });
  const st = nextLoadStep(/** @type {number} */ (a.load), /** @type {number[]} */ (L.milli), PROGRESSION_CONFIG.maxStepPct);
  if (st.code === 'EQUIPMENT_LIMIT') return out('EQUIPMENT_LIMIT', { codes: ['EQUIPMENT_LIMIT', 'NOT_A_PLATEAU'], ...pair, load: a.load });
  if (st.code === 'STEP_TOO_LARGE') return out('STEP_TOO_LARGE', { codes: ['STEP_TOO_LARGE', 'NOT_A_PLATEAU'], ...pair, load: a.load, candidate: st.candidate, deltaPct: st.deltaPct });
  if (st.code !== 'OK') return out('REVIEW_DATA', { codes: [st.code], ...pair });
  const key = comparisonKey(p);
  return out('PROPOSE_LOAD_INCREASE', {
    codes: ['TWO_QUALIFIED_EXPOSURES', 'SMALLEST_AVAILABLE_STEP'], ...pair,
    proposal: { currentLoad: a.load, nextLoad: st.next, unit: p.unit, deltaPct: st.deltaPct, idempotencyKey: `${key}|${prev.exposureId},${last.exposureId}|${c.planVersion || 'plan-unset'}|${PROGRESSION_VERSION}`, appliesTo: 'next_planned_session', historyUnchanged: true },
  });
}

/** Wiederholungsoption innerhalb der Spanne, nur wenn Reserve über der Untergrenze liegt (M07 §4.1, PROG-13). @param {any} x @param {any} p */
function repOption(x, p) {
  const work = (x.sets || []).filter((/** @type {any} */ s) => s.kind !== 'warmup');
  const sets = work.map((/** @type {any} */ s) => {
    const r = rirFloor(s);
    const canTry = typeof s.reps === 'number' && s.reps < p.repMax && r !== null && r > p.rirMin;
    return { previousReps: s.reps, targetReps: canTry ? s.reps + 1 : s.reps, reason: canTry ? 'ONE_MORE_REP_IF_RESERVE_HOLDS' : 'KEEP_REPS' };
  });
  return { option: 'REPS_WITHIN_RANGE', sets, forced: false, ruleRefs: ['PROG-13', 'EFF-02'] };
}
/** Reduktionsoption nach Review (M07 §4.2): kleinste verfügbare niedrigere Stufe, sonst Kalibrierung. @param {any} c @param {any} p @param {any} a */
function lowerOption(c, p, a) {
  if (!EXTERNAL_CONSTANT.includes(p.loadSemantics) || !(a.load > 0)) return { lowerLoadOption: null };
  const L = normalizeLoads(c.availableLoads, p.unit);
  if (!L.ok) return { lowerLoadOption: { option: 'CALIBRATE', code: L.code } };
  const lo = lowerLoadStep(a.load, /** @type {number[]} */ (L.milli));
  return { lowerLoadOption: lo.code === 'OK' ? { option: 'PROPOSE_LOAD_DECREASE_AFTER_REVIEW', load: lo.lower, requiresUserConfirmation: true, diagnosis: false } : { option: 'CALIBRATE', code: lo.code } };
}
/** Kalibrierungsaufgabe ohne kg (Master §3.3, M07 §5.1). @param {any} p */
export const calibrationTask = (p) => ({ type: 'calibration', exerciseId: p.exerciseId, startLoad: null, instruction: 'kontrollierbare Last selbst wählen, Satz bei Ziel-RIR oder Technikgrenze beenden', targetRir: p.targetRir, repRange: [p.repMin, p.repMax], maxTest: false, ruleRefs: ['LOAD-04', 'PROG-04', 'WUP'] });

/**
 * Übernahme eines Vorschlags (PROG-09, T52–T55): erneute Validierung gegen aktuelle Daten.
 * Ändert nie die Historie; liefert nur die nächste geplante Last. Wiederholte Anfrage → identisches Ergebnis.
 * @param {any} proposal Ergebnis von recommendProgression @param {any} currentCtx @param {'accept'|'reject'} choice @param {any} [db]
 */
export function applyProposal(proposal, currentCtx, choice, db = DEFAULT_DB) {
  if (!proposal || proposal.decision !== 'PROPOSE_LOAD_INCREASE' || !proposal.proposal) return { applied: false, code: 'NO_PROPOSAL' };
  if (choice === 'reject') return { applied: false, code: 'REJECTED_BY_USER', nextPlannedLoad: proposal.proposal.currentLoad, historyUnchanged: true };
  if (choice !== 'accept') return { applied: false, code: 'CHOICE_INVALID' };
  const now = recommendProgression(currentCtx, db);
  if (now.decision !== 'PROPOSE_LOAD_INCREASE') return { applied: false, code: 'PROPOSAL_STALE', currentDecision: now.decision, currentCodes: now.codes };
  if (now.proposal.idempotencyKey !== proposal.proposal.idempotencyKey || now.proposal.nextLoad !== proposal.proposal.nextLoad) return { applied: false, code: 'PROPOSAL_STALE', currentDecision: now.decision };
  return { applied: true, code: 'ACCEPTED', nextPlannedLoad: proposal.proposal.nextLoad, unit: proposal.proposal.unit, idempotencyKey: proposal.proposal.idempotencyKey, historyUnchanged: true };
}

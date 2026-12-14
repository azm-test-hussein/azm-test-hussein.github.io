// P6-Vorschau: SYNTHETISCHE Beispieldaten (erfunden, keine echten Nutzerdaten, keine Fachprüfung, keine Freigabe).
// Formen wie in scripts/p3-example-histories.mjs und scripts/p4p5-examples.mjs. Wird nur bei aktivem Vorschau-Flag geladen.

/** Fester Bezugstag der Vorschau (alle Daten sind synthetisch und relativ dazu). */
export const ASOF = '2026-12-13';
export const SAFE = Object.freeze({ released: true, profileConfirmed: true, painOrWarning: false, excluded: false });
/** Offene Schmerzmeldung (synthetisch) zum Zeigen der Sperrgründe. */
export const OPEN_REPORT = Object.freeze([{ reportId: 'sim-report-1', kind: 'pain', status: 'open' }]);

export const REQ = Object.freeze({
  accountRef: 'sim', goal: 'hypertrophy', experience: 'intermediate', daysPerWeek: 3, sessionMinutes: 60, trainingDays: [0, 2, 4],
  equipment: { location: 'gym', home: [] }, exclusions: { exerciseIds: [], familyIds: [], unresolved: [] }, safety: { decisionRef: 'sim', released: true },
});

// ── Historie & Progression (P3) ──
const BENCH = { exerciseId: 'sim.bench_press_barbell', variantVersion: 1, equipmentInstance: 'studio-stange-1', loadSemantics: 'total_external', unit: 'kg', sideContext: 'bilateral',
  protocolVersion: 'proto-1', sets: 3, targetKind: 'reps', repMin: 8, repMax: 12, targetRir: 2, rirMin: 2, restSec: 120, orderSlot: 'hpush' };
const ROW = { ...BENCH, exerciseId: 'sim.cable_row_seated', equipmentInstance: 'kabelzug-1', loadSemantics: 'machine_displayed', orderSlot: 'hpull' };

/** @param {any} proto @param {string} prefix */
function exposures(proto, prefix) {
  let n = 0;
  return (/** @type {string} */ date, /** @type {number[]} */ reps, /** @type {number} */ load, /** @type {any} */ so = {}) => ({
    exposureId: `${prefix}-${++n}`, performedOn: date, kind: 'regular', status: 'completed', revision: 1, protocol: proto,
    sets: reps.map((r, i) => ({ kind: 'work', reps: r, load, rir: 2, rirConfidence: 'medium', technique: 'confirmed', pain: 'none_confirmed', restSec: i === 0 ? null : proto.restSec, failure: false, ...(typeof so === 'function' ? so(i) : so) })),
  });
}
const b = exposures(BENCH, 'sim-bp');
const r = exposures(ROW, 'sim-row');

/** Zwei synthetische Verläufe: Bankdrücken (Steigerung möglich) und Kabelrudern (Schmerz gemeldet → gesperrt). */
export function historyCases() {
  const ctx = (/** @type {any} */ proto, /** @type {any[]} */ ex, /** @type {number[]} */ values) => ({ safety: SAFE, protocol: proto, exposures: ex, availableLoads: { unit: 'kg', values, confirmed: true }, asOf: ASOF, programPhase: 'regular', planVersion: 'plan-1' });
  return [
    { key: 'bench', name: 'Langhantel-Bankdrücken', proto: BENCH,
      ctx: ctx(BENCH, [b('2026-12-01', [10, 9, 8], 60), b('2026-12-04', [11, 10, 9], 60, { rir: 3 }), b('2026-12-08', [12, 12, 12], 60), b('2026-12-11', [12, 12, 12], 60)], [50, 52.5, 55, 57.5, 60, 62.5, 65, 67.5, 70]) },
    { key: 'row', name: 'Kabelrudern sitzend', proto: ROW,
      ctx: ctx(ROW, [r('2026-12-08', [12, 12, 12], 45), r('2026-12-11', [12, 12, 12], 45, (/** @type {number} */ i) => (i === 2 ? { pain: 'present' } : {}))], [40, 42.5, 45, 47.5, 50]) },
  ];
}

// ── Check-in (P4) ──
export const CHECKIN_SESSION = Object.freeze({ sessionId: 'sim-s1', plannedStart: '2026-12-13T17:00:00Z' });
export const CHECKIN_AT = '2026-12-13T09:00:00Z';

// ── Anpassungen (P4) ──
const sess = (/** @type {string} */ id, /** @type {string} */ d) => ({ sessionId: id, domain: 'strength', localDate: d, startedAt: d + 'T17:00:00Z', endedAt: d + 'T18:00:00Z', mode: 'regular', status: 'completed', performanceSignal: 'comparable_performance_drop', painOrSafetyEvent: false });
const post = (/** @type {string} */ id, /** @type {string} */ d) => ({ checkinId: 'p-' + id, sessionId: id, phase: 'post', recordedAt: d + 'T20:00:00Z', recoveryConcern: 'unusual_fatigue', affectsTraining: true, alternativeExplanation: 'none_reported', scope: 'general' });
export const DELOAD_SESSIONS = [sess('sim-a', '2026-12-05'), sess('sim-b', '2026-12-10')];
export const DELOAD_CHECKINS = [post('sim-a', '2026-12-05'), post('sim-b', '2026-12-10')];
export const LAST_TRAINING = '2026-10-20';

// ── Cardio (P5) ──
const slot = (/** @type {string} */ id, /** @type {number} */ weekday, o = {}) => ({ slotId: id, weekday, localStart: '18:00', budgetMinutes: 60, budgetKind: 'flexible', allowedBlocks: ['strength'], confirmed: true, ...o });
export const CARDIO = Object.freeze({
  preference: 'mixed', priority: 'strength', intent: 'moderate', mainMinutes: 20, baselineSource: 'user_reported', preferredModalityIds: ['sim.stationary_bike'],
  slots: [slot('mo', 0, { budgetMinutes: 90, allowedBlocks: ['strength', 'cardio'] }), slot('mi', 2), slot('fr', 4), slot('sa', 5, { localStart: '10:00', budgetMinutes: 45, budgetKind: 'hard', allowedBlocks: ['cardio'] })],
});
export const CARDIO_BLOCK = Object.freeze({ blockId: 'cardio_mo', slotId: 'mo', protocolId: 'sim.stationary_bike|moderate|continuous', method: 'continuous', phase: 'regular',
  segments: [{ id: 's1', kind: 'warmup', durationSec: 180, intensity: 'easy', active: true }, { id: 's2', kind: 'work', durationSec: 1200, intensity: 'moderate', active: true }, { id: 's3', kind: 'cooldown', durationSec: 180, intensity: 'easy', active: true }], setupSec: 60, bufferSec: 0 });
/** @param {string} id @param {string} d @param {any} [o] */
export const cardioLog = (id, d, o = {}) => ({ logId: id, blockId: 'cardio_mo', protocolId: CARDIO_BLOCK.protocolId, modalityId: 'sim.stationary_bike', planRevision: 'plan-1', slotId: 'mo', localDate: d,
  startedAt: d + 'T07:00:00Z', endedAt: d + 'T07:30:00Z', status: 'completed', phase: 'regular', confirmed: true,
  actualSegments: [{ plannedId: 's1', durationSec: 180, intensity: 'easy', active: true }, { plannedId: 's2', durationSec: 1200, intensity: 'moderate', active: true }, { plannedId: 's3', durationSec: 180, intensity: 'easy', active: true }],
  mainEffort: { scaleId: 'aerobic_effort_0_10', value: 5 }, talkTest: 'talk_not_sing', symptomStatus: 'explicit_none', tolerance: 'as_planned', disruptiveFatigue: false, ...o });
export const CARDIO_LOGS = [cardioLog('sim-l1', '2026-12-07'), cardioLog('sim-l2', '2026-12-10')];
export const CARDIO_LOGS_HELD = [cardioLog('sim-l1', '2026-12-07'), cardioLog('sim-l3', '2026-12-10', { talkTest: 'few_words' })];

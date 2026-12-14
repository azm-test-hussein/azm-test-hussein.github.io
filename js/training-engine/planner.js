// AZM Trainingsengine (P2) – deterministischer Wochen- und Einheitenplaner.
// Öffentliche Einstiege planWeek/planSession bleiben gesperrt, solange ENGINE_RELEASED = false.
// buildWeekPlan ist der interne Algorithmus (Entwicklung/Tests); jedes Ergebnis ist releasable:false.
// Rein: kein DOM, kein Netz, kein Zufall, keine Uhrzeit (asOf kommt von außen).
import * as DEFAULT_DB from '../exercise-db.js';
import { CODES, ENGINE_RELEASED, ENGINE_VERSION, haveOf, validateEngineRequest } from './contracts.js';
import { COMPOUND_PATTERNS, GOALS_WITH_POLICY, POLICY_STATUS, POLICY_VERSION, SEARCH, SETS_BY_ROLE, VOLUME, WARMUP, prescriptionRow, targetRir } from './policy.js';
import { computeTimeline, displayMinutes, evaluateBudget, sessionEvents } from './timeline.js';
import { comparisonKey, findReference } from './history.js';

const EXTERNAL = ['total_external', 'per_hand', 'machine_displayed', 'bodyweight_plus_external'];
const RANK = { low: 0, moderate: 1, high: 2 };
/** Lastart-Rang für Haupt-/Nebenslots: externe Konstantlast zuerst, weil nur sie im Double-Progression-Protokoll unterstützt ist (Master §8). */
const LOAD_RANK = { total_external: 0, per_hand: 0, machine_displayed: 0, bodyweight_plus_external: 1, bodyweight: 1, assistance: 2, band_level: 3, not_applicable: 4 };
const MAJOR_GROUPS = ['chest', 'back', 'shoulders', 'quads', 'hams', 'glutes', 'biceps', 'triceps'];

/** @param {string} id @param {string[]} patterns @param {'main'|'secondary'|'accessory'} role */
const S = (id, patterns, role) => ({ id, patterns, role });
/** Einheitentypen: Slots nach Priorität. Hauptslots nur Mehrgelenkmuster (ORD: Mehrgelenk vor Isolation). */
export const SESSION_TYPES = Object.freeze({
  full_a: [S('knee', ['knee_dominant'], 'main'), S('hpush', ['horizontal_push', 'vertical_push'], 'main'), S('hpull', ['horizontal_pull', 'vertical_pull'], 'main'),
    S('hinge', ['hip_hinge', 'hip_extension'], 'secondary'), S('vpush', ['vertical_push'], 'secondary'),
    S('curl', ['elbow_flexion'], 'accessory'), S('triceps', ['elbow_extension'], 'accessory'), S('core', ['trunk_flexion', 'anti_rotation', 'anti_extension'], 'accessory')],
  full_b: [S('hinge', ['hip_hinge', 'knee_dominant'], 'main'), S('vpull', ['vertical_pull', 'horizontal_pull'], 'main'), S('hpush', ['horizontal_push', 'vertical_push'], 'main'),
    S('knee', ['knee_dominant'], 'secondary'), S('hpull', ['horizontal_pull'], 'secondary'),
    S('lateral', ['shoulder_abduction'], 'accessory'), S('legcurl', ['knee_flexion'], 'accessory'), S('calves', ['ankle_plantarflexion'], 'accessory')],
  full_c: [S('knee', ['knee_dominant'], 'main'), S('vpush', ['vertical_push', 'horizontal_push'], 'main'), S('vpull', ['vertical_pull', 'horizontal_pull'], 'main'),
    S('hipext', ['hip_extension', 'hip_hinge'], 'secondary'), S('hpush', ['horizontal_push'], 'secondary'),
    S('reardelt', ['shoulder_horizontal_abduction'], 'accessory'), S('curl', ['elbow_flexion'], 'accessory'), S('core', ['trunk_flexion', 'anti_rotation', 'anti_extension'], 'accessory')],
  upper_a: [S('hpush', ['horizontal_push'], 'main'), S('hpull', ['horizontal_pull', 'vertical_pull'], 'main'),
    S('vpush', ['vertical_push'], 'secondary'), S('vpull', ['vertical_pull', 'horizontal_pull'], 'secondary'),
    S('lateral', ['shoulder_abduction'], 'accessory'), S('curl', ['elbow_flexion'], 'accessory'), S('triceps', ['elbow_extension'], 'accessory')],
  upper_b: [S('vpull', ['vertical_pull', 'horizontal_pull'], 'main'), S('hpush', ['horizontal_push', 'vertical_push'], 'main'),
    S('hpull', ['horizontal_pull'], 'secondary'), S('vpush', ['vertical_push'], 'secondary'),
    S('reardelt', ['shoulder_horizontal_abduction'], 'accessory'), S('triceps', ['elbow_extension'], 'accessory'), S('curl', ['elbow_flexion'], 'accessory')],
  lower_a: [S('knee', ['knee_dominant'], 'main'), S('hinge', ['hip_hinge', 'hip_extension'], 'main'),
    S('legcurl', ['knee_flexion'], 'secondary'),
    S('legext', ['knee_extension'], 'accessory'), S('calves', ['ankle_plantarflexion'], 'accessory'), S('core', ['trunk_flexion', 'anti_rotation', 'anti_extension'], 'accessory')],
  lower_b: [S('hinge', ['hip_hinge', 'knee_dominant'], 'main'), S('knee', ['knee_dominant'], 'main'),
    S('hipext', ['hip_extension'], 'secondary'),
    S('legcurl', ['knee_flexion'], 'accessory'), S('calves', ['ankle_plantarflexion'], 'accessory'), S('core', ['trunk_flexion', 'anti_rotation', 'anti_extension'], 'accessory')],
  push: [S('hpush', ['horizontal_push'], 'main'), S('vpush', ['vertical_push'], 'main'),
    S('fly', ['shoulder_horizontal_adduction'], 'secondary'),
    S('lateral', ['shoulder_abduction'], 'accessory'), S('triceps', ['elbow_extension'], 'accessory')],
  pull: [S('vpull', ['vertical_pull', 'horizontal_pull'], 'main'), S('hpull', ['horizontal_pull'], 'main'),
    S('reardelt', ['shoulder_horizontal_abduction'], 'secondary'),
    S('curl', ['elbow_flexion'], 'accessory'), S('core', ['trunk_flexion', 'anti_rotation', 'anti_extension'], 'accessory')],
  legs: [S('knee', ['knee_dominant'], 'main'), S('hinge', ['hip_hinge', 'hip_extension'], 'main'),
    S('legcurl', ['knee_flexion'], 'secondary'),
    S('legext', ['knee_extension'], 'accessory'), S('calves', ['ankle_plantarflexion'], 'accessory')],
});

/** Split-Kandidaten je Tagesanzahl, Reihenfolge = SPLIT-02-Präferenz (Kandidaten, keine starre Zuordnung). */
export const SPLIT_CANDIDATES = Object.freeze({
  1: [{ id: 'full_body', sessions: ['full_a'] }],
  2: [{ id: 'full_body', sessions: ['full_a', 'full_b'] }, { id: 'upper_lower', sessions: ['upper_a', 'lower_a'] }],
  3: [{ id: 'full_body', sessions: ['full_a', 'full_b', 'full_c'] }, { id: 'upper_lower_full', sessions: ['upper_a', 'lower_a', 'full_c'] }, { id: 'push_pull_legs', sessions: ['push', 'pull', 'legs'] }],
  4: [{ id: 'upper_lower', sessions: ['upper_a', 'lower_a', 'upper_b', 'lower_b'] }, { id: 'full_body', sessions: ['full_a', 'full_b', 'full_c', 'full_a'] }],
  5: [{ id: 'upper_lower_full', sessions: ['upper_a', 'lower_a', 'full_c', 'upper_b', 'lower_b'] }, { id: 'push_pull_legs_upper_lower', sessions: ['push', 'pull', 'legs', 'upper_a', 'lower_b'] }, { id: 'full_body', sessions: ['full_a', 'full_b', 'full_c', 'full_a', 'full_b'] }],
  6: [{ id: 'push_pull_legs', sessions: ['push', 'pull', 'legs', 'push', 'pull', 'legs'] }, { id: 'upper_lower', sessions: ['upper_a', 'lower_a', 'upper_b', 'lower_b', 'upper_a', 'lower_b'] }, { id: 'full_body', sessions: ['full_a', 'full_b', 'full_c', 'full_a', 'full_b', 'full_c'] }],
});

/** @param {any} a @param {any} b */
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
/** Lexikografischer Vergleich zweier Schlüssel-Arrays. @param {any[]} a @param {any[]} b */
const lex = (a, b) => { for (let i = 0; i < a.length; i++) { const c = cmp(a[i], b[i]); if (c) return c; } return 0; };

/**
 * Harte Filter für automatische Auswahl. Liefert Pool + gezählte Ausschlussgründe (nachvollziehbar).
 * @param {any} db @param {any} req
 */
export function exercisePool(db, req) {
  const have = haveOf(req.equipment);
  const x = req.exclusions; const disliked = (req.preferences && req.preferences.disliked) || [];
  const exp = req.experience || 'beginner';
  /** @type {Record<string, number>} */
  const dropped = {};
  const drop = (/** @type {string} */ k) => { dropped[k] = (dropped[k] || 0) + 1; return false; };
  const pool = db.exercises().filter((/** @type {any} */ ex) => {
    if (ex.category !== 'resistance') return drop('NOT_RESISTANCE_P5_LATER');
    if (ex.provenance.status === 'deprecated') return drop('DEPRECATED');
    if (!db.recommendable(ex)) return drop('NOT_VERIFIED');
    if (x.exerciseIds.includes(ex.exerciseId)) return drop('EXCLUDED_EXERCISE_ID');
    if (x.familyIds.includes(ex.familyId)) return drop('EXCLUDED_FAMILY_ID');
    if (disliked.includes(ex.exerciseId) || disliked.includes(ex.familyId)) return drop('DISLIKED');
    if (!ex.requirements.complete) return drop('REQUIREMENTS_INCOMPLETE');
    if (!db.fitsEquipment(ex, have)) return drop('EQUIPMENT_NOT_AVAILABLE');
    if (ex.movement.sideMode === 'unknown') return drop('SIDE_MODE_UNKNOWN');
    if (ex.load.semantics === 'unknown') return drop('LOAD_SEMANTICS_UNKNOWN');
    if (!ex.targetKinds.includes('reps')) return drop('TARGET_KIND_POLICY_MISSING');
    if (exp === 'beginner' && ex.difficulty.skillDemand === 'high') return drop('SKILL_DEMAND_ABOVE_EXPERIENCE');
    return true;
  }).sort((/** @type {any} */ a, /** @type {any} */ b) => cmp(a.exerciseId, b.exerciseId));
  return { pool, dropped };
}

/** @param {any} ex */
const sidesOf = (ex) => (ex.movement.sideMode === 'per_side_sequential' ? 2 : 1);
/** @param {any} db @param {any} ex */
const primaryGroups = (db, ex) => db.statsGroups(ex).main;

/**
 * Auswahlschlüssel (lexikografisch, kein Score). Unbekannte Vertrautheit → geringerer Technikanspruch zuerst (Master §7);
 * Vertrautheit nur aus bestätigter Historie.
 * @param {any} ex @param {number} patIdx @param {any} ctx @param {string} role
 */
function selectionKey(ex, patIdx, ctx, role) {
  const beginner = ctx.experience === 'beginner';
  const familiar = ctx.familiar.has(ex.exerciseId);
  return [
    patIdx, // erstes Muster des Slots bevorzugt
    familiar ? 0 : 1, // vertraute Übung (bestätigte Historie) bevorzugt
    role === 'accessory' ? 0 : /** @type {any} */ (LOAD_RANK)[ex.load.semantics] ?? 5,
    ctx.weekUse.get(ex.exerciseId) || 0, // Abwechslung über die Woche (FREQ-01)
    ctx.preferBilateral && sidesOf(ex) === 2 ? 1 : 0, // Organisation: bilateral spart Seitenwechsel (TIME-07)
    familiar ? 0 : /** @type {any} */ (RANK)[ex.difficulty.skillDemand] ?? 3,
    beginner ? /** @type {any} */ (RANK)[ex.difficulty.stabilityDemand] ?? 3 : 0,
    ex.exerciseId,
  ];
}

/** Bester Kandidat für einen Slot. @param {any} slot @param {any[]} pool @param {any} ctx @param {Set<string>} usedFamilies */
function pickForSlot(slot, pool, ctx, usedFamilies) {
  /** @type {any[]} */
  const opts = [];
  slot.patterns.forEach((/** @type {string} */ p, /** @type {number} */ i) => {
    for (const ex of pool) if (ex.movement.primaryPattern === p && !usedFamilies.has(ex.familyId)) opts.push({ ex, key: selectionKey(ex, i, ctx, slot.role) });
  });
  if (slot.role === 'main') for (let i = opts.length - 1; i >= 0; i--) if (!COMPOUND_PATTERNS.includes(opts[i].ex.movement.primaryPattern)) opts.splice(i, 1);
  opts.sort((a, b) => lex(a.key, b.key));
  return opts.length ? { ex: opts[0].ex, patternUsed: opts[0].ex.movement.primaryPattern, alternatives: opts.slice(1, 4).map((o) => o.ex.exerciseId) } : null;
}

/** Abrunden auf reale Stufe (Master §7): größte positive Last ≤ Ziel und < Arbeitslast. @param {number} raw @param {number} step @param {number} work */
const roundDown = (raw, step, work) => { const v = Math.floor(raw / step + 1e-9) * step; const r = Math.round(v * 1000) / 1000; return r > 0 && r < work ? r : null; };

/**
 * Last, Warm-up und Zeitfelder einer Übung.
 * @param {any} ex @param {any} rx @param {any} req @param {any[]} earlierPrimary
 */
function loadAndWarmup(ex, rx, req, earlierPrimary) {
  const sem = ex.load.semantics; const compound = rx.compound;
  /** @type {any} */
  let load; /** @type {any} */ let warm; const reasons = [];
  if (EXTERNAL.includes(sem)) {
    const proto = rx.protocol;
    const ref = req.history ? findReference(req.history.exposures || [], proto, req.history.asOf) : { reference: null, code: 'NO_HISTORY' };
    if (ref.reference && sem !== 'bodyweight_plus_external') {
      load = { mode: 'absolute', value: ref.reference.load, unit: ex.load.unit, source: 'confirmed_history', referenceDate: ref.reference.performedOn, ruleRefs: ['LOAD-01', 'MASTER§8'] };
      const step = ex.load.legacyUiStep || 1;
      const stages = rx.rowKey === 'str_main' ? WARMUP.ramp_extended : WARMUP.ramp_standard;
      if (compound) {
        /** @type {any[]} */
        const sets = [];
        for (const st of stages) {
          const lo = roundDown(ref.reference.load * st.pct[0] / 100, step, ref.reference.load);
          const hi = roundDown(ref.reference.load * st.pct[1] / 100, step, ref.reference.load);
          if (hi === null) continue;
          const prev = sets[sets.length - 1];
          if (prev && prev.loadRange[1] === hi) continue; // gleiche Stufen zusammenführen
          sets.push({ loadRange: [lo ?? hi, hi], reps: st.reps[1], repsRange: st.reps, unit: ex.load.unit });
        }
        warm = sets.length ? { class: stages === WARMUP.ramp_extended ? 'ramp_extended' : 'ramp_standard', sets, restsSec: sets.map((_, i) => WARMUP.restSec[Math.min(i, 2)]) }
          : { class: 'brief_specific', sets: [{ reps: 8, loadRange: null }], restsSec: [60], note: 'NO_LOWER_STEP_AVAILABLE' };
      } else if (earlierPrimary.some((m) => rx.primaryMuscles.includes(m))) warm = { class: 'already_prepared', sets: [], restsSec: [] };
      else {
        const hi = roundDown(ref.reference.load * 0.5, step, ref.reference.load);
        warm = { class: 'brief_specific', sets: [{ reps: 8, loadRange: hi === null ? null : [roundDown(ref.reference.load * 0.4, step, ref.reference.load) ?? hi, hi], unit: ex.load.unit }], restsSec: [60] };
      }
    } else {
      load = { mode: 'calibrate', value: null, unit: ex.load.unit, source: ref.code, ruleRefs: ['LOAD-04', 'LOAD-09', 'MASTER§6'] };
      const n = compound ? WARMUP.calibrationProbes.compound : WARMUP.calibrationProbes.isolation;
      warm = { class: 'calibration', sets: Array.from({ length: n }, () => ({ reps: WARMUP.calibrationProbes.reps, loadRange: null })), restsSec: Array.from({ length: n }, (_, i) => WARMUP.restSec[Math.min(i, 1)]), note: 'Technikprobe/Kalibrierung ohne kg-Vorgabe' };
      reasons.push('LOAD_UNKNOWN_CALIBRATE');
    }
  } else {
    load = sem === 'bodyweight' ? { mode: 'bodyweight', value: null, ruleRefs: ['LOAD-11'] }
      : sem === 'band_level' ? { mode: 'band', value: null, action: 'calibrate_band_level', ruleRefs: ['LOAD-11'] }
        : sem === 'assistance' ? { mode: 'assisted', value: null, action: 'calibrate_assistance', ruleRefs: ['LOAD-11'] }
          : { mode: 'not_applicable', value: null };
    warm = earlierPrimary.some((m) => rx.primaryMuscles.includes(m)) ? { class: 'already_prepared', sets: [], restsSec: [] }
      : { class: 'unloaded_probe', sets: [{ reps: WARMUP.unloadedProbe.reps, loadRange: null }], restsSec: [WARMUP.restSec[0]] };
  }
  return { load, warmup: { ...warm, countsAsVolume: false, ruleRefs: ['WUP', 'MASTER§7'] }, reasons };
}

/** Verordnung einer Übung im Slot. @param {any} db @param {any} ex @param {any} slot @param {any} req @param {number} order */
function prescribe(db, ex, slot, req, order) {
  const exp = req.experience || 'beginner';
  const compound = COMPOUND_PATTERNS.includes(ex.movement.primaryPattern);
  const row = prescriptionRow(req.goal, exp, compound, slot.role);
  const setsTable = exp === 'beginner' || req.goal === 'return_to_training' ? SETS_BY_ROLE.beginner : SETS_BY_ROLE.default;
  const sets = /** @type {any} */ (setsTable)[slot.role];
  const rir = targetRir(row.rir, exp, req.goal);
  const sides = sidesOf(ex);
  const protocol = { exerciseId: ex.exerciseId, variantVersion: ex.variantVersion, equipmentInstance: 'default', loadSemantics: ex.load.semantics, unit: ex.load.unit || 'none',
    sideContext: ex.movement.sideMode, protocolVersion: POLICY_VERSION, sets, targetKind: 'reps', repMin: row.reps[0], repMax: row.reps[1], targetRir: rir, restSec: row.restSec, orderSlot: slot.id, rirMin: row.rir[0] };
  return {
    order, slotId: slot.id, role: slot.role, exerciseId: ex.exerciseId, familyId: ex.familyId, name: ex.names.de, pattern: ex.movement.primaryPattern, compound,
    simulated: ex.provenance.simulated === true, primaryMuscles: primaryGroups(db, ex), sides, repTimeSec: ex.timing.repTimeSec,
    sets, repRange: row.reps, rirRange: row.rir, targetRir: rir, restSec: row.restSec, rowKey: row.key, protocol,
    comparisonKey: comparisonKey(protocol), ruleRefs: row.ref.split(';').concat(['EFF-02', 'REST-01']),
  };
}

/** Einheit aus Einheitentyp bauen (Auswahl + Reihenfolge + Verordnung + Warm-up). @param {any} db @param {string} type @param {any[]} pool @param {any} req @param {any} ctx */
function buildSession(db, type, pool, req, ctx) {
  const slots = /** @type {any} */ (SESSION_TYPES)[type];
  const usedFam = new Set();
  /** @type {any[]} */
  const items = [];
  /** @type {any[]} */
  const missing = [];
  /** @type {any[]} */
  const notes = [];
  const prio = (req.preferences && req.preferences.priorityGroups) || [];
  slots.forEach((/** @type {any} */ slot, /** @type {number} */ i) => {
    const pick = pickForSlot(slot, pool, ctx, usedFam);
    if (!pick) { missing.push({ slotId: slot.id, role: slot.role, patterns: slot.patterns, code: 'NO_ELIGIBLE_EXERCISE' }); return; }
    usedFam.add(pick.ex.familyId);
    if (pick.patternUsed !== slot.patterns[0]) notes.push({ code: 'SLOT_PATTERN_ALTERNATIVE', slotId: slot.id, used: pick.patternUsed, ruleRefs: ['SPLIT-01'] });
    /** @type {any} */
    const it = prescribe(db, pick.ex, slot, req, i);
    it.slotIndex = i; it.alternatives = pick.alternatives;
    it.priority = slot.role === 'main' || it.primaryMuscles.some((/** @type {string} */ g) => prio.includes(g));
    items.push(it);
  });
  // Reihenfolge (ORD): Haupt vor Neben vor Zubehör; priorisierte Isolation darf vor nicht priorisiertem Zubehör stehen; dann Slotindex.
  const roleRank = { main: 0, secondary: 1, accessory: 2 };
  items.sort((a, b) => lex([/** @type {any} */ (roleRank)[a.role], a.role !== 'main' && a.priority ? 0 : 1, a.slotIndex], [/** @type {any} */ (roleRank)[b.role], b.role !== 'main' && b.priority ? 0 : 1, b.slotIndex]));
  finalize(items, req);
  return { type, items, missing, notes, mainMissing: missing.some((m) => m.role === 'main') };
}

/** Warm-up/Last nach finaler Reihenfolge neu bestimmen (already_prepared hängt von vorherigen Übungen ab). @param {any[]} items @param {any} req */
function finalize(items, req) {
  /** @type {string[]} */ const earlier = [];
  items.forEach((it, i) => {
    it.order = i;
    const ex = req.__db.byId(it.exerciseId);
    const lw = loadAndWarmup(ex, it, req, earlier);
    it.load = lw.load; it.warmup = lw.warmup; it.loadReasons = lw.reasons;
    earlier.push(...it.primaryMuscles);
  });
}

/** @param {any[]} items @param {boolean} general */
const timelineOf = (items, general) => computeTimeline(sessionEvents({ generalWarmup: general, exercises: items.map((it) => ({ exerciseId: it.exerciseId, sides: it.sides, repTimeSec: it.repTimeSec, sets: it.sets, repsForTime: it.repRange[1], restSec: it.restSec, warmup: it.warmup })) }));

/** Zeitlinie einer geplanten Einheit (Planer-Ausgabe) neu berechnen, z. B. nach Deload-/Anpassungsvorschau. @param {any[]} exercises */
export const planSessionTimeline = (exercises) => timelineOf(exercises, WARMUP.generalPlanned);

/**
 * Zeitreparatur (TIME-07, max. 2 Durchläufe): 1) nicht priorisierte Sätze reduzieren (Zubehör vor Neben), 2) nicht priorisierte Übungen umplanen/streichen.
 * Nie: Pausen oder Warm-up kürzen (TIME-08), Hauptübungen streichen, Supersätze/Dropsets.
 * @param {any} session @param {number} budgetSec @param {number|null} hardSec @param {any} req
 */
function fitSession(session, budgetSec, hardSec, req) {
  const general = WARMUP.generalPlanned;
  /** @type {any[]} */ const repairs = [];
  let tl = timelineOf(session.items, general); let b = evaluateBudget(tl, budgetSec, hardSec);
  const order = (/** @type {any} */ it) => [it.role === 'accessory' ? 0 : 1, -it.order];
  for (let pass = 1; pass <= SEARCH.repairPasses && !b.autoFit && b.status !== 'TIME_ESTIMATE_UNKNOWN'; pass++) {
    const cands = session.items.filter((/** @type {any} */ it) => !it.priority && it.role !== 'main').sort((/** @type {any} */ a, /** @type {any} */ c) => lex(order(a), order(c)));
    for (const it of cands) {
      if (b.autoFit) break;
      if (pass === 1) {
        const min = /** @type {any} */ (SETS_BY_ROLE.minAfterRepair)[it.role];
        if (it.sets > min) { repairs.push({ pass, action: 'REDUCE_SETS', exerciseId: it.exerciseId, from: it.sets, to: min, ruleRefs: ['TIME-07'] }); it.sets = min; it.protocol.sets = min; it.comparisonKey = comparisonKey(it.protocol); }
      } else {
        session.items = session.items.filter((/** @type {any} */ x) => x !== it);
        repairs.push({ pass, action: 'DROP_NON_PRIORITY_EXERCISE', exerciseId: it.exerciseId, slotId: it.slotId, ruleRefs: ['TIME-07'], note: 'Volumen dieser Übung entfällt in dieser Einheit; in Wochenbilanz sichtbar' });
        finalize(session.items, req);
      }
      tl = timelineOf(session.items, general); b = evaluateBudget(tl, budgetSec, hardSec);
    }
  }
  return { timeline: tl, budget: b, repairs };
}

/** Wochenvolumen (VOL-01/VOL-04, DATA-01). @param {any} db @param {any[]} sessions */
export function weeklyVolume(db, sessions) {
  /** @type {Record<string, {direct: number, indirect: number}>} */ const byMuscle = {};
  /** @type {Record<string, {direct: number, indirect: number}>} */ const byGroup = {};
  let verified = true; let complete = true; let simulated = false;
  for (const s of sessions) for (const it of s.items) {
    const ex = db.byId(it.exerciseId);
    if (ex.muscleMap.status !== 'verified') verified = false;
    if (!ex.muscleMap.complete) complete = false;
    if (ex.provenance.simulated === true) simulated = true;
    for (const r of ex.muscleMap.roles) {
      if (r.role === 'stabilizer') continue;
      const m = byMuscle[r.muscleId] || (byMuscle[r.muscleId] = { direct: 0, indirect: 0 });
      if (r.role === 'primary') m.direct += it.sets; else m.indirect += it.sets;
    }
    const g = db.statsGroups(ex);
    for (const k of g.main) (byGroup[k] || (byGroup[k] = { direct: 0, indirect: 0 })).direct += it.sets;
    for (const k of g.side) (byGroup[k] || (byGroup[k] = { direct: 0, indirect: 0 })).indirect += it.sets;
  }
  /** @type {Record<string, number>} */ const weighted = {};
  for (const k of Object.keys(byGroup)) weighted[k] = byGroup[k].direct + VOLUME.indirectWeight * byGroup[k].indirect;
  return {
    status: !verified ? 'UNVERIFIED_NO_EVALUATION' : simulated ? 'SIMULATED_VERIFIED_TEST_ONLY' : 'VERIFIED',
    complete, byMuscle, byGroup, weightedModel: { weights: { direct: 1, indirect: VOLUME.indirectWeight }, byGroup: weighted, note: 'AZM-Heuristik, getrennt von Rohzählung (VOL-04)' },
    warmupsCounted: false, ruleRefs: VOLUME.ref.split(';'),
  };
}

/** Grundprüfung ohne Freigabeflag. @param {any} req */
function baseGate(req) {
  const v = validateEngineRequest(req);
  if (!v.ok) return { ok: false, code: CODES.INPUT_INVALID, issues: v.issues, engineVersion: ENGINE_VERSION };
  if (req.safety.released !== true) return { ok: false, code: CODES.SAFETY_NOT_RELEASED, engineVersion: ENGINE_VERSION };
  if (req.exclusions.unresolved.length) return { ok: false, code: CODES.EXCLUSIONS_UNRESOLVED, engineVersion: ENGINE_VERSION };
  return null;
}
/** @param {any} req */
function gate(req) {
  const g = baseGate(req);
  if (g) return g;
  if (!ENGINE_RELEASED) return { ok: false, code: CODES.ENGINE_NOT_RELEASED, engineVersion: ENGINE_VERSION };
  return null;
}

/**
 * Interner Wochenplaner. Liefert einen vollständigen Plan oder einen begründeten Konflikt. Nie produktiv freigegeben.
 * @param {any} req EngineRequest (+ experience, trainingDays, preferredMinutes, preferences.priorityGroups, history {asOf, exposures})
 * @param {any} [db]
 */
export function buildWeekPlan(req, db = DEFAULT_DB) {
  const g = baseGate(req);
  if (g) return g;
  const base = { engineVersion: ENGINE_VERSION, policyVersion: POLICY_VERSION, policyStatus: POLICY_STATUS, releasable: false, productionUse: 'BLOCKED_ENGINE_NOT_RELEASED' };
  if (!GOALS_WITH_POLICY.includes(req.goal)) return { ok: false, code: CODES.GOAL_POLICY_MISSING, goal: req.goal, ...base };
  if (req.daysPerWeek > 6) return { ok: false, code: CODES.REVIEW_REQUIRED_7_DAYS, ...base, note: 'Sieben anspruchsvolle Krafttage: Review-Fall (Master §6), keine automatische Planung.' };
  const r = { ...req, experience: req.experience || 'beginner', __db: db };
  const { pool, dropped } = exercisePool(db, r);
  if (!pool.length) return { ok: false, code: CODES.NO_VERIFIED_EXERCISES, dropped, ...base };
  const budgetSec = Math.round(req.sessionMinutes * 60);
  const hardSec = req.hardLimitMinutes ? Math.round(req.hardLimitMinutes * 60) : null;
  const familiar = new Set(((req.history && req.history.exposures) || []).map((/** @type {any} */ x) => x && x.protocol && x.protocol.exerciseId).filter(Boolean));
  const splitList = /** @type {any} */ (SPLIT_CANDIDATES)[req.daysPerWeek].slice(0, SEARCH.maxCandidates);
  const prio = (req.preferences && req.preferences.priorityGroups) || [];
  /** @type {any[]} */ const evaluated = [];
  splitList.forEach((/** @type {any} */ split, /** @type {number} */ prefRank) => {
    const ctx = { experience: r.experience, weekUse: new Map(), preferBilateral: false, familiar };
    /** @type {any[]} */ const sessions = [];
    for (const type of split.sessions) {
      let s = buildSession(db, type, pool, r, ctx);
      let fit = fitSession(s, budgetSec, hardSec, r);
      if (!fit.budget.autoFit && s.items.some((/** @type {any} */ it) => it.sides === 2)) {
        // Organisation/Variante zuerst (TIME-07): bilaterale Varianten bevorzugen und neu reparieren.
        const s2 = buildSession(db, type, pool, r, { ...ctx, preferBilateral: true });
        const f2 = fitSession(s2, budgetSec, hardSec, r);
        if (f2.budget.autoFit || (f2.timeline.totals.long ?? Infinity) < (fit.timeline.totals.long ?? Infinity)) { s = s2; fit = f2; fit.repairs.unshift({ pass: 0, action: 'PREFER_BILATERAL_VARIANT', ruleRefs: ['TIME-07'] }); }
      }
      for (const it of s.items) ctx.weekUse.set(it.exerciseId, (ctx.weekUse.get(it.exerciseId) || 0) + 1);
      sessions.push({ ...s, timeline: fit.timeline, budget: fit.budget, repairs: fit.repairs });
    }
    const volume = weeklyVolume(db, sessions);
    const feasible = sessions.every((/** @type {any} */ s) => !s.mainMissing && s.budget.autoFit && s.items.length > 0);
    const coverage = MAJOR_GROUPS.filter((k) => volume.byGroup[k] && volume.byGroup[k].direct > 0).length;
    const prioMin = prio.length ? Math.min(...prio.map((/** @type {string} */ k) => (volume.byGroup[k] ? volume.byGroup[k].direct : 0))) : 0;
    const repairCount = sessions.reduce((n, s) => n + s.repairs.length, 0);
    const longSum = sessions.reduce((n, s) => n + (s.timeline.totals.long ?? Infinity), 0);
    // Rangfolge (lexikografisch): zulässig → Schwerpunkt-Abdeckung → SPLIT-02-Präferenz → Reparaturen → Abdeckung → Zeit → ID.
    const key = [feasible ? 0 : 1, -prioMin, prefRank, repairCount, -coverage, longSum, split.id];
    evaluated.push({ split, sessions, volume, feasible, key, coverage, prioMin, repairCount });
  });
  evaluated.sort((a, b) => lex(a.key, b.key));
  const ranking = evaluated.map((e) => ({ splitId: e.split.id, feasible: e.feasible, rankKey: { feasible: e.feasible, priorityMinDirectSets: e.prioMin, split02Rank: e.key[2], repairs: e.repairCount, majorGroupsCovered: e.coverage } }));
  /** @type {any} */
  const best = evaluated[0];
  const days = Array.isArray(req.trainingDays) && req.trainingDays.length === req.daysPerWeek ? req.trainingDays.slice().sort((/** @type {number} */ a, /** @type {number} */ b) => a - b) : null;
  const simulated = best.sessions.some((/** @type {any} */ s) => s.items.some((/** @type {any} */ it) => it.simulated));
  const sessionsOut = best.sessions.map((/** @type {any} */ s, /** @type {number} */ i) => ({
    index: i, weekday: days ? days[i] : null, type: s.type,
    exercises: s.items.map((/** @type {any} */ it) => { const { protocol: _p, slotIndex: _s, ...rest } = it; return rest; }),
    missingSlots: s.missing, notes: s.notes, repairs: s.repairs,
    timeline: { code: s.timeline.code, seconds: s.timeline.totals, minutes: { short: displayMinutes(s.timeline.totals.short), typical: displayMinutes(s.timeline.totals.typical), long: displayMinutes(s.timeline.totals.long) }, byType: s.timeline.byType.typical, unknown: s.timeline.unknown },
    budget: { budgetSec, hardLimitSec: hardSec, ...s.budget },
  }));
  const reasons = [
    { code: 'SPLIT_SELECTED', splitId: best.split.id, ruleRefs: ['SPLIT-01', 'SPLIT-02', 'FREQ-01', 'MASTER§6'], detail: 'Lexikografische Rangfolge über endliche Kandidaten; kein Match-Prozentsatz.' },
    { code: 'EXERCISE_FILTERS', dropped, ruleRefs: ['MASTER§5', 'M12§2.6', 'TIME-09'] },
    { code: 'EXPERIENCE_ASSUMED', experience: r.experience, applied: !req.experience, ruleRefs: ['EFF-04'] },
    { code: 'GENERAL_WARMUP_PLANNED', ruleRefs: ['MASTER§7', 'TIME-08'] },
  ];
  if (req.cardio) reasons.push({ code: 'CARDIO_NOT_PLANNED_P5', ruleRefs: ['MASTER§10'] });
  if (!best.feasible && best.sessions.some((/** @type {any} */ s) => s.mainMissing)) {
    const missing = [...new Set(best.sessions.flatMap((/** @type {any} */ s) => s.missing.filter((/** @type {any} */ m) => m.role === 'main').flatMap((/** @type {any} */ m) => m.patterns)))];
    return { ok: false, code: CODES.EQUIPMENT_INSUFFICIENT, ...base, simulated, splitRanking: ranking, missingMainPatterns: missing,
      options: [{ option: 'ADD_EQUIPMENT', patterns: missing }, { option: 'ADJUST_EXCLUSIONS_OR_PREFERENCES' }, { option: 'ASK_USER', note: 'Kein automatischer Teilplan (Master §6)' }],
      draft: { splitId: best.split.id, sessions: sessionsOut }, reasons };
  }
  if (!best.feasible) {
    // Kleinster Bedarf über alle Kandidaten (längste Einheit je Kandidat nach Reparatur).
    const need = evaluated.filter((e) => e.sessions.every((/** @type {any} */ s) => !s.mainMissing)).map((e) => ({ splitId: e.split.id,
      typical: Math.max(...e.sessions.map((/** @type {any} */ s) => s.timeline.totals.typical ?? Infinity)), long: Math.max(...e.sessions.map((/** @type {any} */ s) => s.timeline.totals.long ?? Infinity)) }))
      .sort((a, b) => a.typical - b.typical)[0] || { splitId: best.split.id, typical: Infinity, long: Infinity };
    return { ok: false, code: CODES.TIME_CONFLICT, ...base, simulated, splitRanking: ranking,
      options: [
        { option: 'INCREASE_TIME_BUDGET', splitId: need.splitId, minutesNeededTypical: displayMinutes(need.typical), minutesNeededLong: displayMinutes(need.long), note: 'Kleinster Bedarf über alle Split-Kandidaten, längste Einheit nach Reparatur' },
        { option: 'MORE_TRAINING_DAYS', note: 'Mehr Tage erlauben kleinere Einheiten (Split-Kandidaten)' },
        { option: 'ASK_USER', note: 'Prioritäten oder Übungsauswahl anpassen; Pausen und Warm-up werden nicht gekürzt (TIME-08)' },
      ],
      draft: { splitId: best.split.id, sessions: sessionsOut }, reasons };
  }
  return {
    ok: true, code: simulated ? CODES.OK_SIMULATED_CATALOG : 'OK_INTERNAL', ...base, simulated,
    request: { goal: req.goal, experience: r.experience, daysPerWeek: req.daysPerWeek, sessionMinutes: req.sessionMinutes, hardLimitMinutes: req.hardLimitMinutes ?? null, location: req.equipment.location },
    split: { id: best.split.id, sessionTypes: best.split.sessions }, splitRanking: ranking,
    sessions: sessionsOut, volume: best.volume, reasons,
  };
}

/**
 * KI-Kandidatenraum (Master §6, C-121): je Slot nur typisierte exerciseIds aus dem zulässigen Pool. Keine Zahlen.
 * Die KI darf höchstens IDs daraus wählen; Server setzt Policy-Werte und validiert.
 * @param {any} req @param {any} [db]
 */
export function aiCandidateSpace(req, db = DEFAULT_DB) {
  const g = baseGate(req);
  if (g) return g;
  const r = { ...req, experience: req.experience || 'beginner', __db: db };
  const { pool } = exercisePool(db, r);
  /** @type {Record<string, string[]>} */ const byPattern = {};
  for (const ex of pool) (byPattern[ex.movement.primaryPattern] || (byPattern[ex.movement.primaryPattern] = [])).push(ex.exerciseId);
  return { ok: pool.length > 0, code: pool.length ? 'OK' : CODES.NO_VERIFIED_EXERCISES, engineVersion: ENGINE_VERSION, allowedExerciseIds: pool.map((/** @type {any} */ e) => e.exerciseId), byPattern, outputContract: 'typed_ids_and_rationale_only' };
}

/** Prüft eine (z.B. KI-)Auswahl gegen den Kandidatenraum. @param {any} space @param {any} ids */
export function validateCandidateSelection(space, ids) {
  if (!space || !space.ok) return { ok: false, code: 'NO_CANDIDATE_SPACE' };
  if (!Array.isArray(ids) || !ids.every((x) => typeof x === 'string')) return { ok: false, code: CODES.INPUT_INVALID };
  const bad = ids.filter((x) => !space.allowedExerciseIds.includes(x));
  return bad.length ? { ok: false, code: 'ID_OUTSIDE_CANDIDATE_SPACE', ids: bad } : { ok: true, code: 'OK' };
}

/** Öffentliche Einstiege: gesperrt bis ENGINE_RELEASED. @param {any} req @param {any} [_db] */
export function planSession(req, _db = DEFAULT_DB) { return gate(req) || { ok: false, code: CODES.ENGINE_NOT_RELEASED, engineVersion: ENGINE_VERSION }; }
/** @param {any} req @param {any} [_db] */
export function planWeek(req, _db = DEFAULT_DB) { return gate(req) || { ok: false, code: CODES.ENGINE_NOT_RELEASED, engineVersion: ENGINE_VERSION }; }

/**
 * Dauer einer Übungsliste über die Timeline. Unbekannter Seitenmodus → SIDE_MODE_UNKNOWN (kein Schätzwert).
 * entries: [{exerciseId, sets, reps, restSec}]
 * @param {any} entries @param {any} [db]
 */
export function estimateSessionMinutes(entries, db = DEFAULT_DB) {
  const list = Array.isArray(entries) ? entries : [];
  /** @type {any[]} */ const ex = [];
  for (const e of list) {
    const x = db.byId(e && e.exerciseId);
    if (!x) return { minutes: null, code: CODES.EXERCISE_UNKNOWN };
    if (x.movement.sideMode === 'unknown') return { minutes: null, code: CODES.SIDE_MODE_UNKNOWN, exerciseId: x.exerciseId };
  }
  for (const e of list) {
    const x = db.byId(e.exerciseId);
    if (!Number.isInteger(e.sets) || e.sets < 1 || !Number.isFinite(e.reps) || !Number.isFinite(e.restSec)) return { minutes: null, code: 'TIME_ESTIMATE_UNKNOWN', exerciseId: x.exerciseId };
    ex.push({ exerciseId: x.exerciseId, sides: sidesOf(x), repTimeSec: x.timing.repTimeSec, sets: e.sets, repsForTime: e.reps, restSec: e.restSec, warmup: { sets: [], restsSec: [] } });
  }
  const tl = computeTimeline(sessionEvents({ generalWarmup: false, exercises: ex }));
  return { code: tl.code, seconds: tl.totals, minutes: { short: displayMinutes(tl.totals.short), typical: displayMinutes(tl.totals.typical), long: displayMinutes(tl.totals.long) } };
}

/**
 * Übungstausch mit vollständiger Neuberechnung durch die Engine (P6, Master §6: „nach jeder Änderung Volume, Timeline, Katalog
 * und Safety prüfen“). Zulässig ist nur eine im Plan gelistete Alternative desselben Slots, die weiter alle harten Filter besteht.
 * Neu berechnet werden: Verordnung (Sätze/Wdh./RIR/Pause aus Policy), Protokoll/Vergleichsschlüssel, Lastmodus und Warm-up
 * der ganzen Einheit (Reihenfolge-abhängig), Zeitlinie + Budget, Wochenvolumen. Keine stille Zeitreparatur: passt es nicht,
 * wird der Tausch abgelehnt. Eingaben werden nicht verändert.
 * @param {any} plan Ergebnis buildWeekPlan (ok) @param {any} req derselbe EngineRequest @param {{ sessionIndex: number, exerciseId: string, toId: string }} swap @param {any} [db]
 */
export function swapExercise(plan, req, swap, db = DEFAULT_DB) {
  const fail = (/** @type {string} */ code, /** @type {any} */ extra = {}) => ({ ok: false, code, applied: false, ...extra });
  if (!plan || plan.ok !== true || !Array.isArray(plan.sessions)) return fail('PLAN_INVALID');
  const g = baseGate(req); if (g) return fail(g.code, { issues: g.issues });
  if (!swap || typeof swap !== 'object') return fail('SWAP_INVALID');
  const s = plan.sessions[swap.sessionIndex];
  if (!s) return fail('SESSION_NOT_FOUND');
  const idx = s.exercises.findIndex((/** @type {any} */ e) => e.exerciseId === swap.exerciseId);
  if (idx < 0) return fail('EXERCISE_NOT_IN_SESSION');
  const old = s.exercises[idx];
  if (swap.toId === old.exerciseId) return fail('NO_CHANGE');
  if (!(old.alternatives || []).includes(swap.toId)) return fail('NOT_A_LISTED_ALTERNATIVE');
  const r = { ...req, experience: req.experience || 'beginner', __db: db };
  const { pool } = exercisePool(db, r);
  const ex = pool.find((/** @type {any} */ x) => x.exerciseId === swap.toId);
  if (!ex) return fail('ALTERNATIVE_NO_LONGER_ELIGIBLE'); // Katalog/Ausschluss/Ausstattung/Safety-Filter erneut
  if (s.exercises.some((/** @type {any} */ e, /** @type {number} */ i) => i !== idx && e.familyId === ex.familyId)) return fail('FAMILY_ALREADY_IN_SESSION');
  const slot = (/** @type {any} */ (SESSION_TYPES))[s.type].find((/** @type {any} */ sl) => sl.id === old.slotId);
  if (!slot || !slot.patterns.includes(ex.movement.primaryPattern)) return fail('PATTERN_NOT_ALLOWED_FOR_SLOT');
  if (slot.role === 'main' && !COMPOUND_PATTERNS.includes(ex.movement.primaryPattern)) return fail('PATTERN_NOT_ALLOWED_FOR_SLOT');
  // Bestehende Einträge in Engine-Form (mit Protokoll) zurückführen; Satzzahlen bleiben so, wie die Engine sie gesetzt hat.
  const items = s.exercises.map((/** @type {any} */ e, /** @type {number} */ i) => {
    if (i === idx) {
      /** @type {any} */ const it = prescribe(db, ex, slot, r, e.order);
      it.slotIndex = old.slotIndex ?? i;
      it.alternatives = [old.exerciseId, ...(old.alternatives || []).filter((/** @type {string} */ a) => a !== ex.exerciseId)].slice(0, 3);
      it.priority = old.priority; it.swappedFrom = old.exerciseId;
      return it;
    }
    const src = db.byId(e.exerciseId);
    const protocol = { exerciseId: e.exerciseId, variantVersion: src.variantVersion, equipmentInstance: 'default', loadSemantics: src.load.semantics, unit: src.load.unit || 'none',
      sideContext: src.movement.sideMode, protocolVersion: POLICY_VERSION, sets: e.sets, targetKind: 'reps', repMin: e.repRange[0], repMax: e.repRange[1], targetRir: e.targetRir, restSec: e.restSec, orderSlot: e.slotId, rirMin: e.rirRange[0] };
    return { ...e, protocol };
  });
  finalize(items, r);
  const tl = timelineOf(items, WARMUP.generalPlanned);
  const budgetSec = s.budget.budgetSec; const hardSec = s.budget.hardLimitSec ?? null;
  const b = evaluateBudget(tl, budgetSec, hardSec);
  if (!b.autoFit) return fail('SWAP_TIME_CONFLICT', { budget: b, minutes: { typical: displayMinutes(tl.totals.typical), long: displayMinutes(tl.totals.long) }, note: 'Kein stilles Kürzen von Pausen/Warm-up (TIME-08)' });
  const strip = (/** @type {any} */ it) => { const { protocol: _p, ...rest } = it; return { ...rest, comparisonKey: comparisonKey(it.protocol) }; };
  const newSession = { ...s, exercises: items.map(strip),
    timeline: { code: tl.code, seconds: tl.totals, minutes: { short: displayMinutes(tl.totals.short), typical: displayMinutes(tl.totals.typical), long: displayMinutes(tl.totals.long) }, byType: tl.byType.typical, unknown: tl.unknown },
    budget: { budgetSec, hardLimitSec: hardSec, ...b } };
  const sessions = plan.sessions.map((/** @type {any} */ x, /** @type {number} */ i) => (i === swap.sessionIndex ? newSession : x));
  const volume = weeklyVolume(db, sessions.map((/** @type {any} */ x) => ({ items: x.exercises })));
  const nu = items[idx];
  return { ok: true, code: 'SWAP_RECOMPUTED', applied: false, requiresUserConfirmation: true,
    plan: { ...plan, sessions, volume, revisionNote: 'SWAP_PENDING_CONFIRMATION' },
    change: { sessionIndex: swap.sessionIndex, from: old.exerciseId, to: nu.exerciseId, slotId: old.slotId,
      before: { sets: old.sets, repRange: old.repRange, rirRange: old.rirRange, restSec: old.restSec, load: old.load.mode, warmup: old.warmup.class, minutesTypical: s.timeline.minutes.typical },
      after: { sets: nu.sets, repRange: nu.repRange, rirRange: nu.rirRange, restSec: nu.restSec, load: nu.load.mode, warmup: nu.warmup.class, minutesTypical: newSession.timeline.minutes.typical },
      comparisonKeyChanged: old.comparisonKey !== comparisonKey(nu.protocol), historyNotTransferred: true },
    volumeBefore: plan.volume && plan.volume.byGroup, volumeAfter: volume.byGroup, ruleRefs: ['MASTER§6', 'TIME-07', 'TIME-08', 'LOAD-04', 'VOL-01'] };
}

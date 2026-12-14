// AZM Trainingsengine (P2) – vorläufige Entwicklungs-Policy.
// Alle Werte sind H-Testdefaults aus Master-Spec §6/§7 und M01–M06 (Testdefaults, KEINE Freigabe).
// Werte ohne Spec-Grundlage sind ausdrücklich als ENGINE_DEV_ASSUMPTION markiert und im Register (C-125) offen.
// Rein: keine Importe mit Seiteneffekten, kein Zufall, keine Uhrzeit.

export const POLICY_VERSION = 'policy-h-dev-0.1.0';
export const POLICY_STATUS = 'H_DEV_DEFAULT_NOT_RELEASED';

/** Gemeinsamer Zielkatalog (Master §6). */
export const GOAL_CATALOG = Object.freeze(['hypertrophy', 'max_strength', 'local_endurance', 'general_fitness', 'maintenance', 'fat_loss_support', 'return_to_training', 'healthy_aging']);
/** Ziele mit H-Zeile in der Master-Tabelle §6. Andere Ziele: GOAL_POLICY_MISSING (keine erfundenen Regeln). */
export const GOALS_WITH_POLICY = Object.freeze(['hypertrophy', 'max_strength', 'local_endurance', 'general_fitness', 'return_to_training']);
export const EXPERIENCE = Object.freeze(['beginner', 'intermediate', 'experienced']);

/**
 * Master §6 H-Tabelle. reps [min,max], rir [min,max], restSec.
 * @type {Record<string, {reps: number[], rir: number[], restSec: number, ref: string}>}
 */
export const PRESCRIPTION_ROWS = Object.freeze({
  hyp_compound: { reps: [8, 15], rir: [2, 3], restSec: 150, ref: 'MASTER§6:hyp_multi;EFF-03;REST' },
  hyp_isolation: { reps: [10, 20], rir: [2, 3], restSec: 90, ref: 'MASTER§6:hyp_isolation;EFF-03' },
  str_main: { reps: [3, 6], rir: [2, 4], restSec: 240, ref: 'MASTER§6:strength_main;EFF-06' },
  str_accessory: { reps: [8, 15], rir: [2, 4], restSec: 120, ref: 'MASTER§6:strength_accessory;EFF-06' },
  beg_compound: { reps: [8, 12], rir: [3, 4], restSec: 120, ref: 'MASTER§6:beginner;EFF-04' },
  beg_isolation: { reps: [8, 12], rir: [3, 4], restSec: 90, ref: 'MASTER§6:beginner;EFF-04' },
  gf_compound: { reps: [8, 15], rir: [2, 4], restSec: 120, ref: 'MASTER§6:general_fitness' },
  gf_isolation: { reps: [8, 15], rir: [2, 4], restSec: 90, ref: 'MASTER§6:general_fitness' },
  le_any: { reps: [15, 25], rir: [2, 4], restSec: 90, ref: 'MASTER§6:local_endurance' },
});

/** Bewegungsmuster, die als Mehrgelenkübung gelten (Policy-Zuordnung, kein physiologischer Score). */
export const COMPOUND_PATTERNS = Object.freeze(['horizontal_push', 'vertical_push', 'horizontal_pull', 'vertical_pull', 'knee_dominant', 'hip_hinge']);

/**
 * Sätze je Übung nach Slot-Rolle. ENGINE_DEV_ASSUMPTION (keine Spec-Zahl; VOL-02/VOL-03 begrenzen nur die Bewertung).
 * Anfänger/Wiedereinstieg starten mit weniger (VOL-02).
 */
export const SETS_BY_ROLE = Object.freeze({
  default: { main: 3, secondary: 3, accessory: 3 },
  beginner: { main: 3, secondary: 2, accessory: 2 },
  minAfterRepair: { main: 3, secondary: 2, accessory: 2 },
  ref: 'ENGINE_DEV_ASSUMPTION;VOL-02;VOL-03',
});

/** M04 §6.3 / Master §7 Szenarien (H, keine Messwerte). */
export const TIME_SCENARIOS = Object.freeze({
  short: { repSec: 2, changeSec: 30, sideSwitchSec: 5, generalWarmupSec: 180, bufferSec: 60 },
  typical: { repSec: 3, changeSec: 60, sideSwitchSec: 10, generalWarmupSec: 300, bufferSec: 180 },
  long: { repSec: 4, changeSec: 120, sideSwitchSec: 20, generalWarmupSec: 480, bufferSec: 300 },
});
export const SCENARIO_KEYS = Object.freeze(['short', 'typical', 'long']);

/** Master §7 Warm-up (H). Pausen 60/90/(120) s. Arbeitslast-Anteile nur bei bestätigter Last. */
export const WARMUP = Object.freeze({
  generalPlanned: true, // optional laut Spec; in dieser Dev-Policy eingeplant und nie zur Zeitrettung gestrichen (TIME-08)
  restSec: [60, 90, 120],
  ramp_standard: [{ pct: [40, 50], reps: [6, 8] }, { pct: [65, 80], reps: [3, 5] }],
  ramp_extended: [{ pct: [40, 50], reps: [6, 8] }, { pct: [65, 75], reps: [3, 5] }, { pct: [80, 90], reps: [1, 3] }],
  // Kalibrierung unbekannter Last: Technik-/Kalibrierungsproben ohne kg-Vorgabe. Anzahl/Reps = ENGINE_DEV_ASSUMPTION.
  calibrationProbes: { compound: 2, isolation: 1, reps: 8 },
  unloadedProbe: { sets: 1, reps: 8 },
  ref: 'MASTER§7;WUP;M06',
});

/** Ressourcen-H Master §6: max. 32 Kandidaten, 2 lokale Reparaturdurchläufe. */
export const SEARCH = Object.freeze({ maxCandidates: 32, repairPasses: 2 });

/** VOL-02: ca. 10 Wochenarbeitssätze als Orientierung (kein Minimum). VOL-04: indirekt 0,5. */
export const VOLUME = Object.freeze({ orientationDirectSets: 10, indirectWeight: 0.5, ref: 'VOL-01;VOL-02;VOL-04;DATA-01' });

/** Referenzalter für Lastübernahme (Master §8 H). */
export const REFERENCE_MAX_AGE_DAYS = 28;

/** Kontext → Zeile. @param {string} goal @param {string} experience @param {boolean} compound @param {string} role */
export function prescriptionRow(goal, experience, compound, role) {
  if (goal === 'local_endurance') return { key: 'le_any', ...PRESCRIPTION_ROWS.le_any };
  if (experience === 'beginner' || goal === 'return_to_training') return compound ? { key: 'beg_compound', ...PRESCRIPTION_ROWS.beg_compound } : { key: 'beg_isolation', ...PRESCRIPTION_ROWS.beg_isolation };
  if (goal === 'max_strength') {
    if (experience === 'experienced' && compound && role === 'main') return { key: 'str_main', ...PRESCRIPTION_ROWS.str_main };
    return { key: 'str_accessory', ...PRESCRIPTION_ROWS.str_accessory };
  }
  if (goal === 'hypertrophy') return compound ? { key: 'hyp_compound', ...PRESCRIPTION_ROWS.hyp_compound } : { key: 'hyp_isolation', ...PRESCRIPTION_ROWS.hyp_isolation };
  return compound ? { key: 'gf_compound', ...PRESCRIPTION_ROWS.gf_compound } : { key: 'gf_isolation', ...PRESCRIPTION_ROWS.gf_isolation };
}

/**
 * Ziel-RIR als ganze Zahl 1–5, nie 0 (EFF-02). Anfänger/Wiedereinstieg: obere Reserve (EFF-04).
 * Erfahrene 1–2 bei Isolation (EFF-05) wird NICHT automatisch angewendet.
 * @param {number[]} rir @param {string} experience @param {string} goal
 */
export function targetRir(rir, experience, goal) {
  const t = (experience === 'beginner' || goal === 'return_to_training') ? rir[1] : Math.max(2, rir[0]);
  return Math.min(5, Math.max(1, Math.round(t)));
}

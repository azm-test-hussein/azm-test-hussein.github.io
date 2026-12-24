// Bilder für die neuen Datenbank-Übungen (ohne eigenes AZM-Bild): Zuordnung exerciseId → Eintrag der gemeinfreien
// Free Exercise DB (github.com/yuhonas/free-exercise-db, Unlicense). REIN (keine Importe, kein DOM, kein Netz).
//
// Bewusst NICHT in js/exercise-db.js (media.mediaId bleibt 'azm:NN' oder leer): Server-Katalog, SQL und Prüfstatus bleiben
// unverändert. Aufgelöst in js/demos.js (demoId) über die exerciseId bzw. den exakten Katalognamen.
//
// Regel: nur dieselbe Bewegung mit derselben Ausstattung (oder klar gleichwertig). Im Zweifel bleibt die Übung ohne Bild.
// Keine AZM-Nummern ('azm:NN'); demos.js gibt die IDs roh zurück (ohne Umleitung über DB2AZM), damit eine neue Übung nie
// als Alt-Katalogübung erkannt wird (Übungsauswahl, resolveUserExercise).
// Geprüft am 24.12.2026 gegen dist/exercises.json (alle Einträge mit Start- und Endbild 0.jpg/1.jpg).

/** @type {Readonly<Record<string, string>>} */
export const EXDB_EXTERNAL_MEDIA = Object.freeze({
  treadmill_walk: 'Walking_Treadmill',
  treadmill_run: 'Running_Treadmill',
  stationary_bike_upright: 'Bicycling_Stationary', // aufrechtes Ergometer
  stationary_bike_recumbent: 'Recumbent_Bike',
  squat_bodyweight: 'Bodyweight_Squat',
  bulgarian_split_squat_dumbbell: 'Split_Squat_with_Dumbbells', // hinterer Fuß auf der Bank, Kurzhanteln
  glute_bridge_bodyweight: 'Butt_Lift_Bridge',
  single_leg_glute_bridge: 'Single_Leg_Glute_Bridge',
  romanian_deadlift_dumbbell: 'Stiff-Legged_Dumbbell_Deadlift', // Knie leicht gebeugt und fest = rumänische Ausführung
  calf_raise_dumbbell_standing: 'Standing_Dumbbell_Calf_Raise',
  pushup_incline: 'Incline_Push-Up', // Hände auf Bank
  pushup_decline: 'Decline_Push-Up', // Füße auf Bank
  pullup_assisted_band: 'Band_Assisted_Pull-Up',
  band_pull_apart: 'Band_Pull_Apart',
  external_rotation_band: 'External_Rotation_with_Band',
  external_rotation_cable: 'External_Rotation_with_Cable',
  shoulder_press_dumbbell_seated: 'Dumbbell_Shoulder_Press', // sitzend mit Lehne
  overhead_triceps_extension_cable: 'Cable_Rope_Overhead_Triceps_Extension', // Seilgriff, unterer Zug
  dead_bug: 'Dead_Bug',
  warmup_bike_light: 'Bicycling_Stationary',
  warmup_elliptical_light: 'Elliptical_Trainer',
  warmup_rower_light: 'Rowing_Stationary', // bewusst roh: nicht als Alt-Übung 70 erkennen
  mobility_arm_circles: 'Arm_Circles',
  mobility_cat_cow: 'Cat_Stretch', // Vierfüßlerstand, Rücken rund ↔ gerade
  run_outdoor: 'Trail_Running_Walking', // Laufen im Gelände
});

// Ohne Bild gelassen (kein gleichwertiger Eintrag mit Bildern):
// reverse_lunge_bodyweight (nur Kurzhantel/Crossover-Dehnung), split_squat_bodyweight (nur Sprungvariante),
// calf_raise_bodyweight_standing, leg_curl_band (nur sitzend an der Bank), hip_abduction_band (nur Monster Walk),
// tibialis_raise, pushup_knee, pullup_assisted_machine, band_row, pike_pushup, band_biceps_curl, band_triceps_pushdown,
// bird_dog, side_plank_knee (Side_Bridge zeigt den vollen Seitstütz), mobility_hip_circles (nur Knie-Kreisen einbeinig),
// warmup_walk_light und walk_outdoor (nur Laufband bzw. Laufen), swim_pool (Schwimm-Einträge ohne Bilder).

/** Bild-ID der Free Exercise DB für eine Datenbank-Übung oder null. @param {string|null|undefined} exerciseId */
export const externalMediaFor = (exerciseId) => (typeof exerciseId === 'string' && Object.prototype.hasOwnProperty.call(EXDB_EXTERNAL_MEDIA, exerciseId) ? EXDB_EXTERNAL_MEDIA[exerciseId] : null);

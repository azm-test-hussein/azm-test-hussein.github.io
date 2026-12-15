// AUTOMATISCH ERZEUGT aus js/exercise-db.js durch scripts/build-exercise-db.mjs – nicht von Hand ändern.
// sha256(Quelle) = 14730e2a95c22c1fe9affbb0ef729106c8699fccfd58c53666c0ba222ec93201
// AZM Exercise Database 2.0 – gemeinsame Datenquelle für App, Server (generate-plan) und Trainingsengine.
//
// Diese Datei ist REIN (keine Importe, kein DOM, kein Netz) und wird per scripts/build-exercise-db.mjs unverändert
// als supabase/functions/generate-plan/azm-exercise-db.generated.js in die Edge Function kopiert.
//
// Grundsätze (Master Spec §3.2/§5, M05, M06, M11, M12):
// - Alle 95 Alt-Einträge behalten Nummer, exakten Namen, Typ, Schritt, Gruppe, Bereich und Ausstattung (LEGACY).
//   Daraus wird der bisherige Katalog (CATALOG/VALIDATOR_CATALOG) unverändert projiziert. Nummern werden nie neu vergeben.
// - Jede Übung hat eine opake, unveränderliche exerciseId (nicht aus Nummer oder Bild abgeleitet).
// - Fachliche Angaben (Muskelrollen, Muster, Ausstattung, Last, Schwierigkeit, Kanten) sind seit 15.12.2026 vom
//   Auftraggeber freigegeben (Prüfliste B1, DOMAIN_REVIEW): provenance.status = 'verified' mit reviewerRole/reviewedAt.
//   medicalSuitability bleibt 'not_assessed' (keine medizinische Eignungsaussage). Automatische Empfehlungen nutzen nur
//   'verified' ohne offene Intensitätsklasse (HIIT/SIT bleiben gesperrt) – siehe recommendable().
// - Keine Kontraindikationen, keine medizinischen Ersatzregeln: Kanten erlauben nie die Gründe 'medical' oder 'pain'.
// - Schwierigkeit ist qualitativ (low/moderate/high), keine validierte Zahl (M05 §6.2).

export const EXDB_SCHEMA_VERSION = 'exercise-2.0.0';
export const EXDB_VERSION = 'exdb-2.0.0';
/** Fachliche Freigabe des Katalogs durch den Auftraggeber (AZM_RELEASE_FACHLICHE_PRUEFLISTE B1, Entscheidung 15.12.2026). */
export const DOMAIN_REVIEW = Object.freeze({ reviewerRole: 'owner', reviewedAt: '2026-12-15', ref: 'AZM_RELEASE_FACHLICHE_PRUEFLISTE.B1' });
export const REVIEW_STATUS = Object.freeze(['draft', 'needs_review', 'verified', 'deprecated']);
export const CATEGORIES = Object.freeze(['resistance', 'cardio', 'mobility', 'warmup']);
export const TARGET_KINDS = Object.freeze(['reps', 'hold_seconds', 'cardio_duration', 'carry_distance_or_time']);
export const SIDE_MODES = Object.freeze(['bilateral', 'per_side_sequential', 'total_alternating', 'unknown']);
export const LEVELS = Object.freeze(['low', 'moderate', 'high', 'unknown']);
export const LOAD_SEMANTICS = Object.freeze(['total_external', 'per_hand', 'machine_displayed', 'bodyweight', 'bodyweight_plus_external', 'assistance', 'band_level', 'not_applicable', 'unknown']);
export const LOAD_MODES = Object.freeze(['absolute', 'machine', 'bodyweight', 'bodyweight_plus_external', 'assisted', 'band', 'not_applicable']);
/** Gründe, aus denen eine Ersatzkante überhaupt angeboten werden darf. 'medical'/'pain' gibt es bewusst nicht (M05 EX-08, M12 SAFE-20). */
export const EDGE_REASONS = Object.freeze(['equipment_unavailable', 'equipment_occupied', 'preference', 'variety']);
export const EDGE_KINDS = Object.freeze(['substitution', 'progression', 'regression']);
export const FORBIDDEN_EDGE_REASONS = Object.freeze(['medical', 'pain', 'injury', 'contraindication']);

export const PATTERNS = Object.freeze(['horizontal_push', 'vertical_push', 'horizontal_pull', 'vertical_pull', 'knee_dominant', 'hip_hinge', 'hip_extension',
  'knee_extension', 'knee_flexion', 'ankle_plantarflexion', 'ankle_dorsiflexion', 'shoulder_abduction', 'shoulder_flexion', 'shoulder_extension',
  'shoulder_horizontal_adduction', 'shoulder_horizontal_abduction', 'shoulder_rotation_external', 'elbow_flexion', 'elbow_extension', 'hip_abduction',
  'hip_adduction', 'trunk_flexion', 'trunk_rotation', 'spinal_extension', 'anti_extension', 'anti_rotation', 'anti_lateral_flexion', 'carry', 'jump',
  'locomotion_cardio', 'scapular_elevation', 'scapular_retraction', 'wrist_flexion', 'general_preparation', 'mobility']);
/** Muster außerhalb von M05 §4.1 (Vorschlag, fachlich offen). */
export const PATTERNS_PROPOSED = Object.freeze(['shoulder_extension', 'spinal_extension', 'jump', 'scapular_elevation', 'scapular_retraction', 'wrist_flexion', 'general_preparation', 'mobility']);

// Muskel-IDs (M05 §4.2). Kurzschlüssel nur für die kompakte Schreibweise unten. group = Anzeigegruppe der Statistik (insights.js).
const MUSCLE_TABLE = [
  ['pec', 'pectoralis_major', 'chest'], ['dA', 'deltoid_anterior', 'shoulders'], ['dL', 'deltoid_lateral', 'shoulders'], ['dP', 'deltoid_posterior', 'shoulders'],
  ['rc', 'rotator_cuff', 'shoulders'], ['lat', 'latissimus_dorsi', 'back'], ['tm', 'teres_major', 'back'], ['trU', 'trapezius_upper', 'back'],
  ['trM', 'trapezius_middle', 'back'], ['trL', 'trapezius_lower', 'back'], ['rh', 'rhomboids', 'back'], ['sa', 'serratus_anterior', 'chest'],
  ['es', 'erector_spinae', 'back'], ['bi', 'biceps_brachii', 'biceps'], ['bra', 'brachialis', 'biceps'], ['brr', 'brachioradialis', 'biceps'],
  ['tri', 'triceps_brachii', 'triceps'], ['ff', 'forearm_flexors', null], ['fe', 'forearm_extensors', null], ['q', 'quadriceps', 'quads'],
  ['h', 'hamstrings', 'hams'], ['gmax', 'gluteus_maximus', 'glutes'], ['gmed', 'gluteus_medius', 'glutes'], ['gmin', 'gluteus_minimus', 'glutes'],
  ['add', 'hip_adductors', null], ['hf', 'hip_flexors', null], ['gas', 'gastrocnemius', 'calves'], ['sol', 'soleus', 'calves'],
  ['tib', 'tibialis_anterior', null], ['ra', 'rectus_abdominis', 'abs'], ['obl', 'obliques', 'abs'], ['tva', 'transversus_abdominis', 'abs'],
  ['ql', 'quadratus_lumborum', null],
];
export const MUSCLES = Object.freeze(MUSCLE_TABLE.map(([, id, group]) => Object.freeze({ id, statsGroup: group })));
/** @type {Record<string, string>} */
const MUSCLE_BY_SHORT = Object.fromEntries(MUSCLE_TABLE.map(([s, id]) => [s, id]));
/** @type {Record<string, string>} */
const ROLE_BY_SHORT = { p: 'primary', s: 'secondary', st: 'stabilizer' };

// Ausstattung (Geräteklassen, Vorschlag). homeToken = Schlüssel aus HOME_EQUIP (js/catalog.js); null = nur Studio/Sonderausstattung.
const EQUIPMENT_TABLE = [
  ['dumbbell', 'Kurzhantel', 'db'], ['barbell', 'Langhantel', 'bb'], ['ez_bar', 'SZ-Stange', 'bb'], ['bench_flat', 'Flachbank', 'bench'],
  ['bench_adjustable', 'Schrägbank (verstellbar)', 'bench'], ['squat_rack', 'Rack mit Sicherung', null], ['pullup_bar', 'Klimmzugstange', 'bar'],
  ['dip_station', 'Dip-Barren', 'dip'], ['kettlebell', 'Kettlebell', 'kb'], ['resistance_band', 'Widerstandsband', 'band'], ['jump_rope', 'Springseil', 'rope'],
  ['treadmill', 'Laufband', 'tread'], ['elliptical', 'Crosstrainer', 'cross'], ['stationary_bike', 'Ergometer', 'bike'], ['rowing_ergometer', 'Rudergerät', 'rower'],
  ['cable_station', 'Kabelzug', null], ['cable_attachment_rope', 'Seilgriff (Kabel)', null], ['cable_attachment_ez_bar', 'SZ-Aufsatz (Kabel)', null],
  ['cable_attachment_ankle_strap', 'Fußschlaufe (Kabel)', null], ['lat_pulldown_station', 'Latzug', null], ['row_machine', 'Rudermaschine', null],
  ['pec_deck_machine', 'Butterfly-Maschine', null], ['reverse_fly_machine', 'Reverse-Butterfly-Maschine', null], ['chest_press_machine', 'Brustpresse', null],
  ['chest_press_machine_incline', 'Schrägbank-Brustpresse', null], ['shoulder_press_machine', 'Schulterpresse', null], ['lateral_raise_machine', 'Seitheben-Maschine', null],
  ['leg_press_machine', 'Beinpresse', null], ['leg_extension_machine', 'Beinstrecker', null], ['leg_curl_machine_lying', 'Beinbeuger liegend', null],
  ['leg_curl_machine_seated', 'Beinbeuger sitzend', null], ['calf_raise_machine', 'Wadenmaschine', null], ['hack_squat_machine', 'Hackenschmidt-Maschine', null],
  ['smith_machine', 'Multipresse', null], ['abductor_machine', 'Abduktoren-Maschine', null], ['adductor_machine', 'Adduktoren-Maschine', null],
  ['back_extension_bench', 'Hyperextension-Bank', null], ['back_extension_machine', 'Rückenstrecker-Maschine', null], ['preacher_bench', 'Scott-Bank', null],
  ['preacher_curl_machine', 'Scott-Curl-Maschine', null], ['tbar_row_station', 'T-Bar-Rudern', null], ['assisted_pullup_machine', 'Klimmzug-Maschine (Unterstützung)', null],
  ['plyo_box', 'Box/Plattform', null], ['ab_wheel', 'Bauchroller', null], ['stair_climber', 'Stepper/Treppe', null], ['battle_rope', 'Battle Rope', null],
  ['pool', 'Schwimmbecken', null],
];
export const EQUIPMENT = Object.freeze(EQUIPMENT_TABLE.map(([id, label, homeToken]) => Object.freeze({ id, label, homeToken })));
const EQUIPMENT_IDS = new Set(EQUIPMENT_TABLE.map(([id]) => id));
/** @type {Record<string, string|null>} */
const HOME_TOKEN = Object.fromEntries(EQUIPMENT_TABLE.map(([id, , t]) => [id, t]));

// ---------------------------------------------------------------------------------------------------------------
// LEGACY: exakte Alt-Daten (Nr, Name, Typ, Gewichtsschritt, Gruppe, Bereich, Ausstattung). NICHT ÄNDERN – Nutzerdaten
// (exo.demo = 'azm:NN'), Bilder, KI-Prompt, Validator und Ausschlüsse hängen daran. Test: tests/exercise-db.test.mjs.
// ---------------------------------------------------------------------------------------------------------------
/** @type {Array<[string, string, string, number, string, string, string]>} */
const LEGACY = [
  ["01", "Butterfly / Pec-Deck", "weight", 2.5, "brust", "Mittlere Brust", "gym"],
  ["02", "Brustpresse gerade", "weight", 2.5, "brust", "Mittlere Brust", "gym"],
  ["03", "Brustpresse schräg (obere Brust)", "weight", 2.5, "brust", "Obere Brust", "gym"],
  ["04", "Kabelzug obere Brust (unten → oben)", "weight", 2.5, "brust", "Obere Brust", "gym"],
  ["05", "Hammer Curls", "weight", 1, "arme", "Bizeps", "db"],
  ["06", "Preacher Curls (Scott-Curls)", "weight", 2.5, "arme", "Bizeps", "gym"],
  ["07", "Rudern am Gerät, breiter Griff", "weight", 2.5, "ruecken", "Dicke (Mitte)", "gym"],
  ["08", "Latzug, breiter Griff", "weight", 2.5, "ruecken", "Breite (Latissimus)", "gym"],
  ["09", "Rückenstrecker", "weight", 2.5, "ruecken", "Unterer Rücken", "gym"],
  ["10", "Einarmiges Kurzhantelrudern", "weight", 1, "ruecken", "Dicke (Mitte)", "db bench"],
  ["11", "Trizepsdrücken Kabel mit Seil", "weight", 2.5, "arme", "Trizeps", "gym"],
  ["12", "Einarmiges Trizepsstrecken über Kopf (KH)", "weight", 1, "arme", "Trizeps", "db"],
  ["13", "Trizepsstrecken über Kopf (SZ-Stange)", "weight", 2.5, "arme", "Trizeps", "bb"],
  ["14", "Beinpresse", "weight", 2.5, "beine", "Vorderer Oberschenkel", "gym"],
  ["15", "Beinstrecker", "weight", 2.5, "beine", "Vorderer Oberschenkel", "gym"],
  ["16", "Beinbeuger liegend", "weight", 2.5, "beine", "Hinterer Oberschenkel", "gym"],
  ["17", "Beinbeuger sitzend", "weight", 2.5, "beine", "Hinterer Oberschenkel", "gym"],
  ["18", "Wadenheben Maschine", "weight", 2.5, "beine", "Waden", "gym"],
  ["19", "Crunches", "reps", 2.5, "bauch", "Gerader Bauch", ""],
  ["20", "Beinheben", "reps", 2.5, "bauch", "Unterer Bauch", ""],
  ["21", "Schulterpresse", "weight", 2.5, "schultern", "Vordere Schulter", "gym"],
  ["22", "Seitheben an der Maschine", "weight", 2.5, "schultern", "Seitliche Schulter", "gym"],
  ["23", "Butterfly Reverse (hintere Schulter)", "weight", 2.5, "schultern", "Hintere Schulter", "gym"],
  ["24", "Shrugs Multipresse", "weight", 2.5, "schultern", "Nacken", "gym"],
  ["25", "Trizepsdrücken Kabel SZ, Reverse-Griff", "weight", 2.5, "arme", "Trizeps", "gym"],
  ["26", "Einarmiges Trizepsstrecken über Kopf sitzend (KH)", "weight", 1, "arme", "Trizeps", "db"],
  ["27", "Laufband", "cardio", 2.5, "cardio", "Ausdauer", "tread"],
  ["28", "Crosstrainer", "cardio", 2.5, "cardio", "Ausdauer", "cross"],
  ["29", "Fahrrad-Ergometer", "cardio", 2.5, "cardio", "Ausdauer", "bike"],
  ["30", "Bankdrücken (Langhantel)", "weight", 2.5, "brust", "Mittlere Brust", "bb bench"],
  ["31", "Schrägbankdrücken (Kurzhanteln)", "weight", 1, "brust", "Obere Brust", "db bench"],
  ["32", "Kurzhantel-Bankdrücken", "weight", 1, "brust", "Mittlere Brust", "db bench"],
  ["33", "Dips an Barren", "reps", 2.5, "brust", "Untere Brust", "dip"],
  ["34", "Liegestütze", "reps", 2.5, "brust", "Mittlere Brust", ""],
  ["35", "Kniebeugen (Langhantel)", "weight", 2.5, "beine", "Vorderer Oberschenkel", "bb"],
  ["36", "Front Squats", "weight", 2.5, "beine", "Vorderer Oberschenkel", "bb"],
  ["37", "Ausfallschritte mit Kurzhanteln", "weight", 1, "beine", "Vorderer Oberschenkel", "db"],
  ["38", "Rumänisches Kreuzheben", "weight", 2.5, "beine", "Hinterer Oberschenkel", "bb"],
  ["39", "Kreuzheben", "weight", 2.5, "ruecken", "Unterer Rücken", "bb"],
  ["40", "Hip Thrusts", "weight", 2.5, "beine", "Po (Gesäß)", "bb bench"],
  ["41", "Abduktoren-Maschine", "weight", 2.5, "beine", "Po (Gesäß)", "gym"],
  ["42", "Adduktoren-Maschine", "weight", 2.5, "beine", "Innenschenkel", "gym"],
  ["43", "Klimmzüge", "reps", 2.5, "ruecken", "Breite (Latissimus)", "bar"],
  ["44", "Kabelrudern sitzend", "weight", 2.5, "ruecken", "Dicke (Mitte)", "gym"],
  ["45", "Langhantelrudern vorgebeugt", "weight", 2.5, "ruecken", "Dicke (Mitte)", "bb"],
  ["46", "T-Bar Rudern", "weight", 2.5, "ruecken", "Dicke (Mitte)", "gym"],
  ["47", "Face Pulls", "weight", 2.5, "schultern", "Hintere Schulter", "gym"],
  ["48", "Überzüge am Kabel", "weight", 2.5, "ruecken", "Breite (Latissimus)", "gym"],
  ["49", "Military Press", "weight", 2.5, "schultern", "Vordere Schulter", "bb"],
  ["50", "Arnold Press", "weight", 1, "schultern", "Vordere Schulter", "db"],
  ["51", "Frontheben", "weight", 1, "schultern", "Vordere Schulter", "db"],
  ["52", "Aufrechtes Rudern", "weight", 2.5, "schultern", "Seitliche Schulter", "bb"],
  ["53", "Langhantel-Curls", "weight", 2.5, "arme", "Bizeps", "bb"],
  ["54", "SZ-Curls", "weight", 2.5, "arme", "Bizeps", "bb"],
  ["55", "Kurzhantel-Curls", "weight", 1, "arme", "Bizeps", "db"],
  ["56", "Konzentrationscurls", "weight", 1, "arme", "Bizeps", "db"],
  ["57", "Kabelcurls", "weight", 2.5, "arme", "Bizeps", "gym"],
  ["58", "Schrägbank-Curls", "weight", 1, "arme", "Bizeps", "db bench"],
  ["59", "Trizepsdrücken am Kabel", "weight", 2.5, "arme", "Trizeps", "gym"],
  ["60", "French Press", "weight", 2.5, "arme", "Trizeps", "bb bench"],
  ["61", "Überkopf-Trizepsstrecken", "weight", 2.5, "arme", "Trizeps", "db"],
  ["62", "Trizeps-Kickbacks", "weight", 1, "arme", "Trizeps", "db"],
  ["63", "Enges Bankdrücken", "weight", 2.5, "arme", "Trizeps", "bb bench"],
  ["64", "Bankdips", "reps", 2.5, "arme", "Trizeps", "bench"],
  ["65", "Plank", "reps", 2.5, "bauch", "Stabilität", ""],
  ["66", "Seitstütz", "reps", 2.5, "bauch", "Seitlicher Bauch", ""],
  ["67", "Russian Twists", "reps", 2.5, "bauch", "Seitlicher Bauch", ""],
  ["68", "Mountain Climbers", "reps", 2.5, "bauch", "Stabilität", ""],
  ["69", "Ab Wheel Rollouts", "reps", 2.5, "bauch", "Gerader Bauch", "gym"],
  ["70", "Rudergerät", "cardio", 2.5, "cardio", "Ausdauer", "rower"],
  ["71", "Seilspringen", "cardio", 2.5, "cardio", "Ausdauer", "rope"],
  ["72", "Goblet Squats", "weight", 1, "beine", "Vorderer Oberschenkel", "db"],
  ["73", "Hackenschmidt-Kniebeugen", "weight", 2.5, "beine", "Vorderer Oberschenkel", "gym"],
  ["74", "Step-ups", "weight", 1, "beine", "Po (Gesäß)", "db"],
  ["75", "Kettlebell Swings", "weight", 2, "beine", "Po (Gesäß)", "kb"],
  ["76", "Good Mornings", "weight", 2.5, "ruecken", "Unterer Rücken", "bb"],
  ["77", "Unterarmcurls", "weight", 1, "arme", "Unterarme", "db"],
  ["78", "Superman", "reps", 2.5, "ruecken", "Unterer Rücken", ""],
  ["79", "Hüftstrecken am Kabel", "weight", 2.5, "beine", "Po (Gesäß)", "gym"],
  ["80", "Sumo-Kniebeugen", "weight", 1, "beine", "Innenschenkel", "db"],
  ["81", "Pallof Press", "weight", 2.5, "bauch", "Stabilität", "band"],
  ["82", "Farmers Walk", "weight", 1, "arme", "Unterarme", "db"],
  ["83", "Treppensteigen", "cardio", 2.5, "cardio", "Ausdauer", "gym"],
  ["84", "Box Jumps", "reps", 2.5, "beine", "Vorderer Oberschenkel", "gym"],
  ["85", "Fahrradcrunches", "reps", 2.5, "bauch", "Seitlicher Bauch", ""],
  ["86", "Schrägbankdrücken Langhantel", "weight", 2.5, "brust", "Obere Brust", "bb bench"],
  ["87", "Schrägbank-Fliegende", "weight", 1, "brust", "Obere Brust", "db bench"],
  ["88", "Fliegende Kurzhantel", "weight", 1, "brust", "Mittlere Brust", "db bench"],
  ["89", "Klimmzüge Untergriff", "reps", 2.5, "ruecken", "Breite (Latissimus)", "bar"],
  ["90", "Sumo-Kreuzheben", "weight", 2.5, "beine", "Po (Gesäß)", "bb"],
  ["91", "Kurzhantelrudern beidarmig vorgebeugt", "weight", 1, "ruecken", "Dicke (Mitte)", "db"],
  ["92", "Kniebeugen Multipresse", "weight", 2.5, "beine", "Vorderer Oberschenkel", "gym"],
  ["93", "Ausfallschritte Langhantel", "weight", 2.5, "beine", "Vorderer Oberschenkel", "bb"],
  ["94", "Reverse Fliegende Kurzhantel", "weight", 1, "schultern", "Hintere Schulter", "db"],
  ["95", "Battle Ropes", "cardio", 2.5, "cardio", "Ausdauer", "gym"],
];

// ---------------------------------------------------------------------------------------------------------------
// META je Alt-Nummer (Entwurf, fachlich ungeprüft):
// [exerciseId, familyId, Muster (primär/sekundär…), Seitenmodus, Muskelrollen, Ausstattung, Last, Skill, Stabilität, Ziel, Zusatz]
// Seitenmodus bi|ps|alt|unk · Last te|ph|md|bw|bwx|as|band|na|unk · Skill/Stabilität l|m|h|u · Ziel r|h|c|k
// Muskelrollen 'kurz:p|s|st' · Ausstattung: '|' = ODER, '+' = UND, '*n' = Stückzahl, '!' = Sicherheitsausstattung, '@' = Aufsatz
// Zusatz: m = Bildstatus (Standard matches_variant), map = Zuordnungsstatus (Standard one_to_one), gate = Intensitätsklasse offen
// (M11 HIIT-02/03), note = Kurzbefund.
// ---------------------------------------------------------------------------------------------------------------
/** @type {Record<string, any[]>} */
const META = {
  '01': ['pec_deck_fly', 'chest_fly', 'shoulder_horizontal_adduction', 'bi', 'pec:p dA:s', 'pec_deck_machine', 'md', 'l', 'l', 'r'],
  '02': ['chest_press_machine_flat', 'chest_press', 'horizontal_push', 'bi', 'pec:p dA:s tri:s', 'chest_press_machine', 'md', 'l', 'l', 'r'],
  '03': ['chest_press_machine_incline', 'chest_press', 'horizontal_push', 'bi', 'pec:p dA:p tri:s', 'chest_press_machine_incline', 'md', 'l', 'l', 'r', { m: 'needs_review', note: 'Bild: Gerätewinkel laut Bildübersicht abweichend' }],
  '04': ['cable_fly_low_to_high', 'chest_fly', 'shoulder_horizontal_adduction', 'bi', 'pec:p dA:s', 'cable_station', 'md', 'm', 'm', 'r'],
  '05': ['hammer_curl_dumbbell', 'hammer_curl', 'elbow_flexion', 'bi', 'brr:p bra:p bi:s', 'dumbbell*2', 'ph', 'l', 'l', 'r'],
  '06': ['preacher_curl', 'biceps_curl', 'elbow_flexion', 'bi', 'bi:p bra:s', 'preacher_bench+ez_bar|preacher_curl_machine', 'unk', 'l', 'l', 'r', { note: 'Last hängt von der Variante ab (Stange/Maschine)' }],
  '07': ['machine_row_wide_grip', 'horizontal_row', 'horizontal_pull', 'bi', 'lat:p trM:p rh:p dP:s bi:s', 'row_machine', 'md', 'l', 'l', 'r'],
  '08': ['lat_pulldown_wide_grip', 'lat_pulldown', 'vertical_pull', 'bi', 'lat:p tm:s bi:s rh:s trL:s', 'lat_pulldown_station', 'md', 'l', 'l', 'r'],
  '09': ['back_extension', 'back_extension', 'spinal_extension/hip_extension', 'bi', 'es:p gmax:s h:s', 'back_extension_bench|back_extension_machine', 'unk', 'l', 'm', 'r', { m: 'needs_review', map: 'split_required', note: 'Variante (Bank/Maschine) offen' }],
  '10': ['one_arm_dumbbell_row', 'horizontal_row', 'horizontal_pull', 'ps', 'lat:p trM:p rh:p dP:s bi:s', 'dumbbell*1+bench_flat', 'ph', 'l', 'm', 'r'],
  '11': ['triceps_pushdown_rope', 'triceps_pushdown', 'elbow_extension', 'bi', 'tri:p', 'cable_station+cable_attachment_rope@', 'md', 'l', 'l', 'r'],
  '12': ['overhead_triceps_extension_dumbbell_one_arm', 'overhead_triceps_extension', 'elbow_extension', 'ps', 'tri:p', 'dumbbell*1', 'ph', 'l', 'm', 'r'],
  '13': ['overhead_triceps_extension_ez_bar', 'overhead_triceps_extension', 'elbow_extension', 'bi', 'tri:p', 'ez_bar', 'te', 'm', 'm', 'r'],
  '14': ['leg_press', 'leg_press', 'knee_dominant', 'bi', 'q:p gmax:s add:s', 'leg_press_machine', 'md', 'l', 'l', 'r'],
  '15': ['leg_extension', 'leg_extension', 'knee_extension', 'bi', 'q:p', 'leg_extension_machine', 'md', 'l', 'l', 'r'],
  '16': ['leg_curl_lying', 'leg_curl', 'knee_flexion', 'bi', 'h:p gas:s', 'leg_curl_machine_lying', 'md', 'l', 'l', 'r'],
  '17': ['leg_curl_seated', 'leg_curl', 'knee_flexion', 'bi', 'h:p', 'leg_curl_machine_seated', 'md', 'l', 'l', 'r'],
  '18': ['calf_raise_machine', 'calf_raise', 'ankle_plantarflexion', 'bi', 'gas:p sol:p', 'calf_raise_machine', 'md', 'l', 'l', 'r', { m: 'needs_review', map: 'split_required', note: 'Bilder zeigen sitzend (m) und stehend (w)' }],
  '19': ['crunch', 'crunch', 'trunk_flexion', 'bi', 'ra:p obl:s', '', 'bw', 'l', 'l', 'r'],
  '20': ['leg_raise', 'leg_raise', 'trunk_flexion', 'bi', 'ra:p hf:p obl:s', '', 'bw', 'm', 'm', 'r', { map: 'split_required', note: 'liegend/hängend offen' }],
  '21': ['shoulder_press_machine', 'shoulder_press', 'vertical_push', 'bi', 'dA:p dL:s tri:s', 'shoulder_press_machine', 'md', 'l', 'l', 'r'],
  '22': ['lateral_raise_machine', 'lateral_raise', 'shoulder_abduction', 'bi', 'dL:p trU:s', 'lateral_raise_machine', 'md', 'l', 'l', 'r', { m: 'conflict', map: 'split_required', note: 'Bild zeigt Kurzhanteln → passende Variante lateral_raise_dumbbell' }],
  '23': ['reverse_fly_machine', 'reverse_fly', 'shoulder_horizontal_abduction', 'bi', 'dP:p rh:s trM:s', 'reverse_fly_machine', 'md', 'l', 'l', 'r'],
  '24': ['shrug_smith_machine', 'shrug', 'scapular_elevation', 'bi', 'trU:p', 'smith_machine', 'unk', 'l', 'l', 'r', { m: 'conflict', map: 'split_required', note: 'Bild zeigt freie Langhantel → passende Variante shrug_barbell' }],
  '25': ['triceps_pushdown_ez_reverse_grip', 'triceps_pushdown', 'elbow_extension', 'bi', 'tri:p', 'cable_station+cable_attachment_ez_bar@', 'md', 'l', 'l', 'r', { m: 'needs_review', note: 'Griffdarstellung laut Bildübersicht abweichend' }],
  '26': ['overhead_triceps_extension_dumbbell_one_arm_seated', 'overhead_triceps_extension', 'elbow_extension', 'ps', 'tri:p', 'dumbbell*1', 'ph', 'l', 'l', 'r', { m: 'needs_review', note: 'Beinahe-Duplikat zu 12 (nur Position)' }],
  '27': ['treadmill', 'treadmill', 'locomotion_cardio', 'bi', '', 'treadmill', 'na', 'l', 'l', 'c', { cat: 'cardio', map: 'split_required', note: 'Gehen und Laufen nicht getrennt → Varianten treadmill_walk/treadmill_run', cardio: ['treadmill', 'indoor', 'variant_dependent'] }],
  '28': ['elliptical', 'elliptical', 'locomotion_cardio', 'bi', '', 'elliptical', 'na', 'l', 'l', 'c', { cat: 'cardio', cardio: ['elliptical', 'indoor', 'low'] }],
  '29': ['stationary_bike', 'stationary_bike', 'locomotion_cardio', 'bi', '', 'stationary_bike', 'na', 'l', 'l', 'c', { cat: 'cardio', m: 'needs_review', map: 'split_required', note: 'Bild zeigt aufrechtes statt Sitzergometer', cardio: ['stationary_bike', 'indoor', 'low'] }],
  '30': ['bench_press_barbell', 'bench_press', 'horizontal_push', 'bi', 'pec:p dA:s tri:s', 'barbell+bench_flat+squat_rack!', 'te', 'm', 'm', 'r'],
  '31': ['incline_press_dumbbell', 'incline_press', 'horizontal_push', 'bi', 'pec:p dA:p tri:s', 'dumbbell*2+bench_adjustable', 'ph', 'm', 'm', 'r'],
  '32': ['bench_press_dumbbell', 'bench_press', 'horizontal_push', 'bi', 'pec:p dA:s tri:s', 'dumbbell*2+bench_flat', 'ph', 'm', 'm', 'r'],
  '33': ['dips_parallel_bars', 'dips', 'vertical_push', 'bi', 'pec:p tri:p dA:s', 'dip_station', 'bw', 'm', 'm', 'r'],
  '34': ['pushup', 'pushup', 'horizontal_push', 'bi', 'pec:p tri:s dA:s ra:st tva:st', '', 'bw', 'l', 'm', 'r'],
  '35': ['back_squat_barbell', 'squat', 'knee_dominant', 'bi', 'q:p gmax:p add:s es:st', 'barbell+squat_rack!', 'te', 'h', 'h', 'r'],
  '36': ['front_squat_barbell', 'squat', 'knee_dominant', 'bi', 'q:p gmax:s es:st', 'barbell+squat_rack!', 'te', 'h', 'h', 'r'],
  '37': ['lunge_dumbbell', 'lunge', 'knee_dominant', 'unk', 'q:p gmax:p add:s', 'dumbbell*2', 'ph', 'm', 'm', 'r', { note: 'Seitenmodus (abwechselnd/je Seite) offen' }],
  '38': ['romanian_deadlift_barbell', 'deadlift', 'hip_hinge', 'bi', 'h:p gmax:p es:s', 'barbell', 'te', 'm', 'm', 'r'],
  '39': ['deadlift_barbell', 'deadlift', 'hip_hinge', 'bi', 'gmax:p h:p es:p q:s trU:s ff:st', 'barbell', 'te', 'h', 'm', 'r'],
  '40': ['hip_thrust_barbell', 'hip_thrust', 'hip_extension', 'bi', 'gmax:p h:s', 'barbell+bench_flat', 'te', 'm', 'm', 'r'],
  '41': ['hip_abduction_machine', 'hip_abduction', 'hip_abduction', 'bi', 'gmed:p gmin:s', 'abductor_machine', 'md', 'l', 'l', 'r'],
  '42': ['hip_adduction_machine', 'hip_adduction', 'hip_adduction', 'bi', 'add:p', 'adductor_machine', 'md', 'l', 'l', 'r'],
  '43': ['pullup', 'pullup', 'vertical_pull', 'bi', 'lat:p tm:s bi:s trL:s rh:s', 'pullup_bar', 'bw', 'h', 'm', 'r'],
  '44': ['cable_row_seated', 'horizontal_row', 'horizontal_pull', 'bi', 'lat:p trM:p rh:p bi:s dP:s', 'cable_station', 'md', 'l', 'l', 'r'],
  '45': ['barbell_row_bent_over', 'horizontal_row', 'horizontal_pull', 'bi', 'lat:p trM:p rh:p dP:s bi:s es:st', 'barbell', 'te', 'm', 'm', 'r'],
  '46': ['tbar_row', 'horizontal_row', 'horizontal_pull', 'bi', 'lat:p trM:p rh:p dP:s bi:s es:st', 'tbar_row_station', 'unk', 'm', 'm', 'r'],
  '47': ['face_pull', 'face_pull', 'shoulder_horizontal_abduction/shoulder_rotation_external', 'bi', 'dP:p trM:s rh:s rc:s', 'cable_station+cable_attachment_rope@|resistance_band', 'unk', 'l', 'l', 'r'],
  '48': ['cable_pullover', 'pullover', 'shoulder_extension', 'bi', 'lat:p tm:s tri:s', 'cable_station', 'md', 'm', 'm', 'r', { m: 'needs_review', map: 'split_required', note: 'Überzug vs. Straight-Arm-Pulldown offen' }],
  '49': ['overhead_press_barbell', 'shoulder_press', 'vertical_push', 'bi', 'dA:p dL:s tri:s es:st', 'barbell+squat_rack!', 'te', 'm', 'h', 'r'],
  '50': ['arnold_press', 'shoulder_press', 'vertical_push', 'bi', 'dA:p dL:s tri:s', 'dumbbell*2', 'ph', 'm', 'm', 'r'],
  '51': ['front_raise_dumbbell', 'front_raise', 'shoulder_flexion', 'bi', 'dA:p', 'dumbbell*2', 'ph', 'l', 'l', 'r'],
  '52': ['upright_row_barbell', 'upright_row', 'shoulder_abduction/scapular_elevation', 'bi', 'dL:p trU:p', 'barbell|ez_bar', 'te', 'm', 'l', 'r'],
  '53': ['barbell_curl', 'biceps_curl', 'elbow_flexion', 'bi', 'bi:p bra:s brr:s', 'barbell', 'te', 'l', 'l', 'r'],
  '54': ['ez_bar_curl', 'biceps_curl', 'elbow_flexion', 'bi', 'bi:p bra:s brr:s', 'ez_bar', 'te', 'l', 'l', 'r'],
  '55': ['dumbbell_curl', 'biceps_curl', 'elbow_flexion', 'unk', 'bi:p bra:s brr:s', 'dumbbell*2', 'ph', 'l', 'l', 'r', { note: 'gleichzeitig/abwechselnd offen' }],
  '56': ['concentration_curl', 'biceps_curl', 'elbow_flexion', 'ps', 'bi:p bra:s', 'dumbbell*1', 'ph', 'l', 'l', 'r'],
  '57': ['cable_curl', 'biceps_curl', 'elbow_flexion', 'bi', 'bi:p bra:s brr:s', 'cable_station', 'md', 'l', 'l', 'r'],
  '58': ['incline_dumbbell_curl', 'biceps_curl', 'elbow_flexion', 'bi', 'bi:p bra:s', 'dumbbell*2+bench_adjustable', 'ph', 'l', 'l', 'r'],
  '59': ['triceps_pushdown', 'triceps_pushdown', 'elbow_extension', 'bi', 'tri:p', 'cable_station', 'md', 'l', 'l', 'r', { m: 'needs_review', map: 'merge_candidate', note: 'Aufsatz nicht benannt (Beinahe-Duplikat zu 11)' }],
  '60': ['skull_crusher_ez_bar', 'lying_triceps_extension', 'elbow_extension', 'bi', 'tri:p', 'ez_bar+bench_flat', 'te', 'm', 'm', 'r', { note: 'Alt-Name French Press; Bild zeigt liegende Variante' }],
  '61': ['overhead_triceps_extension_dumbbell', 'overhead_triceps_extension', 'elbow_extension', 'bi', 'tri:p', 'dumbbell*1', 'te', 'l', 'm', 'r', { map: 'merge_candidate', note: 'Gerät/Position im Namen offen (Beinahe-Duplikat 12/26)' }],
  '62': ['triceps_kickback_dumbbell', 'triceps_kickback', 'elbow_extension', 'unk', 'tri:p', 'dumbbell*1', 'ph', 'l', 'l', 'r'],
  '63': ['close_grip_bench_press', 'bench_press', 'horizontal_push', 'bi', 'tri:p pec:p dA:s', 'barbell+bench_flat+squat_rack!', 'te', 'm', 'm', 'r'],
  '64': ['bench_dips', 'dips', 'elbow_extension', 'bi', 'tri:p pec:s dA:s', 'bench_flat', 'bw', 'l', 'm', 'r'],
  '65': ['plank', 'plank', 'anti_extension', 'bi', 'ra:p tva:p obl:s', '', 'bw', 'l', 'm', 'h', { note: 'Alt-Typ reps, Ziel eigentlich Haltezeit' }],
  '66': ['side_plank', 'side_plank', 'anti_lateral_flexion', 'ps', 'obl:p ql:s tva:s gmed:s', '', 'bw', 'l', 'm', 'h', { note: 'Alt-Typ reps, Ziel eigentlich Haltezeit' }],
  '67': ['russian_twist', 'russian_twist', 'trunk_rotation', 'alt', 'obl:p ra:s', '', 'bw', 'l', 'm', 'r', { note: 'mit/ohne Zusatzlast offen' }],
  '68': ['mountain_climber', 'mountain_climber', 'anti_extension/locomotion_cardio', 'alt', 'ra:p hf:s q:s dA:st', '', 'bw', 'l', 'm', 'r', { gate: true }],
  '69': ['ab_wheel_rollout', 'ab_wheel_rollout', 'anti_extension', 'bi', 'ra:p tva:p lat:s', 'ab_wheel', 'bw', 'm', 'h', 'r', { note: 'Alt: needs gym, Bauchroller ist auch Heimgerät' }],
  '70': ['rowing_ergometer', 'rowing_ergometer', 'locomotion_cardio', 'bi', '', 'rowing_ergometer', 'na', 'm', 'l', 'c', { cat: 'cardio', cardio: ['rowing_ergometer', 'indoor', 'low'] }],
  '71': ['jump_rope', 'jump_rope', 'locomotion_cardio/jump', 'bi', '', 'jump_rope', 'na', 'm', 'm', 'c', { cat: 'cardio', gate: true, cardio: ['jump_rope', 'indoor_or_outdoor', 'high'] }],
  '72': ['goblet_squat', 'squat', 'knee_dominant', 'bi', 'q:p gmax:s', 'dumbbell*1|kettlebell*1', 'te', 'l', 'm', 'r'],
  '73': ['hack_squat_machine', 'squat', 'knee_dominant', 'bi', 'q:p gmax:s', 'hack_squat_machine', 'md', 'l', 'l', 'r'],
  '74': ['step_up_dumbbell', 'step_up', 'knee_dominant', 'ps', 'q:p gmax:p', 'dumbbell*2+plyo_box|dumbbell*2+bench_flat', 'ph', 'm', 'm', 'r', { note: 'Alt: Kiste/Bank fehlte in der Ausstattung' }],
  '75': ['kettlebell_swing', 'kettlebell_swing', 'hip_hinge', 'unk', 'gmax:p h:p es:s', 'kettlebell*1', 'te', 'h', 'm', 'r', { gate: true, map: 'split_required', note: 'Bild einarmig, Variante offen' }],
  '76': ['good_morning', 'good_morning', 'hip_hinge', 'bi', 'h:p es:p gmax:s', 'barbell+squat_rack!', 'te', 'h', 'm', 'r'],
  '77': ['wrist_curl_dumbbell', 'wrist_curl', 'wrist_flexion', 'bi', 'ff:p', 'dumbbell*2', 'ph', 'l', 'l', 'r'],
  '78': ['superman', 'superman', 'spinal_extension', 'bi', 'es:p gmax:s', '', 'bw', 'l', 'l', 'r'],
  '79': ['cable_glute_kickback', 'glute_kickback', 'hip_extension', 'ps', 'gmax:p h:s', 'cable_station+cable_attachment_ankle_strap@', 'md', 'l', 'm', 'r', { note: 'Alt-Name Hüftstrecken, Bild Kickback' }],
  '80': ['sumo_squat_dumbbell', 'squat', 'knee_dominant', 'bi', 'q:p add:p gmax:s', 'dumbbell*1', 'te', 'l', 'm', 'r'],
  '81': ['pallof_press', 'pallof_press', 'anti_rotation', 'ps', 'obl:p tva:p ra:s', 'resistance_band|cable_station', 'unk', 'l', 'm', 'r', { note: 'Alt-Typ weight; Band- oder Kabellast' }],
  '82': ['farmers_walk', 'carry', 'carry', 'bi', 'ff:p trU:p ql:s obl:s tva:st', 'dumbbell*2', 'ph', 'l', 'm', 'k', { note: 'Ziel Strecke/Zeit im Alt-Modell nicht abbildbar' }],
  '83': ['stair_climber', 'stair_climber', 'locomotion_cardio', 'bi', '', 'stair_climber', 'na', 'l', 'l', 'c', { cat: 'cardio', gate: true, cardio: ['stair_climber', 'indoor', 'moderate'] }],
  '84': ['box_jump', 'box_jump', 'jump', 'bi', 'q:p gmax:p gas:s', 'plyo_box', 'bw', 'h', 'm', 'r', { gate: true }],
  '85': ['bicycle_crunch', 'crunch', 'trunk_rotation/trunk_flexion', 'alt', 'obl:p ra:p hf:s', '', 'bw', 'l', 'l', 'r'],
  '86': ['incline_bench_press_barbell', 'incline_press', 'horizontal_push', 'bi', 'pec:p dA:p tri:s', 'barbell+bench_adjustable+squat_rack!', 'te', 'm', 'm', 'r'],
  '87': ['incline_fly_dumbbell', 'chest_fly', 'shoulder_horizontal_adduction', 'bi', 'pec:p dA:s', 'dumbbell*2+bench_adjustable', 'ph', 'm', 'm', 'r'],
  '88': ['fly_dumbbell', 'chest_fly', 'shoulder_horizontal_adduction', 'bi', 'pec:p dA:s', 'dumbbell*2+bench_flat', 'ph', 'm', 'm', 'r'],
  '89': ['chinup', 'pullup', 'vertical_pull', 'bi', 'lat:p bi:p tm:s', 'pullup_bar', 'bw', 'h', 'm', 'r'],
  '90': ['sumo_deadlift', 'deadlift', 'hip_hinge', 'bi', 'gmax:p q:s add:s h:s es:s', 'barbell', 'te', 'h', 'm', 'r'],
  '91': ['two_dumbbell_row_bent_over', 'horizontal_row', 'horizontal_pull', 'bi', 'lat:p trM:p rh:p dP:s bi:s es:st', 'dumbbell*2', 'ph', 'm', 'm', 'r'],
  '92': ['smith_machine_squat', 'squat', 'knee_dominant', 'bi', 'q:p gmax:s', 'smith_machine', 'unk', 'l', 'l', 'r', { note: 'Stangengewicht der Multipresse gerätespezifisch' }],
  '93': ['lunge_barbell', 'lunge', 'knee_dominant', 'unk', 'q:p gmax:p add:s', 'barbell+squat_rack!', 'te', 'h', 'h', 'r'],
  '94': ['reverse_fly_dumbbell', 'reverse_fly', 'shoulder_horizontal_abduction', 'bi', 'dP:p rh:s trM:s', 'dumbbell*2', 'ph', 'l', 'm', 'r'],
  '95': ['battle_ropes', 'battle_ropes', 'locomotion_cardio', 'bi', '', 'battle_rope', 'na', 'm', 'm', 'c', { cat: 'cardio', gate: true, cardio: ['battle_ropes', 'indoor', 'low'] }],
};

// Externe Bildvorlage (Free Exercise DB) je Alt-Nummer – nur Herkunftsangabe, nie Identität.
/** @type {Record<string, string>} */
const EXTERNAL_MEDIA = { '30': 'Barbell_Bench_Press_-_Medium_Grip', '31': 'Incline_Dumbbell_Press', '32': 'Dumbbell_Bench_Press', '33': 'Dips_-_Chest_Version', '34': 'Pushups', '35': 'Barbell_Squat', '36': 'Front_Barbell_Squat', '37': 'Dumbbell_Lunges', '38': 'Romanian_Deadlift', '39': 'Barbell_Deadlift', '40': 'Barbell_Hip_Thrust', '41': 'Thigh_Abductor', '42': 'Thigh_Adductor', '43': 'Pullups', '44': 'Seated_Cable_Rows', '45': 'Bent_Over_Barbell_Row', '46': 'T-Bar_Row_with_Handle', '47': 'Face_Pull', '48': 'Straight-Arm_Pulldown', '49': 'Standing_Military_Press', '50': 'Arnold_Dumbbell_Press', '51': 'Front_Dumbbell_Raise', '52': 'Upright_Barbell_Row', '53': 'Barbell_Curl', '54': 'EZ-Bar_Curl', '55': 'Dumbbell_Bicep_Curl', '56': 'Concentration_Curls', '57': 'Standing_Biceps_Cable_Curl', '58': 'Incline_Dumbbell_Curl', '59': 'Triceps_Pushdown', '60': 'EZ-Bar_Skullcrusher', '61': 'Seated_Triceps_Press', '62': 'Tricep_Dumbbell_Kickback', '63': 'Close-Grip_Barbell_Bench_Press', '64': 'Dips_-_Triceps_Version', '65': 'Plank', '66': 'Side_Bridge', '67': 'Russian_Twist', '68': 'Mountain_Climbers', '69': 'Barbell_Ab_Rollout_-_On_Knees', '70': 'Rowing_Stationary', '71': 'Rope_Jumping', '72': 'Goblet_Squat', '73': 'Hack_Squat', '74': 'Dumbbell_Step_Ups', '75': 'One-Arm_Kettlebell_Swings', '76': 'Good_Morning', '77': 'Seated_Dumbbell_Palms-Up_Wrist_Curl', '78': 'Superman', '79': 'One-Legged_Cable_Kickback', '80': 'Plie_Dumbbell_Squat', '81': 'Pallof_Press', '82': 'Farmers_Walk', '83': 'Stairmaster', '84': 'Front_Box_Jump', '85': 'Air_Bike', '86': 'Barbell_Incline_Bench_Press_-_Medium_Grip', '87': 'Incline_Dumbbell_Flyes', '88': 'Dumbbell_Flyes', '89': 'Chin-Up', '90': 'Sumo_Deadlift', '91': 'Bent_Over_Two-Dumbbell_Row', '92': 'Smith_Machine_Squat', '93': 'Barbell_Lunge', '94': 'Reverse_Flyes', '95': 'Battling_Ropes' };

// ---------------------------------------------------------------------------------------------------------------
// NEU (P1): Erweiterungen für Heim, Körpergewicht, Warm-up, Mobilität, Cardio. Alle origin 'gap_candidate',
// Status 'draft', ohne eigenes Bild (Ausnahme: zwei Varianten, deren Bild bisher fälschlich der Alt-Nummer zugeordnet war).
// [exerciseId, Name, Kategorie, familyId, Muster, Seitenmodus, Muskelrollen, Ausstattung, Last, Skill, Stabilität, Ziel, Zusatz]
// Zusatz: media = vorhandenes Bild (azm:NN), variantOf = Bezugsvariante, cardio = [Modalität, Ort, Impact], warmup = Zweck, note
// ---------------------------------------------------------------------------------------------------------------
/** @type {any[][]} */
const ADDED = [
  // Varianten aus Bild-/Namenskonflikten
  ['lateral_raise_dumbbell', 'Seitheben mit Kurzhanteln', 'resistance', 'lateral_raise', 'shoulder_abduction', 'bi', 'dL:p trU:s', 'dumbbell*2', 'ph', 'l', 'l', 'r', { media: 'azm:22', variantOf: 'lateral_raise_machine', note: 'Bild azm:22 zeigt diese Variante' }],
  ['shrug_barbell', 'Shrugs Langhantel', 'resistance', 'shrug', 'scapular_elevation', 'bi', 'trU:p', 'barbell', 'te', 'l', 'l', 'r', { media: 'azm:24', variantOf: 'shrug_smith_machine', note: 'Bild azm:24 zeigt diese Variante' }],
  ['treadmill_walk', 'Laufband Gehen', 'cardio', 'treadmill', 'locomotion_cardio', 'bi', '', 'treadmill', 'na', 'l', 'l', 'c', { variantOf: 'treadmill', cardio: ['treadmill_walk', 'indoor', 'low'] }],
  ['treadmill_run', 'Laufband Laufen', 'cardio', 'treadmill', 'locomotion_cardio', 'bi', '', 'treadmill', 'na', 'm', 'l', 'c', { variantOf: 'treadmill', cardio: ['treadmill_run', 'indoor', 'high'] }],
  ['stationary_bike_upright', 'Ergometer aufrecht', 'cardio', 'stationary_bike', 'locomotion_cardio', 'bi', '', 'stationary_bike', 'na', 'l', 'l', 'c', { variantOf: 'stationary_bike', cardio: ['stationary_bike_upright', 'indoor', 'low'] }],
  ['stationary_bike_recumbent', 'Sitzergometer', 'cardio', 'stationary_bike', 'locomotion_cardio', 'bi', '', 'stationary_bike', 'na', 'l', 'l', 'c', { variantOf: 'stationary_bike', cardio: ['stationary_bike_recumbent', 'indoor', 'low'] }],
  // Körpergewicht / Heim – Beine und Po
  ['squat_bodyweight', 'Kniebeugen Körpergewicht', 'resistance', 'squat', 'knee_dominant', 'bi', 'q:p gmax:p add:s', '', 'bw', 'l', 'm', 'r'],
  ['reverse_lunge_bodyweight', 'Ausfallschritte rückwärts Körpergewicht', 'resistance', 'lunge', 'knee_dominant', 'unk', 'q:p gmax:p add:s', '', 'bw', 'm', 'm', 'r'],
  ['split_squat_bodyweight', 'Split Squats Körpergewicht', 'resistance', 'lunge', 'knee_dominant', 'ps', 'q:p gmax:p', '', 'bw', 'm', 'm', 'r'],
  ['bulgarian_split_squat_dumbbell', 'Bulgarische Split Squats (Kurzhanteln)', 'resistance', 'lunge', 'knee_dominant', 'ps', 'q:p gmax:p add:s', 'dumbbell*2+bench_flat', 'ph', 'h', 'h', 'r'],
  ['glute_bridge_bodyweight', 'Glute Bridge', 'resistance', 'hip_thrust', 'hip_extension', 'bi', 'gmax:p h:s', '', 'bw', 'l', 'l', 'r'],
  ['single_leg_glute_bridge', 'Glute Bridge einbeinig', 'resistance', 'hip_thrust', 'hip_extension', 'ps', 'gmax:p h:s gmed:st', '', 'bw', 'm', 'm', 'r'],
  ['romanian_deadlift_dumbbell', 'Rumänisches Kreuzheben (Kurzhanteln)', 'resistance', 'deadlift', 'hip_hinge', 'bi', 'h:p gmax:p es:s', 'dumbbell*2', 'ph', 'm', 'm', 'r'],
  ['calf_raise_bodyweight_standing', 'Wadenheben stehend Körpergewicht', 'resistance', 'calf_raise', 'ankle_plantarflexion', 'bi', 'gas:p sol:s', '', 'bw', 'l', 'm', 'r'],
  ['calf_raise_dumbbell_standing', 'Wadenheben stehend (Kurzhantel)', 'resistance', 'calf_raise', 'ankle_plantarflexion', 'unk', 'gas:p sol:s', 'dumbbell*1', 'ph', 'l', 'm', 'r'],
  ['leg_curl_band', 'Beinbeuger mit Band', 'resistance', 'leg_curl', 'knee_flexion', 'unk', 'h:p', 'resistance_band', 'band', 'l', 'l', 'r'],
  ['hip_abduction_band', 'Abduktion mit Band', 'resistance', 'hip_abduction', 'hip_abduction', 'unk', 'gmed:p gmin:s', 'resistance_band', 'band', 'l', 'l', 'r'],
  ['tibialis_raise', 'Tibialis Raises (Zehenheben)', 'resistance', 'tibialis_raise', 'ankle_dorsiflexion', 'bi', 'tib:p', '', 'bw', 'l', 'l', 'r'],
  // Oberkörper Heim / Körpergewicht
  ['pushup_incline', 'Liegestütze erhöht (Hände auf Bank)', 'resistance', 'pushup', 'horizontal_push', 'bi', 'pec:p tri:s dA:s tva:st', 'bench_flat', 'bw', 'l', 'l', 'r'],
  ['pushup_knee', 'Liegestütze auf den Knien', 'resistance', 'pushup', 'horizontal_push', 'bi', 'pec:p tri:s dA:s', '', 'bw', 'l', 'l', 'r'],
  ['pushup_decline', 'Liegestütze Füße erhöht', 'resistance', 'pushup', 'horizontal_push', 'bi', 'pec:p dA:p tri:s tva:st', 'bench_flat', 'bw', 'm', 'm', 'r'],
  ['pullup_assisted_band', 'Klimmzüge mit Band-Unterstützung', 'resistance', 'pullup', 'vertical_pull', 'bi', 'lat:p tm:s bi:s', 'pullup_bar+resistance_band', 'as', 'm', 'm', 'r'],
  ['pullup_assisted_machine', 'Klimmzüge an der Unterstützungsmaschine', 'resistance', 'pullup', 'vertical_pull', 'bi', 'lat:p tm:s bi:s', 'assisted_pullup_machine', 'as', 'l', 'l', 'r'],
  ['band_row', 'Rudern mit Band', 'resistance', 'horizontal_row', 'horizontal_pull', 'bi', 'lat:p trM:p rh:p bi:s', 'resistance_band', 'band', 'l', 'l', 'r'],
  ['band_pull_apart', 'Band Pull-Aparts', 'resistance', 'band_pull_apart', 'shoulder_horizontal_abduction/scapular_retraction', 'bi', 'dP:p rh:p trM:s', 'resistance_band', 'band', 'l', 'l', 'r'],
  ['external_rotation_band', 'Außenrotation mit Band', 'resistance', 'external_rotation', 'shoulder_rotation_external', 'ps', 'rc:p dP:s', 'resistance_band', 'band', 'l', 'l', 'r'],
  ['external_rotation_cable', 'Außenrotation am Kabel', 'resistance', 'external_rotation', 'shoulder_rotation_external', 'ps', 'rc:p dP:s', 'cable_station', 'md', 'l', 'l', 'r'],
  ['shoulder_press_dumbbell_seated', 'Schulterdrücken sitzend (Kurzhanteln)', 'resistance', 'shoulder_press', 'vertical_push', 'bi', 'dA:p dL:s tri:s', 'dumbbell*2+bench_adjustable', 'ph', 'm', 'm', 'r'],
  ['pike_pushup', 'Pike Push-ups', 'resistance', 'shoulder_press', 'vertical_push', 'bi', 'dA:p tri:s', '', 'bw', 'm', 'm', 'r'],
  ['overhead_triceps_extension_cable', 'Trizepsstrecken über Kopf am Kabel', 'resistance', 'overhead_triceps_extension', 'elbow_extension', 'bi', 'tri:p', 'cable_station+cable_attachment_rope@', 'md', 'l', 'm', 'r'],
  ['band_biceps_curl', 'Bizepscurls mit Band', 'resistance', 'biceps_curl', 'elbow_flexion', 'bi', 'bi:p bra:s', 'resistance_band', 'band', 'l', 'l', 'r'],
  ['band_triceps_pushdown', 'Trizepsdrücken mit Band', 'resistance', 'triceps_pushdown', 'elbow_extension', 'bi', 'tri:p', 'resistance_band+pullup_bar', 'band', 'l', 'l', 'r'],
  // Rumpf
  ['dead_bug', 'Dead Bug', 'resistance', 'dead_bug', 'anti_extension', 'alt', 'ra:p tva:p', '', 'bw', 'l', 'l', 'r'],
  ['bird_dog', 'Bird Dog', 'resistance', 'bird_dog', 'anti_rotation', 'alt', 'es:p gmax:s tva:s', '', 'bw', 'l', 'm', 'r'],
  ['side_plank_knee', 'Seitstütz auf den Knien', 'resistance', 'side_plank', 'anti_lateral_flexion', 'ps', 'obl:p ql:s', '', 'bw', 'l', 'l', 'h'],
  // Warm-up (allgemein, ohne Arbeitsvolumen)
  ['warmup_walk_light', 'Aufwärmen: lockeres Gehen', 'warmup', 'warmup_general', 'general_preparation', 'bi', '', '', 'na', 'l', 'l', 'c', { warmup: 'general' }],
  ['warmup_bike_light', 'Aufwärmen: leichtes Ergometer', 'warmup', 'warmup_general', 'general_preparation', 'bi', '', 'stationary_bike', 'na', 'l', 'l', 'c', { warmup: 'general' }],
  ['warmup_elliptical_light', 'Aufwärmen: leichter Crosstrainer', 'warmup', 'warmup_general', 'general_preparation', 'bi', '', 'elliptical', 'na', 'l', 'l', 'c', { warmup: 'general' }],
  ['warmup_rower_light', 'Aufwärmen: leichtes Rudergerät', 'warmup', 'warmup_general', 'general_preparation', 'bi', '', 'rowing_ergometer', 'na', 'm', 'l', 'c', { warmup: 'general' }],
  // Mobilität (Fachentscheidung F9 offen – nur Entwurf)
  ['mobility_arm_circles', 'Armkreisen', 'mobility', 'mobility_shoulder', 'mobility', 'bi', '', '', 'na', 'l', 'l', 'r', { warmup: 'mobility' }],
  ['mobility_hip_circles', 'Hüftkreisen', 'mobility', 'mobility_hip', 'mobility', 'bi', '', '', 'na', 'l', 'm', 'r', { warmup: 'mobility' }],
  ['mobility_cat_cow', 'Katze-Kuh', 'mobility', 'mobility_spine', 'mobility', 'bi', '', '', 'na', 'l', 'l', 'r', { warmup: 'mobility' }],
  // Cardio ohne Gerät / draußen
  ['walk_outdoor', 'Gehen draußen', 'cardio', 'walk', 'locomotion_cardio', 'bi', '', '', 'na', 'l', 'l', 'c', { cardio: ['walk_outdoor', 'outdoor', 'low'] }],
  ['run_outdoor', 'Laufen draußen', 'cardio', 'run', 'locomotion_cardio', 'bi', '', '', 'na', 'm', 'm', 'c', { cardio: ['run_outdoor', 'outdoor', 'high'] }],
  ['swim_pool', 'Schwimmen', 'cardio', 'swim', 'locomotion_cardio', 'bi', '', 'pool', 'na', 'h', 'l', 'c', { cardio: ['swim_pool', 'pool', 'low'] }],
];

// ---------------------------------------------------------------------------------------------------------------
// Kanten (gerichtet, nicht transitiv, kein Lasttransfer; M05 §5, MASTER §3.2). Alle 'draft'.
// sub = Ersatz (beidseitig angelegt), prog = Progression (Gegenrichtung = Regression wird automatisch erzeugt).
// Erlaubte Gründe nur aus EDGE_REASONS – niemals medizinisch oder Schmerz.
// ---------------------------------------------------------------------------------------------------------------
const EQ = ['equipment_unavailable', 'equipment_occupied', 'preference', 'variety'];
/** @type {Array<[string, string]>} */
const SUB = [
  ['bench_press_barbell', 'bench_press_dumbbell'], ['bench_press_dumbbell', 'chest_press_machine_flat'], ['bench_press_barbell', 'chest_press_machine_flat'],
  ['incline_press_dumbbell', 'incline_bench_press_barbell'], ['incline_press_dumbbell', 'chest_press_machine_incline'],
  ['pec_deck_fly', 'fly_dumbbell'], ['pec_deck_fly', 'cable_fly_low_to_high'], ['incline_fly_dumbbell', 'cable_fly_low_to_high'],
  ['pushup', 'bench_press_dumbbell'],
  ['lat_pulldown_wide_grip', 'pullup'], ['lat_pulldown_wide_grip', 'pullup_assisted_machine'], ['lat_pulldown_wide_grip', 'pullup_assisted_band'],
  ['machine_row_wide_grip', 'cable_row_seated'], ['cable_row_seated', 'two_dumbbell_row_bent_over'], ['cable_row_seated', 'band_row'],
  ['barbell_row_bent_over', 'two_dumbbell_row_bent_over'], ['tbar_row', 'barbell_row_bent_over'], ['one_arm_dumbbell_row', 'band_row'],
  ['face_pull', 'band_pull_apart'], ['reverse_fly_machine', 'reverse_fly_dumbbell'], ['reverse_fly_dumbbell', 'band_pull_apart'],
  ['shoulder_press_machine', 'shoulder_press_dumbbell_seated'], ['shoulder_press_dumbbell_seated', 'arnold_press'], ['overhead_press_barbell', 'shoulder_press_dumbbell_seated'],
  ['lateral_raise_machine', 'lateral_raise_dumbbell'], ['shrug_smith_machine', 'shrug_barbell'], ['external_rotation_band', 'external_rotation_cable'],
  ['triceps_pushdown_rope', 'triceps_pushdown'], ['triceps_pushdown_rope', 'triceps_pushdown_ez_reverse_grip'], ['triceps_pushdown', 'band_triceps_pushdown'],
  ['overhead_triceps_extension_dumbbell_one_arm', 'overhead_triceps_extension_dumbbell'], ['overhead_triceps_extension_ez_bar', 'overhead_triceps_extension_dumbbell'],
  ['overhead_triceps_extension_dumbbell', 'overhead_triceps_extension_cable'], ['skull_crusher_ez_bar', 'overhead_triceps_extension_ez_bar'],
  ['barbell_curl', 'ez_bar_curl'], ['ez_bar_curl', 'dumbbell_curl'], ['dumbbell_curl', 'cable_curl'], ['dumbbell_curl', 'band_biceps_curl'], ['preacher_curl', 'concentration_curl'],
  ['back_squat_barbell', 'smith_machine_squat'], ['back_squat_barbell', 'hack_squat_machine'], ['back_squat_barbell', 'goblet_squat'], ['leg_press', 'hack_squat_machine'],
  ['lunge_dumbbell', 'lunge_barbell'], ['lunge_dumbbell', 'reverse_lunge_bodyweight'], ['step_up_dumbbell', 'lunge_dumbbell'],
  ['romanian_deadlift_barbell', 'romanian_deadlift_dumbbell'], ['leg_curl_lying', 'leg_curl_seated'], ['leg_curl_seated', 'leg_curl_band'],
  ['hip_thrust_barbell', 'glute_bridge_bodyweight'], ['hip_abduction_machine', 'hip_abduction_band'], ['calf_raise_machine', 'calf_raise_dumbbell_standing'],
  ['treadmill', 'walk_outdoor'], ['treadmill_run', 'run_outdoor'], ['elliptical', 'stationary_bike'], ['stationary_bike', 'rowing_ergometer'],
];
/** @type {Array<[string, string]>} */
const PROG = [
  ['pushup_knee', 'pushup'], ['pushup_incline', 'pushup'], ['pushup', 'pushup_decline'],
  ['pullup_assisted_band', 'pullup'], ['pullup_assisted_machine', 'pullup'], ['pullup', 'chinup'],
  ['squat_bodyweight', 'goblet_squat'], ['reverse_lunge_bodyweight', 'lunge_dumbbell'], ['split_squat_bodyweight', 'bulgarian_split_squat_dumbbell'],
  ['glute_bridge_bodyweight', 'single_leg_glute_bridge'], ['glute_bridge_bodyweight', 'hip_thrust_barbell'],
  ['calf_raise_bodyweight_standing', 'calf_raise_dumbbell_standing'], ['bench_dips', 'dips_parallel_bars'],
  ['side_plank_knee', 'side_plank'], ['dead_bug', 'plank'], ['plank', 'ab_wheel_rollout'], ['pike_pushup', 'overhead_press_barbell'],
];

// ---------------------------------------------------------------------------------------------------------------
// Aufbau
// ---------------------------------------------------------------------------------------------------------------
/** @type {Record<string, string>} */
const SIDE = { bi: 'bilateral', ps: 'per_side_sequential', alt: 'total_alternating', unk: 'unknown' };
/** @type {Record<string, string>} */
const LOAD = { te: 'total_external', ph: 'per_hand', md: 'machine_displayed', bw: 'bodyweight', bwx: 'bodyweight_plus_external', as: 'assistance', band: 'band_level', na: 'not_applicable', unk: 'unknown' };
/** @type {Record<string, string[]>} */
const MODES = { te: ['absolute'], ph: ['absolute'], md: ['machine'], bw: ['bodyweight', 'bodyweight_plus_external'], bwx: ['bodyweight_plus_external'], as: ['assisted'], band: ['band'], na: ['not_applicable'], unk: [] };
/** @type {Record<string, string>} */
const LVL = { l: 'low', m: 'moderate', h: 'high', u: 'unknown' };
/** @type {Record<string, string>} */
const TARGET = { r: 'reps', h: 'hold_seconds', c: 'cardio_duration', k: 'carry_distance_or_time' };
/** @type {Record<string, number>} */
const RANK = { low: 0, moderate: 1, high: 2 };

/** @param {any} o @returns {any} */
const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); } return o; };

/** @param {string} s */
function parseMuscles(s) {
  return s.split(' ').filter(Boolean).map((t) => {
    const [k, r] = t.split(':');
    if (!MUSCLE_BY_SHORT[k] || !ROLE_BY_SHORT[r]) throw new Error(`EXDB_MUSCLE_INVALID ${t}`);
    return { muscleId: MUSCLE_BY_SHORT[k], role: ROLE_BY_SHORT[r], sourceIds: [] };
  });
}
/** @param {string} s @returns {{anyOf: {allOf: {equipmentId: string, quantity: number, role: string}[]}[], requiredSkills: string[], complete: boolean}} */
function parseRequirements(s) {
  if (!s) return { anyOf: [{ allOf: [] }], requiredSkills: [], complete: true };
  return {
    anyOf: s.split('|').map((alt) => ({
      allOf: alt.split('+').map((t) => {
        const m = /^([a-z_]+)(?:\*(\d+))?([!@])?$/.exec(t);
        if (!m || !EQUIPMENT_IDS.has(m[1])) throw new Error(`EXDB_EQUIPMENT_INVALID ${t}`);
        return { equipmentId: m[1], quantity: m[2] ? Number(m[2]) : 1, role: m[3] === '!' ? 'safety_equipment' : m[3] === '@' ? 'attachment' : 'primary_equipment' };
      }),
    })),
    requiredSkills: [],
    complete: true,
  };
}
/** Alt-Ausstattungsschlüssel (HOME_EQUIP-Tokens) aus den Anforderungen; 'gym' = nicht zu Hause verfügbar. Nur für NEUE Einträge. */
/** @param {{anyOf: {allOf: {equipmentId: string, role: string}[]}[]}} req */
function deriveNeeds(req) {
  const alts = req.anyOf.map((a) => [...new Set(a.allOf.filter((x) => x.role !== 'attachment').map((x) => HOME_TOKEN[x.equipmentId] ?? 'gym'))]);
  // Für die Heimprüfung zählt die Alternative mit den wenigsten Studio-Teilen (ODER ist im Alt-Format nicht abbildbar).
  alts.sort((a, b) => a.filter((t) => t === 'gym').length - b.filter((t) => t === 'gym').length || a.length - b.length);
  return alts[0].join(' ');
}

// P2: Quellenbezüge nur dort, wo Modul 05 §4.3 die konkrete Standardvariante ausdrücklich als Entwurf führt
// (anatomische Ableitung A01–A04, ergänzt durch E42–E45). Status bleibt draft; keine Fachfreigabe.
/** @type {Record<string, string[]>} */
const M05_SOURCES = {};
for (const id of ['bench_press_barbell', 'bench_press_dumbbell', 'pushup', 'chest_press_machine_flat', 'pec_deck_fly', 'shoulder_press_dumbbell_seated', 'lateral_raise_dumbbell', 'front_raise_dumbbell',
  'reverse_fly_dumbbell', 'lat_pulldown_wide_grip', 'pullup', 'one_arm_dumbbell_row', 'cable_row_seated', 'dumbbell_curl', 'hammer_curl_dumbbell', 'triceps_pushdown', 'triceps_pushdown_rope']) M05_SOURCES[id] = ['M05§4.3', 'A01', 'A02'];
M05_SOURCES.overhead_triceps_extension_cable = ['M05§4.3', 'A01', 'A02', 'E43'];
for (const id of ['goblet_squat', 'squat_bodyweight', 'reverse_lunge_bodyweight', 'romanian_deadlift_dumbbell', 'hip_thrust_barbell', 'glute_bridge_bodyweight', 'leg_curl_lying',
  'calf_raise_dumbbell_standing', 'calf_raise_bodyweight_standing', 'hip_abduction_machine']) M05_SOURCES[id] = ['M05§4.3', 'A01', 'A03'];
M05_SOURCES.back_squat_barbell = ['M05§4.3', 'A01', 'A03', 'E44'];
M05_SOURCES.leg_press = ['M05§4.3', 'A01', 'A03', 'E45'];
M05_SOURCES.leg_extension = ['M05§4.3', 'A01', 'A03', 'E45'];
M05_SOURCES.leg_curl_seated = ['M05§4.3', 'A01', 'A03', 'E42'];
for (const id of ['crunch', 'plank', 'pallof_press', 'side_plank']) M05_SOURCES[id] = ['M05§4.3', 'A01', 'A04'];
export const SOURCE_REF_IDS = Object.freeze(Object.keys(M05_SOURCES).sort());

// P2: Bewegungsebene nur, wenn sie aus dem primären Eingelenk-/Sagittalmuster eindeutig folgt (A01: Typen von Körperbewegungen).
// Mehrgelenk-Druck/Zug (horizontal/vertikal) hängt von Griff und Pfad ab → null + variant_dependent. Isometrie/Cardio/Mobilität → not_applicable.
/** @type {Record<string, string>} */
const PLANE_BY_PATTERN = {
  knee_dominant: 'sagittal', hip_hinge: 'sagittal', hip_extension: 'sagittal', knee_extension: 'sagittal', knee_flexion: 'sagittal',
  ankle_plantarflexion: 'sagittal', ankle_dorsiflexion: 'sagittal', shoulder_flexion: 'sagittal', shoulder_extension: 'sagittal',
  elbow_flexion: 'sagittal', elbow_extension: 'sagittal', trunk_flexion: 'sagittal', spinal_extension: 'sagittal', wrist_flexion: 'sagittal',
  shoulder_abduction: 'frontal', hip_abduction: 'frontal', hip_adduction: 'frontal', scapular_elevation: 'frontal',
  shoulder_horizontal_adduction: 'transverse', shoulder_horizontal_abduction: 'transverse', trunk_rotation: 'transverse', shoulder_rotation_external: 'transverse',
};
const PLANE_NA = ['anti_extension', 'anti_rotation', 'anti_lateral_flexion', 'carry', 'locomotion_cardio', 'general_preparation', 'mobility', 'jump'];
/** @param {string} p */
const planeOf = (p) => PLANE_BY_PATTERN[p] ? { planes: [PLANE_BY_PATTERN[p]], planeBasis: 'derived_from_primary_pattern', planeSourceIds: ['A01'] }
  : PLANE_NA.includes(p) ? { planes: null, planeBasis: 'not_applicable', planeSourceIds: [] } : { planes: null, planeBasis: 'variant_dependent', planeSourceIds: [] };

/** @param {any} spec @returns {any} */
function build(spec) {
  const { id, name, category, family, patterns, side, muscles, req, load, skill, stab, target, x = {}, legacy } = spec;
  const pats = patterns.split('/');
  for (const p of pats) if (!PATTERNS.includes(p)) throw new Error(`EXDB_PATTERN_INVALID ${id} ${p}`);
  const roles = parseMuscles(muscles);
  const requirements = parseRequirements(req);
  const skillDemand = LVL[skill], stabilityDemand = LVL[stab];
  const difficulty = skillDemand === 'unknown' || stabilityDemand === 'unknown' ? 'unknown' : RANK[skillDemand] >= RANK[stabilityDemand] ? skillDemand : stabilityDemand;
  const cardio = x.cardio ? { modalityId: x.cardio[0], location: x.cardio[1], impactCategory: x.cardio[2], metrics: ['duration_min', 'heart_rate_optional'], supportedMethods: ['steady_state'], deviceProtocolRequired: false, impactStatus: 'draft' } : null;
  const mediaId = legacy ? `azm:${legacy.nr}` : x.media || null;
  return {
    schemaVersion: EXDB_SCHEMA_VERSION,
    exerciseId: id,
    familyId: family,
    variantVersion: 1,
    names: { de: name },
    aliases: legacy ? [{ text: legacy.name, lang: 'de', status: 'legacy_exact_name' }] : [],
    category,
    targetKinds: [TARGET[target]],
    movement: { primaryPattern: pats[0], secondaryPatterns: pats.slice(1), sideMode: SIDE[side], ...planeOf(pats[0]) },
    muscleMap: { status: 'verified', granularity: 'muscle', complete: category === 'resistance' ? roles.length > 0 : true, roles },
    requirements,
    load: { semantics: LOAD[load], supportedModes: MODES[load], unit: load === 'na' ? null : load === 'band' ? 'band_level' : 'kg', legacyUiStep: legacy ? legacy.step : null },
    difficulty: { level: difficulty, skillDemand, stabilityDemand, basis: 'qualitative_draft' },
    timing: { sideMode: SIDE[side], warmupProfileId: null, repTimeSec: null, setupSec: null },
    cardioProfile: cardio,
    warmupProfile: x.warmup ? { purpose: x.warmup, preparesExerciseIds: [], countsTowardWorkVolume: false } : null,
    relations: { variantOf: x.variantOf || null, substitutionEdgeIds: [], progressionEdgeIds: [], regressionEdgeIds: [] },
    safety: { medicalSuitability: 'not_assessed', specRuleRefs: x.gate ? ['M11.HIIT-02', 'M11.HIIT-03', 'M12.SAFE-34'] : [], riskTags: [], riskTagsComplete: false, intensityClassOpen: !!x.gate },
    media: { mediaId, status: x.m || (mediaId ? 'matches_variant' : 'missing'), externalFallbackId: legacy ? EXTERNAL_MEDIA[legacy.nr] || null : null },
    legacy: legacy ? { azmNr: legacy.nr, legacyNames: [legacy.name], legacyType: legacy.type, legacyGroup: legacy.group, legacySub: legacy.sub, legacyNeeds: legacy.needs, mappingStatus: x.map || 'one_to_one' }
      : { azmNr: null, legacyNames: [], legacyType: category === 'cardio' || category === 'warmup' ? 'cardio' : TARGET[target] === 'reps' && load !== 'te' && load !== 'ph' && load !== 'md' ? 'reps' : 'weight', legacyGroup: null, legacySub: null, legacyNeeds: deriveNeeds(requirements), mappingStatus: 'new' },
    notes: x.note ? [x.note] : [],
    provenance: { status: 'verified', origin: legacy ? 'legacy_catalog_v1' : 'gap_candidate', domainReview: { ref: DOMAIN_REVIEW.ref }, sourceIds: (M05_SOURCES[id] || []).slice(), reviewerRole: DOMAIN_REVIEW.reviewerRole, reviewedAt: DOMAIN_REVIEW.reviewedAt, catalogVersion: EXDB_VERSION },
  };
}

/** @type {any[]} */
const RECORDS = [];
for (const [nr, name, type, step, group, sub, needs] of LEGACY) {
  const m = META[nr];
  if (!m) throw new Error(`EXDB_META_MISSING ${nr}`);
  const [id, family, patterns, side, muscles, req, load, skill, stab, target, x = {}] = m;
  RECORDS.push(build({ id, name, category: x.cat || 'resistance', family, patterns, side, muscles, req, load, skill, stab, target, x, legacy: { nr, name, type, step, group, sub, needs } }));
}
for (const [id, name, category, family, patterns, side, muscles, req, load, skill, stab, target, x = {}] of ADDED) {
  RECORDS.push(build({ id, name, category, family, patterns, side, muscles, req, load, skill, stab, target, x }));
}
const BY_ID = new Map(RECORDS.map((r) => [r.exerciseId, r]));

/** @type {any[]} */
const EDGES = [];
/** @param {string} kind @param {string} from @param {string} to */
const addEdge = (kind, from, to) => {
  const id = `${kind}:${from}->${to}`;
  EDGES.push({ edgeId: id, kind, from, to, allowedReasons: kind === 'substitution' ? EQ.slice() : ['preference', 'variety'], transitive: false, loadTransfer: false, status: 'verified' });
  const r = BY_ID.get(from);
  if (r) (kind === 'substitution' ? r.relations.substitutionEdgeIds : kind === 'progression' ? r.relations.progressionEdgeIds : r.relations.regressionEdgeIds).push(id);
};
for (const [a, b] of SUB) { addEdge('substitution', a, b); addEdge('substitution', b, a); }
for (const [easier, harder] of PROG) { addEdge('progression', easier, harder); addEdge('regression', harder, easier); }
deepFreeze(RECORDS); deepFreeze(EDGES);

// ---------------------------------------------------------------------------------------------------------------
// Öffentliche Funktionen (rein, deterministisch)
// ---------------------------------------------------------------------------------------------------------------
export const exercises = () => RECORDS;
export const edges = () => EDGES;
/** @param {string} id @returns {any} */
export const byId = (id) => BY_ID.get(id) || null;
const BY_NR = new Map(RECORDS.filter((r) => r.legacy.azmNr).map((r) => [r.legacy.azmNr, r]));
/** @param {string|number} nr @returns {any} */
export const byLegacyNr = (nr) => BY_NR.get(String(nr)) || null;
/** Gleiche Normalisierung wie der Trainingsvalidator (Trim, Leerraum, Kleinschreibung). */
/** @param {unknown} s */
export const normName = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
/** @type {Map<string, any>} */
const BY_NAME = new Map();
for (const r of RECORDS) for (const n of [r.names.de, ...r.legacy.legacyNames]) {
  const k = normName(n);
  BY_NAME.set(k, BY_NAME.has(k) && BY_NAME.get(k) !== r ? 'AMBIGUOUS' : r);
}
/** Exakter Name (alt oder neu) → Übung; nie Ähnlichkeit oder Regex. Mehrdeutig → null. */
/** @param {unknown} name @returns {any} */
export function byExactName(name) { const r = BY_NAME.get(normName(name)); return r && r !== 'AMBIGUOUS' ? r : null; }

/**
 * Ordnet eine Nutzerübung (state.exercises[x]) ohne Veränderung einer Katalogübung zu.
 * Reihenfolge: bewusst gesetztes Bild 'azm:NN' → exakter Name. Kein Regex. Widersprechen sich beide, wird nichts zugeordnet.
 * @returns {{exerciseId: string|null, via: 'id'|'demo'|'name'|null, status: 'resolved'|'conflict'|'unresolved'|'none'|'unreadable'}}
 */
export function resolveUserExercise(/** @type {any} */ exo) {
  if (!exo || typeof exo !== 'object') return { exerciseId: null, via: null, status: 'none' };
  // Ausdrücklich gespeicherte ID (manuelle Auswahl aus der Datenbank) hat Vorrang.
  if (typeof exo.exerciseId === 'string') return BY_ID.has(exo.exerciseId) ? { exerciseId: exo.exerciseId, via: 'id', status: 'resolved' } : { exerciseId: null, via: null, status: 'unresolved' };
  const viaDemo = typeof exo.demo === 'string' && /^azm:\d\d$/.test(exo.demo) ? byLegacyNr(exo.demo.slice(4)) : null;
  const viaName = typeof exo.name === 'string' ? byExactName(exo.name) : null;
  if (viaDemo && viaName && viaDemo !== viaName) {
    // Bild einer Alt-Nummer, deren Bild eine andere Variante zeigt (22/24): Name entscheidet, wenn er diese Variante benennt.
    if (viaName.media.mediaId === exo.demo) return { exerciseId: viaName.exerciseId, via: 'name', status: 'resolved' };
    return { exerciseId: null, via: null, status: 'conflict' };
  }
  if (viaDemo) return { exerciseId: viaDemo.exerciseId, via: 'demo', status: 'resolved' };
  if (viaName) return { exerciseId: viaName.exerciseId, via: 'name', status: 'resolved' };
  return { exerciseId: null, via: null, status: 'unresolved' };
}

/**
 * Übungsausschlüsse (heute Namen) → stabile IDs und Familien. Nichts wird gelöscht oder umgeschrieben;
 * unbekannte Namen bleiben als 'unresolved' erhalten und müssen weiter wirken (M12 §2.6).
 */
/** @param {unknown} list */
export function resolveExclusions(list) {
  /** @type {{exerciseIds: string[], familyIds: string[], unresolved: any[]}} */
  const out = { exerciseIds: [], familyIds: [], unresolved: [] };
  for (const x of Array.isArray(list) ? list : []) {
    const name = typeof x === 'string' ? x : x && typeof x.name === 'string' ? x.name : null;
    const r = name ? byExactName(name) : null;
    if (!r) { out.unresolved.push(name ?? x); continue; }
    if (!out.exerciseIds.includes(r.exerciseId)) out.exerciseIds.push(r.exerciseId);
    if (!out.familyIds.includes(r.familyId)) out.familyIds.push(r.familyId);
  }
  return out;
}

/** Alt-Katalog (exakt wie bisher js/catalog.js CATALOG). */
/** @returns {{nr: string, name: string, type: string, step: number, group: string, sub: string}[]} */
export const legacyCatalog = () => LEGACY.map(([nr, name, type, step, group, sub]) => ({ nr, name, type, step, group, sub }));
/** Alt-Ausstattung je Nummer (exakt wie bisher NEEDS). */
/** @returns {Record<string, string>} */
export const legacyNeeds = () => Object.fromEntries(LEGACY.map(([nr, , , , , , needs]) => [nr, needs]));
/** Katalog für Trainingsvalidator und KI-Prompt: unverändert die 95 Alt-Einträge (neue Entwürfe werden NICHT automatisch empfohlen). */
/** @returns {{nr: string, name: string, type: string, group: string, sub: string, needs: string}[]} */
/** P2 (C-121): zusätzlich exerciseId/familyId, damit Validator und Engine über IDs abgleichen. */
export const validatorCatalog = () => LEGACY.map(([nr, name, type, , group, sub, needs]) => { const r = /** @type {any} */ (byLegacyNr(nr)); return { nr, name, type, group, sub, needs, exerciseId: r.exerciseId, familyId: r.familyId }; });

/** Heimausstattung (HOME_EQUIP-Tokens, null = Studio) erfüllt die Anforderungen? */
/** @param {any} ex @param {string[]|null|undefined} have */
export function fitsEquipment(ex, have) {
  if (!ex) return false;
  if (!have) return true;
  const h = have;
  return ex.requirements.anyOf.some((/** @type {any} */ alt) => alt.allOf.every((/** @type {any} */ x) => { const t = HOME_TOKEN[x.equipmentId]; return x.role === 'attachment' || (t != null && h.includes(t)); }));
}

/** Muskelstatistik (insights.js): Hauptgruppen aus primären, Nebengruppen aus sekundären Rollen. Stabilisatoren zählen nicht. */
/** @param {any} ex @returns {{main: string[], side: string[]}} */
export function statsGroups(ex) {
  if (!ex || ex.category !== 'resistance') return { main: [], side: [] };
  /** @param {string} role @returns {string[]} */
  const g = (role) => [...new Set(ex.muscleMap.roles.filter((/** @type {any} */ r) => r.role === role).map((/** @type {any} */ r) => MUSCLES.find((m) => m.id === r.muscleId)?.statsGroup).filter(Boolean))];
  const main = g('primary');
  return { main, side: g('secondary').filter((k) => !main.includes(k)) };
}

/** Automatisch empfehlbar nur fachlich geprüfte Einträge (EX-01, SAFE-32). */
/** @param {any} ex */
export const recommendable = (ex) => !!ex && ex.provenance.status === 'verified' && ex.muscleMap.status === 'verified' && ex.safety.intensityClassOpen !== true;

/** Kanten ab einer Übung; reason muss erlaubt sein (medizinisch/Schmerz nie). */
/** @param {string} id @param {string|null} [kind] @param {string} [reason] @returns {any[]} */
export function edgesFrom(id, kind, reason) {
  if (reason && FORBIDDEN_EDGE_REASONS.includes(reason)) return [];
  return EDGES.filter((e) => e.from === id && (!kind || e.kind === kind) && (!reason || e.allowedReasons.includes(reason)));
}

/** Build-Prüfung (M05 EX-T38): leer = in Ordnung. */
export function validateDb() {
  /** @type {string[]} */
  const errs = [];
  const ids = new Set();
  for (const r of RECORDS) {
    if (ids.has(r.exerciseId)) errs.push(`DUPLICATE_ID ${r.exerciseId}`);
    ids.add(r.exerciseId);
    if (!/^[a-z][a-z0-9_]*$/.test(r.exerciseId)) errs.push(`ID_FORMAT ${r.exerciseId}`);
    if (r.provenance.simulated || /^sim\./.test(r.exerciseId)) errs.push(`SIMULATED_IN_PRODUCTION ${r.exerciseId}`);
    if (/^\d/.test(r.exerciseId) || /azm/.test(r.exerciseId)) errs.push(`ID_FROM_LEGACY ${r.exerciseId}`);
    if (!CATEGORIES.includes(r.category)) errs.push(`CATEGORY ${r.exerciseId}`);
    if (r.provenance.status === 'verified' && (!r.provenance.reviewerRole || !r.provenance.reviewedAt)) errs.push(`UNREVIEWED_MARKED_VERIFIED ${r.exerciseId}`);
    if (r.safety.medicalSuitability !== 'not_assessed') errs.push(`MEDICAL_CLAIM ${r.exerciseId}`);
    if (r.category === 'resistance' && !r.muscleMap.roles.some((/** @type {any} */ x) => x.role === 'primary')) errs.push(`NO_PRIMARY_MUSCLE ${r.exerciseId}`);
    if (r.relations.variantOf && !BY_ID.has(r.relations.variantOf)) errs.push(`ORPHAN_VARIANT ${r.exerciseId}`);
    if (r.media.mediaId && !/^azm:\d\d$/.test(r.media.mediaId)) errs.push(`MEDIA_FORMAT ${r.exerciseId}`);
  }
  const nrs = RECORDS.map((r) => r.legacy.azmNr).filter(Boolean);
  if (nrs.length !== 95 || new Set(nrs).size !== 95) errs.push('LEGACY_COUNT');
  for (let i = 1; i <= 95; i++) if (!BY_NR.has(String(i).padStart(2, '0'))) errs.push(`LEGACY_MISSING ${i}`);
  for (const e of EDGES) {
    if (!BY_ID.has(e.from) || !BY_ID.has(e.to)) errs.push(`ORPHAN_EDGE ${e.edgeId}`);
    if (e.from === e.to) errs.push(`SELF_EDGE ${e.edgeId}`);
    if (e.allowedReasons.some((/** @type {string} */ x) => !EDGE_REASONS.includes(x))) errs.push(`EDGE_REASON ${e.edgeId}`);
  }
  if (new Set(EDGES.map((e) => e.edgeId)).size !== EDGES.length) errs.push('DUPLICATE_EDGE');
  for (const [k, r] of BY_NAME) if (r === 'AMBIGUOUS') errs.push(`AMBIGUOUS_NAME ${k}`);
  return errs;
}

/**
 * Nur lesende Verknüpfung der Nutzerübungen (state.exercises) mit der Datenbank. Verändert nichts: Historie (sessions)
 * verweist weiter über exId auf die Nutzerübung, Ausschlüsse (feedback) bleiben am Nutzereintrag. Konflikte und nicht
 * zuordenbare Einträge werden gemeldet, nie geraten.
 * @param {Record<string, any>} map
 */
export function linkUserExercises(map) {
  /** @type {Record<string, any>} */
  const out = {};
  for (const [key, exo] of Object.entries(map && typeof map === 'object' ? map : {})) {
    let r;
    try { r = resolveUserExercise(exo); } catch { r = { exerciseId: null, via: null, status: 'unreadable' }; }
    out[key] = { ...r, familyId: r.exerciseId ? BY_ID.get(r.exerciseId).familyId : null };
  }
  return out;
}

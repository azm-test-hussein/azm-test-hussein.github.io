// AZM 2.0 N1 – Verträge der Ernährungsengine. NICHT freigegeben, fachliche/medizinische Prüfung ausstehend.
// Rein: kein DOM, kein Netz, kein Zufall, keine Uhrzeit in der Logik.

export const NUTRITION_ENGINE_VERSION = 'n1-engine-0.1.0-dev';
export const NUTRITION_ENGINE_RELEASED = false;
export const MEDICAL_REVIEW = Object.freeze({ medicalReview: 'PENDING', released: false });
/** Vertrag zwischen Zielengine (targets.js) und Mahlzeitenplaner (meals.js). */
export const NUTRITION_TARGET_CONTRACT_VERSION = 'n1-day-targets-1.0.0';
/** Vertrag Trainingsengine ↔ Ernährungsengine (bridge.js). */
export const BRIDGE_CONTRACT_VERSION = 'n1-bridge-1.0.0';

export const NUTRITION_GOALS = Object.freeze(['gain', 'keep', 'lose']);
export const DAY_TYPES = Object.freeze(['training', 'rest']);
/**
 * Genau EIN Abrechnungsmodus für Aktivität (keine Doppelzählung):
 *  PAL_INCLUDES_TRAINING  – PAL einschließlich Sport; Einheiten werden NICHT zusätzlich addiert.
 *  BASE_PAL_PLUS_TRAINING – Grund-PAL ohne Sport + Energie der geplanten Einheiten aus der Trainingsengine.
 */
export const ACCOUNTING_MODES = Object.freeze(['PAL_INCLUDES_TRAINING', 'BASE_PAL_PLUS_TRAINING']);

export const N_CODES = Object.freeze({
  OK_ESTIMATED: 'OK_ESTIMATED',
  INVALID_INPUT: 'INVALID_INPUT',
  MISSING_SAFETY_INFO: 'MISSING_SAFETY_INFO',
  SAFETY_BLOCKED: 'SAFETY_BLOCKED',
  NOT_SUPPORTED: 'NOT_SUPPORTED',
  BARIATRIC_MODE: 'BARIATRIC_MODE',
  MINOR: 'MINOR',
  GOAL_NOT_ALLOWED: 'GOAL_NOT_ALLOWED',
  TARGET_TOO_LOW: 'TARGET_TOO_LOW',
  MACROS_INCONSISTENT: 'MACROS_INCONSISTENT',
  ACCOUNTING_MODE_MISSING: 'ACCOUNTING_MODE_MISSING',
  ACCOUNTING_MODE_CONFLICT: 'ACCOUNTING_MODE_CONFLICT',
  PAL_OUT_OF_RANGE: 'PAL_OUT_OF_RANGE',
  TRAINING_SUMMARY_REQUIRED: 'TRAINING_SUMMARY_REQUIRED',
  TRAINING_DAYS_UNKNOWN: 'TRAINING_DAYS_UNKNOWN',
  DAY_SHIFT_APPLIED: 'DAY_SHIFT_APPLIED',
  DAY_SHIFT_SKIPPED: 'DAY_SHIFT_SKIPPED',
  READINESS_CONSERVATIVE: 'READINESS_CONSERVATIVE',
  PROTEIN_REFERENCE_WEIGHT: 'PROTEIN_REFERENCE_WEIGHT',
  PROTEIN_PER_MEAL_LOW: 'PROTEIN_PER_MEAL_LOW',
  CARBS_BELOW_SPORT_ORIENTATION: 'CARBS_BELOW_SPORT_ORIENTATION',
  FAT_SHARE_ADJUSTED: 'FAT_SHARE_ADJUSTED',
  GOAL_MISMATCH_TRAINING: 'GOAL_MISMATCH_TRAINING',
  ADJUSTMENT_APPLIED: 'ADJUSTMENT_APPLIED',
  ADJUSTMENT_REJECTED: 'ADJUSTMENT_REJECTED',
  // Trend
  TREND_INSUFFICIENT_WEIGHTS: 'TREND_INSUFFICIENT_WEIGHTS',
  TREND_SPAN_TOO_SHORT: 'TREND_SPAN_TOO_SHORT',
  TREND_DATA_CONFLICT: 'TREND_DATA_CONFLICT',
  TREND_INTAKE_INSUFFICIENT: 'TREND_INTAKE_INSUFFICIENT',
  TREND_ADHERENCE_GAP: 'TREND_ADHERENCE_GAP',
  TREND_ON_TRACK: 'TREND_ON_TRACK',
  TREND_PROPOSAL: 'TREND_PROPOSAL',
  TREND_LIMIT_REACHED: 'TREND_LIMIT_REACHED',
  TREND_DIRECTION_OPPOSITE: 'TREND_DIRECTION_OPPOSITE',
});

/** Verbindliche deutsche Erklärtexte je Code. Die Engine ist maßgeblich; eine KI darf nur ergänzen, nie ersetzen. */
export const N_TEXTS = Object.freeze({
  OK_ESTIMATED: 'Die Werte sind Schätzungen aus Formeln und Erfahrungswerten, keine Messung und keine medizinische Empfehlung. Dein tatsächlicher Bedarf kann deutlich abweichen.',
  INVALID_INPUT: 'Einige Angaben fehlen oder sind ungültig. Bitte prüfe deine Eingaben.',
  MISSING_SAFETY_INFO: 'Angaben zu gesundheitlichen Besonderheiten fehlen oder wurden nicht bestätigt. Ohne sie berechnet AZM keine automatischen Ziele.',
  SAFETY_BLOCKED: 'Für deine Situation erstellt AZM keine automatischen Ernährungsziele. Bitte lass dich fachlich beraten. Dein Ernährungstagebuch bleibt nutzbar.',
  BARIATRIC_MODE: 'Schlauchmagen-Modus: Deine Tagesziele kommen aus dem Bedarfsrechner (Eiweiß zuerst, kleine Mahlzeiten, Phase nach der OP). Die Engine passt sie nicht automatisch an.',
  NOT_SUPPORTED: 'Für Schwangerschaft, Stillzeit, bei Essstörungen oder ärztlichen Ernährungsvorgaben berechnet AZM keine automatischen Ziele. Hier braucht es eine fachlich begleitete Planung.',
  MINOR: 'Unter 18 Jahren berechnet AZM keine automatischen Kalorien- und Makroziele. Die verwendete Formel wurde an Erwachsenen entwickelt.',
  GOAL_NOT_ALLOWED: 'Dieses Ziel plant AZM in deiner Situation nicht automatisch. Möglich ist „Gewicht halten“.',
  TARGET_TOO_LOW: 'Das berechnete Ziel läge bei 1.200 kcal oder darunter. Solche Ziele erzeugt AZM nie automatisch. Bitte lass dein Ziel fachlich festlegen.',
  MACROS_INCONSISTENT: 'Eiweiß und Fett passen nicht in das Kalorienziel. Ein stimmiges automatisches Ziel ist so nicht möglich.',
  ACCOUNTING_MODE_MISSING: 'Es ist nicht festgelegt, wie dein Training in den Energiebedarf eingeht. Ohne diese Festlegung berechnet AZM nichts, damit nichts doppelt gezählt wird.',
  ACCOUNTING_MODE_CONFLICT: 'Dein Training würde doppelt gezählt (im Aktivitätsfaktor UND als einzelne Einheiten). AZM rechnet immer nur auf eine Weise. Bitte wähle eine.',
  PAL_OUT_OF_RANGE: 'Der Aktivitätswert (PAL) liegt außerhalb des Bereichs, der für Erwachsene langfristig üblich ist (1,4 bis 2,4).',
  TRAINING_SUMMARY_REQUIRED: 'Für diese Berechnungsart brauchen wir deinen Trainingsplan mit festen Trainingstagen.',
  TRAINING_DAYS_UNKNOWN: 'Deine Trainingstage sind nicht festgelegt. Alle Tage bekommen deshalb dieselben Ziele.',
  DAY_SHIFT_APPLIED: 'An Trainingstagen sind etwas mehr Kohlenhydrate eingeplant, an Ruhetagen etwas weniger. Die Wochensumme bleibt gleich. Diese Verteilung ist eine AZM-Annahme, keine gesicherte Empfehlung.',
  DAY_SHIFT_SKIPPED: 'Trainings- und Ruhetage bekommen dieselben Ziele.',
  READINESS_CONSERVATIVE: 'Wegen deiner Rückmeldung zur Belastbarkeit ändert AZM nichts nach oben. Die Ziele bleiben unverändert oder vorsichtiger.',
  PROTEIN_REFERENCE_WEIGHT: 'Für die Eiweißmenge rechnen wir mit einem Referenzgewicht statt deinem aktuellen Gewicht, damit der Wert nicht unnötig hoch wird.',
  PROTEIN_PER_MEAL_LOW: 'Bei dieser Mahlzeitenzahl liegt das Eiweiß pro Mahlzeit unter dem Orientierungswert. Mehr Mahlzeiten wären möglich.',
  CARBS_BELOW_SPORT_ORIENTATION: 'Die Kohlenhydrate liegen unter dem Orientierungsbereich für Sportler mit leichter Belastung (3–5 g/kg). Das ist ein Hinweis, keine Vorgabe.',
  FAT_SHARE_ADJUSTED: 'Der Fettanteil wurde angepasst, damit er im Orientierungsbereich (20–35 % der Energie) bleibt.',
  GOAL_MISMATCH_TRAINING: 'Dein Trainingsziel und dein Ernährungsziel passen nicht ganz zusammen. Du entscheidest, welches gilt; AZM ändert nichts automatisch.',
  ADJUSTMENT_APPLIED: 'Die von dir bestätigte Anpassung ist berücksichtigt.',
  ADJUSTMENT_REJECTED: 'Die Anpassung ist nicht möglich, weil sie eine feste Grenze verletzen würde.',
  TREND_INSUFFICIENT_WEIGHTS: 'Für eine Auswertung fehlen dokumentierte Wiegungen. Geschätzte Werte zählen nicht. Kein Änderungsvorschlag.',
  TREND_SPAN_TOO_SHORT: 'Die Wiegungen decken noch keine 14 Tage ab. Gewicht schwankt von Tag zu Tag stark (Wasser, Verdauung). Kein Änderungsvorschlag.',
  TREND_DATA_CONFLICT: 'Die Gewichtsdaten widersprechen sich oder enthalten unplausible Sprünge. Bitte prüfe die Einträge. Kein Änderungsvorschlag.',
  TREND_INTAKE_INSUFFICIENT: 'Es sind zu wenige vollständige Ernährungstage dokumentiert. Ohne sie lässt sich nicht beurteilen, ob das Ziel passt. Kein Änderungsvorschlag.',
  TREND_ADHERENCE_GAP: 'Deine dokumentierte Zufuhr weicht deutlich von deinem Ziel ab. Bevor das Ziel geändert wird, lohnt sich ein Blick darauf, ob es im Alltag umsetzbar ist.',
  TREND_ON_TRACK: 'Deine Gewichtsentwicklung liegt im Zielbereich. Keine Änderung nötig.',
  TREND_PROPOSAL: 'Vorschlag: Kalorienziel in einem kleinen Schritt anpassen. Wir rechnen bewusst nicht mit der „7.000-kcal-pro-Kilo“-Faustregel, weil der Körper sich anpasst und das Gewicht langsam reagiert. Die Änderung gilt erst, wenn du sie bestätigst.',
  TREND_LIMIT_REACHED: 'Eine weitere Anpassung würde eine feste Grenze überschreiten. AZM schlägt deshalb nichts vor. Bitte lass dich bei Bedarf fachlich beraten.',
  TREND_DIRECTION_OPPOSITE: 'Dein Gewicht entwickelt sich entgegen deinem Ziel. AZM schlägt nur einen kleinen Schritt vor und empfiehlt, die Dokumentation zu prüfen.',
});

/** @param {string} code */
export const textOf = (code) => /** @type {Record<string, string>} */ (N_TEXTS)[code] || null;

/**
 * Prüft ein Tagesziel gegen den Vertrag (für den Mahlzeitenplaner).
 * Form: { dayType, kcal, protein, fat, carbs, fiber, mealsPerDay, distribution, tolerance: { kcalPct, proteinMinPct }, sources, estimated: true }
 * @param {any} d @returns {string[]} Fehlerliste (leer = gültig)
 */
export function validateDayTarget(d) {
  const issues = [];
  const keys = ['dayType', 'kcal', 'protein', 'fat', 'carbs', 'fiber', 'mealsPerDay', 'distribution', 'tolerance', 'sources', 'estimated'];
  if (!d || typeof d !== 'object' || Array.isArray(d)) return ['NOT_OBJECT'];
  for (const k of Object.keys(d)) if (!keys.includes(k)) issues.push(`unexpected:${k}`);
  if (!DAY_TYPES.includes(d.dayType)) issues.push('dayType');
  for (const k of ['kcal', 'protein', 'fat', 'carbs', 'fiber']) if (!(typeof d[k] === 'number' && Number.isFinite(d[k]) && d[k] >= 0)) issues.push(k);
  if (!Number.isInteger(d.mealsPerDay) || d.mealsPerDay < 1) issues.push('mealsPerDay');
  if (!Array.isArray(d.distribution) || d.distribution.length !== d.mealsPerDay || d.distribution.some((/** @type {any} */ x) => !(typeof x === 'number' && x > 0))
    || Math.abs(d.distribution.reduce((/** @type {number} */ a, /** @type {number} */ b) => a + b, 0) - 1) > 1e-9) issues.push('distribution');
  const t = d.tolerance;
  if (!t || typeof t !== 'object' || !(typeof t.kcalPct === 'number' && t.kcalPct > 0) || !(typeof t.proteinMinPct === 'number' && t.proteinMinPct > 0 && t.proteinMinPct <= 100)) issues.push('tolerance');
  if (!Array.isArray(d.sources) || !d.sources.every((/** @type {any} */ s) => typeof s === 'string')) issues.push('sources');
  if (d.estimated !== true) issues.push('estimated');
  return issues;
}

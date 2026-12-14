// AZM 2.0 P0.2 (C-99/C-100) – Ernährungs-Warncheck für genau EINE konkrete KI-Ernährungsanfrage (Plan oder Rezept).
// Rein (ohne Imports). Vier Fragen, vier Antworten, keine Vorauswahl, kein automatisch erzeugtes „Nein“.
// Übermittelt wird – nur mit p02-dev-config NUTRITION_CHECK_TRANSMIT (Standard aus) – ausschließlich ein Objekt mit den
// vier Warnfeldern (Vertrag N1–N9, classifyNutritionCheck). Kein Profil, kein Store, keine Freitexte, nichts an die KI
// (der Server liest check nur für die deterministische Prüfung). Keine Trainingsaktion, keine Session-ID.

export const NUTRITION_CHECK_FIELDS = Object.freeze(['emergencySigns', 'urgentSigns', 'newPainOrAcuteIllness', 'newRestrictionOrHealthChange']);
export const NUTRITION_CHECK_ANSWERS = Object.freeze(['yes', 'no', 'unknown', 'declined']);
const ACUTE_FIELD_CODES = Object.freeze({ emergencySigns: 'EMERGENCY_REPORTED', urgentSigns: 'URGENT_REPORTED', newPainOrAcuteIllness: 'ACUTE_STOP' });

/** Neuer, leerer Vorgang (alle Antworten offen). @param {string} purpose @param {number} nowMs */
export function newNutritionCheck(purpose, nowMs) {
  return { purpose, startedAt: nowMs, answers: /** @type {Record<string, string|null>} */ (Object.fromEntries(NUTRITION_CHECK_FIELDS.map((f) => [f, null]))) };
}

/** Antwort setzen (nur bekannte Felder/Werte). @param {any} c @param {string} field @param {string} value */
export function answer(c, field, value) {
  if (!NUTRITION_CHECK_FIELDS.includes(field) || !NUTRITION_CHECK_ANSWERS.includes(value)) return false;
  c.answers[field] = value;
  return true;
}

/**
 * Lokale Einstufung (Vorrang: akut > Änderung > unklar > offen > ohne Warnung).
 * @param {any} c @returns {{state: 'acute'|'changed'|'unclear'|'incomplete'|'clear', codes: string[]}}
 */
export function evaluate(c) {
  const a = (c && c.answers) || {};
  const acute = NUTRITION_CHECK_FIELDS.filter((f) => a[f] === 'yes' && ACUTE_FIELD_CODES[/** @type {keyof typeof ACUTE_FIELD_CODES} */ (f)]).map((f) => ACUTE_FIELD_CODES[/** @type {keyof typeof ACUTE_FIELD_CODES} */ (f)]);
  if (acute.length) return { state: 'acute', codes: acute };
  if (a.newRestrictionOrHealthChange === 'yes') return { state: 'changed', codes: ['SAFETY_CHANGED'] };
  if (NUTRITION_CHECK_FIELDS.some((f) => a[f] === 'unknown' || a[f] === 'declined')) return { state: 'unclear', codes: ['CHECK_WARNING_UNCLEAR'] };
  if (NUTRITION_CHECK_FIELDS.some((f) => !NUTRITION_CHECK_ANSWERS.includes(/** @type {string} */ (a[f])))) return { state: 'incomplete', codes: [] };
  return { state: 'clear', codes: [] };
}

/** Das zu übermittelnde Objekt: genau die vier Felder, nur wenn vollständig beantwortet. @param {any} c */
export function payload(c) {
  const a = (c && c.answers) || {};
  if (NUTRITION_CHECK_FIELDS.some((f) => !NUTRITION_CHECK_ANSWERS.includes(a[f]))) return null;
  return Object.fromEntries(NUTRITION_CHECK_FIELDS.map((f) => [f, a[f]]));
}

/**
 * Lokale Aufbewahrungsquelle (für retainWarnings): nur Codes über die Felder des Checks; Prüf-ID/Zeit ohne Inhalte.
 * @param {any} c @param {string} checkId
 */
export function retentionSource(c, checkId) {
  // Auch ein unvollständiger Check zählt: jede bereits gegebene Antwort (ein sofortiges „Ja“) wird aufbewahrt.
  const a = (c && c.answers) || {};
  const p = Object.fromEntries(NUTRITION_CHECK_FIELDS.filter((f) => NUTRITION_CHECK_ANSWERS.includes(a[f])).map((f) => [f, a[f]]));
  return { source: `nutrition.check.${c && c.purpose === 'recipe' ? 'recipe' : 'meal_plan'}`, check: { schemaVersion: 3, checkId, capturedAt: new Date(c.startedAt).toISOString(), ...p } };
}

/** Anfragekörper mit Check (nur mit Übermittlungsschalter). @param {object} body @param {any} c @param {boolean} transmit */
export function attachCheck(body, c, transmit) {
  if (!transmit) return body;
  const p = payload(c);
  return p ? { ...body, check: p } : body;
}

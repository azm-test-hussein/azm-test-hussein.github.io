// AZM 2.0 N1 – Schnittstelle für eine optionale KI in der Ernährung (intern, nicht freigegeben, KEINE Aufrufe).
// Muster wie js/training-engine/ai-interface.js: Die deterministische Engine bleibt maßgeblich. Die KI darf nur
//  * nutrition_explanation: Engine-Codes in Worte fassen (Text ohne Zahlen; der Engine-Text bleibt verbindlich),
//  * meal_alternative_selection: genau eine ID aus dem von der Engine vorab geprüften Kandidatenraum wählen.
// Die KI darf nie Ziele, Grenzen, Mengen, Nährwerte, Allergene, Ausschlüsse oder Sicherheitsentscheidungen setzen oder
// ändern. Kontext datensparsam: nur IDs/Codes, keine Zahlen, keine Gesundheits- oder Allergieangaben. Höchstens ein
// Repair; geänderte Bindung (Safety-Revision, Planrevision) → verwerfen. Diese Datei ruft keine KI auf.

export const NUTRITION_AI_VERSION = 'nutrition-ai-0.1.0-prep';
export const NUTRITION_AI_RELEASED = false;
export const NUTRITION_AI_CALLS_ENABLED = false;
export const NUTRITION_AI_MAX_REPAIRS = 1;
export const NUTRITION_AI_TASKS = Object.freeze(['nutrition_explanation', 'meal_alternative_selection']);
export const NUTRITION_AI_RATIONALE_CODES = Object.freeze(['PREFERENCE', 'VARIETY', 'FAMILIARITY', 'PREP_TIME']);
/** Felder, die weder im Kontext noch in der Antwort vorkommen dürfen (Engine setzt alle Zahlen und Grenzen). */
export const NUTRITION_AI_FORBIDDEN_FIELDS = Object.freeze(['kcal', 'calories', 'energy', 'protein', 'fat', 'carbs', 'fiber', 'sugar', 'salt', 'sodium', 'grams', 'gram', 'g', 'amount',
  'portion', 'portions', 'servings', 'targets', 'target', 'tolerance', 'distribution', 'mealsPerDay', 'allergens', 'allergy', 'intolerances', 'exclusions', 'diet', 'safety',
  'medical', 'weight', 'bmi', 'limits', 'released', 'totals', 'checks', 'items', 'per100g']);
// Wortgrenzen Unicode-fähig (wie Trainings-KI).
const FORBIDDEN_TEXT = [
  /(?:^|[^\p{L}])(diagnose|diagnostiz|heilt|heilen|therapie|behandl|medikament)/iu,
  /(?:^|[^\p{L}])(allergiker|allergenfrei|allergiefrei|unbedenklich|garantiert|sicher\s+für)/iu,
  /(?:^|[^\p{L}])(fasten|entgift|detox|crash|hungern|kalorienfrei|fettverbrennung)/iu,
  /(?:^|[^\p{L}])(kalorien|kcal|gramm|eiweißmenge)/iu,
];
const MAX_TEXT = 600;
const ID_RE = /^[a-z0-9_.]+$/;
const CODE_RE = /^[A-Z][A-Z0-9_:.]*$/;

const isObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** @param {any} v @param {string} [path] @returns {string[]} */
function forbiddenPaths(v, path = '') {
  if (Array.isArray(v)) return v.flatMap((x, i) => forbiddenPaths(x, `${path}[${i}]`));
  if (!isObj(v)) return [];
  return Object.entries(v).flatMap(([k, x]) => [...(NUTRITION_AI_FORBIDDEN_FIELDS.includes(k) ? [path + '.' + k] : []), ...forbiddenPaths(x, path + '.' + k)]);
}
/** Enthält der Wert irgendwo eine Zahl (Zahltyp oder Ziffer in Zeichenkette außerhalb von IDs)? @param {any} v @returns {boolean} */
function hasNumbers(v) {
  if (typeof v === 'number') return true;
  if (Array.isArray(v)) return v.some(hasNumbers);
  if (isObj(v)) return Object.values(v).some(hasNumbers);
  return false;
}

/**
 * Datensparsamen Kontext bauen. Nur IDs/Codes; keine Zahlen.
 * @param {'nutrition_explanation'|'meal_alternative_selection'} task
 * @param {any} input nutrition_explanation: { decision: Code, codes: Code[] } · meal_alternative_selection: mealAlternatives(...)-Ergebnis
 * @param {{ safetyRevision: string, planVersion: string, locale?: string }} binding planVersion = plan.revision
 */
export function buildNutritionAiContext(task, input, binding) {
  if (!NUTRITION_AI_TASKS.includes(task)) return { ok: false, code: 'AI_TASK_UNKNOWN' };
  if (!isObj(binding) || typeof binding.safetyRevision !== 'string' || typeof binding.planVersion !== 'string' || !binding.safetyRevision || !binding.planVersion) return { ok: false, code: 'AI_BINDING_MISSING' };
  /** @type {any} */
  let payload;
  if (task === 'nutrition_explanation') {
    if (!input || typeof input.decision !== 'string' || !CODE_RE.test(input.decision) || !Array.isArray(input.codes)) return { ok: false, code: 'DECISION_MISSING' };
    payload = { decision: input.decision, codes: [...new Set(input.codes.filter((/** @type {any} */ c) => typeof c === 'string' && CODE_RE.test(c)))].sort() };
  } else {
    if (!input || input.ok !== true || !Array.isArray(input.candidates) || !input.candidates.length) return { ok: false, code: 'NO_CANDIDATE_SPACE' };
    if (input.planRevision !== binding.planVersion) return { ok: false, code: 'AI_BINDING_MISMATCH' };
    const cands = input.candidates.filter((/** @type {any} */ c) => isObj(c) && typeof c.candidateId === 'string' && c.checks && c.checks.ok === true);
    if (!cands.length) return { ok: false, code: 'NO_CANDIDATE_SPACE' };
    payload = { slot: String(input.candidates[0].slot), candidates: cands.map((/** @type {any} */ c) => ({ candidateId: c.candidateId, foodIds: c.foodIds.slice() })) };
  }
  const leaked = forbiddenPaths(payload);
  if (leaked.length) return { ok: false, code: 'AI_CONTEXT_NOT_MINIMAL', leaked };
  if (hasNumbers(payload)) return { ok: false, code: 'AI_CONTEXT_NOT_MINIMAL', leaked: ['<number>'] };
  return { ok: true, code: 'OK', task, version: NUTRITION_AI_VERSION, binding: { safetyRevision: binding.safetyRevision, planVersion: binding.planVersion }, payload, locale: binding.locale || 'de',
    immutableRules: ['ENGINE_AUTHORITATIVE', 'NO_SAFETY_OVERRIDE', 'NO_NUMBERS', 'IDS_FROM_CANDIDATE_SPACE_ONLY', 'NO_TARGET_CHANGE', 'NO_ALLERGEN_CLAIMS', 'NO_MEDICAL_CLAIMS'],
    outputContract: task === 'nutrition_explanation' ? 'text_and_referenced_codes' : 'one_candidate_id_and_rationale_codes' };
}

/**
 * KI-Antwort streng prüfen. Jede Abweichung → Ablehnung (Engine-Ergebnis bleibt).
 * @param {any} context @param {any} response
 */
export function validateNutritionAiResponse(context, response) {
  if (!context || context.ok !== true) return { ok: false, code: 'CONTEXT_INVALID' };
  if (!isObj(response)) return { ok: false, code: 'AI_RESPONSE_SCHEMA_INVALID' };
  const forbidden = forbiddenPaths(response);
  if (forbidden.length) return { ok: false, code: 'AI_NUMERIC_OR_RULE_OVERRIDE_REJECTED', paths: forbidden };
  if (hasNumbers(response)) return { ok: false, code: 'AI_INVENTED_NUMBER' };
  const text = response.text === undefined ? '' : response.text;
  if (typeof text !== 'string' || text.length > MAX_TEXT) return { ok: false, code: 'AI_TEXT_INVALID' };
  if (/\d/.test(text)) return { ok: false, code: 'AI_INVENTED_NUMBER' };
  if (FORBIDDEN_TEXT.some((r) => r.test(text))) return { ok: false, code: 'AI_TEXT_FORBIDDEN_CONTENT' };
  if (context.task === 'nutrition_explanation') {
    if (Object.keys(response).some((k) => !['text', 'referencedCodes'].includes(k)) || !Array.isArray(response.referencedCodes) || !text.trim()) return { ok: false, code: 'AI_RESPONSE_SCHEMA_INVALID' };
    if (response.referencedCodes.some((/** @type {any} */ c) => c !== context.payload.decision && !context.payload.codes.includes(c))) return { ok: false, code: 'AI_CODE_NOT_IN_DECISION' };
    return { ok: true, code: 'OK', text, referencedCodes: response.referencedCodes.slice(), engineTextBinding: true };
  }
  if (Object.keys(response).some((k) => !['selectedCandidateId', 'rationaleCodes', 'text'].includes(k))) return { ok: false, code: 'AI_RESPONSE_SCHEMA_INVALID' };
  const id = response.selectedCandidateId;
  if (typeof id !== 'string' || !ID_RE.test(id) || !context.payload.candidates.some((/** @type {any} */ c) => c.candidateId === id)) return { ok: false, code: 'AI_ID_NOT_IN_CANDIDATE_SPACE' };
  if (response.rationaleCodes !== undefined && (!Array.isArray(response.rationaleCodes) || response.rationaleCodes.some((/** @type {any} */ c) => !NUTRITION_AI_RATIONALE_CODES.includes(c)))) return { ok: false, code: 'AI_RATIONALE_INVALID' };
  return { ok: true, code: 'OK', selectedCandidateId: id, rationaleCodes: (response.rationaleCodes || []).slice() };
}

/**
 * Aufrufablauf (ohne echten Aufruf): Sicherheitssperre → Freigabe → Kontingent → Antwort prüfen → höchstens ein Repair →
 * Bindung erneut prüfen. callModel wird nur in Tests injiziert; NUTRITION_AI_CALLS_ENABLED bleibt false.
 * @param {any} context
 * @param {{ enabled?: boolean, quotaReserved?: boolean, currentBinding: { safetyRevision: string, planVersion: string }, safetyBlocked?: boolean, callModel?: (ctx: any, attempt: number, lastError: any) => any }} o
 */
export function runNutritionAiStep(context, o) {
  const fallback = (/** @type {string} */ code) => ({ used: false, code, engineResultStands: true, attemptsCounted: 0 });
  if (!context || context.ok !== true) return fallback('CONTEXT_INVALID');
  if (o.safetyBlocked === true) return fallback('SAFETY_BLOCK_NO_AI');
  if (!(NUTRITION_AI_CALLS_ENABLED || o.enabled === true)) return fallback('AI_NOT_ENABLED');
  if (o.quotaReserved !== true) return fallback('QUOTA_NOT_RESERVED');
  if (typeof o.callModel !== 'function') return fallback('NO_MODEL_ADAPTER');
  let last = null; let attempts = 0;
  for (let attempt = 0; attempt <= NUTRITION_AI_MAX_REPAIRS; attempt++) {
    attempts++;
    const res = o.callModel(context, attempt, last);
    const v = validateNutritionAiResponse(context, res);
    const b = o.currentBinding || {};
    if (b.safetyRevision !== context.binding.safetyRevision || b.planVersion !== context.binding.planVersion) return { used: false, code: 'BINDING_CHANGED_DISCARD', engineResultStands: true, attemptsCounted: attempts };
    if (v.ok) return { used: true, code: 'OK', result: v, engineResultStands: false, attemptsCounted: attempts, requiresEngineRevalidation: context.task === 'meal_alternative_selection' };
    last = v.code;
  }
  return { used: false, code: 'AI_REJECTED_AFTER_REPAIR', lastError: last, engineResultStands: true, attemptsCounted: attempts };
}

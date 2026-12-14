// AZM Trainingsengine – P6-Vorbereitung: Schnittstelle für eine optionale KI (intern, nicht freigegeben, keine Aufrufe).
// Grundsatz (Master §1/§6/§11, M11 §10.1): Die deterministische Engine bleibt maßgeblich. Die KI darf nur innerhalb eines
// von der Engine erzeugten Kandidatenraums typisierte IDs wählen oder Engine-Entscheidungen in Worte fassen. Sie darf keine
// Sicherheitsregeln, Ausschlüsse, Zeitgrenzen, Sätze, Wiederholungen, Lasten, Reserven, Pulswerte oder Cardio-Dauern setzen.
// Datensparsam (DATA-C03): keine Gesundheitsdetails, nur Codes. Höchstens ein Repair. Kosten-/Kontingentreservierung vor
// jedem Aufruf (bestehende P0.2-Funktionen). Diese Datei ruft keine KI auf.

export const AI_INTERFACE_VERSION = 'ai-interface-0.1.0-prep';
export const AI_INTEGRATION_RELEASED = false;
export const AI_CALLS_ENABLED = false;
export const AI_MAX_REPAIRS = 1;
export const AI_TASKS = Object.freeze(['exercise_selection', 'cardio_modality_selection', 'explanation']);
/** Felder, die eine KI-Antwort nie enthalten darf (Engine setzt alle Zahlen). */
export const AI_FORBIDDEN_FIELDS = Object.freeze(['sets', 'reps', 'repRange', 'load', 'weight', 'kg', 'rir', 'rirRange', 'targetRir', 'restSec', 'rest', 'minutes', 'durationSec',
  'mainMinutes', 'heartRate', 'hr', 'bpm', 'calories', 'kcal', 'intensity', 'phase', 'safety', 'released', 'exclusions', 'budget', 'hardLimitMinutes', 'trainingDays']);
// Wortgrenzen Unicode-fähig (\b erkennt Umlaute wie „Ü“ nicht als Wortzeichen).
const FORBIDDEN_TEXT = [/(?:^|[^\p{L}])(hiit|tabata|sprint|all[\s-]?out)(?!\p{L})/iu, /(?:^|[^\p{L}])(diagnose|diagnostiz|heilt|therapie|übertraining)/iu, /(?:^|[^\p{L}])(kalorien|kcal|fettverbrennung)/iu, /(?:^|[^\p{L}])(muskelversagen|bis zum versagen)(?!\p{L})/iu];
const MAX_TEXT = 600;

const isObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** Rekursiv nach verbotenen Feldern suchen. @param {any} v @param {string} [path] @returns {string[]} */
function forbiddenPaths(v, path = '') {
  if (Array.isArray(v)) return v.flatMap((x, i) => forbiddenPaths(x, `${path}[${i}]`));
  if (!isObj(v)) return [];
  return Object.entries(v).flatMap(([k, x]) => [...(AI_FORBIDDEN_FIELDS.includes(k) ? [path + '.' + k] : []), ...forbiddenPaths(x, path + '.' + k)]);
}

/**
 * Datensparsamen KI-Kontext bauen. Enthält nur IDs/Codes/Enums aus der Engine und die unveränderlichen Grenzen.
 * @param {'exercise_selection'|'cardio_modality_selection'|'explanation'} task
 * @param {any} input exercise_selection: { candidateSpace } · cardio_modality_selection: { allowedModalityIds } · explanation: { decision, codes, numbers? }
 * @param {{ safetyRevision: string, planVersion: string, locale?: string }} binding
 */
export function buildAiContext(task, input, binding) {
  if (!AI_TASKS.includes(task)) return { ok: false, code: 'AI_TASK_UNKNOWN' };
  if (!isObj(binding) || typeof binding.safetyRevision !== 'string' || typeof binding.planVersion !== 'string') return { ok: false, code: 'AI_BINDING_MISSING' };
  /** @type {any} */ let payload;
  if (task === 'exercise_selection') {
    const cs = input && input.candidateSpace;
    if (!cs || cs.ok !== true || !isObj(cs.byPattern)) return { ok: false, code: 'NO_CANDIDATE_SPACE' };
    payload = { byPattern: Object.fromEntries(Object.entries(cs.byPattern).map(([k, v]) => [k, /** @type {any[]} */ (v).slice()])) };
  } else if (task === 'cardio_modality_selection') {
    const ids = input && input.allowedModalityIds;
    if (!Array.isArray(ids) || !ids.length || ids.some((x) => typeof x !== 'string')) return { ok: false, code: 'NO_CANDIDATE_SPACE' };
    payload = { allowedModalityIds: ids.slice() };
  } else {
    if (!input || typeof input.decision !== 'string' || !Array.isArray(input.codes)) return { ok: false, code: 'DECISION_MISSING' };
    payload = { decision: input.decision, codes: input.codes.filter((/** @type {any} */ c) => typeof c === 'string'), allowedNumbers: (input.numbers || []).filter((/** @type {any} */ n) => typeof n === 'number' && Number.isFinite(n)) };
  }
  const leaked = forbiddenPaths(payload).filter((p) => !p.startsWith('.allowedNumbers'));
  if (leaked.length) return { ok: false, code: 'AI_CONTEXT_NOT_MINIMAL', leaked };
  return { ok: true, code: 'OK', task, version: AI_INTERFACE_VERSION, binding: { safetyRevision: binding.safetyRevision, planVersion: binding.planVersion }, payload, locale: binding.locale || 'de',
    immutableRules: ['ENGINE_AUTHORITATIVE', 'NO_SAFETY_OVERRIDE', 'NO_NUMBERS', 'IDS_FROM_CANDIDATE_SPACE_ONLY', 'NO_MEDICAL_CLAIMS', 'NO_HIIT_SIT', 'NO_CALORIES'], outputContract: task === 'explanation' ? 'text_and_referenced_codes' : 'typed_ids_and_rationale_codes' };
}

/**
 * KI-Antwort streng prüfen. Jede Abweichung → Ablehnung (Engine-Ergebnis bleibt).
 * @param {any} context Ergebnis buildAiContext @param {any} response
 */
export function validateAiResponse(context, response) {
  if (!context || context.ok !== true) return { ok: false, code: 'CONTEXT_INVALID' };
  if (!isObj(response)) return { ok: false, code: 'AI_RESPONSE_SCHEMA_INVALID' };
  const forbidden = forbiddenPaths(response);
  if (forbidden.length) return { ok: false, code: 'AI_NUMERIC_OR_RULE_OVERRIDE_REJECTED', paths: forbidden };
  const text = response.text === undefined ? '' : response.text;
  if (typeof text !== 'string' || text.length > MAX_TEXT) return { ok: false, code: 'AI_TEXT_INVALID' };
  if (FORBIDDEN_TEXT.some((r) => r.test(text))) return { ok: false, code: 'AI_TEXT_FORBIDDEN_CONTENT' };
  if (context.task === 'explanation') {
    const allowedKeys = ['text', 'referencedCodes'];
    if (Object.keys(response).some((k) => !allowedKeys.includes(k)) || !Array.isArray(response.referencedCodes)) return { ok: false, code: 'AI_RESPONSE_SCHEMA_INVALID' };
    if (response.referencedCodes.some((/** @type {any} */ c) => !context.payload.codes.includes(c) && c !== context.payload.decision)) return { ok: false, code: 'AI_CODE_NOT_IN_DECISION' };
    const nums = (text.match(/\d+(?:[.,]\d+)?/g) || []).map((x) => Number(x.replace(',', '.')));
    if (nums.some((n) => !context.payload.allowedNumbers.includes(n))) return { ok: false, code: 'AI_INVENTED_NUMBER' };
    if (!text.trim()) return { ok: false, code: 'AI_TEXT_INVALID' };
    return { ok: true, code: 'OK', text, referencedCodes: response.referencedCodes };
  }
  const allowedKeys = ['selectedIds', 'rationaleCodes', 'text'];
  if (Object.keys(response).some((k) => !allowedKeys.includes(k))) return { ok: false, code: 'AI_RESPONSE_SCHEMA_INVALID' };
  if (/\d/.test(text)) return { ok: false, code: 'AI_INVENTED_NUMBER' };
  if (response.rationaleCodes !== undefined && (!Array.isArray(response.rationaleCodes) || response.rationaleCodes.some((/** @type {any} */ c) => !['PREFERENCE', 'FAMILIARITY', 'VARIETY', 'EQUIPMENT_FIT'].includes(c)))) return { ok: false, code: 'AI_RATIONALE_INVALID' };
  if (context.task === 'exercise_selection') {
    const sel = response.selectedIds;
    if (!isObj(sel)) return { ok: false, code: 'AI_RESPONSE_SCHEMA_INVALID' };
    for (const [pattern, ids] of Object.entries(sel)) {
      const allowed = context.payload.byPattern[pattern];
      if (!allowed) return { ok: false, code: 'AI_PATTERN_NOT_IN_SPACE', pattern };
      if (!Array.isArray(ids) || !ids.length || ids.some((id) => !allowed.includes(id)) || new Set(ids).size !== ids.length) return { ok: false, code: 'AI_ID_NOT_IN_CANDIDATE_SPACE', pattern };
    }
    return { ok: true, code: 'OK', selectedIds: sel, rationaleCodes: response.rationaleCodes || [] };
  }
  const ids = response.selectedIds;
  if (!Array.isArray(ids) || ids.length !== 1 || !context.payload.allowedModalityIds.includes(ids[0])) return { ok: false, code: 'AI_ID_NOT_IN_CANDIDATE_SPACE' };
  return { ok: true, code: 'OK', selectedIds: ids, rationaleCodes: response.rationaleCodes || [] };
}

/**
 * Aufrufablauf (ohne echten Aufruf): Gate → Reservierung → Antwort prüfen → höchstens ein Repair → Bindung erneut prüfen.
 * `callModel` wird hier nur für Tests injiziert; in dieser Phase ist AI_CALLS_ENABLED=false und es erfolgt kein Aufruf.
 * @param {any} context @param {{ enabled?: boolean, quotaReserved?: boolean, currentBinding: { safetyRevision: string, planVersion: string }, safetyBlocked?: boolean, callModel?: (ctx: any, attempt: number, lastError: any) => any }} o
 */
export function runAiStep(context, o) {
  const fallback = (/** @type {string} */ code, /** @type {any} */ extra = {}) => ({ used: false, code, engineResultStands: true, attemptsCounted: 0, ...extra });
  if (!context || context.ok !== true) return fallback('CONTEXT_INVALID');
  if (o.safetyBlocked === true) return fallback('SAFETY_BLOCK_NO_AI');
  if (!(AI_CALLS_ENABLED || o.enabled === true)) return fallback('AI_NOT_ENABLED');
  if (o.quotaReserved !== true) return fallback('QUOTA_NOT_RESERVED');
  if (typeof o.callModel !== 'function') return fallback('NO_MODEL_ADAPTER');
  let last = null; let attempts = 0;
  for (let attempt = 0; attempt <= AI_MAX_REPAIRS; attempt++) {
    attempts++;
    const res = o.callModel(context, attempt, last);
    const v = validateAiResponse(context, res);
    const b = o.currentBinding || {};
    if (b.safetyRevision !== context.binding.safetyRevision || b.planVersion !== context.binding.planVersion) return { used: false, code: 'BINDING_CHANGED_DISCARD', engineResultStands: true, attemptsCounted: attempts };
    if (v.ok) return { used: true, code: 'OK', result: v, engineResultStands: false, attemptsCounted: attempts, requiresEngineRevalidation: true };
    last = v.code;
  }
  return { used: false, code: 'AI_REJECTED_AFTER_REPAIR', lastError: last, engineResultStands: true, attemptsCounted: attempts };
}

/**
 * Gültige KI-Auswahl in den Engine-Plan übernehmen: nur Austausch innerhalb desselben Musters gegen erlaubte IDs; alle Zahlen
 * bleiben Engine-Werte. Danach muss der Aufrufer den Validator erneut ausführen.
 * @param {any} plan buildWeekPlan-Ergebnis @param {any} selection validateAiResponse(...).selectedIds (exercise_selection)
 */
export function applyAiSelection(plan, selection) {
  if (!plan || plan.ok !== true || !isObj(selection)) return { ok: false, code: 'INPUT_INVALID' };
  /** @type {any[]} */ const changes = [];
  const sessions = plan.sessions.map((/** @type {any} */ s) => ({ ...s, exercises: s.exercises.map((/** @type {any} */ e) => {
    const pick = selection[e.pattern];
    if (!Array.isArray(pick) || pick.includes(e.exerciseId)) return e;
    const alt = pick.find((/** @type {string} */ id) => (e.alternatives || []).includes(id));
    if (!alt) return e;
    changes.push({ session: s.index, from: e.exerciseId, to: alt, pattern: e.pattern });
    return { ...e, exerciseId: alt, load: { mode: 'calibrate', value: null, unit: e.load.unit, source: 'AI_SELECTION_NEW_EXERCISE' }, aiSelected: true, comparisonKey: null };
  }) }));
  return { ok: true, code: changes.length ? 'APPLIED_PENDING_REVALIDATION' : 'NO_CHANGE', plan: { ...plan, sessions }, changes, numbersFromEngine: true, requiresValidator: true };
}

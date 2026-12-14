// GENERIERT – NICHT VON HAND ÄNDERN. Quelle: js/training-engine/ai-interface.js + js/server-gate-core.js + js/ai-coach-server-core.js.
// Neu erzeugen: node scripts/build-ai-coach.mjs   ·   Drift-Prüfung: node scripts/build-ai-coach.mjs --check
// Typprüfung erfolgt an den Quelldateien (tsc --strict).
// Quellen (SHA-256):
//   96b1c8330d2dfbdeaa9d7545bf079480bec55acb84ec04f163001539c8ca073b  js/training-engine/ai-interface.js
//   2743d49047c6f314b3ee7e0677f177386b3a06afb4daf2faf284eeae69129776  js/server-gate-core.js
//   9856c1f2d2a29f29f50c1a39564a8cac0ffce35166ed42b5ea6f9c9491005ec5  js/ai-coach-server-core.js
// @ts-nocheck
// deno-lint-ignore-file

// ---- js/training-engine/ai-interface.js ----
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

// ---- js/server-gate-core.js ----
// AZM 2.0 N1 – gemeinsames serverseitiges Safety-/Policy-/Katalog-Gate (C-165). Rein, ohne Importe, ohne Uhr/Netz/Speicher.
// Wird von beiden Edge Functions genutzt (Bündelung: scripts/build-ai-coach.mjs):
//   * generate-plan: als erzeugte Kopie azm-server-gate.generated.js (Trainingsanfrage-Gate, Verhalten unverändert)
//   * ai-coach:      im Bündel azm-ai-coach.generated.js (Anfrage-Gate: akute Warnmeldung, Policy, Katalog)
// Der Safety Core (Policy-Registry, Vertrauenskontext, Trainings-Gate) und der Übungskatalog werden INJIZIERT (`core`,
// `catalog`). So nutzen beide Functions genau die Core-Instanz ihres Safety-Core-Bündels (Policy-Herkunft wird über
// Objektidentität geprüft) und die erzeugte Exercise Database 2.0 – keine zweite Kopie der Regeln.
// Grundsätze: fail closed (fehlender Core/Katalog, Ausnahme → gesperrt), keine Freigabe aus Request-Daten, Policy nur aus
// dem Server (Standard: Entwurfs-Policy des Core → gesperrt), Antworten enthalten nur Codes (nie Payloads).

export const SERVER_GATE_VERSION = 'server-gate-0.1.0-dev';

/** Core-Funktionen, die das Gate braucht (Namen der Exporte des Safety-Core-Server-Bündels). */
export const SERVER_GATE_CORE_EXPORTS = Object.freeze(['evaluateTrainingGate', 'policyGate', 'resolveTrustedContext', 'acuteWarningBlock', 'DRAFT_POLICY']);

/**
 * KI-Coach-Aufgabe → Aktion und Features im Policy-Gate (H, Produktentscheidung offen; konservativ):
 *  * exercise_selection: Auswahl unter Engine-Alternativen = Austausch → substitute/auto_substitution, IDs gegen Katalog+Muster
 *  * cardio_modality_selection: Teil der Planerstellung → generate/auto_training_plan, IDs gegen Katalog (Kategorie cardio)
 *  * explanation: keine Änderung, aber dasselbe allgemeine Policy-Gate (Herkunft, Status, Katalog, Autorität)
 */
export const COACH_TASK_POLICY = Object.freeze({
  exercise_selection: Object.freeze({ action: 'substitute', features: Object.freeze(['auto_substitution']), catalog: 'pattern' }),
  cardio_modality_selection: Object.freeze({ action: 'generate', features: Object.freeze(['auto_training_plan']), catalog: 'cardio' }),
  explanation: Object.freeze({ action: 'generate', features: Object.freeze([]), catalog: null }),
});

/** Obergrenzen der Katalogprüfung (T, technisch). */
export const SERVER_GATE_LIMITS = Object.freeze({ maxIds: 200, maxPatterns: 40, maxIdLength: 80 });
const ID_RE = /^[a-z0-9_.]{1,80}$/;
const SIM_PREFIX = 'sim.';

const gIsObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
const gOwn = (/** @type {any} */ o, /** @type {string} */ k) => (gIsObj(o) && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);

/** Ist der injizierte Core vollständig? @param {any} core */
export function hasServerGateCore(core) {
  return !!core && typeof core === 'object' && SERVER_GATE_CORE_EXPORTS.every((k) => k === 'DRAFT_POLICY' ? !!core[k] && typeof core[k] === 'object' : typeof core[k] === 'function');
}
/** Ist der injizierte Katalog nutzbar (Exercise-DB-Schnittstelle)? @param {any} catalog */
export function hasServerGateCatalog(catalog) {
  return !!catalog && typeof catalog === 'object' && typeof catalog.byId === 'function' && typeof catalog.recommendable === 'function' && typeof catalog.exercises === 'function';
}

/**
 * Trainingsanfrage (generate-plan): exakt das bestehende Safety-Gate des Core (gleiche Eingabe, gleiches Ergebnis).
 * Fehlt der Core, wird gesperrt (Ausnahme → der Handler antwortet wie bisher mit INTERNAL).
 * @param {any} core @param {{body: unknown, handlerAction: string, auth: {userId?: unknown, isAdmin?: unknown}, nowMs: number}} p
 */
export function trainingRequestGate(core, p) {
  if (!core || typeof core.evaluateTrainingGate !== 'function') throw new Error('SERVER_GATE_CORE_MISSING');
  return core.evaluateTrainingGate(p);
}

/**
 * Darf ein Katalogeintrag serverseitig verwendet werden? Nur Einträge, die der Katalog selbst empfiehlt (geprüft, nicht offen,
 * nicht veraltet). Simulierte Einträge (Testkatalog) nur mit ausdrücklicher Server-Erlaubnis (Standard: aus).
 * @param {any} catalog @param {any} ex @param {boolean} [allowSimulated]
 */
export function catalogEntryAllowed(catalog, ex, allowSimulated = false) {
  if (!gIsObj(ex) || !gIsObj(ex.provenance)) return false;
  if (ex.provenance.status === 'deprecated') return false;
  if (ex.provenance.simulated === true && allowSimulated !== true) return false;
  try { return catalog.recommendable(ex) === true; } catch { return false; }
}

/**
 * Kandidaten-IDs gegen den Serverkatalog prüfen.
 * @param {any} catalog @param {unknown} ids
 * @param {{ pattern?: string, category?: string, allowSimulated?: boolean }} [opts]
 * @returns {{ ok: true, code: 'OK' } | { ok: false, code: string, index?: number }}
 */
export function catalogGate(catalog, ids, opts = {}) {
  if (!hasServerGateCatalog(catalog)) return { ok: false, code: 'CATALOG_UNAVAILABLE' };
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > SERVER_GATE_LIMITS.maxIds) return { ok: false, code: 'CATALOG_IDS_INVALID' };
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    if (typeof id !== 'string' || !ID_RE.test(id)) return { ok: false, code: 'CATALOG_IDS_INVALID', index: i };
    /** @type {any} */
    let ex = null;
    try { ex = catalog.byId(id); } catch { ex = null; }
    if (!gIsObj(ex) || ex.exerciseId !== id) return { ok: false, code: 'CATALOG_ID_UNKNOWN', index: i };
    if (!catalogEntryAllowed(catalog, ex, opts.allowSimulated === true)) return { ok: false, code: 'CATALOG_ID_NOT_ALLOWED', index: i };
    if (opts.category !== undefined && ex.category !== opts.category) return { ok: false, code: 'CATALOG_CATEGORY_MISMATCH', index: i };
    if (opts.pattern !== undefined && !(gIsObj(ex.movement) && ex.movement.primaryPattern === opts.pattern)) return { ok: false, code: 'CATALOG_PATTERN_MISMATCH', index: i };
  }
  return { ok: true, code: 'OK' };
}

/**
 * Katalogzeilen für die Datenbank (Plan-Validierung in plan_commit, scripts/build-catalog-sql.mjs). Gleiche Definition von
 * „erlaubt“ wie catalogEntryAllowed (ohne simulierte Einträge). Deterministisch sortiert.
 * @param {any} catalog
 * @returns {{ id: string, family: string|null, category: string|null, pattern: string|null, status: string|null, allowed: boolean }[]}
 */
export function catalogRows(catalog) {
  if (!hasServerGateCatalog(catalog)) throw new Error('CATALOG_UNAVAILABLE');
  return catalog.exercises().filter((/** @type {any} */ ex) => gIsObj(ex) && typeof ex.exerciseId === 'string' && ID_RE.test(ex.exerciseId) && !(ex.provenance && ex.provenance.simulated === true))
    .map((/** @type {any} */ ex) => ({ id: ex.exerciseId, family: typeof ex.familyId === 'string' ? ex.familyId : null, category: typeof ex.category === 'string' ? ex.category : null,
      pattern: gIsObj(ex.movement) && typeof ex.movement.primaryPattern === 'string' ? ex.movement.primaryPattern : null,
      status: gIsObj(ex.provenance) && typeof ex.provenance.status === 'string' ? ex.provenance.status : null, allowed: catalogEntryAllowed(catalog, ex, false) }))
    .sort((/** @type {any} */ a, /** @type {any} */ b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Policy-Gate des Core für eine KI-Coach-Aufgabe. Policy und Vertrauenskontext kommen ausschließlich vom Server
 * (trustedContextFor/policy aus der Function, nie aus dem Body). Standard: Entwurfs-Policy → gesperrt.
 * @param {any} core
 * @param {{ task: string, nowMs: number|null, policy?: unknown, trustedContextFor?: (action: string) => unknown }} p
 * @returns {{ ok: true, code: 'OK', action: string } | { ok: false, code: string, reasonCodes: string[] }}
 */
export function coachPolicyGate(core, p) {
  if (!hasServerGateCore(core)) return { ok: false, code: 'SERVER_GATE_UNAVAILABLE', reasonCodes: [] };
  const spec = gOwn(COACH_TASK_POLICY, p && p.task);
  if (!spec) return { ok: false, code: 'AI_TASK_UNKNOWN', reasonCodes: [] };
  try {
    const ctx = typeof p.trustedContextFor === 'function' ? p.trustedContextFor(spec.action) : null;
    const trust = core.resolveTrustedContext(ctx);
    const policy = p.policy === undefined ? core.DRAFT_POLICY : p.policy;
    const nowMs = typeof p.nowMs === 'number' && Number.isFinite(p.nowMs) ? p.nowMs : null;
    const g = core.policyGate({ policy, trust, action: spec.action, features: spec.features, nowMs });
    const reasons = Array.isArray(g && g.reasonCodes) ? g.reasonCodes.filter((/** @type {any} */ c) => typeof c === 'string') : null;
    if (!reasons) return { ok: false, code: 'SERVER_GATE_ERROR', reasonCodes: [] };
    if (reasons.length) return { ok: false, code: 'AI_POLICY_BLOCKED', reasonCodes: reasons.slice().sort() };
    return { ok: true, code: 'OK', action: spec.action };
  } catch { return { ok: false, code: 'SERVER_GATE_ERROR', reasonCodes: [] }; }
}

/**
 * Vereinheitlichtes Anfrage-Gate des KI-Coach (gleiche Core-/Policy-/Katalogprüfungen wie generate-plan):
 *  1) akute Warnmeldung im Request (Core, Vorrang ab S3; nie „keine Warnung“ aus fehlenden Daten)
 *  2) Policy-Gate je Aufgabe (Herkunft, Status, Review, Katalogfreigabe, Autorität, Features)
 *  3) Katalog: exercise_selection → jede Kandidaten-ID existiert, ist erlaubt und gehört zum angegebenen Muster;
 *     cardio_modality_selection → jede ID existiert, ist erlaubt und hat Kategorie cardio.
 * @param {any} core @param {any} catalog
 * @param {{ task: string, input: any, body: unknown, nowMs: number|null, policy?: unknown, trustedContextFor?: (action: string) => unknown, allowSimulated?: boolean }} p
 * @returns {{ ok: true, code: 'OK' } | { ok: false, code: string, reasonCodes?: string[], status?: number }}
 */
export function coachRequestGate(core, catalog, p) {
  if (!hasServerGateCore(core)) return { ok: false, code: 'SERVER_GATE_UNAVAILABLE' };
  if (!hasServerGateCatalog(catalog)) return { ok: false, code: 'CATALOG_UNAVAILABLE' };
  try {
    const warn = core.acuteWarningBlock(p.body, 'unknown', 'ai_coach', ['AI_COACH_REQUEST']);
    if (warn) {
      const s = gIsObj(warn.response) && gIsObj(warn.response.safety) ? warn.response.safety : {};
      return { ok: false, code: 'SAFETY_WARNING_IN_REQUEST', status: typeof warn.status === 'number' ? warn.status : 422,
        reasonCodes: Array.isArray(s.reasonCodes) ? s.reasonCodes.filter((/** @type {any} */ c) => typeof c === 'string') : [] };
    }
  } catch { return { ok: false, code: 'SERVER_GATE_ERROR' }; }
  const pg = coachPolicyGate(core, p);
  if (!pg.ok) return pg;
  const spec = COACH_TASK_POLICY[/** @type {keyof typeof COACH_TASK_POLICY} */ (p.task)];
  const allowSimulated = p.allowSimulated === true;
  if (spec.catalog === 'pattern') {
    const by = gIsObj(p.input) && gIsObj(p.input.candidateSpace) ? p.input.candidateSpace.byPattern : null;
    if (!gIsObj(by)) return { ok: false, code: 'CATALOG_IDS_INVALID' };
    const entries = Object.entries(by);
    if (!entries.length || entries.length > SERVER_GATE_LIMITS.maxPatterns) return { ok: false, code: 'CATALOG_IDS_INVALID' };
    let total = 0;
    for (const [pattern, ids] of entries) {
      total += Array.isArray(ids) ? ids.length : 0;
      if (total > SERVER_GATE_LIMITS.maxIds) return { ok: false, code: 'CATALOG_IDS_INVALID' };
      const c = catalogGate(catalog, ids, { pattern, allowSimulated });
      if (!c.ok) return { ok: false, code: c.code };
    }
  } else if (spec.catalog === 'cardio') {
    const c = catalogGate(catalog, gIsObj(p.input) ? p.input.allowedModalityIds : null, { category: 'cardio', allowSimulated });
    if (!c.ok) return { ok: false, code: c.code };
  }
  return { ok: true, code: 'OK' };
}

/** Präfix simulierter Katalog-IDs (Testkatalog, nie freigegeben). */
export const SIMULATED_ID_PREFIX = SIM_PREFIX;

// ---- js/ai-coach-server-core.js ----
// AZM 2.0 P7 – KI-Coach, serverseitiger Kern (rein, ohne Uhr/Zufall/Netz; alles injiziert). Intern, nicht freigegeben.
// Läuft in der Edge Function supabase/functions/ai-coach (als generiertes Bündel, scripts/build-ai-coach.mjs) und in Tests.
// Spiegelt die Semantik von js/training-engine/ai-adapter.js, aber mit Serverautorität (Master §11, MASTER-T21/T22):
//   Eingabe prüfen → Server-Gate (Konto, Safety, Bindung) → atomare Reservierung (idempotenter Schlüssel, ai_quota_reserve_key)
//   → SOFORT erneutes Gate (bei Abweichung Storno, da nichts gesendet) → als gesendet markieren → Aufruf mit AbortSignal an der
//   GESAMTdeadline → Größe/Parsen/Vertrag (validateAiResponse) → verbuchen → höchstens EIN Repair (neuer Schlüssel `<key>:r1`,
//   vollständig neu gegatet und reserviert) → erneutes Gate vor Rückgabe.
// N1 (C-165): Jedes Gate prüft zuerst das gemeinsame Server-Gate (js/server-gate-core.js, auch von generate-plan genutzt):
//   akute Warnmeldung im Request, Policy-Gate des Safety Core je Aufgabe, Kandidaten-IDs gegen den Serverkatalog.
// N1: Gate auch nach mark_sent UNMITTELBAR vor dem Senden. Abweichung → nicht senden; Storno ist dann ausgeschlossen
//   (Datenbank: Zustand sent), daher zählt der Versuch konservativ und wird als NOT_SENT_GATE_CHANGED verbucht.
// Kosten: Storno nur im Zustand reserved (sicher nichts gesendet). Nach mark_sent zählt jeder Versuch (auch Timeout,
// Netzwerkfehler, ungültige Antwort). Unsicherer Zustand = verbrauchter Versuch; nie automatisch neu senden.
// Telemetrie nur Codes, Zeiten und Bytezahlen – nie Prompt oder Antwort.
// Echter Transport wird abgewiesen, solange AI_CALLS_ENABLED=false (nur kind:'simulated').

export const AI_COACH_SERVER_VERSION = 'ai-coach-server-0.1.0-dev';
/** Ressourcen-H (Master §11: konkrete Deadline erst nach Edge-Plattformprüfung). */
export const COACH_LIMITS = Object.freeze({ maxBodyBytes: 16000, maxPromptBytes: 12000, maxResponseBytes: 6000, deadlineMs: 20000, cleanupMs: 3000,
  dailyLimit: 30, adminLimit: 100, maxKeyLength: 80, status: 'H_DEV_DEFAULT_NOT_RELEASED' });
const KEY_RE = /^[A-Za-z0-9_-]{8,80}$/;
/** Fehlercodes des echten Transports mit eindeutiger Anbieterantwort (supabase/functions/_shared/ai-config.ts). */
const COACH_PROVIDER_ERRORS = Object.freeze(['AI_RATE_LIMITED', 'AI_UNAVAILABLE', 'AI_AUTH', 'AI_BAD_REQUEST', 'REFUSAL']);
const REV_RE = /^(0|[1-9][0-9]{0,17})$/;

const coachEnc = (/** @type {any} */ v) => new TextEncoder().encode(typeof v === 'string' ? v : JSON.stringify(v) ?? '').length;
const coachIsObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** Revision/Version normalisieren (Zahl ≥ 0 oder Ziffernfolge) → String, sonst null. @param {any} v */
function coachRev(v) {
  if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) return String(v);
  if (typeof v === 'string' && REV_RE.test(v)) return v;
  return null;
}

/** Fehler mit Code (Fristablauf, Transportfehler). @param {string} code */
function coachErr(code) { return Object.assign(new Error(code), { code }); }

/**
 * Datensparsamer Prompt (wie ai-adapter.buildPrompt): nur Engine-Codes/IDs/erlaubte Zahlen und unveränderliche Regeln.
 * @param {any} ctx Ergebnis buildAiContext @param {string|null} repairOf Fehlercode des vorigen Versuchs
 */
export function buildCoachPrompt(ctx, repairOf = null) {
  const system = [
    'Du bist ein Formulierungs- und Auswahlhelfer der AZM-Trainingsengine. Die Engine entscheidet verbindlich.',
    'Antworte ausschließlich mit JSON gemäß outputContract. Keine Zahlen außer allowedNumbers. Keine Sätze, Lasten, Pausen, Pulswerte, Kalorien.',
    'Keine Diagnosen, keine medizinischen Aussagen, keine Sicherheitsentscheidungen, kein HIIT/Sprint. Nur IDs aus dem Kandidatenraum.',
  ].join(' ');
  return { version: AI_COACH_SERVER_VERSION, task: ctx.task, locale: ctx.locale, system, immutableRules: ctx.immutableRules, outputContract: ctx.outputContract, payload: ctx.payload,
    repair: repairOf ? { previousErrorCode: repairOf, instruction: 'Vorige Antwort verletzte den Vertrag. Halte dich strikt an outputContract.' } : null };
}

/**
 * Anfragekörper prüfen. @param {any} body @param {number} maxBodyBytes
 * @returns {{ ok: true, task: string, input: any, binding: { safetyRevision: string, planVersion: string, locale?: string }, requestKey: string } | { ok: false, code: string }}
 */
export function validateCoachBody(body, maxBodyBytes = COACH_LIMITS.maxBodyBytes) {
  if (!coachIsObj(body)) return { ok: false, code: 'INVALID_INPUT' };
  /** @type {number} */
  let size;
  try { size = coachEnc(body); } catch { return { ok: false, code: 'INVALID_INPUT' }; }
  if (size > maxBodyBytes) return { ok: false, code: 'PAYLOAD_TOO_LARGE' };
  if (typeof body.task !== 'string' || !AI_TASKS.includes(body.task)) return { ok: false, code: 'AI_TASK_UNKNOWN' };
  if (typeof body.requestKey !== 'string' || !KEY_RE.test(body.requestKey)) return { ok: false, code: 'REQUEST_KEY_INVALID' };
  const b = body.binding;
  const sr = coachIsObj(b) ? coachRev(b.safetyRevision) : null;
  const pv = coachIsObj(b) ? coachRev(b.planVersion) : null;
  if (sr === null || pv === null) return { ok: false, code: 'AI_BINDING_MISSING' };
  return { ok: true, task: body.task, input: body.input, binding: { safetyRevision: sr, planVersion: pv, locale: 'de' }, requestKey: body.requestKey };
}

/**
 * Einen KI-Coach-Aufruf serverseitig ausführen. Liefert immer ein Ergebnis; bei jeder Abweichung bleibt das Engine-Ergebnis stehen.
 * @param {{ userId: string, isAdmin?: boolean, body: any }} req (userId/isAdmin aus der Authentifizierung, nie aus dem Body)
 * @param {{ rpc: (name: string, args: any) => Promise<any>,
 *   readAccount: (userId: string) => Promise<{ active: boolean }>,
 *   readSafety: (userId: string) => Promise<{ revision: number|string, openWarnings: number, blocked: boolean }>,
 *   readPlanHead: (userId: string) => Promise<{ version: number|string }>,
 *   transport: { kind: string, send: (req: { requestKey: string, prompt: any, signal: AbortSignal }) => Promise<any> },
 *   serverGate: { core: any, catalog: any, policy?: unknown, trustedContextFor?: (action: string) => unknown, allowSimulated?: boolean },
 *   now: () => number, deadlineMs?: number, limits?: any,
 *   timer?: { set: (fn: () => void, ms: number) => any, clear: (h: any) => void },
 *   log?: (entry: any) => void }} deps
 */
export async function handleCoachRequest(req, deps) {
  const L = { ...COACH_LIMITS, ...(coachIsObj(deps && deps.limits) ? deps.limits : {}) };
  /** @type {{ attempt: number, outcome: string, ms: number, promptBytes: number, responseBytes: number }[]} */
  const telemetry = [];
  let attemptsCounted = 0;
  let accountingPending = false;
  /** @param {string} code @param {any} [extra] */
  const done = (code, extra = {}) => ({ ok: false, code, attemptsCounted, engineResultStands: true, telemetry, ...(accountingPending ? { accountingPending: true } : {}), ...extra });
  /** Nur Codes protokollieren (nie Payloads). @param {string} code @param {number} attempt */
  const logCode = (code, attempt) => { try { if (deps && typeof deps.log === 'function') deps.log({ code, attempt }); } catch { /* Protokoll darf nie stören */ } };

  if (!deps || typeof deps.rpc !== 'function' || typeof deps.now !== 'function' || typeof deps.readAccount !== 'function'
    || typeof deps.readSafety !== 'function' || typeof deps.readPlanHead !== 'function') return done('SERVER_MISCONFIGURED');
  // N1: ohne gemeinsames Server-Gate (Safety Core + Katalog) kein Coach-Aufruf (fail closed).
  const sg = deps.serverGate;
  if (!sg || !hasServerGateCore(sg.core) || !hasServerGateCatalog(sg.catalog)) return done('SERVER_MISCONFIGURED');
  if (!deps.transport || typeof deps.transport.send !== 'function') return done('NO_TRANSPORT');
  if (deps.transport.kind !== 'simulated' && !AI_CALLS_ENABLED) return done('REAL_CALLS_DISABLED');
  if (!req || typeof req.userId !== 'string' || !req.userId) return done('AUTH_REQUIRED');
  const userId = req.userId;
  const isAdmin = req.isAdmin === true;

  // 1) Eingabe prüfen (vor jedem Zugriff auf Kontingent oder Transport).
  const vb = validateCoachBody(req.body, L.maxBodyBytes);
  if (!vb.ok) return done(vb.code);
  const ctx = buildAiContext(/** @type {any} */ (vb.task), vb.input, vb.binding);
  if (!ctx.ok) return done(ctx.code);

  const now = deps.now;
  const timer = deps.timer || { set: (/** @type {() => void} */ fn, /** @type {number} */ ms) => setTimeout(fn, ms), clear: (/** @type {any} */ h) => clearTimeout(h) };
  const startedAt = now();
  const deadlineMs = typeof deps.deadlineMs === 'number' && deps.deadlineMs > 0 ? deps.deadlineMs : L.deadlineMs;
  const remaining = () => deadlineMs - (now() - startedAt);
  const day = new Date(startedAt).toISOString().slice(0, 10);

  /**
   * Jede asynchrone Stufe ist durch die verbleibende Gesamtzeit begrenzt (bzw. bei Aufräumschritten durch cleanupMs).
   * @template T @param {() => Promise<T>} fn @param {number} [budget] @returns {Promise<T>}
   */
  const bounded = async (fn, budget) => {
    const ms = budget === undefined ? remaining() : budget;
    if (ms <= 0) throw coachErr('DEADLINE');
    /** @type {any} */
    let h = null;
    try {
      const r = await Promise.race([Promise.resolve().then(fn), new Promise((_, rej) => { h = timer.set(() => rej(coachErr('DEADLINE')), ms); })]);
      if (budget === undefined && remaining() <= 0) throw coachErr('DEADLINE');
      return /** @type {T} */ (r);
    } finally { if (h !== null) timer.clear(h); }
  };
  const isDeadline = (/** @type {any} */ e) => !!e && e.code === 'DEADLINE';

  /** @type {string[]|null} */
  let gateReasons = null;
  /**
   * Server-Gate: gemeinsames Safety-/Policy-/Katalog-Gate, Konto aktiv, Safety nicht gesperrt und bekannt, Bindung = Serverstand.
   * Liefert Fehlercode oder null.
   */
  const gate = async () => {
    const rg = coachRequestGate(sg.core, sg.catalog, { task: vb.task, input: vb.input, body: req.body, nowMs: now(), policy: sg.policy,
      trustedContextFor: sg.trustedContextFor, allowSimulated: sg.allowSimulated === true });
    if (!rg.ok) { gateReasons = Array.isArray(rg.reasonCodes) ? rg.reasonCodes : null; return rg.code; }
    /** @type {any} */ let acc; /** @type {any} */ let s; /** @type {any} */ let h;
    try {
      [acc, s, h] = await bounded(() => Promise.all([deps.readAccount(userId), deps.readSafety(userId), deps.readPlanHead(userId)]));
    } catch (e) { return isDeadline(e) ? 'DEADLINE_EXCEEDED' : 'SAFETY_UNKNOWN'; }
    if (!acc || acc.active !== true) return 'ACCOUNT_INACTIVE';
    if (!s || coachRev(s.revision) === null || typeof s.openWarnings !== 'number' || typeof s.blocked !== 'boolean') return 'SAFETY_UNKNOWN';
    if (s.blocked || s.openWarnings > 0) return 'SAFETY_BLOCK_NO_AI';
    if (coachRev(s.revision) !== vb.binding.safetyRevision) return 'SAFETY_REVISION_CHANGED';
    if (!h || coachRev(h.version) === null) return 'PLAN_UNKNOWN';
    if (coachRev(h.version) !== vb.binding.planVersion) return 'PLAN_VERSION_CHANGED';
    return null;
  };

  /** Storno (nur sinnvoll, solange sicher nichts gesendet wurde). true = Zählung zurückgegeben oder nie entstanden. @param {string} key @param {number} attempt */
  const release = async (key, attempt) => {
    try {
      const r = await bounded(() => deps.rpc('ai_quota_release_key', { p_user: userId, p_key: key }), L.cleanupMs);
      if (r && (r.ok === true || r.code === 'NOT_FOUND')) return true;
      logCode('RELEASE_REFUSED', attempt);
    } catch { logCode('RELEASE_FAILED', attempt); }
    accountingPending = true;
    return false;
  };

  /** @type {string|null} */
  let lastError = null;
  for (let attempt = 0; attempt <= AI_MAX_REPAIRS; attempt++) {
    const key = attempt === 0 ? vb.requestKey : `${vb.requestKey}:r${attempt}`;
    // 2) Gate vor der Reservierung (auch vor dem Repair).
    const g0 = await gate();
    if (g0) return done(attempt === 0 || g0 === 'DEADLINE_EXCEEDED' ? g0 : 'BINDING_CHANGED_DISCARD', { gate: g0, lastError, ...(gateReasons ? { reasonCodes: gateReasons } : {}) });
    const prompt = buildCoachPrompt(ctx, lastError);
    const promptBytes = coachEnc(prompt);
    if (promptBytes > L.maxPromptBytes) return done('PROMPT_TOO_LARGE', { lastError });

    // 3) Atomare Reservierung (idempotent je Schlüssel). Technischer Fehler → fail closed, kein Aufruf.
    /** @type {any} */ let rsv;
    try {
      rsv = await bounded(() => deps.rpc('ai_quota_reserve_key', { p_user: userId, p_key: key, p_day: day, p_limit: L.dailyLimit, p_admin_limit: L.adminLimit, p_admin: isAdmin }));
    } catch (e) {
      if (isDeadline(e)) { await release(key, attempt); return done('DEADLINE_EXCEEDED', { lastError }); }
      logCode('RESERVE_FAILED', attempt);
      return done('QUOTA_UNAVAILABLE', { lastError });
    }
    if (!coachIsObj(rsv)) return done('QUOTA_UNAVAILABLE', { lastError });
    if (rsv.replay === true && rsv.state !== 'reserved') return done('DUPLICATE_REQUEST', { lastError }); // nie erneut senden
    if (rsv.ok !== true) return done(attempt === 0 ? 'QUOTA_EXHAUSTED' : 'QUOTA_EXHAUSTED_NO_REPAIR', { lastError });

    // 4) SOFORT erneut prüfen (Konto, Safety, Planversion). Abweichung → Storno, da sicher nichts gesendet.
    const g1 = await gate();
    if (g1) {
      await release(key, attempt);
      telemetry.push({ attempt, outcome: 'RELEASED_NOT_SENT', ms: 0, promptBytes, responseBytes: 0 });
      return done(g1 === 'DEADLINE_EXCEEDED' ? g1 : attempt === 0 ? g1 : 'BINDING_CHANGED_DISCARD', { gate: g1, lastError });
    }

    // 5) Als gesendet markieren. Ab hier ist Storno ausgeschlossen (die Datenbank verweigert es).
    /** @type {any} */ let ms;
    try {
      ms = await bounded(() => deps.rpc('ai_quota_mark_sent', { p_user: userId, p_key: key }));
    } catch (e) {
      // Nicht senden. Storno versuchen; hat mark_sent doch gegriffen, verweigert die Datenbank das Storno (Zählung bleibt).
      logCode(isDeadline(e) ? 'MARK_SENT_DEADLINE' : 'MARK_SENT_FAILED', attempt);
      const released = await release(key, attempt);
      if (!released) attemptsCounted++;
      return done(isDeadline(e) ? 'DEADLINE_EXCEEDED' : 'QUOTA_UNAVAILABLE', { lastError });
    }
    if (!coachIsObj(ms) || ms.ok !== true) {
      if (coachIsObj(ms) && ms.code === 'ALREADY_SENT') return done('DUPLICATE_REQUEST', { lastError });
      logCode('MARK_SENT_REFUSED', attempt);
      await release(key, attempt);
      return done('QUOTA_UNAVAILABLE', { lastError });
    }
    attemptsCounted++;

    // 5b) N1: Gate UNMITTELBAR vor dem Senden (nach der asynchronen Kontingentbuchung). Abweichung → nicht senden. Storno ist
    //     nach mark_sent ausgeschlossen (Datenbank verweigert es), daher bleibt die Zählung und der Versuch wird ohne Versand
    //     verbucht. Kein Repair, kein Neuversuch.
    const gS = await gate();
    if (gS) {
      telemetry.push({ attempt, outcome: 'NOT_SENT_GATE_CHANGED', ms: 0, promptBytes, responseBytes: 0 });
      try {
        const c = await bounded(() => deps.rpc('ai_quota_commit', { p_user: userId, p_key: key, p_outcome: 'NOT_SENT_GATE_CHANGED' }), L.cleanupMs);
        if (!coachIsObj(c) || c.ok !== true) throw coachErr('COMMIT_REFUSED');
      } catch { logCode('COMMIT_FAILED', attempt); accountingPending = true; }
      return done(gS === 'DEADLINE_EXCEEDED' ? gS : attempt === 0 ? gS : 'BINDING_CHANGED_DISCARD', { gate: gS, lastError, notSent: true, ...(gateReasons ? { reasonCodes: gateReasons } : {}) });
    }

    // 6) Aufruf mit AbortSignal an der Gesamtdeadline.
    const ac = new AbortController();
    const t0 = now();
    /** @type {any} */ let raw = null;
    /** @type {string} */ let outcome = 'OK';
    const left = remaining();
    if (left <= 0) outcome = 'TIMEOUT';
    else {
      /** @type {any} */
      let h = null;
      try {
        raw = await Promise.race([
          Promise.resolve().then(() => deps.transport.send({ requestKey: key, prompt, signal: ac.signal })),
          new Promise((_, rej) => { h = timer.set(() => { ac.abort(); rej(coachErr('TIMEOUT')); }, left); }),
        ]);
        if (remaining() <= 0) { ac.abort(); outcome = 'TIMEOUT'; raw = null; }
      } catch (e) {
        const c = /** @type {any} */ (e) && /** @type {any} */ (e).code;
        outcome = c === 'TIMEOUT' ? 'TIMEOUT' : c === 'NOT_SENT' ? 'NOT_SENT' : COACH_PROVIDER_ERRORS.includes(c) ? c : 'NETWORK_UNCERTAIN';
      } finally { if (h !== null) timer.clear(h); }
    }
    const durationMs = Math.max(0, now() - t0);

    // 7) Größe, Parsen, Vertrag (Antwort ist untrusted data).
    let responseBytes = 0;
    /** @type {any} */ let v = null;
    if (outcome === 'OK') {
      try { responseBytes = raw === undefined || raw === null ? 0 : coachEnc(raw); } catch { responseBytes = L.maxResponseBytes + 1; }
      /** @type {any} */ let parsed = raw;
      if (responseBytes > L.maxResponseBytes) v = { ok: false, code: 'AI_RESPONSE_TOO_LARGE' };
      else if (typeof raw === 'string') { try { parsed = JSON.parse(raw); } catch { v = { ok: false, code: 'AI_RESPONSE_NOT_JSON' }; } }
      if (!v) v = validateAiResponse(ctx, parsed);
      outcome = v.ok ? 'OK' : v.code === 'AI_RESPONSE_TOO_LARGE' ? 'OVERSIZE' : v.code === 'AI_RESPONSE_NOT_JSON' ? 'PARSE_ERROR' : 'INVALID_RESPONSE';
    }
    telemetry.push({ attempt, outcome, ms: durationMs, promptBytes, responseBytes });

    // 8) Verbuchen (Zählung stammt aus der Reservierung). Fehler → Zählung bleibt, Verbuchung offen, nie neu senden.
    try {
      const c = await bounded(() => deps.rpc('ai_quota_commit', { p_user: userId, p_key: key, p_outcome: outcome }), L.cleanupMs);
      if (!coachIsObj(c) || c.ok !== true) throw coachErr('COMMIT_REFUSED');
    } catch {
      logCode('COMMIT_FAILED', attempt);
      accountingPending = true;
      return done('QUOTA_COMMIT_FAILED', { lastError: v && !v.ok ? v.code : lastError });
    }
    if (outcome === 'TIMEOUT') return done(remaining() <= 0 ? 'DEADLINE_EXCEEDED' : 'AI_TIMEOUT', { lastError });
    if (outcome === 'NOT_SENT' || outcome === 'NETWORK_UNCERTAIN') return done('AI_NETWORK_UNCERTAIN', { lastError }); // kein automatischer Neuversuch
    // Release: eindeutige Antwort des Anbieters (429, 5xx, Auth, Anfragefehler, Ablehnung) → definierter Code, kein Neuversuch.
    // Der Versuch bleibt gezählt (nach mark_sent ist Storno ausgeschlossen; Grundsatz oben).
    if (COACH_PROVIDER_ERRORS.includes(outcome)) return done(outcome === 'REFUSAL' ? 'AI_REFUSED' : outcome, { lastError });
    if (!v || !v.ok) { lastError = v ? v.code : 'AI_RESPONSE_SCHEMA_INVALID'; continue; }

    // 9) Erneutes Gate vor Rückgabe (MASTER-T22): Bindung muss weiterhin dem Serverstand entsprechen.
    const g2 = await gate();
    if (g2) return done(g2 === 'DEADLINE_EXCEEDED' ? g2 : 'BINDING_CHANGED_DISCARD', { gate: g2 });
    return { ok: true, code: 'OK', result: v, attemptsCounted, engineResultStands: false, telemetry, requiresEngineRevalidation: vb.task !== 'explanation',
      binding: { safetyRevision: vb.binding.safetyRevision, planVersion: vb.binding.planVersion }, ...(accountingPending ? { accountingPending: true } : {}) };
  }
  return done('AI_REJECTED_AFTER_REPAIR', { lastError });
}

// ───────────────────────── Simulation (Testmodus; echte Aufrufe sind gesperrt) ─────────────────────────

/** Neutrale Erklärung ohne Zahlen aus freigegebenen Codes. @param {any} payload */
function coachSimExplanation(payload) {
  const codes = Array.isArray(payload && payload.codes) ? payload.codes.slice(0, 2) : [];
  return { text: 'Die Trainingsengine hat diese Entscheidung aus deinen Trainingsdaten abgeleitet. Du entscheidest, ob du das übernimmst.', referencedCodes: codes };
}

/**
 * Simulierter Transport (Server-Testmodus), angelehnt an ai-adapter.createSimulatedTransport. Kein Netz, keine Uhr.
 * Einträge: 'auto' | 'invalid' | 'invented_id' | 'numbers' | 'not_json' | 'oversize' | 'timeout' | 'network' | 'not_sent' | ((prompt, signal) => any)
 * @param {any[]} [script]
 */
export function createSimulatedCoachTransport(script = []) {
  let i = 0;
  /** @type {{ requestKey: string, task: string, repair: boolean }[]} */
  const sent = [];
  return {
    kind: 'simulated', sent,
    /** @param {{ requestKey: string, prompt: any, signal: AbortSignal }} r */
    async send(r) {
      const step = script[i++] ?? 'auto';
      sent.push({ requestKey: r.requestKey, task: r.prompt.task, repair: !!r.prompt.repair });
      const p = r.prompt.payload;
      if (typeof step === 'function') return step(r.prompt, r.signal);
      if (step === 'not_sent') throw coachErr('NOT_SENT');
      if (step === 'network') throw coachErr('NETWORK');
      if (step === 'timeout') return new Promise((_, rej) => r.signal.addEventListener('abort', () => rej(coachErr('TIMEOUT')), { once: true }));
      if (step === 'not_json') return '{"selectedIds": ';
      if (step === 'oversize') return 'x'.repeat(COACH_LIMITS.maxResponseBytes + 1);
      if (step === 'invalid') return { foo: 'bar' };
      if (r.prompt.task === 'explanation') {
        if (step === 'numbers') return { text: 'Mach 99 Wiederholungen.', referencedCodes: [] };
        return coachSimExplanation(p);
      }
      if (r.prompt.task === 'cardio_modality_selection') return step === 'invented_id' ? { selectedIds: ['sim.erfunden'] } : { selectedIds: [p.allowedModalityIds[0]], rationaleCodes: ['PREFERENCE'] };
      const [pattern, ids] = Object.entries(p.byPattern)[0];
      if (step === 'invented_id') return { selectedIds: { [pattern]: ['sim.erfunden'] } };
      if (step === 'numbers') return { selectedIds: { [pattern]: [/** @type {any[]} */ (ids)[0]] }, sets: 5 };
      return { selectedIds: { [pattern]: [/** @type {any[]} */ (ids)[0]] }, rationaleCodes: ['VARIETY'] };
    },
  };
}

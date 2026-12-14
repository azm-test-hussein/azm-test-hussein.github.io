// GENERIERT – NICHT VON HAND ÄNDERN. Quelle: js/server-gate-core.js (gemeinsames Server-Gate, N1/C-165).
// Neu erzeugen: node scripts/build-ai-coach.mjs   ·   Drift-Prüfung: node scripts/build-ai-coach.mjs --check
// sha256(Quelle) = 2743d49047c6f314b3ee7e0677f177386b3a06afb4daf2faf284eeae69129776
// @ts-nocheck
// deno-lint-ignore-file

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

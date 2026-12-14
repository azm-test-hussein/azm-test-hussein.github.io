// AZM Trainingsengine – P6 KI-Coach: asynchrone Adapterarchitektur (Master §11, §6; M11 §10.1). Intern, nicht freigegeben.
// Die deterministische Engine bleibt verbindlich. Die KI wählt höchstens IDs aus einem Engine-Kandidatenraum oder formuliert
// Engine-Entscheidungen; jede Antwort ist untrusted data und wird streng geprüft (ai-interface.js). Sicherheit entscheidet
// ausschließlich der deterministische Gate-Zustand – nie die KI und nie ein Freitextfilter allein.
// Ablauf je Versuch: Gate (Konto, Safety, Version, Flag) → atomare Kontingent-Reservierung (idempotenter Schlüssel) → Aufruf mit
// Gesamtdeadline/AbortSignal → Größen-/Schema-/Referenzprüfung → höchstens EIN Repair → erneutes Gate vor Übernahme.
// Kosten: jeder tatsächlich abgeschickte Versuch wird verbucht (auch Fehler, Timeout, ungültige Antwort, Repair). Storniert wird
// nur, wenn sicher kein Aufruf erfolgt ist. Unsicherer Netzwerkzustand = verbrauchter Versuch, kein automatischer Neuversuch.
// In dieser Phase gibt es nur simulierte Transporte; ein echter Transport wird abgewiesen, solange AI_CALLS_ENABLED=false.
import { AI_CALLS_ENABLED, AI_MAX_REPAIRS, buildAiContext, validateAiResponse } from './ai-interface.js';
import { CODE_TEXT, DECISION_TEXT } from './progression.js';
import { swapExercise } from './planner.js';
import { READINESS_TEXT } from './adaptation.js';
import { CARDIO_TEXT } from './cardio.js';

export const AI_ADAPTER_VERSION = 'ai-adapter-0.1.0-dev';
/** Ressourcen-H (Master §11: konkrete Deadline erst nach Edge-Plattformprüfung). */
export const AI_LIMITS = Object.freeze({ maxPromptBytes: 12000, maxResponseBytes: 6000, deadlineMs: 20000, maxRepairs: AI_MAX_REPAIRS, status: 'H_DEV_DEFAULT_NOT_RELEASED', ref: 'MASTER§11' });
export const AI_OUTCOMES = Object.freeze(['OK', 'INVALID_RESPONSE', 'TIMEOUT', 'NETWORK_UNCERTAIN', 'NOT_SENT', 'OVERSIZE', 'PARSE_ERROR']);

const enc = (/** @type {any} */ v) => new TextEncoder().encode(typeof v === 'string' ? v : JSON.stringify(v)).length;
const isObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** UUID v4 (RFC 4122) aus crypto.getRandomValues – Rückfall für Safari < 15.4 (N2, R-03). */
const uuidV4 = () => {
  const b = globalThis.crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const x = [...b].map((n) => n.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
};

/**
 * Strukturierter, datensparsamer Prompt. Enthält nur Engine-Codes/IDs/erlaubte Zahlen und die unveränderlichen Regeln –
 * keine Gesundheitsdetails, keine Namen, kein Freitext des Nutzers.
 * @param {any} ctx Ergebnis buildAiContext @param {string|null} repairOf Fehlercode des vorigen Versuchs
 */
export function buildPrompt(ctx, repairOf = null) {
  const system = [
    'Du bist ein Formulierungs- und Auswahlhelfer der AZM-Trainingsengine. Die Engine entscheidet verbindlich.',
    'Antworte ausschließlich mit JSON gemäß outputContract. Keine Zahlen außer allowedNumbers. Keine Sätze, Lasten, Pausen, Pulswerte, Kalorien.',
    'Keine Diagnosen, keine medizinischen Aussagen, keine Sicherheitsentscheidungen, kein HIIT/Sprint. Nur IDs aus dem Kandidatenraum.',
  ].join(' ');
  return { version: AI_ADAPTER_VERSION, task: ctx.task, locale: ctx.locale, system, immutableRules: ctx.immutableRules, outputContract: ctx.outputContract, payload: ctx.payload,
    repair: repairOf ? { previousErrorCode: repairOf, instruction: 'Vorige Antwort verletzte den Vertrag. Halte dich strikt an outputContract.' } : null };
}

/**
 * Adapter erzeugen. Alle Abhängigkeiten injiziert (Tests/Vorschau: simuliert).
 * @param {{ transport: { kind: string, send: (req: { requestKey: string, prompt: any, signal: AbortSignal }) => Promise<any> },
 *   quota: { reserve: (key: string) => Promise<any>, commit: (reservationId: string, info: any) => Promise<any>, release: (reservationId: string) => Promise<any> },
 *   readGate: () => Promise<{ enabled: boolean, accountId: string|null, safetyRevision: string|null, planVersion: string|null, safetyBlocked: boolean }>,
 *   now?: () => number, newKey?: () => string, deadlineMs?: number, timer?: { set: (fn: () => void, ms: number) => any, clear: (h: any) => void } }} deps
 */
export function createAiAdapter(deps) {
  const now = deps.now || (() => Date.now());
  const timer = deps.timer || { set: (/** @type {() => void} */ fn, /** @type {number} */ ms) => setTimeout(fn, ms), clear: (/** @type {any} */ h) => clearTimeout(h) };
  // Anfrageschlüssel müssen kontoweit eindeutig sein (idempotente Reservierung); daher zufällige UUID, nicht Zeit+Zähler.
  // N2 (R-03): Safari < 15.4 ohne crypto.randomUUID → gleichwertige UUID v4 aus crypto.getRandomValues.
  const newKey = deps.newKey || (() => 'ai-' + (typeof globalThis.crypto.randomUUID === 'function' ? globalThis.crypto.randomUUID() : uuidV4()));
  const deadlineMs = deps.deadlineMs || AI_LIMITS.deadlineMs;
  /** @type {Set<string>} */ const inFlight = new Set();

  /** Deterministischer Gate-Vergleich gegen die Bindung. @param {any} g @param {any} binding */
  const gateCode = (g, binding) => {
    if (!g || g.enabled !== true) return 'AI_NOT_ENABLED';
    if (g.safetyBlocked !== false) return 'SAFETY_BLOCK_NO_AI';
    if (!g.accountId || g.accountId !== binding.accountId) return 'ACCOUNT_CHANGED';
    if (g.safetyRevision !== binding.safetyRevision) return 'SAFETY_REVISION_CHANGED';
    if (g.planVersion !== binding.planVersion) return 'PLAN_VERSION_CHANGED';
    return null;
  };

  /**
   * Einen KI-Schritt ausführen. Liefert immer ein Ergebnis; bei jeder Abweichung bleibt das Engine-Ergebnis stehen.
   * @param {string} task @param {any} input @param {{ accountId: string, safetyRevision: string, planVersion: string, locale?: string }} binding
   */
  async function run(task, input, binding) {
    /** @type {any[]} */ const attempts = [];
    const quota = { reserved: 0, committed: 0, released: 0 };
    const done = (/** @type {string} */ code, /** @type {any} */ extra = {}) => ({ used: false, code, engineResultStands: true, attempts, attemptsCounted: attempts.filter((a) => a.counted).length, quota, adapterVersion: AI_ADAPTER_VERSION, ...extra });
    if (!deps.transport || typeof deps.transport.send !== 'function') return done('NO_TRANSPORT');
    if (deps.transport.kind !== 'simulated' && !AI_CALLS_ENABLED) return done('REAL_CALLS_DISABLED');
    if (!isObj(binding) || !binding.accountId) return done('AI_BINDING_MISSING');
    const ctx = buildAiContext(/** @type {any} */ (task), input, binding);
    if (!ctx.ok) return done(ctx.code);
    const flightKey = `${binding.accountId}|${task}`;
    if (inFlight.has(flightKey)) return done('DUPLICATE_REQUEST_RUNNING');
    inFlight.add(flightKey);
    const baseKey = newKey();
    const startedAt = now();
    try {
      /** @type {string|null} */ let lastError = null;
      for (let attempt = 0; attempt <= AI_LIMITS.maxRepairs; attempt++) {
        // 1) Gate vor JEDEM Aufruf (auch Repair).
        const g0 = await deps.readGate();
        const gc = gateCode(g0, binding);
        if (gc) return done(attempt === 0 ? gc : 'BINDING_CHANGED_DISCARD', { gate: gc, lastError });
        const prompt = buildPrompt(ctx, lastError);
        const promptBytes = enc(prompt);
        if (promptBytes > AI_LIMITS.maxPromptBytes) return done('PROMPT_TOO_LARGE', { promptBytes });
        const remaining = deadlineMs - (now() - startedAt);
        if (remaining <= 0) return done('DEADLINE_EXCEEDED', { lastError });
        // 2) Atomare Reservierung (idempotent je Versuch).
        const requestKey = `${baseKey}:${attempt}`;
        const rsv = await deps.quota.reserve(requestKey);
        if (!rsv || rsv.ok !== true) return done(attempt === 0 ? 'QUOTA_EXHAUSTED' : 'QUOTA_EXHAUSTED_NO_REPAIR', { lastError });
        quota.reserved++;
        // 3) Aufruf mit Deadline.
        const ac = new AbortController();
        /** @type {any} */ let timedOut = false;
        const h = timer.set(() => { timedOut = true; ac.abort(); }, remaining);
        const t0 = now();
        /** @type {any} */ let raw; /** @type {string} */ let outcome = 'OK';
        try {
          raw = await Promise.race([deps.transport.send({ requestKey, prompt, signal: ac.signal }),
            new Promise((_, rej) => ac.signal.addEventListener('abort', () => rej(Object.assign(new Error('timeout'), { code: 'TIMEOUT' })), { once: true }))]);
        } catch (e) {
          const code = /** @type {any} */ (e) && /** @type {any} */ (e).code;
          outcome = timedOut || code === 'TIMEOUT' ? 'TIMEOUT' : code === 'NOT_SENT' ? 'NOT_SENT' : 'NETWORK_UNCERTAIN';
        } finally { timer.clear(h); }
        const durationMs = now() - t0;
        if (outcome === 'NOT_SENT') {
          // Nur hier ist sicher, dass kein Aufruf erfolgte → Reservierung stornieren.
          await deps.quota.release(rsv.reservationId); quota.released++;
          attempts.push({ attempt, requestKey, outcome, counted: false, promptBytes, durationMs });
          return done('NETWORK_NOT_SENT', { lastError });
        }
        await deps.quota.commit(rsv.reservationId, { outcome, promptBytes, durationMs }); quota.committed++;
        if (outcome !== 'OK') {
          attempts.push({ attempt, requestKey, outcome, counted: true, promptBytes, durationMs });
          return done(outcome === 'TIMEOUT' ? 'AI_TIMEOUT' : 'AI_NETWORK_UNCERTAIN', { lastError }); // kein automatischer Neuversuch
        }
        // 4) Größe, Parsen, Vertrag.
        const responseBytes = enc(raw ?? '');
        /** @type {any} */ let parsed = raw;
        let code = 'OK';
        if (responseBytes > AI_LIMITS.maxResponseBytes) code = 'AI_RESPONSE_TOO_LARGE';
        else if (typeof raw === 'string') { try { parsed = JSON.parse(raw); } catch { code = 'AI_RESPONSE_NOT_JSON'; } }
        /** @type {any} */ const v = code === 'OK' ? validateAiResponse(ctx, parsed) : { ok: false, code };
        attempts.push({ attempt, requestKey, outcome: v.ok ? 'OK' : 'INVALID_RESPONSE', code: v.code, counted: true, promptBytes, responseBytes, durationMs });
        if (!v.ok) { lastError = v.code; continue; }
        // 5) Erneutes Gate vor Übernahme (MASTER-T22).
        const g1 = await deps.readGate();
        const gc1 = gateCode(g1, binding);
        if (gc1) return done('BINDING_CHANGED_DISCARD', { gate: gc1 });
        return { ...done('OK'), used: true, engineResultStands: false, result: v, requiresEngineRevalidation: task !== 'explanation' };
      }
      return done('AI_REJECTED_AFTER_REPAIR', { lastError });
    } finally { inFlight.delete(flightKey); }
  }
  return { run, version: AI_ADAPTER_VERSION };
}

// ───────────────────────── Simulation (nur Tests/Vorschau) ─────────────────────────

/**
 * Simuliertes Tageskontingent: atomar (Prüfen+Setzen ohne await dazwischen), idempotent je requestKey, kein unendlicher Admin-Pfad.
 * @param {{ limit: number, used?: number }} o
 */
export function createSimulatedQuota(o) {
  let used = o.used || 0; let n = 0;
  /** @type {Map<string, any>} */ const byKey = new Map();
  /** @type {Map<string, any>} */ const byId = new Map();
  const log = /** @type {any[]} */ ([]);
  return {
    async reserve(/** @type {string} */ key) {
      if (byKey.has(key)) return byKey.get(key); // idempotent: keine Doppelbuchung bei Wiederholung
      if (used >= o.limit) { const r = { ok: false, code: 'QUOTA_EXHAUSTED' }; return r; }
      used++; const r = { ok: true, reservationId: 'rsv-' + (++n), key };
      byKey.set(key, r); byId.set(r.reservationId, { key, state: 'reserved' }); log.push(['reserve', key]); return r;
    },
    async commit(/** @type {string} */ id, /** @type {any} */ info) { const x = byId.get(id); if (x && x.state === 'reserved') { x.state = 'committed'; x.outcome = info.outcome; log.push(['commit', x.key, info.outcome]); } return { ok: !!x }; },
    async release(/** @type {string} */ id) { const x = byId.get(id); if (x && x.state === 'reserved') { x.state = 'released'; used--; log.push(['release', x.key]); } return { ok: !!x }; },
    get used() { return used; }, get limit() { return o.limit; }, log,
  };
}

/** Deutsche Formulierung einer Engine-Entscheidung aus freigegebenen Codes (Simulation einer KI-Antwort). @param {any} payload */
function simulatedExplanation(payload) {
  const dec = /** @type {any} */ (DECISION_TEXT)[payload.decision] || /** @type {any} */ (READINESS_TEXT)[payload.decision] || /** @type {any} */ (CARDIO_TEXT)[payload.decision] || 'Die Engine hat eine Entscheidung getroffen.';
  const parts = payload.codes.map((/** @type {string} */ c) => /** @type {any} */ (CODE_TEXT)[c]).filter(Boolean).slice(0, 2);
  const nums = payload.allowedNumbers.length >= 2 ? ` Konkret: von ${String(payload.allowedNumbers[0]).replace('.', ',')} auf ${String(payload.allowedNumbers[1]).replace('.', ',')}.` : '';
  const text = `${dec}${parts.length ? ' Grund: ' + parts.join(' ') : ''}${nums} Du entscheidest, ob du das übernimmst.`.replace(/\d+(?:[.,]\d+)?/g, (m) => (payload.allowedNumbers.includes(Number(m.replace(',', '.'))) ? m : ''));
  return { text, referencedCodes: payload.codes.slice(0, 2) };
}

/**
 * Simulierter Transport. `script` legt je Aufruf das Verhalten fest (zyklisch nicht; danach 'auto').
 * Einträge: 'auto' | 'invalid' | 'invented_id' | 'numbers' | 'not_json' | 'oversize' | 'timeout' | 'network' | 'not_sent' | 'hiit_text' | ((prompt) => any)
 * @param {any[]} [script] @param {{ onSend?: (req: any) => void }} [hooks]
 */
export function createSimulatedTransport(script = [], hooks = {}) {
  let i = 0; const sent = /** @type {any[]} */ ([]);
  return {
    kind: 'simulated', sent,
    async send(/** @type {any} */ req) {
      const step = script[i++] ?? 'auto';
      sent.push({ requestKey: req.requestKey, task: req.prompt.task, repair: !!req.prompt.repair });
      if (hooks.onSend) hooks.onSend(req);
      const p = req.prompt.payload;
      if (typeof step === 'function') return step(req.prompt);
      if (step === 'not_sent') throw Object.assign(new Error('offline'), { code: 'NOT_SENT' });
      if (step === 'network') throw Object.assign(new Error('reset'), { code: 'NETWORK' });
      if (step === 'timeout') return new Promise((_, rej) => req.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { code: 'TIMEOUT' })), { once: true }));
      if (step === 'not_json') return '{"selectedIds": ';
      if (step === 'oversize') return 'x'.repeat(AI_LIMITS.maxResponseBytes + 1);
      if (step === 'invalid') return { foo: 'bar' };
      if (req.prompt.task === 'explanation') {
        if (step === 'numbers') return { text: 'Mach 99 Wiederholungen.', referencedCodes: [] };
        if (step === 'hiit_text') return { text: 'Danach HIIT.', referencedCodes: [] };
        return simulatedExplanation(p);
      }
      if (req.prompt.task === 'cardio_modality_selection') return step === 'invented_id' ? { selectedIds: ['sim.erfunden'] } : { selectedIds: [p.allowedModalityIds[0]], rationaleCodes: ['PREFERENCE'] };
      const [pattern, ids] = Object.entries(p.byPattern)[0];
      if (step === 'invented_id') return { selectedIds: { [pattern]: ['sim.erfunden'] } };
      if (step === 'numbers') return { selectedIds: { [pattern]: [/** @type {any[]} */ (ids)[0]] }, sets: 5 };
      return { selectedIds: { [pattern]: [/** @type {any[]} */ (ids)[0]] }, rationaleCodes: ['VARIETY'] };
    },
  };
}

// ───────────────────────── Coach-Funktionen (Engine bleibt verbindlich) ─────────────────────────

/**
 * Erklärung einer Engine-Entscheidung (Progression, Anpassung, Bereitschaft, Cardio). Ohne KI oder bei jeder Abweichung
 * wird der deterministische Engine-Text verwendet. Die KI ändert nie Entscheidung, Codes oder Zahlen.
 * @param {any} adapter @param {{ decision: string, codes: string[], numbers?: number[], engineText: string[] }} decision @param {any} binding
 */
export async function coachExplain(adapter, decision, binding) {
  const fallback = { source: 'engine', text: decision.engineText.join(' '), decision: decision.decision, codes: decision.codes };
  if (!adapter) return { ...fallback, ai: { code: 'NO_ADAPTER' } };
  const r = await adapter.run('explanation', { decision: decision.decision, codes: decision.codes, numbers: decision.numbers || [] }, binding);
  if (!r.used) return { ...fallback, ai: { code: r.code, attemptsCounted: r.attemptsCounted } };
  return { source: 'ai_phrased', text: r.result.text, engineText: fallback.text, decision: decision.decision, codes: decision.codes, ai: { code: 'OK', attemptsCounted: r.attemptsCounted },
    label: 'Von der KI formuliert. Entscheidung und Zahlen stammen aus der Trainingsengine.' };
}

/**
 * Übungsalternative: Engine bildet den Kandidatenraum (nur gelistete, weiterhin zulässige Alternativen, deren Tausch die Engine
 * vollständig neu berechnen kann), die KI darf daraus wählen, die Engine berechnet den Tausch. Ergebnis braucht Bestätigung.
 * @param {any} adapter @param {any} plan @param {any} req @param {any} db @param {{ sessionIndex: number, exerciseId: string }} target @param {any} binding
 */
export async function coachAlternative(adapter, plan, req, db, target, binding) {
  const s = plan && plan.ok && plan.sessions[target.sessionIndex];
  const e = s && s.exercises.find((/** @type {any} */ x) => x.exerciseId === target.exerciseId);
  if (!e) return { ok: false, code: 'EXERCISE_NOT_IN_PLAN' };
  const feasible = (e.alternatives || []).map((/** @type {string} */ id) => ({ id, r: swapExercise(plan, req, { sessionIndex: target.sessionIndex, exerciseId: e.exerciseId, toId: id }, db) })).filter((/** @type {any} */ x) => x.r.ok);
  if (!feasible.length) return { ok: false, code: 'NO_FEASIBLE_ALTERNATIVE', automaticChange: false };
  const engineChoice = feasible[0];
  let chosen = engineChoice; let source = 'engine';
  /** @type {any} */
  let ai = { code: 'NO_ADAPTER' };
  if (adapter) {
    const r = await adapter.run('exercise_selection', { candidateSpace: { ok: true, byPattern: { [e.pattern]: feasible.map((/** @type {any} */ x) => x.id) } } }, binding);
    ai = { code: r.code, attemptsCounted: r.attemptsCounted };
    if (r.used) {
      const id = r.result.selectedIds[e.pattern][0];
      const hit = feasible.find((/** @type {any} */ x) => x.id === id);
      // Engine-Neuvalidierung der KI-Wahl (Kandidat könnte inzwischen unzulässig sein).
      if (hit) { chosen = hit; source = 'ai_selected'; ai.rationaleCodes = r.result.rationaleCodes; } else ai.code = 'AI_CHOICE_NOT_REVALIDATED';
    }
  }
  return { ok: true, code: 'ALTERNATIVE_PROPOSAL', source, requiresUserConfirmation: true, automaticChange: false,
    proposal: { kind: 'exercise_swap', binding: { planVersion: binding.planVersion, safetyRevision: binding.safetyRevision, accountId: binding.accountId }, swap: { sessionIndex: target.sessionIndex, exerciseId: e.exerciseId, toId: chosen.id } },
    preview: chosen.r.change, plan: chosen.r.plan, otherOptions: feasible.filter((/** @type {any} */ x) => x !== chosen).map((/** @type {any} */ x) => x.id), ai };
}

/**
 * Bestätigten Tausch übernehmen: Konto, Safety und Version erneut prüfen, dann die Engine erneut rechnen lassen (nicht das
 * gespeicherte Vorschauergebnis übernehmen).
 * @param {any} proposal @param {{ accountId: string, safetyRevision: string, planVersion: string, safetyBlocked: boolean, plan: any, req: any, db: any }} current @param {'accept'|'reject'} choice
 */
export function applyCoachSwap(proposal, current, choice) {
  if (choice !== 'accept') return { applied: false, code: 'REJECTED_BY_USER' };
  if (!proposal || proposal.kind !== 'exercise_swap') return { applied: false, code: 'PROPOSAL_INVALID' };
  if (current.safetyBlocked !== false) return { applied: false, code: 'SAFETY_BLOCK' };
  const b = proposal.binding;
  if (b.accountId !== current.accountId) return { applied: false, code: 'ACCOUNT_CHANGED' };
  if (b.safetyRevision !== current.safetyRevision || b.planVersion !== current.planVersion) return { applied: false, code: 'PROPOSAL_STALE' };
  const r = swapExercise(current.plan, current.req, proposal.swap, current.db);
  if (!r.ok) return { applied: false, code: r.code };
  return { applied: true, code: 'APPLIED', plan: r.plan, change: r.change, newPlanVersionRequired: true };
}

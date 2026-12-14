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
import { AI_CALLS_ENABLED, AI_MAX_REPAIRS, AI_TASKS, buildAiContext, validateAiResponse } from './training-engine/ai-interface.js';
import { coachRequestGate, hasServerGateCatalog, hasServerGateCore } from './server-gate-core.js';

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

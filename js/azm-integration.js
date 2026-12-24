// AZM 2.0 P7 – technische Integrationsschicht (Client). Verbindet Trainingsengine, Planversionierung (Server: plan_get/plan_commit),
// Safety-Serverstand (safety_my_state), KI-Coach (Edge Function ai-coach) und lokale Persistenz. Alle Abhängigkeiten injiziert.
// Grundsätze: Server ist autoritativ für Planversion, Safety-Revision und Kontingent. Offline oder bei unklarem Serverstand wird
// KEINE Änderung angewendet (Master §5/§11). Jede Übernahme trägt eine Entscheidungs-ID (idempotent, MASTER-T21) und eine
// Basisversion (veraltete Vorschläge werden abgewiesen). KI-Ergebnisse werden im Client erneut gegen den Vertrag geprüft und
// nur übernommen, wenn Konto/Safety/Planversion unverändert sind. Die verbindliche Engine-Begründung wird immer mitgeliefert.
import { buildAiContext, validateAiResponse } from './training-engine/ai-interface.js';

export const INTEGRATION_VERSION = 'azm-integration-0.1.0-dev';
export const PLAN_KINDS = Object.freeze(['generate', 'swap', 'deload', 'reentry', 'frequency', 'cardio', 'progression', 'phase_end']);
/**
 * C-174: Client-Arten, die der Server (plan_commit, Migrationen P7/N1) nicht eigens kennt, werden mit der fachlich nächsten
 * Serverart übertragen. Lokal (Historie) bleibt die eigene Art sichtbar. Eine eigene Serverart braucht eine Migration (offen).
 * phase_end = Entlastung beenden / Wiedereinstieg abschließen (Rückkehr zum regulären Plan) → Server-Art „reentry“.
 */
export const SERVER_KIND = Object.freeze({ phase_end: 'reentry' });
/** Art, mit der ein Vorschlag an den Server geht. @param {string} kind */
export const serverKind = (kind) => /** @type {Record<string, string>} */ (SERVER_KIND)[kind] || kind;
/** Client-Gesamtfrist für einen Coach-Aufruf (H; Server hat eigene Frist, Client wartet etwas länger). */
export const CLIENT_LIMITS = Object.freeze({ coachDeadlineMs: 25000, rpcDeadlineMs: 10000, status: 'H_DEV_DEFAULT_NOT_RELEASED' });

const isObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** Promise mit Frist; Fristablauf → Fehler mit Code DEADLINE. @template T @param {Promise<T>} p @param {number} ms @param {any} timer */
function within(p, ms, timer) {
  /** @type {any} */
  let h;
  return Promise.race([p, new Promise((_, rej) => { h = timer.set(() => rej(Object.assign(new Error('deadline'), { code: 'DEADLINE' })), ms); })]).finally(() => timer.clear(h));
}

/** Leerer lokaler Engine-Zustand (im App-Zustand unter state.azmEngine). */
export const emptyEngineState = () => ({ v: 1, planVersion: 0, plan: null, safetyRevision: null, appliedDecisionIds: [], exposures: [], checkins: [], cardioLogs: [], history: [] });

/**
 * Integrationsschicht erzeugen.
 * @param {{ rpc: (name: string, args?: any) => Promise<{ data: any, error: any }>, invoke?: (fn: string, body: any) => Promise<{ data: any, error: any }>,
 *   getEngineState: () => any, setEngineState: (s: any) => void, accountId: () => (string|null), online: () => boolean,
 *   serverEnabled: boolean, coachEnabled?: boolean, newId: () => string, now?: () => number,
 *   timer?: { set: (fn: () => void, ms: number) => any, clear: (h: any) => void } }} deps
 */
export function createIntegration(deps) {
  const timer = deps.timer || { set: (/** @type {() => void} */ fn, /** @type {number} */ ms) => setTimeout(fn, ms), clear: (/** @type {any} */ h) => clearTimeout(h) };
  const now = deps.now || (() => Date.now());
  /** @type {Set<string>} */ const inFlight = new Set();
  const st = () => { const s = deps.getEngineState(); return isObj(s) ? s : emptyEngineState(); };

  /** RPC mit Frist; Fehler/Offline → {ok:false, code}. @param {string} name @param {any} [args] */
  async function call(name, args) {
    if (!deps.online()) return { ok: false, code: 'OFFLINE' };
    try {
      const r = await within(deps.rpc(name, args), CLIENT_LIMITS.rpcDeadlineMs, timer);
      if (r.error) return { ok: false, code: 'RPC_ERROR' };
      return { ok: true, data: r.data };
    } catch (e) { return { ok: false, code: /** @type {any} */ (e).code === 'DEADLINE' ? 'RPC_DEADLINE' : 'RPC_ERROR' }; }
  }

  /**
   * Aktueller Gate-Zustand: Konto, Safety-Revision und offene Warnungen (Server, geräteübergreifend), Planversion.
   * Unklar → blocked:true (nie „keine Warnung“).
   */
  async function gateState() {
    const accountId = deps.accountId();
    if (!accountId) return { ok: false, blocked: true, code: 'NO_ACCOUNT' };
    if (!deps.serverEnabled) {
      const s = st();
      return { ok: true, local: true, accountId, safetyRevision: s.safetyRevision, planVersion: s.planVersion, openWarnings: null, blocked: true, code: 'SERVER_AUTHORITY_UNAVAILABLE' };
    }
    const [sf, pl] = await Promise.all([call('safety_my_state'), call('plan_get')]);
    if (!sf.ok || !pl.ok) return { ok: false, blocked: true, code: !sf.ok ? 'SAFETY_UNKNOWN' : 'PLAN_UNKNOWN', accountId };
    if (deps.accountId() !== accountId) return { ok: false, blocked: true, code: 'ACCOUNT_CHANGED' };
    const warnings = Array.isArray(sf.data && sf.data.warnings) ? sf.data.warnings : null;
    const open = warnings ? warnings.filter((/** @type {any} */ w) => w && w.state !== 'resolved').length + (sf.data.overflow ? 1 : 0) : null;
    const rev = sf.data && sf.data.revision != null ? String(sf.data.revision) : null;
    return { ok: true, accountId, safetyRevision: rev, planVersion: Number(pl.data && pl.data.version) || 0, serverPlan: pl.data, openWarnings: open,
      blocked: open === null || open > 0 || rev === null, code: open === null || rev === null ? 'SAFETY_UNKNOWN' : open > 0 ? 'SAFETY_BLOCK' : 'OK' };
  }

  /** Serverplan in lokalen Zustand übernehmen (Server gewinnt; lokale Entwürfe werden nie still hochgeschoben). */
  async function pullPlan() {
    if (!deps.serverEnabled) return { ok: true, code: 'LOCAL_ONLY', version: st().planVersion };
    const accountId = deps.accountId();
    const r = await call('plan_get');
    if (!r.ok) return { ok: false, code: r.code };
    if (deps.accountId() !== accountId) return { ok: false, code: 'ACCOUNT_CHANGED' };
    const s = st();
    const version = Number(r.data && r.data.version) || 0;
    deps.setEngineState({ ...s, planVersion: version, plan: version ? r.data.plan : null, safetyRevision: r.data && r.data.safetyRevision != null ? String(r.data.safetyRevision) : s.safetyRevision });
    return { ok: true, code: 'OK', version };
  }

  /**
   * Bestätigte Änderung als neue Planversion atomar speichern.
   * proposal: { decisionId, kind, baseVersion, safetyRevision, plan }. Offline/unklar → nicht angewendet.
   * @param {any} proposal
   */
  async function commitPlan(proposal) {
    if (!isObj(proposal) || typeof proposal.decisionId !== 'string' || !PLAN_KINDS.includes(proposal.kind) || !isObj(proposal.plan) || !Number.isInteger(proposal.baseVersion)) return { applied: false, code: 'PROPOSAL_INVALID' };
    const s = st();
    if (s.appliedDecisionIds.includes(proposal.decisionId)) return { applied: false, code: 'PROPOSAL_ALREADY_APPLIED', version: s.planVersion };
    if (inFlight.has(proposal.decisionId)) return { applied: false, code: 'APPLY_RUNNING' };
    const accountId = deps.accountId();
    if (!accountId) return { applied: false, code: 'NO_ACCOUNT' };
    inFlight.add(proposal.decisionId);
    try {
      if (!deps.serverEnabled) {
        // Lokaler Testbetrieb ohne Server: gleiche Regeln (Basisversion, Idempotenz), aber ausdrücklich ohne Serverautorität.
        if (proposal.baseVersion !== s.planVersion) return { applied: false, code: 'PLAN_VERSION_CONFLICT', current: s.planVersion };
        const version = s.planVersion + 1;
        deps.setEngineState({ ...s, planVersion: version, plan: proposal.plan, appliedDecisionIds: [...s.appliedDecisionIds, proposal.decisionId].slice(-200),
          history: [...s.history, { version, kind: proposal.kind, decisionId: proposal.decisionId, at: now(), local: true }].slice(-50) });
        return { applied: true, code: 'APPLIED_LOCAL_ONLY', version, serverAuthority: false };
      }
      const r = await call('plan_commit', { p_base_version: proposal.baseVersion, p_decision_id: proposal.decisionId, p_kind: serverKind(proposal.kind), p_plan: proposal.plan, p_safety_revision: Number(proposal.safetyRevision) });
      if (deps.accountId() !== accountId) return { applied: false, code: 'ACCOUNT_CHANGED' };
      if (!r.ok) return { applied: false, code: r.code === 'OFFLINE' ? 'OFFLINE_NOT_APPLIED' : 'SERVER_UNAVAILABLE_NOT_APPLIED' };
      const d = r.data || {};
      if (d.ok !== true) return { applied: false, code: d.code || 'COMMIT_REJECTED', current: d.current ?? null };
      const cur = st();
      deps.setEngineState({ ...cur, planVersion: d.version, plan: proposal.plan, safetyRevision: d.safetyRevision != null ? String(d.safetyRevision) : cur.safetyRevision,
        appliedDecisionIds: [...cur.appliedDecisionIds.filter((/** @type {string} */ x) => x !== proposal.decisionId), proposal.decisionId].slice(-200),
        history: [...cur.history, { version: d.version, kind: proposal.kind, ...(serverKind(proposal.kind) !== proposal.kind ? { serverKind: serverKind(proposal.kind) } : {}), decisionId: proposal.decisionId, at: now(), replay: d.replay === true }].slice(-50) });
      return { applied: true, code: d.replay ? 'APPLIED_REPLAY' : 'APPLIED', version: d.version, serverAuthority: true };
    } finally { inFlight.delete(proposal.decisionId); }
  }

  /**
   * Vorschlag für eine Planänderung bilden (an aktuelle Basis gebunden). Wird erst nach Nutzerbestätigung committet.
   * @param {string} kind @param {any} plan @param {any} gate Ergebnis gateState()
   */
  function propose(kind, plan, gate) {
    return { decisionId: deps.newId(), kind, plan, baseVersion: gate.planVersion ?? st().planVersion, safetyRevision: gate.safetyRevision, accountId: gate.accountId, createdAt: now() };
  }

  /**
   * KI-Coach über die Edge Function. Der Server reserviert, gated und validiert; der Client prüft erneut und übernimmt nur bei
   * unveränderter Bindung. Ohne Freigabe/Server/Netz: Engine-Ergebnis bleibt (kein Fehlerzustand für den Nutzer).
   * @param {string} task @param {any} input @param {{ safetyRevision: string, planVersion: number, accountId: string }} binding
   */
  async function coach(task, input, binding) {
    const fallback = (/** @type {string} */ code, /** @type {any} */ extra = {}) => ({ used: false, code, engineResultStands: true, ...extra });
    if (!deps.coachEnabled || !deps.serverEnabled || !deps.invoke) return fallback('AI_NOT_ENABLED');
    if (!deps.online()) return fallback('OFFLINE');
    const ctx = buildAiContext(/** @type {any} */ (task), input, { safetyRevision: String(binding.safetyRevision), planVersion: String(binding.planVersion) });
    if (!ctx.ok) return fallback(ctx.code);
    const requestKey = deps.newId().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
    const key = `${binding.accountId}|${task}`;
    if (inFlight.has(key)) return fallback('DUPLICATE_REQUEST_RUNNING');
    inFlight.add(key);
    try {
      /** @type {any} */
      let r;
      try { r = await within(deps.invoke('ai-coach', { task, input, binding: { safetyRevision: binding.safetyRevision, planVersion: binding.planVersion }, requestKey }), CLIENT_LIMITS.coachDeadlineMs, timer); }
      catch (e) { return fallback(/** @type {any} */ (e).code === 'DEADLINE' ? 'CLIENT_DEADLINE' : 'NETWORK_ERROR', { mayHaveCounted: true }); }
      const d = r && r.data;
      if (r.error || !isObj(d)) return fallback('SERVER_ERROR', { mayHaveCounted: true });
      if (d.ok !== true) return fallback(d.code || 'SERVER_REJECTED', { attemptsCounted: d.attemptsCounted ?? null });
      // Serverergebnis ist untrusted: Antwortform zurückführen und clientseitig erneut gegen denselben Vertrag prüfen.
      const res = isObj(d.result) ? validateAiResponse(ctx, stripValidated(d.result)) : { ok: false, code: 'AI_RESPONSE_SCHEMA_INVALID' };
      if (!res.ok) return fallback('CLIENT_REVALIDATION_FAILED', { attemptsCounted: d.attemptsCounted });
      const g = await gateState();
      if (g.accountId !== binding.accountId || String(g.safetyRevision) !== String(binding.safetyRevision) || g.planVersion !== binding.planVersion || g.blocked) return fallback('BINDING_CHANGED_DISCARD', { attemptsCounted: d.attemptsCounted });
      return { used: true, code: 'OK', result: res, attemptsCounted: d.attemptsCounted, requiresEngineRevalidation: task !== 'explanation' };
    } finally { inFlight.delete(key); }
  }

  return { gateState, pullPlan, commitPlan, propose, coach, version: INTEGRATION_VERSION };
}

/** Server liefert das validierte Ergebnis ({ok, code, selectedIds|text, …}); für die erneute Prüfung auf Antwortform zurückführen. @param {any} r */
function stripValidated(r) {
  if (typeof r.text === 'string') return { text: r.text, referencedCodes: r.referencedCodes || [] };
  /** @type {any} */
  const o = { selectedIds: r.selectedIds };
  if (r.rationaleCodes && r.rationaleCodes.length) o.rationaleCodes = r.rationaleCodes;
  return o;
}

/**
 * Erklärung für die Anzeige: verbindlicher Engine-Text ist IMMER enthalten; ein KI-Text ist nur Zusatz und als solcher markiert.
 * @param {{ engineText: string[] }} decision @param {any} coachResult
 */
export function explanationForDisplay(decision, coachResult) {
  const binding = decision.engineText.join(' ');
  if (!coachResult || coachResult.used !== true) return { bindingText: binding, aiText: null, note: null };
  return { bindingText: binding, aiText: coachResult.result.text, note: 'Zusätzlich von der KI formuliert. Verbindlich ist der Text von AZM.' };
}

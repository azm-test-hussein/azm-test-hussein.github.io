// Supabase Edge Function "ai-coach" (AZM 2.0 P7, ENTWURF – nicht freigegeben, nicht deployt).
// Dünne Hülle um den serverseitigen KI-Coach-Kern (kanonisch in js/ai-coach-server-core.js, hier als generiertes Bündel,
// siehe scripts/build-ai-coach.mjs). Der Kern prüft Eingabe, Safety-/Plan-Bindung, reserviert atomar je Anfrage-Schlüssel
// (ai_quota_reserve_key, nur service_role), sendet mit Gesamtdeadline, validiert die Antwort und verbucht jeden Versuch.
// In dieser Phase:
//   * Feature-Flag AI_COACH_SERVER_ENABLED muss "true" sein, sonst 503 FEATURE_NOT_RELEASED (Standard: aus).
//   * Transport simuliert (keine KI-Aufrufe). N2: ein echter Anthropic-Transport liegt vorbereitet in anthropic-transport.ts,
//     wird aber nur gewählt, wenn AI_CALLS_ENABLED (Kern, heute false) UND AI_COACH_REAL_TRANSPORT="true" UND
//     ANTHROPIC_API_KEY gesetzt sind und AZM_AI_MODEL ein Modell der Allowlist nennt (../_shared/ai-config.ts); zusätzlich weist der Kern jeden echten Transport ab, solange AI_CALLS_ENABLED=false.
//   * Tageslimit 30, Admin-Limit ausdrücklich 100 (kein unendlicher Pfad).
//   * Beta (E-K3): nur auf dem echten Transportpfad Monatsbudget (../_shared/ai-budget.ts) vor der Reservierung prüfen
//     (erschöpft → 503 AI_BUDGET_EXHAUSTED, Lesefehler → 503 AI_BUDGET_UNAVAILABLE, nichts reserviert) und erneut unmittelbar
//     vor jedem Versand; Kosteneintrag nach jeder Antwort. Der simulierte Transport kostet nichts und wird nicht begrenzt.
//   * N1 (C-165): gemeinsames Server-Gate wie generate-plan (Safety Core aus dessen Server-Bündel, Exercise Database 2.0):
//     akute Warnmeldung im Request, Policy-Gate je Aufgabe (nur Entwurfs-Policy des Servers, Vertrauenskontext aus dem
//     Auth-Pfad → derzeit immer gesperrt, AI_POLICY_BLOCKED), Kandidaten-IDs gegen den Serverkatalog. Kein Bypass,
//     simulierte Katalogeinträge sind hier nie erlaubt.
// Telemetrie nur Codes/Zeiten/Bytezahlen ins Function-Log, nie Prompt oder Antwort.
import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import * as COACH from "./azm-ai-coach.generated.js";
import * as AZM from "../generate-plan/azm-safety-core.generated.js";
import * as EXDB from "../generate-plan/azm-exercise-db.generated.js";
import { selectCoachTransport } from "./anthropic-transport.ts";
import { AI_BUDGET_STATUS, aiBudgetGate, recordAiCost } from "../_shared/ai-budget.ts";

const DAILY_LIMIT = 30;
const ADMIN_LIMIT = 100;
const DEADLINE_MS = 20_000;
const BODY_BYTES = 16_000;
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const clean = (m: unknown) => String(m ?? "").replace(/sk-ant-[A-Za-z0-9_\-]+/g, "[Schlüssel]").slice(0, 160);

/** HTTP-Status je Ergebniscode (Inhalt immer {ok, code, ...}). */
const STATUS: Record<string, number> = {
  INVALID_INPUT: 400, AI_TASK_UNKNOWN: 400, REQUEST_KEY_INVALID: 400, AI_BINDING_MISSING: 400, NO_CANDIDATE_SPACE: 400, DECISION_MISSING: 400,
  AI_CONTEXT_NOT_MINIMAL: 400, PAYLOAD_TOO_LARGE: 413, PROMPT_TOO_LARGE: 413, ACCOUNT_INACTIVE: 403,
  QUOTA_EXHAUSTED: 429, QUOTA_UNAVAILABLE: 503, SERVER_MISCONFIGURED: 500, NO_TRANSPORT: 500, REAL_CALLS_DISABLED: 503,
  AI_POLICY_BLOCKED: 403, SAFETY_WARNING_IN_REQUEST: 422, CATALOG_ID_UNKNOWN: 400, CATALOG_ID_NOT_ALLOWED: 403, CATALOG_IDS_INVALID: 400,
  CATALOG_PATTERN_MISMATCH: 400, CATALOG_CATEGORY_MISMATCH: 400, CATALOG_UNAVAILABLE: 503, SERVER_GATE_UNAVAILABLE: 503, SERVER_GATE_ERROR: 503,
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, code: "METHOD_NOT_ALLOWED" }, 405);
  try {
    return await handle(req);
  } catch (e) {
    console.error("ai-coach:", clean((e as Error)?.message ?? e));
    return json({ ok: false, code: "INTERNAL", engineResultStands: true }, 500);
  }
});

/** Body lesen, aber höchstens maxBytes. */
async function readBody(req: Request, maxBytes: number): Promise<{ ok: true; text: string } | { ok: false }> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return { ok: false };
  if (!req.body) return { ok: true, text: "" };
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) { await reader.cancel().catch(() => {}); return { ok: false }; }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let o = 0;
  for (const ch of chunks) { all.set(ch, o); o += ch.byteLength; }
  return { ok: true, text: new TextDecoder().decode(all) };
}

async function handle(req: Request): Promise<Response> {
  // Feature-Flag zuerst: ohne Freigabe weder Anmeldung noch Datenbankzugriff.
  if (Deno.env.get("AI_COACH_SERVER_ENABLED") !== "true") return json({ ok: false, code: "FEATURE_NOT_RELEASED", engineResultStands: true }, 503);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const token = (req.headers.get("Authorization") || "").replace("Bearer ", "");
  const { data: userData, error: authError } = await admin.auth.getUser(token);
  if (authError || !userData.user) return json({ ok: false, code: "AUTH_REQUIRED" }, 401);
  const userId = userData.user.id;
  const { data: profile } = await admin.from("profiles").select("is_admin, blocked").eq("id", userId).maybeSingle();
  if (!profile || profile.blocked) return json({ ok: false, code: "ACCOUNT_INACTIVE" }, 403);

  const raw = await readBody(req, BODY_BYTES);
  if (!raw.ok) return json({ ok: false, code: "PAYLOAD_TOO_LARGE", engineResultStands: true }, 413);
  let body: unknown;
  try { body = JSON.parse(raw.text); } catch { return json({ ok: false, code: "INVALID_INPUT", engineResultStands: true }, 400); }

  // Serverseitiger Gate-Zustand (eine service_role-Funktion; bei jedem Aufruf frisch gelesen, nie zwischengespeichert).
  const gateState = async () => {
    const { data, error } = await admin.rpc("ai_coach_gate_state", { p_user: userId });
    if (error || !data || typeof data !== "object") throw Object.assign(new Error("GATE_STATE"), { code: "GATE_STATE" });
    return data as { active: boolean; safetyRevision: number; openWarnings: number; planVersion: number };
  };
  const deps = {
    // deno-lint-ignore no-explicit-any
    rpc: async (name: string, args: any) => {
      const { data, error } = await admin.rpc(name, args);
      if (error) throw Object.assign(new Error("RPC"), { code: "RPC_ERROR" });
      return data;
    },
    readAccount: async () => ({ active: (await gateState()).active === true }),
    readSafety: async () => {
      const s = await gateState();
      return { revision: s.safetyRevision, openWarnings: Number(s.openWarnings), blocked: Number(s.openWarnings) > 0 };
    },
    readPlanHead: async () => ({ version: (await gateState()).planVersion }),
    // Standard simuliert; echter Transport nur bei offener Doppelsperre (siehe anthropic-transport.ts).
    transport: selectCoachTransport({ env: Deno.env, aiCallsEnabled: (COACH.AI_CALLS_ENABLED as boolean) === true, simulated: () => COACH.createSimulatedCoachTransport(),
      log: (e: unknown) => console.log("ai-coach ki:", JSON.stringify(e)),
      budget: { gate: async () => (await aiBudgetGate(admin, Deno.env, { fn: "ai-coach" })).ok, record: (e) => recordAiCost(admin, userId, e) } }),
    // Gemeinsames Server-Gate: Policy = Entwurfs-Policy des Core (Standard), Vertrauenskontext aus dem Auth-Pfad.
    serverGate: {
      core: AZM,
      catalog: EXDB,
      trustedContextFor: (action: string) => AZM.serverTrustedContext(action, { userId, isAdmin: profile.is_admin === true }),
      allowSimulated: false,
    },
    now: () => Date.now(),
    deadlineMs: DEADLINE_MS,
    limits: { dailyLimit: DAILY_LIMIT, adminLimit: ADMIN_LIMIT, maxBodyBytes: BODY_BYTES },
    log: (e: unknown) => console.warn("ai-coach:", JSON.stringify(e)),
  };
  // E-K3: echter Transport → Monatsbudget VOR jeder Reservierung (fail closed; das Kontingent bleibt unberührt).
  if (deps.transport.kind !== "simulated") {
    const b = await aiBudgetGate(admin, Deno.env, { fn: "ai-coach" });
    if (!b.ok) return json({ ok: false, code: b.code, engineResultStands: true }, AI_BUDGET_STATUS[b.code]);
  }
  const r = await COACH.handleCoachRequest({ userId, isAdmin: profile.is_admin === true, body }, deps);
  // Telemetrie: nur Codes, Zeiten, Bytezahlen (kein Prompt, keine Antwort).
  console.log("ai-coach:", JSON.stringify({ code: r.code, attemptsCounted: r.attemptsCounted, accountingPending: r.accountingPending === true, telemetry: r.telemetry }));
  const { telemetry: _t, ...out } = r;
  return json(out, r.ok ? 200 : (STATUS[r.code] ?? 200));
}

// AZM 2.0 N2 – echter Anthropic-Transport für die Edge Function ai-coach (VORBEREITET, NIE AKTIV in dieser Phase).
//
// Dreifach gesperrt – ein echter Aufruf erfordert ALLE drei Bedingungen:
//   1. AI_CALLS_ENABLED === true im Kern (js/training-engine/ai-interface.js; heute false → der Kern weist jeden
//      nicht simulierten Transport mit REAL_CALLS_DISABLED ab, bevor überhaupt reserviert wird),
//   2. Umgebungsvariable AI_COACH_REAL_TRANSPORT === "true" (Standard: nicht gesetzt),
//   3. Umgebungsvariable ANTHROPIC_API_KEY gesetzt (nur aus der Umgebung, nie aus dem Request),
//   zusätzlich (Release): Modell aus AZM_AI_MODEL mit Allowlist (../_shared/ai-config.ts), ohne Variable Standard claude-sonnet-5-5 (E-K2).
// Bedingungen 1–3 werden beim Erzeugen UND bei jedem send() erneut geprüft (ein Umschalten zur Laufzeit greift sofort; ist
// eine Sperre aktiv, wird nichts gesendet und der Fehler NOT_SENT gemeldet). Standard bleibt der simulierte Transport.
//
// Anfrage (Messages API, rohes fetch, minimal): model = AZM_AI_MODEL, max_tokens/Timeout/Effort zentral (Zweck „coach“), system = Systemtext aus buildCoachPrompt,
// eine user-Nachricht = übriger Prompt als JSON (Aufgabe, Regeln, Ausgabevertrag, Nutzlast, ggf. Repair-Hinweis),
// output_config.effort (Zweck „coach“: "low"; Denken ist bei diesem Modell immer adaptiv aktiv und nicht abschaltbar; „low“ hält Laufzeit
// und Kosten innerhalb der 20-s-Gesamtdeadline klein). Keine Sampling-Parameter (API-Version 2026-10-21 lehnt sie ab).
// Antwort: Textblöcke zusammengefügt (Markdown-Codezaun entfernt) → als String an den Kern, der Größe, JSON und Vertrag mit
// validateAiResponse prüft (Antwort = untrusted data). stop_reason "refusal" → Fehler REFUSAL (kein automatischer Neuversuch).
// AbortSignal des Kerns (Gesamtdeadline) wird – kombiniert mit dem zentralen Timeout – an fetch durchgereicht.
// Fehler: HTTP-Status → AI_RATE_LIMITED | AI_UNAVAILABLE | AI_AUTH | AI_BAD_REQUEST (../_shared/ai-config.ts), Abbruch → TIMEOUT,
// Netzwerk → NETWORK. Je Antwort ein Protokollwert (Tokens, Kostenschätzung) über o.log – ohne Inhalte.
// Datenschutz: keinerlei Protokollierung von Prompt, Antwort oder Schlüssel; Fehler tragen nur Codes (z. B. HTTP_429).
// Beta (E-K3): optionale Kostenbegrenzung o.budget – gate() VOR jedem Versand (false/Fehler → NOT_SENT, fail closed; index.ts
// prüft zusätzlich vor der Reservierung und antwortet dann AI_BUDGET_EXHAUSTED), record(entry) nach jeder Antwort mit
// Protokollwert (Kostenschätzung). Fehler beim Eintragen stören den Versand nicht.

import { aiErrorFromStatus, aiLogEntry, readAiConfig } from "../_shared/ai-config.ts";
import type { AiConfig } from "../_shared/ai-config.ts";

export const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
export const ANTHROPIC_VERSION = "2026-10-21";
export const ANTHROPIC_TRANSPORT_LIMITS = Object.freeze({ maxResponseBytes: 262_144 });

export type EnvLike = { get(key: string): string | undefined };
export type FetchLike = (input: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<Response>;
export type CoachPrompt = { system: string; task: string; locale?: string; immutableRules?: unknown; outputContract?: unknown; payload?: unknown; repair?: unknown; version?: string };
export type CoachTransport = { kind: string; send: (r: { requestKey: string; prompt: CoachPrompt; signal: AbortSignal }) => Promise<unknown> };
/** Kostenbegrenzung (E-K3), von index.ts über ../_shared/ai-budget.ts verdrahtet. */
export type CoachBudget = { gate: () => Promise<boolean>; record: (entry: ReturnType<typeof aiLogEntry>) => Promise<unknown> };
export type GateResult = { ok: true; key: string; cfg: AiConfig }
  | { ok: false; code: "AI_CALLS_DISABLED" | "REAL_TRANSPORT_NOT_ENABLED" | "API_KEY_MISSING" | "AI_MODEL_NOT_CONFIGURED" | "AI_MODEL_NOT_ALLOWED" | "AI_PURPOSE_UNKNOWN" | "AI_PRICE_INVALID" };

/** Fehler mit Code (der Kern ordnet TIMEOUT/NOT_SENT zu, alles andere gilt als unsicher gesendet). */
function transportError(code: string): Error & { code: string } {
  return Object.assign(new Error(code), { code });
}

/** Doppelte Sperre (plus Schlüssel). Liest die Umgebung bei jedem Aufruf neu. */
export function realTransportGate(env: EnvLike, aiCallsEnabled: boolean): GateResult {
  if (aiCallsEnabled !== true) return { ok: false, code: "AI_CALLS_DISABLED" };
  if (env.get("AI_COACH_REAL_TRANSPORT") !== "true") return { ok: false, code: "REAL_TRANSPORT_NOT_ENABLED" };
  const key = env.get("ANTHROPIC_API_KEY");
  if (typeof key !== "string" || key.trim() === "") return { ok: false, code: "API_KEY_MISSING" };
  const cfg = readAiConfig(env, "coach");
  if (!cfg.ok) return { ok: false, code: cfg.code };
  return { ok: true, key, cfg };
}

/** Request-Body (ohne Schlüssel) aus dem Coach-Prompt. Exportiert für Tests. */
export function buildAnthropicRequest(prompt: CoachPrompt, cfg: Pick<AiConfig, "model" | "maxTokens" | "effort">) {
  const { system, version: _v, ...rest } = prompt;
  return {
    model: cfg.model,
    max_tokens: cfg.maxTokens,
    system: String(system ?? ""),
    messages: [{ role: "user", content: JSON.stringify(rest) }],
    output_config: { effort: cfg.effort },
  };
}

/** Text der Antwort extrahieren. Nicht-Text-Blöcke (z. B. thinking) werden ignoriert. */
export function extractAnthropicText(msg: unknown): string {
  // deno-lint-ignore no-explicit-any
  const m = msg as any;
  if (!m || typeof m !== "object" || !Array.isArray(m.content)) throw transportError("RESPONSE_SHAPE");
  if (m.stop_reason === "refusal") throw transportError("REFUSAL");
  const text = m.content.filter((b: unknown) => !!b && typeof b === "object" && (b as { type?: unknown }).type === "text" && typeof (b as { text?: unknown }).text === "string")
    .map((b: { text: string }) => b.text).join("").trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n?```$/.exec(text);
  return fenced ? fenced[1].trim() : text;
}

/**
 * Echten Transport erzeugen. Liefert {ok:false, code}, solange eine Sperre aktiv ist (dann bleibt der Aufrufer beim simulierten
 * Transport). fetchImpl nur für Tests injizierbar.
 */
export function createAnthropicCoachTransport(o: { env: EnvLike; aiCallsEnabled: boolean; fetchImpl?: FetchLike; log?: (entry: unknown) => void; now?: () => number; budget?: CoachBudget }):
  { ok: true; transport: CoachTransport } | { ok: false; code: string } {
  const g0 = realTransportGate(o.env, o.aiCallsEnabled);
  if (!g0.ok) return { ok: false, code: g0.code };
  const doFetch: FetchLike = o.fetchImpl ?? ((input, init) => fetch(input, init));
  const now = o.now ?? (() => Date.now());
  const log = (cfg: AiConfig, code: string, t0: number, usage?: unknown) => {
    try { o.log?.(aiLogEntry({ fn: "ai-coach", cfg, usage, code, ms: now() - t0 })); } catch { /* Protokoll darf nie stören */ }
  };
  const record = async (cfg: AiConfig, code: string, t0: number, usage: unknown) => {
    if (!o.budget) return;
    try { await o.budget.record(aiLogEntry({ fn: "ai-coach", cfg, usage, code, ms: now() - t0 })); } catch { /* Eintrag darf den Versand nicht stören */ }
  };
  const transport: CoachTransport = {
    kind: "anthropic",
    async send(r) {
      // Sperre bei JEDEM Versand erneut prüfen; gesperrt → sicher nichts gesendet.
      const g = realTransportGate(o.env, o.aiCallsEnabled);
      if (!g.ok) throw transportError("NOT_SENT");
      if (!r || !r.prompt || typeof r.prompt !== "object" || !(r.signal instanceof AbortSignal)) throw transportError("NOT_SENT");
      if (r.signal.aborted) throw transportError("NOT_SENT");
      // E-K3: Monatsbudget unmittelbar vor dem Versand (fail closed).
      if (o.budget) {
        let open = false;
        try { open = (await o.budget.gate()) === true; } catch { open = false; }
        if (!open || r.signal.aborted) throw transportError("NOT_SENT");
      }
      const body = JSON.stringify(buildAnthropicRequest(r.prompt, g.cfg));
      // Gesamtdeadline des Kerns UND zentrales Timeout je Zweck.
      const signal = AbortSignal.any([r.signal, AbortSignal.timeout(g.cfg.timeoutMs)]);
      const t0 = now();
      let res: Response;
      try {
        res = await doFetch(ANTHROPIC_URL, {
          method: "POST",
          headers: { "content-type": "application/json", "x-api-key": g.key, "anthropic-version": ANTHROPIC_VERSION },
          body,
          signal,
        });
      } catch {
        const code = signal.aborted ? "TIMEOUT" : "NETWORK";
        log(g.cfg, code, t0);
        throw transportError(code);
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        const code = aiErrorFromStatus(res.status);
        log(g.cfg, code, t0);
        throw transportError(code);
      }
      const declared = Number(res.headers.get("content-length"));
      if (Number.isFinite(declared) && declared > ANTHROPIC_TRANSPORT_LIMITS.maxResponseBytes) {
        await res.body?.cancel().catch(() => {});
        throw transportError("RESPONSE_TOO_LARGE");
      }
      let text: string;
      try {
        text = await res.text();
      } catch {
        throw transportError(signal.aborted ? "TIMEOUT" : "NETWORK");
      }
      if (new TextEncoder().encode(text).length > ANTHROPIC_TRANSPORT_LIMITS.maxResponseBytes) throw transportError("RESPONSE_TOO_LARGE");
      let msg: unknown;
      try {
        msg = JSON.parse(text);
      } catch {
        throw transportError("RESPONSE_SHAPE");
      }
      // deno-lint-ignore no-explicit-any
      const okCode = (msg as any)?.stop_reason === "refusal" ? "REFUSAL" : "OK";
      // deno-lint-ignore no-explicit-any
      log(g.cfg, okCode, t0, (msg as any)?.usage);
      // deno-lint-ignore no-explicit-any
      await record(g.cfg, okCode, t0, (msg as any)?.usage);
      return extractAnthropicText(msg);
    },
  };
  return { ok: true, transport };
}

/** Auswahl für index.ts: echter Transport nur bei offener Sperre, sonst (Standard) der simulierte. */
export function selectCoachTransport(o: { env: EnvLike; aiCallsEnabled: boolean; simulated: () => CoachTransport; fetchImpl?: FetchLike; log?: (entry: unknown) => void; budget?: CoachBudget }): CoachTransport {
  const real = createAnthropicCoachTransport({ env: o.env, aiCallsEnabled: o.aiCallsEnabled, fetchImpl: o.fetchImpl, log: o.log, budget: o.budget });
  return real.ok ? real.transport : o.simulated();
}

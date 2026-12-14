// AZM 2.0 – zentrale KI-Konfiguration aller Edge Functions (ai-coach, analyze-food, generate-plan). Kein eigener Endpunkt
// (Ordner mit „_“ werden von Supabase nicht als Function bereitgestellt). Rein: keine Uhr, kein Netz; Umgebung wird injiziert.
//
// Grundsätze
//  * Modell aus der Umgebungsvariable AZM_AI_MODEL, nur aus der Allowlist unten. Fehlt sie (oder ist leer), gilt der
//    Standard AI_DEFAULT_MODEL (claude-sonnet-5-5, Entscheidung E-K2). Ein unbekannter Wert ist weiter ein Fehler: KEIN
//    echter Aufruf (AI_MODEL_NOT_ALLOWED). Echte Aufrufe brauchen unverändert ANTHROPIC_API_KEY; die Coach-Sperren
//    (AI_CALLS_ENABLED, Server-Schalter, Policy) bleiben davon unberührt.
//  * Max-Tokens, Timeouts und Effort je Zweck zentral hier (technische H-Werte, keine fachlichen Grenzwerte).
//  * Kostenschätzung je Anfrage aus den usage-Angaben der API × Preis (Tabelle unten, per Env überschreibbar) – nur als
//    Protokollwert (Function-Log), nie an die App, nie verbindlich (Abrechnung macht der Anbieter).
//  * Fehlerabbildung: 429 → AI_RATE_LIMITED, 5xx/529 → AI_UNAVAILABLE, Zeitüberschreitung → AI_TIMEOUT, Netzwerk →
//    AI_NETWORK, 401/403 → AI_AUTH, übrige 4xx → AI_BAD_REQUEST. Aufrufer geben bei diesen Codes ihr Kontingent nach
//    ihren Regeln frei (analyze-food/generate-plan: Fehlversuch zählt nicht; ai-coach: nach mark_sent zählt jeder Versuch).
//  * Datenschutz: Protokollwerte enthalten nur Zweck, Modell, Tokenzahlen, Schätzung, Code und Dauer – nie Prompt/Antwort.

export type EnvLike = { get(key: string): string | undefined };
export type AiPurpose = "coach" | "food" | "label" | "plan_training" | "plan_meal" | "recipe";
export type AiPrice = { inputUsdPerMTok: number; outputUsdPerMTok: number };
export type AiConfig = {
  ok: true; purpose: AiPurpose; model: string; maxTokens: number; timeoutMs: number; effort: "low" | "medium" | "high"; price: AiPrice;
};
export type AiConfigError = { ok: false; code: "AI_MODEL_NOT_CONFIGURED" | "AI_MODEL_NOT_ALLOWED" | "AI_PURPOSE_UNKNOWN" | "AI_PRICE_INVALID" };

/** Erlaubte Modelle mit Listenpreis (USD je 1 Mio. Token, Stand 2026-11, Anthropic-API). Neue Modelle nur per Codeänderung. */
export const AI_MODEL_ALLOWLIST: Readonly<Record<string, AiPrice>> = Object.freeze({
  "claude-opus-5-5": { inputUsdPerMTok: 4, outputUsdPerMTok: 20 },
  "claude-sonnet-5-5": { inputUsdPerMTok: 2, outputUsdPerMTok: 10 },
  "claude-haiku-5-5": { inputUsdPerMTok: 0.1, outputUsdPerMTok: 0.5 },
});

/** Standardmodell, wenn AZM_AI_MODEL fehlt oder leer ist (E-K2). Muss in der Allowlist stehen. */
export const AI_DEFAULT_MODEL = "claude-sonnet-5-5";

/** Technische Grenzen je Zweck (H-Werte). Timeouts so gewählt, dass zwei Aufrufe (Plan + Korrektur) unter 150 s bleiben. */
export const AI_PURPOSES: Readonly<Record<AiPurpose, { maxTokens: number; timeoutMs: number; effort: "low" | "medium" | "high" }>> = Object.freeze({
  coach: { maxTokens: 2048, timeoutMs: 20_000, effort: "low" },
  food: { maxTokens: 16_000, timeoutMs: 60_000, effort: "low" },
  label: { maxTokens: 16_000, timeoutMs: 60_000, effort: "low" },
  plan_training: { maxTokens: 21_000, timeoutMs: 70_000, effort: "medium" },
  plan_meal: { maxTokens: 21_000, timeoutMs: 70_000, effort: "low" },
  recipe: { maxTokens: 21_000, timeoutMs: 70_000, effort: "low" },
});

/** SDK-Wiederholungen: 0 (vorhersehbare Laufzeit/Kosten; jede Wiederholung würde das Function-Zeitlimit sprengen). */
export const AI_SDK_MAX_RETRIES = 0;

/** Alle Umgebungsvariablen, die die KI-Konfiguration liest (für Runbook/Bericht). */
export const AI_ENV_VARS = Object.freeze(["AZM_AI_MODEL", "AZM_AI_PRICE_INPUT_USD_PER_MTOK", "AZM_AI_PRICE_OUTPUT_USD_PER_MTOK", "ANTHROPIC_API_KEY"]);

const num = (v: string | undefined): number | null => {
  if (v === undefined || v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n < 10_000 ? n : NaN;
};

/** Konfiguration für einen Zweck. Liest die Umgebung bei jedem Aufruf neu (Umschalten greift sofort). */
export function readAiConfig(env: EnvLike, purpose: AiPurpose): AiConfig | AiConfigError {
  const p = Object.prototype.hasOwnProperty.call(AI_PURPOSES, purpose) ? AI_PURPOSES[purpose] : null;
  if (!p) return { ok: false, code: "AI_PURPOSE_UNKNOWN" };
  // E-K2: fehlende/leere Variable → Standardmodell; AI_MODEL_NOT_CONFIGURED bleibt im Typ nur für Abwärtskompatibilität.
  const model = (env.get("AZM_AI_MODEL") ?? "").trim() || AI_DEFAULT_MODEL;
  if (!Object.prototype.hasOwnProperty.call(AI_MODEL_ALLOWLIST, model)) return { ok: false, code: "AI_MODEL_NOT_ALLOWED" };
  const base = AI_MODEL_ALLOWLIST[model];
  const pi = num(env.get("AZM_AI_PRICE_INPUT_USD_PER_MTOK")), po = num(env.get("AZM_AI_PRICE_OUTPUT_USD_PER_MTOK"));
  if (Number.isNaN(pi) || Number.isNaN(po)) return { ok: false, code: "AI_PRICE_INVALID" };
  return { ok: true, purpose, model, maxTokens: p.maxTokens, timeoutMs: p.timeoutMs, effort: p.effort,
    price: { inputUsdPerMTok: pi ?? base.inputUsdPerMTok, outputUsdPerMTok: po ?? base.outputUsdPerMTok } };
}

/** Nur den eigentlichen Schlüssel verwenden, auch wenn versehentlich mehr Text im Secret steht. Leer → "". */
export function apiKeyFrom(env: EnvLike): string {
  const raw = env.get("ANTHROPIC_API_KEY") ?? "";
  return (raw.match(/sk-ant-[A-Za-z0-9_\-]+/) || [raw.trim()])[0];
}

/**
 * Kostenschätzung einer Antwort (usage der Messages API). Cache-Schreiben 1,25 × Eingabepreis, Cache-Lesen 0,1 × Eingabepreis.
 * Unbekannte/fehlende Werte zählen 0. Ergebnis in USD, auf 6 Nachkommastellen gerundet.
 */
export function estimateAiCost(usage: unknown, price: AiPrice): { inputTokens: number; outputTokens: number; estUsd: number } {
  // deno-lint-ignore no-explicit-any
  const u = (usage && typeof usage === "object" ? usage : {}) as any;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
  const inp = n(u.input_tokens), cw = n(u.cache_creation_input_tokens), cr = n(u.cache_read_input_tokens), out = n(u.output_tokens);
  const usd = ((inp + 1.25 * cw + 0.1 * cr) * price.inputUsdPerMTok + out * price.outputUsdPerMTok) / 1_000_000;
  return { inputTokens: inp + cw + cr, outputTokens: out, estUsd: Math.round(usd * 1e6) / 1e6 };
}

export type AiErrorCode = "AI_RATE_LIMITED" | "AI_UNAVAILABLE" | "AI_TIMEOUT" | "AI_NETWORK" | "AI_AUTH" | "AI_BAD_REQUEST" | "AI_UNKNOWN";

/** HTTP-Status je Fehlercode für die Antwort an die App. */
export const AI_ERROR_STATUS: Readonly<Record<AiErrorCode, number>> = Object.freeze({
  AI_RATE_LIMITED: 429, AI_UNAVAILABLE: 502, AI_TIMEOUT: 504, AI_NETWORK: 502, AI_AUTH: 500, AI_BAD_REQUEST: 502, AI_UNKNOWN: 500,
});

/** HTTP-Status der Anbieter-API → Code. */
export function aiErrorFromStatus(status: number): AiErrorCode {
  if (status === 429) return "AI_RATE_LIMITED";
  if (status === 401 || status === 403) return "AI_AUTH";
  if (status === 408) return "AI_TIMEOUT";
  if (status >= 500) return "AI_UNAVAILABLE"; // 500, 502, 503, 504, 529 (overloaded)
  if (status >= 400) return "AI_BAD_REQUEST";
  return "AI_UNKNOWN";
}

/** Beliebiger Fehler (SDK-Fehler mit status, Abbruch, Zeitüberschreitung, Netzwerk) → Code. Ohne Nachrichtentext-Auswertung. */
export function mapAiError(e: unknown): AiErrorCode {
  // deno-lint-ignore no-explicit-any
  const x = e as any;
  if (!x || typeof x !== "object") return "AI_UNKNOWN";
  if (x.code === "AI_TIMEOUT" || x.code === "TIMEOUT" || x.name === "AbortError" || x.name === "TimeoutError" || x.name === "APIConnectionTimeoutError") return "AI_TIMEOUT";
  if (typeof x.status === "number" && x.status > 0) return aiErrorFromStatus(x.status);
  if (x.name === "APIConnectionError" || x.code === "AI_NETWORK" || x.code === "NETWORK") return "AI_NETWORK";
  return "AI_UNKNOWN";
}

/** Protokollwert einer KI-Anfrage (nur Metadaten). */
export function aiLogEntry(o: { fn: string; cfg: AiConfig; usage?: unknown; code: string; ms: number }) {
  const c = estimateAiCost(o.usage, o.cfg.price);
  return { fn: o.fn, purpose: o.cfg.purpose, model: o.cfg.model, code: o.code, ms: Math.max(0, Math.round(o.ms)),
    inputTokens: c.inputTokens, outputTokens: c.outputTokens, estUsd: c.estUsd };
}

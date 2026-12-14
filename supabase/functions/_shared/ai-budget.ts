// AZM 2.0 Beta – verbindliche serverseitige KI-Kostenbegrenzung (E-K3, VORBEREITET) für ai-coach, analyze-food und generate-plan.
// Kein eigener Endpunkt (Ordner mit „_“ werden von Supabase nicht bereitgestellt). Datenbankseite: supabase/migrations/20261218_beta.sql.
//
// Ablauf je echtem KI-Aufruf:
//  1. VOR dem Aufruf aiBudgetGate(): Monatssumme (Kalendermonat UTC, Tabelle ai_cost_log) gegen AZM_AI_MONTHLY_BUDGET_USD.
//     Erreicht/überschritten → KEIN Aufruf, Code AI_BUDGET_EXHAUSTED (Aufrufer geben ihr Kontingent zurück).
//     Fehler beim Lesen (RPC fehlt, Netz, unerwartete Antwort) → KEIN Aufruf, Code AI_BUDGET_UNAVAILABLE (fail closed).
//     Ungültige Umgebungswerte → KEIN Aufruf, Code AI_BUDGET_CONFIG_INVALID.
//     Ab der Warnschwelle (AZM_AI_BUDGET_WARN_RATIO × Budget) genau eine Warnzeile je Kalendermonat im Function-Log
//     (Merker in ai_budget_month, von der Datenbank atomar vergeben).
//  2. NACH dem Aufruf recordAiCost(): Eintrag aus der vorhandenen Kostenschätzung (aiLogEntry/estimateAiCost) – nur Zweck,
//     Modell, Tokenzahlen, geschätzte USD und user_id. Ein Fehler beim Eintragen bricht die Antwort nicht ab (nur Log).
// Die Prüfung zählt nur bereits verbuchte Kosten: parallel laufende Aufrufe können das Budget um ihre eigenen Kosten überschreiten.

export type EnvLike = { get(key: string): string | undefined };
// deno-lint-ignore no-explicit-any
export type RpcClient = { rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: any; error: any }> };

export const AI_BUDGET_DEFAULT_USD = 20;
export const AI_BUDGET_DEFAULT_WARN_RATIO = 0.5;
/** Umgebungsvariablen der Kostenbegrenzung (für Runbook/Bericht). */
export const AI_BUDGET_ENV_VARS = Object.freeze(["AZM_AI_MONTHLY_BUDGET_USD", "AZM_AI_BUDGET_WARN_RATIO"]);

export type AiBudgetConfig = { ok: true; budgetUsd: number; warnRatio: number } | { ok: false; code: "AI_BUDGET_CONFIG_INVALID" };
export type AiBudgetCheck =
  | { ok: true; spentUsd: number; budgetUsd: number; warn: boolean; month: string }
  | { ok: false; code: "AI_BUDGET_EXHAUSTED" | "AI_BUDGET_UNAVAILABLE" | "AI_BUDGET_CONFIG_INVALID"; spentUsd?: number; budgetUsd?: number };

/** HTTP-Status je Budget-Code für die Antwort an die App. */
export const AI_BUDGET_STATUS = Object.freeze({ AI_BUDGET_EXHAUSTED: 503, AI_BUDGET_UNAVAILABLE: 503, AI_BUDGET_CONFIG_INVALID: 503 });
/** Öffentliche Texte (ohne interne Details). */
export const AI_BUDGET_MESSAGE = Object.freeze({
  AI_BUDGET_EXHAUSTED: "Das KI-Budget für diesen Monat ist aufgebraucht. Ab dem nächsten Monat geht es weiter.",
  AI_BUDGET_UNAVAILABLE: "Die KI ist gerade nicht verfügbar. Bitte später nochmal versuchen.",
  AI_BUDGET_CONFIG_INVALID: "Die KI ist noch nicht richtig eingerichtet.",
});

/** Budget und Warnschwelle aus der Umgebung. Leer/fehlend → Standard; ungültig → Fehler (fail closed). */
export function readAiBudgetConfig(env: EnvLike): AiBudgetConfig {
  const rb = (env.get("AZM_AI_MONTHLY_BUDGET_USD") ?? "").trim();
  const rw = (env.get("AZM_AI_BUDGET_WARN_RATIO") ?? "").trim();
  const budgetUsd = rb === "" ? AI_BUDGET_DEFAULT_USD : Number(rb);
  const warnRatio = rw === "" ? AI_BUDGET_DEFAULT_WARN_RATIO : Number(rw);
  if (!Number.isFinite(budgetUsd) || budgetUsd <= 0 || budgetUsd >= 1_000_000) return { ok: false, code: "AI_BUDGET_CONFIG_INVALID" };
  if (!Number.isFinite(warnRatio) || warnRatio <= 0 || warnRatio > 1) return { ok: false, code: "AI_BUDGET_CONFIG_INVALID" };
  return { ok: true, budgetUsd, warnRatio };
}

/** Prüfung VOR einem KI-Aufruf (fail closed). log: Ziel der einmaligen Warnzeile (Standard console.warn). */
export async function aiBudgetGate(admin: RpcClient, env: EnvLike, o: { fn: string; log?: (line: string) => void }): Promise<AiBudgetCheck> {
  const cfg = readAiBudgetConfig(env);
  if (!cfg.ok) { console.error(`${o.fn}: KI-Budget falsch konfiguriert (AZM_AI_MONTHLY_BUDGET_USD/AZM_AI_BUDGET_WARN_RATIO)`); return { ok: false, code: cfg.code }; }
  // deno-lint-ignore no-explicit-any
  let d: any;
  try {
    const { data, error } = await admin.rpc("ai_budget_check", { p_budget_usd: cfg.budgetUsd, p_warn_ratio: cfg.warnRatio });
    if (error) throw new Error("rpc");
    d = data;
  } catch {
    console.error(`${o.fn}: KI-Budget nicht lesbar – kein Aufruf (fail closed)`);
    return { ok: false, code: "AI_BUDGET_UNAVAILABLE" };
  }
  const spent = Number(d?.spentUsd);
  if (!d || typeof d !== "object" || d.ok !== true || !Number.isFinite(spent) || typeof d.exhausted !== "boolean") {
    console.error(`${o.fn}: KI-Budget: unerwartete Antwort – kein Aufruf (fail closed)`);
    return { ok: false, code: "AI_BUDGET_UNAVAILABLE" };
  }
  if (d.warnFirst === true) {
    const line = `KI-Budget: Warnschwelle erreicht – ${spent.toFixed(2)} von ${cfg.budgetUsd.toFixed(2)} USD im Monat ${String(d.month ?? "?")} (Schwelle ${Math.round(cfg.warnRatio * 100)} %).`;
    try { (o.log ?? ((l: string) => console.warn(l)))(line); } catch { /* Protokoll darf nie stören */ }
  }
  // Doppelte Absicherung: Datenbank-Flag ODER eigene Rechnung (falls die Datenbank anders rundet).
  if (d.exhausted === true || spent >= cfg.budgetUsd) {
    console.warn(`${o.fn}: KI-Budget ausgeschöpft – kein Aufruf`);
    return { ok: false, code: "AI_BUDGET_EXHAUSTED", spentUsd: spent, budgetUsd: cfg.budgetUsd };
  }
  return { ok: true, spentUsd: spent, budgetUsd: cfg.budgetUsd, warn: d.warn === true, month: String(d.month ?? "") };
}

/** Kosteneintrag NACH einem Aufruf (Werte aus aiLogEntry). Fehler → nur Log, Rückgabe false. */
export async function recordAiCost(admin: RpcClient, userId: string | null,
  e: { fn: string; purpose: string; model: string; inputTokens: number; outputTokens: number; estUsd: number }): Promise<boolean> {
  try {
    const { data, error } = await admin.rpc("ai_cost_record", { p_user: userId, p_purpose: e.purpose, p_model: e.model,
      p_input_tokens: Math.max(0, Math.round(e.inputTokens || 0)), p_output_tokens: Math.max(0, Math.round(e.outputTokens || 0)), p_est_usd: Math.max(0, e.estUsd || 0) });
    if (error || !data || data.ok !== true) throw new Error("rpc");
    return true;
  } catch {
    console.error(`${e.fn}: KI-Kosteneintrag fehlgeschlagen (Monatssumme unvollständig)`);
    return false;
  }
}

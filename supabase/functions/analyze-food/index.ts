// Fehlertexte nie mit Schlüsseln an die App zurückgeben.
const clean = (m: unknown) => String(m ?? "").replace(/sk-ant-[A-Za-z0-9_\-]+/g, "[Schlüssel]").replace(/x-api-key[^,}\n]*/gi, "[Header]").slice(0, 160);

// Supabase Edge Function "analyze-food":
// Schätzt Nährwerte aus einem Foto oder einer Textbeschreibung mit Claude.
// Benötigt das Secret ANTHROPIC_API_KEY; Modell aus AZM_AI_MODEL (Allowlist in ../_shared/ai-config.ts; fehlt die Variable,
// gilt claude-sonnet-5-5, E-K2; unbekannter Wert → kein KI-Aufruf). SUPABASE_URL und SUPABASE_SERVICE_ROLE_KEY stellt Supabase selbst bereit.
import Anthropic from "npm:@anthropic-ai/sdk@1.20.0";
import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { AI_ERROR_STATUS, AI_SDK_MAX_RETRIES, aiLogEntry, apiKeyFrom, mapAiError, readAiConfig } from "../_shared/ai-config.ts";
import { AI_BUDGET_MESSAGE, AI_BUDGET_STATUS, aiBudgetGate, recordAiCost } from "../_shared/ai-budget.ts";
// Beta: AZM_AI_TRANSPORT=simulated → nie Anthropic, feste Testantwort (siehe ../_shared/ai-simulated.ts). Standard: anthropic.
import { readAiTransport, simulatedClient, simulatedFood, simulatedLabel } from "../_shared/ai-simulated.ts";

const DAILY_LIMIT = 30;
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// Mikronährstoffe (Einheiten wie in der App)
const MICROS: Record<string, string> = {
  fiber: "Ballaststoffe in g", sugar: "Zucker in g", salt: "Salz in g", vitD: "Vitamin D in µg", b12: "Vitamin B12 in µg",
  vitC: "Vitamin C in mg", magnesium: "Magnesium in mg", zinc: "Zink in mg", iron: "Eisen in mg", calcium: "Calcium in mg",
  potassium: "Kalium in mg", omega3: "Omega-3-Fettsäuren gesamt in g",
};
const microObject = (nullable: boolean) => ({
  type: "object",
  additionalProperties: false,
  required: Object.keys(MICROS),
  properties: Object.fromEntries(Object.entries(MICROS).map(([k, d]) => [k, { type: nullable ? ["number", "null"] : "number", description: d }])),
});

const LABEL_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["is_label", "name", "serving", "nutrients", "macros"],
  properties: {
    macros: {
      type: "object",
      additionalProperties: false,
      required: ["kcal", "protein", "carbs", "fat"],
      description: "Brennwert und Makros pro Bezugsmenge; null, wenn nicht auf dem Etikett (Kapseln ohne Angabe = null)",
      properties: {
        kcal: { type: ["number", "null"], description: "kcal" },
        protein: { type: ["number", "null"], description: "Eiweiß in g" },
        carbs: { type: ["number", "null"], description: "Kohlenhydrate in g" },
        fat: { type: ["number", "null"], description: "Fett in g" },
      },
    },
    is_label: { type: "boolean", description: "false, wenn keine Nährwert-Tabelle eines Nahrungsergänzungsmittels lesbar ist" },
    name: { type: "string", description: "Produktname, falls erkennbar" },
    serving: { type: "string", description: "Bezugsmenge der Werte, z. B. '2 Kapseln' oder '1 Messlöffel (5 g)'" },
    nutrients: { ...microObject(true), description: "Gehalt pro Bezugsmenge; null, wenn nicht auf dem Etikett" },
  },
};

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["is_food", "title", "items", "note", "micros"],
  properties: {
    is_food: { type: "boolean", description: "false, wenn auf dem Bild bzw. im Text kein Essen oder Getränk ist" },
    title: { type: "string", description: "Kurzer deutscher Name der Mahlzeit, z. B. 'Hähnchen mit Reis'" },
    note: { type: "string", description: "Ein kurzer Satz zur Unsicherheit der Schätzung, auf Deutsch" },
    micros: { ...microObject(false), description: "Geschätzte Mikronährstoffe der gesamten Mahlzeit in der angegebenen Menge" },
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "grams", "kcal", "protein", "carbs", "fat"],
        properties: {
          name: { type: "string" },
          grams: { type: "number", description: "geschätzte Menge in g (bei Getränken ml)" },
          kcal: { type: "number" },
          protein: { type: "number", description: "g" },
          carbs: { type: "number", description: "g" },
          fat: { type: "number", description: "g" },
        },
      },
    },
  },
};

const SYSTEM = `Du bist ein Ernährungsassistent in einer deutschen Fitness-App.
Du schätzt aus einem Foto oder einer kurzen Beschreibung, was gegessen wurde, und gibst für jede erkennbare Komponente Menge und Nährwerte an.
Schätze Portionsgrößen anhand von Teller, Besteck und Verpackungen realistisch. Berücksichtige sichtbares Öl, Soßen und Toppings.
Wenn der Nutzer Mengen nennt, übernimm sie genau. Nutze übliche Nährwerttabellen (z. B. BLS, USDA).
Antworte nur mit dem verlangten JSON. Namen auf Deutsch.`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Nur POST" }, 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const token = (req.headers.get("Authorization") || "").replace("Bearer ", "");
  const { data: userData, error: authError } = await admin.auth.getUser(token);
  if (authError || !userData.user) return json({ error: "Bitte melde dich an." }, 401);
  const userId = userData.user.id;

  const { data: profile } = await admin.from("profiles").select("is_admin, blocked").eq("id", userId).maybeSingle();
  if (!profile || profile.blocked) return json({ error: "Kein Zugriff." }, 403);

  let body: { image?: string; mediaType?: string; text?: string; mode?: string };
  try { body = await req.json(); } catch { return json({ error: "Ungültige Anfrage." }, 400); }
  if (!body.image && !body.text) return json({ error: "Foto oder Text fehlt." }, 400);
  if (body.image && body.image.length > 7_000_000) return json({ error: "Foto ist zu groß." }, 413);

  // deno-lint-ignore no-explicit-any
  const content: any[] = [];
  if (body.image) {
    content.push({
      type: "image",
      source: { type: "base64", media_type: body.mediaType || "image/jpeg", data: body.image },
    });
  }
  const isLabel = body.mode === "label";
  content.push({
    type: "text",
    text: isLabel
      ? "Lies die Nährwert-Tabelle dieses Nahrungsergänzungsmittels ab. Gib die Werte pro Tagesportion/Bezugsmenge an, rechne in die verlangten Einheiten um (z. B. IE Vitamin D: 40 IE = 1 µg; EPA+DHA+ALA zusammen als Omega-3 in g). Lies auch Brennwert (kcal), Eiweiß, Kohlenhydrate und Fett pro Bezugsmenge ab. Nicht vorhandene Werte = null."
      : body.text
      ? `Beschreibung des Nutzers: ${body.text.slice(0, 1000)}`
      : "Was ist auf diesem Foto zu essen oder zu trinken? Schätze Mengen und Nährwerte.",
  });

  const transport = readAiTransport(Deno.env);
  if (!transport.ok) { console.error("analyze-food: AZM_AI_TRANSPORT ungültig"); return json({ error: "Die KI ist noch nicht eingerichtet.", code: transport.code }, 503); }
  const sim = transport.mode === "simulated";
  // Nur den eigentlichen Schlüssel verwenden, auch wenn versehentlich mehr Text im Secret steht (simuliert: kein Schlüssel nötig).
  const apiKey = apiKeyFrom(Deno.env);
  if (!apiKey && !sim) return json({ error: "KI-Schlüssel fehlt (Secret ANTHROPIC_API_KEY)." }, 500);
  // Release: Modell, Max-Tokens, Timeout und Effort zentral; unbekanntes Modell (Allowlist) → kein Aufruf, kein Kontingent.
  const cfg = readAiConfig(Deno.env, isLabel ? "label" : "food");
  if (!cfg.ok) { console.error("analyze-food: KI nicht konfiguriert:", cfg.code); return json({ error: "Die KI ist noch nicht eingerichtet.", code: cfg.code }, 503); }

  // Tageslimit (Admins ohne Limit). P0.2: erst nach gültiger Anfrage, atomar reserviert (ai_quota_reserve);
  // eine fehlgeschlagene Erkennung gibt ihre Reservierung wieder frei.
  const today = new Date().toISOString().slice(0, 10);
  let slot: "ok" | "limit" | "error" = "error";
  try {
    const { data, error } = await admin.rpc("ai_quota_reserve", { p_user: userId, p_day: today, p_limit: DAILY_LIMIT, p_admin: profile.is_admin === true });
    slot = error || !data || typeof data !== "object" ? "error" : data.ok === true ? "ok" : "limit";
  } catch { slot = "error"; }
  if (slot === "limit") return json({ error: `Tageslimit von ${DAILY_LIMIT} KI-Erkennungen erreicht. Morgen geht es weiter.` }, 429);
  if (slot === "error") return json({ error: "Das Tageslimit kann gerade nicht geprüft werden. Bitte später nochmal versuchen." }, 503);
  let committed = false;
  const client = sim ? simulatedClient(() => (isLabel ? simulatedLabel() : simulatedFood()))
    : new Anthropic({ apiKey, timeout: cfg.timeoutMs, maxRetries: AI_SDK_MAX_RETRIES });
  const t0 = Date.now();
  let logCode = "INTERNAL";
  // deno-lint-ignore no-explicit-any
  let usage: any = null;
  try {
    // Beta (E-K3): Monatsbudget VOR dem Aufruf prüfen (fail closed). Kein Aufruf → Kontingent wird im finally zurückgegeben.
    const budget = await aiBudgetGate(admin, Deno.env, { fn: "analyze-food" });
    if (!budget.ok) { logCode = budget.code; return json({ error: AI_BUDGET_MESSAGE[budget.code], code: budget.code }, AI_BUDGET_STATUS[budget.code]); }
    // deno-lint-ignore no-explicit-any
    const response: any = await client.beta.messages.create({
      model: cfg.model,
      max_tokens: cfg.maxTokens,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: isLabel ? "Du liest Etiketten von Nahrungsergänzungsmitteln in einer deutschen Fitness-App genau ab. Erfinde keine Werte. Antworte nur mit dem verlangten JSON." : SYSTEM,
      output_config: { effort: cfg.effort, format: { type: "json_schema", schema: isLabel ? LABEL_SCHEMA : SCHEMA } },
      messages: [{ role: "user", content }],
    } as any);

    usage = response?.usage ?? null;
    logCode = sim ? "SIMULATED" : response?.stop_reason === "refusal" ? "REFUSAL" : response?.stop_reason === "max_tokens" ? "MAX_TOKENS" : "OK";
    // Beta (E-K3): Kosteneintrag aus der Kostenschätzung (jede Antwort mit usage kostet, auch Ablehnung/Abbruch). Simuliert: kein Eintrag.
    if (!sim) await recordAiCost(admin, userId, aiLogEntry({ fn: "analyze-food", cfg, usage, code: logCode, ms: Date.now() - t0 }));
    if (response.stop_reason === "refusal") return json({ error: "Die KI konnte dieses Bild nicht auswerten." }, 422);
    if (response.stop_reason === "max_tokens") return json({ error: "Die Antwort der KI war zu lang. Bitte nochmal versuchen." }, 502);
    const textBlock = response.content.find((b: { type: string }) => b.type === "text");
    if (!textBlock || textBlock.type !== "text") return json({ error: "Keine Antwort von der KI." }, 502);
    const result = JSON.parse(textBlock.text);

    committed = true;
    return json(sim ? { ...result, simulated: true } : result);
  } catch (e) {
    // Zentrale Fehlerabbildung (429 / 5xx / Timeout / Netzwerk / Auth). Öffentliche Texte ohne interne Details.
    const code = mapAiError(e);
    logCode = code;
    if (code === "AI_RATE_LIMITED") return json({ error: "Die KI ist gerade ausgelastet. Bitte gleich nochmal versuchen.", code }, AI_ERROR_STATUS[code]);
    if (code === "AI_AUTH") return json({ error: "KI-Schlüssel fehlt oder ist ungültig.", code }, AI_ERROR_STATUS[code]);
    if (code === "AI_TIMEOUT") return json({ error: "Die KI hat zu lange gebraucht. Bitte nochmal versuchen.", code }, AI_ERROR_STATUS[code]);
    if (code !== "AI_UNKNOWN") return json({ error: `KI-Fehler (${(e as { status?: number })?.status ?? "?"}): ${clean((e as Error)?.message)}`, code }, AI_ERROR_STATUS[code]);
    console.error("analyze-food:", clean((e as Error)?.message ?? e));
    return json({ error: `Unbekannter Fehler bei der KI: ${clean((e as Error)?.message ?? e)}` }, 500);
  } finally {
    // Protokollwert (nur Metadaten: Zweck, Modell, Tokens, Kostenschätzung, Code, Dauer).
    console.log("analyze-food ki:", JSON.stringify(aiLogEntry({ fn: "analyze-food", cfg, usage, code: logCode, ms: Date.now() - t0 })));
    if (!committed) {
      try { await admin.rpc("ai_quota_release", { p_user: userId, p_day: today }); } catch { console.error("analyze-food: Kontingent-Freigabe fehlgeschlagen"); }
    }
  }
});

// AZM 2.0 Beta – simulierter KI-Transport für analyze-food und generate-plan (interne Testversion auf dem Staging-Projekt).
// Kein eigener Endpunkt (Ordner mit „_“ werden von Supabase nicht bereitgestellt). Rein: keine Uhr, kein Netz, kein Zufall.
//
// Umgebungsvariable AZM_AI_TRANSPORT:
//   fehlt/leer oder "anthropic" → echter Anthropic-Aufruf wie bisher (Produktion unverändert).
//   "simulated"                 → NIE ein Anthropic-Aufruf, kein ANTHROPIC_API_KEY nötig. Die Functions liefern feste,
//                                 schema- und validatorkonforme Testantworten (Name/Titel „… (simuliert)“, Feld simulated: true).
//   jeder andere Wert           → Fehler AI_TRANSPORT_INVALID, kein Aufruf (fail closed).
// Alle Gates bleiben unverändert davor (Anmeldung, Kontosperre, Safety-Gate, Eingabeprüfung, Tageskontingent, Monatsbudget);
// der Trainingsplan durchläuft danach den normalen Validator. Simulierte Antworten erzeugen KEINEN Kosteneintrag (0 USD).
// Die Werte sind synthetisch und keine Ernährungs- oder Trainingsempfehlung.

export type EnvLike = { get(key: string): string | undefined };
export type AiTransport = { ok: true; mode: "anthropic" | "simulated" } | { ok: false; code: "AI_TRANSPORT_INVALID" };
export const AI_TRANSPORT_ENV = "AZM_AI_TRANSPORT";
export const SIMULATED_LABEL = "Testantwort (simuliert)";
export const SIMULATED_NOTE = "Simulierte Testantwort ohne KI – synthetische Werte, keine echte Schätzung oder Empfehlung.";

/** Transport aus der Umgebung. Standard "anthropic"; unbekannter Wert → Fehler (kein Aufruf). */
export function readAiTransport(env: EnvLike): AiTransport {
  const v = (env.get(AI_TRANSPORT_ENV) ?? "").trim().toLowerCase();
  if (v === "" || v === "anthropic") return { ok: true, mode: "anthropic" };
  if (v === "simulated") return { ok: true, mode: "simulated" };
  return { ok: false, code: "AI_TRANSPORT_INVALID" };
}

/**
 * Ersatz für new Anthropic(...): gleiche Aufrufform client.beta.messages.create(params), Antwort wie die Messages API
 * (stop_reason end_turn, ein Textblock mit JSON, usage 0 Token). produce() liefert das JSON-Objekt.
 */
// deno-lint-ignore no-explicit-any
export function simulatedClient(produce: (params: any) => unknown) {
  return {
    simulated: true as const,
    beta: { messages: { create: (params: unknown) => Promise.resolve({
      stop_reason: "end_turn", simulated: true,
      content: [{ type: "text", text: JSON.stringify(produce(params)) }],
      usage: { input_tokens: 0, output_tokens: 0 },
    }) } },
  };
}

const MICRO_KEYS = ["fiber", "sugar", "salt", "vitD", "b12", "vitC", "magnesium", "zinc", "iron", "calcium", "potassium", "omega3"];

/** analyze-food, Foto/Text: zwei feste Komponenten (SCHEMA von analyze-food). */
export function simulatedFood(): Record<string, unknown> {
  const micros = Object.fromEntries(MICRO_KEYS.map((k, i) => [k, [3, 2, 0.8, 1, 0.5, 10, 60, 2, 1.5, 30, 500, 0.1][i]]));
  return {
    is_food: true,
    title: SIMULATED_LABEL,
    note: SIMULATED_NOTE,
    micros,
    items: [
      { name: "Reis gekocht (simuliert)", grams: 150, kcal: 195, protein: 4, carbs: 42, fat: 1 },
      { name: "Hähnchenbrust (simuliert)", grams: 120, kcal: 198, protein: 37, carbs: 0, fat: 5 },
    ],
  };
}

/** analyze-food, Etikett: LABEL_SCHEMA. Nur Vitamin D angegeben, alles andere null. */
export function simulatedLabel(): Record<string, unknown> {
  return {
    is_label: true,
    name: "Testprodukt Vitamin D (simuliert)",
    serving: "1 Kapsel",
    nutrients: Object.fromEntries(MICRO_KEYS.map((k) => [k, k === "vitD" ? 20 : null])),
    macros: { kcal: null, protein: null, carbs: null, fat: null },
  };
}

const WEEK = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
const norm = (s: unknown) => (typeof s === "string" ? s.trim().replace(/\s+/g, " ").toLowerCase() : "");
type CatalogEntry = { name: string; type: string; group?: string; needs?: string; exerciseId?: string; familyId?: string };
// deno-lint-ignore no-explicit-any
type Ctx = { days?: string[]; cardio?: string; have?: string[] | null; exclusions?: string[]; exclusionRefs?: any; disliked?: string[]; catalog?: CatalogEntry[] };

/**
 * generate-plan, Trainingsplan (SCHEMA): aus dem Prüf-Kontext (trainingContext) nur Katalogübungen, die zur Ausstattung passen
 * und weder verbindlich ausgeschlossen (Name, Teilname, ID, Familie) noch mit 👎 bewertet sind. 4 Übungen je Trainingstag,
 * 3 Sätze à 10 Wdh., 90 s Pause; Cardio nur wenn gewünscht. Deterministisch (Katalogreihenfolge, Tag-Index).
 */
export function simulatedTrainingPlan(ctx: Ctx): Record<string, unknown> {
  const days = Array.isArray(ctx.days) ? ctx.days : [];
  const have = Array.isArray(ctx.have) ? ctx.have : null;
  const excl = (ctx.exclusions || []).map(norm).filter(Boolean);
  const disliked = new Set((ctx.disliked || []).map(norm));
  const exIds = new Set(ctx.exclusionRefs?.exerciseIds || []), exFams = new Set(ctx.exclusionRefs?.familyIds || []);
  const fits = (needs: unknown) => !have || String(needs || "").split(" ").filter(Boolean).every((t) => have.includes(t));
  const allowed = (c: CatalogEntry) => {
    const k = norm(c.name);
    if (!k || k.length > 80 || disliked.has(k) || !fits(c.needs)) return false;
    if (excl.some((e) => e === k || (e.length >= 4 && k.length >= 4 && (k.includes(e) || e.includes(k))))) return false;
    return !(c.exerciseId && exIds.has(c.exerciseId)) && !(c.familyId && exFams.has(c.familyId));
  };
  const pool = (ctx.catalog || []).filter(allowed);
  const strength = pool.filter((c) => c.type === "weight" || c.type === "reps");
  const cardio = pool.find((c) => c.type === "cardio");
  const wantCardio = (ctx.cardio === "after" || ctx.cardio === "days") && !!cardio;
  let n = 0;
  return {
    name: `Testplan ${days.length} Tage (simuliert)`,
    summary: `${SIMULATED_LABEL}: automatisch zusammengestellter Testplan aus dem AZM-Katalog, keine KI und keine fachliche Empfehlung.`,
    tips: "Nur zum Ausprobieren der App. Synthetische Daten.",
    days: WEEK.map((weekday) => {
      if (!days.includes(weekday)) return { weekday, rest: true, name: "Ruhetag", exercises: [] };
      const picks: CatalogEntry[] = [];
      for (let i = 0; i < strength.length && picks.length < 4; i++) {
        const c = strength[(n * 4 + i) % strength.length];
        if (!picks.includes(c)) picks.push(c);
      }
      n++;
      const exercises: Record<string, unknown>[] = picks.map((c) => ({ name: c.name, type: c.type, targets: ["10", "10", "10"], rest_seconds: 90, note: "" }));
      if (wantCardio && cardio) exercises.push({ name: cardio.name, type: "cardio", targets: ["15 Min"], rest_seconds: 60, note: "" });
      return { weekday, rest: false, name: `Testeinheit ${n} (simuliert)`, exercises };
    }),
  };
}

type Targets = { kcal: number; protein: number; carbs: number; fat: number };
const r1 = (x: number) => Math.round(x * 10) / 10;

/**
 * generate-plan, Ernährungsplan (MEAL_SCHEMA): 7 Tage, je Tag genau `meals` Mahlzeiten. Die Nährwerte jeder Mahlzeit sind
 * ein fester Anteil der geprüften Tagesziele (Summe = Ziel, gerundet); pflanzliche Testzutaten passen zu jeder Ernährungsform.
 */
export function simulatedMealPlan(input: { targets: Targets; meals: number }): Record<string, unknown> {
  const t = input.targets;
  const count = Math.max(1, Math.min(6, Math.round(input.meals) || 3));
  const kinds = ["breakfast", "lunch", "dinner", "snack", "snack", "snack"].slice(0, count);
  const share = 1 / count;
  const titles: Record<string, string> = { breakfast: "Testfrühstück", lunch: "Testmittagessen", dinner: "Testabendessen", snack: "Testsnack" };
  const part = (f: number, name: string, grams: number) => ({ name, grams,
    kcal: Math.round(t.kcal * share * f), protein: r1(t.protein * share * f), carbs: r1(t.carbs * share * f), fat: r1(t.fat * share * f) });
  return {
    name: `Testplan ${t.kcal} kcal (simuliert)`,
    summary: `${SIMULATED_LABEL}: gleichmäßig auf die Mahlzeiten verteilte Zielwerte, keine KI und keine Ernährungsempfehlung.`,
    days: WEEK.map((weekday) => ({
      weekday,
      meals: kinds.map((meal) => ({
        meal, title: `${titles[meal]} (simuliert)`, prep: "Testgericht, keine echte Zubereitung.",
        items: [part(0.6, "Haferflocken (simuliert)", 80), part(0.4, "Sojajoghurt (simuliert)", 150)],
      })),
    })),
  };
}

/** generate-plan, Rezept (RECIPE_SCHEMA). */
export function simulatedRecipe(): Record<string, unknown> {
  return {
    minutes: 15,
    tools: ["Pfanne"],
    steps: [
      `${SIMULATED_LABEL}: Zutaten bereitstellen.`,
      "Alles bei mittlerer Hitze etwa 10 Minuten garen.",
      "Abschmecken und servieren.",
      "Hinweis: synthetische Anleitung, keine echte Kochanleitung.",
    ],
    tips: "Nur zum Ausprobieren der App.",
  };
}

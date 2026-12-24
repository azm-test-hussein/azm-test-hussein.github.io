// AZM 2.0 N1/N2 – Lebensmitteldaten: Vertrag, Prüfung, Nutzbarkeit (rein, ohne DOM/Netz).
//
// Grundsätze:
//  * Nährwerte nur aus nachvollziehbarer Quelle mit Datensatz-ID (USDA SR28, CC0; BLS 4.0, Max Rubner-Institut, CC BY 4.0;
//    siehe foods.data.js und scripts/build-food-db.mjs). Fehlende Quellwerte sind null (unbekannt), nie 0.
//  * Jeder Wert ist einzeln rückverfolgbar: provenance.nutrientRecords (Quelle), provenance.derived (Regel-ID aus
//    DERIVATION_RULES) oder Alias (NUTRIENT_ALIASES, Wert identisch mit dem Zielfeld). Siehe valueProvenance().
//    Lizenz je Datensatz (provenance.license), Namensnennung je Quelle in FOOD_DATA_META.sources[].attribution.
//  * carbs ist ein Alias von carbsAvailable (verfügbare Kohlenhydrate, EU-Definition, ohne Ballaststoffe) – passend zu den
//    Zielen der Ziel-Engine (KH-Energie = kcal − 4·Eiweiß − 9·Fett, 4 kcal/g).
//  * verified = true heißt: Werte sind wörtlich aus der Quelle rückverfolgbar. Fachliche Freigabe fürs Produkt: provenance.status
//    = 'released' (Auftraggeber, Prüfliste D, 15.12.2026). Entwürfe ('draft') nur im Testbetrieb.
//  * Synthetische Testlebensmittel (sim-foods.js, IDs „sim.“) sind nie echte Daten und nur im Testbetrieb zulässig.
//  * Planwerte aus der Datenbank sind immer „estimated“; vom Nutzer protokollierte Werte sind „documented“.
import { FOOD_RECORDS, FOOD_DATA_META } from './foods.data.js';

export const FOODS_SCHEMA_VERSION = 'food-1.1.0-draft';

/** EU-14-Hauptallergene nach VO (EU) Nr. 1169/2011 Anhang II (Reihenfolge wie Anhang, Nr. 1–14). */
export const ALLERGENS_EU14 = Object.freeze(['gluten', 'crustaceans', 'eggs', 'fish', 'peanuts', 'soy', 'milk', 'nuts', 'celery', 'mustard', 'sesame', 'sulphites', 'lupin', 'molluscs']);
/** Deutsche Bezeichnungen (Anzeige). */
export const ALLERGEN_LABELS = Object.freeze({ gluten: 'Glutenhaltiges Getreide', crustaceans: 'Krebstiere', eggs: 'Eier', fish: 'Fisch', peanuts: 'Erdnüsse', soy: 'Soja',
  milk: 'Milch (inkl. Laktose)', nuts: 'Schalenfrüchte (Nüsse)', celery: 'Sellerie', mustard: 'Senf', sesame: 'Sesam', sulphites: 'Schwefeldioxid/Sulfite', lupin: 'Lupinen', molluscs: 'Weichtiere' });
/** Unverträglichkeiten, die strukturiert abgebildet werden (alles andere → Freitext → Sperre). */
export const INTOLERANCE_TAGS = Object.freeze(['lactose', 'gluten']);
export const DIET_TAGS = Object.freeze(['vegan', 'vegetarian', 'pescetarian']);
export const ANIMAL_SOURCES = Object.freeze(['none', 'dairy_egg', 'bee_product', 'fish', 'meat']);
export const FOOD_CATEGORIES = Object.freeze(['grain', 'bread', 'vegetable_starchy', 'legume', 'soy', 'egg', 'dairy', 'cheese', 'poultry', 'meat', 'fish', 'seafood',
  'vegetable', 'fruit', 'nut_seed', 'fat_oil', 'sweet', 'mixed']);
export const FOOD_ROLES = Object.freeze(['protein', 'carb', 'fat', 'veg', 'fruit']);
/** Schlüssel wie MEALS in js/nutrition.js. */
export const MEAL_SLOTS = Object.freeze(['breakfast', 'lunch', 'dinner', 'snack']);
export const CORE_NUTRIENTS = Object.freeze(['kcal', 'protein', 'fat', 'carbs', 'fiber']);
export const OPTIONAL_NUTRIENTS = Object.freeze(['sugar', 'sodium_mg', 'calcium_mg', 'iron_mg', 'magnesium_mg', 'potassium_mg', 'vitD_ug', 'vitB12_ug',
  'kJ', 'carbsAvailable', 'carbsTotal', 'sugarsTotal', 'sugarsFree']);
/** Aliasfelder (abwärtskompatibel): carbs ≡ carbsAvailable, sugar ≡ sugarsTotal. */
export const NUTRIENT_ALIASES = Object.freeze({ carbs: 'carbsAvailable', sugar: 'sugarsTotal' });

/** Bedeutung der Felder in per100g (je 100 g essbarer Anteil). */
export const FIELD_SEMANTICS = Object.freeze({
  kcal: 'Energie in kcal wie in der Quelle angegeben (USDA: spezifische Atwater-Faktoren je Lebensmittel; BLS: Formel nach VO (EU) 1169/2011 Anhang XIV). Keine Umrechnung.',
  kJ: 'Energie in kJ wie in der Quelle angegeben (nur BLS; USDA-Auszug ohne kJ → null). Nicht aus kcal umgerechnet (1 kcal = 4,184 kJ nur als Hinweis).',
  protein: 'Eiweiß (g)', fat: 'Fett (g)',
  carbsAvailable: 'Verfügbare Kohlenhydrate (g), EU-Definition (Zucker + Stärke + Polyole, ohne Ballaststoffe), 4 kcal/g. BLS: Quelle (CHO). USDA: abgeleitet = „by difference“ − Ballaststoffe.',
  carbs: 'Alias von carbsAvailable (abwärtskompatibel; Planer, Ziele und Rezeptprüfung rechnen damit).',
  carbsTotal: 'Kohlenhydrate gesamt inkl. Ballaststoffe (g). USDA: Quelle (205, „by difference“, enthält auch organische Säuren u. a.). BLS: abgeleitet = CHO + FIBT.',
  fiber: 'Ballaststoffe gesamt (g); null = unbekannt bzw. unter Nachweisgrenze (Kennzeichen in provenance.valueMarkers).',
  sugarsTotal: 'Gesamtzucker = Mono- + Disaccharide (g), Quelle.', sugar: 'Alias von sugarsTotal (abwärtskompatibel).',
  sugarsFree: 'Freie Zucker nach WHO 2015 (g): zugesetzte Zucker + Zucker in Honig, Sirup, Säften. Nie geschätzt: nur aus Quelle oder Regel (DERIVATION_RULES, H_DEV), sonst null.',
});
/** Regeln abgeleiteter Werte (Regel-ID in provenance.derived[feld]). H_DEV = vorläufig, fachlich zu prüfen. */
export const DERIVATION_RULES = Object.freeze({
  CHO_AVAIL_SR28_TOTAL_MINUS_FIBER: 'carbsAvailable = carbsTotal (SR28 205, by difference) − fiber (SR28 291); auf 0,001 g gerundet. Näherung: by difference enthält auch organische Säuren/Alkohol.',
  CHO_AVAIL_ZERO_TOTAL: 'carbsTotal = 0 (SR28) ⇒ carbsAvailable = 0, auch wenn Ballaststoffe in der Quelle fehlen (beide Anteile ≥ 0).',
  CHO_TOTAL_BLS_AVAIL_PLUS_FIBER: 'carbsTotal = CHO (verfügbar) + FIBT (Ballaststoffe gesamt), BLS; auf 0,001 g gerundet.',
  FREE_SUGARS_INTRINSIC_ONLY: 'H_DEV: unverarbeitete Einzelzutat ohne Zuckerzusatz (Obst, Gemüse, Milch/Joghurt/Quark/Käse natur, Ei, Fleisch, Fisch, Getreide, Hülsenfrüchte, Nüsse, Öle) ⇒ freie Zucker = 0 (WHO: Zucker in intaktem Obst/Gemüse und Milch sind nicht frei). Rezepturprodukte ⇒ null.',
  FREE_SUGARS_ALL_HONEY: 'H_DEV: Honig ⇒ freie Zucker = Gesamtzucker (WHO-Definition schließt Honig ein).',
});
/** Kennzeichen der Quelle für Werte ohne Zahl (BLS): unter Nachweis-/Bestimmungsgrenze, Spuren, kein Wert. */
export const VALUE_MARKERS = Object.freeze(['<LOD', '<LOQ', '<LOD or <LOQ', 'TR', 'NO_VALUE', 'EMPTY']);
export const PROVENANCE_STATUS = Object.freeze(['draft', 'needs_review', 'released', 'deprecated']);
export const VALUE_KIND = Object.freeze({ ESTIMATED: 'estimated', DOCUMENTED: 'documented' });

/** Plausibilitätsgrenzen je 100 g (technisch, keine Ernährungsregel). H_DEV: fängt Einheiten-/Tippfehler ab. */
export const H_DEV_FOOD = Object.freeze({
  maxKcalPer100g: { value: 900, reason: 'Reines Fett ≈ 884 kcal/100 g; darüber ist ein Datensatz technisch unmöglich.' },
  maxMacroPer100g: { value: 100, reason: 'Kein Makronährstoff kann 100 g je 100 g überschreiten.' },
  macroSumTolerance: { value: 5, reason: 'Eiweiß+Fett+verfügbare KH+Ballaststoffe dürfen 100 g höchstens um Rundung/Analytik (5 g) überschreiten.' },
  carbsConsistencyTolerance: { value: 0.5, reason: 'carbsTotal ≥ carbsAvailable + fiber − 0,5 g (Rundung); freie Zucker ≤ Gesamtzucker + 0,5 g.' },
});

const isObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (/** @type {any} */ v) => typeof v === 'number' && Number.isFinite(v);
const isStrArr = (/** @type {any} */ v) => Array.isArray(v) && v.every((x) => typeof x === 'string');

/** @param {any} pv @param {string} k @param {any} [p] per100g (für Aliasfelder) @returns {'source'|'derived'|'alias'|null} */
function valueKind(pv, k, p) {
  if (!isObj(pv)) return null;
  if (isObj(pv.nutrientRecords) && typeof pv.nutrientRecords[k] === 'string') return 'source';
  if (isObj(pv.derived) && typeof pv.derived[k] === 'string') return 'derived';
  const t = /** @type {Record<string, string>} */ (NUTRIENT_ALIASES)[k];
  if (t && isObj(p) && p[t] !== undefined && p[t] === p[k] && valueKind(pv, t) !== null) return 'alias';
  return null;
}

/**
 * Herkunft eines einzelnen Werts (für Anzeige/Prüfung). kind: 'source' (ref = Quellsatz, z. B. „08120/205“ oder „C133000/CHO“),
 * 'derived' (rule = Regel-ID, text = Regel), 'alias' (of = Zielfeld), 'missing' (null; marker = Quellkennzeichen, z. B. „<LOD“),
 * 'simulated'. Lizenz und Quelle immer dabei.
 * @param {any} food @param {string} key
 */
export function valueProvenance(food, key) {
  const pv = isObj(food) && isObj(food.provenance) ? food.provenance : {};
  const base = { key, source: pv.source ?? null, sourceRecordId: pv.sourceRecordId ?? null, license: pv.license ?? null };
  if (isSimulated(food)) return { ...base, kind: 'simulated' };
  const v = isObj(food) && isObj(food.per100g) ? food.per100g[key] : undefined;
  if (v === null || v === undefined) return { ...base, kind: 'missing', marker: isObj(pv.valueMarkers) ? (pv.valueMarkers[key] ?? null) : null };
  const kind = valueKind(pv, key, food.per100g);
  if (kind === 'source') return { ...base, kind, ref: pv.nutrientRecords[key] };
  if (kind === 'derived') return { ...base, kind, rule: pv.derived[key], text: (/** @type {any} */ (DERIVATION_RULES))[pv.derived[key]] ?? null };
  if (kind === 'alias') return { ...base, kind, of: /** @type {Record<string, string>} */ (NUTRIENT_ALIASES)[key] };
  return { ...base, kind: 'unknown' };
}

/**
 * Einzelnen Datensatz prüfen. Gibt Fehlertexte (Code: Detail) zurück, leer = gültig.
 * @param {any} f @param {{ allowDraft?: boolean, allowSimulated?: boolean }} [o]
 * @returns {string[]}
 */
export function validateFoodRecord(f, o = {}) {
  /** @type {string[]} */
  const e = [];
  const id = isObj(f) && typeof f.id === 'string' ? f.id : '?';
  const err = (/** @type {string} */ c) => e.push(`${id}: ${c}`);
  if (!isObj(f)) return ['?: RECORD_NOT_OBJECT'];
  if (typeof f.id !== 'string' || !/^(fd|sim)\.[a-z0-9_]+$/.test(f.id)) err('ID_INVALID');
  if (typeof f.name_de !== 'string' || !f.name_de.trim()) err('NAME_DE_MISSING');
  if (!FOOD_CATEGORIES.includes(f.category)) err('CATEGORY_INVALID');
  if (!isStrArr(f.roles) || !f.roles.length || f.roles.some((/** @type {string} */ r) => !FOOD_ROLES.includes(r))) err('ROLES_INVALID');
  if (!isStrArr(f.slots) || !f.slots.length || f.slots.some((/** @type {string} */ s) => !MEAL_SLOTS.includes(s))) err('SLOTS_INVALID');
  const p = f.per100g;
  if (!isObj(p)) err('PER100G_MISSING');
  else {
    for (const k of CORE_NUTRIENTS) {
      if (k === 'fiber') { if (p.fiber !== null && !(isNum(p.fiber) && p.fiber >= 0)) err('FIBER_INVALID'); continue; }
      // Verfügbare KH unbekannt (Quelle ohne Ballaststoffe): zulässig, aber nicht planbar (usableFoods → CARBS_AVAILABLE_UNKNOWN).
      if (k === 'carbs' && p.carbs === null && p.carbsAvailable === null) continue;
      if (!isNum(p[k]) || p[k] < 0) err(`NUTRIENT_MISSING_${k}`);
    }
    for (const k of OPTIONAL_NUTRIENTS) if (p[k] !== undefined && p[k] !== null && !(isNum(p[k]) && p[k] >= 0)) err(`NUTRIENT_INVALID_${k}`);
    for (const k of Object.keys(p)) if (!CORE_NUTRIENTS.includes(k) && !OPTIONAL_NUTRIENTS.includes(k)) err(`NUTRIENT_UNKNOWN_${k}`);
    if (isNum(p.kcal) && p.kcal > H_DEV_FOOD.maxKcalPer100g.value) err('KCAL_IMPLAUSIBLE');
    for (const k of ['protein', 'fat', 'carbs']) if (isNum(p[k]) && p[k] > H_DEV_FOOD.maxMacroPer100g.value) err(`MACRO_IMPLAUSIBLE_${k}`);
    for (const k of ['carbsAvailable', 'carbsTotal', 'fiber', 'sugarsTotal']) if (isNum(p[k]) && p[k] > H_DEV_FOOD.maxMacroPer100g.value) err(`MACRO_IMPLAUSIBLE_${k}`);
    const fib = isNum(p.fiber) ? p.fiber : 0;
    if ([p.protein, p.fat, p.carbs].every(isNum) && p.protein + p.fat + p.carbs + fib > 100 + H_DEV_FOOD.macroSumTolerance.value) err('MACRO_SUM_IMPLAUSIBLE');
    // Aliasfelder müssen identisch sein (sofern das Zielfeld geführt wird).
    for (const [a, t] of Object.entries(NUTRIENT_ALIASES)) if (p[t] !== undefined && p[a] !== undefined && p[a] !== p[t]) err(`ALIAS_MISMATCH_${a}`);
    const tol = H_DEV_FOOD.carbsConsistencyTolerance.value;
    if ([p.carbsTotal, p.carbsAvailable, p.fiber].every(isNum) && p.carbsTotal < p.carbsAvailable + p.fiber - tol) err('CARBS_TOTAL_INCONSISTENT');
    if ([p.carbsTotal, p.carbsAvailable].every(isNum) && p.carbsTotal + tol < p.carbsAvailable) err('CARBS_TOTAL_BELOW_AVAILABLE');
    if ([p.sugarsFree, p.sugarsTotal].every(isNum) && p.sugarsFree > p.sugarsTotal + tol) err('SUGARS_FREE_ABOVE_TOTAL');
  }
  const po = f.portion;
  if (!isObj(po) || po.unit !== 'g' || ![po.minG, po.maxG, po.stepG].every(isNum) || po.minG <= 0 || po.stepG <= 0 || po.maxG < po.minG) err('PORTION_INVALID');
  if (!isStrArr(f.allergens) || f.allergens.some((/** @type {string} */ a) => !ALLERGENS_EU14.includes(a))) err('ALLERGEN_TAG_UNKNOWN');
  if (typeof f.allergensComplete !== 'boolean') err('ALLERGENS_COMPLETE_MISSING');
  if (!isStrArr(f.intolerances) || f.intolerances.some((/** @type {string} */ a) => !INTOLERANCE_TAGS.includes(a))) err('INTOLERANCE_TAG_UNKNOWN');
  if (!isStrArr(f.dietTags) || f.dietTags.some((/** @type {string} */ a) => !DIET_TAGS.includes(a))) err('DIET_TAG_UNKNOWN');
  if (!ANIMAL_SOURCES.includes(f.animalSource)) err('ANIMAL_SOURCE_INVALID');
  if (typeof f.containsPork !== 'boolean') err('PORK_FLAG_MISSING');
  // Konsistenz Ernährungsform ↔ Herkunft (vegan nur ohne tierische Herkunft usw.).
  if (isStrArr(f.dietTags)) {
    if (f.dietTags.includes('vegan') && f.animalSource !== 'none') err('DIET_INCONSISTENT_VEGAN');
    if (f.dietTags.includes('vegetarian') && ['fish', 'meat'].includes(f.animalSource)) err('DIET_INCONSISTENT_VEGETARIAN');
    if (f.dietTags.includes('pescetarian') && f.animalSource === 'meat') err('DIET_INCONSISTENT_PESCETARIAN');
    if (f.animalSource === 'dairy_egg' && isStrArr(f.allergens) && !f.allergens.some((/** @type {string} */ a) => a === 'milk' || a === 'eggs')) err('ALLERGEN_INCONSISTENT_DAIRY_EGG');
    if (f.animalSource === 'fish' && isStrArr(f.allergens) && !f.allergens.some((/** @type {string} */ a) => ['fish', 'crustaceans', 'molluscs'].includes(a))) err('ALLERGEN_INCONSISTENT_FISH');
  }
  const pv = f.provenance;
  if (!isObj(pv)) err('PROVENANCE_MISSING');
  else {
    if (typeof pv.source !== 'string' || !pv.source) err('PROVENANCE_SOURCE_MISSING');
    if (typeof pv.sourceRecordId !== 'string' || !pv.sourceRecordId) err('PROVENANCE_RECORD_ID_MISSING');
    if (typeof pv.version !== 'string' || !pv.version) err('PROVENANCE_VERSION_MISSING');
    if (typeof pv.retrieved !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(pv.retrieved)) err('PROVENANCE_RETRIEVED_INVALID');
    if (!PROVENANCE_STATUS.includes(pv.status)) err('PROVENANCE_STATUS_INVALID');
    if (pv.status !== 'released' && o.allowDraft !== true) err('PROVENANCE_NOT_RELEASED');
    if (typeof pv.simulated !== 'boolean') err('PROVENANCE_SIMULATED_FLAG_MISSING');
    const sim = pv.simulated === true || String(f.id).startsWith('sim.');
    if (sim && !(pv.simulated === true && String(f.id).startsWith('sim.'))) err('SIMULATED_ID_MISMATCH');
    if (sim && o.allowSimulated !== true) err('SIMULATED_NOT_ALLOWED');
    if (sim && f.verified === true) err('SIMULATED_CANNOT_BE_VERIFIED');
    if (!sim && f.verified !== true) err('REAL_FOOD_UNVERIFIED');
    if (!sim) {
      if (typeof pv.license !== 'string' || !pv.license) err('PROVENANCE_LICENSE_MISSING');
      // Herkunft je Wert: jeder Zahlwert braucht Quellsatz, Ableitungsregel oder Alias.
      if (isObj(p)) for (const k of Object.keys(p)) {
        if (p[k] === null || p[k] === undefined) continue;
        const kind = valueKind(pv, k, p);
        if (!kind) err(`VALUE_PROVENANCE_MISSING_${k}`);
        if (kind === 'derived' && !Object.prototype.hasOwnProperty.call(DERIVATION_RULES, pv.derived[k])) err(`DERIVATION_RULE_UNKNOWN_${k}`);
      }
    }
    // Freie Zucker nie ohne Herkunft (auch synthetische Datensätze dürfen keine führen).
    if (isObj(p) && p.sugarsFree !== null && p.sugarsFree !== undefined && !['source', 'derived'].includes(String(valueKind(pv, 'sugarsFree', p)))) err('SUGARS_FREE_UNSOURCED');
  }
  if (f.overlap !== undefined) {
    const ov = f.overlap;
    if (!isObj(ov) || !((typeof ov.preferredId === 'string' && /^fd\.[a-z0-9_]+$/.test(ov.preferredId)) || isStrArr(ov.replaces))) err('OVERLAP_INVALID');
  }
  return e;
}

/**
 * Ganze Datenbank prüfen (doppelte IDs/Quell-IDs, jeder Datensatz).
 * @param {any[]} list @param {{ allowDraft?: boolean, allowSimulated?: boolean }} [o]
 * @returns {string[]}
 */
export function validateFoodDb(list, o = {}) {
  if (!Array.isArray(list)) return ['DB_NOT_ARRAY'];
  /** @type {string[]} */
  const e = [];
  const ids = new Set(); const src = new Set();
  for (const f of list) {
    e.push(...validateFoodRecord(f, o));
    if (isObj(f)) {
      if (ids.has(f.id)) e.push(`${f.id}: ID_DUPLICATE`); ids.add(f.id);
      const k = isObj(f.provenance) ? `${f.provenance.source}|${f.provenance.sourceRecordId}` : null;
      if (k && !(f.provenance && f.provenance.simulated)) { if (src.has(k)) e.push(`${f.id}: SOURCE_RECORD_DUPLICATE`); src.add(k); }
    }
  }
  return e;
}

/** Standarddatenbank (echte, quellbasierte Datensätze; Status draft). */
export function realFoods() { return FOOD_RECORDS; }
export { FOOD_DATA_META };

/** Ist der Datensatz synthetisch? @param {any} f */
export const isSimulated = (f) => !!f && (String(f.id).startsWith('sim.') || !!(f.provenance && f.provenance.simulated));

/**
 * Für automatische Planung nutzbare Lebensmittel. Wie die Exercise DB (recommendable): Produktivbetrieb nur
 * provenance.status = 'released' UND verified; Entwürfe (quellbasiert) und synthetische Lebensmittel nur mit testMode.
 * Ungültige Datensätze werden immer verworfen. Ergebnis nach ID sortiert (deterministisch).
 * @param {any[]} db @param {{ testMode?: boolean }} [o]
 */
export function usableFoods(db, o = {}) {
  const testMode = o.testMode === true;
  if (!Array.isArray(db)) return { ok: false, code: 'FOOD_DB_INVALID', foods: [], rejected: [] };
  /** @type {any[]} */
  const foods = [];
  /** @type {{id: string, code: string}[]} */
  const rejected = [];
  for (const f of db) {
    const errs = validateFoodRecord(f, { allowDraft: true, allowSimulated: true });
    const id = isObj(f) && typeof f.id === 'string' ? f.id : '?';
    if (errs.length) { rejected.push({ id, code: 'FOOD_RECORD_INVALID' }); continue; }
    if (isSimulated(f)) { if (testMode) foods.push(f); else rejected.push({ id, code: 'SIMULATED_FOOD_OUTSIDE_TEST_MODE' }); continue; }
    if (f.provenance.status === 'deprecated') { rejected.push({ id, code: 'FOOD_DEPRECATED' }); continue; }
    if (!isNum(f.per100g.carbs)) { rejected.push({ id, code: 'CARBS_AVAILABLE_UNKNOWN' }); continue; }
    if (f.provenance.status === 'released' && f.verified === true) { foods.push(f); continue; }
    if (testMode && f.verified === true) { foods.push(f); continue; }
    rejected.push({ id, code: 'FOOD_NOT_RELEASED' });
  }
  foods.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const code = foods.length ? (foods.some((f) => f.provenance.status !== 'released') ? 'OK_DRAFT_TEST_ONLY' : 'OK') : 'NO_RELEASED_FOODS';
  return { ok: foods.length > 0, code, foods, rejected, testMode };
}

/** Index nach ID. @param {any[]} foods @returns {Map<string, any>} */
export const indexFoods = (foods) => new Map((foods || []).map((f) => [f.id, f]));

/**
 * Nährwerte einer Menge aus den Datenbankwerten (nie aus übergebenen Zahlen). null bleibt null (unbekannt).
 * @param {any} food @param {number} grams
 * @returns {Record<string, number|null>}
 */
export function nutrientsFor(food, grams) {
  /** @type {Record<string, number|null>} */
  const out = {};
  for (const k of [...CORE_NUTRIENTS, ...OPTIONAL_NUTRIENTS]) {
    const v = food.per100g[k];
    out[k] = isNum(v) ? (v * grams) / 100 : null;
  }
  return out;
}

/** Salz (g) aus Natrium (mg) nach VO (EU) 1169/2011 Anhang I (Salz = Natrium × 2,5). Abgeleitet, nicht gespeichert. @param {number|null} sodiumMg */
export const saltFromSodium = (sodiumMg) => (isNum(sodiumMg) ? Math.round(((/** @type {number} */ (sodiumMg)) * 2.5) / 10) / 100 : null);


/**
 * Überschneidungen zwischen Quellen auflösen (N2): Datensätze mit overlap.preferredId werden entfernt, wenn der bevorzugte
 * Datensatz (BLS, deutscher Markt) in derselben Liste steht. Reihenfolge bleibt erhalten. Für die automatische Planung;
 * explizit genannte IDs (Rezepte, Protokoll) bleiben gültig.
 * @param {any[]} foods
 */
export function dedupeOverlaps(foods) {
  const ids = new Set((foods || []).map((f) => f && f.id));
  return (foods || []).filter((f) => !(isObj(f) && isObj(f.overlap) && typeof f.overlap.preferredId === 'string' && ids.has(f.overlap.preferredId)));
}

/**
 * IDs um gleichwertige Datensätze anderer Quellen erweitern (USDA ↔ BLS über overlap), z. B. damit „kein Tofu“
 * (fd.tofu_firm) auch fd.de_tofu ausschließt. Sortiert, ohne Duplikate.
 * @param {string[]} ids @param {any[]} db
 * @returns {string[]}
 */
export function equivalentFoodIds(ids, db) {
  const out = new Set((ids || []).filter((x) => typeof x === 'string'));
  for (const f of db || []) {
    if (!isObj(f) || !isObj(f.overlap)) continue;
    const group = [f.id, ...(typeof f.overlap.preferredId === 'string' ? [f.overlap.preferredId] : []), ...(isStrArr(f.overlap.replaces) ? f.overlap.replaces : [])];
    if (group.some((g) => out.has(g))) for (const g of group) out.add(g);
  }
  return [...out].sort();
}

// ───────────────────────── Lebensmittelsuche ohne KI (Essen-Tab, AZM 2.0.4) ─────────────────────────
/**
 * Suchtext vereinheitlichen: klein, ohne Akzente; Umlaute in zwei Formen (ä → a und ä → ae), damit „Kase“, „Kaese“
 * und „Käse“ gleich gefunden werden. @param {string} s @returns {string[]} [gefaltet, ausgeschrieben]
 */
export function searchForms(s) {
  const low = String(s || '').toLowerCase().replace(/ß/g, 'ss');
  const plain = (/** @type {string} */ x) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9%]+/g, ' ').trim();
  return [plain(low), plain(low.replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue'))];
}

/** Freigegebene Lebensmittel für die Suche (ohne Dubletten anderer Quellen), einmal berechnet. */
let SEARCHABLE = /** @type {any[]|null} */ (null);
export function searchableFoods() {
  if (!SEARCHABLE) SEARCHABLE = dedupeOverlaps(usableFoods(FOOD_RECORDS).foods).map((f) => ({ food: f, forms: searchForms(f.name_de) }));
  return SEARCHABLE.map((x) => x.food);
}

/**
 * Lebensmittel nach Namen suchen. Jedes Wort der Suche muss vorkommen (Groß-/Kleinschreibung und Umlaute egal).
 * Reihenfolge: Favoriten, dann zuletzt gegessen, dann Treffer am Wortanfang, dann kürzere Namen.
 * Leere Suche: nur Favoriten und zuletzt gegessene Lebensmittel.
 * @param {string} query @param {{ favoriteIds?: string[], recentIds?: string[], limit?: number }} [o]
 * @returns {any[]} Lebensmittel-Datensätze
 */
export function searchFoods(query, o = {}) {
  searchableFoods();
  const fav = o.favoriteIds || [];
  const rec = o.recentIds || [];
  const limit = o.limit || 50;
  const [qf, qe] = searchForms(query);
  const rank = (/** @type {string} */ id) => (fav.includes(id) ? 0 : rec.includes(id) ? 1 : 2);
  const list = /** @type {any[]} */ (SEARCHABLE);
  if (!qf) {
    const known = list.filter((x) => rank(x.food.id) < 2);
    known.sort((a, b) => rank(a.food.id) - rank(b.food.id) || (rec.includes(a.food.id) ? rec.indexOf(a.food.id) : 999) - (rec.includes(b.food.id) ? rec.indexOf(b.food.id) : 999));
    return known.slice(0, limit).map((x) => x.food);
  }
  const words = [qf.split(' '), qe.split(' ')];
  const hits = [];
  for (const x of list) {
    const ok = words.some((ws) => ws.every((w) => x.forms.some((/** @type {string} */ n) => n.includes(w))));
    if (!ok) continue;
    // 0 = ganzes Wort, 1 = Wortanfang oder Wortende (deutsche Komposita: „Bergkäse“, „Hühnerei“), 2 = irgendwo im Wort.
    const parts = x.forms.flatMap((/** @type {string} */ n) => n.split(' '));
    const level = (/** @type {string} */ w) => (parts.includes(w) ? 0 : parts.some((/** @type {string} */ p) => p.startsWith(w) || p.endsWith(w)) ? 1 : 2);
    const start = Math.min(level(qf.split(' ')[0]), level(qe.split(' ')[0]));
    hits.push({ x, start });
  }
  hits.sort((a, b) => rank(a.x.food.id) - rank(b.x.food.id) || a.start - b.start || a.x.food.name_de.length - b.x.food.name_de.length || (a.x.food.name_de < b.x.food.name_de ? -1 : 1));
  return hits.slice(0, limit).map((h) => h.x.food);
}

/**
 * Portionsschritte aus dem Datensatz (portion.minG/maxG/stepG). Vorschläge: kleine, mittlere, große Portion.
 * @param {any} food @returns {{ min: number, max: number, step: number, start: number, chips: number[] }}
 */
export function portionSteps(food) {
  const p = isObj(food && food.portion) ? food.portion : {};
  const step = isNum(p.stepG) && p.stepG > 0 ? p.stepG : 10;
  const min = isNum(p.minG) && p.minG > 0 ? p.minG : step;
  const max = isNum(p.maxG) && p.maxG >= min ? p.maxG : Math.max(min, 300);
  const mid = Math.max(min, Math.min(max, Math.round((min + max) / 2 / step) * step));
  return { min, max, step, start: mid, chips: [...new Set([min, mid, max])] };
}

/**
 * Bestandteil fürs Essens-Tagebuch (gleiche Form wie Foto/Barcode): Nährwerte aus der Datenbank für die Menge.
 * Mikronährstoffe in den Einheiten des Tagebuchs (g, mg, µg). @param {any} food @param {number} grams
 */
export function foodLogItem(food, grams) {
  const n = nutrientsFor(food, grams);
  const v = (/** @type {string} */ k) => (isNum(n[k]) ? /** @type {number} */ (n[k]) : 0);
  const per100 = { kcal: food.per100g.kcal, protein: food.per100g.protein || 0, carbs: food.per100g.carbs || 0, fat: food.per100g.fat || 0 };
  const item = { name: food.name_de, grams, kcal: v('kcal'), protein: v('protein'), carbs: v('carbs'), fat: v('fat'), per100 };
  /** @type {Record<string, number>} */
  const micros = {};
  const map = [['fiber', 'fiber'], ['sugar', 'sugar'], ['calcium', 'calcium_mg'], ['iron', 'iron_mg'], ['magnesium', 'magnesium_mg'], ['potassium', 'potassium_mg'], ['vitD', 'vitD_ug'], ['b12', 'vitB12_ug']];
  for (const [to, from] of map) if (isNum(n[from])) micros[to] = /** @type {number} */ (n[from]);
  const salt = saltFromSodium(n.sodium_mg);
  if (salt !== null) micros.salt = salt;
  return { item, micros };
}

// AZM 2.0 N1 – Allergene, Unverträglichkeiten, Ernährungsformen, Abneigungen, Vorlieben (rein, ohne DOM/Netz).
//
// Abbildung der bestehenden App-Daten (unverändert gelesen, nicht verändert):
//  * js/mealplan.js runWizard/buildMealRequest → state.mealPlanAnswers { diet: 'all'|'nopork'|'pesc'|'veg'|'vegan',
//    foodAllergy: true|false|null, extra: Freitext ≤ 600 Zeichen, meals, effort }.
//  * js/nutrition-safety.js evaluateNutritionAccess → bei FOOD_ALLERGY/NOT_SUPPORTED/Klärung gesperrt (wird hier nur
//    durchgereicht, nie aufgehoben).
//  * js/nutrition-rules.js mentionsAllergy (ALLERGY_PATTERN) → Freitext mit Allergiebezug sperrt immer (nie ignorieren).
//
// Konservativ (fail closed): Was nicht strukturiert abbildbar ist, sperrt die automatische Planung mit Code.
// Bei vorhandener Allergie werden nur Lebensmittel mit vollständigen, bekannten Allergen-Tags verwendet.
import { ALLERGENS_EU14, INTOLERANCE_TAGS } from './foods.js';

/** Wörtlich wie ALLERGY_PATTERN in js/nutrition-rules.js (Test prüft Gleichheit; dort ungetypt, daher nicht importiert). */
export const ALLERGY_PATTERN = /allerg|anaphyla/i;
export const mentionsAllergy = (/** @type {unknown} */ text) => typeof text === 'string' && ALLERGY_PATTERN.test(text);

/** Wizard-Ernährungsformen (js/mealplan.js DIETS) → kanonische Muster. */
export const WIZARD_DIETS = Object.freeze({ all: 'omnivore', nopork: 'no_pork', pesc: 'pescetarian', veg: 'vegetarian', vegan: 'vegan' });
export const DIET_PATTERNS = Object.freeze(['omnivore', 'no_pork', 'pescetarian', 'vegetarian', 'vegan']);

export const EXCLUSION_CODES = Object.freeze({
  OK: 'OK',
  BLOCKED: 'AUTOMATIC_PLANNING_BLOCKED',
  ALLERGY_UNSPECIFIED: 'ALLERGY_UNSPECIFIED',
  ALLERGY_ANSWER_MISSING: 'ALLERGY_ANSWER_MISSING',
  ALLERGEN_NOT_STRUCTURED: 'ALLERGEN_NOT_STRUCTURED',
  INTOLERANCE_NOT_STRUCTURED: 'INTOLERANCE_NOT_STRUCTURED',
  FREE_TEXT_ALLERGY: 'FREE_TEXT_ALLERGY',
  FREE_TEXT_UNMAPPED: 'FREE_TEXT_UNMAPPED',
  FREE_TEXT_MEDICAL: 'FREE_TEXT_MEDICAL',
  DIET_MISSING: 'DIET_MISSING',
  DIET_UNKNOWN: 'DIET_UNKNOWN',
  SAFETY_ACCESS_BLOCKED: 'SAFETY_ACCESS_BLOCKED',
  INPUT_INVALID: 'EXCLUSIONS_INPUT_INVALID',
});
/** C-179: Deutsche Texte zu den Ausschluss-Codes (zentral; Oberflächen nutzen sie). ENTWURF (sprachlich/fachlich ungeprüft). */
export const EXCLUSION_TEXTS = Object.freeze({
  ALLERGY_ANSWER_MISSING: 'Die Frage nach Lebensmittelallergien ist nicht beantwortet. Ohne Antwort plant AZM keine Mahlzeiten automatisch.',
  ALLERGY_UNSPECIFIED: 'Du hast eine Lebensmittelallergie angegeben, aber nicht genau welche. AZM plant dann keine Mahlzeiten automatisch.',
  ALLERGY_ANSWER_INCONSISTENT: 'Deine Angaben zu Allergien widersprechen sich. AZM plant dann keine Mahlzeiten automatisch.',
  ALLERGEN_NOT_STRUCTURED: 'Eine Allergieangabe lässt sich nicht eindeutig zuordnen. AZM plant dann keine Mahlzeiten automatisch.',
  INTOLERANCE_NOT_STRUCTURED: 'Eine Unverträglichkeit lässt sich nicht eindeutig zuordnen. AZM plant dann keine Mahlzeiten automatisch.',
  FREE_TEXT_ALLERGY: 'Dein Freitext erwähnt eine Allergie. Allergien wertet AZM nicht aus Freitext aus – die automatische Planung bleibt gesperrt. Prüfe Zutaten bitte immer selbst.',
  FREE_TEXT_UNMAPPED: 'Ein Teil deines Freitexts lässt sich nicht eindeutig zuordnen. Damit nichts übersehen wird, plant AZM nicht automatisch.',
  FREE_TEXT_MEDICAL: 'Dein Freitext enthält einen gesundheitlichen Begriff. Den legt AZM nicht selbst aus – die automatische Planung bleibt gesperrt.',
  DIET_MISSING: 'Deine Ernährungsform ist nicht angegeben.',
  DIET_UNKNOWN: 'Deine Ernährungsform ist unbekannt.',
  AUTOMATIC_PLANNING_BLOCKED: 'Die automatische Planung ist gesperrt.',
  SAFETY_ACCESS_BLOCKED: 'Die Sicherheitsprüfung sperrt automatische Mahlzeitenpläne.',
  EXCLUSIONS_INPUT_INVALID: 'Deine Angaben sind nicht lesbar.',
});
/** Text zu einem Ausschluss-Code (auch „SAFETY_ACCESS_BLOCKED:…“) oder null. @param {string} code */
export const exclusionTextOf = (code) => /** @type {Record<string, string>} */ (EXCLUSION_TEXTS)[String(code).split(':')[0]] || null;


// Freitext-Wörterbuch (H_DEV, Entwurf): nur eindeutige Begriffe. Alles andere ist „nicht abbildbar“ → Sperre.
// target: intolerance | diet | dislikeCategory | dislikeFood | dislikePork | preferFood | preferCategory
/** @type {ReadonlyArray<{ re: RegExp, kind: string, value: string|string[] }>} */
const TERMS = Object.freeze([
  { re: /^(laktose|lactose)(intoleranz|unverträglichkeit|frei)?$/i, kind: 'intolerance', value: 'lactose' },
  { re: /^(gluten)(unverträglichkeit|intoleranz|frei)?$/i, kind: 'intolerance', value: 'gluten' },
  { re: /^vegan$/i, kind: 'diet', value: 'vegan' },
  { re: /^vegetarisch$/i, kind: 'diet', value: 'vegetarian' },
  { re: /^pescetarisch$/i, kind: 'diet', value: 'pescetarian' },
  { re: /^(schwein|schweinefleisch)$/i, kind: 'dislikePork', value: 'pork' },
  { re: /^(fleisch)$/i, kind: 'dislikeCategory', value: ['meat', 'poultry'] },
  { re: /^(fisch)$/i, kind: 'dislikeCategory', value: ['fish'] },
  { re: /^(meeresfrüchte|garnelen|shrimps?)$/i, kind: 'dislikeCategory', value: ['seafood'] },
  { re: /^(pilze|champignons)$/i, kind: 'dislikeFood', value: ['fd.mushrooms_white_raw', 'fd.de_champignons'] },
  { re: /^(käse)$/i, kind: 'dislikeCategory', value: ['cheese'] },
  { re: /^(eier|ei)$/i, kind: 'dislikeCategory', value: ['egg'] },
  { re: /^(tofu)$/i, kind: 'dislikeFood', value: ['fd.tofu_firm', 'fd.de_tofu', 'sim.tofu_like'] },
  { re: /^(reis)$/i, kind: 'food', value: ['fd.rice_white_dry', 'fd.rice_brown_dry', 'fd.de_reis', 'fd.de_naturreis', 'fd.de_parboiled_reis', 'sim.rice_like'] },
  { re: /^(hähnchen|huhn|hühnchen)$/i, kind: 'food', value: ['fd.chicken_breast_raw', 'fd.de_haehnchenbrustfilet', 'sim.chicken_like'] },
  { re: /^(haferflocken|hafer)$/i, kind: 'food', value: ['fd.oats_dry', 'fd.de_haferflocken', 'fd.de_haferkleie', 'sim.oats_like'] },
  { re: /^(kartoffeln?)$/i, kind: 'food', value: ['fd.potato_raw', 'fd.de_kartoffel', 'fd.de_kartoffel_geschaelt', 'sim.potato_like'] },
  { re: /^(lachs)$/i, kind: 'food', value: ['fd.salmon_atlantic_farmed_raw', 'fd.de_lachs'] },
  { re: /^(brokkoli)$/i, kind: 'food', value: ['fd.broccoli_raw', 'fd.de_brokkoli', 'sim.broccoli_like'] },
]);
/** Medizinische Begriffe im Freitext → nie selbst auslegen (Sperre, Klärung über die Sicherheitsangaben). */
const MEDICAL_RE = /(?:^|[^\p{L}])(zöliakie|diabet|niere|gicht|histamin|fructose|fruktose|reizdarm|morbus|crohn|colitis|pankrea|schwanger|stillen|essstörung|medikament|arzt|ärztin)/iu;
const NEG_RE = /^(kein|keine|keinen|ohne|mag\s+kein(?:e|en)?|nicht|bitte\s+kein(?:e|en)?|verträgt?\s+kein(?:e|en)?|vertrage\s+kein(?:e|en)?)\s+/i;
const POS_RE = /^(mag\s+gern(?:e)?|gern(?:e)?|lieblingsessen:?|esse\s+gern(?:e)?|viel)\s+/i;

const isObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Freitext konservativ zerlegen. Jedes Fragment muss eindeutig abbildbar sein, sonst Sperre.
 * @param {string} text
 */
export function parseFreeText(text) {
  /** @type {any} */
  const out = { intolerances: [], diet: null, dislikedFoodIds: [], dislikedCategories: [], avoidPork: false, preferredFoodIds: [], unresolved: [] };
  const t = String(text || '').trim();
  if (!t) return out;
  if (mentionsAllergy(t)) { out.unresolved.push({ field: 'extra', code: EXCLUSION_CODES.FREE_TEXT_ALLERGY }); return out; }
  if (MEDICAL_RE.test(t)) { out.unresolved.push({ field: 'extra', code: EXCLUSION_CODES.FREE_TEXT_MEDICAL }); return out; }
  // Trenner merken: Nach „und/sowie“ gilt die Polarität des vorigen Fragments weiter („mag gern Reis und Hähnchen“).
  const parts = t.split(/([,;\n]|\s+und\s+|\s+sowie\s+)/i);
  /** @type {{ text: string, joined: boolean }[]} */
  const frags = [];
  for (let k = 0; k < parts.length; k += 2) {
    const text = parts[k].trim().replace(/[.!]+$/, '');
    const sep = k > 0 ? parts[k - 1] : '';
    if (text) frags.push({ text, joined: /und|sowie/i.test(sep) });
  }
  let prevPolarity = 'neutral';
  frags.forEach(({ text: frag, joined }, i) => {
    let s = frag; let polarity = 'neutral';
    const n = s.match(NEG_RE); const p = s.match(POS_RE);
    if (n) { polarity = 'neg'; s = s.slice(n[0].length); } else if (p) { polarity = 'pos'; s = s.slice(p[0].length); } else if (joined) polarity = prevPolarity;
    prevPolarity = polarity;
    s = s.trim();
    const term = TERMS.find((x) => x.re.test(s));
    if (!term) { out.unresolved.push({ field: 'extra', code: EXCLUSION_CODES.FREE_TEXT_UNMAPPED, fragmentIndex: i }); return; }
    const v = term.value;
    if (term.kind === 'intolerance' && polarity !== 'pos') out.intolerances.push(v);
    else if (term.kind === 'diet' && polarity === 'neutral') out.diet = v;
    else if (term.kind === 'dislikePork' && polarity === 'neg') out.avoidPork = true;
    else if (term.kind === 'dislikeCategory' && polarity === 'neg') out.dislikedCategories.push(...(/** @type {string[]} */ (v)));
    else if ((term.kind === 'dislikeFood' || term.kind === 'food') && polarity === 'neg') out.dislikedFoodIds.push(...(/** @type {string[]} */ (v)));
    else if (term.kind === 'food' && polarity === 'pos') out.preferredFoodIds.push(...(/** @type {string[]} */ (v)));
    else out.unresolved.push({ field: 'extra', code: EXCLUSION_CODES.FREE_TEXT_UNMAPPED, fragmentIndex: i });
  });
  return out;
}

/**
 * Strukturierte Ausschlüsse/Vorlieben bauen. Eingabe (alles optional außer diet und foodAllergy):
 *  { mealPlanAnswers?: { diet, foodAllergy, extra }, diet?, foodAllergy?: boolean|null, allergens?: string[] (EU-14-Schlüssel),
 *    intolerances?: string[], dislikedFoodIds?: string[], preferredFoodIds?: string[], freeText?: string, safetyAccess?: evaluateNutritionAccess-Ergebnis }
 * Ergebnis: { ok, code, blockAutomatic, unresolved[], allergens[], hasAllergy, intolerances[], diet, avoidPork, dislikedFoodIds[], dislikedCategories[], preferredFoodIds[] }
 * @param {any} input
 */
export function buildExclusions(input) {
  if (!isObj(input)) return freezeResult({ unresolved: [{ field: null, code: EXCLUSION_CODES.INPUT_INVALID }] });
  const a = isObj(input.mealPlanAnswers) ? input.mealPlanAnswers : {};
  /** @type {{field: string|null, code: string}[]} */
  const unresolved = [];
  // Sicherheitsentscheidung wird nur durchgereicht (nie aufgehoben).
  const acc = input.safetyAccess;
  if (isObj(acc) && acc.blocked === true) unresolved.push({ field: 'safety', code: EXCLUSION_CODES.SAFETY_ACCESS_BLOCKED + ':' + String(acc.code) });
  // Ernährungsform
  const rawDiet = input.diet !== undefined ? input.diet : a.diet;
  /** @type {string|null} */
  let diet = null;
  if (rawDiet === undefined || rawDiet === null) unresolved.push({ field: 'diet', code: EXCLUSION_CODES.DIET_MISSING });
  else if (typeof rawDiet === 'string' && Object.prototype.hasOwnProperty.call(WIZARD_DIETS, rawDiet)) diet = WIZARD_DIETS[/** @type {keyof typeof WIZARD_DIETS} */ (rawDiet)];
  else if (typeof rawDiet === 'string' && DIET_PATTERNS.includes(rawDiet)) diet = rawDiet;
  else unresolved.push({ field: 'diet', code: EXCLUSION_CODES.DIET_UNKNOWN });
  // Allergien: Antwort muss vorliegen; „ja“ ohne strukturierte EU-14-Liste sperrt.
  const fa = input.foodAllergy !== undefined ? input.foodAllergy : a.foodAllergy;
  const list = Array.isArray(input.allergens) ? input.allergens : [];
  /** @type {string[]} */
  const allergens = [];
  if (fa !== true && fa !== false) unresolved.push({ field: 'foodAllergy', code: EXCLUSION_CODES.ALLERGY_ANSWER_MISSING });
  for (const x of list) {
    if (typeof x === 'string' && ALLERGENS_EU14.includes(x)) allergens.push(x);
    else unresolved.push({ field: 'allergens', code: EXCLUSION_CODES.ALLERGEN_NOT_STRUCTURED });
  }
  if (fa === true && !list.length) unresolved.push({ field: 'foodAllergy', code: EXCLUSION_CODES.ALLERGY_UNSPECIFIED });
  if (fa === false && list.length) unresolved.push({ field: 'foodAllergy', code: 'ALLERGY_ANSWER_INCONSISTENT' });
  // Unverträglichkeiten
  /** @type {string[]} */
  const intolerances = [];
  for (const x of Array.isArray(input.intolerances) ? input.intolerances : []) {
    if (typeof x === 'string' && INTOLERANCE_TAGS.includes(x)) intolerances.push(x);
    else unresolved.push({ field: 'intolerances', code: EXCLUSION_CODES.INTOLERANCE_NOT_STRUCTURED });
  }
  // Freitext (Wizard „extra“ und/oder freeText)
  const texts = [a.extra, input.freeText].filter((x) => typeof x === 'string' && x.trim());
  /** @type {string[]} */
  const dislikedCategories = [];
  /** @type {string[]} */
  const dislikedFoodIds = (Array.isArray(input.dislikedFoodIds) ? input.dislikedFoodIds : []).filter((/** @type {any} */ x) => typeof x === 'string');
  /** @type {string[]} */
  const preferredFoodIds = (Array.isArray(input.preferredFoodIds) ? input.preferredFoodIds : []).filter((/** @type {any} */ x) => typeof x === 'string');
  let avoidPork = diet === 'no_pork';
  for (const t of texts) {
    const p = parseFreeText(t);
    unresolved.push(...p.unresolved);
    intolerances.push(...p.intolerances);
    dislikedFoodIds.push(...p.dislikedFoodIds); dislikedCategories.push(...p.dislikedCategories); preferredFoodIds.push(...p.preferredFoodIds);
    if (p.avoidPork) avoidPork = true;
    if (p.diet) diet = stricterDiet(diet, p.diet);
  }
  return freezeResult({ unresolved, allergens, hasAllergy: fa === true || allergens.length > 0, intolerances, diet, avoidPork, dislikedFoodIds, dislikedCategories, preferredFoodIds });
}

const DIET_RANK = Object.freeze({ omnivore: 0, no_pork: 1, pescetarian: 2, vegetarian: 3, vegan: 4 });
/** Strengere von zwei Ernährungsformen (Freitext kann nur verschärfen). @param {string|null} a @param {string} b */
function stricterDiet(a, b) {
  if (!a) return a; // fehlende Hauptangabe bleibt fehlend (Sperre)
  const ra = DIET_RANK[/** @type {keyof typeof DIET_RANK} */ (a)]; const rb = DIET_RANK[/** @type {keyof typeof DIET_RANK} */ (b)];
  return rb > ra ? b : a;
}

/** @param {any} r */
function freezeResult(r) {
  const uniq = (/** @type {string[]} */ x) => [...new Set(x || [])].sort();
  const unresolved = r.unresolved || [];
  const blockAutomatic = unresolved.length > 0;
  const first = unresolved[0];
  return Object.freeze({
    ok: !blockAutomatic,
    code: blockAutomatic ? (String(first.code).startsWith(EXCLUSION_CODES.SAFETY_ACCESS_BLOCKED) ? EXCLUSION_CODES.SAFETY_ACCESS_BLOCKED : first.code) : EXCLUSION_CODES.OK,
    blockAutomatic,
    unresolved: Object.freeze(unresolved.map((/** @type {any} */ u) => Object.freeze({ ...u }))),
    allergens: Object.freeze(uniq(r.allergens)),
    hasAllergy: r.hasAllergy === true,
    intolerances: Object.freeze(uniq(r.intolerances)),
    diet: r.diet || null,
    avoidPork: r.avoidPork === true,
    dislikedFoodIds: Object.freeze(uniq(r.dislikedFoodIds)),
    dislikedCategories: Object.freeze(uniq(r.dislikedCategories)),
    preferredFoodIds: Object.freeze(uniq(r.preferredFoodIds)),
  });
}

/**
 * Gründe, warum ein Lebensmittel unter den Ausschlüssen nicht verwendet werden darf (leer = erlaubt).
 * @param {any} food @param {any} ex buildExclusions-Ergebnis
 * @returns {string[]}
 */
export function exclusionReasons(food, ex) {
  /** @type {string[]} */
  const r = [];
  const tags = Array.isArray(food.allergens) ? food.allergens : null;
  if (ex.hasAllergy) {
    if (!tags || food.allergensComplete !== true) r.push('ALLERGEN_TAGS_INCOMPLETE');
    if (tags && tags.some((/** @type {any} */ t) => !ALLERGENS_EU14.includes(t))) r.push('ALLERGEN_TAG_UNKNOWN');
  }
  if (tags) for (const a of ex.allergens) if (tags.includes(a)) r.push('ALLERGEN:' + a);
  const intol = Array.isArray(food.intolerances) ? food.intolerances : [];
  // Konservativ: Gluten-Allergen-Tag zählt als glutenhaltig, Milch-Allergen-Tag als laktosehaltig.
  for (const i of ex.intolerances) if (intol.includes(i) || (i === 'gluten' && tags && tags.includes('gluten')) || (i === 'lactose' && tags && tags.includes('milk'))) r.push('INTOLERANCE:' + i);
  const dt = Array.isArray(food.dietTags) ? food.dietTags : [];
  if (ex.diet === 'vegan' && !dt.includes('vegan')) r.push('DIET:vegan');
  if (ex.diet === 'vegetarian' && !dt.includes('vegetarian')) r.push('DIET:vegetarian');
  if (ex.diet === 'pescetarian' && !dt.includes('pescetarian')) r.push('DIET:pescetarian');
  if (ex.avoidPork && food.containsPork !== false) r.push('DIET:no_pork');
  if (ex.dislikedFoodIds.includes(food.id)) r.push('DISLIKED_FOOD');
  if (ex.dislikedCategories.includes(food.category)) r.push('DISLIKED_CATEGORY');
  return r;
}

/**
 * Lebensmittel nach Ausschlüssen filtern. Gesperrte Ausschlüsse → nichts erlaubt (fail closed).
 * @param {any[]} foods @param {any} ex
 */
export function filterFoods(foods, ex) {
  if (!ex || ex.blockAutomatic !== false) return { ok: false, code: ex && ex.code ? ex.code : EXCLUSION_CODES.INPUT_INVALID, allowed: [], excluded: [] };
  /** @type {any[]} */
  const allowed = [];
  /** @type {{id: string, reasons: string[]}[]} */
  const excluded = [];
  for (const f of foods) {
    const reasons = exclusionReasons(f, ex);
    if (reasons.length) excluded.push({ id: f.id, reasons }); else allowed.push(f);
  }
  return { ok: allowed.length > 0, code: allowed.length ? 'OK' : 'NO_FOODS_AFTER_EXCLUSIONS', allowed, excluded };
}

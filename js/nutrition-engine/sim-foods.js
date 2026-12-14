// AZM 2.0 N1 – SYNTHETISCHER Test-Lebensmittelkatalog. KEINE echten Lebensmittel, KEINE echten Nährwerte.
// Zweck: deterministische Tests und Beispiele der Planungslogik. Alle Werte sind runde Kunstwerte, frei erfunden und
// ausdrücklich als simuliert gekennzeichnet (IDs „sim.“, provenance.simulated = true, verified = false).
// Validatoren und usableFoods() verwerfen diese Datensätze außerhalb des Testbetriebs (testMode).

/** @param {string} id @param {string} name @param {string} category @param {string[]} roles @param {string[]} slots
 *  @param {[number, number, number, number, number|null]} m kcal, Eiweiß, Fett, KH, Ballaststoffe je 100 g (synthetisch)
 *  @param {string[]} allergens @param {string[]} intolerances @param {string} animal @param {[number, number, number]} portion
 *  @param {{ complete?: boolean, pork?: boolean }} [x] */
function sim(id, name, category, roles, slots, m, allergens, intolerances, animal, portion, x = {}) {
  const diet = animal === 'none' ? ['vegan', 'vegetarian', 'pescetarian'] : animal === 'dairy_egg' ? ['vegetarian', 'pescetarian'] : animal === 'fish' ? ['pescetarian'] : [];
  return Object.freeze({
    id, name_de: `SIM ${name}`, category, roles, slots,
    per100g: Object.freeze({ kcal: m[0], protein: m[1], fat: m[2], carbs: m[3], fiber: m[4] }),
    portion: Object.freeze({ unit: 'g', minG: portion[0], maxG: portion[1], stepG: portion[2], basis: 'SIMULATED' }),
    allergens, allergensComplete: x.complete !== false, intolerances, dietTags: diet, animalSource: animal, containsPork: x.pork === true,
    provenance: Object.freeze({ source: 'SIMULATED', sourceRecordId: id, version: 'sim-1', retrieved: '2026-12-13', status: 'draft', simulated: true }),
    verified: false,
  });
}
const B = ['breakfast'], L = ['lunch'], D = ['dinner'], S = ['snack'];
const LD = [...L, ...D], BS = [...B, ...S], ALL = [...B, ...L, ...D, ...S];

/** Synthetischer Katalog (nach ID sortiert). */
export const SIM_FOODS = Object.freeze([
  sim('sim.almond_like', 'Nusskern', 'nut_seed', ['fat', 'protein'], ALL, [600, 20, 50, 20, 10], ['nuts'], [], 'none', [10, 50, 5]),
  sim('sim.apple_like', 'Kernobst', 'fruit', ['fruit'], BS, [50, 0, 0, 13, 2], [], [], 'none', [100, 300, 50]),
  sim('sim.banana_like', 'Südfrucht', 'fruit', ['fruit', 'carb'], BS, [90, 1, 0, 22, 3], [], [], 'none', [50, 250, 50]),
  sim('sim.beans_like', 'Hülsenfrucht gekocht', 'legume', ['protein', 'carb'], LD, [120, 8, 1, 20, 7], [], [], 'none', [100, 300, 25]),
  sim('sim.berry_like', 'Beere', 'fruit', ['fruit'], BS, [40, 1, 0, 9, 3], [], [], 'none', [50, 250, 25]),
  sim('sim.bread_like', 'Brot (Rezeptur unbekannt)', 'bread', ['carb'], [...B, ...S, ...D], [250, 9, 3, 45, 6], ['gluten'], ['gluten'], 'none', [30, 150, 10], { complete: false }),
  sim('sim.broccoli_like', 'Grüngemüse', 'vegetable', ['veg'], LD, [30, 3, 0, 5, 3], [], [], 'none', [50, 300, 50]),
  sim('sim.chicken_like', 'Geflügelfilet', 'poultry', ['protein'], LD, [110, 23, 2, 0, 0], [], [], 'meat', [80, 250, 10]),
  sim('sim.cheese_like', 'Schnittkäse', 'cheese', ['protein', 'fat'], [...B, ...S, ...D], [350, 25, 28, 1, 0], ['milk'], ['lactose'], 'dairy_egg', [15, 60, 5]),
  sim('sim.egg_like', 'Ei', 'egg', ['protein', 'fat'], [...B, ...L, ...D], [140, 12, 10, 1, 0], ['eggs'], [], 'dairy_egg', [50, 200, 50]),
  sim('sim.fish_like', 'Fischfilet', 'fish', ['protein'], LD, [100, 20, 2, 0, 0], ['fish'], [], 'fish', [80, 250, 10]),
  sim('sim.oats_like', 'Getreideflocken', 'grain', ['carb'], BS, [370, 13, 7, 60, 10], ['gluten'], ['gluten'], 'none', [30, 120, 10]),
  sim('sim.oil_like', 'Pflanzenöl', 'fat_oil', ['fat'], LD, [880, 0, 100, 0, 0], [], [], 'none', [5, 30, 5]),
  sim('sim.pork_like', 'Schweinefilet', 'meat', ['protein'], LD, [120, 22, 3, 0, 0], [], [], 'meat', [80, 250, 10], { pork: true }),
  sim('sim.potato_like', 'Knolle', 'vegetable_starchy', ['carb'], LD, [80, 2, 0, 17, 2], [], [], 'none', [100, 500, 50]),
  sim('sim.quark_like', 'Magerquark', 'dairy', ['protein'], BS, [70, 12, 0, 4, 0], ['milk'], ['lactose'], 'dairy_egg', [100, 400, 50]),
  sim('sim.rice_like', 'Getreidekorn trocken', 'grain', ['carb'], LD, [360, 7, 1, 78, 2], [], [], 'none', [40, 150, 10]),
  sim('sim.seed_like', 'Saatkern', 'nut_seed', ['fat', 'protein'], ALL, [560, 25, 45, 15, 8], [], [], 'none', [10, 40, 5]),
  sim('sim.soydrink_like', 'Pflanzendrink Soja', 'soy', ['protein'], BS, [40, 3.5, 2, 1, 0.5], ['soy'], [], 'none', [100, 400, 50]),
  sim('sim.tofu_like', 'Sojablock', 'soy', ['protein'], LD, [120, 13, 7, 2, 1], ['soy'], [], 'none', [100, 300, 25]),
  sim('sim.tomato_like', 'Fruchtgemüse', 'vegetable', ['veg'], ALL, [20, 1, 0, 4, 1], [], [], 'none', [50, 300, 50]),
  sim('sim.yogurt_like', 'Joghurt natur', 'dairy', ['protein', 'carb'], BS, [60, 10, 0, 4, 0], ['milk'], ['lactose'], 'dairy_egg', [100, 400, 50]),
]);

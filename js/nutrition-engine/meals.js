// AZM 2.0 N1 – Deterministische Mahlzeitenplanung und Rezeptprüfung (rein, ohne DOM/Netz/Zufall).
//
// Eingabe je Tag (Vertrag der Zielengine, unverändert übernommen):
//   { dayType: 'training'|'rest', kcal, protein, fat, carbs, fiber, mealsPerDay, distribution: number[] (Summe 1),
//     tolerance: { kcalPct, proteinMinPct }, sources: string[], estimated: true }
// Grundsätze:
//  * Gleiche Eingabe → gleiche Ausgabe (keine Zufallszahlen, Gleichstand nach ID).
//  * Lebensmittel nur über usableFoods() (Entwürfe/simulierte Daten nur mit testMode) und filterFoods() (Ausschlüsse).
//  * Ziel unerreichbar → ausdrücklicher Code, kein Teilplan.
//  * Alle Planwerte sind Schätzungen aus der Lebensmitteldatenbank (valueKind 'estimated'); vom Nutzer protokollierte
//    Werte sind 'documented'. Übergebene Zahlen (z. B. Rezeptangaben) werden nie übernommen, sondern neu berechnet.
//  * Alle einstellbaren Parameter stehen in H_DEV_MEALS (mit Begründung, fachlich ungeprüft).
//  * Kohlenhydrate = verfügbare KH (carbs ≡ carbsAvailable, ohne Ballaststoffe), passend zum KH-Ziel der Ziel-Engine (N2).
//  * Mehrere Quellen (N2): Überschneidungen werden für die automatische Auswahl aufgelöst (dedupeOverlaps, BLS bevorzugt);
//    Abneigungen/Vorlieben per ID gelten für gleichwertige Datensätze aller Quellen (equivalentFoodIds).
import { usableFoods, indexFoods, nutrientsFor, isSimulated, dedupeOverlaps, equivalentFoodIds, MEAL_SLOTS, VALUE_KIND } from './foods.js';
import { filterFoods, exclusionReasons } from './allergens.js';

export const MEALS_ENGINE_VERSION = 'meals-0.1.0-draft';

export const H_DEV_MEALS = Object.freeze({
  slotLayouts: { value: { 3: ['breakfast', 'lunch', 'dinner'], 4: ['breakfast', 'lunch', 'snack', 'dinner'], 5: ['breakfast', 'snack', 'lunch', 'snack', 'dinner'], 6: ['breakfast', 'snack', 'lunch', 'snack', 'dinner', 'snack'] },
    reason: 'Reihenfolge der Mahlzeiten je Anzahl (Wizard: 3–5; 6 als Reserve). distribution[i] gehört zu Slot i. Schlüssel wie MEALS in js/nutrition.js.' },
  templates: { value: {
    breakfast: [['protein', 'carb', 'fruit'], ['protein', 'carb', 'fat'], ['carb', 'fat', 'fruit']],
    lunch: [['protein', 'carb', 'veg', 'fat'], ['protein', 'carb', 'veg'], ['protein', 'carb', 'veg', 'veg']],
    dinner: [['protein', 'carb', 'veg', 'fat'], ['protein', 'carb', 'veg'], ['protein', 'veg', 'veg', 'fat']],
    snack: [['protein', 'fruit'], ['protein', 'fat'], ['fat', 'fruit'], ['carb', 'fruit']],
  }, reason: 'Einfache Bausteine je Mahlzeit (Primärrolle = roles[0] des Lebensmittels). Varianten werden der Reihe nach probiert.' },
  fatBandPct: { value: 0.15, reason: 'Fett innerhalb ±15 % des Tagesziels; eng genug für die Zielverteilung, weit genug für Portionsschritte.' },
  carbsBandPct: { value: 0.15, reason: 'Kohlenhydrate innerhalb ±15 % des Tagesziels (gleiche Begründung).' },
  maxAttempts: { value: 16, reason: 'Deterministische Versuche (Vorlagenvariante × Rotation), danach ausdrücklicher Fehlercode.' },
  maxSameFoodPerDay: { value: 1, reason: 'Abwechslung: ein Lebensmittel höchstens einmal je Tag (Ausnahme Öle, siehe fatOilPerDay).' },
  fatOilPerDay: { value: 2, reason: 'Öle/Butter dürfen in zwei Mahlzeiten vorkommen (Zubereitungsfett).' },
  weeklyRepeatSoftLimit: { value: 3, reason: 'Abwechslung in der Woche: Lebensmittel, die schon an ≥ 3 Tagen vorkamen, werden nachrangig gewählt (weich, nie Sperre).' },
  descentMaxIterations: { value: 600, reason: 'Obergrenze der Portionsanpassung (Schrittweise ±1/±3 Portionsschritte, steilster Abstieg).' },
  weights: { value: { kcal: 6, proteinShort: 40, protein: 0.5, fat: 1.5, carbs: 1.5, mealShare: 0.6 }, reason: 'Zielfunktion: Energie und Eiweiß-Unterschreitung stark, Verteilung auf Mahlzeiten schwach.' },
  maxAlternatives: { value: 5, reason: 'Höchstens 5 vorab geprüfte Alternativen je Mahlzeit (Kandidatenraum für KI/Nutzer).' },
  recipeMaxIngredientG: { value: 1000, reason: 'Plausibilität: mehr als 1 kg einer Zutat je Rezept gilt als Eingabefehler.' },
  recipeMinIngredientG: { value: 1, reason: 'Plausibilität: Mengen unter 1 g sind nicht sinnvoll planbar.' },
  claimTolerancePct: { value: 0.05, reason: 'Abweichung angegebener Rezeptwerte von der Neuberechnung über 5 % wird gemeldet (Angaben werden ohnehin ignoriert).' },
});

export const MEAL_CODES = Object.freeze({
  OK: 'OK', OK_DRAFT_TEST_ONLY: 'OK_DRAFT_TEST_ONLY',
  TARGETS_INVALID: 'TARGETS_INVALID', MEALS_PER_DAY_UNSUPPORTED: 'MEALS_PER_DAY_UNSUPPORTED', DISTRIBUTION_INVALID: 'DISTRIBUTION_INVALID', TOLERANCE_INVALID: 'TOLERANCE_INVALID',
  EXCLUSIONS_BLOCKED: 'EXCLUSIONS_BLOCKED', NO_RELEASED_FOODS: 'NO_RELEASED_FOODS', NO_FOODS_AFTER_EXCLUSIONS: 'NO_FOODS_AFTER_EXCLUSIONS',
  NO_CANDIDATES_FOR_SLOT: 'NO_CANDIDATES_FOR_SLOT', TARGETS_NOT_REACHABLE: 'TARGETS_NOT_REACHABLE', SAFETY_BLOCKED: 'SAFETY_BLOCKED',
  WEEK_PLAN_FAILED: 'WEEK_PLAN_FAILED', PLAN_INVALID: 'PLAN_INVALID', SLOT_INVALID: 'SLOT_INVALID', NO_ALTERNATIVES: 'NO_ALTERNATIVES', CANDIDATE_UNKNOWN: 'CANDIDATE_UNKNOWN',
});

/**
 * C-179: Deutsche Texte zu den Codes der Mahlzeitenplanung – zentral in der Engine, die Oberflächen (Essen-Tab, Coach) nutzen sie.
 * ENTWURF (sprachlich/fachlich ungeprüft). Erfolgs-Codes haben keinen Text.
 */
export const MEAL_TEXTS = Object.freeze({
  NO_RELEASED_FOODS: 'Es gibt noch keine fachlich freigegebenen Lebensmitteldaten. Deshalb erstellt AZM noch keine automatischen Mahlzeitenpläne.',
  NO_FOODS_AFTER_EXCLUSIONS: 'Nach deinen Ausschlüssen bleiben keine passenden Lebensmittel übrig.',
  NO_CANDIDATES_FOR_SLOT: 'Für mindestens eine Mahlzeit gibt es keine passenden Bausteine.',
  TARGETS_NOT_REACHABLE: 'Mit den verfügbaren Lebensmitteln lässt sich dieses Tagesziel nicht genau genug treffen. AZM erstellt dann lieber keinen ungenauen Plan.',
  WEEK_PLAN_FAILED: 'Mindestens ein Tag ließ sich nicht planen. AZM erstellt keinen unvollständigen Wochenplan.',
  SAFETY_BLOCKED: 'Die Sicherheitsprüfung sperrt automatische Mahlzeitenpläne.',
  EXCLUSIONS_BLOCKED: 'Deine Angaben zu Ernährungsform, Allergien oder Wünschen sind nicht eindeutig. Deshalb plant AZM nicht automatisch.',
  TARGETS_INVALID: 'Die Tagesziele sind für die Planung ungültig.',
  MEALS_PER_DAY_UNSUPPORTED: 'Diese Mahlzeitenzahl wird nicht unterstützt.',
  DISTRIBUTION_INVALID: 'Die Verteilung auf die Mahlzeiten ist ungültig.',
  TOLERANCE_INVALID: 'Die Toleranz der Tagesziele ist ungültig.',
  NO_ALTERNATIVES: 'Für diese Mahlzeit gibt es keine geprüfte Alternative, die das Tagesziel einhält.',
  PLAN_INVALID: 'Der Plan hat sich geändert. Bitte neu berechnen.',
  SLOT_INVALID: 'Diese Mahlzeit gibt es im Plan nicht.',
  CANDIDATE_UNKNOWN: 'Diese Alternative gibt es nicht mehr. Bitte neu laden.',
});
/** Was der Nutzer tun kann (Entwurf), wenn ein Tag nicht planbar ist – keine Fehlermeldung, sondern Wege. */
export const MEAL_HINTS = Object.freeze({
  TARGETS_NOT_REACHABLE: 'Das liegt meist an der kleinen Auswahl an Lebensmitteldaten oder an der Mahlzeitenzahl. Du kannst eine andere Mahlzeitenzahl wählen, Ausschlüsse prüfen oder deinen Plan wie bisher selbst zusammenstellen. Deine Tagesziele bleiben gültig.',
  NO_CANDIDATES_FOR_SLOT: 'Eine andere Mahlzeitenzahl oder weniger Ausschlüsse können helfen. Deine Tagesziele bleiben gültig.',
  NO_FOODS_AFTER_EXCLUSIONS: 'Prüfe deine Angaben im Ernährungsplan-Assistenten. Deine Tagesziele bleiben gültig.',
});
/** Text zu einem Code der Mahlzeitenplanung oder null. @param {string} code */
export const mealTextOf = (code) => /** @type {Record<string, string>} */ (MEAL_TEXTS)[String(code).split(':')[0]] || null;

const isNum = (/** @type {any} */ v) => typeof v === 'number' && Number.isFinite(v);
const isObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
const r1 = (/** @type {number} */ x) => Math.round(x * 10) / 10;
const byId = (/** @type {any} */ a, /** @type {any} */ b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const MACROS = /** @type {const} */ (['kcal', 'protein', 'fat', 'carbs', 'fiber']);

/** Anteil normalisieren: Werte > 1 gelten als Prozent (5 → 0,05). @param {number} v */
const frac = (v) => (v > 1 ? v / 100 : v);

/**
 * Zielvertrag prüfen und Toleranzen auslegen.
 * Vertrag wie knowledge.js/contracts.js der Zielengine: kcalPct in Prozent (5 → ±5 %), proteinMinPct = Mindestanteil des
 * Eiweißziels in Prozent (95 → ≥ 95 %). Werte ≤ 1 werden zusätzlich als Anteil gelesen (0,95). Mindestanteil unter 50 %
 * oder kcal-Toleranz über 50 % gelten als ungültig (fail closed).
 * @param {any} t
 */
export function normalizeTargets(t) {
  if (!isObj(t)) return { ok: false, code: MEAL_CODES.TARGETS_INVALID, field: null };
  if (t.dayType !== 'training' && t.dayType !== 'rest') return { ok: false, code: MEAL_CODES.TARGETS_INVALID, field: 'dayType' };
  for (const k of ['kcal', 'protein', 'fat', 'carbs']) if (!isNum(t[k]) || t[k] <= 0) return { ok: false, code: MEAL_CODES.TARGETS_INVALID, field: k };
  if (!isNum(t.fiber) || t.fiber < 0) return { ok: false, code: MEAL_CODES.TARGETS_INVALID, field: 'fiber' };
  const layout = /** @type {Record<string, string[]>} */ (H_DEV_MEALS.slotLayouts.value)[String(t.mealsPerDay)];
  if (!Number.isInteger(t.mealsPerDay) || !layout) return { ok: false, code: MEAL_CODES.MEALS_PER_DAY_UNSUPPORTED, field: 'mealsPerDay' };
  const d = t.distribution;
  if (!Array.isArray(d) || d.length !== t.mealsPerDay || d.some((x) => !isNum(x) || x <= 0) || Math.abs(d.reduce((a, b) => a + b, 0) - 1) > 0.001) return { ok: false, code: MEAL_CODES.DISTRIBUTION_INVALID, field: 'distribution' };
  const tol = t.tolerance;
  if (!isObj(tol) || !isNum(tol.kcalPct) || !isNum(tol.proteinMinPct) || tol.kcalPct <= 0 || tol.proteinMinPct <= 0) return { ok: false, code: MEAL_CODES.TOLERANCE_INVALID, field: 'tolerance' };
  const kcalPct = frac(tol.kcalPct);
  const pm = frac(tol.proteinMinPct);
  if (kcalPct > 0.5 || pm > 1 || pm < 0.5) return { ok: false, code: MEAL_CODES.TOLERANCE_INVALID, field: 'tolerance' };
  const proteinMinShare = pm;
  return { ok: true, code: 'OK', t, layout, kcalPct, proteinMin: t.protein * proteinMinShare, proteinMinShare };
}

/** @param {{food: any, grams: number}[]} items @returns {{kcal: number, protein: number, fat: number, carbs: number, fiber: number, fiberComplete: boolean}} */
function sumItems(items) {
  /** @type {Record<string, number>} */
  const s = { kcal: 0, protein: 0, fat: 0, carbs: 0, fiber: 0 };
  let fiberComplete = true;
  for (const it of items) {
    const p = it.food.per100g;
    for (const k of MACROS) {
      if (k === 'fiber' && !isNum(p.fiber)) { fiberComplete = false; continue; }
      s[k] += (p[k] * it.grams) / 100;
    }
  }
  return { kcal: s.kcal, protein: s.protein, fat: s.fat, carbs: s.carbs, fiber: s.fiber, fiberComplete };
}

/**
 * Tagesprüfung gegen Ziele (harte Kriterien: Energie, Eiweiß-Minimum, Fett-/KH-Band; Ballaststoffe nur berichtet).
 * @param {any} totals @param {any} nt normalizeTargets-Ergebnis
 */
export function checkDay(totals, nt) {
  const t = nt.t;
  const dev = (/** @type {number} */ v, /** @type {number} */ g) => (v - g) / g;
  const kcal = { value: r1(totals.kcal), target: t.kcal, deviationPct: r1(dev(totals.kcal, t.kcal) * 100), ok: Math.abs(totals.kcal - t.kcal) <= nt.kcalPct * t.kcal };
  const protein = { value: r1(totals.protein), target: t.protein, min: r1(nt.proteinMin), ok: totals.protein >= nt.proteinMin };
  const fat = { value: r1(totals.fat), target: t.fat, deviationPct: r1(dev(totals.fat, t.fat) * 100), ok: Math.abs(totals.fat - t.fat) <= H_DEV_MEALS.fatBandPct.value * t.fat };
  const carbs = { value: r1(totals.carbs), target: t.carbs, deviationPct: r1(dev(totals.carbs, t.carbs) * 100), ok: Math.abs(totals.carbs - t.carbs) <= H_DEV_MEALS.carbsBandPct.value * t.carbs };
  const fiber = { value: r1(totals.fiber), target: t.fiber, belowTarget: totals.fiber < t.fiber, complete: totals.fiberComplete !== false, reportedOnly: true };
  /** @type {string[]} */
  const failed = [];
  if (!kcal.ok) failed.push('KCAL_OUT_OF_TOLERANCE');
  if (!protein.ok) failed.push('PROTEIN_BELOW_MIN');
  if (!fat.ok) failed.push('FAT_OUT_OF_BAND');
  if (!carbs.ok) failed.push('CARBS_OUT_OF_BAND');
  /** @type {string[]} */
  const info = [];
  if (fiber.belowTarget) info.push('FIBER_BELOW_TARGET');
  if (!fiber.complete) info.push('FIBER_DATA_INCOMPLETE');
  return { ok: failed.length === 0, failed, info, kcal, protein, fat, carbs, fiber };
}

/** Zielfunktion (kleiner = besser). @param {any} s Tagessummen @param {any} nt @param {any[]} meals [{target, totals}] */
function objective(s, nt, meals) {
  const w = H_DEV_MEALS.weights.value; const t = nt.t;
  const sq = (/** @type {number} */ x) => x * x;
  let e = w.kcal * sq((s.kcal - t.kcal) / t.kcal)
    + w.proteinShort * sq(Math.max(0, nt.proteinMin - s.protein) / t.protein)
    + w.protein * sq((s.protein - t.protein) / t.protein)
    + w.fat * sq((s.fat - t.fat) / t.fat)
    + w.carbs * sq((s.carbs - t.carbs) / t.carbs);
  for (const m of meals) e += w.mealShare * sq((m.kcal - m.targetKcal) / t.kcal);
  return e;
}

/** Portionsgitter eines Lebensmittels. @param {any} food @param {number} g */
const clampGrid = (food, g) => { const p = food.portion; const n = Math.round((g - p.minG) / p.stepG); return Math.min(p.maxG, Math.max(p.minG, p.minG + n * p.stepG)); };

/** Tageszielfunktion für Positionen. @param {{food: any, grams: number, meal: number}[]} items @param {any} nt @param {number[]} mealTargetsKcal */
function dayError(items, nt, mealTargetsKcal) {
  const s = sumItems(items);
  const meals = mealTargetsKcal.map((tk, i) => ({ targetKcal: tk, kcal: items.reduce((a, x) => a + (x.meal === i ? (x.food.per100g.kcal * x.grams) / 100 : 0), 0) }));
  return objective(s, nt, meals);
}

/** Mahlzeitenzielfunktion (Ziele × Anteil der Mahlzeit). @param {{food: any, grams: number, meal: number}[]} items @param {any} nt @param {number} m */
function mealError(items, nt, m) {
  const share = nt.t.distribution[m]; const w = H_DEV_MEALS.weights.value; const t = nt.t;
  const s = sumItems(items.filter((x) => x.meal === m));
  const sq = (/** @type {number} */ x) => x * x;
  return w.kcal * sq((s.kcal - t.kcal * share) / (t.kcal * share)) + w.protein * 4 * sq((s.protein - t.protein * share) / (t.protein * share))
    + w.fat * sq((s.fat - t.fat * share) / (t.fat * share)) + w.carbs * sq((s.carbs - t.carbs * share) / (t.carbs * share));
}

/**
 * Steilster Abstieg über Portionsschritte (deterministisch: feste Reihenfolge, Gleichstand → erster Zug).
 * @param {{food: any, grams: number, meal: number}[]} items veränderliche Liste (wird angepasst)
 * @param {number[]} movable Indizes, die verändert werden dürfen @param {() => number} evalAll
 */
function descend(items, movable, evalAll) {
  let best = evalAll();
  for (let it = 0; it < H_DEV_MEALS.descentMaxIterations.value; it++) {
    let bestMove = null; let bestVal = best;
    for (const i of movable) {
      const f = items[i].food; const g0 = items[i].grams;
      for (const k of [-3, -1, 1, 3]) {
        const g = clampGrid(f, g0 + k * f.portion.stepG);
        if (g === g0) continue;
        items[i].grams = g;
        const v = evalAll();
        items[i].grams = g0;
        if (v < bestVal - 1e-12) { bestVal = v; bestMove = { i, g }; }
      }
    }
    if (!bestMove) break;
    items[bestMove.i].grams = bestMove.g; best = bestVal;
  }
  return best;
}

/** Deterministische Rotation. @param {any[]} arr @param {number} k */
const rotate = (arr, k) => (arr.length ? arr.map((_, i) => arr[(i + k) % arr.length]) : arr);

/**
 * Kandidaten einer Komponente (Primärrolle, Slot), ohne heute schon verwendete IDs; Vorlieben zuerst, dann wenig
 * genutzte (Woche), dann Rotation. @param {any[]} foods @param {string} role @param {string} slot @param {Set<string>} usedToday
 * @param {Record<string, number>} weekUse @param {string[]} preferred @param {number} seed @param {Record<string, number>} catUse
 */
function pool(foods, role, slot, usedToday, weekUse, preferred, seed, catUse) {
  const base = foods.filter((f) => f.roles[0] === role && f.slots.includes(slot)
    && (f.category === 'fat_oil' ? (catUse[f.id] || 0) < H_DEV_MEALS.fatOilPerDay.value : !usedToday.has(f.id)));
  const rot = rotate(base, base.length ? seed % base.length : 0);
  const soft = H_DEV_MEALS.weeklyRepeatSoftLimit.value;
  return rot.map((f, i) => ({ f, i })).sort((a, b) => {
    const pa = preferred.includes(a.f.id) ? 0 : 1; const pb = preferred.includes(b.f.id) ? 0 : 1;
    if (pa !== pb) return pa - pb;
    const wa = (weekUse[a.f.id] || 0) >= soft ? 1 : 0; const wb = (weekUse[b.f.id] || 0) >= soft ? 1 : 0;
    if (wa !== wb) return wa - wb;
    return a.i - b.i;
  }).map((x) => x.f);
}

/** FNV-1a (deterministische Revision, kein Sicherheitsmerkmal). @param {string} s */
function fnv(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); }

/** Ausgabeform einer Position. @param {{food: any, grams: number}} it */
function itemView(it) {
  const n = nutrientsFor(it.food, it.grams);
  return { foodId: it.food.id, name_de: it.food.name_de, grams: it.grams, kcal: r1(/** @type {number} */ (n.kcal)), protein: r1(/** @type {number} */ (n.protein)), fat: r1(/** @type {number} */ (n.fat)), carbs: r1(/** @type {number} */ (n.carbs)),
    fiber: n.fiber === null ? null : r1(n.fiber), valueKind: VALUE_KIND.ESTIMATED, source: it.food.provenance.source, sourceRecordId: it.food.provenance.sourceRecordId, simulated: isSimulated(it.food) };
}
/** @param {any} s */
const totalsView = (s) => ({ kcal: r1(s.kcal), protein: r1(s.protein), fat: r1(s.fat), carbs: r1(s.carbs), fiber: r1(s.fiber), fiberComplete: s.fiberComplete, valueKind: VALUE_KIND.ESTIMATED });

/**
 * Abneigungen/Vorlieben per ID auf gleichwertige Datensätze anderer Quellen ausdehnen (nur erweitern, nie entfernen).
 * @param {any} prefs @param {any[]} db
 */
function expandPrefs(prefs, db) {
  const list = Array.isArray(db) ? db : [];
  return { ...prefs,
    dislikedFoodIds: equivalentFoodIds(Array.isArray(prefs.dislikedFoodIds) ? prefs.dislikedFoodIds : [], list),
    preferredFoodIds: equivalentFoodIds(Array.isArray(prefs.preferredFoodIds) ? prefs.preferredFoodIds : [], list) };
}

/**
 * Gemeinsame Vorbereitung: Ziele, Lebensmittel (Freigabe/Testbetrieb), Ausschlüsse, Sicherheitsentscheidung.
 * @param {any} targets @param {any[]} db @param {any} prefs buildExclusions-Ergebnis @param {any} opts
 */
function prepare(targets, db, prefs, opts) {
  const acc = opts && opts.safetyAccess;
  if (isObj(acc) && acc.blocked === true) return { ok: false, code: MEAL_CODES.SAFETY_BLOCKED, reason: String(acc.code) };
  const nt = normalizeTargets(targets);
  if (!nt.ok) return { ok: false, code: nt.code, field: nt.field };
  if (!prefs || prefs.blockAutomatic !== false) return { ok: false, code: MEAL_CODES.EXCLUSIONS_BLOCKED, reason: prefs && prefs.code ? prefs.code : 'EXCLUSIONS_MISSING' };
  const u = usableFoods(db, { testMode: !!(opts && opts.testMode === true) });
  if (!u.ok) return { ok: false, code: MEAL_CODES.NO_RELEASED_FOODS, rejectedCount: u.rejected.length };
  const px = expandPrefs(prefs, db);
  const fl = filterFoods(dedupeOverlaps(u.foods), px);
  if (!fl.ok) return { ok: false, code: MEAL_CODES.NO_FOODS_AFTER_EXCLUSIONS };
  return { ok: true, nt, foods: fl.allowed.slice().sort(byId), usableCode: u.code, prefs: px };
}

/**
 * Tagesplan. opts: { testMode?, dayIndex?, weekUse?: Record<foodId, Tage>, safetyAccess? }
 * @param {any} targets @param {any[]} foods Lebensmitteldatenbank (roh; Freigabe wird hier geprüft) @param {any} prefs buildExclusions-Ergebnis
 * @param {any} [opts]
 */
export function planDay(targets, foods, prefs, opts = {}) {
  const pre = prepare(targets, foods, prefs, opts);
  if (!pre.ok) return Object.freeze({ ok: false, code: pre.code, detail: { ...pre, ok: undefined, code: undefined }, plan: null });
  const nt = /** @type {any} */ (pre.nt); const allowed = /** @type {any[]} */ (pre.foods);
  const dayIndex = Number.isInteger(opts.dayIndex) ? opts.dayIndex : 0;
  const weekUse = isObj(opts.weekUse) ? opts.weekUse : {};
  const preferred = /** @type {string[]} */ (/** @type {any} */ (pre.prefs).preferredFoodIds);
  const layout = /** @type {string[]} */ (nt.layout);
  const tmpl = /** @type {Record<string, string[][]>} */ (H_DEV_MEALS.templates.value);
  const mealTargetsKcal = nt.t.distribution.map((/** @type {number} */ d) => d * nt.t.kcal);
  let best = null; let noCandidates = 0;
  for (let attempt = 0; attempt < H_DEV_MEALS.maxAttempts.value; attempt++) {
    /** @type {{food: any, grams: number, meal: number, role: string}[]} */
    const items = [];
    const usedToday = new Set();
    /** @type {Record<string, number>} */
    const catUse = {};
    let feasible = true;
    for (let m = 0; m < layout.length && feasible; m++) {
      const slot = layout[m]; const variants = tmpl[slot];
      let placed = false;
      for (let v = 0; v < variants.length && !placed; v++) {
        const variant = variants[(v + attempt) % variants.length];
        /** @type {any[]} */
        const chosen = [];
        const localUsed = new Set(usedToday);
        /** @type {Record<string, number>} */
        const localCat = { ...catUse };
        let ok = true;
        variant.forEach((role, c) => {
          if (!ok) return;
          const seed = dayIndex * 5 + m * 3 + c + attempt * 7;
          const p = pool(allowed, role, slot, localUsed, weekUse, preferred, seed, localCat);
          if (!p.length) { ok = false; return; }
          const f = p[0];
          chosen.push({ food: f, grams: f.portion.minG, meal: m, role });
          localUsed.add(f.id); if (f.category === 'fat_oil') localCat[f.id] = (localCat[f.id] || 0) + 1;
        });
        if (ok) { placed = true; items.push(...chosen); for (const x of chosen) { usedToday.add(x.food.id); if (x.food.category === 'fat_oil') catUse[x.food.id] = (catUse[x.food.id] || 0) + 1; } }
      }
      if (!placed) feasible = false;
    }
    if (!feasible) { noCandidates++; continue; }
    // Erst je Mahlzeit, dann über den Tag anpassen.
    for (let m = 0; m < layout.length; m++) descend(items, items.map((x, i) => (x.meal === m ? i : -1)).filter((i) => i >= 0), () => mealError(items, nt, m));
    const err = descend(items, items.map((_, i) => i), () => dayError(items, nt, mealTargetsKcal));
    const check = checkDay(sumItems(items), nt);
    if (!best || err < best.err) best = { err, items: items.map((x) => ({ ...x })), check, attempt };
    if (check.ok) { best = { err, items, check, attempt }; break; }
  }
  if (!best) return Object.freeze({ ok: false, code: MEAL_CODES.NO_CANDIDATES_FOR_SLOT, detail: { attempts: noCandidates }, plan: null });
  if (!best.check.ok) {
    // Kein Teilplan: nur Diagnose der besten Näherung (keine Positionen).
    return Object.freeze({ ok: false, code: MEAL_CODES.TARGETS_NOT_REACHABLE, detail: { failed: best.check.failed, closest: { kcal: best.check.kcal, protein: best.check.protein, fat: best.check.fat, carbs: best.check.carbs } }, plan: null });
  }
  return Object.freeze({ ok: true, code: pre.usableCode === 'OK' ? MEAL_CODES.OK : MEAL_CODES.OK_DRAFT_TEST_ONLY, plan: buildPlanView(best.items, nt, layout, String(pre.usableCode), best.attempt) });
}

/** @param {any[]} items @param {any} nt @param {string[]} layout @param {string} usableCode @param {number} attempt */
function buildPlanView(items, nt, layout, usableCode, attempt) {
  const meals = layout.map((slot, m) => {
    const its = items.filter((x) => x.meal === m);
    return { slotIndex: m, slot, roles: its.map((x) => x.role), items: its.map(itemView), totals: totalsView(sumItems(its)), targetKcal: r1(nt.t.distribution[m] * nt.t.kcal), share: nt.t.distribution[m] };
  });
  const totals = sumItems(items);
  const checks = checkDay(totals, nt);
  const core = { dayType: nt.t.dayType, meals: meals.map((m) => ({ slot: m.slot, items: m.items.map((i) => [i.foodId, i.grams]) })), targets: [nt.t.kcal, nt.t.protein, nt.t.fat, nt.t.carbs, nt.t.fiber] };
  const sources = [...new Set([...items.map((x) => x.food.provenance.source), ...(Array.isArray(nt.t.sources) ? nt.t.sources : [])])].sort();
  return {
    engineVersion: MEALS_ENGINE_VERSION, revision: 'np-' + fnv(JSON.stringify(core)), dayType: nt.t.dayType, meals, totals: totalsView(totals), checks,
    targets: { kcal: nt.t.kcal, protein: nt.t.protein, fat: nt.t.fat, carbs: nt.t.carbs, fiber: nt.t.fiber, proteinMin: r1(nt.proteinMin), kcalTolerancePct: nt.kcalPct, valueKind: VALUE_KIND.ESTIMATED },
    valueKind: VALUE_KIND.ESTIMATED, estimated: true, sources, dataStatus: usableCode === 'OK' ? 'released' : 'draft_test_only', attempt,
    foodIds: [...new Set(items.map((x) => x.food.id))].sort(),
  };
}

/**
 * Wochenplan: Tage nacheinander, Abwechslung über Wochenzählung. Scheitert ein Tag, gibt es keinen (Teil-)Plan.
 * @param {any[]} dayTargetsList @param {any[]} foods @param {any} prefs @param {any} [opts]
 */
export function planWeek(dayTargetsList, foods, prefs, opts = {}) {
  if (!Array.isArray(dayTargetsList) || !dayTargetsList.length || dayTargetsList.length > 7) return Object.freeze({ ok: false, code: MEAL_CODES.TARGETS_INVALID, days: null, failures: [] });
  /** @type {Record<string, number>} */
  const weekUse = {};
  /** @type {any[]} */
  const days = [];
  /** @type {any[]} */
  const failures = [];
  dayTargetsList.forEach((t, dayIndex) => {
    const r = planDay(t, foods, prefs, { ...opts, dayIndex, weekUse: { ...weekUse } });
    if (!r.ok) { failures.push({ dayIndex, code: r.code }); return; }
    days.push(r.plan);
    for (const id of r.plan.foodIds) weekUse[id] = (weekUse[id] || 0) + 1;
  });
  if (failures.length) return Object.freeze({ ok: false, code: MEAL_CODES.WEEK_PLAN_FAILED, days: null, failures });
  const repeats = Object.entries(weekUse).filter(([, n]) => n > H_DEV_MEALS.weeklyRepeatSoftLimit.value).map(([id, n]) => ({ foodId: id, days: n })).sort((a, b) => (a.foodId < b.foodId ? -1 : 1));
  return Object.freeze({ ok: true, code: days.every((d) => d.dataStatus === 'released') ? MEAL_CODES.OK : MEAL_CODES.OK_DRAFT_TEST_ONLY, days, failures: [],
    variety: { distinctFoods: Object.keys(weekUse).length, repeatsOverSoftLimit: repeats }, revision: 'nw-' + fnv(days.map((d) => d.revision).join('|')), valueKind: VALUE_KIND.ESTIMATED });
}

/** Positionen eines Plans mit DB-Datensätzen. @param {any} plan @param {Map<string, any>} idx */
function planItems(plan, idx) {
  /** @type {{food: any, grams: number, meal: number, role: string}[]} */
  const items = [];
  for (const m of plan.meals) m.items.forEach((/** @type {any} */ it, /** @type {number} */ k) => { const f = idx.get(it.foodId); if (f) items.push({ food: f, grams: it.grams, meal: m.slotIndex, role: m.roles[k] }); });
  return items;
}

/**
 * Vorab geprüfte Alternativen für eine Mahlzeit (Kandidatenraum). Getauscht wird die erste Komponente (Hauptbaustein);
 * die Mengen der Mahlzeit werden neu angepasst, alle anderen Mahlzeiten bleiben unverändert. Jeder Kandidat erfüllt die
 * Tagesprüfung und die Ausschlüsse. @param {any} plan planDay(...).plan @param {number} slotIndex @param {any} targets
 * @param {any[]} foods @param {any} prefs @param {any} [opts]
 */
export function mealAlternatives(plan, slotIndex, targets, foods, prefs, opts = {}) {
  if (!isObj(plan) || !Array.isArray(plan.meals)) return { ok: false, code: MEAL_CODES.PLAN_INVALID, candidates: [] };
  const meal = plan.meals.find((/** @type {any} */ m) => m.slotIndex === slotIndex);
  if (!meal) return { ok: false, code: MEAL_CODES.SLOT_INVALID, candidates: [] };
  const pre = prepare(targets, foods, prefs, opts);
  if (!pre.ok) return { ok: false, code: pre.code, candidates: [] };
  const nt = /** @type {any} */ (pre.nt); const allowed = /** @type {any[]} */ (pre.foods);
  const idx = indexFoods(allowed);
  const base = planItems(plan, idx);
  const planCount = plan.meals.reduce((/** @type {number} */ a, /** @type {any} */ m) => a + m.items.length, 0);
  if (base.length !== planCount) return { ok: false, code: MEAL_CODES.PLAN_INVALID, candidates: [], reason: 'PLAN_FOOD_NOT_ALLOWED' };
  const mealTargetsKcal = nt.t.distribution.map((/** @type {number} */ d) => d * nt.t.kcal);
  const role = meal.roles[0];
  const usedElsewhere = new Set(base.filter((x) => x.meal !== slotIndex).map((x) => x.food.id));
  const usedInMeal = new Set(base.filter((x) => x.meal === slotIndex).map((x) => x.food.id));
  const pool0 = allowed.filter((f) => f.roles[0] === role && f.slots.includes(meal.slot) && !usedInMeal.has(f.id) && (f.category === 'fat_oil' || !usedElsewhere.has(f.id)));
  /** @type {any[]} */
  const candidates = [];
  for (const f of pool0) {
    if (candidates.length >= H_DEV_MEALS.maxAlternatives.value) break;
    const items = base.map((x) => ({ ...x }));
    const first = items.findIndex((x) => x.meal === slotIndex);
    items[first] = { food: f, grams: f.portion.minG, meal: slotIndex, role };
    const movable = items.map((x, i) => (x.meal === slotIndex ? i : -1)).filter((i) => i >= 0);
    descend(items, movable, () => dayError(items, nt, mealTargetsKcal));
    const check = checkDay(sumItems(items), nt);
    if (!check.ok) continue;
    if (items.some((x) => exclusionReasons(x.food, pre.prefs).length)) continue;
    const mi = items.filter((x) => x.meal === slotIndex);
    candidates.push({ candidateId: `alt.${slotIndex}.${f.id}`, slotIndex, slot: meal.slot, replaces: meal.items[0].foodId, foodIds: mi.map((x) => x.food.id),
      meal: { slotIndex, slot: meal.slot, roles: mi.map((x) => x.role), items: mi.map(itemView), totals: totalsView(sumItems(mi)), targetKcal: meal.targetKcal, share: meal.share },
      dayTotals: totalsView(sumItems(items)), checks: check, valueKind: VALUE_KIND.ESTIMATED });
  }
  return { ok: candidates.length > 0, code: candidates.length ? 'OK' : MEAL_CODES.NO_ALTERNATIVES, planRevision: plan.revision, slotIndex, candidates };
}

/**
 * Engine-Kandidat in den Plan übernehmen (Zahlen bleiben Engine-Werte), Tagesprüfung erneut ausführen.
 * @param {any} plan @param {any} alternatives mealAlternatives-Ergebnis @param {string} candidateId @param {any} targets
 */
export function applyMealAlternative(plan, alternatives, candidateId, targets) {
  if (!isObj(plan) || !alternatives || alternatives.planRevision !== plan.revision) return { ok: false, code: MEAL_CODES.PLAN_INVALID };
  const c = (alternatives.candidates || []).find((/** @type {any} */ x) => x.candidateId === candidateId);
  if (!c) return { ok: false, code: MEAL_CODES.CANDIDATE_UNKNOWN };
  const nt = normalizeTargets(targets);
  if (!nt.ok) return { ok: false, code: nt.code };
  const meals = plan.meals.map((/** @type {any} */ m) => (m.slotIndex === c.slotIndex ? c.meal : m));
  /** @type {Record<string, number>} */
  const s = { kcal: 0, protein: 0, fat: 0, carbs: 0, fiber: 0 };
  let fiberComplete = true;
  for (const m of meals) for (const it of m.items) { for (const k of ['kcal', 'protein', 'fat', 'carbs']) s[k] += it[k]; if (it.fiber === null) fiberComplete = false; else s.fiber += it.fiber; }
  const checks = checkDay({ ...s, fiberComplete }, nt);
  if (!checks.ok) return { ok: false, code: MEAL_CODES.TARGETS_NOT_REACHABLE, failed: checks.failed };
  const core = { dayType: plan.dayType, meals: meals.map((/** @type {any} */ m) => ({ slot: m.slot, items: m.items.map((/** @type {any} */ i) => [i.foodId, i.grams]) })), targets: [nt.t.kcal, nt.t.protein, nt.t.fat, nt.t.carbs, nt.t.fiber] };
  return { ok: true, code: 'APPLIED', plan: { ...plan, meals, totals: totalsView({ ...s, fiberComplete }), checks, revision: 'np-' + fnv(JSON.stringify(core)),
    foodIds: [...new Set(meals.flatMap((/** @type {any} */ m) => m.items.map((/** @type {any} */ i) => i.foodId)))].sort() } };
}

/**
 * Rezept prüfen. Nährwerte werden ausschließlich aus der Lebensmitteldatenbank neu berechnet; angegebene Zahlen
 * (recipe.claimed) werden nie übernommen, Abweichungen nur gemeldet.
 * recipe: { ingredients: [{ foodId, grams }], servings?: number, claimed?: {kcal, protein, fat, carbs}, slot? }
 * opts: { testMode?, targets?: { kcal, protein, fat?, carbs?, tolerance? } (je Portion), safetyAccess? }
 * @param {any} recipe @param {any[]} foods @param {any} prefs @param {any} [opts]
 */
export function validateRecipe(recipe, foods, prefs, opts = {}) {
  /** @type {{code: string, foodId?: string, detail?: any}[]} */
  const errors = [];
  /** @type {{code: string, detail?: any}[]} */
  const warnings = [];
  const fail = (/** @type {string} */ code, /** @type {any} */ extra = {}) => Object.freeze({ ok: false, code, errors: [{ code }], warnings: [], totals: null, perServing: null, ...extra });
  const acc = opts.safetyAccess;
  if (isObj(acc) && acc.blocked === true) return fail(MEAL_CODES.SAFETY_BLOCKED);
  if (!isObj(recipe) || !Array.isArray(recipe.ingredients) || !recipe.ingredients.length) return fail('RECIPE_INVALID');
  if (!prefs || prefs.blockAutomatic !== false) return fail(MEAL_CODES.EXCLUSIONS_BLOCKED);
  const servings = recipe.servings === undefined ? 1 : recipe.servings;
  if (!Number.isInteger(servings) || servings < 1 || servings > 12) return fail('SERVINGS_INVALID');
  const testMode = opts.testMode === true;
  const px = expandPrefs(prefs, foods);
  const u = usableFoods(foods, { testMode });
  const usable = indexFoods(u.foods);
  const all = indexFoods(Array.isArray(foods) ? foods : []);
  if (recipe.slot !== undefined && !MEAL_SLOTS.includes(recipe.slot)) errors.push({ code: MEAL_CODES.SLOT_INVALID });
  /** @type {{food: any, grams: number}[]} */
  const items = [];
  const seen = new Set();
  recipe.ingredients.forEach((/** @type {any} */ ing) => {
    const id = isObj(ing) && typeof ing.foodId === 'string' ? ing.foodId : null;
    if (!id) { errors.push({ code: 'INGREDIENT_INVALID' }); return; }
    if (seen.has(id)) errors.push({ code: 'INGREDIENT_DUPLICATE', foodId: id }); seen.add(id);
    const known = all.get(id);
    if (!known) { errors.push({ code: 'INGREDIENT_UNKNOWN', foodId: id }); return; }
    if (!usable.has(id)) { errors.push({ code: isSimulated(known) && !testMode ? 'SIMULATED_FOOD_OUTSIDE_TEST_MODE' : 'INGREDIENT_NOT_RELEASED', foodId: id }); return; }
    const g = ing.grams;
    if (!isNum(g) || g < H_DEV_MEALS.recipeMinIngredientG.value || g > H_DEV_MEALS.recipeMaxIngredientG.value) { errors.push({ code: 'AMOUNT_IMPLAUSIBLE', foodId: id }); return; }
    if (g / servings > known.portion.maxG * 2) warnings.push({ code: 'AMOUNT_ABOVE_PORTION_RANGE', detail: id });
    const reasons = exclusionReasons(known, px);
    if (reasons.length) { errors.push({ code: 'INGREDIENT_EXCLUDED', foodId: id, detail: reasons }); return; }
    items.push({ food: known, grams: g });
  });
  /** @type {any} */
  let totals = null;
  /** @type {any} */
  let perServing = null;
  if (items.length === recipe.ingredients.length && !errors.length) {
    const s = sumItems(items);
    totals = totalsView(s);
    perServing = totalsView({ kcal: s.kcal / servings, protein: s.protein / servings, fat: s.fat / servings, carbs: s.carbs / servings, fiber: s.fiber / servings, fiberComplete: s.fiberComplete });
    if (isObj(recipe.claimed)) {
      /** @type {Record<string, number>} */
      const sv = { kcal: s.kcal, protein: s.protein, fat: s.fat, carbs: s.carbs };
      const diff = Object.keys(sv).filter((k) => isNum(recipe.claimed[k]) && Math.abs(recipe.claimed[k] - sv[k]) > H_DEV_MEALS.claimTolerancePct.value * Math.max(sv[k], 1));
      if (diff.length) warnings.push({ code: 'CLAIMED_VALUES_IGNORED', detail: diff });
    }
    const tg = opts.targets;
    if (isObj(tg)) {
      const kp = isObj(tg.tolerance) && isNum(tg.tolerance.kcalPct) ? Math.min(0.5, frac(tg.tolerance.kcalPct)) : 0.05;
      const pm = isObj(tg.tolerance) && isNum(tg.tolerance.proteinMinPct) ? Math.max(0.5, frac(tg.tolerance.proteinMinPct)) : 0.95;
      const ps = perServing;
      if (isNum(tg.kcal) && Math.abs(ps.kcal - tg.kcal) > kp * tg.kcal) errors.push({ code: 'TARGET_KCAL_OUT_OF_TOLERANCE', detail: { value: ps.kcal, target: tg.kcal } });
      if (isNum(tg.protein) && ps.protein < tg.protein * pm) errors.push({ code: 'TARGET_PROTEIN_BELOW_MIN', detail: { value: ps.protein, target: tg.protein } });
      if (isNum(tg.fat) && Math.abs(ps.fat - tg.fat) > H_DEV_MEALS.fatBandPct.value * tg.fat) errors.push({ code: 'TARGET_FAT_OUT_OF_BAND' });
      if (isNum(tg.carbs) && Math.abs(ps.carbs - tg.carbs) > H_DEV_MEALS.carbsBandPct.value * tg.carbs) errors.push({ code: 'TARGET_CARBS_OUT_OF_BAND' });
    }
    if (!s.fiberComplete) warnings.push({ code: 'FIBER_DATA_INCOMPLETE' });
  }
  const ok = errors.length === 0;
  return Object.freeze({ ok, code: ok ? (u.code === 'OK' ? 'OK' : MEAL_CODES.OK_DRAFT_TEST_ONLY) : errors[0].code, errors, warnings, totals, perServing, servings, valueKind: VALUE_KIND.ESTIMATED, recomputed: true });
}

/**
 * Vom Nutzer protokollierte Tageswerte (Einträge aus N().log, js/nutrition.js) – „documented“, nicht geschätzt.
 * Einträge aus Foto/Text-Analyse bleiben Nutzereinträge, werden aber als aiEstimatedSources markiert.
 * @param {any[]} entries
 */
export function loggedTotals(entries) {
  /** @type {Record<string, number>} */
  const s = { kcal: 0, protein: 0, fat: 0, carbs: 0 };
  let ai = 0;
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!isObj(e) || e.deleted) continue;
    const f = isNum(e.factor) ? e.factor : 1;
    if (e.source === 'photo' || e.source === 'text') ai++;
    for (const it of Array.isArray(e.items) ? e.items : []) for (const k of Object.keys(s)) if (isNum(it[k])) s[k] += it[k] * f;
  }
  return { kcal: r1(s.kcal), protein: r1(s.protein), fat: r1(s.fat), carbs: r1(s.carbs), valueKind: VALUE_KIND.DOCUMENTED, aiEstimatedSources: ai };
}

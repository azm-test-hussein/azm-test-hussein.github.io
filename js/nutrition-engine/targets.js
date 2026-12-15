// AZM 2.0 N1 – Ziel-Engine: Sicherheits-/Zielprüfung, Energieziel je Tag, Makros, Ballaststoffe, Mikronährstoff-Referenzen.
// Deterministisch und rein. Ergebnis ist eine SCHÄTZUNG (estimated: true), keine medizinische Empfehlung,
// keine therapeutische Diät und nie eine Supplementdosierung.
import { validateNutritionProfile, validateNutritionSafety, checkTargets, bmiOf, roundTo10, SAFETY_FLAGS, NUTRITION_GOALS as RULE_GOALS } from '../nutrition-rules.js';
import { evaluateNutritionAccess } from '../nutrition-safety.js';
import { N_CODES, N_TEXTS, NUTRITION_ENGINE_VERSION, NUTRITION_ENGINE_RELEASED, MEDICAL_REVIEW, NUTRITION_TARGET_CONTRACT_VERSION } from './contracts.js';
import { param, sourcesOf, microTargets } from './knowledge.js';
import { estimateEnergy } from './energy.js';
import { readinessToNutrition, goalCompatibility } from './bridge.js';

const num = (/** @type {any} */ v) => typeof v === 'number' && Number.isFinite(v);
/** @param {string} code @param {any} [extra] */
const fail = (code, extra = {}) => ({ ok: false, code, text: /** @type {Record<string, string>} */ (N_TEXTS)[code] || null, estimated: true, released: NUTRITION_ENGINE_RELEASED, ...extra });

/**
 * Sicherheits- und Zielprüfung (bindend, vor jeder Berechnung).
 * safety = { flags: {pregnant, breastfeeding, bariatric, eatingDisorder, medical, confirmed}, access: Eingabe für evaluateNutritionAccess }
 * @param {any} profile @param {any} safety @param {'targets'|'meal_plan'} [purpose]
 */
export function gateNutrition(profile, safety, purpose = 'targets') {
  if (purpose !== 'targets' && purpose !== 'meal_plan') return fail(N_CODES.INVALID_INPUT, { reasons: [{ field: 'purpose', code: 'invalid' }] });
  const s = safety && typeof safety === 'object' ? safety : {};
  const sIssues = validateNutritionSafety(s.flags);
  if (sIssues.length) return fail(N_CODES.MISSING_SAFETY_INFO, { reasons: sIssues.map((i) => ({ field: i.field, code: i.code })) });
  const special = SAFETY_FLAGS.filter((k) => s.flags[k] === true && k !== 'bariatric');
  if (!special.length && s.flags.bariatric === true) return fail(N_CODES.BARIATRIC_MODE, { reasons: [{ field: 'safety.bariatric', code: 'bariatric_mode' }] });
  if (special.length) return fail(N_CODES.NOT_SUPPORTED, { reasons: special.map((k) => ({ field: `safety.${k}`, code: 'special_case' })) });
  if (!s.access || typeof s.access !== 'object') return fail(N_CODES.MISSING_SAFETY_INFO, { reasons: [{ field: 'safety.access', code: 'missing' }] });
  const access = evaluateNutritionAccess({ ...s.access, purpose });
  // Nur „none“ (nicht gesperrt, Prüfung aktiv) erlaubt automatische Ziele. „off“ ist keine Entwarnung.
  if (access.category !== 'none') return fail(N_CODES.SAFETY_BLOCKED, { safetyCode: access.code, safetyCategory: access.category, reasons: access.reasons.map((r) => ({ field: r.field, code: r.code })), display: access.display });
  if (profile && typeof profile === 'object' && Number.isInteger(profile.age) && profile.age >= 1 && profile.age < param('adultAge')) return fail(N_CODES.MINOR, { reasons: [{ field: 'age', code: 'minor' }] });
  const vIssues = validateNutritionProfile(profile && typeof profile === 'object' ? { activity: 'sitting', sessions: 0, ...profile } : profile)
    .filter((i) => i.field !== 'activity' && i.field !== 'sessions');
  if (vIssues.length) return fail(N_CODES.INVALID_INPUT, { reasons: vIssues.map((i) => ({ field: i.field, code: i.code, message: i.message })) });
  if (!RULE_GOALS.includes(profile.goal)) return fail(N_CODES.INVALID_INPUT, { reasons: [{ field: 'goal', code: 'invalid' }] });
  const bmi = bmiOf(profile);
  const rules = [];
  if (bmi < param('bmiUnder') && profile.goal !== 'keep') rules.push({ field: 'goal', code: 'bmi_under' });
  if (profile.goal === 'lose' && bmi >= param('bmiUnder') && bmi < param('bmiLossMin')) rules.push({ field: 'goal', code: 'bmi_no_loss' });
  if (profile.goal === 'lose' && profile.age >= param('noLossFromAge')) rules.push({ field: 'goal', code: 'age_no_loss' });
  if (rules.length) return fail(N_CODES.GOAL_NOT_ALLOWED, { reasons: rules, alternatives: ['keep'] });
  return { ok: true, code: 'GATE_PASSED', bmi, safetyCode: access.code };
}

/** Gleichmäßige Verteilung, Summe exakt 1. @param {number} n */
export function equalDistribution(n) {
  const share = Math.round((1 / n) * 1e6) / 1e6;
  const out = Array.from({ length: n }, () => share);
  out[n - 1] = Math.round((1 - share * (n - 1)) * 1e6) / 1e6;
  // Gleitkomma: letzte Stelle so setzen, dass die Summe exakt 1 ergibt.
  const sum = out.reduce((a, b) => a + b, 0);
  out[n - 1] += 1 - sum;
  return out;
}

/** Energieziel-Delta zum geschätzten Bedarf (vor Anpassung). @param {string} goal @param {number} tee */
export function goalDelta(goal, tee) {
  if (goal === 'lose') return { delta: -Math.min(param('lossShare') * tee, param('lossMax')), paramIds: ['lossShare', 'lossMax'] };
  if (goal === 'gain') return { delta: Math.min(param('gainShare') * tee, param('gainMaxSurplus')), paramIds: ['gainShare', 'gainMaxSurplus'] };
  return { delta: 0, paramIds: [] };
}

/**
 * Grenzen für eine bestätigte Anpassung (Trend) prüfen. Bindend: minKcal, maximales Defizit, maximaler Überschuss.
 * @param {string} goal @param {number} tee @param {number} kcal
 */
export function withinAdjustmentBounds(goal, tee, kcal) {
  if (!(kcal > param('minKcal'))) return false;
  if (goal === 'lose') return kcal >= tee - param('lossMax') && kcal <= tee;
  if (goal === 'gain') return kcal <= tee * (1 + param('gainShareMax')) && kcal >= tee;
  return Math.abs(kcal - tee) <= param('trendKeepMaxPct') * tee;
}

/** Zielraten je Ernährungsziel (% Körpergewicht/Woche; negativ = Abnahme). @param {string} goal */
export function goalRate(goal) {
  if (goal === 'lose') { const [a, b] = param('rateLoss'); return { min: -b, max: -a, source: 'HELMS_2014', paramId: 'rateLoss' }; }
  if (goal === 'gain') { const [a, b] = param('rateGain'); return { min: a, max: b, source: 'IRAKI_2019', paramId: 'rateGain' }; }
  const [a, b] = param('rateKeep'); return { min: a, max: b, source: null, paramId: 'rateKeep' };
}

/**
 * Vollständige Zielplanung für eine Woche.
 * input = { profile: {sex, age, height, weight, goal}, safety: {flags, access}, purpose?, energy: {mode, pal|basePal},
 *   training?: trainingWeekSummary, readiness?: assessReadiness-Ergebnis, trainingGoal?, mealsPerDay?,
 *   adjustment?: { deltaKcal, confirmed: true } (bestätigter Trend-Vorschlag) }
 * @param {any} input
 */
export function planTargets(input) {
  const i = input && typeof input === 'object' ? input : {};
  const gate = gateNutrition(i.profile, i.safety, i.purpose || 'targets');
  if (!gate.ok || !('bmi' in gate)) return gate;
  const p = i.profile;
  const readiness = readinessToNutrition(i.readiness);
  if (readiness.blockAutomation) return fail(N_CODES.SAFETY_BLOCKED, { readiness });
  const meals = i.mealsPerDay === undefined ? param('mealsDefault') : i.mealsPerDay;
  const [mMin, mMax] = param('mealsRange');
  if (!Number.isInteger(meals) || meals < mMin || meals > mMax) return fail(N_CODES.INVALID_INPUT, { reasons: [{ field: 'mealsPerDay', code: 'out_of_range' }] });

  const energy = estimateEnergy(p, i.energy, i.training, { treatTrainingAsRest: readiness.treatTrainingAsRest });
  if (!energy.ok || !energy.days) return fail(String(energy.code), { fields: energy.fields });
  /** @type {string[]} */ const codes = [...(energy.codes || [])];
  /** @type {string[]} */ const paramIds = [...(energy.paramIds || [])];
  if (readiness.conservative) codes.push(N_CODES.READINESS_CONSERVATIVE);
  const tee = /** @type {number} */ (energy.avgTee);
  const g = goalDelta(p.goal, tee);
  paramIds.push(...g.paramIds, 'minKcal');
  let delta = g.delta;
  if (i.adjustment !== undefined && i.adjustment !== null) {
    const a = i.adjustment;
    if (!a || a.confirmed !== true || !num(a.deltaKcal) || !withinAdjustmentBounds(p.goal, tee, tee + delta + a.deltaKcal)) return fail(N_CODES.ADJUSTMENT_REJECTED);
    delta += a.deltaKcal; codes.push(N_CODES.ADJUSTMENT_APPLIED);
  }
  const accounting = /** @type {{mode: string, trainingEnergyAdded: boolean, palIncludesTraining: boolean}} */ (energy.accounting);

  // Tagesenergie. PAL-Modus: gleiche Basis, optional Verschiebung Trainings-/Ruhetag (Wochensumme konstant).
  // Basis-Modus: Tagesbedarf inkl. Einheiten + konstantes Ziel-Delta (keine zusätzliche Verschiebung).
  const baseKcal = roundTo10(tee + delta);
  const t = energy.days.filter((d) => d.dayType === 'training').length;
  const r = 7 - t;
  /** @type {number[]} */ let kcalDays;
  let shift = 0;
  if (accounting.mode === 'PAL_INCLUDES_TRAINING') {
    kcalDays = energy.days.map(() => baseKcal);
    if (t > 0 && r > 0 && !readiness.conservative) {
      shift = roundTo10(param('dayShiftPct') * baseKcal);
      const restDelta = Math.round((shift * t) / r);
      kcalDays = energy.days.map((d) => (d.dayType === 'training' ? baseKcal + shift : baseKcal - restDelta));
      paramIds.push('dayShiftPct');
    }
  } else {
    kcalDays = energy.days.map((d) => Math.round(d.tee + delta));
  }
  if (kcalDays.some((k) => !num(k) || k <= param('minKcal')) || !(baseKcal > param('minKcal'))) {
    if (shift && !(baseKcal <= param('minKcal'))) { kcalDays = energy.days.map(() => baseKcal); shift = 0; codes.push(N_CODES.DAY_SHIFT_SKIPPED); }
    else return fail(N_CODES.TARGET_TOO_LOW, { estimate: { bmr: Math.round(energy.bmr), tee: Math.round(tee), target: baseKcal }, alternatives: p.goal === 'keep' ? [] : ['keep'] });
  }

  // Makros (konstant Eiweiß/Fett; Kohlenhydrate = Rest je Tag).
  const bmi = gate.bmi;
  let refWeight = p.weight;
  if (bmi >= param('proteinRefFromBmi')) { const m = p.height / 100; refWeight = param('proteinRefBmi') * m * m; codes.push(N_CODES.PROTEIN_REFERENCE_WEIGHT); paramIds.push('proteinRefBmi', 'proteinRefFromBmi'); }
  const point = /** @type {Record<string, number>} */ (param('proteinPoint'))[p.goal];
  const floorPerKg = p.age >= 65 ? param('proteinFloor').from65 : param('proteinFloor').adult;
  const range = /** @type {Record<string, number[]>} */ (param('proteinRange'))[p.goal];
  const protein = Math.round(Math.max(point, floorPerKg) * refWeight);
  paramIds.push('proteinRange', 'proteinPoint', 'proteinFloor');
  const avgKcal = kcalDays.reduce((a, b) => a + b, 0) / 7;
  const minDay = Math.min(...kcalDays); const maxDay = Math.max(...kcalDays);
  let fat = Math.round(Math.max((param('fatShare') * avgKcal) / 9, param('fatMinPerKg') * p.weight));
  paramIds.push('fatShare', 'fatMinPerKg', 'fatShareMin', 'fatShareMax', 'energyPerGram');
  const fatMaxG = Math.floor((param('fatShareMax') * minDay) / 9);
  const fatMinG = Math.ceil((param('fatShareMin') * maxDay) / 9);
  if (fat > fatMaxG) { fat = fatMaxG; codes.push(N_CODES.FAT_SHARE_ADJUSTED); }
  if (fat < fatMinG) { fat = Math.min(fatMinG, fatMaxG); codes.push(N_CODES.FAT_SHARE_ADJUSTED); }
  const E = param('energyPerGram');
  const fiber = param('fiberMin'); paramIds.push('fiberMin');
  const tol = param('tolerance'); paramIds.push('tolerance', 'mealsRange', 'mealsDefault');
  const dist = equalDistribution(meals);
  const sources = sourcesOf(paramIds);
  const days = [];
  for (let d = 0; d < 7; d++) {
    const kcal = kcalDays[d];
    const carbEnergy = kcal - E.protein * protein - E.fat * fat;
    if (carbEnergy < 0) return fail(N_CODES.MACROS_INCONSISTENT, { estimate: { kcal, protein, fat } });
    const carbs = Math.round(carbEnergy / E.carbs);
    const chk = checkTargets({ kcal, protein, carbs, fat }, 'calc');
    if (!chk.ok) return fail(N_CODES.MACROS_INCONSISTENT, { issues: chk.issues });
    days.push(Object.freeze({ dayType: energy.days[d].dayType, kcal, protein, fat, carbs, fiber, mealsPerDay: meals, distribution: Object.freeze(dist.slice()),
      tolerance: Object.freeze({ kcalPct: tol.kcalPct, proteinMinPct: tol.proteinMinPct }), sources: Object.freeze(sources.slice()), estimated: /** @type {true} */ (true) }));
  }
  // Hinweise (ändern nichts).
  if (protein / meals / p.weight < param('proteinPerMealMin')) { codes.push(N_CODES.PROTEIN_PER_MEAL_LOW); paramIds.push('proteinPerMealMin'); }
  if (days.some((d) => d.dayType === 'training' && d.carbs / p.weight < param('carbsSportOrientation').light[0])) { codes.push(N_CODES.CARBS_BELOW_SPORT_ORIENTATION); paramIds.push('carbsSportOrientation'); }
  if (shift) codes.push(N_CODES.DAY_SHIFT_APPLIED); else if (!codes.includes(N_CODES.DAY_SHIFT_SKIPPED)) codes.push(N_CODES.DAY_SHIFT_SKIPPED);
  let goalCheck = null;
  if (typeof i.trainingGoal === 'string') { goalCheck = goalCompatibility(i.trainingGoal, p.goal); if (goalCheck.compatible === false) codes.push(N_CODES.GOAL_MISMATCH_TRAINING); }
  codes.push(N_CODES.OK_ESTIMATED);
  const weekly = days.reduce((a, x) => a + x.kcal, 0);
  const expected = accounting.mode === 'PAL_INCLUDES_TRAINING' ? 7 * baseKcal : Math.round(/** @type {number} */ (energy.weeklyTee) + 7 * delta);
  const allSources = sourcesOf(paramIds);
  return {
    ok: true, code: N_CODES.OK_ESTIMATED, estimated: true, engineVersion: NUTRITION_ENGINE_VERSION, contractVersion: NUTRITION_TARGET_CONTRACT_VERSION,
    released: NUTRITION_ENGINE_RELEASED, medicalReview: MEDICAL_REVIEW.medicalReview, supplementDosing: false, therapeuticDiet: false,
    accounting, readiness,
    energy: { bmr: Math.round(energy.bmr), pal: energy.pal, avgTee: Math.round(tee), weeklyTee: Math.round(/** @type {number} */ (energy.weeklyTee)), goalDeltaKcal: Math.round(delta), shiftKcal: shift },
    protein: { gPerKg: Math.max(point, floorPerKg), range, referenceWeight: Math.round(refWeight * 10) / 10, floorPerKg },
    goalRate: goalRate(p.goal),
    days: Object.freeze(days),
    weekly: { kcal: weekly, expected, deviation: weekly - expected },
    micros: microTargets(p.sex, { kcal: Math.round(avgKcal) }),
    goalCheck,
    codes: [...new Set(codes)],
    explanations: [...new Set(codes)].map((c) => ({ code: c, text: /** @type {Record<string, string>} */ (N_TEXTS)[c] || null })).filter((x) => x.text),
    paramIds: [...new Set(paramIds)].sort(), sources: allSources,
  };
}

/**
 * Vertrag für den Mahlzeitenplaner: 7 Tagesziele (Index = Wochentag 0–6 der Trainingsengine) oder [] bei Sperre/Fehler.
 * Details und Begründung liefert planTargets(input).
 * @param {any} input
 * @returns {ReadonlyArray<{dayType: 'training'|'rest', kcal: number, protein: number, fat: number, carbs: number, fiber: number, mealsPerDay: number, distribution: number[], tolerance: {kcalPct: number, proteinMinPct: number}, sources: string[], estimated: true}>}
 */
export function dayTargets(input) {
  const r = planTargets(input);
  return r.ok && 'days' in r ? /** @type {any} */ (r.days) : Object.freeze([]);
}

// AZM 2.0 N2 – Gemeinsamer Wochenplan: Trainingswoche (Trainingsengine) + Tagesziele (Ernährungsengine) aus DERSELBEN
// Trainingszusammenfassung (bridge.trainingWeekSummary) + optional Mahlzeitenwoche (meals.planWeek). Rein, deterministisch.
// Energie-Abrechnungsmodus wird genau einmal gewählt und unverändert durchgereicht (keine Doppelzählung):
//  * PAL_INCLUDES_TRAINING  – Training steckt im PAL, Einheiten werden NICHT zusätzlich addiert.
//  * BASE_PAL_PLUS_TRAINING – Trainingsenergie ausschließlich aus dem Trainingsplan (geplante Einheiten), nie aus anderer Quelle.
// Der Coach berechnet weder Ziele noch Lasten selbst; maßgeblich sind die Ergebnisse der Engines.
import { buildWeekPlan } from '../training-engine/planner.js';
import { trainingWeekSummary, trainingSummaryFromWeekdays, dayTypeOf } from '../nutrition-engine/bridge.js';
import { resolveAccounting } from '../nutrition-engine/energy.js';
import { planTargets } from '../nutrition-engine/targets.js';
import { planWeek } from '../nutrition-engine/meals.js';
import { resolveGoal } from './goals.js';

export const WEEK_CODES = Object.freeze({
  OK: 'WEEK_OK',
  GOAL_INVALID: 'GOAL_INVALID',
  ACCOUNTING_INVALID: 'ACCOUNTING_INVALID',
  TRAINING_GOAL_DIFFERS: 'TRAINING_GOAL_DIFFERS',
  NO_TRAINING_PLAN: 'NO_TRAINING_PLAN',
});

const isObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Gespeicherter Plan (buildWeekPlan-Ergebnis, Cardio ggf. unter plan.cardio) → Eingabe für trainingWeekSummary.
 * Gleiche Form wie buildConcurrentWeekPlan (strength + cardioBlocks + slots). @param {any} plan
 */
export function summarySource(plan) {
  if (!isObj(plan)) return null;
  const c = isObj(plan.cardio) && Array.isArray(plan.cardio.blocks) ? plan.cardio : null;
  return c ? { ok: plan.ok, strength: plan, cardioBlocks: c.blocks, slots: Array.isArray(c.slots) ? c.slots : [] } : plan;
}

/**
 * Eigener Wochenplan (Plan-Editor, kein Engine-Plan) → planähnliche Form (nur Wochentage und Namen). Übungen/Lasten
 * entscheidet weiterhin der eigene Plan. days = [{ weekday, name }]
 * @param {any} days
 */
export function customPlanSource(days) {
  const list = (Array.isArray(days) ? days : []).filter((d) => isObj(d) && Number.isInteger(d.weekday) && d.weekday >= 0 && d.weekday <= 6);
  if (!list.length) return null;
  const sessions = list.map((d, index) => ({ index, weekday: d.weekday, type: 'custom', name: String(d.name || 'Training'), exercises: [], timeline: null }));
  return Object.freeze({ ok: true, code: 'CUSTOM_PLAN', source: 'custom', sessions });
}

/**
 * Energieeingabe prüfen: genau EIN Modus (Engine-Prüfung resolveAccounting) und nur die zum Modus gehörigen Felder.
 * @param {any} energy
 */
export function singleAccounting(energy) {
  const acc = /** @type {any} */ (resolveAccounting(energy));
  if (!acc.ok) return Object.freeze({ ok: false, code: acc.code, fields: acc.fields || [] });
  const clean = acc.mode === 'BASE_PAL_PLUS_TRAINING' ? { mode: acc.mode, basePal: acc.pal } : { mode: acc.mode, pal: acc.pal };
  return Object.freeze({ ok: true, code: 'ACCOUNTING_OK', mode: acc.mode, energy: Object.freeze(clean),
    trainingEnergySource: acc.mode === 'BASE_PAL_PLUS_TRAINING' ? 'training_plan' : 'pal_included' });
}

/**
 * Gemeinsame Woche bilden.
 * input = { coachGoal, goalOverride?, training: { plan?, request?, db? }, energy: {mode, pal|basePal},
 *   nutrition: { profile: {sex, age, height, weight}, safety, mealsPerDay?, readiness?, adjustment?, trainingGoal? },
 *   meals?: { foods, prefs, opts? }, mealPlan?: gespeicherter Ernährungsplan (state.mealPlan) }
 * @param {any} input
 */
export function buildJointWeek(input) {
  const i = isObj(input) ? input : {};
  const goal = resolveGoal(i.coachGoal, i.goalOverride || {});
  if (!goal.ok) return Object.freeze({ ok: false, code: WEEK_CODES.GOAL_INVALID, goal, training: null, nutrition: null, days: null });
  const acc = singleAccounting(i.energy);
  if (!acc.ok) return Object.freeze({ ok: false, code: WEEK_CODES.ACCOUNTING_INVALID, accountingCode: acc.code, goal, training: null, nutrition: null, days: null });

  // Training: gespeicherter Plan (bevorzugt) oder neu aus der Anfrage (Trainingsengine entscheidet).
  const t = isObj(i.training) ? i.training : {};
  /** @type {any} */ let plan = null; let planSource = 'none';
  if (isObj(t.plan) && t.plan.ok === true) { plan = t.plan; planSource = 'stored'; }
  // Der EINE Plan (store.planDays/planWeekdays): ohne Engine-Plan gilt der eigene Wochenplan (nur Wochentage/Dauer).
  else if (Array.isArray(t.customDays) && customPlanSource(t.customDays)) { plan = customPlanSource(t.customDays); planSource = 'custom_plan'; }
  else if (isObj(t.request)) { plan = t.db ? buildWeekPlan({ ...t.request, goal: goal.trainingGoal }, t.db) : buildWeekPlan({ ...t.request, goal: goal.trainingGoal }); planSource = 'engine_preview'; }
  const planOk = !!plan && plan.ok === true;
  /** @type {string[]} */ const codes = [];
  const planGoal = planOk && isObj(plan.request) && typeof plan.request.goal === 'string' ? plan.request.goal : null;
  if (planOk && planGoal && planGoal !== goal.trainingGoal) codes.push(WEEK_CODES.TRAINING_GOAL_DIFFERS);
  if (!planOk) codes.push(WEEK_CODES.NO_TRAINING_PLAN);
  // EINE Zusammenfassung für alles Weitere (Tagesarten UND ggf. Trainingsenergie).
  // Eigener Plan: dieselbe Zusammenfassung wie im Essen-Tab (nur Tagesart, Minuten unbekannt).
  const summary = !planOk ? null : planSource === 'custom_plan'
    ? /** @type {any} */ (trainingSummaryFromWeekdays(plan.sessions.map((/** @type {any} */ x) => x.weekday)))
    : /** @type {any} */ (trainingWeekSummary(summarySource(plan)));
  const summaryOk = !!summary && summary.ok === true;

  const n = isObj(i.nutrition) ? i.nutrition : {};
  const targetsInput = {
    profile: { ...(isObj(n.profile) ? n.profile : {}), goal: goal.nutritionGoal },
    safety: n.safety, purpose: 'targets', energy: acc.energy,
    ...(n.mealsPerDay !== undefined ? { mealsPerDay: n.mealsPerDay } : {}),
    ...(summaryOk ? { training: summary } : {}),
    ...(n.readiness ? { readiness: n.readiness } : {}),
    trainingGoal: planGoal || goal.trainingGoal,
    ...(n.adjustment ? { adjustment: n.adjustment } : {}),
  };
  const targets = /** @type {any} */ (planTargets(targetsInput));

  /** @type {any[]} */ const sessions = planOk ? plan.sessions : [];
  const days = [0, 1, 2, 3, 4, 5, 6].map((d) => {
    const sd = summaryOk && summary.weekdaysKnown ? summary.days[d] : null;
    const ses = sessions.filter((s) => s && s.weekday === d);
    const nd = targets.ok ? targets.days[d] : null;
    const expectedType = sd ? dayTypeOf(sd.kind) : 'rest';
    const conservative = !!(targets.ok && targets.readiness && targets.readiness.treatTrainingAsRest);
    const mp = isObj(i.mealPlan) && Array.isArray(i.mealPlan.days) && isObj(i.mealPlan.days[d]) && Array.isArray(i.mealPlan.days[d].meals) ? i.mealPlan.days[d].meals : null;
    return Object.freeze({
      weekday: d,
      training: Object.freeze({ kind: sd ? sd.kind : (planOk ? 'unknown' : 'none'), sessions: ses.map((s) => ({ index: s.index, type: s.type, ...(s.name && s.type === 'custom' ? { name: s.name } : {}), exercises: Array.isArray(s.exercises) ? s.exercises.length : 0,
        minutesTypical: s.timeline && s.timeline.minutes ? s.timeline.minutes.typical : null })), cardioMinutes: sd ? sd.cardioMinutes : null, source: planSource, planned: true }),
      nutrition: nd ? Object.freeze({ dayType: nd.dayType, kcal: nd.kcal, protein: nd.protein, carbs: nd.carbs, fat: nd.fat, fiber: nd.fiber, estimated: true }) : null,
      // Tagesart der Ernährung folgt der Trainingsart; bei vorsichtiger Bereitschaft werden Trainingstage wie Ruhetage behandelt.
      dayTypeConsistent: nd ? nd.dayType === (conservative ? 'rest' : expectedType) : null,
      meals: mp ? Object.freeze({ planned: mp.length, titles: mp.map((/** @type {any} */ m) => String(m && m.title || '')).slice(0, 6), source: 'stored_meal_plan' }) : null,
    });
  });

  let mealWeek = null;
  if (targets.ok && isObj(i.meals) && Array.isArray(i.meals.foods)) mealWeek = planWeek(targets.days, i.meals.foods, i.meals.prefs, i.meals.opts || {});

  const accounting = Object.freeze({
    mode: acc.mode, trainingEnergySource: acc.trainingEnergySource,
    trainingEnergyAdded: targets.ok ? targets.accounting.trainingEnergyAdded : acc.mode === 'BASE_PAL_PLUS_TRAINING',
    summaryUsedForDayTypes: summaryOk, summaryUsedForEnergy: summaryOk && acc.mode === 'BASE_PAL_PLUS_TRAINING',
  });
  return Object.freeze({
    ok: true, code: WEEK_CODES.OK, codes: Object.freeze(codes), goal,
    training: Object.freeze({ ok: planOk, engine: planOk && planSource !== 'custom_plan', code: plan ? plan.code : WEEK_CODES.NO_TRAINING_PLAN, source: planSource, planGoal, plan: planOk ? plan : null }),
    summary: summaryOk ? summary : null,
    nutrition: Object.freeze({ ok: targets.ok === true, code: targets.code, text: targets.text || null, targets, input: targetsInput }),
    accounting, days: Object.freeze(days), mealWeek,
    estimated: true, documented: false,
  });
}

/**
 * Invariante „keine Doppelzählung“ einer gemeinsamen Woche prüfen. Ergebnis: Liste von Befunden (leer = in Ordnung).
 * @param {any} week
 */
export function checkNoDoubleCounting(week) {
  /** @type {string[]} */ const issues = [];
  if (!week || week.ok !== true) return ['WEEK_NOT_OK'];
  const e = week.nutrition && week.nutrition.input ? week.nutrition.input.energy : null;
  if (!e) return ['ENERGY_MISSING'];
  const has = (/** @type {string} */ k) => Object.prototype.hasOwnProperty.call(e, k) && e[k] !== undefined && e[k] !== null;
  if (has('pal') && has('basePal')) issues.push('PAL_AND_BASE_PAL');
  for (const k of ['sessionEnergyKcal', 'trainingEnergyKcal', 'addTrainingEnergy', 'activity', 'sessions', 'activityFactor', 'sessionFactor', 'sportPalAddon', 'includesSport']) if (has(k)) issues.push(`EXTRA_ENERGY_FIELD:${k}`);
  const t = week.nutrition.targets;
  if (t && t.ok) {
    if (t.accounting.mode !== week.accounting.mode) issues.push('MODE_CHANGED');
    if (t.accounting.mode === 'PAL_INCLUDES_TRAINING' && t.accounting.trainingEnergyAdded) issues.push('PAL_MODE_ADDED_TRAINING');
    if (t.accounting.mode === 'BASE_PAL_PLUS_TRAINING' && week.nutrition.input.training !== week.summary) issues.push('TRAINING_ENERGY_NOT_FROM_PLAN');
  }
  if (week.summary && week.nutrition.input.training && week.nutrition.input.training !== week.summary) issues.push('SUMMARY_DIFFERS');
  return issues;
}

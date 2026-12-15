// AZM 2.0 N1 – Energiebedarf (Schätzung): Mifflin-St Jeor × PAL, genau EIN Abrechnungsmodus für Training.
import { ACCOUNTING_MODES, N_CODES } from './contracts.js';
import { param, sourcesOf } from './knowledge.js';
import { dayTypeOf, validateTrainingSummary } from './bridge.js';

const num = (/** @type {any} */ v) => typeof v === 'number' && Number.isFinite(v);

/**
 * Ruheenergieumsatz nach Mifflin-St Jeor (Schätzung, Erwachsene). Keine Altersprüfung hier – siehe targets.gate.
 * @param {{sex: string, age: number, height: number, weight: number}} p
 */
export function mifflinBmr(p) {
  const k = param('mifflin');
  if (!p || (p.sex !== 'm' && p.sex !== 'f') || !num(p.age) || !num(p.height) || !num(p.weight)) return { ok: false, code: N_CODES.INVALID_INPUT, bmr: null };
  const bmr = k.kg * p.weight + k.cm * p.height + k.age * p.age + (p.sex === 'm' ? k.m : k.f);
  return { ok: true, code: N_CODES.OK_ESTIMATED, bmr, estimated: true, formula: 'mifflin_st_jeor_1990', sources: ['MIFFLIN_1990'] };
}

/** Felder, die eine zweite Abrechnung von Training einschleusen würden. */
const TRAINING_ENERGY_KEYS = Object.freeze(['basePal', 'sessionEnergyKcal', 'trainingEnergyKcal', 'addTrainingEnergy']);
const PAL_KEYS = Object.freeze(['pal', 'sportPalAddon', 'includesSport']);
const LEGACY_KEYS = Object.freeze(['activity', 'sessions', 'activityFactor', 'sessionFactor']);

/**
 * Abrechnungsmodus prüfen. Mischformen werden abgelehnt (keine Doppelzählung).
 * @param {any} e { mode, pal } | { mode, basePal }
 */
export function resolveAccounting(e) {
  if (!e || typeof e !== 'object' || e.mode === undefined || e.mode === null) return { ok: false, code: N_CODES.ACCOUNTING_MODE_MISSING };
  if (Array.isArray(e.mode) || !ACCOUNTING_MODES.includes(e.mode)) return { ok: false, code: Array.isArray(e.mode) ? N_CODES.ACCOUNTING_MODE_CONFLICT : N_CODES.ACCOUNTING_MODE_MISSING };
  const has = (/** @type {string} */ k) => Object.prototype.hasOwnProperty.call(e, k) && e[k] !== undefined && e[k] !== null && e[k] !== false;
  const legacy = LEGACY_KEYS.filter(has);
  if (legacy.length) return { ok: false, code: N_CODES.ACCOUNTING_MODE_CONFLICT, fields: legacy };
  const [lo, hi] = param('palRange');
  if (e.mode === 'PAL_INCLUDES_TRAINING') {
    const bad = TRAINING_ENERGY_KEYS.filter(has);
    if (bad.length) return { ok: false, code: N_CODES.ACCOUNTING_MODE_CONFLICT, fields: bad };
    if (!num(e.pal)) return { ok: false, code: N_CODES.INVALID_INPUT, fields: ['pal'] };
    if (e.pal < lo || e.pal > hi) return { ok: false, code: N_CODES.PAL_OUT_OF_RANGE, fields: ['pal'] };
    return { ok: true, mode: e.mode, pal: e.pal, trainingEnergyAdded: false, palIncludesTraining: true };
  }
  const bad = PAL_KEYS.filter(has).concat(['sessionEnergyKcal', 'trainingEnergyKcal'].filter(has));
  if (bad.length) return { ok: false, code: N_CODES.ACCOUNTING_MODE_CONFLICT, fields: bad };
  if (!num(e.basePal)) return { ok: false, code: N_CODES.INVALID_INPUT, fields: ['basePal'] };
  if (e.basePal < lo || e.basePal > param('basePalMax')) return { ok: false, code: N_CODES.PAL_OUT_OF_RANGE, fields: ['basePal'] };
  return { ok: true, mode: e.mode, pal: e.basePal, trainingEnergyAdded: true, palIncludesTraining: false };
}

/**
 * Netto-Energie geplanter Einheiten eines Tages (über Ruhe hinaus): (MET − 1) × kg × h × kcal/kg/h. Schätzung.
 * @param {{strengthMinutes: number|null, cardioMinutes: {easy: number, moderate: number}}} day @param {number} weight
 */
export function sessionEnergy(day, weight) {
  if (day.strengthMinutes === null) return null;
  const f = param('metKcalPerKgH');
  const mc = param('metCardio');
  const net = (/** @type {number} */ met, /** @type {number} */ min) => Math.max(0, met - 1) * weight * f * (min / 60);
  return net(param('metStrength'), day.strengthMinutes) + net(mc.easy, day.cardioMinutes.easy) + net(mc.moderate, day.cardioMinutes.moderate);
}

/**
 * Energiebedarf je Wochentag (Schätzung).
 * @param {{sex: string, age: number, height: number, weight: number}} profile
 * @param {any} energyInput { mode, pal | basePal }
 * @param {any} [training] trainingWeekSummary(...)
 * @param {{ treatTrainingAsRest?: boolean }} [o]
 */
export function estimateEnergy(profile, energyInput, training, o = {}) {
  const acc = resolveAccounting(energyInput);
  if (!acc.ok) return { ok: false, code: acc.code, fields: acc.fields || [] };
  const b = mifflinBmr(profile);
  if (!b.ok || b.bmr === null) return { ok: false, code: N_CODES.INVALID_INPUT, fields: ['profile'] };
  const bmr = b.bmr;
  const pal = /** @type {number} */ (acc.pal);
  const summaryOk = training !== undefined && training !== null && validateTrainingSummary(training).length === 0;
  if (training !== undefined && training !== null && !summaryOk) return { ok: false, code: N_CODES.INVALID_INPUT, fields: ['training'] };
  const daysKnown = summaryOk && training.weekdaysKnown === true;
  const asRest = o.treatTrainingAsRest === true;
  const codes = [];
  if (acc.mode === 'BASE_PAL_PLUS_TRAINING' && !daysKnown) return { ok: false, code: N_CODES.TRAINING_SUMMARY_REQUIRED, fields: ['training'] };
  if (acc.mode === 'PAL_INCLUDES_TRAINING' && !daysKnown) codes.push(N_CODES.TRAINING_DAYS_UNKNOWN);
  const days = [];
  for (let d = 0; d < 7; d++) {
    const td = daysKnown ? training.days[d] : null;
    const dayType = td && !asRest ? dayTypeOf(td.kind) : 'rest';
    let trainingKcal = 0;
    if (acc.trainingEnergyAdded && td && !asRest) {
      const se = sessionEnergy(td, profile.weight);
      if (se === null) return { ok: false, code: N_CODES.TRAINING_SUMMARY_REQUIRED, fields: [`training.days.${d}.strengthMinutes`] };
      trainingKcal = se;
    }
    days.push({ weekday: d, dayType, baseKcal: bmr * pal, trainingKcal, tee: bmr * pal + trainingKcal });
  }
  const weeklyTee = days.reduce((s, x) => s + x.tee, 0);
  const paramIds = ['mifflin', 'palRange'].concat(acc.trainingEnergyAdded ? ['metKcalPerKgH', 'metStrength', 'metCardio', 'basePalMax'] : []);
  return {
    ok: true, code: N_CODES.OK_ESTIMATED, estimated: true, bmr, pal, days, weeklyTee, avgTee: weeklyTee / 7,
    accounting: Object.freeze({ mode: acc.mode, trainingEnergyAdded: acc.trainingEnergyAdded, palIncludesTraining: acc.palIncludesTraining }),
    trainingAsRest: asRest, codes, paramIds, sources: sourcesOf(paramIds),
  };
}

// ───────────────────────── Bedarfsrechner → Aktivitätswert (ein Modell) ─────────────────────────
/**
 * Abbildung der Bedarfsrechner-Antworten auf den Aktivitätswert (PAL) dieses Modells. Deterministisch, damit der
 * Bedarfsrechner nur noch Eingabemaske ist und es genau EIN Energiemodell gibt (Mifflin-St Jeor × PAL).
 *
 *  Alltag ohne Training („Wie aktiv ist dein Alltag?“) → Grundwert, angelehnt an die DGE-Stufen (Energiezufuhr-FAQ):
 *    sitting „Überwiegend sitzend“ → 1,4 · light „Leicht aktiv“ → 1,6 · active „Aktiv“ → 1,8 · very „Sehr aktiv“ → 2,0
 *  Training pro Woche (aus dem Trainingsplan, sonst die Antwort im Bedarfsrechner) → Zuschlag. DGE: +0,3 bei
 *  4–5 Einheiten à 30–60 min; AZM staffelt konservativ (H_DEV):
 *    0 → +0 · 1–2 → +0,1 · 3–4 → +0,2 · ab 5 → +0,3
 *  Ergebnis auf 0,1 gerundet und auf palRange begrenzt.
 *  Modus BASE_PAL_PLUS_TRAINING (nur noch für alte gespeicherte Einstellungen): Grundwert ohne Zuschlag, höchstens basePalMax.
 */
export const ACTIVITY_PAL = Object.freeze({ .../** @type {Record<string, number>} */ (param('activityPal')) });

/** Zuschlag für Training pro Woche (Stufen: knowledge.js sportPalSteps). @param {number} sessions */
export function sportPalAddon(sessions) {
  const n = Number.isInteger(sessions) && sessions > 0 ? sessions : 0;
  const steps = /** @type {{upTo: number, add: number}[]} */ (param('sportPalSteps'));
  const hit = steps.find((x) => n <= x.upTo);
  return hit ? hit.add : steps[steps.length - 1].add;
}

/**
 * @param {string} activity sitting|light|active|very @param {number} sessions Einheiten pro Woche
 * @returns {{ok: true, pal: number, basePal: number, addon: number, activity: string, sessions: number} | {ok: false, code: string}}
 */
export function palFromActivity(activity, sessions) {
  const base = /** @type {Record<string, number>} */ (ACTIVITY_PAL)[activity];
  if (!num(base)) return { ok: false, code: N_CODES.INVALID_INPUT };
  const s = Number.isInteger(sessions) && sessions >= 0 ? sessions : 0;
  const addon = sportPalAddon(s);
  const [lo, hi] = param('palRange');
  const pal = Math.min(hi, Math.max(lo, Math.round((base + addon) * 10) / 10)); // auf eine Nachkommastelle
  const basePal = Math.min(param('basePalMax'), Math.max(lo, base));
  return { ok: true, pal, basePal, addon, activity, sessions: s };
}

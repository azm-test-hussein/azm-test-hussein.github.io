import * as BC from './barcode.js';
import * as NR from './nutrition-rules.js';
import * as HC from './health-consistency.js';
import * as SG from './safety-gate.js';
// Ernährung: Bedarfsrechner (Eingabemaske des einen Ernährungsmodells), Essen per Foto/Text erfassen, Tagesübersicht.
import * as S from './store.js';
import { state, save, dayKey } from './store.js';
import * as C from './cloud.js';
import * as M from './mealplan.js';
import { h, fmtDate, openSheet, closeSheet, askNumber, askText, toast, confirmSheet } from './ui.js';
import { NUTRITION_ENGINE_UI } from './n1-dev-config.js';
import { FOOD_RECORDS } from './nutrition-engine/foods.data.js';
import * as FD from './nutrition-engine/foods.js';

let rerender = () => {};
export const setRerender = (fn) => { rerender = fn; if (NUI) NUI.init({ rerender: () => rerender() }); };

/**
 * Ein Ernährungsmodell: Mit NUTRITION_ENGINE_UI (App-Stand) rechnet ausschließlich die Ernährungsengine
 * (js/nutrition-engine-ui.js model()); der Bedarfsrechner ist nur Eingabemaske. Ohne Schalter (älterer Entwicklungsstand,
 * nur Tests) bleibt der bisherige Bedarfsrechner aus js/nutrition-rules.js.
 */
/** Karte „Verbrauch“ des Tages (Boxtraining), von app.js gesetzt. @type {((k: string) => HTMLElement|null)|null} */
let activityCard = null;
export const setActivityCard = (fn) => { activityCard = fn; };
export const engineOn = () => NUTRITION_ENGINE_UI === true;
// Das Modell-Modul (zieht die Trainingsengine nach) wird nur mit Schalter geladen – sofort beim Start, damit Essen-Tab,
// Startseite (mealHint) und Bedarfsrechner es haben. Ohne Schalter wird es nie angefordert.
/** @type {any} */
let NUI = null;
/** @type {Promise<any>|null} */
let nuiLoading = null;
/** @returns {Promise<any>} */
export function loadModel() {
  if (NUI) return Promise.resolve(NUI);
  if (!engineOn()) return Promise.resolve(null);
  if (!nuiLoading) {
    nuiLoading = import('./nutrition-engine-ui.js').then((m) => { NUI = m; m.init({ rerender: () => rerender() }); rerender(); return m; })
      .catch((e) => { nuiLoading = null; console.error(e); return null; });
  }
  return nuiLoading;
}
if (engineOn()) loadModel();

/** Details zum Tagesziel im Essen-Tab (nur mit Schalter). @param {'food'|'mealplan'} where */
function engineSection(where) {
  if (!engineOn()) return null;
  if (!NUI) { loadModel(); return null; }
  return NUI.section(where);
}

export const MEALS = { breakfast: 'Frühstück', lunch: 'Mittag', dinner: 'Abend', snack: 'Snack' };
export const MACROS = [['kcal', 'Kalorien', 'kcal'], ['protein', 'Eiweiß', 'g'], ['carbs', 'Kohlenhydrate', 'g'], ['fat', 'Fett', 'g']];

export function N() {
  if (!state.nutrition) state.nutrition = { profile: null, targets: null, log: [], favorites: [] };
  migrateTargets(state.nutrition);
  syncTargetsDay(state.nutrition);
  return state.nutrition;
}

/**
 * Berechnete Tagesziele (source 'engine') enthalten beide Tageswerte (Trainings-/Ruhetag) und die Tagesart je Wochentag.
 * Beim Tageswechsel wird ohne Neuberechnung auf den Wert für heute umgestellt, damit state.nutrition.targets immer genau
 * das Tagesziel zeigt, das der Essen-Tab für heute anzeigt (keine neue Berechnung, keine stille Änderung des Modells).
 */
export function syncTargetsDay(n) {
  const t = n && n.targets;
  if (!t || typeof t !== 'object' || t.source !== 'engine') return n;
  const o = t.origin;
  if (!o || !Array.isArray(o.dayTypes) || o.dayTypes.length !== 7 || !o.byDayType) return n;
  const k = dayKey();
  if (t.day === k) return n;
  const v = o.byDayType[o.dayTypes[S.weekdayIndex()]];
  if (!v || !Number.isFinite(v.kcal)) return n;
  n.targets = { ...t, kcal: v.kcal, protein: v.protein, carbs: v.carbs, fat: v.fat, day: k };
  return n;
}

/**
 * C-178: Aus der Ernährungsengine übernommene Tagesziele haben einen eigenen Status (source 'engine' + origin). Ältere Stände
 * (N1: source 'manual' + origin.kind 'nutrition_engine') werden beim Lesen umgestellt; Werte und Herkunft bleiben unverändert.
 * Ältere App-Versionen ohne 'engine' zeigen solche Ziele als „noch nicht geprüft“ an (nichts geht verloren).
 */
export const TARGET_SOURCES = Object.freeze(['calc', 'manual', 'engine']);
export function migrateTargets(n) {
  const t = n && n.targets;
  if (t && typeof t === 'object' && t.source === 'manual' && t.origin && typeof t.origin === 'object' && t.origin.kind === 'nutrition_engine') n.targets = { ...t, source: 'engine' };
  return n;
}

const r0 = (n) => Math.round(n || 0);
export function mealFor(ts) {
  const d = new Date(ts);
  const m = d.getHours() * 60 + d.getMinutes();
  if (m >= 300 && m < 630) return 'breakfast';
  if (m >= 690 && m < 900) return 'lunch';
  if (m >= 1020 && m < 1290) return 'dinner';
  return 'snack';
}

export function totals(items, factor = 1) {
  const t = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
  for (const it of items) for (const k of Object.keys(t)) t[k] += (it[k] || 0) * factor;
  return t;
}

const dayEntries = (k = dayKey()) => N().log.filter((e) => e.date === k && !e.deleted).sort((a, b) => a.ts - b.ts);

// ---------------- Tagesziel heute und Coach beim Essen ----------------
const GOAL_NAMES = { gain: 'Muskeln aufbauen', keep: 'Gewicht halten', lose: 'Abnehmen' };
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** Heute (bzw. Tag k) erfasst: Tagebuch + abgehakte Supplemente. @param {string} [k] */
export function intakeOf(k = dayKey()) {
  const sum = dayEntries(k).reduce((acc, e) => { const t = totals(e.items, e.factor); for (const x in acc) acc[x] += t[x]; return acc; }, { kcal: 0, protein: 0, carbs: 0, fat: 0 });
  for (const { m } of suppEntries(k)) for (const x in sum) sum[x] += Number(m[x]) || 0;
  return sum;
}

function planTrainingToday() { try { return !!S.planSource() && S.planWeekdays().includes(S.weekdayIndex()); } catch { return false; } }

/**
 * Das EINE Tagesziel für heute – dieselben Zahlen wie state.nutrition.targets und die Anzeige im Essen-Tab.
 * kind: 'training' | 'rest' (berechnet, nach Tagesart laut dem einen Plan) oder 'manual' (eigene Werte).
 * Rein lesend (außer der Tagesumstellung in N()); null = kein Tagesziel.
 * @returns {{kcal: number, protein: number|null, carbs: number|null, fat: number|null, kind: 'training'|'rest'|'manual', reason: string} | null}
 */
export function todayTarget() {
  const t = N().targets;
  if (!t || typeof t !== 'object' || !isNum(t.kcal)) return null;
  const v = (k) => (isNum(t[k]) ? t[k] : null);
  const base = { kcal: t.kcal, protein: v('protein'), carbs: v('carbs'), fat: v('fat') };
  if (t.source === 'manual') return { ...base, kind: 'manual', reason: 'Deine eigenen Werte (z. B. von deinem Ärzte- oder Ernährungsteam).' };
  const o = t.origin && typeof t.origin === 'object' ? t.origin : null;
  if (t.source === 'engine' && o && o.kind === 'nutrition_engine') {
    const types = Array.isArray(o.dayTypes) && o.dayTypes.length === 7 ? o.dayTypes : null;
    const kind = types && types[S.weekdayIndex()] === 'training' ? 'training' : 'rest';
    const bt = o.byDayType || {};
    const shift = bt.training && bt.rest && bt.training.kcal !== bt.rest.kcal;
    const day = !types || !types.includes('training') ? 'Jeden Tag dasselbe Ziel'
      : kind === 'training' ? (shift ? 'Trainingstag laut deinem Plan, mit etwas mehr Kohlenhydraten' : 'Trainingstag laut deinem Plan')
      : (shift ? 'Ruhetag laut deinem Plan, mit etwas weniger Kohlenhydraten' : 'Ruhetag laut deinem Plan');
    const goal = GOAL_NAMES[o.goal];
    return { ...base, kind, reason: `${day}${goal ? ` · Ziel „${goal}“` : ''} · geschätzt aus Größe, Gewicht, Alter und Aktivität.` };
  }
  return { ...base, kind: planTrainingToday() ? 'training' : 'rest', reason: 'Aus dem Bedarfsrechner (ältere Berechnung, gleich an allen Tagen), geschätzt.' };
}

// Eiweißreiche Beispiele aus den geprüften Lebensmitteldaten (js/nutrition-engine/foods.data.js), je Ernährungsform.
// Reihenfolge = Vorrang; Milchprodukte entfallen bei Hinweis auf Laktose/Milch im Wunschtext.
const HINT_FOODS = [
  { id: 'fd.de_magerquark', label: 'Magerquark', diets: ['all', 'nopork', 'veg', 'pesc'], milk: true },
  { id: 'fd.de_skyr', label: 'Skyr', diets: ['all', 'nopork', 'veg', 'pesc'], milk: true },
  { id: 'fd.de_haehnchenbrustfilet', label: 'Hähnchenbrust', diets: ['all', 'nopork'] },
  { id: 'fd.tuna_light_canned_water', label: 'Thunfisch (Dose, abgetropft)', diets: ['pesc'] },
  { id: 'fd.de_tofu', label: 'Tofu', diets: ['vegan', 'veg'] },
  { id: 'fd.de_linsen_gekocht', label: 'gekochte Linsen', diets: ['vegan', 'veg'] },
];
const foodById = (id) => FOOD_RECORDS.find((f) => f.id === id) || null;
/** Lebensmittelbeispiel nur, wenn Allergien geklärt sind (Safety-Profil frei oder Antwort „keine Allergie“). */
function hintFood(proteinG) {
  const mpa = state.mealPlanAnswers && typeof state.mealPlanAnswers === 'object' ? state.mealPlanAnswers : {};
  if (NR.mentionsAllergy(mpa.extra)) return null;
  let allergyClear = mpa.foodAllergy === false;
  try { allergyClear = allergyClear || SG.nutritionAccess(state, 'meal_plan').category === 'none'; } catch { /* nicht geklärt */ }
  if (!allergyClear || mpa.foodAllergy === true) return null;
  const diet = typeof mpa.diet === 'string' ? mpa.diet : 'all';
  const noMilk = /laktos|lactos|milch/i.test(String(mpa.extra || ''));
  for (const c of HINT_FOODS) {
    if (!c.diets.includes(diet) || (noMilk && c.milk)) continue;
    const f = foodById(c.id);
    if (!f || !f.per100g || !(f.per100g.protein > 0) || (f.provenance && f.provenance.status !== 'released')) continue;
    const per = f.per100g.protein / 100;
    const step = (f.portion && f.portion.stepG) || 10;
    const want = Math.min(proteinG, 30);
    let g = Math.round(want / per / step) * step;
    if (f.portion) g = Math.max(f.portion.minG || g, Math.min(f.portion.maxG || g, g));
    return { label: c.label, grams: g, protein: Math.round(g * per) };
  }
  return null;
}

/**
 * Deterministischer Hinweis zum Rest des Tages (Eiweiß, sonst Kalorien) mit Lebensmittelbeispiel. Keine Hinweise bei
 * Safety-Sperre oder gesundheitlichen Besonderheiten (Schwangerschaft, Stillzeit, Essstörung, ärztliche Vorgaben,
 * Schlauchmagen) – dort zählt die fachliche Begleitung, keine Kalorien-Tipps. @returns {{text: string, reason: string} | null}
 */
export function intakeHint() {
  try {
    const tt = todayTarget();
    if (!tt) return null;
    if (SG.nutritionAccess(state, 'targets').blocked) return null;
    const pr = N().profile;
    if (pr && pr.safety && NR.SAFETY_FLAGS.some((k) => pr.safety[k] === true)) return null;
    const sum = intakeOf();
    const fmt = (v) => Math.round(v).toLocaleString('de-DE');
    if (isNum(tt.protein)) {
      const rest = Math.round(tt.protein - sum.protein);
      if (rest >= 15) {
        const f = hintFood(rest);
        return { text: `Noch ${rest} g Eiweiß bis zu deinem Ziel${f ? ` – z. B. ${f.grams} g ${f.label} (${f.protein} g)` : ''}.`,
          reason: `Dein Tagesziel heute: ${fmt(tt.protein)} g Eiweiß, bisher ${fmt(sum.protein)} g eingetragen.` };
      }
    }
    const restK = Math.round(tt.kcal - sum.kcal);
    if (restK >= 200) return { text: `Noch ${fmt(restK)} kcal bis zu deinem Tagesziel.`, reason: `Dein Tagesziel heute: ${fmt(tt.kcal)} kcal, bisher ${fmt(sum.kcal)} kcal eingetragen.` };
    return null;
  } catch { return null; }
}

/** Der eine Vorschlag für den Essen-Tab (Reihenfolge: js/nutrition-engine-ui.js suggestion). */
function coachSuggestion() {
  try {
    if (engineOn()) { if (!NUI) { loadModel(); return null; } return NUI.suggestion(); }
    const m = intakeHint();
    return m ? { kind: 'meal', title: 'Für heute', text: m.text, reason: m.reason } : null;
  } catch (e) { console.error(e); return null; }
}

/**
 * Eine Coach-Zeile für die Startseite: derselbe Vorschlag wie oben im Essen-Tab (höchstens einer).
 * @returns {{text: string, reason: string, kind: string} | null}
 */
export function mealHint() {
  const s = coachSuggestion();
  if (!s) return null;
  return { text: s.kind === 'trend' || s.kind === 'weight' ? `${s.title}: ${s.text}` : s.text, reason: s.reason, kind: s.kind };
}

/** @param {any} sug */
function coachCard(sug) {
  return h('div', { class: 'card stack coach-hint', 'data-code': 'NUTRI_COACH', 'data-kind': sug.kind },
    h('strong', {}, sug.title),
    h('p', { class: 'small' }, sug.text),
    sug.reason ? h('p', { class: 'small muted', 'data-coach-reason': '1' }, `Warum? ${sug.reason}`) : null,
    sug.action || sug.dismiss ? h('div', { class: 'row coach-actions' },
      sug.action ? h('button', { class: 'btn primary grow', 'data-action': sug.action.code, onclick: () => sug.action.run() }, sug.action.label) : null,
      sug.dismiss ? h('button', { class: 'btn grow', 'data-action': 'nutri-coach-ok', onclick: () => sug.dismiss() }, 'OK') : null) : null);
}

// ---------------- Bedarfsrechner ----------------
// Berechnung und Prüfung: js/nutrition-rules.js (gleiche Regeln wie auf dem Server).
const ACTIVITY = [
  ['sitting', 'Überwiegend sitzend', 'Büro, Auto, wenig Gehen'],
  ['light', 'Leicht aktiv', 'Viel Gehen oder Stehen'],
  ['active', 'Aktiv', 'Körperliche Arbeit, viel auf den Beinen'],
  ['very', 'Sehr aktiv', 'Schwere körperliche Arbeit'],
];
const GOALS = [
  ['gain', 'Muskeln aufbauen', '+300 kcal über dem geschätzten Bedarf'],
  ['keep', 'Gewicht halten', 'Der geschätzte Bedarf'],
  ['lose', 'Abnehmen', '15 % unter dem geschätzten Bedarf, höchstens 500 kcal'],
];
// Mit dem einen Modell: Muskelaufbau +10 % (höchstens 300 kcal), Abnehmen −15 % (höchstens 500 kcal) – js/nutrition-engine/targets.js goalDelta.
const GOALS_MODEL = [
  ['gain', 'Muskeln aufbauen', '10 % über dem geschätzten Bedarf, höchstens 300 kcal'],
  ['keep', 'Gewicht halten', 'Der geschätzte Bedarf'],
  ['lose', 'Abnehmen', '15 % unter dem geschätzten Bedarf, höchstens 500 kcal'],
];
const goalOptions = () => (engineOn() ? GOALS_MODEL : GOALS);
export const PROFILE_KEYS = ['sex', 'age', 'height', 'weight', 'activity', 'sessions', 'goal', 'bariatricPhase'];
const BARIATRIC_PHASES = [['0-1', 'Weniger als 1 Monat'], ['1-3', '1 bis 3 Monate'], ['3-6', '3 bis 6 Monate'], ['6-12', '6 bis 12 Monate'], ['12+', 'Mehr als 12 Monate']];
export const profileOf = (p) => Object.fromEntries(PROFILE_KEYS.map((k) => [k, p && p[k] !== undefined ? p[k] : null]));
export const safetyOf = (s) => (s ? Object.fromEntries(NR.SAFETY_FLAGS.map((k) => [k, s[k]])) : null);
const TITLES = {
  NOT_SUPPORTED: 'Kein automatisches Ziel',
  BARIATRIC_EARLY: 'Kostaufbau nach der OP',
  GOAL_NOT_ALLOWED: 'Dieses Ziel plant AZM nicht automatisch',
  TARGET_TOO_LOW: 'Ziel wäre zu niedrig',
  MACROS_INCONSISTENT: 'Kein stimmiges Ziel möglich',
  INVALID_INPUT: 'Bitte Angaben prüfen',
  MISSING_SAFETY_INFO: 'Angaben fehlen',
  SAFETY_BLOCKED: 'Kein automatisches Ziel',
  MINOR: 'Kein automatisches Ziel',
};

/**
 * Zustand der gespeicherten Tagesziele (nichts wird überschrieben):
 * none · calc (nach aktuellen Regeln berechnet und passend zum Profil) · manual (eigene Werte, mathematisch geprüft)
 * · engine (aus der Ernährungsengine übernommen, geschätzt, mathematisch geprüft; C-178)
 * · unchecked (aus einer älteren Version) · outdated (passt nicht mehr zu Profil/Regeln) · invalid (widersprüchlich).
 */
export function targetsStatus(n = N()) {
  const t = n.targets;
  if (!t) return { status: 'none', issues: [] };
  if (t.source === 'manual') { const c = NR.checkTargets(t, 'manual'); return { status: c.ok ? 'manual' : 'invalid', issues: c.issues }; }
  // C-178: Engine-Ziele (geschätzt, bestätigt übernommen) – rechnerisch geprüft wie eigene Werte, aber eigener Status.
  if (t.source === 'engine' && t.origin && t.origin.kind === 'nutrition_engine') { const c = NR.checkTargets(t, 'manual'); return { status: c.ok ? 'engine' : 'invalid', issues: c.issues }; }
  if (t.source === 'calc' && t.rules === NR.NUTRITION_RULES_VERSION) {
    const pr = n.profile || {};
    const r = NR.assessNutrition(profileOf(pr), pr.safety ? { ...safetyOf(pr.safety), confirmed: true } : null);
    if (r.ok && ['kcal', 'protein', 'carbs', 'fat'].every((k) => r.targets[k] === t[k])) return { status: 'calc', issues: [] };
    return { status: 'outdated', issues: r.ok ? [] : r.reasons };
  }
  const c = NR.checkTargets(t, 'manual');
  return { status: c.ok ? 'unchecked' : 'invalid', issues: c.issues };
}

/**
 * Eine einzelne Angabe des Bedarfsrechners nach ausdrücklicher Bestätigung an anderer Stelle (z. B. im
 * Trainingsfragebogen) ändern. Nur wenn es schon ein bestätigtes Sicherheitsprofil gibt; protokolliert in safety.reviewed.
 */
export function setSafetyFlag(k, v) {
  const pr = N().profile;
  if (!pr || !pr.safety || !NR.SAFETY_FLAGS.includes(k)) return false;
  pr.safety = { ...pr.safety, [k]: v === true, reviewed: { ...(pr.safety.reviewed || {}), [k]: Date.now() } };
  save();
  return true;
}

/** Gesundheitsangaben aus allen Fragebögen gegeneinander prüfen (js/health-consistency.js). */
export function healthCheck() {
  if (HC.rememberHistory(state)) save({ silent: true });
  return HC.checkHealthConsistency(HC.healthSources(state));
}

/** P0.1d: Ernährungs-Safety vor automatischen Tageszielen (nur mit Integration; sonst unverändert). true = gesperrt.
 *  Eigene Werte (Dokumentation) bleiben immer möglich. */
function targetsBlocked() {
  const r = SG.nutritionAccess(state, 'targets');
  if (!r.blocked) return false;
  SG.showNutritionBlock(r, [['Eigene Werte eintragen', () => editTargets()]]);
  return true;
}

/** Neueste Wiegung (nach Datum), sonst null. */
export function latestBodyweight() {
  const bw = Array.isArray(state.bodyweight) ? state.bodyweight.filter((b) => b && Number.isFinite(b.kg) && typeof b.date === 'string') : [];
  return bw.length ? bw.slice().sort((a, b) => a.date.localeCompare(b.date))[bw.length - 1] : null;
}

/** Trainingstage pro Woche laut dem EINEN Plan (Engine-Plan ersetzt den eigenen Plan), sonst null. */
function planSessionCount() {
  try { if (!S.planSource()) return null; const n = S.planWeekdays().length; return n > 0 ? { count: n, source: S.planSource() } : null; } catch { return null; }
}

/**
 * Jede Frage nur einmal (PR-05/PR-27): bereits bekannte Angaben vorbelegen und überspringen. Nur Körper-/Alltagsdaten,
 * NIE Sicherheitsangaben (die Sicherheitsfrage wird immer gestellt). Quelle je Angabe:
 *  sex: Bedarfsrechner, sonst Kontoprofil (state.profile.gender male/female) · age, height, activity, goal: Bedarfsrechner
 *  (Ziel auch aus dem gemeinsamen Ziel, engineSettings.goal) · weight: neueste Wiegung, sonst Bedarfsrechner ·
 *  sessions: Trainingstage des Plans (S.planWeekdays), sonst frühere Antwort.
 * Nur gültige Werte (NUTRITION_LIMITS) gelten als bekannt. @returns {{values: any, sources: Record<string, string>}}
 */
export function knownAnswers() {
  const n = N();
  const p = n.profile || {};
  const L = NR.NUTRITION_LIMITS;
  const okNum = (k, v, int) => Number.isFinite(v) && (!int || Number.isInteger(v)) && v >= L[k].min && v <= L[k].max;
  const values = {}; const sources = {};
  const set = (k, v, src) => { values[k] = v; sources[k] = src; };
  const g = state.profile && state.profile.gender;
  if (p.sex === 'm' || p.sex === 'f') set('sex', p.sex, 'calc');
  else if (g === 'male' || g === 'female') set('sex', g === 'male' ? 'm' : 'f', 'account');
  if (okNum('age', p.age, true)) set('age', p.age, 'calc');
  if (okNum('height', p.height, false)) set('height', p.height, 'calc');
  const bw = latestBodyweight();
  if (bw && okNum('weight', bw.kg, false)) set('weight', bw.kg, 'bodyweight');
  else if (okNum('weight', p.weight, false)) set('weight', p.weight, 'calc');
  if (ACTIVITY.some((a) => a[0] === p.activity)) set('activity', p.activity, 'calc');
  const plan = planSessionCount();
  if (plan && okNum('sessions', plan.count, true)) set('sessions', plan.count, 'plan');
  else if (okNum('sessions', p.sessions, true)) set('sessions', p.sessions, 'calc');
  const es = n.engineSettings && typeof n.engineSettings === 'object' ? n.engineSettings : {};
  if (NR.NUTRITION_GOALS.includes(p.goal)) set('goal', p.goal, 'calc');
  else if (NR.NUTRITION_GOALS.includes(es.goal)) set('goal', es.goal, 'goal');
  return { values, sources };
}
const SOURCE_TEXT = { account: 'aus deinem Profil', bodyweight: 'letzte Wiegung', plan: 'aus deinem Trainingsplan', calc: 'frühere Angabe', goal: 'dein gemeinsames Ziel' };
/** Kurzbeschreibung der übernommenen Angaben. @param {any} known */
function knownSummary(known) {
  const v = known.values; const src = known.sources;
  const parts = [];
  if (v.sex) parts.push(`${v.sex === 'm' ? 'männlich' : 'weiblich'} (${SOURCE_TEXT[src.sex]})`);
  if (v.age) parts.push(`${v.age} Jahre`);
  if (v.height) parts.push(`${String(v.height).replace('.', ',')} cm`);
  if (v.weight) parts.push(`${String(v.weight).replace('.', ',')} kg${src.weight === 'bodyweight' ? ' (letzte Wiegung)' : ''}`);
  if (v.activity) parts.push(`Alltag: ${ACTIVITY.find((a) => a[0] === v.activity)[1].toLowerCase()}`);
  if (Number.isInteger(v.sessions)) parts.push(`${v.sessions} Trainingstag${v.sessions === 1 ? '' : 'e'} pro Woche${src.sessions === 'plan' ? ' (aus deinem Trainingsplan)' : ''}`);
  if (v.goal) parts.push(`Ziel: ${GOALS.find((x) => x[0] === v.goal)[1]}`);
  return parts.join(' · ');
}

/**
 * Bedarfsrechner. Mit dem einen Modell (engineOn) nur noch Eingabemaske: Antworten → Engine (Aktivität → Faktor:
 * NE.palFromActivity). Bekannte Angaben werden übernommen und nicht erneut gefragt (o.all = alles fragen, vorbelegt).
 * Sicherheitsfragen, Frühabbruch (Sonderfälle, Minderjährige, Schlauchmagen) und Prüfungen bleiben unverändert.
 * @param {{all?: boolean}} [o]
 */
export function runQuestionnaire(o = {}) {
  if (targetsBlocked()) return;
  const n = N();
  const askAll = o && o.all === true;
  const stored = n.profile || {};
  const known = knownAnswers();
  // Keine erfundenen Startwerte: nur eigene frühere Angaben, das Kontoprofil, die neueste Wiegung und der Trainingsplan.
  const p = { ...profileOf(stored), ...known.values };
  const prev = stored.safety ? safetyOf(stored.safety) : null;
  const reviewed = { ...((stored.safety && stored.safety.reviewed) || {}) };
  const hc = healthCheck();
  const tr = state.aiPlanAnswers || {};
  const barHint = HC.findingsFor(hc, 'calc').some((x) => x.topic === 'bariatric');
  // Hinweise aus anderen Fragebögen nur in Richtung Vorsicht vorauswählen; bestätigt werden muss trotzdem.
  const fromTraining = !prev && tr.phase === 'pregnant';
  let safety = null;
  const ask = (k) => askAll || !(k in known.values);
  const steps = [
    { key: 'safety', need: () => true, run: safetyStep },
    // Schlauchmagen-Modus (Beta 15.12.): Phase nach der OP bestimmt die Ziele. Wird immer gefragt, wenn zutreffend.
    { key: 'bariatricPhase', need: () => !!(safety && safety.bariatric), run: () => choice('Wie lange ist deine OP her?', 'Die Ziele richten sich nach der Phase nach der Operation.', BARIATRIC_PHASES, 'bariatricPhase') },
    { key: 'sex', need: () => ask('sex'), run: () => choice('Geschlecht für die Formel', 'Die Formel für den Grundumsatz unterscheidet Männer und Frauen.', [['m', 'Männlich'], ['f', 'Weiblich']], 'sex') },
    { key: 'age', need: () => ask('age'), run: () => number('Alter', 'Jahre', 'age', false) },
    { key: 'height', need: () => ask('height'), run: () => number('Größe', 'cm', 'height', false) },
    { key: 'weight', need: () => ask('weight'), run: () => number('Gewicht', 'kg', 'weight', true) },
    { key: 'activity', need: () => ask('activity'), run: () => choice('Wie aktiv ist dein Alltag (ohne Training)?', '', ACTIVITY, 'activity') },
    { key: 'sessions', need: () => ask('sessions'), run: () => number('Wie oft trainierst du pro Woche?', 'Einheiten', 'sessions', false) },
    { key: 'goal', need: () => ask('goal'), run: () => choice('Was ist dein Ziel?', '', goalOptions(), 'goal') },
  ];
  let i = 0; // nächster Schritt
  let cur = -1; // gerade angezeigter Schritt
  // Früher Abbruch bei Besonderheiten oder Minderjährigkeit: dann werden keine weiteren Körperdaten abgefragt.
  const stopEarly = () => safety && (NR.SAFETY_FLAGS.some((k) => safety[k] && k !== 'bariatric') || (safety.bariatric && p.bariatricPhase === '0-1') || (Number.isInteger(p.age) && p.age >= NR.NUTRITION_LIMITS.age.min && p.age < NR.NUTRITION_RULES.adultAge));
  const next = () => {
    while (i < steps.length && !steps[i].need()) i++;
    if (i < steps.length && !stopEarly()) { cur = i; return steps[i++].run(); }
    return result();
  };
  // Zähler = tatsächlich gestellte Fragen (übersprungene bekannte Angaben zählen nicht mit).
  const header = (title, hint) => {
    const active = steps.filter((x) => x.need());
    const pos = steps.slice(0, cur + 1).filter((x) => x.need()).length;
    return h('div', { class: 'stack' },
      h('div', { class: 'small muted', 'data-q-pos': String(pos), 'data-q-total': String(active.length) }, `Frage ${pos} von ${active.length}`), h('h2', {}, title), hint ? h('p', { class: 'small muted' }, hint) : null);
  };
  function safetyStep() {
    const sel = new Set(NR.SAFETY_FLAGS.filter((k) => (prev ? prev[k] === true : fromTraining && k === 'pregnant') || (k === 'bariatric' && barHint)));
    const hints = [
      barHint ? 'Früher hast du beim Ernährungsplan eine Schlauchmagen-OP angegeben. Bitte bestätige, ob das zutrifft.' : null,
      tr.phase === 'pregnant' ? 'Im Trainingsfragebogen hast du eine Schwangerschaft angegeben.' : null,
      tr.phase === 'postpartum' ? 'Im Trainingsfragebogen hast du eine Geburt in den letzten 12 Monaten angegeben. Falls du stillst, wähle bitte „Stillzeit“.' : null,
    ].filter(Boolean);
    const knownText = askAll ? '' : knownSummary(known);
    let noneTapped = false;
    openSheet('Bedarfsrechner', (close) => {
      const wrap = h('div', { class: 'stack' });
      const draw = () => wrap.replaceChildren(
        ...NR.SAFETY_FLAGS.map((k) => h('button', { class: `btn block left choice ${sel.has(k) ? 'sel' : ''}`, onclick: () => { if (sel.has(k)) sel.delete(k); else sel.add(k); noneTapped = false; draw(); } },
          h('span', { class: 'grow' }, NR.SAFETY_LABELS[k]), sel.has(k) ? '✓' : '')),
        h('button', { class: `btn block left choice ${noneTapped ? 'sel' : ''}`, onclick: () => { sel.clear(); noneTapped = true; draw(); } }, 'Nichts davon'));
      draw();
      return h('div', { class: 'stack' }, header('Trifft etwas davon auf dich zu?', 'Nur damit AZM weiß, ob automatische Ziele passen. Details oder Diagnosen brauchen wir nicht.'),
        knownText ? h('p', { class: 'small muted', 'data-known': Object.keys(known.values).join(' ') }, `Schon bekannt: ${knownText}. Das fragen wir nicht noch einmal.`) : null,
        hints.map((x) => h('p', { class: 'small warn safety-hint' }, x)), wrap,
        h('button', { class: 'btn primary block', onclick: () => {
          if (!sel.size && !noneTapped) return toast('Bitte wähle „Nichts davon“ oder was zutrifft.');
          safety = Object.fromEntries(NR.SAFETY_FLAGS.map((k) => [k, sel.has(k)]));
          close(); reconcileSafety();
        } }, 'Weiter'));
    });
  }
  // Gezielte Rückfragen, wenn die Antwort früheren oder anderen Angaben widerspricht. Nichts wird still übernommen.
  function confirmAsk(title, text, options) {
    openSheet('Bitte kurz bestätigen', (close) => h('div', { class: 'stack reconfirm', 'data-topic': title }, h('h2', {}, title), h('p', { class: 'small' }, text),
      options.map(([label, sub, fn]) => h('button', { class: 'btn block left choice', onclick: () => { close(); fn(); } },
        h('span', { class: 'grow' }, h('div', {}, label), sub ? h('div', { class: 'small muted' }, sub) : null)))));
  }
  function reconcileSafety() {
    if (barHint && !safety.bariatric && reviewed.bariatric == null) {
      return confirmAsk('Schlauchmagen-OP', 'Früher hast du beim Ernährungsplan eine Schlauchmagen-OP angegeben. Jetzt hast du sie nicht ausgewählt. Was stimmt?', [
        ['Ich hatte eine solche OP', null, () => { safety.bariatric = true; reconcileSafety(); }],
        ['Ich hatte keine Schlauchmagen- oder andere Adipositas-OP', 'Die frühere Angabe bleibt gespeichert, wird aber als geprüft markiert.', () => { reviewed.bariatric = Date.now(); reconcileSafety(); }],
      ]);
    }
    if (tr.phase === 'pregnant' && !safety.pregnant) {
      return confirmAsk('Schwangerschaft', 'Im Trainingsfragebogen hast du eine Schwangerschaft angegeben, hier nicht. Was stimmt aktuell?', [
        ['Ich bin schwanger', null, () => { safety.pregnant = true; reconcileSafety(); }],
        ['Ich bin nicht (mehr) schwanger', 'Der Trainingsfragebogen fragt beim nächsten Mal neu danach.', () => { tr.phase = null; state.aiPlanAnswers = { ...state.aiPlanAnswers, phase: null }; save({ silent: true }); reconcileSafety(); }],
      ]);
    }
    if ((tr.phase === 'none' || tr.phase === 'not_applicable') && safety.pregnant) {
      return confirmAsk('Schwangerschaft', 'Im Trainingsfragebogen hast du keine Schwangerschaft angegeben, hier schon. Was stimmt aktuell?', [
        ['Ich bin schwanger', 'Wird auch im Trainingsfragebogen vermerkt. Bitte lass deinen Trainingsplan dann neu erstellen.', () => { tr.phase = 'pregnant'; state.aiPlanAnswers = { ...state.aiPlanAnswers, phase: 'pregnant' }; save({ silent: true }); reconcileSafety(); }],
        ['Ich bin nicht schwanger', null, () => { safety.pregnant = false; reconcileSafety(); }],
      ]);
    }
    next();
  }
  function checkAgeAgainstTraining() {
    const g = HC.AGE_GROUPS[tr.age] ? String(tr.age) : null;
    if (!g || HC.ageGroupOf(p.age) === g) return next();
    confirmAsk('Alter', `Im Trainingsfragebogen steht „${HC.AGE_GROUP_LABELS[g]}“, hier hast du ${p.age} eingegeben. Was stimmt?`, [
      [`${p.age} stimmt`, 'Die Altersgruppe im Trainingsfragebogen wird angepasst.', () => { state.aiPlanAnswers = { ...state.aiPlanAnswers, age: HC.ageGroupOf(p.age) }; save({ silent: true }); next(); }],
      ['Alter korrigieren', null, () => { i = cur; next(); }],
    ]);
  }
  function choice(title, hint, opts, key) {
    openSheet('Bedarfsrechner', (close) => h('div', { class: 'stack' }, header(title, hint),
      opts.map(([v, label, sub]) => h('button', { class: `btn block left choice ${p[key] === v ? 'sel' : ''}`, onclick: () => { p[key] = v; close(); next(); } },
        h('span', { class: 'grow' }, h('div', {}, label), sub ? h('div', { class: 'small muted' }, sub) : null)))));
  }
  function number(title, unit, key, decimals) {
    const lim = NR.NUTRITION_LIMITS[key];
    openSheet('Bedarfsrechner', (close) => {
      const input = h('input', { class: 'big-input', type: 'text', inputmode: decimals ? 'decimal' : 'numeric', value: p[key] == null ? '' : String(p[key]).replace('.', ',') });
      setTimeout(() => { input.focus(); input.select(); }, 50);
      const ok = () => {
        const raw = input.value.trim().replace(',', '.');
        if (!raw) return toast('Bitte einen Wert eingeben');
        const v = Number(raw);
        if (!Number.isFinite(v)) return toast('Bitte eine Zahl eingeben');
        if (!decimals && !Number.isInteger(v)) return toast('Bitte eine ganze Zahl eingeben');
        if (v < lim.min || v > lim.max) return toast(`Bitte einen Wert von ${String(lim.min).replace('.', ',')} bis ${lim.max} ${unit} eingeben`);
        p[key] = v; close();
        if (key === 'age') return checkAgeAgainstTraining();
        next();
      };
      input.addEventListener('keydown', (e) => e.key === 'Enter' && ok());
      return h('div', { class: 'stack' }, header(title), h('div', { class: 'row' }, input, h('span', { class: 'unit' }, unit)),
        h('button', { class: 'btn primary block', onclick: ok }, 'Weiter'));
    });
  }
  function result() {
    // Profil mit den eben bestätigten Angaben speichern (die Tagesziele bleiben unverändert, bis übernommen wird).
    n.profile = { ...p, safety: { ...safety, confirmedAt: Date.now(), ...(Object.keys(reviewed).length ? { reviewed } : {}) }, rules: NR.NUTRITION_RULES_VERSION, at: Date.now() };
    save();
    // P0.1d: Lage erneut prüfen, bevor automatische Ziele berechnet und angezeigt werden.
    if (targetsBlocked()) return;
    // Gleiche Prüfregeln wie bisher (Sonderfälle, Minderjährige, BMI-/Altersregeln, Schlauchmagen) – unverändert.
    const r = NR.assessNutrition(p, { ...safety, confirmed: true });
    if (!r.ok) return resultBlocked(r);
    // Schlauchmagen-Modus bleibt ein eigener, fachlich begleiteter Modus mit Phasenzielen (keine Engine-Ziele).
    if (r.bariatric || !engineOn()) return resultLegacy(r);
    loadModel().then((m) => (m ? resultModel() : resultBlocked({ code: 'SAFETY_BLOCKED', reasons: [{ message: 'Das Tagesziel kann gerade nicht berechnet werden. Bitte versuche es gleich noch einmal.' }], alternatives: [] })));
  }
  /** Ergebnis aus dem einen Modell: EIN Tagesziel für heute, Wochenwerte nur aufklappbar. */
  function resultModel() {
    const s = NUI.settings();
    const m = NUI.model(s);
    if (!m.ok) {
      const reasons = [{ message: m.text || 'Für deine Angaben berechnet AZM gerade kein automatisches Tagesziel.' }];
      return resultBlocked({ code: m.code, reasons, alternatives: m.alternatives || [] });
    }
    const rec = NUI.targetsRecord(m, s);
    const bt = rec.origin.byDayType;
    const kind = rec.origin.dayTypes[S.weekdayIndex()];
    const a = s.activity;
    const goalName = GOALS.find((g) => g[0] === s.goal)[1];
    openSheet('Dein Tagesziel', (close) => h('div', { class: 'stack', 'data-code': 'N1_MODEL_RESULT', 'data-kcal': String(rec.kcal) },
      h('div', { class: 'row between' }, h('strong', { class: 'big' }, `${rec.kcal.toLocaleString('de-DE')} kcal`),
        h('span', { class: 'small muted' }, `heute · ${kind === 'training' ? 'Trainingstag' : 'Ruhetag'} · Schätzung`)),
      h('div', { class: 'stats four' }, MACROS.map(([k, , u], j) => h('div', { class: 'stat' }, h('strong', {}, `${rec[k]}`), h('span', { class: 'muted small' }, `${u} ${['', 'Eiweiß', 'KH', 'Fett'][j]}`)))),
      h('p', { class: 'small', 'data-reason': '1' }, `Warum? Grundumsatz ${m.energy.bmr.toLocaleString('de-DE')} kcal aus Größe, Gewicht, Alter und Geschlecht, mal ${String(m.energy.pal).replace('.', ',')} für Alltag und Training${a ? ` (${ACTIVITY.find((x) => x[0] === a.activity)[1].toLowerCase()}, ${a.sessions} Trainingstage${a.sessionsSource === 'engine' || a.sessionsSource === 'custom' ? ' laut Plan' : ''})` : ''}, angepasst an dein Ziel „${goalName}“.`),
      h('details', { class: 'small' }, h('summary', {}, 'Details'),
        bt.training && bt.rest && bt.training.kcal !== bt.rest.kcal ? h('p', { class: 'small muted' }, `Trainingstag ${bt.training.kcal.toLocaleString('de-DE')} kcal, Ruhetag ${bt.rest.kcal.toLocaleString('de-DE')} kcal. AZM stellt jeden Tag automatisch auf den passenden Wert um.`) : h('p', { class: 'small muted' }, 'Jeder Tag hat dasselbe Ziel.'),
        h('p', { class: 'small muted' }, `Im Schnitt ${rec.origin.avgKcal.toLocaleString('de-DE')} kcal pro Tag. Eiweiß, Fett und Kohlenhydrate richten sich nach deinem Gewicht und Ziel.`)),
      h('p', { class: 'small muted' }, 'Schätzung, kein Messwert und keine ärztliche Beratung.'),
      h('button', { class: 'btn primary block big', 'data-action': 'calc-apply', onclick: () => {
        const access = SG.nutritionAccess(state, 'targets');
        if (access.blocked) { close(); SG.showNutritionBlock(access); return; }
        n.targets = NUI.targetsRecord(m, s); save(); close(); rerender();
      } }, 'Als Tagesziel übernehmen'),
      h('button', { class: 'btn ghost block', 'data-action': 'calc-edit-all', onclick: () => { close(); runQuestionnaire({ all: true }); } }, 'Angaben ändern')));
  }
  function resultLegacy(r) {
    const t = r.targets;
    openSheet('Dein geschätzter Bedarf', (close) => h('div', { class: 'stack' },
      h('p', { class: 'small muted' }, `Geschätzter Grundumsatz ${r.estimate.bmr} kcal · geschätzter Gesamtbedarf ${r.estimate.tdee} kcal${r.estimate.deficit ? ` · Defizit ${r.estimate.deficit} kcal` : ''} · Ziel: ${GOALS.find((g) => g[0] === p.goal)[1]}`),
      h('div', { class: 'stats four' }, MACROS.map(([k, , u], j) => h('div', { class: 'stat' }, h('strong', {}, `${t[k]}`), h('span', { class: 'muted small' }, `${u} ${['', 'Eiweiß', 'KH', 'Fett'][j]}`)))),
      r.bariatric ? h('div', { class: 'stack', 'data-code': 'BARIATRIC_MODE' },
        h('p', { class: 'small' }, h('strong', {}, `Schlauchmagen-Modus · Trinken: mindestens ${r.bariatric.fluidMl / 1000} Liter am Tag`)),
        r.notes.map((x) => h('p', { class: 'small' }, x)),
        h('p', { class: 'small muted' }, `Eiweiß nach deinem Idealgewicht (${r.bariatric.idealWeight} kg, mindestens 60 g), Fett 30 % der Kalorien, Rest Kohlenhydrate. Vorgaben deines Ärzte- oder Ernährungsteams haben immer Vorrang. Keine medizinische Beratung.`))
        : [r.notes.map((x) => h('p', { class: 'small warn' }, x)),
          h('p', { class: 'small muted' }, 'Das ist eine Schätzung, kein Messwert: Grundumsatz nach der Mifflin-St-Jeor-Formel, mal einem Faktor für Alltag und Training. Eiweiß ca. 2 g pro kg, Fett mind. 25 % der Kalorien, der Rest Kohlenhydrate. Keine medizinische Beratung.')],
      h('button', { class: 'btn primary block big', onclick: () => {
        n.targets = { ...t, source: 'calc', rules: NR.NUTRITION_RULES_VERSION, at: Date.now(), ...(r.bariatric ? { bariatric: true } : {}) };
        save(); close(); rerender();
      } }, 'Als Tagesziel übernehmen')));
  }
  function resultBlocked(r) {
    const own = ['NOT_SUPPORTED', 'TARGET_TOO_LOW', 'MACROS_INCONSISTENT', 'BARIATRIC_EARLY', 'SAFETY_BLOCKED', 'MINOR'].includes(r.code);
    openSheet(TITLES[r.code] || 'Kein automatisches Ziel', (close) => h('div', { class: 'stack', 'data-code': r.code },
      r.reasons.map((x) => h('p', {}, x.message)),
      (r.alternatives || []).includes('keep') ? h('button', { class: 'btn primary block', onclick: () => { p.goal = 'keep'; close(); result(); } }, 'Mit „Gewicht halten“ berechnen') : null,
      own ? h('p', { class: 'small muted' }, 'Wenn dein Ärzte- oder Ernährungsteam dir Werte vorgegeben hat, kannst du sie als eigene Tagesziele eintragen. Eigene Werte werden nicht für den KI-Ernährungsplan verwendet.') : null,
      own ? h('button', { class: 'btn block', onclick: () => { close(); editTargets(); } }, 'Eigene Werte eintragen') : null,
      n.targets ? h('p', { class: 'small muted' }, 'Deine bisherigen Tagesziele bleiben gespeichert, bis du sie änderst.') : null,
      h('button', { class: 'btn ghost block', onclick: () => { close(); rerender(); } }, 'Schließen')));
  }
  next();
}

/** Eigene Tagesziele (z. B. vom Ärzte- oder Ernährungsteam). Nur mathematisch geprüft, keine Freigabe für die KI. */
export function editTargets() {
  const t = N().targets || {};
  openSheet('Eigene Tagesziele', (close) => {
    const inputs = {};
    const labels = { kcal: 'Kalorien (kcal), Pflicht', protein: 'Eiweiß (g), Pflicht', carbs: 'Kohlenhydrate (g), optional', fat: 'Fett (g), optional' };
    return h('div', { class: 'stack' },
      h('p', { class: 'small muted' }, 'Zum Beispiel Werte von deinem Ärzte- oder Ernährungsteam. Eigene Werte werden nicht für den KI-Ernährungsplan verwendet.'),
      MACROS.map(([k]) => h('label', { class: 'field' }, h('span', { class: 'small muted' }, labels[k]),
        inputs[k] = h('input', { class: 'text-input', type: 'text', inputmode: 'numeric', 'data-k': k, value: t[k] == null ? '' : t[k] }))),
      h('button', { class: 'btn primary block', onclick: () => {
        const nt = {};
        for (const [k, label] of MACROS) {
          const raw = inputs[k].value.trim().replace(',', '.');
          if (raw === '') { nt[k] = null; continue; }
          const v = Number(raw);
          // Vorzeichen und Gültigkeit VOR dem Runden prüfen: −0,4 darf nicht zu 0 werden.
          if (!Number.isFinite(v)) return toast(`${label}: keine gültige Zahl.`);
          if (v < 0 || Object.is(v, -0) || raw.startsWith('-')) return toast(`${label}: darf nicht negativ sein.`);
          nt[k] = Math.round(v);
        }
        const c = NR.checkTargets(nt, 'manual');
        if (!c.ok) return toast(c.issues[0].message);
        N().targets = { ...nt, source: 'manual', at: Date.now() }; save(); close(); rerender();
      } }, 'Speichern'),
      h('button', { class: 'btn block', onclick: () => { close(); runQuestionnaire(); } }, 'Bedarfsrechner neu starten'));
  });
}

/** Hinweis, wenn gespeicherte Ziele nicht nach den aktuellen Regeln geprüft sind. Ändert nichts von selbst. */
function targetsNotice(hasUpdate = false) {
  const s = targetsStatus();
  if (!['unchecked', 'outdated', 'invalid'].includes(s.status)) return null;
  // Mit dem einen Modell ersetzt der Vorschlag „Tagesziel aktualisieren“ (oben) den Hinweis auf ältere Ziele.
  if (hasUpdate && s.status !== 'invalid') return null;
  const text = s.status === 'unchecked' ? 'Deine Tagesziele stammen aus einer früheren Version und sind noch nicht nach den neuen Regeln geprüft.'
    : s.status === 'outdated' ? 'Deine Tagesziele passen nicht mehr zu deinen Angaben im Bedarfsrechner.'
    : 'Deine Tagesziele passen rechnerisch nicht zusammen.';
  return h('div', { class: 'card stack targets-notice', 'data-status': s.status }, h('strong', {}, '⚠️ Tagesziele prüfen'), h('p', { class: 'small' }, text),
    s.issues.slice(0, 2).map((x) => h('p', { class: 'small muted' }, x.message)),
    h('button', { class: 'btn primary block', onclick: runQuestionnaire }, 'Bedarf neu berechnen'),
    s.status === 'unchecked' ? h('button', { class: 'btn block', onclick: () => { N().targets = { ...N().targets, source: 'manual', at: Date.now() }; save(); rerender(); toast('Als eigene Werte gespeichert'); } }, 'Als eigene Werte behalten') : null,
    s.status !== 'unchecked' ? h('button', { class: 'btn block', onclick: editTargets }, 'Eigene Werte eintragen') : null);
}

// ---------------- Ansicht ----------------
let viewDay = null;

export function renderFood() {
  const n = N();
  const k = viewDay || dayKey();
  const isToday = k === dayKey();
  const isFuture = k > dayKey();
  const maxD = new Date(); maxD.setDate(maxD.getDate() + 6); const maxDay = dayKey(maxD);
  const entries = dayEntries(k);
  const sum = intakeOf(k);
  const suppList = suppEntries(k);
  const shift = (d) => { const x = new Date(k + 'T12:00'); x.setDate(x.getDate() + d); viewDay = dayKey(x) === dayKey() ? null : dayKey(x); rerender(); };
  const tmr = new Date(); tmr.setDate(tmr.getDate() + 1);

  const page = h('div', { class: 'page' },
    h('div', { class: 'top' },
      h('button', { class: 'btn icon', onclick: () => shift(-1) }, '‹'),
      h('h1', { class: 'grow center' }, isToday ? 'Essen heute' : k === dayKey(tmr) ? 'Essen morgen' : new Date(k + 'T12:00').toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' })),
      h('button', { class: 'btn icon', disabled: isFuture && k >= maxDay, onclick: () => shift(1) }, '›')));

  if (isFuture) {
    page.append(M.foodCard(k),
      h('p', { class: 'small muted center' }, 'Vorschau aus deinem Ernährungsplan. Eintragen kannst du ab dem jeweiligen Tag.'),
      h('button', { class: 'btn block', onclick: () => M.showShopping() }, '🛒 Einkaufsliste & Woche'));
    return page;
  }

  // Höchstens EIN Vorschlag mit Begründung (Coach beim Essen), nur für heute.
  const sug = isToday ? coachSuggestion() : null;
  if (sug) page.append(coachCard(sug));

  if (!n.targets) {
    page.append(h('div', { class: 'card accent stack' }, h('h2', {}, 'Wie viel solltest du essen?'),
      h('p', { class: 'muted small' }, 'Ein paar kurze Fragen, dann kennst du deinen geschätzten Bedarf an Kalorien, Eiweiß, Kohlenhydraten und Fett.'),
      h('button', { class: 'btn primary block big', onclick: () => runQuestionnaire() }, 'Bedarf ermitteln')));
  }

  const notice = targetsNotice(!!sug && sug.kind === 'update');
  if (notice) page.append(notice);
  const t = n.targets;
  const tt = isToday ? todayTarget() : null;
  page.append(h('div', { class: 'card stack', 'data-code': 'DAY_TARGET', onclick: t ? editTargets : null },
    tt ? h('div', { class: 'stack day-target-head', 'data-today-kind': tt.kind },
      h('div', { class: 'row between' }, h('span', { class: 'small strong' }, 'Tagesziel heute'),
        h('span', { class: 'small muted' }, tt.kind === 'manual' ? 'eigene Werte' : tt.kind === 'training' ? 'Trainingstag' : 'Ruhetag')),
      h('p', { class: 'small muted', 'data-target-reason': '1' }, tt.reason)) : null,
    MACROS.map(([key, label, unit]) => {
      const val = r0(sum[key]);
      // Fehlendes optionales Ziel (null) heißt „nicht festgelegt“, nicht 0 g.
      const goal = t && typeof t[key] === 'number' && Number.isFinite(t[key]) ? t[key] : null;
      const set = goal !== null;
      const pct = set && goal > 0 ? Math.min(100, (val / goal) * 100) : 0;
      const over = set && val > goal * 1.05;
      return h('div', { class: 'macro', 'data-k': key, 'data-goal': set ? String(goal) : 'none' },
        h('div', { class: 'row between' }, h('span', { class: key === 'kcal' ? 'strong' : '' }, label),
          h('span', { class: 'small' }, h('strong', {}, val), set ? ` / ${goal} ${unit}` : ` ${unit}`,
            set ? h('span', { class: 'muted' }, ` · ${over ? `+${val - goal}` : `noch ${goal - val}`}`) : t ? h('span', { class: 'muted' }, ' · kein Ziel festgelegt') : null)),
        h('div', { class: 'bar' }, h('div', { class: `fill ${key} ${over ? 'over' : ''}`, style: `width:${pct}%` })));
    })));

  page.append((activityCard && activityCard(k)) || '');
  page.append(M.foodCard(k));
  page.append(waterCard(k));
  page.append(microCard(k, entries));

  page.append(foodSearchCard(k));
  page.append(h('div', { class: 'add-row' },
    h('button', { class: 'btn primary big grow', onclick: () => takePhoto(k) }, '📷 Foto'),
    h('button', { class: 'btn primary big grow', onclick: () => scanFood(k) }, '▥ Code'),
    h('button', { class: 'btn primary big grow', onclick: () => describeText(k) }, '✍️ Text'),
    h('button', { class: 'btn primary big grow', onclick: () => pickRecent(k) }, '↺ Nochmal')));

  for (const [m, label] of Object.entries(MEALS)) {
    const list = entries.filter((e) => e.meal === m);
    if (!list.length) continue;
    const mt = list.reduce((a, e) => a + totals(e.items, e.factor).kcal, 0);
    page.append(h('div', { class: 'card stack' },
      h('div', { class: 'row between' }, h('h2', {}, label), h('span', { class: 'muted small' }, `${r0(mt)} kcal`)),
      list.map((e) => entryRow(e))));
  }
  if (suppList.length) {
    const st = suppList.reduce((a, x) => a + (Number(x.m.kcal) || 0), 0);
    page.append(h('div', { class: 'card stack' },
      h('div', { class: 'row between' }, h('h2', {}, '💊 Supplemente'), h('span', { class: 'muted small' }, `${r0(st)} kcal`)),
      suppList.map(({ sp, m }) => h('div', { class: 'list-row plain' },
        h('span', { class: 'thumb ph' }, '💊'),
        h('span', { class: 'grow left' }, h('div', {}, sp.name),
          h('div', { class: 'muted small' }, `${sp.amount ? sp.amount + ' · ' : ''}E ${r0(m.protein || 0)} · K ${r0(m.carbs || 0)} · F ${r0(m.fat || 0)}${m.est ? ' · geschätzt' : ''}`)),
        h('strong', {}, `${r0(m.kcal || 0)}`))),
      h('p', { class: 'small muted' }, 'Abgehakt auf der Startseite.'),
      h('a', { class: 'btn ghost block', href: '#/supps' }, '💊 Supplemente bearbeiten / hinzufügen')));
  }
  if (!entries.length && !suppList.length) page.append(h('p', { class: 'muted center small' }, isToday ? 'Noch nichts erfasst. Fotografier einfach deine nächste Mahlzeit.' : 'An diesem Tag wurde nichts erfasst.'));
  const engine = engineSection('food');
  if (engine) page.append(engine);
  return page;
}

function entryRow(e) {
  const t = totals(e.items, e.factor);
  const fav = N().favorites.includes(e.key);
  return h('button', { class: 'list-row', onclick: () => editEntry(e) },
    e.thumb ? h('img', { class: 'thumb', src: e.thumb, alt: '' }) : h('span', { class: 'thumb ph' }, fav ? '★' : '🍽'),
    h('span', { class: 'grow left' }, h('div', {}, e.title),
      h('div', { class: 'muted small' }, `${new Date(e.ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} · E ${r0(t.protein)} · K ${r0(t.carbs)} · F ${r0(t.fat)}`)),
    h('strong', {}, `${r0(t.kcal)}`));
}

// ---------------- Erfassen ----------------
export function entryKey(title, items) {
  return (title + '|' + items.map((i) => `${i.name}:${Math.round(i.grams)}`).join(',')).toLowerCase();
}

function takePhoto(k) {
  if (!C.user) return toast('Für die KI-Erkennung musst du angemeldet sein.');
  const input = h('input', { type: 'file', accept: 'image/*', capture: 'environment' });
  input.addEventListener('change', async () => {
    const file = input.files[0];
    if (!file) return;
    try {
      const { data, thumb } = await shrinkImage(file);
      await analyze({ image: data, mediaType: 'image/jpeg' }, k, thumb);
    } catch (e) { toast('Foto konnte nicht gelesen werden'); }
  });
  input.click();
}

// ---------- Barcode → Open Food Facts ----------
const OFF_MICROS = [['fiber', 'fiber_100g', 1], ['sugar', 'sugars_100g', 1], ['salt', 'salt_100g', 1], ['vitD', 'vitamin-d_100g', 1e6], ['b12', 'vitamin-b12_100g', 1e6],
  ['vitC', 'vitamin-c_100g', 1000], ['magnesium', 'magnesium_100g', 1000], ['zinc', 'zinc_100g', 1000], ['iron', 'iron_100g', 1000], ['calcium', 'calcium_100g', 1000],
  ['potassium', 'potassium_100g', 1000], ['omega3', 'omega-3-fat_100g', 1]];

function scanFood(k) {
  BC.scan((code) => lookupBarcode(code, k));
}

async function lookupBarcode(code, k) {
  openSheet('Suche Produkt …', h('div', { class: 'stack center' }, h('div', { class: 'spinner' }), h('p', { class: 'muted small' }, `Barcode ${code}`)));
  try {
    const fields = 'product_name,product_name_de,brands,nutriments,serving_quantity,quantity';
    const res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=${fields}`);
    const j = res.ok ? await res.json() : null;
    const p = j && j.status === 1 ? j.product : null;
    const nm = p && p.nutriments ? p.nutriments : null;
    const kcal100 = nm ? Number(nm['energy-kcal_100g'] ?? (nm.energy_100g ? nm.energy_100g / 4.184 : NaN)) : NaN;
    if (!p || !Number.isFinite(kcal100)) {
      closeSheet();
      return openSheet('Produkt nicht gefunden', (close) => h('div', { class: 'stack' },
        h('p', {}, p ? 'Für dieses Produkt sind keine Nährwerte hinterlegt.' : `Der Barcode ${code} ist in der freien Datenbank (Open Food Facts) nicht bekannt.`),
        h('button', { class: 'btn primary block', onclick: () => { close(); takePhoto(k); } }, '📷 Stattdessen fotografieren'),
        h('button', { class: 'btn block', onclick: () => { close(); scanFood(k); } }, 'Nochmal scannen')));
    }
    const name = String(p.product_name_de || p.product_name || 'Produkt').trim() + (p.brands ? ` (${String(p.brands).split(',')[0].trim()})` : '');
    const per = (key) => Number(nm[key]) || 0;
    const grams = Math.round(Number(p.serving_quantity) > 0 ? Number(p.serving_quantity) : 100);
    const item = { name, grams, kcal: kcal100 * grams / 100, protein: per('proteins_100g') * grams / 100, carbs: per('carbohydrates_100g') * grams / 100, fat: per('fat_100g') * grams / 100, per100: { kcal: kcal100, protein: per('proteins_100g'), carbs: per('carbohydrates_100g'), fat: per('fat_100g') } };
    const micros = {};
    for (const [key, off, mul] of OFF_MICROS) if (nm[off] != null) micros[key] = Number(nm[off]) * mul * grams / 100;
    const ts = k === dayKey() ? Date.now() : new Date(k + 'T12:00').getTime();
    const entry = { id: S.uid(), ts, date: k, meal: mealFor(ts), title: name, note: `Werte laut Packung (Open Food Facts), ${grams} g${p.serving_quantity ? ' = 1 Portion' : ''}. Menge antippen zum Ändern.`, items: [item], factor: 1, source: 'barcode', barcode: code };
    if (Object.keys(micros).length) { entry.micros = micros; entry.microsKcal = item.kcal; }
    entry.key = entryKey(entry.title, entry.items);
    closeSheet();
    reviewEntry(entry, true);
  } catch (e) {
    closeSheet();
    openSheet('Hat nicht geklappt', h('p', {}, 'Die Produktdatenbank ist gerade nicht erreichbar. Bist du online?'));
  }
}

function describeText(k) {
  if (!C.user) return toast('Für die KI-Erkennung musst du angemeldet sein.');
  openSheet('Was hast du gegessen?', (close) => {
    const ta = h('textarea', { class: 'text-input', rows: 3, placeholder: 'z. B. 200 g Hähnchenbrust, 150 g Reis, etwas Soße' });
    setTimeout(() => ta.focus(), 50);
    return h('div', { class: 'stack' }, ta, h('button', { class: 'btn primary block', onclick: () => {
      const text = ta.value.trim();
      if (!text) return;
      close();
      analyze({ text }, k, null);
    } }, 'Berechnen'));
  });
}

async function analyze(payload, k, thumb) {
  openSheet('KI schaut sich das an …', h('div', { class: 'stack center' }, h('div', { class: 'spinner' }), h('p', { class: 'muted small' }, 'Das dauert meist 5 bis 15 Sekunden.')));
  try {
    const { data, error } = await C.client.functions.invoke('analyze-food', { body: payload });
    if (error) {
      let msg = `Die KI ist gerade nicht erreichbar. (${error.message || 'unbekannt'})`;
      try { const j = await error.context.json(); if (j.error) msg = j.error; } catch (e) { /* ignorieren */ }
      if (error.context && error.context.status === 404) msg = 'Die Funktion „analyze-food“ ist in Supabase nicht angelegt.';
      throw new Error(msg);
    }
    if (!data.is_food || !data.items?.length) throw new Error('Auf dem Foto wurde kein Essen erkannt.');
    const ts = k === dayKey() ? Date.now() : new Date(k + 'T12:00').getTime();
    const entry = { id: S.uid(), ts, date: k, meal: mealFor(ts), title: data.title, note: data.note, items: data.items, factor: 1, thumb, source: payload.image ? 'photo' : 'text' };
    if (data.micros) { entry.micros = data.micros; entry.microsKcal = totals(data.items).kcal; }
    entry.key = entryKey(entry.title, entry.items);
    closeSheet();
    reviewEntry(entry, true);
  } catch (e) {
    openSheet('Erkennung hat nicht geklappt', h('div', { class: 'stack' },
      h('p', {}, e.message || 'Fehler bei der Erkennung'),
      h('p', { class: 'small muted' }, 'Schick mir gern einen Screenshot davon.')));
  }
}

/** Ergebnis prüfen: Portion mit + und − anpassen, dann speichern. */
function reviewEntry(entry, isNew) {
  const draw = (wrap) => {
    const t = totals(entry.items, entry.factor);
    const put = (...nodes) => wrap.replaceChildren(...nodes.flat(Infinity).filter(Boolean));
    put(
      entry.thumb ? h('img', { class: 'review-img', src: entry.thumb, alt: '' }) : null,
      h('h2', { onclick: () => renameEntry(entry, () => draw(wrap)) }, entry.title, ' ✎'),
      entry.note ? h('p', { class: 'small muted' }, entry.note) : null,
      h('div', { class: 'stats four' }, MACROS.map(([k, , u], i) => h('div', { class: 'stat' }, h('strong', {}, r0(t[k])), h('span', { class: 'muted small' }, `${u} ${['', 'Eiweiß', 'KH', 'Fett'][i]}`)))),
      h('div', { class: 'group-label' }, 'Portion'),
      h('div', { class: 'stepper wide' },
        h('button', { class: 'sbtn', onclick: () => { entry.factor = Math.max(0.25, +(entry.factor - 0.25).toFixed(2)); draw(wrap); } }, '−'),
        h('div', { class: 'sval' }, h('span', {}, `${Math.round(entry.factor * 100)} %`), h('small', {}, 'der geschätzten Menge')),
        h('button', { class: 'sbtn', onclick: () => { entry.factor = +(entry.factor + 0.25).toFixed(2); draw(wrap); } }, '+')),
      h('div', { class: 'group-label' }, 'Bestandteile (antippen zum Ändern)'),
      entry.items.map((it, i) => h('button', { class: 'list-row', onclick: () => editItem(entry, i, () => draw(wrap)) },
        h('span', { class: 'grow left' }, h('div', {}, it.name), h('div', { class: 'muted small' }, `${r0(it.grams * entry.factor)} g · E ${r0(it.protein * entry.factor)} · K ${r0(it.carbs * entry.factor)} · F ${r0(it.fat * entry.factor)}`)),
        h('strong', {}, r0(it.kcal * entry.factor)))),
      h('div', { class: 'group-label' }, 'Mahlzeit'),
      h('div', { class: 'chips' }, Object.entries(MEALS).map(([m, l]) => h('button', { class: `chip ${entry.meal === m ? 'sel' : ''}`, onclick: () => { entry.meal = m; draw(wrap); } }, l))),
      h('button', { class: 'btn primary block big', onclick: () => {
        const log = N().log;
        if (isNew) log.push(entry);
        entry.updatedAt = Date.now();
        pruneThumbs();
        save(); closeSheet(); rerender(); toast('Gespeichert');
      } }, isNew ? 'Speichern' : 'Fertig'),
      h('div', { class: 'row gap' },
        h('button', { class: 'btn small grow', onclick: () => { toggleFav(entry); draw(wrap); } }, N().favorites.includes(entry.key) ? '★ Favorit' : '☆ Als Favorit'),
        !isNew && h('button', { class: 'btn small danger grow', onclick: () => confirmSheet('Eintrag löschen?', entry.title, 'Löschen', () => { entry.deleted = true; entry.updatedAt = Date.now(); save(); rerender(); }, true) }, 'Löschen')));
  };
  openSheet(isNew ? 'Erkannt' : 'Eintrag', () => { const wrap = h('div', { class: 'stack' }); draw(wrap); return wrap; });
}

const editEntry = (e) => reviewEntry(e, false);

/** Vorschaubilder nur 14 Tage behalten, damit die gesicherten Daten klein bleiben. */
function pruneThumbs() {
  const limit = Date.now() - 14 * 86400000;
  for (const e of N().log) if (e.thumb && e.ts < limit) delete e.thumb;
}

function renameEntry(entry) {
  askText('Name der Mahlzeit', entry.title, (v) => { if (v) entry.title = v; reopenReview(entry); });
}

function editItem(entry, i, done) {
  const it = entry.items[i];
  askNumber(`${it.name}: Menge in g`, r0(it.grams * entry.factor), (g) => {
    if (g == null) return;
    const base = it.grams * entry.factor;
    if (g === 0) entry.items.splice(i, 1);
    else if (base > 0) {
      const f = g / base;
      for (const k of ['grams', 'kcal', 'protein', 'carbs', 'fat']) it[k] = it[k] * f;
    }
    reopenReview(entry, done);
  }, { unit: 'g', decimals: false });
}

function reopenReview(entry) {
  const isNew = !N().log.includes(entry);
  reviewEntry(entry, isNew);
}

function toggleFav(entry) {
  const f = N().favorites;
  const i = f.indexOf(entry.key);
  if (i >= 0) f.splice(i, 1); else f.push(entry.key);
  if (N().log.includes(entry)) save();
}

/** Frühere Einträge zum erneuten Eintragen: Favoriten zuerst, dann die häufigsten. */
function pickRecent(k) {
  const seen = new Map();
  for (const e of [...N().log].reverse()) {
    if (e.deleted) continue;
    const x = seen.get(e.key);
    if (x) x.count++; else seen.set(e.key, { e, count: 1 });
  }
  const favs = N().favorites;
  const list = [...seen.values()].sort((a, b) => (favs.includes(b.e.key) - favs.includes(a.e.key)) || b.count - a.count || b.e.ts - a.e.ts).slice(0, 40);
  openSheet('Nochmal essen', (close) => h('div', { class: 'stack list' },
    list.length ? list.map(({ e, count }) => {
      const t = totals(e.items, e.factor);
      return h('button', { class: 'list-row', onclick: () => {
        const ts = k === dayKey() ? Date.now() : new Date(k + 'T12:00').getTime();
        const copy = { ...JSON.parse(JSON.stringify(e)), id: S.uid(), ts, date: k, meal: mealFor(ts), updatedAt: Date.now() };
        N().log.push(copy); save(); close(); rerender(); toast(`${e.title} eingetragen`);
      } },
        e.thumb ? h('img', { class: 'thumb', src: e.thumb, alt: '' }) : h('span', { class: 'thumb ph' }, favs.includes(e.key) ? '★' : '🍽'),
        h('span', { class: 'grow left' }, h('div', {}, e.title), h('div', { class: 'muted small' }, `${count}× gegessen · ${fmtDate(e.ts)}`)),
        h('strong', {}, `${r0(t.kcal)}`));
    }) : h('p', { class: 'muted' }, 'Noch keine früheren Einträge.')));
}

// ---------------- Lebensmittel suchen (ohne KI, AZM 2.0.4) ----------------
// Suche in der freigegebenen Lebensmitteldatenbank (js/nutrition-engine/foods.data.js, BLS/USDA). Favoriten und
// zuletzt gegessene Lebensmittel zuerst. Eintrag in derselben Form wie Foto/Barcode (items mit kcal und Makros).
const SEARCH_SHOWN = 5;
/** Zuletzt gegessene (neueste zuerst) und als Favorit markierte Lebensmittel aus dem Tagebuch. */
function knownFoods() {
  const recentIds = []; const favoriteIds = []; const lastGrams = new Map();
  const favs = N().favorites;
  for (const e of [...N().log].sort((a, b) => b.ts - a.ts)) {
    if (e.deleted || typeof e.foodId !== 'string') continue;
    if (!recentIds.includes(e.foodId)) recentIds.push(e.foodId);
    if (!lastGrams.has(e.foodId) && e.items && e.items[0]) lastGrams.set(e.foodId, Math.round(e.items[0].grams * (e.factor || 1)));
    if (favs.includes(e.key) && !favoriteIds.includes(e.foodId)) favoriteIds.push(e.foodId);
  }
  return { recentIds, favoriteIds, lastGrams };
}

function foodSearchCard(k) {
  const input = h('input', { class: 'text-input', type: 'search', placeholder: 'Lebensmittel suchen', 'aria-label': 'Lebensmittel suchen', autocomplete: 'off', enterkeyhint: 'search', 'data-food-search': '1' });
  const results = h('div', { class: 'stack', 'data-food-results': '1' });
  let all = false;
  const draw = () => {
    const q = input.value.trim();
    const kn = knownFoods();
    const list = FD.searchFoods(q, { favoriteIds: kn.favoriteIds, recentIds: kn.recentIds, limit: 40 });
    const shown = all ? list : list.slice(0, SEARCH_SHOWN);
    const nodes = [];
    if (!q && list.length) nodes.push(h('div', { class: 'group-label' }, 'Zuletzt gegessen'));
    if (!q && !list.length && document.activeElement === input) nodes.push(h('p', { class: 'small muted' }, 'Tippe ein Lebensmittel, z. B. Haferflocken, Banane oder Magerquark.'));
    if (q && !list.length) nodes.push(h('p', { class: 'small muted', 'data-code': 'FOOD_NOT_FOUND' }, 'Nichts gefunden. Versuch ein anderes Wort oder nutze Foto, Code oder Text.'));
    for (const f of shown) {
      const fav = kn.favoriteIds.includes(f.id);
      nodes.push(h('button', { class: 'list-row', 'data-food-id': f.id, onclick: () => pickFoodAmount(f, k) },
        h('span', { class: 'thumb ph' }, fav ? '★' : kn.recentIds.includes(f.id) ? '↺' : '🍽'),
        h('span', { class: 'grow left' }, h('div', {}, f.name_de), h('div', { class: 'muted small' }, `${r0(f.per100g.kcal)} kcal je 100 g · E ${r0(f.per100g.protein)} · K ${r0(f.per100g.carbs)} · F ${r0(f.per100g.fat)}`)),
        h('span', { class: 'muted' }, '›')));
    }
    if (list.length > shown.length) nodes.push(h('button', { class: 'btn ghost block small', 'data-more': '1', onclick: () => { all = true; draw(); } }, `Mehr anzeigen (${list.length - shown.length})`));
    results.replaceChildren(...nodes);
  };
  input.addEventListener('input', () => { all = false; draw(); });
  input.addEventListener('focus', draw);
  draw();
  return h('div', { class: 'card stack', 'data-code': 'FOOD_SEARCH' }, input, results);
}

const FOOD_SOURCE = { USDA_SR28: 'USDA', BLS_4_0: 'BLS' };
/** Menge wählen und eintragen. @param {any} food @param {string} k @param {number} [grams] @param {string} [meal] */
function pickFoodAmount(food, k, grams, meal) {
  const steps = FD.portionSteps(food);
  const last = knownFoods().lastGrams.get(food.id);
  let g = grams || last || steps.start;
  const ts = k === dayKey() ? Date.now() : new Date(k + 'T12:00').getTime();
  let m = meal || mealFor(ts);
  const chips = [...new Set([...(last ? [last] : []), ...steps.chips])].sort((a, b) => a - b);
  const draw = (wrap) => {
    const { item } = FD.foodLogItem(food, g);
    wrap.replaceChildren(...[
      h('h2', {}, food.name_de),
      h('div', { class: 'stats four', 'data-food-totals': '1' }, MACROS.map(([key, , u], i) => h('div', { class: 'stat' }, h('strong', { 'data-k': key }, r0(item[key])), h('span', { class: 'muted small' }, `${u} ${['', 'Eiweiß', 'KH', 'Fett'][i]}`)))),
      h('div', { class: 'group-label' }, 'Menge'),
      h('div', { class: 'stepper wide' },
        h('button', { class: 'sbtn', 'aria-label': 'weniger', onclick: () => { g = Math.max(steps.step, g - steps.step); draw(wrap); } }, '−'),
        h('button', { class: 'sval', 'data-grams': String(g), onclick: () => askNumber(`${food.name_de}: Menge in g`, g, (v) => pickFoodAmount(food, k, v > 0 ? Math.min(3000, Math.round(v)) : g, m), { unit: 'g', decimals: false }) },
          h('span', {}, `${g} g`), h('small', {}, 'antippen zum Eingeben')),
        h('button', { class: 'sbtn', 'aria-label': 'mehr', onclick: () => { g = Math.min(3000, g + steps.step); draw(wrap); } }, '+')),
      h('div', { class: 'chips' }, chips.map((c) => h('button', { class: `chip ${c === g ? 'sel' : ''}`, 'data-portion': String(c), onclick: () => { g = c; draw(wrap); } }, `${c} g`))),
      h('div', { class: 'group-label' }, 'Mahlzeit'),
      h('div', { class: 'chips' }, Object.entries(MEALS).map(([key, l]) => h('button', { class: `chip ${m === key ? 'sel' : ''}`, onclick: () => { m = key; draw(wrap); } }, l))),
      h('p', { class: 'small muted' }, `Werte aus der Lebensmitteldatenbank (${FOOD_SOURCE[food.provenance && food.provenance.source] || 'Tabelle'}), geschätzt.`),
      h('button', { class: 'btn primary block big', 'data-food-add': '1', onclick: () => addFoodEntry(food, g, k, m) }, 'Eintragen'),
    ]);
  };
  openSheet('Lebensmittel', () => { const wrap = h('div', { class: 'stack', 'data-code': 'FOOD_AMOUNT' }); draw(wrap); return wrap; });
}

function addFoodEntry(food, grams, k, meal) {
  const { item, micros } = FD.foodLogItem(food, grams);
  const ts = k === dayKey() ? Date.now() : new Date(k + 'T12:00').getTime();
  const entry = { id: S.uid(), ts, date: k, meal, title: food.name_de, note: `Werte aus der Lebensmitteldatenbank, ${grams} g. Menge antippen zum Ändern.`, items: [item], factor: 1, source: 'food_db', foodId: food.id, updatedAt: Date.now() };
  if (Object.keys(micros).length) { entry.micros = micros; entry.microsKcal = item.kcal; }
  entry.key = entryKey(entry.title, entry.items);
  N().log.push(entry);
  save(); closeSheet(); rerender(); toast(`${food.name_de} eingetragen`);
}

// ---------------- Bild verkleinern ----------------
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = reject;
    img.src = url;
  });
}

async function shrinkImage(file, maxSize = 1024) {
  const img = await loadImage(file);
  const draw = (max, quality) => {
    const s = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * s);
    c.height = Math.round(img.height * s);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', quality);
  };
  const big = draw(maxSize, 0.8);
  return { data: big.split(',')[1], thumb: draw(72, 0.55) };
}


// ---------- Wasser ----------
const fmtL = (ml) => `${(ml / 1000).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 2 })} l`;
/** Einheitliche Anzeige von Wassermengen (Essen-Tab und Startseite): Liter mit 1–2 Nachkommastellen, z. B. „0,25 l“. */
export const fmtWater = (ml) => fmtL(Math.max(0, Math.round(ml || 0)));
/**
 * Wasserziel und seine Herkunft in einem Satz. Eigener Wert hat Vorrang; sonst etwa 35 ml je kg Körpergewicht
 * (neueste Wiegung, sonst Gewicht aus dem Bedarfsrechner, sonst 80 kg), auf 0,25 l gerundet.
 * @returns {{ml: number, source: 'own'|'bodyweight'|'profile'|'default', text: string}}
 */
export function waterGoalInfo() {
  const n = N();
  if (n.waterGoal) return { ml: n.waterGoal, source: 'own', text: 'Dein eigener Wert. Zum Ändern auf die Zahl tippen.' };
  const bw = latestBodyweight();
  const pw = n.profile && Number.isFinite(n.profile.weight) ? n.profile.weight : null;
  const kg = bw ? bw.kg : pw || 80;
  const ml = Math.round((kg * 35) / 250) * 250; // ca. 35 ml pro kg, auf 250 ml gerundet
  const kgTxt = String(Math.round(kg * 10) / 10).replace('.', ',');
  const text = bw ? `Etwa 35 ml pro kg Körpergewicht (${kgTxt} kg, letzte Wiegung), auf 0,25 l gerundet.`
    : pw ? `Etwa 35 ml pro kg Körpergewicht (${kgTxt} kg aus dem Bedarfsrechner), auf 0,25 l gerundet.`
    : 'Etwa 35 ml pro kg Körpergewicht – ohne eingetragenes Gewicht gerechnet mit 80 kg.';
  return { ml, source: bw ? 'bodyweight' : pw ? 'profile' : 'default', text };
}
export function waterGoal() { return waterGoalInfo().ml; }
function addWater(k, ml) {
  const n = N();
  n.water = { ...(n.water || {}) };
  n.water[k] = Math.max(0, (n.water[k] || 0) + ml);
  // Zeitstempel je Tag: beim Abgleich zweier Geräte gewinnt der zuletzt geänderte Tageswert (nicht der neuere Gesamtstand).
  n.waterAt = { ...(n.waterAt || {}) };
  n.waterAt[k] = Date.now();
  const old = dayKey(new Date(Date.now() - 120 * 864e5));
  for (const key of Object.keys(n.water)) if (key < old) delete n.water[key];
  for (const key of Object.keys(n.waterAt)) if (key < old) delete n.waterAt[key];
  save();
  rerender();
}
function waterCard(k) {
  const info = waterGoalInfo();
  const goal = info.ml;
  const ml = (N().water || {})[k] || 0;
  const pct = Math.min(100, (ml / goal) * 100);
  return h('div', { class: 'card stack water' },
    h('div', { class: 'row between' },
      h('span', { class: 'strong' }, '💧 Wasser'),
      h('button', { class: 'plain small', onclick: () => askNumber('Tagesziel Wasser', goal / 1000, (v) => { if (v) { N().waterGoal = Math.round(v * 1000); save(); rerender(); } }, { unit: 'Liter' }) },
        h('strong', {}, fmtL(ml)), ` / ${fmtL(goal)} `, h('span', { class: 'muted' }, ml >= goal ? '✓ geschafft' : `· noch ${fmtL(goal - ml)}`))),
    h('div', { class: 'bar' }, h('div', { class: `fill water ${ml >= goal ? 'done' : ''}`, style: `width:${pct}%` })),
    h('p', { class: 'small muted', 'data-water-source': info.source }, info.text),
    h('div', { class: 'water-btns' },
      h('button', { class: 'btn', onclick: () => addWater(k, 250) }, '🥛 +250 ml'),
      h('button', { class: 'btn', onclick: () => addWater(k, 500) }, '🍶 +500 ml'),
      h('button', { class: 'btn icon', 'aria-label': 'Rückgängig', disabled: !ml, onclick: () => addWater(k, -250) }, '−')));
}


// ---------- Vitamine & Mineralstoffe ----------
// Richtwerte für Erwachsene (DGE-Referenzwerte, gerundet) – nur zur Orientierung, keine Empfehlung.
export const MICROS = [
  // key, label, unit, Richtwert Mann, Richtwert Frau, Obergrenze statt Ziel
  ['fiber', 'Ballaststoffe', 'g', 30, 30, false],
  ['sugar', 'Zucker', 'g', 50, 50, true],
  ['salt', 'Salz', 'g', 6, 6, true],
  ['vitD', 'Vitamin D', 'µg', 20, 20, false],
  ['b12', 'Vitamin B12', 'µg', 4, 4, false],
  ['vitC', 'Vitamin C', 'mg', 110, 95, false],
  ['magnesium', 'Magnesium', 'mg', 350, 300, false],
  ['zinc', 'Zink', 'mg', 14, 8, false],
  ['iron', 'Eisen', 'mg', 11, 15, false],
  ['calcium', 'Calcium', 'mg', 1000, 1000, false],
  ['potassium', 'Kalium', 'mg', 4000, 4000, false],
  ['omega3', 'Omega-3', 'g', 1.6, 1.1, false],
];
const fmtMicro = (v) => (v >= 100 ? Math.round(v) : v >= 10 ? Math.round(v * 10) / 10 : Math.round(v * 100) / 100).toLocaleString('de-DE');

function entryMicros(e) {
  if (!e.micros) return null;
  const now = totals(e.items, e.factor).kcal;
  const scale = e.microsKcal > 0 ? now / e.microsKcal : (e.factor || 1);
  const out = {};
  for (const [key] of MICROS) out[key] = (e.micros[key] || 0) * scale;
  return out;
}

// Kalorien/Makros der abgehakten Supplemente (pro Einnahme)
const SHAKE_EST = { kcal: 120, protein: 24, carbs: 3, fat: 2 };
export function suppMacroValues(sp) {
  if (sp.macros) return sp.macros;
  if (/protein|whey|shake|casein/i.test(sp.name || '')) return { ...SHAKE_EST, est: true };
  return null;
}
export function suppEntries(k) {
  const date = new Date(k + 'T12:00');
  return (state.supps || []).filter((sp) => S.suppDone(sp.id, date)).map((sp) => ({ sp, m: suppMacroValues(sp) })).filter((x) => x.m && (x.m.kcal || x.m.protein || x.m.carbs || x.m.fat));
}

// Vitamine/Mineralstoffe pro Einnahme: eigene Werte, sonst Schätzung aus Name + Menge (Husseins Plan: D3 5.000 I.E. pro Kapsel)
const capsules = (amount) => { const m = String(amount || '').match(/(\d+)\s*(kapsel|tablette|softgel|caps)/i); return m ? +m[1] : null; };
const mgOf = (amount) => { const m = String(amount || '').match(/(\d+(?:[.,]\d+)?)\s*mg/i); return m ? parseFloat(m[1].replace(',', '.')) : null; };
export function suppMicroValues(sp) {
  if (sp.nutrients && Object.keys(sp.nutrients).length) return sp.nutrients;
  const name = sp.name || ''; const n = capsules(sp.amount); const mg = mgOf(sp.amount);
  if (/d3|vitamin d/i.test(name) && n) return { vitD: 125 * n, est: true };
  if (/zink|zinc/i.test(name) && mg) return { zinc: mg, est: true };
  if (/magnesium/i.test(name) && mg) return { magnesium: mg, est: true };
  if (/omega|fisch(ö|oe)l|fish/i.test(name) && n) return { omega3: 0.5 * n, est: true };
  return null;
}
const NO_MICROS = /kreatin|creatin|protein|whey|shake|casein|eaa|bcaa|koffein|caffeine|booster/i;

function suppMicros(k) {
  const out = {}; const missing = [];
  const date = new Date(k + 'T12:00');
  for (const sp of state.supps || []) {
    if (!S.suppDone(sp.id, date)) continue;
    const v = suppMicroValues(sp);
    if (!v) { if (!NO_MICROS.test(sp.name || '') && !missing.includes(sp.name)) missing.push(sp.name); continue; }
    for (const [key, x] of Object.entries(v)) if (key !== 'est') out[key] = (out[key] || 0) + (Number(x) || 0);
  }
  Object.defineProperty(out, 'missing', { value: missing, enumerable: false });
  return out;
}

let microOpen = false;
function microCard(k, entries) {
  const sex = (N().profile && N().profile.sex) || 'm';
  const withMicros = entries.filter((e) => e.micros);
  const food = {};
  for (const e of withMicros) { const m = entryMicros(e); for (const key in m) food[key] = (food[key] || 0) + m[key]; }
  const supp = suppMicros(k);
  const hasSupp = Object.keys(supp).length > 0;
  const rows = MICROS.map(([key, label, unit, rm, rf, isMax]) => {
    const goal = sex === 'f' ? rf : rm;
    const f = food[key] || 0;
    const sp = supp[key] || 0;
    const total = f + sp;
    return { key, label, unit, goal, isMax, f, sp, total, ok: isMax ? total <= goal : total >= goal };
  });
  const reached = rows.filter((r) => !r.isMax && r.ok).length;
  const head = h('button', { class: 'row between plain block', onclick: () => { microOpen = !microOpen; rerender(); } },
    h('span', { class: 'strong' }, '🧪 Vitamine & Mineralstoffe'),
    h('span', { class: 'small muted' }, `${reached}/${rows.filter((r) => !r.isMax).length} erreicht ${microOpen ? '▾' : '▸'}`));
  const card = h('div', { class: 'card stack' }, head);
  if (supp.missing.length) card.append(h('a', { class: 'small warnbox', href: '#/supps' }, `Abgehakt, aber ohne Werte: ${supp.missing.join(', ')}. Antippen und Werte vom Etikett eintragen, dann zählen sie mit.`));
  if (!microOpen) return card;
  if (!withMicros.length && !hasSupp) card.append(h('p', { class: 'small muted' }, 'Sobald du Essen per Foto oder Text erfasst, schätzt die KI auch Vitamine und Mineralstoffe. Abgehakte Supplemente mit Etikett-Werten zählen mit.'));
  rows.forEach((r) => {
    const pct = Math.min(100, (r.total / r.goal) * 100);
    const fp = r.total ? (r.f / r.total) * pct : 0;
    card.append(h('div', { class: 'macro' },
      h('div', { class: 'row between' }, h('span', {}, r.label),
        h('span', { class: 'small' }, h('strong', {}, fmtMicro(r.total)), ` / ${r.isMax ? 'max. ' : ''}${fmtMicro(r.goal)} ${r.unit}`,
          r.sp ? h('span', { class: 'muted' }, ` · ${fmtMicro(r.sp)} aus Supplementen`) : null)),
      h('div', { class: 'bar' },
        h('div', { class: `fill micro ${r.isMax && !r.ok ? 'over' : ''}`, style: `width:${fp}%` }),
        h('div', { class: 'fill supp', style: `width:${pct - fp}%` }))));
  });
  card.append(h('p', { class: 'small muted' },
    `Richtwerte für Erwachsene (DGE), ${sex === 'f' ? 'Frau' : 'Mann'}. Die Werte aus Essen sind KI-Schätzungen${entries.length > withMicros.length ? ` (${entries.length - withMicros.length} ältere Einträge ohne Werte)` : ''}. Keine medizinische Beratung.`),
    hasSupp ? h('div', { class: 'small' }, h('span', { class: 'dot-micro' }), ' Essen  ', h('span', { class: 'dot-supp' }), ' Supplemente') : '');
  return card;
}

/** Nährwert-Tabelle eines Supplements fotografieren und übernehmen. */
export function scanLabel(supp, done) {
  if (!C.user) return toast('Dafür musst du angemeldet sein.');
  const input = h('input', { type: 'file', accept: 'image/*', capture: 'environment' });
  input.addEventListener('change', async () => {
    const file = input.files[0];
    if (!file) return;
    openSheet('KI liest das Etikett …', h('div', { class: 'stack center' }, h('div', { class: 'spinner' }), h('p', { class: 'muted small' }, 'Dauert meist 5 bis 15 Sekunden.')));
    try {
      const { data: img } = await shrinkImage(file, 1600);
      const { data, error } = await C.client.functions.invoke('analyze-food', { body: { image: img, mediaType: 'image/jpeg', mode: 'label' } });
      if (error) {
        let msg = 'Die KI ist gerade nicht erreichbar.';
        try { const j = await error.context.json(); if (j.error) msg = j.error; } catch (e) { /* ignorieren */ }
        throw new Error(msg);
      }
      if (!data.is_label) throw new Error('Auf dem Foto war keine Nährwert-Tabelle lesbar. Bitte näher ran und ohne Spiegelung.');
      const found = Object.fromEntries(Object.entries(data.nutrients || {}).filter(([, v]) => v != null && v > 0));
      const mac = data.macros || {};
      const macros = MACROS.some(([k]) => mac[k] != null) ? Object.fromEntries(MACROS.map(([k]) => [k, Math.round((Number(mac[k]) || 0) * 10) / 10])) : null;
      reviewLabel(supp, found, data.serving, done, macros);
    } catch (e) {
      openSheet('Hat nicht geklappt', h('p', {}, e.message || 'Fehler beim Lesen'));
    }
  });
  input.click();
}

export function editNutrients(supp, done) {
  const v = { ...(suppMicroValues(supp) || {}) }; delete v.est;
  reviewLabel(supp, v, supp.amount || 'Einnahme', done, null, true);
}

function reviewLabel(supp, found, serving, done, macros, all = false) {
  openSheet(`Werte für ${supp.name || 'Supplement'}`, (close) => {
    const vals = { ...found };
    const list = h('div', { class: 'stack' });
    const draw = () => list.replaceChildren(...(all || Object.keys(vals).length ? MICROS.filter(([k]) => all || vals[k] != null).map(([k, label, unit]) =>
      h('button', { class: 'list-row plain left', onclick: () => askNumber(`${label} (${unit})`, vals[k], (v) => { if (v == null || v === 0) delete vals[k]; else vals[k] = v; setTimeout(() => reviewLabel(supp, vals, serving, done, macros, all), 0); }, { unit }) },
        h('span', { class: 'grow' }, label), h('strong', {}, vals[k] != null ? `${fmtMicro(vals[k])} ${unit}` : '–'), h('span', { class: 'muted' }, ' ✎')))
      : [h('p', { class: 'muted' }, 'Keiner der 12 Nährstoffe gefunden.')]));
    draw();
    return h('div', { class: 'stack' },
      all ? h('p', { class: 'small muted' }, `Trag die Werte von der Packung ein, pro ${serving}. Antippen zum Ändern.`) : h('p', { class: 'small muted' }, `Laut Etikett pro ${serving || 'Portion'}. Prüfe kurz, ob das zu deiner Menge „${supp.amount || '–'}“ passt. Antippen zum Ändern.`),
      macros ? h('div', { class: 'small' }, `Kalorien & Makros: ${r0(macros.kcal)} kcal · E ${macros.protein} g · K ${macros.carbs} g · F ${macros.fat} g`) : null,
      list,
      h('button', { class: 'btn primary block', onclick: () => {
        const same = (state.supps || []).filter((x) => x.name.trim().toLowerCase() === (supp.name || '').trim().toLowerCase());
        for (const x of same.length ? same : [supp]) { x.nutrients = { ...vals }; if (macros) x.macros = { ...macros }; }
        supp.nutrients = { ...vals };
        if (macros) supp.macros = { ...macros };
        save(); close(); toast(same.length > 1 ? `Gespeichert für alle ${same.length} Einträge „${supp.name}“` : 'Werte gespeichert'); done && done();
      } }, 'Übernehmen'));
  });
}

export function nutrientSummary(supp) {
  const v = suppMicroValues(supp);
  if (!v) return null;
  return MICROS.filter(([k]) => v[k]).map(([k, label, unit]) => `${label} ${fmtMicro(v[k])} ${unit}`).join(' · ') + (v.est ? ' (geschätzt aus Name und Menge, bitte mit Etikett prüfen)' : '');
}

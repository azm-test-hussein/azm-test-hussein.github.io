// AZM 2.0 Beta – synthetische Testdaten auf Knopfdruck (nur interne Testversion, BETA_TOOLS in js/beta-config.js).
// Wird ausschließlich per dynamischem import() aus js/app.js geladen, wenn BETA_TOOLS = true ist; sonst nie.
//
// Inhalt (alles erfunden, keine echte Person, keine Empfehlung):
//  * Standardplan (Vorlage „5er-Split“, js/template.js) mit ca. 8 Wochen abgeschlossener Trainingshistorie (Mo/Di/Mi/Fr/Sa),
//    Gewichte steigen langsam, Cardio mit Minuten.
//  * Körpergewicht (alle 3 Tage), Ernährungsprotokoll (14 Tage, 3 Mahlzeiten), manuelle Tagesziele, Supplemente + Abhak-Log.
//  * Trainingsengine: Anfrage (3 Tage, Studio), Wochenplan aus dem SIMULIERTEN Katalog (wie AZM_TEST_CATALOG) und dazu
//    passende Expositionen (8 Wochen, Double Progression) – so zeigt „Progression (Engine)“ Entscheidungen.
//  * Ernährungsengine/Coach: engineSettings (PAL inkl. Training), Ziel, Mahlzeitenzahl.
// NICHT enthalten: Sicherheitsangaben (Gesundheitsfragen, Safety-Profil, Schwangerschaft usw.). Diese bleiben unverändert
// und müssen von der testenden Person selbst beantwortet werden – sonst bleiben Engine-Vorschläge gesperrt (gewollt).
import * as TE from './training-engine/index.js';
import { simulatedDb } from './p6-preview/sim-catalog.js';
import { buildTemplate, buildSuppTemplate } from './template.js';

export const BETA_SEED_VERSION = 1;
export const SEED_WEEKS = 8;
/** Engine-Anfrage des Testnutzers (Datenform wie state.azmEngine.request in js/azm-engine-ui.js). */
export const SEED_REQUEST = Object.freeze({ days: [0, 2, 4], minutes: 60, location: 'gym', home: [], goal: 'hypertrophy', experience: 'intermediate' });

const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
const localDay = (/** @type {Date} */ d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const r1 = (/** @type {number} */ x) => Math.round(x * 10) / 10;

/** Wochenplan der Engine für SEED_REQUEST aus dem simulierten Katalog (deterministisch). */
export function seedEnginePlan(db = simulatedDb()) {
  const r = SEED_REQUEST;
  return TE.buildWeekPlan({ accountRef: 'beta-seed', goal: r.goal, experience: r.experience, daysPerWeek: r.days.length, sessionMinutes: r.minutes, trainingDays: r.days.slice(),
    equipment: { location: r.location, home: [] }, exclusions: { exerciseIds: [], familyIds: [], unresolved: [] }, safety: { decisionRef: 'beta-seed', released: true } }, db);
}

/** Protokoll einer Planübung (gleiche Felder wie protocolOf in js/azm-engine-ui.js). @param {any} e @param {any} db */
function protocolOf(e, db) {
  const src = db.byId(e.exerciseId);
  if (!src) return null;
  return { exerciseId: e.exerciseId, variantVersion: src.variantVersion, equipmentInstance: 'default', loadSemantics: src.load.semantics, unit: src.load.unit || 'none',
    sideContext: src.movement.sideMode, protocolVersion: TE.POLICY_VERSION, sets: e.sets, targetKind: 'reps', repMin: e.repRange[0], repMax: e.repRange[1], targetRir: e.targetRir ?? e.rirRange[0], restSec: e.restSec, orderSlot: e.slotId, rirMin: e.rirRange[0] };
}

/**
 * Vollständiger synthetischer App-Zustand.
 * @param {{ now?: number, current?: any }} [o] current: bisheriger Zustand (nur Geschlecht für die Hintergrundbilder wird übernommen)
 */
export function buildBetaState(o = {}) {
  const now = o.now ?? Date.now();
  const cur = o.current && typeof o.current === 'object' ? o.current : {};
  let n = 0;
  const uid = () => `beta-${(++n).toString(36)}`;
  const today = new Date(now); today.setHours(12, 0, 0, 0);
  const dayAt = (/** @type {number} */ offset) => { const d = new Date(today); d.setDate(d.getDate() + offset); return d; };
  const mondayOffset = -((today.getDay() + 6) % 7); // Montag dieser Woche

  // ---- Standardplan (Vorlage) ----
  const t = buildTemplate(uid);
  const week = t.days.slice(0, 7).map((d) => (d.rest ? null : d.id));
  const days = t.days.filter((d) => !d.rest);
  const exercises = t.exercises;

  // ---- Trainingshistorie: 8 Wochen, an jedem Plantag eine abgeschlossene Einheit (nur vergangene Tage) ----
  /** @type {any[]} */
  const sessions = [];
  for (let w = SEED_WEEKS; w >= 0; w--) {
    for (let wd = 0; wd < 7; wd++) {
      const off = mondayOffset - w * 7 + wd;
      if (off >= 0 || !week[wd]) continue;
      const day = days.find((d) => d.id === week[wd]);
      if (!day) continue;
      const progress = SEED_WEEKS - w; // 0 … 8
      const start = dayAt(off); start.setHours(17, 30, 0, 0);
      const entries = day.items.filter((it) => !it.optional).map((it, i) => {
        const exo = exercises[it.exId];
        if (exo.type === 'cardio') return { id: uid(), exId: it.exId, targets: it.targets.slice(), sets: [], cardio: { min: 20 + (progress % 3) * 5, device: 'Crosstrainer', hr: 128, done: true } };
        const base = 20 + (i % 4) * 10;
        const w8 = exo.type === 'weight' ? Math.round((base + Math.floor(progress / 2) * exo.step) / exo.step) * exo.step : 0;
        const sets = it.targets.map((tg) => ({ w: w8, r: exo.type === 'reps' ? 15 + (progress % 3) : Number(String(tg).split('-')[0]) || 10, done: true }));
        return { id: uid(), exId: it.exId, targets: it.targets.slice(), sets };
      });
      sessions.push({ id: uid(), start: start.getTime(), end: start.getTime() + 65 * 60e3, dayId: day.id, entries });
    }
  }

  // ---- Körpergewicht: alle 3 Tage, langsam fallend (82,0 → ca. 80,5 kg) ----
  const bodyweight = [];
  for (let off = -SEED_WEEKS * 7; off <= 0; off += 3) bodyweight.push({ date: localDay(dayAt(off)), kg: r1(82 - 1.5 * ((off + SEED_WEEKS * 7) / (SEED_WEEKS * 7))) });

  // ---- Ernährung: 14 Tage, 3 Mahlzeiten je Tag ----
  const MEALS = [
    ['breakfast', 'Haferflocken mit Quark (Test)', [['Haferflocken', 80, 297, 11, 47, 6], ['Magerquark', 250, 170, 30, 10, 1]]],
    ['lunch', 'Hähnchen mit Reis (Test)', [['Hähnchenbrust', 180, 198, 42, 0, 3], ['Reis gekocht', 250, 325, 7, 70, 1]]],
    ['dinner', 'Vollkornbrot mit Ei (Test)', [['Vollkornbrot', 120, 260, 9, 47, 2], ['Ei', 120, 186, 15, 1, 13]]],
  ];
  /** @type {any[]} */
  const log = [];
  for (let off = -13; off <= 0; off++) {
    const d = dayAt(off);
    MEALS.forEach(([meal, title, items], i) => {
      const ts = new Date(d); ts.setHours(8 + i * 5, 0, 0, 0);
      log.push({ id: uid(), ts: ts.getTime(), date: localDay(d), meal, title, factor: 1, source: 'manual',
        items: /** @type {any[]} */ (items).map(([name, grams, kcal, protein, carbs, fat]) => ({ name, grams, kcal, protein, carbs, fat })) });
    });
  }

  // ---- Supplemente + Abhak-Log der letzten 14 Tage (nur täglich morgens) ----
  const supps = buildSuppTemplate(uid, localDay(dayAt(-SEED_WEEKS * 7)));
  /** @type {Record<string, string[]>} */
  const suppLog = {};
  const daily = supps.filter((s) => s.days === 'daily' && s.time === 'morning').map((s) => s.id);
  for (let off = -13; off <= 0; off++) suppLog[localDay(dayAt(off))] = daily.slice();

  // ---- Trainingsengine: Plan (simulierter Katalog) + Expositionen (Double Progression) ----
  const db = simulatedDb();
  const plan = JSON.parse(JSON.stringify(seedEnginePlan(db)));
  /** @type {any[]} */
  const exposures = [];
  if (plan.ok) {
    for (const s of plan.sessions) {
      for (const e of s.exercises) {
        const proto = protocolOf(e, db);
        if (!proto) continue;
        const src = db.byId(e.exerciseId);
        const step = (src && src.load && src.load.legacyUiStep) || 2.5;
        const load = proto.unit === 'none' ? 0 : Math.round((step >= 2.5 ? 50 : 30) / step) * step;
        // Jede zweite Übung erreicht die Obergrenze (→ Steigerungsvorschlag), die übrigen steigern langsamer (→ halten).
        const fast = (s.index + e.order) % 2 === 0;
        let reps = proto.repMin;
        for (let w = SEED_WEEKS; w >= 1; w--) {
          const off = mondayOffset - w * 7 + s.weekday;
          if (off >= 0) continue;
          const date = localDay(dayAt(off));
          exposures.push({ exposureId: `beta-x-${s.index}-${e.exerciseId}-${w}`, sessionId: `beta-s-${s.index}-${w}`, performedOn: date, kind: 'regular', status: 'completed', revision: 1, protocol: proto,
            startedAt: `${date}T08:00:00Z`, endedAt: `${date}T09:00:00Z`, planVersion: 1,
            sets: Array.from({ length: proto.sets }, () => ({ kind: 'work', reps, load, rir: proto.targetRir, rirConfidence: 'high', technique: 'confirmed', pain: 'none_confirmed', restSec: proto.restSec, failure: false })) });
          // Double Progression (nur Testdaten): Wiederholungen steigen bei gleicher Last.
          if (fast || w % 2 === 0) reps = Math.min(proto.repMax - (fast ? 0 : 2), reps + (fast ? 2 : 1));
        }
      }
    }
  }
  const azmEngine = { v: 1, planVersion: plan.ok ? 1 : 0, plan: plan.ok ? plan : null, safetyRevision: null, appliedDecisionIds: [], exposures, checkins: [], cardioLogs: [], history: [], request: { ...SEED_REQUEST, days: SEED_REQUEST.days.slice(), home: [] } };

  const gender = cur.profile && /^(male|female)$/.test(cur.profile.gender || '') ? cur.profile.gender : 'male';
  return {
    version: 1, setupDone: true, onboardingHidden: true, weekMondayStart: true,
    profile: { name: 'Testnutzer (synthetisch)', gender },
    exercises, days, week, sessions, active: null, bodyweight, measures: [], supps, suppLog,
    settings: { defaultRest: 90, remindMorning: '08:00', remindEvening: '21:00', formCheck: true },
    // Ernährung: Körperdaten ohne Sicherheitsangaben; Tagesziele manuell (keine automatische Berechnung vorgetäuscht).
    nutrition: { log, favorites: [], targets: { kcal: 2400, protein: 160, carbs: 270, fat: 75, source: 'manual' },
      profile: { sex: 'm', age: 34, height: 182, weight: bodyweight[bodyweight.length - 1].kg, activity: 'light', sessions: 3, goal: 'keep' },
      engineSettings: { mode: 'PAL_INCLUDES_TRAINING', pal: 1.6, goal: 'keep', mealsPerDay: 3 } },
    mealPlanAnswers: { diet: 'all', extra: '', meals: 3, effort: 'normal' },
    aiPlanAnswers: { goal: 'muscle', focus: 'balanced', level: 'intermediate', days: ['Montag', 'Mittwoch', 'Freitag'], minutes: 60, equipment: 'gym', cardio: 'after', extra: '' },
    azmEngine,
    betaSeed: { v: BETA_SEED_VERSION, at: now, synthetic: true },
    updatedAt: now,
  };
}

/** Sauberer Startzustand ohne Testdaten (Standardplan, keine Historie). @param {{ now?: number, current?: any }} [o] */
export function buildCleanState(o = {}) {
  const now = o.now ?? Date.now();
  const cur = o.current && typeof o.current === 'object' ? o.current : {};
  let n = 0;
  const uid = () => `clean-${now.toString(36)}-${(++n).toString(36)}`;
  const t = buildTemplate(uid);
  const gender = cur.profile && /^(male|female)$/.test(cur.profile.gender || '') ? cur.profile.gender : undefined;
  return {
    version: 1, setupDone: true, onboardingHidden: true, weekMondayStart: true, profile: { name: '', ...(gender ? { gender } : {}) },
    exercises: t.exercises, days: t.days.filter((d) => !d.rest), week: t.days.slice(0, 7).map((d) => (d.rest ? null : d.id)),
    sessions: [], active: null, bodyweight: [], measures: [], supps: [], suppLog: {},
    settings: { defaultRest: 90, remindMorning: '08:00', remindEvening: '21:00', formCheck: true },
    nutrition: { log: [], favorites: [] }, updatedAt: now,
  };
}

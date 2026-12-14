// Konsistenz der Gesundheitsangaben zwischen KI-Trainingsplan, Bedarfsrechner und Ernährungsplan (Phase 3.2).
// Reine Funktionen ohne Oberfläche: Sie lesen nur die wenigen sicherheitsrelevanten Felder, ändern nichts
// und ersetzen keine fehlenden Angaben. Widersprüche werden gemeldet und müssen in der App gezielt bestätigt werden.
import * as NR from './nutrition-rules.js';

const DAY = 24 * 60 * 60 * 1000;
// Produktregel, kein medizinischer Grenzwert: Eine Altersangabe ohne Geburtsdatum kann nach einem Jahr
// um ein Jahr falsch sein (z. B. 17 → 18 oder 64 → 65). Danach muss sie neu bestätigt werden.
export const AGE_CONFIRM_DAYS = 365;

// Altersgruppen des Trainingsfragebogens (js/aiplan.js AGES). Aus einer Gruppe wird nie ein genaues Alter abgeleitet,
// nur umgekehrt geprüft, ob ein genaues Alter in die Gruppe fällt.
export const AGE_GROUPS = { u18: [0, 17], 18: [18, 29], 30: [30, 44], 45: [45, 59], 60: [60, 200] };
export const AGE_GROUP_LABELS = { u18: 'unter 18', 18: '18 bis 29', 30: '30 bis 44', 45: '45 bis 59', 60: '60 oder älter' };
export function ageGroupOf(age) {
  if (!Number.isInteger(age)) return null;
  return Object.keys(AGE_GROUPS).find((g) => age >= AGE_GROUPS[g][0] && age <= AGE_GROUPS[g][1]) || null;
}

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Nur die sicherheitsrelevanten Felder aus dem App-Zustand (Datensparsamkeit: keine Körpermaße außer Alter,
 * keine Freitexte außer dem Hinweis, ob der alte Wunschtext eine Allergie erwähnt).
 */
export function healthSources(state) {
  const tr = isObj(state && state.aiPlanAnswers) ? state.aiPlanAnswers : null;
  const np = isObj(state && state.nutrition && state.nutrition.profile) ? state.nutrition.profile : null;
  const ma = isObj(state && state.mealPlanAnswers) ? state.mealPlanAnswers : null;
  const plan = isObj(state && state.mealPlan) ? state.mealPlan : null;
  const history = Array.isArray(state && state.healthHistory) ? state.healthHistory : [];
  const sf = np && isObj(np.safety) ? np.safety : null;
  return {
    training: tr ? { sex: tr.sex ?? null, ageGroup: tr.age ?? null, phase: tr.phase ?? null } : null,
    nutrition: np ? {
      age: Number.isInteger(np.age) ? np.age : null,
      at: num(np.at),
      safety: sf ? { ...Object.fromEntries(NR.SAFETY_FLAGS.map((k) => [k, sf[k]])), confirmedAt: num(sf.confirmedAt), reviewed: isObj(sf.reviewed) ? sf.reviewed : {} } : null,
    } : null,
    meal: ma ? {
      foodAllergy: typeof ma.foodAllergy === 'boolean' ? ma.foodAllergy : null,
      foodAllergyAt: num(ma.foodAllergyAt),
      extraMentionsAllergy: NR.mentionsAllergy(ma.extra),
    } : null,
    // Frühere Schlauchmagen-Angaben (bis v1.67): Antworten des alten Ernährungsplan-Fragebogens, gespeicherter Plan
    // und das dauerhafte Protokoll healthHistory (bleibt erhalten, auch wenn Plan oder Antworten ersetzt werden).
    bariatricHistory: [
      ...(ma && ma.sleeve === true ? [{ source: 'mealPlanAnswers.sleeve', at: null }] : []),
      ...(plan && plan.sleeve ? [{ source: 'mealPlan.sleeve', at: num(plan.createdAt) }] : []),
      ...history.filter((x) => isObj(x) && x.topic === 'bariatric').map((x) => ({ source: String(x.source || 'healthHistory'), at: num(x.at) })),
    ],
  };
}

/**
 * Neue historische Hinweise ins dauerhafte Protokoll übernehmen (nur hinzufügen, nie löschen).
 * Gibt true zurück, wenn etwas ergänzt wurde (dann speichern).
 */
export function rememberHistory(state, now = Date.now()) {
  if (!state) return false;
  const list = Array.isArray(state.healthHistory) ? state.healthHistory : [];
  const add = [];
  const has = (source) => list.some((x) => x && x.topic === 'bariatric' && x.source === source) || add.some((x) => x.source === source);
  if (isObj(state.mealPlanAnswers) && state.mealPlanAnswers.sleeve === true && !has('mealPlanAnswers.sleeve')) add.push({ topic: 'bariatric', source: 'mealPlanAnswers.sleeve', at: null, seenAt: now });
  if (isObj(state.mealPlan) && state.mealPlan.sleeve && !has('mealPlan.sleeve')) add.push({ topic: 'bariatric', source: 'mealPlan.sleeve', at: num(state.mealPlan.createdAt), seenAt: now });
  if (!add.length) return false;
  state.healthHistory = [...list, ...add];
  return true;
}

/**
 * Prüft die Angaben gegeneinander. Ergebnis:
 *   items: Zustand je Thema – confirmed | historic | missing | contradiction | stale | unclear
 *   findings: [{ code, topic, kind, contexts, message }] – contexts: in welchen Abläufen der Befund gelöst werden muss
 *     ('meal' = KI-Ernährungsplan, 'calc' = Bedarfsrechner, 'training' = KI-Trainingsplan)
 * Nichts wird überschrieben oder ergänzt. Zeitablauf macht eine Angabe nie unbedenklich, sondern höchstens „stale“.
 */
export function checkHealthConsistency(src, now = Date.now()) {
  const f = [];
  const items = {};
  const tr = src.training;
  const nu = src.nutrition;
  const sf = nu && nu.safety;
  const add = (code, topic, kind, contexts, message) => f.push({ code, topic, kind, contexts, message });

  // --- Alter ---
  const group = tr && Object.prototype.hasOwnProperty.call(AGE_GROUPS, String(tr.ageGroup)) ? String(tr.ageGroup) : null;
  const age = nu ? nu.age : null;
  items.age = age == null && !group ? 'missing' : 'confirmed';
  if (age != null && group && ageGroupOf(age) !== group) {
    items.age = 'contradiction';
    add('AGE_MISMATCH', 'age', 'contradiction', ['meal', 'calc', 'training'],
      `Im Bedarfsrechner steht Alter ${age}, im Trainingsfragebogen „${AGE_GROUP_LABELS[group]}“. Bitte bestätige dein Alter.`);
  }
  if (age != null && nu.at != null && now - nu.at > AGE_CONFIRM_DAYS * DAY) {
    if (items.age === 'confirmed') items.age = 'stale';
    add('AGE_STALE', 'age', 'stale', ['meal'], 'Dein Alter im Bedarfsrechner wurde vor über einem Jahr eingetragen. Bitte aktualisiere deine Angaben.');
  }
  if (age != null && nu.at == null) {
    if (items.age === 'confirmed') items.age = 'unclear';
  }

  // --- Schwangerschaft (Geschlecht ist dafür kein Nachweis) ---
  const trPhase = tr ? tr.phase : null;
  const nuPreg = sf && typeof sf.pregnant === 'boolean' ? sf.pregnant : null;
  items.pregnancy = nuPreg == null && (trPhase == null) ? 'missing' : 'confirmed';
  if (trPhase === 'pregnant' && nuPreg === false) {
    items.pregnancy = 'contradiction';
    add('PREGNANCY_MISMATCH', 'pregnancy', 'contradiction', ['meal', 'calc', 'training'],
      'Im Trainingsfragebogen ist eine Schwangerschaft angegeben, im Bedarfsrechner nicht. Bitte bestätige, was aktuell stimmt.');
  } else if ((trPhase === 'none' || trPhase === 'not_applicable') && nuPreg === true) {
    items.pregnancy = 'contradiction';
    add('PREGNANCY_MISMATCH', 'pregnancy', 'contradiction', ['meal', 'calc', 'training'],
      'Im Bedarfsrechner ist eine Schwangerschaft angegeben, im Trainingsfragebogen nicht. Bitte bestätige, was aktuell stimmt.');
  } else if (nuPreg === true && tr && tr.sex === 'm' && trPhase == null) {
    // Trainingsfragebogen hat bei „Mann“ nie nach Schwangerschaft gefragt – die Angabe darf dort nicht verloren gehen.
    items.pregnancy = 'unclear';
    add('PREGNANCY_NOT_ASKED', 'pregnancy', 'unclear', ['training'],
      'Im Bedarfsrechner ist eine Schwangerschaft angegeben. Bitte bestätige das auch für den Trainingsplan.');
  }
  if (trPhase === 'postpartum') items.postpartum = 'confirmed';
  else items.postpartum = trPhase == null ? 'missing' : 'confirmed';

  // --- Weitere Angaben des Bedarfsrechners ---
  for (const k of ['breastfeeding', 'eatingDisorder', 'medical']) items[k] = sf && typeof sf[k] === 'boolean' ? 'confirmed' : 'missing';

  // --- Schlauchmagen / Adipositas-OP ---
  const hist = src.bariatricHistory || [];
  const bar = sf && typeof sf.bariatric === 'boolean' ? sf.bariatric : null;
  const reviewedAt = sf && sf.reviewed ? num(sf.reviewed.bariatric) : null;
  if (bar === true) items.bariatric = 'confirmed';
  else if (hist.length && bar === null) {
    items.bariatric = 'historic';
    add('BARIATRIC_HISTORY', 'bariatric', 'historic', ['meal', 'calc'],
      'Früher hast du beim Ernährungsplan eine Schlauchmagen-OP angegeben. Bitte bestätige, ob das zutrifft.');
  } else if (hist.length && bar === false && reviewedAt == null) {
    items.bariatric = 'contradiction';
    add('BARIATRIC_MISMATCH', 'bariatric', 'contradiction', ['meal', 'calc'],
      'Früher hast du eine Schlauchmagen-OP angegeben, im Bedarfsrechner jetzt nicht. Bitte bestätige gezielt, was stimmt.');
  } else items.bariatric = bar === null ? 'missing' : 'confirmed';

  // --- Lebensmittelallergien ---
  const m = src.meal;
  if (m && m.foodAllergy === true) {
    items.allergy = 'confirmed';
    add('FOOD_ALLERGY', 'allergy', 'confirmed', ['meal'],
      'Du hast eine Lebensmittelallergie angegeben. Solange AZM Zutaten nicht zuverlässig auf Allergene prüfen kann, erstellt die KI dafür keinen Ernährungsplan.');
  } else if (m && m.extraMentionsAllergy) {
    items.allergy = m.foodAllergy === false ? 'contradiction' : 'unclear';
    add('ALLERGY_UNCLEAR', 'allergy', items.allergy, ['meal'],
      'In deinen früheren Wünschen zum Ernährungsplan wird eine Allergie erwähnt. Bitte sag kurz, ob du eine Lebensmittelallergie hast.');
  } else items.allergy = m && typeof m.foodAllergy === 'boolean' ? 'confirmed' : 'missing';

  return { items, findings: f };
}

/** Befunde, die in einem Ablauf gelöst sein müssen, bevor er weitergeht. */
export const findingsFor = (res, context) => res.findings.filter((x) => x.contexts.includes(context));

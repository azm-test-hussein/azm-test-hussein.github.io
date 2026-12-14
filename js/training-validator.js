// ==== AZM-Trainingsvalidator – BEGIN ====
// Unabhängige, deterministische Prüfung eines Trainingsplans (Phase 4.1). Ein formal gültiges JSON ist noch kein
// gültiger Plan: geprüft werden Wochenstruktur, Trainingstage, Trainingsparameter, Duplikate, verbindliche Ausschlüsse
// und – soweit die Übung eindeutig im AZM-Katalog steht – die Ausstattung.
// Dieselbe Logik steht wörtlich (nur mit Typangaben) in supabase/functions/generate-plan/index.ts;
// tests/training-validator.test.mjs prüft, dass beide Fassungen nach Entfernen der Typen gleich sind.
//
// WICHTIG: Der Validator prüft nur technische und strukturelle Regeln. Er bewertet weder Trainingsmethodik noch
// medizinische Eignung. Alle Zahlen in TECH_LIMITS sind technische Plausibilitätsgrenzen (Tippfehler, kaputte
// KI-Ausgaben) bzw. bisherige Grenzen der App, KEINE sportwissenschaftlichen Empfehlungen.

export const VALIDATOR_VERSION = 1;
export const PLAN_WEEKDAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
export const EXERCISE_TYPES = ['weight', 'reps', 'cardio'];

export const TECH_LIMITS = {
  exercisesPerDay: 14, // bisherige Obergrenze von normalize() (bis v1.69 stillschweigend abgeschnitten)
  setsPerExercise: 8, // bisherige Obergrenze von normalize() (bis v1.69 stillschweigend abgeschnitten)
  reps: { min: 1, max: 100 }, // technisch: 0 oder negativ ist unmöglich, über 100 ist ein Tipp- oder Formatfehler
  seconds: { min: 1, max: 600 }, // Halteübungen (z. B. „30 Sek“), technisch
  cardioMinutes: { min: 1, max: 300 }, // technisch
  rest: { min: 30, max: 300 }, // bisherige Grenzen von normalize() (bis v1.69 stillschweigend auf 30–300 s gesetzt)
  name: 80, // bisherige Länge von normalize()
};
// Bisherige AZM-Heuristik der Trainingsdauer (js/app.js, Trainingsseite): 2,5 Minuten je Satz inkl. Pause,
// auf 5 Minuten gerundet, mindestens 15 Minuten. Nur eine grobe Schätzung.
export const DURATION_HEURISTIC = { minutesPerSet: 2.5, roundTo: 5, minMinutes: 15 };

const isTObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
export const normName = (s) => (typeof s === 'string' ? s.trim().replace(/\s+/g, ' ').toLowerCase() : '');
const short = (v) => String(v).slice(0, 40);

/** Zuverlässige Übungserkennung: nur exakt gleicher Name wie im AZM-Katalog (Groß-/Kleinschreibung und Leerzeichen egal). */
export function catalogIndex(catalog) {
  const map = new Map();
  for (const c of Array.isArray(catalog) ? catalog : []) if (c && typeof c.name === 'string') map.set(normName(c.name), c);
  return map;
}
/** Ausstattung: have = null → Fitnessstudio (alles), sonst Liste der vorhandenen Geräte. */
export const fitsNeeds = (needs, have) => !have || String(needs || '').split(' ').filter(Boolean).every((t) => have.includes(t));

/**
 * Ein Ziel (ein Satz) lesen. Unterstützt: 12 · "12" · "15-20" / "15–20" · "30 Sek" / "30 s" (Halteübung)
 * · Cardio "20 Min" / "20-30 Min". Ergebnis { kind, min, max } oder { error, message }.
 */
export function parseTarget(t) {
  if (typeof t === 'number') {
    if (!Number.isFinite(t)) return { error: 'TARGET_NOT_FINITE', message: 'keine endliche Zahl' };
    if (!Number.isInteger(t)) return { error: 'TARGET_INVALID', message: `„${t}“ ist keine ganze Wiederholungszahl` };
    if (t <= 0) return { error: 'TARGET_NOT_POSITIVE', message: `${t} Wiederholungen sind nicht möglich` };
    return { kind: 'reps', min: t, max: t };
  }
  if (typeof t !== 'string') return { error: 'TARGET_INVALID_TYPE', message: 'Ziel ist weder Zahl noch Text' };
  const s = t.trim().toLowerCase();
  let m = s.match(/^(\d{1,4})$/);
  if (m) { const n = Number(m[1]); return n > 0 ? { kind: 'reps', min: n, max: n } : { error: 'TARGET_NOT_POSITIVE', message: `${n} Wiederholungen sind nicht möglich` }; }
  m = s.match(/^(\d{1,4})\s*[-–]\s*(\d{1,4})$/);
  if (m) {
    const a = Number(m[1]); const b = Number(m[2]);
    if (a <= 0 || b <= 0) return { error: 'TARGET_NOT_POSITIVE', message: `Bereich „${short(t)}“ enthält 0` };
    if (a > b) return { error: 'TARGET_RANGE_INVALID', message: `Bereich „${short(t)}“: Anfang größer als Ende` };
    return { kind: 'range', min: a, max: b };
  }
  m = s.match(/^(\d{1,4})\s*(s|sek\.?|sekunden)$/);
  if (m) { const n = Number(m[1]); return n > 0 ? { kind: 'seconds', min: n, max: n } : { error: 'TARGET_NOT_POSITIVE', message: `${n} Sekunden sind nicht möglich` }; }
  m = s.match(/^(\d{1,4})(?:\s*[-–]\s*(\d{1,4}))?\s*(min\.?|minuten)$/);
  if (m) {
    const a = Number(m[1]); const b = m[2] === undefined ? a : Number(m[2]);
    if (a <= 0 || b <= 0) return { error: 'TARGET_NOT_POSITIVE', message: `„${short(t)}“ enthält 0 Minuten` };
    if (a > b) return { error: 'TARGET_RANGE_INVALID', message: `Bereich „${short(t)}“: Anfang größer als Ende` };
    return { kind: 'minutes', min: a, max: b };
  }
  if (/^-\s*\d/.test(s) || /^\d+\s*[-–]\s*-/.test(s)) return { error: 'TARGET_NOT_POSITIVE', message: `„${short(t)}“ ist negativ` };
  return { error: 'TARGET_INVALID', message: `„${short(t)}“ ist nicht interpretierbar` };
}

/**
 * Trainingsplan prüfen.
 * plan: Antwortformat der KI { name, summary, tips, days: [{ weekday, rest, name, exercises: [{ name, type, targets, rest_seconds, note }] }] }
 * ctx:  { days: gewählte Wochentage, cardio: 'none'|'after'|'days', have: null (Studio) | [Geräte] (zuhause/Körpergewicht),
 *         exclusions: [Namen] (verbindlich), disliked: [Namen] (nur Hinweis), catalog: [{ nr, name, type, group, sub, needs }] }
 * Ergebnis: { ok, errors, warnings, metrics, validatorVersion } – ändert den Plan nicht.
 */
export function validateTrainingPlan(plan, ctx) {
  const errors = [];
  const warnings = [];
  const add = (severity, code, day, exercise, message) => (severity === 'error' ? errors : warnings).push({ code, severity, day, exercise, message });
  const c = isTObj(ctx) ? ctx : {};
  const index = catalogIndex(c.catalog);
  const selected = Array.isArray(c.days) ? c.days : null;
  const have = Array.isArray(c.have) ? c.have : null;
  const excl = (Array.isArray(c.exclusions) ? c.exclusions : []).map(normName).filter(Boolean);
  const disliked = new Set((Array.isArray(c.disliked) ? c.disliked : []).map(normName).filter(Boolean));
  // P2 (C-121): verbindliche Ausschlüsse zusätzlich über exerciseId/familyId (aus resolveExclusions), unabhängig vom Namen.
  const refs = isTObj(c.exclusionRefs) ? c.exclusionRefs : {};
  const exclIds = new Set((Array.isArray(refs.exerciseIds) ? refs.exerciseIds : []).filter((/** @type {any} */ x) => typeof x === 'string'));
  const exclFams = new Set((Array.isArray(refs.familyIds) ? refs.familyIds : []).filter((/** @type {any} */ x) => typeof x === 'string'));
  const metrics = {
    trainingDays: 0, restDays: 0, exercisesPerDay: {}, workSetsPerDay: {}, workSetsPerWeek: 0,
    repRange: null, secondsRange: null, cardioMinutesPerWeek: { min: 0, max: 0 }, restSeconds: null,
    muscleGroups: {}, identifiedExercises: 0, unidentifiedExercises: 0,
    estimatedMinutesPerDay: {},
    uncertain: { muscleGroups: 'Nur Übungen mit exakt gleichem Namen wie im AZM-Katalog werden einer Muskelgruppe zugeordnet; alle anderen fehlen in muscleGroups.', duration: 'Grobe Schätzung nach bisheriger AZM-Heuristik (2,5 Min je Satz inkl. Pause, plus Cardio-Minuten), keine Messung.' },
  };
  const result = () => ({ ok: errors.length === 0, errors, warnings, metrics, validatorVersion: VALIDATOR_VERSION });
  const span = (cur, a, b) => (cur ? { min: Math.min(cur.min, a), max: Math.max(cur.max, b) } : { min: a, max: b });

  if (!isTObj(plan)) { add('error', 'PLAN_INVALID_TYPE', null, null, 'Der Plan ist kein Objekt.'); return result(); }
  if (!Array.isArray(plan.days)) { add('error', 'DAYS_INVALID_TYPE', null, null, 'Die Wochentage fehlen oder sind keine Liste.'); return result(); }
  if (plan.days.length !== 7) add('error', 'DAYS_COUNT', null, null, `Der Plan hat ${plan.days.length} statt genau 7 Tage.`);

  const byDay = {};
  for (const d of plan.days) {
    if (!isTObj(d)) { add('error', 'DAY_INVALID_TYPE', null, null, 'Ein Tag ist kein Objekt.'); continue; }
    if (typeof d.weekday !== 'string' || !PLAN_WEEKDAYS.includes(d.weekday)) { add('error', 'WEEKDAY_INVALID', null, null, `Unbekannter Wochentag „${short(d.weekday)}“.`); continue; }
    if (byDay[d.weekday]) { add('error', 'WEEKDAY_DUPLICATE', d.weekday, null, `${d.weekday} kommt mehrfach vor.`); continue; }
    byDay[d.weekday] = d;
  }
  for (const wd of PLAN_WEEKDAYS) if (!byDay[wd]) add('error', 'WEEKDAY_MISSING', wd, null, `${wd} fehlt.`);

  let cardioCount = 0;
  for (const wd of PLAN_WEEKDAYS) {
    const d = byDay[wd];
    if (!d) continue;
    if (typeof d.rest !== 'boolean') { add('error', 'REST_FLAG_INVALID', wd, null, `${wd}: Angabe „Ruhetag ja/nein“ fehlt oder ist ungültig.`); continue; }
    if (!Array.isArray(d.exercises)) { add('error', 'EXERCISES_INVALID_TYPE', wd, null, `${wd}: Übungsliste fehlt oder ist keine Liste.`); continue; }
    const isSelected = selected ? selected.includes(wd) : null;
    if (d.rest) {
      metrics.restDays++;
      if (d.exercises.length) add('error', 'REST_DAY_HAS_EXERCISES', wd, null, `${wd} ist als Ruhetag markiert, enthält aber ${d.exercises.length} Übung(en).`);
      if (isSelected === true) add('error', 'TRAINING_DAY_MISSING', wd, null, `${wd} ist ein gewählter Trainingstag, im Plan aber ein Ruhetag.`);
      continue;
    }
    metrics.trainingDays++;
    if (isSelected === false) add('error', 'TRAINING_DAY_NOT_SELECTED', wd, null, `${wd} ist kein gewählter Trainingstag, im Plan aber ein Trainingstag.`);
    if (!d.exercises.length) add('error', 'TRAINING_DAY_EMPTY', wd, null, `${wd} ist ein Trainingstag ohne Übungen.`);
    if (d.exercises.length > TECH_LIMITS.exercisesPerDay) add('error', 'TOO_MANY_EXERCISES', wd, null, `${wd}: ${d.exercises.length} Übungen, technisch erlaubt sind höchstens ${TECH_LIMITS.exercisesPerDay}.`);
    metrics.exercisesPerDay[wd] = d.exercises.length;
    let daySets = 0;
    let dayCardio = 0;
    const names = new Set();
    for (const x of d.exercises) {
      if (!isTObj(x)) { add('error', 'EXERCISE_INVALID_TYPE', wd, null, `${wd}: Eine Übung ist kein Objekt.`); continue; }
      const name = typeof x.name === 'string' ? x.name.trim() : '';
      if (!name) { add('error', 'EXERCISE_NAME_MISSING', wd, null, `${wd}: Eine Übung hat keinen Namen.`); continue; }
      if (name.length > TECH_LIMITS.name) add('error', 'EXERCISE_NAME_TOO_LONG', wd, short(name), `${wd}: Übungsname ist länger als ${TECH_LIMITS.name} Zeichen.`);
      const key = normName(name);
      if (names.has(key)) add('error', 'DUPLICATE_EXERCISE', wd, name, `${wd}: „${name}“ kommt in derselben Einheit mehrfach vor.`);
      names.add(key);
      const type = x.type;
      if (!EXERCISE_TYPES.includes(type)) add('error', 'EXERCISE_TYPE_INVALID', wd, name, `${wd}, ${name}: Übungsart „${short(type)}“ ist ungültig.`);
      if (type === 'cardio') cardioCount++;

      // Ziele (ein Eintrag je Arbeitssatz)
      if (!Array.isArray(x.targets) || !x.targets.length) add('error', 'TARGETS_MISSING', wd, name, `${wd}, ${name}: Ziel-Wiederholungen fehlen.`);
      else {
        if (x.targets.length > TECH_LIMITS.setsPerExercise) add('error', 'TOO_MANY_SETS', wd, name, `${wd}, ${name}: ${x.targets.length} Sätze, technisch erlaubt sind höchstens ${TECH_LIMITS.setsPerExercise}.`);
        for (const t of x.targets) {
          const p = parseTarget(t);
          if (p.error) { add('error', p.error, wd, name, `${wd}, ${name}: ${p.message}.`); continue; }
          if (type === 'cardio') {
            if (p.kind !== 'minutes') { add('error', 'CARDIO_TARGET_INVALID', wd, name, `${wd}, ${name}: Cardio braucht eine Dauer in Minuten (z. B. „20-30 Min“).`); continue; }
            if (p.max > TECH_LIMITS.cardioMinutes.max) { add('error', 'TARGET_OUT_OF_RANGE', wd, name, `${wd}, ${name}: ${p.max} Minuten liegen über der technischen Grenze von ${TECH_LIMITS.cardioMinutes.max}.`); continue; }
            dayCardio += p.min;
            metrics.cardioMinutesPerWeek = { min: metrics.cardioMinutesPerWeek.min + p.min, max: metrics.cardioMinutesPerWeek.max + p.max };
            continue;
          }
          if (p.kind === 'minutes') { add('error', 'TARGET_INVALID', wd, name, `${wd}, ${name}: Minuten-Angabe nur bei Cardio möglich.`); continue; }
          if (p.kind === 'seconds') {
            if (p.max > TECH_LIMITS.seconds.max) { add('error', 'TARGET_OUT_OF_RANGE', wd, name, `${wd}, ${name}: ${p.max} Sekunden liegen über der technischen Grenze.`); continue; }
            add('warning', 'TIME_TARGET_AS_REPS', wd, name, `${wd}, ${name}: Zeitangabe „${short(t)}“ – die App erfasst sie als Zahl im Feld „Wiederholungen“.`);
            metrics.secondsRange = span(metrics.secondsRange, p.min, p.max);
          } else {
            if (p.max > TECH_LIMITS.reps.max) { add('error', 'TARGET_OUT_OF_RANGE', wd, name, `${wd}, ${name}: ${p.max} Wiederholungen liegen über der technischen Grenze von ${TECH_LIMITS.reps.max}.`); continue; }
            metrics.repRange = span(metrics.repRange, p.min, p.max);
          }
          daySets++;
        }
      }

      // Satzpause (bei Cardio ohne Bedeutung, muss aber eine gültige Zahl sein)
      const r = x.rest_seconds;
      if (typeof r !== 'number' || !Number.isFinite(r) || !Number.isInteger(r)) add('error', 'REST_INVALID', wd, name, `${wd}, ${name}: Satzpause fehlt oder ist keine ganze Zahl.`);
      else if (type !== 'cardio' && (r < TECH_LIMITS.rest.min || r > TECH_LIMITS.rest.max)) add('error', 'REST_OUT_OF_RANGE', wd, name, `${wd}, ${name}: Satzpause ${r} s liegt außerhalb der bisherigen App-Grenzen ${TECH_LIMITS.rest.min}–${TECH_LIMITS.rest.max} s.`);
      else if (type !== 'cardio') metrics.restSeconds = span(metrics.restSeconds, r, r);

      // Verbindliche Ausschlüsse: exakter Name = sicher; ein Name im anderen enthalten = möglicherweise dieselbe Übung.
      for (const e of excl) {
        if (e === key) add('error', 'EXCLUDED_EXERCISE', wd, name, `${wd}: „${name}“ ist für dich verbindlich ausgeschlossen.`);
        else if (e.length >= 4 && key.length >= 4 && (key.includes(e) || e.includes(key))) add('error', 'EXCLUDED_POSSIBLE_MATCH', wd, name, `${wd}: „${name}“ ist möglicherweise eine für dich ausgeschlossene Übung.`);
      }
      // P2 (C-121): ID-/Familienabgleich über Katalogeintrag (exakter Name) oder ausdrückliche exercise_id der Antwort.
      {
        const hit = index.get(key);
        const xid = typeof x.exercise_id === 'string' ? x.exercise_id : (hit && typeof hit.exerciseId === 'string' ? hit.exerciseId : null);
        const byId = xid ? (c.catalog || []).find((/** @type {any} */ k) => k && k.exerciseId === xid) : null;
        const fam = byId && typeof byId.familyId === 'string' ? byId.familyId : (hit && typeof hit.familyId === 'string' ? hit.familyId : null);
        if (xid && exclIds.has(xid)) add('error', 'EXCLUDED_EXERCISE', wd, name, `${wd}: „${name}“ ist für dich verbindlich ausgeschlossen.`);
        else if (fam && exclFams.has(fam)) add('error', 'EXCLUDED_POSSIBLE_MATCH', wd, name, `${wd}: „${name}“ gehört zur selben Übungsfamilie wie eine für dich ausgeschlossene Übung.`);
        if (typeof x.exercise_id === 'string' && Array.isArray(c.catalog) && !byId) add('warning', 'EXERCISE_ID_UNKNOWN', wd, name, `${wd}: Übungs-ID „${short(x.exercise_id)}“ ist im AZM-Katalog unbekannt.`);
      }
      if (disliked.has(key)) add('warning', 'DISLIKED_EXERCISE', wd, name, `${wd}: „${name}“ hast du mit 👎 bewertet.`);

      // Übungserkennung und Ausstattung
      const cat = index.get(key);
      if (cat) {
        metrics.identifiedExercises++;
        if (EXERCISE_TYPES.includes(type) && cat.type !== type) add('warning', 'TYPE_DIFFERS_FROM_CATALOG', wd, name, `${wd}, ${name}: Übungsart weicht vom AZM-Katalog ab.`);
        if (have && !fitsNeeds(cat.needs, have)) add('error', 'EQUIPMENT_MISMATCH', wd, name, `${wd}: „${name}“ braucht Ausstattung, die du nicht angegeben hast.`);
        if (type !== 'cardio' && Array.isArray(x.targets)) {
          const g = metrics.muscleGroups[cat.group] || (metrics.muscleGroups[cat.group] = { days: [], workSets: 0 });
          if (!g.days.includes(wd)) g.days.push(wd);
          g.workSets += x.targets.length;
        }
      } else {
        metrics.unidentifiedExercises++;
        if (have) add('warning', 'UNVERIFIED_EQUIPMENT', wd, name, `${wd}: „${name}“ steht nicht im AZM-Katalog. Ob du sie mit deiner Ausstattung machen kannst, konnte AZM nicht prüfen.`);
      }
    }
    metrics.workSetsPerDay[wd] = daySets;
    metrics.workSetsPerWeek += daySets;
    const H = DURATION_HEURISTIC;
    metrics.estimatedMinutesPerDay[wd] = Math.max(H.minMinutes, Math.round((daySets * H.minutesPerSet + dayCardio) / H.roundTo) * H.roundTo);
  }
  if (!have && metrics.unidentifiedExercises) add('warning', 'UNIDENTIFIED_EXERCISES', null, null, `${metrics.unidentifiedExercises} Übung(en) stehen nicht im AZM-Katalog und konnten keiner Muskelgruppe sicher zugeordnet werden.`);
  if (c.cardio === 'none' && cardioCount) add('warning', 'CARDIO_NOT_REQUESTED', null, null, 'Der Plan enthält Cardio, obwohl kein Cardio gewünscht war.');
  if ((c.cardio === 'after' || c.cardio === 'days') && !cardioCount) add('warning', 'CARDIO_WISH_MISSING', null, null, 'Der gewünschte Cardio-Anteil fehlt im Plan.');
  return result();
}

/** Fehler, die nach einer Nachbearbeitung neu sind (Vergleich über Code, Tag und Übung). */
export function newErrors(before, after) {
  const k = (e) => `${e.code}|${e.day}|${e.exercise}`;
  const seen = new Set((before && Array.isArray(before.errors) ? before.errors : []).map(k));
  return (after && Array.isArray(after.errors) ? after.errors : []).filter((e) => !seen.has(k(e)));
}
// ==== AZM-Trainingsvalidator – END ====

// Trainingsplan per KI: kurzer Fragebogen → Edge Function "generate-plan" → Vorschau → übernehmen.
import { h, openSheet, closeSheet, toast, confirmSheet } from './ui.js';
import { state, save } from './store.js';
import * as S from './store.js';
import * as C from './cloud.js';
import { fillDemos } from './demos.js';
import * as CAT from './catalog.js';
import * as HC from './health-consistency.js';
import * as F from './nutrition.js';
import * as TV from './training-validator.js';
import * as EXDB from './exercise-db.js';
import * as SG from './safety-gate.js';
import * as RG from './request-guard.js';

let rerender = () => {};
export const setRerender = (fn) => { rerender = fn; };

const SEX = [['m', 'Mann'], ['f', 'Frau']];
const AGES = [['u18', 'Unter 18'], ['18', '18 bis 29'], ['30', '30 bis 44'], ['45', '45 bis 59'], ['60', '60 oder älter']];
const GOALS_M = [['muscle', 'Muskelaufbau', 'Mehr Muskeln, sichtbare Form'], ['strength', 'Kraft', 'Schwerer heben, weniger Wiederholungen'], ['fatloss', 'Fett verlieren', 'Muskeln halten, Körperfett senken'], ['fitness', 'Fit & gesund', 'Allgemeine Fitness, Ausdauer']];
const GOALS_F = [['tone', 'Straffen & formen', 'Definierter Körper, Muskeln aufbauen'], ['fatloss', 'Abnehmen', 'Körperfett senken, Muskeln halten'], ['strength', 'Kraft', 'Stärker werden'], ['fitness', 'Fit & gesund', 'Allgemeine Fitness, Ausdauer']];
const FOCUS_M = [['balanced', 'Ausgewogen', 'Ganzer Körper gleichmäßig'], ['chest_arms', 'Brust & Arme'], ['vshape', 'Rücken & Schultern', 'Breites Kreuz, V-Form'], ['legs', 'Beine']];
const FOCUS_F = [['balanced', 'Ausgewogen', 'Ganzer Körper gleichmäßig'], ['glutes', 'Po & Beine'], ['core', 'Bauch & Taille'], ['upper', 'Oberkörper & Haltung', 'Arme, Rücken, Schultern']];
const PHASE_F = [['none', 'Nein'], ['pregnant', 'Ich bin schwanger'], ['postpartum', 'Geburt in den letzten 12 Monaten']];
const LEVELS = [['beginner', 'Anfänger', 'unter 1 Jahr Training'], ['intermediate', 'Fortgeschritten', '1 bis 3 Jahre'], ['advanced', 'Erfahren', 'über 3 Jahre']];
const MINUTES = [[30, '30 Minuten'], [45, '45 Minuten'], [60, '60 Minuten'], [90, '90 Minuten']];
const EQUIP = [['gym', 'Fitnessstudio', 'Geräte, Kabelzug, Hanteln'], ['dumbbells', 'Zuhause', 'Du wählst gleich aus, was du da hast'], ['bodyweight', 'Nur Körpergewicht', 'Ganz ohne Geräte']];
const CARDIO = [['none', 'Kein Cardio'], ['after', 'Kurz nach dem Krafttraining', '10 bis 20 Minuten'], ['days', 'Eigene Cardio-Einheiten', 'z. B. Laufband, Rad, Schwimmen']];
const PAINS = [['knee', 'Knie'], ['back', 'Unterer Rücken'], ['shoulder', 'Schulter'], ['elbow', 'Ellbogen / Handgelenk'], ['hip', 'Hüfte'], ['neck', 'Nacken']];

export function canUse() { return C.enabled && !!C.user; }

// Feste Gründe der Übungsbewertung (👎). Kategorie = Schlüssel; nur diese Auswahl wird ausgewertet, nie der Freitext.
// pain und forbidden sind verbindliche Ausschlüsse, alles andere gewöhnliche Präferenzen.
export const FB_REASONS = [
  ['equipment', 'Gerät fehlt / nicht verfügbar'], ['pain', 'Schmerzen / unangenehm'], ['forbidden', 'Darf ich nicht machen'],
  ['dislike', 'Mag ich nicht'], ['too_hard', 'Zu schwer'], ['too_easy', 'Zu leicht'], ['technique', 'Technik unklar'],
];
export const EXCLUSION_KEYS = ['pain', 'forbidden'];
/**
 * Kategorie einer 👎-Bewertung. Neu (ab v1.67): feedback.reason = Schlüssel aus FB_REASONS.
 * Alt (bis v1.66): nur feedback.why – zählt nur, wenn es exakt einer festen Auswahl entspricht.
 * Eigener Text (ältere Daten: hat die Auswahl überschrieben) ist nicht sicher einzuordnen → 'unclassified'.
 */
export function feedbackCategory(fb) {
  if (!fb || fb.v !== 'down') return null;
  if (typeof fb.reason === 'string' && FB_REASONS.some(([k]) => k === fb.reason)) return fb.reason;
  const hit = FB_REASONS.find(([, label]) => label === String(fb.why || '').trim());
  return hit ? hit[0] : 'unclassified';
}
const reasonLabel = (k) => (FB_REASONS.find(([x]) => x === k) || [])[1] || '';

export function runPlanWizard() {
  if (!canUse()) return toast('Bitte zuerst anmelden.');
  // Sicherheitsangaben (Alter, Schwangerschaft/Geburt, Beschwerden) haben keine Vorgabe mehr. Gespeicherte Antworten
  // werden nur angezeigt; bestätigt ist eine Angabe erst, wenn sie in diesem Durchgang angetippt wurde (a.confirmed).
  const a = Object.assign({ sex: null, age: null, goal: 'muscle', focus: 'balanced', phase: null, level: 'intermediate', days: ['Montag', 'Mittwoch', 'Freitag'], minutes: 60, equipment: 'gym', cardio: 'after', pains: [], extra: '' }, state.aiPlanAnswers || {});
  if (!Array.isArray(a.pains)) a.pains = [];
  a.confirmed = {};
  const CONFIRM_KEY = { sex: 'sex', age: 'ageGroup', phase: 'pregnancy' };
  const isF = () => a.sex === 'f';
  F.healthCheck(); // frühere Hinweise ins Protokoll übernehmen
  // Angaben aus dem Bedarfsrechner (nur lesen): Schwangerschaft und genaues Alter
  const nutri = () => (state.nutrition && state.nutrition.profile) || null;
  const nutriPregnant = () => { const pr = nutri(); return !!(pr && pr.safety && pr.safety.pregnant === true); };
  const PHASE_STEP = { when: () => a.sex !== 'm', run: () => choice('Bist du schwanger oder hattest du kürzlich eine Geburt?', PHASE_F, 'phase', 'Dann plant die KI besonders schonend. Sprich das Training bitte mit deiner Ärztin oder Hebamme ab.') };
  const SEXC_STEP = { when: () => a.sex === 'm' && (a.phase === 'pregnant' || a.phase === 'postpartum' || nutriPregnant()), run: sexConflict };
  const steps = [
    { run: () => choice('Bist du ein Mann oder eine Frau?', SEX, 'sex', 'Damit Übungsauswahl und Schwerpunkte passen.') },
    // Release 2.0: Angabe aus dem Bedarfsrechner nur als Hinweis zeigen (keine Vorauswahl, Bestätigung bleibt nötig).
    { run: () => choice('Wie alt bist du?', AGES, 'age', nutriAge() != null ? `Im Bedarfsrechner hast du ${nutriAge()} Jahre angegeben.` : undefined) },
    { when: ageConflict, run: ageCheck },
    PHASE_STEP,
    // Das Geschlechtsfeld ist kein Nachweis: Gibt es eine gespeicherte Schwangerschaft/Geburt (hier oder im
    // Bedarfsrechner), wird auch bei „Mann“ gezielt nachgefragt statt die Angabe zu verwerfen.
    SEXC_STEP,
    { when: pregConflict, run: pregnancyCheck },
    { run: () => choice('Was ist dein Ziel?', isF() ? GOALS_F : GOALS_M, 'goal') },
    { run: () => choice('Worauf soll der Schwerpunkt liegen?', isF() ? FOCUS_F : FOCUS_M, 'focus') },
    { run: () => choice('Wie viel Trainingserfahrung hast du?', LEVELS, 'level') },
    { run: weekdays },
    { run: () => choice('Wie lange soll ein Training dauern?', MINUTES, 'minutes') },
    { run: () => choice('Wo trainierst du?', EQUIP, 'equipment') },
    { when: () => a.equipment === 'dumbbells', run: homeEquip },
    { run: () => choice('Möchtest du Cardio im Plan?', CARDIO, 'cardio') },
    { run: pains },
    { run: extra },
  ];
  let i = 0; let q = 0;
  const total = () => steps.filter((st) => !st.when || st.when()).length;
  const next = () => {
    while (i < steps.length) { const st = steps[i++]; if (!st.when || st.when()) { q++; return st.run(); } }
    return generate(a);
  };
  const header = (title, hint) => h('div', { class: 'stack' },
    h('div', { class: 'small muted' }, `Frage ${q} von ${total()}`), h('h2', {}, title), hint ? h('p', { class: 'small muted' }, hint) : null);
  function choice(title, opts, key, hint) {
    if (!opts.some(([v]) => v === a[key])) a[key] = null;
    openSheet('Plan mit KI', (close) => h('div', { class: 'stack' }, header(title, hint),
      opts.map(([v, label, sub]) => h('button', { class: `btn block left choice ${a[key] === v ? 'sel' : ''}`, onclick: () => {
        a[key] = v;
        if (CONFIRM_KEY[key]) a.confirmed[CONFIRM_KEY[key]] = true;
        if (key === 'equipment') { if (v === 'dumbbells') delete a.confirmed.equipment; else a.confirmed.equipment = true; }
        close(); next();
      } },
        h('span', { class: 'grow' }, h('div', {}, label), sub ? h('div', { class: 'small muted' }, sub) : null)))));
  }
  function weekdays() {
    openSheet('Plan mit KI', (close) => {
      const wrap = h('div', { class: 'wd-pick' });
      const draw = () => wrap.replaceChildren(...S.WEEKDAYS.map((wd) => h('button', {
        class: `btn ${a.days.includes(wd) ? 'primary' : ''}`,
        onclick: () => { a.days = a.days.includes(wd) ? a.days.filter((x) => x !== wd) : S.WEEKDAYS.filter((x) => x === wd || a.days.includes(x)); draw(); },
      }, wd.slice(0, 2))));
      draw();
      return h('div', { class: 'stack' }, header('An welchen Tagen willst du trainieren?', 'Tippe die Tage an. Die anderen Tage werden Ruhetage.'), wrap,
        h('button', { class: 'btn primary block', onclick: () => { if (!a.days.length) return toast('Bitte mindestens einen Tag wählen'); close(); next(); } }, 'Weiter'));
    });
  }
  function homeEquip() {
    // Keine Vorauswahl erfinden: ohne gespeicherte Liste ist nichts ausgewählt. „Nichts davon“ muss angetippt werden.
    let list = Array.isArray(a.home) ? a.home.filter((v) => CAT.HOME_EQUIP.some(([k]) => k === v)) : [];
    let noneTapped = false;
    openSheet('Plan mit KI', (close) => {
      const wrap = h('div', { class: 'stack' });
      const draw = () => wrap.replaceChildren(
        ...CAT.HOME_EQUIP.map(([v, label]) => h('button', { class: `btn block left choice ${list.includes(v) ? 'sel' : ''}`, onclick: () => { list = list.includes(v) ? list.filter((x) => x !== v) : [...list, v]; noneTapped = false; draw(); } },
          h('span', { class: 'grow' }, label), list.includes(v) ? '✓' : '')),
        h('button', { class: `btn block left choice ${noneTapped ? 'sel' : ''}`, onclick: () => { list = []; noneTapped = true; draw(); } }, 'Nichts davon'));
      draw();
      return h('div', { class: 'stack' }, header('Was hast du zuhause?', 'Tippe alles an, was du hast, oder „Nichts davon“. Die KI nimmt nur Übungen, die damit gehen. Übungen mit dem eigenen Körpergewicht sind immer möglich.'), wrap,
        h('button', { class: 'btn primary block', onclick: () => {
          if (!list.length && !noneTapped) return toast('Bitte wähle deine Geräte oder „Nichts davon“.');
          a.home = list.slice(); a.confirmed.equipment = true; close(); next();
        } }, 'Weiter'));
    });
  }
  function sexConflict() {
    openSheet('Plan mit KI', (close) => h('div', { class: 'stack', 'data-code': 'PREGNANCY_RECONFIRM' },
      header('Bitte kurz bestätigen', nutriPregnant() && a.phase !== 'pregnant' && a.phase !== 'postpartum'
        ? 'Im Bedarfsrechner hast du eine Schwangerschaft angegeben. Trifft das aktuell zu?'
        : 'In deinen früheren Antworten ist eine Schwangerschaft oder Geburt gespeichert. Trifft das aktuell zu?'),
      [['pregnant', 'Ich bin schwanger'], ['postpartum', 'Geburt in den letzten 12 Monaten'], ['not_applicable', 'Nein, trifft nicht zu']].map(([v, label]) =>
        h('button', { class: 'btn block left choice', 'data-v': v, onclick: () => { a.phase = v; a.confirmed.pregnancy = true; close(); next(); } }, label)),
      h('button', { class: 'btn block left choice', onclick: () => { a.sex = null; a.confirmed = {}; i = 0; q = 0; close(); next(); } },
        h('span', { class: 'grow' }, h('div', {}, 'Angaben korrigieren'), h('div', { class: 'small muted' }, 'Zurück zur ersten Frage.')))));
  }
  // Abgleich mit dem Bedarfsrechner: Widerspruch → gezielte Rückfrage. Geändert wird nur, was die Person ausdrücklich wählt.
  function ask(title, text, options) {
    openSheet('Plan mit KI', (close) => h('div', { class: 'stack reconfirm', 'data-topic': title }, header('Bitte kurz bestätigen', text),
      options.map(([label, sub, fn]) => h('button', { class: 'btn block left choice', onclick: () => { close(); fn(); } },
        h('span', { class: 'grow' }, h('div', {}, label), sub ? h('div', { class: 'small muted' }, sub) : null)))));
  }
  function nutriAge() { const pr = nutri(); return pr && Number.isInteger(pr.age) ? pr.age : null; }
  function ageConflict() { const age = nutriAge(); return age != null && !!a.age && HC.ageGroupOf(age) !== String(a.age); }
  function nutriPreg() { const pr = nutri(); return pr && pr.safety && typeof pr.safety.pregnant === 'boolean' ? pr.safety.pregnant : null; }
  function pregConflict() { const np = nutriPreg(); return (a.phase === 'pregnant' && np === false) || ((a.phase === 'none' || a.phase === 'not_applicable') && np === true); }
  function backToPregnancy() {
    a.phase = null; delete a.confirmed.pregnancy;
    i = steps.indexOf(a.sex === 'm' ? SEXC_STEP : PHASE_STEP);
    q = steps.slice(0, i).filter((st) => !st.when || st.when()).length;
    next();
  }
  function ageCheck() {
    const age = nutriAge();
    const label = (AGES.find(([v]) => v === a.age) || [])[1] || a.age;
    ask('Alter', `Im Bedarfsrechner steht Alter ${age}, hier hast du „${label}“ gewählt. Was stimmt?`, [
      [`„${label}“ stimmt`, 'Bitte aktualisiere dein Alter später auch im Bedarfsrechner. Bis dahin erstellt die KI keinen Ernährungsplan.', () => next()],
      [`${age} stimmt`, `Altersgruppe „${HC.AGE_GROUP_LABELS[HC.ageGroupOf(age)]}“ wird übernommen.`, () => { a.age = HC.ageGroupOf(age); a.confirmed.ageGroup = true; next(); }],
    ]);
  }
  function pregnancyCheck() {
    const nuPreg = nutriPreg();
    if (a.phase === 'pregnant' && nuPreg === false) {
      return ask('Schwangerschaft', 'Im Bedarfsrechner hast du keine Schwangerschaft angegeben, hier schon. Was stimmt aktuell?', [
        ['Ich bin schwanger', 'Wird auch im Bedarfsrechner vermerkt. Automatische Ernährungsziele gibt es dann nicht.', () => { F.setSafetyFlag('pregnant', true); next(); }],
        ['Ich bin nicht schwanger', 'Zurück zur Frage.', backToPregnancy],
      ]);
    }
    if ((a.phase === 'none' || a.phase === 'not_applicable') && nuPreg === true) {
      return ask('Schwangerschaft', 'Im Bedarfsrechner hast du eine Schwangerschaft angegeben, hier nicht. Was stimmt aktuell?', [
        ['Ich bin schwanger', null, () => { a.phase = 'pregnant'; a.confirmed.pregnancy = true; next(); }],
        ['Ich bin nicht (mehr) schwanger', 'Wird auch im Bedarfsrechner geändert. Bitte berechne deinen Bedarf danach neu.', () => { F.setSafetyFlag('pregnant', false); next(); }],
      ]);
    }
    next();
  }
  function pains() {
    // „Keine Beschwerden“ ist nicht mehr vorausgewählt: Weiter erst nach Antippen von „Keine Beschwerden“
    // oder mit mindestens einer angezeigten Beschwerde.
    let noneTapped = false;
    openSheet('Plan mit KI', (close) => {
      const wrap = h('div', { class: 'stack' });
      const draw = () => wrap.replaceChildren(
        h('button', { class: `btn block left choice ${noneTapped ? 'sel' : ''}`, onclick: () => { a.pains = []; noneTapped = true; draw(); } }, 'Keine Beschwerden'),
        ...PAINS.map(([v, label]) => h('button', { class: `btn block left choice ${a.pains.includes(v) ? 'sel' : ''}`, onclick: () => { a.pains = a.pains.includes(v) ? a.pains.filter((x) => x !== v) : [...a.pains, v]; noneTapped = false; draw(); } },
          h('span', { class: 'grow' }, label), a.pains.includes(v) ? '✓' : '')));
      draw();
      return h('div', { class: 'stack' }, header('Hast du Beschwerden oder alte Verletzungen?', 'Mehrere möglich. Die KI wählt dann schonende Übungen.'), wrap,
        h('button', { class: 'btn primary block', onclick: () => {
          if (!a.pains.length && !noneTapped) return toast('Bitte wähle „Keine Beschwerden“ oder deine Beschwerden.');
          a.confirmed.pains = true; close(); next();
        } }, 'Weiter'));
    });
  }
  function extra() {
    openSheet('Plan mit KI', (close) => {
      const ta = h('textarea', { class: 'text-input', rows: 3, maxlength: LIMITS.wishes, placeholder: 'z. B. Lieblingsübungen, keine Kniebeugen, Wettkampf im Mai' }, a.extra || '');
      return h('div', { class: 'stack' }, header('Sonst noch etwas?', 'Optional: Lieblingsübungen, Übungen, die du nicht magst, besondere Ziele.'), ta,
        h('button', { class: 'btn primary block big', onclick: () => { a.extra = ta.value.trim(); close(); next(); } }, '✨ Plan erstellen'));
    });
  }
  next();
}

// Vorhandene Geräte: null = Studio (alles), [] = keine, Liste = zuhause. undefined = unklar → kein Plan, nichts raten.
const LOCATION = { gym: 'gym', dumbbells: 'home', bodyweight: 'bodyweight' };
const haveOf = (a) => (a.equipment === 'gym' ? null : a.equipment === 'bodyweight' ? [] : a.equipment === 'dumbbells' && Array.isArray(a.home) ? a.home : undefined);

const disliked = () => Object.values(state.exercises).filter((e) => e.feedback && e.feedback.v === 'down');
const excludedList = () => disliked().filter((e) => EXCLUSION_KEYS.includes(feedbackCategory(e.feedback)));
const ordinaryDisliked = () => disliked().filter((e) => !EXCLUSION_KEYS.includes(feedbackCategory(e.feedback)));
const liked = () => Object.values(state.exercises).filter((e) => e.feedback && e.feedback.v === 'up');
const newestFirst = (list) => list.slice().sort((x, y) => (y.feedback.at || 0) - (x.feedback.at || 0));

// Grenzen wie in der Edge Function generate-plan (LIMITS)
export const LIMITS = { wishes: 600, name: 80, reason: 120, liked: 40, disliked: 40, known: 120, exclusions: 200 };

/**
 * Anfrage für die Edge Function generate-plan (Version 2): alle Angaben strukturiert.
 * Sicherheitsangaben (Geschlecht, Alter, Schwangerschaft, Beschwerden) werden nie gekürzt;
 * begrenzt werden nur Freitext, Bewertungen und Übungsliste. Den Prompt baut der Server.
 */
export function buildRequest(a, known = []) {
  // Ort: fehlend bleibt null, unbekannte Werte gehen unverändert an den Server (wird dort abgelehnt) – nie „zuhause“ raten.
  const location = a.equipment == null ? null : (LOCATION[a.equipment] ?? String(a.equipment));
  // Verbindliche Ausschlüsse vollständig (keine 40er-Grenze); gewöhnliche 👎: nicht einordenbare zuerst, dann neueste.
  const excl = excludedList();
  const ordinary = newestFirst(ordinaryDisliked());
  const no = [...ordinary.filter((e) => feedbackCategory(e.feedback) === 'unclassified'), ...ordinary.filter((e) => feedbackCategory(e.feedback) !== 'unclassified')].slice(0, LIMITS.disliked);
  const noNames = new Set([...excl, ...disliked()].map((e) => e.name.toLowerCase()));
  const yes = newestFirst(liked()).filter((e) => !noNames.has(e.name.toLowerCase())).slice(0, LIMITS.liked);
  const c = a.confirmed || {};
  // Mann + gespeicherte Schwangerschaft/Geburt: Wert unverändert schicken (Server meldet Widerspruch), nicht still ändern.
  const stalePhase = a.phase === 'pregnant' || a.phase === 'postpartum';
  return {
    kind: 'training',
    version: 2,
    profile: {
      sex: a.sex ?? null,
      ageGroup: a.age ?? null,
      pregnancy: a.sex === 'm' ? (stalePhase ? a.phase : 'not_applicable') : (a.phase ?? null),
      pains: Array.isArray(a.pains) ? a.pains.slice() : null,
    },
    // true nur, wenn die Angabe in diesem Fragebogen-Durchgang angetippt wurde (siehe runPlanWizard).
    confirmed: { sex: c.sex === true, ageGroup: c.ageGroup === true, pregnancy: c.pregnancy === true, pains: c.pains === true, equipment: c.equipment === true },
    training: { goal: a.goal ?? null, focus: a.focus ?? null, level: a.level ?? null, days: Array.isArray(a.days) ? a.days.slice() : null, minutes: a.minutes ?? null, cardio: a.cardio ?? null },
    equipment: { location, home: location === 'home' ? (Array.isArray(a.home) ? a.home.slice() : null) : [] },
    exclusions: excl.map((e) => ({ name: e.name.slice(0, LIMITS.name), category: feedbackCategory(e.feedback) })),
    preferences: {
      liked: yes.map((e) => e.name.slice(0, LIMITS.name)),
      disliked: no.map((e) => {
        const cat = feedbackCategory(e.feedback);
        const reason = e.feedback.note || reasonLabel(e.feedback.reason) || e.feedback.why || '';
        return { name: e.name.slice(0, LIMITS.name), reason: String(reason).slice(0, LIMITS.reason), category: cat };
      }),
    },
    wishes: String(a.extra || '').slice(0, LIMITS.wishes),
    known: known.map((n) => String(n).slice(0, LIMITS.name)).slice(0, LIMITS.known),
  };
}

// Prüf-Kontext für den Trainingsvalidator (gleiche Angaben wie trainingContext() in der Edge Function).
export function planContext(a, have) {
  return {
    days: Array.isArray(a.days) ? a.days.slice() : [],
    cardio: a.cardio ?? null,
    have: have === undefined ? null : have,
    exclusions: excludedList().map((e) => e.name),
    // P2 (C-121): gleiche ID-/Familienauflösung wie trainingContext() im Server.
    exclusionRefs: (({ exerciseIds, familyIds }) => ({ exerciseIds, familyIds }))(EXDB.resolveExclusions(excludedList().map((e) => e.name))),
    disliked: ordinaryDisliked().map((e) => e.name),
    // P0.1b.2: ungeklärte ältere 👎 (eigener Text) sind kein gewöhnliches Missfallen → nie automatisch ersetzen.
    unclear: ordinaryDisliked().filter((e) => feedbackCategory(e.feedback) === 'unclassified').map((e) => e.name),
    catalog: CAT.VALIDATOR_CATALOG,
  };
}

// Risikogruppen: Ein Plan wird hier nie als „geprüft/sicher“ bezeichnet (siehe Vorschau).
export function riskReasons(a) {
  const r = [];
  if (a.age === 'u18') r.push('unter 18');
  if (a.phase === 'pregnant') r.push('Schwangerschaft');
  if (a.phase === 'postpartum') r.push('Geburt in den letzten 12 Monaten');
  if (Array.isArray(a.pains) && a.pains.length) r.push('Beschwerden');
  return r;
}

/**
 * Antwort des Servers prüfen und aufbereiten. Reihenfolge: Rohantwort prüfen → normalize() → fitPlan() → erneut prüfen.
 * Fehler, die erst durch die Nachbearbeitung entstehen, werden zusätzlich als POSTPROCESS_INVALIDATED gemeldet.
 * Der Plan gilt nur als brauchbar, wenn die letzte Prüfung keine Fehler hat. post ist nur für Tests austauschbar.
 */
export function processPlan(data, ctx, post = fitPlan) {
  const raw = TV.validateTrainingPlan(data, ctx);
  const plan = normalize(data);
  const fitted = post(JSON.parse(JSON.stringify(plan ?? null)), ctx);
  const check = TV.validateTrainingPlan(fitted && fitted.plan !== undefined ? fitted.plan : fitted, ctx);
  const out = fitted && fitted.plan !== undefined ? fitted : { plan: fitted, changes: [], unresolved: [] };
  const regress = TV.newErrors(raw, check).map((e) => ({ ...e, code: 'POSTPROCESS_INVALIDATED', original: e.code, message: `Nachbearbeitung der App: ${e.message}` }));
  if (regress.length) { check.errors.push(...regress); check.ok = false; }
  return { ...out, check, raw };
}

// P0.2: asynchrone Planantworten nur im unveränderten Kontext/Konto und bei unveränderter Safety-Lage; keine Doppelanfragen.
const guards = RG.createRequestGuards({
  context: () => S.contextToken(), isCurrent: (c) => S.contextIsCurrent(c),
  userId: () => (C.user ? C.user.id : null), safetySig: () => SG.safetySignature(state),
});

async function generate(a) {
  const { confirmed, ...keep } = a; // Bestätigungen gelten nur für diesen Durchgang und werden nicht gespeichert
  state.aiPlanAnswers = keep; save({ silent: true });
  const have = haveOf(a);
  if (have === undefined) return toast('Bitte beantworte die Fragen zur Ausstattung noch einmal.');
  const g = guards.begin('training_plan');
  if (!g) return toast('Ein Plan wird schon erstellt, oder die Sicherheitslage ist gerade nicht lesbar.');
  openSheet('KI erstellt deinen Plan …', h('div', { class: 'stack center' }, h('div', { class: 'spinner' }),
    h('p', { class: 'muted small' }, 'Das dauert meist 30 bis 60 Sekunden. Lass die App dabei offen.')));
  let data;
  try {
    const no = new Set(disliked().map((e) => e.name.toLowerCase()));
    const known = (have ? CAT.CATALOG.filter((c) => CAT.fits(c.nr, have)).map((c) => c.name) : [...new Set([...liked(), ...Object.values(state.exercises)].map((e) => e.name))]).filter((n) => !no.has(n.toLowerCase()));
    const res = await C.client.functions.invoke('generate-plan', { body: buildRequest(a, known) });
    const v = g.check();
    if (!v.ok) { closeSheet(); return toast(RG.discardText(v.reason)); }
    if (res.error) {
      const error = res.error;
      let msg = 'Die KI ist gerade nicht erreichbar.';
      let j = null;
      try { j = await error.context.json(); } catch (e) { /* ignorieren */ }
      if (j && j.code === 'PLAN_INVALID') { closeSheet(); return rejectSheet(j.details || [], a, j.error); }
      // P0.1b.1: strukturierte Sperre des Safety-Gates – kein automatischer Neuversuch, kein Rückfall auf ein älteres
      // Protokoll, nichts wird übernommen oder gespeichert. Keine Gründe/Codes anzeigen (keine medizinische Bewertung).
      if (j && j.safety && j.safety.blocked === true) { closeSheet(); return blockedSheet(j.safety, j.code); }
      if (j) {
        if (j.error) msg = j.error;
        if (j.details && j.details.length && j.code !== 'MISSING_SAFETY_INFO' && j.code !== 'CLIENT_OUTDATED') msg += ` (${j.details[0].message})`;
        // Alte Server-Funktion kennt das neue Format noch nicht
        if (!j.code && /mindestens einen Trainingstag/.test(j.error || '')) msg = 'Die KI-Funktion „generate-plan“ muss noch aktualisiert werden.';
      }
      if (error.context && error.context.status === 404) msg = 'Die KI-Funktion „generate-plan“ ist noch nicht eingerichtet.';
      throw new Error(msg);
    }
    data = res.data;
  } catch (e) {
    closeSheet();
    return toast(e.message || 'Fehler beim Erstellen');
  } finally { g.end(); }
  closeSheet();
  const ctx = planContext(a, have);
  const r = processPlan(data, ctx);
  if (!r.check.ok) return rejectSheet(r.check.errors, a);
  preview(r, a, { ...ctx, guard: g });
}

// Safety-Gate hat gesperrt (P0.1b.1): ohne „Nochmal versuchen“, ohne Codes, ohne Diagnose. Bisheriger Plan und Verlauf
// bleiben unverändert; nichts wird gespeichert.
// P0.1b.2 (B01): zentrale Safety-Anzeige statt eines einheitlichen Textes. Eine bekannte Notfall-, Dringend- oder
// Stop-Meldung steht zuerst; der Hinweis zur nicht verfügbaren KI folgt nur als Nebensatz. Technische Fehler werden nie
// als medizinische Bewertung dargestellt.
export const BLOCKED_TEXT = 'Der KI-Trainingsplan ist derzeit nicht verfügbar. Das ist keine medizinische Bewertung. Dein bisheriger Plan und dein Verlauf bleiben unverändert.';
function blockedSheet(safety, code) {
  const d = SG.display(safety, code);
  openSheet(d.priority ? d.title : 'KI-Trainingsplan nicht verfügbar', (close) => h('div', { class: 'stack', 'data-code': 'SAFETY_BLOCKED', 'data-kind': d.kind },
    d.priority ? SG.safetyBox(d) : null,
    d.priority ? null : h('p', {}, d.kind === 'TECHNICAL' ? 'Der KI-Trainingsplan ist gerade aus technischen Gründen nicht verfügbar. Das ist keine medizinische Bewertung. Dein bisheriger Plan und dein Verlauf bleiben unverändert.' : BLOCKED_TEXT),
    d.priority || d.kind === 'TECHNICAL' || d.kind === 'FEATURE_NOT_RELEASED' ? null : SG.safetyBox(d),
    h('button', { class: 'btn block', onclick: () => close() }, 'Schließen')));
}

// Plan abgelehnt: nichts wird übernommen oder gespeichert, der bisherige Plan bleibt.
function rejectSheet(errors, a, text) {
  const list = (Array.isArray(errors) ? errors : []).filter((e) => e && e.message);
  openSheet('Plan nicht übernommen', (close) => h('div', { class: 'stack', 'data-code': 'PLAN_REJECTED' },
    h('p', {}, text || 'Die KI hat keinen gültigen Trainingsplan geliefert. Dein bisheriger Plan bleibt unverändert.'),
    list.length ? h('div', { class: 'card inner stack' }, h('strong', { class: 'small' }, 'Gefundene Fehler'),
      list.slice(0, 6).map((e) => h('div', { class: 'small muted plan-error', 'data-code': e.code }, e.message)),
      list.length > 6 ? h('div', { class: 'small muted' }, `… und ${list.length - 6} weitere`) : null) : null,
    h('button', { class: 'btn primary block', onclick: () => { close(); generate(a); } }, '↻ Nochmal versuchen'),
    h('button', { class: 'btn block', onclick: () => close() }, 'Schließen')));
}

/**
 * Nachbearbeitung nach der KI: tauscht NUR Übungen, die exakt (Name) im AZM-Katalog stehen und
 * (a) nicht zur Ausstattung passen, (b) verbindlich ausgeschlossen oder (c) mit 👎 bewertet sind.
 * Ersatz nur aus demselben Bereich (Gruppe UND Bereich laut Katalog), passend zur Ausstattung, nicht ausgeschlossen,
 * nicht bewertet, noch nicht in der Einheit und mit verträglicher Art (Cardio nur gegen Cardio).
 * Ohne solchen Ersatz bleibt die Übung unverändert stehen (der Validator meldet sie dann) – nie stillschweigend löschen.
 * Unbekannte Namen werden nicht erraten (keine Namensregeln, keine Ähnlichkeitssuche).
 */
function fitPlan(plan, ctx) {
  const changes = [];
  const unresolved = [];
  // P0.1b.2: automatischer Ersatz braucht die Freigabe auto_substitution (Default-off). Ohne Freigabe bleibt jede
  // Übung unverändert stehen und wird als nicht aufgelöst gemeldet (der Validator lehnt den Plan dann nachvollziehbar
  // ab). Schmerz-, medizinische und ungeklärte Ausschlüsse werden NIE automatisch ersetzt, auch nicht mit Freigabe.
  // Gleiche Muskelgruppe/gleicher Bereich beweist keine Gleichwertigkeit; Gewichte werden nicht übertragen.
  const g = SG.gate(state, 'aiplan.fitPlan');
  const auto = SG.released(g);
  const safety = { entryPoint: 'aiplan.fitPlan', allowed: false, route: g.route, reasonCodes: g.reasonCodes.slice(), displayKind: g.display.kind };
  if (!plan || !Array.isArray(plan.days)) return { plan, changes, unresolved, safety };
  const unclear = new Set(((ctx && ctx.unclear) || []).map(TV.normName));
  const index = TV.catalogIndex(CAT.VALIDATOR_CATALOG);
  const have = ctx && Array.isArray(ctx.have) ? ctx.have : null;
  const excl = new Set(((ctx && ctx.exclusions) || []).map(TV.normName));
  const dis = new Set(((ctx && ctx.disliked) || []).map(TV.normName));
  for (const d of plan.days) {
    if (!d || d.rest || !Array.isArray(d.exercises)) continue;
    const inDay = new Set(d.exercises.map((x) => TV.normName(x && x.name)));
    for (const x of d.exercises) {
      if (!x || typeof x.name !== 'string') continue;
      const c = index.get(TV.normName(x.name));
      if (!c) continue;
      const reason = excl.has(TV.normName(c.name)) ? 'excluded' : !TV.fitsNeeds(c.needs, have) ? 'equipment' : dis.has(TV.normName(c.name)) ? 'disliked' : null;
      if (!reason) continue;
      if (!auto) { unresolved.push({ day: d.weekday, exercise: x.name, reason, blocked: 'SUBSTITUTION_NOT_RELEASED' }); continue; }
      if (reason === 'excluded' || unclear.has(TV.normName(c.name))) { unresolved.push({ day: d.weekday, exercise: x.name, reason, blocked: 'NEVER_AUTO_FOR_EXCLUSION' }); continue; }
      const rep = CAT.VALIDATOR_CATALOG.find((k) => k.group === c.group && k.sub === c.sub && k.nr !== c.nr
        && TV.fitsNeeds(k.needs, have) && !excl.has(TV.normName(k.name)) && !dis.has(TV.normName(k.name)) && !inDay.has(TV.normName(k.name))
        && (k.type === 'cardio') === (x.type === 'cardio'));
      if (!rep) { unresolved.push({ day: d.weekday, exercise: x.name, reason }); continue; }
      changes.push({ day: d.weekday, from: x.name, to: rep.name, reason, area: `${c.group} / ${c.sub}` });
      inDay.add(TV.normName(rep.name));
      const why = reason === 'excluded' ? 'für dich ausgeschlossen' : reason === 'equipment' ? 'passt nicht zu deiner Ausstattung' : 'du hast 👎 gegeben';
      x.note = `Statt „${x.name}“ (${why}). ${x.note || ''}`.trim().slice(0, 200);
      x.name = rep.name;
      x.type = rep.type;
    }
  }
  return { plan, changes, unresolved, safety };
}

/**
 * Nur Form vereinheitlichen, nichts erfinden: Tage in Wochentagsreihenfolge (doppelte und unbekannte bleiben erhalten,
 * damit der Validator sie sieht), Texte trimmen. Keine Standardwerte für Ziele, Pausen oder Übungsart, kein Kürzen von
 * Listen, kein Umdeuten leerer Trainingstage zu Ruhetagen (bis v1.69 geschah all das stillschweigend).
 */
function normalize(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
  const trim = (v) => (typeof v === 'string' ? v.trim() : v);
  const rank = (d) => { const i = d && typeof d === 'object' ? S.WEEKDAYS.indexOf(d.weekday) : -1; return i < 0 ? 99 : i; };
  const ex = (x) => (!x || typeof x !== 'object' || Array.isArray(x) ? x : {
    name: trim(x.name), type: x.type, targets: Array.isArray(x.targets) ? x.targets.map(trim) : x.targets,
    rest_seconds: x.rest_seconds, note: typeof x.note === 'string' ? x.note.trim().slice(0, 200) : '',
  });
  const day = (d) => (!d || typeof d !== 'object' || Array.isArray(d) ? d : {
    weekday: trim(d.weekday), rest: d.rest, name: typeof d.name === 'string' ? d.name.trim().slice(0, 60) : '',
    exercises: Array.isArray(d.exercises) ? d.exercises.map(ex) : d.exercises,
  });
  const days = Array.isArray(data.days) ? data.days.map((d, i) => [d, i]).sort((x, y) => rank(x[0]) - rank(y[0]) || x[1] - y[1]).map(([d]) => day(d)) : data.days;
  return { name: typeof data.name === 'string' ? data.name.trim() : '', summary: typeof data.summary === 'string' ? data.summary : '', tips: typeof data.tips === 'string' ? data.tips : '', days };
}

const REASON_TEXT = { equipment: 'Ausstattung', excluded: 'ausgeschlossen', disliked: '👎' };

function preview(r, a, ctx) {
  const plan = r.plan;
  const check = r.check;
  const unverified = check.warnings.filter((w) => w.code === 'UNVERIFIED_EQUIPMENT');
  const flagged = new Set(unverified.map((w) => `${w.day}|${w.exercise}`));
  const otherWarn = check.warnings.filter((w) => w.code !== 'UNVERIFIED_EQUIPMENT');
  const risk = riskReasons(a);
  let ack = !unverified.length;
  openSheet(plan.name || 'KI-Plan', (close) => {
    const ackBox = unverified.length ? h('label', { class: 'row small ack', 'data-code': 'ACK_UNVERIFIED' },
      h('input', { type: 'checkbox', onchange: (e) => { ack = e.target.checked; } }),
      h('span', { class: 'grow' }, `Ich prüfe selbst, ob ich die ${unverified.length} markierte${unverified.length > 1 ? 'n' : ''} Übung${unverified.length > 1 ? 'en' : ''} mit meiner Ausstattung machen kann.`)) : null;
    return h('div', { class: 'stack' },
      plan.summary && h('p', { class: 'small' }, plan.summary),
      h('div', { class: 'card inner stack small', 'data-code': 'VALIDATION_STATUS' },
        h('strong', {}, '✓ Technisch geprüft'),
        h('div', { class: 'muted' }, 'AZM hat Wochentage, Trainingstage, Sätze, Wiederholungen, Pausen, doppelte und ausgeschlossene Übungen geprüft, die Ausstattung nur bei Übungen aus dem AZM-Katalog. Nicht geprüft: ob der Plan fachlich oder medizinisch zu dir passt.'),
        risk.length ? h('div', { class: 'warn', 'data-code': 'RISK_NOTE' }, `Wegen deiner Angaben (${risk.join(', ')}) gilt dieser Plan nicht als geprüft oder sicher. Bitte sprich ihn mit deiner Ärztin oder deinem Arzt ab, bevor du startest.`) : null),
      r.changes.length ? h('div', { class: 'card inner stack small', 'data-code': 'PLAN_CHANGES' }, h('strong', {}, `${r.changes.length} Übung${r.changes.length > 1 ? 'en' : ''} von AZM getauscht (gleicher Bereich laut AZM-Katalog)`),
        r.changes.map((c) => h('div', { class: 'muted' }, `${c.day}: ${c.from} → ${c.to} (${REASON_TEXT[c.reason]})`))) : null,
      otherWarn.length ? h('div', { class: 'card inner stack small', 'data-code': 'PLAN_WARNINGS' }, h('strong', {}, 'Hinweise'),
        otherWarn.slice(0, 8).map((w) => h('div', { class: 'muted', 'data-code': w.code }, w.message))) : null,
      plan.days.map((d) => h('div', { class: `card inner stack ${d.rest ? 'muted' : ''}` },
        h('div', { class: 'row between' }, h('strong', {}, d.weekday), h('span', { class: 'small muted' }, d.rest ? 'Ruhetag' : d.name)),
        d.exercises.map((x) => h('div', { class: 'day-ex' }, h('div', {}, x.name, flagged.has(`${d.weekday}|${x.name}`) ? h('span', { class: 'small warn', 'data-code': 'UNVERIFIED_EQUIPMENT' }, ' · nicht im AZM-Katalog, Ausstattung nicht geprüft') : null),
          h('div', { class: 'muted small' }, x.type === 'cardio' ? x.targets.join(' ') : `${x.targets.length} Sätze · ${x.targets.join(' / ')} · ${x.rest_seconds} s Pause`),
          x.note ? h('div', { class: 'muted small' }, x.note) : null)))),
      plan.tips && h('p', { class: 'small muted' }, '💡 ', plan.tips),
      ackBox,
      h('button', { class: 'btn primary block big', onclick: () => {
        if (!ack) return toast('Bitte bestätige zuerst die markierten Übungen.');
        const doIt = () => {
          // P0.2: Vorschau/Bestätigung kann veraltet sein (Kontowechsel, neue Warnung, neuere Anfrage) → nichts übernehmen.
          const v = ctx && ctx.guard ? ctx.guard.check() : { ok: true };
          if (!v.ok) { close(); return toast(RG.discardText(v.reason)); }
          if (!apply(plan, ctx, { ackUnverified: unverified.length > 0 })) return;
          close(); toast('Neuer Plan übernommen'); location.hash = '#/plan'; rerender();
        };
        if (state.setupDone && state.days.some((d) => d.items.length)) {
          confirmSheet('Plan ersetzen?', 'Dein aktueller Plan wird ersetzt. Dein Trainingsverlauf bleibt erhalten, und du kannst den alten Plan im Trainingsplan wiederherstellen.', 'Ersetzen', doIt);
        } else doIt();
      } }, 'Plan übernehmen'),
      h('button', { class: 'btn block', onclick: () => { close(); generate(a); } }, '↻ Neu erstellen'),
      h('p', { class: 'small muted' }, 'Von einer KI erstellt. Höre auf deinen Körper und frag bei Beschwerden einen Arzt.'));
  });
}

/**
 * Plan übernehmen – nur mit aktueller Safety-Freigabe (P0.1b.2) und nach erneuter, fehlerfreier Prüfung. Gibt false
 * zurück und ändert nichts (Plan, Woche, Backup, planMeta), wenn eines davon fehlt. Die Freigabe wird bei JEDEM Aufruf
 * neu bestimmt: eine geöffnete Vorschau, eine ältere Antwort, eine gespeicherte oder übergebene Decision-ID oder ein
 * Objekt mit allowed: true gewähren nichts (extra.decision/decisionId werden nicht ausgewertet).
 */
function apply(plan, ctx, extra = {}) {
  const g = SG.gate(state, 'aiplan.apply');
  if (!SG.released(g)) {
    SG.showSafety(g.display.priority ? g.display : SG.display({ route: 'STANDARD_SCOPE', reasonCodes: ['FEATURE_NOT_RELEASED'] }), 'Plan nicht übernommen');
    return false;
  }
  const check = TV.validateTrainingPlan(plan, ctx);
  if (!check.ok) {
    toast('Der Plan ist nicht gültig und wurde nicht übernommen. Dein bisheriger Plan bleibt unverändert.');
    return false;
  }
  if (state.days && state.days.length) state.planBackup = { days: state.days, week: state.week, at: Date.now() };
  const days = [];
  const week = [];
  for (const d of plan.days) {
    if (d.rest) { week.push(null); continue; }
    const day = { id: S.uid(), name: d.name || 'Training', rest: false, items: [] };
    for (const x of d.exercises) {
      const isNew = !Object.values(state.exercises).some((e) => e.name.toLowerCase() === x.name.toLowerCase());
      const step = /kurzhantel|\bkh\b|dumbbell/i.test(x.name) ? 1 : 2.5;
      const e = S.addExercise(x.name, x.type, step);
      if (isNew) { e.rest = x.rest_seconds; if (x.note) e.note = x.note; }
      // Reine Zahlen als Zahl speichern (wie bisher), alle anderen Ziele unverändert als Text.
      const targets = x.targets.map((t) => (typeof t === 'string' && /^\d+$/.test(t) ? Number(t) : t));
      day.items.push({ exId: e.id, optional: false, targets });
    }
    days.push(day);
    week.push(day.id);
  }
  state.days = days;
  state.week = week;
  state.setupDone = true;
  // Technische Planmetriken (ohne Bewertung). „uncertain“ beschreibt, was nur geschätzt ist.
  state.planMeta = { source: 'ai', validatorVersion: check.validatorVersion, at: Date.now(), metrics: check.metrics,
    warnings: check.warnings.map((w) => ({ code: w.code, day: w.day, exercise: w.exercise })), ackUnverified: !!extra.ackUnverified };
  save();
  fillDemos(Object.values(state.exercises));
  return true;
}

export function restoreBackup() {
  const b = state.planBackup;
  if (!b) return;
  confirmSheet('Vorherigen Plan wiederherstellen?', 'Der aktuelle Plan wird dabei gesichert, du kannst also zurückwechseln.', 'Wiederherstellen', () => {
    const cur = { days: state.days, week: state.week, at: Date.now() };
    state.days = b.days; state.week = b.week; state.planBackup = cur;
    save(); rerender(); toast('Plan wiederhergestellt');
  });
}

// Für Tests (P0.2): Planerstellung direkt starten (gleicher Ablauf wie am Ende des Assistenten).
export const _generate = (/** @type {any} */ a) => generate(a);

// Für Tests: Vorschau direkt aus einer KI-Antwort öffnen (mit Prüfung wie in generate()).
export function previewFromData(data, a = {}, have = null) {
  const ctx = planContext({ days: S.WEEKDAYS.filter((wd) => (data.days || []).some((d) => d && d.weekday === wd && d.rest === false)), cardio: null, ...a }, have);
  const r = processPlan(data, ctx);
  if (!r.check.ok) { rejectSheet(r.check.errors, a); return r; }
  preview(r, a, ctx);
  return r;
}
export const _normalize = (data) => normalize(data);
export const _fit = (data, ctx) => fitPlan(normalize(data), ctx);
export const _apply = (plan, ctx, extra) => apply(plan, ctx, extra);
export const PAIN_KEYS = PAINS.map(([k]) => k);

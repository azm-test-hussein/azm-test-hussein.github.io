// ==== AZM-Ernährungsregeln – BEGIN ====
// Gemeinsame, deterministische Berechnung und Prüfung der Tagesziele (Kalorien, Eiweiß, Kohlenhydrate, Fett).
// Dieselbe Logik steht wörtlich (nur mit Typangaben) in supabase/functions/generate-plan/index.ts;
// tests/nutrition-rules.test.mjs prüft, dass beide Fassungen nach Entfernen der Typen gleich sind.
//
// Wissenschaftliche Grundlage: nur die Grundumsatz-Schätzung nach Mifflin-St Jeor (Mifflin et al. 1990,
// https://pubmed.ncbi.nlm.nih.gov/2305711/, entwickelt an Erwachsenen). Das Ergebnis ist eine SCHÄTZUNG, kein Messwert.
// Alle anderen Zahlen hier sind vorläufige AZM-Produktregeln oder technische Plausibilitätsgrenzen,
// KEINE allgemeingültigen medizinischen Empfehlungen (Begründungen: Bericht AZM_AI_PHASE_3_1_REPORT.md).
//
// Quellen (vom Auftraggeber vorgegeben; geprüft am 10.12.2026 soweit abrufbar, siehe Bericht Abschnitt 13):
// - Mifflin et al. (1990): Formel für den Ruheenergieumsatz, entwickelt an 498 gesunden Erwachsenen
//   im Alter von 19 bis 78 Jahren (Abstract geprüft): https://pubmed.ncbi.nlm.nih.gov/2305711/
// - DGE, Energiezufuhr: Richtwerte, PAL-Konzept, große individuelle Streuung: https://www.dge.de/gesunde-ernaehrung/faq/energiezufuhr/
// - NICE NG246, Physical activity and diet (Seite nicht abrufbar, Inhalt nicht geprüft): https://www.nice.org.uk/guidance/ng246/chapter/Physical-activity-and-diet
// - NIDDK Body Weight Planner: nur für Erwachsene ab 18, nicht in Schwangerschaft/Stillzeit: https://www.niddk.nih.gov/health-information/weight-management/body-weight-planner
// - ESPEN Geriatrie (Seite nicht abrufbar, Inhalt nicht geprüft): https://pubmed.ncbi.nlm.nih.gov/35306388/
// - DGE, Referenzwerte Protein: 0,8 g/kg (ab 65: 1,0 g/kg), bezogen auf Normalgewicht: https://www.dge.de/wissenschaft/referenzwerte/protein/
// Vorläufige AZM-Produktregeln (nicht aus diesen Quellen abgeleitet, bewusst konservativ): 15 %/500-kcal-Defizit,
// Ausschluss ≤ 1.200 kcal, BMI-Grenzen 18,5/25 für die Zielwahl, Altersgrenzen 18/65, Ausschluss der Sonderfälle,
// Aktivitätsfaktoren und Makroverteilung (bisherige AZM-Heuristik, wissenschaftliche Überarbeitung folgt).

export const NUTRITION_RULES_VERSION = 1;

// Technische Plausibilitätsgrenzen (Tippfehler, falsche Einheiten), keine medizinischen Grenzwerte.
export const NUTRITION_LIMITS = {
  age: { min: 10, max: 120 }, // ganze Jahre
  height: { min: 100, max: 250 }, // cm (fängt z. B. „1,80“ statt 180 ab)
  weight: { min: 30, max: 350 }, // kg
  sessions: { min: 0, max: 14 }, // Trainingseinheiten pro Woche, ganzzahlig
  bmi: { min: 10, max: 100 }, // nur zur Erkennung unmöglicher Kombinationen aus Größe und Gewicht
  kcal: { max: 10000 }, // manuelle Ziele
  grams: { max: 1500 }, // manuelle Ziele je Makronährstoff
};

// Bisherige AZM-Heuristik (unverändert seit v1.x, wissenschaftliche Überarbeitung folgt später).
export const ACTIVITY_FACTORS = { sitting: 1.2, light: 1.3, active: 1.45, very: 1.6 };
export const SESSION_FACTOR = { perSession: 0.035, maxSessions: 7 };
export const NUTRITION_GOALS = ['gain', 'keep', 'lose'];

// Vorläufige AZM-Produktregeln
export const NUTRITION_RULES = {
  gainSurplus: 300, // kcal, bisherige Muskelaufbau-Regel (unverändert)
  lossShare: 0.15, // Defizit = min(15 % des geschätzten Gesamtbedarfs, 500 kcal)
  lossMax: 500,
  minKcal: 1200, // Ziele von 1.200 kcal oder weniger werden nie automatisch erzeugt (Ausschlussgrenze, kein Sicherheitsnachweis darüber)
  adultAge: 18, // darunter keine automatischen Ziele
  noLossFromAge: 65, // ab diesem Alter keine automatische Abnehmplanung
  bmiUnder: 18.5, // darunter nur „Gewicht halten“
  bmiLossMin: 25, // darunter keine automatische Abnehmplanung
  proteinPerKg: 2, // bisherige Verteilung (unverändert): Eiweiß 2 g/kg,
  fatPerKg: 0.9, // Fett max(0,9 g/kg, 25 % der Kalorien), Rest Kohlenhydrate
  fatShare: 0.25,
  toleranceCalc: 2, // kcal, exakte Rundungsgrenze der automatischen Berechnung (siehe checkTargets)
  toleranceManual: 13, // kcal, Rundung ganzer Gramm (±0,5 g × (4+4+9) = 8,5) + Ziel in Zehnern (±5)
};

// Schlauchmagen-Modus (Entscheidung Auftraggeber 15.12.2026: kein Ausschluss, eigene Ziele). Werte sind Entwurf und
// fachlich zu prüfen. Grundlage: ASMBS-Leitlinie 2019 (Mechanick et al.: Eiweiß mind. 60 g/Tag, bis 1,5 g/kg
// Idealgewicht, Flüssigkeit, lebenslange Supplementierung), AWMF-S3-Leitlinie 088-001 (Kostaufbau nach der OP).
// Kalorien je Phase: übliche Orientierungswerte aus Klinik-Merkblättern (vorläufige AZM-Produktregel).
export const BARIATRIC_PHASES = ['0-1', '1-3', '3-6', '6-12', '12+'];
export const BARIATRIC_RULES = { proteinMin: 60, proteinPerKgIdeal: 1.2, proteinMaxPerKgIdeal: 1.5, idealBmi: 25, fluidMl: 1500, fatShare: 0.3,
  kcalByPhase: { '1-3': 800, '3-6': 1000, '6-12': 1200 } };
export const BARIATRIC_TIPS = [
  'Eiweiß zuerst essen, 5–6 kleine Mahlzeiten, langsam essen und gut kauen.',
  'Essen und Trinken trennen (etwa 30 Minuten Abstand), mindestens 1,5 Liter am Tag in kleinen Schlucken.',
  'Zuckerhaltige Getränke und Alkohol meiden. Vitamine und Mineralstoffe lebenslang nach Absprache mit deinem Ärzteteam.',
];

export const SAFETY_FLAGS = ['pregnant', 'breastfeeding', 'bariatric', 'eatingDisorder', 'medical'];
export const SAFETY_LABELS = {
  pregnant: 'Schwangerschaft',
  breastfeeding: 'Stillzeit',
  bariatric: 'Schlauchmagen oder andere Adipositas-OP',
  eatingDisorder: 'Essstörung (jetzt oder früher)',
  medical: 'Erkrankung oder ärztliche Vorgabe zur Ernährung',
};

// Lebensmittelallergien werden nicht als gewöhnliche Wünsche behandelt (Phase 3.2): Erwähnt ein Freitext eine Allergie,
// wird er nicht an die KI geschickt, sondern in der App gezielt nachgefragt. Einfache Wortsuche, keine Allergenprüfung.
export const ALLERGY_PATTERN = /allerg|anaphyla/i;
export const mentionsAllergy = (text) => typeof text === 'string' && ALLERGY_PATTERN.test(text);

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isPlain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const de = (n) => String(n).replace('.', ',');

export function bmiOf(p) {
  const m = p.height / 100;
  return p.weight / (m * m);
}

export const roundTo10 = (x) => Math.round(x / 10) * 10;

/** Energie der Zielmakros: 4 kcal/g Eiweiß, 4 kcal/g Kohlenhydrate, 9 kcal/g Fett (fehlende Werte = 0). */
export function macroKcal(t) {
  return 4 * (t.protein || 0) + 4 * (t.carbs || 0) + 9 * (t.fat || 0);
}

/** Eingaben des Bedarfsrechners prüfen. Fehlende Werte werden nie ersetzt. */
export function validateNutritionProfile(p) {
  if (!isPlain(p)) return [{ field: 'profile', code: 'missing', message: 'Angaben zum Bedarfsrechner fehlen.' }];
  const issues = [];
  const L = NUTRITION_LIMITS;
  const numField = (key, label, unit, int) => {
    const v = p[key];
    if (v === undefined || v === null || v === '') { issues.push({ field: key, code: 'missing', message: `${label} fehlt.` }); return; }
    if (!isNum(v)) { issues.push({ field: key, code: 'invalid', message: `${label} muss eine Zahl sein.` }); return; }
    if (int && !Number.isInteger(v)) { issues.push({ field: key, code: 'invalid', message: `${label}: bitte eine ganze Zahl.` }); return; }
    if (v < L[key].min || v > L[key].max) issues.push({ field: key, code: 'out_of_range', message: `${label}: bitte einen Wert von ${de(L[key].min)} bis ${de(L[key].max)}${unit} eingeben.` });
  };
  const enumField = (key, label, allowed) => {
    const v = p[key];
    if (v === undefined || v === null || v === '') issues.push({ field: key, code: 'missing', message: `${label} fehlt.` });
    else if (typeof v !== 'string' || !allowed.includes(v)) issues.push({ field: key, code: 'invalid', message: `${label}: ungültiger Wert.` });
  };
  enumField('sex', 'Geschlecht für die Formel', ['m', 'f']);
  numField('age', 'Alter', ' Jahre', true);
  numField('height', 'Größe', ' cm', false);
  numField('weight', 'Gewicht', ' kg', false);
  enumField('activity', 'Alltagsaktivität', Object.keys(ACTIVITY_FACTORS));
  numField('sessions', 'Trainings pro Woche', '', true);
  enumField('goal', 'Ziel', NUTRITION_GOALS);
  if (!issues.length) {
    const bmi = bmiOf(p);
    if (bmi < L.bmi.min || bmi > L.bmi.max) issues.push({ field: 'height', code: 'implausible', message: 'Größe und Gewicht passen so nicht zusammen. Bitte prüfe die Eingaben (Größe in cm, Gewicht in kg).' });
  }
  return issues;
}

/** Sicherheitsangaben: jede Angabe muss ausdrücklich true/false sein und in diesem Durchgang bestätigt. */
export function validateNutritionSafety(s) {
  if (!isPlain(s)) return [{ field: 'safety', code: 'missing_safety', message: 'Angaben zu gesundheitlichen Besonderheiten fehlen.' }];
  const issues = [];
  for (const k of SAFETY_FLAGS) {
    if (typeof s[k] !== 'boolean') issues.push({ field: `safety.${k}`, code: 'missing_safety', message: `Angabe fehlt: ${SAFETY_LABELS[k]}.` });
  }
  if (s.confirmed !== true) issues.push({ field: 'safety.confirmed', code: 'missing_safety', message: 'Die Angaben zu gesundheitlichen Besonderheiten wurden nicht bestätigt.' });
  return issues;
}

/**
 * Prüft Zielwerte rein mathematisch.
 * mode 'calc': alle vier Werte, |4E + 4K + 9F − kcal| ≤ 2 kcal. Begründung: kcal, Eiweiß und Fett sind ganze Zahlen,
 *   Kohlenhydrate = round((kcal − 4E − 9F) / 4) weichen höchstens 0,5 g ab → höchstens 2 kcal.
 * mode 'manual': kcal und Eiweiß nötig, KH/Fett optional (null); die Makros dürfen das Ziel höchstens um 13 kcal
 *   überschreiten (Rundung ganzer Gramm und eines auf Zehner gerundeten Ziels). Darunter bleiben ist erlaubt (Rest offen).
 */
export function checkTargets(t, mode) {
  if (!isPlain(t)) return { ok: false, issues: [{ field: 'targets', code: 'missing', message: 'Zielwerte fehlen.' }] };
  const R = NUTRITION_RULES;
  const L = NUTRITION_LIMITS;
  const issues = [];
  const required = mode === 'manual' ? ['kcal', 'protein'] : ['kcal', 'protein', 'carbs', 'fat'];
  const names = { kcal: 'Kalorien', protein: 'Eiweiß', carbs: 'Kohlenhydrate', fat: 'Fett' };
  for (const k of ['kcal', 'protein', 'carbs', 'fat']) {
    const v = t[k];
    if (v === undefined || v === null) {
      if (required.includes(k)) issues.push({ field: k, code: 'missing', message: `${names[k]}: Wert fehlt.` });
      continue;
    }
    if (!isNum(v)) issues.push({ field: k, code: 'invalid', message: `${names[k]}: keine gültige Zahl.` });
    else if (v < 0 || Object.is(v, -0)) issues.push({ field: k, code: 'negative', message: `${names[k]}: darf nicht negativ sein.` });
    else if (v > (k === 'kcal' ? L.kcal.max : L.grams.max)) issues.push({ field: k, code: 'out_of_range', message: `${names[k]}: Wert ist zu groß.` });
  }
  if (!issues.length && !(t.kcal > 0)) issues.push({ field: 'kcal', code: 'invalid', message: 'Kalorien: Wert muss größer als 0 sein.' });
  if (!issues.length) {
    const e = macroKcal(t);
    const diff = e - t.kcal;
    const bad = mode === 'manual' ? diff > R.toleranceManual : Math.abs(diff) > R.toleranceCalc;
    if (bad) issues.push({ field: 'macros', code: 'inconsistent', message: `Eiweiß, Kohlenhydrate und Fett ergeben zusammen ${Math.round(e)} kcal, das Kalorienziel ist ${t.kcal} kcal. Das passt nicht zusammen.` });
  }
  return { ok: !issues.length, issues };
}

/**
 * Bedarfsrechner: prüft Eingaben und Sicherheitsangaben und berechnet nur dann automatische Ziele.
 * Ergebnis: { ok: true, targets, estimate, notes } oder { ok: false, code, reasons, alternatives, estimate? }.
 * Codes: INVALID_INPUT, MISSING_SAFETY_INFO, NOT_SUPPORTED, GOAL_NOT_ALLOWED, TARGET_TOO_LOW, MACROS_INCONSISTENT.
 */
export function assessNutrition(profile, safety) {
  const sIssues = validateNutritionSafety(safety);
  if (sIssues.length) return { ok: false, code: 'MISSING_SAFETY_INFO', reasons: sIssues, alternatives: [] };
  const R = NUTRITION_RULES;

  // 1) Nicht unterstützte Personengruppen: keine automatische Planung, keine Ersatzwerte.
  //    Gesundheitliche Besonderheiten werden zuerst geprüft, damit dafür keine Körperdaten nötig sind.
  const special = [];
  for (const k of SAFETY_FLAGS) {
    if (safety[k] && k !== 'bariatric') special.push({ field: `safety.${k}`, code: 'special_case', message: `${SAFETY_LABELS[k]}: Hier braucht es eine individuelle, fachlich begleitete Planung. AZM berechnet dafür keine automatischen Ziele.` });
  }
  const minor = { field: 'age', code: 'minor', message: 'Unter 18 Jahren berechnet AZM keine automatischen Kalorien- und Makroziele. Die verwendete Formel wurde für Erwachsene entwickelt.' };
  const ageKnown = isPlain(profile) && isNum(profile.age) && Number.isInteger(profile.age) && profile.age >= NUTRITION_LIMITS.age.min && profile.age <= NUTRITION_LIMITS.age.max;
  if (ageKnown && profile.age < R.adultAge) special.push(minor);
  if (special.length) return { ok: false, code: 'NOT_SUPPORTED', reasons: special, alternatives: [] };
  const bar = safety.bariatric === true;
  if (bar) {
    const ph = isPlain(profile) ? profile.bariatricPhase : undefined;
    if (!BARIATRIC_PHASES.includes(ph)) return { ok: false, code: 'INVALID_INPUT', alternatives: [], reasons: [{ field: 'bariatricPhase', code: 'missing', message: 'Bitte gib an, wie lange deine OP her ist.' }] };
    if (ph === '0-1') {
      return { ok: false, code: 'BARIATRIC_EARLY', alternatives: [], reasons: [{ field: 'bariatricPhase', code: 'early', message: `In den ersten 4 Wochen nach der OP gilt der Kostaufbau deiner Klinik (erst flüssig, dann püriert). Ziel: mindestens ${BARIATRIC_RULES.proteinMin} g Eiweiß und ${BARIATRIC_RULES.fluidMl / 1000} Liter trinken, über den Tag verteilt.` }] };
    }
  }
  const pIssues = validateNutritionProfile(profile);
  if (pIssues.length) return { ok: false, code: 'INVALID_INPUT', reasons: pIssues, alternatives: [] };
  const p = profile;
  if (bar) return assessBariatric(p);

  // 2) Gewichtsbezogene Produktregeln (BMI nur bei Erwachsenen, nur als grobes Screening)
  const bmi = bmiOf(p);
  const goalRules = [];
  if (bmi < R.bmiUnder && p.goal !== 'keep') goalRules.push({ field: 'goal', code: 'bmi_under', message: 'Bei einem BMI unter 18,5 plant AZM keine automatische Gewichtsveränderung. Möglich ist „Gewicht halten“.' });
  if (p.goal === 'lose' && bmi >= R.bmiUnder && bmi < R.bmiLossMin) goalRules.push({ field: 'goal', code: 'bmi_no_loss', message: 'Bei einem BMI unter 25 plant AZM derzeit keine automatische Abnehmdiät. Möglich ist „Gewicht halten“.' });
  if (p.goal === 'lose' && p.age >= R.noLossFromAge) goalRules.push({ field: 'goal', code: 'age_no_loss', message: 'Ab 65 Jahren plant AZM keine automatische Gewichtsreduktion. Bitte lass das individuell abklären. Möglich ist „Gewicht halten“.' });
  if (goalRules.length) return { ok: false, code: 'GOAL_NOT_ALLOWED', reasons: goalRules, alternatives: ['keep'] };

  // 3) Schätzung des Bedarfs (Mifflin-St Jeor × bisherige AZM-Aktivitätsheuristik)
  const bmr = 10 * p.weight + 6.25 * p.height - 5 * p.age + (p.sex === 'm' ? 5 : -161);
  const factor = ACTIVITY_FACTORS[p.activity] + Math.min(SESSION_FACTOR.maxSessions, p.sessions) * SESSION_FACTOR.perSession;
  const tdee = bmr * factor;
  const deficit = p.goal === 'lose' ? Math.min(R.lossShare * tdee, R.lossMax) : 0;
  const raw = p.goal === 'gain' ? tdee + R.gainSurplus : tdee - deficit;
  const kcal = roundTo10(raw);
  const estimate = { bmr: Math.round(bmr), tdee: Math.round(tdee), deficit: Math.round(deficit), bmi: Math.round(bmi * 10) / 10 };
  if (!isNum(kcal) || kcal <= R.minKcal) {
    return { ok: false, code: 'TARGET_TOO_LOW', estimate, alternatives: p.goal === 'keep' ? [] : ['keep'],
      reasons: [{ field: 'kcal', code: 'too_low', message: `Das berechnete Ziel läge bei ${kcal} kcal. AZM erzeugt automatisch keine Ziele von ${R.minKcal} kcal oder weniger. Bitte lass dein Ziel fachlich festlegen.` }] };
  }

  // 4) Bisherige Makroverteilung, aber ohne stilles Abschneiden: reicht die Energie nicht, wird abgebrochen.
  const protein = Math.round(p.weight * R.proteinPerKg);
  const fat = Math.round(Math.max(p.weight * R.fatPerKg, (kcal * R.fatShare) / 9));
  const carbEnergy = kcal - 4 * protein - 9 * fat;
  if (carbEnergy < 0) {
    return { ok: false, code: 'MACROS_INCONSISTENT', estimate, alternatives: [],
      reasons: [{ field: 'macros', code: 'exceeds_kcal', message: `Eiweiß (${protein} g) und Fett (${fat} g) ergäben nach der bisherigen Verteilung schon ${4 * protein + 9 * fat} kcal, mehr als das Ziel von ${kcal} kcal. Ein stimmiges automatisches Ziel ist so nicht möglich. Bitte lass deine Ziele fachlich festlegen.` }] };
  }
  const targets = { kcal, protein, carbs: Math.round(carbEnergy / 4), fat };
  const check = checkTargets(targets, 'calc');
  if (!check.ok) return { ok: false, code: 'MACROS_INCONSISTENT', estimate, alternatives: [], reasons: check.issues };
  const notes = bmi < R.bmiUnder ? ['Dein BMI liegt unter 18,5. Lass das bitte ärztlich abklären.'] : [];
  return { ok: true, targets, estimate, notes };
}

/** Schlauchmagen-Modus: Eiweiß nach Idealgewicht (BMI 25), Kalorien je Phase, ab 12 Monaten Bedarf ohne Defizit. */
export function assessBariatric(p) {
  const B = BARIATRIC_RULES;
  const R = NUTRITION_RULES;
  const bmi = bmiOf(p);
  const ideal = B.idealBmi * (p.height / 100) * (p.height / 100);
  const protein = Math.round(Math.max(B.proteinMin, Math.min(B.proteinPerKgIdeal * ideal, B.proteinMaxPerKgIdeal * ideal)));
  const bmr = 10 * p.weight + 6.25 * p.height - 5 * p.age + (p.sex === 'm' ? 5 : -161);
  const tdee = bmr * (ACTIVITY_FACTORS[p.activity] + Math.min(SESSION_FACTOR.maxSessions, p.sessions) * SESSION_FACTOR.perSession);
  const late = p.bariatricPhase === '12+';
  const kcal = late ? roundTo10(p.goal === 'gain' ? tdee + R.gainSurplus : tdee) : B.kcalByPhase[p.bariatricPhase];
  const estimate = { bmr: Math.round(bmr), tdee: Math.round(tdee), deficit: 0, bmi: Math.round(bmi * 10) / 10 };
  const fat = Math.round((kcal * B.fatShare) / 9);
  const carbEnergy = kcal - 4 * protein - 9 * fat;
  if (!isNum(kcal) || carbEnergy < 0) {
    return { ok: false, code: 'MACROS_INCONSISTENT', estimate, alternatives: [],
      reasons: [{ field: 'macros', code: 'exceeds_kcal', message: 'Für deine Angaben ergibt sich kein stimmiges Ziel. Bitte lass deine Ziele von deinem Ärzte- oder Ernährungsteam festlegen.' }] };
  }
  const targets = { kcal, protein, carbs: Math.round(carbEnergy / 4), fat };
  const check = checkTargets(targets, 'calc');
  if (!check.ok) return { ok: false, code: 'MACROS_INCONSISTENT', estimate, alternatives: [], reasons: check.issues };
  const notes = [late ? 'Schlauchmagen-Modus: Bedarf ohne Defizit, Gewicht halten.' : 'Schlauchmagen-Modus: Kalorien als Orientierung für deine Phase nach der OP.', ...BARIATRIC_TIPS];
  return { ok: true, targets, estimate, notes, bariatric: { phase: p.bariatricPhase, fluidMl: B.fluidMl, idealWeight: Math.round(ideal) } };
}
// ==== AZM-Ernährungsregeln – END ====

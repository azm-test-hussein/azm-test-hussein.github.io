// AZM 2.0 P0.1d – Ernährungs-Safety im Browser (reine Entscheidungslogik, ohne DOM, Netz, Speicher oder Core-Import).
//
// Zweck: VOR einer automatisierten Ernährungsempfehlung (KI-Ernährungsplan, KI-Rezept, automatische Tagesziele) die
// vorhandenen lokalen Sicherheitsdaten des AKTUELLEN Kontexts auswerten. Neutrale Dokumentation (Essen eintragen,
// Lebensmittelanalyse, Favoriten, eigene Werte) wird hier nie gesperrt.
//
// Grundsätze (Spec AZM_P0_1D_NUTRITION_SAFETY_SPEC_V2):
//  * Nur bestehende Kriterien: Phase-3.1/3.2-Regeln (SAFETY_FLAGS, Altersgrenze 18, Lebensmittelallergie) auf die
//    bestehenden Schemafelder des Safety-Profils abgebildet. Keine neuen Grenzwerte, Fristen oder Symptomlisten.
//  * Akute Warnungen haben Vorrang (Anzeige aus dem Core, unverändert). Technischer Fehler = technische Sperre, nie
//    Entwarnung und nie erfundener Notfall.
//  * Fehlend, „weiß ich nicht“ und „möchte ich nicht sagen“ sind nie „nein“ (Klärungsbedarf).
//  * Altangaben werden nie zu Antworten. Eine frühere positive Angabe gegen ein neues „nein“ ist ein Widerspruch.
//  * Kein Ergebnis ist eine medizinische Freigabe: allowed bedeutet nur „der Browser sperrt nicht“; der Server prüft
//    unabhängig (P0.1d.1) und bleibt maßgeblich.
//  * Wirft nie. Ergebnis ist eingefroren und enthält keine Gesundheitsangaben im Klartext (nur Schlüssel und Codes).

/** Zwecke. automated = automatisierte Empfehlung; rules: 'full' (Plan/Rezept) | 'positive_only' (Bedarfsrechner, der
 *  seine eigenen Angaben je Durchgang ausdrücklich abfragt) | null (Dokumentation). */
export const NUTRITION_PURPOSES = Object.freeze({
  meal_plan: Object.freeze({ automated: true, rules: 'full' }),
  recipe: Object.freeze({ automated: true, rules: 'full' }),
  targets: Object.freeze({ automated: true, rules: 'positive_only' }),
  food_analysis: Object.freeze({ automated: false, rules: null }),
  manual_log: Object.freeze({ automated: false, rules: null }),
});

/** Ergebniscodes (maschinenlesbar). Restriction / Klärung / technisch / ungültige Anfrage sind getrennt. */
export const NUTRITION_CODES = Object.freeze({
  ALLOWED: 'NUTRITION_NOT_BLOCKED',
  DOCUMENTATION: 'NUTRITION_DOCUMENTATION',
  OFF: 'NUTRITION_CLIENT_CHECK_OFF',
  ACUTE: 'NUTRITION_ACUTE_WARNING',
  TECHNICAL: 'NUTRITION_SAFETY_UNAVAILABLE',
  NOT_SUPPORTED: 'NOT_SUPPORTED',
  FOOD_ALLERGY: 'FOOD_ALLERGY',
  MISSING: 'MISSING_SAFETY_INFO',
  INVALID: 'NUTRITION_PURPOSE_UNKNOWN',
});

/** Kategorien: none | documentation | off | acute | technical | restricted | clarification | invalid */
export const NUTRITION_CATEGORIES = Object.freeze(['none', 'documentation', 'off', 'acute', 'technical', 'restricted', 'clarification', 'invalid']);

/**
 * Bestehende Kriterien (Phase 3.1 SAFETY_FLAGS + Phase 3.2 Allergie + Altersgrenze) → bestehende Profilfelder.
 * key = Hauptfeld (Pflicht für 'full'); alt = gleichwertiges Feld der anderen Domäne (optional, SHARED_TOPICS).
 * restricted = Werte, die nach den bestehenden Regeln sperren; code = bestehender Phase-3-Code.
 */
export const NUTRITION_CRITERIA = Object.freeze([
  Object.freeze({ id: 'age', key: 'ageBand', alt: null, restricted: Object.freeze(['minor']), code: 'NOT_SUPPORTED', rule: 'NR.adultAge' }),
  Object.freeze({ id: 'pregnant', key: 'answers.pregnancy', alt: 'nutritionAnswers.pregnancy', restricted: Object.freeze(['yes']), code: 'NOT_SUPPORTED', rule: 'SAFETY_FLAGS.pregnant' }),
  Object.freeze({ id: 'breastfeeding', key: 'nutritionAnswers.breastfeeding', alt: null, restricted: Object.freeze(['yes']), code: 'NOT_SUPPORTED', rule: 'SAFETY_FLAGS.breastfeeding' }),
  // Schlauchmagen (Entscheidung Auftraggeber 15.12.2026): kein Ausschluss mehr, eigener Modus im Bedarfsrechner.
  Object.freeze({ id: 'bariatric', key: 'answers.bariatricSurgeryEver', alt: 'nutritionAnswers.bariatricSurgeryEver', restricted: Object.freeze([]), code: 'NOT_SUPPORTED', rule: 'SAFETY_FLAGS.bariatric' }),
  Object.freeze({ id: 'eatingDisorder', key: 'answers.eatingDisorderOrCompensatoryExerciseConcern', alt: 'nutritionAnswers.eatingDisorderConcern', restricted: Object.freeze(['yes']), code: 'NOT_SUPPORTED', rule: 'SAFETY_FLAGS.eatingDisorder' }),
  Object.freeze({ id: 'medical', key: 'nutritionAnswers.medicalNutritionCondition', alt: null, restricted: Object.freeze(['yes']), code: 'NOT_SUPPORTED', rule: 'SAFETY_FLAGS.medical' }),
  Object.freeze({ id: 'foodAllergy', key: 'nutritionAnswers.foodAllergy', alt: null, restricted: Object.freeze(['yes']), code: 'FOOD_ALLERGY', rule: 'Phase 3.2 FOOD_ALLERGY' }),
]);

/** Technische Zustände, bei denen die lokalen Sicherheitsdaten nicht sicher gelesen werden können (→ technische Sperre).
 *  NOT_YET_SAVED / SAVE_FAILED sperren nicht: die Angaben liegen im Arbeitsspeicher vor und werden ausgewertet. */
export const BLOCKING_TECH_CODES = Object.freeze(['MODULES_LOAD_FAILED', 'MODULES_LOADING', 'CONTEXT_UNAVAILABLE', 'STORE_UNAVAILABLE', 'STORE_UNREADABLE', 'NO_COORDINATION']);

/** Texte: Phase-3-Texte wörtlich wie MEAL_ERRORS in generate-plan/index.ts (Test prüft Gleichheit). */
export const NUTRITION_TEXTS = Object.freeze({
  MISSING_SAFETY_INFO: 'Für einen Ernährungsplan fehlen Angaben zu gesundheitlichen Besonderheiten oder sie wurden nicht bestätigt. Bitte bestätige deine Angaben.',
  NOT_SUPPORTED: 'Für deine Situation erstellt AZM keinen automatischen Ernährungsplan. Bitte lass dich fachlich beraten.',
  FOOD_ALLERGY: 'Bei Lebensmittelallergien erstellt AZM vorerst keinen KI-Ernährungsplan, weil Zutaten noch nicht zuverlässig auf Allergene geprüft werden.',
  TECHNICAL: 'Automatische Ernährungsfunktionen sind gerade nicht verfügbar, weil deine Sicherheitsangaben nicht sicher gelesen werden konnten. Das ist keine medizinische Bewertung.',
  INVALID: 'Diese Funktion ist gerade nicht verfügbar. Das ist keine medizinische Bewertung.',
  SECONDARY: 'KI-Ernährungsplan, KI-Rezepte und automatische Tagesziele sind derzeit nicht verfügbar. Dein Ernährungstagebuch und eigene Werte bleiben nutzbar.',
  PROFILE_HINT: 'Du kannst deine Angaben unter Einstellungen → Sicherheitsangaben ansehen und ändern.',
});
const TITLES = Object.freeze({ restricted: 'Kein automatischer Ernährungsvorschlag', clarification: 'Angaben fehlen oder sind unklar', technical: 'Gerade nicht verfügbar', invalid: 'Gerade nicht verfügbar' });
const DRAFT = 'Entwurf, fachlich noch nicht geprüft.';

const own = (/** @type {any} */ o, /** @type {string} */ k) => (o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);

/** Wert eines Profilfelds ('ageBand' | 'answers.x' | 'nutritionAnswers.x') oder undefined. Wirft bei werfenden Gettern. @param {any} profile @param {string} key */
export function fieldValue(profile, key) {
  if (!profile || typeof profile !== 'object') return undefined;
  let a;
  if (key === 'ageBand') a = own(profile, 'ageBand');
  else {
    const i = key.indexOf('.');
    a = own(own(profile, key.slice(0, i)), key.slice(i + 1));
  }
  const v = own(a, 'value');
  return typeof v === 'string' ? v : undefined;
}

/** Fakt eines Schlüssels (domänenübergreifend), für den Abgleich mit Althinweisen. @param {string} key */
function criterionOf(key) {
  return NUTRITION_CRITERIA.find((c) => c.key === key || c.alt === key) || null;
}

/**
 * Entscheidung. Eingabe (alles aus dem AKTUELLEN Kontext, flüchtig):
 *  purpose, integration (Flag), notice (Core-Anzeige ≥ S3 oder null), noticeError, tech ({code}|null),
 *  profile ({state, profile}), clarificationCodes (aufbewahrter Klärungsbedarf, z. B. SAFETY_CHANGED),
 *  priors (Althinweise der Erfassung: {key, prior}), priorsError, internalError.
 * @param {any} input
 */
export function evaluateNutritionAccess(input) {
  try { return evaluateInner(input); } catch {
    return result('technical', NUTRITION_CODES.TECHNICAL, [{ field: null, code: 'NUTRITION_EVALUATION_ERROR' }], null, safePurpose(input));
  }
}

/** @param {any} input */
function safePurpose(input) { try { const p = own(input, 'purpose'); return typeof p === 'string' ? p : null; } catch { return null; } }

/** @param {any} input */
function evaluateInner(input) {
  // Unlesbare Eingabe (werfender Getter) ist ein technischer Fehler, keine ungültige Anfrage.
  const raw = own(input, 'purpose');
  const purpose = typeof raw === 'string' ? raw : null;
  const meta = purpose !== null && Object.prototype.hasOwnProperty.call(NUTRITION_PURPOSES, purpose) ? NUTRITION_PURPOSES[/** @type {keyof typeof NUTRITION_PURPOSES} */ (purpose)] : null;
  if (!meta) return result('invalid', NUTRITION_CODES.INVALID, [{ field: 'purpose', code: 'NUTRITION_PURPOSE_UNKNOWN' }], null, purpose);
  // Dokumentation wird nie gesperrt (auch nicht bei Warnungen oder technischen Fehlern).
  if (!meta.automated) return result('documentation', NUTRITION_CODES.DOCUMENTATION, [], null, purpose);
  if (own(input, 'integration') !== true) return result('off', NUTRITION_CODES.OFF, [], null, purpose);

  // 1) Akut hat Vorrang (Core-Anzeige unverändert, nur Nebensatz für Ernährung).
  const notice = own(input, 'notice');
  if (notice && typeof notice === 'object' && notice.priority === true) {
    const reasons = [{ field: null, code: String(own(notice, 'kind') || 'ACUTE') }];
    if (own(input, 'internalError') === true || own(input, 'noticeError') === true) reasons.push({ field: null, code: 'NUTRITION_EVALUATION_ERROR' });
    return result('acute', NUTRITION_CODES.ACUTE, reasons, Object.freeze({ ...notice, secondary: NUTRITION_TEXTS.SECONDARY }), purpose);
  }
  // 2) Technische Fehler: nie Entwarnung, nie erfundener Notfall.
  const tech = /** @type {string[]} */ ([]);
  if (own(input, 'internalError') === true) tech.push('NUTRITION_EVALUATION_ERROR');
  if (own(input, 'noticeError') === true) tech.push('WARNING_STATE_UNREADABLE');
  const tc = own(own(input, 'tech'), 'code');
  if (typeof tc === 'string' && BLOCKING_TECH_CODES.includes(tc)) tech.push(tc);
  const ps = own(input, 'profile');
  const pstate = own(ps, 'state');
  if (pstate === 'unavailable') tech.push('PROFILE_UNAVAILABLE');
  else if (pstate === 'unreadable') tech.push('STORE_UNREADABLE');
  else if (pstate !== 'none' && pstate !== 'present') tech.push('PROFILE_STATE_UNKNOWN');
  if (own(input, 'priorsError') === true) tech.push('LEGACY_HINTS_UNREADABLE');
  if (tech.length) return result('technical', NUTRITION_CODES.TECHNICAL, [...new Set(tech)].map((code) => ({ field: null, code })), null, purpose);

  const full = meta.rules === 'full';
  /** @type {{field: string|null, code: string}[]} */
  const restricted = [];
  /** @type {{field: string|null, code: string}[]} */
  const clarify = [];
  // 3) Aufbewahrter Klärungsbedarf (z. B. neue Einschränkung gemeldet, ND-1) – wie am Server.
  const cc = own(input, 'clarificationCodes');
  if (Array.isArray(cc)) for (const c of cc) if (typeof c === 'string') clarify.push({ field: null, code: c });

  // 4) Profil.
  if (pstate === 'none') {
    if (full) clarify.push({ field: 'profile', code: 'PROFILE_MISSING' });
  } else {
    const profile = own(ps, 'profile');
    if (!profile || typeof profile !== 'object') return result('technical', NUTRITION_CODES.TECHNICAL, [{ field: 'profile', code: 'PROFILE_UNREADABLE' }], null, purpose);
    for (const c of NUTRITION_CRITERIA) {
      const v = fieldValue(profile, c.key);
      const va = c.alt ? fieldValue(profile, c.alt) : undefined;
      if (c.restricted.includes(/** @type {string} */ (v)) || (va !== undefined && c.restricted.includes(va))) { restricted.push({ field: c.key, code: c.code }); continue; }
      if (!full) continue; // Bedarfsrechner: fragt eigene Angaben je Durchgang ab (keine Übernahme)
      if (v === undefined) clarify.push({ field: c.key, code: 'ANSWER_MISSING' });
      else if (v === 'unknown' || v === 'declined') clarify.push({ field: c.key, code: v === 'unknown' ? 'ANSWER_UNKNOWN' : 'ANSWER_DECLINED' });
      else if (va !== undefined && va !== v) clarify.push({ field: c.alt, code: 'ANSWER_INCONSISTENT' });
    }
    // 5) Althinweise: nie Antworten. Frühere positive Angabe + jetziges „nein“ = Widerspruch (keine Auflösung).
    const priors = own(input, 'priors');
    if (Array.isArray(priors)) {
      for (const p of priors) {
        if (own(p, 'prior') !== 'reported_yes') continue;
        const key = own(p, 'key');
        const c = typeof key === 'string' ? criterionOf(key) : null;
        if (!c || c.id === 'age') continue;
        const v = fieldValue(profile, c.key);
        const va = c.alt ? fieldValue(profile, c.alt) : undefined;
        if (v === 'yes' || va === 'yes') continue; // bereits gesperrt
        if (v === 'no' || va === 'no') clarify.push({ field: c.key, code: 'LEGACY_POSITIVE_CONFLICT' });
      }
    }
  }
  if (restricted.length) {
    const code = restricted.some((r) => r.code === 'NOT_SUPPORTED') ? NUTRITION_CODES.NOT_SUPPORTED : NUTRITION_CODES.FOOD_ALLERGY;
    return result('restricted', code, dedupe([...restricted, ...clarify]), null, purpose);
  }
  if (clarify.length) return result('clarification', NUTRITION_CODES.MISSING, dedupe(clarify), null, purpose);
  return result('none', NUTRITION_CODES.ALLOWED, [], null, purpose);
}

/** @param {{field: string|null, code: string}[]} list */
function dedupe(list) {
  const seen = new Set();
  return list.filter((r) => { const k = `${r.field}|${r.code}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

/**
 * @param {string} category @param {string} code @param {{field: string|null, code: string}[]} reasons @param {any} display
 * @param {string|null} purpose
 */
function result(category, code, reasons, display, purpose) {
  const blocked = !(category === 'none' || category === 'documentation' || category === 'off');
  let d = display;
  if (blocked && !d) {
    const text = category === 'technical' ? NUTRITION_TEXTS.TECHNICAL : category === 'invalid' ? NUTRITION_TEXTS.INVALID
      : NUTRITION_TEXTS[/** @type {'NOT_SUPPORTED'} */ (code)] || NUTRITION_TEXTS.MISSING_SAFETY_INFO;
    const lines = category === 'clarification' || category === 'restricted' ? [text, NUTRITION_TEXTS.PROFILE_HINT] : [text];
    d = Object.freeze({ kind: category === 'technical' || category === 'invalid' ? 'TECHNICAL' : category === 'clarification' ? 'NEEDS_CLARIFICATION' : 'NUTRITION_RESTRICTED',
      title: TITLES[/** @type {'technical'} */ (category)], lines: Object.freeze(lines), priority: false, secondary: NUTRITION_TEXTS.SECONDARY, draftLabel: DRAFT,
      medicalAssessment: false });
  }
  return Object.freeze({
    blocked, allowed: !blocked, purpose, category, code,
    reasons: Object.freeze(reasons.map((r) => Object.freeze({ field: r.field, code: r.code }))),
    display: blocked ? d : null,
    medicalClearance: false,
    serverAuthoritative: false,
  });
}

// @ts-check
// AZM Safety Core – kanonische Datenverträge v3 (Phase P0.1a, gehärtet in P0.1a.1; Entwurf, nicht produktiv angebunden).
//
// Grundlage: Master-Spec §3.1/§3.2/§4, Modul 12 §4. Reine, deterministische Funktionen ohne DOM, localStorage,
// Netzwerk, Supabase oder KI. Eingaben werden nie verändert; Ergebnisse sind neue Objekte.
//
// Grundregeln (T):
//  * Pflichtantworten nur 'yes' | 'no' | 'unknown' | 'declined'. Kein Casting: false, 0, "false", null, "" bleiben
//    ungültig bzw. fehlend und werden NIE als 'no' gelesen.
//  * 'not_applicable' ist im v3-Entwurf für KEIN Trainings-Thema vorgesehen (NOT_APPLICABLE_TOPICS ist leer) und wird
//    nie aus Geschlecht oder anderen demografischen Angaben abgeleitet. Ein Geschlechtsfeld gibt es im Safety-Profil nicht.
//  * Eine positive Angabe ('yes') zählt immer – auch wenn sie unbestätigt ist oder andere Felder fehlerhaft sind.
//    Ein 'no' zählt nur, wenn es gültig UND ausdrücklich bestätigt ist.
//  * Unbekannte Felder werden abgelehnt; __proto__/constructor/prototype werden als verbotene Schlüssel gemeldet.
//    Zugriffe erfolgen nur über feste Feldlisten und eigene Eigenschaften (kein dynamischer Prototyp-Pfad).

/** Getrennte Versionen (Master-Spec §3.1). */
export const SCHEMA_VERSION = 3;
export const PROTOCOL_VERSION = 3;
/** Bisheriges Trainingsprotokoll der App (generate-plan version 2). Bleibt in seinem eigenen Vertrag. */
export const LEGACY_PROTOCOL_VERSION = 2;
export const RULESET_VERSION = 'AZM-SAFE-12-draft-0.1';

export const ANSWER_VALUES = Object.freeze(['yes', 'no', 'unknown', 'declined']);
/** Themen, für die 'not_applicable' ausdrücklich vorgesehen ist. Im v3-Entwurf: keines. */
export const NOT_APPLICABLE_TOPICS = Object.freeze(/** @type {string[]} */ ([]));
export const AGE_BANDS = Object.freeze(['adult_18_64', 'adult_65_plus', 'minor', 'unknown', 'declined']);

/**
 * Pflicht-Themen des Trainings-Safety-Profils (M12 §4.1; „Erkrankung“ und „Medikation“ hier getrennt, weil der
 * Auftrag beide Fälle getrennt prüfen lässt – fachlich gleiche Folge).
 */
export const TRAINING_TOPICS = Object.freeze([
  'pregnancy',
  'birthWithin12Months',
  'bariatricSurgeryEver',
  'exerciseRelevantCondition',
  'exerciseRelevantMedication',
  'medicalRestrictionOrRecovery',
  'unexplainedPainOrFunctionalLimit',
  'unexplainedFallsOrBalanceLimit',
  'eatingDisorderOrCompensatoryExerciseConcern',
]);
/** Ernährungsbezogene Themen: optional für die Trainingsentscheidung, eigene Domäne (Phase 3.1/3.2 unverändert). */
export const NUTRITION_TOPICS = Object.freeze(['pregnancy', 'breastfeeding', 'bariatricSurgeryEver', 'eatingDisorderConcern', 'foodAllergy', 'medicalNutritionCondition']);
/** Gleiche Tatsache in beiden Domänen → domänenübergreifende Konfliktprüfung (A36). */
export const SHARED_TOPICS = Object.freeze({
  pregnancy: 'pregnancy',
  bariatricSurgeryEver: 'bariatricSurgeryEver',
  eatingDisorderConcern: 'eatingDisorderOrCompensatoryExerciseConcern',
});
/**
 * Domänentrennung für die TRAININGS-Entscheidung (P0.1b.1, INT-07). Nur-Ernährungs-Themen lösen in der Historie
 * keinen Trainings-Konflikt aus; die Ernährungsentscheidung (js/health-consistency.js, generate-plan meal) bleibt
 * unverändert und sperrt weiter selbst. Bewusst NUR foodAllergy: Bei breastfeeding und medicalNutritionCondition ist
 * fachlich offen, ob sie trainingsrelevant sind – sie bleiben deshalb konservativ (Konflikt → Rückfrage).
 * Aktuelle Warnzeichen des Checks gelten immer domänenübergreifend.
 */
export const NUTRITION_ONLY_TOPICS = Object.freeze(['foodAllergy']);
/**
 * Bedeutung von answerRevision (P0.1b.1, INT-01): Verweis auf die Safety-Revision des Profils, in der der INHALT der
 * Antwort zuletzt gesetzt wurde. Eine reine Wiederbestätigung ändert sie nicht. Folgerungen ohne neue Zahlengrenze:
 * answerRevision > profile.revision ist ein Verweis auf eine (noch) nicht existierende Revision → Konflikt. Ob die
 * Revision stimmt, kann nur ein autoritativer Schnappschuss belegen (trustedContext.answerRevisions); fehlt er → Sperre.
 */
export const ANSWER_REVISION_SEMANTICS = 'safety_revision_reference';
/** Antwortfelder, deren Revision ein autoritativer Schnappschuss binden muss (ageBand + alle Trainingsthemen). */
export const ANSWER_REVISION_KEYS = Object.freeze(['ageBand', ...TRAINING_TOPICS]);
/** Themen mit „jemals“-Bedeutung: bestätigte positive Historie verfällt nie (M12 SAFE-13/26). */
export const EVER_TOPICS = Object.freeze(['bariatricSurgeryEver']);
/**
 * P0.1b.2 (§13, vorläufige Produktentscheidung): Themen, bei denen eine BESTÄTIGTE positive Historie nicht allein durch
 * ein späteres „Nein“ endet, sondern einen Korrektur-/Prüfnachweis (reviewEvidence 'history_correction') braucht.
 * Kein lebenslanger Ausschluss: Mit Nachweis endet die Sperre. Keine neue medizinische Grenze, nur Klärungsbedarf.
 */
export const REVIEW_REQUIRED_TOPICS = Object.freeze(['eatingDisorderOrCompensatoryExerciseConcern']);

export const ANSWER_SOURCES = Object.freeze(['user_confirmed', 'client_unverified', 'legacy_import', 'synthetic']);
export const CHECK_PURPOSES = Object.freeze(['generate', 'apply', 'session_start', 'adapt', 'return', 'export_recommendation']);
export const WELLNESS_FIELDS = Object.freeze(['sleep', 'fatigue', 'stress', 'soreness', 'readiness']);
export const WELLNESS_VALUES = Object.freeze(['good', 'ok', 'poor', 'unknown']);

/** Automatisierte Aktionen, die eine Safety-Entscheidung brauchen. Unbekannte Aktionen werden abgelehnt. */
export const ACTIONS = Object.freeze(['generate', 'repair', 'apply', 'session_start', 'adapt', 'substitute', 'deload', 'return', 'restore', 'import', 'export_recommendation']);
/** Neutrale Fähigkeiten, die eine Sicherheitssperre nie verhindert (keine Empfehlung, keine Fortsetzungsaufforderung). */
export const NEUTRAL_CAPABILITIES = Object.freeze(['read_history', 'log_actual', 'view_safety_info', 'export_or_correct_user_data']);
/** Zweckbindung: welcher Check-Zweck für welche Aktion gilt (M12 §4.2). */
export const ACTION_PURPOSE = Object.freeze({
  generate: 'generate', repair: 'generate', apply: 'apply', session_start: 'session_start', adapt: 'adapt',
  substitute: 'adapt', deload: 'adapt', return: 'return', restore: 'apply', import: 'apply', export_recommendation: 'export_recommendation',
});

export const EXCLUSION_KINDS = Object.freeze(['medical', 'pain', 'hard_preference', 'soft_dislike']);
export const EXCLUSION_STATES = Object.freeze(['active', 'unresolved', 'withdrawn']);
export const EXCLUSION_SOURCES = Object.freeze(['user', 'legacy_feedback', 'synthetic']);
export const EXCLUSION_TARGET_KINDS = Object.freeze(['exercise', 'family', 'legacy_name']);
export const HISTORY_STATES = Object.freeze(['unresolved', 'confirmed', 'corrected', 'superseded']);
export const STOP_LATCH_STATES = Object.freeze(['active', 'resolved_by_review']);
export const STOP_LATCH_REASONS = Object.freeze(['EMERGENCY_REPORTED', 'URGENT_REPORTED', 'ACUTE_STOP', 'UNEXPLAINED_PAIN_OR_LIMIT']);
/** Vertrauensstufen (Auftrag §11). server_authoritative existiert erst mit P0.2. */
export const TRUST_LEVELS = Object.freeze(['unverified_client', 'local_confirmed', 'synthetic_test', 'server_authoritative']);

/** Technische Ressourcengrenzen (T) – keine Trainings- oder Gesundheitsnormen. */
/**
 * Gültiger JavaScript-Datumsbereich (ECMAScript: ±8.64e15 ms). Der Kern akzeptiert nur 0 … 8.64e15 ms
 * (1970-01-01 bis +275760-09-13); negative Zeiten sind für Bestätigungen und Checks nicht plausibel.
 * Das ist eine technische Bereichsgrenze (T), kein fachliches Gültigkeitsfenster.
 */
export const TIME_MIN_MS = 0;
export const TIME_MAX_MS = 8.64e15;
/** @param {unknown} v @returns {v is number} */
export const isValidTimeMs = (v) => typeof v === 'number' && Number.isFinite(v) && v >= TIME_MIN_MS && v <= TIME_MAX_MS;

/**
 * Anpassungstypen der Aktion „adapt“ (HC-09). Jeder Typ ist eine eigene Unteraktion mit eigenem Featureflag;
 * die Zuordnung Typ → Feature steht in policy.js (ADAPTATION_FEATURES). Es gibt keinen „allgemeinen“ Typ.
 */
export const ADAPTATION_TYPES = Object.freeze(['readiness_adjustment', 'load_progression', 'e1rm_load_suggestion', 'cardio_progression', 'hiit_intervals']);

/** Arten injizierter Prüf-/Korrekturnachweise (HC-07). Nur über createTrustedContext, nie aus Request-Daten. */
export const REVIEW_EVIDENCE_KINDS = Object.freeze(['history_correction', 'exclusion_withdrawal', 'latch_resolution']);

/** Prüfstufen einer Übungs-/Familien-ID (HC-08), aufsteigend. Nur 'reviewed' gilt als fachlich geprüft. */
export const IDENTITY_STATUSES = Object.freeze(['syntax_invalid', 'syntax_valid', 'known', 'in_catalog_revision', 'reviewed']);

export const LIMITS = Object.freeze({
  idLength: 128, legacyNameLength: 80, sourceLength: 64, exclusions: 200, historyRefs: 100, stopLatches: 50,
  requestedFeatures: 16, clientClaimKeys: 16, clientClaimString: 64, conflictCodes: 32, depth: 6, reviewEvidence: 100,
});

export const FORBIDDEN_KEYS = Object.freeze(['__proto__', 'constructor', 'prototype']);
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
const SYNTHETIC_RE = /^(synthetic[-:]|example:)/;
const ISO_UTC_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,3})?Z$/;
const SOURCE_RE = /^[A-Za-z0-9_.:-]+$/;

/** @param {unknown} o @param {string} k */
export const hasOwn = (o, k) => !!o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);
/** @param {unknown} o @param {string} k */
const own = (o, k) => (hasOwn(o, k) ? /** @type {any} */ (o)[k] : undefined);

/** Nur „einfache“ Objekte (Literal oder JSON), keine Arrays, Klasseninstanzen oder Proxies fremder Prototypen. @param {unknown} v @returns {v is Record<string, any>} */
export function isPlainObject(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
}
/** @param {unknown} v @returns {v is number} */
export const isRevision = (v) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
/** @param {unknown} v @returns {v is string} */
export const isId = (v) => typeof v === 'string' && v.length >= 1 && v.length <= LIMITS.idLength && ID_RE.test(v);
/** @param {unknown} v */
export const isSyntheticId = (v) => typeof v === 'string' && SYNTHETIC_RE.test(v);

/** Strenger UTC-Zeitstempel (RFC 3339 mit „Z“), echtes Kalenderdatum. @param {unknown} v @returns {v is string} */
export function isIsoUtc(v) {
  if (typeof v !== 'string') return false;
  const m = ISO_UTC_RE.exec(v);
  if (!m) return false;
  const t = Date.parse(v);
  if (!Number.isFinite(t)) return false;
  const d = new Date(t);
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() + 1 === Number(m[2]) && d.getUTCDate() === Number(m[3])
    && d.getUTCHours() === Number(m[4]) && d.getUTCMinutes() === Number(m[5]) && d.getUTCSeconds() === Number(m[6]);
}

/**
 * Rein SYNTAKTISCHE Prüfung einer Übungs- oder Familienkennung (HC-08). Bildnummern, Animations-/demoId-Kennungen und
 * reine Zahlen sind ausgeschlossen. Ein formal gültiges Kürzel ist KEIN Identitätsnachweis: ob eine ID bekannt, in einer
 * Katalogrevision vorhanden und fachlich geprüft ist, entscheidet nur ein injizierter Resolver (safety.js).
 * Der historische Name bleibt aus Kompatibilitätsgründen erhalten; er bedeutet nur „syntaktisch zulässig“.
 * @param {unknown} v
 */
export function isAuthoritativeExerciseId(v) {
  if (!isId(v)) return false;
  const s = /** @type {string} */ (v);
  if (/^\d+$/.test(s)) return false; // Katalog-/Bildnummer (nr) oder Index
  if (/^\d{1,3}_[01]$/.test(s)) return false; // Bilddatei anim/.../NN_0|1
  if (/^(demo|anim|img|image|media|db)[:/_-]/i.test(s)) return false; // demoId / Medienkennung / free-exercise-db
  return true;
}

/** @typedef {{path: string, code: string}} ContractError */

/**
 * Eigene Schlüssel prüfen: verbotene Schlüssel und nicht erlaubte Felder melden.
 * @param {object} obj @param {readonly string[]} allowed @param {string} path @param {ContractError[]} errors
 */
function checkKeys(obj, allowed, path, errors) {
  for (const k of Reflect.ownKeys(obj)) {
    if (typeof k !== 'string') { errors.push({ path, code: 'unknown_field' }); continue; }
    if (FORBIDDEN_KEYS.includes(k)) errors.push({ path: `${path}.${k}`, code: 'forbidden_key' });
    else if (!allowed.includes(k)) errors.push({ path: `${path}.${k}`, code: 'unknown_field' });
  }
}

/**
 * Pflichtfelder prüfen. @param {object} obj @param {readonly string[]} required @param {string} path
 * @param {ContractError[]} errors
 */
function checkRequired(obj, required, path, errors) {
  for (const k of required) if (!hasOwn(obj, k)) errors.push({ path: `${path}.${k}`, code: 'missing' });
}

/** @param {unknown} v @param {number} expected @param {string} path @param {ContractError[]} errors */
function checkVersion(v, expected, path, errors) {
  if (v === undefined) errors.push({ path, code: 'missing' });
  else if (v !== expected) errors.push({ path, code: 'version' });
}

/** @param {unknown} v @param {string} path @param {ContractError[]} errors @param {boolean} nullable */
function checkIdField(v, path, errors, nullable = false) {
  if (v === undefined) { errors.push({ path, code: 'missing' }); return; }
  if (v === null && nullable) return;
  if (typeof v !== 'string') errors.push({ path, code: 'type' });
  else if (v.length > LIMITS.idLength) errors.push({ path, code: 'too_long' });
  else if (!ID_RE.test(v)) errors.push({ path, code: 'id' });
}

/** @param {unknown} v @param {string} path @param {ContractError[]} errors @param {boolean} nullable */
function checkTimestamp(v, path, errors, nullable = false) {
  if (v === undefined) { errors.push({ path, code: 'missing' }); return; }
  if (v === null && nullable) return;
  if (!isIsoUtc(v)) errors.push({ path, code: 'timestamp' });
}

/** @param {unknown} v @param {readonly string[]} values @param {string} path @param {ContractError[]} errors */
function checkEnum(v, values, path, errors) {
  if (v === undefined) { errors.push({ path, code: 'missing' }); return false; }
  if (typeof v !== 'string') { errors.push({ path, code: 'type' }); return false; }
  if (!values.includes(v)) { errors.push({ path, code: 'enum' }); return false; }
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// SafetyAnswer
// ---------------------------------------------------------------------------------------------------------------

/**
 * @typedef {Object} ParsedAnswer
 * @property {string|null} value   'yes'|'no'|'unknown'|'declined' (bzw. Altersband); null = fehlt oder ungültig (nie „no“)
 * @property {boolean} present      Feld vorhanden
 * @property {boolean} valid        vollständig vertragsgemäß
 * @property {boolean} confirmed    gültig, Quelle user_confirmed/synthetic und Zeitstempel vorhanden
 * @property {boolean} positive     eigener Wert ist exakt 'yes' (zählt auch bei sonstigen Fehlern)
 * @property {string|null} source
 * @property {string|null} confirmedAt
 * @property {number|null} answerRevision
 */

const ANSWER_KEYS = Object.freeze(['value', 'confirmedAt', 'source', 'answerRevision']);

/**
 * Eine Pflichtantwort lesen. Kein Casting. Positive Werte bleiben positiv, auch wenn der Rest fehlerhaft ist.
 * @param {unknown} raw @param {string} topic @param {string} path @param {ContractError[]} errors
 * @param {readonly string[]} [values]
 * @returns {ParsedAnswer}
 */
export function parseAnswer(raw, topic, path, errors, values = ANSWER_VALUES) {
  /** @type {ParsedAnswer} */
  const out = { value: null, present: raw !== undefined, valid: false, confirmed: false, positive: false, source: null, confirmedAt: null, answerRevision: null };
  if (raw === undefined) { errors.push({ path, code: 'missing' }); return out; }
  if (raw === 'yes') { out.positive = true; } // nackter String: Typfehler, aber eine positive Meldung wird nie verdeckt
  if (!isPlainObject(raw)) { errors.push({ path, code: raw === null ? 'missing' : 'type' }); return out; }
  const before = errors.length;
  const obj = /** @type {object} */ (raw);
  checkKeys(obj, ANSWER_KEYS, path, errors);
  const v = own(obj, 'value');
  if (v === 'yes') out.positive = true;
  if (v === 'not_applicable') {
    if (!NOT_APPLICABLE_TOPICS.includes(topic)) errors.push({ path: `${path}.value`, code: 'not_applicable_forbidden' });
  } else if (checkEnum(v, values, `${path}.value`, errors)) out.value = /** @type {any} */ (v);
  const src = own(obj, 'source');
  if (checkEnum(src, ANSWER_SOURCES, `${path}.source`, errors)) out.source = src;
  checkTimestamp(own(obj, 'confirmedAt'), `${path}.confirmedAt`, errors, true);
  if (isIsoUtc(own(obj, 'confirmedAt'))) out.confirmedAt = own(obj, 'confirmedAt');
  const rev = own(obj, 'answerRevision');
  if (rev === undefined) errors.push({ path: `${path}.answerRevision`, code: 'missing' });
  else if (!isRevision(rev)) errors.push({ path: `${path}.answerRevision`, code: 'type' });
  else out.answerRevision = rev;
  out.valid = errors.length === before && out.value !== null;
  out.confirmed = out.valid && out.confirmedAt !== null && (out.source === 'user_confirmed' || out.source === 'synthetic');
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// HistoryRef, StopLatch, Exclusion
// ---------------------------------------------------------------------------------------------------------------

const HISTORY_KEYS = Object.freeze(['eventId', 'topic', 'reportedValue', 'state', 'source', 'observedAt', 'importedAt', 'profileRevision', 'supersedesEventId']);

/**
 * @typedef {Object} ParsedHistoryRef
 * @property {string|null} eventId @property {string|null} topic @property {'yes'|'no'|null} reportedValue
 * @property {'unresolved'|'confirmed'|'corrected'|'superseded'} state  ungültige Einträge gelten als 'unresolved'.
 *   'corrected'/'superseded' sind nur BEHAUPTUNGEN des Einsenders; wirksam werden sie erst mit einem injizierten
 *   Korrekturnachweis (safety.js, HC-07).
 * @property {boolean} valid
 * @property {string|null} observedAt @property {string|null} importedAt @property {string|null} supersedesEventId
 * @property {number|null} profileRevision   P0.1b.1: Zielrevision für Korrekturnachweise (INT-03)
 */

/** @param {unknown} raw @param {string} path @param {ContractError[]} errors @returns {ParsedHistoryRef} */
export function parseHistoryRef(raw, path, errors) {
  const before = errors.length;
  if (!isPlainObject(raw)) { errors.push({ path, code: 'type' }); return { eventId: null, topic: null, reportedValue: null, state: 'unresolved', valid: false, observedAt: null, importedAt: null, supersedesEventId: null, profileRevision: null }; }
  const o = /** @type {object} */ (raw);
  checkKeys(o, HISTORY_KEYS, path, errors);
  checkRequired(o, HISTORY_KEYS, path, errors);
  checkIdField(own(o, 'eventId'), `${path}.eventId`, errors);
  const topicOk = checkEnum(own(o, 'topic'), [...new Set([...TRAINING_TOPICS, ...NUTRITION_TOPICS])], `${path}.topic`, errors);
  const rvOk = checkEnum(own(o, 'reportedValue'), ['yes', 'no'], `${path}.reportedValue`, errors);
  const stOk = checkEnum(own(o, 'state'), HISTORY_STATES, `${path}.state`, errors);
  const src = own(o, 'source');
  if (src !== undefined && (typeof src !== 'string' || src.length > LIMITS.sourceLength || !SOURCE_RE.test(src))) errors.push({ path: `${path}.source`, code: 'type' });
  checkTimestamp(own(o, 'observedAt'), `${path}.observedAt`, errors, true);
  checkTimestamp(own(o, 'importedAt'), `${path}.importedAt`, errors);
  if (!isRevision(own(o, 'profileRevision'))) errors.push({ path: `${path}.profileRevision`, code: 'type' });
  checkIdField(own(o, 'supersedesEventId'), `${path}.supersedesEventId`, errors, true);
  const valid = errors.length === before;
  // Konservativ: ein fehlerhafter Eintrag mit positiver Meldung bleibt ungeklärt positiv.
  return {
    eventId: isId(own(o, 'eventId')) ? own(o, 'eventId') : null,
    topic: topicOk ? own(o, 'topic') : null,
    reportedValue: rvOk ? own(o, 'reportedValue') : (own(o, 'reportedValue') === 'yes' ? 'yes' : null),
    state: valid && stOk ? own(o, 'state') : 'unresolved',
    valid,
    observedAt: isIsoUtc(own(o, 'observedAt')) ? own(o, 'observedAt') : null,
    importedAt: isIsoUtc(own(o, 'importedAt')) ? own(o, 'importedAt') : null,
    supersedesEventId: isId(own(o, 'supersedesEventId')) ? own(o, 'supersedesEventId') : null,
    profileRevision: isRevision(own(o, 'profileRevision')) ? own(o, 'profileRevision') : null,
  };
}

const LATCH_KEYS = Object.freeze(['latchId', 'reasonCode', 'createdAt', 'sourceCheckId', 'state', 'resolvedAt', 'resolutionRef']);

/**
 * Stop-Sperre. Es gibt bewusst KEIN Ablaufdatum: Zeitablauf hebt eine Sperre nie auf.
 * 'resolved_by_review' ist nur eine Behauptung; wirksam erst mit injiziertem Nachweis (safety.js, HC-07).
 * @typedef {{latchId: string|null, reasonCode: string|null, state: 'active'|'resolved_by_review', valid: boolean,
 *   createdAt: string|null, resolvedAt: string|null, resolutionRef: string|null}} ParsedStopLatch
 */
/** @param {unknown} raw @param {string} path @param {ContractError[]} errors @returns {ParsedStopLatch} */
export function parseStopLatch(raw, path, errors) {
  const before = errors.length;
  if (!isPlainObject(raw)) { errors.push({ path, code: 'type' }); return { latchId: null, reasonCode: null, state: 'active', valid: false, createdAt: null, resolvedAt: null, resolutionRef: null }; }
  const o = /** @type {object} */ (raw);
  checkKeys(o, LATCH_KEYS, path, errors);
  checkRequired(o, LATCH_KEYS, path, errors);
  checkIdField(own(o, 'latchId'), `${path}.latchId`, errors);
  const rcOk = checkEnum(own(o, 'reasonCode'), STOP_LATCH_REASONS, `${path}.reasonCode`, errors);
  checkTimestamp(own(o, 'createdAt'), `${path}.createdAt`, errors);
  checkIdField(own(o, 'sourceCheckId'), `${path}.sourceCheckId`, errors, true);
  const stOk = checkEnum(own(o, 'state'), STOP_LATCH_STATES, `${path}.state`, errors);
  checkTimestamp(own(o, 'resolvedAt'), `${path}.resolvedAt`, errors, true);
  checkIdField(own(o, 'resolutionRef'), `${path}.resolutionRef`, errors, true);
  if (own(o, 'state') === 'resolved_by_review' && (own(o, 'resolvedAt') === null || own(o, 'resolutionRef') === null)) errors.push({ path: `${path}.state`, code: 'missing' });
  const valid = errors.length === before;
  return { latchId: isId(own(o, 'latchId')) ? own(o, 'latchId') : null, reasonCode: rcOk ? own(o, 'reasonCode') : null,
    state: valid && stOk ? own(o, 'state') : 'active', valid,
    createdAt: isIsoUtc(own(o, 'createdAt')) ? own(o, 'createdAt') : null,
    resolvedAt: isIsoUtc(own(o, 'resolvedAt')) ? own(o, 'resolvedAt') : null,
    resolutionRef: isId(own(o, 'resolutionRef')) ? own(o, 'resolutionRef') : null };
}

const EXCLUSION_KEYS = Object.freeze(['id', 'target', 'kind', 'source', 'revision', 'state']);
const TARGET_KEYS = Object.freeze(['kind', 'exerciseId', 'familyId', 'legacyName']);

/**
 * @typedef {Object} ParsedExclusion
 * @property {string|null} id
 * @property {'exercise'|'family'|'legacy_name'|null} targetKind
 * @property {string|null} exerciseId @property {string|null} familyId @property {string|null} legacyName
 * @property {'medical'|'pain'|'hard_preference'|'soft_dislike'|null} kind  null = Art ungeklärt
 * @property {'active'|'unresolved'|'withdrawn'} state   fehlerhafte Einträge gelten als 'unresolved'
 * @property {boolean} valid
 * @property {boolean} idSyntaxValid     Übungs-/Familien-ID syntaktisch zulässig (nicht Bild/demoId/Zahl/Name)
 * @property {false} idAuthoritative     der Parser kann Identität nie nachweisen (HC-08); nur ein Resolver kann das
 * @property {number|null} revision     P0.1b.1: Zielrevision für Rücknahmenachweise (INT-03)
 */

/** @param {unknown} raw @param {string} path @param {ContractError[]} errors @returns {ParsedExclusion} */
export function parseExclusion(raw, path, errors) {
  const before = errors.length;
  /** @type {ParsedExclusion} */
  const out = { id: null, targetKind: null, exerciseId: null, familyId: null, legacyName: null, kind: null, state: 'unresolved', valid: false, idSyntaxValid: false, idAuthoritative: false, revision: /** @type {number|null} */ (null) };
  if (!isPlainObject(raw)) { errors.push({ path, code: 'type' }); return out; }
  const o = /** @type {object} */ (raw);
  checkKeys(o, EXCLUSION_KEYS, path, errors);
  checkRequired(o, EXCLUSION_KEYS, path, errors);
  checkIdField(own(o, 'id'), `${path}.id`, errors);
  if (isId(own(o, 'id'))) out.id = own(o, 'id');
  const kind = own(o, 'kind');
  if (kind === null) { /* Art ungeklärt – nur zusammen mit state 'unresolved' zulässig */ }
  else if (checkEnum(kind, EXCLUSION_KINDS, `${path}.kind`, errors)) out.kind = kind;
  checkEnum(own(o, 'source'), EXCLUSION_SOURCES, `${path}.source`, errors);
  if (!isRevision(own(o, 'revision'))) errors.push({ path: `${path}.revision`, code: 'type' });
  else out.revision = own(o, 'revision');
  const stOk = checkEnum(own(o, 'state'), EXCLUSION_STATES, `${path}.state`, errors);
  if (kind === null && own(o, 'state') !== 'unresolved') errors.push({ path: `${path}.kind`, code: 'missing' });
  const t = own(o, 'target');
  if (!isPlainObject(t)) errors.push({ path: `${path}.target`, code: t === undefined ? 'missing' : 'type' });
  else {
    checkKeys(t, TARGET_KEYS, `${path}.target`, errors);
    if (checkEnum(own(t, 'kind'), EXCLUSION_TARGET_KINDS, `${path}.target.kind`, errors)) out.targetKind = own(t, 'kind');
    const field = out.targetKind === 'exercise' ? 'exerciseId' : out.targetKind === 'family' ? 'familyId' : out.targetKind === 'legacy_name' ? 'legacyName' : null;
    for (const f of ['exerciseId', 'familyId', 'legacyName']) if (f !== field && hasOwn(t, f)) errors.push({ path: `${path}.target.${f}`, code: 'unknown_field' });
    if (field === 'legacyName') {
      const n = own(t, 'legacyName');
      if (typeof n !== 'string' || !n.trim()) errors.push({ path: `${path}.target.legacyName`, code: n === undefined ? 'missing' : 'type' });
      else if (n.length > LIMITS.legacyNameLength) errors.push({ path: `${path}.target.legacyName`, code: 'too_long' });
      else out.legacyName = n;
    } else if (field) {
      const id = own(t, field);
      checkIdField(id, `${path}.target.${field}`, errors);
      if (isId(id)) {
        // Gleiche Syntaxregeln für Übungs- UND Familien-IDs (HC-08).
        if (!isAuthoritativeExerciseId(id)) errors.push({ path: `${path}.target.${field}`, code: 'not_authoritative' });
        else { out[field] = id; out.idSyntaxValid = true; }
      }
    }
  }
  out.valid = errors.length === before;
  out.state = out.valid && stOk ? own(o, 'state') : 'unresolved';
  // Alte Namen ohne eindeutige ID bleiben ungeklärt.
  if (out.targetKind === 'legacy_name') out.idSyntaxValid = false;
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// SafetyProfile
// ---------------------------------------------------------------------------------------------------------------

const PROFILE_KEYS = Object.freeze(['schemaVersion', 'id', 'revision', 'ageBand', 'answers', 'nutritionAnswers', 'historyRefs', 'stopLatches', 'exclusions', 'exclusionsConfirmed', 'conflictCodes']);
const PROFILE_REQUIRED = Object.freeze(['schemaVersion', 'id', 'revision', 'ageBand', 'answers', 'historyRefs', 'stopLatches', 'exclusions', 'exclusionsConfirmed']);

/**
 * @typedef {Object} ParsedProfile
 * @property {boolean} ok
 * @property {ContractError[]} errors
 * @property {string|null} id
 * @property {number|null} revision
 * @property {ParsedAnswer} ageBand
 * @property {Record<string, ParsedAnswer>} answers         alle TRAINING_TOPICS, fehlende als „fehlt“
 * @property {Record<string, ParsedAnswer>} nutritionAnswers nur vorhandene NUTRITION_TOPICS
 * @property {ParsedHistoryRef[]} historyRefs
 * @property {ParsedStopLatch[]} stopLatches
 * @property {ParsedExclusion[]} exclusions
 * @property {boolean} exclusionsConfirmed  nur bei exakt true
 * @property {boolean} clientConflictCodesIgnored
 */

/**
 * Safety-Profil v3 lesen und prüfen. Liefert immer ein vollständiges, neues Ergebnisobjekt (auch bei Fehlern),
 * damit bekannte positive Angaben trotz Schemafehlern ausgewertet werden können.
 * @param {unknown} raw
 * @returns {ParsedProfile}
 */
export function validateSafetyProfile(raw) {
  /** @type {ContractError[]} */
  const errors = [];
  const p = isPlainObject(raw) ? /** @type {object} */ (raw) : null;
  if (!p) errors.push({ path: 'profile', code: raw === undefined || raw === null ? 'missing' : 'type' });
  else { checkKeys(p, PROFILE_KEYS, 'profile', errors); checkRequired(p, PROFILE_REQUIRED, 'profile', errors); }
  if (p && hasOwn(p, 'schemaVersion')) checkVersion(own(p, 'schemaVersion'), SCHEMA_VERSION, 'profile.schemaVersion', errors);
  if (p && hasOwn(p, 'id')) checkIdField(own(p, 'id'), 'profile.id', errors);
  const revision = p && isRevision(own(p, 'revision')) ? own(p, 'revision') : null;
  if (p && hasOwn(p, 'revision') && revision === null) errors.push({ path: 'profile.revision', code: 'type' });

  const ageBand = parseAnswer(p ? own(p, 'ageBand') : undefined, 'ageBand', 'profile.ageBand', p && hasOwn(p, 'ageBand') ? errors : [], AGE_BANDS);
  // Für ageBand ist 'yes' kein Wert; positive bleibt false.
  ageBand.positive = false;

  /** @type {Record<string, ParsedAnswer>} */
  const answers = Object.create(null);
  const rawAnswers = p ? own(p, 'answers') : undefined;
  if (p && hasOwn(p, 'answers') && !isPlainObject(rawAnswers)) errors.push({ path: 'profile.answers', code: 'type' });
  const ansObj = isPlainObject(rawAnswers) ? rawAnswers : null;
  if (ansObj) checkKeys(ansObj, TRAINING_TOPICS, 'profile.answers', errors);
  for (const topic of TRAINING_TOPICS) {
    answers[topic] = parseAnswer(ansObj ? own(ansObj, topic) : undefined, topic, `profile.answers.${topic}`, ansObj ? errors : [], ANSWER_VALUES);
  }

  /** @type {Record<string, ParsedAnswer>} */
  const nutritionAnswers = Object.create(null);
  const rawNutr = p ? own(p, 'nutritionAnswers') : undefined;
  if (rawNutr !== undefined) {
    if (!isPlainObject(rawNutr)) errors.push({ path: 'profile.nutritionAnswers', code: 'type' });
    else {
      checkKeys(rawNutr, NUTRITION_TOPICS, 'profile.nutritionAnswers', errors);
      for (const topic of NUTRITION_TOPICS) if (hasOwn(rawNutr, topic)) nutritionAnswers[topic] = parseAnswer(own(rawNutr, topic), topic, `profile.nutritionAnswers.${topic}`, errors);
    }
  }

  /** @param {string} key @param {number} max @returns {unknown[]} */
  const list = (key, max) => {
    const v = p ? own(p, key) : undefined;
    if (v === undefined) return [];
    if (!Array.isArray(v)) { errors.push({ path: `profile.${key}`, code: 'type' }); return []; }
    if (v.length > max) errors.push({ path: `profile.${key}`, code: 'too_many' });
    return v.slice(0, max);
  };
  const historyRefs = list('historyRefs', LIMITS.historyRefs).map((h, i) => parseHistoryRef(h, `profile.historyRefs[${i}]`, errors));
  const stopLatches = list('stopLatches', LIMITS.stopLatches).map((s, i) => parseStopLatch(s, `profile.stopLatches[${i}]`, errors));
  const exclusions = list('exclusions', LIMITS.exclusions).map((x, i) => parseExclusion(x, `profile.exclusions[${i}]`, errors));
  const ids = exclusions.map((x) => x.id).filter(Boolean);
  if (new Set(ids).size !== ids.length) errors.push({ path: 'profile.exclusions', code: 'duplicate' });
  const exConf = p ? own(p, 'exclusionsConfirmed') : undefined;
  if (p && hasOwn(p, 'exclusionsConfirmed') && typeof exConf !== 'boolean') errors.push({ path: 'profile.exclusionsConfirmed', code: 'type' });
  const cc = p ? own(p, 'conflictCodes') : undefined;
  if (cc !== undefined && (!Array.isArray(cc) || cc.length > LIMITS.conflictCodes || !cc.every((c) => typeof c === 'string' && c.length <= 64))) errors.push({ path: 'profile.conflictCodes', code: 'type' });

  return {
    ok: errors.length === 0,
    errors,
    id: p && isId(own(p, 'id')) ? own(p, 'id') : null,
    revision,
    ageBand,
    answers,
    nutritionAnswers,
    historyRefs,
    stopLatches,
    exclusions,
    exclusionsConfirmed: exConf === true,
    // Konflikte leitet der Kern selbst ab; mitgeschickte Client-Konfliktcodes sind keine Autorität.
    clientConflictCodesIgnored: cc !== undefined,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// SafetyCheck
// ---------------------------------------------------------------------------------------------------------------

export const CHECK_WARNING_FIELDS = Object.freeze(['emergencySigns', 'urgentSigns', 'newPainOrAcuteIllness', 'newRestrictionOrHealthChange']);
// boundAction (P0.1a.1, D5): die konkrete Aktion, für die der Check erfasst wurde. Pflicht, weil sich mehrere Aktionen
// einen Zweck teilen (generate/repair, apply/restore/import, adapt/substitute/deload).
const CHECK_KEYS = Object.freeze(['schemaVersion', 'checkId', 'profileId', 'safetyRevision', 'purpose', 'boundAction', 'sessionId', 'capturedAt', ...CHECK_WARNING_FIELDS, 'confirmed', 'wellness']);
const CHECK_REQUIRED = Object.freeze(CHECK_KEYS.filter((k) => k !== 'wellness'));

/**
 * Aktuelle Warnmeldungen VOR jeder Schemaprüfung lesen (M12 §5.1, A30): nur der exakte String 'yes' gilt als Meldung;
 * jede andere Form ist „nicht gemeldet/unklar“, nie „nein“. Funktioniert auch bei ansonsten kaputtem Check.
 * @param {unknown} rawCheck
 * @returns {Record<'emergencySigns'|'urgentSigns'|'newPainOrAcuteIllness'|'newRestrictionOrHealthChange', 'yes'|'no'|'unknown'|'declined'|'missing'>}
 */
export function readCurrentWarnings(rawCheck) {
  /** @type {any} */
  const out = {};
  for (const f of CHECK_WARNING_FIELDS) {
    const v = isPlainObject(rawCheck) ? own(rawCheck, f) : undefined;
    out[f] = typeof v === 'string' && ANSWER_VALUES.includes(v) ? v : 'missing';
  }
  return out;
}

/**
 * @typedef {Object} ParsedCheck
 * @property {boolean} ok @property {boolean} present @property {ContractError[]} errors
 * @property {string|null} checkId @property {string|null} profileId @property {number|null} safetyRevision
 * @property {string|null} purpose @property {string|null} boundAction @property {string|null} sessionId @property {string|null} capturedAt
 * @property {ReturnType<typeof readCurrentWarnings>} warnings @property {boolean} confirmed
 */

/** @param {unknown} raw @returns {ParsedCheck} */
export function validateSafetyCheck(raw) {
  /** @type {ContractError[]} */
  const errors = [];
  const present = raw !== undefined && raw !== null;
  const c = isPlainObject(raw) ? /** @type {object} */ (raw) : null;
  if (!c) errors.push({ path: 'check', code: present ? 'type' : 'missing' });
  else {
    checkKeys(c, CHECK_KEYS, 'check', errors);
    checkRequired(c, CHECK_REQUIRED, 'check', errors);
    if (hasOwn(c, 'schemaVersion')) checkVersion(own(c, 'schemaVersion'), SCHEMA_VERSION, 'check.schemaVersion', errors);
    if (hasOwn(c, 'checkId')) checkIdField(own(c, 'checkId'), 'check.checkId', errors);
    if (hasOwn(c, 'profileId')) checkIdField(own(c, 'profileId'), 'check.profileId', errors);
    if (hasOwn(c, 'safetyRevision') && !isRevision(own(c, 'safetyRevision'))) errors.push({ path: 'check.safetyRevision', code: 'type' });
    if (hasOwn(c, 'purpose')) checkEnum(own(c, 'purpose'), CHECK_PURPOSES, 'check.purpose', errors);
    if (hasOwn(c, 'boundAction') && checkEnum(own(c, 'boundAction'), ACTIONS, 'check.boundAction', errors)
      && ACTION_PURPOSE[/** @type {keyof typeof ACTION_PURPOSE} */ (own(c, 'boundAction'))] !== own(c, 'purpose')) errors.push({ path: 'check.boundAction', code: 'purpose_mismatch' });
    if (hasOwn(c, 'sessionId')) checkIdField(own(c, 'sessionId'), 'check.sessionId', errors, true);
    if (hasOwn(c, 'capturedAt')) checkTimestamp(own(c, 'capturedAt'), 'check.capturedAt', errors);
    for (const f of CHECK_WARNING_FIELDS) if (hasOwn(c, f)) checkEnum(own(c, f), ANSWER_VALUES, `check.${f}`, errors);
    if (hasOwn(c, 'confirmed') && typeof own(c, 'confirmed') !== 'boolean') errors.push({ path: 'check.confirmed', code: 'type' });
    const w = own(c, 'wellness');
    if (w !== undefined && w !== null) {
      if (!isPlainObject(w)) errors.push({ path: 'check.wellness', code: 'type' });
      else {
        checkKeys(w, WELLNESS_FIELDS, 'check.wellness', errors);
        for (const f of WELLNESS_FIELDS) { const v = own(w, f); if (v !== undefined && v !== null) checkEnum(v, WELLNESS_VALUES, `check.wellness.${f}`, errors); }
      }
    }
  }
  /** @param {string} k */
  const g = (k) => (c ? own(c, k) : undefined);
  return {
    ok: errors.length === 0,
    present,
    errors,
    checkId: isId(g('checkId')) ? g('checkId') : null,
    profileId: isId(g('profileId')) ? g('profileId') : null,
    safetyRevision: isRevision(g('safetyRevision')) ? g('safetyRevision') : null,
    purpose: typeof g('purpose') === 'string' && CHECK_PURPOSES.includes(g('purpose')) ? g('purpose') : null,
    boundAction: typeof g('boundAction') === 'string' && ACTIONS.includes(g('boundAction')) ? g('boundAction') : null,
    sessionId: isId(g('sessionId')) ? g('sessionId') : null,
    capturedAt: isIsoUtc(g('capturedAt')) ? g('capturedAt') : null,
    warnings: readCurrentWarnings(raw),
    confirmed: g('confirmed') === true,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// RevisionVector
// ---------------------------------------------------------------------------------------------------------------

export const REVISION_INT_KEYS = Object.freeze(['profile', 'safety', 'exclusions']);
const REVISION_KEYS = Object.freeze([...REVISION_INT_KEYS, 'plan', 'policyVersion', 'catalogVersion']);

/**
 * @typedef {Object} RevisionVector
 * @property {number} profile @property {number} safety @property {number} exclusions
 * @property {number|null} plan @property {string} policyVersion @property {string|null} catalogVersion
 */

/** @param {unknown} raw @param {string} [path] @returns {{ok: boolean, errors: ContractError[], value: RevisionVector|null}} */
export function validateRevisionVector(raw, path = 'revisionVector') {
  /** @type {ContractError[]} */
  const errors = [];
  if (!isPlainObject(raw)) return { ok: false, errors: [{ path, code: raw === undefined || raw === null ? 'missing' : 'type' }], value: null };
  const o = /** @type {object} */ (raw);
  checkKeys(o, REVISION_KEYS, path, errors);
  checkRequired(o, REVISION_KEYS, path, errors);
  for (const k of REVISION_INT_KEYS) if (hasOwn(o, k) && !isRevision(own(o, k))) errors.push({ path: `${path}.${k}`, code: 'type' });
  if (hasOwn(o, 'plan') && own(o, 'plan') !== null && !isRevision(own(o, 'plan'))) errors.push({ path: `${path}.plan`, code: 'type' });
  if (hasOwn(o, 'policyVersion')) checkIdField(own(o, 'policyVersion'), `${path}.policyVersion`, errors);
  if (hasOwn(o, 'catalogVersion')) checkIdField(own(o, 'catalogVersion'), `${path}.catalogVersion`, errors, true);
  if (errors.length) return { ok: false, errors, value: null };
  return { ok: true, errors, value: { profile: own(o, 'profile'), safety: own(o, 'safety'), exclusions: own(o, 'exclusions'), plan: own(o, 'plan'), policyVersion: own(o, 'policyVersion'), catalogVersion: own(o, 'catalogVersion') } };
}

/**
 * Basis-Revision (z. B. eines Vorschlags) gegen den aktuellen Stand vergleichen.
 *  current  – alles gleich
 *  stale    – Basis ist älter (Revision kleiner oder Policy-/Katalogversion anders)
 *  conflict – Basis behauptet einen neueren Stand als bekannt (manipuliert oder anderer Zweig) bzw. Plan fehlt
 *  invalid  – Vektor ungültig
 * @param {unknown} base @param {unknown} current
 */
export function compareRevisionVectors(base, current) {
  const b = validateRevisionVector(base, 'base');
  const c = validateRevisionVector(current, 'current');
  if (!b.value || !c.value) return { status: 'invalid', differences: [], errors: [...b.errors, ...c.errors] };
  /** @type {{key: string, kind: 'stale'|'conflict'}[]} */
  const differences = [];
  for (const k of REVISION_INT_KEYS) {
    const bk = /** @type {any} */ (b.value)[k]; const ck = /** @type {any} */ (c.value)[k];
    if (bk < ck) differences.push({ key: k, kind: 'stale' });
    else if (bk > ck) differences.push({ key: k, kind: 'conflict' });
  }
  const bp = b.value.plan; const cp = c.value.plan;
  if (bp !== cp) {
    if (bp === null || (cp !== null && bp < cp)) differences.push({ key: 'plan', kind: 'stale' });
    else differences.push({ key: 'plan', kind: 'conflict' });
  }
  if (b.value.policyVersion !== c.value.policyVersion) differences.push({ key: 'policyVersion', kind: 'stale' });
  if (b.value.catalogVersion !== c.value.catalogVersion) differences.push({ key: 'catalogVersion', kind: 'stale' });
  const status = differences.some((d) => d.kind === 'conflict') ? 'conflict' : differences.length ? 'stale' : 'current';
  return { status, differences, errors: [] };
}

// ---------------------------------------------------------------------------------------------------------------
// ActionContext
// ---------------------------------------------------------------------------------------------------------------

const ACTION_KEYS = Object.freeze(['schemaVersion', 'protocolVersion', 'action', 'sessionId', 'requestedFeatures', 'baseRevisionVector', 'exclusionId', 'adaptationType', 'clientClaims']);

/**
 * @typedef {Object} ParsedAction
 * @property {boolean} ok @property {ContractError[]} errors
 * @property {string|null} action  nur bekannte Aktionen, sonst null
 * @property {string|null} rawAction
 * @property {boolean} protocolOk
 * @property {string|null} sessionId @property {string[]} requestedFeatures
 * @property {unknown} baseRevisionVector @property {string|null} exclusionId
 * @property {string|null} adaptationType  angefragter Anpassungstyp (nur „adapt“); wirksam erst, wenn die Autorität
 *   denselben Typ bestimmt hat (HC-09)
 * @property {boolean} clientClaimsPresent  vom Client behauptete Route/Freigaben – werden nie gelesen
 */

/**
 * Aktionskontext (öffentlicher Request-Teil). Enthält bewusst KEIN Feld, mit dem sich ein Testmodus, eine Route,
 * eine Freigabe oder Admin-Rechte setzen ließen. clientClaims werden nur auf Größe geprüft und nie ausgewertet.
 * @param {unknown} raw @returns {ParsedAction}
 */
export function validateActionContext(raw) {
  /** @type {ContractError[]} */
  const errors = [];
  const a = isPlainObject(raw) ? /** @type {object} */ (raw) : null;
  if (!a) errors.push({ path: 'action', code: raw === undefined || raw === null ? 'missing' : 'type' });
  else {
    checkKeys(a, ACTION_KEYS, 'action', errors);
    checkRequired(a, ['schemaVersion', 'protocolVersion', 'action'], 'action', errors);
    if (hasOwn(a, 'schemaVersion')) checkVersion(own(a, 'schemaVersion'), SCHEMA_VERSION, 'action.schemaVersion', errors);
    if (hasOwn(a, 'protocolVersion')) checkVersion(own(a, 'protocolVersion'), PROTOCOL_VERSION, 'action.protocolVersion', errors);
    if (hasOwn(a, 'action')) checkEnum(own(a, 'action'), ACTIONS, 'action.action', errors);
    if (hasOwn(a, 'sessionId')) checkIdField(own(a, 'sessionId'), 'action.sessionId', errors, true);
    if (hasOwn(a, 'exclusionId')) checkIdField(own(a, 'exclusionId'), 'action.exclusionId', errors, true);
    if (hasOwn(a, 'adaptationType') && own(a, 'adaptationType') !== null) checkEnum(own(a, 'adaptationType'), ADAPTATION_TYPES, 'action.adaptationType', errors);
    const rf = own(a, 'requestedFeatures');
    if (rf !== undefined && (!Array.isArray(rf) || rf.length > LIMITS.requestedFeatures || !rf.every((f) => isId(f)))) errors.push({ path: 'action.requestedFeatures', code: 'type' });
    const brv = own(a, 'baseRevisionVector');
    if (brv !== undefined && brv !== null) for (const e of validateRevisionVector(brv, 'action.baseRevisionVector').errors) errors.push(e);
    const cl = own(a, 'clientClaims');
    if (cl !== undefined) {
      if (!isPlainObject(cl)) errors.push({ path: 'action.clientClaims', code: 'type' });
      else {
        const keys = Reflect.ownKeys(cl);
        if (keys.length > LIMITS.clientClaimKeys) errors.push({ path: 'action.clientClaims', code: 'too_many' });
        for (const k of keys) {
          if (typeof k !== 'string' || FORBIDDEN_KEYS.includes(k)) { errors.push({ path: 'action.clientClaims', code: 'forbidden_key' }); continue; }
          const v = own(cl, k);
          if (!(v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= LIMITS.clientClaimString))) errors.push({ path: `action.clientClaims.${k}`, code: 'type' });
        }
      }
    }
  }
  /** @param {string} k */
  const g = (k) => (a ? own(a, k) : undefined);
  const act = g('action');
  return {
    ok: errors.length === 0,
    errors,
    action: typeof act === 'string' && ACTIONS.includes(act) ? act : null,
    rawAction: typeof act === 'string' ? act.slice(0, 40) : null,
    protocolOk: g('protocolVersion') === PROTOCOL_VERSION && g('schemaVersion') === SCHEMA_VERSION,
    sessionId: isId(g('sessionId')) ? g('sessionId') : null,
    requestedFeatures: Array.isArray(g('requestedFeatures')) ? g('requestedFeatures').filter(/** @param {unknown} f */ (f) => isId(f)).slice(0, LIMITS.requestedFeatures) : [],
    baseRevisionVector: g('baseRevisionVector') ?? null,
    exclusionId: isId(g('exclusionId')) ? g('exclusionId') : null,
    adaptationType: typeof g('adaptationType') === 'string' && ADAPTATION_TYPES.includes(g('adaptationType')) ? g('adaptationType') : null,
    clientClaimsPresent: g('clientClaims') !== undefined,
  };
}

/**
 * Alle IDs aus einer Anfrage sammeln (für die Trennung synthetischer und produktiver IDs).
 * @param {ParsedProfile} profile @param {ParsedCheck} check @param {ParsedAction} action @returns {string[]}
 */
export function collectIds(profile, check, action) {
  /** @type {string[]} */
  const ids = [];
  if (profile.id) ids.push(profile.id);
  for (const x of profile.exclusions) { if (x.id) ids.push(x.id); if (x.exerciseId) ids.push(x.exerciseId); if (x.familyId) ids.push(x.familyId); }
  for (const h of profile.historyRefs) { if (h.eventId) ids.push(h.eventId); if (h.supersedesEventId) ids.push(h.supersedesEventId); }
  for (const s of profile.stopLatches) { if (s.latchId) ids.push(s.latchId); if (s.resolutionRef) ids.push(s.resolutionRef); }
  if (check.checkId) ids.push(check.checkId);
  if (check.profileId) ids.push(check.profileId);
  if (check.sessionId) ids.push(check.sessionId);
  if (action.sessionId) ids.push(action.sessionId);
  if (action.exclusionId) ids.push(action.exclusionId);
  return ids;
}

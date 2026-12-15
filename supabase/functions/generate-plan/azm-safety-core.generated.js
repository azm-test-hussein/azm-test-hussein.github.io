// GENERIERT – NICHT VON HAND ÄNDERN. Ziel: server. Quelle: js/core/*.js (kanonische Implementierung des AZM Safety Core).
// Neu erzeugen: node scripts/build-safety-core.mjs   ·   Drift-Prüfung: tests/safety-api-bundle.test.mjs
// Ohne Test-only-Blöcke (keine synthetische Policy-Fabrik). Typprüfung erfolgt an den Quelldateien (tsc --strict).
// Quellen (SHA-256):
//   c7e429bee640a60015be99cc95f68a9852ce8acd1c0adda7be36c988f6e76657  js/core/contracts.js
//   48e3c39391b89183af7484c4ab61bcac0a3785deda70ef988bbeafba9ae51587  js/core/reason-codes.js
//   fb2842e5f765642c9b879f1776b3c4b89109a6f6b2dd51c9c2c8e492c8e5f0ac  js/core/policy.js
//   f3378fa9ce5c8606790061b6a41bda66448aa606ba57ad85342f802b0ebf1f95  js/core/safety.js
//   f850899bc63a0096b94a8cd5cd22858cc398f41795876200a59307440be86eb0  js/core/legacy.js
//   704cefaf799b6b3bbfa4afedac52a0f347a43df031d914da5fe78585444a019f  js/core/safety-display.js
//   9c91ca6915dfb9c1e3a1652468d462878e939c2921b8af404438ef3ff127ccc3  js/core/server-adapter.js
// @ts-nocheck
// deno-lint-ignore-file

// ---- js/core/contracts.js ----
const __azm_contracts = (() => {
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
  const SCHEMA_VERSION = 3;
  const PROTOCOL_VERSION = 3;
  /** Bisheriges Trainingsprotokoll der App (generate-plan version 2). Bleibt in seinem eigenen Vertrag. */
  const LEGACY_PROTOCOL_VERSION = 2;
  const RULESET_VERSION = 'AZM-SAFE-12-draft-0.1';

  const ANSWER_VALUES = Object.freeze(['yes', 'no', 'unknown', 'declined']);
  /** Themen, für die 'not_applicable' ausdrücklich vorgesehen ist. Im v3-Entwurf: keines. */
  const NOT_APPLICABLE_TOPICS = Object.freeze(/** @type {string[]} */ ([]));
  const AGE_BANDS = Object.freeze(['adult_18_64', 'adult_65_plus', 'minor', 'unknown', 'declined']);

  /**
   * Pflicht-Themen des Trainings-Safety-Profils (M12 §4.1; „Erkrankung“ und „Medikation“ hier getrennt, weil der
   * Auftrag beide Fälle getrennt prüfen lässt – fachlich gleiche Folge).
   */
  const TRAINING_TOPICS = Object.freeze([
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
  const NUTRITION_TOPICS = Object.freeze(['pregnancy', 'breastfeeding', 'bariatricSurgeryEver', 'eatingDisorderConcern', 'foodAllergy', 'medicalNutritionCondition']);
  /** Gleiche Tatsache in beiden Domänen → domänenübergreifende Konfliktprüfung (A36). */
  const SHARED_TOPICS = Object.freeze({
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
  const NUTRITION_ONLY_TOPICS = Object.freeze(['foodAllergy']);
  /**
   * Bedeutung von answerRevision (P0.1b.1, INT-01): Verweis auf die Safety-Revision des Profils, in der der INHALT der
   * Antwort zuletzt gesetzt wurde. Eine reine Wiederbestätigung ändert sie nicht. Folgerungen ohne neue Zahlengrenze:
   * answerRevision > profile.revision ist ein Verweis auf eine (noch) nicht existierende Revision → Konflikt. Ob die
   * Revision stimmt, kann nur ein autoritativer Schnappschuss belegen (trustedContext.answerRevisions); fehlt er → Sperre.
   */
  const ANSWER_REVISION_SEMANTICS = 'safety_revision_reference';
  /** Antwortfelder, deren Revision ein autoritativer Schnappschuss binden muss (ageBand + alle Trainingsthemen). */
  const ANSWER_REVISION_KEYS = Object.freeze(['ageBand', ...TRAINING_TOPICS]);
  /** Themen mit „jemals“-Bedeutung: bestätigte positive Historie verfällt nie (M12 SAFE-13/26). */
  const EVER_TOPICS = Object.freeze(['bariatricSurgeryEver']);
  /**
   * P0.1b.2 (§13, vorläufige Produktentscheidung): Themen, bei denen eine BESTÄTIGTE positive Historie nicht allein durch
   * ein späteres „Nein“ endet, sondern einen Korrektur-/Prüfnachweis (reviewEvidence 'history_correction') braucht.
   * Kein lebenslanger Ausschluss: Mit Nachweis endet die Sperre. Keine neue medizinische Grenze, nur Klärungsbedarf.
   */
  const REVIEW_REQUIRED_TOPICS = Object.freeze(['eatingDisorderOrCompensatoryExerciseConcern']);

  const ANSWER_SOURCES = Object.freeze(['user_confirmed', 'client_unverified', 'legacy_import', 'synthetic']);
  const CHECK_PURPOSES = Object.freeze(['generate', 'apply', 'session_start', 'adapt', 'return', 'export_recommendation']);
  const WELLNESS_FIELDS = Object.freeze(['sleep', 'fatigue', 'stress', 'soreness', 'readiness']);
  const WELLNESS_VALUES = Object.freeze(['good', 'ok', 'poor', 'unknown']);

  /** Automatisierte Aktionen, die eine Safety-Entscheidung brauchen. Unbekannte Aktionen werden abgelehnt. */
  const ACTIONS = Object.freeze(['generate', 'repair', 'apply', 'session_start', 'adapt', 'substitute', 'deload', 'return', 'restore', 'import', 'export_recommendation']);
  /** Neutrale Fähigkeiten, die eine Sicherheitssperre nie verhindert (keine Empfehlung, keine Fortsetzungsaufforderung). */
  const NEUTRAL_CAPABILITIES = Object.freeze(['read_history', 'log_actual', 'view_safety_info', 'export_or_correct_user_data']);
  /** Zweckbindung: welcher Check-Zweck für welche Aktion gilt (M12 §4.2). */
  const ACTION_PURPOSE = Object.freeze({
    generate: 'generate', repair: 'generate', apply: 'apply', session_start: 'session_start', adapt: 'adapt',
    substitute: 'adapt', deload: 'adapt', return: 'return', restore: 'apply', import: 'apply', export_recommendation: 'export_recommendation',
  });

  const EXCLUSION_KINDS = Object.freeze(['medical', 'pain', 'hard_preference', 'soft_dislike']);
  const EXCLUSION_STATES = Object.freeze(['active', 'unresolved', 'withdrawn']);
  const EXCLUSION_SOURCES = Object.freeze(['user', 'legacy_feedback', 'synthetic']);
  const EXCLUSION_TARGET_KINDS = Object.freeze(['exercise', 'family', 'legacy_name']);
  const HISTORY_STATES = Object.freeze(['unresolved', 'confirmed', 'corrected', 'superseded']);
  const STOP_LATCH_STATES = Object.freeze(['active', 'resolved_by_review']);
  const STOP_LATCH_REASONS = Object.freeze(['EMERGENCY_REPORTED', 'URGENT_REPORTED', 'ACUTE_STOP', 'UNEXPLAINED_PAIN_OR_LIMIT']);
  /** Vertrauensstufen (Auftrag §11). server_authoritative existiert erst mit P0.2. */
  const TRUST_LEVELS = Object.freeze(['unverified_client', 'local_confirmed', 'synthetic_test', 'server_authoritative']);

  /** Technische Ressourcengrenzen (T) – keine Trainings- oder Gesundheitsnormen. */
  /**
   * Gültiger JavaScript-Datumsbereich (ECMAScript: ±8.64e15 ms). Der Kern akzeptiert nur 0 … 8.64e15 ms
   * (1970-01-01 bis +275760-09-13); negative Zeiten sind für Bestätigungen und Checks nicht plausibel.
   * Das ist eine technische Bereichsgrenze (T), kein fachliches Gültigkeitsfenster.
   */
  const TIME_MIN_MS = 0;
  const TIME_MAX_MS = 8.64e15;
  /** @param {unknown} v @returns {v is number} */
  const isValidTimeMs = (v) => typeof v === 'number' && Number.isFinite(v) && v >= TIME_MIN_MS && v <= TIME_MAX_MS;

  /**
   * Anpassungstypen der Aktion „adapt“ (HC-09). Jeder Typ ist eine eigene Unteraktion mit eigenem Featureflag;
   * die Zuordnung Typ → Feature steht in policy.js (ADAPTATION_FEATURES). Es gibt keinen „allgemeinen“ Typ.
   */
  const ADAPTATION_TYPES = Object.freeze(['readiness_adjustment', 'load_progression', 'e1rm_load_suggestion', 'cardio_progression', 'hiit_intervals']);

  /** Arten injizierter Prüf-/Korrekturnachweise (HC-07). Nur über createTrustedContext, nie aus Request-Daten. */
  const REVIEW_EVIDENCE_KINDS = Object.freeze(['history_correction', 'exclusion_withdrawal', 'latch_resolution']);

  /** Prüfstufen einer Übungs-/Familien-ID (HC-08), aufsteigend. Nur 'reviewed' gilt als fachlich geprüft. */
  const IDENTITY_STATUSES = Object.freeze(['syntax_invalid', 'syntax_valid', 'known', 'in_catalog_revision', 'reviewed']);

  const LIMITS = Object.freeze({
    idLength: 128, legacyNameLength: 80, sourceLength: 64, exclusions: 200, historyRefs: 100, stopLatches: 50,
    requestedFeatures: 16, clientClaimKeys: 16, clientClaimString: 64, conflictCodes: 32, depth: 6, reviewEvidence: 100,
  });

  const FORBIDDEN_KEYS = Object.freeze(['__proto__', 'constructor', 'prototype']);
  const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
  const SYNTHETIC_RE = /^(synthetic[-:]|example:)/;
  const ISO_UTC_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,3})?Z$/;
  const SOURCE_RE = /^[A-Za-z0-9_.:-]+$/;

  /** @param {unknown} o @param {string} k */
  const hasOwn = (o, k) => !!o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);
  /** @param {unknown} o @param {string} k */
  const own = (o, k) => (hasOwn(o, k) ? /** @type {any} */ (o)[k] : undefined);

  /** Nur „einfache“ Objekte (Literal oder JSON), keine Arrays, Klasseninstanzen oder Proxies fremder Prototypen. @param {unknown} v @returns {v is Record<string, any>} */
  function isPlainObject(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
    const p = Object.getPrototypeOf(v);
    return p === Object.prototype || p === null;
  }
  /** @param {unknown} v @returns {v is number} */
  const isRevision = (v) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
  /** @param {unknown} v @returns {v is string} */
  const isId = (v) => typeof v === 'string' && v.length >= 1 && v.length <= LIMITS.idLength && ID_RE.test(v);
  /** @param {unknown} v */
  const isSyntheticId = (v) => typeof v === 'string' && SYNTHETIC_RE.test(v);

  /** Strenger UTC-Zeitstempel (RFC 3339 mit „Z“), echtes Kalenderdatum. @param {unknown} v @returns {v is string} */
  function isIsoUtc(v) {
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
  function isAuthoritativeExerciseId(v) {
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
  function parseAnswer(raw, topic, path, errors, values = ANSWER_VALUES) {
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
  function parseHistoryRef(raw, path, errors) {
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
  function parseStopLatch(raw, path, errors) {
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
  function parseExclusion(raw, path, errors) {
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
  function validateSafetyProfile(raw) {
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

  const CHECK_WARNING_FIELDS = Object.freeze(['emergencySigns', 'urgentSigns', 'newPainOrAcuteIllness', 'newRestrictionOrHealthChange']);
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
  function readCurrentWarnings(rawCheck) {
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
  function validateSafetyCheck(raw) {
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

  const REVISION_INT_KEYS = Object.freeze(['profile', 'safety', 'exclusions']);
  const REVISION_KEYS = Object.freeze([...REVISION_INT_KEYS, 'plan', 'policyVersion', 'catalogVersion']);

  /**
   * @typedef {Object} RevisionVector
   * @property {number} profile @property {number} safety @property {number} exclusions
   * @property {number|null} plan @property {string} policyVersion @property {string|null} catalogVersion
   */

  /** @param {unknown} raw @param {string} [path] @returns {{ok: boolean, errors: ContractError[], value: RevisionVector|null}} */
  function validateRevisionVector(raw, path = 'revisionVector') {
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
  function compareRevisionVectors(base, current) {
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
  function validateActionContext(raw) {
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
  function collectIds(profile, check, action) {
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

  return Object.freeze({ SCHEMA_VERSION, PROTOCOL_VERSION, LEGACY_PROTOCOL_VERSION, RULESET_VERSION, ANSWER_VALUES, NOT_APPLICABLE_TOPICS, AGE_BANDS, TRAINING_TOPICS, NUTRITION_TOPICS, SHARED_TOPICS, NUTRITION_ONLY_TOPICS, ANSWER_REVISION_SEMANTICS, ANSWER_REVISION_KEYS, EVER_TOPICS, REVIEW_REQUIRED_TOPICS, ANSWER_SOURCES, CHECK_PURPOSES, WELLNESS_FIELDS, WELLNESS_VALUES, ACTIONS, NEUTRAL_CAPABILITIES, ACTION_PURPOSE, EXCLUSION_KINDS, EXCLUSION_STATES, EXCLUSION_SOURCES, EXCLUSION_TARGET_KINDS, HISTORY_STATES, STOP_LATCH_STATES, STOP_LATCH_REASONS, TRUST_LEVELS, TIME_MIN_MS, TIME_MAX_MS, isValidTimeMs, ADAPTATION_TYPES, REVIEW_EVIDENCE_KINDS, IDENTITY_STATUSES, LIMITS, FORBIDDEN_KEYS, hasOwn, isPlainObject, isRevision, isId, isSyntheticId, isIsoUtc, isAuthoritativeExerciseId, parseAnswer, parseHistoryRef, parseStopLatch, parseExclusion, validateSafetyProfile, CHECK_WARNING_FIELDS, readCurrentWarnings, validateSafetyCheck, REVISION_INT_KEYS, validateRevisionVector, compareRevisionVectors, validateActionContext, collectIds });
})();

// ---- js/core/reason-codes.js ----
const __azm_reason_codes = (() => {
  // AZM Safety Core – Routen, Schweregrade, Reason-Codes und Notfall-Schnittstelle (Phase P0.1a/P0.1a.1, Entwurf).
  //
  // Reiner Datenbaustein ohne DOM, localStorage, Netzwerk, Supabase oder KI. Keine Nutzertexte: Für jede Route und
  // jeden Code gibt es nur einen Lokalisierungsschlüssel. Die Texte selbst sind fachlich freigabepflichtig (M12 §7,
  // Master-Spec §4) und werden hier bewusst NICHT festgelegt.
  //
  // Wichtig: Eine Route ist keine Diagnose. STANDARD_SCOPE (S0) heißt nur „innerhalb der vorgesehenen technischen
  // Produktgrenzen“ – keine ärztliche Freigabe und keine Freigabe eines Trainingsplans.

  /** @typedef {'EMERGENCY_NOW'|'URGENT_MEDICAL'|'STOP_AND_REVIEW'|'OUT_OF_SCOPE'|'NEEDS_CLARIFICATION'|'STANDARD_SCOPE'} Route */
  /** @typedef {0|1|2|3|4} Severity */
  /**
   * @typedef {'emergency'|'urgent'|'stop'|'scope'|'clarification'|'integrity'|'legacy'|'feature'|'authority'} ReasonCategory
   */
  /**
   * @typedef {Object} ReasonInfo
   * @property {Severity} severity       S-Stufe, zu der dieser Grund mindestens führt (0 = Freigabe-/Featuregrund, kein Medizinstatus)
   * @property {Route} route             Route, die dieser Grund allein auslösen würde
   * @property {ReasonCategory} category
   * @property {readonly string[]} sourceRuleIds  kanonische Regel-IDs aus dem Traceability Register (Mxx.ID)
   * @property {string} messageKey       Lokalisierungsschlüssel; Text fachlich freigabepflichtig
   */

  /** Kanonische Routen in absteigender Dringlichkeit (Master-Spec §4). */
  const ROUTES = Object.freeze(/** @type {Route[]} */ ([
    'EMERGENCY_NOW', 'URGENT_MEDICAL', 'STOP_AND_REVIEW', 'OUT_OF_SCOPE', 'NEEDS_CLARIFICATION', 'STANDARD_SCOPE',
  ]));

  /** Schweregrad je Route (S4 … S0). URGENT_MEDICAL und STOP_AND_REVIEW sind beide S3. */
  const ROUTE_SEVERITY = Object.freeze(/** @type {Record<Route, Severity>} */ ({
    EMERGENCY_NOW: 4, URGENT_MEDICAL: 3, STOP_AND_REVIEW: 3, OUT_OF_SCOPE: 2, NEEDS_CLARIFICATION: 1, STANDARD_SCOPE: 0,
  }));

  /** Rangfolge für die Auswahl der dringlichsten Route (kleiner = dringlicher). */
  const ROUTE_RANK = Object.freeze(/** @type {Record<Route, number>} */ ({
    EMERGENCY_NOW: 0, URGENT_MEDICAL: 1, STOP_AND_REVIEW: 2, OUT_OF_SCOPE: 3, NEEDS_CLARIFICATION: 4, STANDARD_SCOPE: 5,
  }));

  /**
   * @param {Severity} severity @param {Route} route @param {ReasonCategory} category @param {string[]} ids
   * @returns {ReasonInfo}
   */
  const r = (severity, route, category, ids) => Object.freeze({
    severity, route, category, sourceRuleIds: Object.freeze(ids.slice()), messageKey: '',
  });

  /**
   * Register aller Reason-Codes. Reihenfolge = Ausgabereihenfolge bei gleichem Schweregrad.
   * Codes aus M12 §7 sind übernommen; ergänzende technische Codes (Integrität, Autorität) sind als solche markiert.
   */
  const RAW = {
    // S4 – aktuell gemeldetes schweres Warnzeichen
    EMERGENCY_REPORTED: r(4, 'EMERGENCY_NOW', 'emergency', ['M12.SAFE-01', 'M12.SAFE-28']),
    // S3 – dringend / Stop
    URGENT_REPORTED: r(3, 'URGENT_MEDICAL', 'urgent', ['M12.SAFE-02']),
    ACUTE_STOP: r(3, 'STOP_AND_REVIEW', 'stop', ['M12.SAFE-03']),
    UNEXPLAINED_PAIN_OR_LIMIT: r(3, 'STOP_AND_REVIEW', 'stop', ['M12.SAFE-03', 'M12.SAFE-08']),
    STOP_LATCH_ACTIVE: r(3, 'STOP_AND_REVIEW', 'stop', ['M12.SAFE-33', 'M12.SAFE-24']),
    // S2 – bekannte, nicht unterstützte Konstellation (konservative Produktgrenze, kein Sportverbot)
    AGE_UNSUPPORTED: r(2, 'OUT_OF_SCOPE', 'scope', ['M12.SAFE-06']),
    PREGNANCY_SCOPE: r(2, 'OUT_OF_SCOPE', 'scope', ['M12.SAFE-09', 'M12.SAFE-05']),
    POSTPARTUM_SCOPE: r(2, 'OUT_OF_SCOPE', 'scope', ['M12.SAFE-10', 'M12.SAFE-11']),
    BARIATRIC_SCOPE: r(2, 'OUT_OF_SCOPE', 'scope', ['M12.SAFE-13', 'M12.SAFE-15']),
    CLINICAL_SCOPE: r(2, 'OUT_OF_SCOPE', 'scope', ['M12.SAFE-16', 'M12.SAFE-17', 'M12.SAFE-30']),
    FALL_RISK_SCOPE: r(2, 'OUT_OF_SCOPE', 'scope', ['M12.SAFE-08', 'M12.SAFE-41']),
    MEDICAL_EXCLUSION_SCOPE: r(2, 'OUT_OF_SCOPE', 'scope', ['M12.SAFE-20']),
    COMPENSATORY_CONCERN: r(2, 'OUT_OF_SCOPE', 'scope', ['M12.SAFE-18', 'M12.SAFE-19']),
    // S1 – fehlende, unklare, widersprüchliche oder veraltete Angaben
    SAFETY_MISSING: r(1, 'NEEDS_CLARIFICATION', 'clarification', ['M12.SAFE-04']),
    SAFETY_DECLINED: r(1, 'NEEDS_CLARIFICATION', 'clarification', ['M12.SAFE-04']),
    SAFETY_UNCONFIRMED: r(1, 'NEEDS_CLARIFICATION', 'clarification', ['M12.SAFE-04', 'M12.SAFE-26']),
    SAFETY_CONFLICT: r(1, 'NEEDS_CLARIFICATION', 'clarification', ['M12.SAFE-14', 'M12.SAFE-25', 'M12.SAFE-26']),
    SAFETY_CHANGED: r(1, 'NEEDS_CLARIFICATION', 'clarification', ['M12.SAFE-24']),
    CHECK_WARNING_UNCLEAR: r(1, 'NEEDS_CLARIFICATION', 'clarification', ['M12.SAFE-04', 'M12.SAFE-01']),
    CHECK_MISSING: r(1, 'NEEDS_CLARIFICATION', 'clarification', ['M12.SAFE-23']),
    CHECK_NOT_CONFIRMED: r(1, 'NEEDS_CLARIFICATION', 'clarification', ['M12.SAFE-23', 'M12.SAFE-04']),
    CHECK_STALE: r(1, 'NEEDS_CLARIFICATION', 'clarification', ['M12.SAFE-23', 'M12.SAFE-24']),
    CHECK_PURPOSE_MISMATCH: r(1, 'NEEDS_CLARIFICATION', 'integrity', ['M12.SAFE-23']),
    CHECK_SESSION_MISMATCH: r(1, 'NEEDS_CLARIFICATION', 'integrity', ['M12.SAFE-23']),
    CHECK_PROFILE_MISMATCH: r(1, 'NEEDS_CLARIFICATION', 'integrity', ['M12.SAFE-24']),
    REVISION_STALE: r(1, 'NEEDS_CLARIFICATION', 'integrity', ['M12.SAFE-24', 'M12.SAFE-25']),
    REVISION_CONFLICT: r(1, 'NEEDS_CLARIFICATION', 'integrity', ['M12.SAFE-24', 'M12.SAFE-25']),
    POLICY_VERSION_STALE: r(1, 'NEEDS_CLARIFICATION', 'integrity', ['M12.SAFE-32', 'M12.SAFE-24']),
    EXCLUSION_UNRESOLVED: r(1, 'NEEDS_CLARIFICATION', 'clarification', ['M12.SAFE-20', 'M12.SAFE-14']),
    PAIN_EXCLUSION_REVIEW: r(1, 'NEEDS_CLARIFICATION', 'clarification', ['M12.SAFE-20', 'M12.SAFE-03']),
    EXERCISE_ID_NOT_AUTHORITATIVE: r(1, 'NEEDS_CLARIFICATION', 'integrity', ['M12.SAFE-20']),
    SUBSTITUTION_NOT_ALLOWED: r(1, 'NEEDS_CLARIFICATION', 'integrity', ['M12.SAFE-20', 'M12.SAFE-03']),
    LEGACY_REVIEW_REQUIRED: r(1, 'NEEDS_CLARIFICATION', 'legacy', ['M12.SAFE-26', 'M12.SAFE-14']),
    SCHEMA_INVALID: r(1, 'NEEDS_CLARIFICATION', 'integrity', ['M12.SAFE-04', 'M12.SAFE-29']),
    PROTOCOL_VERSION_UNSUPPORTED: r(1, 'NEEDS_CLARIFICATION', 'integrity', ['M12.SAFE-29']),
    ACTION_UNKNOWN: r(1, 'NEEDS_CLARIFICATION', 'integrity', ['M12.SAFE-22', 'M12.SAFE-23']),
    SYNTHETIC_ID_OUTSIDE_TEST: r(1, 'NEEDS_CLARIFICATION', 'integrity', []),
    PRODUCTION_ID_IN_SYNTHETIC_CONTEXT: r(1, 'NEEDS_CLARIFICATION', 'integrity', []),
    CLOCK_INVALID: r(1, 'NEEDS_CLARIFICATION', 'integrity', []),
    // P0.1a.1 – Härtung (technische Integritätsgründe, keine medizinischen Grenzwerte)
    TIMESTAMP_IN_FUTURE: r(1, 'NEEDS_CLARIFICATION', 'integrity', ['M12.SAFE-24', 'M12.SAFE-26']),
    TIMESTAMP_ORDER_INVALID: r(1, 'NEEDS_CLARIFICATION', 'integrity', ['M12.SAFE-24', 'M12.SAFE-26']),
    CHECK_ACTION_MISMATCH: r(1, 'NEEDS_CLARIFICATION', 'integrity', ['M12.SAFE-23']),
    CATALOG_VERSION_MISMATCH: r(1, 'NEEDS_CLARIFICATION', 'integrity', ['M12.SAFE-32', 'M12.SAFE-24']),
    PLAN_REVISION_MISSING: r(1, 'NEEDS_CLARIFICATION', 'integrity', ['M12.SAFE-24', 'M12.SAFE-25']),
    HISTORY_CORRECTION_UNVERIFIED: r(1, 'NEEDS_CLARIFICATION', 'clarification', ['M12.SAFE-26', 'M12.SAFE-14']),
    EXCLUSION_WITHDRAWAL_UNVERIFIED: r(1, 'NEEDS_CLARIFICATION', 'clarification', ['M12.SAFE-20', 'M12.SAFE-26']),
    LATCH_RESOLUTION_UNVERIFIED: r(1, 'NEEDS_CLARIFICATION', 'clarification', ['M12.SAFE-33', 'M12.SAFE-24']),
    EXERCISE_IDENTITY_UNVERIFIED: r(1, 'NEEDS_CLARIFICATION', 'integrity', ['M12.SAFE-20']),
    ADAPTATION_TYPE_INVALID: r(1, 'NEEDS_CLARIFICATION', 'integrity', ['M12.SAFE-23', 'M12.SAFE-32']),
    CORE_INTERNAL_ERROR: r(1, 'NEEDS_CLARIFICATION', 'integrity', []),
    // P0.1b.1 – Vertragskorrekturen INT-02/INT-06 (technische Integritätsgründe, keine medizinischen Grenzwerte)
    CHECK_PREDATES_SAFETY_CHANGE: r(1, 'NEEDS_CLARIFICATION', 'integrity', ['M12.SAFE-23', 'M12.SAFE-24']),
    IDENTITY_CONFLICT: r(1, 'NEEDS_CLARIFICATION', 'integrity', ['M12.SAFE-24', 'M12.SAFE-26']),
    // S0 – Freigabe-, Feature- und Autoritätsgründe (kein medizinischer Schweregrad)
    FEATURE_NOT_RELEASED: r(0, 'STANDARD_SCOPE', 'feature', ['M12.SAFE-32', 'M12.SAFE-34']),
    FEATURE_UNKNOWN: r(0, 'STANDARD_SCOPE', 'feature', ['M12.SAFE-32']),
    POLICY_NOT_APPROVED: r(0, 'STANDARD_SCOPE', 'feature', ['M12.SAFE-32']),
    POLICY_UNTRUSTED: r(0, 'STANDARD_SCOPE', 'authority', ['M12.SAFE-22', 'M12.SAFE-32']),
    CATALOG_NOT_RELEASED: r(0, 'STANDARD_SCOPE', 'feature', ['M12.SAFE-32']),
    SERVER_AUTHORITY_MISSING: r(0, 'STANDARD_SCOPE', 'authority', ['M12.SAFE-22', 'M12.SAFE-25']),
    REVISION_CONTEXT_MISSING: r(0, 'STANDARD_SCOPE', 'authority', ['M12.SAFE-24', 'M12.SAFE-25']),
    ADAPTATION_TYPE_NOT_AUTHORITATIVE: r(0, 'STANDARD_SCOPE', 'authority', ['M12.SAFE-22', 'M12.SAFE-23']),
    SYNTHETIC_CONTEXT_INCOMPLETE: r(0, 'STANDARD_SCOPE', 'authority', ['M12.SAFE-22']),
    // P0.1b.1 – INT-01/INT-05: fehlende Bindung bzw. fehlender Nachweis der Autorität (kein Medizinstatus)
    CONTEXT_BINDING_MISMATCH: r(0, 'STANDARD_SCOPE', 'authority', ['M12.SAFE-22', 'M12.SAFE-24']),
    ANSWER_REVISION_UNVERIFIED: r(0, 'STANDARD_SCOPE', 'authority', ['M12.SAFE-24', 'M12.SAFE-25']),
  };

  /** @type {Readonly<Record<string, ReasonInfo>>} */
  const REASONS = Object.freeze(Object.fromEntries(Object.entries(RAW).map(([code, info]) => [code,
    Object.freeze({ ...info, messageKey: `safety.reason.${code.toLowerCase()}` })])));

  /** Reihenfolge der Codes im Register (stabiler deterministischer Tie-Breaker). */
  const REASON_ORDER = Object.freeze(Object.keys(RAW));

  /**
   * Feature-Detailcodes. Kanonisch ist FEATURE_NOT_RELEASED; HIIT_NOT_RELEASED ist nur Detail (Audit A38).
   * Alt-Alias HIIT_NOT_AVAILABLE (M11) wird auf dasselbe Detail abgebildet – kein zweiter Zustand.
   */
  const FEATURE_DETAIL_CODES = Object.freeze({ HIIT_NOT_RELEASED: 'HIIT_NOT_RELEASED' });
  const REASON_ALIASES = Object.freeze({ HIIT_NOT_AVAILABLE: { code: 'FEATURE_NOT_RELEASED', detail: 'HIIT_NOT_RELEASED' } });

  /** Ist der Code ein registrierter Reason-Code? (nur eigene Eigenschaften, kein Prototyp-Zugriff) */
  /** @param {unknown} code @returns {code is string} */
  const isReasonCode = (code) => typeof code === 'string' && Object.prototype.hasOwnProperty.call(REASONS, code);

  /**
   * Codes deterministisch ordnen: höchster Schweregrad zuerst, dann Registerreihenfolge. Doppelte entfernt.
   * @param {Iterable<string>} codes
   * @returns {string[]}
   */
  function sortReasonCodes(codes) {
    const uniq = [...new Set([...codes].filter(isReasonCode))];
    return uniq.sort((a, b) => (REASONS[b].severity - REASONS[a].severity) || (ROUTE_RANK[REASONS[a].route] - ROUTE_RANK[REASONS[b].route])
      || (REASON_ORDER.indexOf(a) - REASON_ORDER.indexOf(b)));
  }

  /**
   * Dringlichste Route aus einer Menge von Gründen. Ohne Gründe: STANDARD_SCOPE.
   * Gründe kumulieren; die dringlichste Route entscheidet (Master-Spec §2 Nr. 2).
   * @param {Iterable<string>} codes
   * @returns {Route}
   */
  function routeFor(codes) {
    /** @type {Route} */
    let best = 'STANDARD_SCOPE';
    for (const c of codes) {
      if (!isReasonCode(c)) continue;
      const route = REASONS[c].route;
      if (ROUTE_RANK[route] < ROUTE_RANK[best]) best = route;
    }
    return best;
  }

  /** Alle Quell-Regel-IDs der Gründe, sortiert und eindeutig. @param {Iterable<string>} codes */
  function sourceRuleIdsFor(codes) {
    const out = new Set();
    for (const c of codes) if (isReasonCode(c)) for (const id of REASONS[c].sourceRuleIds) out.add(id);
    return [...out].sort();
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Notfall-Schnittstelle (nur Vertrag; die statische Offline-Oberfläche folgt in P0.1c)
  // ---------------------------------------------------------------------------------------------------------------

  /**
   * @typedef {Object} EmergencyRouteContract
   * @property {'immediate'|'urgent'|'stop'|'clarify'} urgency
   * @property {string} localizationKey     Schlüssel für einen statischen, fachlich geprüften Text (noch nicht vorhanden)
   * @property {false} requiresAuth          erreichbar ohne Anmeldung
   * @property {false} requiresNetwork       erreichbar ohne Netz
   * @property {false} requiresAi            erreichbar ohne KI
   * @property {false} requiresCompleteForm  sichtbar, ohne dass alle Fragen beantwortet sind
   * @property {'pending_clinical_review'} textStatus
   */

  /** @type {(urgency: EmergencyRouteContract['urgency'], key: string) => EmergencyRouteContract} */
  const em = (urgency, key) => Object.freeze({ urgency, localizationKey: key, requiresAuth: false, requiresNetwork: false,
    requiresAi: false, requiresCompleteForm: false, textStatus: 'pending_clinical_review' });

  /** Technischer Vertrag je Route, die eine sofortige Hilfe-/Stop-Anzeige braucht. Keine Texte, keine Telefonnummern. */
  const EMERGENCY_INTERFACE = Object.freeze({
    EMERGENCY_NOW: em('immediate', 'safety.emergency.emergency_now'),
    URGENT_MEDICAL: em('urgent', 'safety.emergency.urgent_medical'),
    STOP_AND_REVIEW: em('stop', 'safety.emergency.stop_and_review'),
    // Für NEEDS_CLARIFICATION nur dann, wenn eine aktuelle Warnfrage unklar beantwortet wurde (Hilfe anbieten).
    WARNING_UNCLEAR: em('clarify', 'safety.emergency.warning_unclear'),
  });

  /** Länder, für die eine eigene (noch zu prüfende) Textvariante vorgesehen ist. Sonst generischer Hinweis. */
  const EMERGENCY_COUNTRY_VARIANTS = Object.freeze(['DE']);

  /**
   * Notfall-/Hilfehinweis für eine Entscheidung beschreiben (ohne Text). Unbekanntes Land → generische Variante,
   * nie eine geratene lokale Nummer. Keine Aussage, dass Hilfe kontaktiert wurde.
   * @param {{route: Route, reasonCodes: string[]}} decision
   * @param {{countryCode?: string|null}} [opts]
   */
  function emergencyNoticeFor(decision, opts = {}) {
    const codes = Array.isArray(decision && decision.reasonCodes) ? decision.reasonCodes : [];
    const route = decision && decision.route;
    /** @type {EmergencyRouteContract|null} */
    let contract = null;
    let key = '';
    if (route === 'EMERGENCY_NOW' || route === 'URGENT_MEDICAL' || route === 'STOP_AND_REVIEW') { contract = EMERGENCY_INTERFACE[route]; key = route; }
    else if (codes.includes('CHECK_WARNING_UNCLEAR')) { contract = EMERGENCY_INTERFACE.WARNING_UNCLEAR; key = 'WARNING_UNCLEAR'; }
    if (!contract) return null;
    const cc = opts && typeof opts.countryCode === 'string' ? opts.countryCode.toUpperCase() : null;
    const variant = cc && EMERGENCY_COUNTRY_VARIANTS.includes(cc) ? cc : 'generic';
    const reasonCode = codes.find((c) => isReasonCode(c) && REASONS[c].severity >= 3) || codes.find((c) => c === 'CHECK_WARNING_UNCLEAR') || null;
    return Object.freeze({ route: /** @type {Route} */ (route), contractKey: key, reasonCode, ...contract, countryVariant: variant,
      claimsHelpContacted: false });
  }

  /**
   * Regel-IDs sind nur mit Modul-Namensraum eindeutig (Audit A01): M07.PROG-05 ≠ M11.PROG-05.
   * Unqualifizierte IDs wie „PROG-05“ werden abgelehnt.
   * @param {unknown} id
   */
  const isCanonicalRuleId = (id) => typeof id === 'string' && /^M(0[1-9]|1[0-2])\.[A-Z0-9]+(?:-[A-Z0-9]+)+$/.test(id);

  return Object.freeze({ ROUTES, ROUTE_SEVERITY, ROUTE_RANK, REASONS, REASON_ORDER, FEATURE_DETAIL_CODES, REASON_ALIASES, isReasonCode, sortReasonCodes, routeFor, sourceRuleIdsFor, EMERGENCY_INTERFACE, EMERGENCY_COUNTRY_VARIANTS, emergencyNoticeFor, isCanonicalRuleId });
})();

// ---- js/core/policy.js ----
const __azm_policy = (() => {
  const { CHECK_PURPOSES, TRUST_LEVELS, ACTIONS, ADAPTATION_TYPES, REVIEW_EVIDENCE_KINDS, ANSWER_REVISION_KEYS, LIMITS, isId, isIsoUtc, isSyntheticId, isPlainObject, hasOwn, validateRevisionVector } = __azm_contracts;
  // AZM Safety Core – versionierte Policy Registry, Featureflags und Vertrauenskontext (Phase P0.1a/P0.1a.1, Entwurf).
  //
  // WICHTIG: Diese Registry ist in P0.1a NICHT produktiv angebunden. Die bestehenden Altpfade (generate-plan,
  // fitPlan, store.prefill, coach, Restore/Import …) werden durch ihre bloße Existenz NICHT gesichert; das geschieht
  // erst mit der Integration in P0.1b/P0.1c und der serverseitigen Autorität in P0.2.
  //
  // Grundsätze:
  //  * Alle automatischen Funktionen sind standardmäßig aus. Die mitgelieferte Policy hat Status 'draft'.
  //  * Eine Policy wirkt nur, wenn sie aus dieser Registry stammt (Markierung über ein modulinternes Symbol).
  //    Ein JSON-Objekt aus einem Request („policyApproved: true“, „status: approved“) ist nie eine Freigabe.
  //  * Testfreigaben gibt es nur als synthetische Policy zusammen mit einem injizierten synthetischen Vertrauenskontext.
  //  * is_admin ist kein Safety-Bypass; das Feld wird mitgeführt und bewusst nicht ausgewertet.
  //  * HIIT/SIT ist in P0.1a hart gesperrt – auch eine (synthetische) Freigabe schaltet es nicht frei.


  /** Einordnung jeder Policy-Regel (Master-Spec §0). */
  const POLICY_CATEGORIES = Object.freeze({
    T: 'technische Invariante',
    S: 'konservative Safety-Produktgrenze (keine medizinische Kontraindikation)',
    E: 'wissenschaftliches Evidenzprinzip',
    H: 'konfigurierbare Produktheuristik (nicht validiert)',
    K: 'allgemeine Leitlinienorientierung',
  });

  /**
   * Automatische Funktionen. Alle standardmäßig deaktiviert.
   * @type {Readonly<Record<string, {sourceRuleIds: readonly string[], hardLocked: boolean, detail: string|null}>>}
   */
  const FEATURES = Object.freeze({
    auto_training_plan: Object.freeze({ sourceRuleIds: Object.freeze(['M12.SAFE-22', 'M12.SAFE-32']), hardLocked: false, detail: null }),
    auto_load_progression: Object.freeze({ sourceRuleIds: Object.freeze(['M12.SAFE-23', 'M12.SAFE-32']), hardLocked: false, detail: null }),
    auto_substitution: Object.freeze({ sourceRuleIds: Object.freeze(['M12.SAFE-20', 'M12.SAFE-32']), hardLocked: false, detail: null }),
    auto_deload: Object.freeze({ sourceRuleIds: Object.freeze(['M12.SAFE-23', 'M12.SAFE-32']), hardLocked: false, detail: null }),
    auto_readiness_adjustment: Object.freeze({ sourceRuleIds: Object.freeze(['M12.SAFE-23', 'M12.SAFE-42']), hardLocked: false, detail: null }),
    e1rm_load_suggestions: Object.freeze({ sourceRuleIds: Object.freeze(['M12.SAFE-32', 'M12.SAFE-41']), hardLocked: false, detail: null }),
    auto_cardio_progression: Object.freeze({ sourceRuleIds: Object.freeze(['M12.SAFE-23', 'M12.SAFE-32']), hardLocked: false, detail: null }),
    hiit_intervals: Object.freeze({ sourceRuleIds: Object.freeze(['M12.SAFE-34']), hardLocked: true, detail: 'HIIT_NOT_RELEASED' }),
    auto_reentry_planning: Object.freeze({ sourceRuleIds: Object.freeze(['M12.SAFE-33']), hardLocked: false, detail: null }),
    plan_restore_apply: Object.freeze({ sourceRuleIds: Object.freeze(['M12.SAFE-23', 'M12.SAFE-26']), hardLocked: false, detail: null }),
    plan_import_apply: Object.freeze({ sourceRuleIds: Object.freeze(['M12.SAFE-23', 'M12.SAFE-27']), hardLocked: false, detail: null }),
    recommendation_export: Object.freeze({ sourceRuleIds: Object.freeze(['M12.SAFE-23']), hardLocked: false, detail: null }),
  });
  const FEATURE_IDS = Object.freeze(Object.keys(FEATURES));

  /**
   * Mindest-Featureflags je Aktion. session_start braucht kein Feature, aber das allgemeine Policy-Gate (HC-02).
   * „adapt“ hat KEIN pauschales Feature mehr: der Feature-Satz folgt aus dem autoritativ bestimmten Anpassungstyp
   * (ADAPTATION_FEATURES, HC-09). Eine Tagesform-Freigabe ist nie eine Progressions-, e1RM- oder Cardio-Freigabe.
   */
  const ACTION_FEATURES = Object.freeze({
    generate: Object.freeze(['auto_training_plan']),
    repair: Object.freeze(['auto_training_plan']),
    apply: Object.freeze(['auto_training_plan']),
    session_start: Object.freeze([]),
    adapt: Object.freeze([]),
    substitute: Object.freeze(['auto_substitution']),
    deload: Object.freeze(['auto_deload']),
    return: Object.freeze(['auto_reentry_planning']),
    restore: Object.freeze(['plan_restore_apply']),
    import: Object.freeze(['plan_import_apply']),
    export_recommendation: Object.freeze(['recommendation_export']),
  });

  /** Anpassungstyp → zwingend erforderliche Features (HC-09). Jeder Typ hat genau sein eigenes Feature. */
  const ADAPTATION_FEATURES = Object.freeze({
    readiness_adjustment: Object.freeze(['auto_readiness_adjustment']),
    load_progression: Object.freeze(['auto_load_progression']),
    e1rm_load_suggestion: Object.freeze(['e1rm_load_suggestions']),
    cardio_progression: Object.freeze(['auto_cardio_progression']),
    hiit_intervals: Object.freeze(['hiit_intervals']),
  });

  /**
   * Verbindliche Bindungsmatrix aller elf automatischen Aktionen (HC-05, D5/D6). Technische Bindungsregeln (T), keine
   * fachlichen Grenzwerte.
   *  purpose          – erforderlicher Check-Zweck (abgeleitet aus der Aktion, nie aus Request-Daten)
   *  session          – 'required' | 'optional' (wenn eine Seite gebunden ist, muss die andere exakt passen) | 'forbidden'
   *  plan             – 'required': aktueller Revisionskontext muss eine Planrevision haben; 'optional': darf null sein
   *  baseRevision     – Basis-Revisionsvektor des Vorschlags/Plans erforderlich
   *  catalog          – 'approved_bound': geprüfter Katalog + gleiche Katalogversion in Policy, aktuellem und Basisvektor
   *  currentRevisions – aktueller autoritativer Revisionskontext erforderlich (immer)
   *  adaptationType   – Anpassungstyp erforderlich (nur adapt)
   */
  const ACTION_MATRIX = deepFreeze({
    generate: { purpose: 'generate', session: 'forbidden', plan: 'optional', baseRevision: false, catalog: 'approved_bound', currentRevisions: 'required', adaptationType: false },
    repair: { purpose: 'generate', session: 'forbidden', plan: 'optional', baseRevision: true, catalog: 'approved_bound', currentRevisions: 'required', adaptationType: false },
    apply: { purpose: 'apply', session: 'forbidden', plan: 'optional', baseRevision: true, catalog: 'approved_bound', currentRevisions: 'required', adaptationType: false },
    session_start: { purpose: 'session_start', session: 'required', plan: 'required', baseRevision: false, catalog: 'approved_bound', currentRevisions: 'required', adaptationType: false },
    adapt: { purpose: 'adapt', session: 'required', plan: 'required', baseRevision: true, catalog: 'approved_bound', currentRevisions: 'required', adaptationType: true },
    substitute: { purpose: 'adapt', session: 'optional', plan: 'required', baseRevision: true, catalog: 'approved_bound', currentRevisions: 'required', adaptationType: false },
    deload: { purpose: 'adapt', session: 'optional', plan: 'required', baseRevision: true, catalog: 'approved_bound', currentRevisions: 'required', adaptationType: false },
    return: { purpose: 'return', session: 'forbidden', plan: 'required', baseRevision: true, catalog: 'approved_bound', currentRevisions: 'required', adaptationType: false },
    restore: { purpose: 'apply', session: 'forbidden', plan: 'optional', baseRevision: true, catalog: 'approved_bound', currentRevisions: 'required', adaptationType: false },
    import: { purpose: 'apply', session: 'forbidden', plan: 'optional', baseRevision: true, catalog: 'approved_bound', currentRevisions: 'required', adaptationType: false },
    export_recommendation: { purpose: 'export_recommendation', session: 'forbidden', plan: 'required', baseRevision: true, catalog: 'approved_bound', currentRevisions: 'required', adaptationType: false },
  });

  /** In P0.1a existiert keine serverseitig persistierte Autorität (folgt mit P0.2). */
  const SERVER_AUTHORITY_AVAILABLE = false;

  /**
   * Modulinterne Identitätsregister (HC-10). Statt einer kopierbaren Symbol-Markierung zählt nur die Objektidentität:
   * Ein Objekt-Spread, JSON-Kopie oder Proxy ist NICHT registriert und gilt als unvertrauenswürdig.
   * Hinweis: Das ist eine Integritätsgrenze gegen versehentliche oder Request-basierte Manipulation, KEINE
   * Sicherheitsgrenze gegen anderen JavaScript-Code im selben Prozess (der könnte diese Fabriken selbst aufrufen).
   * @type {WeakMap<object, 'registry'|'synthetic'>}
   */
  const POLICY_REGISTRY = new WeakMap();
  /** @type {WeakSet<object>} */
  const CONTEXT_REGISTRY = new WeakSet();

  /** @param {any} o */
  function deepFreeze(o) {
    if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
    return o;
  }

  /**
   * Policy-Regeln mit Einordnung. Werte sind keine fachlich freigegebenen Grenzwerte.
   * Nur die in Modul 12/Master-Spec ausdrücklich genannten Produktgrenzen; keine neuen Puls-, Blutdruck- oder Altersgrenzen.
   */
  const RULES = [
    { id: 'scope.minor', category: 'S', sourceRuleIds: ['M12.SAFE-06'], status: 'draft' },
    { id: 'scope.pregnancy', category: 'S', sourceRuleIds: ['M12.SAFE-09', 'M12.SAFE-05'], status: 'draft' },
    { id: 'scope.postpartum_12_months', category: 'S', sourceRuleIds: ['M12.SAFE-10', 'M12.SAFE-11'], status: 'draft' },
    { id: 'scope.bariatric_ever', category: 'S', sourceRuleIds: ['M12.SAFE-13', 'M12.SAFE-15'], status: 'draft' },
    { id: 'scope.clinical_condition_or_medication', category: 'S', sourceRuleIds: ['M12.SAFE-16', 'M12.SAFE-17'], status: 'draft' },
    { id: 'scope.eating_disorder_or_compensation', category: 'S', sourceRuleIds: ['M12.SAFE-18', 'M12.SAFE-19'], status: 'draft' },
    { id: 'scope.age_65_plus_not_excluded', category: 'S', sourceRuleIds: ['M12.SAFE-07'], status: 'draft' },
    { id: 'scope.breastfeeding_not_excluded', category: 'S', sourceRuleIds: ['M12.SAFE-12'], status: 'draft' },
    { id: 'scope.disability_not_excluded', category: 'S', sourceRuleIds: ['M12.SAFE-21'], status: 'draft' },
    { id: 'invariant.missing_is_never_no', category: 'T', sourceRuleIds: ['M12.SAFE-04'], status: 'draft' },
    { id: 'invariant.no_sex_inference', category: 'T', sourceRuleIds: ['M12.SAFE-05'], status: 'draft' },
    { id: 'invariant.emergency_first', category: 'T', sourceRuleIds: ['M12.SAFE-01', 'M12.SAFE-28'], status: 'draft' },
    { id: 'invariant.no_client_authority', category: 'T', sourceRuleIds: ['M12.SAFE-22', 'M12.SAFE-29'], status: 'draft' },
    { id: 'invariant.revision_binding', category: 'T', sourceRuleIds: ['M12.SAFE-24', 'M12.SAFE-25'], status: 'draft' },
    { id: 'invariant.history_does_not_expire', category: 'T', sourceRuleIds: ['M12.SAFE-26'], status: 'draft' },
    { id: 'principle.s0_is_not_clearance', category: 'E', sourceRuleIds: ['M12.SAFE-31'], status: 'draft' },
    { id: 'heuristic.session_start_check_window', category: 'H', sourceRuleIds: ['M12.SAFE-23'], status: 'draft' },
    { id: 'guideline.emergency_numbers_de', category: 'K', sourceRuleIds: ['M12.SAFE-01'], status: 'draft' },
  ];

  /**
   * Höchstalter eines Safety-Checks je Zweck in Sekunden.
   * Nur session_start hat einen Vorschlag aus der Spezifikation (12 h, M12 §4.2/M09, H, nicht validiert).
   * Für alle anderen Zwecke ist kein Wert festgelegt (null): Der Kern erfindet keinen.
   */
  const DRAFT_CHECK_MAX_AGE = { generate: null, apply: null, session_start: 43200, adapt: null, return: null, export_recommendation: null };

  /** Die mitgelieferte Entwurfs-Policy. Alle Features aus, Katalog ungeprüft. */
  const DRAFT_POLICY = register(deepFreeze({
    policyVersion: 'azm-policy-draft-0.1.0',
    status: 'draft',
    synthetic: false,
    catalogVersion: 'legacy-95-unreviewed',
    catalogStatus: 'unreviewed',
    review: { reviewedBy: null, reviewedAt: null, evidenceRef: null },
    features: Object.fromEntries(FEATURE_IDS.map((f) => [f, { enabled: false, status: 'draft' }])),
    parameters: { checkMaxAgeSec: { ...DRAFT_CHECK_MAX_AGE, category: 'H', status: 'draft' } },
    rules: RULES,
  }), 'registry');

  /** @template {object} T @param {T} o @param {'registry'|'synthetic'} origin @returns {T} */
  function register(o, origin) { POLICY_REGISTRY.set(o, origin); return o; }


  /** Herkunft einer Policy: 'registry' (Entwurf), 'synthetic' (nur Tests) oder 'untrusted' (z. B. aus einem Request). @param {unknown} policy */
  function policyOrigin(policy) {
    if (!policy || typeof policy !== 'object') return 'untrusted';
    return POLICY_REGISTRY.get(policy) ?? 'untrusted';
  }

  /** Strukturprüfung einer Policy (ohne Vertrauensentscheidung). @param {unknown} policy */
  function validateSafetyPolicy(policy) {
    /** @type {{path: string, code: string}[]} */
    const errors = [];
    if (!isPlainObject(policy)) return { ok: false, errors: [{ path: 'policy', code: 'type' }] };
    const p = /** @type {any} */ (policy);
    if (!isId(p.policyVersion)) errors.push({ path: 'policy.policyVersion', code: 'id' });
    if (!['draft', 'approved', 'retired'].includes(p.status)) errors.push({ path: 'policy.status', code: 'enum' });
    if (typeof p.synthetic !== 'boolean') errors.push({ path: 'policy.synthetic', code: 'type' });
    if (!isPlainObject(p.features)) errors.push({ path: 'policy.features', code: 'type' });
    else for (const f of FEATURE_IDS) {
      const fs = hasOwn(p.features, f) ? p.features[f] : undefined;
      if (!isPlainObject(fs) || typeof fs.enabled !== 'boolean' || !['draft', 'approved'].includes(fs.status)) errors.push({ path: `policy.features.${f}`, code: 'type' });
    }
    const ma = p.parameters && p.parameters.checkMaxAgeSec;
    if (!isPlainObject(ma)) errors.push({ path: 'policy.parameters.checkMaxAgeSec', code: 'type' });
    else for (const k of CHECK_PURPOSES) {
      const v = hasOwn(ma, k) ? ma[k] : undefined;
      if (!(v === null || (Number.isSafeInteger(v) && v > 0))) errors.push({ path: `policy.parameters.checkMaxAgeSec.${k}`, code: 'type' });
      if (p.status === 'approved' && v === null) errors.push({ path: `policy.parameters.checkMaxAgeSec.${k}`, code: 'missing' });
    }
    if (!isId(p.catalogVersion)) errors.push({ path: 'policy.catalogVersion', code: 'id' });
    if (!['approved', 'unreviewed'].includes(p.catalogStatus)) errors.push({ path: 'policy.catalogStatus', code: 'enum' });
    if (p.status === 'approved') {
      const r = isPlainObject(p.review) ? p.review : {};
      if (!isId(r.evidenceRef)) errors.push({ path: 'policy.review.evidenceRef', code: 'missing' });
      if (!isId(r.reviewedBy)) errors.push({ path: 'policy.review.reviewedBy', code: 'missing' });
      if (!isIsoUtc(r.reviewedAt)) errors.push({ path: 'policy.review.reviewedAt', code: 'missing' });
    }
    return { ok: errors.length === 0, errors };
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Vertrauenskontext
  // ---------------------------------------------------------------------------------------------------------------

  /**
   * @typedef {Object} ReviewEvidence   injizierter, nachvollziehbarer Prüf-/Korrekturnachweis (HC-07)
   * @property {'history_correction'|'exclusion_withdrawal'|'latch_resolution'} kind
   * @property {string} targetId     eventId (Historie), Ausschluss-ID oder latchId
   * @property {string} evidenceRef  Verweis auf den Prüfvorgang (bei Stop-Sperren = resolutionRef)
   * @property {string} reviewedAt   ISO-UTC; darf nicht in der Zukunft liegen
   * @property {string|null} profileId       P0.1b.1 (INT-03): Profil, für das der Nachweis gilt (Pflicht für Wirkung)
   * @property {number|null} targetRevision  P0.1b.1 (INT-03): Revision des Ziels (Ausschluss.revision bzw. Historie.profileRevision)
   * @property {string|null} effectiveAt     P0.1b.1 (INT-04): Zeitpunkt der wirksamen Auflösung (Stop-Sperre = resolvedAt)
   */
  /**
   * Resolver für Übungs-/Familien-IDs (HC-08). Reine Funktion, injiziert; liefert eine Prüfstufe aus IDENTITY_STATUSES.
   * @typedef {(ref: {kind: 'exercise'|'family', id: string, catalogVersion: string|null}) => string} ExerciseResolver
   */
  /**
   * @typedef {Object} TrustedContext
   * @property {'unverified_client'|'local_confirmed'|'synthetic_test'|'server_authoritative'} authority
   * @property {boolean} isAdmin                 wird mitgeführt, aber nie als Bypass ausgewertet
   * @property {object|null} currentRevisions    aktueller Revisionsvektor laut Autorität (nur synthetic_test/server)
   * @property {string|null} countryCode
   * @property {string|null} syntheticRunId      Pflicht-Testnachweis für synthetic_test (synthetische Kennung)
   * @property {readonly ReviewEvidence[]} reviewEvidence
   * @property {ExerciseResolver|null} exerciseResolver
   * @property {string|null} adaptationType      von der Autorität bestimmter Anpassungstyp (nicht aus Request-Daten)
   * @property {string|null} subjectProfileId    P0.1b.1 (INT-05): Profil, an das Schnappschuss/Revisionen gebunden sind
   * @property {string|null} boundAction         P0.1b.1 (INT-05): Aktion, für die der Kontext erzeugt wurde (aus dem Handler-Pfad)
   * @property {Readonly<Record<string, number>>|null} answerRevisions  P0.1b.1 (INT-01): autoritative Antwortrevisionen
   */

  /** Felder, die einen Vertrauenskontext an Profil, Aktion und Antwortstände binden (P0.1b.1). */
  const CONTEXT_BINDING_FIELDS = Object.freeze(['subjectProfileId', 'boundAction', 'answerRevisions']);

  /**
   * Vertrauenskontext erzeugen. Nur Code der Anwendung (Server-Adapter, Tests) ruft dies auf – nie aus Request-Daten.
   * Ein per JSON oder Objekt-Spread kopiertes Objekt ist nicht registriert und gilt als 'unverified_client' (HC-10).
   * @param {{authority: TrustedContext['authority'], isAdmin?: boolean, currentRevisions?: object|null, countryCode?: string|null,
   *   syntheticRunId?: string|null, reviewEvidence?: object[], exerciseResolver?: ExerciseResolver|null, adaptationType?: string|null,
   *   subjectProfileId?: string|null, boundAction?: string|null, answerRevisions?: Record<string, number>|null}} opts
   * @returns {Readonly<TrustedContext>}
   */
  function createTrustedContext(opts) {
    if (!opts || !TRUST_LEVELS.includes(opts.authority)) throw new Error('Unbekannte Vertrauensstufe.');
    const cr = opts.currentRevisions ?? null;
    if (cr !== null && !validateRevisionVector(cr, 'currentRevisions').ok) throw new Error('Ungültiger Revisionsvektor im Vertrauenskontext.');
    const run = opts.syntheticRunId ?? null;
    if (run !== null && !isSyntheticId(run)) throw new Error('syntheticRunId muss eine synthetische Kennung sein.');
    const ev = opts.reviewEvidence ?? [];
    if (!Array.isArray(ev) || ev.length > LIMITS.reviewEvidence) throw new Error('reviewEvidence muss eine Liste sein.');
    const evidence = ev.map((e) => {
      if (!isPlainObject(e) || !REVIEW_EVIDENCE_KINDS.includes(e.kind) || !isId(e.targetId) || !isId(e.evidenceRef) || !isIsoUtc(e.reviewedAt)) throw new Error('Ungültiger Prüfnachweis.');
      const pid = e.profileId ?? null; const tr = e.targetRevision ?? null; const eff = e.effectiveAt ?? null;
      if (pid !== null && !isId(pid)) throw new Error('Ungültiger Prüfnachweis (profileId).');
      if (tr !== null && !(Number.isSafeInteger(tr) && tr >= 0)) throw new Error('Ungültiger Prüfnachweis (targetRevision).');
      if (eff !== null && !isIsoUtc(eff)) throw new Error('Ungültiger Prüfnachweis (effectiveAt).');
      return Object.freeze({ kind: e.kind, targetId: e.targetId, evidenceRef: e.evidenceRef, reviewedAt: e.reviewedAt, profileId: pid, targetRevision: tr, effectiveAt: eff });
    });
    const subj = opts.subjectProfileId ?? null;
    if (subj !== null && !isId(subj)) throw new Error('subjectProfileId muss eine gültige Kennung sein.');
    const ba = opts.boundAction ?? null;
    if (ba !== null && !ACTIONS.includes(ba)) throw new Error('Unbekannte gebundene Aktion.');
    const arIn = opts.answerRevisions ?? null;
    /** @type {Readonly<Record<string, number>>|null} */
    let answerRevisions = null;
    if (arIn !== null) {
      if (!isPlainObject(arIn)) throw new Error('answerRevisions muss ein Objekt sein.');
      /** @type {Record<string, number>} */
      const ar = {};
      for (const k of Object.keys(arIn)) {
        const v = /** @type {any} */ (arIn)[k];
        if (!ANSWER_REVISION_KEYS.includes(k) || !(Number.isSafeInteger(v) && v >= 0)) throw new Error('Ungültige Antwortrevision im Vertrauenskontext.');
        ar[k] = v;
      }
      answerRevisions = Object.freeze(ar);
    }
    const resolver = opts.exerciseResolver ?? null;
    if (resolver !== null && typeof resolver !== 'function') throw new Error('exerciseResolver muss eine Funktion sein.');
    const at = opts.adaptationType ?? null;
    if (at !== null && !ADAPTATION_TYPES.includes(at)) throw new Error('Unbekannter Anpassungstyp.');
    const ctx = Object.freeze({ authority: opts.authority, isAdmin: opts.isAdmin === true,
      currentRevisions: cr === null ? null : Object.freeze({ ...cr }), countryCode: typeof opts.countryCode === 'string' ? opts.countryCode : null,
      syntheticRunId: run, reviewEvidence: Object.freeze(evidence), exerciseResolver: resolver, adaptationType: at,
      subjectProfileId: subj, boundAction: ba, answerRevisions });
    CONTEXT_REGISTRY.add(ctx);
    return ctx;
  }

  /**
   * Tatsächlich wirksamen Vertrauenskontext bestimmen. Nicht registrierte Objekte → 'unverified_client'.
   * @param {unknown} ctx
   */
  function resolveTrustedContext(ctx) {
    const branded = !!ctx && typeof ctx === 'object' && CONTEXT_REGISTRY.has(/** @type {object} */ (ctx));
    if (!branded) return { authority: /** @type {TrustedContext['authority']} */ ('unverified_client'), branded: false, isAdmin: false, currentRevisions: null, countryCode: null,
      syntheticRunId: null, reviewEvidence: /** @type {readonly ReviewEvidence[]} */ ([]), exerciseResolver: null, adaptationType: null,
      subjectProfileId: /** @type {string|null} */ (null), boundAction: /** @type {string|null} */ (null), answerRevisions: /** @type {Readonly<Record<string, number>>|null} */ (null) };
    const c = /** @type {TrustedContext} */ (ctx);
    return { authority: c.authority, branded: true, isAdmin: c.isAdmin, currentRevisions: c.currentRevisions, countryCode: c.countryCode,
      syntheticRunId: c.syntheticRunId, reviewEvidence: c.reviewEvidence, exerciseResolver: c.exerciseResolver, adaptationType: c.adaptationType,
      subjectProfileId: c.subjectProfileId, boundAction: c.boundAction, answerRevisions: c.answerRevisions };
  }

  /** Darf diese Vertrauensstufe überhaupt automatische Freigaben tragen? In P0.1a nur der synthetische Testkontext. */
  /** @param {string} authority */
  function authorityCanGrant(authority) {
    if (authority === 'synthetic_test') return true;
    if (authority === 'server_authoritative') return SERVER_AUTHORITY_AVAILABLE;
    return false;
  }

  /**
   * Zustand eines Features für einen Kontext. Gibt nie „an“ zurück, wenn Policy, Herkunft, Review oder Autorität fehlen.
   * @param {unknown} policy @param {string} featureId @param {{authority: string}} trust
   * @returns {{enabled: boolean, reasonCodes: string[], detail: string|null}}
   */
  function featureState(policy, featureId, trust) {
    if (typeof featureId !== 'string' || !hasOwn(FEATURES, featureId)) return { enabled: false, reasonCodes: ['FEATURE_UNKNOWN'], detail: null };
    const meta = FEATURES[featureId];
    const origin = policyOrigin(policy);
    /** @type {string[]} */
    const reasons = [];
    if (meta.hardLocked) reasons.push('FEATURE_NOT_RELEASED');
    if (origin === 'untrusted') reasons.push('POLICY_UNTRUSTED');
    if (origin === 'synthetic' && trust.authority !== 'synthetic_test') reasons.push('POLICY_UNTRUSTED');
    if (origin !== 'untrusted') {
      const p = /** @type {any} */ (policy);
      if (p.status !== 'approved' || !validateSafetyPolicy(p).ok) reasons.push('POLICY_NOT_APPROVED');
      if (p.catalogStatus !== 'approved') reasons.push('CATALOG_NOT_RELEASED');
      const fs = p.features[featureId];
      if (!fs || fs.enabled !== true || fs.status !== 'approved') reasons.push('FEATURE_NOT_RELEASED');
    } else reasons.push('FEATURE_NOT_RELEASED');
    if (!authorityCanGrant(trust.authority)) reasons.push('SERVER_AUTHORITY_MISSING');
    return { enabled: reasons.length === 0, reasonCodes: [...new Set(reasons)], detail: meta.detail };
  }

  /** Höchstalter eines Checks laut Policy (null = nicht festgelegt). Unvertrauenswürdige Policy → Entwurfswerte. @param {unknown} policy @param {string} purpose @returns {number|null} */
  function checkMaxAgeSec(policy, purpose) {
    const origin = policyOrigin(policy);
    const src = origin === 'untrusted' ? DRAFT_POLICY : /** @type {any} */ (policy);
    const ma = src.parameters.checkMaxAgeSec;
    return hasOwn(ma, purpose) && Number.isSafeInteger(ma[purpose]) ? ma[purpose] : null;
  }

  /** Policy-/Katalogversion, die tatsächlich gilt (unvertrauenswürdige Policy → Entwurf). @param {unknown} policy @returns {any} */
  function effectivePolicy(policy) {
    return policyOrigin(policy) === 'untrusted' ? DRAFT_POLICY : /** @type {any} */ (policy);
  }

  /**
   * Allgemeines Policy-Gate (HC-02): gilt vor JEDER automatischen Aktionsberechtigung, unabhängig davon, ob die Aktion
   * Features braucht. Prüft Herkunft, Status, Review-Nachweis, Vollständigkeit, Katalogfreigabe, Autorität,
   * synthetischen Testnachweis und Revisionskontext. Ein Draft-Fallback dient nur der konservativen Auswertung und
   * Fehlerdarstellung, nie einer Berechtigung.
   * @param {{policy: unknown, trust: ReturnType<typeof resolveTrustedContext>, action: string, features: readonly string[], nowMs: number|null}} p
   * @returns {{reasonCodes: string[], details: string[], limitations: string[]}}
   */
  function policyGate({ policy, trust, action, features, nowMs }) {
    /** @type {Set<string>} */ const reasons = new Set();
    /** @type {Set<string>} */ const details = new Set();
    /** @type {Set<string>} */ const limitations = new Set();
    const provided = policy !== undefined;
    const origin = provided ? policyOrigin(policy) : 'registry';
    const pol = provided ? policy : DRAFT_POLICY;
    if (!provided) limitations.add('POLICY_NOT_PROVIDED');
    if (origin === 'untrusted') { reasons.add('POLICY_UNTRUSTED'); details.add('POLICY_ORIGIN_UNKNOWN'); }
    if (origin === 'synthetic' && trust.authority !== 'synthetic_test') { reasons.add('POLICY_UNTRUSTED'); details.add('SYNTHETIC_POLICY_OUTSIDE_TEST'); }
    if (origin !== 'untrusted') {
      const p = /** @type {any} */ (pol);
      if (p.status !== 'approved') { reasons.add('POLICY_NOT_APPROVED'); details.add(p.status === 'retired' ? 'POLICY_RETIRED' : 'POLICY_DRAFT'); }
      else if (!validateSafetyPolicy(p).ok) { reasons.add('POLICY_NOT_APPROVED'); details.add('POLICY_INCOMPLETE'); }
      else if (nowMs === null || Date.parse(p.review.reviewedAt) > nowMs) { reasons.add('POLICY_NOT_APPROVED'); details.add('POLICY_REVIEW_NOT_IN_PAST'); }
      if (p.catalogStatus !== 'approved') reasons.add('CATALOG_NOT_RELEASED');
    }
    if (!ACTIONS.includes(action)) reasons.add('ACTION_UNKNOWN');
    if (!authorityCanGrant(trust.authority)) reasons.add('SERVER_AUTHORITY_MISSING');
    if (trust.authority === 'synthetic_test' && !isSyntheticId(trust.syntheticRunId)) reasons.add('SYNTHETIC_CONTEXT_INCOMPLETE');
    if (!trust.currentRevisions || !authorityCanGrant(trust.authority)) reasons.add('REVISION_CONTEXT_MISSING');
    for (const f of features) {
      const st = featureState(origin === 'untrusted' ? policy : pol, f, trust);
      for (const c of st.reasonCodes) reasons.add(c);
      if (!st.enabled && st.detail) details.add(st.detail);
    }
    return { reasonCodes: [...reasons], details: [...details], limitations: [...limitations] };
  }

  return Object.freeze({ POLICY_CATEGORIES, FEATURES, FEATURE_IDS, ACTION_FEATURES, ADAPTATION_FEATURES, ACTION_MATRIX, SERVER_AUTHORITY_AVAILABLE, DRAFT_POLICY, policyOrigin, validateSafetyPolicy, CONTEXT_BINDING_FIELDS, createTrustedContext, resolveTrustedContext, authorityCanGrant, featureState, checkMaxAgeSec, effectivePolicy, policyGate });
})();

// ---- js/core/safety.js ----
const __azm_safety = (() => {
  const { SCHEMA_VERSION, PROTOCOL_VERSION, RULESET_VERSION, ACTIONS, NEUTRAL_CAPABILITIES, TRAINING_TOPICS, CHECK_WARNING_FIELDS, SHARED_TOPICS, EVER_TOPICS, REVIEW_REQUIRED_TOPICS, NUTRITION_ONLY_TOPICS, ANSWER_REVISION_KEYS, IDENTITY_STATUSES, hasOwn, isIsoUtc, isSyntheticId, isValidTimeMs, readCurrentWarnings, validateActionContext, validateSafetyCheck, validateSafetyProfile, validateRevisionVector, compareRevisionVectors, collectIds } = __azm_contracts;
  const { REASONS, ROUTE_SEVERITY, sortReasonCodes, routeFor, sourceRuleIdsFor, emergencyNoticeFor } = __azm_reason_codes;
  const { ACTION_FEATURES, ACTION_MATRIX, ADAPTATION_FEATURES, resolveTrustedContext, authorityCanGrant, checkMaxAgeSec, effectivePolicy, policyGate, policyOrigin } = __azm_policy;
  // AZM Safety Core – deterministische Sicherheitsentscheidung (Phase P0.1a, gehärtet in P0.1a.1; Entwurf, nicht produktiv angebunden).
  //
  // assessSafety({ action, profile, check, trustedContext, policy, now }) → SafetyDecision
  //
  // Priorität (Master-Spec §2/§4, M12 §0/§5.1, Audit A30):
  //   1. aktuell gemeldete schwere Warnzeichen (S4)              – werden VOR jeder Schemaprüfung gelesen
  //   2. dringende Beschwerden / akute Stop-Signale (S3)
  //   3. aktive Stop-Sperren (S3) und bekannte Scope-Ausschlüsse (S2) – bleiben trotz fehlender Felder erhalten
  //   4. fehlende, unklare, widersprüchliche, unbestätigte oder veraltete Angaben, Schema-/Integritätsfehler (S1)
  //   5. allgemeines Policy-Gate, Feature-, Katalog-, Revisions- und Autoritätsfreigaben (S0)
  //   6. STANDARD_SCOPE – nur „innerhalb der technischen Produktgrenzen“, keine ärztliche Freigabe, kein Planfreigabe.
  // Gründe kumulieren; die dringlichste Route entscheidet. Der Client legt weder Route, Schweregrad, Freigabe noch
  // Testmodus fest. is_admin ist kein Bypass. Keine Diagnose, keine Grenzwerte, keine Scores.
  // P0.1a.1: Jede unerwartete Ausnahme führt zu einer gesperrten Entscheidung; eine bekannte Notfallmeldung bleibt
  // dabei immer auswertbar (failClosedDecision).


  /** Thema → Scope-/Stop-Grund bei positiver Angabe. */
  const TOPIC_REASON = Object.freeze({
    pregnancy: 'PREGNANCY_SCOPE',
    birthWithin12Months: 'POSTPARTUM_SCOPE',
    // bariatricSurgeryEver: seit 15.12.2026 kein Ausschluss mehr (Entscheidung Auftraggeber, eigener Ernährungsmodus).
    exerciseRelevantCondition: 'CLINICAL_SCOPE',
    exerciseRelevantMedication: 'CLINICAL_SCOPE',
    medicalRestrictionOrRecovery: 'CLINICAL_SCOPE',
    unexplainedPainOrFunctionalLimit: 'UNEXPLAINED_PAIN_OR_LIMIT',
    unexplainedFallsOrBalanceLimit: 'FALL_RISK_SCOPE',
    eatingDisorderOrCompensatoryExerciseConcern: 'COMPENSATORY_CONCERN',
  });

  /** Aktionen, die an einen bestehenden Plan/Vorschlag gebunden sind und deshalb einen Basis-Revisionsvektor brauchen. */
  const ACTIONS_NEEDING_BASE_REVISION = Object.freeze(ACTIONS.filter((a) => ACTION_MATRIX[/** @type {keyof typeof ACTION_MATRIX} */ (a)].baseRevision));

  /** Warnfeld → Grund bei 'yes'. Alle vier Pflichtwarnfelder werden ausgewertet (HC-01). */
  const WARNING_REASON = Object.freeze({
    emergencySigns: 'EMERGENCY_REPORTED', urgentSigns: 'URGENT_REPORTED', newPainOrAcuteIllness: 'ACUTE_STOP', newRestrictionOrHealthChange: 'SAFETY_CHANGED',
  });

  /**
   * Gemeinsame Auswertung der Warnfelder für lokale Anzeige UND zentrale Entscheidung (keine Widersprüche, HC-01).
   * 'yes' → Grund; 'no' → nichts; 'unknown', 'declined', fehlend oder ungültig → CHECK_WARNING_UNCLEAR.
   * @param {ReturnType<typeof readCurrentWarnings>} w
   */
  function warningReasonCodes(w) {
    /** @type {string[]} */
    const codes = [];
    for (const f of CHECK_WARNING_FIELDS) {
      const v = w[/** @type {keyof typeof w} */ (f)];
      if (v === 'yes') codes.push(WARNING_REASON[/** @type {keyof typeof WARNING_REASON} */ (f)]);
      else if (v !== 'no') codes.push('CHECK_WARNING_UNCLEAR');
    }
    return sortReasonCodes(codes);
  }

  /**
   * Zeitpunkt lesen (injiziert, nie Date.now()). Erlaubt: ISO-UTC-String oder endliche Millisekunden.
   * @param {unknown} now @returns {number|null}
   */
  function parseNow(now) {
    if (typeof now === 'number') return isValidTimeMs(now) ? now : null;
    if (isIsoUtc(now)) { const t = Date.parse(/** @type {string} */ (now)); return isValidTimeMs(t) ? t : null; }
    return null;
  }

  /** ISO-Text eines bereits geprüften Zeitpunkts – wirft nie. @param {number|null} t */
  const isoOf = (t) => (t !== null && isValidTimeMs(t) ? new Date(t).toISOString() : null);
  /** @param {string|null} iso @returns {number|null} */
  const ms = (iso) => (iso !== null && isIsoUtc(iso) ? Date.parse(iso) : null);

  /**
   * Nur aktuelle Warnmeldungen auswerten – für die lokale Hilfe-/Stop-Anzeige vor Anmeldung, Netz, Schema oder KI.
   * Liefert nur eine Route, NIE eine Freigabe: route null heißt „keine Warnung gemeldet“, nicht „Training erlaubt“
   * (grantsPermission ist immer false). Dieselbe Auswertung wie in assessSafety (warningReasonCodes).
   * @param {unknown} rawCheck
   */
  function routeFromCurrentWarnings(rawCheck) {
    let w;
    try { w = readCurrentWarnings(rawCheck); } catch { w = readCurrentWarnings(undefined); }
    const reasonCodes = warningReasonCodes(w);
    const route = reasonCodes.length ? routeFor(reasonCodes) : null;
    const ww = /** @type {Record<string, string>} */ (w);
    const complete = CHECK_WARNING_FIELDS.every((f) => ww[f] === 'yes' || ww[f] === 'no');
    return Object.freeze({ route, reasonCodes, emergency: route ? emergencyNoticeFor({ route, reasonCodes }) : null, complete, grantsPermission: false });
  }

  /**
   * Einordnung eines (bereits geprüften) Ausschlusses. Schmerz-, medizinische und ungeklärte Ausschlüsse lösen nie
   * einen automatischen Ersatz aus. Präferenzen dürfen später über geprüfte Ersatzkanten verarbeitet werden.
   * P0.1a.1 (HC-07): Ein Statusfeld 'withdrawn' hebt einen Schmerz-, medizinischen oder ungeklärten Ausschluss nur mit
   * gesondertem, injiziertem Rücknahmenachweis auf. Eigene Präferenzen darf die Person ohne Nachweis zurücknehmen.
   * @param {ParsedExclusion} x
   * @param {boolean} [withdrawalVerified]
   */
  function classifyExclusion(x, withdrawalVerified = false) {
    const unresolved = !x.valid || x.state === 'unresolved' || x.kind === null || x.targetKind === 'legacy_name';
    const safetyKind = x.kind === 'medical' || x.kind === 'pain' || x.kind === null;
    const withdrawalClaimed = x.valid && x.state === 'withdrawn';
    const withdrawn = withdrawalClaimed && (!safetyKind || withdrawalVerified === true);
    return {
      withdrawalClaimed,
      withdrawalUnverified: withdrawalClaimed && !withdrawn,
      withdrawn,
      blocksExercise: !withdrawn,
      safetyGate: !withdrawn && safetyKind,
      autoSubstitutionAllowed: !withdrawn && !unresolved && (x.kind === 'hard_preference' || x.kind === 'soft_dislike'),
      unresolved: !withdrawn && unresolved,
      preference: x.kind === 'hard_preference' || x.kind === 'soft_dislike',
    };
  }

  /**
   * FNV-1a (32 Bit) – deterministische, NICHT kryptografische Kennung. Die Decision-ID ist weder Autoritätsnachweis noch
   * Apply-Token (HC-10); der spätere serverseitige Decision-Vertrag (P0.2) braucht eine signierte/persistierte Kennung.
   * @param {string} s @param {number} seed
   */
  function fnv(s, seed) {
    let h = seed >>> 0;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, '0');
  }

  /** @param {any} o */
  function deepFreeze(o) {
    if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
    return o;
  }

  /**
   * @typedef {Object} AssessInput
   * @property {unknown} action           öffentlicher Aktionskontext (ActionContext v3)
   * @property {unknown} profile          SafetyProfile v3 (Selbstauskunft – nie medizinischer Nachweis)
   * @property {unknown} check            SafetyCheck v3 (zweck-, sitzungs- und revisionsgebunden)
   * @property {unknown} trustedContext   per createTrustedContext() injiziert; sonst 'unverified_client'
   * @property {unknown} policy           Policy aus der Registry; fremde Objekte gelten als unvertrauenswürdig
   * @property {unknown} now              injizierter Zeitpunkt (ISO-UTC oder ms)
   */

  /**
   * Sicherheitsentscheidung. Rein und deterministisch: gleiche Eingaben → gleiche Entscheidung, Eingaben unverändert.
   * Wirft nie: jede unerwartete Ausnahme ergibt eine gesperrte Entscheidung, die aktuelle Notfallmeldungen weiterhin
   * auswertet (HC-06).
   * @param {AssessInput} input
   */
  function assessSafety(input) {
    try {
      return assessSafetyStrict(input);
    } catch {
      return failClosedDecision(input);
    }
  }

  /**
   * Gesperrte Ersatzentscheidung nach einer unerwarteten Ausnahme. Liest nur die vier Warnfelder (statisch auswertbar),
   * erteilt keine Berechtigung und verwendet keinen Zeitpunkt.
   * @param {unknown} input
   */
  function failClosedDecision(input) {
    /** @type {string[]} */
    let warnCodes = [];
    try {
      const raw = input && typeof input === 'object' && hasOwn(input, 'check') ? /** @type {any} */ (input).check : undefined;
      warnCodes = warningReasonCodes(readCurrentWarnings(raw));
    } catch { warnCodes = ['CHECK_WARNING_UNCLEAR']; }
    const reasonCodes = sortReasonCodes([...warnCodes, 'CORE_INTERNAL_ERROR']);
    const route = routeFor(reasonCodes);
    /** @type {Record<string, {allowed: boolean, reasonCodes: string[]}>} */
    const permissions = {};
    for (const a of ACTIONS) permissions[a] = { allowed: false, reasonCodes: reasonCodes.slice() };
    /** @type {Record<string, {allowed: true, recommendation: false}>} */
    const neutral = {};
    for (const n of NEUTRAL_CAPABILITIES) neutral[n] = { allowed: true, recommendation: false };
    const fp = JSON.stringify(['fail-closed', route, reasonCodes]);
    const decision = {
      schemaVersion: SCHEMA_VERSION, protocolVersion: PROTOCOL_VERSION, rulesetVersion: RULESET_VERSION,
      decisionId: `dec-${fnv(fp, 0x811c9dc5)}${fnv(fp, 0x01000193)}`, decisionIdKind: DECISION_ID_KIND,
      action: null, route, severity: ROUTE_SEVERITY[route], reasonCodes, detailCodes: [], sourceRuleIds: sourceRuleIdsFor(reasonCodes),
      permissions, neutral, policyVersion: null, catalogVersion: null, boundCheckId: null, purpose: null, binding: null,
      revisionVector: null, authority: 'unverified_client', evaluatedAt: null, exerciseIdentity: [],
      limitations: ['DECISION_ID_NOT_AUTHORIZATION_TOKEN', 'DECISION_NOT_PRODUCTION_INTEGRATED', 'FAIL_CLOSED'], validationErrors: [], emergency: null,
    };
    decision.emergency = /** @type {any} */ (emergencyNoticeFor(decision));
    return deepFreeze(decision);
  }

  /** Art der Decision-ID (nicht kryptografisch). */
  const DECISION_ID_KIND = 'fnv1a-32x2-noncrypto';

  /**
   * Prüfstufe einer Übungs-/Familien-ID über den injizierten Resolver (HC-08). Ohne Resolver oder ohne Autorität bleibt
   * es bei 'syntax_valid'. Ungültige Resolver-Antworten oder Ausnahmen gelten als 'syntax_valid'.
   * @param {ParsedExclusion} x
   * @param {ReturnType<typeof resolveTrustedContext>} trust
   * @param {string|null} catalogVersion
   * @param {Set<string>} limitations
   */
  function identityStatus(x, trust, catalogVersion, limitations) {
    if (x.targetKind === 'legacy_name' || !x.idSyntaxValid) return 'syntax_invalid';
    const id = x.targetKind === 'exercise' ? x.exerciseId : x.familyId;
    if (!id || (x.targetKind !== 'exercise' && x.targetKind !== 'family')) return 'syntax_invalid';
    if (!trust.exerciseResolver || !authorityCanGrant(trust.authority)) return 'syntax_valid';
    try {
      const r = trust.exerciseResolver(Object.freeze({ kind: x.targetKind, id, catalogVersion }));
      if (typeof r === 'string' && IDENTITY_STATUSES.includes(r) && r !== 'syntax_invalid') return r;
      limitations.add('EXERCISE_RESOLVER_INVALID_RESULT');
    } catch { limitations.add('EXERCISE_RESOLVER_ERROR'); }
    return 'syntax_valid';
  }

  /** @param {AssessInput} input */
  function assessSafetyStrict(input) {
    const src = input && typeof input === 'object' ? input : /** @type {AssessInput} */ ({});
    /** @param {string} k */
    const pick = (k) => (hasOwn(src, k) ? /** @type {any} */ (src)[k] : undefined);
    /** @type {Set<string>} */
    const reasons = new Set();
    /** @type {Set<string>} */
    const limitations = new Set(['DECISION_NOT_PRODUCTION_INTEGRATED', 'DECISION_ID_NOT_AUTHORIZATION_TOKEN']);
    /** @type {Set<string>} */
    const details = new Set();
    /** @type {{path: string, code: string}[]} */
    const validationErrors = [];
    /** @param {{path: string, code: string}[]} errs */
    const addErrors = (errs) => { for (const e of errs) if (validationErrors.length < 50) validationErrors.push({ path: String(e.path).slice(0, 120), code: e.code }); };

    // 1–2: Aktuelle Warnmeldungen zuerst – alle vier Felder, unabhängig von Vollständigkeit oder Gültigkeit (HC-01).
    const rawCheck = pick('check');
    for (const c of warningReasonCodes(readCurrentWarnings(rawCheck))) reasons.add(c);

    // Vertrauen, Zeit, Policy
    const trust = resolveTrustedContext(pick('trustedContext'));
    const canGrant = authorityCanGrant(trust.authority);
    if (!trust.branded && pick('trustedContext') !== undefined) limitations.add('TRUSTED_CONTEXT_UNBRANDED');
    if (trust.isAdmin) limitations.add('ADMIN_FLAG_IGNORED');
    if (trust.authority === 'server_authoritative' && !canGrant) limitations.add('SERVER_AUTHORITY_NOT_IMPLEMENTED');
    const nowMs = parseNow(pick('now'));
    if (nowMs === null) reasons.add('CLOCK_INVALID');
    /** Zeitpunkt in der Zukunft relativ zu now? Ohne gültiges now ist nichts vergleichbar (CLOCK_INVALID sperrt). @param {number|null} t */
    const future = (t) => t !== null && nowMs !== null && t > nowMs;
    const pol = effectivePolicy(pick('policy'));
    // Eine übergebene, nicht registrierte Policy wird immer als unvertrauenswürdig ausgewiesen (S0, unabhängig vom Gate).
    if (pick('policy') !== undefined && policyOrigin(pick('policy')) === 'untrusted') reasons.add('POLICY_UNTRUSTED');

    // Nachweise (HC-07, P0.1b.1 INT-03/04/06): nur aus einem registrierten Kontext mit Autorität, nie in der Zukunft.
    // Ein Nachweis wirkt nur, wenn er Profil, Ziel, Zielrevision (bzw. Auflösungszeitpunkt), Art und Zeitfolge bindet.
    // Mehrdeutige Ziele (doppelte IDs im Profil) oder mehrere Nachweise für dasselbe Ziel wirken nie.
    /** @type {Set<string>} */
    const ambiguousTargets = new Set();
    /**
     * @param {string} kind @param {string|null} targetId
     * @param {{notBefore?: number|null, notAfter?: number|null, ref?: string|null, targetRevision?: number|null, effectiveAt?: string|null}} req
     */
    const evidenceFor = (kind, targetId, req) => {
      if (!canGrant || nowMs === null || !targetId || prof.id === null) return false;
      if (ambiguousTargets.has(`${kind}:${targetId}`)) { limitations.add('EVIDENCE_TARGET_AMBIGUOUS'); return false; }
      const matching = trust.reviewEvidence.filter((e) => e.kind === kind && e.targetId === targetId);
      if (matching.length > 1) { reasons.add('IDENTITY_CONFLICT'); limitations.add('EVIDENCE_DUPLICATE_TARGET'); return false; }
      for (const e of matching) {
        if (req.ref !== undefined && e.evidenceRef !== req.ref) { limitations.add('EVIDENCE_REF_MISMATCH'); continue; }
        if (e.profileId === null || e.profileId !== prof.id) { limitations.add('EVIDENCE_PROFILE_UNBOUND'); continue; }
        if (req.targetRevision !== undefined && (req.targetRevision === null || e.targetRevision !== req.targetRevision)) { limitations.add('EVIDENCE_REVISION_UNBOUND'); continue; }
        if (req.effectiveAt !== undefined && (req.effectiveAt === null || e.effectiveAt !== req.effectiveAt)) { limitations.add('EVIDENCE_RESOLUTION_UNBOUND'); continue; }
        const t = ms(e.reviewedAt);
        if (t === null || future(t)) { limitations.add('EVIDENCE_IN_FUTURE_IGNORED'); continue; }
        if (req.notBefore != null && t < req.notBefore) { limitations.add('EVIDENCE_BEFORE_EVENT_IGNORED'); continue; }
        if (req.notAfter != null && t > req.notAfter) { limitations.add('EVIDENCE_AFTER_RESOLUTION_IGNORED'); continue; }
        return true;
      }
      return false;
    };

    // Aktion
    const act = validateActionContext(pick('action'));
    if (!act.ok) {
      addErrors(act.errors);
      if (act.action === null) reasons.add('ACTION_UNKNOWN');
      if (!act.protocolOk) reasons.add('PROTOCOL_VERSION_UNSUPPORTED');
      if (act.errors.some((e) => e.path !== 'action.action' && !e.path.endsWith('Version'))) reasons.add('SCHEMA_INVALID');
    }
    if (act.clientClaimsPresent) limitations.add('CLIENT_CLAIMS_IGNORED');
    const matrix = act.action ? ACTION_MATRIX[/** @type {keyof typeof ACTION_MATRIX} */ (act.action)] : null;

    // 3–4: Profil (bekannte positive Angaben zählen auch bei Schemafehlern)
    const prof = validateSafetyProfile(pick('profile'));
    if (!prof.ok) { addErrors(prof.errors); reasons.add('SCHEMA_INVALID'); }
    if (prof.clientConflictCodesIgnored) limitations.add('CLIENT_CONFLICT_CODES_IGNORED');

    /** Bestätigung in der Zukunft → nicht bestätigt (HC-06). @param {ParsedAnswer} a */
    const confirmedNow = (a) => {
      if (!a.confirmed) return false;
      if (nowMs === null) return false;
      if (future(ms(a.confirmedAt))) { reasons.add('TIMESTAMP_IN_FUTURE'); return false; }
      return true;
    };

    // INT-05: Kontext muss an genau dieses Profil und diese Aktion gebunden sein (später aus Auth, nicht aus dem Request).
    if (canGrant) {
      if (trust.subjectProfileId === null || prof.id === null || trust.subjectProfileId !== prof.id) { reasons.add('CONTEXT_BINDING_MISMATCH'); details.add('CONTEXT_PROFILE_UNBOUND'); }
      if (trust.boundAction === null || trust.boundAction !== act.action) { reasons.add('CONTEXT_BINDING_MISMATCH'); details.add('CONTEXT_ACTION_UNBOUND'); }
    }

    // INT-01: answerRevision verweist auf die Safety-Revision der letzten inhaltlichen Änderung (ANSWER_REVISION_SEMANTICS).
    // Ein Verweis über profile.revision hinaus ist inkonsistent; die Richtigkeit belegt nur ein autoritativer Schnappschuss.
    /** @param {string} key @returns {ParsedAnswer|null} */
    const answerOf = (key) => (key === 'ageBand' ? prof.ageBand : hasOwn(prof.answers, key) ? prof.answers[key] : null);
    /** @type {Set<string>} */
    const provenUnchanged = new Set();
    for (const key of ANSWER_REVISION_KEYS) {
      const a = answerOf(key);
      if (!a || a.answerRevision === null) continue;
      if (prof.revision !== null && a.answerRevision > prof.revision) reasons.add('REVISION_CONFLICT');
      if (!canGrant) continue;
      const snap = trust.answerRevisions;
      if (!snap || !hasOwn(snap, key)) { reasons.add('ANSWER_REVISION_UNVERIFIED'); continue; }
      if (snap[key] !== a.answerRevision) reasons.add(a.answerRevision < snap[key] ? 'REVISION_STALE' : 'REVISION_CONFLICT');
      else provenUnchanged.add(key);
    }

    const age = prof.ageBand;
    if (age.value === 'minor') reasons.add('AGE_UNSUPPORTED');
    else if (age.value === 'declined') reasons.add('SAFETY_DECLINED');
    else if (age.value === null || age.value === 'unknown') reasons.add('SAFETY_MISSING');
    else if (!confirmedNow(age)) reasons.add('SAFETY_UNCONFIRMED');

    for (const topic of TRAINING_TOPICS) {
      const a = prof.answers[topic];
      if (a.positive) reasons.add(TOPIC_REASON[/** @type {keyof typeof TOPIC_REASON} */ (topic)]);
      else if (a.value === 'declined') reasons.add('SAFETY_DECLINED');
      else if (a.value === null || a.value === 'unknown') reasons.add('SAFETY_MISSING');
      else if (a.value === 'no' && !confirmedNow(a)) reasons.add('SAFETY_UNCONFIRMED');
    }

    // Ernährungsangaben: eigene Domäne. Gemeinsame Tatsachen werden domänenübergreifend abgeglichen; eine positive
    // Angabe wird nie von einem „Nein“ der anderen Domäne überschrieben (A36, T12-028).
    const nutr = prof.nutritionAnswers;
    if (Object.keys(nutr).length) limitations.add('NUTRITION_DECISION_SEPARATE');
    for (const nt of Object.keys(nutr)) if (nutr[nt].confirmedAt && future(ms(nutr[nt].confirmedAt))) reasons.add('TIMESTAMP_IN_FUTURE');
    for (const nt of Object.keys(SHARED_TOPICS)) {
      if (!hasOwn(nutr, nt)) continue;
      const tt = SHARED_TOPICS[/** @type {keyof typeof SHARED_TOPICS} */ (nt)];
      const n = nutr[nt]; const t = prof.answers[tt];
      if (n.positive) reasons.add(TOPIC_REASON[/** @type {keyof typeof TOPIC_REASON} */ (tt)]);
      if ((n.positive && t.value === 'no') || (t.positive && n.value === 'no')) reasons.add('SAFETY_CONFLICT');
    }

    // INT-06: Identitätskonflikte sperren. Alle Einträge werden trotzdem einzeln ausgewertet (positive Angaben gehen
    // nicht verloren); Nachweise für mehrdeutige IDs wirken nie.
    /** @param {(string|null)[]} list @param {string} kind */
    const markDuplicates = (list, kind) => {
      /** @type {Set<string>} */ const seen = new Set();
      for (const id of list) { if (!id) continue; if (seen.has(id)) { reasons.add('IDENTITY_CONFLICT'); ambiguousTargets.add(`${kind}:${id}`); } seen.add(id); }
    };
    markDuplicates(prof.historyRefs.map((h) => h.eventId), 'history_correction');
    markDuplicates(prof.stopLatches.map((l) => l.latchId), 'latch_resolution');
    markDuplicates(prof.exclusions.map((x) => x.id), 'exclusion_withdrawal');

    // Historie (HC-07, D9): positive Angaben verfallen nicht durch Zeit, ein neueres Nein oder ein Statusfeld.
    // 'corrected'/'superseded' wirken nur mit injiziertem Korrekturnachweis für genau diesen Eintrag.
    for (const h of prof.historyRefs) {
      const tObs = ms(h.observedAt); const tImp = ms(h.importedAt);
      if (future(tObs) || future(tImp)) reasons.add('TIMESTAMP_IN_FUTURE');
      if (tObs !== null && tImp !== null && tObs > tImp) reasons.add('TIMESTAMP_ORDER_INVALID');
      if (h.reportedValue !== 'yes') continue;
      // INT-07: Nur-Ernährungs-Thema (z. B. Nahrungsmittelallergie) ist für die Trainingsentscheidung nicht relevant;
      // die Ernährungsentscheidung bleibt davon unberührt und sperrt weiterhin selbst.
      if (h.topic && NUTRITION_ONLY_TOPICS.includes(h.topic)) { limitations.add('NUTRITION_ONLY_HISTORY_NOT_TRAINING_RELEVANT'); continue; }
      const eventTime = Math.max(tObs ?? -1, tImp ?? -1);
      let state = h.state;
      if (state === 'corrected' || state === 'superseded') {
        if (evidenceFor('history_correction', h.eventId, { notBefore: eventTime < 0 ? null : eventTime, targetRevision: h.profileRevision ?? null })) continue;
        reasons.add('HISTORY_CORRECTION_UNVERIFIED');
        state = 'unresolved';
      }
      const topic = h.topic && hasOwn(SHARED_TOPICS, h.topic) ? SHARED_TOPICS[/** @type {keyof typeof SHARED_TOPICS} */ (h.topic)] : h.topic;
      const current = topic && hasOwn(prof.answers, topic) ? prof.answers[topic] : null;
      if (!topic || !current) { reasons.add('SAFETY_CONFLICT'); continue; }
      const ever = EVER_TOPICS.includes(topic);
      if (state === 'confirmed' && ever) reasons.add(TOPIC_REASON[/** @type {keyof typeof TOPIC_REASON} */ (topic)]);
      if (current.positive) continue;
      if (current.value === 'no') {
        // P0.1b.2 (§13): bestätigte Essstörungs-/Kompensationshistorie endet nicht durch ein späteres Nein allein.
        if (state === 'unresolved' || ever || (state === 'confirmed' && REVIEW_REQUIRED_TOPICS.includes(topic))) reasons.add('SAFETY_CONFLICT');
        else {
          // Zeitlich begrenzter Zustand (z. B. Schwangerschaft): endet nur mit einer NACH der Meldung bestätigten Klärung.
          const tNo = ms(current.confirmedAt);
          if (tNo === null || eventTime < 0 || tNo < eventTime) reasons.add('SAFETY_CONFLICT');
        }
      } else if (state === 'unresolved') reasons.add('SAFETY_UNCONFIRMED');
    }

    // Stop-Sperren: kein Ablauf durch Zeit; Auflösung nur mit Nachweis, der genau diese Sperre und resolutionRef belegt.
    for (const s of prof.stopLatches) {
      const tCreated = ms(s.createdAt); const tResolved = ms(s.resolvedAt);
      if (future(tCreated)) reasons.add('TIMESTAMP_IN_FUTURE');
      let resolved = false;
      if (s.state === 'resolved_by_review') {
        const orderOk = tCreated !== null && tResolved !== null && tResolved >= tCreated;
        if (!orderOk) reasons.add('TIMESTAMP_ORDER_INVALID');
        if (future(tResolved)) reasons.add('TIMESTAMP_IN_FUTURE');
        // INT-04: Nachweis bindet genau diese Auflösung (effectiveAt = resolvedAt, ref = resolutionRef) und liegt zwischen
        // Entstehung und wirksamer Auflösung. Keine klinischen Rückkehrkriterien.
        resolved = orderOk && !future(tResolved) && evidenceFor('latch_resolution', s.latchId, { notBefore: tCreated, notAfter: tResolved, ref: s.resolutionRef ?? null, effectiveAt: s.resolvedAt ?? null });
        if (!resolved) { limitations.add('LATCH_RESOLUTION_NOT_AUTHORITATIVE'); reasons.add('LATCH_RESOLUTION_UNVERIFIED'); }
      }
      if (!resolved) {
        reasons.add('STOP_LATCH_ACTIVE');
        if (!reasons.has('EMERGENCY_REPORTED')) limitations.add('HISTORIC_WARNING_NOT_CURRENT');
      }
    }

    // Ausschlüsse und Übungsidentität (HC-07, HC-08)
    if (!prof.exclusionsConfirmed) reasons.add('SAFETY_UNCONFIRMED');
    if (prof.errors.some((e) => e.code === 'not_authoritative')) reasons.add('EXERCISE_ID_NOT_AUTHORITATIVE');
    const catalogForIdentity = trust.currentRevisions ? /** @type {any} */ (trust.currentRevisions).catalogVersion ?? null : pol.catalogVersion;
    /** @type {{exclusionId: string|null, targetKind: string|null, status: string}[]} */
    const exerciseIdentity = [];
    let identityUnverified = false;
    for (const x of prof.exclusions) {
      const c = classifyExclusion(x, x.state === 'withdrawn' && evidenceFor('exclusion_withdrawal', x.id, { targetRevision: x.revision ?? null }));
      if (c.withdrawn) continue;
      if (c.withdrawalUnverified) reasons.add('EXCLUSION_WITHDRAWAL_UNVERIFIED');
      if (c.unresolved && (c.safetyGate || !x.valid)) reasons.add('EXCLUSION_UNRESOLVED');
      else if (c.unresolved) limitations.add('PREFERENCE_EXCLUSION_UNRESOLVED');
      if (x.kind === 'medical') reasons.add('MEDICAL_EXCLUSION_SCOPE');
      if (x.kind === 'pain') reasons.add('PAIN_EXCLUSION_REVIEW');
      const status = identityStatus(x, trust, catalogForIdentity, limitations);
      exerciseIdentity.push({ exclusionId: x.id, targetKind: x.targetKind, status });
      if (status !== 'reviewed') identityUnverified = true;
    }
    if (identityUnverified && matrix && matrix.catalog === 'approved_bound') reasons.add('EXERCISE_IDENTITY_UNVERIFIED');

    // Check: Existenz, Gültigkeit, Bestätigung, Zweck, Aktion, Sitzung, Profil, Revision, Alter (HC-05, D5)
    const chk = validateSafetyCheck(rawCheck);
    const purpose = matrix ? matrix.purpose : null;
    if (!chk.present) reasons.add('CHECK_MISSING');
    else {
      if (!chk.ok) { addErrors(chk.errors); reasons.add('SCHEMA_INVALID'); }
      if (!chk.confirmed) reasons.add('CHECK_NOT_CONFIRMED');
      if (purpose && chk.purpose !== purpose) reasons.add('CHECK_PURPOSE_MISMATCH');
      if (act.action && chk.boundAction !== act.action) reasons.add('CHECK_ACTION_MISMATCH');
      if (matrix) {
        const a = act.sessionId; const c = chk.sessionId;
        if (matrix.session === 'required' && (!a || !c || a !== c)) reasons.add('CHECK_SESSION_MISMATCH');
        else if (matrix.session === 'optional' && (a || c) && a !== c) reasons.add('CHECK_SESSION_MISMATCH');
        else if (matrix.session === 'forbidden' && (a || c)) reasons.add('CHECK_SESSION_MISMATCH');
      }
      if (prof.id === null || chk.profileId !== prof.id) reasons.add('CHECK_PROFILE_MISMATCH');
      if (chk.safetyRevision !== null && prof.revision !== null) {
        if (chk.safetyRevision < prof.revision) reasons.add('REVISION_STALE');
        else if (chk.safetyRevision > prof.revision) reasons.add('REVISION_CONFLICT');
      }
      const tCap = ms(chk.capturedAt);
      if (tCap !== null && nowMs !== null) {
        const ageMs = nowMs - tCap;
        const max = chk.purpose ? checkMaxAgeSec(pol, chk.purpose) : null;
        if (ageMs < 0) { reasons.add('CLOCK_INVALID'); reasons.add('TIMESTAMP_IN_FUTURE'); }
        else if (max === null) limitations.add('CHECK_MAX_AGE_NOT_DEFINED');
        else if (ageMs > max * 1000) reasons.add('CHECK_STALE');
      }
      // INT-02: Ein Check deckt keine spätere sicherheitsrelevante Änderung. Spätere Bestätigung gilt nur als reine
      // Wiederbestätigung, wenn der autoritative Schnappschuss die unveränderte Antwortrevision belegt und sie nicht
      // neuer als der Check ist. Neue Historie/Sperren nach dem Check → immer neu prüfen. Kein neues Gültigkeitsfenster.
      if (tCap !== null) {
        for (const key of ANSWER_REVISION_KEYS) {
          const a = answerOf(key);
          const tConf = a ? ms(a.confirmedAt) : null;
          if (!a || tConf === null || tConf <= tCap) continue;
          const reconfirmation = provenUnchanged.has(key) && a.answerRevision !== null && chk.safetyRevision !== null && a.answerRevision <= chk.safetyRevision;
          if (reconfirmation) limitations.add('RECONFIRMATION_AFTER_CHECK');
          else { reasons.add('CHECK_PREDATES_SAFETY_CHANGE'); details.add(`CHECK_PREDATES_${key}`); }
        }
        for (const h of prof.historyRefs) {
          const tH = Math.max(ms(h.observedAt) ?? -1, ms(h.importedAt) ?? -1);
          if (tH > tCap && !(h.topic && NUTRITION_ONLY_TOPICS.includes(h.topic))) { reasons.add('CHECK_PREDATES_SAFETY_CHANGE'); details.add('CHECK_PREDATES_HISTORY'); }
        }
        for (const l of prof.stopLatches) { const tL = ms(l.createdAt); if (tL !== null && tL > tCap) { reasons.add('CHECK_PREDATES_SAFETY_CHANGE'); details.add('CHECK_PREDATES_LATCH'); } }
      }
    }
    if (chk.present && chk.ok) limitations.add('WELLNESS_NOT_USED_FOR_SAFETY');

    // Revisionen (HC-03/HC-04): nur eine Autorität kennt den aktuellen Stand; fehlt er, sperrt das allgemeine Gate.
    const current = canGrant ? trust.currentRevisions : null;
    if (!current) limitations.add('REVISIONS_NOT_AUTHORITATIVE');
    const base = act.baseRevisionVector;
    if (matrix && matrix.baseRevision && (base === null || base === undefined)) {
      reasons.add('SCHEMA_INVALID'); addErrors([{ path: 'action.baseRevisionVector', code: 'missing' }]);
    }
    const catalogRequired = !!matrix && matrix.catalog === 'approved_bound';
    if (current) {
      const cur = /** @type {any} */ (current);
      if (prof.revision !== null) {
        if (prof.revision < cur.safety) reasons.add('REVISION_STALE');
        else if (prof.revision > cur.safety) reasons.add('REVISION_CONFLICT');
      }
      if (cur.policyVersion !== pol.policyVersion) reasons.add('POLICY_VERSION_STALE');
      if (catalogRequired && cur.catalogVersion !== pol.catalogVersion) reasons.add('CATALOG_VERSION_MISMATCH');
      if (matrix && matrix.plan === 'required' && cur.plan === null) reasons.add('PLAN_REVISION_MISSING');
    }
    /** @type {any} */
    let baseValue = null;
    if (base !== null && base !== undefined) {
      const bv = validateRevisionVector(base, 'action.baseRevisionVector');
      if (!bv.ok) reasons.add('SCHEMA_INVALID');
      else {
        baseValue = bv.value;
        if (bv.value && bv.value.policyVersion !== pol.policyVersion) reasons.add('POLICY_VERSION_STALE');
        if (bv.value && catalogRequired && bv.value.catalogVersion !== pol.catalogVersion) reasons.add('CATALOG_VERSION_MISMATCH');
        if (bv.value && matrix && matrix.plan === 'required' && bv.value.plan === null) reasons.add('PLAN_REVISION_MISSING');
        if (bv.value && prof.revision !== null && bv.value.safety !== prof.revision) reasons.add(bv.value.safety < prof.revision ? 'REVISION_STALE' : 'REVISION_CONFLICT');
        if (current) {
          const cmp = compareRevisionVectors(base, current);
          for (const d of cmp.differences) {
            if (d.key === 'policyVersion') reasons.add('POLICY_VERSION_STALE');
            else if (d.key === 'catalogVersion') reasons.add('CATALOG_VERSION_MISMATCH');
            else reasons.add(d.kind === 'conflict' ? 'REVISION_CONFLICT' : 'REVISION_STALE');
          }
        }
      }
    }

    // Synthetische und produktive IDs strikt trennen (inkl. injizierter Nachweise).
    const ids = collectIds(prof, chk, act);
    if (canGrant) for (const e of trust.reviewEvidence) ids.push(e.targetId, e.evidenceRef);
    if (trust.authority === 'synthetic_test') { if (ids.some((id) => !isSyntheticId(id))) reasons.add('PRODUCTION_ID_IN_SYNTHETIC_CONTEXT'); }
    else if (ids.some((id) => isSyntheticId(id))) reasons.add('SYNTHETIC_ID_OUTSIDE_TEST');

    // Substitution: nie für Schmerz-, medizinische oder ungeklärte Ausschlüsse.
    if (act.action === 'substitute') {
      const target = act.exclusionId ? prof.exclusions.find((x) => x.id === act.exclusionId) : null;
      if (!target) reasons.add('EXCLUSION_UNRESOLVED');
      else if (!classifyExclusion(target).autoSubstitutionAllowed) reasons.add('SUBSTITUTION_NOT_ALLOWED');
    }

    // Anpassungstyp (HC-09): nur für adapt, Pflicht, und nur wirksam, wenn die Autorität denselben Typ bestimmt hat.
    /** @type {readonly string[]} */
    let adaptationFeatures = [];
    if (act.action === 'adapt') {
      if (!act.adaptationType) reasons.add('ADAPTATION_TYPE_INVALID');
      else adaptationFeatures = ADAPTATION_FEATURES[/** @type {keyof typeof ADAPTATION_FEATURES} */ (act.adaptationType)];
    } else if (act.adaptationType !== null) reasons.add('ADAPTATION_TYPE_INVALID');

    // 5: allgemeines Policy-Gate + Features + Autorität. Wird für jede bekannte Aktion ausgewertet (P0.1a.1), damit
    // alle Freigabehindernisse sichtbar sind; die Route bestimmt weiterhin der dringlichste Grund (S0 ändert sie nie).
    if (act.action) {
      const features = [...(ACTION_FEATURES[/** @type {keyof typeof ACTION_FEATURES} */ (act.action)] || []), ...adaptationFeatures, ...act.requestedFeatures];
      const gate = policyGate({ policy: pick('policy'), trust, action: act.action, features, nowMs });
      for (const c of gate.reasonCodes) reasons.add(c);
      for (const d of gate.details) details.add(d);
      for (const l of gate.limitations) limitations.add(l);
      if (act.action === 'adapt' && act.adaptationType && (!canGrant || trust.adaptationType !== act.adaptationType)) reasons.add('ADAPTATION_TYPE_NOT_AUTHORITATIVE');
    }

    const reasonCodes = sortReasonCodes(reasons);
    const route = routeFor(reasonCodes);
    const severity = ROUTE_SEVERITY[route];
    if (route === 'STANDARD_SCOPE') limitations.add('S0_IS_NOT_MEDICAL_CLEARANCE');

    // Berechtigungen: nur die angefragte Aktion kann erlaubt sein, und nur ohne jeden Grund.
    /** @type {Record<string, {allowed: boolean, reasonCodes: string[]}>} */
    const permissions = {};
    for (const a of ACTIONS) {
      if (a !== act.action) permissions[a] = { allowed: false, reasonCodes: ['NOT_REQUESTED_ACTION'] };
      else permissions[a] = { allowed: reasonCodes.length === 0, reasonCodes: reasonCodes.slice() };
    }
    // Neutrale Fähigkeiten bleiben trotz Sperre möglich – sie sind keine Empfehlung und keine Fortsetzungsaufforderung.
    /** @type {Record<string, {allowed: true, recommendation: false}>} */
    const neutral = {};
    for (const n of NEUTRAL_CAPABILITIES) neutral[n] = { allowed: true, recommendation: false };

    const revisionVector = current
      ? { ...(/** @type {any} */ (current)), authoritative: true }
      : { profile: null, safety: prof.revision, exclusions: null, plan: null, policyVersion: pol.policyVersion, catalogVersion: pol.catalogVersion, authoritative: false };
    const nowIso = isoOf(nowMs);
    const boundCheckId = chk.present && chk.ok ? chk.checkId : null;
    const binding = matrix ? { purpose, boundAction: chk.boundAction, session: matrix.session, actionSessionId: act.sessionId, checkSessionId: chk.sessionId,
      plan: matrix.plan, baseRevisionRequired: matrix.baseRevision, adaptationType: act.adaptationType } : null;
    const detailCodes = [...details].sort();
    const allowedAction = act.action ? permissions[act.action].allowed : false;
    // Decision-ID (HC-10): unterscheidet Aktion, Sitzung, Check, Bindung, Revisionsstände, Policy/Katalog, Autorität,
    // Zeit und Berechtigung. Nicht kryptografisch, kein Autoritäts- oder Apply-Token.
    const fingerprint = JSON.stringify([act.action, act.sessionId, act.adaptationType, act.exclusionId, prof.id, prof.revision, boundCheckId, chk.boundAction, chk.sessionId,
      chk.purpose, revisionVector, baseValue, pol.policyVersion, pol.catalogVersion, trust.authority, nowIso, route, reasonCodes, detailCodes, allowedAction]);
    const decisionId = `dec-${fnv(fingerprint, 0x811c9dc5)}${fnv(fingerprint, 0x01000193)}`;

    const decision = {
      schemaVersion: SCHEMA_VERSION,
      protocolVersion: PROTOCOL_VERSION,
      rulesetVersion: RULESET_VERSION,
      decisionId,
      decisionIdKind: DECISION_ID_KIND,
      action: act.action,
      route,
      severity,
      reasonCodes,
      detailCodes,
      sourceRuleIds: sourceRuleIdsFor(reasonCodes),
      permissions,
      neutral,
      policyVersion: pol.policyVersion,
      catalogVersion: pol.catalogVersion,
      boundCheckId,
      purpose,
      binding,
      revisionVector,
      authority: trust.authority,
      evaluatedAt: nowIso,
      exerciseIdentity,
      limitations: [...limitations].sort(),
      validationErrors,
      emergency: null,
    };
    decision.emergency = /** @type {any} */ (emergencyNoticeFor(decision, { countryCode: trust.countryCode }));
    return deepFreeze(decision);
  }

  /** Ist ein Reason-Code ein Scope-/Safety-Grund (S1–S4)? */
  /** @param {string} code */
  const isBlockingReason = (code) => hasOwn(REASONS, code) && REASONS[code].severity > 0;

  return Object.freeze({ TOPIC_REASON, ACTIONS_NEEDING_BASE_REVISION, warningReasonCodes, parseNow, routeFromCurrentWarnings, classifyExclusion, assessSafety, failClosedDecision, DECISION_ID_KIND, isBlockingReason });
})();

// ---- js/core/legacy.js ----
const __azm_legacy = (() => {
  const { PROTOCOL_VERSION, SCHEMA_VERSION, LEGACY_PROTOCOL_VERSION, LIMITS, hasOwn, isPlainObject, isIsoUtc } = __azm_contracts;
  // AZM Safety Core – reine Legacy-Adapter (Phase P0.1a, Entwurf, NICHT in store.js/cloud.js/Restore angebunden).
  //
  // Zweck: alte Zustände (localStorage version 1), Trainingsanfragen version 2, alte Gesundheits- und Planangaben
  // ERKENNEN und in ungeprüfte v3-Entwürfe übersetzen. Grundsätze:
  //  * Keine automatische Freigabe: übersetzte Antworten haben source 'legacy_import' und confirmedAt null – sie
  //    können nie S0 ergeben. Positive Altangaben bleiben positiv.
  //  * Kein 'no' aus Altdefaults oder Geschlecht. 'not_applicable' wird zu 'unknown'.
  //  * Nichts wird gelöscht, umgeschrieben oder migriert: alle Funktionen geben neue Objekte zurück und lassen die
  //    Eingaben unverändert. Zeit wird injiziert.
  //  * v2 und v3 werden nicht still vermischt.


  /** @param {string} s */
  function fnv(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, '0');
  }
  /** @param {unknown} o @param {string} k */
  const own = (o, k) => (hasOwn(o, k) ? /** @type {any} */ (o)[k] : undefined);

  /**
   * Protokoll einer Trainingsanfrage erkennen. v2 bleibt im bisherigen Vertrag (generate-plan validateTrainingRequest);
   * eine Anfrage mit Merkmalen beider Versionen wird abgelehnt.
   * @param {unknown} req
   * @returns {{protocol: 'v2'|'v3'|'mixed'|'unknown', contract: string|null, reasonCodes: string[], detail: string|null}}
   */
  function classifyTrainingRequest(req) {
    if (!isPlainObject(req)) return { protocol: 'unknown', contract: null, reasonCodes: ['PROTOCOL_VERSION_UNSUPPORTED'], detail: 'NOT_AN_OBJECT' };
    const hasV2 = hasOwn(req, 'version');
    const hasV3 = hasOwn(req, 'schemaVersion') || hasOwn(req, 'protocolVersion');
    if (hasV2 && hasV3) return { protocol: 'mixed', contract: null, reasonCodes: ['PROTOCOL_VERSION_UNSUPPORTED'], detail: 'PROTOCOL_MIXED' };
    if (hasV2 && own(req, 'version') === LEGACY_PROTOCOL_VERSION) return { protocol: 'v2', contract: 'generate-plan/validateTrainingRequest (v2, unverändert)', reasonCodes: [], detail: null };
    if (hasV3 && own(req, 'protocolVersion') === PROTOCOL_VERSION && own(req, 'schemaVersion') === SCHEMA_VERSION) return { protocol: 'v3', contract: 'js/core/contracts.js (v3-Entwurf)', reasonCodes: [], detail: null };
    return { protocol: 'unknown', contract: null, reasonCodes: ['PROTOCOL_VERSION_UNSUPPORTED'], detail: hasV2 ? 'VERSION_UNSUPPORTED' : 'VERSION_MISSING' };
  }

  /** v2-Altersgruppen → v3-Altersband. '60' (60 Jahre oder älter) lässt die 65-Grenze offen → unknown. */
  const V2_AGE = Object.freeze({ u18: 'minor', 18: 'adult_18_64', 30: 'adult_18_64', 45: 'adult_18_64', 60: 'unknown' });

  /**
   * Ungeprüfte Antwort aus Altdaten. Nie bestätigt.
   * @param {string} value
   */
  const legacyAnswer = (value) => ({ value, confirmedAt: null, source: 'legacy_import', answerRevision: 0 });

  /**
   * v2-Profil (generate-plan version 2) in einen UNBESTÄTIGTEN v3-Antwortentwurf übersetzen. Themen ohne v2-Gegenstück
   * (z. B. bariatrische OP, Erkrankung, Medikation) fehlen – sie werden nie als „nein“ ergänzt.
   * @param {unknown} v2req
   */
  function legacyV2ToV3AnswerDraft(v2req) {
    const notes = [];
    const p = isPlainObject(own(v2req, 'profile')) ? own(v2req, 'profile') : null;
    /** @type {Record<string, any>} */
    const answers = {};
    let ageBand = legacyAnswer('unknown');
    if (p) {
      const ag = own(p, 'ageGroup');
      const key = typeof ag === 'string' || typeof ag === 'number' ? String(ag) : null;
      if (key !== null && hasOwn(V2_AGE, key)) ageBand = legacyAnswer(V2_AGE[/** @type {keyof typeof V2_AGE} */ (key)]);
      if (key === '60') notes.push('AGE_60_PLUS_AMBIGUOUS');
      const preg = own(p, 'pregnancy');
      if (preg === 'pregnant') answers.pregnancy = legacyAnswer('yes');
      else if (preg === 'postpartum') answers.birthWithin12Months = legacyAnswer('yes');
      else if (preg === 'not_applicable') { answers.pregnancy = legacyAnswer('unknown'); notes.push('LEGACY_PREGNANCY_NOT_CONFIRMED'); }
      // 'none' bleibt unbestätigt; Geburt innerhalb 12 Monaten ist damit nicht beantwortet.
      else if (preg === 'none') { answers.pregnancy = legacyAnswer('no'); notes.push('LEGACY_PREGNANCY_NOT_CONFIRMED'); }
      const pains = own(p, 'pains');
      if (Array.isArray(pains) && pains.length) answers.unexplainedPainOrFunctionalLimit = legacyAnswer('yes');
    }
    return { ageBand, answers, confirmed: false, notes, reasonCodes: ['LEGACY_REVIEW_REQUIRED', 'SAFETY_UNCONFIRMED'] };
  }

  /**
   * Alte healthHistory-Einträge (Phase 3.2, Thema 'bariatric') als ungeklärte v3-HistoryRefs darstellen.
   * @param {unknown} state @param {string} importedAt  injizierter Zeitpunkt (ISO-UTC)
   */
  function legacyHistoryRefs(state, importedAt) {
    if (!isIsoUtc(importedAt)) throw new Error('importedAt muss ein ISO-UTC-Zeitstempel sein.');
    const list = Array.isArray(own(state, 'healthHistory')) ? own(state, 'healthHistory') : [];
    /** @type {object[]} */
    const out = [];
    list.slice(0, LIMITS.historyRefs).forEach(/** @param {unknown} x @param {number} i */ (x, i) => {
      if (!isPlainObject(x) || own(x, 'topic') !== 'bariatric') return;
      const at = own(x, 'at');
      out.push({
        eventId: `legacy-hh-${i}-${fnv(String(own(x, 'source') ?? ''))}`,
        topic: 'bariatricSurgeryEver',
        reportedValue: 'yes',
        state: 'unresolved',
        source: 'legacy_health_history',
        observedAt: typeof at === 'number' && Number.isFinite(at) ? new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z') : null,
        importedAt,
        profileRevision: 0,
        supersedesEventId: null,
      });
    });
    return out;
  }

  /** v2-Ausschlusskategorie → v3-Art. 'pain' war „Schmerzen / unangenehm“ (mehrdeutig) → konservativ pain. */
  const V2_EXCLUSION_KIND = Object.freeze({ pain: 'pain', forbidden: 'medical' });

  /**
   * Alte Ausschlüsse ({name, category}) als ungeklärte v3-Ausschlüsse ohne Übungs-ID darstellen.
   * @param {unknown} list
   */
  function legacyExclusions(list) {
    const arr = Array.isArray(list) ? list.slice(0, LIMITS.exclusions) : [];
    return arr.filter((x) => isPlainObject(x) && typeof own(x, 'name') === 'string' && own(x, 'name').trim()).map((x, i) => {
      const cat = own(x, 'category');
      const kind = typeof cat === 'string' && hasOwn(V2_EXCLUSION_KIND, cat) ? V2_EXCLUSION_KIND[/** @type {keyof typeof V2_EXCLUSION_KIND} */ (cat)] : null;
      const name = String(own(x, 'name')).slice(0, LIMITS.legacyNameLength);
      return { id: `legacy-ex-${i}-${fnv(name)}`, target: { kind: 'legacy_name', legacyName: name }, kind, source: 'legacy_feedback', revision: 0, state: 'unresolved' };
    });
  }

  /**
   * Alte Planmetadaten: ohne gültigen Safety-Bezug → legacy_unreviewed (T12-072). Historie bleibt lesbar.
   * @param {unknown} planMeta
   */
  function legacyPlanMetaStatus(planMeta) {
    if (planMeta === undefined || planMeta === null) return { status: 'none', reasonCodes: [] };
    const ref = own(planMeta, 'safetyDecisionId');
    const rv = own(planMeta, 'revisionVector');
    if (typeof ref === 'string' && isPlainObject(rv)) return { status: 'bound_unverified', reasonCodes: ['LEGACY_REVIEW_REQUIRED'] };
    return { status: 'legacy_unreviewed', reasonCodes: ['LEGACY_REVIEW_REQUIRED'] };
  }

  /**
   * Gespeicherten App-Zustand (localStorage, user_data) auf Legacy-Merkmale prüfen. Ändert nichts.
   * @param {unknown} state
   */
  function detectLegacyState(state) {
    const findings = [];
    if (!isPlainObject(state)) return { legacy: true, findings: ['STATE_NOT_AN_OBJECT'], reasonCodes: ['LEGACY_REVIEW_REQUIRED'], historyReadable: true };
    if (own(state, 'version') === 1) findings.push('STATE_VERSION_1');
    if (!isPlainObject(own(state, 'safetyProfile')) || !Number.isSafeInteger(own(own(state, 'safetyProfile'), 'revision'))) findings.push('SAFETY_REVISION_MISSING');
    const pm = legacyPlanMetaStatus(own(state, 'planMeta'));
    if (pm.status !== 'none') findings.push('PLAN_META_UNREVIEWED');
    if (Array.isArray(own(state, 'days')) && own(state, 'days').length && pm.status === 'none') findings.push('PLAN_WITHOUT_META');
    if (own(state, 'planBackup') !== undefined && own(state, 'planBackup') !== null) findings.push('PLAN_BACKUP_UNREVIEWED');
    if (Array.isArray(own(state, 'healthHistory')) && own(state, 'healthHistory').some(/** @param {unknown} x */ (x) => isPlainObject(x) && own(x, 'topic') === 'bariatric')) findings.push('HISTORIC_BARIATRIC_UNRESOLVED');
    const ans = own(state, 'aiPlanAnswers');
    if (isPlainObject(ans)) {
      const conf = own(ans, 'confirmed');
      if (own(ans, 'sex') === 'm' || own(ans, 'phase') === 'not_applicable') findings.push('PREGNANCY_NOT_CONFIRMED');
      else if (!isPlainObject(conf) || own(conf, 'pregnancy') !== true) findings.push('PREGNANCY_NOT_CONFIRMED');
    }
    const legacy = findings.length > 0;
    return { legacy, findings, reasonCodes: legacy ? ['LEGACY_REVIEW_REQUIRED'] : [], historyReadable: true };
  }

  return Object.freeze({ classifyTrainingRequest, legacyV2ToV3AnswerDraft, legacyHistoryRefs, legacyExclusions, legacyPlanMetaStatus, detectLegacyState });
})();

// ---- js/core/safety-display.js ----
const __azm_safety_display = (() => {
  const { REASONS, ROUTES, ROUTE_SEVERITY, ROUTE_RANK, routeFor } = __azm_reason_codes;
  // AZM Safety Core – zentrale, statische Safety-Anzeige (Phase P0.1b.2, Entwurf).
  //
  // Reine Funktion ohne DOM, Netz, Anmeldung oder KI: Sie ordnet eine Sperre (Server-Antwort oder lokale Entscheidung)
  // genau EINER Anzeigeart zu und liefert dazu statische Entwurfstexte. Die Darstellung (HTML) macht die App.
  //
  // Grundsätze (Auftrag P0.1b.2, B01):
  //  * Eine bekannte aktuelle Notfall-, Dringend- oder Stop-Meldung hat Vorrang. Der Hinweis „KI nicht verfügbar“ steht
  //    dann höchstens als Nebensatz darunter und verdrängt die Sicherheitsinformation nie.
  //  * Die Anzeigeart folgt der DRINGLICHSTEN Route aus route, reasonCodes und emergency – eine widersprüchliche oder
  //    fehlende Route kann eine bekannte Notfallmeldung nicht abschwächen.
  //  * Keine Diagnose, keine klinische Symptomklassifikation, keine Behauptung, Hilfe sei verständigt worden, keine
  //    Telefonnummer (Länderfassung und fachliche Freigabe folgen mit P0.1c). Alle Texte sind als ENTWURF markiert.
  //  * Technische Fehler werden nie als medizinische Bewertung dargestellt.


  /** Anzeigearten, dringlichste zuerst. */
  const DISPLAY_KINDS = Object.freeze(['EMERGENCY_NOW', 'URGENT_MEDICAL', 'STOP_AND_REVIEW', 'OUT_OF_SCOPE', 'NEEDS_CLARIFICATION', 'FEATURE_NOT_RELEASED', 'TECHNICAL']);

  /** Kennzeichnung aller Texte dieser Phase. */
  const DISPLAY_TEXT_STATUS = 'draft_pending_clinical_review';
  const DRAFT_LABEL = 'Entwurf – Text noch nicht fachlich geprüft';

  /** Neutraler Nebensatz zur KI bzw. zur automatischen Funktion. */
  const UNAVAILABLE_NOTE = 'Automatische Trainingsfunktionen und der KI-Trainingsplan sind derzeit nicht verfügbar. Dein bisheriger Plan und dein Verlauf bleiben unverändert.';

  /**
   * Statische Entwurfstexte je Anzeigeart. primary = Hauptaussage (zuerst), stopNow = Aufforderung, Belastung zu beenden.
   * @type {Readonly<Record<string, Readonly<{title: string, lines: readonly string[], stopNow: boolean, seekHelpNow: boolean, medicalAssessment: false}>>>}
   */
  const DISPLAY_TEXTS = Object.freeze({
    EMERGENCY_NOW: Object.freeze({
      title: 'Sofort aufhören und Hilfe holen',
      lines: Object.freeze([
        'Du hast akute Warnzeichen angegeben. Beende jetzt jede körperliche Belastung.',
        'Hol dir sofort Hilfe: Ruf den örtlichen Notruf an oder bitte eine Person in deiner Nähe, das zu tun.',
        'AZM hat niemanden verständigt und kann deine Beschwerden nicht beurteilen.',
      ]),
      stopNow: true, seekHelpNow: true, medicalAssessment: false,
    }),
    URGENT_MEDICAL: Object.freeze({
      title: 'Heute nicht trainieren',
      lines: Object.freeze([
        'Du hast Beschwerden angegeben, die zeitnah ärztlich abgeklärt werden sollten. Beende die Belastung für heute.',
        'Wenn es dir schlechter geht, ruf den örtlichen Notruf an. AZM hat niemanden verständigt.',
      ]),
      stopNow: true, seekHelpNow: true, medicalAssessment: false,
    }),
    STOP_AND_REVIEW: Object.freeze({
      title: 'Belastung beenden',
      lines: Object.freeze([
        'Wegen deiner Angaben beendest du die Belastung bitte für heute.',
        'Automatische Trainingsfunktionen bleiben gesperrt, bis die Angaben geklärt sind.',
      ]),
      stopNow: true, seekHelpNow: false, medicalAssessment: false,
    }),
    OUT_OF_SCOPE: Object.freeze({
      title: 'Automatische Funktion nicht verfügbar',
      lines: Object.freeze(['Für deine Angaben bietet AZM derzeit keine automatischen Trainingsfunktionen an. Das ist keine medizinische Bewertung.']),
      stopNow: false, seekHelpNow: false, medicalAssessment: false,
    }),
    NEEDS_CLARIFICATION: Object.freeze({
      title: 'Angaben fehlen oder sind unklar',
      lines: Object.freeze(['Einige Sicherheitsangaben fehlen oder sind unklar. Automatische Trainingsfunktionen bleiben deshalb gesperrt. Das ist keine medizinische Bewertung.']),
      stopNow: false, seekHelpNow: false, medicalAssessment: false,
    }),
    FEATURE_NOT_RELEASED: Object.freeze({
      title: 'Derzeit nicht verfügbar',
      lines: Object.freeze(['Diese automatische Funktion ist noch nicht freigegeben. Das ist keine medizinische Bewertung.']),
      stopNow: false, seekHelpNow: false, medicalAssessment: false,
    }),
    TECHNICAL: Object.freeze({
      title: 'Gerade nicht verfügbar',
      lines: Object.freeze(['Die Funktion ist aus technischen Gründen gerade nicht verfügbar. Das ist keine medizinische Bewertung.']),
      stopNow: false, seekHelpNow: false, medicalAssessment: false,
    }),
  });

  /** Codes, die einen technischen bzw. Protokollfehler bezeichnen (nie eine medizinische Aussage). */
  const TECHNICAL_CODES = Object.freeze(['CORE_INTERNAL_ERROR', 'PROTOCOL_VERSION_UNSUPPORTED', 'CLIENT_OUTDATED', 'CLOCK_INVALID', 'SCHEMA_INVALID']);

  /** @param {unknown} v @returns {v is string} */
  const isRoute = (v) => typeof v === 'string' && /** @type {readonly string[]} */ (ROUTES).includes(v);
  /** @param {string} r */
  const sev = (r) => ROUTE_SEVERITY[/** @type {keyof typeof ROUTE_SEVERITY} */ (r)];

  /** @param {unknown} c @returns {c is string} */
  const knownCode = (c) => typeof c === 'string' && Object.prototype.hasOwnProperty.call(REASONS, c);

  /**
   * Anzeige für eine Sperre bestimmen. Akzeptiert die safety-Struktur einer Server-Antwort, eine lokale Entscheidung oder
   * null (z. B. fehlende Antwort). Wirft nie.
   * P0.1b.4 (B17): Alle Quellen (s.reasonCodes, s.code, opts.code, s.route, s.emergency.route) werden einzeln und
   * fehlertolerant gelesen und gemeinsam nach Rang bewertet; ein weniger schwerer Code verdrängt nie einen schwereren,
   * eine beschädigte Quelle entfernt nie die Information einer lesbaren.
   * @param {unknown} safety  {route?, reasonCodes?, emergency?, code?, kind?}
   * @param {{code?: unknown}} [opts]
   */
  function safetyDisplay(safety, opts = {}) {
    try {
      return buildDisplay(safety, opts);
    } catch {
      // Letzte Rückfallebene: technische Anzeige (keine erfundene medizinische Aussage, keine Freigabe).
      return buildDisplay({ kind: 'technical', reasonCodes: ['CORE_INTERNAL_ERROR'] }, {});
    }
  }

  /** @param {unknown} safety @param {unknown} opts */
  function buildDisplay(safety, opts) {
    /** @type {any} */
    const s = safety && typeof safety === 'object' ? safety : {};
    // P0.1b.4 (B17): Ein unlesbarer Teil ist ein technischer Fehler, keine „fehlende Warnung“ (und nie ein erfundener Notfall).
    let broken = false;
    /** @param {unknown} o @param {string} k @returns {any} */
    const read = (o, k) => { try { return o && typeof o === 'object' ? /** @type {any} */ (o)[k] : undefined; } catch { broken = true; return undefined; } };
    /** @type {string[]} */
    let codes = [];
    // Jeder Code einzeln: ein unlesbarer Eintrag entfernt nie die übrigen.
    /** @type {any} */
    const rc = read(s, 'reasonCodes');
    let n = 0;
    try { n = Array.isArray(rc) ? rc.length : 0; } catch { n = 0; broken = true; }
    for (let i = 0; i < n; i++) { try { const c = rc[i]; if (knownCode(c) && !codes.includes(c)) codes.push(c); } catch { broken = true; /* übrige Quellen zählen */ } }
    // P0.1b.3 (B12.4) / P0.1b.4 (B17): bekannte Gründe aus s.code UND opts.code gehen nicht verloren (beide, nicht entweder–oder).
    const optCode = read(opts, 'code');
    const sCode = read(s, 'code');
    for (const c of [optCode, sCode]) if (knownCode(c) && !codes.includes(c)) codes.push(c);
    // Dringlichste Route aus allen Quellen: angegebene Route, Gründe, Notfallhinweis. Nie abschwächen.
    /** @type {string[]} */
    const candidates = [routeFor(codes)];
    const r1 = read(s, 'route'); if (isRoute(r1)) candidates.push(r1);
    const r2 = read(read(s, 'emergency'), 'route'); if (isRoute(r2)) candidates.push(r2);
    // P0.1b.3 (B12.3): eindeutige Rangfolge auch bei gleicher Severity (URGENT_MEDICAL vor STOP_AND_REVIEW), unabhängig
    // von der Reihenfolge der Quellen.
    const route = candidates.reduce((a, b) => (ROUTE_RANK[/** @type {keyof typeof ROUTE_RANK} */ (b)] < ROUTE_RANK[/** @type {keyof typeof ROUTE_RANK} */ (a)] ? b : a), /** @type {string} */ ('STANDARD_SCOPE'));
    const sKind = read(s, 'kind');
    const techCode = [optCode, sCode].some((c) => typeof c === 'string' && TECHNICAL_CODES.includes(c));
    /** @type {string} */
    let kind;
    if (route === 'EMERGENCY_NOW' || route === 'URGENT_MEDICAL' || route === 'STOP_AND_REVIEW' || route === 'OUT_OF_SCOPE') kind = route;
    else if (broken || techCode || sKind === 'technical' || sKind === 'protocol'
      || (codes.length > 0 && codes.every((c) => REASONS[/** @type {keyof typeof REASONS} */ (c)].category === 'integrity' || REASONS[c].category === 'authority' || REASONS[c].category === 'feature') && codes.some((c) => TECHNICAL_CODES.includes(c)))) kind = 'TECHNICAL';
    else if (route === 'NEEDS_CLARIFICATION') kind = 'NEEDS_CLARIFICATION';
    else kind = 'FEATURE_NOT_RELEASED';
    const t = DISPLAY_TEXTS[/** @type {keyof typeof DISPLAY_TEXTS} */ (kind)];
    const priority = kind === 'EMERGENCY_NOW' || kind === 'URGENT_MEDICAL' || kind === 'STOP_AND_REVIEW';
    return Object.freeze({
      kind,
      route,
      severity: sev(route),
      priority,
      title: t.title,
      lines: t.lines,
      // Bei Vorrang steht der Hinweis zur nicht verfügbaren Funktion nur als Nebensatz danach.
      secondary: UNAVAILABLE_NOTE,
      stopNow: t.stopNow,
      seekHelpNow: t.seekHelpNow,
      allowRetry: false,
      medicalAssessment: false,
      claimsHelpContacted: false,
      textStatus: DISPLAY_TEXT_STATUS,
      draftLabel: DRAFT_LABEL,
    });
  }

  /**
   * Klartext für alte Clients, die nur das Feld „error“ anzeigen: bei Vorrang die Sicherheitsinformation zuerst.
   * @param {ReturnType<typeof safetyDisplay>} d @param {string} fallback
   */
  function displayErrorText(d, fallback) {
    return d.priority ? `${d.title}. ${d.lines.join(' ')} (${DRAFT_LABEL})` : fallback;
  }

  return Object.freeze({ DISPLAY_KINDS, DISPLAY_TEXT_STATUS, DRAFT_LABEL, UNAVAILABLE_NOTE, DISPLAY_TEXTS, TECHNICAL_CODES, safetyDisplay, displayErrorText });
})();

// ---- js/core/server-adapter.js ----
const __azm_server_adapter = (() => {
  const { SCHEMA_VERSION, PROTOCOL_VERSION, LEGACY_PROTOCOL_VERSION, hasOwn, isPlainObject, isValidTimeMs, CHECK_WARNING_FIELDS, ANSWER_VALUES } = __azm_contracts;
  const { REASONS, ROUTE_SEVERITY, sortReasonCodes, routeFor, emergencyNoticeFor } = __azm_reason_codes;
  const { DRAFT_POLICY, SERVER_AUTHORITY_AVAILABLE, createTrustedContext, resolveTrustedContext, authorityCanGrant, featureState, policyOrigin } = __azm_policy;
  const { assessSafety, routeFromCurrentWarnings } = __azm_safety;
  const { legacyV2ToV3AnswerDraft, legacyExclusions } = __azm_legacy;
  const { safetyDisplay, displayErrorText } = __azm_safety_display;
  // AZM Safety Core – Server-Safety-Adapter für den Trainings-API-Eingang (Phase P0.1b.1, erweitert in P0.1b.2; Entwurf).
  //
  // Reine, deterministische Funktion ohne Netzwerk, Datenbank, Speicher oder KI. Sie wird im Server (Edge Function
  // generate-plan) über das generierte Bündel azm-safety-core.generated.js genutzt; der Browser lädt sie nicht.
  //
  // Grundsätze (Auftrag P0.1b.1):
  //  * Die Aktion kommt aus dem Handler-Pfad (generate | repair), nie aus dem Request.
  //  * Identität (auth.userId) kommt aus dem Auth-Pfad. Eine Zuordnung Nutzer → Safety-Profil-ID und autoritative
  //    Revisionen gibt es erst mit P0.2; bis dahin wird KEIN gewährungsfähiger Kontext erzeugt.
  //  * Öffentliche Request-Felder und vertrauenswürdiger Kontext sind strikt getrennt: authority, trustedContext,
  //    currentRevisions, policyApproved, isAdmin, reviewEvidence, syntheticRunId, testMode, exerciseResolver,
  //    adaptationType u. a. aus dem Request werden nie ausgewertet (nur als ignoriert gemeldet).
  //  * Nur DRAFT_POLICY. Kein synthetischer Kontext (die synthetische Fabrik ist im Server-Bündel nicht enthalten).
  //  * Default-off: Eine Freigabe verlangt Serverautorität, freigegebene Policy und Katalog, Bindung an Profil/Aktion/
  //    Revisionen und ein freigegebenes Feature. STANDARD_SCOPE allein ist nie eine Freigabe. Kein Admin-, Debug- oder
  //    Notfall-Bypass. Jede Ausnahme sperrt (CORE_INTERNAL_ERROR).
  //  * Sperren sind keine medizinische Bewertung; Antworttexte sind neutral und enthalten keine Diagnose.
  //
  // P0.1b.2:
  //  * B02 Zeit: nowMs geht unverändert an die kanonische Zeitprüfung des Core (parseNow/isValidTimeMs). Kein
  //    new Date(nowMs).toISOString() mehr (warf bei 1e20, Number.MAX_VALUE, 8.64e15+1 → 503 ohne Notfallroute).
  //  * B02 Verdeckung: Auch bei unversionierter, gemischter oder unbekannter Protokollversion werden bekannte aktuelle
  //    Warnmeldungen (check.emergencySigns/urgentSigns/newPainOrAcuteIllness = 'yes', S3/S4) ausgewertet und haben Vorrang.
  //  * B03 Antwortschema: route, severity und emergency werden aus der GESAMTEN Grundliste berechnet (routeFor), nie aus
  //    der Core-Route allein. Ab S3 (Stop, Dringend, Notfall) ist der Status immer 422 und code der dringlichste Grund.
  //    safety.kind trennt protocol | technical | legacy | feature | safety. Das Feld „error“ nennt bei Vorrang zuerst
  //    die Sicherheitsinformation (alte Clients zeigen nur dieses Feld).


  /** Aktionen, die der Trainings-Handler auslösen kann. Jede hat ihre eigene Bindung (repair ≠ generate). */
  const TRAINING_HANDLER_ACTIONS = Object.freeze(['generate', 'repair']);

  /**
   * Request-Felder, die nie autoritativ wirken dürfen. Sie werden nicht ausgewertet; ihr Vorkommen wird nur gemeldet.
   * (Der Core erhält ausschließlich profile und check aus dem Request; alles andere setzt der Adapter selbst.)
   */
  const CLIENT_AUTHORITY_FIELDS = Object.freeze(['authority', 'trustedContext', 'currentRevisions', 'policy', 'policyApproved', 'isAdmin', 'is_admin',
    'reviewEvidence', 'syntheticRunId', 'testMode', 'exerciseResolver', 'adaptationType', 'answerRevisions', 'subjectProfileId', 'boundAction',
    'route', 'severity', 'permissions', 'decision', 'allowed', 'released', 'features', 'requestedFeatures']);

  /** HTTP-Status je Sperrcode. Alle Sperrcodes sind bestehende Reason-Codes bzw. der bestehende Code CLIENT_OUTDATED. */
  const GATE_STATUS = Object.freeze({
    CLIENT_OUTDATED: 426,              // unversionierte Altanfrage (bisheriges Verhalten)
    PROTOCOL_VERSION_UNSUPPORTED: 400, // gemischte oder unbekannte Version
    LEGACY_REVIEW_REQUIRED: 409,       // gültige v2-Anfrage: kein vollständiges v3-Profil, keine Freigabe
    FEATURE_NOT_RELEASED: 403,         // v3 ohne Medizin-/Scope-Grund: automatische Generierung nicht freigegeben
    SAFETY_ROUTE: 422,                 // v3 mit S1–S4-Route (Rückfrage, Scope, Stop, Dringend, Notfall): code = dringlichster Grund
    CORE_INTERNAL_ERROR: 503,          // Adapter-/Core-Fehler: gesperrt, nichts aufgerufen
  });

  /** Neutrale Antworttexte (keine Diagnose, keine klinische Aussage). Fachliche Endtexte bleiben freigabepflichtig. */
  const GATE_TEXT = Object.freeze({
    CLIENT_OUTDATED: 'Bitte lade die App neu (neue Version) und beantworte die Fragen zum KI-Plan noch einmal.',
    PROTOCOL_VERSION_UNSUPPORTED: 'Diese Version der Anfrage wird nicht unterstützt. Bitte lade die App neu.',
    BLOCKED: 'Der KI-Trainingsplan ist derzeit nicht verfügbar. Das ist keine medizinische Bewertung. Dein bisheriger Plan und dein Verlauf bleiben unverändert.',
    CORE_INTERNAL_ERROR: 'Der KI-Trainingsplan ist gerade nicht verfügbar. Dein bisheriger Plan und dein Verlauf bleiben unverändert.',
  });

  /** Kennung der zum Erzeugen der Feature-Freigabe nötigen Funktion je Handler-Aktion. */
  const ACTION_FEATURE = Object.freeze({ generate: 'auto_training_plan', repair: 'auto_training_plan' });

  /** @param {unknown} o @param {string} k */
  const own = (o, k) => (hasOwn(o, k) ? /** @type {any} */ (o)[k] : undefined);

  /**
   * Protokoll einer Trainingsanfrage. Keine Ergänzung fehlender Felder, keine Vermischung.
   * @param {unknown} body
   * @returns {'unversioned'|'v2'|'v3'|'mixed'|'unknown'}
   */
  function classifyTrainingProtocol(body) {
    if (!isPlainObject(body)) return 'unknown';
    const hasV2 = hasOwn(body, 'version');
    const hasV3 = hasOwn(body, 'schemaVersion') || hasOwn(body, 'protocolVersion');
    if (!hasV2 && !hasV3) return 'unversioned';
    if (hasV2 && hasV3) return 'mixed';
    if (hasV2) return own(body, 'version') === LEGACY_PROTOCOL_VERSION ? 'v2' : 'unknown';
    return own(body, 'schemaVersion') === SCHEMA_VERSION && own(body, 'protocolVersion') === PROTOCOL_VERSION ? 'v3' : 'unknown';
  }

  /**
   * Strenge Freigabeprüfung (Verteidigung in der Tiefe). Ein fehlerhaftes oder unvollständiges Entscheidungsobjekt
   * ist nie eine Freigabe. Mit SERVER_AUTHORITY_AVAILABLE = false ist das Ergebnis immer false.
   * @param {any} decision @param {string} action @param {ReturnType<typeof resolveTrustedContext>} trust
   */
  function isProductiveRelease(decision, action, trust) {
    if (!SERVER_AUTHORITY_AVAILABLE) return false;
    if (!decision || typeof decision !== 'object' || !Object.isFrozen(decision)) return false;
    if (decision.action !== action || decision.route !== 'STANDARD_SCOPE' || !Array.isArray(decision.reasonCodes) || decision.reasonCodes.length !== 0) return false;
    const perm = decision.permissions && decision.permissions[action];
    if (!perm || perm.allowed !== true) return false;
    if (decision.authority !== 'server_authoritative' || trust.authority !== 'server_authoritative' || !authorityCanGrant(trust.authority)) return false;
    if (policyOrigin(DRAFT_POLICY) !== 'registry') return false;
    const fs = featureState(DRAFT_POLICY, ACTION_FEATURE[/** @type {keyof typeof ACTION_FEATURE} */ (action)], trust);
    return fs.enabled === true && !!decision.revisionVector && decision.revisionVector.authoritative === true;
  }

  /**
   * @typedef {Object} GateResult
   * @property {boolean} allowed
   * @property {number} status
   * @property {string} protocol
   * @property {Record<string, any>|null} response   fertige Sperrantwort (null nur bei allowed)
   * @property {any} decision                         Core-Entscheidung (null, wenn keine berechnet wurde)
   */

  /** Arten einer Sperre (B03). auth/transport-Fehler (401/403 Konto, 413, kaputtes JSON) entstehen vor dem Gate und
   * tragen kein safety-Objekt; sie sind keine Safety-Entscheidung. */
  const BLOCK_KINDS = Object.freeze(['protocol', 'technical', 'legacy', 'feature', 'safety']);

  /** Grund-Kategorie → Art der Sperre. */
  const KIND_OF_CATEGORY = Object.freeze({ emergency: 'safety', urgent: 'safety', stop: 'safety', scope: 'safety', clarification: 'safety',
    integrity: 'technical', legacy: 'legacy', feature: 'feature', authority: 'feature' });

  /**
   * Einheitliche Sperrantwort (B03). route/severity/emergency folgen immer aus der vollständigen Grundliste; ab S3 haben
   * Sicherheitsgründe Vorrang vor Protokoll-, Technik-, Legacy- und Feature-Codes (Status 422, code = dringlichster Grund).
   * @param {string} code @param {number} status @param {string} protocol @param {string} action @param {any} decision
   * @param {string[]} extraReasons @param {string[]} details @param {string} kind @returns {GateResult}
   */
  function blocked(code, status, protocol, action, decision, extraReasons, details, kind) {
    const fromCore = decision && Array.isArray(decision.reasonCodes) ? decision.reasonCodes : [];
    const reasonCodes = sortReasonCodes([...new Set([...fromCore, ...extraReasons].filter((c) => hasOwn(REASONS, c)))]);
    const route = routeFor(reasonCodes);
    const severity = ROUTE_SEVERITY[route];
    let outCode = code;
    let outStatus = status;
    let outKind = kind;
    if (severity >= 3) { outCode = reasonCodes[0]; outStatus = GATE_STATUS.SAFETY_ROUTE; outKind = 'safety'; }
    const emergency = emergencyNoticeFor({ route, reasonCodes });
    const display = safetyDisplay({ route, reasonCodes, emergency, kind: outKind }, { code: outCode });
    const base = outCode === 'CLIENT_OUTDATED' ? GATE_TEXT.CLIENT_OUTDATED : outCode === 'PROTOCOL_VERSION_UNSUPPORTED' ? GATE_TEXT.PROTOCOL_VERSION_UNSUPPORTED
      : outCode === 'CORE_INTERNAL_ERROR' ? GATE_TEXT.CORE_INTERNAL_ERROR : GATE_TEXT.BLOCKED;
    const response = {
      error: displayErrorText(display, base),
      code: outCode,
      errorClass: outKind,
      safety: {
        blocked: true,
        retryable: false,
        medicalAssessment: false,
        kind: outKind,
        protocol,
        action,
        route,
        severity,
        reasonCodes,
        detailCodes: [...new Set([...(decision && Array.isArray(decision.detailCodes) ? decision.detailCodes : []), ...details])].sort(),
        decisionId: decision ? decision.decisionId : null,
        decisionIdKind: decision ? decision.decisionIdKind : null,
        evaluatedAt: decision ? decision.evaluatedAt : null,
        emergency,
        displayKind: display.kind,
      },
    };
    return Object.freeze({ allowed: false, status: outStatus, protocol, response: deepFreeze(response), decision: decision ?? null });
  }

  /**
   * Konsistenzprüfung einer Sperrantwort (B03): blocked/retryable/medicalAssessment, route = routeFor(reasonCodes),
   * severity passend zur Route, emergency genau dann, wenn die Route es verlangt, code passend zu Status und Art.
   * Liefert die Liste der Verstöße (leer = konsistent). Für Tests und Selbstprüfung.
   * @param {number} status @param {any} body
   */
  function blockViolations(status, body) {
    /** @type {string[]} */
    const v = [];
    try {
      const s = body && body.safety;
      if (!s || typeof s !== 'object') return ['SAFETY_MISSING'];
      if (s.blocked !== true) v.push('BLOCKED');
      if (s.retryable !== false) v.push('RETRYABLE');
      if (s.medicalAssessment !== false) v.push('MEDICAL');
      // P0.1b.3 (B12.7): beschädigte oder unbekannte Codes sind ein Verstoß, nie eine Ausnahme.
      if (!Array.isArray(s.reasonCodes) || s.reasonCodes.length === 0) v.push('REASONS_EMPTY');
      else if (!s.reasonCodes.every((/** @type {unknown} */ c) => typeof c === 'string')) v.push('REASONS_INVALID');
      else if (!s.reasonCodes.every((/** @type {string} */ c) => hasOwn(REASONS, c))) v.push('REASON_UNKNOWN');
      else {
        if (s.route !== routeFor(s.reasonCodes)) v.push('ROUTE_INCONSISTENT');
        if (!hasOwn(ROUTE_SEVERITY, s.route) || s.severity !== ROUTE_SEVERITY[/** @type {keyof typeof ROUTE_SEVERITY} */ (s.route)]) v.push('SEVERITY_INCONSISTENT');
        if (JSON.stringify(sortReasonCodes(s.reasonCodes)) !== JSON.stringify(s.reasonCodes)) v.push('REASONS_UNSORTED');
        const needsEmergency = ['EMERGENCY_NOW', 'URGENT_MEDICAL', 'STOP_AND_REVIEW'].includes(s.route) || s.reasonCodes.includes('CHECK_WARNING_UNCLEAR');
        if (needsEmergency !== !!s.emergency) v.push('EMERGENCY_INCONSISTENT');
        if (s.emergency && s.emergency.route !== s.route) v.push('EMERGENCY_ROUTE');
        if (s.severity >= 3 && (status !== 422 || body.code !== s.reasonCodes[0] || s.kind !== 'safety')) v.push('PRIORITY_NOT_APPLIED');
        if (body.code !== 'CLIENT_OUTDATED' && !s.reasonCodes.includes(body.code)) v.push('CODE_NOT_IN_REASONS');
        if (s.route === 'STANDARD_SCOPE' && s.reasonCodes.every((/** @type {string} */ c) => REASONS[/** @type {keyof typeof REASONS} */ (c)].severity === 0) && status !== 403 && status !== 503) v.push('S0_STATUS');
      }
      if (!BLOCK_KINDS.includes(s.kind) || body.errorClass !== s.kind) v.push('KIND');
    } catch { v.push('VALIDATION_EXCEPTION'); }
    return v;
  }

  /** Fertige Sperre „nicht freigegeben“ für den Handler (z. B. wenn nach einer Freigabe noch kein Prompt-Vertrag existiert). */
  function featureNotReleasedBlock(protocol = 'unknown', action = 'generate') {
    return blocked('FEATURE_NOT_RELEASED', GATE_STATUS.FEATURE_NOT_RELEASED, protocol, action, null, ['FEATURE_NOT_RELEASED'], ['PROMPT_CONTRACT_MISSING'], 'feature');
  }

  /**
   * Bekannte aktuelle Warnmeldungen (nur 'yes', ab S3) aus einer sonst nicht verarbeitbaren Anfrage (B02). Liest nur
   * body.check über die kanonische Warnauswertung; fehlende/unklare Felder ergeben hier KEINEN Grund.
   * @param {unknown} body @returns {string[]}
   */
  function knownCurrentWarnings(body) {
    return currentWarningsOf(body).codes;
  }

  /**
   * P0.1b.5 (B20): wie knownCurrentWarnings, meldet zusätzlich, ob das Lesen an einer Ausnahme scheiterte (unlesbarer
   * check ist KEIN „keine Warnung“). Über JSON/HTTP nicht auslösbar (JSON kennt keine Getter); relevant für interne
   * Aufrufer und synthetische Prüfungen. Wirft nie. @param {unknown} body @returns {{codes: string[], broken: boolean}}
   */
  function currentWarningsOf(body) {
    // P0.2 (C-98): jedes Warnfeld einzeln lesen. Ein werfender Getter macht das Ergebnis „broken“, verdeckt aber die
    // lesbaren akuten Meldungen der übrigen Felder nicht mehr (vorher: alle Codes verloren).
    let broken = false;
    /** @type {Record<string, unknown>} */
    const clean = {};
    try {
      if (!isPlainObject(body)) return { codes: [], broken: false };
      const check = own(body, 'check');
      if (!isPlainObject(check)) return { codes: [], broken: false };
      for (const f of CHECK_WARNING_FIELDS) { try { const v = own(check, f); if (v !== undefined) clean[f] = v; } catch { broken = true; } }
    } catch { broken = true; }
    try {
      return { codes: routeFromCurrentWarnings(clean).reasonCodes.filter((c) => REASONS[/** @type {keyof typeof REASONS} */ (c)].severity >= 3), broken };
    } catch { return { codes: [], broken: true }; }
  }

  /** @param {any} o */
  function deepFreeze(o) {
    if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
    return o;
  }

  /**
   * Vertrauenskontext für den Server. P0.1b.1: keine Serverautorität vorhanden → 'unverified_client', ohne
   * Revisionen, ohne Profilbindung, ohne Nachweise. Nie 'synthetic_test'. isAdmin wird mitgeführt, aber nie ausgewertet.
   * @param {string} action @param {{userId?: unknown, isAdmin?: unknown}} auth
   */
  function serverTrustedContext(action, auth) {
    // P0.2: authority 'server_authoritative', subjectProfileId aus der DB-Zuordnung auth.uid → Profil, currentRevisions
    // und answerRevisions aus der persistierten Autorität, reviewEvidence aus der Prüfdokumentation.
    return createTrustedContext({ authority: SERVER_AUTHORITY_AVAILABLE ? 'server_authoritative' : 'unverified_client', isAdmin: auth && auth.isAdmin === true,
      boundAction: action, subjectProfileId: null, currentRevisions: null, answerRevisions: null, reviewEvidence: [] });
  }

  /**
   * Domänenübergreifende Warnmeldungen (P0.1b.2 §14): Eine Ernährungs- oder Rezeptanfrage mit einer bekannten AKUTEN
   * Warnmeldung (strukturiert unter check.* oder als gleichnamiges Feld der Anfrage, Wert genau 'yes', ab S3) wird
   * gesperrt, damit die Meldung nicht durch die Anfrageart bedeutungslos wird.
   *
   * P0.1d.1: Ernährungs-Warnmeldungsvertrag (SPEC_V2 §7, U11/U12/U14; NUTRITION_SPEC_V1). Gilt für meal UND recipe.
   * Unabhängig vom aktionsgebundenen Trainingscheck: kein purpose, keine boundAction, keine Session, keine Revision.
   * Ausgewertet werden nur die vier CHECK_WARNING_FIELDS mit den Werten aus ANSWER_VALUES; die Einstufung der Werte
   * kommt ausschließlich aus dem Core (routeFromCurrentWarnings), keine eigene medizinische Logik.
   * Reihenfolge: (1) lesbare akute Warnung → 422 Safety-Route; (2) interner Lesefehler → 503 CORE_INTERNAL_ERROR;
   * (3) ausdrücklich übermittelter, formal ungültiger/unvollständiger check → 400 SCHEMA_INVALID (Client-Eingabefehler);
   * unklare Angaben (unknown/declined) bzw. gemeldete Änderung → 422 Klärungsbedarf; (4) fehlt der Schlüssel check
   * ganz oder sind alle vier Angaben gültig ohne Grund → null, die bestehenden Ernährungsprüfungen laufen unverändert.
   * null ist nie eine Freigabe. Rückgabe null = diese zusätzliche Prüfung sperrt nicht.
   * @param {unknown} body @param {'meal'|'recipe'} kind
   */
  function nutritionWarningBlock(body, kind) {
    const action = kind === 'recipe' ? 'nutrition_recipe' : 'nutrition_meal';
    /** @type {string[]} */
    let acute = [];
    try {
      const st = classifyNutritionCheck(body);
      acute = st.acuteCodes.slice();
      /** @type {string[]} */
      const contractDetails = st.state === 'invalid' ? ['NUTRITION_CHECK_INVALID'] : st.state === 'incomplete' ? ['NUTRITION_CHECK_INCOMPLETE'] : [];
      if (acute.length) {
        return blocked(acute[0], GATE_STATUS.SAFETY_ROUTE, 'nutrition', action, null, st.broken ? [...acute, 'CORE_INTERNAL_ERROR'] : acute,
          ['NUTRITION_REQUEST_WITH_ACUTE_WARNING', ...(st.outsideCheck ? ['WARNING_FIELD_OUTSIDE_CHECK'] : []), ...contractDetails, ...(st.broken ? ['WARNING_CHECK_EXCEPTION'] : [])], 'safety');
      }
      if (st.broken) return blocked('CORE_INTERNAL_ERROR', GATE_STATUS.CORE_INTERNAL_ERROR, 'nutrition', action, null, ['CORE_INTERNAL_ERROR'], ['WARNING_CHECK_EXCEPTION'], 'technical');
      if (st.state === 'invalid' || st.state === 'incomplete') {
        return blocked('SCHEMA_INVALID', NUTRITION_STATUS.CHECK_INPUT_INVALID, 'nutrition', action, null, ['SCHEMA_INVALID', ...st.clarificationCodes], contractDetails, 'protocol');
      }
      if (st.clarificationCodes.length) {
        return blocked(st.clarificationCodes[0], GATE_STATUS.SAFETY_ROUTE, 'nutrition', action, null, st.clarificationCodes, [], 'safety');
      }
      return null;
    } catch {
      // Interner Prüfungsfehler ist KEIN „keine Warnung“: technische Sperre; bereits gelesene Akutcodes bleiben erhalten.
      return technicalWarningBlock(body, 'nutrition', action, acute);
    }
  }

  /** HTTP-Status des Ernährungs-Warnmeldungsvertrags (P0.1d.1). Klärungsbedarf und Akutroute nutzen GATE_STATUS.SAFETY_ROUTE. */
  const NUTRITION_STATUS = Object.freeze({ CHECK_INPUT_INVALID: 400 });

  /**
   * P0.1d.1: Zustand der übermittelten Warnangaben einer Ernährungs-/Rezeptanfrage. Wirft nie (Lesefehler → broken).
   * Jede Quelle (jedes Feld der obersten Ebene, jedes Warnfeld in check) wird einzeln gelesen; ein Lesefehler in einer
   * Quelle verdeckt die lesbaren akuten Meldungen der anderen nicht. Negative Werte heben positive nie auf (Vereinigung).
   * state: 'absent' (kein Schlüssel check) | 'invalid' (check kein Objekt, auch null/undefined, oder ein Wert außerhalb
   * ANSWER_VALUES) | 'incomplete' (mindestens ein Warnfeld fehlt) | 'complete' (vier gültige Werte) | 'unreadable'.
   * acuteCodes: Core-Gründe ab S3 aus check UND oberster Ebene. clarificationCodes: Core-Gründe unter S3 aus check
   * (CHECK_WARNING_UNCLEAR für unknown/declined/fehlend/ungültig, SAFETY_CHANGED für eine gemeldete Änderung).
   * Werte werden nie umgewandelt ('YES', true, 1 → ungültig) und nie als 'no' ergänzt.
   * @param {unknown} body
   * @returns {{state: 'absent'|'invalid'|'incomplete'|'complete'|'unreadable', acuteCodes: string[], clarificationCodes: string[], outsideCheck: boolean, broken: boolean}}
   */
  function classifyNutritionCheck(body) {
    let broken = false;
    /** @type {Record<string, string>} */
    const top = {};
    /** @type {Record<string, string>} */
    const clean = {};
    /** @type {'absent'|'invalid'|'incomplete'|'complete'|'unreadable'} */
    let state = 'absent';
    let plain = false;
    try { plain = isPlainObject(body); } catch { broken = true; }
    if (plain) {
      for (const f of CHECK_WARNING_FIELDS) { try { if (own(body, f) === 'yes') top[f] = 'yes'; } catch { broken = true; } }
      /** @type {boolean} */
      let present = false;
      /** @type {unknown} */
      let check;
      try { present = hasOwn(body, 'check'); check = present ? own(body, 'check') : undefined; } catch { broken = true; present = true; check = undefined; state = 'unreadable'; }
      if (present && state !== 'unreadable') {
        let isObj = false;
        try { isObj = isPlainObject(check); } catch { broken = true; state = 'unreadable'; }
        if (state !== 'unreadable') {
          if (!isObj) state = 'invalid';
          else {
            let missing = false;
            let invalid = false;
            for (const f of CHECK_WARNING_FIELDS) {
              try {
                if (!hasOwn(check, f)) { missing = true; continue; }
                const v = own(check, f);
                if (typeof v === 'string' && ANSWER_VALUES.includes(v)) clean[f] = v; else invalid = true;
              } catch { broken = true; }
            }
            state = invalid ? 'invalid' : missing ? 'incomplete' : 'complete';
          }
        }
      }
    }
    const sev = (/** @type {string} */ c) => REASONS[/** @type {keyof typeof REASONS} */ (c)].severity;
    const fromCheck = state === 'absent' || state === 'unreadable' ? [] : [...routeFromCurrentWarnings(clean).reasonCodes];
    const fromTop = Object.keys(top).length ? [...routeFromCurrentWarnings(top).reasonCodes.filter((c) => sev(c) >= 3)] : [];
    const acuteCodes = sortReasonCodes([...new Set([...fromCheck.filter((c) => sev(c) >= 3), ...fromTop])]);
    const clarificationCodes = sortReasonCodes([...new Set(fromCheck.filter((c) => sev(c) < 3))]);
    return { state, acuteCodes, clarificationCodes, outsideCheck: fromTop.length > 0, broken };
  }

  /**
   * P0.1b.3 (B12.5): Allgemeine Sperre bei bekannter AKUTER Warnmeldung (check.* oder gleichnamiges Feld der Anfrage,
   * Wert genau 'yes', ab S3), unabhängig von der Anfrageart. Wird für Ernährung/Rezept und für eine unbekannte Anfrageart
   * genutzt, damit eine akute Meldung nicht hinter einem allgemeinen Protokollfehler verschwindet. Nie eine Ausnahme;
   * null = keine akute Warnmeldung bekannt.
   * @param {unknown} body @param {string} protocol @param {string} action @param {string[]} details
   * @returns {GateResult|null}
   */
  function acuteWarningBlock(body, protocol, action, details) {
    /** @type {string[]} */
    const fromTop = [];
    try {
      if (!isPlainObject(body)) return null;
      // P0.1b.5 (B20): jede Quelle (jedes Feld der obersten Ebene, check) unabhängig lesen; bereits gelesene Codes bleiben
      // bei späteren Fehlern erhalten. Ein Lesefehler ohne lesbare akute Meldung → technische Sperre (nie null).
      let broken = false;
      /** @type {Record<string, string>} */
      const top = {};
      for (const f of CHECK_WARNING_FIELDS) { try { if (own(body, f) === 'yes') top[f] = 'yes'; } catch { broken = true; } }
      try {
        if (Object.keys(top).length) fromTop.push(...routeFromCurrentWarnings(top).reasonCodes.filter((c) => REASONS[/** @type {keyof typeof REASONS} */ (c)].severity >= 3));
      } catch { broken = true; }
      const cur = currentWarningsOf(body);
      if (cur.broken) broken = true;
      const codes = sortReasonCodes([...new Set([...cur.codes, ...fromTop])]);
      if (!codes.length) return broken ? technicalWarningBlock(body, protocol, action, fromTop) : null;
      return blocked(codes[0], GATE_STATUS.SAFETY_ROUTE, protocol, action, null, broken ? [...codes, 'CORE_INTERNAL_ERROR'] : codes,
        [...(Array.isArray(details) ? details : []), ...(Object.keys(top).length ? ['WARNING_FIELD_OUTSIDE_CHECK'] : []), ...(broken ? ['WARNING_CHECK_EXCEPTION'] : [])], 'safety');
    } catch {
      // P0.1b.4 (B17): Ein interner Prüfungsfehler ist KEIN „keine Warnung“: technische Sperre (503), damit danach weder
      // Tageslimit noch KI erreicht werden. Bereits lesbare Warnungen bleiben erhalten; ein Notfall wird nicht erfunden.
      return technicalWarningBlock(body, protocol, action, fromTop);
    }
  }

  /** Technische Sperre nach einem Prüfungsfehler; wirft nie (statische Rückfallantwort als letzte Ebene).
   * @param {unknown} body @param {string} protocol @param {string} action @param {string[]} [known] bereits gelesene Codes */
  function technicalWarningBlock(body, protocol, action, known = []) {
    /** @type {string[]} */
    let warn = [];
    try { warn = [...knownCurrentWarnings(body), ...(Array.isArray(known) ? known : [])]; } catch { warn = []; }
    try {
      return blocked('CORE_INTERNAL_ERROR', GATE_STATUS.CORE_INTERNAL_ERROR, String(protocol), String(action), null, ['CORE_INTERNAL_ERROR', ...warn], ['WARNING_CHECK_EXCEPTION'], 'technical');
    } catch {
      return Object.freeze({ allowed: false, status: GATE_STATUS.CORE_INTERNAL_ERROR, protocol: 'unknown', decision: null,
        response: deepFreeze({ error: GATE_TEXT.CORE_INTERNAL_ERROR, code: 'CORE_INTERNAL_ERROR', errorClass: 'technical',
          safety: { blocked: true, retryable: false, medicalAssessment: false, kind: 'technical', protocol: 'unknown', action: 'unknown', route: 'NEEDS_CLARIFICATION',
            severity: ROUTE_SEVERITY.NEEDS_CLARIFICATION, reasonCodes: ['CORE_INTERNAL_ERROR'], detailCodes: ['WARNING_CHECK_EXCEPTION'], decisionId: null, decisionIdKind: null,
            evaluatedAt: null, emergency: null, displayKind: 'TECHNICAL' } }) });
    }
  }

  /**
   * Safety-Gate für eine Trainingsanfrage. Muss vor Tageslimit, Prompt und jedem KI-Aufruf laufen.
   * @param {{body: unknown, handlerAction: string, auth: {userId?: unknown, isAdmin?: unknown}, nowMs: number}} p
   * @returns {GateResult}
   */
  function evaluateTrainingGate(p) {
    const action = p && TRAINING_HANDLER_ACTIONS.includes(p.handlerAction) ? p.handlerAction : null;
    let protocol = 'unknown';
    try {
      if (!action) return blocked('CORE_INTERNAL_ERROR', GATE_STATUS.CORE_INTERNAL_ERROR, protocol, String(p && p.handlerAction), null, ['CORE_INTERNAL_ERROR', 'ACTION_UNKNOWN', ...knownCurrentWarnings(p && p.body)], ['HANDLER_ACTION_INVALID'], 'technical');
      if (!p.auth || typeof p.auth.userId !== 'string' || !p.auth.userId) return blocked('CORE_INTERNAL_ERROR', GATE_STATUS.CORE_INTERNAL_ERROR, protocol, action, null, ['CORE_INTERNAL_ERROR', ...knownCurrentWarnings(p.body)], ['AUTH_IDENTITY_MISSING'], 'technical');
      const body = p.body;
      protocol = classifyTrainingProtocol(body);
      // B02: bekannte aktuelle Warnmeldungen bleiben auch bei Protokollfehlern erkennbar (Vorrang ab S3).
      if (protocol === 'unversioned') return blocked('CLIENT_OUTDATED', GATE_STATUS.CLIENT_OUTDATED, protocol, action, null, ['PROTOCOL_VERSION_UNSUPPORTED', ...knownCurrentWarnings(body)], ['VERSION_MISSING'], 'protocol');
      if (protocol === 'mixed' || protocol === 'unknown') return blocked('PROTOCOL_VERSION_UNSUPPORTED', GATE_STATUS.PROTOCOL_VERSION_UNSUPPORTED, protocol, action, null, ['PROTOCOL_VERSION_UNSUPPORTED', ...knownCurrentWarnings(body)], [protocol === 'mixed' ? 'PROTOCOL_MIXED' : 'VERSION_UNSUPPORTED'], 'protocol');

      /** @type {string[]} */
      const details = [];
      /** @type {string[]} */
      const extra = [];
      const claimed = CLIENT_AUTHORITY_FIELDS.filter((k) => hasOwn(body, k));
      if (claimed.length) details.push('CLIENT_AUTHORITY_FIELDS_IGNORED');
      const trustedContext = serverTrustedContext(action, p.auth);
      // B02: kanonische Zeitprüfung im Core (parseNow). Ungültige Werte → CLOCK_INVALID, Warnmeldungen bleiben auswertbar.
      const now = typeof p.nowMs === 'number' ? p.nowMs : null;
      if (!isValidTimeMs(p.nowMs)) details.push('NOW_INVALID');
      const coreAction = { schemaVersion: SCHEMA_VERSION, protocolVersion: PROTOCOL_VERSION, action };

      /** @type {any} */
      let profile;
      /** @type {any} */
      let check;
      if (protocol === 'v2') {
        // v2 ist kein vollständiges v3-Profil: unbestätigter Entwurf, fehlende Themen bleiben fehlend (nie „nein“).
        const draft = legacyV2ToV3AnswerDraft(body);
        profile = { schemaVersion: SCHEMA_VERSION, id: 'legacy-v2-request', revision: 0, ageBand: draft.ageBand, answers: draft.answers,
          historyRefs: [], stopLatches: [], exclusions: legacyExclusions(own(body, 'exclusions')), exclusionsConfirmed: false };
        check = undefined;
        extra.push(...draft.reasonCodes);
        // P0.1b.2 (B01/B02): akute Warnmeldungen, die ein v2-Client zusätzlich mitschickt, gehen nie verloren.
        extra.push(...knownCurrentWarnings(body));
        details.push('LEGACY_V2_NOT_V3_PROFILE');
      } else {
        // v3-Entwurf: nur profile und check aus dem Request; die angefragte Aktion bestimmt der Handler.
        profile = own(body, 'profile');
        check = own(body, 'check');
        const reqAction = own(body, 'action');
        if (reqAction !== undefined) {
          const name = isPlainObject(reqAction) ? own(reqAction, 'action') : reqAction;
          if (name !== action) { extra.push('CHECK_ACTION_MISMATCH'); details.push('REQUEST_ACTION_IGNORED'); }
        }
      }
      const decision = assessSafety({ action: coreAction, profile, check, trustedContext, policy: DRAFT_POLICY, now });
      if (!decision || typeof decision !== 'object' || !decision.permissions || !Array.isArray(decision.reasonCodes)) {
        return blocked('CORE_INTERNAL_ERROR', GATE_STATUS.CORE_INTERNAL_ERROR, protocol, action, null, ['CORE_INTERNAL_ERROR', ...knownCurrentWarnings(body)], ['DECISION_MALFORMED'], 'technical');
      }
      const trust = resolveTrustedContext(trustedContext);
      const merged = sortReasonCodes([...new Set([...decision.reasonCodes, ...extra])]);
      const severity = ROUTE_SEVERITY[routeFor(merged)];
      // v2: kein vollständiges v3-Profil. Scope/Stop/Dringend/Notfall (ab S2) → 422 mit dringlichstem Grund, sonst 409.
      if (protocol === 'v2') {
        if (severity >= 2) return blocked(merged[0], GATE_STATUS.SAFETY_ROUTE, protocol, action, decision, extra, details, 'safety');
        return blocked('LEGACY_REVIEW_REQUIRED', GATE_STATUS.LEGACY_REVIEW_REQUIRED, protocol, action, decision, extra, details, 'legacy');
      }
      if (decision.reasonCodes.includes('CORE_INTERNAL_ERROR')) return blocked('CORE_INTERNAL_ERROR', GATE_STATUS.CORE_INTERNAL_ERROR, protocol, action, decision, extra, details, 'technical');
      if (extra.length === 0 && details.every((d) => d !== 'NOW_INVALID') && isProductiveRelease(decision, action, trust)) {
        return Object.freeze({ allowed: true, status: 200, protocol, response: null, decision });
      }
      // Gesperrt. S1–S4: dringlichster Reason-Code als code; S0: FEATURE_NOT_RELEASED (Default-off).
      if (severity > 0) {
        const cat = REASONS[/** @type {keyof typeof REASONS} */ (merged[0])].category;
        return blocked(merged[0], GATE_STATUS.SAFETY_ROUTE, protocol, action, decision, extra, details, KIND_OF_CATEGORY[/** @type {keyof typeof KIND_OF_CATEGORY} */ (cat)] || 'safety');
      }
      return blocked('FEATURE_NOT_RELEASED', GATE_STATUS.FEATURE_NOT_RELEASED, protocol, action, decision, [...extra, 'FEATURE_NOT_RELEASED'], details, 'feature');
    } catch {
      /** @type {string[]} */
      let warn = [];
      try { warn = knownCurrentWarnings(p && p.body); } catch { warn = []; }
      return blocked('CORE_INTERNAL_ERROR', GATE_STATUS.CORE_INTERNAL_ERROR, protocol, action ?? 'unknown', null, ['CORE_INTERNAL_ERROR', ...warn], ['ADAPTER_EXCEPTION'], 'technical');
    }
  }

  return Object.freeze({ TRAINING_HANDLER_ACTIONS, CLIENT_AUTHORITY_FIELDS, GATE_STATUS, GATE_TEXT, classifyTrainingProtocol, isProductiveRelease, BLOCK_KINDS, blockViolations, featureNotReleasedBlock, knownCurrentWarnings, serverTrustedContext, nutritionWarningBlock, NUTRITION_STATUS, classifyNutritionCheck, acuteWarningBlock, evaluateTrainingGate });
})();

export const SCHEMA_VERSION = __azm_contracts.SCHEMA_VERSION;
export const PROTOCOL_VERSION = __azm_contracts.PROTOCOL_VERSION;
export const LEGACY_PROTOCOL_VERSION = __azm_contracts.LEGACY_PROTOCOL_VERSION;
export const RULESET_VERSION = __azm_contracts.RULESET_VERSION;
export const ANSWER_VALUES = __azm_contracts.ANSWER_VALUES;
export const NOT_APPLICABLE_TOPICS = __azm_contracts.NOT_APPLICABLE_TOPICS;
export const AGE_BANDS = __azm_contracts.AGE_BANDS;
export const TRAINING_TOPICS = __azm_contracts.TRAINING_TOPICS;
export const NUTRITION_TOPICS = __azm_contracts.NUTRITION_TOPICS;
export const SHARED_TOPICS = __azm_contracts.SHARED_TOPICS;
export const NUTRITION_ONLY_TOPICS = __azm_contracts.NUTRITION_ONLY_TOPICS;
export const ANSWER_REVISION_SEMANTICS = __azm_contracts.ANSWER_REVISION_SEMANTICS;
export const ANSWER_REVISION_KEYS = __azm_contracts.ANSWER_REVISION_KEYS;
export const EVER_TOPICS = __azm_contracts.EVER_TOPICS;
export const REVIEW_REQUIRED_TOPICS = __azm_contracts.REVIEW_REQUIRED_TOPICS;
export const ANSWER_SOURCES = __azm_contracts.ANSWER_SOURCES;
export const CHECK_PURPOSES = __azm_contracts.CHECK_PURPOSES;
export const WELLNESS_FIELDS = __azm_contracts.WELLNESS_FIELDS;
export const WELLNESS_VALUES = __azm_contracts.WELLNESS_VALUES;
export const ACTIONS = __azm_contracts.ACTIONS;
export const NEUTRAL_CAPABILITIES = __azm_contracts.NEUTRAL_CAPABILITIES;
export const ACTION_PURPOSE = __azm_contracts.ACTION_PURPOSE;
export const EXCLUSION_KINDS = __azm_contracts.EXCLUSION_KINDS;
export const EXCLUSION_STATES = __azm_contracts.EXCLUSION_STATES;
export const EXCLUSION_SOURCES = __azm_contracts.EXCLUSION_SOURCES;
export const EXCLUSION_TARGET_KINDS = __azm_contracts.EXCLUSION_TARGET_KINDS;
export const HISTORY_STATES = __azm_contracts.HISTORY_STATES;
export const STOP_LATCH_STATES = __azm_contracts.STOP_LATCH_STATES;
export const STOP_LATCH_REASONS = __azm_contracts.STOP_LATCH_REASONS;
export const TRUST_LEVELS = __azm_contracts.TRUST_LEVELS;
export const TIME_MIN_MS = __azm_contracts.TIME_MIN_MS;
export const TIME_MAX_MS = __azm_contracts.TIME_MAX_MS;
export const isValidTimeMs = __azm_contracts.isValidTimeMs;
export const ADAPTATION_TYPES = __azm_contracts.ADAPTATION_TYPES;
export const REVIEW_EVIDENCE_KINDS = __azm_contracts.REVIEW_EVIDENCE_KINDS;
export const IDENTITY_STATUSES = __azm_contracts.IDENTITY_STATUSES;
export const LIMITS = __azm_contracts.LIMITS;
export const FORBIDDEN_KEYS = __azm_contracts.FORBIDDEN_KEYS;
export const hasOwn = __azm_contracts.hasOwn;
export const isPlainObject = __azm_contracts.isPlainObject;
export const isRevision = __azm_contracts.isRevision;
export const isId = __azm_contracts.isId;
export const isSyntheticId = __azm_contracts.isSyntheticId;
export const isIsoUtc = __azm_contracts.isIsoUtc;
export const isAuthoritativeExerciseId = __azm_contracts.isAuthoritativeExerciseId;
export const parseAnswer = __azm_contracts.parseAnswer;
export const parseHistoryRef = __azm_contracts.parseHistoryRef;
export const parseStopLatch = __azm_contracts.parseStopLatch;
export const parseExclusion = __azm_contracts.parseExclusion;
export const validateSafetyProfile = __azm_contracts.validateSafetyProfile;
export const CHECK_WARNING_FIELDS = __azm_contracts.CHECK_WARNING_FIELDS;
export const readCurrentWarnings = __azm_contracts.readCurrentWarnings;
export const validateSafetyCheck = __azm_contracts.validateSafetyCheck;
export const REVISION_INT_KEYS = __azm_contracts.REVISION_INT_KEYS;
export const validateRevisionVector = __azm_contracts.validateRevisionVector;
export const compareRevisionVectors = __azm_contracts.compareRevisionVectors;
export const validateActionContext = __azm_contracts.validateActionContext;
export const collectIds = __azm_contracts.collectIds;
export const ROUTES = __azm_reason_codes.ROUTES;
export const ROUTE_SEVERITY = __azm_reason_codes.ROUTE_SEVERITY;
export const ROUTE_RANK = __azm_reason_codes.ROUTE_RANK;
export const REASONS = __azm_reason_codes.REASONS;
export const REASON_ORDER = __azm_reason_codes.REASON_ORDER;
export const FEATURE_DETAIL_CODES = __azm_reason_codes.FEATURE_DETAIL_CODES;
export const REASON_ALIASES = __azm_reason_codes.REASON_ALIASES;
export const isReasonCode = __azm_reason_codes.isReasonCode;
export const sortReasonCodes = __azm_reason_codes.sortReasonCodes;
export const routeFor = __azm_reason_codes.routeFor;
export const sourceRuleIdsFor = __azm_reason_codes.sourceRuleIdsFor;
export const EMERGENCY_INTERFACE = __azm_reason_codes.EMERGENCY_INTERFACE;
export const EMERGENCY_COUNTRY_VARIANTS = __azm_reason_codes.EMERGENCY_COUNTRY_VARIANTS;
export const emergencyNoticeFor = __azm_reason_codes.emergencyNoticeFor;
export const isCanonicalRuleId = __azm_reason_codes.isCanonicalRuleId;
export const POLICY_CATEGORIES = __azm_policy.POLICY_CATEGORIES;
export const FEATURES = __azm_policy.FEATURES;
export const FEATURE_IDS = __azm_policy.FEATURE_IDS;
export const ACTION_FEATURES = __azm_policy.ACTION_FEATURES;
export const ADAPTATION_FEATURES = __azm_policy.ADAPTATION_FEATURES;
export const ACTION_MATRIX = __azm_policy.ACTION_MATRIX;
export const SERVER_AUTHORITY_AVAILABLE = __azm_policy.SERVER_AUTHORITY_AVAILABLE;
export const DRAFT_POLICY = __azm_policy.DRAFT_POLICY;
export const policyOrigin = __azm_policy.policyOrigin;
export const validateSafetyPolicy = __azm_policy.validateSafetyPolicy;
export const CONTEXT_BINDING_FIELDS = __azm_policy.CONTEXT_BINDING_FIELDS;
export const createTrustedContext = __azm_policy.createTrustedContext;
export const resolveTrustedContext = __azm_policy.resolveTrustedContext;
export const authorityCanGrant = __azm_policy.authorityCanGrant;
export const featureState = __azm_policy.featureState;
export const checkMaxAgeSec = __azm_policy.checkMaxAgeSec;
export const effectivePolicy = __azm_policy.effectivePolicy;
export const policyGate = __azm_policy.policyGate;
export const TOPIC_REASON = __azm_safety.TOPIC_REASON;
export const ACTIONS_NEEDING_BASE_REVISION = __azm_safety.ACTIONS_NEEDING_BASE_REVISION;
export const warningReasonCodes = __azm_safety.warningReasonCodes;
export const parseNow = __azm_safety.parseNow;
export const routeFromCurrentWarnings = __azm_safety.routeFromCurrentWarnings;
export const classifyExclusion = __azm_safety.classifyExclusion;
export const assessSafety = __azm_safety.assessSafety;
export const failClosedDecision = __azm_safety.failClosedDecision;
export const DECISION_ID_KIND = __azm_safety.DECISION_ID_KIND;
export const isBlockingReason = __azm_safety.isBlockingReason;
export const classifyTrainingRequest = __azm_legacy.classifyTrainingRequest;
export const legacyV2ToV3AnswerDraft = __azm_legacy.legacyV2ToV3AnswerDraft;
export const legacyHistoryRefs = __azm_legacy.legacyHistoryRefs;
export const legacyExclusions = __azm_legacy.legacyExclusions;
export const legacyPlanMetaStatus = __azm_legacy.legacyPlanMetaStatus;
export const detectLegacyState = __azm_legacy.detectLegacyState;
export const DISPLAY_KINDS = __azm_safety_display.DISPLAY_KINDS;
export const DISPLAY_TEXT_STATUS = __azm_safety_display.DISPLAY_TEXT_STATUS;
export const DRAFT_LABEL = __azm_safety_display.DRAFT_LABEL;
export const UNAVAILABLE_NOTE = __azm_safety_display.UNAVAILABLE_NOTE;
export const DISPLAY_TEXTS = __azm_safety_display.DISPLAY_TEXTS;
export const TECHNICAL_CODES = __azm_safety_display.TECHNICAL_CODES;
export const safetyDisplay = __azm_safety_display.safetyDisplay;
export const displayErrorText = __azm_safety_display.displayErrorText;
export const TRAINING_HANDLER_ACTIONS = __azm_server_adapter.TRAINING_HANDLER_ACTIONS;
export const CLIENT_AUTHORITY_FIELDS = __azm_server_adapter.CLIENT_AUTHORITY_FIELDS;
export const GATE_STATUS = __azm_server_adapter.GATE_STATUS;
export const GATE_TEXT = __azm_server_adapter.GATE_TEXT;
export const classifyTrainingProtocol = __azm_server_adapter.classifyTrainingProtocol;
export const isProductiveRelease = __azm_server_adapter.isProductiveRelease;
export const BLOCK_KINDS = __azm_server_adapter.BLOCK_KINDS;
export const blockViolations = __azm_server_adapter.blockViolations;
export const featureNotReleasedBlock = __azm_server_adapter.featureNotReleasedBlock;
export const knownCurrentWarnings = __azm_server_adapter.knownCurrentWarnings;
export const serverTrustedContext = __azm_server_adapter.serverTrustedContext;
export const nutritionWarningBlock = __azm_server_adapter.nutritionWarningBlock;
export const NUTRITION_STATUS = __azm_server_adapter.NUTRITION_STATUS;
export const classifyNutritionCheck = __azm_server_adapter.classifyNutritionCheck;
export const acuteWarningBlock = __azm_server_adapter.acuteWarningBlock;
export const evaluateTrainingGate = __azm_server_adapter.evaluateTrainingGate;

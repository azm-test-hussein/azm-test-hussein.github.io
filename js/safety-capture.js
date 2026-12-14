// AZM 2.0 P0.1c.2 / P0.1c.2.1 – Datenbaustein für die künftige Safety-Erfassung (rein, ohne Oberfläche).
//
// P0.1c.2.1 (AZM_P0_1C_SAFETY_UI_SPEC_V3.md):
//  * B8: Jeder Entwurf und jedes Warnereignis ist an einen Benutzerkontext gebunden (accountKey + contextGeneration).
//    Eingaben/Bestätigungen mit fremdem oder veraltetem Kontext werden abgelehnt und liefern KEIN Warnereignis; ein
//    Warnereignis wird nur in die Aufbewahrung desselben accountKey übernommen.
//  * B9: Ein ungültiges aktuelles Profil (validateSafetyProfile(...).ok !== true) bindet nie, auch bei lesbarer id/revision.
//  * B10: Neben id/revision wird der Inhalt über eine deterministische kanonische JSON-Form verglichen (sortierte
//    Schlüssel; KEIN kryptografischer Schutz, nur Erkennung abweichender Daten).
//  * B11: Öffentliche Funktionen werfen nicht. Unlesbare Warnangaben werden als technischer Fehler gemeldet (nie als
//    „keine Meldung“), lesbare bleiben erhalten. Ergebnisse teilen keine Referenzen mit Eingaben.
//  * B12: Kein globaler Zustand; Idempotenz regelt der Aufrufer über draftId/checkId (Store-Vertrag).
//  * B13: openedAt und Meldezeit sind getrennt. Ohne gültige Uhr bleibt die Meldezeit null (nie erfunden), mit
//    technischem Hinweis; eine Bestätigung ist dann nicht möglich.
//
// Grundsätze (AZM_P0_1C_SAFETY_UI_SPEC_V2.md):
//  * Keine eigene Sicherheitslogik: Verträge, Validatoren, Warnauswertung und Aufbewahrung kommen ausschließlich aus dem
//    AZM Safety Core, der beim Erzeugen übergeben wird (App: das von js/safety-gate.js geladene Browser-Bündel; Tests:
//    die kanonischen Core-Module). Dieses Modul lädt den Core NICHT selbst (safety-gate.js bleibt einziger Lader des Bündels).
//  * Rein: kein Speicher, kein localStorage, kein Netz, keine Cloud, keine KI, keine Uhr und kein Zufall außer den
//    injizierten Funktionen now() und newId(). Eingaben werden nie verändert, alle Ergebnisse sind eingefroren.
//  * Fehlend ist nie „nein“. Keine Vorauswahl, keine automatische Bestätigung, keine Ableitung aus dem Geschlecht.
//  * Frühere Angaben sind nur Hinweise (priors). Ein früheres false/none/not_applicable/leere Liste wird höchstens als
//    historische Information gezeigt und nie zu einer Antwort.
//  * Eine positive Angabe verschwindet nie durch eine spätere negative: sie bleibt als ungeklärter Verlaufseintrag.
//  * Keine Auflösung von Stop-Sperren, keine Rücknahme von Ausschlüssen, keine Konfliktcodes (serverabgeleitet), keine
//    Review-Nachweise, keine Serverautorität. Browser-Antworten tragen source 'client_unverified' und gelten im Core
//    deshalb nie als bestätigt.
//  * Akute Meldung (ein ausdrückliches 'yes' in einem Warnfeld) bleibt erhalten – auch bei fehlenden Feldern, Abbruch,
//    beschädigten übrigen Daten oder einer späteren negativen Antwort. Die Einstufung macht der Core.

/** Kennungen der Rückgabeverträge (für Tests und Bericht). */
export const CAPTURE_VERSION = 'azm-safety-capture-p0.1c.2.2';
export const PROFILE_DRAFT_KIND = 'azm_safety_profile_draft';
export const CHECK_DRAFT_KIND = 'azm_safety_check_draft';
/** §12: freiwilliger lokaler Warnentwurf (ohne Zweck, ohne Aktion, ohne Profil, ohne Session; nie bestätigbar). */
export const WARNING_DRAFT_KIND = 'azm_safety_warning_draft';
/** Kontextgebundenes Warnereignis (B8). */
export const WARNING_EVENT_KIND = 'azm_safety_warning_event';
/** Art der kanonischen Inhaltsform (B10): deterministisch, NICHT kryptografisch. */
export const CONTENT_SNAPSHOT_KIND = 'canonical-json-sorted-keys-plain-compare';
export const WARNING_SOURCE_NAME = 'safety_capture';
/** Quelle aller in der App erfassten Antworten. Der Core zählt sie nie als bestätigt (nur user_confirmed/synthetic). */
export const CAPTURE_ANSWER_SOURCE = 'client_unverified';
/** Präfix der Sicherheits-Session-Referenz, wie in store.startSession/coach.js: `session-${active.id}`. */
export const SESSION_REF_PREFIX = 'session-';

/** Fehler-/Hinweiscodes dieses Bausteins (keine Reason-Codes des Core, keine Sicherheitsentscheidung). */
export const CAPTURE_CODES = Object.freeze({
  ACCOUNT_INVALID: 'ACCOUNT_INVALID', ACCOUNT_MISMATCH: 'ACCOUNT_MISMATCH', CLOCK_INVALID: 'CLOCK_INVALID',
  ID_GENERATOR_INVALID: 'ID_GENERATOR_INVALID', BASE_PROFILE_INVALID: 'BASE_PROFILE_INVALID', BASE_UNREADABLE: 'BASE_UNREADABLE',
  DRAFT_INVALID: 'DRAFT_INVALID', DRAFT_NOT_OPEN: 'DRAFT_NOT_OPEN', DRAFT_STALE: 'DRAFT_STALE', PROFILE_MISMATCH: 'PROFILE_MISMATCH',
  PROFILE_MISSING: 'PROFILE_MISSING', KEY_UNKNOWN: 'KEY_UNKNOWN', VALUE_INVALID: 'VALUE_INVALID', INCOMPLETE: 'INCOMPLETE',
  HISTORY_LIMIT: 'HISTORY_LIMIT', EXCLUSION_LIMIT: 'EXCLUSION_LIMIT', RESULT_INVALID: 'RESULT_INVALID',
  ACTION_INVALID: 'ACTION_INVALID', SESSION_REQUIRED: 'SESSION_REQUIRED', SESSION_FORBIDDEN: 'SESSION_FORBIDDEN',
  SESSION_INVALID: 'SESSION_INVALID', SESSION_MISMATCH: 'SESSION_MISMATCH', CHECK_UNBINDABLE: 'CHECK_UNBINDABLE',
  DUPLICATE_CHECK: 'DUPLICATE_CHECK', FIELD_UNKNOWN: 'FIELD_UNKNOWN',
  LOCAL_PRIOR_CONFLICT: 'LOCAL_PRIOR_CONFLICT', PRIOR_POSITIVE_RETAINED: 'PRIOR_POSITIVE_RETAINED',
  AGE_60_PLUS_AMBIGUOUS: 'AGE_60_PLUS_AMBIGUOUS', LEGACY_FALSE_NOT_ADOPTED: 'LEGACY_FALSE_NOT_ADOPTED',
  LEGACY_NEGATIVE_NOT_ADOPTED: 'LEGACY_NEGATIVE_NOT_ADOPTED',
  // P0.1c.2.1
  CONTEXT_REQUIRED: 'CONTEXT_REQUIRED', CONTEXT_STALE: 'CONTEXT_STALE', CURRENT_PROFILE_INVALID: 'CURRENT_PROFILE_INVALID',
  PROFILE_CONTENT_CHANGED: 'PROFILE_CONTENT_CHANGED', CLOCK_INCONSISTENT: 'CLOCK_INCONSISTENT', INTERNAL_ERROR: 'INTERNAL_ERROR',
  WARNING_DRAFT_NOT_CONFIRMABLE: 'WARNING_DRAFT_NOT_CONFIRMABLE', EVENT_INVALID: 'EVENT_INVALID', EVENT_UNREADABLE: 'EVENT_UNREADABLE',
});
const C = CAPTURE_CODES;

/** Core-Exporte, ohne die der Baustein nicht arbeitet (fehlt einer → Erzeugung schlägt fehl, nichts wird geraten). */
export const REQUIRED_CORE_EXPORTS = Object.freeze(['SCHEMA_VERSION', 'ANSWER_VALUES', 'AGE_BANDS', 'TRAINING_TOPICS', 'NUTRITION_TOPICS',
  'SHARED_TOPICS', 'CHECK_WARNING_FIELDS', 'WELLNESS_FIELDS', 'WELLNESS_VALUES', 'ACTIONS', 'ACTION_PURPOSE', 'ACTION_MATRIX', 'LIMITS',
  'isId', 'isRevision', 'isValidTimeMs', 'validateSafetyProfile', 'validateSafetyCheck', 'legacyV2ToV3AnswerDraft',
  'legacyHistoryRefs', 'legacyExclusions', 'retainWarnings', 'localWarningState']);

/** @param {any} o @returns {any} */
function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
  return o;
}
/** Tiefe Kopie über JSON (nur Plain-Daten). Wirft bei unlesbaren Daten – Aufrufer fangen ab. @param {any} v */
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
/** @param {unknown} o @param {string} k */
const own = (o, k) => (o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k) ? /** @type {any} */ (o)[k] : undefined);
/** @param {unknown} v */
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** @param {unknown} v */
const validAccount = (v) => typeof v === 'string' && v.length >= 1 && v.length <= 200;
/** @param {string[]} errors @param {Record<string, unknown>} [extra] */
const fail = (errors, extra = {}) => deepFreeze({ ok: false, errors: [...new Set(errors)], ...extra });
/** Kontextgeneration: nicht-negative sichere Ganzzahl (vom Aufrufer bei jedem Kontextwechsel erhöht). @param {unknown} v */
const validGeneration = (v) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/**
 * B10: Deterministische kanonische JSON-Form (Objektschlüssel sortiert, Array-Reihenfolge bleibt). Nur für JSON-Daten;
 * wirft bei nicht serialisierbaren Daten (Zyklen, werfende Getter) – Aufrufer fangen ab. Kein Hash, keine Kryptografie.
 * @param {unknown} v @returns {string}
 */
export function canonicalJson(v) {
  /** @param {any} x @returns {any} */
  const sortKeys = (x) => Array.isArray(x) ? x.map(sortKeys)
    : x !== null && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sortKeys(x[k])])) : x;
  const s = JSON.stringify(v);
  if (s === undefined) throw new Error('nicht serialisierbar');
  return JSON.stringify(sortKeys(JSON.parse(s)));
}

/**
 * Platzhalter für eine unlesbare Warnangabe in der Aufbewahrung. Form wie der Platzhalter des Core aus P0.1b.4/P0.1b.5
 * (client-adapter: unreadable: true, reasonCodes: []), den der Core als technischen Fehler wertet (nie als „nein“).
 * Keine eigene Einstufung. @param {string|null} checkId @param {string|null} retainedAt
 */
const unreadablePlaceholder = (checkId, retainedAt) => ({ kind: 'local_unverified_warning', authoritative: false, medicalClearance: false,
  source: 'unreadable', unreadable: true, checkId, capturedAt: null, reasonCodes: [], retainedAt });

/**
 * B8/B11: Warnereignis in eine Aufbewahrungsliste übernehmen – rein, ohne Speicher, wirft nie.
 * - Eingabeliste wird eintragsweise über JSON kopiert (keine geteilten Referenzen, Eingaben werden weder verändert
 *   noch eingefroren); ein unkopierbarer Eintrag wird zum Platzhalter (technischer Fehler), nie entfernt.
 * - Nur Ereignisse mit event.accountKey === accountKey werden übernommen (ACCOUNT_MISMATCH sonst, Liste unverändert).
 * - Lesbare Felder gehen über core.retainWarnings (Einstufung allein im Core), Unlesbares als Platzhalter.
 * @param {any} core @param {unknown} existing @param {unknown} event @param {unknown} accountKey @param {unknown} nowMs
 */
export function retainEventInto(core, existing, event, accountKey, nowMs) {
  const retainedAt = (() => { try { return core.isValidTimeMs(nowMs) ? new Date(/** @type {number} */ (nowMs)).toISOString() : null; } catch { return null; } })();
  /** @type {any[]} */
  const copy = [];
  let copyError = false;
  try {
    if (Array.isArray(existing)) {
      const n = existing.length;
      for (let i = 0; i < n; i++) { try { copy.push(clone(existing[i])); } catch { copy.push(unreadablePlaceholder(null, retainedAt)); copyError = true; } }
    } else if (existing !== undefined && existing !== null) { try { copy.push(clone(existing)); } catch { copy.push(unreadablePlaceholder(null, retainedAt)); copyError = true; } }
  } catch { copy.length = 0; copy.push(unreadablePlaceholder(null, retainedAt)); copyError = true; }
  /** @param {string[]} errors @param {boolean} technicalError */
  const unchanged = (errors, technicalError) => deepFreeze({ ok: false, errors, list: copy, changed: copyError, technicalError: technicalError || copyError });
  try {
    if (!validAccount(accountKey)) return unchanged([C.CONTEXT_REQUIRED], false);
    let ev;
    try { ev = clone(event); } catch { ev = undefined; }
    if (!plain(ev) || ev.kind !== WARNING_EVENT_KIND) return unchanged([C.EVENT_INVALID], true);
    if (ev.accountKey !== accountKey) return unchanged([C.ACCOUNT_MISMATCH], false);
    const sources = plain(ev.source) ? [ev.source] : [];
    const brokenBefore = hasBrokenEntry(copy);
    // P0.1c.3b.3 (B39): nicht akuter Klärungsbedarf (nur der vorhandene Core-Grund) wird hier ebenfalls aufbewahrt –
    // getrennt von akuten Warnungen; die Einstufung bleibt ausschließlich im Core.
    const r = core.retainWarnings(copy, sources, nowMs, { clarifications: true });
    const list = Array.isArray(r && r.list) ? r.list : copy;
    let changed = !!(r && r.changed) || copyError;
    if (ev.unreadable === true) {
      const cid = core.isId(ev.checkId) ? ev.checkId : null;
      if (!list.some((/** @type {any} */ x) => plain(x) && x.unreadable === true && x.source === 'unreadable' && x.checkId === cid)) {
        list.push(unreadablePlaceholder(cid, retainedAt)); changed = true;
        // Obergrenze wie im Core (Sammeleintrag behält alle Codes und den Fehlerhinweis über retainedWarningCodes).
        const lim = core.retainWarnings(list, [], nowMs);
        if (lim && Array.isArray(lim.list)) { list.length = 0; list.push(...lim.list); }
      }
    }
    // P0.1c.2.2 (I3): Die Core-Obergrenze vereinigt die ältesten Einträge zu einem Sammeleintrag, der zwar alle Codes,
    // aber nicht den Hinweis auf einen unlesbaren Eintrag behält. Ein bekannter technischer Fehler bleibt erhalten.
    if (keepBrokenMarker(core, brokenBefore || ev.unreadable === true, list, retainedAt, nowMs)) changed = true;
    return deepFreeze({ ok: true, errors: [], list, changed, technicalError: ev.unreadable === true || copyError });
  } catch {
    return unchanged([C.INTERNAL_ERROR], true);
  }
}

/** Eintrag gilt als technischer Fehler (unlesbar, keine Codes, keine Objektform). Wirft nie. @param {unknown} x */
function isBrokenEntry(x) {
  try { return !plain(x) || /** @type {any} */ (x).unreadable === true || !Array.isArray(/** @type {any} */ (x).reasonCodes); } catch { return true; }
}
/** @param {unknown[]} list */
function hasBrokenEntry(list) {
  try { for (let i = 0; i < list.length; i++) if (isBrokenEntry(list[i])) return true; return false; } catch { return true; }
}
/**
 * P0.1c.2.2 (I3): War vorher ein technischer Fehler bekannt und ist nach der Obergrenze keiner mehr erkennbar, wird ein
 * Platzhalter angehängt (er steht am Ende und überlebt die erneute Obergrenze). Verändert list in place.
 * @param {any} core @param {boolean} brokenBefore @param {any[]} list @param {string|null} retainedAt @param {unknown} nowMs
 */
function keepBrokenMarker(core, brokenBefore, list, retainedAt, nowMs) {
  if (!brokenBefore || hasBrokenEntry(list)) return false;
  list.push(unreadablePlaceholder(null, retainedAt));
  const lim = core.retainWarnings(list, [], nowMs);
  if (lim && Array.isArray(lim.list)) { list.length = 0; list.push(...lim.list); }
  if (!hasBrokenEntry(list)) list.push(unreadablePlaceholder(null, retainedAt)); // Obergrenze darf den Hinweis nie entfernen
  return true;
}
/** Identität eines aufbewahrten Eintrags für die Vereinigung (ohne retainedAt). @param {unknown} x @param {number} i */
function entryIdentity(x, i) {
  try {
    const e = /** @type {any} */ (x);
    return canonicalJson({ source: e.source ?? null, checkId: e.checkId ?? null, capturedAt: e.capturedAt ?? null, reasonCodes: e.reasonCodes ?? null,
      unreadable: e.unreadable === true, collapsedEntries: e.collapsedEntries ?? null });
  } catch { return `unreadable#${i}`; }
}

/**
 * P0.1c.2.2 (B14/B15/B17): Zwei Listen aufbewahrter lokaler Warnmeldungen VEREINIGEN (nie ersetzen). Reihenfolge: base,
 * dann neue Einträge aus extra. Danach die Core-Obergrenze (Sammeleintrag behält alle Codes) und Erhalt eines bekannten
 * technischen Fehlers. Keine medizinische Einstufung. Eingaben werden nie verändert. Wirft nie.
 * @param {any} core @param {unknown} base @param {unknown} extra @param {unknown} nowMs
 * @returns {Readonly<{list: any[], changed: boolean, technicalError: boolean}>}
 */
export function mergeRetainedLists(core, base, extra, nowMs) {
  const retainedAt = (() => { try { return core.isValidTimeMs(nowMs) ? new Date(/** @type {number} */ (nowMs)).toISOString() : null; } catch { return null; } })();
  /** @param {unknown} l @returns {{items: any[], broken: boolean}} */
  const copyOf = (l) => {
    /** @type {any[]} */
    const items = []; let broken = false;
    try {
      if (Array.isArray(l)) { const n = l.length; for (let i = 0; i < n; i++) { try { items.push(clone(l[i])); } catch { items.push(unreadablePlaceholder(null, retainedAt)); broken = true; } } }
      else if (l !== undefined && l !== null) { items.push(unreadablePlaceholder(null, retainedAt)); broken = true; }
    } catch { items.length = 0; items.push(unreadablePlaceholder(null, retainedAt)); broken = true; }
    return { items, broken };
  };
  const a = copyOf(base); const b = copyOf(extra);
  try {
    const list = [...a.items];
    const seen = new Set(list.map(entryIdentity));
    let added = false;
    b.items.forEach((x, i) => { const k = entryIdentity(x, list.length + i); if (!seen.has(k)) { seen.add(k); list.push(x); added = true; } });
    const brokenBefore = a.broken || b.broken || hasBrokenEntry(list);
    let out = list;
    if (added) { const lim = core.retainWarnings(list, [], nowMs); if (lim && Array.isArray(lim.list)) out = [...lim.list]; }
    const marker = keepBrokenMarker(core, brokenBefore, out, retainedAt, nowMs);
    return deepFreeze({ list: out, changed: added || marker || a.broken, technicalError: brokenBefore });
  } catch {
    return deepFreeze({ list: [...a.items, ...b.items, unreadablePlaceholder(null, retainedAt)], changed: true, technicalError: true });
  }
}

/**
 * Datenbaustein erzeugen.
 * @param {any} core  AZM Safety Core (Namensraum mit REQUIRED_CORE_EXPORTS)
 * @param {{now: () => number, newId: () => string}} deps  injizierte Uhr (ms) und ID-Erzeugung
 */
export function createSafetyCapture(core, deps) {
  const missing = REQUIRED_CORE_EXPORTS.filter((k) => !core || core[k] === undefined);
  if (missing.length) throw new Error(`Safety Core unvollständig: ${missing.join(', ')}`);
  if (!deps || typeof deps.now !== 'function' || typeof deps.newId !== 'function') throw new Error('now() und newId() müssen injiziert werden.');
  const { now, newId } = deps;

  const TRAINING = /** @type {readonly string[]} */ (core.TRAINING_TOPICS);
  const NUTRITION = /** @type {readonly string[]} */ (core.NUTRITION_TOPICS);
  /** Erlaubte Profilschlüssel und ihre Wertebereiche (aus dem Core). */
  const PROFILE_FIELDS = Object.freeze(Object.fromEntries([
    ['ageBand', core.AGE_BANDS],
    ...TRAINING.map((t) => [`answers.${t}`, core.ANSWER_VALUES]),
    ...NUTRITION.map((t) => [`nutritionAnswers.${t}`, core.ANSWER_VALUES]),
  ]));
  const REQUIRED_PROFILE_KEYS = Object.freeze(['ageBand', ...TRAINING.map((t) => `answers.${t}`)]);

  /** Aktuelle Zeit als ISO-UTC ohne Millisekunden; null bei ungültiger Uhr (dann wird nichts bestätigt). */
  function isoNow() {
    let ms;
    try { ms = now(); } catch { return null; }
    if (!core.isValidTimeMs(ms)) return null;
    return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
  }
  /** Neue ID oder null (ungültige Erzeugung wird nie „repariert“). */
  function freshId() {
    let id;
    try { id = newId(); } catch { return null; }
    return core.isId(id) ? id : null;
  }
  /** Themenname einer Domäne auf einen gemeinsamen Schlüssel für Konfliktvergleiche (SHARED_TOPICS). @param {string} key */
  function factOf(key) {
    const [dom, topic] = key.includes('.') ? key.split('.') : ['age', key];
    if (dom === 'nutritionAnswers' && Object.prototype.hasOwnProperty.call(core.SHARED_TOPICS, topic)) return core.SHARED_TOPICS[topic];
    return topic;
  }

  // -------------------------------------------------------------------------------------------------------------
  // Hinweise aus Altangaben (nie Antworten)
  // -------------------------------------------------------------------------------------------------------------

  /**
   * Frühere Angaben als Hinweise lesen. Liefert NIE Antworten oder Vorauswahlen.
   * prior: 'reported_yes' (frühere positive Angabe), 'reported_no' (frühere Verneinung, nur Information),
   * 'legacy_false' (früheres Boolean false, nur Information), 'age_group' (frühere Altersgruppe, value = Band).
   * Fehlende, leere, 'not_applicable' oder Standardwerte erzeugen keinen Hinweis. Geschlecht wird nicht gelesen.
   * @param {{aiPlanAnswers?: unknown, nutritionSafety?: unknown, mealPlanAnswers?: unknown, healthHistory?: unknown, legacyExclusionList?: unknown}} src
   */
  function legacyProfileHints(src) {
    /** @type {{key: string, prior: string, value?: string, origin: string, notes: string[]}[]} */
    const priors = [];
    /** @type {string[]} */
    const errors = [];
    const s = plain(src) ? src : {};
    // KI-Fragebogen (v2): Alter, Schwangerschaft/Geburt, Beschwerden. Geschlecht bewusst NICHT übergeben.
    try {
      const a = own(s, 'aiPlanAnswers');
      if (plain(a)) {
        const phase = own(a, 'phase');
        const pains = own(a, 'pains');
        const d = core.legacyV2ToV3AnswerDraft({ version: 2, profile: { ageGroup: own(a, 'age') ?? null, pregnancy: phase === 'pregnant' || phase === 'postpartum' || phase === 'none' ? phase : null, pains: Array.isArray(pains) ? pains : null } });
        const ag = own(a, 'age');
        if (ag !== undefined && ag !== null && d.ageBand && d.ageBand.value) {
          const n = (Array.isArray(d.notes) ? d.notes : []).filter((/** @type {unknown} */ x) => x === C.AGE_60_PLUS_AMBIGUOUS);
          priors.push({ key: 'ageBand', prior: 'age_group', value: d.ageBand.value, origin: 'aiPlanAnswers.age', notes: n });
        }
        for (const [topic, ans] of Object.entries(d.answers || {})) {
          const v = ans && ans.value;
          if (v === 'yes') priors.push({ key: `answers.${topic}`, prior: 'reported_yes', origin: topic === 'unexplainedPainOrFunctionalLimit' ? 'aiPlanAnswers.pains' : 'aiPlanAnswers.phase', notes: [] });
          else if (v === 'no') priors.push({ key: `answers.${topic}`, prior: 'reported_no', origin: 'aiPlanAnswers.phase', notes: [C.LEGACY_NEGATIVE_NOT_ADOPTED] });
        }
      }
    } catch { errors.push(C.BASE_UNREADABLE); }
    // Ernährungsprofil (Booleans): true → frühere positive Angabe; false → nur historische Information.
    const NUT_FLAGS = /** @type {const} */ ([['pregnant', 'pregnancy'], ['breastfeeding', 'breastfeeding'], ['bariatric', 'bariatricSurgeryEver'], ['eatingDisorder', 'eatingDisorderConcern'], ['medical', 'medicalNutritionCondition']]);
    try {
      const ns = own(s, 'nutritionSafety');
      if (plain(ns)) for (const [flag, topic] of NUT_FLAGS) {
        const v = own(ns, flag);
        if (v === true) priors.push({ key: `nutritionAnswers.${topic}`, prior: 'reported_yes', origin: `nutrition.profile.safety.${flag}`, notes: [] });
        else if (v === false) priors.push({ key: `nutritionAnswers.${topic}`, prior: 'legacy_false', origin: `nutrition.profile.safety.${flag}`, notes: [C.LEGACY_FALSE_NOT_ADOPTED] });
      }
    } catch { errors.push(C.BASE_UNREADABLE); }
    try {
      const m = own(s, 'mealPlanAnswers');
      if (plain(m)) {
        const fa = own(m, 'foodAllergy');
        if (fa === true) priors.push({ key: 'nutritionAnswers.foodAllergy', prior: 'reported_yes', origin: 'mealPlanAnswers.foodAllergy', notes: [] });
        else if (fa === false) priors.push({ key: 'nutritionAnswers.foodAllergy', prior: 'legacy_false', origin: 'mealPlanAnswers.foodAllergy', notes: [C.LEGACY_FALSE_NOT_ADOPTED] });
        if (own(m, 'sleeve') === true) priors.push({ key: 'nutritionAnswers.bariatricSurgeryEver', prior: 'reported_yes', origin: 'mealPlanAnswers.sleeve', notes: [] });
      }
    } catch { errors.push(C.BASE_UNREADABLE); }
    /** @type {any[]} */
    let historyRefs = [];
    const at = isoNow();
    try { if (at) historyRefs = clone(core.legacyHistoryRefs({ healthHistory: own(s, 'healthHistory') }, at)) || []; else errors.push(C.CLOCK_INVALID); } catch { historyRefs = []; errors.push(C.BASE_UNREADABLE); }
    for (const h of historyRefs) if (h && h.reportedValue === 'yes') priors.push({ key: `answers.${h.topic}`, prior: 'reported_yes', origin: 'healthHistory', notes: [] });
    /** @type {any[]} */
    let exclusions = [];
    try { exclusions = clone(core.legacyExclusions(own(s, 'legacyExclusionList'))) || []; } catch { exclusions = []; errors.push(C.BASE_UNREADABLE); }
    return deepFreeze({ priors, historyRefs, exclusions, localConflicts: localConflictsOf(priors, {}), errors: [...new Set(errors)] });
  }

  /**
   * Lokale Konflikthinweise (KEINE autoritativen conflictCodes): gleiche Tatsache früher positiv und an anderer Stelle
   * verneint/false, oder neue Antwort ≠ 'yes' trotz früherer positiver Angabe.
   * @param {readonly any[]} priors @param {Record<string, string>} finalValues  Schlüssel → endgültiger Wert
   */
  function localConflictsOf(priors, finalValues) {
    /** @type {Map<string, {yes: string[], neg: string[]}>} */
    const byFact = new Map();
    for (const p of priors) {
      if (p.key === 'ageBand') continue;
      const f = factOf(p.key);
      const e = byFact.get(f) || { yes: [], neg: [] };
      if (p.prior === 'reported_yes') e.yes.push(p.origin);
      else if (p.prior === 'reported_no' || p.prior === 'legacy_false') e.neg.push(p.origin);
      byFact.set(f, e);
    }
    for (const [k, v] of Object.entries(finalValues)) {
      if (k === 'ageBand' || v === 'yes') continue;
      const e = byFact.get(factOf(k));
      if (e && e.yes.length) e.neg.push(`answer:${k}=${v}`);
    }
    /** @type {{fact: string, code: string, positive: string[], other: string[], authoritative: false}[]} */
    const out = [];
    for (const [fact, e] of byFact) if (e.yes.length && e.neg.length) out.push({ fact, code: C.LOCAL_PRIOR_CONFLICT, positive: e.yes, other: e.neg, authoritative: false });
    return out;
  }

  // -------------------------------------------------------------------------------------------------------------
  // Dauerhaftes Profil
  // -------------------------------------------------------------------------------------------------------------

  /**
   * Unbestätigten Profilentwurf anlegen. Keine Antwort ist vorausgewählt. Gebunden an accountKey + generation (B8) und
   * an Inhalt des Ausgangsprofils (baseSnapshot, B10).
   * @param {{accountKey: string, generation: number, baseProfile?: unknown, hints?: any}} p
   * @returns {Readonly<{ok: true, draft: any, errors: string[]} | {ok: false, errors: string[]}>}
   */
  function createProfileDraft(p) {
    const accountKey = own(p, 'accountKey');
    if (!validAccount(accountKey)) return fail([C.ACCOUNT_INVALID]);
    const generation = own(p, 'generation');
    if (!validGeneration(generation)) return fail([C.CONTEXT_REQUIRED]);
    const createdAt = isoNow();
    if (!createdAt) return fail([C.CLOCK_INVALID]);
    const raw = own(p, 'baseProfile');
    let base = null;
    let baseSnapshot = null;
    if (raw !== undefined && raw !== null) {
      let parsed;
      try { base = clone(raw); parsed = core.validateSafetyProfile(base); baseSnapshot = canonicalJson(base); } catch { return fail([C.BASE_UNREADABLE]); }
      if (!parsed.ok || parsed.id === null || parsed.revision === null) return fail([C.BASE_PROFILE_INVALID]);
    }
    const profileId = base ? base.id : (() => { const id = freshId(); return id ? `profile-${id}` : null; })();
    if (!profileId || !core.isId(profileId)) return fail([C.ID_GENERATOR_INVALID]);
    const draftId = freshId();
    if (!draftId) return fail([C.ID_GENERATOR_INVALID]);
    const hints = own(p, 'hints');
    let h = null;
    try { h = plain(hints) ? clone({ priors: own(hints, 'priors') || [], historyRefs: own(hints, 'historyRefs') || [], exclusions: own(hints, 'exclusions') || [] }) : null; } catch { return fail([C.BASE_UNREADABLE]); }
    return deepFreeze({ ok: true, errors: [], draft: {
      kind: PROFILE_DRAFT_KIND, version: CAPTURE_VERSION, draftId, accountKey, contextGeneration: generation, profileId, baseRevision: base ? base.revision : null,
      baseSnapshot, snapshotKind: CONTENT_SNAPSHOT_KIND, createdAt, status: 'open', base, hints: h || { priors: [], historyRefs: [], exclusions: [] },
      selections: {}, exclusionsConfirmed: null,
    } });
  }

  /** @param {unknown} d */
  const isProfileDraft = (d) => plain(d) && own(d, 'kind') === PROFILE_DRAFT_KIND && plain(own(d, 'selections'));

  /**
   * Eine ausdrücklich gewählte Antwort übernehmen. Nur Werte des Schemas; kein Casting, kein 'not_applicable'.
   * key: 'ageBand' | 'answers.<Trainingsthema>' | 'nutritionAnswers.<Ernährungsthema>' | 'exclusionsConfirmed' (Boolean).
   * @param {any} draft @param {string} key @param {unknown} value
   */
  function selectProfileAnswer(draft, key, value) {
    draft = readDraft(draft);
    if (!isProfileDraft(draft)) return fail([C.DRAFT_INVALID]);
    if (draft.status !== 'open') return fail([C.DRAFT_NOT_OPEN]);
    if (key === 'exclusionsConfirmed') {
      if (typeof value !== 'boolean') return fail([C.VALUE_INVALID]);
      return deepFreeze({ ok: true, errors: [], draft: { ...clone(draft), exclusionsConfirmed: value } });
    }
    if (typeof key !== 'string' || !Object.prototype.hasOwnProperty.call(PROFILE_FIELDS, key)) return fail([C.KEY_UNKNOWN]);
    if (typeof value !== 'string' || !PROFILE_FIELDS[key].includes(value)) return fail([C.VALUE_INVALID]);
    const next = clone(draft);
    next.selections[key] = value;
    return deepFreeze({ ok: true, errors: [], draft: next });
  }

  /** Abbruch: Entwurf geschlossen, nichts bestätigt, kein Profil. @param {any} draft */
  function cancelProfileDraft(draft) {
    draft = readDraft(draft);
    if (!isProfileDraft(draft)) return fail([C.DRAFT_INVALID]);
    if (draft.status !== 'open') return fail([C.DRAFT_NOT_OPEN]);
    return deepFreeze({ ok: true, errors: [], draft: { ...clone(draft), status: 'cancelled' } });
  }

  /**
   * B8: Kontextprüfung eines Entwurfs. ctx = {accountKey, generation} des AKTUELLEN Benutzerkontexts.
   * Fehlender/ungültiger ctx → CONTEXT_REQUIRED; anderes Konto → ACCOUNT_MISMATCH; gleiches Konto, andere Generation
   * (z. B. Ab- und erneute Anmeldung, Gast-Wechsel) → CONTEXT_STALE. @param {any} d  (lesbare Kopie) @param {unknown} ctx
   */
  function ctxErrors(d, ctx) {
    const ak = own(ctx, 'accountKey'); const g = own(ctx, 'generation');
    if (!validAccount(ak) || !validGeneration(g)) return [C.CONTEXT_REQUIRED];
    if (ak !== d.accountKey) return [C.ACCOUNT_MISMATCH];
    if (g !== d.contextGeneration) return [C.CONTEXT_STALE];
    return [];
  }

  /**
   * B9/B10: Aktuelles Profil lesen. Gültig nur mit validateSafetyProfile(...).ok === true; Inhalt als kanonische Form.
   * @param {unknown} cur @returns {{errors: string[], id: string|null, revision: number|null, snapshot: string|null}}
   */
  function currentProfileState(cur) {
    if (cur === undefined || cur === null) return { errors: [C.PROFILE_MISSING], id: null, revision: null, snapshot: null };
    let copy; let parsed; let snapshot;
    try { copy = clone(cur); parsed = core.validateSafetyProfile(copy); snapshot = canonicalJson(copy); } catch { return { errors: [C.BASE_UNREADABLE], id: null, revision: null, snapshot: null }; }
    if (!parsed || parsed.ok !== true || parsed.id === null || parsed.revision === null) return { errors: [C.CURRENT_PROFILE_INVALID], id: null, revision: null, snapshot: null };
    return { errors: [], id: parsed.id, revision: parsed.revision, snapshot };
  }

  /** Lesbare Kopie eines Entwurfs (JSON) oder null. Getter werden genau einmal gelesen (B11). @param {unknown} d */
  const readDraft = (d) => { try { return clone(d); } catch { return null; } };

  /**
   * Ist der Entwurf noch an Kontext, Profil, Revision und Inhalt gebunden? Wirft nie.
   * @param {any} draft @param {{accountKey: string, generation: number, currentProfile?: unknown}} ctx
   */
  function profileDraftStatus(draft, ctx) {
    try {
      const d = readDraft(draft);
      if (!isProfileDraft(d)) return deepFreeze({ stale: true, reasons: [C.DRAFT_INVALID] });
      /** @type {string[]} */
      const reasons = [];
      if (d.status !== 'open') reasons.push(C.DRAFT_NOT_OPEN);
      reasons.push(...ctxErrors(d, ctx));
      const cur = own(ctx, 'currentProfile');
      if (cur === undefined || cur === null) { if (d.baseRevision !== null) reasons.push(C.PROFILE_MISSING); }
      else {
        const st = currentProfileState(cur);
        if (st.errors.length) reasons.push(...st.errors);
        else {
          if (st.id !== d.profileId) reasons.push(C.PROFILE_MISMATCH);
          if (d.baseRevision === null || st.revision !== d.baseRevision) reasons.push(C.DRAFT_STALE);
          else if (st.snapshot !== d.baseSnapshot) reasons.push(C.PROFILE_CONTENT_CHANGED);
        }
      }
      return deepFreeze({ stale: reasons.length > 0, reasons: [...new Set(reasons)] });
    } catch { return deepFreeze({ stale: true, reasons: [C.INTERNAL_ERROR] }); }
  }

  /** Antwort ausdrücklich in der App erfasst (nicht übernommen)? @param {any} a */
  const explicit = (a) => plain(a) && (a.source === CAPTURE_ANSWER_SOURCE || a.source === 'user_confirmed') && typeof a.confirmedAt === 'string';
  /** @param {any} obj @param {string} key */
  const getAt = (obj, key) => {
    if (!obj) return undefined;
    if (key === 'ageBand') return own(obj, 'ageBand');
    const [dom, topic] = key.split('.');
    return own(own(obj, dom), topic);
  };

  /**
   * Entwurf ausdrücklich bestätigen → vollständiges v3-Profil (über validateSafetyProfile geprüft).
   * Rückgabe: {ok, profile, changed, changedKeys, newHistoryRefs, localConflicts, draft (bestätigt), errors, missing}.
   * changed=false: nichts Neues, Profil und Revision unverändert; confirmationKind 'no_change' (KEINE neue Bestätigung,
   * weder fachlich noch serverseitig). changed=true: confirmationKind 'local_unverified_revision'.
   * B12: Das Modul ist zustandslos. Wird DERSELBE offene Entwurf erneut bestätigt, entsteht rechnerisch dasselbe
   * Ergebnis; die einmalige Übernahme sichert der Aufrufer (Store: draftId schon verarbeitet, Revision/Inhalt passt).
   * @param {any} draft @param {{accountKey: string, generation: number, currentProfile?: unknown}} ctx
   */
  function confirmProfileDraft(draft, ctx) {
    draft = readDraft(draft);
    if (!isProfileDraft(draft)) return fail([C.DRAFT_INVALID]);
    const st = profileDraftStatus(draft, ctx);
    if (st.stale) return fail(st.reasons);
    const at = isoNow();
    if (!at) return fail([C.CLOCK_INVALID]);
    let base;
    try { base = draft.base ? clone(draft.base) : null; } catch { return fail([C.BASE_UNREADABLE]); }
    const newRevision = base ? base.revision + 1 : 1;
    const sel = /** @type {Record<string, string>} */ (draft.selections);

    // Vollständigkeit: jede Pflichtantwort aus Auswahl ODER bestehendem Profil. Fehlend wird nie ergänzt.
    const missing = REQUIRED_PROFILE_KEYS.filter((k) => sel[k] === undefined && getAt(base, k) === undefined);
    if (missing.length) return fail([C.INCOMPLETE], { missing });

    const profile = base || { schemaVersion: core.SCHEMA_VERSION, id: draft.profileId, revision: 0, ageBand: undefined, answers: {}, historyRefs: [], stopLatches: [], exclusions: [], exclusionsConfirmed: false };
    if (!plain(profile.answers)) profile.answers = {};
    /** @type {string[]} */
    const changedKeys = [];
    /** @type {any[]} */
    const newHistoryRefs = [];
    const historyRefs = Array.isArray(profile.historyRefs) ? profile.historyRefs : [];
    /** @param {string} topic @param {string} source @param {string|null} observedAt */
    const keepPositive = (topic, source, observedAt) => {
      const dup = historyRefs.concat(newHistoryRefs).some((/** @type {any} */ h) => h && h.topic === topic && h.reportedValue === 'yes' && h.source === source && (h.observedAt ?? null) === observedAt);
      if (dup) return true;
      const eid = freshId();
      if (!eid) return false;
      newHistoryRefs.push({ eventId: `capture-${eid}`, topic, reportedValue: 'yes', state: 'unresolved', source, observedAt, importedAt: at, profileRevision: newRevision, supersedesEventId: null });
      return true;
    };
    for (const [key, value] of Object.entries(sel)) {
      const prev = getAt(base, key);
      if (explicit(prev) && prev.value === value) continue; // unverändert: Antwortobjekt bleibt, keine neue Revision
      const ans = { value, confirmedAt: at, source: CAPTURE_ANSWER_SOURCE, answerRevision: newRevision };
      if (key === 'ageBand') profile.ageBand = ans;
      else {
        const [dom, topic] = key.split('.');
        if (!plain(profile[dom])) profile[dom] = {};
        profile[dom][topic] = ans;
        // Frühere positive Angabe im Profil verschwindet nicht durch eine neue Antwort ≠ 'yes'.
        if (value !== 'yes' && plain(prev) && prev.value === 'yes' && !keepPositive(topic, 'answer_superseded', typeof prev.confirmedAt === 'string' ? prev.confirmedAt : null)) return fail([C.ID_GENERATOR_INVALID]);
      }
      changedKeys.push(key);
    }
    // Frühere positive Hinweise aus Altangaben bleiben als ungeklärter Verlauf, wenn die Antwort nicht 'yes' lautet.
    const finalValue = (/** @type {string} */ k) => { const a = getAt(profile, k); return plain(a) ? a.value : undefined; };
    for (const pr of (draft.hints && Array.isArray(draft.hints.priors) ? draft.hints.priors : [])) {
      if (!pr || pr.prior !== 'reported_yes' || pr.key === 'ageBand' || pr.origin === 'healthHistory') continue;
      const v = finalValue(pr.key);
      if (v === 'yes') continue;
      const topic = String(pr.key).split('.')[1];
      if (!keepPositive(topic, 'legacy_prior_positive', null)) return fail([C.ID_GENERATOR_INVALID]);
    }
    // Altverlauf (healthHistory) und Altausschlüsse aus Hinweisen ergänzen, nie bestehende ersetzen.
    for (const h of (draft.hints && Array.isArray(draft.hints.historyRefs) ? draft.hints.historyRefs : [])) {
      if (h && !historyRefs.concat(newHistoryRefs).some((/** @type {any} */ x) => x && x.eventId === h.eventId)) newHistoryRefs.push({ ...h, profileRevision: newRevision });
    }
    const exclusions = Array.isArray(profile.exclusions) ? profile.exclusions : [];
    const addedExclusions = (draft.hints && Array.isArray(draft.hints.exclusions) ? draft.hints.exclusions : []).filter((/** @type {any} */ x) => x && !exclusions.some((/** @type {any} */ y) => y && y.id === x.id));
    if (historyRefs.length + newHistoryRefs.length > core.LIMITS.historyRefs) return fail([C.HISTORY_LIMIT]);
    if (exclusions.length + addedExclusions.length > core.LIMITS.exclusions) return fail([C.EXCLUSION_LIMIT]);
    profile.historyRefs = [...historyRefs, ...newHistoryRefs];
    profile.exclusions = [...exclusions, ...addedExclusions];
    const exConfChanged = typeof draft.exclusionsConfirmed === 'boolean' && draft.exclusionsConfirmed !== profile.exclusionsConfirmed;
    if (exConfChanged) profile.exclusionsConfirmed = draft.exclusionsConfirmed;

    const changed = changedKeys.length > 0 || newHistoryRefs.length > 0 || addedExclusions.length > 0 || exConfChanged || !base;
    if (changed) profile.revision = newRevision;
    let parsed;
    try { parsed = core.validateSafetyProfile(profile); } catch { parsed = null; }
    if (!parsed || !parsed.ok) return fail([C.RESULT_INVALID], { contractErrors: parsed ? parsed.errors : [] });
    /** @type {Record<string, string>} */
    const finals = {};
    for (const k of Object.keys(PROFILE_FIELDS)) { const v = finalValue(k); if (typeof v === 'string') finals[k] = v; }
    return deepFreeze({ ok: true, errors: [], changed, confirmationKind: changed ? 'local_unverified_revision' : 'no_change', authoritative: false,
      draftId: draft.draftId, accountKey: draft.accountKey, contextGeneration: draft.contextGeneration, baseSnapshot: draft.baseSnapshot, changedKeys, newHistoryRefs: clone(newHistoryRefs), addedExclusions: clone(addedExclusions),
      localConflicts: localConflictsOf(draft.hints ? draft.hints.priors || [] : [], finals),
      profile: clone(profile), draft: { ...clone(draft), status: 'confirmed', confirmedAt: at } });
  }

  // -------------------------------------------------------------------------------------------------------------
  // Aktueller Check und freiwilliger Warnentwurf
  // -------------------------------------------------------------------------------------------------------------

  /**
   * Session-Referenz vorab reservieren (für session_start). Erzeugt KEINE Session und ändert keine Daten.
   * sessionId ist später exakt als state.active.id zu verwenden; sessionRef ist die Sicherheitsreferenz `session-${id}`.
   */
  function reserveSessionRef() {
    const id = freshId();
    if (!id) return fail([C.ID_GENERATOR_INVALID]);
    const ref = `${SESSION_REF_PREFIX}${id}`;
    if (!core.isId(ref)) return fail([C.ID_GENERATOR_INVALID]);
    return deepFreeze({ ok: true, errors: [], sessionId: id, sessionRef: ref });
  }

  /** Aktuelle Uhr als {iso, ms} oder null. */
  function clockNow() {
    let ms;
    try { ms = now(); } catch { return null; }
    if (!core.isValidTimeMs(ms)) return null;
    return { ms, iso: new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z') };
  }
  /** @param {unknown} iso @returns {number|null} */
  const msOf = (iso) => { if (typeof iso !== 'string') return null; const t = Date.parse(iso); return Number.isFinite(t) ? t : null; };

  /**
   * Gemeinsame Felder eines Entwurfs, der Warnfelder aufnimmt (Check oder Warnentwurf). B13: openedAt ist der Zeitpunkt
   * des Öffnens; bei ungültiger Uhr null + technicalNotes ['CLOCK_INVALID']. Die Erfassung akuter Meldungen bleibt möglich.
   * @param {string} kind @param {string} accountKey @param {number} generation
   */
  function warnBase(kind, accountKey, generation) {
    const c = clockNow();
    const checkId = freshId(); const draftId = freshId();
    if (!checkId || !draftId) return null;
    return { kind, version: CAPTURE_VERSION, draftId, checkId, accountKey, contextGeneration: generation,
      openedAt: c ? c.iso : null, status: 'open', answers: {}, reportedYes: [], firstYesAt: null, firstYesAtStatus: 'none',
      technicalNotes: c ? [] : [C.CLOCK_INVALID] };
  }

  /**
   * Check-Entwurf für eine konkrete Aktion anlegen. Zweck = ACTION_PURPOSE[action]; Sitzung laut ACTION_MATRIX.
   * Ein ungültiges Profil verhindert NICHT die Erfassung akuter Meldungen (bindable=false, Bestätigung dann unmöglich).
   * @param {{accountKey: string, generation: number, action: string, profile?: unknown, sessionRef?: string|null}} p
   */
  function createCheckDraft(p) {
    const accountKey = own(p, 'accountKey');
    if (!validAccount(accountKey)) return fail([C.ACCOUNT_INVALID]);
    const generation = own(p, 'generation');
    if (!validGeneration(generation)) return fail([C.CONTEXT_REQUIRED]);
    const action = own(p, 'action');
    if (typeof action !== 'string' || !core.ACTIONS.includes(action)) return fail([C.ACTION_INVALID]);
    const matrix = core.ACTION_MATRIX[action];
    const sref = own(p, 'sessionRef');
    if (matrix.session === 'required' && !(typeof sref === 'string' && core.isId(sref))) return fail([sref === undefined || sref === null ? C.SESSION_REQUIRED : C.SESSION_INVALID]);
    if (matrix.session === 'forbidden' && sref !== undefined && sref !== null) return fail([C.SESSION_FORBIDDEN]);
    if (matrix.session === 'optional' && sref !== undefined && sref !== null && !(typeof sref === 'string' && core.isId(sref))) return fail([C.SESSION_INVALID]);
    const base = warnBase(CHECK_DRAFT_KIND, /** @type {string} */ (accountKey), /** @type {number} */ (generation));
    if (!base) return fail([C.ID_GENERATOR_INVALID]);
    /** @type {string[]} */
    const bindingErrors = [];
    const st = currentProfileState(own(p, 'profile'));
    if (st.errors.length) bindingErrors.push(...(st.errors.includes(C.BASE_UNREADABLE) ? [C.BASE_UNREADABLE] : [C.BASE_PROFILE_INVALID]));
    return deepFreeze({ ok: true, errors: [], draft: { ...base,
      profileId: st.errors.length ? null : st.id, safetyRevision: st.errors.length ? null : st.revision, profileSnapshot: st.errors.length ? null : st.snapshot,
      snapshotKind: CONTENT_SNAPSHOT_KIND, purpose: core.ACTION_PURPOSE[action], boundAction: action, sessionId: typeof sref === 'string' ? sref : null,
      wellness: null, bindable: bindingErrors.length === 0, bindingErrors } });
  }

  /**
   * §12: Freiwilliger lokaler Warnentwurf – nur die vier bestehenden Warnfelder, ohne Zweck, Aktion, Profil oder Session.
   * Er erzeugt Warnereignisse (Einstufung im Core), ist aber NIE bestätigbar (kein Check, keine Freigabe, keine
   * Auflösung, kein Sessionstart). Ein gültiges Profil ist nicht nötig. @param {{accountKey: string, generation: number}} p
   */
  function createWarningDraft(p) {
    const accountKey = own(p, 'accountKey');
    if (!validAccount(accountKey)) return fail([C.ACCOUNT_INVALID]);
    const generation = own(p, 'generation');
    if (!validGeneration(generation)) return fail([C.CONTEXT_REQUIRED]);
    const base = warnBase(WARNING_DRAFT_KIND, /** @type {string} */ (accountKey), /** @type {number} */ (generation));
    if (!base) return fail([C.ID_GENERATOR_INVALID]);
    return deepFreeze({ ok: true, errors: [], draft: { ...base, purpose: null, boundAction: null, sessionId: null, bindable: false } });
  }

  /** @param {unknown} d */
  const isWarnDraft = (d) => plain(d) && (own(d, 'kind') === CHECK_DRAFT_KIND || own(d, 'kind') === WARNING_DRAFT_KIND)
    && plain(own(d, 'answers')) && Array.isArray(own(d, 'reportedYes')) && validAccount(own(d, 'accountKey')) && validGeneration(own(d, 'contextGeneration'));
  /** @param {unknown} d */
  const isCheckDraft = (d) => isWarnDraft(d) && own(d, 'kind') === CHECK_DRAFT_KIND;

  /** B8: Warnereignis nur, wenn der Entwurf zum aktuellen Kontext gehört. Wirft nie. @param {unknown} draft @param {unknown} ctx */
  function boundEvent(draft, ctx) {
    try {
      // Nur Konto/Generation einzeln lesen: ein anderes unlesbares Feld darf lesbare Meldungen nicht verschlucken (B11).
      const ak = own(draft, 'accountKey'); const g = own(draft, 'contextGeneration');
      if (!validAccount(ak) || !validGeneration(g) || ctxErrors({ accountKey: ak, contextGeneration: g }, ctx).length) return null;
    } catch { return null; }
    return warningEventOf(draft);
  }

  /**
   * Ausdrückliche Antwort auf eines der vier bestehenden Warnfelder. Ein 'yes' bleibt im Entwurf für immer gemeldet
   * (reportedYes), auch wenn die Antwort danach geändert wird. B8: ctx (aktueller Kontext) ist Pflicht; bei fremdem oder
   * veraltetem Kontext wird die Eingabe abgelehnt und KEIN Warnereignis geliefert.
   * @param {any} draft @param {string} field @param {unknown} value @param {{accountKey: string, generation: number}} ctx
   */
  function answerCheckField(draft, field, value, ctx) {
    const d = readDraft(draft);
    if (!isWarnDraft(d)) return fail([C.DRAFT_INVALID], { warningEvent: boundEvent(draft, ctx) });
    const ce = ctxErrors(d, ctx);
    if (ce.length) return fail(ce, { warningEvent: null, contextRejected: true });
    if (d.status !== 'open') return fail([C.DRAFT_NOT_OPEN], { warningEvent: warningEventOf(d) });
    if (typeof field !== 'string' || !core.CHECK_WARNING_FIELDS.includes(field)) return fail([C.FIELD_UNKNOWN], { warningEvent: warningEventOf(d) });
    if (typeof value !== 'string' || !core.ANSWER_VALUES.includes(value)) return fail([C.VALUE_INVALID], { warningEvent: warningEventOf(d) });
    const next = d;
    if (!Array.isArray(next.technicalNotes)) next.technicalNotes = [];
    next.answers[field] = value;
    if (value === 'yes' && !next.reportedYes.includes(field)) {
      // B13: Meldezeit nur aus einer gültigen, nicht rückwärts gesprungenen Uhr. Sonst null (nie openedAt) + Hinweis.
      // Einmal unbekannt bleibt unbekannt (eine spätere Uhrzeit wäre nicht die Zeit der ersten Meldung).
      if (next.firstYesAtStatus === 'none' || next.firstYesAtStatus === undefined) {
        const c = clockNow(); const opened = msOf(next.openedAt);
        if (c && opened !== null && c.ms >= opened) { next.firstYesAt = c.iso; next.firstYesAtStatus = 'clock'; }
        else {
          next.firstYesAt = null; next.firstYesAtStatus = 'unknown';
          const note = !c ? C.CLOCK_INVALID : opened === null ? C.CLOCK_INVALID : C.CLOCK_INCONSISTENT;
          if (!next.technicalNotes.includes(note)) next.technicalNotes.push(note);
        }
      }
      next.reportedYes.push(field);
    }
    return deepFreeze({ ok: true, errors: [], draft: next, warningEvent: warningEventOf(next) });
  }

  /** Optionales Wellness-Feld (bestehender Vertrag). Keine Bewertung. @param {any} draft @param {string} field @param {unknown} value */
  function setCheckWellness(draft, field, value) {
    const d = readDraft(draft);
    if (!isCheckDraft(d)) return fail([C.DRAFT_INVALID]);
    if (d.status !== 'open') return fail([C.DRAFT_NOT_OPEN]);
    if (typeof field !== 'string' || !core.WELLNESS_FIELDS.includes(field)) return fail([C.FIELD_UNKNOWN]);
    if (typeof value !== 'string' || !core.WELLNESS_VALUES.includes(value)) return fail([C.VALUE_INVALID]);
    d.wellness = { ...(plain(d.wellness) ? d.wellness : {}), [field]: value };
    return deepFreeze({ ok: true, errors: [], draft: d });
  }

  /**
   * Vorbereitetes, kontextgebundenes Warnereignis eines Entwurfs (B8/B11/B13). Wirft nie.
   * null NUR, wenn der Entwurf vollständig lesbar ist und kein 'yes' gemeldet wurde. Sonst ein eingefrorenes Ereignis:
   * {kind, version, accountKey, contextGeneration, draftId, checkId, fields (lesbare gemeldete Felder), unreadable,
   *  capturedAt (Meldezeit oder null), capturedAtStatus ('clock'|'unknown'), technicalNotes, source ({source, check}
   *  im Format der bestehenden Aufbewahrung oder null), state (core.localWarningState oder null)}.
   * Unlesbares erfindet keine Meldung (keine Codes), macht das Ereignis aber zum technischen Fehler (unreadable: true).
   * @param {any} draft
   */
  function warningEventOf(draft) {
    try {
      let unreadable = false;
      /** @param {string} k */
      const rd = (k) => { try { return own(draft, k); } catch { unreadable = true; return undefined; } };
      let isDraft = false;
      try { isDraft = plain(draft) && (rd('kind') === CHECK_DRAFT_KIND || rd('kind') === WARNING_DRAFT_KIND); } catch { isDraft = false; }
      /** @type {string[]} */
      const fields = [];
      const ry = rd('reportedYes');
      let n = 0;
      try { n = Array.isArray(ry) ? ry.length : 0; if (!Array.isArray(ry)) unreadable = true; } catch { unreadable = true; }
      for (let i = 0; i < n; i++) {
        try { const f = ry[i]; if (typeof f === 'string' && core.CHECK_WARNING_FIELDS.includes(f)) { if (!fields.includes(f)) fields.push(f); } else unreadable = true; } catch { unreadable = true; }
      }
      if (!isDraft) unreadable = true;
      const accountKey = validAccount(rd('accountKey')) ? rd('accountKey') : null;
      const generation = validGeneration(rd('contextGeneration')) ? rd('contextGeneration') : null;
      if (accountKey === null || generation === null) unreadable = true;
      if (!fields.length && !unreadable) return null;
      const cidRaw = rd('checkId');
      const checkId = core.isId(cidRaw) ? cidRaw : null;
      const fy = rd('firstYesAt');
      const capturedAt = typeof fy === 'string' && msOf(fy) !== null ? fy : null;
      const tnRaw = rd('technicalNotes');
      /** @type {string[]} */
      const technicalNotes = [];
      try { if (Array.isArray(tnRaw)) for (let i = 0; i < tnRaw.length; i++) { const x = tnRaw[i]; if (typeof x === 'string' && Object.prototype.hasOwnProperty.call(C, x)) technicalNotes.push(x); } } catch { unreadable = true; }
      if (unreadable && !technicalNotes.includes(C.EVENT_UNREADABLE)) technicalNotes.push(C.EVENT_UNREADABLE);
      /** @type {any} */
      let source = null;
      if (fields.length) {
        /** @type {Record<string, unknown>} */
        const check = { checkId, capturedAt };
        for (const f of fields) check[f] = 'yes';
        source = { source: WARNING_SOURCE_NAME, check };
      }
      let state = null;
      try { state = source ? clone(core.localWarningState([source.check], [])) : null; } catch { state = null; }
      return deepFreeze({ kind: WARNING_EVENT_KIND, version: CAPTURE_VERSION, accountKey, contextGeneration: generation, draftId: core.isId(rd('draftId')) ? rd('draftId') : null,
        checkId, fields, unreadable, capturedAt, capturedAtStatus: capturedAt ? 'clock' : 'unknown', technicalNotes, source, state });
    } catch {
      // Selbst die Fehlerbehandlung scheiterte: nie „keine Meldung“.
      return deepFreeze({ kind: WARNING_EVENT_KIND, version: CAPTURE_VERSION, accountKey: null, contextGeneration: null, draftId: null, checkId: null,
        fields: [], unreadable: true, capturedAt: null, capturedAtStatus: 'unknown', technicalNotes: [C.EVENT_UNREADABLE], source: null, state: null });
    }
  }

  /**
   * Warnereignis in eine bestehende Aufbewahrungsliste übernehmen (rein, retainEventInto). B8: nur für das Konto des
   * aktuellen Kontexts. @param {unknown} existing @param {any} event @param {{accountKey: string}} ctx
   */
  function retainWarningEvent(existing, event, ctx) {
    let ms = null;
    try { ms = now(); } catch { ms = null; }
    let ak;
    try { ak = own(ctx, 'accountKey'); } catch { ak = undefined; }
    return retainEventInto(core, existing, event, ak, ms);
  }

  /**
   * Bindungsfehler eines Check-Entwurfs (ohne Vollständigkeit/Uhr). @param {any} d lesbare Kopie @param {unknown} ctx
   */
  function bindingErrorsOf(d, ctx) {
    /** @type {string[]} */
    const errors = [];
    if (d.status !== 'open') errors.push(C.DRAFT_NOT_OPEN);
    if (!d.bindable || d.profileId === null || d.safetyRevision === null || typeof d.profileSnapshot !== 'string') errors.push(C.CHECK_UNBINDABLE);
    else {
      const st = currentProfileState(own(ctx, 'currentProfile'));
      if (st.errors.length) errors.push(...st.errors);
      else {
        if (st.id !== d.profileId) errors.push(C.PROFILE_MISMATCH);
        if (st.revision !== d.safetyRevision) errors.push(C.DRAFT_STALE);
        else if (st.snapshot !== d.profileSnapshot) errors.push(C.PROFILE_CONTENT_CHANGED);
      }
    }
    const sref = own(ctx, 'sessionRef');
    if (d.sessionId !== null && sref !== d.sessionId) errors.push(C.SESSION_MISMATCH);
    if (d.sessionId === null && sref !== undefined && sref !== null) errors.push(C.SESSION_MISMATCH);
    let ids;
    try { ids = clone(own(ctx, 'existingCheckIds')); } catch { ids = undefined; errors.push(C.BASE_UNREADABLE); }
    if (Array.isArray(ids) && ids.includes(d.checkId)) errors.push(C.DUPLICATE_CHECK);
    return errors;
  }

  /**
   * Check-Entwurf ausdrücklich bestätigen → v3-Check (validateSafetyCheck muss ok sein, confirmed: true).
   * Fehlt etwas, bleibt nur das Warnereignis (warningEvent) – außer bei fremdem/veraltetem Kontext (B8: dann null).
   * B13: keine Bestätigung bei unbekannter/inkonsistenter Uhr (openedAt, Meldezeit, Bestätigungszeit).
   * @param {any} draft @param {{accountKey: string, generation: number, currentProfile?: unknown, sessionRef?: string|null, existingCheckIds?: unknown}} ctx
   */
  function confirmCheckDraft(draft, ctx) {
    const d = readDraft(draft);
    if (!isWarnDraft(d)) return fail([C.DRAFT_INVALID], { warningEvent: boundEvent(draft, ctx) });
    const ce = ctxErrors(d, ctx);
    if (ce.length) return fail(ce, { warningEvent: null, contextRejected: true });
    const warningEvent = warningEventOf(d);
    if (d.kind === WARNING_DRAFT_KIND) return fail([C.WARNING_DRAFT_NOT_CONFIRMABLE], { warningEvent });
    const errors = bindingErrorsOf(d, ctx);
    const missing = core.CHECK_WARNING_FIELDS.filter((/** @type {string} */ f) => !core.ANSWER_VALUES.includes(d.answers[f]));
    if (missing.length) errors.push(C.INCOMPLETE);
    const c = clockNow();
    const opened = msOf(d.openedAt);
    if (!c || opened === null) errors.push(C.CLOCK_INVALID);
    else if (c.ms < opened || (d.firstYesAt !== null && (msOf(d.firstYesAt) ?? Infinity) > c.ms)) errors.push(C.CLOCK_INCONSISTENT);
    if (d.firstYesAtStatus === 'unknown' || (Array.isArray(d.technicalNotes) && d.technicalNotes.length)) errors.push(...(Array.isArray(d.technicalNotes) && d.technicalNotes.length ? d.technicalNotes : [C.CLOCK_INVALID]));
    if (errors.length || !c) return fail(errors, { missing, warningEvent });
    /** @type {Record<string, unknown>} */
    const check = { schemaVersion: core.SCHEMA_VERSION, checkId: d.checkId, profileId: d.profileId, safetyRevision: d.safetyRevision,
      purpose: d.purpose, boundAction: d.boundAction, sessionId: d.sessionId, capturedAt: c.iso, confirmed: true };
    // Je gemeldetes 'yes' bleibt 'yes' (eine spätere Änderung im selben Entwurf hebt die Meldung nicht auf).
    for (const f of core.CHECK_WARNING_FIELDS) check[f] = d.reportedYes.includes(f) ? 'yes' : d.answers[f];
    if (plain(d.wellness)) check.wellness = d.wellness;
    let parsed;
    try { parsed = core.validateSafetyCheck(check); } catch { parsed = null; }
    if (!parsed || !parsed.ok) return fail([C.RESULT_INVALID], { warningEvent, contractErrors: parsed ? clone(parsed.errors) : [] });
    return deepFreeze({ ok: true, errors: [], check, warningEvent, confirmationKind: 'local_unverified_check', authoritative: false,
      draftId: d.draftId, accountKey: d.accountKey, contextGeneration: d.contextGeneration, profileSnapshot: d.profileSnapshot,
      draft: { ...d, status: 'confirmed', confirmedAt: c.iso } });
  }

  /**
   * Abbruch: kein Check; ein bereits gemeldetes 'yes' bleibt als Warnereignis erhalten (nur im eigenen Kontext, B8).
   * @param {any} draft @param {{accountKey: string, generation: number}} ctx
   */
  function cancelCheckDraft(draft, ctx) {
    const d = readDraft(draft);
    if (!isWarnDraft(d)) return fail([C.DRAFT_INVALID], { warningEvent: boundEvent(draft, ctx) });
    const ce = ctxErrors(d, ctx);
    if (ce.length) return fail(ce, { warningEvent: null, contextRejected: true });
    const warningEvent = warningEventOf(d);
    if (d.status !== 'open') return fail([C.DRAFT_NOT_OPEN], { warningEvent });
    return deepFreeze({ ok: true, errors: [], draft: { ...d, status: 'cancelled' }, warningEvent });
  }

  /** Bindung eines Check-Entwurfs prüfen (ohne Bestätigung). Wirft nie.
   * @param {any} draft @param {{accountKey: string, generation: number, currentProfile?: unknown, sessionRef?: string|null}} ctx */
  function checkDraftStatus(draft, ctx) {
    const d = readDraft(draft);
    if (!isCheckDraft(d)) return deepFreeze({ stale: true, reasons: [C.DRAFT_INVALID] });
    /** @type {string[]} */
    const reasons = [...ctxErrors(d, ctx)];
    if (!reasons.length) reasons.push(...bindingErrorsOf(d, ctx));
    return deepFreeze({ stale: reasons.length > 0, reasons: [...new Set(reasons)] });
  }

  /**
   * B11: Fehlergrenze. Jede öffentliche Funktion wirft nie; eine unerwartete Ausnahme wird INTERNAL_ERROR. Für Funktionen
   * mit Warnereignis wird – nur im eigenen Kontext – das lesbare Ereignis mitgegeben (nie still verloren).
   * @template {(...a: any[]) => any} F @param {F} fn @param {number} [ctxIndex] @returns {F}
   */
  const guard = (fn, ctxIndex = -1) => /** @type {F} */ ((/** @type {any[]} */ ...args) => {
    try { return fn(...args); }
    catch {
      if (ctxIndex < 0) return fail([C.INTERNAL_ERROR]);
      let ev = null;
      try { ev = boundEvent(args[0], args[ctxIndex]); } catch { ev = null; }
      return fail([C.INTERNAL_ERROR], { warningEvent: ev });
    }
  });

  return Object.freeze({
    legacyProfileHints: guard(legacyProfileHints), createProfileDraft: guard(createProfileDraft), selectProfileAnswer: guard(selectProfileAnswer),
    cancelProfileDraft: guard(cancelProfileDraft), profileDraftStatus, confirmProfileDraft: guard(confirmProfileDraft),
    reserveSessionRef: guard(reserveSessionRef), createCheckDraft: guard(createCheckDraft), createWarningDraft: guard(createWarningDraft),
    answerCheckField: guard(answerCheckField, 3), setCheckWellness: guard(setCheckWellness), warningEventOf, retainWarningEvent,
    confirmCheckDraft: guard(confirmCheckDraft, 1), cancelCheckDraft: guard(cancelCheckDraft, 1), checkDraftStatus: guard(checkDraftStatus),
    PROFILE_KEYS: Object.freeze(Object.keys(PROFILE_FIELDS)), REQUIRED_PROFILE_KEYS,
  });
}

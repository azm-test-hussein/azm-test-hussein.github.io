// @ts-check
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

import { PROTOCOL_VERSION, SCHEMA_VERSION, LEGACY_PROTOCOL_VERSION, LIMITS, hasOwn, isPlainObject, isIsoUtc } from './contracts.js';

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
export function classifyTrainingRequest(req) {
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
export function legacyV2ToV3AnswerDraft(v2req) {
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
export function legacyHistoryRefs(state, importedAt) {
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
export function legacyExclusions(list) {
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
export function legacyPlanMetaStatus(planMeta) {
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
export function detectLegacyState(state) {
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

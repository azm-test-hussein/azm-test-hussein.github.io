// @ts-check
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

import { SCHEMA_VERSION, PROTOCOL_VERSION, LEGACY_PROTOCOL_VERSION, hasOwn, isPlainObject, isValidTimeMs, CHECK_WARNING_FIELDS, ANSWER_VALUES } from './contracts.js';
import { REASONS, ROUTE_SEVERITY, sortReasonCodes, routeFor, emergencyNoticeFor } from './reason-codes.js';
import { DRAFT_POLICY, SERVER_AUTHORITY_AVAILABLE, createTrustedContext, resolveTrustedContext, authorityCanGrant, featureState, policyOrigin } from './policy.js';
import { assessSafety, routeFromCurrentWarnings } from './safety.js';
import { legacyV2ToV3AnswerDraft, legacyExclusions } from './legacy.js';
import { safetyDisplay, displayErrorText } from './safety-display.js';

/** Aktionen, die der Trainings-Handler auslösen kann. Jede hat ihre eigene Bindung (repair ≠ generate). */
export const TRAINING_HANDLER_ACTIONS = Object.freeze(['generate', 'repair']);

/**
 * Request-Felder, die nie autoritativ wirken dürfen. Sie werden nicht ausgewertet; ihr Vorkommen wird nur gemeldet.
 * (Der Core erhält ausschließlich profile und check aus dem Request; alles andere setzt der Adapter selbst.)
 */
export const CLIENT_AUTHORITY_FIELDS = Object.freeze(['authority', 'trustedContext', 'currentRevisions', 'policy', 'policyApproved', 'isAdmin', 'is_admin',
  'reviewEvidence', 'syntheticRunId', 'testMode', 'exerciseResolver', 'adaptationType', 'answerRevisions', 'subjectProfileId', 'boundAction',
  'route', 'severity', 'permissions', 'decision', 'allowed', 'released', 'features', 'requestedFeatures']);

/** HTTP-Status je Sperrcode. Alle Sperrcodes sind bestehende Reason-Codes bzw. der bestehende Code CLIENT_OUTDATED. */
export const GATE_STATUS = Object.freeze({
  CLIENT_OUTDATED: 426,              // unversionierte Altanfrage (bisheriges Verhalten)
  PROTOCOL_VERSION_UNSUPPORTED: 400, // gemischte oder unbekannte Version
  LEGACY_REVIEW_REQUIRED: 409,       // gültige v2-Anfrage: kein vollständiges v3-Profil, keine Freigabe
  FEATURE_NOT_RELEASED: 403,         // v3 ohne Medizin-/Scope-Grund: automatische Generierung nicht freigegeben
  SAFETY_ROUTE: 422,                 // v3 mit S1–S4-Route (Rückfrage, Scope, Stop, Dringend, Notfall): code = dringlichster Grund
  CORE_INTERNAL_ERROR: 503,          // Adapter-/Core-Fehler: gesperrt, nichts aufgerufen
});

/** Neutrale Antworttexte (keine Diagnose, keine klinische Aussage). Fachliche Endtexte bleiben freigabepflichtig. */
export const GATE_TEXT = Object.freeze({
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
export function classifyTrainingProtocol(body) {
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
export function isProductiveRelease(decision, action, trust) {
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
export const BLOCK_KINDS = Object.freeze(['protocol', 'technical', 'legacy', 'feature', 'safety']);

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
export function blockViolations(status, body) {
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
export function featureNotReleasedBlock(protocol = 'unknown', action = 'generate') {
  return blocked('FEATURE_NOT_RELEASED', GATE_STATUS.FEATURE_NOT_RELEASED, protocol, action, null, ['FEATURE_NOT_RELEASED'], ['PROMPT_CONTRACT_MISSING'], 'feature');
}

/**
 * Bekannte aktuelle Warnmeldungen (nur 'yes', ab S3) aus einer sonst nicht verarbeitbaren Anfrage (B02). Liest nur
 * body.check über die kanonische Warnauswertung; fehlende/unklare Felder ergeben hier KEINEN Grund.
 * @param {unknown} body @returns {string[]}
 */
export function knownCurrentWarnings(body) {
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
export function serverTrustedContext(action, auth) {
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
export function nutritionWarningBlock(body, kind) {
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
export const NUTRITION_STATUS = Object.freeze({ CHECK_INPUT_INVALID: 400 });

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
export function classifyNutritionCheck(body) {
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
export function acuteWarningBlock(body, protocol, action, details) {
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
export function evaluateTrainingGate(p) {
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

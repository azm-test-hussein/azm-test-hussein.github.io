// @ts-check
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

import {
  SCHEMA_VERSION, PROTOCOL_VERSION, RULESET_VERSION, ACTIONS, NEUTRAL_CAPABILITIES, TRAINING_TOPICS, CHECK_WARNING_FIELDS,
  SHARED_TOPICS, EVER_TOPICS, REVIEW_REQUIRED_TOPICS, NUTRITION_ONLY_TOPICS, ANSWER_REVISION_KEYS, IDENTITY_STATUSES, hasOwn, isIsoUtc, isSyntheticId, isValidTimeMs, readCurrentWarnings, validateActionContext,
  validateSafetyCheck, validateSafetyProfile, validateRevisionVector, compareRevisionVectors, collectIds,
} from './contracts.js';
import { REASONS, ROUTE_SEVERITY, sortReasonCodes, routeFor, sourceRuleIdsFor, emergencyNoticeFor } from './reason-codes.js';
import { ACTION_FEATURES, ACTION_MATRIX, ADAPTATION_FEATURES, resolveTrustedContext, authorityCanGrant, checkMaxAgeSec, effectivePolicy, policyGate, policyOrigin } from './policy.js';

/** Thema → Scope-/Stop-Grund bei positiver Angabe. */
export const TOPIC_REASON = Object.freeze({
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
export const ACTIONS_NEEDING_BASE_REVISION = Object.freeze(ACTIONS.filter((a) => ACTION_MATRIX[/** @type {keyof typeof ACTION_MATRIX} */ (a)].baseRevision));

/** Warnfeld → Grund bei 'yes'. Alle vier Pflichtwarnfelder werden ausgewertet (HC-01). */
const WARNING_REASON = Object.freeze({
  emergencySigns: 'EMERGENCY_REPORTED', urgentSigns: 'URGENT_REPORTED', newPainOrAcuteIllness: 'ACUTE_STOP', newRestrictionOrHealthChange: 'SAFETY_CHANGED',
});

/**
 * Gemeinsame Auswertung der Warnfelder für lokale Anzeige UND zentrale Entscheidung (keine Widersprüche, HC-01).
 * 'yes' → Grund; 'no' → nichts; 'unknown', 'declined', fehlend oder ungültig → CHECK_WARNING_UNCLEAR.
 * @param {ReturnType<typeof readCurrentWarnings>} w
 */
export function warningReasonCodes(w) {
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
export function parseNow(now) {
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
export function routeFromCurrentWarnings(rawCheck) {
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
 * @param {import('./contracts.js').ParsedExclusion} x
 * @param {boolean} [withdrawalVerified]
 */
export function classifyExclusion(x, withdrawalVerified = false) {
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
export function assessSafety(input) {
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
export function failClosedDecision(input) {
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
export const DECISION_ID_KIND = 'fnv1a-32x2-noncrypto';

/**
 * Prüfstufe einer Übungs-/Familien-ID über den injizierten Resolver (HC-08). Ohne Resolver oder ohne Autorität bleibt
 * es bei 'syntax_valid'. Ungültige Resolver-Antworten oder Ausnahmen gelten als 'syntax_valid'.
 * @param {import('./contracts.js').ParsedExclusion} x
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

  /** Bestätigung in der Zukunft → nicht bestätigt (HC-06). @param {import('./contracts.js').ParsedAnswer} a */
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
  /** @param {string} key @returns {import('./contracts.js').ParsedAnswer|null} */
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
export const isBlockingReason = (code) => hasOwn(REASONS, code) && REASONS[code].severity > 0;

// @ts-check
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

import { CHECK_PURPOSES, TRUST_LEVELS, ACTIONS, ADAPTATION_TYPES, REVIEW_EVIDENCE_KINDS, ANSWER_REVISION_KEYS, LIMITS, isId, isIsoUtc, isSyntheticId, isPlainObject, hasOwn, validateRevisionVector } from './contracts.js';

/** Einordnung jeder Policy-Regel (Master-Spec §0). */
export const POLICY_CATEGORIES = Object.freeze({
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
export const FEATURES = Object.freeze({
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
export const FEATURE_IDS = Object.freeze(Object.keys(FEATURES));

/**
 * Mindest-Featureflags je Aktion. session_start braucht kein Feature, aber das allgemeine Policy-Gate (HC-02).
 * „adapt“ hat KEIN pauschales Feature mehr: der Feature-Satz folgt aus dem autoritativ bestimmten Anpassungstyp
 * (ADAPTATION_FEATURES, HC-09). Eine Tagesform-Freigabe ist nie eine Progressions-, e1RM- oder Cardio-Freigabe.
 */
export const ACTION_FEATURES = Object.freeze({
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
export const ADAPTATION_FEATURES = Object.freeze({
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
export const ACTION_MATRIX = deepFreeze({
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
export const SERVER_AUTHORITY_AVAILABLE = false;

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
export const DRAFT_POLICY = register(deepFreeze({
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

// @azm-test-only:begin
// Dieser Block fehlt im Server-Bündel (scripts/build-safety-core.mjs, P0.1b.1). Der
// produktive Server kann daher keine synthetische (freigegebene) Policy erzeugen; nur Tests importieren die Fabrik.
/**
 * Synthetische, „fiktiv freigegebene“ Policy für Tests (M12 §9: positive Funktionstests mit fiktiv freigegebener
 * Policy, ausdrücklich nicht der aktuellen Draft-Version). Wirkt NUR zusammen mit einem synthetischen Vertrauenskontext.
 * Für Negativtests (HC-02) lassen sich auch Entwurfs-, zurückgezogene und unvollständige Varianten erzeugen.
 * Grenze (HC-10): Diese Fabrik darf nur aus Tests importiert werden; ein Importwächter-Test prüft das.
 * @param {{policyVersion?: string, features?: string[], checkMaxAgeSec?: Record<string, number|null>, catalogApproved?: boolean,
 *   catalogVersion?: string, status?: 'approved'|'draft'|'retired', review?: {reviewedBy: string|null, reviewedAt: string|null, evidenceRef: string|null}}} [opts]
 */
export function createSyntheticApprovedPolicy(opts = {}) {
  const policyVersion = opts.policyVersion ?? 'synthetic-policy-approved-1';
  if (!isSyntheticId(policyVersion)) throw new Error('Synthetische Policy braucht eine synthetische Versionskennung.');
  const catalogVersion = opts.catalogVersion ?? 'synthetic-catalog-1';
  if (!isSyntheticId(catalogVersion)) throw new Error('Synthetische Policy braucht eine synthetische Katalogversion.');
  const enabled = new Set(opts.features ?? []);
  for (const f of enabled) if (!hasOwn(FEATURES, f)) throw new Error(`Unbekanntes Feature: ${f}`);
  const status = opts.status ?? 'approved';
  const maxAge = { generate: 3600, apply: 3600, session_start: 43200, adapt: 3600, return: 3600, export_recommendation: 3600, ...(opts.checkMaxAgeSec || {}) };
  const review = opts.review === undefined ? { reviewedBy: 'synthetic-reviewer', reviewedAt: '2026-12-11T00:00:00Z', evidenceRef: 'synthetic-review-1' } : { ...opts.review };
  return register(deepFreeze({
    policyVersion,
    status,
    synthetic: true,
    catalogVersion,
    catalogStatus: opts.catalogApproved === false ? 'unreviewed' : 'approved',
    review,
    features: Object.fromEntries(FEATURE_IDS.map((f) => [f, { enabled: enabled.has(f), status: enabled.has(f) ? 'approved' : 'draft' }])),
    parameters: { checkMaxAgeSec: { ...maxAge, category: 'H', status: 'approved_synthetic' } },
    rules: RULES,
  }), 'synthetic');
}
// @azm-test-only:end

/** Herkunft einer Policy: 'registry' (Entwurf), 'synthetic' (nur Tests) oder 'untrusted' (z. B. aus einem Request). @param {unknown} policy */
export function policyOrigin(policy) {
  if (!policy || typeof policy !== 'object') return 'untrusted';
  return POLICY_REGISTRY.get(policy) ?? 'untrusted';
}

/** Strukturprüfung einer Policy (ohne Vertrauensentscheidung). @param {unknown} policy */
export function validateSafetyPolicy(policy) {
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
export const CONTEXT_BINDING_FIELDS = Object.freeze(['subjectProfileId', 'boundAction', 'answerRevisions']);

/**
 * Vertrauenskontext erzeugen. Nur Code der Anwendung (Server-Adapter, Tests) ruft dies auf – nie aus Request-Daten.
 * Ein per JSON oder Objekt-Spread kopiertes Objekt ist nicht registriert und gilt als 'unverified_client' (HC-10).
 * @param {{authority: TrustedContext['authority'], isAdmin?: boolean, currentRevisions?: object|null, countryCode?: string|null,
 *   syntheticRunId?: string|null, reviewEvidence?: object[], exerciseResolver?: ExerciseResolver|null, adaptationType?: string|null,
 *   subjectProfileId?: string|null, boundAction?: string|null, answerRevisions?: Record<string, number>|null}} opts
 * @returns {Readonly<TrustedContext>}
 */
export function createTrustedContext(opts) {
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
export function resolveTrustedContext(ctx) {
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
export function authorityCanGrant(authority) {
  if (authority === 'synthetic_test') return true;
  if (authority === 'server_authoritative') return SERVER_AUTHORITY_AVAILABLE;
  return false;
}

/**
 * Zustand eines Features für einen Kontext. Gibt nie „an“ zurück, wenn Policy, Herkunft, Review oder Autorität fehlen.
 * @param {unknown} policy @param {string} featureId @param {{authority: string}} trust
 * @returns {{enabled: boolean, reasonCodes: string[], detail: string|null}}
 */
export function featureState(policy, featureId, trust) {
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
export function checkMaxAgeSec(policy, purpose) {
  const origin = policyOrigin(policy);
  const src = origin === 'untrusted' ? DRAFT_POLICY : /** @type {any} */ (policy);
  const ma = src.parameters.checkMaxAgeSec;
  return hasOwn(ma, purpose) && Number.isSafeInteger(ma[purpose]) ? ma[purpose] : null;
}

/** Policy-/Katalogversion, die tatsächlich gilt (unvertrauenswürdige Policy → Entwurf). @param {unknown} policy @returns {any} */
export function effectivePolicy(policy) {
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
export function policyGate({ policy, trust, action, features, nowMs }) {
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

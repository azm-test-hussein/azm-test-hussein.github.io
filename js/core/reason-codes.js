// @ts-check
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
export const ROUTES = Object.freeze(/** @type {Route[]} */ ([
  'EMERGENCY_NOW', 'URGENT_MEDICAL', 'STOP_AND_REVIEW', 'OUT_OF_SCOPE', 'NEEDS_CLARIFICATION', 'STANDARD_SCOPE',
]));

/** Schweregrad je Route (S4 … S0). URGENT_MEDICAL und STOP_AND_REVIEW sind beide S3. */
export const ROUTE_SEVERITY = Object.freeze(/** @type {Record<Route, Severity>} */ ({
  EMERGENCY_NOW: 4, URGENT_MEDICAL: 3, STOP_AND_REVIEW: 3, OUT_OF_SCOPE: 2, NEEDS_CLARIFICATION: 1, STANDARD_SCOPE: 0,
}));

/** Rangfolge für die Auswahl der dringlichsten Route (kleiner = dringlicher). */
export const ROUTE_RANK = Object.freeze(/** @type {Record<Route, number>} */ ({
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
export const REASONS = Object.freeze(Object.fromEntries(Object.entries(RAW).map(([code, info]) => [code,
  Object.freeze({ ...info, messageKey: `safety.reason.${code.toLowerCase()}` })])));

/** Reihenfolge der Codes im Register (stabiler deterministischer Tie-Breaker). */
export const REASON_ORDER = Object.freeze(Object.keys(RAW));

/**
 * Feature-Detailcodes. Kanonisch ist FEATURE_NOT_RELEASED; HIIT_NOT_RELEASED ist nur Detail (Audit A38).
 * Alt-Alias HIIT_NOT_AVAILABLE (M11) wird auf dasselbe Detail abgebildet – kein zweiter Zustand.
 */
export const FEATURE_DETAIL_CODES = Object.freeze({ HIIT_NOT_RELEASED: 'HIIT_NOT_RELEASED' });
export const REASON_ALIASES = Object.freeze({ HIIT_NOT_AVAILABLE: { code: 'FEATURE_NOT_RELEASED', detail: 'HIIT_NOT_RELEASED' } });

/** Ist der Code ein registrierter Reason-Code? (nur eigene Eigenschaften, kein Prototyp-Zugriff) */
/** @param {unknown} code @returns {code is string} */
export const isReasonCode = (code) => typeof code === 'string' && Object.prototype.hasOwnProperty.call(REASONS, code);

/**
 * Codes deterministisch ordnen: höchster Schweregrad zuerst, dann Registerreihenfolge. Doppelte entfernt.
 * @param {Iterable<string>} codes
 * @returns {string[]}
 */
export function sortReasonCodes(codes) {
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
export function routeFor(codes) {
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
export function sourceRuleIdsFor(codes) {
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
export const EMERGENCY_INTERFACE = Object.freeze({
  EMERGENCY_NOW: em('immediate', 'safety.emergency.emergency_now'),
  URGENT_MEDICAL: em('urgent', 'safety.emergency.urgent_medical'),
  STOP_AND_REVIEW: em('stop', 'safety.emergency.stop_and_review'),
  // Für NEEDS_CLARIFICATION nur dann, wenn eine aktuelle Warnfrage unklar beantwortet wurde (Hilfe anbieten).
  WARNING_UNCLEAR: em('clarify', 'safety.emergency.warning_unclear'),
});

/** Länder, für die eine eigene (noch zu prüfende) Textvariante vorgesehen ist. Sonst generischer Hinweis. */
export const EMERGENCY_COUNTRY_VARIANTS = Object.freeze(['DE']);

/**
 * Notfall-/Hilfehinweis für eine Entscheidung beschreiben (ohne Text). Unbekanntes Land → generische Variante,
 * nie eine geratene lokale Nummer. Keine Aussage, dass Hilfe kontaktiert wurde.
 * @param {{route: Route, reasonCodes: string[]}} decision
 * @param {{countryCode?: string|null}} [opts]
 */
export function emergencyNoticeFor(decision, opts = {}) {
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
export const isCanonicalRuleId = (id) => typeof id === 'string' && /^M(0[1-9]|1[0-2])\.[A-Z0-9]+(?:-[A-Z0-9]+)+$/.test(id);

// @ts-check
// AZM Safety Core – Client-Safety-Adapter für automatische Trainingsaktionen im Browser (Phase P0.1b.2, Entwurf).
//
// Reine, deterministische Funktionen ohne DOM, localStorage, Netz oder KI. Die App ruft sie über das generierte
// Browser-Bündel js/azm-safety-core.browser.generated.js auf (ohne Test-only-Blöcke, also ohne synthetische Fabrik).
//
// Grundsätze (Auftrag P0.1b.2 §7):
//  * Nutzt ausschließlich den kanonischen Core (assessSafety) mit DRAFT_POLICY.
//  * Kann NIE Serverautorität erzeugen: Der Vertrauenskontext ist immer 'local_confirmed' (lokale Bestätigung, keine
//    medizinische Freigabe, authorityCanGrant = false). Policy, Kontext, Autorität, Testmodus, Admin-Flag, Revisionen
//    oder Nachweise aus Eingaben (Nutzer- oder localStorage-Daten) werden nie ausgewertet, nur als ignoriert gemeldet.
//  * Eine lokale Freigabe gibt es nicht: allowed ist im Browser immer false. Eine spätere Freigabe braucht eine
//    serverseitig signierte bzw. persistierte Entscheidung (P0.2); eine FNV-Decision-ID ist kein Apply-Token.
//  * Unbekannte Aktionen, Einstiegspunkte und Anpassungstypen sperren.
//  * Neutrale Fähigkeiten (Verlauf lesen, Ist-Werte protokollieren, Sicherheitsinfo zeigen, Daten exportieren oder
//    korrigieren) bleiben immer möglich und sind keine Empfehlung.
//  * Lokale Warnmeldungen (aktueller Check) werden ausgewertet und bestimmen die Anzeige (Notfall hat Vorrang).

import { SCHEMA_VERSION, PROTOCOL_VERSION, ACTIONS, ADAPTATION_TYPES, NEUTRAL_CAPABILITIES, hasOwn, isPlainObject, isValidTimeMs } from './contracts.js';
import { REASONS, ROUTE_SEVERITY, sortReasonCodes, routeFor, emergencyNoticeFor } from './reason-codes.js';
import { DRAFT_POLICY, createTrustedContext } from './policy.js';
import { assessSafety, routeFromCurrentWarnings } from './safety.js';
import { safetyDisplay } from './safety-display.js';

/**
 * Inventar der automatischen Einstiegspunkte der App (P0.1b.2 §6) → Safety-Aktion, Anpassungstyp, Feature.
 * Ein Einstiegspunkt, der hier fehlt, wird gesperrt (ENTRY_POINT_UNKNOWN).
 * @type {Readonly<Record<string, Readonly<{action: string, adaptationType: string|null, feature: string, effect: string}>>>}
 */
export const CLIENT_ENTRY_POINTS = Object.freeze({
  'aiplan.apply': Object.freeze({ action: 'apply', adaptationType: null, feature: 'auto_training_plan', effect: 'ersetzt state.days/week, legt planBackup an' }),
  'aiplan.fitPlan': Object.freeze({ action: 'substitute', adaptationType: null, feature: 'auto_substitution', effect: 'tauscht Übungen im KI-Plan' }),
  'store.startSession': Object.freeze({ action: 'session_start', adaptationType: null, feature: '(kein Feature, Policy-Gate)', effect: 'startet geplante Einheit mit Vorgaben' }),
  'store.prefill': Object.freeze({ action: 'adapt', adaptationType: 'load_progression', feature: 'auto_load_progression', effect: 'Gewicht + 1 Schritt als Vorgabe' }),
  'coach.afterStart.deload': Object.freeze({ action: 'deload', adaptationType: null, feature: 'auto_deload', effect: 'senkt offene Sätze auf 60 %' }),
  'coach.afterStart.readiness': Object.freeze({ action: 'adapt', adaptationType: 'readiness_adjustment', feature: 'auto_readiness_adjustment', effect: 'senkt offene Sätze auf 90 %' }),
  'coach.deloadCard': Object.freeze({ action: 'deload', adaptationType: null, feature: 'auto_deload', effect: 'Empfehlung „leichtere Woche“, setzt state.deload' }),
  'coach.strengthCard.e1rm': Object.freeze({ action: 'adapt', adaptationType: 'e1rm_load_suggestion', feature: 'e1rm_load_suggestions', effect: 'kg-Vorschläge je Wiederholungszahl' }),
  'insights.plateauTips': Object.freeze({ action: 'adapt', adaptationType: 'load_progression', feature: 'auto_load_progression', effect: 'individueller kg-Vorschlag bei Stillstand' }),
  'app.progressionBadge': Object.freeze({ action: 'adapt', adaptationType: 'load_progression', feature: 'auto_load_progression', effect: '↑-Markierung „steigern“' }),
  'app.newEntry.cardio': Object.freeze({ action: 'adapt', adaptationType: 'cardio_progression', feature: 'auto_cardio_progression', effect: 'Minuten/Puls vom letzten Mal als Vorgabe' }),
  // Aufwärmsätze mit kg-Werten sind eine individuelle Lastempfehlung ohne eigenen Anpassungstyp → bewusst unbekannt → gesperrt.
  'app.suggestWarmup': Object.freeze({ action: 'adapt', adaptationType: 'warmup_load_suggestion', feature: '(kein freigegebener Typ)', effect: 'kg-Aufwärmsätze einfügen' }),
});

/** Eingabefelder, die nie autoritativ wirken (wie im Server-Adapter, ergänzt um Browser-Varianten). */
export const CLIENT_IGNORED_FIELDS = Object.freeze(['authority', 'trustedContext', 'currentRevisions', 'policy', 'policyApproved', 'isAdmin', 'is_admin',
  'reviewEvidence', 'syntheticRunId', 'testMode', 'synthetic', 'exerciseResolver', 'answerRevisions', 'subjectProfileId', 'boundAction',
  'route', 'severity', 'permissions', 'decision', 'decisionId', 'allowed', 'released', 'features', 'requestedFeatures', 'approved']);

/** @param {unknown} o @param {string} k */
const own = (o, k) => (hasOwn(o, k) ? /** @type {any} */ (o)[k] : undefined);

/** @param {any} o */
function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
  return o;
}

/**
 * Lokaler Vertrauenskontext. Immer 'local_confirmed' (kann nie gewähren), ohne Revisionen, Nachweise oder Profilbindung.
 * @param {string} action
 */
export function clientTrustedContext(action) {
  return createTrustedContext({ authority: 'local_confirmed', isAdmin: false, boundAction: ACTIONS.includes(action) ? action : null,
    subjectProfileId: null, currentRevisions: null, answerRevisions: null, reviewEvidence: [] });
}

/**
 * Ergebnis einer lokalen Safety-Prüfung.
 * @typedef {Object} ClientGateResult
 * @property {false} allowed
 * @property {string} entryPoint
 * @property {string|null} action
 * @property {string|null} adaptationType
 * @property {string} route
 * @property {number} severity
 * @property {string[]} reasonCodes
 * @property {string[]} detailCodes
 * @property {any} emergency
 * @property {ReturnType<typeof safetyDisplay>} display
 * @property {Readonly<Record<string, {allowed: true, recommendation: false}>>} neutral
 * @property {string|null} decisionId   nur zur Nachverfolgung; kein Token, keine Freigabe
 * @property {string} authority          Vertrauensstufe der Core-Entscheidung (im Browser immer 'local_confirmed')
 */

// ---------------------------------------------------------------------------------------------------------------
// P0.1b.3 (B08/B09): mehrere lokale Warnquellen und lokale Aufbewahrung bekannter, ungeklärter Warnmeldungen.
// ---------------------------------------------------------------------------------------------------------------

/** Akute lokale Warncodes (ab S3), die aufbewahrt und unabhängig je Quelle ausgewertet werden. */
export const LOCAL_WARNING_CODES = Object.freeze(['EMERGENCY_REPORTED', 'URGENT_REPORTED', 'ACUTE_STOP']);
/** Obergrenze der aufbewahrten Einträge; darüber werden die ältesten zu EINEM Sammeleintrag vereinigt (nie gelöscht). */
export const RETAINED_WARNINGS_MAX = 50;
/**
 * P0.1c.3b.3 (B39/O21/C-70): NICHT akuter Klärungsbedarf, der auf ausdrücklichen Wunsch des Aufrufers (Option
 * clarifications) ebenfalls aufbewahrt wird. Ausschließlich der bereits vorhandene Grund SAFETY_CHANGED (Route
 * NEEDS_CLARIFICATION, Schwere 1) – keine neue Regel, Frist, Symptomliste oder Schwere. Solche Einträge haben die Art
 * 'local_unverified_clarification', ergeben NIE eine Warnanzeige (localWarningState liest nur LOCAL_WARNING_CODES) und
 * werden nie automatisch aufgelöst. Ohne die Option (Altpfad, S.state) ändert sich nichts.
 */
export const RETAINED_CLARIFICATION_CODES = Object.freeze(['SAFETY_CHANGED']);

/**
 * Akute Warncodes eines einzelnen Checks über die kanonische Warnauswertung (nur Wert genau 'yes'). Ein 'no', ein
 * fehlendes oder ungültiges Feld ergibt hier KEINEN Code und hebt nie einen Code einer anderen Quelle auf. Wirft nie.
 * @param {unknown} rawCheck @returns {string[]}
 */
export function acuteWarningCodes(rawCheck) {
  return acuteCodesOf(rawCheck).codes;
}

/**
 * P0.1b.5 (B20): wie acuteWarningCodes, meldet aber zusätzlich, ob die Auswertung an einer Ausnahme scheiterte. Eine
 * unlesbare Quelle ist KEIN bestätigtes „nein“ (broken), ein fehlender oder ungültiger, aber lesbarer Check schon gar
 * keine Aussage (kein Code, nicht broken). Wirft nie. @param {unknown} rawCheck @returns {{codes: string[], broken: boolean}}
 */
function acuteCodesOf(rawCheck) {
  try {
    if (!isPlainObject(rawCheck)) return { codes: [], broken: false };
    return { codes: routeFromCurrentWarnings(rawCheck).reasonCodes.filter((c) => LOCAL_WARNING_CODES.includes(c)), broken: false };
  } catch { return { codes: [], broken: true }; }
}

/**
 * P0.1c.3b.3 (B39): Klärungsbedarf eines Checks über die kanonische Warnauswertung (nur Wert genau 'yes'), beschränkt
 * auf RETAINED_CLARIFICATION_CODES. Wirft nie. @param {unknown} rawCheck @returns {string[]}
 */
function clarificationCodesOf(rawCheck) {
  try {
    if (!isPlainObject(rawCheck)) return [];
    return routeFromCurrentWarnings(rawCheck).reasonCodes.filter((c) => RETAINED_CLARIFICATION_CODES.includes(c));
  } catch { return []; }
}

/** Platzhalter für einen unlesbaren Listeneintrag (P0.1b.4/P0.1b.5): bleibt als Hinweis auf einen technischen Fehler. */
const unreadableEntry = () => ({ kind: 'local_unverified_warning', authoritative: false, medicalClearance: false, source: 'unreadable', unreadable: true, checkId: null, capturedAt: null, reasonCodes: [], retainedAt: null });

/**
 * P0.1b.5 (B20): Codes aller Quellen einzeln + Fehlerstatus. Bereits gelesene Codes bleiben bei späteren Fehlern.
 * @param {unknown} sources @returns {{codes: string[], broken: boolean}}
 */
function collectSourceCodes(sources) {
  /** @type {Set<string>} */
  const out = new Set();
  let broken = false;
  let n = 0;
  try { n = Array.isArray(sources) ? sources.length : 0; } catch { n = 0; broken = true; }
  for (let i = 0; i < n; i++) {
    try { const r = acuteCodesOf(/** @type {unknown[]} */ (sources)[i]); for (const code of r.codes) out.add(code); if (r.broken) broken = true; } catch { broken = true; }
  }
  return { codes: sortReasonCodes([...out]), broken };
}

/**
 * P0.1b.5 (B20): Codes der Aufbewahrung + Fehlerstatus. Ein Eintrag, der kein Objekt mit Code-Liste ist (beschädigt,
 * auch per JSON möglich) oder der Platzhalter eines unlesbaren Eintrags, zählt als technischer Fehler – nie als „nein“.
 * @param {unknown} list @returns {{codes: string[], broken: boolean}}
 */
function collectRetainedCodes(list, allowed = LOCAL_WARNING_CODES) {
  /** @type {Set<string>} */
  const out = new Set();
  let broken = false;
  let n = 0;
  try { n = Array.isArray(list) ? list.length : 0; if (!Array.isArray(list) && list !== undefined && list !== null) broken = true; } catch { n = 0; broken = true; }
  for (let i = 0; i < n; i++) {
    try {
      const x = /** @type {unknown[]} */ (list)[i];
      const rc = isPlainObject(x) ? own(x, 'reasonCodes') : undefined;
      if (!Array.isArray(rc) || (isPlainObject(x) && own(x, 'unreadable') === true)) broken = true;
      if (!Array.isArray(rc)) continue;
      for (let j = 0; j < rc.length; j++) { try { const c = rc[j]; if (typeof c === 'string' && allowed.includes(c)) out.add(c); } catch { broken = true; } }
    } catch { broken = true; }
  }
  return { codes: sortReasonCodes([...out]), broken };
}

/**
 * P0.1b.5 (B20): Alle lokalen Warnquellen der Eingabe UNABHÄNGIG lesen (check, warningSources, retainedWarnings, Meldung
 * eines Lesefehlers aus dem Aufrufer). Eine werfende Quelle setzt nie die Codes der anderen zurück. Wirft nie.
 * @param {unknown} input @returns {{codes: string[], broken: boolean}}
 */
function readLocalWarnings(input) {
  /** @type {Set<string>} */
  const codes = new Set();
  let broken = false;
  /** @param {{codes: string[], broken: boolean}} r */
  const take = (r) => { for (const c of r.codes) codes.add(c); if (r.broken) broken = true; };
  try { take(collectSourceCodes([own(input, 'check')])); } catch { broken = true; }
  try { take(collectSourceCodes(own(input, 'warningSources'))); } catch { broken = true; }
  try { take(collectRetainedCodes(own(input, 'retainedWarnings'))); } catch { broken = true; }
  try { if (own(input, 'sourceReadError') === true) broken = true; } catch { broken = true; }
  // P0.1c.3b.3 (B39): aufbewahrter, nicht akuter Klärungsbedarf – nur wenn der Aufrufer ihn ausdrücklich übergibt
  // (Integration). Fügt ausschließlich RETAINED_CLARIFICATION_CODES hinzu; fehlt das Feld, bleibt alles wie bisher.
  try { if (hasOwn(input, 'retainedClarifications')) take(collectRetainedCodes(own(input, 'retainedClarifications'), RETAINED_CLARIFICATION_CODES)); } catch { broken = true; }
  return { codes: sortReasonCodes([...codes]), broken };
}

/**
 * Codes aller Quellen vereinigen (jede Quelle einzeln ausgewertet, KEIN Zusammenführen zu einem Check). Wirft nie.
 * @param {unknown} sources Liste roher Checks @returns {string[]}
 */
export function combinedWarningCodes(sources) {
  // P0.1b.4 (B17): jede Quelle in eigenem try – eine beschädigte Quelle entfernt nie die Codes der übrigen.
  return collectSourceCodes(sources).codes;
}

/**
 * Codes aus der lokalen Aufbewahrung. Felder wie resolved/cleared/authoritative werden NICHT ausgewertet: Eine
 * Auflösung gibt es in dieser Phase nicht (kein Auflösungsvertrag, keine Serverautorität). Wirft nie.
 * @param {unknown} list @returns {string[]}
 */
export function retainedWarningCodes(list) {
  // P0.1b.4 (B17): jeder Eintrag (und jeder Code) einzeln – ein beschädigter Eintrag entfernt nie die übrigen Codes.
  return collectRetainedCodes(list).codes;
}

/**
 * P0.1c.3b.3 (B39): Aufbewahrter, nicht akuter Klärungsbedarf (nur RETAINED_CLARIFICATION_CODES) einer Liste. Kein
 * Feld wie resolved/cleared wird ausgewertet (keine Auflösung). Wirft nie. @param {unknown} list @returns {string[]}
 */
export function retainedClarificationCodes(list) {
  return collectRetainedCodes(list, RETAINED_CLARIFICATION_CODES).codes;
}

/**
 * Liste eintragsweise kopieren (P0.1b.4, B17): Ein unlesbarer Eintrag wird durch einen Platzhalter ersetzt und entfernt
 * nie die übrigen Einträge (slice() hätte die ganze Kopie abgebrochen). @param {unknown[]} a @returns {any[]}
 */
function copyList(a) {
  /** @type {any[]} */
  const out = [];
  let n = 0;
  try { n = a.length; } catch { return [unreadableEntry()]; } // P0.1b.5 (B20): unlesbare Liste nie still leer
  for (let i = 0; i < n; i++) {
    try { out.push(a[i]); } catch { out.push(unreadableEntry()); }
  }
  return out;
}

/**
 * Lokale Aufbewahrung bekannter akuter Warnmeldungen (rein, ohne Speicher). Bestehende Einträge bleiben unverändert
 * erhalten; neue Warnmeldungen einer Quelle kommen als eigener Eintrag hinzu. Es gibt KEINE automatische Herabstufung:
 * weder durch Sessionende, Tageswechsel, fehlenden neuen Check, ein späteres 'no', einen neueren Zeitstempel noch durch
 * Zeitablauf. Kein Eintrag ist Serverautorität, medizinische Freigabe oder manipulationssicher.
 * Rückgabe: {list, changed}. Wirft nie (im Fehlerfall bleibt die bisherige Liste).
 * P0.1c.3b.3 (B39): opts.clarifications === true bewahrt zusätzlich je Quelle einen EIGENEN Eintrag mit dem Klärungs-
 * bedarf (RETAINED_CLARIFICATION_CODES, Art 'local_unverified_clarification') auf. Ohne die Option: unverändert.
 * @param {unknown} existing @param {unknown} sources Liste {source: string, check: unknown} @param {unknown} nowMs
 * @param {{clarifications?: boolean}} [opts]
 */
export function retainWarnings(existing, sources, nowMs, opts) {
  let withClar = false;
  try { withClar = isPlainObject(opts) && own(opts, 'clarifications') === true; } catch { withClar = false; }
  // Unbekannte Form (kein Array): wird als Eintrag behalten, nie verworfen.
  /** @type {any[]} */
  let base = [];
  // P0.1b.5 (B20): eine unlesbare Liste wird als Platzhalter (technischer Fehler) vermerkt, nie still zu „keine Warnung“.
  try { base = Array.isArray(existing) ? copyList(existing) : existing === undefined || existing === null ? [] : [existing]; } catch { base = [unreadableEntry()]; }
  try {
    /** @type {any[]} */
    const list = base;
    const retainedAt = isValidTimeMs(nowMs) ? new Date(/** @type {number} */ (nowMs)).toISOString() : null;
    const keyOf = (/** @type {any} */ x) => { try { return isPlainObject(x) ? `${String(own(x, 'source'))}|${String(own(x, 'checkId'))}|${(Array.isArray(own(x, 'reasonCodes')) ? own(x, 'reasonCodes') : []).join(',')}` : ''; } catch { return ''; } };
    const known = new Set(list.map(keyOf));
    let changed = !Array.isArray(existing) && existing !== undefined && existing !== null;
    let n = 0;
    try { n = Array.isArray(sources) ? sources.length : 0; } catch { n = 0; }
    // P0.1b.4 (B17): Indexschleife – ein werfender Eintrag bricht weder die Iteration noch die übrigen Quellen ab.
    {
      for (let i = 0; i < n; i++) {
       try {
        const src = /** @type {unknown[]} */ (sources)[i];
        const check = isPlainObject(src) ? own(src, 'check') : undefined;
        const codes = acuteWarningCodes(check);
        const clar = withClar ? clarificationCodesOf(check) : [];
        if (!codes.length && !clar.length) continue;
        const cid = isPlainObject(check) ? own(check, 'checkId') : undefined;
        const cap = isPlainObject(check) ? own(check, 'capturedAt') : undefined;
        const common = { authoritative: false, medicalClearance: false,
          source: isPlainObject(src) && typeof own(src, 'source') === 'string' ? own(src, 'source') : 'unknown',
          checkId: typeof cid === 'string' ? cid.slice(0, 200) : null, capturedAt: typeof cap === 'string' ? cap.slice(0, 64) : null };
        // Akute Warnung und nicht akuter Klärungsbedarf bleiben getrennte Einträge (eigene Art, eigene Codes).
        const entries = [...(codes.length ? [{ kind: 'local_unverified_warning', ...common, reasonCodes: codes, retainedAt }] : []),
          ...(clar.length ? [{ kind: 'local_unverified_clarification', ...common, reasonCodes: clar, retainedAt }] : [])];
        for (const entry of entries) {
          const k = keyOf(entry);
          if (known.has(k)) continue;
          known.add(k); list.push(entry); changed = true;
        }
       } catch { /* P0.1b.4 (B17): unlesbare Quelle überspringen, übrige Quellen bleiben */ }
      }
    }
    if (list.length > RETAINED_WARNINGS_MAX) {
      const cut = list.length - RETAINED_WARNINGS_MAX + 1;
      const old = list.splice(0, cut);
      // P0.1c.3b.3 (B39): der Sammeleintrag behält auch aufbewahrten Klärungsbedarf (nie stilles Entfernen).
      list.unshift({ kind: 'local_unverified_warning', authoritative: false, medicalClearance: false, source: 'collapsed', checkId: null, capturedAt: null,
        reasonCodes: sortReasonCodes([...retainedWarningCodes(old), ...retainedClarificationCodes(old)]), retainedAt, collapsedEntries: old.length });
      changed = true;
    }
    return { list, changed };
  } catch {
    return { list: base, changed: false };
  }
}

/**
 * P0.1b.4 (B13): Zwei Aufbewahrungslisten vereinigen (z. B. bisheriger und übernommener Stand desselben Kontos). Nur
 * hinzufügen, Duplikate einmal, Begrenzung über retainWarnings (Sammeleintrag behält alle bekannten Codes). Wirft nie.
 * @param {unknown} prev @param {unknown} cur @param {unknown} nowMs
 */
export function mergeRetainedWarnings(prev, cur, nowMs) {
  /** @param {unknown} x @returns {any[]} */
  const asList = (x) => { try { return Array.isArray(x) ? copyList(x) : x === undefined || x === null ? [] : [x]; } catch { return [unreadableEntry()]; } };
  // Reihenfolge: bisherige (ältere) Einträge zuerst, dann neue. Gleiche Meldung (Quelle, Check, Zeitpunkt, Codes) nur
  // einmal – unabhängig vom Aufbewahrungszeitpunkt, damit wiederholte Übernahmen idempotent sind.
  /** @param {unknown} x */
  const sig = (x) => {
    try {
      if (!isPlainObject(x)) return JSON.stringify(x);
      const rc = own(x, 'reasonCodes');
      return JSON.stringify([own(x, 'kind'), own(x, 'source'), own(x, 'checkId'), own(x, 'capturedAt'), Array.isArray(rc) ? [...rc].map(String).sort() : rc, own(x, 'collapsedEntries')]);
    } catch { return null; }
  };
  /** @type {any[]} */
  const out = [];
  const seen = new Set();
  for (const x of [...asList(prev), ...asList(cur)]) { const k = sig(x); if (k === null || !seen.has(k)) { out.push(x); if (k !== null) seen.add(k); } }
  return retainWarnings(out, [], nowMs).list;
}

/**
 * Aktuelle lokale Warnlage aus allen Quellen und der Aufbewahrung (höchste Schwere entscheidet). null = keine
 * bekannte akute Warnmeldung. Wirft nie.
 * @param {unknown} sources Liste roher Checks @param {unknown} retained
 */
export function localWarningState(sources, retained) {
  try {
    const reasonCodes = sortReasonCodes([...new Set([...combinedWarningCodes(sources), ...retainedWarningCodes(retained)])]);
    if (!reasonCodes.length) return null;
    const route = routeFor(reasonCodes);
    return { route, severity: ROUTE_SEVERITY[route], reasonCodes, emergency: emergencyNoticeFor({ route, reasonCodes }) };
  } catch {
    return null;
  }
}

/**
 * Automatische Trainingsaktion im Browser prüfen. Wirft nie; jedes Ergebnis ist gesperrt (allowed: false).
 * P0.1b.3: warningSources (weitere rohe Checks) und retainedWarnings (lokale Aufbewahrung) können Sperren nur
 * HINZUFÜGEN; sie werden einzeln ausgewertet und auch bei einer Core-Ausnahme berücksichtigt.
 * P0.1c.3b.3 (B39): retainedClarifications (optional) = aufbewahrter, nicht akuter Klärungsbedarf; fügt nur SAFETY_CHANGED hinzu.
 * @param {{entryPoint?: unknown, profile?: unknown, check?: unknown, nowMs?: unknown, sessionId?: unknown, exclusionId?: unknown, warningSources?: unknown, retainedWarnings?: unknown, retainedClarifications?: unknown, sourceReadError?: unknown}} p
 * @returns {ClientGateResult}
 */
export function evaluateClientAction(p) {
  // P0.1b.4 (B17): Vertrag „wirft nie“ auch bei werfenden Gettern im Eingabeobjekt. Rückfall: technische Sperre,
  // keine erfundene medizinische Aussage, keine Freigabe.
  try { return evaluateClientActionInner(p); } catch {
    // P0.1b.5 (B20): auch im Rückfall jede lesbare Warnquelle einzeln berücksichtigen (höchste akute Stufe hat Vorrang).
    try {
      /** @type {{codes: string[], broken: boolean}} */
      let local = { codes: [], broken: true };
      try { local = readLocalWarnings(isPlainObject(p) ? p : {}); } catch { /* bleibt technisch */ }
      const reasonCodes = sortReasonCodes([...new Set(['CORE_INTERNAL_ERROR', ...local.codes])].filter((c) => hasOwn(REASONS, c)));
      const route = routeFor(reasonCodes);
      const emergency = emergencyNoticeFor({ route, reasonCodes });
      return deepFreeze({ allowed: /** @type {false} */ (false), entryPoint: 'unknown', action: null, adaptationType: null, route, severity: ROUTE_SEVERITY[route],
        reasonCodes, detailCodes: ['CLIENT_ADAPTER_EXCEPTION', ...(local.codes.length ? ['LOCAL_WARNING_SOURCES'] : [])], emergency, display: safetyDisplay({ route, reasonCodes, emergency, kind: 'technical' }),
        neutral: {}, decisionId: null, authority: 'local_confirmed' });
    } catch {
      return deepFreeze({ allowed: /** @type {false} */ (false), entryPoint: 'unknown', action: null, adaptationType: null, route: 'NEEDS_CLARIFICATION', severity: ROUTE_SEVERITY.NEEDS_CLARIFICATION,
        reasonCodes: ['CORE_INTERNAL_ERROR'], detailCodes: ['CLIENT_ADAPTER_EXCEPTION'], emergency: null, display: safetyDisplay({ kind: 'technical', reasonCodes: ['CORE_INTERNAL_ERROR'] }),
        neutral: {}, decisionId: null, authority: 'local_confirmed' });
    }
  }
}

/** @param {unknown} p @returns {ClientGateResult} */
function evaluateClientActionInner(p) {
  /** @type {string[]} */
  const extra = [];
  /** @type {string[]} */
  const details = [];
  const input = /** @type {any} */ (isPlainObject(p) ? p : {});
  // P0.1b.5 (B20): Warnquellen ZUERST und unabhängig lesen; spätere Fehler (Metadaten, Core) setzen sie nie zurück.
  const local = readLocalWarnings(input);
  /** @type {unknown} */
  let epRaw;
  try { epRaw = own(input, 'entryPoint'); } catch { epRaw = undefined; extra.push('CORE_INTERNAL_ERROR'); details.push('ENTRY_POINT_READ_EXCEPTION'); }
  const ep = typeof epRaw === 'string' ? epRaw : null;
  const meta = ep !== null && hasOwn(CLIENT_ENTRY_POINTS, ep) ? CLIENT_ENTRY_POINTS[ep] : null;
  if (!meta) { extra.push('ACTION_UNKNOWN'); details.push('ENTRY_POINT_UNKNOWN'); }
  const action = meta && ACTIONS.includes(meta.action) ? meta.action : null;
  const adaptationType = meta ? meta.adaptationType : null;
  if (adaptationType !== null && !ADAPTATION_TYPES.includes(adaptationType)) { extra.push('ADAPTATION_TYPE_INVALID'); details.push('ADAPTATION_TYPE_UNKNOWN'); }
  try { if (CLIENT_IGNORED_FIELDS.some((k) => hasOwn(input, k))) details.push('CLIENT_AUTHORITY_FIELDS_IGNORED'); } catch { extra.push('CORE_INTERNAL_ERROR'); details.push('INPUT_READ_EXCEPTION'); }
  // P0.1b.3 (B08/B12.8) / P0.1b.4 (B17) / P0.1b.5 (B20): Warnmeldungen aller Quellen (oben einzeln gelesen) gehen vor
  // dem Core ein; eine unlesbare Quelle ist ein technischer Fehler (CORE_INTERNAL_ERROR), kein „nein“.
  if (local.codes.length) { extra.push(...local.codes); details.push('LOCAL_WARNING_SOURCES'); }
  try { if (hasOwn(input, 'retainedClarifications') && retainedClarificationCodes(own(input, 'retainedClarifications')).length) details.push('RETAINED_CLARIFICATION'); } catch { /* oben bereits als technischer Fehler gelesen */ }
  if (local.broken) { extra.push('CORE_INTERNAL_ERROR'); details.push('LOCAL_WARNING_SOURCE_UNREADABLE'); }
  /** @type {any} */
  let decision = null;
  try {
    const nowRaw = own(input, 'nowMs');
    if (!isValidTimeMs(nowRaw)) details.push('NOW_INVALID');
    const coreAction = { schemaVersion: SCHEMA_VERSION, protocolVersion: PROTOCOL_VERSION, action: action ?? 'unknown_action',
      ...(typeof own(input, 'sessionId') === 'string' ? { sessionId: own(input, 'sessionId') } : {}),
      ...(action === 'adapt' && adaptationType !== null && ADAPTATION_TYPES.includes(adaptationType) ? { adaptationType } : {}),
      ...(action === 'substitute' && typeof own(input, 'exclusionId') === 'string' ? { exclusionId: own(input, 'exclusionId') } : {}) };
    decision = assessSafety({ action: coreAction, profile: own(input, 'profile'), check: own(input, 'check'), trustedContext: clientTrustedContext(action ?? ''),
      policy: DRAFT_POLICY, now: typeof nowRaw === 'number' ? nowRaw : null });
  } catch {
    extra.push('CORE_INTERNAL_ERROR'); details.push('CLIENT_ADAPTER_EXCEPTION');
  }
  const fromCore = decision && Array.isArray(decision.reasonCodes) ? decision.reasonCodes : [];
  // Default-off: ohne Serverautorität und freigegebenes Feature nie eine Freigabe – auch bei STANDARD_SCOPE.
  const reasonCodes = sortReasonCodes([...new Set([...fromCore, ...extra, 'FEATURE_NOT_RELEASED', 'SERVER_AUTHORITY_MISSING'].filter((c) => hasOwn(REASONS, c)))]);
  const route = routeFor(reasonCodes);
  const emergency = emergencyNoticeFor({ route, reasonCodes });
  /** @type {Record<string, {allowed: true, recommendation: false}>} */
  const neutral = {};
  for (const n of NEUTRAL_CAPABILITIES) neutral[n] = { allowed: true, recommendation: false };
  const result = {
    allowed: /** @type {false} */ (false),
    entryPoint: ep ?? (() => { try { return String(epRaw); } catch { return 'unknown'; } })(),
    action,
    adaptationType,
    route,
    severity: ROUTE_SEVERITY[route],
    reasonCodes,
    detailCodes: [...new Set([...(decision && Array.isArray(decision.detailCodes) ? decision.detailCodes : []), ...details])].sort(),
    emergency,
    // P0.1b.5 (B20): technischer Fehler ohne lesbare akute Meldung → technische Anzeige (akute Route hat Vorrang).
    display: safetyDisplay({ route, reasonCodes, emergency, ...(reasonCodes.includes('CORE_INTERNAL_ERROR') ? { kind: 'technical' } : {}) }),
    neutral,
    decisionId: decision && typeof decision.decisionId === 'string' ? decision.decisionId : null,
    authority: decision && typeof decision.authority === 'string' ? decision.authority : 'local_confirmed',
  };
  return deepFreeze(result);
}

/**
 * Prüft, ob ein Objekt eine gültige lokale Freigabe wäre. Im Browser gibt es keine: immer false – unabhängig von
 * allowed-Feldern, Decision-IDs oder gespeicherten Vorschauen (Schutz gegen manipulierte oder veraltete Objekte).
 * @param {unknown} _candidate
 */
export function isClientRelease(_candidate) {
  return false;
}

// Safety-Gate der App (Phase P0.1b.2, Entwurf): verbindet die automatischen Trainingsaktionen mit dem gemeinsamen
// AZM Safety Core. Einziger Ort, der das Browser-Bündel lädt (js/azm-safety-core.browser.generated.js, abgeleitet aus
// js/core/, ohne synthetische Policy-Fabrik).
//
// Grundsätze:
//  * Jede automatische Aktion (Planübernahme, automatischer Übungstausch, geplanter Sessionstart, Laststeigerung,
//    Deload, Tagesform, e1RM-/Aufwärm-Lastvorschläge, Cardio-Vorgaben) fragt hier nach. Im Browser gibt es keine
//    Freigabe (allowed ist immer false): Es fehlen Serverautorität, freigegebene Policy, Katalog und Feature.
//  * Eingaben stammen nur aus dem lokalen Zustand. Testmodus-, Policy-, Admin- oder Autoritätsfelder im Zustand werden
//    nicht gelesen. Lokale Bestätigungen sind keine medizinische Freigabe.
//  * Neutrale Funktionen (Verlauf lesen, Ist-Werte protokollieren, korrigieren, exportieren, Aufzeichnung beenden)
//    fragen nicht nach und bleiben immer möglich.
//  * Aktuelle Warnmeldungen (state.active.safetyCheck UND state.safetyCheck, je einzeln, v3-Check-Form, sowie lokal
//    aufbewahrte ungeklärte Meldungen in state.safetyWarnings) werden ausgewertet; ab
//    Stop/Dringend/Notfall zeigt die App die Sicherheitsinformation zuerst. Eine Erfassungsoberfläche für aktuelle
//    Warnmeldungen gibt es noch nicht (P0.1c).
import * as AZM from './azm-safety-core.browser.generated.js';
import { h, openSheet } from './ui.js';
import { SAFETY_STORE_INTEGRATION } from './safety-dev-config.js';
import * as NS from './nutrition-safety.js';

export const ENTRY_POINTS = AZM.CLIENT_ENTRY_POINTS;

/** Stabiler lokaler Zeitstempel als ISO-UTC ohne Millisekunden. */
const isoNow = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

/**
 * Lokales Safety-Profil als UNBESTÄTIGTER v3-Entwurf aus vorhandenen Altdaten (nie eine Freigabe):
 * KI-Fragebogen (Alter, Schwangerschaft/Geburt, Beschwerden), frühere Gesundheitshinweise, Ausschlüsse aus 👎-Bewertungen.
 * @param {any} st
 */
export function localProfile(st, nowMs = Date.now()) {
  return localProfileStatus(st, nowMs).profile;
}
/** P0.2 (C-93): wie localProfile, meldet zusätzlich, ob frühere Gesundheitshinweise nicht lesbar waren (nie still leer). */
function localProfileStatus(/** @type {any} */ st, nowMs = Date.now()) {
  const a = (st && st.aiPlanAnswers) || {};
  const draft = AZM.legacyV2ToV3AnswerDraft({ version: 2, profile: { ageGroup: a.age ?? null, pregnancy: a.sex === 'm' ? 'not_applicable' : (a.phase ?? null), pains: Array.isArray(a.pains) ? a.pains : null } });
  const exercises = st && st.exercises && typeof st.exercises === 'object' ? Object.values(st.exercises) : [];
  const fbList = exercises.filter((e) => e && e.feedback && e.feedback.v === 'down')
    .map((e) => ({ name: String(e.name || ''), category: feedbackKind(e.feedback) }))
    // Schmerz, „Darf ich nicht“ und ungeklärte ältere Bewertungen sind KEIN gewöhnliches Missfallen (unclassified → Art unklar).
    .filter((x) => x.category === 'pain' || x.category === 'forbidden' || x.category === 'unclassified');
  let historyRefs = [];
  let historyError = false;
  try { historyRefs = AZM.legacyHistoryRefs(st || {}, isoNow(nowMs)); } catch { historyRefs = []; historyError = true; }
  return { profile: {
    schemaVersion: AZM.SCHEMA_VERSION, id: 'local-profile', revision: 0, ageBand: draft.ageBand, answers: draft.answers,
    historyRefs, stopLatches: [], exclusions: AZM.legacyExclusions(fbList), exclusionsConfirmed: false,
  }, historyError };
}

/** Feste Gründe wie aiplan.FB_REASONS (Schlüssel → Anzeigetext), ohne Import, um Zyklen zu vermeiden. */
const FB_LABELS = { equipment: 'Gerät fehlt / nicht verfügbar', pain: 'Schmerzen / unangenehm', forbidden: 'Darf ich nicht machen', dislike: 'Mag ich nicht',
  too_hard: 'Zu schwer', too_easy: 'Zu leicht', technique: 'Technik unklar' };
/** Kategorie einer 👎-Bewertung wie aiplan.feedbackCategory: fester Schlüssel, exakter alter Anzeigetext, sonst unklar. */
export function feedbackKind(fb) {
  if (!fb || fb.v !== 'down') return null;
  if (typeof fb.reason === 'string' && Object.prototype.hasOwnProperty.call(FB_LABELS, fb.reason)) return fb.reason;
  const hit = Object.entries(FB_LABELS).find(([, l]) => l === String(fb.why || '').trim());
  return hit ? hit[0] : 'unclassified';
}

/** Aktueller lokaler Check (nur v3-Form); sonst undefined → fehlende Warnangaben = unklar. @param {any} st
 * P0.1b.3 (B08): Für die Core-Entscheidung bleibt der aktive Check der Hauptcheck; ALLE Quellen werden zusätzlich
 * einzeln ausgewertet (warningSources), sodass ein „nein“ in einer Quelle nie eine Warnung der anderen aufhebt. */
export function localCheck(st) {
  try {
    const c = (st && st.active && st.active.safetyCheck) || (st && st.safetyCheck);
    return c && typeof c === 'object' && !Array.isArray(c) ? c : undefined;
  } catch { return undefined; }
}

/** Alle lokalen Warnquellen, jede für sich (aktive Session, global). Wirft nie. @param {any} st */
export function warningSources(st) {
  return readSources(st).list;
}

/** P0.1b.5 (B20): Quellen lesen und melden, ob eine davon unlesbar war (nie stilles „keine Warnung“). @param {any} st */
function readSources(st) {
  const list = [];
  let broken = false;
  try { if (st && st.active && st.active.safetyCheck !== undefined) list.push({ source: 'active', check: st.active.safetyCheck }); } catch { broken = true; }
  try { if (st && st.safetyCheck !== undefined) list.push({ source: 'global', check: st.safetyCheck }); } catch { broken = true; }
  return { list, broken };
}

/** Lokal aufbewahrte, ungeklärte Warnmeldungen (keine Serverautorität, nicht manipulationssicher). @param {any} st */
export function retainedWarnings(st) {
  return readRetained(st).list;
}

/** @param {any} st */
function readRetained(st) {
  try { return { list: st && st.safetyWarnings !== undefined ? st.safetyWarnings : [], broken: false }; } catch { return { list: [], broken: true }; }
}

/**
 * Bekannte akute Warnmeldungen der Quellen lokal aufbewahren (B09). Nur hinzufügen, nie herabstufen oder entfernen.
 * Gibt true zurück, wenn sich die Liste geändert hat. Wirft nie.
 * @param {any} st @param {number} [nowMs]
 */
export function retainLocalWarnings(st, nowMs = Date.now()) {
  try {
    if (!st || typeof st !== 'object') return false;
    const r = AZM.retainWarnings(st.safetyWarnings, warningSources(st), nowMs);
    if (r.changed) st.safetyWarnings = r.list;
    return r.changed;
  } catch { return false; }
}

/**
 * P0.1c.3a.1 (B26): Sind die Alt-Warnquellen eines (z. B. frisch geparsten) Zustands sicher lesbar? Nur Formprüfung,
 * keine medizinische Einstufung: vorhandene Checks müssen Objekte sein, deren Warnfelder fehlen oder einen bekannten
 * Antwortwert haben; die aufbewahrte Liste muss fehlen oder eine Liste sein. Wirft nie (Fehler = nicht lesbar).
 * @param {any} st
 */
export function legacyWarningsReadable(st) {
  try {
    if (!st || typeof st !== 'object' || Array.isArray(st)) return false;
    const src = readSources(st);
    const ret = readRetained(st);
    if (src.broken || ret.broken) return false;
    if (ret.list !== undefined && ret.list !== null && !Array.isArray(ret.list)) return false;
    for (const { check } of src.list) {
      if (check === null) continue;
      if (typeof check !== 'object' || Array.isArray(check)) return false;
      for (const f of AZM.CHECK_WARNING_FIELDS) {
        const v = check[f];
        if (v !== undefined && !AZM.ANSWER_VALUES.includes(v)) return false;
      }
    }
    return true;
  } catch { return false; }
}

/**
 * P0.2 (C-99/C-100): Ergebnis eines Ernährungs-Warnchecks lokal aufbewahren (nur Codes über die Felder, inkl.
 * Klärungsbedarf; nie herabstufen). Rückgabe true bei Änderung. Wirft nie. @param {any} st @param {any} source
 */
export function retainNutritionCheck(st, source, nowMs = Date.now()) {
  try {
    if (!st || typeof st !== 'object') return false;
    const r = AZM.retainWarnings(st.safetyWarnings, [source], nowMs, { clarifications: true });
    if (r.changed) st.safetyWarnings = r.list;
    return r.changed;
  } catch { return false; }
}

/**
 * P0.2: Signatur der Safety-Lage für die Absicherung asynchroner Ergebnisse (request-guard). Enthält nur Codes, die
 * Anzahl aufbewahrter Einträge und den Profilzustand (Revision/Bestätigungszeit), keine Antworten. null = nicht lesbar.
 * @param {any} st @returns {string|null}
 */
export function safetySignature(st) {
  try {
    const c = combined(st, false);
    if (c.sourceReadError) return null;
    const w = AZM.localWarningState(c.sources, c.retained);
    const ret = readRetained(st);
    if (ret.broken) return null;
    const list = Array.isArray(ret.list) ? ret.list : ret.list === undefined || ret.list === null ? [] : [ret.list];
    const p = profileState();
    if (p.state === 'unreadable') return null;
    const pr = p.profile ? { rev: /** @type {any} */ (p.profile).revision ?? null, at: /** @type {any} */ (p.profile).confirmedAt ?? null } : null;
    return JSON.stringify({ w: w ? [...w.reasonCodes].sort() : [], r: [...AZM.retainedWarningCodes(list), ...AZM.retainedClarificationCodes(list)].sort(), n: list.length + c.retained.length, p: p.state, pr });
  } catch { return null; }
}

/**
 * Aufbewahrte Warnlisten zweier Zustände vereinigen (B13). Keine bekannte Meldung geht verloren,
 * auch nicht durch die Obergrenze. Wirft nie; im Fehlerfall bleibt die erste lesbare Liste erhalten.
 * @param {any} prev @param {any} cur @param {number} [nowMs]
 */
export function mergeRetainedWarnings(prev, cur, nowMs = Date.now()) {
  try { return AZM.mergeRetainedWarnings(prev, cur, nowMs); }
  catch {
    // P0.1b.5 (B20): auch im Fehlerfall nichts verwerfen – alle lesbaren Einträge beider Listen behalten.
    const out = [];
    for (const x of [prev, cur]) {
      try {
        if (Array.isArray(x)) { for (let i = 0; i < x.length; i++) { try { out.push(x[i]); } catch { /* unlesbar */ } } } else if (x !== undefined && x !== null) out.push(x);
      } catch { /* unlesbar */ }
    }
    return out;
  }
}

/**
 * Automatische Aktion prüfen. Ergebnis ist eingefroren; allowed ist im Browser immer false.
 * @param {any} st @param {string} entryPoint @param {{sessionId?: string, exclusionId?: string, nowMs?: number}} [opts]
 */
export function gate(st, entryPoint, opts = {}) {
  const nowMs = typeof opts.nowMs === 'number' ? opts.nowMs : Date.now();
  // P0.1b.5 (B20): Eine unlesbare Quelle wird gemeldet (technischer Fehler), statt still als „keine Warnung“ zu gelten.
  // P0.1c.3a: bei eingeschalteter Integration zusätzlich der lokale Safety-Store des AKTUELLEN Kontexts (flüchtig kombiniert).
  const { sources, retained, sourceReadError, sp } = combined(st, true);
  const extra = { ...(opts.sessionId ? { sessionId: opts.sessionId } : {}), ...(opts.exclusionId ? { exclusionId: opts.exclusionId } : {}) };
  try {
    // P0.1c.3b.3 (B38): bei eingeschalteter Integration und sicher gelesenem, bestätigtem Profil des AKTUELLEN Kontexts
    // wertet der Core dieses Profil (mit Althinweisen als ungeklärte Hinweise) und den zur Aktion gebundenen Check aus.
    const sg = sp ? storedGateInput(st, entryPoint, nowMs) : null;
    const clar = sp ? sp.clarifications : [];
    const hintsError = !!sg && sg.hints.error === true; // P0.2 (C-93)
    if (sg) return withProvenance(AZM.evaluateClientAction({ entryPoint, profile: sg.profile, check: sg.check, nowMs, warningSources: sources, retainedWarnings: retained,
      retainedClarifications: clar, sourceReadError: sourceReadError || hintsError, ...extra }), sg, () => AZM.evaluateClientAction({ entryPoint, profile: sg.stored, check: sg.check, nowMs,
      warningSources: sources, retainedWarnings: retained, retainedClarifications: clar, sourceReadError: sourceReadError || hintsError, ...extra }));
    const lps = localProfileStatus(st, nowMs); // P0.2 (C-93): unlesbare Althinweise = technischer Fehler
    return AZM.evaluateClientAction({ entryPoint, profile: lps.profile, check: localCheck(st), nowMs, warningSources: sources, retainedWarnings: retained, sourceReadError: sourceReadError || lps.historyError,
      ...(sp ? { retainedClarifications: sp.clarifications } : {}), ...extra });
  } catch {
    // P0.1b.3 (B12.8): Ein Fehler in den Profildaten darf bekannte Warnmeldungen nicht verlieren → ohne Profil erneut.
    try {
      return AZM.evaluateClientAction({ entryPoint, check: localCheck(st), nowMs, warningSources: sources, retainedWarnings: retained, sourceReadError: true, ...(sp ? { retainedClarifications: sp.clarifications } : {}) });
    } catch {
      return AZM.evaluateClientAction({ entryPoint: '__gate_error__', warningSources: sources, retainedWarnings: retained, sourceReadError: true, ...(sp ? { retainedClarifications: sp.clarifications } : {}) });
    }
  }
}

/**
 * P0.1c.3b.3 (B38) – Vertrag „gespeichertes Profil im Core“ (nur Integration, flüchtig, nie gespeichert):
 *  1. Profil ausschließlich aus dem offenen Store des AKTUELLEN Kontexts, nur bei sicher gelesenem Stand (kein Lesefehler)
 *     und gültigem Profil. Keine erfundene ID, Revision oder Bestätigungszeit; Autorität bleibt 'local_confirmed'.
 *  2. Check: nur der gespeicherte Check, der an GENAU die Core-Aktion des Einstiegspunkts gebunden ist (Store-Schlüssel =
 *     boundAction). Profil-ID, Revision, Sitzung und Aktion prüft der Core selbst; kein Check einer anderen Aktion.
 *  3. Althinweise bleiben wirksam, ohne zu Antworten zu werden: frühere Gesundheitshinweise (healthHistory) und positive
 *     Altantworten des KI-Fragebogens als UNGEKLÄRTE historyRefs, alte 👎-Ausschlüsse als ungeklärte Ausschlüsse; bei
 *     vorhandenen Altausschlüssen gelten die Ausschlüsse als unbestätigt. Antworten und Altersgruppe stammen nur aus dem
 *     bestätigten Profil. Ein Widerspruch (z. B. altes „ja“, neues „nein“) ergibt im Core SAFETY_CONFLICT.
 *  4. Kein Profil (none), nicht lesbar, nicht verfügbar: bisheriger Weg (Altprofil + Altcheck); ein Lesefehler ist
 *     zusätzlich ein technischer Fehler (storePart).
 * Rückgabe null = bisheriger Weg. Wirft nie.
 * @param {any} st @param {string} entryPoint @param {number} nowMs
 */
function storedGateInput(st, entryPoint, nowMs) {
  try {
    const s = openStore();
    if (!s) return null;
    const status = s.status();
    if (status.readError || status.closed) return null;
    const snap = s.snapshot();
    const stored = snap.profile;
    if (!stored || AZM.validateSafetyProfile(stored).ok !== true) return null;
    const meta = Object.prototype.hasOwnProperty.call(AZM.CLIENT_ENTRY_POINTS, entryPoint) ? AZM.CLIENT_ENTRY_POINTS[entryPoint] : null;
    const action = meta ? meta.action : null;
    const checks = snap.checks || {};
    const check = action && Object.prototype.hasOwnProperty.call(checks, action) && checks[action] && checks[action].boundAction === action ? checks[action] : undefined;
    const hints = legacyHints(st, nowMs);
    const profile = { ...stored, historyRefs: [...stored.historyRefs, ...hints.historyRefs], exclusions: [...stored.exclusions, ...hints.exclusions],
      exclusionsConfirmed: stored.exclusionsConfirmed === true && hints.exclusions.length === 0 };
    return { profile, stored, check, action, hints };
  } catch { return null; }
}

/**
 * Althinweise (nur lesend aus S.state, nie geschrieben): ungeklärte historyRefs (healthHistory + positive Altantworten)
 * und ungeklärte Altausschlüsse. Altes „nein“, „unbekannt“ und die Altersangabe werden NICHT übernommen (keine Aufwertung
 * zu Antworten). Wirft nie (Fehler → leere Hinweise, der Core-Weg bleibt konservativ). @param {any} st @param {number} nowMs
 */
function legacyHints(st, nowMs) {
  try {
    const lps = localProfileStatus(st, nowMs);
    const lp = lps.profile;
    if (lps.historyError) throw new Error('LEGACY_HISTORY_UNREADABLE');
    const now = isoNow(nowMs);
    const answerRefs = AZM.TRAINING_TOPICS.filter((/** @type {string} */ t) => lp.answers[t] && lp.answers[t].value === 'yes')
      .map((/** @type {string} */ t) => ({ eventId: `legacy-answer-${t}`, topic: t, reportedValue: 'yes', state: 'unresolved', source: 'legacy_ai_answers',
        observedAt: null, importedAt: now, profileRevision: 0, supersedesEventId: null }));
    return { historyRefs: [...lp.historyRefs, ...answerRefs], exclusions: lp.exclusions, error: false };
  } catch {
    // P0.2 (C-93): nicht lesbare Althinweise sind KEIN „keine Hinweise“: Fehler wird gemeldet (technischer Fehler im Gate).
    return { historyRefs: [], exclusions: [], error: true };
  }
}

/**
 * Herkunft der Gate-Eingaben (nur Kennungen und Zahlen, keine Gesundheitsangaben) an das Ergebnis anhängen.
 * legacyOnlyCodes = Gründe, die NUR durch die Althinweise entstehen (Vergleich mit dem gespeicherten Profil allein).
 * @param {any} g @param {any} sg @param {() => any} storedOnly
 */
function withProvenance(g, sg, storedOnly) {
  let legacyOnlyCodes = [];
  try { const b = storedOnly(); legacyOnlyCodes = g.reasonCodes.filter((/** @type {string} */ c) => !b.reasonCodes.includes(c)); } catch { legacyOnlyCodes = []; }
  const provenance = Object.freeze({ profileSource: 'safety_store', profileId: sg.stored.id, profileRevision: sg.stored.revision,
    checkSource: sg.check ? 'safety_store_bound' : 'none', checkId: sg.check ? sg.check.checkId : null, checkAction: sg.check ? sg.check.boundAction : null, action: sg.action,
    legacyHistoryRefs: sg.hints.historyRefs.length, legacyExclusions: sg.hints.exclusions.length, legacyHintsError: sg.hints.error === true, legacyOnlyCodes: Object.freeze(legacyOnlyCodes) });
  return Object.freeze({ ...g, provenance });
}

/** Darf die automatische Aktion laufen? Nur bei allowed === true UND gültigem Freigabevertrag (im Browser nie). */
export const released = (g) => !!g && g.allowed === true && AZM.isClientRelease(g);

/** Aktuelle Warnlage ohne Aktion (für Banner): Anzeige mit Vorrang ab Stop/Dringend/Notfall. @param {any} st
 * P0.1b.3: alle Quellen einzeln + lokale Aufbewahrung; höchste Schwere entscheidet. null = keine akute Meldung. */
export function currentNotice(st) {
  const c = combined(st, false);
  const w = AZM.localWarningState(c.sources, c.retained);
  if (!w || w.severity < 3) return null;
  return AZM.safetyDisplay({ route: w.route, reasonCodes: w.reasonCodes, emergency: w.emergency });
}

/** Anzeige für eine Server-Sperrantwort (safety-Objekt) oder eine lokale Entscheidung. */
export const display = (safety, code) => AZM.safetyDisplay(safety, { code });

/** Zentrale Darstellung einer Safety-Anzeige (statisch, lokal, ohne Netz/Anmeldung/KI). */
export function safetyBox(d) {
  return h('div', { class: `card inner stack safety-box ${d.priority ? 'warn' : ''}`, 'data-code': 'SAFETY_DISPLAY', 'data-kind': d.kind, role: d.priority ? 'alert' : 'status' },
    h('strong', {}, d.title),
    d.lines.map((l) => h('p', { class: 'small' }, l)),
    d.priority ? h('p', { class: 'small muted', 'data-code': 'SAFETY_SECONDARY' }, d.secondary) : null,
    d.priority ? techNoteEl() : null,
    h('p', { class: 'small muted', 'data-code': 'SAFETY_DRAFT' }, d.draftLabel));
}

/** Sheet mit Safety-Anzeige; extra = zusätzliche (neutrale) Knöpfe; attrs (P0.1d) = zusätzliche Kennungs-Attribute.
 * @param {any} d @param {string|null} [title] @param {[string, () => void][]} [extra] @param {Record<string, string>|null} [attrs] */
export function showSafety(d, title = null, extra = [], attrs = null) {
  // P0.1c.3b.3 (B37): Die Warnanzeige zeigt Angaben des Kontexts, in dem sie geöffnet wurde. Mit Integration ist sie an
  // Kontext und Generation gebunden: Kontowechsel/Abmelden schließt sie, veraltete Knöpfe bewirken nichts. Ohne
  // Integration unverändert.
  const guard = INTEG.on ? contextGuard() : null;
  /** @type {() => void} */
  let unsub = () => {};
  /** @type {() => void} */
  let untrack = () => {};
  const cleanup = () => { unsub(); untrack(); unsub = () => {}; untrack = () => {}; };
  /** @type {HTMLElement|null} */
  let root = null;
  const closeFn = openSheet(title || d.title, (close) => {
    root = h('div', { class: 'stack', 'data-code': 'SAFETY_BLOCKED', 'data-kind': d.kind, ...(attrs || {}) },
      safetyBox(d),
      ...extra.map(([label, fn]) => h('button', { class: 'btn block', onclick: () => { if (guard && !guard.current()) { close(); return; } close(); fn(); } }, label)),
      h('button', { class: 'btn block', onclick: () => close() }, 'Schließen'));
    return root;
  }, { onClose: () => cleanup() });
  if (guard && root) {
    const r = /** @type {HTMLElement} */ (root);
    untrack = trackDialog(r, cleanup);
    unsub = onSafetyChange(() => { if (!r.isConnected) { cleanup(); return; } if (!guard.current()) { cleanup(); closeFn(); } });
  }
}

// =====================================================================================================================
// P0.1c.3a – Interne Integration des lokalen Safety-Stores (Entwicklungs-Flag, Standard AUS; js/safety-dev-config.js).
//
//  * Bei ausgeschaltetem Flag ändert sich nichts: Store und Erfassungsbaustein werden nicht geladen, gate() und
//    currentNotice() lesen wie bisher nur die Altfelder.
//  * Bei eingeschaltetem Flag lädt NUR dieses Modul js/safety-local-store.js und js/safety-capture.js (dynamisch) und
//    übergibt ihnen den hier geladenen Browser-Core – safety-gate bleibt einziger Zugang zum Core.
//  * Genau ein Store je Benutzerkontext. Vor der Kontextbestimmung gilt ein technischer Fehler (keine Freigabe; im
//    Browser gibt es ohnehin nie eine Freigabe). Kontextwechsel: alte Instanz schließen, Generation erhöhen, neue öffnen.
//  * Der kombinierte Safety-Kontext wird bei JEDEM Aufruf neu und flüchtig gebildet und nie gespeichert.
// =====================================================================================================================

/** Technische Wartezeit auf die Schreibsperre (keine medizinische Frist). */
export const LOCK_TIMEOUT_MS = 5000;
/** Frühestens nach dieser Zeit wird ein fehlgeschlagenes Speichern beim nächsten Gate-Aufruf erneut versucht (keine Schleife). */
export const FLUSH_RETRY_MIN_MS = 10000;

/**
 * @typedef {{ on: boolean, mods: any, loading: Promise<any>|null, loadError: boolean, store: any, contextKey: string|null,
 *   generation: number, requested: unknown, contextKnown: boolean, contextError: string|null, flushing: Promise<any>|null,
 *   lastFlushAt: number, listeners: Array<(ev: {kind: string, generation: number}) => void>, parked: Map<string, any> }} IntegState
 */
/** @type {IntegState} */
const INTEG = {
  on: /** @type {boolean} */ (SAFETY_STORE_INTEGRATION) === true,
  mods: null, loading: null, loadError: false,
  store: null, contextKey: null, generation: 0,
  requested: undefined, contextKnown: false, contextError: null,
  flushing: null, lastFlushAt: -Infinity,
  listeners: [],
  // P0.1c.3a.1 (B25): geschlossene Instanzen mit noch UNGESPEICHERTEN Warnungen, je Kontext höchstens eine. Nur im
  // Arbeitsspeicher dieser App-Instanz (kein S.state, kein localStorage außer dem eigenen Store-Schlüssel, keine Cloud).
  // Umfang: ein Eintrag je in dieser App-Instanz benutztem Kontext mit ungespeicherten Warnungen; je Eintrag höchstens
  // die Core-Obergrenze aufbewahrter Warnungen. Ein Eintrag entfällt, sobald seine Warnungen gespeichert sind oder eine
  // neue Instanz desselben Kontexts sie übernommen hat. Neuladen/Absturz beendet ihn (siehe Spezifikation).
  parked: new Map(),
};

/** Ist die interne Integration eingeschaltet? (nur über js/safety-dev-config.js) */
export const storeIntegrationEnabled = () => INTEG.on;

/** App benachrichtigen (nur für den AKTUELLEN Kontext). @param {string} kind @param {number} gen */
function notify(kind, gen = INTEG.generation) {
  if (gen !== INTEG.generation) return; // Ergebnisse eines alten Kontexts erscheinen nie im neuen
  sweepDialogs(); // B37: ersetzte/entfernte Dialoge vor der Rückmeldung abmelden
  for (const fn of INTEG.listeners) { try { fn({ kind, generation: gen }); } catch (e) { console.error(e); } }
}
/** Rückmeldung bei Änderungen der Safety-Lage (neuer Store, storage-Ereignis, Akutmeldung, Speicherfehler). @param {(ev: any) => void} fn */
export function onSafetyChange(fn) {
  if (typeof fn !== 'function') return () => {};
  INTEG.listeners.push(fn);
  // P0.1c.3b.1: Abmelden des Rückrufs (Erfassungsdialog), damit geschlossene Dialoge keine Rückmeldungen mehr erhalten.
  return () => { const i = INTEG.listeners.indexOf(fn); if (i >= 0) INTEG.listeners.splice(i, 1); };
}

function loadModules() {
  if (!INTEG.on || INTEG.loading) return INTEG.loading;
  INTEG.loading = Promise.all([import('./safety-local-store.js'), import('./safety-capture.js')])
    .then(([st, cap]) => {
      INTEG.mods = { st, cap };
      // P0.1c.3b.1 (B29): Meldungen, die während des Ladens für den bereits bestimmten (angeforderten) Kontext erfasst
      // wurden, gehören zu genau diesem Kontext – sofern er sich seitdem nicht geändert hat (gleiche Generation).
      const pending = currentBind();
      if (INTEG.contextKnown) openRequested();
      adoptPendingVolatile(pending);
      notify('loaded');
    })
    .catch(() => { INTEG.loadError = true; notify('error'); });
  return INTEG.loading;
}

/**
 * Aktuellen Benutzerkontext setzen ({kind:'guest'} | {kind:'user', userId}). Aufruf durch die App nach jeder
 * Kontextbestimmung (Start, Login, Logout, Kontowechsel). Ohne Integration wirkungslos. Wirft nie.
 * @param {unknown} ctx
 */
export function setSafetyContext(ctx) {
  try {
    if (!INTEG.on) return;
    // P0.1c.3b.2 (O20): Eine erneute IDENTISCHE Kontextanforderung ist kein Kontextwechsel – sie darf einen noch wirksamen
    // flüchtigen Warnzustand nicht verdrängen (keine neue Generation). Jede abweichende Anforderung bleibt ein Wechsel.
    const same = INTEG.contextKnown && sameContextRequest(INTEG.requested, ctx);
    INTEG.requested = ctx; INTEG.contextKnown = true;
    // Ohne geladene Module: neue Generation je (abweichender) Kontextanforderung, damit flüchtige Meldungen und offene
    // Dialoge eines früheren Kontexts nie im neuen erscheinen (B29). Geöffnet wird nach dem Laden.
    if (!INTEG.mods) { if (same) { loadModules(); return; } INTEG.generation += 1; loadModules(); notify('context'); return; }
    if (same && !INTEG.store && INTEG.contextKey === null && INTEG.contextError === 'CONTEXT_INVALID') return;
    openRequested();
    notify('context');
  } catch (e) { console.error(e); }
}

/** Gleiche Kontextanforderung? Nur einfache Objekte mit gleicher Art und gleicher Kennung (sonst: verschieden). @param {unknown} a @param {unknown} b */
function sameContextRequest(a, b) {
  try {
    const x = /** @type {any} */ (a); const y = /** @type {any} */ (b);
    if (!x || !y || typeof x !== 'object' || typeof y !== 'object') return false;
    const kx = Object.keys(x).sort().join(','); const ky = Object.keys(y).sort().join(',');
    return kx === ky && x.kind === y.kind && x.userId === y.userId && (typeof x.kind === 'string');
  } catch { return false; }
}

/** Speicheradapter: localStorage erst beim Zugriff lesen (ein blockierter Speicher wirft im Store, nicht hier). */
const storageAdapter = Object.freeze({
  getItem: (/** @type {string} */ k) => window.localStorage.getItem(k),
  setItem: (/** @type {string} */ k, /** @type {string} */ v) => window.localStorage.setItem(k, v),
  /** storage-Ereignis betrifft denselben Speicher? */
  isArea: (/** @type {unknown} */ a) => a === window.localStorage,
});

function openRequested() {
  const { st } = INTEG.mods;
  const key = st.contextKeyFor(INTEG.requested);
  if (INTEG.store && key === INTEG.contextKey && !INTEG.store.status().closed) return;
  const old = INTEG.store;
  // 1. alte Instanz schließen (keine Übernahmen mehr); ihre bekannten Warnungen nur in IHREM Kontext sichern. Bleiben
  //    Warnungen ungespeichert (Speicherfehler, keine Koordination), wird die Instanz für diesen Kontext geparkt (B25).
  if (old) { try { old.close(); park(old); } catch { /* alter Kontext: nie im neuen anzeigen */ } }
  // 2. Generation erhöhen (entwertet Entwürfe und Callbacks des alten Kontexts); 3. neue Instanz öffnen.
  INTEG.generation += 1; INTEG.store = null; INTEG.contextKey = key; INTEG.contextError = null; INTEG.flushing = null; INTEG.lastFlushAt = -Infinity;
  if (!key) { INTEG.contextError = 'CONTEXT_INVALID'; return; }
  try {
    const coordinator = typeof navigator !== 'undefined' && navigator.locks ? st.webLocksCoordinator(navigator.locks, { timeoutMs: LOCK_TIMEOUT_MS }) : null;
    INTEG.store = st.createSafetyLocalStore(AZM, { storage: storageAdapter, now: Date.now, contextKey: key, generation: INTEG.generation, coordinator, onLateWarning: lateWarning });
    INTEG.store.load();
    // B25: ungespeicherte Warnungen einer früheren Instanz DESSELBEN Kontexts wieder verfügbar machen (nur vereinigen).
    const prev = INTEG.parked.get(key);
    if (prev) { const c = INTEG.store.carryOver(prev); if (c.ok) INTEG.parked.delete(key); }
    if (INTEG.store.warningContext().unsavedWarnings) retryFlush(true);
  } catch { INTEG.store = null; INTEG.contextError = 'STORE_UNAVAILABLE'; }
}

/**
 * B25: Geschlossene Instanz parken, solange sie ungespeicherte Warnungen hat, und einen Speicherversuch in IHREM Kontext
 * starten. Ergebnisse alter Kontexte erzeugen keine Rückmeldung an die Oberfläche. @param {any} old
 */
function park(old) {
  let key = null;
  try { key = old.status().contextKey; } catch { return; }
  if (!key) return;
  const prev = INTEG.parked.get(key);
  if (prev && prev !== old) { try { old.carryOver(prev); } catch { /* bleibt geparkt */ return; } }
  INTEG.parked.set(key, old);
  flushParked(old, key);
}
/** Geparkte Instanzen mit laufendem Speicherversuch (Stores sind eingefroren, daher kein Feld am Objekt). */
const parkedFlushing = new WeakSet();
/** Speicherversuch einer geparkten Instanz; nach Erfolg ohne Restwarnungen entfällt sie. @param {any} s @param {string} key */
function flushParked(s, key) {
  if (parkedFlushing.has(s)) return;
  parkedFlushing.add(s);
  s.flush().catch(() => null).then(() => {
    parkedFlushing.delete(s);
    let dirty = true;
    try { dirty = s.status().dirty; } catch { dirty = true; }
    if (!dirty && INTEG.parked.get(key) === s) INTEG.parked.delete(key);
  });
}
/** Alle geparkten Instanzen erneut versuchen (nur auf Anlass: storage-Ereignis, Sichtbarkeit). */
function retryParked() { for (const [k, s] of INTEG.parked) flushParked(s, k); }
/**
 * P0.1c.3b.1 (B28): Eine GESCHLOSSENE Instanz hat nachträglich eine eigene Warnung erhalten (verspäteter Rückruf). Ist ihr
 * Kontext gerade wieder aktiv, wird die Warnung sofort in die aktuelle Instanz übernommen (nur vereinigen) und dort
 * gespeichert; sonst wird die Instanz (erneut) für ihren Kontext geparkt. Höchstens ein Parkeintrag je Kontext. Wirft nie.
 * @param {any} old
 */
function lateWarning(old) {
  try {
    const key = old.status().contextKey;
    const cur = INTEG.store;
    if (cur && cur !== old && INTEG.contextKey === key && !cur.status().closed) {
      const c = cur.carryOver(old);
      if (c.ok) { retryFlush(true); notify('late'); return; }
    }
    park(old);
  } catch { /* Rückruf eines alten Kontexts: nie im neuen anzeigen */ }
}

/** Ungespeicherte Warnungen erneut speichern – nur auf Anlass (Gate-Aufruf gedrosselt, storage, Sichtbarkeit). */
function retryFlush(force = false) {
  const s = INTEG.store;
  if (!s || INTEG.flushing) return;
  try { if (!s.warningContext().unsavedWarnings) return; } catch { return; }
  const t = Date.now();
  if (!force && t - INTEG.lastFlushAt < FLUSH_RETRY_MIN_MS) return;
  INTEG.lastFlushAt = t;
  const gen = INTEG.generation;
  INTEG.flushing = s.flush().catch(() => null).then((/** @type {any} */ r) => {
    if (gen === INTEG.generation) INTEG.flushing = null;
    notify(savedOk(r) ? 'saved' : 'save_failed', gen);
    return r;
  });
}

if (INTEG.on && typeof window !== 'undefined') {
  // Mehrtab: nur der eigene Kontextschlüssel; key === null (clear) betrifft auch den eigenen. Fremde Schlüssel: ignoriert.
  // P0.1c.3b.1 (B30): Geparkte Instanzen werden auch ohne aktuellen Store und bei Ereignissen IHRES Schlüssels erneut
  // gespeichert (je im eigenen Kontext, ohne Rückmeldung an die Oberfläche). Unbeteiligte Schlüssel: nichts.
  window.addEventListener('storage', (e) => {
    try { if (e.storageArea && !storageAdapter.isArea(e.storageArea)) return; } catch { return; }
    for (const [k, p] of INTEG.parked) { let sk = null; try { sk = p.storageKey; } catch { sk = null; } if (e.key === null || e.key === sk) flushParked(p, k); }
    const s = INTEG.store;
    if (!s) return;
    if (e.key !== null && e.key !== s.storageKey) return;
    s.load(); retryFlush(true); retryParked(); notify('storage');
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    retryParked();
    const s = INTEG.store;
    if (!s) return;
    s.load(); retryFlush(true); notify('visible');
  });
  loadModules();
}

/** Lesbare Einträge einer (Alt-)Liste einzeln kopieren; eine beschädigte Liste reißt die übrigen nie mit. @param {unknown} x */
function entriesOf(x) {
  /** @type {unknown[]} */
  const out = [];
  try {
    if (x === undefined || x === null) return out;
    if (!Array.isArray(x)) { out.push(x); return out; }
    for (let i = 0; i < x.length; i++) { try { out.push(x[i]); } catch { out.push({ unreadable: true }); } }
  } catch { out.push({ unreadable: true }); }
  return out;
}

/** Store-Anteil des kombinierten Kontexts (null = Integration aus). Wirft nie. */
function storePart(allowRetry = false) {
  if (!INTEG.on) return null;
  const s = INTEG.store;
  if (!s) return { retained: [], clarifications: volatileClarifications(), checks: [], technical: true, saveError: false, coordinationUnavailable: false, missing: true };
  try {
    const wc = s.warningContext();
    /** @type {unknown[]} */
    let checks = [];
    let technical = wc.technicalError === true;
    try { checks = Object.values(s.snapshot().checks); } catch { technical = true; }
    if (allowRetry) retryFlush(false);
    const retained = entriesOf(wc.retainedWarnings);
    return { retained, clarifications: [...retained, ...volatileClarifications()], checks, technical, saveError: wc.unsavedWarnings === true && !!wc.saveError, coordinationUnavailable: wc.coordinationUnavailable === true, missing: false };
  } catch { return { retained: [], clarifications: volatileClarifications(), checks: [], technical: true, saveError: false, coordinationUnavailable: false, missing: true }; }
}

/**
 * Flüchtiger kombinierter Safety-Kontext (nie gespeichert): Altfelder (nur lesend) + Store des aktuellen Kontexts.
 * Alle Quellen werden unabhängig übergeben; die Einstufung erfolgt ausschließlich im Core. @param {any} st @param {boolean} allowRetry
 */
function combined(st, allowRetry) {
  const src = readSources(st);
  const ret = readRetained(st);
  const sp = storePart(allowRetry);
  const sources = src.list.map((x) => x.check);
  if (!sp) return { sources, retained: ret.list, sourceReadError: src.broken || ret.broken, sp };
  // P0.1c.3b.1 (B29): flüchtige Akutmeldungen der aktuellen Bindung (nur Arbeitsspeicher), unabhängig vom Store.
  return { sources: [...sources, ...sp.checks, ...volatileSources()], retained: [...entriesOf(ret.list), ...sp.retained], sourceReadError: src.broken || ret.broken || sp.technical, sp };
}

/** Ergebnis eines flush: gespeichert oder nichts zu tun (bereits gespeichert, unverändert). @param {any} f */
const savedOk = (f) => !!f && (f.saved === true || (f.nothingToDo === true && !f.error));
/** Fehlende Voraussetzung des Akutpfads (ohne offenen Store). */
function missingReason() {
  if (!INTEG.on) return 'INTEGRATION_OFF';
  if (INTEG.loadError) return 'MODULES_LOAD_FAILED';
  if (!INTEG.mods) return 'MODULES_NOT_LOADED';
  if (!INTEG.contextKnown) return 'CONTEXT_UNKNOWN';
  if (INTEG.contextError) return INTEG.contextError; // CONTEXT_INVALID | STORE_UNAVAILABLE
  return 'STORE_UNAVAILABLE';
}
/** @param {any} st */
function safeNotice(st) { try { return currentNotice(st); } catch { return null; } }

/** Technischer Zusatz zur Warnansicht (nur mit Integration). Texte sind Entwürfe, fachlich ungeprüft. */
function techNoteText() {
  const sp = storePart(false);
  if (!sp || !sp.technical) return null;
  if (sp.missing) return 'Technischer Hinweis: Sicherheitsangaben sind auf diesem Gerät gerade nicht verfügbar.';
  if (sp.coordinationUnavailable) return 'Technischer Hinweis: In diesem Browser können Sicherheitsangaben nicht gespeichert werden.';
  if (sp.saveError) return 'Technischer Hinweis: Diese Meldung ist auf diesem Gerät noch nicht gespeichert.';
  return 'Technischer Hinweis: Gespeicherte Sicherheitsangaben konnten nicht sicher gelesen werden.';
}
function techNoteEl() {
  const t = techNoteText();
  return t ? h('p', { class: 'small muted', 'data-code': 'SAFETY_TECH_NOTE' }, t) : null;
}

/**
 * Zustand der Integration für App und Tests (nur lesend, ohne Gesundheitsdaten). Wirft nie.
 */
export function storeIntegrationStatus() {
  if (!INTEG.on) return Object.freeze({ enabled: false });
  const s = INTEG.store;
  let st = null;
  try { st = s ? s.status() : null; } catch { st = null; }
  return Object.freeze({ enabled: true, contextKnown: INTEG.contextKnown, contextKey: INTEG.contextKey, generation: INTEG.generation, contextError: INTEG.contextError,
    modulesLoaded: !!INTEG.mods, loadError: INTEG.loadError, storeOpen: !!s, load: st ? st.load : null, healthy: st ? st.healthy : false,
    technicalError: st ? st.technicalError : true, canCommit: st ? st.canCommit : false, dirty: st ? st.dirty : false,
    lastSaveError: st ? st.lastSaveError : null, coordination: st ? st.coordination : 'unavailable', storageKey: s ? s.storageKey : null, techNote: techNoteText(),
    // P0.1c.3a.1: fehlende Voraussetzung ohne offenen Store; Anzahl geparkter Kontexte (nur Zahl, keine Daten).
    unavailableReason: s ? null : missingReason(), parkedContexts: INTEG.parked.size,
    // P0.1c.3b.3: Belegung des Entwurfsregisters (nur Zahlen)
    draftRegistry: st && st.draftRegistry ? st.draftRegistry : null });
}

/** Kontext für Entwürfe des Erfassungsbausteins ({accountKey, generation}) oder null, solange kein Store offen ist. */
export function captureContext() {
  const s = INTEG.store;
  return INTEG.on && s ? Object.freeze({ accountKey: s.contextKey, generation: s.generation }) : null;
}

/** Erfassungsbaustein mit dem Browser-Core (für die spätere Oberfläche P0.1c.3b; hier nur intern genutzt). */
export function newCapture() {
  if (!INTEG.on || !INTEG.mods) return null;
  const newId = () => (crypto && crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
  return INTEG.mods.cap.createSafetyCapture(AZM, { now: Date.now, newId });
}

/**
 * Interner Akutpfad (§10.6, ohne Oberfläche). Verbindliche Reihenfolge:
 *   1. Meldung erfasst (Aufrufer) → 2. synchron flüchtig aufbewahren → 3. Core auswerten → 4. Warnansicht (Rückmeldung
 *   'acute' an die App, synchron) → 5. asynchron speichern → 6. bei Speicherfehler technischer Zusatz ('save_failed').
 * Gibt {ok, order, notice, saved: Promise} zurück. Wirft nie. @param {unknown} event @param {any} st
 */
export function reportWarningEvent(event, st) {
  /** @type {string[]} */
  const order = [];
  const s = INTEG.store;
  // P0.1c.3a.1 (§7): ohne offenen Store kann nichts aufbewahrt werden. Die Rückgabe nennt die konkrete Voraussetzung,
  // die fehlt; notice ist die aktuelle Warnlage aus den übrigen Quellen (nie eine erfundene Entwarnung).
  if (!INTEG.on) return { ok: false, errors: ['INTEGRATION_OFF'], order, notice: safeNotice(st), saved: Promise.resolve(null) };
  if (!s) {
    // P0.1c.3b.1 (B29): Ohne Store wird ein eindeutig dem AKTUELLEN Kontext (Konto und Generation) gebundenes Ereignis
    // trotzdem flüchtig aufbewahrt, im Core ausgewertet und angezeigt. Fremde/veraltete Ereignisse: nichts.
    const fields = boundEventFields(event);
    if (!fields) return { ok: false, errors: [INTEG.contextKey ? 'CONTEXT_STALE' : missingReason()], order, notice: safeNotice(st), persistence: 'none', saved: Promise.resolve(null) };
    const gen = INTEG.generation;
    for (const f of fields) volAdd(currentBind(), f);
    order.push('volatile');
    const notice = safeNotice(st); order.push('evaluated');
    if (fields.length) { notify('acute', gen); order.push('displayed'); }
    order.push('save_impossible');
    return { ok: true, errors: [], order, notice, persistence: 'impossible', reason: missingReason(), saved: Promise.resolve(null) };
  }
  const gen = INTEG.generation;
  const r = s.retainEvent(event); order.push('retained');
  if (!r.ok) return { ok: false, errors: r.errors, order, notice: currentNotice(st), saved: Promise.resolve(null) };
  const notice = currentNotice(st); order.push('evaluated');
  notify('acute', gen); order.push('displayed');
  const saved = s.flush().catch(() => null).then((/** @type {any} */ f) => {
    // §7: bereits gespeichert und unverändert (nothingToDo) ist KEIN Speicherfehler.
    order.push(savedOk(f) ? 'saved' : 'save_failed');
    if (!savedOk(f)) notify('save_failed', gen);
    return f;
  });
  return { ok: true, errors: [], order, notice, saved };
}

// =====================================================================================================================
// P0.1c.3b.1 – Unabhängiger Akutpfad (B29) und interne Schnittstellen der Erfassungsoberfläche.
//
//  A. Erfassung und unmittelbare Core-Auswertung: jede Antwort „ja“ wird SOFORT flüchtig in VOL eingetragen (nur
//     Arbeitsspeicher dieser Seite, gebunden an den aktuellen Kontext bzw. – ohne Kontext – an die aktuelle Generation)
//     und über currentNotice() im Core ausgewertet. Kein Store, keine Module, kein Profil, kein Netz nötig.
//  B. Anzeige/Unterbrechung: synchrone Rückmeldung 'acute' an die App.
//  C. Kontextgebundene flüchtige Aufbewahrung im Store (retainEvent), falls ein Store des eigenen Kontexts offen ist.
//  D. Asynchrone Speicherung (flush); Ergebnis 'saved' nur nach zurückgelesenem Schreiben.
//  Die Einstufung (Route, Codes, Vorrang) erfolgt ausschließlich im Core. VOL wird nie gespeichert, nie gesendet und
//  nie aufgelöst. Grenze: je Bindung höchstens die vier Warnfelder (Einträge je Feld zusammengefasst).
// =====================================================================================================================

/** @type {Map<string, Map<string, Record<string, unknown>>>} Bindung → Feld → Quelle im Check-Format. */
const VOL = new Map();
/** Aktuelle Bindung: Kontext (eindeutig) oder – ohne gültigen Kontext – nur diese Generation (nie einem Konto zugeordnet). */
function currentBind() { return INTEG.contextKey ? `ctx:${INTEG.contextKey}` : INTEG.contextKnown ? `req:${INTEG.generation}` : `nocontext:${INTEG.generation}`; }
/**
 * Nach dem Laden der Module: flüchtige Meldungen der Bindung „angeforderter Kontext, Generation g“ in den nun geöffneten
 * Kontext übernehmen und – falls ein Store offen ist – dort als Warnereignis aufbewahren und speichern. Nur wenn die
 * Bindung ein angeforderter (bekannter) Kontext war; „nocontext“ (Konto unbekannt) wird nie zugeordnet. @param {string} pending
 */
function adoptPendingVolatile(pending) {
  try {
    if (!pending.startsWith('req:') || pending === currentBind()) return;
    if (Number(pending.slice(4)) !== INTEG.generation - 1) return; // Kontext seitdem gewechselt → nicht zuordnen
    ADOPTED = { from: pending, fromGen: Number(pending.slice(4)), to: currentBind(), toGen: INTEG.generation };
    const m = VOL.get(pending);
    if (!m) return;
    VOL.delete(pending);
    const fields = [...m.keys()];
    for (const f of fields) volAdd(currentBind(), f);
    const s = INTEG.store; const cap = newCapture();
    if (s && cap && INTEG.contextKey) {
      const ctx = { accountKey: INTEG.contextKey, generation: INTEG.generation };
      // P0.1c.3b.2 (B33): je Feld das übernommene Ereignis und das Ergebnis der Übernahme merken, damit ein noch offener
      // Dialog derselben (unveränderten) Anforderung den TATSÄCHLICHEN Speicherzustand zeigt – nie „gespeichert“ allein
      // wegen geladener Module.
      /** @type {Record<string, {event: any, error: string|null}>} */
      const events = {};
      for (const f of fields) {
        let ev = null; let err = null;
        try {
          const d = cap.createWarningDraft(ctx);
          const r = d.ok ? cap.answerCheckField(d.draft, f, 'yes', ctx) : null;
          ev = r && r.ok && r.warningEvent ? r.warningEvent : null;
          if (!ev) err = 'CAPTURE_UNAVAILABLE';
          else { const rr = s.retainEvent(ev); if (!rr || rr.ok !== true) err = (rr && rr.errors && rr.errors[0]) || 'INTERNAL_ERROR'; }
        } catch { err = 'INTERNAL_ERROR'; }
        events[f] = { event: ev, error: err };
      }
      retryFlush(true);
      ADOPTED.events = events; ADOPTED.store = s; ADOPTED.flush = INTEG.flushing;
    }
  } catch { /* flüchtig bleibt die Meldung unter ihrer Bindung nur für diese Seite */ }
}
/** @param {string} bind @param {string} field */
function volAdd(bind, field) {
  if (!AZM.CHECK_WARNING_FIELDS.includes(field)) return;
  let m = VOL.get(bind);
  if (!m) { m = new Map(); VOL.set(bind, m); }
  if (m.has(field)) return;
  m.set(field, Object.freeze({ capturedAt: isoNow(Date.now()), [field]: 'yes' }));
}
/** Flüchtige Quellen der aktuellen Bindung (Kopien). */
function volatileSources() {
  const m = VOL.get(currentBind());
  return m ? [...m.values()].map((x) => ({ ...x })) : [];
}
/** Gemeldete Felder eines Ereignisses, das eindeutig zum aktuellen Kontext gehört; sonst null. @param {unknown} event */
function boundEventFields(event) {
  try {
    const e = /** @type {any} */ (event);
    if (!e || typeof e !== 'object' || !INTEG.contextKey) return null;
    if (e.accountKey !== INTEG.contextKey || e.contextGeneration !== INTEG.generation) return null;
    return Array.isArray(e.fields) ? e.fields.filter((/** @type {unknown} */ f) => typeof f === 'string' && AZM.CHECK_WARNING_FIELDS.includes(f)) : [];
  } catch { return null; }
}

/** Bewahrt der Core eine Antwort „ja“ auf diesem Feld als Warnung auf? (nur Core-Aufruf, keine eigene Einstufung) @param {string} field */
function coreRetains(field) {
  try { const r = AZM.retainWarnings([], [{ check: { [field]: 'yes', capturedAt: isoNow(Date.now()) }, source: 'safety_capture' }], Date.now()); return !!(r && Array.isArray(r.list) && r.list.length); } catch { return true; } // im Zweifel aufbewahren
}

/** Fragen und Antworten der Oberfläche (redaktionelle Entwürfe aus SPEC_V1 W3/Tabelle 2.3; fachlich ungeprüft). */
export const CHECK_FIELD_TEXTS = Object.freeze({
  emergencySigns: 'Hast du gerade Anzeichen eines Notfalls?',
  urgentSigns: 'Hast du Beschwerden, die heute ärztlich abgeklärt werden sollten?',
  newPainOrAcuteIllness: 'Hast du neue oder ungeklärte Schmerzen oder eine akute Erkrankung?',
  newRestrictionOrHealthChange: 'Gibt es eine neue Einschränkung oder Änderung deiner Gesundheit?',
});
export const ANSWER_TEXTS = Object.freeze({ yes: 'Ja', no: 'Nein', unknown: 'Weiß ich nicht', declined: 'Möchte ich nicht sagen' });
export const CHECK_FIELDS = AZM.CHECK_WARNING_FIELDS;
export const ANSWERS = AZM.ANSWER_VALUES;
/** Aktion des aktionsgebundenen Checks in dieser Phase (KI-Trainingsplan erstellen; ohne Session). */
export const REPORT_ACTION = 'generate';

let reportSeq = 0;
/**
 * Erfassung beginnen. kind 'voluntary' (freiwillige Meldung, createWarningDraft) oder 'action' (aktionsgebundener Check,
 * createCheckDraft + registerDraft). Ohne Integration: null. Ohne Module/Store/Kontext entsteht trotzdem ein Erfassungs-
 * objekt (Akutpfad A/B), aber kein Entwurf. Wirft nie. @param {{kind?: 'voluntary'|'action'}} [opts]
 */
export function beginSafetyReport(opts = {}) {
  if (!INTEG.on) return null;
  const kind = opts && opts.kind === 'action' ? 'action' : 'voluntary';
  /** @type {any} */
  const hd = { id: ++reportSeq, kind, action: kind === 'action' ? REPORT_ACTION : null, bind: currentBind(), generation: INTEG.generation, contextKey: INTEG.contextKey,
    draft: null, registered: false, answers: {}, persistence: 'none', persistReason: null, profileMissing: kind === 'action', errors: [], done: false,
    saves: [], persistCounts: { saved: 0, pending: 0, failed: 0, impossible: 0, unclear: 0, lost: 0 }, confirming: false, confirmedAnswers: null, laterAnswers: {}, clarification: [],
    registrationErrors: [], regStore: null, abandoned: false };
  initDraft(hd);
  return hd;
}
/** Entwurf zum Erfassungsobjekt anlegen (nur mit Modulen und gültigem Kontext). @param {any} hd */
function initDraft(hd) {
  try {
    const cap = newCapture();
    if (cap && INTEG.contextKey) {
      const ctx = { accountKey: INTEG.contextKey, generation: INTEG.generation };
      const s = INTEG.store && INTEG.store.contextKey === INTEG.contextKey && !INTEG.store.status().closed ? INTEG.store : null;
      if (hd.kind === 'voluntary') { const r = cap.createWarningDraft(ctx); if (r.ok) hd.draft = r.draft; else hd.errors = [...r.errors]; }
      else {
        let profile = null;
        try { profile = s ? s.snapshot().profile : null; } catch { profile = null; }
        hd.profileMissing = !profile;
        const r = cap.createCheckDraft({ ...ctx, action: REPORT_ACTION, profile: profile || undefined });
        if (r.ok) {
          hd.draft = r.draft;
          if (s && profile) { const g = s.registerDraft(r.draft); hd.registered = g.ok === true; hd.regStore = g.ok ? s : null; if (!g.ok) { hd.errors = [...g.errors]; hd.registrationErrors = [...g.errors]; } }
        } else hd.errors = [...r.errors];
      }
    }
  } catch { hd.errors = ['INTERNAL_ERROR']; }
}
/** Letzte Übernahme „angeforderter Kontext während des Ladens“ → geöffneter Kontext (nur eine, nur für offene Dialoge). */
let ADOPTED = /** @type {{from: string, fromGen: number, to: string, toGen: number, events?: Record<string, {event: any, error: string|null}>, store?: any, flush?: Promise<any>|null}|null} */ (null);
/** Gehört das Erfassungsobjekt noch zum aktuellen Kontext (gleiche Bindung und Generation)? @param {any} hd */
export function safetyReportCurrent(hd) {
  if (!hd || !INTEG.on) return false;
  if (hd.generation === INTEG.generation && hd.bind === currentBind()) return true;
  // Dialog aus der Ladephase desselben, unveränderten Kontexts: an den geöffneten Kontext binden (kein Kontowechsel).
  const a = ADOPTED;
  if (a && hd.bind === a.from && hd.generation === a.fromGen && a.to === currentBind() && a.toGen === INTEG.generation) {
    hd.bind = a.to; hd.generation = a.toGen; hd.contextKey = INTEG.contextKey; hd.draft = null; hd.registered = false; hd.registrationErrors = []; hd.regStore = null;
    initDraft(hd);
    // bereits gegebene Antworten im neuen Entwurf nachtragen (ohne erneute Meldung; „ja“ ist schon übernommen)
    try { const cap = newCapture(); if (cap && hd.draft) for (const [f, v] of Object.entries(hd.answers)) { const r = cap.answerCheckField(hd.draft, f, v, { accountKey: hd.contextKey, generation: hd.generation }); if (r && r.ok) hd.draft = r.draft; } } catch { /* Entwurf bleibt */ }
    // B33: Einträge „Speichern nicht möglich“ dieses Dialogs an die übernommenen Ereignisse binden; der Status folgt dem
    // tatsächlichen Ergebnis (gespeichert nur mit Nachweis im gespeicherten Stand, sonst Fehler sichtbar).
    for (const e of hd.saves) {
      const ad = a.events && a.events[e.field];
      if (e.state !== 'impossible' || !ad) continue;
      if (!ad.event) { e.state = 'failed'; e.reason = ad.error || 'CAPTURE_UNAVAILABLE'; continue; }
      e.event = ad.event; e.store = a.store; e.gen = a.toGen;
      if (ad.error) { e.state = 'failed'; e.reason = ad.error; continue; }
      e.state = 'pending'; e.reason = null;
      const done = (/** @type {any} */ f) => settleEntry(hd, e, f);
      if (a.flush) a.flush.then(done, () => done(null)); else done({ saved: false, error: null, nothingToDo: true });
    }
    aggregate(hd);
    return true;
  }
  return false;
}

/**
 * P0.1c.3b.2 (B31/B32): Speicherzustand JE MELDUNG. Jede akute Antwort erhält einen eigenen Eintrag
 * {seq, field, event, store, gen, state: 'pending'|'saved'|'failed'|'impossible', reason}. Ein Eintrag wird nur durch sein
 * EIGENES Ergebnis von „pending“ weggesetzt; „gespeichert“ setzt immer den Nachweis voraus, dass genau diese Warnung im
 * gespeicherten Stand enthalten ist (store.covers). Ergebnisse anderer Meldungen können einen fehlgeschlagenen Eintrag nur
 * dann auf „gespeichert“ heben, wenn dieser Nachweis gelingt. Der angezeigte Gesamtzustand fasst alle Einträge zusammen;
 * ein einzelner Fehler verhindert jede pauschale Erfolgsmeldung. Keine Persistenz dieser Einträge (nur Dialogobjekt).
 */
/** Gesamtzustand aus den Einträgen. @param {any} hd */
function aggregate(hd) {
  // P0.1c.3b.3 (B41): zusätzlich getrennt gezählt (Teilmengen von failed): unclear = Schreibausgang unbekannt
  // (WRITE_UNVERIFIED, nie „nicht gespeichert“), lost = früher nachgewiesen, jetzt nicht mehr im gespeicherten Stand.
  const c = { saved: 0, pending: 0, failed: 0, impossible: 0, unclear: 0, lost: 0 };
  for (const e of hd.saves) {
    c[/** @type {'saved'} */ (e.state)] += 1;
    if (e.state === 'failed' && e.reason === 'WRITE_UNVERIFIED') c.unclear += 1;
    if (e.state === 'failed' && e.reason === 'NO_LONGER_STORED') c.lost += 1;
  }
  hd.persistCounts = c;
  const firstReason = (/** @type {string} */ st) => { const e = hd.saves.find((/** @type {any} */ x) => x.state === st); return e ? e.reason || null : null; };
  if (!hd.saves.length) { hd.persistence = 'none'; hd.persistReason = null; }
  else if (c.failed) { hd.persistence = 'failed'; hd.persistReason = firstReason('failed'); }
  else if (c.impossible) { hd.persistence = 'impossible'; hd.persistReason = firstReason('impossible'); }
  else if (c.pending) { hd.persistence = 'pending'; hd.persistReason = null; }
  else { hd.persistence = 'saved'; hd.persistReason = null; }
  return hd.persistence;
}
/** Ist die Warnung des Eintrags nachweislich gespeichert? @param {any} e */
function entryCovered(e) { try { return !!(e.event && e.store && typeof e.store.covers === 'function' && e.store.covers(e.event)); } catch { return false; } }
/**
 * Eigenes Ergebnis eines Eintrags übernehmen (nur aus „pending“). Danach dürfen andere, noch nicht gespeicherte Einträge
 * ausschließlich per Nachweis auf „gespeichert“ wechseln. @param {any} hd @param {any} e @param {any} f
 */
function settleEntry(hd, e, f) {
  if (e.state === 'pending') {
    if (entryCovered(e)) { e.state = 'saved'; e.reason = null; }
    else if (f && f.error === 'COORDINATION_UNAVAILABLE') { e.state = 'impossible'; e.reason = 'COORDINATION_UNAVAILABLE'; }
    else { e.state = 'failed'; e.reason = (f && f.error) || (savedOk(f) ? 'NOT_RETAINED' : 'INTERNAL_ERROR'); }
  }
  for (const o of hd.saves) if (o !== e && (o.state === 'failed' || o.state === 'impossible') && o.event && entryCovered(o)) { o.state = 'saved'; o.reason = null; }
  aggregate(hd);
  if (e.gen === INTEG.generation) notify(e.state === 'saved' ? 'saved' : 'save_failed', e.gen);
}
/**
 * Speicherzustand eines offenen Dialogs nachprüfen (nach Anlass: späteres Speichern, storage-Ereignis). Hebt einen Eintrag
 * nur mit Nachweis auf „gespeichert“; „pending“ bleibt bis zum eigenen Ergebnis. Wirft nie. @param {any} hd
 */
export function refreshSafetyReport(hd) {
  try {
    if (!hd || !Array.isArray(hd.saves)) return 'none';
    for (const o of hd.saves) {
      if ((o.state === 'failed' || o.state === 'impossible') && o.event && entryCovered(o)) { o.state = 'saved'; o.reason = null; }
      // P0.1c.3b.3 (B41): „gespeichert“ beschreibt den AKTUELL nachgewiesenen Stand (bei jeder Anzeige frisch gelesen),
      // nicht nur eine frühere Speicherung. Fehlt die Meldung inzwischen (anderer Tab, Löschung, Beschädigung), wird sie
      // als „nicht mehr nachweisbar gespeichert“ geführt; sie wirkt weiter (flüchtig) und wird bei Anlass neu gespeichert.
      else if (o.state === 'saved' && o.event && o.store && !entryCovered(o)) { o.state = 'failed'; o.reason = 'NO_LONGER_STORED'; }
    }
    return aggregate(hd);
  } catch { return hd && hd.persistence; }
}

/**
 * P0.1c.3b.2 (B35/O21): Klärungsbedarf aus einer Antwort „ja“, die der Core NICHT als aufzubewahrende Warnung führt.
 * Ausschließlich Core: Gründe = warningReasonCodes(Feld „ja“) ohne die Gründe von (Feld „nein“); maßgeblich ist nur die
 * Core-Route NEEDS_CLARIFICATION. Keine eigene Einstufung, keine Notfallroute. Flüchtig je Bindung, nie aufgelöst.
 * @param {string} field @returns {string[]}
 */
function clarificationCodes(field) {
  try {
    const yes = AZM.warningReasonCodes(AZM.readCurrentWarnings({ [field]: 'yes' }));
    const no = AZM.warningReasonCodes(AZM.readCurrentWarnings({ [field]: 'no' }));
    return yes.filter((/** @type {string} */ c) => !no.includes(c) && AZM.REASONS[c] && AZM.REASONS[c].route === 'NEEDS_CLARIFICATION');
  } catch { return []; }
}
/** @type {Map<string, Set<string>>} Bindung → Klärungsgründe (nur Arbeitsspeicher, nie gespeichert/gesendet/aufgelöst). */
const CLAR = new Map();
/**
 * P0.1c.3b.3 (B39): flüchtiger Klärungsbedarf der aktuellen Bindung in Listenform (wie aufbewahrte Einträge), damit der
 * Core ihn auch ohne Store auswertet (nur SAFETY_CHANGED, nie gespeichert). @returns {any[]}
 */
function volatileClarifications() {
  try {
    const set = CLAR.get(currentBind());
    return set && set.size ? [{ kind: 'local_unverified_clarification', authoritative: false, medicalClearance: false, source: 'volatile', checkId: null, capturedAt: null, reasonCodes: [...set], retainedAt: null }] : [];
  } catch { return []; }
}
/**
 * Klärungshinweis des aktuellen Kontexts (Core-Anzeige NEEDS_CLARIFICATION) oder null. Quellen (B39): flüchtig erfasster
 * Klärungsbedarf dieser Bindung UND im Store des aktuellen Kontexts aufbewahrter Klärungsbedarf (dauerhaft, kontogebunden,
 * auch nach Neuladen und aus anderen Tabs). Kein Notfall, keine Freigabe, keine Entwarnung; eine spätere Antwort „nein“
 * oder eine Profiländerung entfernt ihn nicht (keine Auflösung). Wirft nie.
 */
export function clarificationNotice() {
  try {
    if (!INTEG.on) return null;
    const sp = storePart(false);
    const codes = AZM.retainedClarificationCodes(sp ? sp.clarifications : volatileClarifications());
    if (!codes.length) return null;
    return AZM.safetyDisplay({ route: 'NEEDS_CLARIFICATION', reasonCodes: codes, code: codes[0] });
  } catch { return null; }
}

/**
 * P0.1d – Ernährungs-Safety (C-07/C-14/C-72): Darf eine AUTOMATISIERTE Ernährungsempfehlung im Browser starten?
 * purpose: 'meal_plan' | 'recipe' | 'targets' (automatisiert) | 'food_analysis' | 'manual_log' (Dokumentation, nie gesperrt).
 * Ohne Integration (Flag aus) prüft der Browser nicht (category 'off'); der Server bleibt unverändert maßgeblich.
 * Mit Integration flüchtig aus dem AKTUELLEN Kontext: akute Warnlage (currentNotice), technischer Zustand, bestätigtes
 * Profil des Stores, aufbewahrter Klärungsbedarf und Althinweise (nur als Hinweise, nie als Antworten).
 * Es wird nichts gespeichert und nichts übertragen (keine Profil- oder Warndaten an Server, Cloud oder KI). Wirft nie.
 * @param {any} st @param {string} purpose
 */
export function nutritionAccess(st, purpose) {
  try {
    if (!INTEG.on) return NS.evaluateNutritionAccess({ purpose, integration: false });
    let notice = null; let noticeError = false;
    try { notice = currentNotice(st); } catch { noticeError = true; }
    let tech = null;
    try { tech = safetyTechStatus(); } catch { tech = { code: 'STORE_UNREADABLE' }; }
    const profile = profileState();
    /** @type {string[]} */
    let clarificationCodes = [];
    let internalError = false;
    try { const sp = storePart(false); clarificationCodes = [...AZM.retainedClarificationCodes(sp ? sp.clarifications : volatileClarifications())]; } catch { internalError = true; }
    /** @type {any[]} */
    let priors = []; let priorsError = false;
    try {
      const cap = newCapture();
      if (cap) {
        const nut = st && st.nutrition && st.nutrition.profile ? st.nutrition.profile.safety : undefined;
        const hints = cap.legacyProfileHints({ aiPlanAnswers: st ? st.aiPlanAnswers : undefined, nutritionSafety: nut, mealPlanAnswers: st ? st.mealPlanAnswers : undefined, healthHistory: st ? st.healthHistory : undefined });
        priors = [...hints.priors];
        priorsError = hints.errors.length > 0;
      }
    } catch { priorsError = true; }
    return NS.evaluateNutritionAccess({ purpose, integration: true, notice, noticeError, tech, profile, clarificationCodes, priors, priorsError, internalError });
  } catch { return NS.evaluateNutritionAccess({ purpose, integration: INTEG.on === true, internalError: true }); }
}

/**
 * P0.1d: Ergebnis von nutritionAccess anzeigen (gleiche Safety-Anzeige wie Training; Akut mit Vorrang). Nur Codes als
 * Attribute, keine Gesundheitsangaben. @param {any} r @param {[string, () => void][]} [extra]
 */
export function showNutritionBlock(r, extra = []) {
  try {
    showSafety(r.display, null, extra, { 'data-nutrition-code': r.code, 'data-nutrition-category': r.category, 'data-nutrition-purpose': r.purpose || '',
      'data-nutrition-reasons': r.reasons.map((/** @type {any} */ x) => x.code).join(' ') });
  } catch { openSheet('Gerade nicht verfügbar', h('p', { 'data-code': 'NUTRITION_SAFETY_UNAVAILABLE' }, NS.NUTRITION_TEXTS.TECHNICAL)); }
}

/**
 * P0.1d: Sperrantwort des Servers für einen Ernährungsaufruf einheitlich anzeigen (gleiche Anzeige wie Training,
 * Akut mit Vorrang). true = angezeigt; false = keine Safety-Sperre (Aufrufer zeigt seinen bisherigen Fehlertext).
 * @param {any} j Antwortkörper @param {string} fallbackText
 */
export function showServerNutritionBlock(j, fallbackText) {
  try {
    if (!j || !j.safety || j.safety.blocked !== true) return false;
    const d = display(j.safety, j.code);
    if (d.priority) { showSafety(Object.freeze({ ...d, secondary: NS.NUTRITION_TEXTS.SECONDARY }), null, [], { 'data-nutrition-code': String(j.code || ''), 'data-nutrition-category': 'server' }); return true; }
    openSheet('Hat nicht geklappt', h('div', { class: 'stack', 'data-code': 'SAFETY_BLOCKED', 'data-kind': d.kind, 'data-nutrition-code': String(j.code || ''), 'data-nutrition-category': 'server' },
      h('p', {}, typeof j.error === 'string' && j.error ? j.error : fallbackText),
      h('p', { class: 'small muted' }, 'Das ist keine medizinische Bewertung.')));
    return true;
  } catch { return false; }
}

/**
 * Antwort auf eines der vier Warnfelder. Reihenfolge: (A) flüchtig aufbewahren + Core-Auswertung, (B) Rückmeldung
 * 'acute' synchron, (C) Store-Aufbewahrung, (D) asynchron speichern. Kein Warten auf Vollständigkeit, Bestätigung,
 * Profil, Netz, Sperre oder Speicherung. Eine spätere andere Antwort löst nichts auf. Wirft nie.
 * P0.1c.3b.2 (B34): Während und nach der Bestätigung eines aktionsgebundenen Checks bleibt dessen Momentaufnahme
 * unverändert; neue Antworten wirken über einen eigenen freiwilligen Warnentwurf (Akutpfad), nie im bestätigten Check.
 * @param {any} hd @param {string} field @param {string} value @param {any} st
 */
export function answerSafetyField(hd, field, value, st) {
  /** @type {string[]} */
  const order = [];
  try {
    if (!INTEG.on || !hd) return { ok: false, errors: ['INTEGRATION_OFF'], order, notice: null, persistence: 'none', saved: Promise.resolve(null) };
    if (!safetyReportCurrent(hd)) return { ok: false, stale: true, errors: ['CONTEXT_STALE'], order, notice: safeNotice(st), persistence: hd.persistence, saved: Promise.resolve(null) };
    if (!AZM.CHECK_WARNING_FIELDS.includes(field) || !AZM.ANSWER_VALUES.includes(value)) return { ok: false, errors: ['VALUE_INVALID'], order, notice: safeNotice(st), persistence: hd.persistence, saved: Promise.resolve(null) };
    const locked = hd.kind === 'action' && (hd.confirming || hd.done);
    const ctx = { accountKey: hd.contextKey, generation: hd.generation };
    /** @type {any} */
    let event = null;
    if (locked) {
      // B34: nicht Teil der (laufenden oder abgeschlossenen) Bestätigung → eigener freiwilliger Warnentwurf.
      hd.laterAnswers[field] = value;
      try { const cap = INTEG.mods && hd.contextKey ? newCapture() : null; const d = cap ? cap.createWarningDraft(ctx) : null; const r = d && d.ok ? cap.answerCheckField(d.draft, field, value, ctx) : null; event = r && r.ok ? r.warningEvent : null; } catch { event = null; }
    } else {
      hd.answers[field] = value;
      try {
        if (hd.draft && INTEG.mods) {
          const cap = newCapture();
          const r = cap ? cap.answerCheckField(hd.draft, field, value, ctx) : null;
          if (r && r.ok) hd.draft = r.draft;
          event = r ? r.warningEvent : null;
        }
      } catch { event = null; }
    }
    // Ob eine Antwort eine aufzubewahrende Warnung ist, entscheidet ausschließlich der Core (retainWarnings).
    const acute = value === 'yes' && coreRetains(field);
    if (acute) { volAdd(hd.bind, field); order.push('volatile'); }
    else if (value === 'yes') {
      // B35: Klärungsbedarf laut Core (z. B. neue Einschränkung) – eindeutiger Hinweis, keine Notfallroute.
      const codes = clarificationCodes(field);
      if (codes.length) { let set = CLAR.get(hd.bind); if (!set) { set = new Set(); CLAR.set(hd.bind, set); } for (const c of codes) set.add(c); hd.clarification = [...set]; order.push('clarification'); }
    }
    const notice = safeNotice(st); order.push('evaluated');
    const gen = INTEG.generation;
    const clarifying = order.includes('clarification');
    if (acute) { notify('acute', gen); order.push('displayed'); }
    else if (clarifying) notify('clarification', gen);
    // B39: nicht akuter Klärungsbedarf wird wie eine Meldung kontogebunden aufbewahrt und gespeichert (gleicher Weg,
    // gleiche Speicherstatus-Einträge), aber NIE als Akutmeldung angezeigt.
    if (!acute && !clarifying) return { ok: true, errors: [], order, notice, persistence: hd.persistence, locked, saved: Promise.resolve(null) };
    const s = INTEG.store;
    const e = { seq: hd.saves.length + 1, field, kind: acute ? 'acute' : 'clarification', event, store: s, gen, state: 'pending', reason: /** @type {string|null} */ (null) };
    hd.saves.push(e);
    if (!event || !s || s.contextKey !== hd.contextKey || s.generation !== hd.generation) {
      e.state = 'impossible'; e.reason = !INTEG.mods || INTEG.loadError ? missingReason() : !INTEG.contextKey ? 'CONTEXT_UNAVAILABLE' : !s ? missingReason() : 'CAPTURE_UNAVAILABLE'; e.event = null;
      order.push('save_impossible'); aggregate(hd);
      return { ok: true, errors: [], order, notice, persistence: hd.persistence, reason: e.reason, locked, saved: Promise.resolve(null) };
    }
    // B31: Übernahme prüfen. Ohne erfolgreiche Übernahme keine Speicherbestätigung; die flüchtige Warnung wirkt weiter.
    let rr;
    try { rr = s.retainEvent(event); } catch { rr = { ok: false, errors: ['INTERNAL_ERROR'] }; }
    if (!rr || rr.ok !== true) {
      e.state = 'failed'; e.reason = (rr && Array.isArray(rr.errors) && rr.errors[0]) || 'INTERNAL_ERROR';
      order.push('retain_failed'); aggregate(hd); notify('save_failed', gen);
      return { ok: true, errors: [], order, notice, persistence: hd.persistence, reason: e.reason, locked, saved: Promise.resolve(null) };
    }
    order.push(rr.unchanged ? 'retained_unchanged' : 'retained');
    aggregate(hd);
    const saved = Promise.resolve().then(() => s.flush()).catch(() => null).then((/** @type {any} */ f) => {
      settleEntry(hd, e, f);
      order.push(e.state === 'saved' ? 'saved' : e.state === 'impossible' ? 'save_impossible' : 'save_failed');
      return f;
    });
    return { ok: true, errors: [], order, notice, persistence: hd.persistence, locked, saved };
  } catch {
    // Unerwarteter Fehler: die flüchtige Warnung (falls schon eingetragen) bleibt; nie „gespeichert“.
    try { hd.saves.push({ seq: hd.saves.length + 1, field, event: null, store: null, gen: INTEG.generation, state: 'failed', reason: 'INTERNAL_ERROR' }); aggregate(hd); } catch { /* */ }
    return { ok: false, errors: ['INTERNAL_ERROR'], order, notice: safeNotice(st), persistence: hd ? hd.persistence : 'none', saved: Promise.resolve(null) };
  }
}

/**
 * Aktionsgebundenen Check ausdrücklich bestätigen (nur kind 'action'). Nur vorhandene Verträge: confirmCheckDraft →
 * commitCheck. Ohne Store, Module oder bestätigtes Profil: fehlende Voraussetzung, keine Ersatzbestätigung. Auch ein
 * gespeicherter Check gibt nichts frei (released bleibt false). Höchstens eine laufende Bestätigung je Dialog (B34);
 * die bestätigte Momentaufnahme (confirmedAnswers) ändert sich danach nicht mehr. Wirft nie. @param {any} hd
 */
export async function confirmSafetyReport(hd) {
  try {
    if (!INTEG.on || !hd || hd.kind !== 'action') return { ok: false, errors: ['NOT_CONFIRMABLE'], released: false };
    if (hd.done) return { ok: false, errors: ['ALREADY_CONFIRMED'], released: false };
    if (hd.confirming) return { ok: false, errors: ['CONFIRM_IN_PROGRESS'], released: false };
    if (!safetyReportCurrent(hd)) return { ok: false, stale: true, errors: ['CONTEXT_STALE'], released: false };
    const s = INTEG.store;
    if (!s || !INTEG.mods) return { ok: false, errors: [missingReason()], released: false };
    let snap;
    try { snap = s.snapshot(); } catch { return { ok: false, errors: ['STORE_UNREADABLE'], released: false }; }
    if (!snap.profile || hd.profileMissing) return { ok: false, errors: ['PROFILE_MISSING'], released: false };
    if (!hd.draft) return { ok: false, errors: hd.errors.length ? hd.errors : ['DRAFT_MISSING'], released: false };
    const cap = newCapture();
    const r = cap.confirmCheckDraft(hd.draft, { accountKey: hd.contextKey, generation: hd.generation, currentProfile: snap.profile,
      existingCheckIds: Object.values(snap.checks || {}).map((/** @type {any} */ c) => c && c.checkId) });
    if (!r.ok) return { ok: false, errors: [...r.errors], missing: r.missing ? [...r.missing] : [], released: false };
    if (!hd.registered) return { ok: false, errors: hd.registrationErrors && hd.registrationErrors.length ? [...hd.registrationErrors] : ['DRAFT_NOT_REGISTERED'], released: false };
    hd.confirming = true;
    const snapshotAnswers = { ...hd.answers };
    let res;
    try { res = await s.commitCheck(r); } finally { hd.confirming = false; }
    // P0.1c.3b.3 (B41): eine Übernahme gilt erst als bestätigt, wenn genau dieser Check im frisch gelesenen Stand des
    // EIGENEN Stores steht (kein Vertrauen in ein bloßes adopted). Sonst: Ausgang unklar (WRITE_UNVERIFIED), nicht bestätigt.
    let adopted = !!(res && res.adopted === true && res.ok === true);
    let errors = res && Array.isArray(res.errors) ? [...res.errors] : ['INTERNAL_ERROR'];
    if (adopted) {
      let back = null;
      try { s.load(); back = s.snapshot().checks[r.check.boundAction] || null; } catch { back = null; }
      if (!back || back.checkId !== r.check.checkId) { adopted = false; errors = ['SAVE_FAILED']; res = { ...res, saveError: 'WRITE_UNVERIFIED' }; }
    }
    if (adopted) { hd.done = true; hd.draft = r.draft; hd.confirmedAnswers = snapshotAnswers; }
    if (safetyReportCurrent(hd)) notify(adopted ? 'saved' : 'save_failed');
    return { ok: adopted, errors, adopted, saveError: res && res.saveError ? res.saveError : null, released: false };
  } catch { try { hd.confirming = false; } catch { /* */ } return { ok: false, errors: ['INTERNAL_ERROR'], released: false }; }
}

/**
 * C-20: technischer Hinweis OHNE akute Warnung (eigenständig). Kein Notfall, keine Entwarnung. Nur der aktuelle Kontext,
 * keine Angaben anderer Konten. Texte sind Entwürfe (O18). Rückgabe {code, text} oder null. Wirft nie.
 */
export function safetyTechStatus() {
  try {
    if (!INTEG.on) return null;
    const t = (/** @type {string} */ code, /** @type {string} */ text) => Object.freeze({ code, text: `Technischer Hinweis: ${text}` });
    if (INTEG.loadError) return t('MODULES_LOAD_FAILED', 'Die Bausteine für Sicherheitsangaben konnten nicht geladen werden. Meldungen wirken nur, solange die App geöffnet ist.');
    if (!INTEG.mods) return t('MODULES_LOADING', 'Sicherheitsangaben werden geladen …');
    if (!INTEG.contextKnown || INTEG.contextError === 'CONTEXT_INVALID' || !INTEG.contextKey) return t('CONTEXT_UNAVAILABLE', 'Das Konto ist gerade nicht bestimmt. Meldungen wirken nur auf diesem Bildschirm und werden nicht gespeichert.');
    const s = INTEG.store;
    if (!s) return t('STORE_UNAVAILABLE', 'Sicherheitsangaben sind auf diesem Gerät gerade nicht verfügbar.');
    const st = s.status();
    if (st.readError) return t('STORE_UNREADABLE', 'Gespeicherte Sicherheitsangaben konnten nicht sicher gelesen werden.');
    if (st.coordination === 'unavailable') return t('NO_COORDINATION', 'In diesem Browser können Sicherheitsangaben nicht gespeichert werden.');
    if (st.dirty && st.lastSaveError) return t('SAVE_FAILED', 'Speichern fehlgeschlagen. Die Meldung wirkt trotzdem, solange die App geöffnet ist.');
    if (st.dirty) return t('NOT_YET_SAVED', 'Eine Meldung ist auf diesem Gerät noch nicht gespeichert.');
    if (st.technicalError) return t('STORE_UNREADABLE', 'Gespeicherte Sicherheitsangaben konnten nicht sicher gelesen werden.');
    return null;
  } catch { return Object.freeze({ code: 'INTERNAL_ERROR', text: 'Technischer Hinweis: Der Zustand der Sicherheitsangaben ist unklar.' }); }
}

/** Statische Sicherheitsinformation (Notfall-Hilfe) ausschließlich aus dem Core; erfasst und speichert nichts. */
export function staticEmergencyInfo() {
  // Nur Anzeigetext der Notfallroute (Core); es wird nichts gemeldet, aufbewahrt oder gespeichert.
  // Die Zeile, die eine bereits gemachte Angabe voraussetzt („… angegeben“), entfällt in der reinen Information.
  try {
    const w = AZM.localWarningState([{ emergencySigns: 'yes' }], []);
    if (!w) return null;
    const d = AZM.safetyDisplay({ route: w.route, reasonCodes: w.reasonCodes, emergency: w.emergency });
    return Object.freeze({ title: 'Notfall-Hilfe', lines: d.lines.filter((/** @type {string} */ l) => !/angegeben/.test(l)), draftLabel: d.draftLabel });
  } catch { return null; }
}

// =====================================================================================================================
// P0.1c.3b.2 – Sicherheitsprofil (Erfassen, Anzeigen, Ändern, Bestätigen) über die VORHANDENEN Verträge:
//   createProfileDraft → registerDraft → selectProfileAnswer → confirmProfileDraft → commitProfile → snapshot.
// Kein eigenes Profilobjekt, keine eigene ID, Revision oder Bestätigungszeit; keine Vorauswahl; keine Übernahme aus
// Altdaten (keine Hinweise aus S.state – keine Migration, C-42); keine Einstufung. „Bestätigt“ erst nach Übernahme UND
// zurückgelesenem gespeichertem Profil, das inhaltlich dem bestätigten Ergebnis entspricht. Gebunden an Kontext und
// Generation; ein Kontextwechsel macht den Vorgang veraltet. Akutmeldungen hängen nie davon ab.
// =====================================================================================================================

/** Profilschlüssel der Oberfläche: Altersgruppe + Trainingsthemen (aus dem Core). Ernährungsthemen nicht in dieser Phase. */
export const PROFILE_KEYS = Object.freeze(['ageBand', ...AZM.TRAINING_TOPICS.map((/** @type {string} */ t) => `answers.${t}`)]);
/** P0.1d (C-72): Ernährungsfragen des Profils – nur die vorhandenen Schemafelder, die NICHT schon als Trainingsthema
 *  erfragt werden (Schwangerschaft, OP, Essstörung kommen aus den Trainingsantworten; SHARED_TOPICS). Optional für die
 *  Bestätigung (fehlend ≠ nein); fehlend/unklar sperrt nur automatisierte Ernährungsempfehlungen (nutritionAccess). */
export const NUTRITION_PROFILE_KEYS = Object.freeze(['nutritionAnswers.breastfeeding', 'nutritionAnswers.foodAllergy', 'nutritionAnswers.medicalNutritionCondition']);
/** Alle Fragen der Profiloberfläche (Training + Ernährung). */
export const ALL_PROFILE_KEYS = Object.freeze([...PROFILE_KEYS, ...NUTRITION_PROFILE_KEYS]);
/** Fragen (redaktionelle Entwürfe, fachlich ungeprüft, O18/O19). Nur die vorhandenen Schemafelder. */
export const PROFILE_TEXTS = Object.freeze(/** @type {Record<string, string>} */ ({
  ageBand: 'Zu welcher Altersgruppe gehörst du?',
  'answers.pregnancy': 'Bist du derzeit schwanger?',
  'answers.birthWithin12Months': 'Hast du in den letzten zwölf Monaten ein Kind geboren?',
  'answers.bariatricSurgeryEver': 'Hattest du jemals eine Operation zur Gewichtsreduktion (z. B. Magenverkleinerung)?',
  'answers.exerciseRelevantCondition': 'Hast du eine Erkrankung, die für dein Training wichtig sein kann?',
  'answers.exerciseRelevantMedication': 'Nimmst du Medikamente, die für dein Training wichtig sein können?',
  'answers.medicalRestrictionOrRecovery': 'Gibt es eine ärztliche Einschränkung oder bist du in einer Genesungsphase?',
  'answers.unexplainedPainOrFunctionalLimit': 'Hast du ungeklärte Schmerzen oder Bewegungseinschränkungen?',
  'answers.unexplainedFallsOrBalanceLimit': 'Hast du ungeklärte Stürze oder Probleme mit dem Gleichgewicht?',
  'answers.eatingDisorderOrCompensatoryExerciseConcern': 'Hast du eine Essstörung oder trainierst du, um Essen „auszugleichen“?',
  // P0.1d: Ernährungsfragen (redaktionelle Entwürfe, fachlich ungeprüft; Inhalt wie die Phase-3.1/3.2-Fragen).
  'nutritionAnswers.breastfeeding': 'Stillst du derzeit?',
  'nutritionAnswers.foodAllergy': 'Hast du eine Lebensmittelallergie?',
  'nutritionAnswers.medicalNutritionCondition': 'Hast du eine Erkrankung oder ärztliche Vorgabe, die deine Ernährung betrifft?',
}));
export const AGE_TEXTS = Object.freeze(/** @type {Record<string, string>} */ ({ adult_18_64: '18 bis 64 Jahre', adult_65_plus: '65 Jahre oder älter', minor: 'unter 18 Jahre', unknown: 'Weiß ich nicht', declined: 'Möchte ich nicht sagen' }));
/** Zulässige Werte je Schlüssel (aus dem Core). @param {string} key */
export const profileValues = (key) => (key === 'ageBand' ? [...AZM.AGE_BANDS] : [...AZM.ANSWER_VALUES]);
/** Wert eines Profilschlüssels im (gespeicherten) Profil oder undefined. @param {any} profile @param {string} key */
export function profileValueOf(profile, key) {
  try {
    if (!profile) return undefined;
    const a = key === 'ageBand' ? profile.ageBand : key.startsWith('nutritionAnswers.') ? profile.nutritionAnswers && profile.nutritionAnswers[key.slice(17)]
      : key.startsWith('answers.') ? profile.answers && profile.answers[key.slice(8)] : undefined;
    return a && typeof a.value === 'string' ? a.value : undefined;
  } catch { return undefined; }
}

/** Offener Store des aktuellen Kontexts oder null. */
function openStore() {
  const s = INTEG.store;
  try { return s && INTEG.contextKey && s.contextKey === INTEG.contextKey && !s.status().closed ? s : null; } catch { return null; }
}

/**
 * Zustand des Profils im aktuellen Kontext (nur lesend). state: 'off' | 'unavailable' | 'unreadable' | 'none' | 'present'.
 * profile = Kopie des gespeicherten Profils (nur zur Anzeige). Keine Angaben anderer Konten. Wirft nie.
 */
export function profileState() {
  try {
    if (!INTEG.on) return Object.freeze({ state: 'off', profile: null, reason: null });
    if (!INTEG.mods || !INTEG.contextKey) return Object.freeze({ state: 'unavailable', profile: null, reason: INTEG.contextKey ? missingReason() : (INTEG.contextKnown ? 'CONTEXT_UNAVAILABLE' : missingReason()) });
    const s = openStore();
    if (!s) return Object.freeze({ state: 'unavailable', profile: null, reason: INTEG.contextError || missingReason() });
    const st = s.status();
    if (st.readError) return Object.freeze({ state: 'unreadable', profile: null, reason: st.lastReadError || 'STORE_UNREADABLE' });
    const snap = s.snapshot();
    return Object.freeze({ state: snap.profile ? 'present' : 'none', profile: snap.profile, reason: null, coordination: st.coordination, canCommit: st.canCommit });
  } catch { return Object.freeze({ state: 'unreadable', profile: null, reason: 'INTERNAL_ERROR' }); }
}

let profileSeq = 0;
/**
 * Profilbearbeitung beginnen (erstmalige Erfassung oder Änderung). Ablauf: Kontext/Generation prüfen → Entwurf über
 * den Erfassungsbaustein → beim aktuellen Store registrieren. Öffnen ändert nichts (keine Zeitmarke, keine Revision).
 * Rückgabe Vorgang {ok, errors, ...} – bei Fehler ohne Entwurf. Wirft nie.
 */
export function beginProfileEdit() {
  /** @type {any} */
  const pd = { id: ++profileSeq, kind: 'profile', bind: currentBind(), generation: INTEG.generation, contextKey: INTEG.contextKey, draft: null, registered: false,
    base: null, selections: {}, errors: [], state: 'open', confirming: false, outcome: null, result: null, regStore: null };
  try {
    if (!INTEG.on) { pd.errors = ['INTEGRATION_OFF']; pd.state = 'error'; return pd; }
    const ps = profileState();
    if (ps.state === 'unavailable') { pd.errors = [ps.reason || 'CONTEXT_UNAVAILABLE']; pd.state = 'error'; return pd; }
    if (ps.state === 'unreadable') { pd.errors = ['STORE_UNREADABLE']; pd.state = 'error'; return pd; }
    const s = /** @type {any} */ (openStore()); const cap = newCapture();
    if (!s || !cap) { pd.errors = [missingReason()]; pd.state = 'error'; return pd; }
    pd.base = ps.profile;
    const r = cap.createProfileDraft({ accountKey: INTEG.contextKey, generation: INTEG.generation, ...(ps.profile ? { baseProfile: ps.profile } : {}) });
    if (!r.ok) { pd.errors = [...r.errors]; pd.state = 'error'; return pd; }
    pd.draft = r.draft;
    const g = s.registerDraft(r.draft);
    pd.registered = g.ok === true;
    // P0.1c.3b.3 (B41): ohne Registrierung kein scheinbar bestätigbarer Entwurf – sofort sichtbarer technischer Fehler.
    if (!g.ok) { pd.errors = [...g.errors]; pd.state = 'error'; pd.draft = null; return pd; }
    pd.regStore = s;
    return pd;
  } catch { pd.errors = ['INTERNAL_ERROR']; pd.state = 'error'; return pd; }
}
/** Gehört der Profilvorgang noch zum aktuellen Kontext? @param {any} pd */
export function profileEditCurrent(pd) {
  return !!pd && INTEG.on && pd.generation === INTEG.generation && pd.bind === currentBind() && pd.contextKey === INTEG.contextKey;
}
/** Eine Antwort ausdrücklich wählen (nur Schemawerte; über selectProfileAnswer). Wirft nie. @param {any} pd @param {string} key @param {string} value */
export function selectProfileField(pd, key, value) {
  try {
    if (!profileEditCurrent(pd)) return { ok: false, stale: true, errors: ['CONTEXT_STALE'] };
    if (pd.state !== 'open' || pd.confirming) return { ok: false, errors: [pd.confirming ? 'CONFIRM_IN_PROGRESS' : 'DRAFT_NOT_OPEN'] };
    if (!ALL_PROFILE_KEYS.includes(key)) return { ok: false, errors: ['KEY_UNKNOWN'] };
    const cap = newCapture();
    if (!cap || !pd.draft) return { ok: false, errors: pd.errors.length ? [...pd.errors] : ['DRAFT_MISSING'] };
    const r = cap.selectProfileAnswer(pd.draft, key, value);
    if (!r.ok) return { ok: false, errors: [...r.errors] };
    pd.draft = r.draft; pd.selections = { ...pd.selections, [key]: value };
    return { ok: true, errors: [] };
  } catch { return { ok: false, errors: ['INTERNAL_ERROR'] }; }
}
/** Noch fehlende Pflichtangaben (weder gewählt noch im bestehenden Profil). Fehlend ≠ nein. @param {any} pd */
export function profileMissingKeys(pd) {
  try { return PROFILE_KEYS.filter((k) => pd.selections[k] === undefined && profileValueOf(pd.base, k) === undefined); } catch { return [...PROFILE_KEYS]; }
}
/** P0.1d: noch unbeantwortete Ernährungsfragen (nur Hinweis, keine Pflicht für die Bestätigung). Fehlend ≠ nein. @param {any} pd */
export function profileNutritionMissingKeys(pd) {
  try { return NUTRITION_PROFILE_KEYS.filter((k) => pd.selections[k] === undefined && profileValueOf(pd.base, k) === undefined); } catch { return [...NUTRITION_PROFILE_KEYS]; }
}
/** Gewählte Antworten, die vom bestätigten Stand abweichen (Änderungen, noch nicht bestätigt). @param {any} pd */
export function profileChangedKeys(pd) {
  try { return Object.keys(pd.selections).filter((k) => pd.selections[k] !== profileValueOf(pd.base, k)); } catch { return []; }
}
/**
 * Ausdrücklich bestätigen: confirmProfileDraft → commitProfile → Ergebnis prüfen → gespeichertes Profil zurücklesen.
 * outcome: 'SAVED' (neue lokale Revision, nachweislich gespeichert) | 'NO_CHANGE' (keine neue Bestätigung) | Fehlercode.
 * Höchstens eine laufende Bestätigung je Vorgang. released ist immer false. Wirft nie. @param {any} pd
 */
export async function confirmProfile(pd) {
  const done = (/** @type {string} */ outcome, /** @type {any} */ extra = {}) => { pd.outcome = outcome; return { ok: outcome === 'SAVED' || outcome === 'NO_CHANGE', outcome, released: false, ...extra }; };
  try {
    if (!pd || pd.kind !== 'profile') return { ok: false, outcome: 'INTERNAL_ERROR', released: false };
    if (pd.confirming) return { ok: false, outcome: 'CONFIRM_IN_PROGRESS', released: false };
    if (pd.state !== 'open') return { ok: false, outcome: 'DRAFT_NOT_OPEN', released: false };
    if (!profileEditCurrent(pd)) return done('CONTEXT_STALE', { stale: true });
    const s = openStore(); const cap = newCapture();
    if (!s || !cap) return done(missingReason());
    if (!pd.draft) return done(pd.errors[0] || 'DRAFT_MISSING');
    if (!pd.registered) return done(pd.errors[0] || 'DRAFT_NOT_REGISTERED');
    const missing = profileMissingKeys(pd);
    if (missing.length) return done('INCOMPLETE', { missing });
    let snap;
    try { snap = s.snapshot(); } catch { return done('STORE_UNREADABLE'); }
    if (snap.status && snap.status.readError) return done('STORE_UNREADABLE');
    const r = cap.confirmProfileDraft(pd.draft, { accountKey: pd.contextKey, generation: pd.generation, ...(snap.profile ? { currentProfile: snap.profile } : {}) });
    if (!r.ok) {
      const e = r.errors || [];
      const code = e.includes('INCOMPLETE') ? 'INCOMPLETE' : e.some((/** @type {string} */ x) => ['DRAFT_STALE', 'PROFILE_CONTENT_CHANGED', 'PROFILE_MISMATCH', 'PROFILE_MISSING'].includes(x)) ? 'PROFILE_CONFLICT' : e[0] || 'INTERNAL_ERROR';
      // C-75: ein veralteter Entwurf ist nicht mehr bestätigbar (nur „Profil neu öffnen“).
      if (code === 'PROFILE_CONFLICT') pd.state = 'conflict';
      return done(code, { errors: [...e], missing: r.missing ? [...r.missing] : [] });
    }
    pd.confirming = true;
    let res;
    try { res = await s.commitProfile(r); } finally { pd.confirming = false; }
    if (!res) return done('INTERNAL_ERROR');
    if (res.ok && res.unchanged) { pd.state = 'confirmed'; pd.result = r; return done('NO_CHANGE'); }
    if (!res.ok || !res.adopted) {
      const e = res.errors || [];
      const code = e.includes('PROFILE_CONFLICT') ? 'PROFILE_CONFLICT' : e.includes('SAVE_FAILED') && res.saveError === 'WRITE_UNVERIFIED' ? 'WRITE_UNVERIFIED'
        : e.includes('COORDINATION_UNAVAILABLE') ? 'COORDINATION_UNAVAILABLE' : e.includes('SAVE_FAILED') ? 'SAVE_FAILED' : e.includes('STORE_CLOSED') || e.includes('CONTEXT_STALE') ? 'CONTEXT_STALE' : e[0] || 'INTERNAL_ERROR';
      if (code === 'PROFILE_CONFLICT' || e.includes('ALREADY_PROCESSED')) pd.state = 'conflict';
      return done(code, { errors: [...e] });
    }
    // Nachweis: gespeichertes Profil frisch lesen und mit dem bestätigten Ergebnis vergleichen.
    let stored = null;
    try { s.load(); stored = s.snapshot().profile; } catch { stored = null; }
    const same = (() => { try { return !!stored && JSON.stringify(canon(stored)) === JSON.stringify(canon(r.profile)); } catch { return false; } })();
    if (!same) return done('WRITE_UNVERIFIED');
    pd.state = 'confirmed'; pd.result = r;
    if (profileEditCurrent(pd)) notify('profile');
    return done('SAVED', { revision: stored.revision });
  } catch { try { pd.confirming = false; } catch { /* */ } return done('INTERNAL_ERROR'); }
}
/** Kanonische Kopie (sortierte Schlüssel) für den Inhaltsvergleich. @param {any} v @returns {any} */
function canon(v) {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]));
  return v;
}

// =====================================================================================================================
// P0.1c.3b.3 – Kontextbindung aller Safety-Dialoge (B37), Entwurfslebenszyklus (B40) und Speicherstatus (B41).
// =====================================================================================================================

/**
 * B37: Bindung eines Dialogs an Kontext und Generation beim Öffnen. current() ist nur wahr, solange derselbe Kontext
 * (Bindung) und dieselbe Generation gelten; einzige Ausnahme ist die Übernahme „angeforderter Kontext während des
 * Ladens“ → geöffneter, UNVERÄNDERTER Kontext (wie safetyReportCurrent). Ohne Integration immer wahr (nichts gebunden).
 */
export function contextGuard() {
  const g = { generation: INTEG.generation, bind: currentBind() };
  const current = () => {
    if (!INTEG.on) return true;
    if (g.generation === INTEG.generation && g.bind === currentBind()) return true;
    const a = ADOPTED;
    if (a && g.bind === a.from && g.generation === a.fromGen && a.to === currentBind() && a.toGen === INTEG.generation) { g.bind = a.to; g.generation = a.toGen; return true; }
    return false;
  };
  return Object.freeze({ current, get generation() { return g.generation; } });
}

/** @type {Set<{root: HTMLElement, cleanup: () => void}>} offene Safety-Dialoge (nur Arbeitsspeicher). */
const DIALOGS = new Set();
let sheetObserver = /** @type {MutationObserver|null} */ (null);
/**
 * B37: Safety-Dialog registrieren. Wird sein Inhalt ersetzt oder entfernt (anderer Dialog, closeSheet ohne onClose),
 * läuft cleanup sofort (MutationObserver auf #sheet) – Abonnements und Listener werden zuverlässig abgemeldet.
 * Rückgabe: Abmeldefunktion. Wirft nie. @param {HTMLElement} root @param {() => void} cleanup
 */
export function trackDialog(root, cleanup) {
  const rec = { root, cleanup };
  DIALOGS.add(rec);
  try {
    if (!sheetObserver && typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
      const el = document.getElementById('sheet');
      if (el) { sheetObserver = new MutationObserver(() => sweepDialogs()); sheetObserver.observe(el, { childList: true, subtree: true }); }
    }
  } catch { /* ohne Beobachter: Bereinigung beim nächsten Ereignis */ }
  return () => { DIALOGS.delete(rec); };
}
/** Dialoge, deren Inhalt nicht mehr im Dokument hängt, aufräumen. Wirft nie. */
export function sweepDialogs() {
  for (const d of [...DIALOGS]) {
    let gone = true;
    try { gone = !d.root.isConnected; } catch { gone = true; }
    if (gone) { DIALOGS.delete(d); try { d.cleanup(); } catch (e) { console.error(e); } }
  }
}
/** Nur Zahlen für Tests/Diagnose (keine Daten): Rückrufe und offene Safety-Dialoge. */
export function dialogDiagnostics() {
  return Object.freeze({ listeners: INTEG.listeners.length, dialogs: DIALOGS.size });
}

/**
 * B40: Profilvorgang aufgeben (Dialog geschlossen/ersetzt). Ein offener, nicht laufender Entwurf wird im Store, bei
 * dem er registriert wurde, aufgegeben und ist danach nie mehr bestätigbar. Eine laufende Bestätigung wird nicht
 * berührt. Wirft nie. @param {any} pd
 */
export function abandonProfileEdit(pd) {
  try {
    if (!pd || pd.kind !== 'profile' || pd.confirming) return false;
    if (pd.state === 'open' && pd.draft && pd.regStore && typeof pd.regStore.abandonDraft === 'function') pd.regStore.abandonDraft(pd.draft.draftId);
    if (pd.state === 'open') pd.state = 'abandoned';
    return true;
  } catch { return false; }
}
/** B40: aktionsgebundenen Check aufgeben (nur offen, nicht bestätigt, nicht laufend). Wirft nie. @param {any} hd */
export function abandonSafetyReport(hd) {
  try {
    if (!hd || hd.kind !== 'action' || hd.confirming || hd.done) return false;
    if (hd.registered && hd.draft && hd.regStore && typeof hd.regStore.abandonDraft === 'function') hd.regStore.abandonDraft(hd.draft.draftId);
    hd.abandoned = true; hd.registered = false;
    return true;
  } catch { return false; }
}

/**
 * B41: Gilt das Ergebnis „SAVED“/„NO_CHANGE“ eines Profilvorgangs NOCH? Definition: SAVED beschreibt die zum Zeitpunkt der
 * Bestätigung nachgewiesene Speicherung; diese Prüfung vergleicht mit dem AKTUELL gelesenen Stand. Rückgabe:
 * 'current' | 'changed' (anderer Stand, z. B. anderer Tab) | 'missing' (kein Profil mehr) | 'unreadable' | 'stale' | 'none'.
 * @param {any} pd
 */
export function profileOutcomeCurrent(pd) {
  try {
    if (!pd || !pd.result || !pd.result.profile) return 'none';
    if (!profileEditCurrent(pd)) return 'stale';
    const ps = profileState();
    if (ps.state === 'unreadable' || ps.state === 'unavailable') return 'unreadable';
    if (!ps.profile) return 'missing';
    return JSON.stringify(canon(ps.profile)) === JSON.stringify(canon(pd.result.profile)) ? 'current' : 'changed';
  } catch { return 'unreadable'; }
}


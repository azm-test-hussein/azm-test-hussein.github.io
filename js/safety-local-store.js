// AZM 2.0 P0.1c.3a – Lokaler Safety-Store. Von der App nur über js/safety-store-integration.js geladen, und nur bei
// eingeschaltetem Entwicklungs-Flag (Standard: aus).
//
// Zweck: Safety-Profil, aktuelle aktionsgebundene Checks und aufbewahrte lokale Warnmeldungen eines Benutzerkontexts
// AUSSERHALB von S.state halten, damit sie weder über cloud.push (user_data, Last-write-wins), noch über Backup-Export/
// -Import, Buddy-Snapshot oder KI-Aufrufe wandern (AZM_P0_1C_SAFETY_UI_SPEC_V3.md §4–§6).
//
// Grundsätze:
//  * Keine medizinische Logik. Einstufung, Validierung und Aufbewahrung von Warnungen kommen ausschließlich aus dem
//    injizierten Safety Core bzw. retainEventInto (safety-capture.js, ebenfalls rein). Keine Auflösungsfunktion.
//  * Speicher wird injiziert (Adapter mit getItem/setItem, z. B. localStorage). Eigener, versionierter Schlüssel je
//    Benutzerkontext: 'azm.safety.v1.user:<id>' bzw. 'azm.safety.v1.guest'. Gast und Konto sind strikt getrennt; es
//    gibt keine automatische Übernahme von Gastdaten nach dem Login und keine Migration bestehender Gesundheitsdaten.
//  * Getrennte Schlüssel sind KEINE Verschlüsselung und keine Zugriffskontrolle des Betriebssystems: Wer das Gerät bzw.
//    das Browserprofil nutzt, kann die Daten lesen. Keine Aussage zu vollständiger DSGVO-Konformität.
//  * P0.1c.2.2: Warnmeldungen werden ZUERST flüchtig übernommen (retainEvent, synchron, ohne Schreiben) und erst danach
//    mit flush() gespeichert. Jede Speicherung läuft als Transaktion unter einer exklusiven Schreibsperre je Konto
//    (injizierter coordinator, im Browser Web Locks): frisch lesen → prüfen → Warnungen VEREINIGEN → Revision+1 schreiben
//    → zurücklesen. Kein Last-write-wins für Profil oder Checks; Konflikte werden zurückgemeldet. Ohne verfügbare
//    Sperre wird nichts gespeichert (konservativ, technicalError); Warnungen bleiben flüchtig aktiv.
//  * „Gespeichert“ nur nach fehlerfreiem setItem UND identischem Zurücklesen innerhalb der Sperre. localStorage bietet
//    keine Transaktionen; die Sperre schützt nur gegen Instanzen, die dieselbe Sperre benutzen.
//  * Bekannte Warnmeldungen dieser Instanz gehen durch erneutes Laden, Lesefehler, fremde Schreibstände oder
//    Schließen nie verloren (Vereinigung, nie Ersetzung). Flüchtig ist nicht absturzsicher.
//  * Ein nicht lesbarer, beschädigter, fremder oder zu neuer Speicherstand gilt nie als „gesund“: technicalError, der
//    Stand wird nie überschrieben. Nur bei NACHGEWIESEN eigenem Kontext werden lesbare Warnungen übernommen.
//  * Keine automatische Löschung (auch nicht beim Abmelden). Export-, Korrektur- und Löschpfad: später, ausdrücklich,
//    getrennt von jeder Warnungsauflösung (Spezifikation V3 §7).
import { canonicalJson, retainEventInto, mergeRetainedLists, WARNING_EVENT_KIND, PROFILE_DRAFT_KIND, CHECK_DRAFT_KIND } from './safety-capture.js';

export const STORE_KIND = 'azm_safety_local_store';
export const STORE_SCHEMA_VERSION = 1;
export const STORE_KEY_PREFIX = 'azm.safety.v1.';
/** Art der Integritätsangabe: erkennt zufällige Beschädigung, KEIN Schutz gegen absichtliche Änderung. */
export const INTEGRITY_KIND = 'fnv1a-32x2-noncrypto';
/**
 * Obergrenze der gespeicherten verarbeiteten Entwurfs-/Check-IDs. P0.1c.2.2 (B18): Diese Liste ist nur eine ZUSÄTZLICHE,
 * begrenzte Sperre. Verbindlich ist das Entwurfsregister der Instanz: übernehmbar ist nur ein Entwurf, der in DIESER
 * Instanz registriert wurde, höchstens einmal, und nur, solange der Stand seiner Registrierung unverändert ist.
 */
export const PROCESSED_MAX = 200;
/** Höchstzahl registrierter Entwürfe je Instanz (begrenzter Speicher). */
export const DRAFT_REGISTRY_MAX = 500;
/** Felder eines gespeicherten Checks (Datensparsamkeit: kein wellness, keine Freitexte). */
export const STORED_CHECK_FIELDS = Object.freeze(['schemaVersion', 'checkId', 'profileId', 'safetyRevision', 'purpose', 'boundAction', 'sessionId', 'capturedAt', 'confirmed']);

export const STORE_CODES = Object.freeze({
  CONTEXT_INVALID: 'CONTEXT_INVALID', CONTEXT_STALE: 'CONTEXT_STALE', ACCOUNT_MISMATCH: 'ACCOUNT_MISMATCH', STORE_CLOSED: 'STORE_CLOSED',
  READ_ONLY: 'READ_ONLY', RESULT_INVALID: 'RESULT_INVALID', ALREADY_PROCESSED: 'ALREADY_PROCESSED', PROFILE_CONFLICT: 'PROFILE_CONFLICT',
  PROFILE_MISSING: 'PROFILE_MISSING', SAVE_FAILED: 'SAVE_FAILED', EVENT_INVALID: 'EVENT_INVALID', INTERNAL_ERROR: 'INTERNAL_ERROR',
  // P0.1c.2.2
  CHECK_CONFLICT: 'CHECK_CONFLICT', DRAFT_UNKNOWN: 'DRAFT_UNKNOWN', DRAFT_INVALID: 'DRAFT_INVALID', DRAFT_LIMIT: 'DRAFT_LIMIT',
  STORE_NOT_READY: 'STORE_NOT_READY', COORDINATION_UNAVAILABLE: 'COORDINATION_UNAVAILABLE', LOCK_FAILED: 'LOCK_FAILED',
  READ_FAILED: 'READ_FAILED', REVISION_EXHAUSTED: 'REVISION_EXHAUSTED',
  // P0.1c.3a
  DRAFT_IN_PROGRESS: 'DRAFT_IN_PROGRESS',
  // P0.1c.3b.3 (B40): Entwurf älter als bereits freigegebene Registerplätze (bitte neu öffnen)
  DRAFT_RETIRED: 'DRAFT_RETIRED',
  // Ladezustände
  EMPTY: 'empty', LOADED: 'loaded', CORRUPT: 'corrupt', WRONG_VERSION: 'wrong_version', WRONG_CONTEXT: 'wrong_context', UNAVAILABLE: 'unavailable',
  // Schreibfehler
  QUOTA_EXCEEDED: 'QUOTA_EXCEEDED', SECURITY_ERROR: 'SECURITY_ERROR', WRITE_FAILED: 'WRITE_FAILED', WRITE_UNVERIFIED: 'WRITE_UNVERIFIED',
});
const S = STORE_CODES;
/** P0.1c.3b.3 (B39): Store bewahrt zusätzlich den vorhandenen, nicht akuten Klärungsgrund auf (Core-Option, keine eigene Regel). */
const CLAR = Object.freeze({ clarifications: true });

export const REQUIRED_STORE_CORE_EXPORTS = Object.freeze(['isId', 'isValidTimeMs', 'validateSafetyProfile', 'validateSafetyCheck', 'retainWarnings', 'CHECK_WARNING_FIELDS', 'ACTIONS']);

/**
 * Koordinator für Browser-Tabs über die Web Locks API (navigator.locks). Rückgabe null, wenn nicht nutzbar – dann
 * speichert der Store nichts (konservativ). timeoutMs: Wartezeit auf die Sperre, danach Abbruch (LOCK_FAILED).
 * @param {unknown} locks z. B. navigator.locks @param {{timeoutMs?: number}} [opt]
 */
export function webLocksCoordinator(locks, opt = {}) {
  try {
    const l = /** @type {any} */ (locks);
    if (!l || typeof l.request !== 'function') return null;
    const ms = Number.isSafeInteger(opt.timeoutMs) && /** @type {number} */ (opt.timeoutMs) > 0 ? /** @type {number} */ (opt.timeoutMs) : 5000;
    // P0.1c.3a.1 (§7): Die Wartezeit gilt unabhängig von AbortSignal.timeout. Ein eigener Zeitgeber beendet das WARTEN
    // (LOCK_FAILED beim Aufrufer); ein AbortController bricht die Anfrage ab, wo vorhanden. Wird die Sperre nach Ablauf
    // doch noch gewährt, läuft fn NICHT mehr (kein Schreiben nach gemeldetem Fehler). Eine bereits laufende fn wird nicht
    // abgebrochen (die Zeit begrenzt nur das Warten, wie zuvor mit dem Signal).
    return Object.freeze({ kind: 'web-locks', request: (/** @type {string} */ name, /** @type {() => any} */ fn) => new Promise((resolve, reject) => {
      let settled = false; let started = false;
      /** @type {AbortController|null} */
      let ctrl = null;
      try { ctrl = typeof AbortController === 'function' ? new AbortController() : null; } catch { ctrl = null; }
      const timer = setTimeout(() => {
        if (settled || started) return;
        settled = true;
        try { if (ctrl) ctrl.abort(); } catch { /* ohne Wirkung */ }
        const e = new Error('Sperre nicht rechtzeitig erhalten'); e.name = 'TimeoutError'; reject(e);
      }, ms);
      const finish = (/** @type {boolean} */ ok, /** @type {unknown} */ v) => { if (settled) return; settled = true; clearTimeout(timer); if (ok) resolve(v); else reject(v); };
      let p;
      try {
        p = l.request(name, ctrl ? { mode: 'exclusive', signal: ctrl.signal } : { mode: 'exclusive' }, () => {
          if (settled) return undefined; // nach Zeitablauf gewährt: nichts mehr ausführen
          started = true; clearTimeout(timer);
          return fn();
        });
      } catch (e) { finish(false, e); return; }
      Promise.resolve(p).then((v) => finish(true, v), (e) => finish(false, e));
    }) });
  } catch { return null; }
}
/** Name der exklusiven Schreibsperre je Kontext. @param {string} contextKey */
export const lockNameFor = (contextKey) => `${STORE_KEY_PREFIX}lock.${contextKey}`;

const USER_ID_RE = /^[A-Za-z0-9-]{1,64}$/;
/** @param {unknown} v */
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** @param {any} o */
function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
  return o;
}
/** @param {any} v */
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

/**
 * Kontextschlüssel: 'guest' oder 'user:<userId>' (Supabase-UUID-Form). Alles andere → null.
 * @param {unknown} ctx {kind: 'guest'} | {kind: 'user', userId: string}
 */
export function contextKeyFor(ctx) {
  try {
    if (!plain(ctx)) return null;
    const c = /** @type {any} */ (ctx);
    if (c.kind === 'guest') return 'guest';
    if (c.kind === 'user' && typeof c.userId === 'string' && USER_ID_RE.test(c.userId)) return `user:${c.userId}`;
    return null;
  } catch { return null; }
}
/** @param {unknown} k */
export const isContextKey = (k) => typeof k === 'string' && (k === 'guest' || (k.startsWith('user:') && USER_ID_RE.test(k.slice(5))));
/** @param {unknown} contextKey */
export const storageKeyFor = (contextKey) => (isContextKey(contextKey) ? `${STORE_KEY_PREFIX}${contextKey}` : null);

/** FNV-1a 32 Bit zweimal (verschiedene Startwerte) über die kanonische Form. Nicht kryptografisch. @param {string} s */
function fnv2(s) {
  let a = 0x811c9dc5; let b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193) >>> 0; b = Math.imul(b ^ c, 0x01000193) >>> 0; }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}
/** @param {string} contextKey @param {number} localRevision @param {unknown} body */
export const integrityOf = (contextKey, localRevision, body) => ({ kind: INTEGRITY_KIND, digest: fnv2(canonicalJson({ contextKey, localRevision, body })) });

/** Fehlername eines Schreibfehlers → Code. @param {unknown} e */
function writeErrorCode(e) {
  let name = '';
  try { name = String(/** @type {any} */ (e) && /** @type {any} */ (e).name); } catch { name = ''; }
  if (name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED') return S.QUOTA_EXCEEDED;
  if (name === 'SecurityError') return S.SECURITY_ERROR;
  return S.WRITE_FAILED;
}

/**
 * Store für GENAU einen Benutzerkontext erzeugen. Ein Kontextwechsel (Login, Logout, Kontowechsel, Gast) erzeugt eine
 * NEUE Instanz mit neuem contextKey und erhöhter generation; die alte wird mit close() geschlossen.
 * @param {any} core  AZM Safety Core (REQUIRED_STORE_CORE_EXPORTS)
 * @param {{storage: {getItem: (k: string) => string|null, setItem: (k: string, v: string) => void}, now: () => number, contextKey: string, generation: number,
 *   coordinator?: {kind?: string, request: (name: string, fn: () => any) => Promise<any>} | null,
 *   onLateWarning?: (store: any) => void}} deps
 */
export function createSafetyLocalStore(core, deps) {
  const missing = REQUIRED_STORE_CORE_EXPORTS.filter((k) => !core || core[k] === undefined);
  if (missing.length) throw new Error(`Safety Core unvollständig: ${missing.join(', ')}`);
  if (!deps || typeof deps.now !== 'function' || !deps.storage || typeof deps.storage.getItem !== 'function' || typeof deps.storage.setItem !== 'function') throw new Error('storage (getItem/setItem) und now() müssen injiziert werden.');
  if (!isContextKey(deps.contextKey)) throw new Error('Ungültiger Benutzerkontext.');
  if (!(typeof deps.generation === 'number' && Number.isSafeInteger(deps.generation) && deps.generation >= 0)) throw new Error('Ungültige Kontextgeneration.');
  const { storage, now, contextKey, generation } = deps;
  const coordinator = plain(deps.coordinator) && typeof /** @type {any} */ (deps.coordinator).request === 'function' ? /** @type {any} */ (deps.coordinator) : null;
  const key = /** @type {string} */ (storageKeyFor(contextKey));
  const lockName = lockNameFor(contextKey);

  /**
   * Zustand dieser Instanz (kein globaler Zustand):
   *  base   = zuletzt sicher gelesener/geschriebener Speicherstand {rev, body} oder null (unbekannt / nicht lesbar)
   *  known  = alle in dieser Instanz bekannten Warnmeldungen (geladen ∪ erfasst); wird nie verkleinert außer durch die
   *           Core-Obergrenze (Sammeleintrag behält alle Codes und den Fehlerhinweis).
   */
  /** @type {{rev: number, body: any} | null} */
  let base = null;
  /** @type {any[]} */
  let known = [];
  /**
   * P0.1c.3a (B21): Lebenszyklus je registriertem Entwurf: 'open' → 'processing' (genau eine laufende Übernahme) →
   * 'consumed' (höchstens eine erfolgreiche Verarbeitung). Schlägt die Speicherung fehl (Schreib-/Sperrfehler), wird der
   * Entwurf wieder 'open' und darf erneut übernommen werden. Ist der Schreibausgang unbekannt (WRITE_UNVERIFIED), merkt
   * sich das Register 'unverified': die Wiederholung prüft dann den frisch gelesenen Stand und meldet eine tatsächlich
   * erfolgte Übernahme als solche (recovered), statt sie ein zweites Mal auszuführen. close() setzt alle auf 'consumed'.
   * @type {Map<string, {type: 'profile'|'check', action: string|null, baseCheckId: string|null, state: 'open'|'processing'|'consumed', unverified: boolean, createdMs: number|null}>}
   */
  const drafts = new Map();
  /** P0.1c.3b.3 (B40): freigegebene Registerplätze (nur Anzahl und Untergrenze der Entstehungszeit, keine ID-Liste). */
  const retired = { any: false, count: 0, upToMs: -Infinity };
  const st = { load: 'not_loaded', readOnly: false, readError: false, lastReadError: /** @type {string|null} */ (null), readFailures: 0, sessionTechnicalError: false,
    lastSaveError: /** @type {string|null} */ (null), pending: 0, closed: false, externalChange: false };

  const emptyBody = () => ({ profile: /** @type {any} */ (null), checks: /** @type {Record<string, any>} */ ({}), warnings: /** @type {any[]} */ ([]), processed: { drafts: /** @type {string[]} */ ([]), checks: /** @type {string[]} */ ([]) } });
  const nowMs = () => { try { const t = now(); return core.isValidTimeMs(t) ? t : null; } catch { return null; } };
  const iso = () => { const t = nowMs(); return t === null ? null : new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z'); };
  /** Platzhalter wie im Core (technischer Fehler, nie „nein“). */
  const placeholder = () => ({ kind: 'local_unverified_warning', authoritative: false, medicalClearance: false, source: 'unreadable', unreadable: true, checkId: null, capturedAt: null, reasonCodes: [], retainedAt: iso() });
  /** @param {unknown} ids */
  const idList = (ids) => Array.isArray(ids) && ids.every((x) => core.isId(x)) && ids.length <= PROCESSED_MAX;
  /** @param {unknown} x @param {unknown} y */
  const same = (x, y) => { try { return canonicalJson(x) === canonicalJson(y); } catch { return false; } };
  /** known ∪ weitere Liste (Vereinigung). @param {unknown} extra */
  const unite = (extra) => { const before = known.length; const m = mergeRetainedLists(core, known, extra, nowMs()); known = clone(m.list); if (m.changed || known.length !== before) lateChange(); return m; };
  /**
   * P0.1c.3b.1 (B28): Ändern sich die bekannten Warnungen einer GESCHLOSSENEN Instanz (verspäteter Rückruf, späte
   * Übernahme), meldet sie das dem Eigentümer (deps.onLateWarning), damit die Warnung in die aktuelle Instanz DESSELBEN
   * Kontexts übernommen bzw. die Instanz erneut geparkt wird. Nur eigene, eindeutig gebundene Warnungen erreichen known
   * (retainEventInto prüft das Konto). Fehler des Empfängers ändern hier nichts. Wirft nie.
   */
  const lateChange = () => { if (!st.closed || typeof deps.onLateWarning !== 'function') return; try { deps.onLateWarning(api); } catch { /* Empfänger */ } };
  /** Gibt es bekannte Warnungen, die im gesicherten Stand (base) fehlen? */
  const unsaved = () => {
    if (!base) return known.length > 0;
    const m = mergeRetainedLists(core, base.body.warnings, known, nowMs());
    return m.changed && !same(m.list, base.body.warnings);
  };

  /** Gespeicherten Check auf die nötigen Felder reduzieren. @param {any} c */
  function minimalCheck(c) {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const f of [...STORED_CHECK_FIELDS, ...core.CHECK_WARNING_FIELDS]) if (Object.prototype.hasOwnProperty.call(c, f)) out[f] = c[f];
    return out;
  }
  /** Body eines Speicherstands prüfen. @param {any} b @returns {boolean} */
  function validBody(b) {
    if (!plain(b) || !plain(b.checks) || !Array.isArray(b.warnings) || !plain(b.processed) || !idList(b.processed.drafts) || !idList(b.processed.checks)) return false;
    if (b.profile !== null && !(plain(b.profile) && core.validateSafetyProfile(b.profile).ok === true)) return false;
    for (const [action, c] of Object.entries(b.checks)) {
      if (!core.ACTIONS.includes(action) || !plain(c) || c.boundAction !== action || c.confirmed !== true) return false;
      if (core.validateSafetyCheck(c).ok !== true) return false;
      // P0.1c.2.2 (I1): ein gespeicherter Check muss an das gespeicherte Profil gebunden sein.
      if (!plain(b.profile) || c.profileId !== b.profile.id || c.safetyRevision !== b.profile.revision) return false;
    }
    return true;
  }

  /**
   * Speicherstand lesen und prüfen (ohne Zustandsänderung). Wirft nie.
   * @returns {{state: string, rev: number, body: any, salvage: unknown}}
   */
  function readStored() {
    let raw;
    try { raw = storage.getItem(key); } catch { return { state: S.UNAVAILABLE, rev: 0, body: null, salvage: null }; }
    if (raw === null || raw === undefined) return { state: S.EMPTY, rev: 0, body: emptyBody(), salvage: null };
    let env;
    try { env = typeof raw === 'string' ? JSON.parse(raw) : undefined; } catch { env = undefined; }
    if (!plain(env)) return { state: S.CORRUPT, rev: 0, body: null, salvage: null };
    try {
      // P0.1c.2.2 (B16): Kontobindung ZUERST. Ohne nachgewiesen eigenen contextKey wird nichts übernommen – auch nicht
      // bei zugleich falscher Art, Version, Integrität oder Struktur.
      if (!Object.prototype.hasOwnProperty.call(env, 'contextKey') || env.contextKey !== contextKey) return { state: S.WRONG_CONTEXT, rev: 0, body: null, salvage: null };
      const salvage = (() => { try { return plain(env.body) ? env.body.warnings : null; } catch { return null; } })();
      if (env.kind !== STORE_KIND) return { state: S.CORRUPT, rev: 0, body: null, salvage };
      if (env.storeVersion !== STORE_SCHEMA_VERSION) return { state: S.WRONG_VERSION, rev: 0, body: null, salvage };
      if (!(Number.isSafeInteger(env.localRevision) && env.localRevision >= 1)) return { state: S.CORRUPT, rev: 0, body: null, salvage };
      const integ = integrityOf(contextKey, env.localRevision, env.body);
      if (!plain(env.integrity) || env.integrity.kind !== INTEGRITY_KIND || env.integrity.digest !== integ.digest) return { state: S.CORRUPT, rev: 0, body: null, salvage };
      if (!validBody(env.body)) return { state: S.CORRUPT, rev: 0, body: null, salvage };
      return { state: S.LOADED, rev: env.localRevision, body: clone(env.body), salvage: null };
    } catch { return { state: S.CORRUPT, rev: 0, body: null, salvage: null }; }
  }

  /** Ergebnis eines Lesevorgangs übernehmen: base aktualisieren, Warnungen VEREINIGEN (nie ersetzen). @param {ReturnType<typeof readStored>} r */
  function adoptRead(r) {
    st.load = r.state;
    if (r.state === S.LOADED || r.state === S.EMPTY) {
      if (base && (r.rev < base.rev || (r.rev === base.rev && !same(r.body, base.body)))) st.externalChange = true;
      base = { rev: r.rev, body: r.body };
      unite(r.body.warnings);
      // P0.1c.3a (B22): akute Angaben gespeicherter Checks unabhängig von der Warnliste aufbewahren (z. B. Check
      // gespeichert, Warnliste ohne diese Meldung). Nur hinzufügen; danach gehen sie bei Profiländerung nicht verloren.
      try {
        const fromChecks = Object.values(r.body.checks).map((c) => ({ check: c, source: 'confirmed_check' }));
        if (fromChecks.length) { const f = core.retainWarnings(known, fromChecks, nowMs(), CLAR); if (f && Array.isArray(f.list)) unite(f.list); }
      } catch { st.sessionTechnicalError = true; }
      st.readOnly = false; st.readError = false;
      return true;
    }
    base = null; // Ausgangsstand unbekannt → keine Übernahme auf dieser Grundlage
    st.readError = true; st.lastReadError = r.state; st.readFailures++;
    st.readOnly = r.state !== S.UNAVAILABLE; // vorhandener, aber unbrauchbarer Stand wird nie überschrieben
    if (r.salvage !== null && r.salvage !== undefined) unite(r.salvage); // nur bei nachgewiesen eigenem Kontext gesetzt
    return false;
  }

  /**
   * Speicherstand (erneut) laden. Rückgabe {ok, status}. Wirft nie. Bekannte Warnungen bleiben erhalten (B14); ein
   * vorheriger Lesefehler bleibt in lastReadError/readFailures nachvollziehbar.
   */
  function load() {
    try { const ok = adoptRead(readStored()); return deepFreeze({ ok, status: status() }); }
    catch { st.sessionTechnicalError = true; return deepFreeze({ ok: false, status: status() }); }
  }
  const ensureLoaded = () => { if (st.load === 'not_loaded') load(); };

  /** Envelope schreiben und zurücklesen. Nur innerhalb der Sperre aufrufen. @param {number} rev @param {any} body */
  function writeEnvelope(rev, body) {
    if (!Number.isSafeInteger(rev)) return { saved: false, error: S.REVISION_EXHAUSTED };
    let json;
    try { json = JSON.stringify({ kind: STORE_KIND, storeVersion: STORE_SCHEMA_VERSION, contextKey, localRevision: rev, savedAt: iso(), body, integrity: integrityOf(contextKey, rev, body) }); }
    catch { return { saved: false, error: S.WRITE_FAILED }; }
    try { storage.setItem(key, json); } catch (e) { return { saved: false, error: writeErrorCode(e) }; }
    let back;
    try { back = storage.getItem(key); } catch { back = undefined; }
    if (back !== json) { base = null; return { saved: false, error: S.WRITE_UNVERIFIED }; } // Ausgang unbekannt → neu lesen
    base = { rev, body: clone(body) };
    return { saved: true, error: null };
  }

  /**
   * Transaktion unter der exklusiven Sperre: frisch lesen, Warnungen vereinigen, op anwenden, schreiben, zurücklesen.
   * op(next, fresh) gibt {errors} (Ablehnung, dann werden nur Warnungen gesichert) oder {apply: true, ...extra} zurück.
   * @param {((next: any) => any) | null} op
   */
  async function transact(op) {
    if (!coordinator) { st.lastSaveError = S.COORDINATION_UNAVAILABLE; return { opErrors: op ? [S.COORDINATION_UNAVAILABLE] : [], saved: false, error: S.COORDINATION_UNAVAILABLE, opResult: null }; }
    st.pending++;
    try {
      const res = await coordinator.request(lockName, () => {
        const r = readStored();
        if (!adoptRead(r) || !base) return { opErrors: op ? [st.readOnly ? S.READ_ONLY : S.READ_FAILED] : [], saved: false, error: st.readOnly ? S.READ_ONLY : S.READ_FAILED, opResult: null };
        const fresh = base;
        const next = clone(fresh.body);
        next.warnings = clone(mergeRetainedLists(core, fresh.body.warnings, known, nowMs()).list);
        const opResult = op ? op(next) : null;
        const opErrors = opResult && Array.isArray(opResult.errors) ? opResult.errors : [];
        const target = opErrors.length ? (() => { const n = clone(fresh.body); n.warnings = next.warnings; return n; })() : next;
        if (same(target, fresh.body) && fresh.rev >= 1) return { opErrors, saved: true, error: null, opResult, unchanged: true };
        if (same(target, fresh.body) && fresh.rev === 0) return { opErrors, saved: true, error: null, opResult, unchanged: true };
        const w = writeEnvelope(fresh.rev + 1, target);
        return { opErrors, saved: w.saved, error: w.error, opResult };
      });
      st.lastSaveError = res.error;
      return res;
    } catch {
      st.lastSaveError = S.LOCK_FAILED;
      return { opErrors: op ? [S.LOCK_FAILED] : [], saved: false, error: S.LOCK_FAILED, opResult: null };
    } finally { st.pending--; }
  }

  /**
   * Warnereignis aufbewahren (nur eigenes Konto). SYNCHRON und NUR flüchtig (B19): die Warnung ist sofort in
   * warningContext() enthalten; gespeichert wird erst mit flush(). Auch nach close() erlaubt. Wirft nie.
   * @param {unknown} event
   */
  function retainEvent(event) {
    try {
      ensureLoaded();
      const r = retainEventInto(core, known, event, contextKey, nowMs());
      if (!r.ok) {
        // Unlesbares/ungebundenes Ereignis: technischer Fehler NUR im Speicher dieser Sitzung (keine fremde Zuordnung).
        if (r.errors.includes('EVENT_INVALID') || r.errors.includes('INTERNAL_ERROR')) st.sessionTechnicalError = true;
        return deepFreeze({ ok: false, errors: [...r.errors], retained: false, persistPending: false });
      }
      if (r.technicalError) st.sessionTechnicalError = true;
      if (!r.changed) return deepFreeze({ ok: true, errors: [], retained: false, unchanged: true, persistPending: unsaved() });
      known = clone(r.list);
      lateChange();
      return deepFreeze({ ok: true, errors: [], retained: true, persistPending: true });
    } catch {
      st.sessionTechnicalError = true;
      return deepFreeze({ ok: false, errors: [S.INTERNAL_ERROR], retained: false, persistPending: false });
    }
  }

  /**
   * Entwurf für eine spätere Übernahme in DIESER Instanz registrieren (B18). Nur Profil- und Check-Entwürfe des eigenen
   * Kontexts und der aktuellen Generation, bei sicher gelesenem Stand. Für Checks wird der aktuell gespeicherte Check
   * derselben Aktion als Ausgangsstand gemerkt (kein Last-write-wins). Die Erfassung akuter Meldungen hängt NICHT davon
   * ab. Wirft nie. @param {unknown} draft
   */
  function registerDraft(draft) {
    try {
      ensureLoaded();
      if (st.closed) return deepFreeze({ ok: false, errors: [S.STORE_CLOSED] });
      let d;
      try { d = /** @type {any} */ (clone(draft)); } catch { d = null; }
      if (!plain(d) || (d.kind !== PROFILE_DRAFT_KIND && d.kind !== CHECK_DRAFT_KIND) || !core.isId(d.draftId)) return deepFreeze({ ok: false, errors: [S.DRAFT_INVALID] });
      if (d.accountKey !== contextKey) return deepFreeze({ ok: false, errors: [S.ACCOUNT_MISMATCH] });
      if (d.contextGeneration !== generation) return deepFreeze({ ok: false, errors: [S.CONTEXT_STALE] });
      if (drafts.has(d.draftId)) return deepFreeze({ ok: false, errors: [S.ALREADY_PROCESSED] });
      // P0.1c.3b.3 (B40): Nach einer Freigabe von Registerplätzen nimmt die Instanz nur Entwürfe an, die NACH allen
      // freigegebenen Einträgen entstanden sind (technische Reihenfolge, keine medizinische Frist). Damit kann ein
      // entfernter, bereits verbrauchter oder abgebrochener Entwurf nie erneut registriert werden (keine Replay-Lücke).
      const createdMs = draftTimeMs(d);
      if (retired.any && (createdMs === null || createdMs <= retired.upToMs)) return deepFreeze({ ok: false, errors: [S.DRAFT_RETIRED] });
      if (!base) return deepFreeze({ ok: false, errors: [S.STORE_NOT_READY] });
      if (d.kind === CHECK_DRAFT_KIND && !core.ACTIONS.includes(d.boundAction)) return deepFreeze({ ok: false, errors: [S.DRAFT_INVALID] });
      if (drafts.size >= DRAFT_REGISTRY_MAX && !retireOne()) return deepFreeze({ ok: false, errors: [S.DRAFT_LIMIT] });
      if (d.kind === CHECK_DRAFT_KIND) {
        const cur = base.body.checks[d.boundAction];
        drafts.set(d.draftId, { type: 'check', action: d.boundAction, baseCheckId: plain(cur) ? cur.checkId : null, state: 'open', unverified: false, createdMs });
      } else drafts.set(d.draftId, { type: 'profile', action: null, baseCheckId: null, state: 'open', unverified: false, createdMs });
      return deepFreeze({ ok: true, errors: [] });
    } catch { return deepFreeze({ ok: false, errors: [S.INTERNAL_ERROR] }); }
  }

  /**
   * P0.1c.3b.3 (B40): Entstehungszeit eines Entwurfs (Profil: createdAt, Check: openedAt) in ms oder null. Nur zur
   * technischen Reihenfolge freigegebener Registerplätze. @param {any} d @returns {number|null}
   */
  function draftTimeMs(d) {
    try {
      const t = d.kind === CHECK_DRAFT_KIND ? d.openedAt : d.createdAt;
      if (typeof t !== 'string') return null;
      const ms = Date.parse(t);
      return Number.isFinite(ms) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(t) ? ms : null;
    } catch { return null; }
  }
  /**
   * P0.1c.3b.3 (B40): Einen Registerplatz freigeben, ohne Verträge zu schwächen. Reihenfolge: zuerst verbrauchte bzw.
   * abgebrochene Einträge ('consumed'), dann offene ohne unbekannten Schreibausgang ('open', nicht 'unverified'), jeweils
   * der älteste zuerst. NIE ein laufender ('processing') oder ein Eintrag mit unbekanntem Schreibausgang ('unverified'),
   * damit laufende Bestätigungen und die WRITE_UNVERIFIED-Wiederholung unberührt bleiben. Ein freigegebener offener
   * Entwurf ist danach nicht mehr übernehmbar (DRAFT_UNKNOWN) – nie eine stille Bestätigung. Die Entstehungszeit des
   * freigegebenen Eintrags hebt die Untergrenze für neue Registrierungen (retired). Rückgabe: freigegeben? Wirft nie.
   */
  /** Nur Diagnose (Zahl): offene, nicht laufende Entwürfe dieser Instanz. Wirft nie. */
  function countOpen() { try { let n = 0; for (const v of drafts.values()) if (v.state === 'open') n += 1; return n; } catch { return -1; } }
  function retireOne() {
    try {
      /** @type {string|null} */
      let pick = null;
      for (const pass of ['consumed', 'open']) {
        for (const [id, v] of drafts) { if (v.state === pass && !v.unverified) { pick = id; break; } }
        if (pick) break;
      }
      if (!pick) return false;
      const v = /** @type {any} */ (drafts.get(pick));
      drafts.delete(pick);
      retired.any = true; retired.count += 1;
      if (v.createdMs !== null && v.createdMs > retired.upToMs) retired.upToMs = v.createdMs;
      // Ein Eintrag ohne lesbare Entstehungszeit: alle Entwürfe ohne Zeit werden ab jetzt abgelehnt (retired.any).
      return true;
    } catch { return false; }
  }
  /**
   * P0.1c.3b.3 (B40): Einen offenen, nicht laufenden Entwurf dieser Instanz ausdrücklich aufgeben (Dialog abgebrochen
   * oder ersetzt). Danach ist er nie mehr übernehmbar (wie verbraucht). Laufende Übernahmen werden nicht berührt.
   * Unbekannte Entwürfe: ok:false DRAFT_UNKNOWN (keine Wirkung). Wirft nie. @param {unknown} draftId
   */
  function abandonDraft(draftId) {
    try {
      const reg = typeof draftId === 'string' ? drafts.get(draftId) : undefined;
      if (!reg) return deepFreeze({ ok: false, errors: [S.DRAFT_UNKNOWN] });
      if (reg.state === 'processing') return deepFreeze({ ok: false, errors: [S.DRAFT_IN_PROGRESS] });
      reg.state = 'consumed'; reg.unverified = false;
      return deepFreeze({ ok: true, errors: [] });
    } catch { return deepFreeze({ ok: false, errors: [S.INTERNAL_ERROR] }); }
  }

  /** Gemeinsame Prüfungen einer Übernahme. @param {any} r @param {'profile'|'check'} type @returns {string[]} */
  function commitGate(r, type) {
    if (st.closed) return [S.STORE_CLOSED];
    if (st.readOnly) return [S.READ_ONLY];
    if (!plain(r) || r.ok !== true || r.authoritative !== false) return [S.RESULT_INVALID];
    if (r.accountKey !== contextKey) return [S.ACCOUNT_MISMATCH];
    if (r.contextGeneration !== generation) return [S.CONTEXT_STALE];
    if (!core.isId(r.draftId)) return [S.RESULT_INVALID];
    const reg = drafts.get(r.draftId);
    if (!reg || reg.type !== type) return [S.DRAFT_UNKNOWN];
    if (reg.state === 'consumed') return [S.ALREADY_PROCESSED];
    if (reg.state === 'processing') return [S.DRAFT_IN_PROGRESS]; // B21: eine laufende Übernahme je Entwurf
    return [];
  }
  /**
   * P0.1c.3a (B20): Lebenszyklus UNTER der Sperre unmittelbar vor der Änderung erneut prüfen. Zwischen commitGate und
   * dem Erhalt der Sperre kann die Instanz geschlossen (Kontowechsel) oder der Entwurf verbraucht worden sein.
   * @param {any} reg @returns {string[]}
   */
  function lifecycleInLock(reg) {
    if (st.closed) return [S.STORE_CLOSED];
    if (!reg || reg.state !== 'processing') return [S.ALREADY_PROCESSED];
    return [];
  }
  /** Technische, wiederholbare Ablehnungen (Entwurf bleibt offen). Fachliche Ablehnungen verbrauchen den Entwurf. @param {string[]} errs */
  const transientOnly = (errs) => errs.every((e) => e === S.LOCK_FAILED || e === S.READ_FAILED || e === S.READ_ONLY || e === S.COORDINATION_UNAVAILABLE);
  /** Ende einer Übernahme: bei Erfolg verbraucht, sonst (nicht geschlossen) wieder offen. @param {any} reg @param {boolean} done @param {string|null} [err] */
  function settle(reg, done, err = null) {
    if (!reg) return;
    if (done || st.closed) { reg.state = 'consumed'; reg.unverified = false; return; }
    if (reg.state === 'processing') reg.state = 'open';
    if (err === S.WRITE_UNVERIFIED) reg.unverified = true;
  }
  /** @param {string[]} list @param {string} id */
  const remember = (list, id) => { const out = [...list, id]; return out.length > PROCESSED_MAX ? out.slice(out.length - PROCESSED_MAX) : out; };
  /** @param {string[]} errors @param {object} [extra] */
  const reject = (errors, extra = {}) => deepFreeze({ ok: false, errors, adopted: false, saved: false, ...extra });

  /**
   * Bestätigtes Profil übernehmen (Ergebnis von confirmProfileDraft). Asynchron (Sperre). Atomar und ohne
   * Last-write-wins: geprüft wird gegen den FRISCH gelesenen Stand. Höchstens einmal je registriertem Entwurf.
   * no_change wird NICHT als neue Bestätigung gespeichert. Wirft nie.
   * @param {unknown} result
   */
  async function commitProfile(result) {
    try {
      ensureLoaded();
      let r;
      try { r = /** @type {any} */ (clone(result)); } catch { r = null; }
      const g = commitGate(r, 'profile');
      if (g.length) return reject(g);
      if (r.confirmationKind !== 'local_unverified_revision' && r.confirmationKind !== 'no_change') return reject([S.RESULT_INVALID]);
      if (!plain(r.profile) || core.validateSafetyProfile(r.profile).ok !== true) return reject([S.RESULT_INVALID]);
      const reg = /** @type {any} */ (drafts.get(r.draftId));
      reg.state = 'processing'; // synchron vor dem ersten await (B21)
      let t;
      try {
      t = await transact((next) => {
        const lc = lifecycleInLock(reg);
        if (lc.length) return { errors: lc };
        if (next.processed.drafts.includes(r.draftId)) {
          // B21: nach unbekanntem Schreibausgang ist die eigene, bereits gespeicherte Übernahme kein Fehler.
          if (reg.unverified && plain(next.profile) && canonicalJson(next.profile) === canonicalJson(r.profile)) return { errors: [], recovered: true };
          return { errors: [S.ALREADY_PROCESSED] };
        }
        const cur = next.profile;
        const curSnap = cur ? canonicalJson(cur) : null;
        if ((r.baseSnapshot ?? null) !== curSnap) return { errors: [S.PROFILE_CONFLICT] };
        if (r.changed !== true) {
          if (!cur || canonicalJson(r.profile) !== curSnap) return { errors: [S.PROFILE_CONFLICT] };
          return { errors: [], unchanged: true };
        }
        const expectRev = cur ? cur.revision + 1 : 1;
        if ((cur && r.profile.id !== cur.id) || r.profile.revision !== expectRev) return { errors: [S.PROFILE_CONFLICT] };
        next.profile = r.profile;
        // Checks zu einer älteren Revision sind nicht mehr gebunden. P0.1c.3a (B22): ihre akuten Angaben werden VOR dem
        // Entfernen über die Core-Aufbewahrung in warnings gesichert (unabhängig davon, ob sie dort schon stehen).
        const dropped = Object.entries(next.checks).filter(([, c]) => c.safetyRevision !== r.profile.revision || c.profileId !== r.profile.id);
        if (dropped.length) {
          const kept = core.retainWarnings(next.warnings, dropped.map(([, c]) => ({ check: c, source: 'confirmed_check' })), nowMs(), CLAR);
          if (kept && Array.isArray(kept.list)) next.warnings = clone(mergeRetainedLists(core, next.warnings, kept.list, nowMs()).list);
          for (const [a] of dropped) delete next.checks[a];
        }
        next.processed.drafts = remember(next.processed.drafts, r.draftId);
        return { errors: [] };
      });
      } finally { if (reg.state === 'processing') settle(reg, false, t ? t.error : null); }
      const warningsSaved = t.saved;
      if (t.opErrors.length) { settle(reg, !transientOnly(t.opErrors), t.error); return reject(t.opErrors, { warningsSaved }); }
      if (t.opResult && t.opResult.recovered) { settle(reg, true); return deepFreeze({ ok: true, errors: [], adopted: true, recovered: true, newConfirmation: true, authoritative: false, saved: true, localRevision: base ? base.rev : null }); }
      if (t.opResult && t.opResult.unchanged) {
        // no_change ist keine neue Bestätigung; der Entwurf ist damit verarbeitet (keine zweite „Bestätigung“).
        settle(reg, true);
        return deepFreeze({ ok: true, errors: [], adopted: false, unchanged: true, newConfirmation: false, saved: false, warningsSaved });
      }
      if (!t.saved) { settle(reg, false, t.error); return reject([S.SAVE_FAILED], { saveError: t.error }); }
      settle(reg, true);
      return deepFreeze({ ok: true, errors: [], adopted: true, newConfirmation: true, authoritative: false, saved: true, localRevision: base ? base.rev : null });
    } catch { return reject([S.INTERNAL_ERROR]); }
  }

  /**
   * Bestätigten Check übernehmen (Ergebnis von confirmCheckDraft). Zuerst wird das Warnereignis SYNCHRON flüchtig
   * aufbewahrt – es geht auch bei abgelehnter Übernahme nicht verloren. Fehlt es, obwohl der Check akute Angaben enthält,
   * werden diese über die Core-Aufbewahrung aus dem Check selbst gesichert (I2). Danach asynchrone Übernahme gegen den
   * frisch gelesenen Stand (kein Last-write-wins). Wirft nie.
   * @param {unknown} result
   */
  async function commitCheck(result) {
    /** @type {any} */
    let warning = null;
    try {
      ensureLoaded();
      // P0.1c.3a (B22): Warnereignis und Check UNABHÄNGIG lesen und auswerten. Ein unlesbarer Teil verwirft den anderen
      // nicht; ein unlesbarer Teil eines Ergebnisses des eigenen Kontexts ist ein technischer Fehler (nie „keine Meldung“).
      /** @param {string} k */
      const part = (k) => { try { const v = plain(result) ? /** @type {any} */ (result)[k] : undefined; return { ok: true, v: clone(v), raw: v }; } catch { return { ok: false, v: undefined, raw: undefined }; } };
      // P0.1c.3a.1 (B24): ZUERST die Kontobindung des Gesamtergebnisses. Ein fremdes, unklares (fehlender/unlesbarer
      // accountKey) oder widersprüchliches Ergebnis (eigener accountKey, aber Warnereignis eines anderen Kontos) verändert
      // nichts: keine Warnung, kein Profil, kein Check und KEIN technischer Fehler im aktuellen Kontext. Erst bei eindeutig
      // eigenem Ergebnis werden Warnereignis und Check unabhängig aufbewahrt (B22). Ein eigenständig erfasstes Warnereignis
      // geht weiterhin über retainEvent (Akutpfad, unabhängig von dieser Übernahme).
      const acc = part('accountKey');
      if (!acc.ok) return reject([S.RESULT_INVALID], { warning });
      if (acc.v !== contextKey) return reject([S.ACCOUNT_MISMATCH], { warning });
      const evP = part('warningEvent');
      const evPresent = !evP.ok || (evP.v !== undefined && evP.v !== null);
      /** Konto des Warnereignisses, nur wenn lesbar und als Ereignis erkennbar (sonst unlesbar = technischer Fehler). */
      const evAcc = evP.ok && plain(evP.v) && evP.v.kind === WARNING_EVENT_KIND ? evP.v.accountKey : undefined;
      if (evPresent && evP.ok && plain(evP.v) && typeof evAcc === 'string' && evAcc !== contextKey) return reject([S.ACCOUNT_MISMATCH], { warning });
      let evBroken = false;
      if (evPresent) {
        if (evP.ok) { warning = retainEvent(evP.v); if (!(warning && warning.ok)) { st.sessionTechnicalError = true; evBroken = true; } }
        else { st.sessionTechnicalError = true; evBroken = true; }
      }
      {
        const chkP = part('check');
        /** @type {unknown} */
        let src = chkP.ok ? chkP.v : undefined;
        if (!chkP.ok) {
          // Unlesbarer Check: technischer Fehler; die einzeln lesbaren Warnfelder werden trotzdem der Core-Aufbewahrung
          // übergeben (nur Lesen, keine eigene Einstufung). Unlesbare Felder gelten nie als „nein“.
          st.sessionTechnicalError = true;
          /** @type {Record<string, unknown>} */
          const partial = {};
          for (const f of ['checkId', 'capturedAt', ...core.CHECK_WARNING_FIELDS]) { try { const v = /** @type {any} */ (result).check[f]; if (typeof v === 'string') partial[f] = v; } catch { /* unlesbar */ } }
          src = partial;
        }
        if (src !== undefined && src !== null) {
          try {
            const fromCheck = core.retainWarnings(known, [{ check: src, source: 'confirmed_check' }], nowMs(), CLAR);
            if (fromCheck && Array.isArray(fromCheck.list)) unite(fromCheck.list);
          } catch { st.sessionTechnicalError = true; }
        }
      }
      // B24 (Fall 7): Ein eigenes Ergebnis mit unlesbarem Warnereignis wird nicht als Check übernommen; die lesbaren
      // Warnungen (Ereignis bzw. Check) sind oben bereits aufbewahrt, der technische Fehler ist gesetzt.
      if (evBroken) return reject([S.RESULT_INVALID], { warning });
      let r;
      try { r = /** @type {any} */ (clone(result)); } catch { r = null; }
      const g = commitGate(r, 'check');
      if (g.length) return reject(g, { warning });
      if (r.confirmationKind !== 'local_unverified_check' || !plain(r.check) || r.check.confirmed !== true || core.validateSafetyCheck(r.check).ok !== true) return reject([S.RESULT_INVALID], { warning });
      const reg = /** @type {any} */ (drafts.get(r.draftId));
      if (r.check.boundAction !== reg.action) return reject([S.RESULT_INVALID], { warning });
      reg.state = 'processing'; // synchron vor dem ersten await (B21)
      let t;
      try {
        t = await transact((next) => {
          const lc = lifecycleInLock(reg);
          if (lc.length) return { errors: lc };
          if (next.processed.checks.includes(r.check.checkId) || next.processed.drafts.includes(r.draftId)) {
            const stored = next.checks[r.check.boundAction];
            if (reg.unverified && plain(stored) && stored.checkId === r.check.checkId) return { errors: [], recovered: true };
            return { errors: [S.ALREADY_PROCESSED] };
          }
          const cur = next.profile;
          if (!cur) return { errors: [S.PROFILE_MISSING] };
          if (r.check.profileId !== cur.id || r.check.safetyRevision !== cur.revision || r.profileSnapshot !== canonicalJson(cur)) return { errors: [S.PROFILE_CONFLICT] };
          const stored = next.checks[r.check.boundAction];
          if ((plain(stored) ? stored.checkId : null) !== reg.baseCheckId) return { errors: [S.CHECK_CONFLICT] };
          next.checks[r.check.boundAction] = minimalCheck(r.check);
          next.processed.checks = remember(next.processed.checks, r.check.checkId);
          next.processed.drafts = remember(next.processed.drafts, r.draftId);
          return { errors: [] };
        });
      } finally { if (reg.state === 'processing') settle(reg, false, t ? t.error : null); }
      if (t.opErrors.length) { settle(reg, !transientOnly(t.opErrors), t.error); return reject(t.opErrors, { warning, warningsSaved: t.saved }); }
      if (t.opResult && t.opResult.recovered) { settle(reg, true); return deepFreeze({ ok: true, errors: [], adopted: true, recovered: true, authoritative: false, saved: true, localRevision: base ? base.rev : null, warning }); }
      if (!t.saved) { settle(reg, false, t.error); return reject([S.SAVE_FAILED], { saveError: t.error, warning }); }
      settle(reg, true);
      return deepFreeze({ ok: true, errors: [], adopted: true, authoritative: false, saved: true, localRevision: base ? base.rev : null, warning });
    } catch { return reject([S.INTERNAL_ERROR], { warning }); }
  }

  /**
   * Bekannte Warnungen speichern (Vereinigung mit dem frisch gelesenen Stand unter der Sperre). Schreibt nie einen
   * veralteten vollständigen Stand – auch nicht nach close(). Asynchron. Wirft nie.
   */
  async function flush() {
    try {
      ensureLoaded();
      if (base && !unsaved()) return deepFreeze({ saved: false, error: null, nothingToDo: true });
      const t = await transact(null);
      return deepFreeze({ saved: t.saved, error: t.error, ...(t.unchanged ? { nothingToDo: true } : {}) });
    } catch { return deepFreeze({ saved: false, error: S.INTERNAL_ERROR }); }
  }

  function status() {
    const dirty = (() => { try { return unsaved(); } catch { return true; } })();
    // Ein fehlgeschlagenes Speichern bekannter Warnungen ist ebenfalls ein technischer Zusatzhinweis (B14/B19).
    const technicalError = st.readError || st.sessionTechnicalError || !coordinator || (dirty && st.lastSaveError !== null) || known.some((x) => !plain(x) || x.unreadable === true || !Array.isArray(x.reasonCodes));
    // P0.1c.3a (B23): eindeutige Ableitungen für die Integration.
    //  canCommit = Profil-/Check-Übernahmen technisch möglich (Koordination, sicher gelesener Stand, nicht schreibgeschützt, offen)
    //  healthy   = kein technischer Fehler, nichts ungespeichert, Stand sicher gelesen, Koordination vorhanden, offen
    const canCommit = !!coordinator && !!base && !st.readOnly && !st.readError && !st.closed;
    const healthy = !technicalError && !dirty && !st.closed && (st.load === S.LOADED || st.load === S.EMPTY) && !!coordinator;
    return deepFreeze({ contextKey, generation, storageKey: key, load: st.load, readOnly: st.readOnly,
      technicalError, healthy, canCommit,
      readError: st.readError, lastReadError: st.lastReadError, readFailures: st.readFailures,
      persisted: !!base && base.rev >= 1 && !dirty, dirty, lastSaveError: st.lastSaveError, persistPending: st.pending > 0, closed: st.closed,
      localRevision: base ? base.rev : null, externalChange: st.externalChange, coordination: coordinator ? String(coordinator.kind || 'injected') : 'unavailable',
      // P0.1c.3b.3 (B40): Belegung des Entwurfsregisters (nur Zahlen)
      draftRegistry: { size: drafts.size, max: DRAFT_REGISTRY_MAX, retired: retired.count, open: countOpen() } });
  }

  /**
   * Flüchtige Warnangaben für den kombinierten Safety-Kontext. NIE in S.state speichern oder an Supabase senden.
   * Enthält alle bekannten Warnungen dieser Instanz, gespeichert oder nicht. sourceReadError = true, wenn der Stand
   * nicht sicher gelesen werden konnte oder ein technischer Fehler bekannt ist (nie „gesund“). Wirft nie.
   */
  function warningContext() {
    try { ensureLoaded(); } catch { st.sessionTechnicalError = true; }
    /** @type {any[]} */
    let list;
    try { list = clone(known); } catch { list = [placeholder()]; }
    if (st.readError) list = [...list, placeholder()];
    const s = status();
    const broken = known.some((x) => !plain(x) || x.unreadable === true || !Array.isArray(x.reasonCodes));
    // P0.1c.3a (B23): sourceReadError bleibt „Quelle nicht sicher lesbar“; technicalError umfasst zusätzlich fehlende
    // Koordination und Speicherfehler bei ungespeicherten Warnungen. Die Integration übergibt technicalError an den Core.
    return deepFreeze({ contextKey, retainedWarnings: list, sourceReadError: st.readError || st.sessionTechnicalError || broken, unsavedWarnings: s.dirty, saveError: s.dirty ? st.lastSaveError : null,
      technicalError: s.technicalError, coordinationUnavailable: !coordinator, canCommit: s.canCommit, healthy: s.healthy });
  }

  /**
   * P0.1c.3b.2 (B31): Ist die Warnung dieses Ereignisses im GESPEICHERTEN Stand (frisch gelesen, ohne Zustandsänderung)
   * enthalten? Nachweis über die Core-Aufbewahrung: Würde das Ereignis den gespeicherten Stand nicht verändern, ist es
   * dort bereits vertreten. Eine gespeicherte ANDERE Meldung genügt nicht. Unlesbarer/fremder Stand, fremdes oder
   * ungültiges Ereignis → false (nie „gespeichert“). Wirft nie. @param {unknown} event
   */
  function covers(event) {
    try {
      const r = readStored();
      if (r.state !== S.LOADED) return false;
      const fromChecks = Object.values(r.body.checks).map((c) => ({ check: c, source: 'confirmed_check' }));
      let list = r.body.warnings;
      if (fromChecks.length) { const f = core.retainWarnings(list, fromChecks, nowMs(), CLAR); if (f && Array.isArray(f.list)) list = mergeRetainedLists(core, list, f.list, nowMs()).list; }
      const t = retainEventInto(core, list, event, contextKey, nowMs());
      return t.ok === true && t.changed === false && t.technicalError !== true;
    } catch { return false; }
  }

  /** Lesende Momentaufnahme (Kopie) des gesicherten Stands plus aller bekannten Warnungen. */
  function snapshot() {
    ensureLoaded();
    return deepFreeze({ profile: base ? clone(base.body.profile) : null, checks: base ? clone(base.body.checks) : {}, warnings: clone(known), status: status() });
  }

  /**
   * P0.1c.3a.1 (B25): Bekannte Warnungen einer früheren Instanz DESSELBEN Kontexts flüchtig übernehmen (nur vereinigen,
   * nie ersetzen). Nur innerhalb derselben laufenden App-Instanz (Kontextwechsel A → B → A). Fremde Kontexte werden
   * abgelehnt. Schreibt nicht; gespeichert wird über flush(). Wirft nie. @param {unknown} prev
   */
  function carryOver(prev) {
    try {
      ensureLoaded();
      const p = /** @type {any} */ (prev);
      if (!p || typeof p.snapshot !== 'function' || typeof p.status !== 'function') return deepFreeze({ ok: false, errors: [S.INTERNAL_ERROR], carried: 0 });
      if (p.status().contextKey !== contextKey) return deepFreeze({ ok: false, errors: [S.ACCOUNT_MISMATCH], carried: 0 });
      const list = p.snapshot().warnings;
      const before = known.length;
      const m = unite(Array.isArray(list) ? list : []);
      return deepFreeze({ ok: true, errors: [], carried: Array.isArray(list) ? list.length : 0, changed: !!m.changed || known.length !== before });
    } catch { st.sessionTechnicalError = true; return deepFreeze({ ok: false, errors: [S.INTERNAL_ERROR], carried: 0 }); }
  }

  /** Kontextwechsel: keine Übernahmen/Registrierungen mehr; Warnereignisse bleiben aufbewahr- und speicherbar. Löscht nichts. */
  function close() { st.closed = true; for (const v of drafts.values()) { v.state = 'consumed'; v.unverified = false; } return status(); }

  /** @type {any} */
  const api = Object.freeze({ load, retainEvent, registerDraft, abandonDraft, commitProfile, commitCheck, flush, status, warningContext, snapshot, close, carryOver, covers,
    contextKey, generation, storageKey: key, lockName, eventKind: WARNING_EVENT_KIND });
  return api;
}

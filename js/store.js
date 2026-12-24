// Datenhaltung: alles liegt lokal auf dem Gerät (localStorage) und ist so aufgebaut,
// dass es später mit einem Konto synchronisiert werden kann (IDs + Zeitstempel).
import { buildTemplate, buildSuppTemplate } from './template.js';
import { gate, released, currentNotice, retainLocalWarnings, mergeRetainedWarnings, setSafetyContext, legacyWarningsReadable, feedbackKind } from './safety-gate.js';
import { mentionsAllergy } from './nutrition-rules.js';
import { sessionLabel } from './engine-today.js';
import { mergeSteps } from './health-import.js';

const LEGACY_KEY = 'jabbynator.v1';
let KEY = LEGACY_KEY;
const listeners = [];
export const onSave = (fn) => listeners.push(fn);

export const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

export const dayKey = (d = new Date()) => {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};
export const daysBetween = (a, b) => {
  const da = new Date(dayKey(a) + 'T12:00:00');
  const db = new Date(dayKey(b) + 'T12:00:00');
  return Math.round((db - da) / 86400000);
};

function empty() {
  return {
    version: 1,
    setupDone: false,
    profile: { name: '' },
    exercises: {},
    days: [],
    sessions: [],
    active: null,
    bodyweight: [],
    measures: [],
    supps: [],
    suppLog: {},
    settings: { defaultRest: 90, remindMorning: '08:00', remindEvening: '21:00' },
    updatedAt: Date.now(),
  };
}

let prepared = false; // P0.1b.3: load() hat Warnungen aufbewahrt oder eine Session neutral behandelt → sofort speichern
export let state = load();
persistPrepared();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return prepare(Object.assign(empty(), JSON.parse(raw)));
  } catch (e) {
    console.error(e);
  }
  return empty();
}

/**
 * P0.1b.3: geladenen/übernommenen Stand absichern – bekannte akute Warnmeldungen lokal aufbewahren (B09) und eine
 * ältere aktive Session neutral behandeln (B07). Beides idempotent, ohne bestätigte Ist-Werte zu ändern.
 */
function prepare(st) {
  try { if (retainLocalWarnings(st)) prepared = true; } catch (e) { console.error(e); }
  try { if (normalizeActiveSession(st)) prepared = true; } catch (e) { console.error(e); }
  return st;
}
/** Nach dem Laden behandelte Daten sofort lokal sichern (still, ohne Zeitstempel), damit Neuladen idempotent ist. */
function persistPrepared() {
  if (!prepared) return;
  prepared = false;
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { console.error(e); }
}

/** Wert verlustfrei sichern: erste Sicherung unter key; jeder spätere, abweichende Wert zusätzlich unter key+'More'
 * (P0.1b.4, B15). Eine vorhandene Sicherung wird nie überschrieben. @param {any} o @param {string} key @param {any} v */
function stash(o, key, v) {
  if (o[key] === undefined) { o[key] = v; return; }
  const sig = (x) => { try { return JSON.stringify(x); } catch { return String(x); } };
  const k = sig(v);
  if (sig(o[key]) === k) return;
  const more = Array.isArray(o[key + 'More']) ? o[key + 'More'] : (o[key + 'More'] === undefined ? [] : [o[key + 'More']]);
  if (more.some((x) => sig(x) === k)) return;
  o[key + 'More'] = [...more, v];
}
/** @param {any} v */
function plain(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
/** P0.2 (P2-05): ursprüngliche Positionen früher abgesonderter Elemente (Altdaten ohne origIndex: index galt damals). @param {unknown} q */
function removedPositions(q) {
  const list = Array.isArray(q) ? q : [];
  return list.map((x) => (plain(x) ? (Number.isInteger(x.origIndex) ? x.origIndex : Number.isInteger(x.index) ? x.index : null) : null)).filter((n) => n !== null).sort((a, b) => a - b);
}
/** Aktuelle Position → ursprüngliche Position (die j-te nicht abgesonderte Ausgangsposition). @param {number} j @param {number[]} removed */
function origPos(j, removed) {
  let pos = j;
  for (const r of removed) { if (r <= pos) pos++; else break; }
  return pos;
}
/** @param {any} v */
function num(v) { return v === null || v === undefined || isNum(v); }
/** Tatsächlich vorhandene Zahl (0 ist gültig; keine neuen Grenzwerte, nur die bisherige Untergrenze 0). @param {any} v */
function isNum(v) { return typeof v === 'number' && Number.isFinite(v) && v >= 0; }
/** Bekannte Übungstypen (wie TYPES in app.js). Funktionsdeklaration statt const: wird schon beim ersten load() vor der
 * Initialisierung späterer Konstanten gebraucht (vgl. TDZ-Befund P0.1b.4). @param {any} t */
function knownExerciseType(t) { return t === 'weight' || t === 'reps' || t === 'cardio'; }
/** P0.1b.5 (B19): Ein BESTÄTIGTER Satz braucht die für den Übungstyp nötigen Ist-Werte (Gewicht nur bei 'weight',
 * Wiederholungen immer). Offene Sätze dürfen unvollständig sein. @param {any} x @param {string} type */
function doneSetComplete(x, type) { return isNum(x.r) && (type !== 'weight' || isNum(x.w)); }
/** Feldbezogene Herkunft (P0.1b.4, B14): true nur, wenn das Feld ausdrücklich als manuelle Eingabe markiert ist. */
/** @param {any} x @param {string} f */
function manualField(x, f) { try { return plain(x.manual) && x.manual[f] === true; } catch { return false; } }

/**
 * P0.1b.3 (B07) / P0.1b.4 (B14, B15): Ältere, manipulierte oder beschädigte aktive Session konservativ und idempotent
 * neutral behandeln, solange keine Freigabe besteht (im Browser immer). Grundsätze:
 *  * Bestätigte Ist-Werte (set.done, cardio.done) bleiben unverändert (byte-identisch).
 *  * Feldbezogene Herkunft: Nur Felder mit manual.<feld> === true (Gewicht w, Wiederholungen r, Cardio min/hr) gelten
 *    als manuelle Eingabe. Ein pauschales userSet (P0.1b.3) ist uneindeutig und schützt KEIN Feld.
 *  * Nicht bestätigte Vorgaben und uneindeutige Altwerte werden nie gelöscht, sondern nach legacyPrefill/legacyTargets/
 *    legacyCardio/legacyLight/legacyMode gesichert (spätere abweichende Werte zusätzlich in …More) und nie wieder als
 *    Empfehlung angezeigt oder als erledigt gewertet.
 *  * Beschädigte Teile (Eintrag kein Objekt, unbekannte Übung, Sätze kein Array, Satz kein Objekt oder mit ungültigen
 *    Zahlen, ungültige Cardio-Struktur) werden verlustfrei nach quarantinedEntries/quarantinedSets/quarantinedCardio/
 *    legacySets verschoben und nie als absolviertes Training gezählt.
 *  * mode/neutral aus den Daten zählen nicht. Supersätze, Pausenstatus, Notizen und Reihenfolge bleiben erhalten.
 * Rückgabe: true, wenn etwas geändert wurde (zweiter Lauf ändert nichts).
 * @param {any} st
 */
export function normalizeActiveSession(st) {
  const s = st && st.active;
  if (!s || typeof s !== 'object') return false;
  // P0.2 (P2-07): alles oder nichts. Vorher wird ein Abbild gesichert; scheitert die Behandlung mittendrin, wird die
  // Session (dasselbe Objekt, Identität bleibt für expected-Prüfungen erhalten) auf das Abbild zurückgesetzt. Lässt sich
  // kein Abbild anlegen (unlesbar), wird nichts verändert (Fehler, wie bisher konservativ behandelt).
  /** @type {any} */
  let snap;
  // N2 (R-03): Safari < 15.4 kennt structuredClone nicht → JSON-Abbild (Zustand ist ohnehin JSON-gespeichert).
  try { snap = typeof structuredClone === 'function' ? structuredClone(s) : JSON.parse(JSON.stringify(s)); } catch (e) { throw Object.assign(new Error('SESSION_UNREADABLE'), { cause: e }); }
  try { return normalizeActiveSessionInPlace(st); } catch (e) {
    try { for (const k of Object.keys(s)) delete s[k]; Object.assign(s, snap); } catch (e2) { console.error(e2); }
    throw e;
  }
}
/** @param {any} st */
function normalizeActiveSessionInPlace(st) {
  const s = st.active;
  if (released(gate(st, 'store.prefill'))) return false;
  let changed = false;
  if (s.mode !== 'neutral') { if (s.mode !== undefined) stash(s, 'legacyMode', s.mode); s.mode = 'neutral'; changed = true; }
  if (s.light !== undefined) { stash(s, 'legacyLight', s.light); delete s.light; changed = true; }
  if (!Array.isArray(s.entries)) { if (s.entries !== undefined) stash(s, 'legacyEntries', s.entries); s.entries = []; changed = true; }
  const exs = plain(st.exercises) ? st.exercises : {};
  const quarantine = (o, key, item) => { o[key] = [...(Array.isArray(o[key]) ? o[key] : o[key] === undefined ? [] : [o[key]]), item]; changed = true; };
  // P0.2 (P2-05): ursprüngliche Position bleibt nachvollziehbar, ohne Ist-Werte zu verändern: origIndex wird aus der
  // aktuellen Position und den in früheren Läufen abgesonderten Positionen berechnet (origPos).
  const removedEntries = removedPositions(s.quarantinedEntries);
  for (let i = s.entries.length - 1; i >= 0; i--) {
    const e = s.entries[i];
    const exo = plain(e) && typeof e.exId === 'string' && Object.prototype.hasOwnProperty.call(exs, e.exId) && plain(exs[e.exId]) ? exs[e.exId] : null;
    // P0.1b.5 (B19): Übungsdefinition ohne oder mit unbekanntem Typ → Eintrag nicht bewertbar, verlustfrei absondern
    // (kein erfundener Typ).
    const reason = !plain(e) ? 'ENTRY_INVALID' : !exo ? 'EXERCISE_UNKNOWN' : !knownExerciseType(exo.type) ? 'EXERCISE_TYPE_INVALID' : null;
    if (reason) { quarantine(s, 'quarantinedEntries', { index: i, origIndex: origPos(i, removedEntries), reason, value: e }); s.entries.splice(i, 1); }
  }
  for (const e of s.entries) {
    const exo = exs[e.exId];
    if (e.neutral !== true) { e.neutral = true; changed = true; }
    if (!Array.isArray(e.targets) || e.targets.length) {
      if (e.targets !== undefined) stash(e, 'legacyTargets', e.targets);
      e.targets = []; changed = true;
    }
    if (!Array.isArray(e.sets)) { if (e.sets !== undefined) stash(e, 'legacySets', e.sets); e.sets = []; changed = true; }
    const removedSets = removedPositions(e.quarantinedSets);
    for (let j = e.sets.length - 1; j >= 0; j--) {
      const x = e.sets[j];
      const oi = origPos(j, removedSets);
      if (!plain(x) || !num(x.w) || !num(x.r) || (x.done !== undefined && typeof x.done !== 'boolean')) {
        quarantine(e, 'quarantinedSets', { index: j, origIndex: oi, entryId: e.id ?? null, reason: 'SET_INVALID', value: x }); e.sets.splice(j, 1);
      } else if (x.done === true && !doneSetComplete(x, exo.type)) {
        // P0.1b.5 (B19): bestätigt, aber ohne nötige Ist-Werte → nie als absolviert zählen, vollständig sichern.
        quarantine(e, 'quarantinedSets', { index: j, origIndex: oi, entryId: e.id ?? null, reason: 'SET_DONE_INCOMPLETE', value: x }); e.sets.splice(j, 1);
      }
    }
    for (const x of e.sets) {
      if (x.done === true) continue;
      const removed = { w: null, r: null, up: false };
      let any = false;
      if (x.w != null && !manualField(x, 'w')) { removed.w = x.w; x.w = null; any = true; }
      if (x.r != null && !manualField(x, 'r')) { removed.r = x.r; x.r = null; any = true; }
      if (x.up) { removed.up = true; x.up = false; any = true; }
      if (any) { stash(x, 'legacyPrefill', removed); changed = true; }
    }
    const isCardio = exo.type === 'cardio';
    if (e.cardio !== undefined && !isCardio) {
      // P0.1b.5 (B19): Cardio-Daten an einer Nicht-Cardio-Übung zählen nie als Training (vorher: e.cardio.done reichte).
      quarantine(e, 'quarantinedCardio', e.cardio); delete e.cardio;
    } else if (isCardio) {
      const c = e.cardio;
      // P0.1b.5 (B19): bestätigtes Cardio braucht Minuten (Puls bleibt optional).
      const valid = plain(c) && num(c.min) && num(c.hr) && (c.done === undefined || typeof c.done === 'boolean') && (c.done !== true || isNum(c.min));
      if (!valid) {
        if (c !== undefined) quarantine(e, 'quarantinedCardio', c);
        if (isCardio) e.cardio = { min: null, device: 'Laufband', hr: null, done: false }; else delete e.cardio;
        changed = true;
      } else if (c.done !== true) {
        const removed = { min: null, hr: null };
        let any = false;
        if (c.min != null && !manualField(c, 'min')) { removed.min = c.min; c.min = null; any = true; }
        if (c.hr != null && !manualField(c, 'hr')) { removed.hr = c.hr; c.hr = null; any = true; }
        if (any) { stash(e, 'legacyCardio', removed); changed = true; }
      }
    }
  }
  return changed;
}

export function save({ silent = false } = {}) {
  if (!silent) state.updatedAt = Date.now();
  // P0.1b.3 (B09): bekannte akute Warnmeldungen vor jedem Speichern lokal aufbewahren (nie herabstufen).
  retainLocalWarnings(state);
  localStorage.setItem(KEY, JSON.stringify(state));
  if (!silent) listeners.forEach((fn) => fn());
}

/** P0.1c.3a.1 (B26): Zähler der Kontextwechsel in dieser App-Instanz. */
let contextEpoch = 0;
/**
 * Bindung für kontogebundene Aufträge (z. B. Löschdialog): beim Öffnen merken, beim Ausführen mit contextIsCurrent
 * prüfen. Enthält nur die Konto-ID (bzw. null = Gast), den App-Schlüssel und den Wechselzähler. @returns {{userId: string|null, key: string, epoch: number}}
 */
export function contextToken() {
  const userId = KEY === LEGACY_KEY ? null : KEY.slice(LEGACY_KEY.length + 1);
  return Object.freeze({ userId, key: KEY, epoch: contextEpoch });
}
/** Gehört die Bindung noch zum aktuellen Kontext (kein Wechsel seither)? @param {unknown} t */
export function contextIsCurrent(t) {
  const x = /** @type {any} */ (t);
  return !!x && x.key === KEY && x.epoch === contextEpoch;
}

/** Auf die Daten eines Kontos umschalten. Daten von vor dem Login werden übernommen. */
export function useAccount(userId) {
  // P0.1b.4 (B13): Noch nicht gespeicherte Warnungen des bisherigen Kontos in DESSEN Speicher sichern (keine Vermischung
  // zwischen Konten: der neue Stand wird ausschließlich aus dem Speicher des neuen Kontos geladen).
  try { if (state && retainLocalWarnings(state)) localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { console.error(e); }
  KEY = userId ? `${LEGACY_KEY}.${userId}` : LEGACY_KEY;
  contextEpoch += 1; // P0.1c.3a.1 (B26): jeder Kontextwechsel entwertet offene, kontogebundene Aufträge
  if (userId && !localStorage.getItem(KEY) && localStorage.getItem(LEGACY_KEY)) {
    localStorage.setItem(KEY, localStorage.getItem(LEGACY_KEY));
    localStorage.removeItem(LEGACY_KEY);
  }
  state = load();
  persistPrepared();
  // P0.1c.3a: Safety-Store-Kontext folgt dem App-Kontext (nur bei eingeschalteter Integration wirksam). Keine Übernahme
  // von Safety-Store-Daten zwischen Gast und Konto.
  setSafetyContext(userId ? { kind: 'user', userId } : { kind: 'guest' });
}

/**
 * P0.1c.3b.1 (B27): Sicherheitsrelevante Altfelder, die ein lokales Zurücksetzen erhalten muss (genaue Liste, SPEC_V7 §7.2).
 * Nur diese Teilfelder, unverändert (keine neue Bestätigung, keine neue Zeitmarke, keine Aufwertung, keine Migration):
 *   aiPlanAnswers.{sex, age, phase, pains} · nutrition.profile.{age, at, safety} · mealPlanAnswers.{foodAllergy,
 *   foodAllergyAt, sleeve} und .extra nur, wenn der Text eine Allergie erwähnt · healthHistory (ganz) · safetyCheck (ganz) ·
 *   exercises[id] (ganzer Eintrag) nur bei 👎-Bewertung der Art Schmerz, „Darf ich nicht“ oder ungeklärt ·
 *   mealPlan.sleeve → als bestehender Protokolleintrag in healthHistory (wie health-consistency.rememberHistory).
 * safetyWarnings und die akuten Angaben von active.safetyCheck laufen weiter über die Warnungsaufbewahrung.
 * Ist ein vorhandenes Feld davon nicht sicher lesbar (falscher Typ, Zugriff wirft), ist das Ergebnis ok: false (nichts
 * löschen). Wirft nie. @param {any} src
 */
export function safetyRelevantFields(src) {
  try {
    const isObj = (/** @type {unknown} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
    const copy = (/** @type {unknown} */ v) => JSON.parse(JSON.stringify(v));
    /** @type {Record<string, any>} */
    const out = {};
    const pick = (/** @type {any} */ o, /** @type {string[]} */ keys) => { const r = /** @type {Record<string, any>} */ ({}); for (const k of keys) if (Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined) r[k] = copy(o[k]); return r; };
    const has = (/** @type {string} */ k) => Object.prototype.hasOwnProperty.call(src, k) && src[k] !== undefined && src[k] !== null;
    if (has('aiPlanAnswers')) {
      if (!isObj(src.aiPlanAnswers)) return { ok: false };
      const a = pick(src.aiPlanAnswers, ['sex', 'age', 'phase', 'pains']);
      if (Object.keys(a).length) out.aiPlanAnswers = a;
    }
    if (has('nutrition')) {
      if (!isObj(src.nutrition)) return { ok: false };
      const pr = src.nutrition.profile;
      if (pr !== undefined && pr !== null) {
        if (!isObj(pr) || (pr.safety !== undefined && pr.safety !== null && !isObj(pr.safety))) return { ok: false };
        const p = pick(pr, ['age', 'at', 'safety']);
        if (Object.keys(p).length) out.nutrition = { profile: p, targets: null, log: [], favorites: [] };
      }
    }
    if (has('mealPlanAnswers')) {
      if (!isObj(src.mealPlanAnswers)) return { ok: false };
      const m = pick(src.mealPlanAnswers, ['foodAllergy', 'foodAllergyAt', 'sleeve']);
      if (mentionsAllergy(src.mealPlanAnswers.extra)) m.extra = src.mealPlanAnswers.extra;
      if (Object.keys(m).length) out.mealPlanAnswers = m;
    }
    let history = null;
    if (has('healthHistory')) { if (!Array.isArray(src.healthHistory)) return { ok: false }; history = copy(src.healthHistory); }
    if (has('mealPlan')) {
      if (!isObj(src.mealPlan)) return { ok: false };
      if (src.mealPlan.sleeve) {
        const list = history || [];
        if (!list.some((/** @type {any} */ x) => x && x.topic === 'bariatric' && x.source === 'mealPlan.sleeve')) {
          const at = typeof src.mealPlan.createdAt === 'number' && Number.isFinite(src.mealPlan.createdAt) ? src.mealPlan.createdAt : null;
          history = [...list, { topic: 'bariatric', source: 'mealPlan.sleeve', at, seenAt: null }]; // B27: keine neue Zeitmarke
        }
      }
    }
    if (history) out.healthHistory = history;
    if (has('safetyCheck')) out.safetyCheck = copy(src.safetyCheck);
    if (has('exercises')) {
      if (!isObj(src.exercises)) return { ok: false };
      /** @type {Record<string, any>} */
      const ex = {};
      for (const [id, e] of Object.entries(src.exercises)) {
        if (!e || typeof e !== 'object') continue;
        if (e.feedback !== undefined && e.feedback !== null && !isObj(e.feedback)) return { ok: false };
        const k = feedbackKind(e.feedback);
        if (k === 'pain' || k === 'forbidden' || k === 'unclassified') ex[id] = copy(e);
      }
      if (Object.keys(ex).length) out.exercises = ex;
    }
    return { ok: true, fields: out };
  } catch { return { ok: false }; }
}

/**
 * P0.1c.3a (C-17/C-22): App-Daten GENAU EINES Benutzerkontexts auf diesem Gerät zurücksetzen (Gast: userId null).
 *  * Betrifft nur den eindeutig bestimmten App-Schlüssel dieses Kontexts (removeItem/setItem), nie localStorage.clear().
 *  * Andere Konten, Gastdaten, der getrennte lokale Safety-Store und die Anmeldung bleiben unverändert.
 *  * Bekannte akute Warnmeldungen der Altfelder (state.safetyWarnings, aktiver/globaler Check) gehen dabei nicht still
 *    verloren: sie bleiben als einzige Daten im zurückgesetzten Stand erhalten (keine Auflösung, keine Migration).
 *  * Ist der vorhandene Stand nicht sicher lesbar, wird nichts gelöscht (er könnte Warnungen enthalten).
 *  * Löscht nichts auf dem Server und behauptet das auch nicht.
 * Rückgabe {ok, error?, keptWarnings}. Wirft nie.
 * @param {string|null} userId
 */
export function resetAppDataFor(userId) {
  try {
    if (userId !== null && !(typeof userId === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(userId))) return { ok: false, error: 'CONTEXT_INVALID', keptWarnings: 0 };
    const key = userId ? `${LEGACY_KEY}.${userId}` : LEGACY_KEY;
    let raw;
    try { raw = localStorage.getItem(key); } catch { return { ok: false, error: 'READ_FAILED', keptWarnings: 0 }; }
    let kept = [];
    /** @type {any} */
    let safetySrc = null;
    if (raw !== null && raw !== undefined) {
      let st;
      try { st = JSON.parse(raw); } catch { return { ok: false, error: 'UNREADABLE', keptWarnings: 0 }; }
      if (!st || typeof st !== 'object' || Array.isArray(st)) return { ok: false, error: 'UNREADABLE', keptWarnings: 0 };
      // P0.1c.3a.1 (B26): auch ein syntaktisch gültiger, aber nicht sicher lesbarer Warnungsbestand wird nie still gelöscht.
      if (!legacyWarningsReadable(st)) return { ok: false, error: 'UNREADABLE', keptWarnings: 0 };
      try { retainLocalWarnings(st); } catch { return { ok: false, error: 'UNREADABLE', keptWarnings: 0 }; }
      kept = st.safetyWarnings === undefined || st.safetyWarnings === null ? [] : Array.isArray(st.safetyWarnings) ? st.safetyWarnings : [st.safetyWarnings];
      safetySrc = st;
      if (!safetyRelevantFields(st).ok) return { ok: false, error: 'UNREADABLE', keptWarnings: 0 };
    }
    // Ist dieser Kontext gerade geladen, zählen auch noch nicht gespeicherte Warnungen des geladenen Stands.
    if (key === KEY && state) {
      if (!legacyWarningsReadable(state)) return { ok: false, error: 'UNREADABLE', keptWarnings: 0 };
      try { retainLocalWarnings(state); kept = mergeRetainedWarnings(kept, state.safetyWarnings); } catch { return { ok: false, error: 'UNREADABLE', keptWarnings: 0 }; }
      safetySrc = state; // der geladene Stand ist der aktuelle (auch noch nicht gespeicherte Änderungen)
    }
    // P0.1c.3b.1 (B27): sicherheitsrelevante Altfelder unverändert erhalten.
    const sf = safetySrc ? safetyRelevantFields(safetySrc) : { ok: true, fields: {} };
    if (!sf.ok) return { ok: false, error: 'UNREADABLE', keptWarnings: 0 };
    const keepFields = sf.fields || {};
    kept = JSON.parse(JSON.stringify(Array.isArray(kept) ? kept : [kept]));
    // P0.1c.3a.1 (B26): Ein Konto behält einen (leeren) eigenen Stand. Fehlte der Schlüssel, würde die bestehende
    // Gast→Konto-Übernahme in useAccount beim nächsten Login die Gastdaten in dieses Konto verschieben (Gast verlöre sie).
    /** @type {string|null} */
    let expect = null;
    if (kept.length || userId || Object.keys(keepFields).length) {
      const fresh = empty(); fresh.updatedAt = 0;
      Object.assign(fresh, keepFields);
      if (kept.length) fresh.safetyWarnings = kept;
      expect = JSON.stringify(fresh);
      localStorage.setItem(key, expect);
    } else localStorage.removeItem(key);
    // Nur nach Zurücklesen als erledigt melden (keine Erfolgsmeldung bei Speicherfehler).
    let back;
    try { back = localStorage.getItem(key); } catch { return { ok: false, error: 'WRITE_UNVERIFIED', keptWarnings: 0 }; }
    if (back !== expect) return { ok: false, error: 'WRITE_UNVERIFIED', keptWarnings: 0 };
    if (key === KEY) state = load();
    return { ok: true, keptWarnings: kept.length, keptSafetyFields: Object.keys(keepFields).sort() };
  } catch { return { ok: false, error: 'WRITE_FAILED', keptWarnings: 0 }; }
}

/** Wasser je Tag: der zuletzt geänderte Tageswert gewinnt (waterAt); ohne Zeitstempel gilt der neuere Gesamtstand. */
function mergeWater(on, nn) {
  const ow = on.water || {}, nw = nn.water || {}, oa = on.waterAt || {}, na = nn.waterAt || {};
  const water = { ...ow, ...nw }, waterAt = { ...oa };
  for (const [d, t] of Object.entries(na)) waterAt[d] = Math.max(t || 0, oa[d] || 0);
  for (const d of Object.keys(water)) {
    if ((oa[d] || 0) > (na[d] || 0) && d in ow) water[d] = ow[d];
  }
  return { water, waterAt };
}

/** Zwei Datenstände zusammenführen (z. B. iPhone + Server). Nichts Erfasstes geht verloren. */
export function merge(a, b) {
  if (!b || !b.setupDone) return a;
  if (!a || !a.setupDone) return Object.assign(empty(), b);
  const [newer, older] = (a.updatedAt || 0) >= (b.updatedAt || 0) ? [a, b] : [b, a];
  const out = Object.assign(empty(), JSON.parse(JSON.stringify(newer)));
  out.exercises = { ...older.exercises, ...newer.exercises };
  const sessions = new Map();
  for (const s of [...older.sessions, ...newer.sessions]) sessions.set(s.id, s);
  out.sessions = [...sessions.values()].sort((x, y) => x.start - y.start);
  const bw = new Map();
  for (const x of [...older.bodyweight, ...newer.bodyweight]) bw.set(x.date, x);
  out.bodyweight = [...bw.values()].sort((x, y) => x.date.localeCompare(y.date));
  const ms = new Map();
  for (const x of [...(older.measures || []), ...(newer.measures || [])]) ms.set(x.date, x);
  out.measures = [...ms.values()].sort((x, y) => x.date.localeCompare(y.date));
  out.badges = [...new Set([...(older.badges || []), ...(newer.badges || [])])];
  // Schritte (Apple-Health-Import): je Tag ein Wert, nichts geht beim Zusammenführen verloren.
  if (older.steps || newer.steps) out.steps = mergeSteps(older.steps, newer.steps);
  out.suppLog = { ...older.suppLog };
  for (const [d, ids] of Object.entries(newer.suppLog || {})) out.suppLog[d] = [...new Set([...(out.suppLog[d] || []), ...ids])];
  if (out.active && sessions.has(out.active.id)) out.active = null;
  if (older.nutrition || newer.nutrition) {
    const on = older.nutrition || { log: [], favorites: [] };
    const nn = newer.nutrition || { log: [], favorites: [] };
    const log = new Map();
    for (const e of [...on.log, ...nn.log]) {
      const prev = log.get(e.id);
      if (!prev || (e.updatedAt || e.ts) >= (prev.updatedAt || prev.ts)) log.set(e.id, e);
    }
    // Profil (mit Sicherheitsangaben) und Tagesziele: ein leerer Stand (null) überschreibt nie einen gespeicherten;
    // sind beide vorhanden, gilt der zuletzt bestätigte (at). Vorher (bis v1.68) gewann der neuere Gesamtstand.
    const pick = (x, y) => (!x ? y : !y ? x : ((y.at || 0) >= (x.at || 0) ? y : x));
    out.nutrition = {
      ...on, ...nn,
      profile: pick(on.profile || null, nn.profile || null),
      targets: pick(on.targets || null, nn.targets || null),
      log: [...log.values()].sort((x, y) => x.ts - y.ts),
      favorites: [...new Set([...(on.favorites || []), ...(nn.favorites || [])])],
      ...mergeWater(on, nn),
    };
  }
  // Fragebogen-Antworten: Felder des älteren Stands bleiben erhalten, wenn der neuere sie nicht hat
  // (z. B. die alte Schlauchmagen-Angabe in mealPlanAnswers). Der neuere Stand gewinnt je Feld.
  for (const k of ['aiPlanAnswers', 'mealPlanAnswers']) {
    if (older[k] || newer[k]) out[k] = { ...(older[k] || {}), ...(newer[k] || {}) };
  }
  // Protokoll früherer Gesundheitshinweise: nur vereinigen, nie kürzen.
  if (older.healthHistory || newer.healthHistory) {
    const hh = new Map();
    for (const x of [...(older.healthHistory || []), ...(newer.healthHistory || [])]) if (x && x.topic) hh.set(`${x.topic}|${x.source}`, hh.get(`${x.topic}|${x.source}`) || x);
    out.healthHistory = [...hh.values()];
  }
  // P0.2 (P2-02): aufbewahrte Warnungen beider Stände vereinigen (nur hinzufügen, nie auflösen).
  try {
    if (older.safetyWarnings !== undefined || newer.safetyWarnings !== undefined) out.safetyWarnings = mergeRetainedWarnings(older.safetyWarnings, newer.safetyWarnings, Date.now());
  } catch (e) { console.error(e); }
  // P0.2 (P2-04): abgesonderte Sessions beider Stände vereinigen; eine laufende Session des älteren Stands, die sonst
  // verloren ginge, wird abgesondert (nie als Training gezählt, je Session-ID nur der jüngste Abzug).
  try {
    const q = [];
    const seen = new Set();
    for (const x of [...extend(older.quarantinedSessions, []), ...extend(newer.quarantinedSessions, [])]) { const k = JSON.stringify(x); if (!seen.has(k)) { seen.add(k); q.push(x); } }
    const oa = older.active;
    if (plain(oa) && (!out.active || out.active.id !== oa.id) && !sessions.has(oa.id) && ((Array.isArray(oa.entries) && oa.entries.length) || hasBackup(oa))) {
      const i = q.findIndex((x) => plain(x) && x.reason === 'MERGE_SUPERSEDED_ACTIVE' && plain(x.session) && x.session.id === oa.id);
      const item = { reason: 'MERGE_SUPERSEDED_ACTIVE', parkedAt: older.updatedAt || 0, session: JSON.parse(JSON.stringify(oa)) };
      if (i >= 0) q[i] = item; else q.push(item);
    }
    if (q.length) out.quarantinedSessions = capQuarantine(q);
  } catch (e) { console.error(e); }
  // P7: Engine-Zustand (Planversion, Expositionen, Check-ins) – höhere Planversion gewinnt, Ereignisse werden vereinigt.
  try {
    if (older.azmEngine !== undefined || newer.azmEngine !== undefined) out.azmEngine = mergeEngineState(older.azmEngine, newer.azmEngine);
  } catch (e) { console.error(e); }
  out.updatedAt = Math.max(a.updatedAt || 0, b.updatedAt || 0);
  return out;
}

/** P7: Engine-Zustand absichern (fehlende/ungültige Teile → leer; `request` bleibt erhalten). @param {any} v */
export function normalizeEngineState(v) {
  const o = plain(v) ? v : {};
  const arr = (/** @type {any} */ x) => (Array.isArray(x) ? x.filter(plain) : []);
  return {
    v: 1, planVersion: Number.isInteger(o.planVersion) && o.planVersion >= 0 ? o.planVersion : 0, plan: plain(o.plan) ? o.plan : null,
    safetyRevision: typeof o.safetyRevision === 'string' ? o.safetyRevision : null,
    appliedDecisionIds: Array.isArray(o.appliedDecisionIds) ? o.appliedDecisionIds.filter((/** @type {any} */ x) => typeof x === 'string').slice(-200) : [],
    exposures: arr(o.exposures), checkins: arr(o.checkins), cardioLogs: arr(o.cardioLogs), history: arr(o.history).slice(-50),
    ...(plain(o.request) ? { request: o.request } : {}),
    // C-174: vom Nutzer bestätigte Zuordnung nicht auflösbarer Ausschlussnamen (Schlüssel = normalisierter Name).
    ...(plain(o.exclusionResolutions) ? { exclusionResolutions: Object.fromEntries(Object.entries(o.exclusionResolutions).filter(([k, x]) => typeof k === 'string' && k.length <= 200 && plain(x)).slice(0, 200)) } : {}),
  };
}
/** Schlüsselreihenfolge-unabhängig (Server-JSONB ordnet Schlüssel um). @param {any} v @returns {string} */
function canonKey(v) {
  if (Array.isArray(v)) return `[${v.map(canonKey).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonKey(v[k])}`).join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}
/** P7: zwei Engine-Zustände zusammenführen. Plan/Version: höhere Planversion (Serverautorität entscheidet beim nächsten Abruf);
 * Ereignisse je ID vereinigt (gleiche ID: höhere Revision, sonst beide Fassungen bleiben für die Konfliktprüfung der Engine). @param {any} a @param {any} b */
export function mergeEngineState(a, b) {
  const x = normalizeEngineState(a); const y = normalizeEngineState(b);
  const [hi, lo] = y.planVersion >= x.planVersion ? [y, x] : [x, y];
  const union = (/** @type {any[]} */ l1, /** @type {any[]} */ l2, /** @type {string} */ idKey) => {
    const seen = new Set(); const out = [];
    for (const e of [...l1, ...l2]) { const k = canonKey(e); if (!seen.has(k)) { seen.add(k); out.push(e); } }
    return out.sort((p, q) => String(p[idKey]).localeCompare(String(q[idKey])));
  };
  // Zuordnungen je Name: die jüngere Bestätigung (at) gewinnt.
  /** @type {Record<string, any>} */
  const res = { ...(lo.exclusionResolutions || {}) };
  for (const [k, x] of Object.entries(hi.exclusionResolutions || {})) if (!res[k] || (Number(x.at) || 0) >= (Number(res[k].at) || 0)) res[k] = x;
  return { ...hi, ...(hi.request ? {} : lo.request ? { request: lo.request } : {}), ...(Object.keys(res).length ? { exclusionResolutions: res } : {}),
    appliedDecisionIds: [...new Set([...lo.appliedDecisionIds, ...hi.appliedDecisionIds])].slice(-200),
    exposures: union(lo.exposures, hi.exposures, 'exposureId'), checkins: union(lo.checkins, hi.checkins, 'checkinId'), cardioLogs: union(lo.cardioLogs, hi.cardioLogs, 'logId'),
    history: union(lo.history, hi.history, 'version').slice(-50) };
}

/** P0.2 (P2-02): Warnungen anderer Geräte (vom Server) lokal hinzufügen. Nur hinzufügen, nie entfernen. @param {any[]} entries */
export function addServerWarnings(entries) {
  if (!Array.isArray(entries) || !entries.length) return false;
  const before = JSON.stringify(state.safetyWarnings ?? null);
  state.safetyWarnings = mergeRetainedWarnings(state.safetyWarnings, entries, Date.now());
  if (JSON.stringify(state.safetyWarnings) === before) return false;
  save({ silent: true });
  return true;
}

export function adopt(next) {
  // P0.1b.3 (B09): Warnmeldungen des bisherigen Stands gehen beim Übernehmen nicht verloren (Cloud-Merge selbst bleibt P0.2).
  // P0.1b.4 (B13): VOR dem Ersetzen auch noch nicht gespeicherte Warnungen (aktiver/globaler Check) erfassen.
  const keep = warningsBeforeReplace();
  state = prepare(Object.assign(empty(), next));
  keepWarnings(keep);
  save({ silent: true });
}

/**
 * P0.2 (P2-12, B4): Backup-Datei oder Serversicherung übernehmen, ohne neuere Sicherheitsangaben zurückzusetzen.
 * Sicherheitsrelevante Felder des aktuellen Stands (safetyRelevantFields) bleiben erhalten; nur wo der importierte Stand
 * nachweislich neuer bestätigt ist (nutrition.profile.at, mealPlanAnswers.foodAllergyAt), gilt er. Gesundheitsprotokoll
 * wird vereinigt, Warnungen bleiben über replaceState erhalten. Ist der aktuelle Stand nicht sicher lesbar, wird nichts
 * übernommen. Wirft nie. @param {any} next @returns {{ok: boolean, error?: string}}
 */
export function replaceStateFromBackup(next) {
  try {
    if (!plain(next)) return { ok: false, error: 'IMPORT_INVALID' };
    const sf = safetyRelevantFields(state);
    if (!sf.ok) return { ok: false, error: 'CURRENT_UNREADABLE' };
    const f = /** @type {Record<string, any>} */ (sf.fields);
    const n = JSON.parse(JSON.stringify(next));
    const obj = (/** @type {any} */ v) => (plain(v) ? v : {});
    if (f.aiPlanAnswers) n.aiPlanAnswers = { ...obj(n.aiPlanAnswers), ...f.aiPlanAnswers };
    if (f.nutrition && f.nutrition.profile) {
      const cur = f.nutrition.profile, imp = obj(obj(n.nutrition).profile);
      const importNewer = Number.isFinite(imp.at) && (!Number.isFinite(cur.at) || imp.at > cur.at);
      if (!importNewer) { n.nutrition = { log: [], favorites: [], ...obj(n.nutrition) }; n.nutrition.profile = { ...imp, ...cur }; }
    }
    if (f.mealPlanAnswers) {
      const cur = f.mealPlanAnswers, imp = obj(n.mealPlanAnswers);
      const importNewer = Number.isFinite(imp.foodAllergyAt) && (!Number.isFinite(cur.foodAllergyAt) || imp.foodAllergyAt > cur.foodAllergyAt);
      n.mealPlanAnswers = importNewer ? { ...cur, ...imp } : { ...imp, ...cur };
    }
    if (f.healthHistory) {
      const hh = new Map();
      for (const x of [...f.healthHistory, ...(Array.isArray(n.healthHistory) ? n.healthHistory : [])]) if (x && x.topic) { const k = `${x.topic}|${x.source}`; if (!hh.has(k)) hh.set(k, x); }
      n.healthHistory = [...hh.values()];
    }
    if (f.safetyCheck !== undefined) n.safetyCheck = f.safetyCheck;
    if (f.exercises) n.exercises = { ...obj(n.exercises), ...f.exercises };
    replaceState(n);
    return { ok: true };
  } catch (e) { console.error(e); return { ok: false, error: 'IMPORT_FAILED' }; }
}

export function replaceState(next) {
  const keep = warningsBeforeReplace();
  state = prepare(Object.assign(empty(), next));
  keepWarnings(keep);
  save();
}

/** Aufbewahrung des bisherigen Stands (desselben Kontos) inkl. noch nicht gespeicherter Checks. Wirft nie. */
function warningsBeforeReplace() {
  try { if (state) retainLocalWarnings(state); } catch (e) { console.error(e); }
  try { return state ? state.safetyWarnings : undefined; } catch { return undefined; }
}

/** Frühere lokal aufbewahrte Warnmeldungen mit dem neuen Stand vereinigen (nur hinzufügen; Begrenzung ohne Codeverlust). */
function keepWarnings(prev) {
  if (prev === undefined || prev === null) return;
  state.safetyWarnings = mergeRetainedWarnings(prev, state.safetyWarnings, Date.now());
}

export function applyTemplate({ plan = true, supps = true } = {}) {
  if (plan) {
    const t = buildTemplate(uid);
    Object.assign(state.exercises, t.exercises);
    // Vorlage ab Montag: Mo Brust/Bizeps, Di Rücken/Trizeps, Mi Beine/Bauch, Do Ruhe, Fr Schultern, Sa Arme/Cardio, So Ruhe
    state.week = t.days.slice(0, 7).map((d) => (d.rest ? null : d.id));
    state.days = t.days.filter((d) => !d.rest);
    state.weekMondayStart = true;
  }
  if (supps) state.supps = buildSuppTemplate(uid, '2026-12-05');
  state.setupDone = true;
  save();
}

export function startBlank() {
  state.days = [{ id: uid(), name: 'Einheit 1', rest: false, items: [] }];
  state.week = [state.days[0].id, null, null, null, null, null, null];
  state.setupDone = true;
  save();
}

// ---------- Übungen & Verlauf ----------

export const ex = (id) => state.exercises[id];

export function addExercise(name, type = 'weight', step = 2.5) {
  const found = Object.values(state.exercises).find((e) => e.name.toLowerCase() === name.trim().toLowerCase());
  if (found) return found;
  const e = { id: uid(), name: name.trim(), type, step, rest: state.settings.defaultRest, note: '' };
  state.exercises[e.id] = e;
  save();
  return e;
}

export const workingSets = (entry) => (entry.sets || []).filter((s) => s.done && !s.warm);

/** Alle abgeschlossenen Einträge einer Übung, neueste zuerst: [{date, entry, session}] */
export function history(exId) {
  const out = [];
  for (let i = state.sessions.length - 1; i >= 0; i--) {
    const s = state.sessions[i];
    for (const e of s.entries) {
      if (e.exId !== exId) continue;
      if (workingSets(e).length || (e.cardio && e.cardio.done)) out.push({ date: s.start, entry: e, session: s });
    }
  }
  return out;
}

const minTarget = (t) => {
  const n = parseInt(String(t), 10);
  return Number.isFinite(n) ? n : null;
};

/** Letztes Training als Vorlage: leichte Trainings (Tagesform, leichte Woche) zählen nicht. */
export function refHistory(exId) {
  const all = history(exId);
  const normal = all.filter((x) => !x.session.light);
  return normal.length ? normal : all;
}

/**
 * Vorschlag für Satz i: Werte vom letzten Mal, bei geschafften Ziel-Wdh. Gewicht + 1 Schritt.
 * P0.1b.2: Automatische Vorgaben und Steigerungen brauchen die Safety-Freigabe (adapt/load_progression,
 * Feature auto_load_progression). Ohne Freigabe: neutrale Erfassung ohne Sollwerte (w/r null, kein „up“); der
 * zuletzt tatsächlich erfasste Wert steht nur als historische Information in „last“.
 */
export function prefill(exId, i, targets) {
  if (!released(gate(state, 'store.prefill'))) return neutralPrefill(exId, i);
  const e = ex(exId);
  const last = refHistory(exId)[0];
  const target = minTarget(targets[i] ?? targets[targets.length - 1]);
  if (!last) return { w: e.type === 'weight' ? null : 0, r: target ?? 10, up: false };
  const ws = workingSets(last.entry);
  const ref = ws[i] || ws[ws.length - 1];
  if (!ref) return { w: null, r: target ?? 10, up: false };
  let w = ref.w;
  let up = false;
  if (e.type === 'weight' && w != null && progressionDue(exId)) {
    w = round(w + e.step);
    up = true;
  }
  return { w, r: ref.r, up };
}

const round = (n) => Math.round(n * 100) / 100;

/** Neutral: keine Vorgabe, nur der zuletzt tatsächlich erfasste Satz als historische Angabe. */
export function neutralPrefill(exId, i = 0) {
  const last = refHistory(exId)[0];
  const ws = last ? workingSets(last.entry) : [];
  const ref = ws[i] || ws[ws.length - 1] || null;
  return { w: null, r: null, up: false, neutral: true, last: ref ? { w: ref.w ?? null, r: ref.r ?? null, date: last.date } : null };
}

/** Wurden beim letzten Mal alle Ziel-Wiederholungen aller Arbeitssätze geschafft? */
export function progressionDue(exId) {
  const last = refHistory(exId)[0];
  if (!last) return false;
  const targets = last.entry.targets || [];
  const ws = workingSets(last.entry);
  if (!targets.length || ws.length < targets.length) return false;
  return targets.every((t, i) => {
    const m = minTarget(t);
    return m != null && ws[i] && ws[i].r >= m;
  });
}

export function bests(exId) {
  let maxW = null, maxVol = null, bestByW = {};
  for (const h of history(exId)) {
    let vol = 0;
    for (const s of workingSets(h.entry)) {
      const w = s.w || 0;
      vol += w * s.r;
      if (!maxW || w > maxW.w) maxW = { w, r: s.r, date: h.date };
      if (!bestByW[w] || s.r > bestByW[w].r) bestByW[w] = { w, r: s.r, date: h.date };
    }
    if (!maxVol || vol > maxVol.vol) maxVol = { vol, date: h.date };
  }
  return { maxW, maxVol, bestByW };
}

// ---------- Wochenplan ----------
export const WEEKDAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
export const weekdayIndex = (d = new Date()) => (new Date(d).getDay() + 6) % 7; // 0 = Montag

/** Wochenplan: 7 Plätze (Mo–So), jeweils die ID einer Einheit oder null für Ruhetag.
 *  Ältere Daten (Reihenfolge mit Ruhetagen) werden einmalig umgewandelt. */
const OLD_TEMPLATE_WEEK = ['Beine & Bauch', null, 'Schultern & Nacken + Bauch', 'Arme, Bauch & Cardio', null, 'Brust & Bizeps', 'Rücken & Trizeps'];

// ---------- Ein Plan (15.12.) ----------
// Sobald ein übernommener Intelligenter Plan (state.azmEngine.plan) existiert, IST er der Plan: Wochenansicht, Kalender, Serie,
// Startseite, Training, Coach und Ernährung lesen ihn über week()/planFor()/planDays(). Der eigene Wochenplan (state.days/week)
// bleibt unverändert gespeichert, gilt aber nur, solange es keinen Intelligenten Plan gibt. Engine-Einheiten erscheinen als
// Einheiten mit der ID „eng:<Wochentag>“ (items leer, engine = Engine-Einheit).
const ENG = 'eng:';
const validWd = (/** @type {any} */ x) => Number.isInteger(x) && x >= 0 && x <= 6;
/** Übernommener Engine-Plan mit Wochentagen oder null. */
export function enginePlan(st = state) {
  const p = st && st.azmEngine && typeof st.azmEngine === 'object' ? st.azmEngine.plan : null;
  if (!p || p.ok !== true || !Array.isArray(p.sessions)) return null;
  return p.sessions.some((s) => s && validWd(s.weekday)) ? p : null;
}
/** 'engine' | 'custom' | null – welche Quelle der eine Plan gerade hat. */
export function planSource(st = state) {
  if (enginePlan(st)) return 'engine';
  return (st.days || []).some((d) => d && !d.rest && Array.isArray(d.items) && d.items.length) ? 'custom' : null;
}
function engineDays() {
  const p = enginePlan();
  if (!p) return null;
  const out = [];
  for (const s of p.sessions) if (s && validWd(s.weekday) && !out.some((d) => d.weekday === s.weekday)) out.push({ id: ENG + s.weekday, name: sessionLabel(s), rest: false, items: [], weekday: s.weekday, engine: s });
  return out.sort((a, b) => a.weekday - b.weekday);
}
/** Alle Trainingseinheiten des einen Plans (Engine-Einheiten oder eigene Einheiten). */
export function planDays() { return engineDays() || (state.days || []).filter((d) => !d.rest); }
/** Wochentage (0 = Montag) mit Training laut dem einen Plan. */
export function planWeekdays() { return week().map((id, i) => (id ? i : -1)).filter((i) => i >= 0); }

export function week() {
  const ed = engineDays();
  if (ed) { const w = [null, null, null, null, null, null, null]; for (const d of ed) w[d.weekday] = d.id; return w; }
  return customWeek();
}
/** Eigener Wochenplan (Plan-Editor), unabhängig vom Intelligenten Plan. */
export function customWeek() {
  if (Array.isArray(state.week) && state.week.length === 7) {
    // Einmalig: unveränderte alte Vorlage (Start Samstag) auf Start Montag umstellen.
    if (!state.weekMondayStart) {
      state.weekMondayStart = true;
      const names = state.week.map((id) => (dayById(id) ? dayById(id).name : null));
      if (names.every((n, i) => n === OLD_TEMPLATE_WEEK[i])) {
        const w = state.week;
        state.week = [w[5], w[6], w[0], null, w[2], w[3], null];
        save();
      } else save({ silent: true });
    }
    return state.week;
  }
  const seq = state.days || [];
  const w = [null, null, null, null, null, null, null];
  const start = seq.length === 7 ? 5 : 0; // die Vorlage beginnt am Samstag
  seq.slice(0, 7).forEach((d, i) => { if (!d.rest) w[(start + i) % 7] = d.id; });
  state.week = w;
  state.days = seq.filter((d) => !d.rest);
  save({ silent: true });
  return w;
}

// Serie: geplante Trainingstage in Folge erledigt. Ein verpasster geplanter Tag setzt auf 0.
// Ruhetage unterbrechen nicht; Extra-Trainings an Ruhetagen zählen mit.
export function streak() {
  if (!state.sessions.length) return 0;
  const w = week();
  const done = new Set(state.sessions.map((s) => dayKey(s.start)));
  const first = dayKey(state.sessions.reduce((m, s) => Math.min(m, s.start), Infinity));
  let count = 0;
  const d = new Date();
  for (let i = 0; i < 3660; i++, d.setDate(d.getDate() - 1)) {
    const k = dayKey(d);
    if (k < first) break;
    if (done.has(k)) { count++; continue; }
    if (planFor(d) && i > 0) break; // heute zählt erst als verpasst, wenn der Tag vorbei ist
  }
  return count;
}

export const dayById = (id) => (typeof id === 'string' && id.startsWith(ENG) ? (engineDays() || []).find((d) => d.id === id) || null : state.days.find((d) => d.id === id) || null);

/** Einheit für ein bestimmtes Datum: Wochenplan, außer das Training wurde für diesen Tag verschoben. */
export function planFor(date = new Date()) {
  const k = dayKey(date);
  const o = state.overrides || {};
  if (Object.prototype.hasOwnProperty.call(o, k)) return dayById(o[k]);
  return dayById(week()[weekdayIndex(date)]);
}

/** Training von einem Tag auf einen anderen verschieben (tauscht, falls dort schon etwas geplant ist). Nur diese Termine, der Plan bleibt. */
export function moveTraining(from, to) {
  const a = planFor(from);
  const b = planFor(to);
  const o = { ...(state.overrides || {}) };
  const old = dayKey(new Date(Date.now() - 30 * 864e5));
  for (const k of Object.keys(o)) if (k < old) delete o[k];
  o[dayKey(from)] = b ? b.id : null;
  o[dayKey(to)] = a ? a.id : null;
  state.overrides = o;
  save();
}

export function resetDay(date) {
  const o = { ...(state.overrides || {}) };
  delete o[dayKey(date)];
  state.overrides = o;
  save();
}

/** Zusätzlich geplante Trainings pro Datum: [{ id, t: 'cardio' | 'box' | 'day', dayId? }] */
export const extrasFor = (date) => ((state.extras || {})[dayKey(date)] || []);
export function addExtra(date, item) {
  const k = dayKey(date);
  const ex = { ...(state.extras || {}) };
  const old = dayKey(new Date(Date.now() - 30 * 864e5));
  for (const key of Object.keys(ex)) if (key < old) delete ex[key];
  ex[k] = [...(ex[k] || []), { id: uid(), ...item }];
  state.extras = ex;
  save();
}
export function removeExtra(date, id) {
  const k = dayKey(date);
  const ex = { ...(state.extras || {}) };
  ex[k] = (ex[k] || []).filter((x) => x.id !== id);
  if (!ex[k].length) delete ex[k];
  state.extras = ex;
  save();
}
export const extraName = (x) => (x.t === 'cardio' ? 'Cardio' : x.t === 'box' ? 'Boxtraining' : (dayById(x.dayId) || { name: 'Training' }).name);

export const isMoved = (date) => Object.prototype.hasOwnProperty.call(state.overrides || {}, dayKey(date));

/** Was steht heute an? -> {restToday, today (Einheit|null), next (nächste Einheit), doneToday} */
export function todayPlan(now = new Date()) {
  const doneToday = state.sessions.filter((s) => dayKey(s.start) === dayKey(now)).pop() || null;
  const wi = weekdayIndex(now);
  const today = planFor(now);
  let next = today;
  let nextWeekday = wi;
  let nextDate = new Date(now);
  if (!next || doneToday) {
    next = null;
    for (let k = 1; k <= 14; k++) {
      const dt = new Date(now); dt.setDate(dt.getDate() + k);
      const d = planFor(dt);
      if (d) { next = d; nextWeekday = weekdayIndex(dt); nextDate = dt; break; }
    }
  }
  return { restToday: !today, today, next, nextWeekday, nextDate, doneToday, moved: isMoved(now) };
}

export function isTrainingDay(date = new Date()) {
  const k = dayKey(date);
  if (state.active && dayKey(state.active.start) === k) return true;
  if (state.sessions.some((s) => dayKey(s.start) === k)) return true;
  if (k !== dayKey()) return false;
  return !todayPlan(date).restToday || !!state.sessions.some((x) => dayKey(x.start) === k);
}

// ---------- Training ----------

/**
 * Training starten. P0.1b.2: Der automatische Start einer geplanten Einheit (mit Vorgaben aus Plan und Verlauf) braucht
 * die Safety-Freigabe session_start. Bei einer aktuellen Stop-, Dringend- oder Notfallmeldung (ab S3) startet nichts
 * (Rückgabe null); bereits Erledigtes kann über startRecording() erfasst werden.
 * P0.1b.3 (§11): Ohne Freigabe startet eine LEERE neutrale Aufzeichnung. Die Übungen der geplanten Einheit werden nicht
 * als aktuelle Anweisung übernommen; planRefDayId verweist nur zum getrennten Ansehen auf den Plan.
 * P0.1b.3 (B12.2): Eine laufende Session wird nie stillschweigend ersetzt – sie wird unverändert zurückgegeben.
 */
export function startSession(dayId) {
  if (state.active) return state.active;
  const day = state.days.find((d) => d.id === dayId);
  const id = uid();
  const g = gate(state, 'store.startSession', { sessionId: `session-${id}` });
  if (g.severity >= 3) return null;
  const auto = released(g);
  const entries = auto ? (day ? day.items : []).map((it) => Object.assign(newEntry(it.exId, it.targets, it.optional), it.ss ? { ss: true } : {})) : [];
  state.active = { id, dayId: day ? day.id : null, dayName: day ? day.name : 'Freies Training', start: Date.now(), entries, supps: {},
    ...(auto ? {} : { mode: 'neutral', blockedKind: g.display.kind, planRefDayId: day ? day.id : null }) };
  save();
  return state.active;
}

/**
 * Geführtes Training (15.12., Entscheidung Hussein: eigene letzte Werte dürfen vorausgefüllt werden). Die Einheit startet mit den
 * Planübungen in Reihenfolge und der geplanten Satzzahl. Gespeichert werden nur leere Sätze; die eigenen Vorwerte zeigt die
 * Oberfläche an und übernimmt sie erst beim Abhaken (= Bestätigung). Keine Laststeigerung ohne Engine-Bestätigung.
 * @param {{exId: string, sets?: number, reps?: string, rir?: string|null, restSec?: number|null, load?: number|null, optional?: boolean, ss?: boolean}} p
 */
export function guidedEntry(p) {
  const e = ex(p.exId);
  const entry = neutralEntry(p.exId, !!p.optional);
  if (p.ss) entry.ss = true;
  if (e && e.type !== 'cardio') {
    const n = Math.max(1, Math.min(10, Number.isInteger(p.sets) ? p.sets : 3));
    entry.sets = Array.from({ length: n }, () => ({ w: null, r: null, up: false, warm: false, done: false }));
  }
  entry.plan = { sets: entry.sets.length, reps: p.reps || null, rir: p.rir || null, restSec: Number.isFinite(p.restSec) ? p.restSec : null, load: Number.isFinite(p.load) ? p.load : null };
  return entry;
}

/** Geführte Einheit starten (Plan-Einheit). Bei Stop-/Dringend-/Notfallmeldung nichts (null). */
export function startGuided(day, entries) {
  if (state.active) return state.active;
  const id = uid();
  const g = gate(state, 'store.startSession', { sessionId: `session-${id}` });
  if (g.severity >= 3) return null;
  state.active = { id, dayId: day ? day.id : null, dayName: day ? day.name : 'Training', start: Date.now(), entries: entries || [], supps: {}, mode: 'neutral', guided: true };
  save();
  return state.active;
}

/** Eigene Vorwerte für Satz i (letzte normale Einheit), nur zur Anzeige/Bestätigung. @returns {{w: number|null, r: number|null}|null} */
export function lastValues(exId, i = 0) {
  const p = neutralPrefill(exId, i);
  return p.last && (p.last.w != null || p.last.r != null) ? { w: p.last.w, r: p.last.r } : null;
}

/** Neutrale Ist-Protokollierung (immer möglich): freie Aufzeichnung ohne Plan, ohne Vorgaben.
 * P0.1b.3 (B12.2): Eine laufende Session wird nie stillschweigend ersetzt. */
export function startRecording(name = 'Aufzeichnung') {
  if (state.active) return state.active;
  state.active = { id: uid(), dayId: null, dayName: name, start: Date.now(), entries: [], supps: {}, mode: 'neutral', blockedKind: 'RECORDING' };
  save();
  return state.active;
}

/** Neutraler Eintrag: Übung ohne Ziele; ein leerer Satz bzw. Cardio ohne Minuten/Puls. Keine Werte aus dem Verlauf. */
export function neutralEntry(exId, optional = false) {
  const e = ex(exId);
  const entry = { id: uid(), exId, targets: [], optional, skipped: false, sets: [], neutral: true };
  if (e && e.type === 'cardio') {
    const last = history(exId)[0];
    entry.cardio = { min: null, device: last && last.entry.cardio ? last.entry.cardio.device : 'Laufband', hr: null, done: false };
  } else entry.sets = [{ w: null, r: null, up: false, warm: false, done: false }];
  return entry;
}

export function newEntry(exId, targets, optional = false) {
  const e = ex(exId);
  // P0.1b.2: Vorgaben (Ziele, Gewichte, Cardio-Minuten vom letzten Mal) nur mit Freigabe, sonst neutraler Eintrag.
  if (!released(gate(state, e && e.type === 'cardio' ? 'app.newEntry.cardio' : 'store.prefill'))) return neutralEntry(exId, optional);
  const entry = { id: uid(), exId, targets: [...(targets || [12, 10, 8, 6])], optional, skipped: false, sets: [] };
  if (e.type === 'cardio') {
    const last = history(exId)[0];
    const lc = last && last.entry.cardio;
    entry.cardio = { min: lc ? lc.min : 25, device: lc ? lc.device : 'Laufband', hr: lc ? lc.hr : null, done: false };
  } else {
    entry.sets = entry.targets.map((_, i) => {
      const p = prefill(exId, i, entry.targets);
      return { w: p.w, r: p.r, up: p.up, warm: false, done: false };
    });
  }
  return entry;
}

// Reine Trainingszeit ohne Pausen.
export function activeMs(s, now = Date.now()) {
  const end = s.pausedAt || s.end || now;
  return Math.max(0, end - s.start - (s.pausedMs || 0));
}
function unpause(s) { s.pausedMs = (s.pausedMs || 0) + (Date.now() - s.pausedAt); delete s.pausedAt; }
/**
 * Pause umschalten. P0.1b.3 (B06/B10): Fortsetzen ist bei einer aktuellen Stop-/Dringend-/Notfallmeldung gesperrt –
 * auch über alte Callbacks oder direkte Aufrufe (Rückgabe false, nichts geändert). Pausieren bleibt immer möglich.
 */
export function togglePause(s) {
  // P0.1b.4 (B16): Ein alter Callback einer beendeten oder gewechselten Session ändert nichts.
  if (!s || s !== state.active) return false;
  if (s.pausedAt) {
    if (currentNotice(state)) return false;
    unpause(s);
  } else s.pausedAt = Date.now();
  save();
  return true;
}

/** Sicherungs- und Quarantänefelder (P0.1b.4, B15): bleiben erhalten, werden aber nie als Training gewertet. */
// P0.1b.5 (B18): einschließlich der …More-Erweiterungen aus stash() und bereits geparkter Einträge.
const BACKUP_BASE = ['legacyMode', 'legacyLight', 'legacyEntries', 'quarantinedEntries', 'legacyTargets', 'legacySets', 'quarantinedSets', 'quarantinedCardio', 'legacyCardio', 'parkedEntries'];
const BACKUP_KEYS = BACKUP_BASE.flatMap((k) => [k, `${k}More`]);
/** Sicherungsfelder eines einzelnen Satzes (P0.1b.4 B14 / P0.1b.5 B18). */
const SET_BACKUP_KEYS = ['legacyPrefill', 'legacyPrefillMore'];
/** @param {any} o @param {string[]} keys */
const hasAny = (o, keys) => keys.some((k) => o[k] !== undefined);
/** @param {any} o */
function hasBackup(o) {
  try {
    if (!plain(o)) return false;
    if (hasAny(o, BACKUP_KEYS)) return true;
    return Array.isArray(o.sets) && o.sets.some((x) => plain(x) && hasAny(x, SET_BACKUP_KEYS));
  } catch { return true; } // P0.1b.5 (B18): unlesbar = möglicherweise gesichert → nie still verwerfen
}
/** @param {any} o @param {string[]} [keys] */
function pickBackups(o, keys = BACKUP_KEYS) { /** @type {any} */ const r = {}; for (const k of keys) if (o[k] !== undefined) r[k] = o[k]; return r; }
/** Nur die gesicherten Teile einer verworfenen Session – mit ursprünglicher Position von Eintrag und Satz (B18), ohne
 * reguläre Ist-Werte (verworfen ist verworfen). @param {any} s */
function backupsOnly(s) {
  const entries = [];
  const re = removedPositions(s.quarantinedEntries);
  const list = Array.isArray(s.entries) ? s.entries : [];
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!hasBackup(e)) continue;
    const sets = [];
    const raw = Array.isArray(e.sets) ? e.sets : [];
    const rs = removedPositions(e.quarantinedSets);
    for (let j = 0; j < raw.length; j++) if (plain(raw[j]) && hasAny(raw[j], SET_BACKUP_KEYS)) sets.push({ index: j, origIndex: origPos(j, rs), warm: raw[j].warm === true, ...pickBackups(raw[j], SET_BACKUP_KEYS) });
    entries.push({ index: i, origIndex: origPos(i, re), id: e.id, exId: e.exId, ...pickBackups(e), ...(sets.length ? { sets } : {}) });
  }
  return { id: s.id, start: s.start, ...pickBackups(s), entries };
}
/** Liste erweitern; ein vorhandener Nicht-Array-Wert (beschädigter Container) bleibt als Eintrag erhalten (B18). @param {any} v @param {any[]} add */
const extend = (v, add) => [...(Array.isArray(v) ? v : v === undefined ? [] : [v]), ...add];
/** Gesicherte Teile einer Session, die nicht im Verlauf landet, getrennt aufbewahren (nie als Training gezählt). */
function parkBackups(s, reason) {
  // P0.2 (P2-06): Bei DISCARDED_UNREADABLE lässt sich nicht trennen, was Sicherung und was verworfener Ist-Wert ist; die
  // ganze Session bleibt erhalten und ist ausdrücklich so gekennzeichnet (nie als Training gezählt, nur Anzeige/Export).
  const item = { reason, parkedAt: Date.now(), session: s, ...(reason === 'DISCARDED_UNREADABLE' ? { containsDiscardedValues: true } : {}) };
  state.quarantinedSessions = capQuarantine(extend(state.quarantinedSessions, [item]));
}
/** P0.2 (P2-08): Obergrenze für abgesonderte Sessions. Älteste werden zu einem Sammeleintrag (Anzahl, Gründe, Zeitraum)
 * zusammengefasst; Warnungen sind hier nie enthalten (die liegen in safetyWarnings mit eigener Begrenzung ohne Codeverlust). */
export const QUARANTINE_MAX = 200;
/** @param {any[]} list */
export function capQuarantine(list) {
  if (!Array.isArray(list) || list.length <= QUARANTINE_MAX) return list;
  const cut = list.length - QUARANTINE_MAX + 1;
  const old = list.slice(0, cut);
  /** @type {any} */
  const prev = old.find((x) => plain(x) && x.reason === 'COLLAPSED') || null;
  const rest = old.filter((x) => x !== prev);
  const times = rest.map((x) => (plain(x) && Number.isFinite(x.parkedAt) ? x.parkedAt : null)).filter((t) => t !== null);
  /** @type {any} */
  const summary = { reason: 'COLLAPSED', parkedAt: Date.now(),
    count: (prev ? Number(prev.count) || 0 : 0) + rest.length,
    reasons: [...new Set([...(prev && Array.isArray(prev.reasons) ? prev.reasons : []), ...rest.map((x) => (plain(x) && typeof x.reason === 'string' ? x.reason : 'UNREADABLE'))])].sort(),
    from: Math.min(...[prev && prev.from, ...times].filter(Number.isFinite)), to: Math.max(...[prev && prev.to, ...times].filter(Number.isFinite)) };
  if (!Number.isFinite(summary.from)) { summary.from = null; summary.to = null; }
  return [summary, ...list.slice(cut)];
}
/** P0.2 (P2-09): Übersicht der abgesonderten Daten (nur Anzeige; nie als Training gezählt, keine Wiederherstellung in
 * den Verlauf ohne Prüfung). Wirft nie. @param {any} st */
export function quarantineSummary(st) {
  try {
    /** @type {any[]} */
    const list = Array.isArray(st && st.quarantinedSessions) ? st.quarantinedSessions : st && st.quarantinedSessions !== undefined ? [st.quarantinedSessions] : [];
    const items = list.map((/** @type {any} */ x) => (plain(x) ? { reason: typeof x.reason === 'string' ? x.reason : 'UNREADABLE', parkedAt: Number.isFinite(x.parkedAt) ? x.parkedAt : null,
      start: plain(x.session) && Number.isFinite(x.session.start) ? x.session.start : null, count: x.reason === 'COLLAPSED' ? Number(x.count) || 0 : 1,
      containsDiscardedValues: x.containsDiscardedValues === true } : { reason: 'UNREADABLE', parkedAt: null, start: null, count: 1, containsDiscardedValues: false }));
    /** @type {any} */
    const a = st && plain(st.active) ? st.active : null;
    const activeParts = a ? ['quarantinedEntries', 'quarantinedEntriesMore'].reduce((/** @type {number} */ n, /** @type {string} */ k) => n + (Array.isArray(a[k]) ? a[k].length : 0), 0)
      + (Array.isArray(a.entries) ? a.entries.reduce((/** @type {number} */ n, /** @type {any} */ e) => n + (plain(e) ? ['quarantinedSets', 'quarantinedCardio'].reduce((/** @type {number} */ m, /** @type {string} */ k) => m + (Array.isArray(e[k]) ? e[k].length : e[k] !== undefined ? 1 : 0), 0) : 0), 0) : 0) : 0;
    return { ok: true, sessions: items.reduce((/** @type {number} */ n, /** @type {any} */ x) => n + x.count, 0), items, activeParts };
  } catch { return { ok: false, sessions: 0, items: [], activeParts: 0 }; }
}
/** P0.2 (P2-09): abgesonderte Daten als Datei-Inhalt (Export, keine Wiederherstellung). @param {any} st */
export function quarantineExport(st) {
  return JSON.stringify({ format: 'azm-quarantine-1', exportedAt: new Date().toISOString(), quarantinedSessions: st && st.quarantinedSessions !== undefined ? st.quarantinedSessions : [],
    activeQuarantine: st && plain(st.active) ? { id: st.active.id, start: st.active.start, ...pickBackups(st.active), entries: (Array.isArray(st.active.entries) ? st.active.entries : []).filter((/** @type {any} */ e) => hasBackup(e) || (plain(e) && (e.quarantinedSets || e.quarantinedCardio))) } : null }, null, 2);
}

/**
 * Session beenden. P0.1b.4 (B15/B16): Mit expected wird nur genau diese Session beendet (veralteter Dialog → null).
 * Vorher wird die Session neutral behandelt, damit beschädigte Teile nie zum Absturz oder zu gezähltem Training führen.
 * Nicht abgeschlossene Einträge mit gesicherten Altwerten gehen nicht verloren (parkedEntries bzw. quarantinedSessions).
 * @param {any} [expected]
 */
export function finishSession(expected) {
  const s = state.active;
  if (!s) return null;
  if (expected !== undefined && expected !== s) return null;
  retainLocalWarnings(state); // B09: Warnmeldung der Session bleibt nach dem Beenden bekannt.
  // P0.1b.5 (B19): Prüfung unmittelbar vor dem Abschluss. Scheitert sie, wird NICHT ungeprüft ausgewertet: Die Session
  // bleibt unverändert aktiv (nichts gezählt, nichts verloren), Rückgabe null.
  try { normalizeActiveSession(state); } catch (e) { console.error(e); return null; }
  // Beenden ist neutral (kein Weitertrainieren): Pausenzeit abschließen, ohne Gate.
  if (s.pausedAt) unpause(s);
  s.end = Date.now();
  const keep = [], parked = [];
  for (const e of s.entries) {
    if (workingSets(e).length || (e.cardio && e.cardio.done) || e.sets.some((x) => x.done)) keep.push(e);
    else if (hasBackup(e)) parked.push(e);
  }
  s.entries = keep;
  if (parked.length) s.parkedEntries = extend(s.parkedEntries, parked);
  if (s.entries.length) state.sessions.push(s);
  else if (parked.length || hasBackup(s)) parkBackups(s, 'FINISHED_WITHOUT_ENTRIES');
  state.active = null;
  save();
  return s;
}

/** Verwerfen. P0.1b.4: mit expected nur genau diese Session; gesicherte/abgesonderte Altdaten bleiben getrennt erhalten.
 * @param {any} [expected] */
export function discardSession(expected) {
  const s = state.active;
  if (expected !== undefined && expected !== s) return false;
  retainLocalWarnings(state); // B09: Verwerfen löscht Einträge, nie eine bekannte Warnmeldung.
  // Nur die gesicherten Altdaten bleiben, nicht die verworfenen Einträge selbst.
  // P0.1b.5 (B18): auch eine noch nicht behandelte Session zuerst sichern (Vorgaben/Altwerte → legacy*), sonst gingen
  // ihre uneindeutigen Altwerte beim direkten Verwerfen verloren.
  if (s && typeof s === 'object') {
    try { normalizeActiveSession(state); } catch (e) { console.error(e); }
    try {
      if (hasBackup(s) || (Array.isArray(s.entries) && s.entries.some(hasBackup))) parkBackups(backupsOnly(s), 'DISCARDED');
    } catch (e) { console.error(e); parkBackups(s, 'DISCARDED_UNREADABLE'); }
  }
  state.active = null;
  save();
  return true;
}

// ---------- Supplemente ----------

export function suppDue(sp, date = new Date()) {
  const training = isTrainingDay(date);
  if (sp.days === 'training') return training;
  if (sp.days === 'rest') return !training;
  if (sp.days === 'alt') return daysBetween(sp.start || dayKey(), date) % 2 === 0;
  return true;
}

export const suppDone = (id, date = new Date()) => (state.suppLog[dayKey(date)] || []).includes(id);

export function toggleSupp(id, date = new Date()) {
  const k = dayKey(date);
  const list = state.suppLog[k] || (state.suppLog[k] = []);
  const i = list.indexOf(id);
  if (i >= 0) list.splice(i, 1);
  else list.push(id);
  save();
}

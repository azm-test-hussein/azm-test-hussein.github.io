// P7 – AZM-Trainingsengine in den BESTEHENDEN Tabs (Training, Fortschritt, Start). Wird nur bei AZM_ENGINE_UI per import()
// geladen. Die deterministische Engine entscheidet; Planänderungen laufen ausschließlich über die Integrationsschicht
// (js/azm-integration.js: gateState → propose → commitPlan) und nur nach Bestätigung im Dialog. Gesperrte Wege zeigen einen
// sichtbaren Grund in einfachem Deutsch. Echte Übungen bleiben Entwurf (kein „verified“); nur im Testbetrieb
// (AZM_TEST_CATALOG) wird der simulierte Katalog verwendet und deutlich gekennzeichnet.
import { h, openSheet, toast } from './ui.js';
import * as S from './store.js';
import * as C from './cloud.js';
import * as SG from './safety-gate.js';
import * as TE from './training-engine/index.js';
import * as EXDB from './exercise-db.js';
import { holds as boxHolds } from './boxing.js';
import * as AI from './aiplan.js';
import { simulatedDb } from './p6-preview/sim-catalog.js';
import { createIntegration, emptyEngineState, explanationForDisplay } from './azm-integration.js';
import { AZM_TEST_CATALOG, PLAN_SERVER_V1, AI_COACH_CLIENT } from './p7-dev-config.js';
import { AZM_COACH_UI } from './n2-dev-config.js';

export const TEST_BANNER = 'Testbetrieb · simulierter Katalog · keine Freigabe';
export const LOCAL_LABEL = 'nur lokal, keine Serverautorität';
const DAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
const DAYS_SHORT = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
/** @type {Record<string, string>} */
const TYPE_LABEL = { full_a: 'Ganzkörper A', full_b: 'Ganzkörper B', full_c: 'Ganzkörper C', upper_a: 'Oberkörper A', upper_b: 'Oberkörper B', lower_a: 'Unterkörper A', lower_b: 'Unterkörper B', push: 'Drücken', pull: 'Ziehen', legs: 'Beine' };
/** @type {Record<string, string>} */
const BUDGET_LABEL = { FITS: 'passt ins Zeitbudget', TIME_BUDGET_RISK: 'Zeitbudget knapp (lange Variante) – nichts wird still gekürzt', TIME_CONFLICT: 'passt nicht ins Zeitbudget', HARD_LIMIT_NOT_GUARANTEED: 'feste Grenze nicht sicher einhaltbar', TIME_ESTIMATE_UNKNOWN: 'Dauer unbekannt' };
/** @type {Record<string, string>} */
const SLOT_STATUS = { FITS: 'passt', TIME_BUDGET_RISK: 'Zeitbudget knapp – nichts wird still gekürzt', CARDIO_TIME_EXCEEDED: 'passt nicht – bitte selbst entscheiden' };
/** @type {Record<string, string>} */
const DAY_KIND = { rest: 'Ruhetag', strength_only: 'Kraft', cardio_only: 'Ausdauer', combined: 'Kraft + Ausdauer' };
/** @type {[string, string][]} */
const GOALS = [['hypertrophy', 'Muskelaufbau'], ['max_strength', 'Kraft'], ['general_fitness', 'Fit & gesund'], ['local_endurance', 'Kraftausdauer']];
/** @type {[string, string][]} */
const LOCATIONS = [['gym', 'Studio'], ['home', 'Zuhause']];
const MINUTES = [30, 45, 60, 75, 90];

/** Check-in-Felder (alle freiwillig; „keine Angabe“ = unbekannt). @type {[string, string, [string, string][]][]} */
const CHECKIN_FIELDS = [
  ['sleepQuality', 'Schlaf', [['good', 'gut'], ['usual', 'wie immer'], ['poor', 'schlecht']]],
  ['fatigue', 'Müdigkeit', [['usual', 'wie immer'], ['mild', 'leicht'], ['unusual', 'ungewöhnlich'], ['severe', 'stark']]],
  ['stress', 'Stress', [['usual', 'wie immer'], ['elevated', 'erhöht'], ['high', 'hoch']]],
  ['readiness', 'Bereitschaft', [['usual_or_better', 'wie immer oder besser'], ['somewhat_lower', 'etwas niedriger'], ['much_lower', 'deutlich niedriger']]],
  ['userIntent', 'Wunsch für heute', [['regular', 'normal trainieren'], ['easier', 'leichter'], ['pause', 'Pause']]],
  ['symptomStatus', 'Beschwerden (z. B. Schmerz, Schwindel)', [['explicit_none', 'keine'], ['reported', 'ja'], ['unsure', 'unsicher']]],
];
// Entwurf (Texte): Check-in NACH der Einheit (adaptation.js validateCheckin, phase 'post', 0–24 h nach dem Ende).
/** @type {[string, string, [any, string][]][]} */
const POST_FIELDS = [
  ['recoveryConcern', 'Ungewöhnlich müde nach der Einheit?', [['none', 'nein'], ['unusual_fatigue', 'ja, ungewöhnlich']]],
  ['affectsTraining', 'Beeinträchtigt das dein Training?', [[false, 'nein'], [true, 'ja']]],
  ['scope', 'Wo spürst du es?', [['local', 'einzelne Muskeln'], ['general', 'ganzer Körper']]],
  ['alternativeExplanation', 'Gibt es eine andere Erklärung?', [['none_reported', 'keine'], ['shorter_rest', 'kürzere Pausen'], ['time_pressure', 'Zeitdruck'], ['equipment_change', 'anderes Gerät'], ['technique_change', 'Technik geändert'], ['load_change', 'andere Last'], ['new_exercise', 'neue Übung'], ['other_or_unclear', 'anderes / unklar']]],
  ['symptomStatus', 'Beschwerden (z. B. Schmerz, Schwindel)?', [['explicit_none', 'keine'], ['reported', 'ja'], ['unsure', 'unsicher']]],
];

/** Sichtbare Sperr- und Ergebnisgründe (einfaches Deutsch). @type {Record<string, string>} */
const REASONS = {
  NO_VERIFIED_EXERCISES: 'Übungen sind noch nicht fachlich geprüft – der Planer ist gesperrt.',
  SAFETY_NOT_RELEASED: 'Sicherheitslage nicht freigegeben – der Planer ist gesperrt.',
  LOCAL_SAFETY_NOTICE: 'Es liegt ein Sicherheitshinweis vor – Änderungen sind gesperrt. Bitte zuerst den Sicherheitsablauf nutzen.',
  SAFETY_BLOCK: 'Offene Sicherheitsmeldung – Änderungen sind gesperrt. Bitte zuerst den Sicherheitsablauf nutzen.',
  SAFETY_CHANGED: 'Die Sicherheitslage hat sich geändert – bitte neu laden und erneut prüfen.',
  SAFETY_UNKNOWN: 'Sicherheitsstand des Servers unklar – Änderungen werden nicht angewendet.',
  PLAN_UNKNOWN: 'Planstand des Servers unklar – Änderungen werden nicht angewendet.',
  OFFLINE: 'Offline – Änderungen werden nicht angewendet.',
  OFFLINE_NOT_APPLIED: 'Offline – Änderungen werden nicht angewendet.',
  SERVER_UNAVAILABLE_NOT_APPLIED: 'Server nicht erreichbar – die Änderung wurde nicht angewendet.',
  PLAN_VERSION_CONFLICT: 'Plan wurde inzwischen geändert – bitte neu laden.',
  DECISION_ID_CONFLICT: 'Diese Entscheidung wurde bereits anders verwendet – bitte neu laden.',
  PROPOSAL_ALREADY_APPLIED: 'Bereits übernommen – es entsteht keine neue Planversion.',
  APPLY_RUNNING: 'Wird bereits übernommen …',
  SERVER_AUTHORITY_UNAVAILABLE: `Nur lokal, keine Serverautorität – Änderungen sind gesperrt.`,
  NO_ACCOUNT: 'Nicht angemeldet – Änderungen sind gesperrt.',
  ACCOUNT_CHANGED: 'Das Konto wurde gewechselt – nichts übernommen.',
  PROPOSAL_INVALID: 'Vorschlag ungültig – nichts übernommen.',
  PROPOSAL_STALE: 'Vorschlag ist veraltet – bitte neu prüfen.',
  REJECTED_BY_USER: 'Abgelehnt – nichts geändert.',
  TIME_CONFLICT: 'Der Plan passt nicht ins gewählte Zeitbudget. Pausen und Aufwärmen werden nicht still gekürzt.',
  EQUIPMENT_INSUFFICIENT: 'Mit der gewählten Ausstattung fehlen Hauptübungen – kein Teilplan.',
  GOAL_POLICY_MISSING: 'Für dieses Ziel gibt es noch keine Planungsregeln.',
  REVIEW_REQUIRED_7_DAYS: 'Sieben Trainingstage werden nicht automatisch geplant.',
  INPUT_INVALID: 'Angaben unvollständig – bitte Tage, Minuten, Ort und Ziel wählen.',
  EXCLUSIONS_UNRESOLVED: 'Mindestens ein Ausschluss lässt sich keiner Katalogübung zuordnen – die Engine plant erst nach deiner Zuordnung.',
  NO_FEASIBLE_ALTERNATIVE: 'Keine passende Alternative – nichts geändert.',
  SWAP_TIME_CONFLICT: 'Die Alternative passt nicht ins Zeitbudget – nichts geändert.',
  ALTERNATIVE_NO_LONGER_ELIGIBLE: 'Die Alternative ist nicht mehr zulässig – nichts geändert.',
  EXERCISE_NOT_IN_PLAN: 'Übung nicht mehr im Plan – bitte neu laden.',
  CARDIO_SAFETY_REVIEW: 'Sicherheitslage nicht freigegeben – kein Ausdauerplan.',
  STRENGTH_PLAN_FAILED: 'Kein Kraftplan möglich – daher auch kein kombinierter Plan.',
  REVIEW_NO_CANDIDATE: 'Keine geeignete Ausdauerform im Katalog (Übungen noch nicht fachlich geprüft).',
  NO_FEASIBLE_PLAN: 'Kraft und Ausdauer passen nicht ins Zeitbudget – bitte selbst entscheiden.',
  CARDIO_PREF_MISSING: 'Bitte eine Cardio-Vorliebe wählen.',
  CARDIO_SAFETY_REVIEW_APPLY: 'Sicherheitslage nicht freigegeben – keine Steigerung.',
  CARDIO_LOG_INVALID: 'Angaben unvollständig – nichts gespeichert.',
  // N1: Serverseitige Planvalidierung und gemeinsamer Server-Gate (Texte Entwurf).
  PLAN_CATALOG_UNAVAILABLE: 'Der Übungskatalog des Servers ist nicht verfügbar – nichts gespeichert.',
  PLAN_EXERCISE_NOT_ALLOWED: 'Der Plan enthält Übungen, die der Server nicht freigegeben hat – nichts gespeichert.',
  PLAN_EXERCISE_UNKNOWN: 'Der Plan enthält Übungen, die der Server nicht kennt – nichts gespeichert.',
  PLAN_SCHEMA_INVALID: 'Der Plan hat ein ungültiges Format – nichts gespeichert.',
  PLAN_VALUE_IMPLAUSIBLE: 'Der Plan enthält unplausible Werte – nichts gespeichert.',
  AI_POLICY_BLOCKED: 'KI-Unterstützung ist noch nicht freigegeben – es gilt das Engine-Ergebnis.',
  // C-175: Cardio-Modalitäten gegen den Katalog (Entwurf).
  CARDIO_MODALITY_UNKNOWN: 'Die Ausdauerform ist im Übungskatalog nicht vorhanden – nichts übernommen.',
  CARDIO_MODALITY_NOT_CARDIO: 'Die gewählte Übung ist keine Ausdauerform – nichts übernommen.',
  CARDIO_MODALITY_NOT_ALLOWED: 'Die Ausdauerform ist nicht fachlich geprüft oder nicht für lockere/moderate Ausdauer vorgesehen – nichts übernommen.',
  CARDIO_PLAN_INVALID: 'Der Ausdauerteil des Plans ist ungültig – nichts übernommen.',
  EXCLUSION_RESOLVED: 'Zuordnung gespeichert.',
};
/** @param {string} code */
export const reasonText = (code) => REASONS[code] || `Nicht übernommen (Code ${code}).`;

const kg = (/** @type {number} */ n) => String(n).replace('.', ',');
const range = (/** @type {number[]} */ r) => (r && r.length === 2 ? (r[0] === r[1] ? String(r[0]) : `${r[0]}–${r[1]}`) : '–');
const mins = (/** @type {number} */ sec) => Math.round(sec / 60);
const isObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
/** Lokales Datum JJJJ-MM-TT. @param {Date} [d] */
const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const newId = () => (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function' ? globalThis.crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(36).slice(2)}`);
const app = () => /** @type {any} */ (S.state);

// ───────────────────────── Modulzustand (nur UI, nicht gespeichert) ─────────────────────────
/** @type {any} */
const U = {
  rerender: () => {}, integ: null, pulled: false, pullCode: null, busy: false,
  /** @type {Record<string, any>} */
  msg: {}, readyConfirmed: false, profileOpen: false,
  /** @type {Record<string, string>} */
  checkin: {}, cardio: null,
  /** @type {Record<string, any>} */
  coach: {}, quota: null, simDb: null, previewKey: '', preview: null,
};

/** Einstieg aus app.js. @param {{ rerender: () => void }} o */
export function init(o) {
  U.rerender = o && typeof o.rerender === 'function' ? o.rerender : () => {};
  U.rerenderSet = true;
  if (PLAN_SERVER_V1 && !U.pulled) { U.pulled = true; reloadFromServer(false); }
}

/** Abschnitt für einen bestehenden Tab. @param {'training'|'progress'|'home'|'profile'} where @returns {HTMLElement|null} */
export function section(where) {
  try {
    if (where === 'training') return trainingSection();
    if (where === 'progress') return progressSection();
    if (where === 'home') return checkinCard();
    if (where === 'profile') return profileSection();
  } catch (e) {
    console.error(e);
    return h('div', { class: 'card small', 'data-code': 'AZM_ERROR' }, 'Trainingsengine: Anzeige derzeit nicht möglich.');
  }
  return null;
}

// ───────────────────────── Daten (state.azmEngine nur über setEngineState) ─────────────────────────
const eng = () => ({ ...emptyEngineState(), ...(isObj(app().azmEngine) ? app().azmEngine : {}) });
/** Einziger Schreibweg für state.azmEngine. @param {any} x */
function setEngineState(x) { app().azmEngine = S.normalizeEngineState(x); S.save(); }
const db = () => {
  if (!AZM_TEST_CATALOG) return EXDB;
  if (!U.simDb) U.simDb = simulatedDb();
  return U.simDb;
};
const accountId = () => (C.user && C.user.id ? String(C.user.id) : null);

/** Integrationsschicht (Server-RPCs über den Supabase-Client der App). */
function integ() {
  if (U.integ) return U.integ;
  const client = /** @type {any} */ (C.client);
  U.integ = createIntegration({
    rpc: (name, args) => (client ? client.rpc(name, args) : Promise.resolve({ data: null, error: { message: 'no client' } })),
    invoke: (fn, body) => (client ? client.functions.invoke(fn, { body }) : Promise.resolve({ data: null, error: { message: 'no client' } })),
    getEngineState: eng, setEngineState, accountId, online: () => navigator.onLine,
    serverEnabled: PLAN_SERVER_V1 && !!client, coachEnabled: AI_COACH_CLIENT, newId,
  });
  return U.integ;
}

const notice = () => SG.currentNotice(S.state);
/** Sicherheitslage für Vorschau-Berechnungen (keine Übernahme): lokale Warnlage. Übernahmen prüfen zusätzlich gateState(). */
function previewSafety() {
  const n = !!notice();
  return { released: !n, profileConfirmed: !n, painOrWarning: n, excluded: false };
}
const modeLabel = () => (PLAN_SERVER_V1 ? 'Planversion vom Server (Serverautorität)' : AZM_TEST_CATALOG ? `Testbetrieb · ${LOCAL_LABEL}` : LOCAL_LABEL);

/** Gate vor jeder Übernahme. Lokal ohne Server nur im Testbetrieb (gekennzeichnet). */
async function applyGate() {
  if (notice()) return { ok: false, code: 'LOCAL_SAFETY_NOTICE' };
  if (PLAN_SERVER_V1 && !navigator.onLine) return { ok: false, code: 'OFFLINE' };
  const g = /** @type {any} */ (await integ().gateState());
  if (!g.blocked) return { ok: true, gate: g, local: false };
  if (g.code === 'SERVER_AUTHORITY_UNAVAILABLE' && AZM_TEST_CATALOG) return { ok: true, gate: g, local: true };
  return { ok: false, code: g.code, gate: g };
}

/** @param {string} where @param {'ok'|'block'} kind @param {string} text @param {string} [code] */
function setMsg(where, kind, text, code) { U.msg[where] = { kind, text, code: code || null }; try { toast(text); } catch { /* ohne DOM (Tests) */ } }
/** @param {string} where */
function msgEl(where) {
  const m = U.msg[where];
  if (!m) return null;
  return h('p', { class: m.kind === 'ok' ? 'note' : 'warnbox', 'data-code': m.kind === 'ok' ? 'AZM_RESULT' : 'AZM_BLOCK', 'data-reason': m.code || '' }, m.text);
}

/**
 * Bestätigte Planänderung anwenden: Gate → Vorschlag (feste Entscheidungs-ID des Dialogs) → commitPlan.
 * @param {string} kind @param {any} plan @param {string} decisionId @param {string} where
 */
async function applyChange(kind, plan, decisionId, where) {
  if (U.busy) return null;
  U.busy = true;
  try {
    const ga = /** @type {any} */ (await applyGate());
    if (!ga.ok) { setMsg(where, 'block', reasonText(ga.code), ga.code); return null; }
    // C-175: Ausdauerteil vor der Übernahme gegen den Katalog prüfen (gleiche Regeln wie die Engine-Auswahl).
    if (kind === 'cardio') {
      const cv = /** @type {any} */ (TE.validateCardioPlanModalities(plan.cardio, db()));
      if (!cv.ok) { setMsg(where, 'block', reasonText(cv.code), cv.code); return null; }
    }
    const proposal = { ...integ().propose(kind, plan, ga.gate), decisionId };
    const r = /** @type {any} */ (await integ().commitPlan(proposal));
    if (r.applied) setMsg(where, 'ok', `Übernommen – Planversion ${r.version}${r.serverAuthority ? '' : ` (Testbetrieb, ${LOCAL_LABEL})`}`, r.code);
    else setMsg(where, 'block', reasonText(r.code), r.code);
    return r;
  } catch (e) {
    console.error(e);
    setMsg(where, 'block', 'Technischer Fehler – nichts übernommen.', 'ERROR');
    return null;
  } finally { U.busy = false; U.rerender(); }
}

/** Serverstand laden (Server gewinnt). @param {boolean} show */
async function reloadFromServer(show) {
  const r = /** @type {any} */ (await integ().pullPlan());
  U.pullCode = r.ok ? null : r.code;
  if (show) setMsg('training', r.ok ? 'ok' : 'block', r.ok ? `Neu geladen – Planversion ${r.version}` : (r.code === 'OFFLINE' ? reasonText('OFFLINE') : 'Serverstand konnte nicht geladen werden – Anzeige aus dem lokalen Stand.'), r.code);
  U.rerender();
}

// ───────────────────────── Anfrage ─────────────────────────
function defaultRequest() {
  const a = isObj(app().aiPlanAnswers) ? app().aiPlanAnswers : {};
  const days = Array.isArray(a.days) ? a.days.map((/** @type {string} */ d) => DAYS.indexOf(d)).filter((/** @type {number} */ i) => i >= 0).sort((/** @type {number} */ x, /** @type {number} */ y) => x - y) : [];
  /** @type {Record<string, string>} */
  const goal = { muscle: 'hypertrophy', strength: 'max_strength', fitness: 'general_fitness' };
  /** @type {Record<string, string>} */
  const level = { beginner: 'beginner', intermediate: 'intermediate', advanced: 'experienced' };
  return {
    days: days.length ? days : [0, 2, 4],
    minutes: MINUTES.includes(a.minutes) ? a.minutes : 60,
    location: a.equipment && a.equipment !== 'gym' ? 'home' : 'gym',
    home: Array.isArray(a.home) ? a.home.filter((/** @type {string} */ t) => TE.HOME_TOKENS.includes(t)) : [],
    goal: goal[a.goal] || 'hypertrophy',
    experience: level[a.level] || 'beginner',
  };
}
function request() {
  const r = eng().request;
  return isObj(r) ? { ...defaultRequest(), ...r } : defaultRequest();
}
/** @param {any} patch */
function setRequest(patch) { setEngineState({ ...eng(), request: { ...request(), ...patch } }); U.rerender(); }

/** Gültige Expositionen (für Vertrautheit/Last aus bestätigter Historie). */
const exposures = () => eng().exposures.filter((/** @type {any} */ x) => TE.validateExposure(x).length === 0);

/** Als ausgeschlossen markierte Übungen der App (👎 „Schmerzen“ / „Darf ich nicht machen“, aiplan.js EXCLUSION_KEYS). */
const excludedAppExercises = () => Object.values(isObj(app().exercises) ? app().exercises : {})
  .filter((/** @type {any} */ e) => e && e.feedback && AI.EXCLUSION_KEYS.includes(/** @type {any} */ (AI.feedbackCategory(e.feedback))) && typeof e.name === 'string')
  .sort((/** @type {any} */ a, /** @type {any} */ b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
/** Gespeicherte Zuordnungen (state.azmEngine.exclusionResolutions, Schlüssel = normalisierter Name). */
const resolutions = () => (isObj(eng().exclusionResolutions) ? eng().exclusionResolutions : {});

/**
 * C-163/C-174: Verbindliche Ausschlüsse der App → Katalog-IDs und Familien. Zuordnung je Übung wie im übrigen Engine-Weg
 * (EXDB.resolveUserExercise: gespeicherte ID › Bild › exakter Name). Nicht zuordenbare Namen bleiben „unresolved“ und sperren
 * die automatische Auswahl (Engine-Vertrag M12 §2.6), bis der Nutzer sie selbst zuordnet (→ ausgeschlossen) oder bestätigt, dass
 * die Übung im aktuellen Katalog nicht vorkommt (gilt nur für diese Katalogversion). Nie still ignoriert.
 * Im Testbetrieb auf sim.-IDs abgebildet.
 */
export function userExclusions() {
  /** @type {string[]} */
  const ids = [];
  /** @type {string[]} */
  const fams = [];
  /** @type {string[]} */
  const unresolved = [];
  /** @type {string[]} */ const notInCatalog = []; /** @type {string[]} */ const byUser = [];
  const res = resolutions();
  const add = (/** @type {string} */ id) => { const r = /** @type {any} */ (EXDB.byId(id)); if (!r) return false; if (!ids.includes(r.exerciseId)) ids.push(r.exerciseId); if (!fams.includes(r.familyId)) fams.push(r.familyId); return true; };
  for (const e of excludedAppExercises()) {
    const r = EXDB.resolveUserExercise(e);
    if (r.exerciseId && add(r.exerciseId)) continue;
    const x = res[EXDB.normName(e.name)];
    if (isObj(x) && typeof x.exerciseId === 'string' && add(x.exerciseId)) { byUser.push(e.name); continue; }
    if (isObj(x) && x.notInCatalog === true && x.catalogVersion === EXDB.EXDB_VERSION) { notInCatalog.push(e.name); continue; }
    if (!unresolved.includes(e.name)) unresolved.push(e.name);
  }
  const sim = AZM_TEST_CATALOG ? (/** @type {string} */ id) => `sim.${id}` : (/** @type {string} */ id) => id;
  return { exerciseIds: ids.map(sim), familyIds: fams.map(sim), unresolved, notInCatalog, byUser };
}

/** Zuordnung eines Ausschlussnamens speichern (nur nach Auswahl im Dialog). @param {string} name @param {any} value */
function setResolution(name, value) {
  const cur = eng();
  const res = { ...(isObj(cur.exclusionResolutions) ? cur.exclusionResolutions : {}) };
  if (value === null) delete res[EXDB.normName(name)]; else res[EXDB.normName(name)] = { ...value, name, at: Date.now() };
  setEngineState({ ...cur, exclusionResolutions: res });
}
/** Katalogvorschläge für einen Namen: gemeinsame Wortteile (ab 4 Zeichen), sonst leer. @param {string} name */
function similarExercises(name) {
  const words = EXDB.normName(name).split(/[^a-zäöüß0-9]+/).filter((w) => w.length >= 4);
  if (!words.length) return [];
  return EXDB.exercises().filter((/** @type {any} */ e) => e.category === 'resistance' && words.some((w) => EXDB.normName(e.names.de).includes(w))).slice(0, 8);
}
/**
 * Dialog: nicht zuordenbaren Ausschluss auflösen. Wahl einer Katalogübung schließt sie (und ihre Familie) aus; „kommt nicht vor“
 * gilt nur für die aktuelle Katalogversion. Entwurf (Texte); fachliche Prüfung offen (C-174).
 * @param {string} name
 */
export function openResolveExclusion(name) {
  let q = '';
  openSheet('Ausschluss zuordnen', (/** @type {() => void} */ close) => {
    const wrap = h('div', { class: 'stack', 'data-dialog': 'azm-exclusion', 'data-name': name });
    const pick = (/** @type {any} */ e) => { close(); setResolution(name, { exerciseId: e.exerciseId }); setMsg('training', 'ok', `„${name}“ → ${e.names.de}: wird nie automatisch eingeplant (auch ähnliche Varianten derselben Familie).`, 'EXCLUSION_RESOLVED'); U.rerender(); };
    const list = h('div', { class: 'stack', 'data-code': 'AZM_EXCLUSION_CANDIDATES' });
    const draw = () => {
      const needle = EXDB.normName(q);
      const items = needle.length >= 2 ? EXDB.exercises().filter((/** @type {any} */ e) => e.category === 'resistance' && EXDB.normName(e.names.de).includes(needle)).slice(0, 12) : similarExercises(name);
      list.replaceChildren(...(items.length ? items.map((/** @type {any} */ e) => h('button', { class: 'btn block left', 'data-exercise-id': e.exerciseId, onclick: () => pick(e) }, e.names.de))
        : [h('p', { class: 'small muted' }, needle.length >= 2 ? 'Keine passende Übung gefunden.' : 'Kein ähnlicher Name im Katalog – bitte suchen.')]));
    };
    const input = h('input', { class: 'text-input', type: 'search', placeholder: 'Übung im Katalog suchen', 'data-f': 'search', oninput: (/** @type {Event} */ ev) => { q = /** @type {HTMLInputElement} */ (ev.target).value; draw(); } });
    draw();
    wrap.append(
      h('p', { class: 'small' }, `„${name}“ hast du als ausgeschlossen markiert (Schmerzen bzw. „Darf ich nicht machen“). Die Engine findet diese Übung nicht im Katalog und plant deshalb nicht automatisch.`),
      h('p', { class: 'small muted' }, 'Welche Übung ist gemeint? Sie wird dann nie automatisch eingeplant.'),
      input, list,
      h('button', { class: 'btn block', 'data-action': 'azm-exclusion-none', onclick: () => {
        close(); setResolution(name, { notInCatalog: true, catalogVersion: EXDB.EXDB_VERSION });
        setMsg('training', 'ok', `„${name}“: als nicht im Katalog vorhanden bestätigt. Ändert sich der Katalog, fragt AZM erneut.`, 'EXCLUSION_RESOLVED'); U.rerender();
      } }, 'Kommt im Katalog nicht vor'),
      h('p', { class: 'small muted' }, 'Nur wählen, wenn keine der Übungen gemeint ist. Ähnliche Übungen werden dann nicht automatisch ausgeschlossen.'),
      h('button', { class: 'btn ghost block', onclick: close }, 'Abbrechen'));
    return wrap;
  });
}

/** Engine-Anfrage aus den Formulardaten. @param {any} form @param {any} safety */
function engineReq(form, safety) {
  const days = form.days.slice().sort((/** @type {number} */ a, /** @type {number} */ b) => a - b);
  return {
    accountRef: accountId() || 'lokal', goal: form.goal, experience: form.experience, daysPerWeek: days.length, sessionMinutes: form.minutes, trainingDays: days,
    equipment: { location: form.location, home: form.location === 'home' ? form.home : [] }, exclusions: userExclusions(),
    safety: { decisionRef: safety.released ? 'azm-p7-local-notice-check' : null, released: safety.released === true },
    history: { asOf: localDate(), exposures: exposures() },
  };
}
/** Anfrage, mit der der gespeicherte Plan erzeugt wurde. @param {any} plan */
const reqOfPlan = (plan) => engineReq({ ...request(), ...(isObj(plan && plan.azmRequest) ? plan.azmRequest : {}) }, previewSafety());

/** Vorschau-Plan (zwischengespeichert je Anfrage). @param {any} req */
function previewPlan(req) {
  const key = JSON.stringify(req);
  if (U.previewKey !== key) { U.previewKey = key; U.preview = TE.buildWeekPlan(/** @type {any} */ (req), db()); }
  return U.preview;
}

// ───────────────────────── Training: Intelligenter Plan ─────────────────────────
/** @param {string} label @param {boolean} sel @param {() => void} fn @param {Record<string, string>} [attrs] */
const chip = (label, sel, fn, attrs = {}) => h('button', { class: `chip ${sel ? 'sel' : ''}`, onclick: fn, ...attrs }, label);

/** @param {any} form */
function requestForm(form) {
  return h('div', { class: 'stack', 'data-code': 'AZM_REQUEST' },
    h('div', { class: 'small muted' }, 'Trainingstage'),
    h('div', { class: 'chips' }, DAYS_SHORT.map((d, i) => chip(d, form.days.includes(i), () => {
      const days = form.days.includes(i) ? form.days.filter((/** @type {number} */ x) => x !== i) : [...form.days, i].sort((a, b) => a - b);
      if (days.length) setRequest({ days });
    }, { 'data-day': String(i) }))),
    h('div', { class: 'small muted' }, 'Minuten pro Einheit'),
    h('div', { class: 'chips' }, MINUTES.map((m) => chip(String(m), form.minutes === m, () => setRequest({ minutes: m }), { 'data-minutes': String(m) }))),
    h('div', { class: 'small muted' }, 'Ort'),
    h('div', { class: 'chips' }, LOCATIONS.map(([k, l]) => chip(l, form.location === k, () => setRequest({ location: k }), { 'data-location': k }))),
    h('div', { class: 'small muted' }, 'Ziel'),
    // Mit gemeinsamem Coach gibt es genau eine Eingabestelle für das Ziel (Training + Ernährung): hier nur Anzeige + „ändern“.
    AZM_COACH_UI ? h('div', { class: 'list-row small', 'data-azm-goal': form.goal }, h('span', { class: 'grow' }, (GOALS.find(([k]) => k === form.goal) || ['', form.goal])[1], h('span', { class: 'muted' }, ' · gemeinsames Ziel im Coach')),
      h('a', { class: 'btn small', href: '#/settings', 'data-action': 'azm-goal-change' }, 'ändern'))
      : h('div', { class: 'chips' }, GOALS.map(([k, l]) => chip(l, form.goal === k, () => setRequest({ goal: k }), { 'data-goal': k }))));
}

/** Entwurf (Text): sichtbarer Hinweis, dass verbindliche Ausschlüsse an die Engine gehen; nicht zuordenbare Namen auflösbar (C-174). */
function exclusionNote() {
  const x = userExclusions();
  const n = excludedAppExercises().length;
  if (!n) return null;
  return h('div', { class: 'stack', 'data-code': 'AZM_EXCLUSIONS', 'data-excluded': x.exerciseIds.join(','), 'data-unresolved': String(x.unresolved.length) },
    h('p', { class: 'small muted' }, `Ausgeschlossen (👎 „Schmerzen“ / „Darf ich nicht machen“): ${n} Übung${n === 1 ? '' : 'en'} – werden nie automatisch eingeplant.`),
    x.unresolved.length ? h('p', { class: 'small warn' }, `${x.unresolved.length === 1 ? 'Eine Übung lässt' : `${x.unresolved.length} Übungen lassen`} sich nicht zuordnen. Bis du sie zuordnest, plant die Engine nicht automatisch.`) : null,
    ...x.unresolved.map((name) => h('div', { class: 'list-row small', 'data-unresolved-name': name },
      h('span', { class: 'grow' }, name), h('button', { class: 'btn small', 'data-action': 'azm-exclusion-resolve', onclick: () => openResolveExclusion(name) }, 'Zuordnen'))),
    ...[...x.byUser, ...x.notInCatalog].map((name) => h('div', { class: 'list-row small', 'data-resolved-name': name },
      h('span', { class: 'grow muted' }, `${name}: ${x.notInCatalog.includes(name) ? 'nicht im Katalog (bestätigt)' : 'von dir zugeordnet'}`),
      h('button', { class: 'btn small ghost', 'data-action': 'azm-exclusion-reset', onclick: () => { setResolution(name, null); U.rerender(); } }, 'ändern'))));
}

function plannerCard() {
  const st = eng();
  const form = request();
  const n = notice();
  const pv = /** @type {any} */ (previewPlan(engineReq(form, previewSafety())));
  const blocked = !pv || pv.ok !== true;
  const reason = blocked ? (n ? reasonText('LOCAL_SAFETY_NOTICE') : reasonText(pv ? pv.code : 'INPUT_INVALID')) : null;
  const need = blocked && pv && pv.code === 'TIME_CONFLICT' && pv.options && pv.options[0] ? pv.options[0].minutesNeededTypical : null;
  const head = h('div', { class: 'card stack', 'data-code': 'AZM_PLANNER' },
    h('h2', {}, 'Intelligenter Plan'),
    AZM_TEST_CATALOG ? h('div', { class: 'light-banner small', 'data-code': 'AZM_TEST_BANNER' }, TEST_BANNER) : null,
    h('p', { class: 'small muted', 'data-code': 'AZM_MODE' }, modeLabel()),
    U.pullCode ? h('p', { class: 'warnbox small', 'data-code': 'AZM_PULL_FAILED' }, U.pullCode === 'OFFLINE' ? reasonText('OFFLINE') : 'Serverstand konnte nicht geladen werden – Anzeige aus dem lokalen Stand.') : null,
    requestForm(form),
    exclusionNote(),
    blocked ? h('p', { class: 'warnbox', 'data-code': 'AZM_PLANNER_BLOCKED', 'data-reason': n ? 'LOCAL_SAFETY_NOTICE' : (pv ? pv.code : '') }, reason, need ? ` Benötigt etwa ${need} Min pro Einheit.` : '',
      !n && pv && pv.code === 'EXCLUSIONS_UNRESOLVED' ? ' Bitte die Übungen oben zuordnen.' : '') : null,
    h('button', { class: 'btn primary block', 'data-action': 'azm-generate', disabled: blocked || U.busy, onclick: () => openGenerate(pv) }, st.plan ? 'Plan neu erstellen' : 'Plan erstellen'),
    PLAN_SERVER_V1 ? h('button', { class: 'btn block', 'data-action': 'azm-reload', onclick: () => reloadFromServer(true) }, 'Neu laden') : null,
    msgEl('training'));
  return head;
}

/** Nach dem Wizard: gewählte Ausdauer direkt in den neuen Plan übernehmen (die Auswahl war die Bestätigung). @param {any} cf */
function applyWizardCardio(cf) {
  U.cardio = { ...cf };
  if (cf.preference === 'none') return;
  const st = eng();
  if (!st.plan || !st.plan.ok) return;
  const w = /** @type {any} */ (TE.buildConcurrentWeekPlan(concurrentReq(st.plan, cf), db()));
  if (!w.ok) { setMsg('training', 'block', `Plan übernommen, Ausdauer nicht: ${reasonText(w.code === 'STRENGTH_PLAN_FAILED' && w.strengthCode ? w.strengthCode : w.code)} Im Profil anpassen.`, w.code); U.rerender(); return; }
  applyChange('cardio', { ...st.plan, cardio: cardioOf(w, cf, {}) }, newId(), 'training');
}
/**
 * Beta-Wunsch Hussein (15.12.): Plan erstellen als Fragen nacheinander (Tage, Dauer, Ort, Ausdauer). Danach wie bisher der
 * Übernahme-Dialog; Ausdauer wird nach der Übernahme mit eingetragen. Ändern später im Profil.
 */
export function openPlanWizard() {
  const form = request();
  const v = { days: [...form.days], minutes: form.minutes, location: form.location, experience: form.experience };
  const cf = { preference: 'included', mainMinutes: 20, intent: 'moderate', budget: 90, progressionOptIn: false };
  let i = 0;
  openSheet('Plan erstellen', (/** @type {() => void} */ close) => {
    const wrap = h('div', { class: 'stack', 'data-dialog': 'azm-plan-wizard' });
    const steps = () => [
      { k: 'days', q: 'An welchen Tagen willst du trainieren?' },
      { k: 'minutes', q: 'Wie viele Minuten pro Einheit?', opts: MINUTES.map((m) => [m, `${m} Min`]) },
      { k: 'location', q: 'Wo trainierst du?', opts: LOCATIONS },
      { k: 'experience', q: 'Wie lange trainierst du schon regelmäßig?', opts: [['beginner', 'Weniger als 1 Jahr'], ['intermediate', '1 bis 3 Jahre'], ['experienced', 'Mehr als 3 Jahre']] },
      { k: 'preference', q: 'Möchtest du Ausdauer (Cardio) im Plan?', opts: [['included', 'Ja, an Trainingstagen'], ['none', 'Nein, kein Cardio']] },
      ...(cf.preference === 'none' ? [] : [
        { k: 'mainMinutes', q: 'Wie lange Ausdauer (Hauptteil)?', opts: [10, 15, 20, 30].map((m) => [m, `${m} Min`]) },
        { k: 'intent', q: 'Wie intensiv?', opts: [['easy', 'locker'], ['moderate', 'moderat']] },
        { k: 'progressionOptIn', q: 'Ausdauer verlängern, wenn es gut läuft?', opts: [[true, 'Ja, mit Vorschlag'], [false, 'Nein, Dauer bleibt']] }])];
    const finish = () => {
      close();
      // Nur EINE Zeitfrage (PR-21): Gesamtzeit = Kraft + Ausdauer, auf die nächste Stufe aufgerundet.
      cf.budget = [60, 75, 90, 120, 150].find((m) => m >= v.minutes + (cf.preference === 'none' ? 0 : cf.mainMinutes + 10)) || 150;
      setEngineState({ ...eng(), request: { ...request(), days: v.days, minutes: v.minutes, location: v.location, experience: v.experience } });
      U.cardio = { ...cf };
      const pv = /** @type {any} */ (previewPlan(engineReq(request(), previewSafety())));
      if (!pv || pv.ok !== true) {
        const n = notice();
        setMsg('training', 'block', n ? reasonText('LOCAL_SAFETY_NOTICE') : reasonText(pv ? pv.code : 'INPUT_INVALID'), pv ? pv.code : 'INPUT_INVALID');
        U.rerender(); return;
      }
      U.rerender();
      openGenerate(pv, { ...cf });
    };
    const draw = () => {
      const list = steps();
      if (i >= list.length) { finish(); return; }
      const st = list[i];
      const set = (/** @type {any} */ x) => { if (st.k in v) /** @type {any} */ (v)[st.k] = x; else /** @type {any} */ (cf)[st.k] = x; i++; draw(); };
      const cur = st.k in v ? /** @type {any} */ (v)[st.k] : /** @type {any} */ (cf)[st.k];
      wrap.replaceChildren(
        h('div', { class: 'small muted', 'data-step': String(i + 1) }, `Frage ${i + 1} von ${list.length}`),
        h('h3', {}, st.q),
        st.k === 'days'
          ? h('div', { class: 'stack', 'data-field': 'days' },
            h('div', { class: 'chips' }, DAYS_SHORT.map((d, di) => chip(d, v.days.includes(di), () => {
              v.days = v.days.includes(di) ? v.days.filter((x) => x !== di) : [...v.days, di].sort((a, b) => a - b); draw();
            }, { 'data-day': String(di) }))),
            h('button', { class: 'btn primary block', 'data-action': 'azm-wizard-next', disabled: !v.days.length, onclick: () => { i++; draw(); } }, 'Weiter'))
          : h('div', { class: 'stack', 'data-field': st.k }, (st.opts || []).map(([x, l]) => h('button', { class: `btn block ${cur === x ? 'primary' : ''}`, 'data-value': String(x), onclick: () => set(x) }, l))),
        h('div', { class: 'row between' },
          i > 0 ? h('button', { class: 'btn small', 'data-action': 'azm-wizard-back', onclick: () => { i--; draw(); } }, 'Zurück') : h('span'),
          h('span')));
    };
    draw();
    return wrap;
  });
}
/** Training ohne Plan: nur ein Einstieg, die Fragen kommen nacheinander. */
function wizardCard() {
  return h('div', { class: 'card stack', 'data-code': 'AZM_WIZARD' },
    h('h2', {}, 'Intelligenter Plan'),
    AZM_TEST_CATALOG ? h('div', { class: 'light-banner small', 'data-code': 'AZM_TEST_BANNER' }, TEST_BANNER) : null,
    h('p', { class: 'small muted' }, 'Ein paar kurze Fragen, dann erstellt die Engine deinen Plan. Ändern kannst du ihn später im Profil.'),
    h('button', { class: 'btn primary block', 'data-action': 'azm-wizard-start', disabled: U.busy, onclick: openPlanWizard }, 'Plan erstellen'),
    PLAN_SERVER_V1 ? h('button', { class: 'btn block', 'data-action': 'azm-reload', onclick: () => reloadFromServer(true) }, 'Neu laden') : null,
    msgEl('training'));
}

/** Plan ändern im Profil: Planer, Ausdauer und aktueller Planstand. */
function profileSection() {
  const st = eng();
  const has = !!(st.plan && st.plan.ok);
  // Beta 15.12.: im Profil eingeklappt; offen bei Meldung oder nach „Mehr anzeigen“.
  if (has && !U.profileOpen && !U.msg.training && !U.msg.cardio) {
    const c = isObj(st.plan.cardio) ? st.plan.cardio : null;
    return h('div', { class: 'stack', 'data-code': 'AZM_PROFILE_PLAN', 'data-collapsed': '1' }, h('div', { class: 'card stack' }, h('h2', {}, 'Intelligenter Plan'),
      h('p', { class: 'small' }, `${st.plan.sessions.length} Einheiten pro Woche · ${c && c.preference !== 'none' ? `Ausdauer ${c.mainMinutes} Min` : 'ohne Ausdauer'}`),
      h('button', { class: 'btn small ghost', 'data-action': 'azm-profile-more', onclick: () => { U.profileOpen = true; U.rerender(); } }, 'Mehr anzeigen')));
  }
  const out = [plannerCard()];
  if (has) out.push(h('button', { class: 'btn small ghost', 'data-action': 'azm-profile-less', onclick: () => { U.profileOpen = false; U.rerender(); } }, 'Weniger anzeigen'));
  if (st.plan && st.plan.ok) out.push(cardioCard(st), planHead(st));
  return h('div', { class: 'stack', 'data-code': 'AZM_PROFILE_PLAN' }, out);
}

function trainingSection() {
  const st = eng();
  const has = !!(st.plan && st.plan.ok);
  // Planer nur einmal fragen: im Training nur solange es keinen Plan gibt, danach im Profil.
  const top = has ? h('div', { class: 'stack' }, msgEl('training'),
    h('a', { class: 'small muted', href: '#/settings', 'data-action': 'azm-plan-profile' }, 'Plan und Ausdauer ändern im Profil ›')) : wizardCard();
  const out = [top, preCheckinCard(), postCheckinCard()];
  if (has) {
    out.push(planHead(st), ...st.plan.sessions.map((/** @type {any} */ s, /** @type {number} */ si) => sessionCard(st.plan, s, si)), cardioTrainCard(st), adaptCard(st));
  }
  return h('div', { class: 'stack', 'data-code': 'AZM_TRAINING' }, out);
}

/** @param {any} st */
function planHead(st) {
  const p = st.plan;
  const last = st.history[st.history.length - 1];
  return h('div', { class: 'card stack', 'data-code': 'AZM_PLAN' },
    h('div', { class: 'group-label' }, 'Aktueller Engine-Plan'),
    h('p', { 'data-code': 'AZM_PLAN_VERSION', 'data-version': String(st.planVersion) }, `Planversion ${st.planVersion} · ${p.sessions.length} Einheiten pro Woche`),
    p.phase === 'deload' ? h('p', { class: 'note small', 'data-code': 'AZM_PHASE' }, 'Entlastungswoche aktiv (7 Tage), danach Überprüfung.') : p.phase === 'reentry' ? h('p', { class: 'note small', 'data-code': 'AZM_PHASE' }, 'Wiedereinstieg aktiv: Lasten werden neu ermittelt.') : null,
    last ? h('p', { class: 'small muted' }, `Letzte Änderung: ${(last.kind === 'reentry' || last.kind === 'phase_end') && !p.phase && p.phaseEnded ? KIND_LABEL.phase_end : (KIND_LABEL[last.kind] || last.kind)}${last.local ? ` · ${LOCAL_LABEL}` : ''}`) : null,
    h('p', { class: 'small muted' }, 'Sätze, Wiederholungen, Reserve (RIR), Pausen und Zeiten stammen aus der Engine. Nichts wird ohne deine Bestätigung geändert.'));
}
/** @type {Record<string, string>} */
const KIND_LABEL = { generate: 'Plan erstellt', swap: 'Übung getauscht', deload: 'Entlastung', reentry: 'Wiedereinstieg', cardio: 'Ausdauer', progression: 'Laststeigerung', frequency: 'Trainingstage', phase_end: 'Zurück zum regulären Plan' };

/** @param {any} l */
function loadLabel(l) {
  if (!l) return '–';
  if (l.mode === 'absolute' && typeof l.value === 'number') return `${kg(l.value)} ${l.unit || 'kg'}`;
  return /** @type {Record<string, string>} */ ({ calibrate: 'kalibrieren', review: 'zur Prüfung', bodyweight: 'Körpergewicht', band: 'Bandstufe wählen', assisted: 'Unterstützung wählen', not_applicable: '–' })[l.mode] || l.mode;
}

/** @param {any} plan @param {any} s @param {number} si */
function sessionCard(plan, s, si) {
  const m = s.timeline && s.timeline.minutes ? s.timeline.minutes : null;
  const bs = s.budget && s.budget.status;
  return h('div', { class: 'card stack', 'data-azm-session': String(si) },
    h('h3', {}, `${s.weekday === null || s.weekday === undefined ? `Einheit ${si + 1}` : DAYS[s.weekday]} · ${TYPE_LABEL[s.type] || s.type}`),
    m ? h('p', { class: 'small muted', 'data-code': 'AZM_SESSION_TIME' }, `ca. ${m.typical} Min · lang bis ${m.long} Min${bs ? ` · ${BUDGET_LABEL[bs] || bs}` : ''}`) : null,
    h('div', {}, s.exercises.map((/** @type {any} */ e) => h('div', { class: 'list-row', 'data-exercise-id': e.exerciseId },
      h('div', { class: 'grow stack' },
        h('div', {}, e.name, e.swappedFrom ? h('span', { class: 'pill' }, 'getauscht') : null),
        h('div', { class: 'small muted' }, `${e.sets} × ${range(e.repRange)} Wdh. · RIR ${range(e.rirRange)} · Pause ${e.restSec} s`),
        h('div', { class: 'small muted' }, `Last: ${loadLabel(e.load)}`),
        h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' },
          (e.alternatives || []).length ? h('button', { class: 'btn small', 'data-action': 'azm-alt', disabled: U.busy, onclick: () => suggestAlternative(si, e.exerciseId) }, 'Alternative') : null,
          h('button', { class: 'btn small', 'data-action': 'azm-log', onclick: () => openLog(plan, si, e) }, 'Einheit erfassen')))))));
}

/** @param {any} pv */
function openGenerate(pv, withCardio = null) {
  if (!pv || !pv.ok) return;
  const st = eng();
  const form = request();
  const plan = { ...pv, azmRequest: { days: form.days, minutes: form.minutes, location: form.location, home: form.home, goal: form.goal, experience: form.experience },
    ...(st.plan && Array.isArray(st.plan.consumedSessionIds) ? { consumedSessionIds: st.plan.consumedSessionIds } : {}) };
  const decisionId = newId();
  openSheet(st.plan ? 'Neuen Plan übernehmen?' : 'Plan übernehmen?', (/** @type {() => void} */ close) => h('div', { class: 'stack', 'data-dialog': 'azm-generate' },
    AZM_TEST_CATALOG ? h('div', { class: 'light-banner small' }, TEST_BANNER) : null,
    h('p', {}, `${plan.sessions.length} Einheiten pro Woche · ${form.minutes} Min pro Einheit`),
    h('div', {}, plan.sessions.map((/** @type {any} */ s) => h('div', { class: 'list-row small' },
      h('span', { class: 'grow' }, `${s.weekday === null ? '' : DAYS[s.weekday] + ' · '}${TYPE_LABEL[s.type] || s.type}`), h('span', {}, `${s.exercises.length} Übungen · ca. ${s.timeline.minutes.typical} Min`)))),
    withCardio ? h('p', { class: 'small', 'data-code': 'AZM_WIZARD_CARDIO' }, /** @type {any} */ (withCardio).preference === 'none' ? 'Ausdauer: kein Cardio.' : `Ausdauer: ${/** @type {any} */ (withCardio).mainMinutes} Min ${/** @type {any} */ (withCardio).intent === 'easy' ? 'locker' : 'moderat'} an Trainingstagen, nach dem Krafttraining.`) : null,
    h('p', { class: 'small muted' }, `Planversion ${st.planVersion} → ${st.planVersion + 1}. ${PLAN_SERVER_V1 ? 'Wird auf dem Server gespeichert.' : `${LOCAL_LABEL}.`}`),
    h('button', { class: 'btn primary block', 'data-action': 'azm-generate-accept', onclick: () => { close(); applyChange('generate', plan, decisionId, 'training').then((r) => { if (r && r.applied && withCardio) applyWizardCardio(withCardio); }); } }, 'Plan übernehmen'),
    h('button', { class: 'btn block', 'data-action': 'azm-generate-reject', onclick: () => { close(); setMsg('training', 'block', reasonText('REJECTED_BY_USER'), 'REJECTED_BY_USER'); U.rerender(); } }, 'Abbrechen')));
}

// ───────────────────────── Alternative (Coach) ─────────────────────────
/** Bindung an Konto, Safety-Revision und Planversion (Strings für die KI-Schnittstelle). */
function binding() {
  const st = eng();
  return { accountId: accountId() || 'lokal', safetyRevision: String(st.safetyRevision ?? 'lokal'), planVersion: String(st.planVersion) };
}
/** Coach-Adapter: Server (AI_COACH_CLIENT + PLAN_SERVER_V1), simuliert (nur Testbetrieb) oder keiner (Engine-Text). */
function coachAdapter() {
  if (AI_COACH_CLIENT && PLAN_SERVER_V1) {
    return { kind: 'server', run: (/** @type {string} */ task, /** @type {any} */ input, /** @type {any} */ b) => integ().coach(task, input, { accountId: b.accountId, safetyRevision: b.safetyRevision, planVersion: Number(b.planVersion) }) };
  }
  if (AZM_TEST_CATALOG) {
    if (!U.quota) U.quota = TE.createSimulatedQuota({ limit: 20, used: 0 });
    const a = TE.createAiAdapter({ transport: TE.createSimulatedTransport(['auto']), quota: U.quota, deadlineMs: 2000, newKey: () => `p7-test-${newId()}`,
      readGate: async () => { const b = binding(); return { enabled: true, accountId: b.accountId, safetyRevision: b.safetyRevision, planVersion: b.planVersion, safetyBlocked: !!notice() }; } });
    return { kind: 'simulated', run: a.run };
  }
  return null;
}
/** @param {any} alt @param {string} kind */
function coachNote(alt, kind) {
  if (alt.source === 'ai_selected') return kind === 'simulated' ? 'Vom simulierten KI-Coach (Testbetrieb) aus den Engine-Alternativen gewählt – die Engine hat neu berechnet.' : 'Vom KI-Coach aus den Engine-Alternativen gewählt – die Engine hat neu berechnet.';
  if (!kind) return 'Vorschlag der Engine (KI-Coach aus).';
  return 'KI nicht verwendet – Vorschlag der Engine.';
}
/** @param {string} label @param {any} a @param {any} b */
const diffRow = (label, a, b) => h('div', { class: 'list-row' }, h('span', { class: 'grow' }, label), h('span', { class: a === b ? 'muted' : '' }, a === b ? `${a} (gleich)` : `${a} → ${b}`));

/** @param {number} sessionIndex @param {string} exerciseId */
async function suggestAlternative(sessionIndex, exerciseId) {
  if (U.busy) return;
  const st = eng();
  const plan = st.plan;
  const req = reqOfPlan(plan);
  const ad = coachAdapter();
  const b = binding();
  U.busy = true;
  /** @type {any} */
  let alt = null;
  try { alt = await TE.coachAlternative(ad, plan, req, db(), { sessionIndex, exerciseId }, b); } catch (e) { console.error(e); alt = { ok: false, code: 'ERROR' }; } finally { U.busy = false; }
  if (!alt || !alt.ok) { setMsg('training', 'block', reasonText(alt ? alt.code : 'ERROR'), alt ? alt.code : 'ERROR'); U.rerender(); return; }
  U.rerender();
  const c = alt.preview;
  const newEx = alt.plan.sessions[sessionIndex].exercises.find((/** @type {any} */ e) => e.exerciseId === c.to);
  const oldEx = plan.sessions[sessionIndex].exercises.find((/** @type {any} */ e) => e.exerciseId === c.from);
  const decisionId = newId();
  openSheet('Übung tauschen?', (/** @type {() => void} */ close) => h('div', { class: 'stack', 'data-dialog': 'azm-swap' },
    h('p', {}, h('span', {}, oldEx ? oldEx.name : c.from), ' → ', h('strong', { 'data-code': 'AZM_SWAP_TO' }, newEx ? newEx.name : c.to)),
    h('p', { class: 'small muted', 'data-code': alt.source === 'ai_selected' ? 'AZM_AI_SELECTED' : 'AZM_ENGINE_CHOICE' }, coachNote(alt, ad ? ad.kind : '')),
    h('div', {},
      diffRow('Sätze', c.before.sets, c.after.sets),
      diffRow('Wiederholungen', range(c.before.repRange), range(c.after.repRange)),
      diffRow('RIR', range(c.before.rirRange), range(c.after.rirRange)),
      diffRow('Pause', `${c.before.restSec} s`, `${c.after.restSec} s`),
      diffRow('Minuten (typisch)', c.before.minutesTypical, c.after.minutesTypical)),
    c.historyNotTransferred ? h('p', { class: 'note small' }, 'Der Verlauf der alten Übung wird nicht übertragen; die Last wird neu kalibriert.') : null,
    h('p', { class: 'small muted' }, `Planversion ${st.planVersion} → ${st.planVersion + 1}`),
    h('button', { class: 'btn primary block', 'data-action': 'azm-swap-accept', onclick: () => {
      close();
      const cur = eng();
      const r = /** @type {any} */ (TE.applyCoachSwap(alt.proposal, { accountId: binding().accountId, safetyRevision: binding().safetyRevision, planVersion: String(cur.planVersion), safetyBlocked: !!notice(), plan: cur.plan, req: reqOfPlan(cur.plan), db: db() }, 'accept'));
      if (!r.applied) {
        // Bereits übernommen (gleiche Entscheidung) → Integrationsschicht liefert den idempotenten Befund.
        if (cur.appliedDecisionIds.includes(decisionId)) { setMsg('training', 'block', reasonText('PROPOSAL_ALREADY_APPLIED'), 'PROPOSAL_ALREADY_APPLIED'); U.rerender(); return; }
        setMsg('training', 'block', reasonText(r.code), r.code); U.rerender(); return;
      }
      const { revisionNote: _n, ...next } = r.plan;
      applyChange('swap', { ...next, azmRequest: cur.plan.azmRequest }, decisionId, 'training');
    } }, 'Tausch übernehmen'),
    h('button', { class: 'btn block', 'data-action': 'azm-swap-reject', onclick: () => { close(); setMsg('training', 'block', reasonText('REJECTED_BY_USER'), 'REJECTED_BY_USER'); U.rerender(); } }, 'Ablehnen')));
}

// ───────────────────────── Einheit erfassen (Exposition) ─────────────────────────
/** Vergleichsprotokoll einer Planübung (wie swapExercise in planner.js). @param {any} e */
function protocolOf(e) {
  const src = db().byId(e.exerciseId);
  if (!src) return null;
  return { exerciseId: e.exerciseId, variantVersion: src.variantVersion, equipmentInstance: 'default', loadSemantics: src.load.semantics, unit: src.load.unit || 'none',
    sideContext: src.movement.sideMode, protocolVersion: TE.POLICY_VERSION, sets: e.sets, targetKind: 'reps', repMin: e.repRange[0], repMax: e.repRange[1], targetRir: e.targetRir ?? e.rirRange[0], restSec: e.restSec, orderSlot: e.slotId, rirMin: e.rirRange[0] };
}
const SEL = (/** @type {string} */ f, /** @type {[string, string][]} */ opts, /** @type {string} */ val) => h('select', { class: 'text-input', 'data-f': f }, opts.map(([v, l]) => h('option', { value: v, ...(v === val ? { selected: true } : {}) }, l)));

/** @param {any} plan @param {number} si @param {any} e */
function openLog(plan, si, e) {
  const proto = protocolOf(e);
  if (!proto) { setMsg('training', 'block', 'Übung nicht im Katalog – Erfassung nicht möglich.', 'EXERCISE_UNKNOWN'); U.rerender(); return; }
  const date = h('input', { class: 'text-input', type: 'date', 'data-f': 'date', value: localDate() });
  const restOk = h('input', { type: 'checkbox', 'data-f': 'restAsPlanned', checked: true });
  // C-163: Ende der Einheit nur, wenn der Nutzer es angibt (für das Check-in danach, 0–24 h). Nie geschätzt.
  const endTime = h('input', { class: 'text-input', type: 'time', 'data-f': 'endTime', value: '' });
  const err = h('p', { class: 'warnbox small', hidden: true, 'data-code': 'AZM_LOG_INVALID' });
  const rows = Array.from({ length: e.sets }, (_, i) => h('div', { class: 'stack', 'data-set': String(i) },
    h('div', { class: 'small muted' }, `Satz ${i + 1}`),
    h('div', { class: 'row', style: 'gap:8px' },
      h('label', { class: 'field grow' }, h('span', { class: 'small muted' }, 'Wdh.'), h('input', { class: 'text-input', type: 'text', inputmode: 'numeric', 'data-f': 'reps', value: String(e.repRange[1]) })),
      h('label', { class: 'field grow' }, h('span', { class: 'small muted' }, proto.unit === 'kg' || proto.unit === 'lb' ? `Last (${proto.unit})` : 'Last'), h('input', { class: 'text-input', type: 'text', inputmode: 'decimal', 'data-f': 'load', value: e.load && typeof e.load.value === 'number' ? kg(e.load.value) : '' })),
      h('label', { class: 'field grow' }, h('span', { class: 'small muted' }, 'RIR'), SEL('rir', [['', 'unbekannt'], ['0', '0'], ['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5+']], String(e.targetRir ?? '')))),
    h('div', { class: 'azm-grid' },
      h('label', { class: 'field grow' }, h('span', { class: 'small muted' }, 'RIR-Sicherheit'), SEL('conf', [['', 'keine Angabe'], ['low', 'niedrig'], ['medium', 'mittel'], ['high', 'hoch']], 'medium')),
      h('label', { class: 'field grow' }, h('span', { class: 'small muted' }, 'Schmerz'), SEL('pain', [['none_confirmed', 'nein'], ['present', 'ja'], ['unknown', 'unklar']], 'unknown')),
      h('label', { class: 'field grow' }, h('span', { class: 'small muted' }, 'Technik'), SEL('tech', [['confirmed', 'ok'], ['unsure', 'unsicher']], 'confirmed')),
      // C-174: Muskelversagen ausdrücklich erfragen; „unklar“ = unbekannt (null), nie als „nein“ erfunden.
      h('label', { class: 'field grow' }, h('span', { class: 'small muted' }, 'Muskelversagen'), SEL('failure', [['false', 'nein'], ['true', 'ja'], ['', 'unklar']], 'false')))));
  openSheet(`Einheit erfassen: ${e.name}`, (/** @type {() => void} */ close) => h('div', { class: 'stack', 'data-dialog': 'azm-log' },
    h('p', { class: 'small muted' }, `Geplant: ${e.sets} × ${range(e.repRange)} Wdh. · RIR ${range(e.rirRange)} · Pause ${e.restSec} s. Trag ein, was du tatsächlich gemacht hast.`),
    h('label', { class: 'field' }, h('span', { class: 'small muted' }, 'Datum'), date),
    rows,
    h('label', { class: 'row small', style: 'gap:8px' }, restOk, `Pausen wie geplant (${e.restSec} s)`),
    h('label', { class: 'field' }, h('span', { class: 'small muted' }, 'Ende der Einheit (Uhrzeit, freiwillig – für das Check-in danach)'), endTime),
    h('p', { class: 'small muted' }, 'Schmerz „ja“ sperrt automatische Steigerungen für diese Übung. Bei Schmerzen bitte den Sicherheitsablauf nutzen.'),
    err,
    h('button', { class: 'btn primary block', 'data-action': 'azm-log-save', onclick: () => {
      const day = /** @type {HTMLInputElement} */ (date).value;
      const sets = rows.map((row, i) => {
        const v = (/** @type {string} */ f) => /** @type {HTMLInputElement} */ (row.querySelector(`[data-f="${f}"]`)).value.trim();
        const rir = v('rir');
        return { kind: 'work', reps: Number(v('reps')), load: v('load') === '' ? (proto.unit === 'kg' || proto.unit === 'lb' ? NaN : 0) : Number(v('load').replace(',', '.')),
          rir: rir === '' ? null : Number(rir), ...(rir === '5' ? { rirAtLeast: true } : {}), ...(v('conf') ? { rirConfidence: v('conf') } : {}),
          technique: v('tech'), pain: v('pain'), restSec: i === 0 ? null : (/** @type {HTMLInputElement} */ (restOk).checked ? e.restSec : null), failure: v('failure') === '' ? null : v('failure') === 'true' };
      });
      const st = eng();
      const kind = plan.phase === 'deload' ? 'deload' : plan.phase === 'reentry' ? 'reentry' : 'regular';
      const et = /** @type {HTMLInputElement} */ (endTime).value;
      const endMs = et && TE.isCalendarDate(day) ? new Date(`${day}T${et}:00`).getTime() : null;
      const x = { exposureId: `x-${newId()}`, sessionId: `azm-s${si}-${day}`, performedOn: day, kind, status: 'completed', revision: 1, protocol: proto, sets, planVersion: st.planVersion,
        ...(endMs !== null && Number.isFinite(endMs) ? { endedAt: new Date(endMs).toISOString() } : {}) };
      const issues = TE.validateExposure(x);
      const future = day > localDate() || (endMs !== null && endMs > Date.now());
      if (issues.length || future) {
        err.hidden = false;
        err.textContent = future ? 'Datum oder Uhrzeit liegt in der Zukunft.' : `Bitte prüfen: ${issues.map((f) => (/reps/.test(f) ? 'Wiederholungen' : /load/.test(f) ? 'Last' : /performedOn/.test(f) ? 'Datum' : /failure/.test(f) ? 'Muskelversagen' : f)).filter((t, i, a) => a.indexOf(t) === i).join(', ')}`;
        return;
      }
      close();
      setEngineState({ ...st, exposures: [...st.exposures, x].slice(-500) });
      setMsg('training', 'ok', `Erfasst: ${e.name} (${sets.length} Sätze)`, 'EXPOSURE_SAVED');
      U.rerender();
    } }, 'Speichern'),
    h('button', { class: 'btn block', onclick: close }, 'Abbrechen')));
}

// ───────────────────────── Cardio ─────────────────────────
// Entwurf (Texte): Cardio-Planung, -Erfassung (C-164) und -Steigerung. Nur leicht/moderat kontinuierlich (Engine sperrt HIIT/SIT).
function cardioForm(/** @type {any} */ plan) {
  if (!U.cardio) U.cardio = plan && isObj(plan.cardio) ? { preference: plan.cardio.preference, mainMinutes: plan.cardio.mainMinutes, intent: plan.cardio.intent, budget: plan.cardio.budget, progressionOptIn: plan.cardio.progressionOptIn === true } : { preference: 'included', mainMinutes: 20, intent: 'moderate', budget: 90, progressionOptIn: false };
  return U.cardio;
}
/**
 * C-164: Startzeit der Slots aus den eigenen Trainings (Median der Startzeiten der letzten 10 Einheiten, auf 15 Min gerundet).
 * Die App kennt keine ausdrücklich gewählte Trainingszeit (die Erinnerungszeit ist keine Trainingszeit). Ohne mindestens drei
 * eigene Einheiten bleibt es bei der ausdrücklich gekennzeichneten Annahme 18:00.
 */
export function usualStart() {
  const ss = (Array.isArray(app().sessions) ? app().sessions : []).filter((/** @type {any} */ s) => s && typeof s.start === 'number' && Number.isFinite(s.start)).slice(-10);
  if (ss.length < 3) return { time: '18:00', source: 'assumption', count: ss.length };
  const m = ss.map((/** @type {any} */ s) => { const d = new Date(s.start); return d.getHours() * 60 + d.getMinutes(); }).sort((/** @type {number} */ a, /** @type {number} */ b) => a - b);
  const r = (Math.round(m[Math.floor(m.length / 2)] / 15) * 15) % (24 * 60);
  return { time: `${pad(Math.floor(r / 60))}:${pad(r % 60)}`, source: 'history', count: ss.length };
}
/** @param {any} plan @param {any} cf */
function concurrentReq(plan, cf) {
  const req = reqOfPlan(plan);
  const start = usualStart().time;
  const slots = req.trainingDays.map((/** @type {number} */ d) => ({ slotId: `azm-d${d}`, weekday: d, localStart: start, budgetMinutes: cf.budget, budgetKind: 'flexible', allowedBlocks: ['strength', 'cardio'], confirmed: true }));
  return { ...req, planRevision: `plan-${eng().planVersion}`, cardio: { preference: cf.preference, priority: 'strength', intent: cf.intent, mainMinutes: cf.mainMinutes, baselineSource: 'user_chosen', slots } };
}
/** Hinweis zur Startzeit (eigene Daten oder Annahme). */
function slotTimeNote() {
  const u = usualStart();
  return h('p', { class: 'small muted', 'data-code': 'AZM_SLOT_TIME', 'data-source': u.source },
    u.source === 'history' ? `Startzeit ${u.time} Uhr – aus deinen letzten ${u.count} Trainings.` : `Annahme: Start ${u.time} Uhr – noch zu wenige eigene Trainingszeiten bekannt.`);
}
/** @param {any} st */
/** Training-Tab (Beta 15.12.): Ausdauer nur noch erfassen; Einstellungen stehen im Profil. @param {any} st */
function cardioTrainCard(st) {
  const cur = isObj(st.plan.cardio) ? st.plan.cardio : null;
  if (!cur || cur.preference === 'none') return null;
  return h('div', { class: 'card stack', 'data-code': 'AZM_CARDIO_TRAIN' },
    h('div', { class: 'group-label' }, 'Ausdauer (Cardio)'),
    h('p', { class: 'small', 'data-main': String(cur.mainMinutes) }, `${cur.mainMinutes} Min ${cur.intent === 'easy' ? 'locker' : 'moderat'} an Trainingstagen · ändern im Profil`),
    cardioLogSection(st), msgEl('cardio'));
}
/** Profil: Ausdauer-Einstellungen ändern (ohne Erfassen). @param {any} st */
function cardioCard(st) {
  const cf = cardioForm(st.plan);
  const set = (/** @type {any} */ p) => { U.cardio = { ...cf, ...p }; U.rerender(); };
  const w = /** @type {any} */ (TE.buildConcurrentWeekPlan(concurrentReq(st.plan, cf), db()));
  const cur = isObj(st.plan.cardio) ? st.plan.cardio : null;
  return h('div', { class: 'card stack', 'data-code': 'AZM_CARDIO' },
    h('div', { class: 'group-label' }, 'Ausdauer (Cardio)'),
    cur ? h('p', { class: 'small', 'data-code': 'AZM_CARDIO_CURRENT', 'data-main': String(cur.mainMinutes) }, cur.preference === 'none' ? 'Im Plan: kein Cardio.' : `Im Plan: ${cur.mainMinutes} Min ${cur.intent === 'easy' ? 'locker' : 'moderat'} an Trainingstagen.`) : null,
    h('div', { class: 'chips' }, chip('kein Cardio', cf.preference === 'none', () => set({ preference: 'none' }), { 'data-cardio-pref': 'none' }), chip('an Trainingstagen', cf.preference === 'included', () => set({ preference: 'included' }), { 'data-cardio-pref': 'included' })),
    cf.preference === 'none' ? null : h('div', { class: 'stack' },
      h('div', { class: 'small muted' }, 'Hauptteil (Minuten)'),
      h('div', { class: 'chips' }, [10, 15, 20, 30].map((m) => chip(String(m), cf.mainMinutes === m, () => set({ mainMinutes: m })))),
      h('div', { class: 'small muted' }, 'Intensität'),
      h('div', { class: 'chips' }, chip('locker', cf.intent === 'easy', () => set({ intent: 'easy' })), chip('moderat', cf.intent === 'moderate', () => set({ intent: 'moderate' }))),
      h('div', { class: 'small muted' }, 'Zeitbudget je Trainingstag (Kraft + Ausdauer)'),
      h('div', { class: 'chips' }, [60, 75, 90, 120].map((m) => chip(`${m} Min`, cf.budget === m, () => set({ budget: m })))),
      h('div', { class: 'chips' }, chip(cf.progressionOptIn ? 'Dauer steigern, wenn es gut läuft: ja' : 'Dauer steigern, wenn es gut läuft: nein', cf.progressionOptIn === true, () => set({ progressionOptIn: !cf.progressionOptIn }), { 'data-cardio-optin': cf.progressionOptIn ? '1' : '0' })),
      slotTimeNote()),
    !w.ok ? h('p', { class: 'warnbox small', 'data-code': 'AZM_CARDIO_BLOCKED', 'data-reason': w.code }, reasonText(w.code === 'STRENGTH_PLAN_FAILED' && w.strengthCode ? w.strengthCode : w.code)) : h('div', { class: 'stack' },
      h('div', {}, w.days.map((/** @type {any} */ d) => h('div', { class: 'list-row small', 'data-day-kind': d.kind }, h('span', { class: 'date' }, DAYS[d.weekday]), h('span', { class: 'grow' }, DAY_KIND[d.kind] || d.kind)))),
      ...(w.slots || []).map((/** @type {any} */ s) => h('p', { class: 'small muted' }, `${DAYS[s.weekday]}: ${s.minutes.typical} Min (lang ${s.minutes.long}) von ${s.budgetMinutes} Min · ${SLOT_STATUS[s.status] || s.status}`)),
      w.modality ? h('p', { class: 'small' }, `Ausdauerform: ${w.modality.name}${w.modality.simulated ? ' (simuliert)' : ''} · Steuerung über Sprechtest und Anstrengung (0–10), keine Pulsvorgabe, keine Energieangaben.`) : null,
      h('button', { class: 'btn block', 'data-action': 'azm-cardio-open', disabled: U.busy, onclick: () => openCardio(w, cf) }, 'Ausdauer übernehmen')),
    msgEl('cardio'));
}
/** Ausdauerteil für den Plan. @param {any} w @param {any} cf @param {any} prev */
function cardioOf(w, cf, prev) {
  return { preference: cf.preference, mainMinutes: cf.mainMinutes, intent: cf.intent, budget: cf.budget, progressionOptIn: cf.progressionOptIn === true, modality: w.modality || null, blocks: w.cardioBlocks || [], slots: w.slots || [], days: w.days || [],
    slotStart: usualStart(), appliedProposalIds: Array.isArray(prev.appliedProposalIds) ? prev.appliedProposalIds : [] };
}
/** @param {any} w @param {any} cf */
function openCardio(w, cf) {
  const decisionId = newId();
  const st = eng();
  openSheet('Ausdauer übernehmen?', (/** @type {() => void} */ close) => h('div', { class: 'stack', 'data-dialog': 'azm-cardio' },
    h('p', {}, cf.preference === 'none' ? 'Kein Cardio im Plan.' : `${cf.mainMinutes} Min ${cf.intent === 'easy' ? 'locker' : 'moderat'} an ${(w.slots || []).length} Trainingstagen, nach dem Krafttraining.`),
    h('p', { class: 'small muted' }, 'Keine zusätzlichen Trainingstage. Die Krafteinheiten bleiben unverändert.'),
    cf.preference === 'none' ? null : h('p', { class: 'small muted' }, cf.progressionOptIn ? 'Steigerung: nach zwei passenden Einheiten wird eine etwas längere Dauer vorgeschlagen (nur mit Bestätigung).' : 'Steigerung: aus – die Dauer bleibt.'),
    h('p', { class: 'small muted' }, `Planversion ${st.planVersion} → ${st.planVersion + 1}`),
    h('button', { class: 'btn primary block', 'data-action': 'azm-cardio-accept', onclick: () => {
      close();
      const cur = eng();
      const prev = isObj(cur.plan.cardio) ? cur.plan.cardio : {};
      applyChange('cardio', { ...cur.plan, cardio: cardioOf(w, cf, prev) }, decisionId, 'cardio');
    } }, 'Übernehmen'),
    h('button', { class: 'btn block', 'data-action': 'azm-cardio-reject', onclick: () => { close(); setMsg('cardio', 'block', reasonText('REJECTED_BY_USER'), 'REJECTED_BY_USER'); U.rerender(); } }, 'Ablehnen')));
}

// ───────────────────────── C-164: Cardio erfassen und Steigerung aus den Logs ─────────────────────────
/** @type {[string, string][]} */
const TALK = [['unknown', 'keine Angabe'], ['easy_talk', 'Unterhaltung leicht möglich'], ['talk_not_sing', 'Sprechen ja, Singen nein'], ['few_words', 'nur wenige Worte']];
/** @type {[string, string][]} */
const LOG_STATUS = [['completed', 'vollständig'], ['partial', 'teilweise'], ['stopped', 'abgebrochen'], ['skipped', 'ausgelassen']];
/** @type {[string, string][]} */
const SYMPTOM = [['unknown', 'keine Angabe'], ['explicit_none', 'keine'], ['reported', 'ja'], ['unsure', 'unsicher']];
/** @type {[string, string][]} */
const TOLERANCE = [['unknown', 'keine Angabe'], ['as_planned', 'wie geplant'], ['harder_than_planned', 'schwerer als geplant'], ['poor', 'schlecht']];
/** @type {[string, string][]} */
const FATIGUE = [['', 'keine Angabe'], ['false', 'nein'], ['true', 'ja']];
const cardioLogs = () => eng().cardioLogs.filter((/** @type {any} */ l) => TE.validateCardioLog(l).length === 0);
/** Hauptteil eines Blocks. @param {any} b */
const mainSeg = (b) => (b.segments || []).find((/** @type {any} */ x) => x.kind === 'work') || null;

/** Steigerungs-Kontext für einen Block (Engine prüft Sicherheit, Bereitschaft, Phase, Logs, Zeitbudget). @param {any} plan @param {any} block */
function cardioProgCtx(plan, block) {
  const slot = (plan.cardio.slots || []).find((/** @type {any} */ x) => x.slotId === block.slotId) || null;
  const ss = slot ? plan.sessions.find((/** @type {any} */ x) => x.weekday === slot.weekday) : null;
  const pre = todaysCheckin();
  const rd = pre ? assess(pre) : /** @type {any} */ (TE.assessReadiness({ safety: previewSafety(), phase: plan.phase || 'regular', session: { sessionId: 'azm-cardio', plannedStart: new Date().toISOString() }, safetyReports: [] }));
  const sec = (/** @type {any} */ v) => (Number.isFinite(v) ? Math.round(v) : null);
  return { safety: previewSafety(), readinessDecision: rd.decision, safetyReports: [], phase: plan.phase || 'regular', block, progressionOptIn: plan.cardio.progressionOptIn === true,
    // Nur Logs dieser Planrevision: nach einer übernommenen Steigerung beginnt die Zählung neu (keine alten Einheiten als Grundlage).
    logs: cardioLogs().filter((/** @type {any} */ l) => l.planRevision === block.planRevision), asOf: localDate(), planRevision: block.planRevision, profileRevision: String(eng().safetyRevision ?? 'lokal'),
    time: { budgetSec: slot ? slot.budgetMinutes * 60 : null, kind: slot ? slot.budgetKind : null, otherTypicalSec: ss && ss.timeline && ss.timeline.seconds ? sec(ss.timeline.seconds.typical) : null, otherLongSec: ss && ss.timeline && ss.timeline.seconds ? sec(ss.timeline.seconds.long) : null } };
}

/** @param {any} st */
function cardioLogSection(st) {
  const c = st.plan.cardio;
  const blocks = c.preference === 'none' ? [] : (Array.isArray(c.blocks) ? c.blocks : []);
  if (!blocks.length) return null;
  const logs = cardioLogs();
  const decs = blocks.map((/** @type {any} */ b) => ({ b, d: /** @type {any} */ (TE.proposeCardioProgression(cardioProgCtx(st.plan, b))) }));
  const hit = decs.find((/** @type {any} */ x) => x.d.code === 'PROPOSE_DURATION_INCREASE') || decs[0];
  const slotOf = (/** @type {any} */ b) => (c.slots || []).find((/** @type {any} */ x) => x.slotId === b.slotId);
  return h('div', { class: 'stack', 'data-code': 'AZM_CARDIO_LOG' },
    h('div', { class: 'small muted' }, 'Geplante Ausdauer erfassen'),
    h('div', {}, blocks.map((/** @type {any} */ b) => h('div', { class: 'list-row small', 'data-cardio-block': b.blockId },
      h('span', { class: 'grow' }, `${slotOf(b) ? DAYS[slotOf(b).weekday] : b.slotId}: ${mins(mainSeg(b) ? mainSeg(b).durationSec : 0)} Min`),
      h('button', { class: 'btn small', 'data-action': 'azm-cardio-log', onclick: () => openCardioLog(st.plan, b) }, 'Erfassen')))),
    logs.length ? h('div', { 'data-code': 'AZM_CARDIO_LOGS' }, logs.slice(-3).map((/** @type {any} */ l) => h('div', { class: 'list-row small' },
      h('span', { class: 'date' }, l.localDate.split('-').reverse().slice(0, 2).join('.') + '.'),
      h('span', { class: 'grow' }, l.status === 'skipped' ? 'ausgelassen' : `${mins((l.actualSegments.find((/** @type {any} */ x) => x.plannedId === 's2') || { durationSec: 0 }).durationSec)} Min Hauptteil · ${(LOG_STATUS.find(([k]) => k === l.status) || ['', l.status])[1]}`)))) : null,
    h('p', { class: 'small', 'data-code': 'AZM_CARDIO_PROG', 'data-decision': hit.d.code }, hit.d.explanation.join(' ')),
    hit.d.code === 'PROPOSE_DURATION_INCREASE' ? h('button', { class: 'btn primary block', 'data-action': 'azm-cardio-prog-open', disabled: U.busy, onclick: () => openCardioProg(hit.b, hit.d) },
      `Vorschlag ansehen: ${mins(hit.d.proposal.changes.workDurationSec.from)} → ${mins(hit.d.proposal.changes.workDurationSec.to)} Min`) : null,
    msgEl('cardiolog'));
}

/** @param {any} plan @param {any} block */
export function openCardioLog(plan, block, where = 'cardiolog') {
  const main = mainSeg(block);
  if (!main) return;
  const pool = /** @type {any} */ (TE.cardioModalities(db(), reqOfPlan(plan))).pool || [];
  /** @type {[string, string][]} */
  const mods = [[block.modalityId, (db().byId(block.modalityId) || { names: { de: block.modalityId } }).names.de + ' (geplant)'],
    ...pool.filter((/** @type {any} */ m) => m.exerciseId !== block.modalityId).map((/** @type {any} */ m) => /** @type {[string, string]} */ ([m.exerciseId, m.names.de]))];
  const f = {
    date: h('input', { class: 'text-input', type: 'date', 'data-f': 'date', value: localDate() }),
    start: h('input', { class: 'text-input', type: 'time', 'data-f': 'start', value: '' }),
    minutes: h('input', { class: 'text-input', type: 'text', inputmode: 'numeric', 'data-f': 'minutes', value: String(mins(main.durationSec)) }),
    warm: h('input', { type: 'checkbox', 'data-f': 'warm', checked: true }),
    status: SEL('status', LOG_STATUS, 'completed'), modality: SEL('modality', mods, block.modalityId), talk: SEL('talk', TALK, 'unknown'),
    effort: SEL('effort', [['', 'keine Angabe'], ...Array.from({ length: 11 }, (_, i) => /** @type {[string, string]} */ ([String(i), String(i)]))], ''),
    symptom: SEL('symptom', SYMPTOM, 'unknown'), tolerance: SEL('tolerance', TOLERANCE, 'unknown'), fatigue: SEL('fatigue', FATIGUE, ''),
  };
  const err = h('p', { class: 'warnbox small', hidden: true, 'data-code': 'AZM_CARDIO_LOG_INVALID' });
  const field = (/** @type {string} */ l, /** @type {any} */ el) => h('label', { class: 'field' }, h('span', { class: 'small muted' }, l), el);
  const val = (/** @type {any} */ el) => /** @type {HTMLInputElement} */ (el).value.trim();
  openSheet('Ausdauer erfassen', (/** @type {() => void} */ close) => h('div', { class: 'stack', 'data-dialog': 'azm-cardio-log' },
    h('p', { class: 'small muted' }, `Geplant: ${mins(main.durationSec)} Min ${main.intensity === 'easy' ? 'locker' : 'moderat'} (Hauptteil). Trag ein, was du tatsächlich gemacht hast.`),
    field('Datum', f.date), field('Beginn (Uhrzeit)', f.start), field('Status', f.status), field('Ausdauerform', f.modality), field('Hauptteil (Minuten)', f.minutes),
    h('label', { class: 'row small', style: 'gap:8px' }, f.warm, `Auf- und Abwärmen wie geplant (je ${mins(TE.CARDIO_DEV_H.warmupSec)} Min)`),
    field('Sprechtest im Hauptteil', f.talk), field('Anstrengung (0–10)', f.effort), field('Beschwerden (z. B. Schmerz, Schwindel)', f.symptom),
    field('Wie lief es?', f.tolerance), field('Störende Ermüdung danach?', f.fatigue),
    h('p', { class: 'small muted' }, 'Keine Puls- oder Kalorienangaben nötig. Bei Beschwerden bitte den Sicherheitsablauf nutzen.'),
    err,
    h('button', { class: 'btn primary block', 'data-action': 'azm-cardio-log-save', onclick: () => {
      const day = val(f.date); const status = val(f.status); const skipped = status === 'skipped';
      const modalityId = val(f.modality);
      const talk = val(f.talk); const eff = val(f.effort);
      const effort = eff === '' ? null : { scaleId: 'aerobic_effort_0_10', value: Number(eff) };
      const cls = /** @type {any} */ (TE.classifyIntensity({ talkTest: talk, ...(effort ? { effort } : {}) }));
      const m = Number(val(f.minutes));
      /** @type {any[]} */
      const segs = [];
      const warm = /** @type {HTMLInputElement} */ (f.warm).checked;
      if (warm) segs.push({ plannedId: 's1', kind: 'warmup', durationSec: TE.CARDIO_DEV_H.warmupSec, intensity: 'easy', active: true });
      segs.push({ plannedId: 's2', kind: 'work', durationSec: Number.isInteger(m) ? m * 60 : NaN, intensity: cls.intent, active: true });
      if (warm) segs.push({ plannedId: 's3', kind: 'cooldown', durationSec: TE.CARDIO_DEV_H.cooldownSec, intensity: 'easy', active: true });
      const st0 = val(f.start);
      const startMs = st0 && TE.isCalendarDate(day) ? new Date(`${day}T${st0}:00`).getTime() : NaN;
      const total = segs.reduce((n, x) => n + (Number.isFinite(x.durationSec) ? x.durationSec : 0), 0);
      const fat = val(f.fatigue);
      const log = { logId: `cl-${newId()}`, blockId: block.blockId, protocolId: `${modalityId}|${main.intensity}|continuous`, modalityId, planRevision: block.planRevision, slotId: block.slotId,
        localDate: day, status, phase: plan.phase === 'deload' || plan.phase === 'reentry' ? plan.phase : 'regular', revision: 1, confirmed: true,
        ...(skipped ? {} : {
          startedAt: Number.isFinite(startMs) ? new Date(startMs).toISOString() : '', endedAt: Number.isFinite(startMs) ? new Date(startMs + total * 1000).toISOString() : '',
          actualSegments: segs, talkTest: talk, ...(effort ? { mainEffort: effort } : {}), symptomStatus: val(f.symptom), tolerance: val(f.tolerance), disruptiveFatigue: fat === '' ? null : fat === 'true',
        }) };
      const issues = TE.validateCardioLog(log);
      const future = day > localDate() || (Number.isFinite(startMs) && startMs > Date.now());
      if (issues.length || future) {
        err.hidden = false;
        err.textContent = future ? 'Datum oder Uhrzeit liegt in der Zukunft.' : `Bitte prüfen: ${issues.map((x) => (/startedAt/.test(x) ? 'Beginn (Uhrzeit)' : /actualSegments/.test(x) ? 'Minuten' : /localDate/.test(x) ? 'Datum' : x)).join(', ')}`;
        return;
      }
      close();
      const cur = eng();
      setEngineState({ ...cur, cardioLogs: [...cur.cardioLogs, log].slice(-300) });
      setMsg(where, log.symptomStatus === 'reported' || log.symptomStatus === 'unsure' ? 'block' : 'ok',
        log.symptomStatus === 'reported' || log.symptomStatus === 'unsure' ? 'Erfasst. Beschwerden gemeldet – bitte den Sicherheitsablauf nutzen. Keine Steigerung.' : `Erfasst: Ausdauer ${skipped ? 'ausgelassen' : `${m} Min Hauptteil`}`, 'CARDIO_LOG_SAVED');
      U.rerender();
    } }, 'Speichern'),
    h('button', { class: 'btn block', onclick: close }, 'Abbrechen')));
}

/** Steigerung der Cardio-Dauer übernehmen (erneute Prüfung, dann neue Planversion). @param {any} block @param {any} dec */
function openCardioProg(block, dec) {
  const decisionId = newId();
  const ch = dec.proposal.changes.workDurationSec;
  openSheet('Ausdauer verlängern?', (/** @type {() => void} */ close) => h('div', { class: 'stack', 'data-dialog': 'azm-cardio-prog' },
    h('p', {}, `Hauptteil ${mins(ch.from)} → ${mins(ch.to)} Min bei gleicher Intensität`),
    h('p', { class: 'small' }, dec.explanation.join(' ')),
    h('p', { class: 'small muted' }, `Grundlage: ${dec.proposal.evidenceLogIds.length} passende Einheiten. Die Zählung beginnt danach neu.`),
    h('button', { class: 'btn primary block', 'data-action': 'azm-cardio-prog-accept', onclick: () => {
      close();
      const cur = eng();
      const c = cur.plan && isObj(cur.plan.cardio) ? cur.plan.cardio : null;
      if (!c) return;
      const r = /** @type {any} */ (TE.applyCardioProposal(dec.proposal, { planRevision: block.planRevision, profileRevision: String(cur.safetyRevision ?? 'lokal'), appliedProposalIds: c.appliedProposalIds || [], safety: previewSafety() }, 'accept'));
      if (!r.applied) { setMsg('cardiolog', 'block', reasonText(r.code === 'CARDIO_SAFETY_REVIEW' ? 'CARDIO_SAFETY_REVIEW_APPLY' : r.code), r.code); U.rerender(); return; }
      const cf = { preference: c.preference, mainMinutes: Math.round(r.newWorkDurationSec / 60), intent: c.intent, budget: c.budget, progressionOptIn: c.progressionOptIn === true };
      const w = /** @type {any} */ (TE.buildConcurrentWeekPlan(concurrentReq(cur.plan, cf), db()));
      if (!w.ok) { setMsg('cardiolog', 'block', reasonText(w.code), w.code); U.rerender(); return; }
      const cardio = { ...c, mainMinutes: cf.mainMinutes, modality: w.modality || null, blocks: w.cardioBlocks || [], slots: w.slots || [], days: w.days || [], slotStart: usualStart(),
        appliedProposalIds: [...(c.appliedProposalIds || []), dec.proposal.proposalId].slice(-50) };
      U.cardio = null;
      applyChange('cardio', { ...cur.plan, cardio }, decisionId, 'cardiolog');
    } }, 'Übernehmen'),
    h('button', { class: 'btn block', 'data-action': 'azm-cardio-prog-reject', onclick: () => { close(); setMsg('cardiolog', 'block', `Abgelehnt – Dauer bleibt ${mins(ch.from)} Min.`, 'REJECTED_BY_USER'); U.rerender(); } }, 'Ablehnen')));
}

// ───────────────────────── Anpassungen (Entlastung, Wiedereinstieg) ─────────────────────────
// Entwurf (Texte). C-163: Der Deload-Detektor erhält die gespeicherten Expositionen UND Post-Check-ins (state.azmEngine.checkins);
// Zeitpunkte der Einheit stammen nur aus echten Angaben (App-Session-Ende bzw. freiwillige Uhrzeit beim Erfassen), nie geschätzt.
/** Kraft-Einheiten aus erfassten Expositionen (für den Deload-Detektor). */
function sessionsFromExposures() {
  /** @type {Map<string, any>} */
  const by = new Map();
  for (const x of exposures()) {
    if (!x.sessionId) continue;
    const s = by.get(x.sessionId) || { sessionId: x.sessionId, domain: 'strength', localDate: x.performedOn, mode: x.kind === 'regular' ? 'regular' : x.kind, status: 'completed', painOrSafetyEvent: false };
    if (typeof x.startedAt === 'string' && (!s.startedAt || x.startedAt < s.startedAt)) s.startedAt = x.startedAt;
    if (typeof x.endedAt === 'string' && (!s.endedAt || x.endedAt > s.endedAt)) s.endedAt = x.endedAt;
    if (x.status !== 'completed') s.status = x.status;
    const sets = x.sets || [];
    if (sets.some((/** @type {any} */ t) => t.pain === 'present')) s.painOrSafetyEvent = true;
    else if (s.painOrSafetyEvent === false && sets.some((/** @type {any} */ t) => t.pain === 'unknown')) s.painOrSafetyEvent = null;
    by.set(x.sessionId, s);
  }
  return [...by.values()];
}
/** Letztes Training: erfasste Expositionen und bestehende Trainingshistorie der App. */
function lastTrainingDate() {
  const dates = exposures().map((/** @type {any} */ x) => x.performedOn);
  for (const s of Array.isArray(app().sessions) ? app().sessions : []) if (s && typeof s.start === 'number') dates.push(localDate(new Date(s.end || s.start)));
  return dates.length ? dates.sort().pop() : null;
}
/** @type {Record<string, string>} */
const DELOAD_CODE = { NO_DELOAD_CANDIDATE: 'Kein Entlastungsbedarf erkennbar.', RECOVERY_REVIEW: 'Daten reichen für eine Entlastungsempfehlung nicht aus (z. B. fehlende Angaben nach der Einheit). Nichts wird automatisch geändert.', SAFETY_REVIEW_FIRST: 'Schmerz oder Sicherheitsmeldung erfasst – zuerst den Sicherheitsablauf nutzen. Kein Entlastungsvorschlag.',
  LOCAL_REVIEW_FIRST: 'Wiederholte Ermüdung nur in einzelnen Muskeln gemeldet – bitte zuerst die betroffenen Übungen prüfen. Kein Vorschlag für die ganze Woche.',
  REVIEW_SCOPE_UNCLEAR: 'Wiederholte Ermüdung gemeldet, aber unklar ob lokal oder allgemein – bitte prüfen. Nichts wird automatisch geändert.' };

/** Plan mit reduzierten Einheiten (Deload/Wiedereinstieg) überlagern. @param {any} plan @param {any[]} reduced @param {string} phase */
function overlay(plan, reduced, phase) {
  return { ...plan, phase, sessions: plan.sessions.map((/** @type {any} */ s, /** @type {number} */ i) => {
    const r = reduced.find((x) => x.index === s.index) || reduced[i];
    if (!r) return s;
    return { ...s, exercises: s.exercises.map((/** @type {any} */ e) => { const x = r.exercises.find((/** @type {any} */ y) => y.exerciseId === e.exerciseId); return x ? { ...e, sets: x.sets, rirRange: x.rirRange, targetRir: x.rirRange[0], load: x.load } : e; }),
      timeline: r.minutesAfter ? { ...s.timeline, minutes: r.minutesAfter } : s.timeline };
  }) };
}
/** Regulärer Ausgangsplan (ohne Metadaten der reduzierten Phase). @param {any} plan */
const regularOf = (plan) => { const { basePlan: _b, phaseRestore: _r, phaseStartedOn: _s, phaseEnded: _e, phaseDurationDays: _d, ...rest } = plan; return rest; };
/**
 * C-174: Statt des vollständigen Regulärplans (vorher basePlan = doppelte Plangröße) nur die Werte speichern, die die reduzierte
 * Phase überlagert: Sätze, Reserve (RIR) je Übung und die Zeit je Einheit. Lasten werden NICHT zurückgesetzt (Engine: keine
 * automatische Rückkehr zur alten Last, DEL-13/REC-29); sie bleiben „prüfen“ bzw. „neu kalibrieren“.
 * @param {any} plan regulärer Plan
 */
export const phaseRestoreOf = (plan) => ({ v: 1, sessions: plan.sessions.map((/** @type {any} */ s) => ({ timeline: s.timeline,
  exercises: s.exercises.map((/** @type {any} */ e) => ({ exerciseId: e.exerciseId, sets: e.sets, rirRange: e.rirRange, targetRir: e.targetRir })) })) });
/**
 * Regulären Plan am Ende einer reduzierten Phase wiederherstellen (ohne Neuplanung). Ältere Stände mit basePlan bleiben lesbar
 * (Sätze/RIR/Zeit aus basePlan, Lasten wie oben). null = nicht wiederherstellbar → „Plan neu erstellen“.
 * @param {any} plan Plan in der Phase
 */
export function restoreRegular(plan) {
  if (!isObj(plan) || !Array.isArray(plan.sessions)) return null;
  const legacy = isObj(plan.basePlan) && plan.basePlan.ok === true && Array.isArray(plan.basePlan.sessions) ? phaseRestoreOf(plan.basePlan) : null;
  const r = legacy || (isObj(plan.phaseRestore) && Array.isArray(plan.phaseRestore.sessions) ? plan.phaseRestore : null);
  if (!r || r.sessions.length !== plan.sessions.length) return null;
  const sessions = plan.sessions.map((/** @type {any} */ s, /** @type {number} */ i) => {
    const rs = r.sessions[i];
    if (!isObj(rs) || !Array.isArray(rs.exercises)) return s;
    return { ...s, ...(isObj(rs.timeline) ? { timeline: rs.timeline } : {}), exercises: s.exercises.map((/** @type {any} */ e) => {
      const x = rs.exercises.find((/** @type {any} */ y) => isObj(y) && y.exerciseId === e.exerciseId);
      // Nach einem Tausch in der Phase gibt es keinen Ausgangswert: Übung bleibt wie im Plan.
      return x ? { ...e, sets: x.sets, rirRange: x.rirRange, targetRir: x.targetRir ?? (Array.isArray(x.rirRange) ? x.rirRange[0] : e.targetRir) } : e;
    }) };
  });
  const next = { ...regularOf(plan), sessions };
  delete next.phase;
  return next;
}
/** Deload-Prüfung aus gespeicherten Daten. @param {any} plan */
function deloadCheck(plan) {
  const consumed = Array.isArray(plan.consumedSessionIds) ? plan.consumedSessionIds : [];
  return /** @type {any} */ (TE.deloadCandidate(sessionsFromExposures(), eng().checkins, localDate(), { exposures: exposures(), safetyReports: [], consumedSessionIds: consumed }));
}

/** @param {any} st */
function adaptCard(st) {
  const plan = st.plan;
  const vb = { planVersion: String(st.planVersion), safetyRevision: String(st.safetyRevision ?? 'lokal') };
  const today = localDate();
  const cand = deloadCheck(plan);
  const general = cand.candidate === true && cand.form === 'GENERAL_DELOAD_OPTION';
  const dl = general && !plan.phase && !notice() ? /** @type {any} */ (TE.planDeload(plan, { ...vb, trigger: cand, durationDays: 7 })) : null;
  const noneCode = cand.candidate && !general ? cand.form : cand.code;
  const last = lastTrainingDate();
  const gap = last ? TE.daysBetween(last, today) : null;
  const needReentry = gap !== null && gap > TE.DEV_H.interruptionDays && !plan.phase;
  const re = needReentry ? /** @type {any} */ (TE.planReentry(plan, { ...vb, lastTrainingDate: /** @type {string} */ (last), asOf: today, safety: previewSafety(), safetyReports: [], readinessConfirmed: U.readyConfirmed })) : null;
  const since = plan.phaseStartedOn && TE.isCalendarDate(plan.phaseStartedOn) ? TE.daysBetween(plan.phaseStartedOn, today) : null;
  return h('div', { class: 'card stack', 'data-code': 'AZM_ADAPT' },
    h('div', { class: 'group-label' }, 'Anpassungen'),
    h('div', { 'data-adapt': 'deload', 'data-candidate': cand.candidate ? '1' : '0' },
      h('h3', {}, 'Entlastungswoche'),
      plan.phase === 'deload' ? h('div', { class: 'stack' },
        h('p', { class: 'small', 'data-code': 'AZM_DELOAD_ACTIVE' }, `Entlastung ist aktiv${since !== null ? ` (seit ${since} Tag${since === 1 ? '' : 'en'})` : ''}. Nach 7 Tagen steht eine Überprüfung an.`),
        h('button', { class: 'btn block', 'data-action': 'azm-deload-end-open', disabled: U.busy, onclick: () => openEndPhase('deload') }, 'Entlastung beenden'))
        : dl && dl.ok ? h('p', { 'data-code': 'AZM_DELOAD_OFFER' }, `Vorschlag der Engine: 7 Tage leichter · Arbeitssätze pro Woche ${dl.weeklySets.before} → ${dl.weeklySets.after}`, h('br'),
          h('span', { class: 'small muted' }, 'Grund: an mehreren Tagen Leistungsrückgang und ungewöhnliche Ermüdung nach der Einheit gemeldet.'))
          : h('p', { class: 'small muted', 'data-code': 'AZM_DELOAD_NONE', 'data-reason': noneCode }, plan.phase ? 'Während einer reduzierten Phase gibt es keinen weiteren Entlastungsvorschlag.' : (DELOAD_CODE[noneCode] || `Kein Vorschlag (${noneCode}).`)),
      dl && dl.ok ? h('button', { class: 'btn block', 'data-action': 'azm-deload-open', disabled: U.busy, onclick: () => openAdapt('deload', dl, cand) }, 'Vorschlag ansehen') : null),
    h('div', { 'data-adapt': 'reentry' },
      h('h3', {}, 'Wiedereinstieg'),
      plan.phase === 'reentry' ? h('div', { class: 'stack' },
        h('p', { class: 'small', 'data-code': 'AZM_REENTRY_ACTIVE' }, `Wiedereinstieg ist aktiv${since !== null ? ` (seit ${since} Tag${since === 1 ? '' : 'en'})` : ''}.`),
        h('button', { class: 'btn block', 'data-action': 'azm-reentry-end-open', disabled: U.busy, onclick: () => openEndPhase('reentry') }, 'Wiedereinstieg abschließen'))
        : !needReentry ? h('p', { class: 'small muted' }, last ? `Kein Wiedereinstieg nötig (letztes Training vor ${gap} Tagen).` : 'Noch kein Trainingsverlauf.') : h('div', { class: 'stack' },
          h('p', { class: 'small' }, `Letztes Training vor ${gap} Tagen.`),
          chip(U.readyConfirmed ? 'Ich bin bereit: bestätigt' : 'Ich bin bereit: noch nicht bestätigt', U.readyConfirmed, () => { U.readyConfirmed = !U.readyConfirmed; U.rerender(); }, { 'data-action': 'azm-ready' }),
          re && re.ok ? h('button', { class: 'btn block', 'data-action': 'azm-reentry-open', disabled: U.busy, onclick: () => openAdapt('reentry', re, null) }, 'Vorschlag ansehen')
            : h('p', { class: 'warnbox small', 'data-code': 'AZM_REENTRY_BLOCKED' }, re && re.code === 'SAFETY_BLOCK' ? reasonText('LOCAL_SAFETY_NOTICE') : 'Noch kein Vorschlag: bestätige zuerst, dass du bereit bist. Kein Wiedereinstieg allein durch Zeitablauf.'))),
    msgEl('adapt'));
}
/** @param {'deload'|'reentry'} kind @param {any} r @param {any} cand Deload-Befund (nur deload) */
function openAdapt(kind, r, cand) {
  const decisionId = newId();
  const st = eng();
  const sets = (/** @type {any[]} */ ss) => ss.reduce((n, s) => n + s.exercises.reduce((/** @type {number} */ m, /** @type {any} */ e) => m + e.sets, 0), 0);
  openSheet(kind === 'deload' ? 'Entlastungswoche übernehmen?' : 'Wiedereinstieg übernehmen?', (/** @type {() => void} */ close) => h('div', { class: 'stack', 'data-dialog': `azm-${kind}` },
    h('div', {},
      diffRow('Arbeitssätze pro Woche', sets(st.plan.sessions), sets(r.sessions)),
      diffRow('Trainingstage', 'gleich', 'gleich'),
      kind === 'deload' ? diffRow('Dauer', '–', '7 Tage') : diffRow('Last', 'bisher', 'neu kalibrieren')),
    ...r.explanation.map((/** @type {string} */ t) => h('p', { class: 'small' }, t)),
    h('p', { class: 'small muted' }, `Planversion ${st.planVersion} → ${st.planVersion + 1}`),
    h('button', { class: 'btn primary block', 'data-action': `azm-${kind}-accept`, onclick: () => { close(); acceptAdaptation(kind, r, cand, decisionId, 'adapt'); } }, 'Übernehmen'),
    h('button', { class: 'btn block', 'data-action': `azm-${kind}-reject`, onclick: () => { close(); setMsg('adapt', 'block', reasonText('REJECTED_BY_USER'), 'REJECTED_BY_USER'); U.rerender(); } }, 'Ablehnen')));
}
/**
 * Bestätigte Anpassung (Entlastung/Wiedereinstieg) übernehmen: applyAdaptation (Engine) → applyChange (Gate → commitPlan).
 * Auch vom gemeinsamen Coach (N2) genutzt; gleicher Weg, keine Abkürzung.
 * @param {'deload'|'reentry'} kind @param {any} r planDeload/planReentry-Ergebnis @param {any} cand Deload-Befund (nur deload) @param {string} decisionId @param {string} where
 */
export async function acceptAdaptation(kind, r, cand, decisionId, where) {
  const cur = eng();
  if (!cur.plan || !cur.plan.ok) { setMsg(where, 'block', reasonText('PROPOSAL_STALE'), 'PROPOSAL_STALE'); U.rerender(); return null; }
  const a = /** @type {any} */ (TE.applyAdaptation(r.proposal, { planVersion: String(cur.planVersion), safetyRevision: String(cur.safetyRevision ?? 'lokal'), safety: previewSafety(), safetyReports: [], phase: kind === 'deload' ? 'deload_proposed' : 'reentry_proposed' }, 'accept'));
  if (!a.applied) { setMsg(where, 'block', reasonText(a.code), a.code); U.rerender(); return null; }
  const consumed = [...(Array.isArray(cur.plan.consumedSessionIds) ? cur.plan.consumedSessionIds : []), ...(cand && Array.isArray(cand.consumesSessionIds) ? cand.consumesSessionIds : [])];
  // Nur die überlagerten Ausgangswerte bleiben erhalten (phaseRestore), damit „Entlastung beenden“ ohne Neuplanung zurückkehrt.
  return applyChange(kind, { ...overlay(regularOf(cur.plan), r.sessions, kind), phaseRestore: phaseRestoreOf(cur.plan), phaseStartedOn: localDate(),
    ...(kind === 'deload' && r.proposal && Number.isInteger(r.proposal.durationDays) ? { phaseDurationDays: r.proposal.durationDays } : {}), consumedSessionIds: [...new Set(consumed)].slice(-200) }, decisionId, where);
}
/**
 * Entlastung beenden / Wiedereinstieg abschließen (C-163/C-174): Rückkehr zum regulären Plan nur nach Bestätigung, als eigene
 * Art „phase_end“ (Integrationsschicht; an den Server geht sie als „reentry“, bis es dort eine eigene Art gibt). Phasenwechsel
 * wird mit transitionPhase geprüft (Phase → review_pending → regular; Safety-Sperre verhindert die Rückkehr).
 * Auch vom gemeinsamen Coach (N2) genutzt.
 * @param {'deload'|'reentry'} phase
 */
export function openEndPhase(phase, where = 'adapt') {
  const decisionId = newId();
  const st = eng();
  if (!st.plan || st.plan.phase !== phase) { setMsg(where, 'block', reasonText('PROPOSAL_STALE'), 'PROPOSAL_STALE'); U.rerender(); return; }
  const sets = (/** @type {any[]} */ ss) => ss.reduce((n, s) => n + s.exercises.reduce((/** @type {number} */ m, /** @type {any} */ e) => m + e.sets, 0), 0);
  const back = restoreRegular(st.plan);
  const since = st.plan.phaseStartedOn && TE.isCalendarDate(st.plan.phaseStartedOn) ? TE.daysBetween(st.plan.phaseStartedOn, localDate()) : null;
  openSheet(phase === 'deload' ? 'Entlastung beenden?' : 'Wiedereinstieg abschließen?', (/** @type {() => void} */ close) => h('div', { class: 'stack', 'data-dialog': `azm-${phase}-end` },
    back ? h('div', {}, diffRow('Arbeitssätze pro Woche', sets(st.plan.sessions), sets(back.sessions)), diffRow('Trainingstage', 'gleich', 'gleich'),
      diffRow('Last', phase === 'deload' ? 'prüfen' : 'neu kalibrieren', 'wird in der ersten Einheit geprüft'))
      : h('p', { class: 'warnbox small' }, 'Der reguläre Ausgangsplan ist nicht gespeichert – bitte „Plan neu erstellen“ nutzen.'),
    phase === 'deload' && since !== null && since < 7 ? h('p', { class: 'note small', 'data-code': 'AZM_PHASE_EARLY' }, `Die Entlastung läuft erst seit ${since} Tag${since === 1 ? '' : 'en'} (vorgesehen: 7 Tage). Du kannst sie trotzdem beenden.`) : null,
    h('p', { class: 'small' }, phase === 'deload' ? 'Zurück zum regulären Plan. Lasten werden in der ersten Einheit geprüft, nicht automatisch erhöht.' : 'Zurück zum regulären Plan. Lasten bleiben wie neu ermittelt, nicht automatisch auf das alte Niveau.'),
    h('p', { class: 'small muted' }, `Planversion ${st.planVersion} → ${st.planVersion + 1}`),
    back ? h('button', { class: 'btn primary block', 'data-action': `azm-${phase}-end-accept`, onclick: () => { close(); endPhase(phase, decisionId, where); } }, phase === 'deload' ? 'Entlastung beenden' : 'Wiedereinstieg abschließen') : null,
    h('button', { class: 'btn block', 'data-action': `azm-${phase}-end-reject`, onclick: () => { close(); setMsg(where, 'block', reasonText('REJECTED_BY_USER'), 'REJECTED_BY_USER'); U.rerender(); } }, 'Abbrechen')));
}
/** Bestätigtes Phasenende übernehmen. @param {'deload'|'reentry'} phase @param {string} decisionId @param {string} where */
export async function endPhase(phase, decisionId, where) {
  const cur = eng();
  const next = cur.plan && cur.plan.phase === phase ? restoreRegular(cur.plan) : null;
  if (!next) { setMsg(where, 'block', reasonText('PROPOSAL_STALE'), 'PROPOSAL_STALE'); U.rerender(); return null; }
  const hold = !!notice();
  const t1 = /** @type {any} */ (TE.transitionPhase(phase, 'review_pending', { userConfirmed: true, safetyHold: hold }));
  const t2 = t1.ok ? /** @type {any} */ (TE.transitionPhase('review_pending', 'regular', { userConfirmed: true, safetyHold: hold, reasonCode: phase === 'deload' ? 'DELOAD_FINISHED' : 'REENTRY_FINISHED' })) : t1;
  if (!t2.ok) { setMsg(where, 'block', t2.code === 'SAFETY_HOLD_ACTIVE' ? reasonText('LOCAL_SAFETY_NOTICE') : reasonText(t2.code), t2.code); U.rerender(); return null; }
  return applyChange('phase_end', { ...next, consumedSessionIds: cur.plan.consumedSessionIds || [], phaseEnded: phase }, decisionId, where);
}

// ───────────────────────── Check-ins vor und nach dem Training (C-163) ─────────────────────────
// Entwurf (Texte). Vorher: wie das Check-in auf Start (phase 'pre', gleiche Einheit „heute“). Nachher: phase 'post' für Einheiten
// mit bekanntem Ende (App-Training oder erfasste Uhrzeit), nur 0–24 h nach dem Ende (adaptation.js checkinTiming).
const DAY_MS = 24 * 3600 * 1000;
/** Einheiten mit bekanntem Ende in den letzten 24 h ohne Post-Check-in. */
export function openPostSessions() {
  const now = Date.now();
  const done = new Set(eng().checkins.filter((/** @type {any} */ c) => c && c.phase === 'post').map((/** @type {any} */ c) => c.sessionId));
  /** @type {Map<string, any>} */
  const out = new Map();
  for (const s of Array.isArray(app().sessions) ? app().sessions : []) {
    if (!s || !s.id || typeof s.end !== 'number' || now - s.end < 0 || now - s.end > DAY_MS) continue;
    out.set(`app-${s.id}`, { sessionId: `app-${s.id}`, endedAt: new Date(s.end).toISOString(), label: `${s.name || 'Training'} · Ende ${pad(new Date(s.end).getHours())}:${pad(new Date(s.end).getMinutes())} Uhr` });
  }
  for (const s of sessionsFromExposures()) {
    const end = s.endedAt ? Date.parse(s.endedAt) : NaN;
    if (!Number.isFinite(end) || now - end < 0 || now - end > DAY_MS || out.has(s.sessionId)) continue;
    out.set(s.sessionId, { sessionId: s.sessionId, endedAt: s.endedAt, label: `Erfasste Einheit · Ende ${pad(new Date(end).getHours())}:${pad(new Date(end).getMinutes())} Uhr` });
  }
  return [...out.values()].filter((x) => !done.has(x.sessionId));
}
function postCheckinCard() {
  const open = openPostSessions();
  const m = msgEl('post');
  if (!open.length && !m) return null;
  return h('div', { class: 'card stack', 'data-code': 'AZM_POST_CHECKIN' },
    h('div', { class: 'group-label' }, 'Nach dem Training'),
    open.length ? h('p', { class: 'small muted' }, 'Freiwillig, bis 24 Stunden nach dem Ende. Hilft der Engine zu erkennen, ob eine leichtere Woche sinnvoll ist. Automatisch geändert wird nichts.') : null,
    open.map((s) => h('div', { class: 'list-row small', 'data-post-session': s.sessionId },
      h('span', { class: 'grow' }, s.label),
      h('button', { class: 'btn small', 'data-action': 'azm-post-open', onclick: () => openPostCheckin(s) }, 'Kurz einschätzen'))),
    m);
}
/** @param {{ sessionId: string, endedAt: string, label: string }} sess */
export function openPostCheckin(sess, where = 'post') {
  /** @type {Record<string, any>} */
  const val = {};
  let rpe = '';
  openSheet('Wie war die Einheit?', (/** @type {() => void} */ close) => {
    const wrap = h('div', { class: 'stack', 'data-dialog': 'azm-post' });
    const draw = () => wrap.replaceChildren(...[
      h('p', { class: 'small muted' }, `${sess.label}. Jede Angabe kann „keine Angabe“ bleiben – das zählt als unbekannt.`),
      ...POST_FIELDS.map(([k, label, opts]) => h('div', { class: 'stack', 'data-field': k },
        h('div', { class: 'small' }, label),
        h('div', { class: 'chips' }, [['', 'keine Angabe'], ...opts].map(([v, l]) => chip(l, (k in val ? val[k] : '') === v, () => { if (v === '') delete val[k]; else val[k] = v; draw(); }, { 'data-value': String(v) }))))),
      h('div', { class: 'stack', 'data-field': 'sessionRpe' }, h('div', { class: 'small' }, 'Anstrengung der ganzen Einheit (0–10)'),
        h('div', { class: 'chips' }, ['', ...Array.from({ length: 11 }, (_, i) => String(i))].map((v) => chip(v === '' ? 'keine Angabe' : v, rpe === v, () => { rpe = v; draw(); }, { 'data-value': v })))),
      h('button', { class: 'btn primary block', 'data-action': 'azm-post-save', onclick: () => {
        close();
        savePostCheckin(sess, val, rpe, where);
        U.rerender();
      } }, 'Speichern'),
      h('button', { class: 'btn block', onclick: close }, 'Abbrechen')]);
    draw();
    return wrap;
  });
}
/** Nachher-Check-in speichern (Karte und Schritt-Dialog). @returns {any} Datensatz oder null */
function savePostCheckin(/** @type {{ sessionId: string, endedAt: string }} */ sess, /** @type {Record<string, any>} */ val, /** @type {string} */ rpe, /** @type {string} */ where) {
  /** @type {Record<string, any>} */
  const rec = { checkinId: `c-${newId()}`, sessionId: sess.sessionId, phase: 'post', recordedAt: new Date().toISOString(), ...val, ...(rpe !== '' ? { sessionRpe: { scaleId: 'session_rpe_0_10', value: Number(rpe) } } : {}) };
  const tm = /** @type {any} */ (TE.checkinTiming({ endedAt: sess.endedAt }, rec));
  if (TE.validateCheckin(rec).length || !tm.usable) { setMsg(where, 'block', tm.usable ? 'Angaben ungültig – nichts gespeichert.' : 'Zu spät oder vor dem Ende – nichts gespeichert.', 'CHECKIN_INVALID'); return null; }
  const st = eng();
  setEngineState({ ...st, checkins: [...st.checkins, rec].slice(-120) });
  const warn = rec.symptomStatus === 'reported' || rec.symptomStatus === 'unsure';
  setMsg(where, warn ? 'block' : 'ok', warn ? 'Gespeichert. Beschwerden gemeldet – bitte den Sicherheitsablauf nutzen.' : 'Gespeichert. Automatisch geändert wird nichts.', 'POST_CHECKIN_SAVED');
  return rec;
}
/**
 * Beta-Wunsch Hussein (15.12.): „Wie war die Einheit?“ ploppt direkt nach „Speichern und beenden“ auf, eine Frage nach der
 * anderen, jederzeit überspringbar. Danach (oder beim Überspringen) then(). Ohne beendete Einheit sofort then().
 * „Beeinträchtigt das Training?“ und „Wo spürst du es?“ nur nach „ja, ungewöhnlich müde“.
 * o.rpe: Anstrengung wurde schon erfasst (Boxtraining) → nicht noch einmal fragen.
 * @param {any} done beendete App-Session @param {() => void} then @param {{ rpe?: number|null }} [o]
 */
export function postCheckinSteps(done, then, o = {}) {
  if (!done || !done.id || typeof done.end !== 'number' || !Array.isArray(done.entries) || !done.entries.length) { then(); return; }
  const sess = { sessionId: `app-${done.id}`, endedAt: new Date(done.end).toISOString() };
  if (eng().checkins.some((/** @type {any} */ c) => c && c.phase === 'post' && c.sessionId === sess.sessionId)) { then(); return; }
  /** @type {any[]} */
  const known = Number.isInteger(o.rpe);
  const steps = [...POST_FIELDS, ...(known ? [] : [['sessionRpe', 'Wie anstrengend war die ganze Einheit? (0 = sehr leicht, 10 = maximal)', Array.from({ length: 11 }, (_, i) => [String(i), String(i)])]])];
  /** @type {Record<string, any>} */
  const val = {};
  let rpe = known ? String(o.rpe) : '';
  let i = 0;
  let finished = false;
  const visible = () => steps.filter(([k]) => (k !== 'affectsTraining' && k !== 'scope') || val.recoveryConcern === 'unusual_fatigue');
  openSheet('Wie war die Einheit?', (/** @type {() => void} */ close) => {
    const wrap = h('div', { class: 'stack', 'data-dialog': 'azm-post-steps' });
    const end = () => { if (!finished) close(); };
    const finish = () => {
      if (!Object.keys(val).length && rpe === '') { end(); return; }
      const rec = savePostCheckin(sess, val, rpe, 'post');
      U.rerender();
      if (rec && (rec.symptomStatus === 'reported' || rec.symptomStatus === 'unsure')) {
        wrap.replaceChildren(h('div', { class: 'stack', 'data-code': 'AZM_POST_STEPS_WARN' },
          h('p', { class: 'warnbox small' }, 'Du hast Beschwerden angegeben. Bitte nutze den Sicherheitsablauf im Profil und kläre das im Zweifel ärztlich ab.'),
          h('button', { class: 'btn primary block', 'data-action': 'azm-post-steps-close', onclick: end }, 'Verstanden')));
        return;
      }
      end();
    };
    const draw = () => {
      const list = visible();
      if (i >= list.length) { finish(); return; }
      const [k, label, opts] = list[i];
      const cur = k === 'sessionRpe' ? rpe : (k in val ? String(val[k]) : '');
      const pick = (/** @type {any} */ v) => {
        if (k === 'sessionRpe') rpe = v === '' ? '' : String(v);
        else if (v === '') delete val[k]; else val[k] = v;
        if (k === 'recoveryConcern' && val.recoveryConcern !== 'unusual_fatigue') { delete val.affectsTraining; delete val.scope; }
        i++; draw();
      };
      const rpeStep = k === 'sessionRpe';
      wrap.replaceChildren(
        h('div', { class: 'small muted', 'data-step': String(i + 1) }, `Frage ${i + 1} von ${list.length}`),
        h('h3', {}, label),
        h('div', { class: 'stack', 'data-field': k },
          rpeStep ? h('div', { class: 'rir-row' }, ...opts.map(([v, l]) => h('button', { class: `rir-chip big ${cur === v ? 'on' : ''}`, 'data-value': String(v), onclick: () => pick(v) }, l)))
            : opts.map(([v, l]) => h('button', { class: `btn block ${cur === String(v) ? 'primary' : ''}`, 'data-value': String(v), onclick: () => pick(v) }, l)),
          h('button', { class: 'btn ghost block', 'data-value': '', onclick: () => pick('') }, 'keine Angabe')),
        h('div', { class: 'row between' },
          i > 0 ? h('button', { class: 'btn small', 'data-action': 'azm-post-steps-back', onclick: () => { i--; draw(); } }, 'Zurück') : h('span'),
          h('button', { class: 'btn small', 'data-action': 'azm-post-steps-skip', onclick: end }, 'Überspringen')));
    };
    draw();
    return wrap;
  }, { onClose: () => { if (!finished) { finished = true; then(); } } });
}
/** Vorher-Check-in im Training: gleiche Einheit „heute“ wie auf Start; ein vorhandenes heutiges Check-in wird angezeigt. */
function preCheckinCard() {
  if (app().active) return null;
  const saved = todaysCheckin();
  const card = h('div', { class: 'card stack', 'data-code': 'AZM_PRE_CHECKIN' }, h('div', { class: 'group-label' }, 'Vor dem Training'));
  if (saved) {
    const r = assess(saved);
    card.append(h('div', { class: 'stack', 'data-code': 'AZM_PRE_READINESS', 'data-decision': r.decision },
      ...r.explanation.map((/** @type {string} */ t) => h('p', { class: r.decision === 'SAFETY_BLOCK' || r.decision === 'EMERGENCY_STOP' ? 'warnbox small' : 'small' }, t)),
      h('p', { class: 'small muted' }, `Steigerung heute: ${r.progressionAllowed ? 'möglich (nur mit Bestätigung)' : 'nicht vorgesehen'} · Kein Score, keine Diagnose.`)));
  } else {
    // Ohne heutigen Check-in keine eigene Karte mehr: die Fragen kommen beim Trainingsstart (checkinThenStart).
    const m0 = msgEl('pre');
    return m0 ? h('div', { class: 'card stack', 'data-code': 'AZM_PRE_CHECKIN' }, m0) : null;
  }
  const m = msgEl('pre'); if (m) card.append(m);
  return card;
}
/**
 * Beta-Wunsch Hussein (14.12.): „Wie fühlst du dich heute?“ beim Trainingsstart, eine Frage nach der anderen, jederzeit
 * überspringbar. Antippen beantwortet und geht weiter. Liegt heute schon ein Check-in vor, startet das Training sofort.
 * Gemeldete Beschwerden: Hinweis wie bisher sichtbar, bevor aufgezeichnet wird (keine Sperre gelockert, keine neue).
 * @param {() => void} startFn
 */
export function checkinThenStart(startFn) {
  if (app().active || todaysCheckin()) { startFn(); return; }
  /** @type {Record<string, string>} */
  const val = {};
  let i = 0;
  openSheet('Wie fühlst du dich heute?', (/** @type {() => void} */ close) => {
    const wrap = h('div', { class: 'stack', 'data-dialog': 'azm-pre-steps' });
    const go = () => { close(); startFn(); };
    const finish = () => {
      const saved = savePreCheckin(val, 'pre');
      if (!saved) { go(); return; }
      const r = assess(saved);
      if (r.decision === 'SAFETY_BLOCK' || r.decision === 'EMERGENCY_STOP' || saved.symptomStatus === 'reported' || saved.symptomStatus === 'unsure') {
        wrap.replaceChildren(h('div', { class: 'stack', 'data-code': 'AZM_PRE_STEPS_WARN', 'data-decision': r.decision },
          ...r.explanation.map((/** @type {string} */ t) => h('p', { class: 'warnbox small' }, t)),
          h('button', { class: 'btn primary block', 'data-action': 'azm-pre-steps-close', onclick: close }, 'Verstanden'),
          h('button', { class: 'btn block', 'data-action': 'azm-pre-steps-record', onclick: go }, 'Trotzdem aufzeichnen')));
        return;
      }
      go();
    };
    const draw = () => {
      const [k, label, opts] = CHECKIN_FIELDS[i];
      const pick = (/** @type {string} */ v) => { if (v) val[k] = v; else delete val[k]; if (i < CHECKIN_FIELDS.length - 1) { i++; draw(); } else finish(); };
      wrap.replaceChildren(
        h('div', { class: 'small muted', 'data-step': String(i + 1) }, `Frage ${i + 1} von ${CHECKIN_FIELDS.length}`),
        h('h3', {}, label),
        h('div', { class: 'stack', 'data-field': k }, ...opts.map(([v, l]) => h('button', { class: `btn block ${val[k] === v ? 'primary' : ''}`, 'data-value': v, onclick: () => pick(v) }, l)),
          h('button', { class: 'btn ghost block', 'data-value': '', onclick: () => pick('') }, 'keine Angabe')),
        h('div', { class: 'row between' },
          i > 0 ? h('button', { class: 'btn small', 'data-action': 'azm-pre-steps-back', onclick: () => { i--; draw(); } }, 'Zurück') : h('span'),
          h('button', { class: 'btn small', 'data-action': 'azm-pre-steps-skip', onclick: go }, 'Überspringen – Training starten')));
    };
    draw();
    return wrap;
  });
}
/** Vorher-Check-in speichern (Start und Training). @param {Record<string, string>} values @param {string} where */
function savePreCheckin(values, where) {
  /** @type {Record<string, any>} */
  const rec = { checkinId: `c-${newId()}`, sessionId: `azm-day-${localDate()}`, phase: 'pre', recordedAt: new Date().toISOString() };
  for (const [k] of CHECKIN_FIELDS) if (values[k]) rec[k] = values[k];
  if (TE.validateCheckin(rec).length) { setMsg(where, 'block', 'Angaben ungültig – nichts gespeichert.', 'CHECKIN_INVALID'); U.rerender(); return null; }
  const st = eng();
  setEngineState({ ...st, checkins: [...st.checkins, rec].slice(-120) });
  setMsg(where, 'ok', 'Gespeichert. Automatisch geändert wird nichts.', 'CHECKIN_SAVED');
  U.rerender();
  return rec;
}

// ───────────────────────── C-164: Beendetes App-Training → Engine-Expositionen ─────────────────────────
/**
 * Aus app.js nach S.finishSession (nur mit Schalter). Übernimmt Arbeitssätze (Gewicht, Wiederholungen) von Übungen, die im
 * aktuellen Engine-Plan stehen, als Expositionen (sessionId app-<id>, echte Start-/Endzeit). Die App erfasst weder RIR noch
 * Technik/Schmerz/Muskelversagen je Satz: RIR null, rirConfidence fehlt (= unbekannt), Technik „unsicher“, Schmerz „unbekannt“,
 * Muskelversagen null (= unbekannt, C-174) – nichts erfunden.
 * Solche Expositionen zählen daher nicht als Leistungsvergleich oder Lastreferenz. Idempotent je Übung/Einheit.
 * @param {any} s beendete Session
 */
/** RIR aus der App (Selbsteinschätzung je Satz, freiwillig): ohne Angabe null = unbekannt, nichts erfunden. @param {any} w */
const rirOf = (w) => (Number.isInteger(w.rir) && w.rir >= 0 && w.rir <= 10
  ? { rir: w.rir, rirConfidence: 'medium', ...(w.rirAtLeast === true && w.rir === 5 ? { rirAtLeast: true } : {}) } : { rir: null });
export function onSessionFinished(s) {
  try {
    const st = eng();
    if (!s || !s.id || typeof s.start !== 'number' || typeof s.end !== 'number' || !st.plan || !st.plan.ok || !Array.isArray(s.entries)) return { added: 0, skipped: 0 };
    const sim = AZM_TEST_CATALOG ? (/** @type {string} */ id) => `sim.${id}` : (/** @type {string} */ id) => id;
    const planEx = (/** @type {string} */ id) => { for (const ss of st.plan.sessions) for (const e of ss.exercises) if (e.exerciseId === id) return e; return null; };
    const kind = s.light === 'deload' || st.plan.phase === 'deload' ? 'deload' : st.plan.phase === 'reentry' ? 'reentry' : s.light ? 'adjusted' : 'regular';
    const have = new Set(st.exposures.map((/** @type {any} */ x) => x.exposureId));
    /** @type {any[]} */
    const add = []; let skipped = 0;
    for (const entry of s.entries) {
      const exo = app().exercises && app().exercises[entry.exId];
      const r = EXDB.resolveUserExercise(exo);
      const pe = r.exerciseId ? planEx(sim(r.exerciseId)) : null;
      const proto = pe ? protocolOf(pe) : null;
      const work = S.workingSets(entry);
      if (!proto || !work.length) { skipped++; continue; }
      const x = { exposureId: `app-${s.id}-${entry.id || entry.exId}`, sessionId: `app-${s.id}`, performedOn: localDate(new Date(s.start)), kind, status: 'completed', revision: 1, protocol: proto,
        sets: work.map((/** @type {any} */ w) => ({ kind: 'work', reps: w.r, load: typeof w.w === 'number' ? w.w : (proto.unit === 'none' ? 0 : NaN), ...rirOf(w), technique: 'unsure', pain: 'unknown', restSec: null, failure: null })),
        planVersion: st.planVersion, startedAt: new Date(s.start).toISOString(), endedAt: new Date(s.end).toISOString(), source: 'app_session' };
      if (have.has(x.exposureId) || TE.validateExposure(x).length) { skipped++; continue; }
      add.push(x);
    }
    if (add.length) setEngineState({ ...st, exposures: [...st.exposures, ...add].slice(-500) });
    if (add.length) setMsg('training', 'ok', `Aus dem Training übernommen: ${add.length} Übung${add.length === 1 ? '' : 'en'}${add.some((x) => x.sets.some((/** @type {any} */ z) => z.rir !== null)) ? ' (mit deinen RIR-Angaben).' : ' (ohne RIR-Angabe – zählt nicht als Leistungsvergleich).'}`, 'APP_SESSION_IMPORTED');
    return { added: add.length, skipped };
  } catch (e) { console.error(e); return { added: 0, skipped: 0 }; }
}

// ───────────────────────── Fortschritt: Progression (Engine) ─────────────────────────
/** Verfügbare Lastschritte aus dem Katalog; bestätigt gelten sie nur im Testbetrieb (gekennzeichnet). @param {any} proto */
function availableLoads(proto) {
  const src = db().byId(proto.exerciseId);
  const step = (src && src.load && src.load.legacyUiStep) || 2.5;
  /** @type {number[]} */
  const values = [];
  for (let v = step; v <= 300 + 1e-9; v += step) values.push(Math.round(v * 1000) / 1000);
  return { unit: proto.unit === 'lb' ? 'lb' : 'kg', values, confirmed: AZM_TEST_CATALOG };
}
/** Verfolgte Übungen: Planübungen mit erfassten Expositionen. @param {any} plan */
function tracked(plan) {
  const xs = exposures();
  /** @type {any[]} */
  const out = [];
  for (const s of plan.sessions) for (const e of s.exercises) {
    if (out.some((o) => o.e.exerciseId === e.exerciseId)) continue;
    const proto = protocolOf(e);
    if (proto && xs.some((/** @type {any} */ x) => x.protocol && x.protocol.exerciseId === e.exerciseId)) out.push({ e, proto });
  }
  return out;
}
/** @param {any} st @param {any} proto */
const progCtx = (st, proto) => ({ safety: previewSafety(), protocol: proto, exposures: exposures(), availableLoads: availableLoads(proto), asOf: localDate(), programPhase: st.plan.phase || 'regular', planVersion: String(st.planVersion) });

/**
 * Beta-Befund 14.12.: „Los geht's“ mit Engine-Plan startete eine leere Aufzeichnung. Hier die Übungen der Einheit als neutrale
 * Einträge (ohne Gewicht/Wdh.-Vorgaben). Zuordnung: vorhandene App-Übung mit gleicher Katalog-ID bzw. gleichem Namen, sonst neu
 * angelegt (mit Katalog-ID, wenn der echte Katalog sie kennt). @param {any} sess Engine-Einheit @returns {any[]}
 */
export function sessionEntries(sess) {
  try {
    const exs = app().exercises || {};
    /** @type {any[]} */
    const out = [];
    for (const e of (sess && Array.isArray(sess.exercises) ? sess.exercises : [])) {
      const cat = String(e.exerciseId || '').replace(/^sim\./, '');
      let exo = Object.values(exs).find((x) => EXDB.resolveUserExercise(x).exerciseId === cat)
        || Object.values(exs).find((x) => typeof x.name === 'string' && typeof e.name === 'string' && x.name.toLowerCase() === e.name.toLowerCase());
      if (!exo) {
        const proto = protocolOf(e);
        exo = S.addExercise(e.name || cat, proto && proto.unit === 'none' ? 'reps' : 'weight');
        if (EXDB.byId(cat) && !exo.exerciseId) exo.exerciseId = cat;
      }
      // Geführtes Training (15.12.): Satzzahl, Wiederholungen, Reserve und Pause aus dem Plan; Last nur, wenn bestätigt.
      const load = e.load && e.load.mode === 'absolute' && e.load.source === 'accepted_progression' && typeof e.load.value === 'number' ? e.load.value : null;
      if (!out.some((x) => x.exId === exo.id)) out.push(S.guidedEntry({ exId: exo.id, sets: e.sets, reps: Array.isArray(e.repRange) ? range(e.repRange) : null, rir: Array.isArray(e.rirRange) ? range(e.rirRange) : null, restSec: e.restSec, load }));
    }
    return out;
  } catch (err) { console.error(err); return []; }
}

/**
 * Beta-Wunsch Hussein (14.12.): Steigerungsvorschlag direkt an der Übung im laufenden Training (gleiche Engine-Entscheidung,
 * gleiche Bestätigung wie unter Fortschritt). Ohne Engine-Plan, ohne Verlauf oder ohne Vorschlag: nichts.
 * @param {any} exo App-Übung @returns {HTMLElement|null}
 */
export function trainingHint(exo) {
  try {
    const st = eng();
    if (!st.plan || !st.plan.ok || !exo) return null;
    const r = EXDB.resolveUserExercise(exo);
    if (!r.exerciseId) return null;
    const id = AZM_TEST_CATALOG ? `sim.${r.exerciseId}` : r.exerciseId;
    const hit = tracked(st.plan).find((o) => o.e.exerciseId === id);
    if (!hit) return null;
    const dec = /** @type {any} */ (TE.recommendProgression(progCtx(st, hit.proto), db()));
    if (accepted(hit.e, dec)) {
      return h('div', { class: 'up-hint', 'data-code': 'AZM_TRAIN_PROG_ACCEPTED' }, `↑ Heute dran: ${kg(dec.proposal.nextLoad)} ${dec.proposal.unit} (Steigerung übernommen)`);
    }
    if (dec.decision !== 'PROPOSE_LOAD_INCREASE' || !dec.proposal) {
      // Coach an der Übung (15.12.): auch ohne Steigerung kurz begründen, warum die Last bleibt (Engine-Text, keine Vorgabe).
      const why = Array.isArray(dec.explanation) && dec.explanation[0] ? String(dec.explanation[0]) : null;
      return why ? h('div', { class: 'small muted', 'data-code': 'AZM_TRAIN_WHY', 'data-decision': dec.decision }, `💡 ${why}`) : null;
    }
    return h('div', { class: 'up-hint stack', 'data-code': 'AZM_TRAIN_PROG', 'data-azm-prog': id },
      h('div', {}, h('strong', {}, `↑ Steigerung möglich: ${kg(dec.proposal.currentLoad)} → ${kg(dec.proposal.nextLoad)} ${dec.proposal.unit}`)),
      dec.explanation && dec.explanation[0] ? h('div', { class: 'small' }, String(dec.explanation[0])) : null,
      h('button', { class: 'btn small', 'data-action': 'azm-train-prog-open', disabled: U.busy, onclick: () => openProg(hit.e, hit.proto, dec) }, 'Vorschlag ansehen'));
  } catch (e) { console.error(e); return null; }
}
/** Beta-Befund: bereits bestätigte Steigerung sichtbar machen statt erneut anzubieten. @param {any} e @param {any} dec */
const accepted = (e, dec) => !!(dec.proposal && e.load && e.load.source === 'accepted_progression' && e.load.value === dec.proposal.nextLoad);
function progressSection() {
  const st = eng();
  const card = h('div', { class: 'card stack', 'data-code': 'AZM_PROGRESSION' }, h('h2', {}, 'Steigerungen'),
    AZM_TEST_CATALOG ? h('div', { class: 'light-banner small' }, TEST_BANNER) : null);
  if (!st.plan || !st.plan.ok) { card.append(h('p', { class: 'muted small' }, 'Noch kein Engine-Plan – erstelle ihn im Tab Training unter „Intelligenter Plan“.')); return card; }
  const list = tracked(st.plan);
  if (!list.length) { card.append(h('p', { class: 'muted small', 'data-code': 'AZM_PROG_EMPTY' }, 'Noch keine erfassten Einheiten. Erfasse Sätze im Tab Training mit „Einheit erfassen“.')); }
  const ad = coachAdapter();
  for (const { e, proto } of list) {
    const ctx = progCtx(st, proto);
    const dec = /** @type {any} */ (TE.recommendProgression(ctx, db()));
    const mine = TE.chronological(exposures().filter((/** @type {any} */ x) => x.protocol.exerciseId === e.exerciseId));
    const exp = explanationForDisplay({ engineText: dec.explanation }, U.coach[e.exerciseId] || null);
    card.append(h('div', { class: 'stack', 'data-azm-prog': e.exerciseId, 'data-decision': dec.decision },
      h('h3', {}, e.name),
      h('div', {}, mine.slice(-3).map((/** @type {any} */ x) => h('div', { class: 'list-row small' },
        h('span', { class: 'date' }, x.performedOn.split('-').reverse().slice(0, 2).join('.') + '.'),
        h('span', { class: 'grow' }, `${x.sets.map((/** @type {any} */ s) => s.reps).join(' / ')} Wdh. × ${kg(x.sets[0].load)} ${proto.unit === 'none' ? '' : proto.unit} · RIR ${x.sets[0].rir === null ? '?' : x.sets[0].rir}${x.sets.some((/** @type {any} */ s) => s.pain === 'present') ? ' · Schmerz gemeldet' : ''}`)))),
      dec.proposal ? h('p', {}, h('strong', {}, `${kg(dec.proposal.currentLoad)} → ${kg(dec.proposal.nextLoad)} ${dec.proposal.unit}`), ' für die nächste Einheit (Vorschlag)') : null,
      dec.decision === 'BLOCK_AUTOMATIC_PROGRESSION' ? h('p', { class: 'warnbox small', 'data-code': 'AZM_PROG_BLOCKED' }, 'Automatische Steigerung gesperrt') : null,
      h('p', { class: 'small', 'data-code': 'AZM_BINDING_TEXT' }, exp.bindingText),
      exp.aiText ? h('div', { class: 'stack', 'data-code': 'AZM_AI_TEXT' }, h('span', { class: 'pill' }, 'KI-Zusatz'), h('p', { class: 'small' }, exp.aiText), h('p', { class: 'small muted' }, exp.note)) : null,
      !AZM_TEST_CATALOG ? h('p', { class: 'small muted' }, 'Gewichtsstufen nicht bestätigt (Katalogschritte).') : null,
      ad && !U.coach[e.exerciseId] ? h('button', { class: 'btn small', 'data-action': 'azm-explain', disabled: U.busy, onclick: () => explain(e.exerciseId, dec) }, 'Erklärung vom KI-Coach') : null,
      accepted(e, dec) ? h('p', { class: 'ok small', 'data-code': 'AZM_PROG_ACCEPTED' }, `✓ Übernommen: ${kg(dec.proposal.nextLoad)} ${dec.proposal.unit} für die nächste Einheit (Planversion ${st.planVersion}).`)
        : dec.decision === 'PROPOSE_LOAD_INCREASE' ? h('button', { class: 'btn primary block', 'data-action': 'azm-prog-open', disabled: U.busy, onclick: () => openProg(e, proto, dec) }, 'Vorschlag ansehen') : null));
  }
  card.append(h('p', { class: 'small muted' }, 'Die Engine entscheidet; eine Steigerung gilt erst nach deiner Bestätigung. Die Historie bleibt unverändert.'));
  const m = msgEl('progress'); if (m) card.append(m);
  return card;
}
/** @param {string} key @param {any} dec */
async function explain(key, dec) {
  const ad = coachAdapter();
  if (!ad || U.busy) return;
  U.busy = true;
  try {
    const r = /** @type {any} */ (await TE.coachExplain(ad, { decision: dec.decision, codes: dec.codes, numbers: dec.proposal ? [dec.proposal.currentLoad, dec.proposal.nextLoad] : [], engineText: dec.explanation }, binding()));
    U.coach[key] = r.source === 'ai_phrased' ? { used: true, result: { text: r.text } } : { used: false, code: r.ai && r.ai.code };
    if (r.source !== 'ai_phrased') setMsg('progress', 'block', 'KI-Coach nicht verfügbar – es gilt der Engine-Text.', r.ai && r.ai.code);
  } catch (e) { console.error(e); } finally { U.busy = false; U.rerender(); }
}
/**
 * Bestätigte Steigerung übernehmen: applyProposal (Engine) → applyChange (Gate → commitPlan). Auch vom Coach (N2) genutzt.
 * @param {string} exerciseId @param {any} proto @param {any} dec @param {string} decisionId @param {string} where
 */
export async function acceptProgression(exerciseId, proto, dec, decisionId, where) {
  const cur = eng();
  const r = /** @type {any} */ (TE.applyProposal(dec, progCtx(cur, proto), 'accept', db()));
  if (!r.applied) { setMsg(where, 'block', reasonText(r.code), r.code); U.rerender(); return null; }
  const load = { mode: 'absolute', value: r.nextPlannedLoad, unit: r.unit, source: 'accepted_progression', idempotencyKey: r.idempotencyKey };
  const plan = { ...cur.plan, sessions: cur.plan.sessions.map((/** @type {any} */ s) => ({ ...s, exercises: s.exercises.map((/** @type {any} */ x) => (x.exerciseId === exerciseId ? { ...x, load } : x)) })) };
  return applyChange('progression', plan, decisionId, where);
}
/**
 * Beta-Wunsch Hussein (15.12.): Steigerung aktiv beim Trainingsstart erfragen, nur wenn die Engine eine vorschlägt
 * (gleiche Entscheidung und Bestätigung wie an der Übung). Eine Übung nach der anderen; „Diesmal nicht“ ändert nichts.
 * @param {any} sess Engine-Einheit @param {() => void} then
 */
export function askProgressions(sess, then) {
  /** @type {any[]} */
  let list = [];
  try {
    const st = eng();
    const ids = new Set((sess && Array.isArray(sess.exercises) ? sess.exercises : []).map((/** @type {any} */ e) => e.exerciseId));
    if (st.plan && st.plan.ok) {
      for (const o of tracked(st.plan)) {
        if (!ids.has(o.e.exerciseId)) continue;
        const dec = /** @type {any} */ (TE.recommendProgression(progCtx(st, o.proto), db()));
        // Schultern/Arme frisch vom Boxen belastet: heute nicht nach einer Steigerung fragen (der Vorschlag bleibt bestehen).
        if (dec.decision === 'PROPOSE_LOAD_INCREASE' && dec.proposal && !accepted(o.e, dec) && !boxHolds({ name: o.e.name, type: 'weight', exerciseId: String(o.e.exerciseId).replace(/^sim\./, '') })) list.push({ ...o, dec });
      }
    }
  } catch (e) { console.error(e); list = []; }
  if (!list.length) { then(); return; }
  let i = 0;
  let done = false;
  const finish = () => { if (!done) { done = true; then(); } };
  const step = () => {
    if (i >= list.length) { finish(); return; }
    const { e, proto, dec } = list[i];
    const decisionId = newId();
    openSheet('Steigerung möglich', (/** @type {() => void} */ close) => h('div', { class: 'stack', 'data-dialog': 'azm-prog-ask', 'data-azm-prog': e.exerciseId },
      list.length > 1 ? h('div', { class: 'small muted', 'data-step': String(i + 1) }, `Übung ${i + 1} von ${list.length}`) : null,
      h('h3', {}, e.name),
      h('p', {}, h('strong', {}, `${kg(dec.proposal.currentLoad)} → ${kg(dec.proposal.nextLoad)} ${dec.proposal.unit}`)),
      dec.explanation && dec.explanation[0] ? h('p', { class: 'small muted' }, dec.explanation[0]) : null,
      h('button', { class: 'btn primary block', 'data-action': 'azm-prog-ask-accept', onclick: () => {
        close(); i++;
        acceptProgression(e.exerciseId, proto, dec, decisionId, 'training').finally(step);
      } }, 'Ja, heute steigern'),
      h('button', { class: 'btn block', 'data-action': 'azm-prog-ask-no', onclick: () => { close(); i++; step(); } }, 'Diesmal nicht'),
      list.length - i > 1 ? h('button', { class: 'btn ghost block', 'data-action': 'azm-prog-ask-skip', onclick: () => { close(); finish(); } }, 'Alle überspringen') : null),
    { onClose: () => {} });
  };
  step();
}
/** @param {any} e @param {any} proto @param {any} dec */
function openProg(e, proto, dec) {
  const decisionId = newId();
  openSheet('Steigerung übernehmen?', (/** @type {() => void} */ close) => h('div', { class: 'stack', 'data-dialog': 'azm-prog' },
    h('p', {}, `${e.name}: ${kg(dec.proposal.currentLoad)} → ${kg(dec.proposal.nextLoad)} ${dec.proposal.unit} (+${kg(Math.round(dec.proposal.deltaPct * 10) / 10)} %)`),
    h('div', { class: 'small' }, dec.explanation.map((/** @type {string} */ t) => h('p', {}, t))),
    h('p', { class: 'small muted' }, 'Gilt für die nächste geplante Einheit. Die Historie bleibt unverändert.'),
    h('button', { class: 'btn primary block', 'data-action': 'azm-prog-accept', onclick: () => { close(); acceptProgression(e.exerciseId, proto, dec, decisionId, 'training'); } }, 'Steigerung übernehmen'),
    h('button', { class: 'btn block', 'data-action': 'azm-prog-reject', onclick: () => { close(); setMsg('training', 'block', `Abgelehnt – Last bleibt ${kg(dec.proposal.currentLoad)} ${dec.proposal.unit}.`, 'REJECTED_BY_USER'); U.rerender(); } }, 'Ablehnen')));
}

// ───────────────────────── Start: freiwilliges Check-in ─────────────────────────
/** Heutiges (letztes) Check-in. */
function todaysCheckin() {
  const t = localDate();
  const list = eng().checkins.filter((/** @type {any} */ c) => c && c.phase === 'pre' && typeof c.recordedAt === 'string' && localDate(new Date(c.recordedAt)) === t);
  return list.length ? list[list.length - 1] : null;
}
/** @param {any} rec */
const assess = (rec) => /** @type {any} */ (TE.assessReadiness({ safety: previewSafety(), phase: (eng().plan && eng().plan.phase) || 'regular', session: { sessionId: rec.sessionId, plannedStart: rec.recordedAt }, preCheckin: rec, safetyReports: [] }));

/** Start: kein Fragebogen mehr (Beta-Wunsch 14.12.: Fragen kommen beim Trainingsstart). Nur die heutige Einschätzung, wenn vorhanden. */
function checkinCard() {
  const saved = todaysCheckin();
  const m = msgEl('home');
  if (!saved) return m ? h('div', { class: 'card stack', 'data-code': 'AZM_CHECKIN' }, m) : null;
  const r = assess(saved);
  const card = h('div', { class: 'card stack', 'data-code': 'AZM_CHECKIN' },
    h('div', { class: 'stack', 'data-code': 'AZM_READINESS', 'data-decision': r.decision },
      h('div', { class: 'group-label' }, 'Wie du dich heute fühlst'),
      h('div', {}, CHECKIN_FIELDS.map(([k, label, opts]) => {
        const hit = opts.find(([v]) => v === saved[k]);
        return h('div', { class: 'list-row small', 'data-summary': k }, h('span', { class: 'grow' }, label), h('span', {}, hit ? hit[1] : 'unbekannt'));
      })),
      ...r.explanation.map((/** @type {string} */ t) => h('p', { class: r.decision === 'SAFETY_BLOCK' || r.decision === 'EMERGENCY_STOP' ? 'warnbox' : 'small' }, t)),
      h('p', { class: 'small' }, `Steigerung heute: ${r.progressionAllowed ? 'möglich (nur mit Bestätigung)' : 'nicht vorgesehen'}`),
      h('p', { class: 'small muted' }, 'Kein Score, keine Diagnose.')));
  if (m) card.append(m);
  return card;
}

// ───────────────────────── N2: Lesezugriffe für den gemeinsamen Coach (keine eigene Logik, nur Weitergabe) ─────────────────────────
/** Gespeicherter Engine-Zustand (Kopie mit Standardwerten). */
export const engineState = () => eng();
/** Gespeicherte Planungsanfrage (Vorbelegung aus den App-Antworten). */
export const storedRequest = () => request();
/** Ziel der Planungsanfrage setzen (der Plan selbst ändert sich erst mit „Plan neu erstellen“). @param {string} goal */
export function setRequestGoal(goal) { setEngineState({ ...eng(), request: { ...request(), goal } }); }
/** Gültige dokumentierte Expositionen. */
export const documentedExposures = () => exposures();
/** Kraft-Einheiten aus Expositionen (Eingang des Deload-Detektors). */
export const strengthSessions = () => sessionsFromExposures();
/** Sicherheitslage für Vorschauen (lokale Warnlage). */
export const safetyForPreview = () => previewSafety();
/** Heutiges Vorher-Check-in und Einschätzung der Engine (oder null). */
export function todayReadiness() { const c = todaysCheckin(); return c ? { checkin: c, readiness: assess(c) } : null; }
/** Steigerungsentscheidungen der Engine je verfolgter Planübung. */
export function progressionDecisions() {
  const st = eng();
  if (!st.plan || !st.plan.ok) return [];
  return tracked(st.plan).map(({ e, proto }) => ({ exerciseId: e.exerciseId, name: e.name, proto, decision: /** @type {any} */ (TE.recommendProgression(progCtx(st, proto), db())) }));
}
/** Rückmeldung eines Bereichs abholen (und löschen). @param {string} where */
export function takeMessage(where) { const m = U.msg[where] || null; delete U.msg[where]; return m; }
/** Neue Entscheidungs-ID (wie in den Dialogen). */
export const newDecisionId = () => newId();
/** Neuzeichnen für den Coach setzen, falls app.js dieses Modul (ohne AZM_ENGINE_UI) nicht selbst initialisiert hat. @param {() => void} fn */
export function ensureRerender(fn) { if (!U.rerenderSet && typeof fn === 'function') U.rerender = fn; }
/** Tage seit Beginn der reduzierten Phase (oder null). @param {any} plan */
export const phaseDays = (plan) => (isObj(plan) && plan.phaseStartedOn && TE.isCalendarDate(plan.phaseStartedOn) ? TE.daysBetween(plan.phaseStartedOn, localDate()) : null);
/** Geplante Cardio-Blöcke des gespeicherten Plans (für „Ausdauer erfassen“ im Coach). */
export function cardioBlocks() {
  const p = eng().plan;
  const c = isObj(p) && p.ok && isObj(p.cardio) && p.cardio.preference !== 'none' && Array.isArray(p.cardio.blocks) ? p.cardio : null;
  if (!c) return [];
  return c.blocks.map((/** @type {any} */ b) => { const slot = (c.slots || []).find((/** @type {any} */ x) => x.slotId === b.slotId); const m = mainSeg(b); return { block: b, weekday: slot ? slot.weekday : null, minutes: m ? mins(m.durationSec) : null }; });
}
/** Erfasste Ausdauer-Einheiten (gültig). */
export const documentedCardioLogs = () => cardioLogs();

import * as S from './store.js';
import * as C from './cloud.js';
import * as F from './nutrition.js';
import * as P from './photos.js';
import * as D from './demos.js';
import * as CAT from './catalog.js';
import * as EXDB from './exercise-db.js';
import { EXERCISE_DB_V2_PICKER } from './p1-dev-config.js';
import { P6_PREVIEW } from './p6-dev-config.js';
import { AZM_ENGINE_UI } from './p7-dev-config.js';
import { AZM_COACH_UI } from './n2-dev-config.js';
import { BETA_TOOLS } from './beta-config.js';
import * as AI from './aiplan.js';
import * as B from './buddy.js';
import * as M from './mealplan.js';
import * as I from './insights.js';
import * as CO from './coach.js';
import * as BX from './boxing.js';
import * as SG from './safety-gate.js';
import * as SCU from './safety-check-ui.js';
import * as SPU from './safety-profile-ui.js';
import { engineToday, sessionLabel } from './engine-today.js';
import * as HI from './health-import.js';
import * as LG from './legal.js';
import { state, save, ex, history, workingSets, dayKey } from './store.js';
import {
  h, fmtKg, fmtDate, fmtWeekday, openSheet, closeSheet, askNumber, askText, confirmSheet,
  toast, signal, tick, boxingBell, unlockAudio, keepAwake, lineChart, ring, confetti, guarded,
} from './ui.js';

const VERSION = '2.0-beta.20';
const view = document.getElementById('view');
const TIMES = { morning: 'Morgens', meal: 'Nach einer Mahlzeit', evening: 'Abends', pre: 'Vor dem Training', intra: 'Während des Trainings', post: 'Nach dem Training' };
const DAYSOPT = { daily: 'Täglich', training: 'Nur Trainingstage', rest: 'Nur Ruhetage', alt: 'Jeden 2. Tag' };
const TYPES = { weight: 'Gewicht + Wdh.', reps: 'Nur Wiederholungen', cardio: 'Cardio' };
const DEVICES = ['Laufband', 'Fahrrad', 'Crosstrainer', 'Stepper', 'Rudergerät', 'Sonstiges'];
const isStandalone = () => window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

// ---------------- Hintergründe (männlich/weiblich) ----------------
const BG = {
  male: { home: 'bg/male/01_home_male.jpg', training: 'bg/male/02_training_male.jpg', essen: 'bg/male/03_essen_male.jpg', fortschritt: 'bg/male/04_fortschritt_male.jpg', profil: 'bg/male/05_profil_male.jpg' },
  female: { home: 'bg/female/01_home_female.jpg', training: 'bg/female/02_training_female.jpg', essen: 'bg/female/03_essen_female.jpg', fortschritt: 'bg/female/04_fortschritt_female.jpg', profil: 'bg/female/05_profil_female.jpg' },
};
// Bildausschnitt (horizontal), damit die Person bei Querformat-Bildern sichtbar bleibt
const BG_POS = { 'bg/male/01_home_male.jpg': '74%', 'bg/male/02_training_male.jpg': '62%', 'bg/male/03_essen_male.jpg': '66%', 'bg/female/01_home_female.jpg': '72%' };
const SCREEN_OF_TAB = { home: 'home', training: 'training', food: 'essen', progress: 'fortschritt', settings: 'profil' };
function genderOf() {
  const g = state.profile && state.profile.gender;
  if (g === 'male' || g === 'female') return g;
  const sex = (state.nutrition && state.nutrition.profile && state.nutrition.profile.sex) || (state.aiPlanAnswers && state.aiPlanAnswers.sex);
  return sex === 'f' ? 'female' : 'male';
}
function getBackground(screen, gender) {
  const safe = BG[gender] ? gender : 'male';
  return BG[safe][screen] || BG[safe].home;
}
function setGender(g) {
  state.profile.gender = g; save(); render();
}
function genderPicker(cur, onPick) {
  return h('div', { class: 'gender-pick' },
    [['male', '♂ Männlich'], ['female', '♀ Weiblich']].map(([k, l]) => h('button', { class: `chip ${cur === k ? 'sel' : ''}`, onclick: () => onPick(k) }, l)));
}

function fmtElapsed(start) {
  const a = state.active;
  const ms = a && a.start === start ? S.activeMs(a) : Date.now() - start;
  const m = Math.max(0, Math.floor(ms / 60000));
  return m < 60 ? `${m} Min` : `${Math.floor(m / 60)} Std ${String(m % 60).padStart(2, '0')} Min`;
}
setInterval(() => document.querySelectorAll('.elapsed[data-start]').forEach((el) => { el.textContent = `${state.active && state.active.pausedAt ? "⏸" : "⏱"} ${fmtElapsed(+el.dataset.start)}`; }), 15000);

// Hintergrund weich überblenden (zwei Ebenen) und Bilder vorladen
const bgLayers = [];
let bgFront = 0;
const bgLoaded = new Map();
function preloadBg(src) {
  if (!bgLoaded.has(src)) {
    const img = new Image(); img.decoding = 'async'; img.src = src;
    bgLoaded.set(src, (img.decode ? img.decode() : Promise.resolve()).catch(() => {}));
  }
  return bgLoaded.get(src);
}
function showBg(src) {
  const host = document.getElementById('homebg');
  if (!bgLayers.length) for (let i = 0; i < 2; i++) { const d = document.createElement('div'); d.className = 'bgl'; host.append(d); bgLayers.push(d); }
  if (host.dataset.src === src) return;
  host.dataset.src = src;
  const pos = `${BG_POS[src] || '50%'} top`;
  preloadBg(src).then(() => {
    if (host.dataset.src !== src) return;
    const back = bgLayers[1 - bgFront];
    back.style.backgroundImage = `url(${src})`; back.style.backgroundPosition = pos;
    requestAnimationFrame(() => { back.classList.add('on'); bgLayers[bgFront].classList.remove('on'); bgFront = 1 - bgFront; });
  });
  Object.values(BG[genderOf()]).forEach(preloadBg);
}

D.setGenderFn(() => genderOf());

// Offline fürs Gym: Hintergründe und Animationen des eigenen Geschlechts einmal im Hintergrund laden
/** P0.1c.3a (C-17/C-22), P0.1c.3a.1 (O16): Text zum Zurücksetzen der lokalen App-Daten GENAU dieses Kontexts.
 * @param {{userId: string|null}} t */
function resetText(t) {
  // P0.1c.3b.1 (B27): Text entspricht dem tatsächlichen Erhalt (S.safetyRelevantFields).
  const keep = 'Die Kopie auf dem Server wird nicht gelöscht. Sicherheitsdaten (Sicherheitsangaben und bekannte Sicherheitshinweise) werden nicht gelöscht: '
    + 'dazu gehören auch deine Angaben zu Alter, Schwangerschaft/Geburt und Beschwerden aus den Fragebögen, die Sicherheitsangaben des Bedarfsrechners, '
    + 'Allergie- und OP-Angaben sowie Übungen, die du wegen Schmerzen oder „Darf ich nicht machen“ ausgeschlossen hast. Sie werden dabei nicht neu bestätigt. '
    + 'Andere Konten und Gastdaten auf diesem Gerät bleiben unverändert.';
  return t.userId
    ? `Plan, Trainings, Supplemente, Körpergewicht und die übrigen App-Daten dieses Kontos werden auf diesem Gerät zurückgesetzt. Dazu wirst du zuerst abgemeldet. ${keep}`
    : `Plan, Trainings, Supplemente, Körpergewicht und die übrigen App-Daten des Gastzugangs werden auf diesem Gerät zurückgesetzt. ${keep}`;
}
/** Angemeldete Konto-ID oder null (Gast). */
const currentUid = () => { const u = /** @type {any} */ (C.user); return u ? u.id : null; };
/** Dialog öffnen; der Auftrag ist an den Kontext gebunden, in dem der Dialog geöffnet wurde (B26). */
function openResetDialog() {
  const t = S.contextToken();
  const uid = currentUid();
  if (uid !== t.userId) { toast('Die Anmeldung wird gerade gewechselt – bitte erneut versuchen.'); return; }
  confirmSheet('Lokale App-Daten zurücksetzen?', resetText(t), 'Lokale App-Daten zurücksetzen', () => resetBoundContext(t), true);
}
/** Nur den beim Öffnen bestätigten Kontext zurücksetzen. Angemeldet: zuerst genau dieses Konto abmelden (ausstehende
 * Änderungen werden vorher wie üblich gesichert), danach nur seinen lokalen Stand zurücksetzen – nie localStorage.clear().
 * Bei Kontextwechsel seit dem Öffnen: keine Abmeldung, keine Löschung. @param {{userId: string|null, key: string, epoch: number}} t */
async function resetBoundContext(t) {
  const stale = () => { toast('Der Dialog gehört zu einem anderen Konto – es wurde nichts gelöscht.'); render(); };
  if (!S.contextIsCurrent(t) || currentUid() !== t.userId) return stale();
  if (t.userId) {
    try { await C.signOut(); } catch (e) { toast('Abmelden fehlgeschlagen – es wurde nichts gelöscht.'); render(); return; }
    // Während des Abmeldens darf kein anderes Konto angemeldet worden sein: erwartet ist genau der eine Wechsel zum Gast.
    const now = S.contextToken();
    if (C.user || now.userId !== null || now.epoch !== t.epoch + 1) { toast('Abgemeldet. Es wurde nichts gelöscht, weil sich die Anmeldung währenddessen geändert hat.'); render(); return; }
  }
  const r = S.resetAppDataFor(t.userId);
  if (!r.ok) {
    toast(r.error === 'WRITE_UNVERIFIED' || r.error === 'WRITE_FAILED' ? 'Zurücksetzen konnte nicht gespeichert werden – bitte prüfe den Stand.' : 'Die Daten konnten nicht sicher gelesen werden – es wurde nichts gelöscht.');
    render(); return;
  }
  location.hash = ''; location.reload();
}

function precacheMedia() {
  if (!('serviceWorker' in navigator) || !navigator.onLine) return;
  const g = genderOf();
  const key = `azm-precache-${VERSION}-${g}`;
  if (localStorage.getItem(key)) return;
  const urls = [...Object.values(BG[g]), ...[...new Set((state.days || []).flatMap((d) => d.items.map((it) => D.demoId(state.exercises[it.exId]))))].filter((id) => id && id.startsWith('azm:')).flatMap((id) => [`anim/${g}/${id.slice(4)}_0.jpg`, `anim/${g}/${id.slice(4)}_1.jpg`])];
  const run = async () => {
    for (const u of urls) { try { await fetch(u); } catch (e) { return; } }
    localStorage.setItem(key, '1');
  };
  (window.requestIdleCallback || ((f) => setTimeout(f, 3000)))(() => run());
}

// ---------------- Router ----------------
const routes = {
  '': renderHome,
  training: renderTraining,
  food: () => { const p = F.renderFood(); const c = coachSection('food'); if (c && p.firstChild) p.firstChild.after(c); return p; },
  buddy: (id) => B.renderBuddy(id),
  mealplan: () => M.render(),
  progress: renderProgress,
  settings: renderSettings,
  plan: renderPlan,
  supps: renderSuppEditor,
};
// P6: interne Vorschau (synthetische Daten) nur mit Schalter; Modul wird erst dann per import() geladen.
/** @type {any} */
let p6Module = null;
/** @param {any} arg */
function renderP6Preview(arg) {
  if (p6Module) return p6Module.renderPreview(arg);
  import('./p6-preview.js').then((m) => { p6Module = m; if (location.hash.startsWith('#/azm-preview')) render(); })
    .catch(() => toast('Vorschau konnte nicht geladen werden.'));
  return h('div', { class: 'page' }, h('p', { class: 'muted' }, 'Vorschau wird geladen …'));
}
if (P6_PREVIEW) /** @type {any} */ (routes)['azm-preview'] = renderP6Preview;
// P7: AZM-Trainingsengine in den bestehenden Tabs (nur mit Schalter); Modul erst dann per import() geladen.
/** @type {any} */
let azmUi = null;
let azmUiLoading = false;
/** @param {'training'|'progress'|'home'|'profile'|'load'} where */
function azmSection(where) {
  if (!AZM_ENGINE_UI) return null;
  if (azmUi) return azmUi.section(where);
  if (!azmUiLoading) {
    azmUiLoading = true;
    import('./azm-engine-ui.js').then((m) => { azmUi = m; m.init({ rerender: () => render() }); render(); })
      .catch(() => { azmUiLoading = false; toast('Der Intelligente Plan konnte nicht geladen werden.'); });
  }
  return null;
}

// N2: gemeinsamer AZM-Coach (Training + Ernährung) nur mit Schalter; Modul erst dann per import() geladen. Ohne Schalter
// keine Route, keine Karte, kein Laden.
/** @type {any} */
let coachUi = null;
let coachUiLoading = false;
/** @param {'home'|'progress'|'view'} where */
function coachSection(where) {
  if (!AZM_COACH_UI) return null;
  if (coachUi) return coachUi.section(where);
  if (!coachUiLoading) {
    coachUiLoading = true;
    import('./azm-coach-ui.js').then((m) => { coachUi = m; m.init({ rerender: () => render() }); render(); })
      .catch(() => { coachUiLoading = false; toast('Coach konnte nicht geladen werden.'); });
  }
  return null;
}
// Coach-Vorschläge im Kontext (Start, Training): js/azm-coach-cards.js, ebenfalls nur mit Schalter und erst dann geladen.
/** @type {any} */
let ccMod = null;
let ccLoading = false;
function cc() {
  if (!AZM_COACH_UI) return null;
  if (ccMod) return ccMod;
  if (!ccLoading) { ccLoading = true; import('./azm-coach-cards.js').then((m) => { ccMod = m; render(); }).catch(() => { ccLoading = false; }); }
  return null;
}
if (AZM_COACH_UI) /** @type {any} */ (routes).coach = () => coachSection('view') || h('div', { class: 'page' }, h('p', { class: 'muted' }, 'Coach wird geladen …'));

/** P7 (C-164): beendetes Training an die Engine geben (Modul ggf. erst jetzt laden; ohne Schalter nie aufgerufen). @param {any} done */
function azmAfterSession(done) {
  // Beta 15.12.: danach ploppt „Wie war die Einheit?“ auf (Fragen einzeln, überspringbar), dann die Zusammenfassung.
  const run = (/** @type {any} */ m) => {
    try { m.onSessionFinished(done); } catch (e) { console.error(e); }
    go('#/');
    const box = BX.boxEntry(done); // Anstrengung wurde beim Boxen schon gefragt → nicht doppelt
    try { m.postCheckinSteps(done, () => showSummary(done), { rpe: box ? box.box.effort : null }); } catch (e) { console.error(e); showSummary(done); }
  };
  if (azmUi) return run(azmUi);
  import('./azm-engine-ui.js').then((m) => { if (!azmUi) { azmUi = m; m.init({ rerender: () => render() }); } run(m); render(); }).catch(() => showSummary(done));
}

function render() {
  takeHealthImport();
  const [, name = '', arg] = location.hash.split('/');
  if (name === 'datenschutz') return paint(renderPrivacy(), 'settings');
  if (C.enabled && !C.user) return paint(renderAuth(), 'home');
  // Datenschutz: ohne gültige Einwilligung (Art. 9 DSGVO) nur Einwilligung, Erklärung und Profil (Export/Löschung bleiben möglich).
  if (C.enabled && C.user && LG.needsConsent(state)) {
    if (sessionStorage.getItem('azm-consent-given') === LG.PRIVACY_VERSION) { LG.giveConsent(state); save(); sessionStorage.removeItem('azm-consent-given'); }
    else if (name !== 'settings') return paint(renderConsent(), 'home');
  }
  if (!state.setupDone && name !== 'settings') return paint(renderSetup(), 'home');
  const fn = routes[name] || renderHome;
  const tab = { '': 'home', coach: 'home', food: 'food', mealplan: 'food', training: 'training', progress: 'progress', settings: 'settings', plan: 'settings', supps: 'settings', ...(P6_PREVIEW ? { 'azm-preview': 'training' } : {}) }[name] || 'home';
  paint(fn(arg), tab);
  showPendingHealthImport();
}

// ---------- Apple Health (iOS-Kurzbefehl) ----------
// Eine Web-App kann Apple Health nicht lesen. Ein Kurzbefehl liest Gewicht/Schritte und öffnet #/import?weight=…&steps=…&date=….
// Die Adresse wird sofort aus der Leiste entfernt und bis nach der Anmeldung gemerkt. Gespeichert wird nur nach „Speichern“.
const HI_KEY = 'azm-health-import';
function takeHealthImport() {
  if (!/^#\/import(\?|$)/.test(location.hash)) return;
  try { sessionStorage.setItem(HI_KEY, location.hash.slice(0, 500)); } catch { /* privat: dann eben ohne Merken */ }
  window.history.replaceState(null, '', `${location.pathname}${location.search}#/`);
}
function showPendingHealthImport() {
  if ((C.enabled && !C.user) || !state.setupDone) return;
  let raw = null;
  try { raw = sessionStorage.getItem(HI_KEY); sessionStorage.removeItem(HI_KEY); } catch { /* ohne sessionStorage */ }
  if (raw) healthImportSheet(HI.parseImport(raw));
}
/** Bestätigung vor dem Speichern (nie automatisch). @param {ReturnType<typeof HI.parseImport>} r */
function healthImportSheet(r) {
  const date = r.date ? fmtDate(new Date(`${r.date}T12:00`).getTime()) : '–';
  const oldKg = r.date ? state.bodyweight.find((b) => b.date === r.date) : null;
  const oldSteps = r.date ? (state.steps || []).find((x) => x.date === r.date) : null;
  const row = (label, value, note) => h('div', { class: 'list-row' }, h('span', { class: 'grow' }, label, note ? h('div', { class: 'small muted' }, note) : null), h('strong', {}, value));
  openSheet('Werte aus Apple Health', (close) => h('div', { class: 'stack', 'data-code': 'HEALTH_IMPORT', 'data-ok': r.ok ? '1' : '0' },
    r.ok ? h('p', { class: 'small muted' }, 'Bitte prüfen. Gespeichert wird erst, wenn du auf „Speichern“ tippst.')
      : h('div', { class: 'warnbox small', 'data-code': 'HEALTH_IMPORT_INVALID' }, h('div', {}, 'Diese Werte können nicht übernommen werden. Es wurde nichts gespeichert.'),
        HI.errorTexts(r.errors).map((t) => h('div', {}, `• ${t}`))),
    r.date ? row('Datum', date) : null,
    r.kg !== null ? row('Körpergewicht', `${fmtKg(r.kg)} kg`, oldKg && oldKg.kg !== r.kg ? `ersetzt ${fmtKg(oldKg.kg)} kg` : null) : null,
    r.steps !== null ? row('Schritte', r.steps.toLocaleString('de-DE'), oldSteps && oldSteps.n !== r.steps ? `ersetzt ${oldSteps.n.toLocaleString('de-DE')}` : null) : null,
    r.ignored.length ? h('p', { class: 'small muted' }, `Nicht übernommen (unbekannt): ${r.ignored.slice(0, 5).join(', ')}`) : null,
    r.ok ? h('button', { class: 'btn primary block', 'data-action': 'health-import-save', onclick: () => {
      close();
      const done = HI.applyImport(state, { date: /** @type {string} */ (r.date), kg: r.kg, steps: r.steps });
      save(); render();
      toast(done.kg && done.steps ? 'Gewicht und Schritte gespeichert' : done.kg ? 'Gewicht gespeichert' : 'Schritte gespeichert');
    } }, 'Speichern') : null,
    h('button', { class: 'btn block', 'data-action': 'health-import-cancel', onclick: close }, r.ok ? 'Verwerfen' : 'Schließen')));
}
/** Profil: Anleitung für den Kurzbefehl (eingeklappt in einem Sheet). */
function healthCard() {
  return h('div', { class: 'card stack', 'data-code': 'HEALTH_CARD' },
    h('h2', {}, '❤️ Apple Health verbinden'),
    h('p', { class: 'small muted' }, 'Gewicht und Schritte aus Apple Health mit einem Kurzbefehl übertragen. Du bestätigst jedes Mal, bevor etwas gespeichert wird.'),
    h('button', { class: 'btn block', 'data-action': 'health-guide', onclick: healthGuide }, 'Anleitung anzeigen'));
}
function healthGuide() {
  const tpl = HI.urlTemplate();
  const steps = [
    'Öffne die App „Kurzbefehle“ auf dem iPhone und tippe oben rechts auf „+“. Name: „AZM Gewicht“.',
    'Aktion „Health-Samples suchen“ hinzufügen: Typ „Gewicht“, sortiert nach „Startdatum“, „Neueste zuerst“, Limit 1.',
    'Aktion „Details von Health-Samples abrufen“ → „Wert“. Das ist dein Gewicht in kg.',
    'Optional für Schritte: noch einmal „Health-Samples suchen“ mit Typ „Schritte“, Startdatum „Heute“, gruppiert nach „Tag“, dann „Details abrufen“ → „Wert“.',
    'Aktion „Datum formatieren“: „Aktuelles Datum“, Format „Eigenes“: yyyy-MM-dd.',
    'Aktion „URL“ hinzufügen und die Adresse unten einfügen. Ersetze [Gewicht], [Schritte] und [Datum] durch die Variablen aus den Schritten davor (antippen und auswählen). Ohne Schritte lässt du „&steps=[Schritte]“ einfach weg.',
    'Aktion „URLs öffnen“ hinzufügen. Fertig – Kurzbefehl starten. AZM öffnet sich und zeigt die Werte zum Bestätigen.',
  ];
  const input = h('input', { class: 'text-input', type: 'text', readonly: 'readonly', value: tpl, 'data-code': 'HEALTH_URL', onclick: (/** @type {any} */ e) => e.target.select() });
  openSheet('Apple Health verbinden', h('div', { class: 'stack', 'data-code': 'HEALTH_GUIDE' },
    h('p', { class: 'small' }, 'AZM kann Apple Health nicht direkt lesen. Ein Kurzbefehl auf deinem iPhone holt die Werte und schickt sie an AZM. So geht’s:'),
    h('ol', { class: 'small stack', style: 'padding-left:20px;margin:0' }, steps.map((t) => h('li', {}, t))),
    h('div', { class: 'group-label' }, 'Adresse für die Aktion „URL“'),
    input,
    h('button', { class: 'btn primary block', 'data-action': 'health-copy', onclick: async () => {
      try { await navigator.clipboard.writeText(tpl); toast('Adresse kopiert'); } catch { input.select(); toast('Bitte die markierte Adresse kopieren'); }
    } }, 'Adresse kopieren'),
    h('p', { class: 'small muted' }, 'Der Kurzbefehl öffnet AZM im Browser. Melde dich dort einmal mit deinem Konto an, dann siehst du die Werte auch in der App auf dem Home-Bildschirm. Tipp: Unter „Automation“ kannst du den Kurzbefehl z. B. jeden Morgen starten lassen – speichern musst du trotzdem selbst.'),
    h('p', { class: 'small muted' }, 'Gewicht siehst du unter Fortschritt › Körpergewicht, Schritte unter Fortschritt › Schritte.')));
}
/** Fortschritt: Schritte (nur wenn welche übertragen wurden). */
function stepsProgress() {
  const list = (state.steps || []).filter((x) => x && typeof x.date === 'string' && Number.isInteger(x.n));
  if (!list.length) return null;
  const last = list[list.length - 1];
  const since = new Date(); since.setHours(0, 0, 0, 0); since.setDate(since.getDate() - 6);
  const week = list.filter((x) => new Date(`${x.date}T12:00`) >= since);
  const avg = week.length ? Math.round(week.reduce((a, x) => a + x.n, 0) / week.length) : null;
  const pts = list.slice(-30).map((x) => ({ x: new Date(`${x.date}T12:00`).getTime(), y: x.n }));
  return h('div', { class: 'card stack', 'data-code': 'STEPS_CARD' },
    h('div', { class: 'row between' }, h('h2', {}, '👣 Schritte'), h('span', { class: 'small muted' }, 'aus Apple Health')),
    h('p', { class: 'small' }, `${fmtDate(new Date(`${last.date}T12:00`).getTime())}: ${last.n.toLocaleString('de-DE')} Schritte${avg !== null && week.length > 1 ? ` · Schnitt 7 Tage: ${avg.toLocaleString('de-DE')}` : ''}`),
    pts.length > 1 ? lineChart(pts, { unit: '' }) : null);
}

function paint(node, tab) {
  const scroller = document.getElementById('scroller');
  const same = view.dataset.route === location.hash;
  const y = same ? scroller.scrollTop : 0;
  view.dataset.route = location.hash;
  if (!same && node.classList) node.classList.add('enter');
  view.replaceChildren(node);
  document.getElementById('brand').hidden = !!view.querySelector('.logo');
  document.body.classList.toggle('home-on', !!view.querySelector('.home-head'));
  const loggedIn = !(C.enabled && !C.user) && state.setupDone;
  const screen = loggedIn ? SCREEN_OF_TAB[tab] : null;
  const bgEl = document.getElementById('homebg');
  document.body.classList.toggle('bg-on', !!screen);
  document.body.dataset.screen = screen || '';
  document.body.classList.toggle('bg-space', !!screen && tab !== 'home' && !(tab === 'training' && state.active) && view.dataset.route.split('/').length <= 2);
  if (screen && !state.profile.gender && /^(male|female)$/.test(sessionStorage.getItem('azm-gender') || '')) { state.profile.gender = sessionStorage.getItem('azm-gender'); save({ silent: true }); }
  if (screen) precacheMedia();
  if (state.exercises) setTimeout(() => D.fillDemos(Object.values(state.exercises)), 1500);
  if (screen) {
    const src = getBackground(screen, genderOf());
    showBg(src);
  }
  const brandImg = document.querySelector('#brand img');
  brandImg.src = screen ? 'icons/logo-light.png' : 'icons/logo.png';
  document.getElementById('tabs').hidden = C.enabled && !C.user;
  document.querySelectorAll('#tabs a').forEach((a) => a.classList.toggle('active', a.dataset.tab === tab));
  scroller.scrollTop = y;
  if (scrollToOpen) {
    scrollToOpen = false;
    const el = view.querySelectorAll('.entry')[openIdx];
    if (el) setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  }
}

const go = (hash) => { if (location.hash === hash) render(); else location.hash = hash; };
window.addEventListener('hashchange', render);

// ---------------- Anmeldung ----------------
const inviteCode = new URLSearchParams(location.search).get('invite') || sessionStorage.getItem('invite');
if (inviteCode) sessionStorage.setItem('invite', inviteCode);
let authMode = inviteCode ? 'signup' : 'login';

function renderAuth() {
  const msg = h('p', { class: 'small error' });
  const field = (l, el) => h('label', { class: 'field' }, h('span', { class: 'small muted' }, l), el);
  const email = h('input', { class: 'text-input', type: 'email', autocomplete: 'email', inputmode: 'email', placeholder: 'name@beispiel.de' });
  const pw = h('input', { class: 'text-input', type: 'password', autocomplete: authMode === 'signup' ? 'new-password' : 'current-password', placeholder: 'mind. 6 Zeichen' });
  const name = h('input', { class: 'text-input', type: 'text', autocomplete: 'given-name', placeholder: 'Vorname' });
  // Release 2.0: Code nicht automatisch groß schreiben/korrigieren lassen (iOS); kürzerer Platzhalter passt auf 320 px.
  const invite = h('input', { class: 'text-input', type: 'text', value: inviteCode || '', placeholder: 'aus deiner Einladung', autocapitalize: 'off', autocorrect: 'off', autocomplete: 'off', spellcheck: 'false' });
  let gender = sessionStorage.getItem('azm-gender') || '';
  const gWrap = h('div');
  const drawG = () => gWrap.replaceChildren(genderPicker(gender, (k) => { gender = k; sessionStorage.setItem('azm-gender', k); drawG(); }));
  drawG();
  const busy = async (btn, fn) => {
    btn.disabled = true; msg.textContent = '';
    try { await fn(); } catch (e) { msg.textContent = e.message; } finally { btn.disabled = false; }
  };
  const page = h('div', { class: 'page' }, h('h1', { class: 'logo' }, h('img', { src: 'icons/logo-stack.png', alt: 'AZM' })));
  if (authMode === 'login') {
    const btn = h('button', { class: 'btn primary block big', onclick: () => busy(btn, async () => {
      if (!email.value.trim() || !pw.value) throw new Error('Bitte E-Mail und Passwort eingeben.');
      await C.signIn(email.value.trim(), pw.value); render();
    }) }, 'Anmelden');
    // Release 2.0: Enter/„Los“ auf der iPhone-Tastatur meldet an (Doppelabsendung verhindert busy()).
    pw.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !btn.disabled) btn.click(); });
    // Release 2.0: der Knopf selbst ist während des Versands gesperrt (kein zweiter Link per Doppeltipp).
    const forgot = h('button', { class: 'btn ghost block', onclick: () => busy(forgot, async () => {
      if (!email.value.trim()) throw new Error('Bitte zuerst deine E-Mail eingeben.');
      await C.resetPassword(email.value.trim());
      msg.textContent = 'Wir haben dir einen Link zum Zurücksetzen geschickt.';
    }) }, 'Passwort vergessen?');
    page.append(h('div', { class: 'card stack' }, h('h2', {}, 'Anmelden'), field('E-Mail', email), field('Passwort', pw), msg, btn, forgot),
    h('button', { class: 'btn ghost block', onclick: () => { authMode = 'signup'; render(); } }, 'Neues Konto mit Einladung erstellen'));
  } else {
    const btn = h('button', { class: 'btn primary block big', onclick: () => busy(btn, async () => {
      if (!name.value.trim()) throw new Error('Bitte gib deinen Namen ein.');
      if (!gender) throw new Error('Bitte wähle dein Geschlecht.');
      if (!email.value.trim() || !pw.value) throw new Error('Bitte E-Mail und Passwort eingeben.');
      if (!consentBoxes.ok()) throw new Error('Bitte bestätige die Datenschutzerklärung und die Einwilligung.');
      sessionStorage.setItem('azm-consent-given', LG.PRIVACY_VERSION);
      const r = await C.signUp(name.value.trim(), email.value.trim(), pw.value, invite.value.trim());
      sessionStorage.removeItem('invite');
      if (r.confirm) { authMode = 'login'; render(); toast('Fast fertig: Bestätige den Link in deiner E-Mail.'); }
      else render();
    }) }, 'Konto erstellen');
    const consentBoxes = consentChecks();
    page.append(h('div', { class: 'card stack' }, h('h2', {}, 'Konto erstellen'),
      field('Name', name), h('div', { class: 'field' }, h('span', { class: 'small muted' }, 'Geschlecht'), gWrap), field('E-Mail', email), field('Passwort', pw), field('Einladungscode', invite), consentBoxes.el, msg, btn),
    h('button', { class: 'btn ghost block', onclick: () => { authMode = 'login'; render(); } }, 'Ich habe schon ein Konto'));
  }
  page.append(h('a', { class: 'btn ghost block', href: '#/datenschutz', 'data-code': 'PRIVACY_LINK' }, 'Datenschutzerklärung'));
  const hint = installHint(); if (hint) page.append(hint);
  return page;
}

// ---------- Datenschutz (js/legal.js) ----------
/** Zwei Pflicht-Haken: Erklärung gelesen + ausdrückliche Einwilligung Gesundheitsdaten. */
function consentChecks() {
  const v = { privacy: false, health: false };
  const box = (k) => {
    const b = h('button', { type: 'button', class: 'list-row consent-row', 'data-consent': k, 'aria-pressed': 'false', onclick: () => {
      v[k] = !v[k]; b.setAttribute('aria-pressed', String(v[k])); b.querySelector('.cb').classList.toggle('on', v[k]);
    } }, h('span', { class: 'cb' }), h('span', { class: 'grow small left' }, LG.CONSENT_TEXTS[k]));
    return b;
  };
  return { el: h('div', { class: 'stack', 'data-code': 'CONSENT_CHECKS' }, box('privacy'), box('health'),
    h('a', { class: 'small', href: '#/datenschutz', target: '_self' }, 'Datenschutzerklärung lesen')), ok: () => v.privacy && v.health };
}

function privacyBody() {
  return h('div', { class: 'stack privacy-text', 'data-code': 'PRIVACY_TEXT' },
    LG.controllerComplete() ? null : h('p', { class: 'small warn', 'data-code': 'PRIVACY_CONTROLLER_MISSING' }, 'Entwurf: Die Angaben zum Verantwortlichen werden noch ergänzt.'),
    LG.privacySections().map((x) => h('section', { class: 'stack' }, h('h3', {}, x.title), x.paras.map((t) => h('p', { class: 'small' }, t)))));
}

function renderPrivacy() {
  return h('div', { class: 'page' }, h('div', { class: 'top' }, h('h1', {}, 'Datenschutz')),
    h('div', { class: 'card stack' }, privacyBody()),
    h('button', { class: 'btn block', onclick: () => { if (window.history.length > 1) window.history.back(); else go('#/'); } }, 'Zurück'));
}

function renderConsent() {
  const boxes = consentChecks();
  const msg = h('p', { class: 'small error' });
  const page = h('div', { class: 'page' }, h('h1', { class: 'logo' }, h('img', { src: 'icons/logo-stack.png', alt: 'AZM' })));
  page.append(h('div', { class: 'card stack', 'data-code': 'CONSENT_SCREEN' }, h('h2', {}, 'Datenschutz'),
    h('p', { class: 'small' }, LG.consentOf(state) ? 'Die Datenschutzerklärung wurde aktualisiert. Bitte bestätige sie einmal neu.'
      : 'AZM speichert Trainings-, Körper- und Ernährungsdaten. Das sind Gesundheitsdaten. Dafür brauchen wir einmal deine ausdrückliche Einwilligung.'),
    boxes.el, msg,
    h('button', { class: 'btn primary block big', 'data-action': 'consent-accept', onclick: () => {
      if (!boxes.ok()) { msg.textContent = 'Bitte setze beide Haken.'; return; }
      LG.giveConsent(state); save(); render();
    } }, 'Einwilligen und weiter'),
    h('button', { class: 'btn ghost block', 'data-action': 'consent-decline', onclick: () => openSheet('Ohne Einwilligung', h('div', { class: 'stack' },
      h('p', { class: 'small' }, 'Ohne Einwilligung kann AZM deine Gesundheitsdaten nicht verarbeiten. Im Profil kannst du deine Daten exportieren oder dein Konto löschen.'),
      h('button', { class: 'btn block', onclick: () => { closeSheet(); go('#/settings'); } }, 'Zum Profil (Export, Konto löschen)'),
      h('button', { class: 'btn block', onclick: async () => { closeSheet(); await C.signOut(); render(); } }, 'Abmelden'))) }, 'Nicht einwilligen')));
  return page;
}

function privacyConsentCard() {
  const c = LG.consentOf(state);
  return h('div', { class: 'card stack', 'data-code': 'PRIVACY_CONSENT_CARD' }, h('h2', {}, '🔒 Datenschutz'),
    h('p', { class: 'small muted' }, c ? `Einwilligung erteilt am ${fmtDate(c.at)} (Fassung ${c.version.split('-').reverse().join('.')}).` : 'Keine gültige Einwilligung.'),
    h('a', { class: 'btn block', href: '#/datenschutz' }, 'Datenschutzerklärung lesen'),
    c ? h('button', { class: 'btn danger block', 'data-action': 'consent-withdraw', onclick: () => confirmSheet('Einwilligung widerrufen?',
      'AZM verarbeitet deine Gesundheitsdaten dann nicht mehr. Die App ist bis zu einer neuen Einwilligung gesperrt; Export und Konto löschen bleiben hier im Profil möglich.',
      'Widerrufen', () => { LG.withdrawConsent(state); save(); render(); }, true) }, 'Einwilligung widerrufen') : null);
}

function askNewPassword() {
  openSheet('Neues Passwort', (close) => {
    const pw = h('input', { class: 'text-input', type: 'password', autocomplete: 'new-password', placeholder: 'mind. 6 Zeichen' });
    const msg = h('p', { class: 'small error' });
    return h('div', { class: 'stack' }, pw, msg, h('button', { class: 'btn primary block', onclick: guarded(async () => {
      try { await C.setPassword(pw.value); close(); toast('Passwort geändert'); render(); } catch (e) { msg.textContent = e.message; }
    }) }, 'Speichern'));
  });
}

// ---------------- Einrichtung ----------------
function renderSetup() {
  const pending = sessionStorage.getItem('azm-gender');
  if (!state.profile.gender && (pending === 'male' || pending === 'female')) { state.profile.gender = pending; save({ silent: true }); }
  // Schlankes Onboarding (15.12.): jede Frage nur einmal, ein empfohlener Weg (Intelligenter Plan, Fragen einzeln), kein KI-Weg
  // ohne Freigabe. Geschlecht nur, wenn es noch nicht bekannt ist (bei der Registrierung bereits erfasst).
  const begin = () => { state.setupDone = true; save(); };
  return h('div', { class: 'page' },
    h('h1', { class: 'logo' }, h('img', { src: 'icons/logo-stack.png', alt: 'AZM' })),
    state.profile.gender ? null : h('div', { class: 'card stack' }, h('h2', {}, 'Du bist …'),
      h('p', { class: 'small muted' }, 'Danach richten sich die Bilder in der App und später die Berechnung deines Bedarfs.'),
      genderPicker(state.profile.gender, (k) => { sessionStorage.setItem('azm-gender', k); setGender(k); })),
    h('div', { class: 'card stack', 'data-code': 'SETUP' },
      h('h2', {}, 'Wie willst du starten?'),
      AZM_ENGINE_UI ? h('button', { class: 'btn primary block', 'data-action': 'setup-engine', onclick: () => { begin(); sessionStorage.setItem('azm-open-wizard', '1'); go('#/training'); } }, 'Plan für mich erstellen (empfohlen)') : null,
      AZM_ENGINE_UI ? h('p', { class: 'small muted' }, 'Ein paar kurze Fragen nacheinander (Tage, Dauer, Ort, Erfahrung, Ausdauer). Danach steht dein Plan im Training bereit.') : null,
      h('button', { class: `btn ${AZM_ENGINE_UI ? '' : 'primary '}block`, 'data-action': 'setup-template', onclick: () => { S.applyTemplate({ plan: true, supps: false }); go('#/'); } }, '„5er-Split (Vorlage)“ übernehmen'),
      h('button', { class: 'btn block', 'data-action': 'setup-blank', onclick: () => { S.startBlank(); go('#/plan'); } }, 'Eigenen Plan zusammenstellen'),
      !AZM_ENGINE_UI && AI.canUse() ? h('button', { class: 'btn block', onclick: () => AI.runPlanWizard() }, '✨ Plan von der KI erstellen lassen') : null),
    installHint());
}

let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; render(); });
window.addEventListener('appinstalled', () => { installPrompt = null; render(); });

function installHint() {
  if (isStandalone()) return null;
  const android = /android/i.test(navigator.userAgent);
  return h('div', { class: 'card hint stack' },
    h('strong', {}, 'Tipp: Als App installieren'),
    installPrompt
      ? h('button', { class: 'btn primary block', onclick: async () => { installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null; render(); } }, '📲 AZM installieren')
      : h('p', { class: 'small' }, android
        ? 'Tippe in Chrome oben rechts auf ⋮ und dann auf „App installieren“ bzw. „Zum Startbildschirm hinzufügen“. Danach startet AZM wie eine normale App, auch ohne Empfang.'
        : 'Tippe in Safari unten auf das Teilen-Symbol (Quadrat mit Pfeil) und dann auf „Zum Home-Bildschirm“. Danach startet AZM wie eine normale App, auch ohne Empfang.'));
}

// ---------------- Heute ----------------
let homeMore = false;
function renderHome() {
  const plan = S.todayPlan();
  const page = h('div', { class: 'page' });
  const hr = new Date().getHours();
  const name = ((C.profile && C.profile.name) || state.profile.name || '').split(' ')[0];
  const greet = hr < 11 ? 'Guten Morgen' : hr < 18 ? 'Hallo' : 'Guten Abend';
  const head = h('div', { class: 'home-head' },
    h('div', { class: 'top' }, h('img', { class: 'logo top-logo', src: 'icons/logo-light.png', alt: 'AZM' }),
      h('button', { class: 'bell', onclick: () => go('#/settings'), 'aria-label': 'Erinnerungen' },
        (() => { const x = h('span'); x.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15Z"/><path d="M10 20.5a2 2 0 0 0 4 0"/></svg>'; return x; })())),
    h('h1', { class: 'hello' }, h('span', { class: 'light' }, name ? `${greet},` : greet), name ? h('br') : null, name ? `${name} ${hr < 11 ? '☀️' : hr < 18 ? '💪' : '🌙'}` : null));
  page.append(head);
  const hero = (k, title, sub, btnText, onStart, ...more) => h('div', { class: 'hero' },
    h('div', { class: 'k' }, k), h('h2', {}, title), sub ? h('div', { class: 'sub' }, sub) : null,
    btnText ? h('button', { class: 'hero-btn', onclick: onStart }, h('span', { class: 'play' }, '▶'), btnText) : null,
    more.filter(Boolean).length ? h('div', { class: 'hero-links' }, more.filter(Boolean)) : null);
  const link = (txt, fn) => h('button', { class: 'hero-link', onclick: fn }, txt);
  const mins = (d) => Math.max(15, Math.round(d.items.reduce((a, it) => a + ((it.targets || it.reps || [1, 1, 1, 1]).length || 4) * 2.5, 0) / 5) * 5);
  const put = (el) => head.append(el);
  const ep = AZM_ENGINE_UI ? engineToday(state.azmEngine, S.weekdayIndex()) : null;
  const homeNotice = SG.currentNotice(state);
  const todayExtras = S.extrasFor(new Date());
  // Ruhetag mit eingeplantem Extra (z. B. Boxen): das Extra steht oben in der Heute-Karte statt „Ruhetag“.
  let heroExtra = null;
  const extraHero = (k) => {
    const x = todayExtras[0];
    heroExtra = x;
    put(hero(k, extraLabel(x), x.t === 'box' ? 'Runden-Timer mit Ansage' : 'Heute extra eingeplant', 'Los geht\'s', fresh(() => startExtra(new Date(), x)),
      link('Extra oder Cardio', chooseDay)));
  };
  if (homeNotice) {
    // P0.1b.3: ab S3 keine Trainingsaufforderung auf der Startseite.
    put(hero('Sicherheitshinweis', homeNotice.title, null, 'Hinweis ansehen', () => SG.showSafety(homeNotice, null,
      state.active ? [['Aufzeichnung öffnen', () => go('#/training')]] : [['Bereits Erledigtes eintragen', () => { S.startRecording(); openIdx = 0; go('#/training'); }]])));
  } else if (state.active) {
    put(hero('Training läuft', state.active.dayName, null, 'Weiter', () => go('#/training')));
  } else if (ep) {
    // Übernommener Engine-Plan gilt auch auf der Startseite (wie im Coach). Gestartet wird die Aufzeichnung; die
    // Engine ordnet sie danach der Einheit zu. Der App-Wochenplan bleibt als Vorlage unter „Extra oder Cardio“.
    const nextTxt = ep.next ? `Als Nächstes: ${S.WEEKDAYS[ep.nextWeekday]} – ${sessionLabel(ep.next)}` : null;
    const rec = (/** @type {any} */ s) => fresh(() => startEngine(s));
    const info = (/** @type {any} */ s) => { const m = ep.minutes(s); const n = Array.isArray(s.exercises) ? s.exercises.length : 0; return `${n} ${n === 1 ? 'Übung' : 'Übungen'}${m ? ` · ca. ${m} Min` : ''}`; };
    if (plan.doneToday) put(hero('Heute · erledigt ✓', plan.doneToday.dayName, nextTxt, 'Extra', chooseDay));
    else if (ep.today) put(hero(`Heute · ${S.WEEKDAYS[S.weekdayIndex()]}`, sessionLabel(ep.today), info(ep.today), 'Los geht\'s', rec(ep.today),
      link('Plan ansehen', () => go('#/training')), link('Extra oder Cardio', chooseDay)));
    else if (todayExtras.length) extraHero('Heute · Ruhetag mit Extra');
    else put(hero('Heute · Ruhetag', 'Ruhetag 😴', nextTxt, ep.next ? 'Trainieren' : 'Extra', ep.next ? rec(ep.next) : chooseDay,
      ep.next && link('Extra oder Cardio', chooseDay)));
  } else if (plan.doneToday) {
    put(hero('Heute · erledigt ✓', plan.doneToday.dayName,
      plan.next ? `Als Nächstes: ${S.WEEKDAYS[plan.nextWeekday]} – ${plan.next.name}` : null,
      'Extra', chooseDay));
  } else if (plan.restToday && todayExtras.length && !plan.moved) {
    extraHero('Heute · Ruhetag mit Extra');
  } else if (plan.restToday) {
    put(hero(plan.moved ? 'Heute · verschoben' : 'Heute · Ruhetag', 'Ruhetag 😴',
      plan.next ? `Als Nächstes: ${S.WEEKDAYS[plan.nextWeekday]} – ${plan.next.name}` : null,
      plan.next ? 'Trainieren' : 'Extra', plan.next ? fresh(() => withCheckin(() => start(plan.next.id))) : chooseDay,
      plan.moved && link('↩ Verschieben rückgängig', () => { S.resetDay(new Date()); if (plan.next && S.isMoved(plan.nextDate)) S.resetDay(plan.nextDate); render(); }),
      plan.next && link('Extra oder Cardio', chooseDay)));
  } else if (plan.today) {
    const n = plan.today.items.length;
    put(hero(plan.moved ? 'Heute · verschoben' : `Heute · ${S.WEEKDAYS[S.weekdayIndex()]}`, plan.today.name,
      `${n} ${n === 1 ? 'Übung' : 'Übungen'} · ca. ${mins(plan.today)} Min`, 'Los geht\'s', fresh(() => withCheckin(() => start(plan.today.id))),
      link('Verschieben', () => moveDialog(new Date())), link('Extra oder Cardio', chooseDay)));
  } else {
    put(hero('Heute', 'Noch kein Plan', 'Dein Plan hat noch keine Trainingstage.', 'Plan', () => go('#/plan')));
  }

  // „Heute“ auf einen Blick: Essen (übrig vs. Ziel, Eiweiß) und EIN Tipp mit kurzem Grund; darunter Woche/Serie/Wasser.
  page.append(todayCard(!state.active && !homeNotice));
  page.append(ringsCard());
  if (!state.active) page.append(coachSection('home') || '');
  // Coach-Karten (js/azm-coach-cards.js): verpasste Einheit nachholen, Wochenrückblick – nur mit AZM_COACH_UI, nach Bestätigung.
  page.append(cc()?.missedSessionCard({ start: (id) => withCheckin(() => start(id)), rerender: render }) || '', cc()?.weeklyReviewCard({ rerender: render }) || '');
  if (!state.active) page.append(azmSection('home') || '');
  const extras = todayExtras.filter((x) => x !== heroExtra);
  if (extras.length && !state.active && !homeNotice) {
    page.append(h('div', { class: 'card stack' }, h('div', { class: 'muted small' }, 'Heute extra eingeplant'),
      extras.map((x) => h('button', { class: 'btn block left', onclick: fresh(() => startExtra(new Date(), x)) },
        h('span', { class: 'grow' }, extraLabel(x)), h('span', {}, 'Start ›')))));
  }
  page.append(onboardingCard() || '');
  if (!state.active) page.append(CO.deloadCard() || '');
  page.append(I.homeReview() || '');
  if (state.supps.some((x) => S.suppDue(x))) page.append(suppToday());
  // Weniger auf einmal: Monatsrückblick, Buddy und eine leere Supplement-Karte stehen unter „Mehr anzeigen“.
  const more = [CO.homeMonth(), B.homeCard(), state.supps.some((x) => S.suppDue(x)) ? null : suppToday()].filter(Boolean);
  if (more.length) {
    page.append(h('button', { class: 'btn ghost block', 'data-action': 'home-more', 'aria-expanded': homeMore ? 'true' : 'false', onclick: () => { homeMore = !homeMore; render(); } },
      homeMore ? 'Weniger Karten' : `Weitere Karten (${more.length})`));
    if (homeMore) more.forEach((c) => page.append(c));
  }
  // Körpergewicht nicht mehr auf der Startseite (Wunsch Auftraggeber 15.12.); Eintragen unter Fortschritt › Körpergewicht.
  const hint = installHint(); if (hint) page.append(hint);
  const rest = h('div', { class: 'home-rest' });
  while (head.nextSibling) rest.append(head.nextSibling);
  page.append(rest);
  return page;
}

// ---------- Heute: Essen auf einen Blick + ein Tipp ----------
/** Heute Gegessenes (Tagebuch + abgehakte Supplemente mit Nährwerten). */
function eatenToday() {
  const n = F.N();
  const k = dayKey();
  const sum = { kcal: 0, protein: 0 };
  for (const en of n.log || []) {
    if (en.deleted || en.date !== k) continue;
    const t = F.totals(en.items, en.factor);
    sum.kcal += t.kcal; sum.protein += t.protein;
  }
  for (const sp of state.supps) if (S.suppDone(sp.id)) { const m = F.suppMacroValues(sp); if (m) { sum.kcal += m.kcal || 0; sum.protein += m.protein || 0; } }
  return sum;
}
/** Ein Tipp mit kurzem Grund – aus vorhandenen Ausgaben (Essen-Coach), keine neuen Gesundheitsaussagen. */
function homeTip(tt, sum) {
  let mh = null; try { mh = F.mealHint ? F.mealHint() : null; } catch (e) { console.error(e); }
  if (mh && mh.text) return { text: mh.text, reason: mh.reason || null, code: 'HOME_HINT' };
  if (tt && tt.protein && sum.protein < tt.protein) return { text: `Noch ${Math.round(tt.protein - sum.protein)} g Eiweiß bis zu deinem Tagesziel.`, reason: tt.reason || null, code: 'HOME_HINT_PROTEIN' };
  return null;
}
function todayCard(showTip) {
  const sum = eatenToday();
  let tt = null; try { tt = F.todayTarget ? F.todayTarget() : null; } catch (e) { console.error(e); }
  const fmtK = (v) => Math.round(v).toLocaleString('de-DE');
  const bar = (frac) => h('span', { class: 'tile-bar today-bar' }, h('i', { style: `width:${Math.max(0, Math.min(1, frac || 0)) * 100}%` }));
  const card = h('button', { class: 'card stack left today-card', 'data-code': 'HOME_TODAY', onclick: () => go('#/food') });
  if (tt) {
    const left = Math.round(tt.kcal - sum.kcal);
    card.append(
      h('div', { class: 'row between' }, h('span', { class: 'muted small' }, '🍽️ Essen heute'), h('span', { class: 'muted small' }, `${fmtK(sum.kcal)} von ${fmtK(tt.kcal)} kcal`)),
      h('div', { class: 'today-big', 'data-left': String(left) }, left >= 0 ? `Noch ${fmtK(left)} kcal` : `${fmtK(-left)} kcal über dem Ziel`),
      bar(sum.kcal / tt.kcal),
      tt.protein ? h('div', { class: 'row between small', 'data-code': 'HOME_PROTEIN' }, h('span', {}, '🥩 Eiweiß'), h('span', {}, `${Math.round(sum.protein)} / ${Math.round(tt.protein)} g`)) : null,
      tt.protein ? bar(sum.protein / tt.protein) : null);
  } else {
    card.append(h('div', { class: 'muted small' }, '🍽️ Essen heute'),
      h('div', { class: 'today-big' }, `${fmtK(sum.kcal)} kcal gegessen`),
      h('div', { class: 'small muted' }, 'Noch kein Tagesziel. Im Tab Essen kannst du es mit dem Bedarfsrechner ermitteln.'));
  }
  const tip = showTip ? homeTip(tt, sum) : null;
  if (tip) card.append(h('div', { class: 'today-tip coach-line', 'data-code': tip.code },
    h('div', {}, '💡 ', tip.text), tip.reason ? h('div', { class: 'small muted' }, `Warum? ${tip.reason}`) : null));
  return card;
}

// ---------- Kacheln: Woche, Serie, Wasser ----------
function ringsCard() {
  const mon = new Date(); mon.setHours(0, 0, 0, 0); mon.setDate(mon.getDate() - S.weekdayIndex(mon));
  const done = new Set(state.sessions.filter((s) => s.start >= mon.getTime()).map((s) => dayKey(s.start))).size;
  const goal = B.weekGoal() || 1;
  const n = F.N();
  const water = (n.water || {})[dayKey()] || 0;
  const tile = (emo, value, label, hash) => h('button', { class: 'tile', onclick: () => go(hash) },
    h('div', { class: 'tile-emo' }, emo), h('b', {}, value), h('span', {}, label));
  return h('div', { class: 'tiles' },
    tile('🏋️', `${done}/${goal}`, 'Woche', '#/progress'),
    tile('🔥', String(S.streak()), 'Serie', '#/progress'),
    tile('💧', F.fmtWater ? F.fmtWater(water) : `${(Math.round(water / 100) / 10).toLocaleString('de-DE')} l`, 'Wasser', '#/food'));
}

// ---------- Erste Schritte ----------
function onboardingCard() {
  if (state.onboardingHidden) return null;
  const r = (state.settings.reminders || {});
  const steps = [
    ['Trainingsplan erstellen', !!S.planSource(), () => { sessionStorage.setItem('azm-open-wizard', '1'); go('#/training'); }],
    ['Kalorien- und Eiweißbedarf ermitteln', !!F.N().targets, () => F.runQuestionnaire()],
    ['Supplemente prüfen oder eintragen', !!state.onboardingSupps || state.supps.some((x) => x.macros || x.nutrients), () => { state.onboardingSupps = true; save({ silent: true }); go('#/supps'); }],
    ['App auf den Home-Bildschirm legen', isStandalone(), () => openSheet('Auf den Home-Bildschirm', h('p', {}, /android/i.test(navigator.userAgent) ? 'In Chrome oben rechts auf ⋮ und dann „App installieren“.' : 'In Safari unten auf Teilen (Quadrat mit Pfeil) und dann „Zum Home-Bildschirm“. Danach die App von dort öffnen.'))],
    ['Erinnerungen einschalten', !!r.on, () => go('#/settings')],
    ['Körpergewicht eintragen', state.bodyweight.length > 0, () => askBodyweight(null)],
    ['Erstes Training abschließen', state.sessions.length > 0, () => go('#/training')],
  ];
  const open = steps.filter((x) => !x[1]).length;
  if (!open) return null;
  return h('div', { class: 'card stack onboarding' },
    h('div', { class: 'row between' }, h('h2', {}, '👋 Erste Schritte'), h('span', { class: 'pill' }, `${steps.length - open}/${steps.length}`)),
    h('p', { class: 'small muted' }, 'So holst du das Meiste aus AZM heraus. Antippen, um es zu erledigen.'),
    steps.map(([label, done, act]) => h('button', { class: `check-row ${done ? 'done' : ''}`, disabled: done, onclick: act },
      h('span', { class: 'box' }, done ? '✓' : ''), h('span', { class: 'grow' }, label), done ? null : h('span', { class: 'muted' }, '›'))),
    h('button', { class: 'btn ghost block', onclick: () => { state.onboardingHidden = true; save(); render(); } }, 'Ausblenden'));
}

const extraLabel = (x) => `${x.t === 'cardio' ? '🏃' : x.t === 'box' ? '🥊' : '➕'} ${S.extraName(x)}`;
/** Boxtraining öffnen (beim ersten Mal mit Fragen zur Ausrüstung). @param {(started: boolean) => void} [then] */
const startBox = (then) => BX.open({ blocked: blockedStart, go }, then);
const boxButton = (onclick, cls = 'btn block left') => h('button', { class: cls, 'data-action': 'box-open', onclick },
  h('span', { class: 'grow' }, h('div', {}, '🥊 Boxtraining'), h('div', { class: 'small muted' }, 'Runden-Timer mit Ansage')));

function chooseDay() {
  openSheet('Extra-Training', (close) => h('div', { class: 'stack' },
    h('button', { class: 'btn primary block left', onclick: fresh(() => { close(); startCardio(); }) },
      h('span', { class: 'grow' }, h('div', {}, '🏃 Nur Cardio'), h('div', { class: 'small' }, 'Laufband, Rad, Crosstrainer …'))),
    boxButton(fresh(() => { close(); startBox(); })),
    h('button', { class: 'btn block left', onclick: fresh(() => { close(); start(null); }) },
      h('span', { class: 'grow' }, h('div', {}, '➕ Freies Training'), h('div', { class: 'small muted' }, 'Übungen selbst zusammenstellen'))),
    h('div', { class: 'small muted' }, 'Oder eine Einheit aus deinem Plan:'),
    S.planDays().map((d) =>
      h('button', { class: 'btn block left', onclick: fresh(() => { close(); withCheckin(() => start(d.id)); }) }, d.name))));
}

function planExtra(date) {
  const k = dayKey(date);
  const title = new Date(date).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'short' });
  const add = (item, close) => {
    close();
    if (k === dayKey() && !state.active) {
      return confirmSheet('Gleich starten?', 'Das Extra ist für heute. Willst du direkt loslegen?', 'Jetzt starten', fresh(() => (item.t === 'cardio' ? startCardio() : item.t === 'box' ? startBox() : start(item.dayId))));
    }
    S.addExtra(date, item); render(); toast(`Eingeplant für ${title}`);
  };
  openSheet(`Extra für ${title}`, (close) => h('div', { class: 'stack' },
    h('button', { class: 'btn primary block left', onclick: () => add({ t: 'cardio' }, close) },
      h('span', { class: 'grow' }, h('div', {}, '🏃 Cardio'), h('div', { class: 'small' }, 'Laufband, Rad, Crosstrainer …'))),
    boxButton(() => add({ t: 'box' }, close)),
    h('div', { class: 'small muted' }, 'Oder eine Einheit aus deinem Plan:'),
    S.planDays().map((d) => h('button', { class: 'btn block left', onclick: () => add({ t: 'day', dayId: d.id }, close) }, d.name)),
    k !== dayKey() ? null : h('button', { class: 'btn ghost block', onclick: fresh(() => { close(); start(null); }) }, '➕ Freies Training jetzt starten')));
}

/** P0.1b.4 (B16): Ein eingeplantes Extra wird nur entfernt, wenn wirklich eine Session gestartet wurde. */
function startExtra(date, x) {
  if (x.t === 'box') { startBox((ok) => { if (ok === true) S.removeExtra(date, x.id); }); return false; }
  const ok = x.t === 'cardio' ? startCardio() : start(x.dayId);
  if (ok === true) S.removeExtra(date, x.id);
  return ok === true;
}

/** Startet Cardio. Rückgabe true nur, wenn eine neue Session gestartet wurde (P0.1b.4, B16). */
function startCardio() {
  if (state.active) { go('#/training'); return false; }
  unlockAudio();
  // P0.1b.2: bei aktueller Stop-/Dringend-/Notfallmeldung kein Start, Sicherheitsinformation zuerst.
  // P0.1b.3 (B12.1): Startsperre ZUERST – vorher wird keine Übung dauerhaft angelegt.
  if (!S.startSession(null)) { blockedStart(); return false; }
  const cardio = Object.values(state.exercises).find((e) => e.type === 'cardio' && !e.box) || S.addExercise('Cardio', 'cardio');
  state.active.dayName = 'Cardio';
  state.active.entries = [S.newEntry(cardio.id, ['20-30 Min'])];
  save();
  openIdx = 0;
  go('#/training');
  return true;
}

/** Einheit des Engine-Plans starten: erst Check-in-Fragen, dann Aufzeichnung mit den Übungen der Einheit. */
function startEngine(sess, checkedIn = false) {
  unlockAudio();
  const begin = () => {
    if (!state.active) {
      const day = S.planDays().find((d) => d.engine === sess) || { id: Number.isInteger(sess.weekday) ? `eng:${sess.weekday}` : null, name: sessionLabel(sess) };
      if (!S.startGuided(day, azmUi ? azmUi.sessionEntries(sess) : [])) { blockedStart(); return; }
    }
    openIdx = 0; go('#/training');
  };
  // Beta 15.12.: nach dem Check-in fragt die Engine fällige Steigerungen einzeln ab (nur wenn es welche gibt).
  const go2 = () => (azmUi && !state.active ? azmUi.askProgressions(sess, begin) : begin());
  if (checkedIn) { if (azmUi) go2(); else import('./azm-engine-ui.js').then((m) => { if (!azmUi) { azmUi = m; m.init({ rerender: () => render() }); } go2(); }).catch(begin); return; }
  withCheckin(go2);
}

/** Beim Trainingsstart zuerst „Wie fühlst du dich heute?“ (Schritt für Schritt, überspringbar; nur mit Engine-Schalter).
 * Lädt das Engine-Modul bei Bedarf; scheitert das Laden, startet das Training direkt. */
function withCheckin(fn) {
  if (!AZM_ENGINE_UI || state.active) return fn();
  const st0 = state;
  const run = (m) => m.checkinThenStart(() => (state !== st0 ? discardStale() : fn()));
  if (azmUi) return run(azmUi);
  import('./azm-engine-ui.js').then((m) => { if (!azmUi) { azmUi = m; m.init({ rerender: () => render() }); } run(m); }).catch(() => fn());
}

/** Startet eine Einheit. Rückgabe true nur, wenn eine neue Session gestartet wurde (P0.1b.4, B16). */
function start(dayId) {
  unlockAudio();
  if (state.active) { go('#/training'); return false; }
  const day = dayId ? S.dayById(dayId) : null;
  if (day && day.engine) { startEngine(day.engine, true); return true; }
  if (day) {
    // Eigener Plan: geführt mit Planübungen, Satzzahl und Pause (gleicher Ablauf wie beim Intelligenten Plan).
    const entries = day.items.filter((it) => ex(it.exId)).map((it) => S.guidedEntry({ exId: it.exId, sets: (it.targets || []).length || 3,
      reps: (it.targets || []).length ? (new Set(it.targets.map(String)).size === 1 ? String(it.targets[0]) : it.targets.join('/')) : null,
      restSec: ex(it.exId).rest || state.settings.defaultRest, optional: it.optional, ss: it.ss }));
    if (!S.startGuided(day, entries)) { blockedStart(); return false; }
    openIdx = 0; go('#/training'); CO.afterStart(state.active);
    return true;
  }
  if (!S.startSession(dayId)) { blockedStart(); return false; }
  openIdx = 0;
  go('#/training');
  CO.afterStart(state.active);
  return true;
}

/** P0.1b.4 (B16): Ist ein verzögerter Callback noch gültig? Gleiche Session, Eintrag und Satz noch vorhanden. */
function live(s, e, set) {
  const a = state.active;
  if (!a || (s !== undefined && a !== s)) return false;
  if (e !== undefined && !(Array.isArray(a.entries) && a.entries.includes(e))) return false;
  if (set !== undefined && !(e && Array.isArray(e.sets) && e.sets.includes(set))) return false;
  return true;
}
/** Feldbezogene Herkunft (P0.1b.4, B14): nur die tatsächlich eingegebenen Felder als manuell markieren. */
function markManual(o, ...fields) {
  const m = o.manual && typeof o.manual === 'object' && !Array.isArray(o.manual) ? { ...o.manual } : {};
  for (const f of fields) m[f] = true;
  o.manual = m;
}

/** P0.1b.5 (B21): Veraltete Aktion sichtbar und neutral verwerfen (nichts geändert). */
function discardStale() {
  closeSheet();
  toast('Nicht übernommen: Die Anzeige war nicht mehr aktuell.');
  render();
}
/** P0.1b.5 (B21): Übung noch Teil des aktuellen Zustands (kein verwaistes Objekt nach Konto- oder Zustandswechsel)? */
function liveExo(exo) {
  return !!exo && !!state.exercises && state.exercises[exo.id] === exo;
}
/** P0.1b.5 (B21): Handler an den beim Darstellen gültigen Zustand binden (Start-/Extra-Knöpfe). Nach Konto- oder
 * Zustandswechsel wird die Aktion verworfen statt im neuen Zustand ausgeführt. */
function fresh(fn) {
  const st0 = state;
  return (...a) => (state !== st0 ? discardStale() : fn(...a));
}

/** Start gesperrt (aktuelle Stop-/Dringend-/Notfallmeldung): Sicherheitsinformation; Erledigtes bleibt erfassbar. */
function blockedStart() {
  const d = SG.currentNotice(state) || SG.display({ route: 'STOP_AND_REVIEW', reasonCodes: ['ACUTE_STOP'] });
  SG.showSafety(d, null, [['Bereits Erledigtes eintragen', () => { S.startRecording(); openIdx = 0; go('#/training'); }]]);
}

function suppToday() {
  const due = state.supps.filter((s) => S.suppDue(s));
  const addBtn = h('button', { class: 'btn ghost block', onclick: () => editSupp(null) }, '+ Supplement hinzufügen');
  if (!due.length) {
    return h('div', { class: 'card stack' }, h('h2', {}, 'Supplemente'),
      h('div', { class: 'small muted' }, state.supps.length ? 'Heute steht nichts an.' : 'Noch keine Supplemente. Füg deine hinzu, dann kannst du sie hier abhaken.'), addBtn);
  }
  const training = S.isTrainingDay();
  const groups = ['morning', 'meal', 'evening', 'pre', 'intra', 'post'];
  const done = due.filter((s) => S.suppDone(s.id)).length;
  const card = h('div', { class: 'card stack' },
    h('div', { class: 'row between' }, h('h2', {}, 'Supplemente'), h('span', { class: 'pill' }, `${done}/${due.length}`)),
    h('div', { class: 'small muted' }, training ? 'Heute ist Trainingstag' : 'Heute ist Ruhetag'));
  // Beta-Wunsch Hussein (14.12.): kompakt – zuerst nur die nächsten offenen (max. 4), alles weitere per „Mehr anzeigen“.
  const ordered = groups.flatMap((g) => due.filter((s) => s.time === g));
  const open = ordered.filter((s) => !S.suppDone(s.id));
  if (!suppAll) {
    if (!open.length) card.append(h('div', { class: 'small ok' }, 'Für heute alles abgehakt ✓'));
    open.slice(0, 4).forEach((s) => card.append(suppRow(s)));
  } else {
    for (const g of groups) {
      const list = due.filter((s) => s.time === g);
      if (!list.length) continue;
      card.append(h('div', { class: 'group-label' }, TIMES[g]));
      list.forEach((s) => card.append(suppRow(s)));
    }
    card.append(addBtn);
  }
  card.append(h('button', { class: 'btn ghost block small', 'data-action': 'supps-more', onclick: () => { suppAll = !suppAll; render(); } },
    suppAll ? 'Weniger anzeigen' : `Mehr anzeigen (${due.length})`));
  return card;
}
let suppAll = false;

function suppRow(s, rerender = render) {
  const done = S.suppDone(s.id);
  return h('button', { class: `check-row ${done ? 'done' : ''}`, onclick: () => { S.toggleSupp(s.id); rerender(); } },
    h('span', { class: 'box' }, done ? '✓' : ''),
    h('span', { class: 'grow' }, h('span', {}, s.name), h('span', { class: 'muted small' }, `${s.amount ? ` · ${s.amount}` : ''}${kcalHint(s)}`)));
}
function kcalHint(s) {
  const m = F.suppMacroValues(s);
  return m && m.kcal ? ` · ${Math.round(m.kcal)} kcal` : '';
}

function askBodyweight(last) {
  askNumber('Körpergewicht heute', last ? last.kg : null, (kg) => {
    if (kg == null) return;
    const k = dayKey();
    state.bodyweight = state.bodyweight.filter((b) => b.date !== k);
    state.bodyweight.push({ date: k, kg });
    state.bodyweight.sort((a, b) => a.date.localeCompare(b.date));
    save();
    render();
  }, { unit: 'kg' });
}

// ---------------- Training ----------------
let openIdx = 0;
let scrollToOpen = false;

function renderTraining() {
  const s = state.active;
  // P0.1b.3 (B06/B08/B09): Warnlage aus allen Quellen und der lokalen Aufbewahrung, VOR jeder anderen Ansicht.
  const notice = SG.currentNotice(state);
  if (!s && notice) {
    // Ab S3: keine Start-Knöpfe, keine Aufforderung; Erledigtes bleibt erfassbar.
    return h('div', { class: 'page' }, h('h1', {}, 'Training'), SG.safetyBox(notice),
      SCU.entryButton(() => state, 'training'),
      h('button', { class: 'btn block', 'data-code': 'RECORD_DONE', onclick: () => { S.startRecording(); openIdx = 0; render(); } }, 'Bereits Erledigtes eintragen'),
      recentSessions());
  }
  // P0.1b.3 (B07): ältere/manipulierte aktive Session neutral behandeln (idempotent, bestätigte Werte bleiben).
  // P0.1b.5 (B19): Scheitert die Prüfung, wird die Session weder angezeigt noch ausgewertet (keine ungeprüften Altwerte);
  // nur ein neutraler technischer Hinweis und Verwerfen (Sicherungen bleiben getrennt erhalten). Nur synthetisch
  // auslösbar (gespeicherte JSON-Daten können die Prüfung nicht zum Werfen bringen).
  if (s) {
    let normalized;
    try { normalized = S.normalizeActiveSession(state); } catch (err) {
      console.error(err);
      return h('div', { class: 'page' }, h('h1', {}, 'Aufzeichnung'),
        SG.safetyBox(SG.display({ kind: 'technical', reasonCodes: ['CORE_INTERNAL_ERROR'] })),
        h('p', { class: 'small muted', 'data-code': 'SESSION_CHECK_FAILED' }, 'Die laufende Aufzeichnung konnte nicht geprüft werden. Es wird nichts ausgewertet; deine Daten bleiben unverändert.'),
        h('button', { class: 'btn danger block', onclick: () => confirmSheet('Training verwerfen?', 'Einträge dieses Trainings werden nicht gespeichert. Gesicherte Altwerte bleiben getrennt erhalten.', 'Verwerfen', () => {
          if (!S.discardSession(s)) return discardStale();
          stopTimer(); keepAwake(false); render();
        }, true) }, 'Training verwerfen'),
        recentSessions());
    }
    if (normalized) save({ silent: true });
  }
  if (!s) {
    const plan = S.todayPlan();
    const main = plan.today && !plan.doneToday ? plan.today : null;
    const extras = S.extrasFor(new Date());
    // Übernommener Engine-Plan gilt auch hier (wie Start und Coach).
    const ep = AZM_ENGINE_UI ? engineToday(state.azmEngine, S.weekdayIndex()) : null;
    const epToday = ep && ep.today && !plan.doneToday ? ep.today : null;
    return h('div', { class: 'page' }, h('h1', {}, 'Training'),
      SCU.techHint(notice),
      ep ? (epToday ? h('div', { class: 'card accent stack', 'data-code': 'ENGINE_TODAY' },
        h('div', { class: 'muted small' }, 'Heute laut Plan'),
        h('h2', {}, sessionLabel(epToday)),
        h('p', { class: 'muted small' }, `${(epToday.exercises || []).length} Übungen${ep.minutes(epToday) ? ` · ca. ${ep.minutes(epToday)} Min` : ''}`),
        h('button', { class: 'btn primary block big', onclick: fresh(() => startEngine(epToday)) }, 'Training starten'))
        : h('div', { class: 'card stack' },
          h('div', { class: 'muted small' }, plan.doneToday ? 'Heute erledigt ✓' : 'Heute Ruhetag 😴'),
          ep.next ? h('p', { class: 'muted small' }, `Als Nächstes: ${S.WEEKDAYS[ep.nextWeekday]} – ${sessionLabel(ep.next)}`) : null))
      : main ? h('div', { class: 'card accent stack' },
        h('div', { class: 'muted small' }, plan.moved ? 'Heute (verschoben)' : 'Heute laut Plan'),
        h('h2', {}, main.name),
        h('p', { class: 'muted small' }, `${main.items.length} Übungen`),
        h('button', { class: 'btn primary block big', onclick: fresh(() => withCheckin(() => start(main.id))) }, 'Training starten'))
        : h('div', { class: 'card stack' },
          h('div', { class: 'muted small' }, plan.doneToday ? 'Heute erledigt ✓' : 'Heute Ruhetag 😴'),
          plan.next ? h('p', { class: 'muted small' }, `Als Nächstes: ${S.WEEKDAYS[plan.nextWeekday]} – ${plan.next.name}`) : null),
      extras.length ? h('div', { class: 'card stack' }, h('div', { class: 'muted small' }, 'Heute extra eingeplant'),
        extras.map((x) => h('button', { class: 'btn block left', onclick: fresh(() => startExtra(new Date(), x)) },
          h('span', { class: 'grow' }, extraLabel(x)), h('span', {}, 'Start ›')))) : null,
      coachSection('training'),
      weekAheadCard(),
      azmSection('training'),
      (() => { if (azmUi && sessionStorage.getItem('azm-open-wizard') && S.planSource() !== 'engine') { sessionStorage.removeItem('azm-open-wizard'); setTimeout(() => azmUi.openPlanWizard(), 50); } return null; })(),
      SCU.entryButton(() => state, 'training'),
      h('div', { class: 'card stack' }, h('h2', {}, main ? 'Oder etwas anderes' : 'Training starten'),
        h('button', { class: 'btn block left', onclick: fresh(startCardio) },
          h('span', { class: 'grow' }, h('div', {}, '🏃 Nur Cardio'), h('div', { class: 'small muted' }, 'Laufband, Rad, Crosstrainer …'))),
        boxButton(fresh(() => startBox())),
        h('button', { class: 'btn block left', onclick: fresh(() => start(null)) },
          h('span', { class: 'grow' }, h('div', {}, '➕ Freies Training'), h('div', { class: 'small muted' }, 'Übungen selbst zusammenstellen'))),
        S.planDays().filter((d) => (!main || d.id !== main.id) && (!epToday || d.engine !== epToday)).map((d) =>
          h('button', { class: 'btn block left', onclick: fresh(() => withCheckin(() => start(d.id))) },
            h('span', { class: 'grow' }, h('div', {}, d.name), h('div', { class: 'small muted' }, `${d.engine ? (d.engine.exercises || []).length : d.items.length} Übungen`)), h('span', { class: 'muted' }, '›')))),
      recentSessions());
  }
  if (BX.isRunning()) return BX.view({ finish, report: SCU.entryButton(() => state, 'session') });
  if (notice) stopTimer(); // keine Pausen-Uhr „los!“ bei Stop/Dringend/Notfall
  keepAwake(!s.pausedAt && !notice);
  // Fortsetzen nur ohne aktuelle Meldung; der Rückgabewert von togglePause zählt (Gate in store.togglePause).
  const resume = () => { if (!S.togglePause(s)) { render(); return false; } render(); return true; };
  const page = h('div', { class: 'page training' },
    h('div', { class: 'top' },
      h('div', {}, h('h1', {}, notice ? 'Aufzeichnung' : s.dayName), h('span', { class: 'elapsed', 'data-start': s.start }, `${s.pausedAt ? '⏸' : '⏱'} ${fmtElapsed(s.start)}`)),
      h('div', { class: 'row', style: 'gap:8px' },
        s.pausedAt && notice ? null : h('button', { class: 'btn', 'data-code': 'PAUSE_TOGGLE', 'aria-label': s.pausedAt ? 'Weiter' : 'Pausieren', onclick: () => { if (s.pausedAt) { resume(); return; } S.togglePause(s); stopTimer(); render(); } }, s.pausedAt ? '▶' : '⏸'),
        h('button', { class: 'btn primary', onclick: finish }, 'Beenden'))));
  // P0.1b.3 (B06): Sicherheitsinformation steht VOR jeder pausierten Ansicht.
  if (notice) page.append(SG.safetyBox(notice));
  // P0.1c.3b.1: Meldeweg in jeder Session-Ansicht (laufend, pausiert, neutral); nur hinter dem Entwicklungs-Flag.
  { const th = SCU.techHint(notice); if (th) page.append(th); const eb = SCU.entryButton(() => state, 'session'); if (eb) page.append(eb); }
  if (s.pausedAt && notice) {
    // Ab S3: keine Fortsetzen-Aufforderung; Erfasstes bleibt unten korrigierbar, Beenden bleibt möglich.
    page.append(h('div', { class: 'card stack center paused-card', 'data-code': 'PAUSED_SAFETY' },
      h('h2', {}, 'Aufzeichnung angehalten'),
      h('p', { class: 'small muted' }, 'Du kannst bereits Erledigtes unten prüfen oder korrigieren und die Aufzeichnung beenden.')));
  } else if (s.pausedAt) {
    page.append(h('div', { class: 'card stack center paused-card' },
      h('div', { class: 'paused-icon' }, '⏸'),
      h('h2', {}, 'Training pausiert'),
      h('p', { class: 'small muted' }, `Seit ${new Date(s.pausedAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr. Die Trainingszeit läuft erst weiter, wenn du fortsetzt.`),
      h('button', { class: 'btn primary block', 'data-code': 'RESUME', onclick: () => { if (resume()) toast('Weiter geht\'s 💪'); } }, '▶ Training fortsetzen')));
    return page;
  }

  if (s.guided && !notice) page.append(cc()?.timeBudgetCard(s, render) || ''); // Coach: „Weniger Zeit heute“ (js/azm-coach-cards.js)
  if (s.guided && !notice) page.append(h('div', { class: 'light-banner small', 'data-code': 'GUIDED' }, 'Die Übungen aus deinem Plan sind geladen, deine Werte vom letzten Mal stehen schon drin. Passt es, einfach ✓ tippen. Danach läuft die Pause.'));
  else if (s.mode === 'neutral' || notice) page.append(h('div', { class: 'light-banner small', 'data-code': 'NEUTRAL_RECORDING' }, notice
    ? 'Hier kannst du bereits Erledigtes eintragen oder korrigieren. AZM schlägt keine Gewichte, Wiederholungen oder Steigerungen vor.'
    : 'Freie Aufzeichnung: AZM schlägt derzeit keine Gewichte, Wiederholungen oder Steigerungen vor. Trag ein, was du tatsächlich gemacht hast.'));
  // P0.1b.3 (B07/B10): Hinweis auf 60 %/Tagesform nur mit Freigabe, nie über ein gespeichertes Flag.
  if (s.light && SG.released(SG.gate(state, s.light === 'deload' ? 'coach.afterStart.deload' : 'coach.afterStart.readiness'))) page.append(h('div', { class: 'light-banner small' }, s.light === 'deload' ? '🧘 Leichte Woche: Gewichte auf etwa 60 %' : '🌙 Heute etwas leichter (Tagesform). Zählt nicht als Vorlage fürs nächste Mal.'));
  // P0.1b.3 (§11): Plan nur getrennt zum Ansehen, keine Vorgabe; ab S3 ausgeblendet.
  const refDay = !notice && s.planRefDayId ? state.days.find((d) => d.id === s.planRefDayId) : null;
  if (refDay) page.append(h('details', { class: 'card stack', 'data-code': 'PLAN_REFERENCE' },
    h('summary', { class: 'small' }, `Plan „${refDay.name}“ ansehen (keine Vorgabe)`),
    h('p', { class: 'small muted' }, 'Nur zum Nachschauen. Trag ein, was du tatsächlich machst.'),
    // P0.1b.4 (Produktentscheidung 2/3): Planreferenz nur lesend, kein „+ eintragen“.
    refDay.items.map((it) => h('div', { class: 'row' }, h('span', { class: 'grow small' }, (ex(it.exId) || { name: '?' }).name)))));
  // P0.1b.4: Supplement-Hinweise (vor/während) ab S3 in der Aufzeichnung ausgeblendet.
  const sp = notice ? [] : state.supps.filter((x) => ['pre', 'intra'].includes(x.time) && S.suppDue(x));
  if (sp.length) page.append(h('div', { class: 'chips', 'data-code': 'SUPP_CHIPS' }, sp.map((x) => suppChip(x))));

  s.entries.forEach((e, i) => page.append(entryCard(e, i)));
  page.append(h('button', { class: 'btn ghost block', onclick: () => pickExercise((exo) => {
    if (state.active !== s) return discardStale(); // veralteter Dialog nach Ende/Wechsel der Session
    s.entries.push(S.newEntry(exo.id, exo.type === 'reps' ? ['15-20', '15-20', '15-20', '15-20'] : exo.type === 'cardio' ? ['20-30 Min'] : [12, 10, 8, 6]));
    openIdx = s.entries.length - 1;
    save(); render();
  }) }, notice ? '+ Erledigte Übung eintragen' : '+ Übung hinzufügen'));
  return page;
}

function suppChip(x) {
  const done = S.suppDone(x.id);
  return h('button', { class: `chip ${done ? 'done' : ''}`, onclick: () => { S.toggleSupp(x.id); render(); } },
    `${done ? '✓ ' : ''}${x.name} · ${x.amount}`);
}

function entryDone(e) {
  if (e.skipped) return true;
  if (e.cardio) return e.cardio.done;
  // Eine Übung ohne einen einzigen Arbeitssatz gilt nicht als erledigt (sonst „Alle Übungen erledigt“ bei 1 von 7).
  const ws = (e.sets || []).filter((x) => !x.warm);
  return ws.length > 0 && ws.every((x) => x.done);
}

/** Supersatz: e.ss verbindet eine Übung mit der nächsten. Gibt den Index des Partners zurück oder -1. */
function partnerOf(i) {
  const en = state.active?.entries || [];
  if (en[i]?.ss && en[i + 1]) return i + 1;
  if (i > 0 && en[i - 1]?.ss) return i - 1;
  return -1;
}

function entryCard(e, i) {
  const exo = ex(e.exId);
  const open = i === openIdx || (openIdx >= 0 && partnerOf(openIdx) === i);
  const done = entryDone(e);
  const hist = history(e.exId).slice(0, 3);
  const p = partnerOf(i);
  const ssCls = p < 0 ? '' : p > i ? 'ss-top' : 'ss-bottom';
  const card = h('div', { class: `card entry ${done ? 'complete' : ''} ${e.skipped ? 'skipped' : ''} ${ssCls}` });
  const summary = e.cardio
    ? (e.cardio.done ? `${e.cardio.min} Min. ${e.cardio.device}` : '')
    : `${workingSets(e).length}/${e.sets.filter((x) => !x.warm).length} Sätze`;
  card.append(h('div', { class: 'entry-head', onclick: () => { openIdx = open ? -1 : i; render(); } },
    h('div', { class: 'grow' },
      h('div', { class: 'entry-title' }, done && !e.skipped ? '✓ ' : '', exo.name, e.optional ? h('span', { class: 'pill' }, 'optional') : null, p > i ? h('span', { class: 'pill ss' }, '⛓ Supersatz') : null),
      h('div', { class: 'muted small' }, e.skipped ? 'übersprungen' : summary)),
    // P0.1b.5 (B22): ab S3 keine Ausführungsanleitung (Animation) in der laufenden Aufzeichnung.
    SG.currentNotice(state) ? null : D.demoButton(exo, render),
    !done && !workingSets(e).length ? h('button', { class: 'btn icon', 'aria-label': 'Übung tauschen', onclick: (ev) => { ev.stopPropagation(); swapEntry(e, i); } }, '⇄') : null,
    h('button', { class: 'btn icon', 'aria-label': 'Optionen', onclick: (ev) => { ev.stopPropagation(); entryMenu(e, i); } }, '⋯')));
  if (!open) return card;

  if (exo.note) card.append(h('div', { class: 'note', onclick: () => editNote(exo) }, '📝 ', exo.note));
  if (e.plan && !e.cardio) {
    const pl = e.plan;
    const rest = pl.restSec ? (pl.restSec >= 60 ? `${Math.round(pl.restSec / 30) / 2} Min`.replace('.', ',') : `${pl.restSec} s`) : null;
    card.append(h('div', { class: 'small muted', 'data-code': 'PLAN_LINE' }, `Plan: ${[`${pl.sets} Sätze`, pl.reps ? `${pl.reps} Wdh.` : null, pl.rir ? `Reserve ${pl.rir}` : null, rest ? `Pause ${rest}` : null].filter(Boolean).join(' · ')}`));
  }
  if (hist.length) {
    card.append(h('div', { class: 'hist' }, hist.map((x) => h('div', {},
      h('span', { class: 'muted' }, fmtDate(x.date) + ': '), histLine(x.entry)))));
  }
  // P0.1b.3 (B07/B10): Vorgaben (Ziel-Wdh., ↑-Hinweis, „vorausgefüllt“) nur mit Freigabe, nie über e.neutral/mode.
  const rel = SG.released(SG.gate(state, 'store.prefill'));
  if (!hist.length) card.append(h('div', { class: 'hist muted small' }, e.neutral || !rel ? 'Noch keine Vorwerte.' : 'Noch keine Vorwerte. Trag einmal dein Gewicht ein, ab dann ist alles vorausgefüllt.'));

  if (e.cardio) card.append(cardioBlock(e));
  else {
    // Steigerungsvorschlag der Engine direkt an der Übung (nur mit Engine-Schalter und ohne aktuelle Sicherheitsmeldung).
    if (AZM_ENGINE_UI && !azmUi) azmSection('load');
    const ph = AZM_ENGINE_UI && azmUi && !SG.currentNotice(state) ? azmUi.trainingHint(exo) : null;
    // Schultern/Arme noch vom Boxen belastet: Hinweis statt Steigerungsvorschlag (eine bereits bestätigte Steigerung bleibt sichtbar).
    const bh = ph && ph.dataset.code === 'AZM_TRAIN_PROG_ACCEPTED' ? null : BX.loadHint(exo);
    if (bh || ph) card.append(bh || ph);
    { const sh = bh || ph ? null : cc()?.stagnationHint(e, exo, render); if (sh) card.append(sh); } // Coach: Stillstand-Vorschlag an der Übung
    if (e.sets.some((x) => x.up && !x.done) && SG.released(SG.gate(state, 'app.progressionBadge'))) card.append(h('div', { class: 'up-hint' }, '↑ Letztes Mal alle Ziel-Wdh. geschafft: Gewicht ist um einen Schritt erhöht.'));
    let n = 0;
    e.sets.forEach((set, si) => {
      const label = set.warm ? 'A' : String(++n);
      const target = set.warm || !rel || !Array.isArray(e.targets) ? '' : e.targets[n - 1] ?? '';
      card.append(setRow(e, exo, set, si, label, target));
    });
    const pl = CO.plateLine(exo, e);
    if (pl) card.append(pl);
    const firstW = (e.sets.find((x) => !x.warm) || {}).w || 0;
    // P0.1b.2: kg-Aufwärmsätze sind eine individuelle Lastempfehlung → nur mit Freigabe (derzeit nie).
    if (exo.type === 'weight' && firstW >= 20 && !e.sets.some((x) => x.warm) && !e.sets.some((x) => x.done) && SG.released(SG.gate(state, 'app.suggestWarmup'))) {
      card.append(h('button', { class: 'btn block warmup', onclick: () => suggestWarmup(e, exo, firstW) }, `🔥 Aufwärmsätze vorschlagen (für ${fmtKg(firstW)} kg)`));
    }
    card.append(h('div', { class: 'row gap' },
      h('button', { class: 'btn ghost small', onclick: () => addSet(e, true) }, '+ Aufwärmsatz'),
      h('button', { class: 'btn ghost small', onclick: () => addSet(e, false) }, '+ Satz'),
      !exo.note && h('button', { class: 'btn ghost small', onclick: () => editNote(exo) }, '+ Notiz')));
  }
  return card;
}

function histLine(entry) {
  if (entry.cardio && entry.box) return BX.line(entry);
  if (entry.cardio) return `${entry.cardio.min} Min. ${entry.cardio.device}${entry.cardio.hr ? `, Puls ${entry.cardio.hr}` : ''}`;
  return workingSets(entry).map((x) => (x.w ? `${fmtKg(x.w)}×${x.r}` : `${x.r}`)).join(' · ');
}

/** Eigene Vorwerte als Vorbelegung (Entscheidung Hussein 15.12.): erst beim Abhaken übernommen. Bestätigte Plan-Last
 * (übernommene Steigerung) hat Vorrang vor dem letzten Gewicht. Bei aktueller Sicherheitsmeldung nichts. */
function ghostOf(e, exo, set) {
  if (set.done || set.warm || exo.type === 'cardio' || SG.currentNotice(state)) return null;
  const i = e.sets.filter((x) => !x.warm).indexOf(set);
  const last = S.lastValues(e.exId, Math.max(0, i));
  const planW = e.plan && e.plan.load != null && exo.type === 'weight' ? e.plan.load : null;
  const w = set.w == null ? (planW ?? (last ? last.w : null)) : null;
  const r = set.r == null ? (last ? last.r : null) : null;
  return w == null && r == null ? null : { w, r };
}

function setRow(e, exo, set, si, label, target) {
  const showW = exo.type === 'weight' || (exo.type === 'reps' && set.w);
  const stepper = (val, onMinus, onPlus, onTap, unit, ghost = false) => h('div', { class: 'stepper' },
    h('button', { class: 'sbtn', onclick: onMinus, disabled: set.done }, '−'),
    h('button', { class: ghost ? 'sval ghost' : 'sval', onclick: onTap, disabled: set.done, title: ghost ? 'Wert vom letzten Mal' : '' }, h('span', {}, val), h('small', {}, unit)),
    h('button', { class: 'sbtn', onclick: onPlus, disabled: set.done }, '+'));
  // P0.1b.4 (B14): Herkunft je Feld – nur das geänderte Feld (w oder r) gilt als manuelle Eingabe.
  // P0.1b.4 (B16): Verzögerte Dialoge/Callbacks ändern nichts mehr, wenn Session, Eintrag oder Satz nicht mehr aktuell
  // sind oder der Satz inzwischen bestätigt ist.
  const s0 = state.active;
  const upd = (field, fn) => { if (!live(s0, e, set) || set.done) return discardStale(); fn(); markManual(set, field); save(); render(); };
  const g = ghostOf(e, exo, set);
  const wv = set.w ?? (g ? g.w : null);
  const rv = set.r ?? (g ? g.r : null);
  const gw = set.w == null && g && g.w != null;
  const gr = set.r == null && g && g.r != null;
  const isCurrent = !set.done && !set.warm && e.sets.find((x) => !x.warm && !x.done) === set && !SG.currentNotice(state);
  return h('div', { class: `set ${set.done ? 'done' : ''} ${set.warm ? 'warm' : ''} ${isCurrent ? 'current' : ''}` },
    h('div', { class: 'set-label' }, h('b', {}, label), target !== '' && h('small', {}, String(target))),
    showW
      ? stepper(wv == null ? '–' : fmtKg(wv),
        () => upd('w', () => { set.w = Math.max(0, round((wv || 0) - exo.step)); set.up = false; }),
        () => upd('w', () => { set.w = round((wv || 0) + exo.step); }),
        () => askNumber(`${exo.name}: Gewicht`, wv, (v) => upd('w', () => { set.w = v; set.up = false; }), { unit: 'kg' }), 'kg', gw)
      : h('button', { class: 'btn ghost small addw', onclick: () => askNumber('Zusatzgewicht', null, (v) => upd('w', () => { set.w = v; }), { unit: 'kg' }), disabled: set.done }, '+ kg'),
    stepper(String(rv ?? '–'),
      () => upd('r', () => { set.r = Math.max(0, (rv || 0) - 1); }),
      () => upd('r', () => { set.r = (rv || 0) + 1; }),
      () => askNumber(`${exo.name}: Wiederholungen`, rv, (v) => upd('r', () => { set.r = v == null ? set.r : Math.round(v); }), { decimals: false }), 'Wdh', gr),
    h('button', { class: `check ${set.done ? 'on' : ''}`, onclick: () => toggleSet(e, exo, set) }, '✓'),
    // Wunsch Hussein 15.12.: RIR schon beim Eingeben im aktuellen Satz wählbar (wie nach dem Abhaken), nicht erst im Dialog.
    AZM_ENGINE_UI && !set.warm && exo.type !== 'cardio' && (set.done || isCurrent) ? rirRow(e, set) : null);
}

/** RIR (Wiederholungen in Reserve) je Arbeitssatz, nur mit Engine-Schalter. 5+ = { rir: 5, rirAtLeast: true }.
 * Beta-Wunsch Hussein (14.12.): Pflicht beim Abhaken; geht als Selbsteinschätzung an die Engine (onSessionFinished). */
const RIR_VALUES = ['0', '1', '2', '3', '4', '5+'];
const rirText = (set) => (typeof set.rir === 'number' ? (set.rirAtLeast ? '5+' : String(set.rir)) : null);
const needsRir = (exo, set) => AZM_ENGINE_UI && !set.warm && exo.type !== 'cardio' && typeof set.rir !== 'number';
function setRir(set, v) {
  if (v === '5+') { set.rir = 5; set.rirAtLeast = true; } else { set.rir = Number(v); delete set.rirAtLeast; }
}
function askRir(exo, onPick) {
  openSheet('Wie viele Wiederholungen wären noch gegangen?', (close) => h('div', { class: 'stack', 'data-dialog': 'set-rir' },
    h('p', { class: 'small muted' }, `${exo.name}: RIR = Wiederholungen in Reserve. 0 heißt, keine einzige mehr.`),
    h('div', { class: 'rir-row' }, RIR_VALUES.map((v) => h('button', { class: 'rir-chip big', 'data-rir': v, onclick: () => { close(); onPick(v); } }, v)))));
}
let rirMissing = null;
function rirRow(e, set) {
  const s0 = state.active;
  const cur = rirText(set);
  // RIR im aktuellen Satz gewählt, nachdem ✓ ohne RIR getippt wurde → Satz direkt abhaken.
  const pick = (v) => { if (!live(s0, e, set)) return discardStale(); setRir(set, v); const again = rirMissing === set && !set.done; rirMissing = null; if (again) toggleSet(e, ex(e.exId), set); else { save(); render(); } };
  return h('div', { class: `rir-row ${rirMissing === set ? 'missing' : ''}`, 'data-code': 'SET_RIR' },
    h('span', { class: 'small muted' }, 'RIR'),
    RIR_VALUES.map((v) => h('button', { class: `rir-chip ${cur === v ? 'on' : ''}`, 'data-rir': v, onclick: () => pick(v) }, v)));
}

const round = (n) => Math.round(n * 100) / 100;

function toggleSet(e, exo, set) {
  unlockAudio();
  // P0.1b.3/P0.1b.4 (B16): veralteter Callback nach Ende/Wechsel der Session oder nach Entfernen des Satzes ändert nichts.
  if (!live(undefined, e, set)) return discardStale();
  const s0 = state.active;
  // Vorbelegung mit eigenen Vorwerten: Abhaken = Bestätigung, ab dann gelten sie als eingegeben.
  if (!set.done) {
    const g = ghostOf(e, exo, set);
    if (g && g.w != null && set.w == null && exo.type === 'weight') { set.w = g.w; markManual(set, 'w'); }
    if (g && g.r != null && set.r == null) { set.r = g.r; markManual(set, 'r'); }
  }
  if (!set.done && exo.type === 'weight' && set.w == null) {
    return askNumber(`${exo.name}: Gewicht`, null, (v) => { if (v == null) return; if (!live(s0, e, set) || set.done) return discardStale(); set.w = v; markManual(set, 'w'); toggleSet(e, exo, set); }, { unit: 'kg' });
  }
  // Neutrale Erfassung: Wiederholungen werden nie angenommen, sondern abgefragt.
  if (!set.done && set.r == null) {
    return askNumber(`${exo.name}: Wiederholungen`, null, (v) => { if (v == null) return; if (!live(s0, e, set) || set.done) return discardStale(); set.r = Math.round(v); markManual(set, 'r'); toggleSet(e, exo, set); }, { decimals: false });
  }
  // RIR ist Pflicht je Arbeitssatz (Beta-Wunsch Hussein 14.12.: Daten vollständig für die Engine). Aufwärmsätze ohne.
  // Wunsch Hussein 15.12.: keine Abfrage nach dem Satz – RIR steht direkt im Satz; ohne Auswahl kurzer Hinweis.
  if (!set.done && needsRir(exo, set)) {
    save(); rirMissing = set; render(); toast('Bitte noch RIR wählen (wie viele Wdh. wären noch gegangen?)');
    return;
  }
  set.done = !set.done;
  set.ts = set.done ? Date.now() : null;
  if (set.done) {
    if (!set.warm) carryForward(e, set);
    if (entryDone(e)) {
      const idx = state.active.entries.indexOf(e);
      const next = state.active.entries.findIndex((x, j) => j > idx && !entryDone(x));
      openIdx = next >= 0 ? next : state.active.entries.findIndex((x) => !entryDone(x));
      scrollToOpen = true;
    }
    const more = state.active.entries.some((x) => !entryDone(x));
    const restSec = (e.plan && e.plan.restSec) || exo.rest || state.settings.defaultRest;
    const idx = state.active.entries.indexOf(e);
    const pi = partnerOf(idx);
    const partner = pi >= 0 ? state.active.entries[pi] : null;
    // Supersatz: nach der ersten Übung ohne Pause direkt zur zweiten, die Pause kommt nach der Runde.
    if (SG.currentNotice(state)) {
      // P0.1b.2: bei aktueller Stop-/Dringend-/Notfallmeldung keine Pausen-Uhr und keine „Weiter mit …“-Aufforderung.
      stopTimer();
    } else if (pi > idx && partner && !entryDone(partner) && !set.warm) {
      stopTimer();
      toast(`⛓ Weiter mit ${ex(partner.exId).name}`);
    } else if (more && !set.warm) startTimer(restSec);
  }
  save();
  render();
}

/** Wurde ein Satz mit anderem Gewicht gemacht als vorgeschlagen, übernimmt der nächste offene Satz ohne Vorwert dieses Gewicht. */
function carryForward(e, set) {
  // P0.1b.2: In der neutralen Aufzeichnung werden keine Werte vorausgefüllt – jeder Satz wird so erfasst, wie er war.
  if (e.neutral) return;
  // P0.1b.3 (B10): zusätzlich Gate – ein manipuliertes neutral-Flag gibt keine Übernahme frei.
  if (!SG.released(SG.gate(state, 'store.prefill'))) return;
  const sets = e.sets.filter((x) => !x.warm);
  const i = sets.indexOf(set);
  const next = sets[i + 1];
  if (next && !next.done && next.w == null) next.w = set.w;
}

function suggestWarmup(e, exo, w) {
  // P0.1b.3 (B10): Die Aktion selbst ist gesperrt, nicht nur der Knopf (auch bei direktem/verzögertem Aufruf).
  if (!SG.released(SG.gate(state, 'app.suggestWarmup'))) { render(); return; }
  const step = exo.step || 2.5;
  const r = (x) => Math.max(step, Math.round(x / step) * step);
  const plan = w >= 60 ? [[0.4, 10], [0.6, 6], [0.8, 3]] : w >= 30 ? [[0.5, 10], [0.75, 5]] : [[0.5, 12]];
  const sets = [];
  for (const [p, reps] of plan) { const kg = r(w * p); if (kg < w && !sets.some((x) => x.w === kg)) sets.push({ w: kg, r: reps, warm: true, done: false }); }
  e.sets.unshift(...sets);
  save(); render();
  toast(`${sets.length} Aufwärmsätze eingefügt`);
}

function addSet(e, warm) {
  // P0.1b.5 (B21): nicht in einen verwaisten Eintrag schreiben (Session/Eintrag inzwischen gewechselt oder entfernt).
  if (!live(undefined, e)) return discardStale();
  const last = e.sets.filter((x) => x.warm === warm).pop() || e.sets[e.sets.length - 1];
  // P0.1b.2: In der neutralen Aufzeichnung keine angenommenen Werte (keine 12/10 Wdh., keine Ziel-Wiederholung).
  // P0.1b.3 (B10): Gate statt Flag – ohne Freigabe nie angenommene Werte.
  const rel = SG.released(SG.gate(state, 'store.prefill'));
  const set = e.neutral || !rel ? { w: null, r: null, warm, done: false } : { w: last ? last.w : null, r: warm ? 12 : last ? last.r : 10, warm, done: false };
  if (warm) {
    const firstWork = e.sets.findIndex((x) => !x.warm);
    e.sets.splice(firstWork < 0 ? e.sets.length : firstWork, 0, set);
    // P0.1b.2: 50 % als Aufwärmgewicht ist ein Lastvorschlag → nur mit Freigabe, sonst leer.
    if (set.w) set.w = SG.released(SG.gate(state, 'app.suggestWarmup')) ? round(set.w * 0.5) : null;
  } else {
    e.sets.push(set);
    if (!e.neutral && rel && Array.isArray(e.targets)) e.targets.push(e.targets[e.targets.length - 1] ?? last?.r ?? 10);
  }
  save(); render();
}

function cardioBlock(e) {
  const c = e.cardio;
  // P0.1b.4 (B14): Herkunft je Feld (min/hr). Die Geräteauswahl bestätigt weder Minuten noch Puls.
  // P0.1b.4 (B16): verzögerte Dialoge ändern nichts, wenn Session/Eintrag/Cardio nicht mehr aktuell oder schon bestätigt.
  const s0 = state.active;
  const ok = (allowDone = false) => live(s0, e) && e.cardio === c && (allowDone || !c.done);
  const upd = (field, fn, allowDone = false) => { if (!ok(allowDone)) return discardStale(); fn(); if (field) markManual(c, field); save(); render(); };
  const rel = SG.released(SG.gate(state, 'app.newEntry.cardio'));
  return h('div', { class: 'stack' },
    BX.isBoxEx(e.exId) ? null : h('div', { class: 'chips' }, DEVICES.map((d) =>
      h('button', { class: `chip ${c.device === d ? 'sel' : ''}`, disabled: c.done, onclick: () => upd(null, () => { c.device = d; }) }, d))),
    h('div', { class: 'set' },
      h('div', { class: 'set-label' }, h('b', {}, '⏱')),
      h('div', { class: 'stepper' },
        h('button', { class: 'sbtn', disabled: c.done, onclick: () => upd('min', () => { c.min = Math.max(0, (c.min || 0) - 1); }) }, '−'),
        h('button', { class: 'sval', disabled: c.done, onclick: () => askNumber('Minuten', c.min, (v) => upd(v != null ? 'min' : null, () => { if (v != null) c.min = Math.round(v); }), { decimals: false }) }, h('span', {}, c.min ?? '–'), h('small', {}, 'Min')),
        h('button', { class: 'sbtn', disabled: c.done, onclick: () => upd('min', () => { c.min = (c.min || 0) + 1; }) }, '+')),
      h('button', { class: 'sval solo', disabled: c.done, onclick: () => askNumber('Puls (optional)', c.hr, (v) => upd('hr', () => { c.hr = v == null ? null : Math.round(v); }), { decimals: false }) },
        h('span', {}, c.hr ?? '–'), h('small', {}, 'Puls')),
      h('button', { class: `check ${c.done ? 'on' : ''}`, onclick: () => {
        if (!c.done && c.min == null) return askNumber('Minuten', null, (v) => upd(v != null ? 'min' : null, () => { if (v != null) { c.min = Math.round(v); c.done = true; } }), { decimals: false });
        upd(null, () => {
        c.done = !c.done;
        if (c.done) { const n = state.active.entries.findIndex((x) => !entryDone(x)); openIdx = n; }
      }, true); } }, '✓')),
    // P0.1b.2: Minuten-/Pulsvorgabe nur außerhalb der neutralen Aufzeichnung.
    h('p', { class: 'small muted' }, e.neutral || !rel ? 'Bei Atemnot, Schwindel oder Schmerzen abbrechen.' : 'Plan: 20–30 Min. bei ca. 130 Puls. Bei Atemnot, Schwindel oder Schmerzen abbrechen.'));
}

// Feedback zu einer Übung: fließt in den nächsten KI-Plan ein.
// Gespeichert wird getrennt: reason = feste Auswahl (Schlüssel aus AI.FB_REASONS), note = eigener Text, why = Anzeige.
// „Schmerzen“ und „Darf ich nicht machen“ sind verbindliche Ausschlüsse für KI-Pläne (siehe AI.feedbackCategory).
function feedbackSheet(exo, after) {
  openSheet(`Wie findest du „${exo.name}“?`, (close) => {
    const fb = exo.feedback || {};
    const why = h('div', { class: 'chips' });
    const old = fb.v === 'down' ? AI.feedbackCategory(fb) : null;
    let reason = old && old !== 'unclassified' ? old : '';
    const oldNote = fb.v === 'down' ? (typeof fb.note === 'string' ? fb.note : (old === 'unclassified' ? fb.why || '' : '')) : '';
    const note = h('input', { class: 'text-input', type: 'text', maxlength: AI.LIMITS.reason, placeholder: 'Eigener Grund (optional)', value: oldNote });
    const drawWhy = () => why.replaceChildren(...AI.FB_REASONS.map(([k, w]) => h('button', { class: `chip ${reason === k ? 'sel' : ''}`, onclick: () => { reason = reason === k ? '' : k; drawWhy(); } }, w)));
    drawWhy();
    const done = (v) => {
      // P0.1b.5 (B21): kein Schreiben in eine verwaiste Übung (Konto-/Zustandswechsel bei offenem Dialog).
      if (!liveExo(exo)) { close(); return discardStale(); }
      if (v === 'up') exo.feedback = { v, why: '', at: Date.now() };
      else if (v === 'down') {
        const n = note.value.trim();
        const label = (AI.FB_REASONS.find(([k]) => k === reason) || [])[1] || '';
        exo.feedback = { v, reason: reason || null, note: n, why: n || label, at: Date.now() };
      } else delete exo.feedback;
      save(); close(); toast(v ? 'Danke! Fließt in deinen nächsten KI-Plan ein.' : 'Feedback entfernt'); after && after();
    };
    return h('div', { class: 'stack' },
      h('button', { class: `btn block left choice ${fb.v === 'up' ? 'sel' : ''}`, onclick: () => done('up') }, '👍 Passt, gern wieder'),
      h('div', { class: 'small muted' }, '👎 Passt nicht, weil …'), why, note,
      h('button', { class: `btn block ${fb.v === 'down' ? 'primary' : ''}`, onclick: () => done('down') }, '👎 Passt nicht'),
      fb.v ? h('button', { class: 'btn ghost block', onclick: () => done(null) }, 'Feedback entfernen') : null,
      h('p', { class: 'small muted' }, 'Die KI nimmt Übungen mit 👎 nicht mehr in neue Pläne und berücksichtigt deinen Grund. Bei „Schmerzen“ oder „Darf ich nicht machen“ ist die Übung immer ausgeschlossen.'));
  });
}
const fbLabel = (exo) => {
  const fb = exo.feedback;
  if (!fb) return '👍/👎 Übung bewerten (für KI-Pläne)';
  if (fb.v === 'up') return '👍 Bewertet: passt';
  const label = (AI.FB_REASONS.find(([k]) => k === fb.reason) || [])[1];
  const text = [label, fb.note].filter(Boolean).join(': ') || fb.why || '';
  return `👎 Bewertet: passt nicht${text ? ` (${text})` : ''}`;
};

function swapEntry(e, i) {
  const exo = ex(e.exId);
  const s0 = state.active;
  pickExercise((n) => {
    // P0.1b.4 (B16): veralteter Auswahldialog (Session gewechselt/beendet, Eintrag verschoben/entfernt) ändert nichts.
    if (!live(s0, e) || s0.entries[i] !== e) return discardStale();
    const entries = state.active.entries;
    entries[i] = S.newEntry(n.id, n.type === exo.type ? e.targets : n.type === 'reps' ? ['15-20', '15-20', '15-20', '15-20'] : n.type === 'cardio' ? ['20-30 Min'] : [12, 10, 8, 6]);
    openIdx = i; save(); render(); toast(`${exo.name} → ${n.name} (nur heute)`);
  }, `${exo.name} tauschen gegen …`, exo);
}

function entryMenu(e, i) {
  const s0 = state.active;
  if (!live(s0, e) || s0.entries[i] !== e) return discardStale();
  const exo = ex(e.exId);
  // P0.1b.5 (B21): Reihenfolge beim Öffnen festhalten. Positionsgebundene Aktionen (Verschieben, Supersatz, Entfernen,
  // Überspringen) laufen nur, wenn Session, entries-Array-Inhalt und Reihenfolge (also auch Nachbar/Partner) unverändert
  // sind; sonst sichtbar verwerfen. Übungseinstellungen prüfen, dass die Übung noch zum aktuellen Zustand gehört.
  const order = [...s0.entries];
  const same = () => live(s0, e) && s0.entries.length === order.length && order.every((x, k) => s0.entries[k] === x);
  const act = (fn) => () => { closeSheet(); if (!same()) return discardStale(); fn(s0.entries); save(); render(); };
  const exoAct = (fn) => () => { closeSheet(); if (!liveExo(exo)) return discardStale(); fn(); };
  const entries = order;
  // P0.1b.5 (B22): ab S3 keine Supersatz-Empfehlung, keine Ausführungsanleitung, keine Aufforderung („Doch machen“).
  const notice = !!SG.currentNotice(state);
  openSheet(exo.name, h('div', { class: 'stack' },
    h('button', { class: 'btn block left', onclick: act((en) => { e.skipped = !e.skipped; if (e.skipped) openIdx = en.findIndex((x) => !entryDone(x)); else openIdx = i; }) },
      notice ? (e.skipped ? 'Markierung „übersprungen“ entfernen' : 'Als übersprungen markieren') : (e.skipped ? 'Doch machen' : 'Überspringen (Gerät besetzt)')),
    i > 0 && h('button', { class: 'btn block left', onclick: act((en) => { unlinkAround(i); unlinkAround(i - 1); en.splice(i - 1, 0, en.splice(i, 1)[0]); openIdx = i - 1; }) }, '↑ Nach oben schieben'),
    i < entries.length - 1 && h('button', { class: 'btn block left', onclick: act((en) => { unlinkAround(i); unlinkAround(i + 1); en.splice(i + 1, 0, en.splice(i, 1)[0]); openIdx = i + 1; }) }, '↓ Nach unten schieben'),
    e.ss ? h('button', { class: 'btn block left', onclick: act(() => { setSuperset(i, false, false, s0); }) }, '⛓ Supersatz lösen')
      : !notice && i < entries.length - 1 && !(i > 0 && entries[i - 1].ss) && !entries[i + 1].cardio && !e.cardio
        ? h('button', { class: 'btn block left', onclick: () => { closeSheet(); if (!same()) return discardStale(); askSuperset(i); } }, `⛓ Supersatz mit „${ex(entries[i + 1].exId).name}“`) : null,
    exo.type === 'weight' && h('button', { class: 'btn block left', onclick: exoAct(() => { exo.barbell = true; save(); CO.plateSheet(exo, e); }) }, '🏋️ Scheiben-Rechner'),
    h('button', { class: 'btn block left', onclick: () => { closeSheet(); if (!same()) return discardStale(); swapEntry(e, i); } }, '⇄ Gegen andere Übung tauschen (nur heute)'),
    h('button', { class: 'btn block left', onclick: exoAct(() => feedbackSheet(exo, render)) }, fbLabel(exo)),
    h('button', { class: 'btn block left', onclick: exoAct(() => editNote(exo)) }, '📝 Notiz'),
    notice ? null : h('button', { class: 'btn block left', onclick: () => { closeSheet(); D.showDemo(exo, render); } }, '🎬 Ausführung / Animation'),
    exo.type !== 'cardio' && h('button', { class: 'btn block left', onclick: exoAct(() => askNumber('Pausenzeit (Sekunden)', exo.rest, (v) => { if (!liveExo(exo)) return discardStale(); if (v) { exo.rest = Math.round(v); save(); } }, { decimals: false })) }, `⏱ Pause: ${exo.rest} s`),
    exo.type !== 'cardio' && h('button', { class: 'btn block left', onclick: exoAct(() => askNumber('Gewichtsschritt für + / −', exo.step, (v) => { if (!liveExo(exo)) return discardStale(); if (v) { exo.step = v; save(); render(); } }, { unit: 'kg' })) }, `Gewichtsschritt: ${fmtKg(exo.step)} kg`),
    exo.type !== 'cardio' && h('button', { class: 'btn block left', onclick: act(() => { const k = e.sets.map((x) => !x.done).lastIndexOf(true); if (k >= 0) { const [rm] = e.sets.splice(k, 1); if (!rm.warm && Array.isArray(e.targets)) e.targets.pop(); } }) }, '− Letzten offenen Satz entfernen'),
    h('button', { class: 'btn danger block left', onclick: act((en) => { en.splice(i, 1); openIdx = Math.min(i, en.length - 1); }) }, 'Aus diesem Training entfernen')));
}

function unlinkAround(i) {
  const en = state.active.entries; // nur nach Prüfung (act) aufgerufen: state.active === s0
  if (en[i]) en[i].ss = false;
  if (en[i - 1]) en[i - 1].ss = false;
}

function setSuperset(i, on, inPlan = false, s = state.active) {
  const en = s.entries;
  en[i].ss = on;
  // P0.1b.5 (B22): ab S3 keine Planänderung aus der laufenden Aufzeichnung (weder neue noch geänderte Supersatz-Vorgabe).
  const day = SG.currentNotice(state) ? null : state.days.find((d) => d.id === s.dayId);
  if (day && (inPlan || !on)) {
    const a = day.items.findIndex((it) => it.exId === en[i].exId);
    if (a >= 0) {
      if (on && day.items[a + 1]?.exId !== en[i + 1].exId) {
        const b = day.items.findIndex((it) => it.exId === en[i + 1].exId);
        if (b >= 0) day.items.splice(a + 1, 0, day.items.splice(b, 1)[0]);
        else day.items.splice(a + 1, 0, { exId: en[i + 1].exId, targets: [...en[i + 1].targets] });
      }
      const ai = day.items.findIndex((it) => it.exId === en[i].exId);
      day.items[ai].ss = on;
    }
  }
}

function askSuperset(i) {
  const s0 = state.active;
  // P0.1b.5 (B22): ab S3 keine Supersatz-Empfehlung – auch nicht über einen vorher geöffneten Menüeintrag.
  const n0 = SG.currentNotice(state);
  if (n0) return SG.showSafety(n0);
  const en = s0.entries;
  const ea = en[i], eb = en[i + 1];
  if (!ea || !eb) return discardStale();
  const a = ex(ea.exId).name, b = ex(eb.exId).name;
  const day = state.days.find((d) => d.id === s0.dayId);
  const done = (inPlan) => {
    closeSheet();
    // P0.1b.5 (B21): Session, entries-Array (aktuell gelesen), Position und Partner prüfen.
    if (!live(s0, ea) || s0.entries[i] !== ea || s0.entries[i + 1] !== eb) return discardStale();
    // P0.1b.5 (B22): Meldung nach dem Öffnen eingetroffen → nichts ausführen, Sicherheitsinformation zeigen.
    const n = SG.currentNotice(state);
    if (n) return SG.showSafety(n);
    setSuperset(i, true, inPlan, s0); openIdx = i; save(); render(); toast('⛓ Supersatz verbunden');
  };
  openSheet('⛓ Supersatz', h('div', { class: 'stack' },
    h('p', { class: 'small' }, `${a} und ${b} im Wechsel: erst ein Satz ${a}, gleich danach ein Satz ${b}, dann Pause. Spart Zeit und passt gut zu Gegenspielern wie Bizeps und Trizeps.`),
    h('button', { class: 'btn primary block', onclick: () => done(false) }, 'Nur heute'),
    day ? h('button', { class: 'btn block', onclick: () => done(true) }, `Immer (im Plan „${day.name}“ merken)`) : null));
}

function editNote(exo) {
  // P0.1b.5 (B21): kein Schreiben in eine verwaiste Übung (Konto-/Zustandswechsel bei offenem Dialog).
  askText(`Notiz: ${exo.name}`, exo.note, (v) => { if (!liveExo(exo)) return discardStale(); exo.note = v; save(); render(); }, { placeholder: 'z. B. Sitz Stufe 4, Polster 2', multiline: true });
}

function pickExercise(onPick, title = 'Übung wählen', current = null) {
  const azmNr = (e) => { const id = e && D.demoId(e); return id && id.startsWith('azm:') ? id.slice(4) : null; };
  const mine = new Map(); // Katalog-Nr → eigene Übung (behält den Verlauf)
  Object.values(state.exercises).forEach((e) => { const n = azmNr(e); if (n && !mine.has(n)) mine.set(n, e); });
  const curCat = current && azmNr(current) ? CAT.byNr(azmNr(current)) : null;
  /** @type {any} */
  let group = curCat ? curCat.group : 'brust';
  let sub = curCat ? curCat.sub : null;
  // P0.1b.5 (B21): Auswahl nur im Zustand, in dem der Dialog geöffnet wurde (keine Übung im falschen Konto anlegen).
  const st0 = state;
  const stale = (close) => { if (state === st0) return false; close(); discardStale(); return true; };
  const pickCat = (c, close) => {
    if (stale(close)) return;
    const e = mine.get(c.nr) || S.addExercise(c.name, c.type, c.step);
    if (azmNr(e) !== c.nr) { e.demo = `azm:${c.nr}`; save(); }
    close(); onPick(e);
  };
  /** @type {Record<string, string>} */
  const DB_CAT = { resistance: 'Kraft', cardio: 'Cardio', warmup: 'Aufwärmen', mobility: 'Mobilität' };
  /** @param {any} x @param {() => void} close */
  const pickDb = (x, close) => {
    if (stale(close)) return;
    const found = Object.values(state.exercises).find((e) => e.exerciseId === x.exerciseId);
    const e = found || S.addExercise(x.names.de, x.legacy.legacyType, x.load.semantics === 'per_hand' ? 1 : 2.5);
    // Bild nur, wenn es genau diese Variante zeigt; sonst bewusst keins ('' verhindert Namensregeln mit falschem Bild).
    // Vorhandene Nutzerübung gleichen Namens: Verlauf und gesetztes Bild bleiben, nur die ID wird ergänzt.
    if (e.exerciseId !== x.exerciseId) { e.exerciseId = x.exerciseId; if (e.demo === undefined) e.demo = x.media.mediaId || ''; save(); }
    close(); onPick(e);
  };
  const thumb = (nr) => h('img', { class: 'pick-thumb', src: `anim/${genderOf()}/${nr}_0.jpg`, loading: 'lazy', alt: '' });
  openSheet(title, (close) => {
    const list = h('div', { class: 'stack list' });
    const groups = h('div', { class: 'chips pick-groups' });
    const subs = h('div', { class: 'chips pick-subs' });
    const input = h('input', { class: 'text-input', type: 'search', placeholder: 'Suchen oder neue Übung eingeben' });
    const catRow = (c) => h('button', { class: 'list-row plain left pick-row', onclick: () => pickCat(c, close) }, thumb(c.nr),
      h('span', { class: 'grow' }, h('div', {}, mine.get(c.nr) ? mine.get(c.nr).name : c.name), h('div', { class: 'small muted' }, `${c.sub}${current && azmNr(current) === c.nr ? ' · aktuell' : ''}`)));
    const ownRow = (e) => h('button', { class: 'list-row plain left pick-row', onclick: () => { if (stale(close)) return; close(); onPick(e); } },
      azmNr(e) ? thumb(azmNr(e)) : h('span', { class: 'pick-thumb none' }, '•'),
      h('span', { class: 'grow' }, h('div', {}, e.name), h('div', { class: 'small muted' }, TYPES[e.type])));
    const draw = () => {
      const q = input.value.trim().toLowerCase();
      groups.hidden = subs.hidden = !!q;
      if (q) {
        const cats = CAT.CATALOG.filter((c) => c.name.toLowerCase().includes(q) || c.sub.toLowerCase().includes(q));
        const own = Object.values(state.exercises).filter((e) => !azmNr(e) && e.name.toLowerCase().includes(q));
        list.replaceChildren(...cats.map(catRow), ...own.map(ownRow));
        if (!Object.values(state.exercises).some((e) => e.name.toLowerCase() === q) && !cats.some((c) => c.name.toLowerCase() === q)) {
          list.append(h('div', { class: 'stack new-ex' },
            h('div', { class: 'small muted' }, `Neue Übung „${input.value.trim()}“ anlegen als:`),
            h('div', { class: 'row gap' }, Object.entries(TYPES).map(([k, v]) => h('button', { class: 'btn small', onclick: () => {
              if (stale(close)) return;
              const e = S.addExercise(input.value, k, 2.5); close(); onPick(e);
            } }, v)))));
        }
        return;
      }
      groups.replaceChildren(...CAT.GROUPS.map(([k, label, icon]) => h('button', { class: `chip ${group === k ? 'sel' : ''}`, onclick: () => { group = k; sub = null; draw(); } }, label)),
        h('button', { class: `chip ${group === 'mine' ? 'sel' : ''}`, onclick: () => { group = 'mine'; sub = null; draw(); } }, '⭐ Eigene'),
        // Release 2.0: ohne Schalter nichts anhängen (replaceChildren(null) zeigte den Text „null“).
        ...(EXERCISE_DB_V2_PICKER ? [h('button', { class: `chip ${group === 'exdb' ? 'sel' : ''}`, 'data-code': 'EXDB_GROUP', onclick: () => { group = 'exdb'; sub = null; draw(); } }, '🧪 Neu (Entwurf)')] : []));
      if (group === 'exdb' && EXERCISE_DB_V2_PICKER) {
        // P1: neue Datenbank-Übungen nur manuell wählbar, deutlich als fachlich ungeprüft gekennzeichnet; nie automatisch.
        subs.replaceChildren();
        const rows = EXDB.exercises().filter((x) => !x.legacy.azmNr && x.provenance.status !== 'deprecated').map((x) => h('button', { class: 'list-row plain left pick-row', 'data-exercise-id': x.exerciseId, onclick: () => pickDb(x, close) },
          x.media.mediaId ? thumb(x.media.mediaId.slice(4)) : D.dbMedia(x) ? h('img', { class: 'pick-thumb', src: D.demoSrc(D.dbMedia(x)), loading: 'lazy', alt: '' }) : h('span', { class: 'pick-thumb none' }, '•'),
          h('span', { class: 'grow' }, h('div', {}, x.names.de), h('div', { class: 'small muted' }, `${DB_CAT[x.category] || x.category} · Entwurf, fachlich ungeprüft`))));
        list.replaceChildren(h('p', { class: 'small muted', 'data-code': 'EXDB_UNREVIEWED' }, 'Diese Übungen sind neu und noch nicht fachlich geprüft. AZM schlägt sie nicht automatisch vor.'), ...rows);
        return;
      }
      if (group === 'mine') {
        subs.replaceChildren();
        const own = Object.values(state.exercises).filter((e) => !azmNr(e)).sort((a, b) => a.name.localeCompare(b.name, 'de'));
        list.replaceChildren(...(own.length ? own.map(ownRow) : [h('p', { class: 'muted small' }, 'Keine eigenen Übungen. Tippe oben einen Namen ein, um eine anzulegen.')]));
        return;
      }
      const g = CAT.GROUPS.find(([k]) => k === group);
      subs.replaceChildren(...(g[3].length > 1 ? [h('button', { class: `chip ${!sub ? 'sel' : ''}`, onclick: () => { sub = null; draw(); } }, 'Alle'),
        ...g[3].map((x) => h('button', { class: `chip ${sub === x ? 'sel' : ''}`, onclick: () => { sub = x; draw(); } }, x))] : []));
      const items = CAT.CATALOG.filter((c) => c.group === group && (!sub || c.sub === sub));
      list.replaceChildren(...items.map(catRow));
    };
    input.addEventListener('input', draw);
    draw();
    return h('div', { class: 'stack' }, input, groups, subs, list);
  });
}

function finish() {
  const s = state.active;
  if (!s) return render();
  const total = s.entries.length;
  const open = s.entries.filter((e) => !entryDone(e)).length;
  // P0.1b.4: Supplement-Hinweise „Nach dem Training“ ab S3 nicht anzeigen.
  const post = SG.currentNotice(state) ? [] : state.supps.filter((x) => x.time === 'post' && S.suppDue(x));
  openSheet('Training beenden?', (close) => {
    const wrap = h('div', { class: 'stack' });
    // R-07: replaceChildren flacht Arrays nicht ab und macht aus null Text („[object HTMLButtonElement]“, „null“) → über h() gebündelt.
    const draw = () => wrap.replaceChildren(...[
      s.box ? BX.finishRows(s, draw) : !total ? h('p', { class: 'muted', 'data-code': 'FINISH_EMPTY' }, 'Noch keine Übung eingetragen.')
        : open ? h('p', { class: 'muted', 'data-code': 'FINISH_OPEN' }, `${total - open} von ${total} Übungen erledigt. Offene Sätze werden nicht gespeichert.`)
        : h('p', { 'data-code': 'FINISH_ALL' }, SG.currentNotice(state) ? 'Alle Einträge sind erfasst.' : `Stark! Alle ${total > 1 ? `${total} ` : ''}Übungen erledigt. 💪`),
      post.length ? h('div', { class: 'stack', 'data-code': 'SUPP_POST' }, h('div', { class: 'group-label' }, 'Nach dem Training'), post.map((x) => suppRow(x, draw))) : null,
      h('button', { class: 'btn primary block big', onclick: () => {
        close();
        // P0.1b.4 (B16): veralteter Dialog beendet nie eine andere (neuere) Session.
        if (state.active !== s) return discardStale();
        stopTimer(); keepAwake(false); BX.settle(s);
        const done = S.finishSession(s);
        // P0.1b.5 (B19): Prüfung vor dem Abschluss gescheitert → nichts ausgewertet, Aufzeichnung bleibt offen.
        if (!done && state.active === s) { toast('Konnte nicht abgeschlossen werden. Die Aufzeichnung bleibt unverändert offen.'); return render(); }
        // P7 (C-164): nur mit Schalter und geladenem Modul – Sätze des beendeten Trainings als Engine-Expositionen übernehmen.
        if (done && AZM_ENGINE_UI) azmAfterSession(done);
        else showSummary(done);
      } }, 'Speichern und beenden'),
      h('button', { class: 'btn danger block', onclick: () => {
        close();
        if (state.active !== s) return discardStale();
        confirmSheet('Training verwerfen?', 'Alle Einträge dieses Trainings werden gelöscht.', 'Verwerfen', () => {
          if (!S.discardSession(s)) return discardStale();
          stopTimer(); keepAwake(false); BX.discard(); go('#/');
        }, true);
      } }, 'Training verwerfen')].filter(Boolean));
    draw();
    return wrap;
  });
}

function sessionVolume(s) {
  return s.entries.reduce((a, e) => a + workingSets(e).reduce((b, x) => b + (x.w || 0) * x.r, 0), 0);
}

function showSummary(s) {
  go('#/');
  if (!s || !s.entries.length) return toast('Nichts gespeichert.');
  const mins = Math.round(S.activeMs(s) / 60000);
  const sets = s.entries.reduce((n, e) => n + workingSets(e).length, 0);
  const vol = sessionVolume(s);
  // P0.1b.4: Bei aktueller Stop-/Dringend-/Notfallmeldung keine Motivation (Konfetti, „Stark“, Bestwerte, Abzeichen,
  // Teilen), nur die Sicherheitsinformation und neutrale Zahlen des Gespeicherten.
  const notice = SG.currentNotice(state);
  if (notice) {
    openSheet('Gespeichert', h('div', { class: 'stack', 'data-code': 'SUMMARY_SAFETY' }, SG.safetyBox(notice),
      h('div', { class: 'stats' }, stat(`${mins}`, 'Minuten'), stat(`${sets}`, 'Sätze')),
      h('button', { class: 'btn primary block', onclick: closeSheet }, 'Schließen')));
    return;
  }
  const prev = state.sessions.slice(0, -1).filter((x) => x.dayId && x.dayId === s.dayId).pop();
  const prevVol = prev ? sessionVolume(prev) : 0;
  const prs = [];
  const better = [];
  for (const e of s.entries) {
    const exo = ex(e.exId);
    if (!exo || exo.type !== 'weight') continue;
    const ws = workingSets(e);
    if (!ws.length) continue;
    const before = state.sessions.slice(0, -1).flatMap((x) => x.entries.filter((y) => y.exId === e.exId)).flatMap(workingSets);
    const nowMax = Math.max(...ws.map((x) => x.w || 0));
    if (before.length && nowMax > Math.max(...before.map((x) => x.w || 0))) prs.push(`${exo.name}: ${fmtKg(nowMax)} kg`);
    const last = state.sessions.slice(0, -1).reverse().flatMap((x) => x.entries.filter((y) => y.exId === e.exId && workingSets(y).length))[0];
    if (last) {
      const v1 = ws.reduce((a, x) => a + (x.w || 0) * x.r, 0);
      const v0 = workingSets(last).reduce((a, x) => a + (x.w || 0) * x.r, 0);
      const pct = pctChange(v1, v0, 50);
      if (pct !== null && pct > 0) better.push(pct > 100 ? `${exo.name}: mehr als doppelt so viel` : `${exo.name} +${pct} %`);
    }
  }
  const box = BX.boxEntry(s);
  const fmtVol = (v) => (v >= 1000 ? `${(Math.round(v / 100) / 10).toLocaleString('de-DE')} t` : `${Math.round(v)} kg`);
  const fresh = CO.checkBadges();
  // Vergleich nur bei sinnvoller Basis (mind. 500 kg letztes Mal) und ähnlichem Umfang – sonst irreführend (z. B. „−95 %“).
  const prevSets = prev ? prev.entries.reduce((n, e) => n + workingSets(e).length, 0) : 0;
  const diff = prev && sets >= Math.ceil(prevSets / 2) ? pctChange(vol, prevVol, 500) : null;
  const shownBadges = fresh.length ? [topBadge(fresh)] : [];
  const moreBadges = fresh.filter((b) => !shownBadges.includes(b));
  const text = [`💪 ${s.dayName} erledigt!`, box ? `🥊 ${BX.line(box)}` : `⏱ ${mins} Min · ${sets} Sätze · ${fmtVol(vol)} bewegt`,
    diff != null ? `📈 ${diff >= 0 ? '+' : ''}${diff} % Volumen zum letzten Mal` : null,
    prs.length ? `🏆 Neue Bestwerte: ${prs.join(', ')}` : null, fresh.length ? `🎖 ${shownBadges[0].emo} ${shownBadges[0].name}${moreBadges.length ? ` (+${moreBadges.length} weitere)` : ''}` : null, `🔥 Serie: ${S.streak()}`, '— AZM'].filter(Boolean).join('\n');
  openSheet('Stark, gespeichert ✓', h('div', { class: 'stack' },
    box ? BX.summary(box, stat) : null,
    box && !sets ? null : h('div', { class: 'stats' }, stat(`${mins}`, 'Minuten'), stat(`${sets}`, 'Sätze'), stat(fmtVol(vol), 'bewegt')),
    diff != null ? h('p', { class: `small ${diff >= 0 ? 'ok' : 'muted'}` }, `${diff >= 0 ? '📈' : '📉'} ${diff >= 0 ? '+' : ''}${diff} % Volumen im Vergleich zum letzten ${s.dayName} (${fmtDate(prev.start)})`) : null,
    prs.length ? h('div', {}, h('div', { class: 'group-label' }, '🏆 Neue Bestwerte'), shortList(prs, (p) => h('div', {}, p))) : null,
    better.length ? h('div', {}, h('div', { class: 'group-label' }, 'Besser als letztes Mal'), shortList(better, (p) => h('div', { class: 'small' }, p))) : null,
    shownBadges.length ? h('div', { class: 'new-badges', 'data-code': 'NEW_BADGES' }, h('div', { class: 'group-label' }, fresh.length > 1 ? '🎖 Neue Abzeichen' : '🎖 Neues Abzeichen'),
      shownBadges.map((b) => h('div', { class: 'row', style: 'gap:8px' }, h('span', { class: 'emo' }, b.emo), h('strong', {}, b.name))),
      moreBadges.length ? h('details', { class: 'small', 'data-code': 'MORE_BADGES' }, h('summary', {}, `+${moreBadges.length} weitere`),
        moreBadges.map((b) => h('div', { class: 'row', style: 'gap:8px' }, h('span', { class: 'emo' }, b.emo), h('span', {}, b.name)))) : null) : null,
    h('p', { class: 'small muted' }, `🔥 Serie: ${S.streak()}`),
    h('button', { class: 'btn block', onclick: async () => {
      if (navigator.share) { try { await navigator.share({ text }); return; } catch (e) { if (e.name === 'AbortError') return; } }
      await navigator.clipboard.writeText(text); toast('Kopiert, jetzt z. B. in WhatsApp einfügen');
    } }, '📤 Mit Buddy teilen'),
    h('button', { class: 'btn primary block', onclick: closeSheet }, 'Fertig')));
  confetti(prs.length || fresh.length ? 110 : 60);
}

/** Lange Listen ruhig halten: die ersten n zeigen, den Rest eingeklappt („+N weitere“). */
function shortList(items, row, n = 3) {
  const rest = items.slice(n);
  return [...items.slice(0, n).map(row), rest.length ? h('details', { class: 'small' }, h('summary', {}, `+${rest.length} weitere`), rest.map(row)) : null].filter(Boolean);
}
/** Prozentuale Änderung, nur bei ausreichender Basis und in einem glaubwürdigen Bereich; sonst null. */
function pctChange(now, before, minBase) {
  if (!(before >= minBase) || !(now > 0)) return null;
  const p = Math.round((now / before - 1) * 100);
  return p < -60 ? null : p;
}
/** Das „wertvollste“ neue Abzeichen zuerst (spätere in der Liste sind schwerer zu erreichen). @param {any[]} list */
const topBadge = (list) => list[list.length - 1];

const stat = (v, l) => h('div', { class: 'stat' }, h('strong', {}, v), h('span', { class: 'muted small' }, l));

/** Beta-Wunsch Hussein (15.12.): „Letztes Training“ statt Liste; „Mehr anzeigen“ zeigt das ganze Training (Übungen,
 * Sätze, RIR) und darunter frühere Trainings zum Antippen. */
let lastMore = false;
function sessionStats(s) {
  const mins = Math.round(S.activeMs(s) / 60000);
  const sets = (s.entries || []).reduce((n, e) => n + workingSets(e).length, 0);
  const box = BX.boxEntry(s);
  return box && !sets ? BX.line(box) : `${mins} Min · ${sets} Sätze`;
}
function setLine(x) {
  const rir = Number.isInteger(x.rir) ? ` · RIR ${x.rir === 5 && x.rirAtLeast ? '5+' : x.rir}` : '';
  return `${x.w ? `${fmtKg(x.w)} kg × ` : ''}${x.r} Wdh.${rir}`;
}
function sessionDetail(s) {
  const rows = (s.entries || []).filter((e) => e.cardio || workingSets(e).length).map((e) => {
    const exo = ex(e.exId);
    return h('div', { class: 'stack', 'data-detail-entry': e.exId, style: 'gap:2px' },
      h('strong', {}, exo ? exo.name : 'Übung'),
      e.cardio ? h('span', { class: 'small muted' }, histLine(e))
        : workingSets(e).map((x, i) => h('span', { class: 'small muted' }, `Satz ${i + 1}: ${setLine(x)}`)));
  });
  return h('div', { class: 'stack', 'data-code': 'LAST_SESSION_DETAIL' }, rows.length ? rows : h('p', { class: 'muted small' }, 'Keine erfassten Sätze.'));
}
function recentSessions() {
  const list = state.sessions.slice(-10).reverse();
  if (!list.length) return null;
  const last = list[0];
  const rerender = () => { lastMore = !lastMore; render(); };
  return h('div', { class: 'card stack', 'data-code': 'LAST_SESSION' }, h('h2', {}, 'Letztes Training'),
    h('div', { class: 'row between' }, h('span', {}, last.dayName || last.name || 'Training'), h('span', { class: 'muted small' }, fmtWeekday(last.start))),
    h('div', { class: 'small muted' }, sessionStats(last)),
    lastMore ? sessionDetail(last) : null,
    lastMore && list.length > 1 ? h('div', { class: 'stack' }, h('div', { class: 'group-label' }, 'Frühere Trainings'),
      list.slice(1).map((s) => h('button', { class: 'list-row', 'data-action': 'open-session', onclick: () => openSheet(`${s.dayName || 'Training'} · ${fmtWeekday(s.start)}`,
        h('div', { class: 'stack' }, h('div', { class: 'small muted' }, sessionStats(s)), sessionDetail(s), h('button', { class: 'btn primary block', onclick: closeSheet }, 'Schließen'))) },
        h('span', { class: 'grow' }, s.dayName || 'Training'), h('span', { class: 'muted small' }, fmtWeekday(s.start)), '›'))) : null,
    h('button', { class: 'btn small ghost', 'data-action': 'last-more', onclick: rerender }, lastMore ? 'Weniger anzeigen' : 'Mehr anzeigen'));
}

// ---------------- Pausen-Timer ----------------
let timer = null;
const timerEl = document.getElementById('timer');

const cdEl = h('div', { id: 'countdown', 'aria-hidden': 'true' });
document.body.append(cdEl);
function showCountdown(n) {
  cdEl.textContent = n > 0 ? String(n) : '🔔';
  cdEl.className = '';
  void cdEl.offsetWidth;
  cdEl.className = n > 0 ? 'show' : 'show bell';
}
function startTimer(sec) {
  timer = { end: Date.now() + sec * 1000, total: sec, fired: false };
  tickTimer();
}
function stopTimer() { timer = null; timerEl.hidden = true; document.body.classList.remove('timer-on'); }
function tickTimer() {
  if (!timer) return;
  // P0.1b.3 (B06): Eine laufende Pausen-Uhr endet bei einer aktuellen Meldung (kein „Pause vorbei – los!“).
  if (SG.currentNotice(state)) return stopTimer();
  const left = Math.ceil((timer.end - Date.now()) / 1000);
  if (left > 0 && left <= 5 && timer.lastCount !== left) { timer.lastCount = left; tick(left === 1); showCountdown(left); }
  if (left <= 0 && !timer.fired) { timer.fired = true; showCountdown(0); boxingBell(); }
  if (left <= -15) return stopTimer();
  timerEl.hidden = false;
  document.body.classList.add('timer-on');
  const m = Math.floor(Math.max(0, left) / 60), s = Math.max(0, left) % 60;
  timerEl.className = left <= 0 ? 'over' : '';
  timerEl.replaceChildren(
    h('div', { class: 'tbar', style: `width:${Math.max(0, Math.min(100, (left / timer.total) * 100))}%` }),
    h('span', { class: 'tlabel' }, left <= 0 ? 'Pause vorbei – los!' : `Pause ${m}:${String(s).padStart(2, '0')}`),
    h('button', { class: 'btn small', onclick: () => { timer.end += 30000; timer.total += 30; timer.fired = false; timer.lastCount = null; tickTimer(); } }, '+30 s'),
    h('button', { class: 'btn small', onclick: stopTimer }, 'Weiter'));
}
setInterval(tickTimer, 500);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { tickTimer(); if (state.active) keepAwake(true); } });

// ---------------- Fortschritt ----------------
function renderProgress(arg) {
  if (arg) return renderExercise(decodeURIComponent(arg));
  const page = h('div', { class: 'page' }, h('div', { class: 'top' }, h('h1', {}, 'Fortschritt')));
  page.append(calendar());
  page.append(recordsCard());
  // Beta-Wunsch Hussein (14.12.): Progression nicht mehr unter Fortschritt, sondern im Training (Übung + Plan-Ansicht).
  const used = Object.values(state.exercises)
    .map((e) => ({ e, last: history(e.id)[0] }))
    .filter((x) => x.last)
    .sort((a, b) => b.last.date - a.last.date);
  const card = h('div', { class: 'card stack' }, h('h2', {}, 'Übungen'));
  if (!used.length) card.append(h('p', { class: 'muted' }, 'Nach deinem ersten Training siehst du hier Verlauf, Kurven und Bestwerte.'));
  // Beta-Wunsch Hussein (14.12.): nicht alle Übungen auf einmal – die letzten 5, Rest per „Alle anzeigen“.
  (showAll.exercises ? used : used.slice(0, 5)).forEach(({ e, last }) => card.append(h('a', { class: 'list-row', href: `#/progress/${e.id}` },
    h('div', { class: 'grow' }, h('div', {}, e.name), h('div', { class: 'muted small' }, `${fmtDate(last.date)}: ${histLine(last.entry)}`)),
    S.progressionDue(e.id) && e.type === 'weight' && SG.released(SG.gate(state, 'app.progressionBadge')) ? h('span', { class: 'pill up' }, '↑') : I.plateau(e.id) ? h('span', { class: 'pill' }, '⏸') : null, D.demoButton(e, render), h('span', { class: 'muted' }, '›'))));
  if (used.length > 5) card.append(moreButton('exercises', used.length));
  page.append(card);
  page.append(I.weekReviewCard());
  page.append(CO.monthReportCard());
  page.append(CO.badgesCard());
  const muscles = I.musclesCard();
  const boxWeek = BX.weekLine(Date.now() - 7 * 864e5); if (boxWeek) muscles.append(boxWeek);
  page.append(muscles);
  page.append(P.photosCard());
  page.append(bodyweightProgress());
  page.append(stepsProgress() || '');
  page.append(I.measuresCard());
  page.append(h('button', { class: 'btn block', onclick: () => CO.exportSheet(shareFile) }, '📤 Daten exportieren (Excel/CSV)'));
  return page;
}

// ---------- Persönliche Rekorde (bestes Gewicht je Übung) ----------
function recordsCard() {
  const recs = [];
  for (const e of Object.values(state.exercises)) {
    if (e.type !== 'weight') continue;
    let best = null;
    for (const x of history(e.id)) for (const st of workingSets(x.entry)) {
      if (!st.w) continue;
      if (!best || st.w > best.w || (st.w === best.w && st.r > best.r)) best = { w: st.w, r: st.r, date: x.date };
    }
    if (best) recs.push({ e, ...best, orm: Math.max(0, ...history(e.id).map((x) => CO.entry1rm(x.entry))) });
  }
  if (!recs.length) return '';
  recs.sort((a, b) => b.date - a.date);
  const fresh = Date.now() - 14 * 864e5;
  const fmtKg = (v) => `${(Math.round(v * 10) / 10).toLocaleString('de-DE')} kg`;
  return h('div', { class: 'card stack' },
    h('div', { class: 'row between' }, h('h2', {}, '🏆 Persönliche Rekorde'), h('span', { class: 'small muted' }, `${recs.length} Übungen`)),
    h('div', { class: 'records' }, (showAll.records ? recs : recs.slice(0, 3)).map((x) => h('a', { class: 'record', href: `#/progress/${x.e.id}` },
      h('div', { class: 'grow' }, h('div', { class: 'rec-name' }, x.e.name, x.date > fresh ? h('span', { class: 'pill new' }, 'neu') : null),
        h('div', { class: 'small muted' }, `${fmtDate(x.date)} · 1RM ≈ ${fmtKg(x.orm)}`)),
      h('div', { class: 'rec-val' }, fmtKg(x.w), h('span', {}, `× ${x.r}`))))),
    recs.length > 3 ? moreButton('records', recs.length) : null,
    h('p', { class: 'small muted' }, 'Antippen zeigt die Kraftkurve der Übung.'));
}

/** Fortschritt: gekürzte Listen aufklappen (nur Anzeige, nichts gespeichert). */
const showAll = { exercises: false, records: false };
function moreButton(key, n) {
  return h('button', { class: 'btn ghost block small', 'data-action': `more-${key}`, onclick: () => { showAll[key] = !showAll[key]; render(); } },
    showAll[key] ? 'Weniger anzeigen' : `Alle anzeigen (${n})`);
}

let calOffset = 0; // Monate zurück/vor

function calendar() {
  const byDay = new Map();
  state.sessions.forEach((s) => { const k = dayKey(s.start); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(s); });
  const today = new Date();
  const todayK = dayKey(today);
  const w = S.week();
  const month = new Date(today.getFullYear(), today.getMonth() + calOffset, 1);
  const start = new Date(month);
  start.setDate(1 - ((month.getDay() + 6) % 7));
  const grid = h('div', { class: 'cal' }, ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((d) => h('div', { class: 'cal-h' }, d)));
  for (let d = new Date(start); d.getMonth() === month.getMonth() || d < month || d.getDay() !== 1; d.setDate(d.getDate() + 1)) {
    const k = dayKey(d);
    const done = byDay.get(k);
    const future = k > todayK;
    const planned = (future || k === todayK) && !done && (S.planFor(d) || S.extrasFor(d).length);
    const other = d.getMonth() !== month.getMonth();
    const day = new Date(d);
    grid.append(h('button', {
      class: `cal-d ${done ? 'on' : ''} ${planned ? 'planned' : ''} ${k === todayK ? 'today' : ''} ${other ? 'other' : ''}`,
      onclick: () => showDay(day),
    }, done ? [h('span', { class: 'cal-n' }, d.getDate()), h('span', { class: 'cal-check' }, '✓')] : d.getDate()));
  }
  const streak = S.streak();
  const n = state.sessions.filter((s) => S.daysBetween(s.start, today) < 28).length;
  const title = month.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
  return h('div', { class: 'card stack' },
    h('div', { class: 'row between' },
      h('button', { class: 'btn icon', onclick: () => { calOffset--; render(); } }, '‹'),
      h('h2', {}, title),
      h('button', { class: 'btn icon', onclick: () => { calOffset++; render(); } }, '›')),
    h('div', { class: `streak ${streak ? '' : 'zero'}` },
      h('span', { class: 'flame' }, '🔥'),
      h('div', {}, h('div', { class: 'streak-n' }, streak),
        h('div', { class: 'small muted' }, streak === 1 ? 'Training in Folge eingehalten' : 'Trainings in Folge eingehalten'))),
    grid,
    h('div', { class: 'cal-legend small muted' },
      h('span', {}, h('i', { class: 'dot on' }), ' trainiert'), h('span', {}, h('i', { class: 'dot planned' }), ' geplant'),
      h('span', {}, `${n} ${n === 1 ? 'Training' : 'Trainings'} in 4 Wochen`)));
}

/** Die nächsten 7 Tage mit geplanter Einheit; antippen = verschieben/tauschen (nur diese Woche). */
function weekAheadCard() {
  const card = h('div', { class: 'card stack' }, h('h2', {}, 'Diese Woche'), h('p', { class: 'small muted' }, 'Tippe auf einen Tag, um das Training zu verschieben oder zu tauschen.'));
  for (let k = 0; k < 7; k++) {
    const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + k);
    const u = S.planFor(d);
    const done = state.sessions.some((x) => dayKey(x.start) === dayKey(d));
    const moved = S.isMoved(d);
    card.append(h('button', { class: `list-row weekday ${k === 0 ? 'today' : ''}`, onclick: () => dayMoveSheet(d) },
      h('span', { class: 'wd' }, S.WEEKDAYS[S.weekdayIndex(d)].slice(0, 2)),
      h('span', { class: 'grow left' }, h('div', { class: u ? '' : 'muted' }, u ? u.name : 'Ruhetag'),
        h('div', { class: 'muted small' }, `${k === 0 ? 'Heute' : k === 1 ? 'Morgen' : d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' })}${moved ? ' · verschoben' : ''}`)),
      done ? h('span', { class: 'ok strong' }, '✓') : h('span', { class: 'muted' }, '⇄')));
  }
  return card;
}

function dayMoveSheet(date) {
  const u = S.planFor(date);
  const done = state.sessions.some((x) => dayKey(x.start) === dayKey(date));
  if (done) return toast('An diesem Tag hast du schon trainiert ✓');
  if (u) return moveDialog(date);
  // Ruhetag: eine der nächsten Einheiten hierher holen
  const fmt = (d) => new Date(d).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'short' });
  openSheet(`${fmt(date)}: Ruhetag`, (close) => {
    const rows = [];
    for (let k = -6; k <= 7; k++) {
      if (!k) continue;
      const d = new Date(date); d.setDate(d.getDate() + k);
      if (dayKey(d) < dayKey()) continue;
      const there = S.planFor(d);
      if (!there || state.sessions.some((x) => dayKey(x.start) === dayKey(d))) continue;
      rows.push(h('button', { class: 'btn block left choice', onclick: () => { S.moveTraining(d, date); close(); render(); toast(`${there.name} ist jetzt am ${fmt(date)}`); } },
        h('span', { class: 'grow' }, h('div', {}, there.name), h('div', { class: 'small muted' }, `geplant am ${fmt(d)}`))));
    }
    return h('div', { class: 'stack' }, h('p', { class: 'small muted' }, 'Welche Einheit willst du an diesem Tag machen? Der andere Tag wird dafür zum Ruhetag. Dein Wochenplan bleibt gleich.'),
      rows.length ? rows : h('p', { class: 'muted' }, 'In den nächsten Tagen ist nichts geplant.'),
      S.isMoved(date) ? h('button', { class: 'btn ghost block', onclick: () => { S.resetDay(date); close(); render(); } }, '↩ Wie im Plan') : null);
  });
}

/** Training eines Tages auf einen der nächsten 7 Tage verschieben (nur diese Woche, der Plan bleibt). */
function moveDialog(from) {
  const src = S.planFor(from);
  if (!src) return;
  const fmt = (d) => new Date(d).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'short' });
  openSheet(`${src.name} verschieben`, (close) => {
    const rows = [];
    for (let k = 1; k <= 7; k++) {
      const d = new Date(from); d.setDate(d.getDate() + k);
      if (dayKey(d) < dayKey()) continue;
      const there = S.planFor(d);
      const done = state.sessions.some((s) => dayKey(s.start) === dayKey(d));
      if (done) continue;
      rows.push(h('button', { class: `btn block left choice ${there ? '' : 'sel'}`, onclick: () => {
        S.moveTraining(from, d); close(); render();
        toast(there ? `Getauscht: ${src.name} ↔ ${there.name}` : `${src.name} ist jetzt am ${fmt(d)}`);
      } }, h('span', { class: 'grow' }, h('div', {}, k === 1 && dayKey(from) === dayKey() ? `Morgen, ${fmt(d)}` : fmt(d)),
        h('div', { class: 'small muted' }, there ? `Tauschen mit ${there.name}` : 'Ruhetag – hierhin verschieben'))));
    }
    return h('div', { class: 'stack' },
      h('p', { class: 'small muted' }, 'Wähl einen Tag. Ruhetage sind hervorgehoben. Das gilt nur für diese Termine, dein Wochenplan bleibt gleich. Dauerhaft änderst du die Tage unter Profil › Trainingsplan.'),
      rows,
      S.isMoved(from) ? h('button', { class: 'btn ghost block', onclick: () => { S.resetDay(from); close(); render(); } }, '↩ Wie im Plan') : null);
  });
}

function showDay(date) {
  const k = dayKey(date);
  const sessions = state.sessions.filter((s) => dayKey(s.start) === k);
  const title = new Date(date).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
  const body = h('div', { class: 'stack' });
  if (sessions.length) {
    sessions.forEach((s) => {
      const mins = s.end ? Math.round(S.activeMs(s) / 60000) : null;
      body.append(h('div', { class: 'card inner stack' },
        h('div', { class: 'row between' }, h('h3', {}, s.dayName), h('span', { class: 'muted small' },
          `${new Date(s.start).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}${mins ? ` · ${mins} Min.` : ''}`)),
        s.entries.map((e) => h('div', { class: 'day-ex' },
          h('div', {}, ex(e.exId)?.name || '?'),
          h('div', { class: 'muted small' }, histLine(e) || 'keine Sätze')))));
    });
  }
  const isFutureOrToday = k >= dayKey();
  const plannedDay = S.planFor(date);
  if (!sessions.length || (k === dayKey() && !sessions.some((s) => s.dayId === plannedDay?.id))) {
    if (plannedDay) {
      body.append(h('div', { class: 'card inner stack' },
        h('div', { class: 'muted small' }, isFutureOrToday ? 'Geplant' : 'War geplant, aber nicht trainiert'),
        h('h3', {}, plannedDay.name),
        plannedDay.items.map((it) => h('div', { class: 'day-ex row' }, h('div', { class: 'grow' }, h('div', {}, ex(it.exId)?.name || '?'),
          h('div', { class: 'muted small' }, ex(it.exId)?.type === 'cardio' ? it.targets.join(' ') : `${it.targets.length} Sätze · ${it.targets.join(' / ')}`)),
          D.demoButton(ex(it.exId), () => {}))),
        k === dayKey() && !state.active ? h('button', { class: 'btn primary block', onclick: fresh(() => { closeSheet(); withCheckin(() => start(plannedDay.id)); }) }, 'Jetzt starten') : null,
        isFutureOrToday && !sessions.length ? h('button', { class: 'btn block', onclick: () => { closeSheet(); moveDialog(date); } }, '📅 Verschieben') : null));
    } else if (!sessions.length) {
      body.append(h('p', { class: 'muted' }, S.isMoved(date) ? 'Ruhetag (Training verschoben).' : 'Ruhetag laut Plan.'));
    }
  }
  const extras = S.extrasFor(date);
  if (isFutureOrToday && extras.length) {
    body.append(h('div', { class: 'card inner stack' }, h('div', { class: 'muted small' }, 'Extra geplant'),
      extras.map((x) => h('div', { class: 'row', style: 'gap:8px' },
        h('span', { class: 'grow' }, extraLabel(x)),
        k === dayKey() && !state.active ? h('button', { class: 'btn primary', onclick: fresh(() => { closeSheet(); startExtra(date, x); }) }, 'Start') : null,
        h('button', { class: 'btn icon', 'aria-label': 'Entfernen', onclick: () => { S.removeExtra(date, x.id); closeSheet(); showDay(date); render(); } }, '✕')))));
  }
  if (isFutureOrToday) {
    body.append(h('button', { class: 'btn block', onclick: () => { closeSheet(); planExtra(date); } }, '➕ Extra-Training oder Cardio einplanen'));
  }
  if (isFutureOrToday && S.isMoved(date) && !sessions.length) {
    body.append(h('button', { class: 'btn ghost block', onclick: () => { S.resetDay(date); closeSheet(); render(); } }, '↩ Wie im Plan'));
  }
  openSheet(title, body);
}

function bodyweightProgress() {
  const pts = state.bodyweight.map((b) => ({ x: new Date(b.date + 'T12:00').getTime(), y: b.kg }));
  const last = state.bodyweight[state.bodyweight.length - 1];
  return h('div', { class: 'card stack' },
    h('div', { class: 'row between' }, h('h2', {}, 'Körpergewicht'), h('button', { class: 'btn small', onclick: () => askBodyweight(last) }, last && last.date === dayKey() ? 'Ändern' : 'Eintragen')),
    pts.length ? lineChart(pts) : h('p', { class: 'muted small' }, 'Noch keine Einträge.'));
}

function renderExercise(id) {
  const e = ex(id);
  if (!e) return h('div', { class: 'page' }, h('p', {}, 'Übung nicht gefunden.'));
  const hist = history(id);
  const page = h('div', { class: 'page' },
    h('div', { class: 'top' }, h('a', { class: 'btn ghost', href: '#/progress' }, '‹ Zurück')),
    h('h1', {}, e.name));
  const demo = D.demoId(e);
  page.append(h('div', { class: 'card stack' }, h('h2', {}, 'Ausführung'),
    demo ? D.demoBox(demo, { onclick: () => D.showDemo(e, render) }) : h('p', { class: 'muted' }, 'Noch keine Animation hinterlegt.'),
    h('button', { class: 'btn ghost', onclick: () => D.showDemo(e, render) }, demo ? 'Animation ändern' : 'Animation auswählen'),
    h('button', { class: 'btn block', onclick: () => feedbackSheet(e, render) }, fbLabel(e))));
  const pts = hist.slice().reverse().map((x) => ({
    x: x.date,
    y: e.type === 'weight' ? Math.max(...workingSets(x.entry).map((s) => s.w || 0))
      : e.type === 'cardio' ? x.entry.cardio.min
      : workingSets(x.entry).reduce((n, s) => n + s.r, 0),
  }));
  const label = e.type === 'weight' ? 'Höchstes Gewicht pro Training (kg)' : e.type === 'cardio' ? 'Minuten pro Training' : 'Wiederholungen gesamt pro Training';
  page.append(h('div', { class: 'card stack' }, h('div', { class: 'muted small' }, label), lineChart(pts, { unit: e.type === 'weight' ? 'kg' : '' })));
  const pl = I.plateau(id);
  if (pl) page.append(I.plateauTips(e, pl));
  if (e.type === 'weight') page.append(CO.strengthCard(e) || '');
  if (e.type === 'weight') {
    const b = S.bests(id);
    page.append(h('div', { class: 'card' }, h('h2', {}, 'Bestwerte'), h('div', { class: 'stats' },
      stat(b.maxW ? `${fmtKg(b.maxW.w)} kg` : '–', b.maxW ? `schwerster Satz (${b.maxW.r} Wdh.)` : 'schwerster Satz'),
      stat(b.maxVol ? `${Math.round(b.maxVol.vol).toLocaleString('de-DE')}` : '–', 'kg Volumen in 1 Training'))));
  }
  if (e.note) page.append(h('div', { class: 'card note', onclick: () => editNote(e) }, '📝 ', e.note));
  page.append(h('div', { class: 'card stack' }, h('h2', {}, 'Verlauf'),
    hist.length ? hist.map((x) => h('div', { class: 'list-row' }, h('span', { class: 'muted small date' }, fmtWeekday(x.date)), h('span', { class: 'grow' }, histLine(x.entry))))
      : h('p', { class: 'muted' }, 'Noch keine Einträge.')));
  return page;
}

// ---------------- Mehr / Einstellungen ----------------
function renderSettings() {
  const st = state.settings;
  const page = h('div', { class: 'page' }, h('div', { class: 'top' }, h('h1', {}, 'Profil')));
  page.append(coachSection('profile') || '');
  page.append(azmSection('profile') || '');
  page.append(BX.profileCard() || '');
  page.append(h('div', { class: 'card stack' }, h('h2', {}, 'Geschlecht'),
    h('p', { class: 'small muted' }, 'Bestimmt die Hintergrundbilder in der ganzen App.'),
    genderPicker(state.profile.gender || genderOf(), setGender)));
  page.append(h('div', { class: 'card stack' },
    S.planSource() === 'engine' ? null : h('a', { class: 'list-row', href: '#/plan' }, h('span', { class: 'grow' }, '🗓 Eigenen Trainingsplan bearbeiten'), '›'),
    h('a', { class: 'list-row', href: '#/supps' }, h('span', { class: 'grow' }, '💊 Supplemente bearbeiten'), '›'),
    P6_PREVIEW ? h('a', { class: 'list-row', href: '#/azm-preview', 'data-code': 'P6_NAV' }, h('span', { class: 'grow' }, '🧪 Interne Vorschau (synthetisch)'), '›') : null,
    h('button', { class: 'list-row', onclick: () => askNumber('Standard-Pause für neue Übungen (Sekunden)', st.defaultRest, (v) => { if (v) { st.defaultRest = Math.round(v); save(); render(); } }, { decimals: false }) },
      h('span', { class: 'grow' }, '⏱ Standard-Pause'), h('span', { class: 'muted' }, `${st.defaultRest} s`)),
    h('button', { class: 'list-row', onclick: () => { st.formCheck = st.formCheck === false; save(); render(); } },
      h('span', { class: 'grow' }, h('div', {}, '🙂 Tagesform vor dem Training abfragen'), h('div', { class: 'small muted' }, 'An schlechten Tagen 10 % weniger Gewicht')),
      h('span', { class: `cb ${st.formCheck !== false ? 'on' : ''}` })),
  ));
  page.append(remindersCard());
  page.append(healthCard());
  if (C.user) page.append(accountCard());
  if (C.user) page.append(B.settingsRow());
  if (C.profile && C.profile.is_admin) page.append(adminCard());
  { const sc = SCU.settingsCard(() => state); if (sc) page.append(sc); }
  page.append(h('div', { class: 'card stack' }, h('h2', {}, 'Daten'),
    h('p', { class: 'small muted' }, C.user ? 'Deine Daten werden automatisch in deinem Konto gesichert. Zusätzlich kannst du eine Backup-Datei speichern.' : 'Deine Daten liegen auf diesem iPhone. Sichere sie ab und zu als Backup-Datei.'),
    h('button', { class: 'btn block', onclick: exportBackup }, 'Backup speichern'),
    h('button', { class: 'btn block', onclick: importBackup }, 'Backup wiederherstellen'),
    C.user ? h('button', { class: 'btn block', onclick: guarded(serverBackups) }, '🗄 Automatische Sicherungen') : null,
    quarantineRow(),
    h('button', { class: 'btn block', onclick: () => CO.exportSheet(shareFile) }, '📤 Daten exportieren (Excel/CSV)'),
    h('button', { class: 'btn danger block', 'data-code': 'RESET_CONTEXT', onclick: openResetDialog }, 'Lokale App-Daten zurücksetzen')));
  if (C.user) page.append(privacyCard());
  if (C.enabled && C.user) page.append(privacyConsentCard());
  if (BETA_TOOLS) page.append(betaCard());
  const hint = installHint(); if (hint) page.append(hint);
  page.append(aboutCard());
  // Release 2.0: technische Anzeige (Viewport-Maße) entfernt; nur noch die Version.
  page.append(h('p', { class: 'small muted center' }, `AZM ${VERSION}`));
  return page;
}

/**
 * Release 2.0 (Betroffenenrechte, R1): Auskunft/Export der Serverdaten, Löschung der Serverdaten und des Kontos.
 * Export: export_my_data (Migration 20261216/20261217), auch für gesperrte Konten. Löschung nur mit Revisionssync
 * (SERVER_SYNC_V2), sonst würde der alte Upsert-Weg den lokalen Stand sofort wieder hochladen.
 */
function privacyCard() {
  const canDelete = C.serverDeletionAvailable();
  const exportIt = guarded(async () => {
    const r = await C.exportServerData();
    if (!r.ok) return toast(r.code === 'NOT_DEPLOYED' ? 'Der Export wird mit dem nächsten Server-Update freigeschaltet. Bis dahin: „Backup speichern“.' : 'Export nicht möglich. Bist du online?');
    await shareFile(`azm-serverdaten-${dayKey()}.json`, JSON.stringify(r.data, null, 2), 'application/json');
    // E-D5: Fotos sind als Dateien enthalten; nicht geladene Fotos werden genannt (nie stilles Weglassen).
    const miss = (r.data.photoFilesFailed || []).length + (r.data.photoFilesSkipped || []).length;
    if (miss) toast(`${miss} Foto${miss === 1 ? '' : 's'} nicht als Datei im Export (Details in der Datei unter photoFilesFailed/photoFilesSkipped).`);
  });
  // E-P8: vor der Kontolöschung erneut mit Passwort anmelden (der Server verlangt eine frische Passwort-Anmeldung).
  // Falsches Passwort oder fehlgeschlagene Anmeldung → nichts löschen. Erst danach Serverdaten ('all') und Konto.
  const deleteWithPassword = guarded(async (pw) => {
    if (!pw) return toast('Bitte gib dein Passwort ein. Es wurde nichts gelöscht.');
    const t = S.contextToken();
    const re = await C.reauthWithPassword(pw);
    if (!re.ok) return toast(re.code === 'WRONG_PASSWORD' ? 'Das Passwort stimmt nicht. Es wurde nichts gelöscht.'
      : re.code === 'NO_EMAIL' ? 'Für dieses Konto ist keine E-Mail-Adresse hinterlegt. Bitte schreib dem Admin. Es wurde nichts gelöscht.'
      : 'Die Anmeldung hat nicht geklappt. Bist du online? Es wurde nichts gelöscht.');
    if (!S.contextIsCurrent(t)) return toast('Die Anmeldung hat sich geändert. Es wurde nichts gelöscht.');
    const r = await C.deleteServerData('all');
    if (!r.ok) return toast(r.code === 'PHOTOS_FAILED' ? 'Fotos konnten nicht vollständig gelöscht werden. Es wurde nichts weiter gelöscht. Bitte später erneut versuchen.' : 'Löschen nicht möglich. Bist du online?');
    const a = await C.deleteAccount();
    toast(a.ok ? 'Konto und Daten gelöscht.' : a.code === 'REAUTH_REQUIRED' ? 'Deine Daten sind gelöscht. Für die Kontolöschung melde dich bitte neu an und versuche es noch einmal.'
      : 'Deine Daten sind gelöscht. Das Konto selbst entfernt der Admin auf Anfrage.');
    await resetBoundContext(t);
  });
  const deleteAll = () => confirmSheet('Konto und alle Daten löschen?',
    'Gelöscht werden deine Serverdaten (Training, Ernährung, Fotos, Sicherheitsangaben, Buddy-Verbindungen und Nachrichten, KI-Protokoll) und danach dein Konto. Das lässt sich nicht rückgängig machen. Speichere vorher bei Bedarf den Export.',
    'Weiter: Passwort bestätigen', () => askText('Passwort bestätigen', '', deleteWithPassword,
      { type: 'password', okLabel: 'Konto endgültig löschen', autocomplete: 'current-password', hint: 'Zur Sicherheit meldest du dich noch einmal an. Erst danach wird gelöscht.' }), true);
  return h('div', { class: 'card stack', 'data-code': 'PRIVACY_CARD' }, h('h2', {}, 'Meine Daten auf dem Server'),
    h('p', { class: 'small muted' }, 'Hier bekommst du eine Kopie aller Daten, die zu deinem Konto auf dem Server gespeichert sind, oder löschst sie.'),
    h('button', { class: 'btn block', 'data-code': 'SERVER_EXPORT', onclick: exportIt }, '📄 Serverdaten exportieren (JSON)'),
    canDelete ? h('button', { class: 'btn danger block', 'data-code': 'ACCOUNT_DELETE', onclick: deleteAll }, 'Konto und alle Daten löschen')
      : h('p', { class: 'small muted', 'data-code': 'ACCOUNT_DELETE_PENDING' }, 'Konto löschen: bitte schreib dem Admin. Die Löschung direkt in der App wird mit dem nächsten Server-Update freigeschaltet.'));
}

/**
 * Beta (nur BETA_TOOLS, js/beta-config.js): synthetische Testdaten laden/entfernen. Das Modul js/beta-seed.js wird erst
 * beim Antippen per import() geladen. Gespeichert wird über den bestehenden Weg (replaceStateFromBackup → save → Sync);
 * Sicherheitsangaben bleiben unverändert und werden nie vorausgefüllt.
 */
function betaCard() {
  const apply = guarded(async (/** @type {'load'|'clear'} */ what) => {
    let m;
    try { m = await import('./beta-seed.js'); } catch (e) { return toast('Testdaten konnten nicht geladen werden.'); }
    const next = what === 'load' ? m.buildBetaState({ current: state }) : m.buildCleanState({ current: state });
    const r = S.replaceStateFromBackup(next);
    if (!r.ok) return toast('Nicht übernommen: aktuelle Sicherheitsangaben sind nicht sicher lesbar.');
    if (C.user) { try { await C.push(); } catch (e) { /* Sync holt es nach */ } }
    toast(what === 'load' ? 'Testdaten geladen' : 'Testdaten entfernt');
    location.hash = ''; location.reload();
  });
  return h('div', { class: 'card stack', 'data-code': 'BETA_TOOLS' }, h('h2', {}, 'Testversion'),
    h('p', { class: 'small' }, 'Synthetische Testdaten, keine echten Empfehlungen.'),
    h('p', { class: 'small muted' }, 'Lädt einen erfundenen Stand (ca. 8 Wochen Training, Körpergewicht, Ernährungsprotokoll, Supplemente, Plan- und Coach-Einstellungen). Deine Sicherheitsangaben werden nicht vorausgefüllt – beantworte sie selbst, sonst bleiben Vorschläge gesperrt.'),
    h('button', { class: 'btn block', 'data-action': 'beta-seed-load', onclick: () => confirmSheet('Testdaten laden?',
      'Der lokale Stand dieses Kontos (Training, Körpergewicht, Ernährung, Supplemente, Intelligenter Plan) wird durch synthetische Testdaten ersetzt und synchronisiert. Sicherheitsangaben bleiben unverändert.',
      'Testdaten laden', () => apply('load'), true) }, 'Testdaten laden'),
    h('button', { class: 'btn danger block', 'data-action': 'beta-seed-clear', onclick: () => confirmSheet('Testdaten entfernen?',
      'Der lokale Stand wird auf einen leeren Standardplan ohne Verlauf zurückgesetzt und synchronisiert. Sicherheitsangaben bleiben unverändert.',
      'Testdaten entfernen', () => apply('clear'), true) }, 'Testdaten entfernen'));
}

/** C-185: Namensnennung der Datenquellen (Lizenzen). Externe Links öffnen in einem neuen Fenster. */
const SOURCES = [
  { key: 'bls', text: 'Lebensmitteldaten teilweise aus dem Bundeslebensmittelschlüssel (BLS) 4.0, Max Rubner-Institut, Lizenz ',
    license: 'CC BY 4.0', href: 'https://creativecommons.org/licenses/by/4.0/deed.de', note: 'Werte ausgewählt, umgerechnet und gerundet.' },
  { key: 'usda', text: 'Lebensmitteldaten teilweise aus der USDA National Nutrient Database for Standard Reference, Release 28 (in FoodData Central als „SR Legacy“), U.S. Department of Agriculture, gemeinfrei (',
    license: 'CC0 1.0', href: 'https://creativecommons.org/publicdomain/zero/1.0/deed.de', after: ').' },
  { key: 'off', text: 'Produktdaten beim Barcode-Scan von Open Food Facts (openfoodfacts.org), Lizenz ',
    license: 'ODbL 1.0', href: 'https://opendatacommons.org/licenses/odbl/1-0/', after: '.' },
  { key: 'exdb', text: 'Teil der Übungsbilder aus der Free Exercise DB (github.com/yuhonas/free-exercise-db), gemeinfrei (',
    license: 'Unlicense', href: 'https://unlicense.org/', after: '). Übrige Übungsbilder: eigene AZM-Aufnahmen.' },
];
function aboutCard() {
  const link = (x) => h('a', { href: x.href, target: '_blank', rel: 'noopener noreferrer', class: 'src-link' }, x.license);
  return h('div', { class: 'card stack about', 'data-code': 'ABOUT_SOURCES' },
    h('h2', {}, 'Über AZM / Datenquellen'),
    h('ul', { class: 'src-list small' }, SOURCES.map((x) => h('li', { 'data-source': x.key }, x.text, link(x), x.after || '. ', x.note ? h('span', { class: 'muted' }, ` ${x.note}`) : null))));
}

function accountCard() {
  const st = C.status;
  const syncText = !navigator.onLine ? 'Offline: wird synchronisiert, sobald du Empfang hast'
    : st.syncing ? 'Synchronisiere …'
    : st.error ? `Fehler: ${st.error}`
    : st.lastSync ? `Gesichert um ${new Date(st.lastSync).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`
    : 'Noch nicht synchronisiert';
  return h('div', { class: 'card stack' }, h('h2', {}, 'Konto'),
    h('div', {}, h('strong', {}, (C.profile && C.profile.name) || ''), h('div', { class: 'muted small' }, C.user.email)),
    h('div', { class: `small ${st.error ? 'error' : 'muted'}` }, '☁️ ', syncText),
    st.safetyServerError ? h('div', { class: 'small error', 'data-test': 'safety-server-error' }, '⚠️ ', st.safetyServerError) : null,
    st.deletedElsewhere != null ? h('div', { class: 'stack', 'data-test': 'deleted-elsewhere' },
      h('p', { class: 'small' }, 'Deine Daten wurden auf einem anderen Gerät gelöscht. Auf diesem Gerät ist noch ein älterer Stand vorhanden.'),
      h('button', { class: 'btn danger block', onclick: () => confirmSheet('Löschung übernehmen?', 'Der Stand auf diesem Gerät wird ebenfalls entfernt.', 'Löschung übernehmen', () => { C.acceptRemoteDeletion(); render(); }, true) }, 'Löschung übernehmen'),
      h('button', { class: 'btn block', onclick: () => confirmSheet('Diesen Stand neu hochladen?', 'Der Stand dieses Geräts wird als neuer Datenstand in deinem Konto gespeichert.', 'Neu hochladen', async () => { await C.keepLocalAsNew(); render(); }) }, 'Diesen Stand neu hochladen')) : null,
    h('button', { class: 'btn block', onclick: () => C.pull() }, 'Jetzt synchronisieren'),
    h('button', { class: 'btn danger block', onclick: () => confirmSheet('Abmelden?', 'Deine Daten bleiben in deinem Konto gespeichert.', 'Abmelden', async () => { await C.signOut(); render(); }) }, 'Abmelden'));
}

function adminCard() {
  const list = h('div', { class: 'stack' }, h('p', { class: 'small muted' }, 'Lade …'));
  const loadUsers = async () => {
    try {
      const users = await C.listUsers();
      list.replaceChildren(...users.map((u) => h('div', { class: 'list-row' },
        h('div', { class: 'grow' }, h('div', {}, u.name || '–', u.is_admin ? h('span', { class: 'pill' }, 'Admin') : null, u.blocked ? h('span', { class: 'pill' }, 'gesperrt') : null),
          h('div', { class: 'muted small' }, u.email)),
        !u.is_admin && h('button', { class: `btn small ${u.blocked ? '' : 'danger'}`, onclick: async () => {
          try { await C.setBlocked(u.id, !u.blocked); loadUsers(); } catch (e) { toast(e.message); }
        } }, u.blocked ? 'Freigeben' : 'Sperren'))));
    } catch (e) { list.replaceChildren(h('p', { class: 'small error' }, e.message)); }
  };
  loadUsers();
  return h('div', { class: 'card stack' }, h('h2', {}, 'Admin'),
    h('p', { class: 'small muted' }, 'Jeder Einladungslink funktioniert genau einmal. Trainingsdaten anderer Nutzer siehst du nicht.'),
    h('button', { class: 'btn primary block', onclick: guarded(async () => {
      try {
        const link = await C.createInvite();
        const text = `Hier ist deine Einladung zu AZM: ${link}`;
        if (navigator.share) { try { await navigator.share({ title: 'AZM', text }); } catch (e) { /* abgebrochen */ } }
        else { await navigator.clipboard.writeText(link); toast('Link kopiert'); }
        openSheet('Einladungslink', h('div', { class: 'stack' }, h('p', { class: 'small selectable' }, link),
          h('button', { class: 'btn block', onclick: async () => { await navigator.clipboard.writeText(link); toast('Link kopiert'); } }, 'Kopieren')));
      } catch (e) { toast(e.message); }
    }) }, 'Einladungslink erstellen'),
    h('div', { class: 'group-label' }, 'Nutzer'), list,
    h('div', { class: 'group-label' }, 'KI-Anfragen'), aiUsageBlock());
}

function aiUsageBlock() {
  const box = h('div', { class: 'stack' }, h('p', { class: 'small muted' }, 'Lade …'));
  // E-K3: Monatssumme der KI-Kosten und Budget (nur wenn die Server-Funktion admin_ai_month_cost existiert; sonst nichts).
  const cost = h('div', { class: 'stack' });
  Promise.resolve(C.client.rpc('admin_ai_month_cost')).then(({ data, error }) => {
    const spent = data && typeof data === 'object' ? Number(data.spentUsd) : NaN;
    if (error || !Number.isFinite(spent)) return;
    const budget = data.budgetUsd == null ? NaN : Number(data.budgetUsd);
    const usd = (v) => `${v.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`;
    const m = /^(\d{4})-(\d{2})$/.exec(String(data.month || ''));
    cost.replaceChildren(h('p', { class: 'small', 'data-code': 'AI_MONTH_COST' },
      `KI-Kosten ${m ? `${m[2]}/${m[1]}` : 'diesen Monat'} (geschätzt, UTC): ${usd(spent)}`,
      Number.isFinite(budget) && budget > 0 ? ` von ${usd(budget)} Budget (${Math.round((spent / budget) * 100)} %)` : '',
      Number.isFinite(budget) && budget > 0 && spent >= budget ? ' – Budget ausgeschöpft, KI-Aufrufe pausieren bis zum Monatsende.' : data.warnedAt ? ' – Warnschwelle erreicht.' : ''));
  }).catch(() => {});
  C.client.rpc('admin_ai_usage').then(({ data, error }) => {
    if (error) return box.replaceChildren(h('p', { class: 'small muted' }, /admin_ai_usage|function/i.test(error.message) ? 'Bitte update-security-backup.sql in Supabase ausführen.' : error.message));
    const rows = data || [];
    const sum = (k) => rows.reduce((a, r) => a + (r[k] || 0), 0);
    box.replaceChildren(
      h('div', { class: 'stats' }, stat(String(sum('today')), 'heute'), stat(String(sum('week')), '7 Tage'), stat(String(sum('month')), '30 Tage')),
      ...rows.filter((r) => r.month).map((r) => h('div', { class: 'list-row plain' },
        h('span', { class: 'grow' }, r.name || r.email || '–'), h('span', { class: 'small muted' }, `${r.today} · ${r.week} · ${r.month}`))),
      h('p', { class: 'small muted' }, 'Zählt Foto-/Text-Erkennung, Etiketten, Pläne und Kochanleitungen (heute · 7 Tage · 30 Tage). Limit pro Nutzer: 30 am Tag, du als Admin unbegrenzt. Die genauen Kosten siehst du in der Anthropic Console unter Usage.'));
  });
  return h('div', { class: 'stack' }, cost, box);
}

/** P0.2 (P2-09): abgesonderte Daten sichtbar machen und als Datei sichern (keine Wiederherstellung in den Verlauf). */
function quarantineRow() {
  const q = S.quarantineSummary(state);
  if (!q.ok || (!q.sessions && !q.activeParts)) return null;
  return h('div', { class: 'stack', 'data-code': 'QUARANTINE' },
    h('p', { class: 'small muted' }, `Abgesonderte Daten: ${q.sessions} Session${q.sessions === 1 ? '' : 's'}${q.activeParts ? ` und ${q.activeParts} Teil${q.activeParts === 1 ? '' : 'e'} der laufenden Session` : ''}. Sie werden nie als Training gezählt und bleiben unverändert erhalten.`),
    h('button', { class: 'btn block', onclick: () => shareFile(`azm-abgesondert-${dayKey()}.json`, S.quarantineExport(state), 'application/json') }, 'Abgesonderte Daten als Datei sichern'));
}

async function serverBackups() {
  const { data, error } = await C.client.from('user_data_backups').select('week, data, created_at').order('week', { ascending: false });
  if (error) return openSheet('Sicherungen', h('p', { class: 'small' }, /user_data_backups|relation|schema/i.test(error.message) ? 'Die automatischen Sicherungen sind gerade nicht verfügbar.' : 'Die Sicherungen konnten nicht geladen werden. Bist du online?'));
  openSheet('Automatische Sicherungen', (close) => h('div', { class: 'stack' },
    h('p', { class: 'small muted' }, 'Jeden Sonntag sichert der Server deine Daten. Die letzten 5 Wochen bleiben erhalten. Beim Wiederherstellen bleiben Trainings, die seitdem dazugekommen sind, erhalten.'),
    (data || []).length ? data.map((b) => h('button', { class: 'list-row', onclick: () => {
      close();
      confirmSheet('Sicherung wiederherstellen?', `Stand ${fmtDate(b.created_at, { day: '2-digit', month: '2-digit', year: 'numeric' })}: ${(b.data.sessions || []).length} Trainings. Plan, Supplemente und Einstellungen werden auf diesen Stand gesetzt.`, 'Wiederherstellen', () => {
        // P0.2 (P2-12): neuere Sicherheitsangaben bleiben erhalten (keine Rücksetzung auf den Stand der Sicherung).
        const r = S.replaceStateFromBackup(S.merge({ ...b.data, updatedAt: Date.now() }, state));
        if (!r.ok) return toast('Sicherung nicht übernommen: aktuelle Sicherheitsangaben sind nicht sicher lesbar.');
        toast('Sicherung wiederhergestellt'); go('#/');
      });
    } }, h('span', { class: 'grow' }, `Woche vom ${fmtDate(b.week + 'T12:00', { day: '2-digit', month: '2-digit', year: 'numeric' })}`), h('span', { class: 'small muted' }, `${(b.data.sessions || []).length} Trainings ›`)))
      : h('p', { class: 'small' }, 'Noch keine Sicherung vorhanden.')));
}

function remindersCard() {
  const st = state.settings;
  const r = st.reminders || (st.reminders = { on: false, suppMorning: true, suppEvening: true, training: true });
  st.remindTraining = st.remindTraining || '17:00';
  st.remindWater = st.remindWater || '15:00';
  st.remindFood = st.remindFood || '20:00';
  st.remindWeek = st.remindWeek || '19:00';
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (st.tz !== tz) { st.tz = tz; save({ silent: true }); }
  const toggle = (key, label, timeKey) => h('div', { class: 'list-row' },
    h('button', { class: 'plain grow left', disabled: !r.on, onclick: () => { r[key] = r[key] === false; save(); render(); } },
      h('span', { class: `cb ${r[key] !== false ? 'on' : ''}` }), ' ', label),
    timeKey ? h('button', { class: 'btn small', disabled: !r.on, onclick: () => askTime(label, timeKey) }, st[timeKey]) : null);
  return h('div', { class: 'card stack' },
    h('div', { class: 'row between' }, h('h2', {}, '🔔 Erinnerungen'),
      h('button', { class: `btn small ${r.on ? 'primary' : ''}`, onclick: guarded(async () => {
        if (!r.on) {
          if (!C.user) return toast('Dafür musst du angemeldet sein.');
          if (!B.pushIsOn() || Notification.permission !== 'granted') await B.enablePush();
          if (!('Notification' in window) || Notification.permission !== 'granted') return;
        }
        r.on = !r.on; save(); render(); toast(r.on ? 'Erinnerungen an 🔔' : 'Erinnerungen aus');
      }) }, r.on ? 'An' : 'Aus')),
    // Beta 15.12.: eingeklappt, Einzelheiten über „Mehr anzeigen“.
    remindMore ? [toggle('suppMorning', 'Supplemente morgens', 'remindMorning'),
      toggle('suppEvening', 'Supplemente abends', 'remindEvening'),
      toggle('training', 'Trainingstag', 'remindTraining'),
      toggle('water', 'Wasser (wenn unter der Hälfte)', 'remindWater'),
      toggle('food', 'Essen eintragen (wenn wenig erfasst)', 'remindFood'),
      toggle('week', 'Wochenrückblick (sonntags)', 'remindWeek')] : null,
    h('button', { class: 'btn small ghost', 'data-action': 'remind-more', onclick: () => { remindMore = !remindMore; render(); } }, remindMore ? 'Weniger anzeigen' : 'Mehr anzeigen'),
    !remindMore ? null : h('p', { class: 'small muted' }, r.on
      ? 'Du bekommst nur eine Erinnerung, wenn noch etwas offen ist, also nicht abgehakt bzw. nicht trainiert. Die Zeit kann bis zu 15 Minuten abweichen.'
      : 'Schalte sie ein, dann erinnert dich die App per Mitteilung, auch auf der Apple Watch. Auf dem iPhone muss die App auf dem Home-Bildschirm sein.'));
}

let remindMore = false;
function askTime(title, key) {
  openSheet(title, (close) => {
    const input = h('input', { class: 'text-input', type: 'time', value: state.settings[key] });
    return h('div', { class: 'stack' }, input, h('button', { class: 'btn primary block', onclick: () => { state.settings[key] = input.value || state.settings[key]; save(); close(); render(); } }, 'Speichern'));
  });
}

async function shareFile(name, text, type) {
  const file = new File([text], name, { type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = h('a', { href: URL.createObjectURL(file), download: name });
  document.body.append(a); a.click(); a.remove();
}

const exportBackup = () => shareFile(`jabbynator-backup-${dayKey()}.json`, JSON.stringify(state), 'application/json');

function importBackup() {
  const input = h('input', { type: 'file', accept: '.json,application/json' });
  input.addEventListener('change', async () => {
    try {
      const data = JSON.parse(await input.files[0].text());
      if (!data.exercises || !data.days) throw new Error('kein Backup');
      confirmSheet('Backup wiederherstellen?', `Das ersetzt die Daten auf diesem Gerät (${data.sessions?.length || 0} Trainings im Backup).`, 'Wiederherstellen', () => {
        // P0.2 (P2-12): neuere Sicherheitsangaben dieses Geräts bleiben erhalten.
        const r = S.replaceStateFromBackup(data);
        if (!r.ok) return toast('Backup nicht übernommen: aktuelle Sicherheitsangaben sind nicht sicher lesbar.');
        toast('Backup wiederhergestellt'); go('#/');
      });
    } catch (e) { toast('Datei ist kein AZM-Backup'); }
  });
  input.click();
}

// ---------------- Plan bearbeiten ----------------
function renderPlan(dayId) {
  if (dayId) return renderDayEditor(dayId);
  const w = S.customWeek();
  const days = state.days;
  const todayIdx = S.weekdayIndex();
  const page = h('div', { class: 'page' },
    h('div', { class: 'top' }, h('a', { class: 'btn ghost', href: '#/settings' }, '‹ Profil')),
    h('h1', {}, 'Trainingsplan'),
    h('p', { class: 'small muted' }, 'Tippe auf einen Wochentag, um ihm eine Einheit zuzuweisen oder ihn dauerhaft mit einem anderen Tag zu tauschen.'),
    S.planSource() === 'engine' ? h('p', { class: 'note small', 'data-code': 'CUSTOM_PLAN_INACTIVE' }, 'Dein Intelligenter Plan ist aktiv und gilt überall. Dieser eigene Plan bleibt gespeichert, wird aber gerade nicht verwendet.') : null,
    AZM_ENGINE_UI ? (state.planBackup ? h('button', { class: 'btn ghost block', onclick: () => AI.restoreBackup() }, '↩ Vorherigen Plan wiederherstellen') : null)
      : h('div', { class: 'card stack ai-card' },
        h('div', {}, h('strong', {}, '✨ Plan mit KI erstellen'), h('div', { class: 'small muted' }, 'Ein paar kurze Fragen, dann baut die KI dir einen passenden Wochenplan. Du kannst ihn danach frei bearbeiten.')),
        h('button', { class: 'btn primary block', onclick: () => AI.runPlanWizard() }, 'Fragen starten'),
        state.planBackup ? h('button', { class: 'btn ghost block', onclick: () => AI.restoreBackup() }, '↩ Vorherigen Plan wiederherstellen') : null));
  const weekCard = h('div', { class: 'card stack' }, h('h2', {}, 'Woche'));
  S.WEEKDAYS.forEach((wd, i) => {
    const d = S.dayById(w[i]);
    weekCard.append(h('button', { class: `list-row weekday ${i === todayIdx ? 'today' : ''}`, onclick: () => assignWeekday(i) },
      h('span', { class: 'wd' }, wd.slice(0, 2)),
      h('span', { class: 'grow left' }, h('div', { class: d ? '' : 'muted' }, d ? d.name : 'Ruhetag'),
        h('div', { class: 'muted small' }, `${wd}${i === todayIdx ? ' · heute' : ''}${d ? ` · ${d.items.length} Übungen` : ''}`)),
      h('span', { class: 'muted' }, 'ändern ›')));
  });
  const unitCard = h('div', { class: 'card stack' }, h('h2', {}, 'Einheiten'),
    h('p', { class: 'small muted' }, 'Tippe auf eine Einheit, um ihre Übungen zu bearbeiten.'));
  days.forEach((d) => {
    const on = S.WEEKDAYS.filter((_, i) => w[i] === d.id).map((x) => x.slice(0, 2));
    unitCard.append(h('div', { class: 'list-row' },
      h('a', { class: 'grow', href: `#/plan/${d.id}` }, h('div', {}, d.name),
        h('div', { class: 'muted small' }, `${d.items.length} Übungen · ${on.length ? on.join(', ') : 'keinem Tag zugewiesen'}`)),
      h('button', { class: 'btn icon', 'aria-label': 'Optionen', onclick: () => editDay(d) }, '⋯')));
  });
  unitCard.append(h('button', { class: 'btn block', onclick: () => askText('Neue Einheit', '', (n) => { if (!n) return; const d = { id: S.uid(), name: n, rest: false, items: [] }; days.push(d); save(); go(`#/plan/${d.id}`); }, { placeholder: 'z. B. Brust & Bizeps' }) }, '+ Neue Einheit'));
  page.append(weekCard, unitCard,
    h('button', { class: 'btn ghost block', onclick: () => confirmSheet('Vorlage laden?', 'Ersetzt deinen Plan durch den 5er-Split. Dein Trainingsverlauf bleibt erhalten.', 'Vorlage laden', () => { S.applyTemplate({ plan: true, supps: false }); render(); }) }, '„5er-Split (Vorlage)“ laden'));
  return page;
}

function assignWeekday(i) {
  const w = S.customWeek();
  openSheet(S.WEEKDAYS[i], (close) => h('div', { class: 'stack' },
    state.days.map((d) => h('button', { class: `btn block left choice ${w[i] === d.id ? 'sel' : ''}`, onclick: () => { w[i] = d.id; save(); close(); render(); } }, d.name)),
    h('button', { class: `btn block left choice ${w[i] == null ? 'sel' : ''}`, onclick: () => { w[i] = null; save(); close(); render(); } }, '😴 Ruhetag'),
    h('div', { class: 'small muted', style: 'margin-top:6px' }, 'Oder dauerhaft mit einem anderen Tag tauschen:'),
    h('div', { class: 'wd-pick' }, S.WEEKDAYS.map((wd, j) => h('button', { class: 'btn', disabled: j === i, onclick: () => {
      const t = w[i]; w[i] = w[j]; w[j] = t; save(); close(); render();
      toast(`${wd.slice(0, 2)} und ${S.WEEKDAYS[i].slice(0, 2)} getauscht`);
    } }, wd.slice(0, 2)))),
    h('button', { class: 'btn ghost block', onclick: () => { close(); askText('Neue Einheit', '', (n) => { if (!n) return; const d = { id: S.uid(), name: n, rest: false, items: [] }; state.days.push(d); w[i] = d.id; save(); go(`#/plan/${d.id}`); }); } }, '+ Neue Einheit für diesen Tag')));
}

function editDay(d) {
  openSheet(d.name, (close) => h('div', { class: 'stack' },
    h('button', { class: 'btn block left', onclick: () => { close(); askText('Name', d.name, (n) => { if (n) { d.name = n; save(); render(); } }); } }, 'Umbenennen'),
    h('button', { class: 'btn block left', onclick: () => { close(); go(`#/plan/${d.id}`); } }, 'Übungen bearbeiten'),
    h('button', { class: 'btn danger block left', onclick: () => { close(); confirmSheet('Einheit löschen?', `„${d.name}“ wird aus dem Plan entfernt, die Wochentage werden zu Ruhetagen. Dein Verlauf bleibt erhalten.`, 'Löschen', () => {
      state.days = state.days.filter((x) => x !== d);
      const w = S.customWeek();
      for (let k = 0; k < 7; k++) if (w[k] === d.id) w[k] = null;
      save(); render();
    }, true); } }, 'Löschen')));
}

function renderDayEditor(dayId) {
  const d = state.days.find((x) => x.id === dayId);
  if (!d) return h('div', { class: 'page' }, h('p', {}, 'Tag nicht gefunden.'));
  const move = (i, k) => { d.items.splice(i + k, 0, d.items.splice(i, 1)[0]); save(); render(); };
  const page = h('div', { class: 'page' },
    h('div', { class: 'top' }, h('a', { class: 'btn ghost', href: '#/plan' }, '‹ Plan')),
    h('h1', { onclick: () => askText('Name', d.name, (n) => { if (n) { d.name = n; save(); render(); } }) }, d.name, ' ✎'));
  const card = h('div', { class: 'card stack' });
  if (!d.items.length) card.append(h('p', { class: 'muted' }, 'Noch keine Übungen.'));
  d.items.forEach((it, i) => {
    const e = ex(it.exId);
    card.append(h('div', { class: 'list-row' },
      h('button', { class: 'grow left plain', onclick: () => editItem(d, it) },
        h('div', {}, e.name, it.optional ? h('span', { class: 'pill' }, 'optional') : null),
        h('div', { class: 'muted small' }, e.type === 'cardio' ? it.targets.join(' ') : `${it.targets.length} Sätze · ${it.targets.join(' / ')}`)),
      D.demoButton(e, render),
      h('button', { class: 'btn icon', disabled: i === 0, onclick: () => move(i, -1) }, '↑'),
      h('button', { class: 'btn icon', disabled: i === d.items.length - 1, onclick: () => move(i, 1) }, '↓')));
  });
  page.append(card, h('button', { class: 'btn primary block', onclick: () => pickExercise((e) => {
    d.items.push({ exId: e.id, optional: false, targets: e.type === 'reps' ? ['15-20', '15-20', '15-20', '15-20'] : e.type === 'cardio' ? ['20-30 Min'] : [12, 10, 8, 6] });
    save(); render();
  }) }, '+ Übung hinzufügen'));
  return page;
}

function editItem(d, it) {
  const e = ex(it.exId);
  openSheet(e.name, (close) => {
    const targets = h('input', { class: 'text-input', type: 'text', value: it.targets.join(' / ') });
    const name = h('input', { class: 'text-input', type: 'text', value: e.name });
    const type = h('select', { class: 'text-input' }, Object.entries(TYPES).map(([k, v]) => h('option', { value: k, selected: e.type === k }, v)));
    const step = h('input', { class: 'text-input', type: 'text', inputmode: 'decimal', value: fmtKg(e.step) });
    const rest = h('input', { class: 'text-input', type: 'text', inputmode: 'numeric', value: e.rest });
    const opt = h('input', { type: 'checkbox', checked: it.optional });
    const field = (l, el, hint) => h('label', { class: 'field' }, h('span', { class: 'small muted' }, l), el, hint && h('span', { class: 'small muted' }, hint));
    return h('div', { class: 'stack' },
      field('Ziel-Wiederholungen pro Satz', targets, 'Mit / trennen, z. B. 12 / 10 / 8 / 6 oder 15-20 / 15-20'),
      h('label', { class: 'row gap' }, opt, 'Optionale Übung'),
      h('div', { class: 'group-label' }, 'Gilt für diese Übung an allen Tagen'),
      field('Name', name), field('Art', type), field('Gewichtsschritt (kg)', step), field('Pause (Sekunden)', rest),
      h('button', { class: 'btn primary block', onclick: () => {
        const t = targets.value.split('/').map((x) => x.trim()).filter(Boolean).map((x) => (/^\d+$/.test(x) ? Number(x) : x));
        if (t.length) it.targets = t;
        it.optional = opt.checked;
        e.name = name.value.trim() || e.name;
        e.type = type.value;
        e.step = parseFloat(step.value.replace(',', '.')) || e.step;
        e.rest = parseInt(rest.value, 10) || e.rest;
        save(); close(); render();
      } }, 'Speichern'),
      h('button', { class: 'btn danger block', onclick: () => { d.items = d.items.filter((x) => x !== it); save(); close(); render(); } }, 'Von diesem Tag entfernen'));
  });
}

// ---------------- Supplemente bearbeiten ----------------
function renderSuppEditor() {
  const page = h('div', { class: 'page' },
    h('div', { class: 'top' }, h('a', { class: 'btn ghost', href: '#/settings' }, '‹ Profil')),
    h('h1', {}, 'Supplemente'),
    h('p', { class: 'small muted' }, 'Die App zeigt deine Einträge nur an und gibt keine Dosierempfehlungen. Lass Mengen im Zweifel ärztlich prüfen.'));
  const card = h('div', { class: 'card stack' });
  Object.keys(TIMES).forEach((t) => {
    const list = state.supps.filter((s) => s.time === t);
    if (!list.length) return;
    card.append(h('div', { class: 'group-label' }, TIMES[t]));
    list.forEach((s) => card.append(h('button', { class: 'list-row', onclick: () => editSupp(s) },
      h('span', { class: 'grow left' }, h('div', {}, s.name), h('div', { class: 'muted small' }, `${s.amount} · ${DAYSOPT[s.days]}`)), '›')));
  });
  if (!state.supps.length) card.append(h('p', { class: 'muted' }, 'Noch keine Supplemente.'));
  page.append(card,
    h('button', { class: 'btn primary block', onclick: () => editSupp(null) }, '+ Supplement'),
    h('button', { class: 'btn ghost block', onclick: () => confirmSheet('Vorlage laden?', 'Ersetzt deine Supplement-Liste durch die Supplement-Vorlage.', 'Vorlage laden', () => { S.applyTemplate({ plan: false, supps: true }); render(); }) }, 'Vorlage laden'));
  return page;
}

function editSupp(s) {
  const isNew = !s;
  s = s || { id: S.uid(), name: '', amount: '', time: 'morning', days: 'daily', start: dayKey() };
  openSheet(isNew ? 'Neues Supplement' : s.name, (close) => {
    const name = h('input', { class: 'text-input', type: 'text', value: s.name, placeholder: 'z. B. Omega-3' });
    const amount = h('input', { class: 'text-input', type: 'text', value: s.amount, placeholder: 'z. B. 2 Kapseln' });
    const time = h('select', { class: 'text-input' }, Object.entries(TIMES).map(([k, v]) => h('option', { value: k, selected: s.time === k }, v)));
    const days = h('select', { class: 'text-input' }, Object.entries(DAYSOPT).map(([k, v]) => h('option', { value: k, selected: s.days === k }, v)));
    const field = (l, el) => h('label', { class: 'field' }, h('span', { class: 'small muted' }, l), el);
    const summary = F.nutrientSummary(s);
    const est = F.suppMacroValues(s);
    const mIn = Object.fromEntries(F.MACROS.map(([k]) => [k, h('input', { class: 'text-input', type: 'text', inputmode: 'decimal', placeholder: '0', value: s.macros && s.macros[k] ? String(s.macros[k]).replace('.', ',') : (est && est.est ? String(est[k]) : '') })]));
    const readMacros = () => {
      const m = Object.fromEntries(F.MACROS.map(([k]) => [k, parseFloat(String(mIn[k].value).replace(',', '.')) || 0]));
      if (Object.values(m).some((v) => v > 0)) s.macros = m; else if (s.macros || (est && est.est)) s.macros = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
    };
    return h('div', { class: 'stack' }, field('Name', name), field('Menge', amount), field('Zeitpunkt', time), field('Tage', days),
      h('div', { class: 'card inner stack' },
        h('div', { class: 'small muted' }, 'Kalorien & Makros pro Einnahme (zählen beim Essen mit, sobald abgehakt)'),
        h('div', { class: 'macro-grid' }, F.MACROS.map(([k, label, unit]) => field(`${label} (${unit})`, mIn[k]))),
        est && est.est && !s.macros ? h('div', { class: 'small muted' }, 'Geschätzt für einen Shake mit ca. 30 g Pulver in Wasser. Am besten Etikett fotografieren.') : null),
      h('div', { class: 'card inner stack' },
        h('div', { class: 'small muted' }, 'Vitamine & Mineralstoffe pro Einnahme'),
        h('div', { class: 'small' }, summary || 'Noch keine Werte. Fotografiere die Nährwert-Tabelle auf der Packung.'),
        h('button', { class: 'btn block', onclick: () => {
          if (!name.value.trim()) return toast('Bitte zuerst einen Namen eingeben');
          Object.assign(s, { name: name.value.trim(), amount: amount.value.trim(), time: time.value, days: days.value });
          readMacros();
          if (isNew && !state.supps.includes(s)) state.supps.push(s);
          save(); F.scanLabel(s, () => editSupp(s));
        } }, summary ? '📷 Etikett neu fotografieren' : '📷 Etikett fotografieren'),
        h('button', { class: 'btn block', onclick: () => {
          if (!name.value.trim()) return toast('Bitte zuerst einen Namen eingeben');
          Object.assign(s, { name: name.value.trim(), amount: amount.value.trim(), time: time.value, days: days.value });
          readMacros();
          if (isNew && !state.supps.includes(s)) state.supps.push(s);
          save(); F.editNutrients(s, () => editSupp(s));
        } }, '✎ Von Hand eintragen'),
        (s.nutrients && Object.keys(s.nutrients).length) || s.macros ? h('button', { class: 'btn ghost block', onclick: () => { delete s.nutrients; delete s.macros; save(); close(); editSupp(s); } }, 'Werte entfernen') : null),
      h('button', { class: 'btn primary block', onclick: () => {
        if (!name.value.trim()) return toast('Bitte einen Namen eingeben');
        const changedAlt = s.days !== 'alt' && days.value === 'alt';
        Object.assign(s, { name: name.value.trim(), amount: amount.value.trim(), time: time.value, days: days.value });
        if (changedAlt) s.start = dayKey();
        readMacros();
        // Release 2.0: Nach „Etikett fotografieren“/„Von Hand eintragen“ steht ein neues Supplement schon in der Liste
        // (z. B. Kamera abgebrochen, dann „Speichern“) – nicht ein zweites Mal anlegen.
        if (!state.supps.includes(s)) state.supps.push(s);
        save(); close(); render();
      } }, 'Speichern'),
      !isNew && h('button', { class: 'btn danger block', onclick: () => confirmSheet('Supplement löschen?', `„${s.name}“ wird aus deiner Liste entfernt.`, 'Löschen', () => { state.supps = state.supps.filter((x) => x !== s); save(); render(); }, true) }, 'Löschen'));
  });
}

// ---------------- Start ----------------
// iOS: Nach Tastatur/Drehen bleibt die Seite manchmal verschoben → zurücksetzen.
const resetShift = () => { if (window.scrollY || document.documentElement.scrollTop) window.scrollTo(0, 0); };
document.addEventListener('focusout', () => setTimeout(resetShift, 50));
window.addEventListener('scroll', resetShift, { passive: true });
if (window.visualViewport) window.visualViewport.addEventListener('resize', () => setTimeout(resetShift, 50));
window.addEventListener('orientationchange', () => setTimeout(resetShift, 300));
// Tastatur: Eingabefeld immer sichtbar halten (Sheets über die Tastatur schieben, Seite passend scrollen)
function kbAdjust() {
  const vv = window.visualViewport;
  if (!vv) return;
  const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
  const open = kb > 80;
  document.documentElement.style.setProperty('--kb', `${open ? kb : 0}px`);
  document.body.classList.toggle('kb-open', open);
  const el = document.activeElement;
  if (!open || !el || !/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
  const card = el.closest('.sheet-card');
  const box = card || document.getElementById('scroller');
  const r = el.getBoundingClientRect();
  const top = card ? card.getBoundingClientRect().top + 50 : 70;
  const bottom = (card ? card.getBoundingClientRect().bottom : vv.height) - 20;
  if (r.bottom > bottom) box.scrollTop += r.bottom - bottom + 20;
  else if (r.top < top) box.scrollTop -= top - r.top + 10;
}
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', () => { kbAdjust(); setTimeout(kbAdjust, 120); });
  window.visualViewport.addEventListener('scroll', () => setTimeout(kbAdjust, 60));
}
document.addEventListener('focusin', () => { setTimeout(kbAdjust, 80); setTimeout(kbAdjust, 400); });
document.addEventListener('focusout', () => setTimeout(kbAdjust, 120));
if ('serviceWorker' in navigator) {
  // Neue Version automatisch laden: sobald ein neuer Service Worker übernimmt, Seite neu laden (nicht mitten im Satz-Eintragen).
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && document.getElementById('sheet').hidden) location.reload();
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
    .then((reg) => {
      reg.update().catch(() => {}); // N2 (F1): offline kein unbehandelter Fehler
M.setRerender(render);
I.setRerender(render);
    })
    .catch(() => {});
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
F.setRerender(() => render());
AI.setRerender(render);
M.setRerender(render);
CO.setRerender(render);
BX.setRerender(() => { if (document.getElementById('sheet').hidden) render(); });
F.setActivityCard(BX.foodCard);
B.setRerender(() => { if (document.getElementById('sheet').hidden && (location.hash === '' || location.hash === '#/' || location.hash.startsWith('#/buddy') || location.hash.startsWith('#/settings'))) render(); });
P.setRerender(() => { if (location.hash.startsWith('#/progress') && document.getElementById('sheet').hidden) render(); });
C.setOnChange((what) => {
  if (what === 'recovery') return askNewPassword();
  if (what === 'auth') { B.reset(); B.handleLink(); }
  const sheetOpen = !document.getElementById('sheet').hidden;
  if (what === 'sync' || what === 'profile') { if (location.hash.startsWith('#/settings') && !sheetOpen) render(); return; }
  if (!sheetOpen) render();
});
// P0.1c.3a: Neue Safety-Lage (Store geladen, Akutmeldung, anderer Tab, Speicherfehler) → laufende Ansicht aktualisieren.
// Ab einer akuten Meldung: Timer/Countdown stoppen und offene Dialoge (Start, Supersatz, Satz) schließen – Ausnahme
// ist eine bereits offene Sicherheitsanzeige. Ohne Integration wird dieser Rückruf nie aufgerufen.
SG.onSafetyChange(() => {
  if (SG.currentNotice(state)) {
    if (timer) stopTimer();
    const sh = document.getElementById('sheet');
    if (sh && !sh.hidden && !sh.querySelector('[data-code="SAFETY_BLOCKED"],[data-code="SAFETY_CHECK"],[data-code="SAFETY_STATIC_INFO"],[data-code="SAFETY_PROFILE"],[data-code="SAFETY_PROFILE_SHOW"]')) closeSheet();
  }
  if (document.getElementById('sheet').hidden) render();
});
SCU.setRerender(() => render());
SCU.setStateGetter(() => state);
SPU.setRerender(() => render());
C.init().catch((e) => console.error(e)).finally(() => {
  // P0.1c.3a: ohne Anmeldung ist der Kontext jetzt bestimmt (Gast); angemeldet hat useAccount ihn bereits gesetzt.
  if (!C.user) SG.setSafetyContext({ kind: 'guest' });
  if (location.search.includes('invite=')) window.history.replaceState(null, '', location.pathname + location.hash);
  render();
  B.handleLink();
});
// Laufzeit im Training-Kopf aktualisieren
setInterval(() => { if (state.active && location.hash === '#/training' && document.getElementById('sheet').hidden) render(); }, 60000);

// P1: Testzugang (nur lesend genutzt in tests/ui/exercise-db.ui.mjs).
export const _test = { pickExercise };

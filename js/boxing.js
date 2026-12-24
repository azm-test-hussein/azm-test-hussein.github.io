// AZM Boxtraining – Oberfläche: Ausrüstung beim ersten Mal einzeln abfragen (danach nur im Profil), Programm wählen, Runden-Uhr
// mit lauter Glocke und Ansage, Auswertung. Logik in boxing-core.js. Läuft als normale Aufzeichnung (state.active) mit s.box;
// beim Beenden wird daraus ein Cardio-Eintrag „Boxen“ mit den tatsächlich gemachten Runden.
import * as S from './store.js';
import { state, save, ex, dayKey } from './store.js';
import * as BC from './boxing-core.js';
import { artSvg } from './boxing-art.js';
import * as I from './insights.js';
import * as F from './nutrition.js';
import * as SG from './safety-gate.js';
import { feedbackCategory, EXCLUSION_KEYS } from './aiplan.js';
import { h, openSheet, toast, tick, boxingBell, clapper, audioMode, say, unlockAudio, keepAwake, fmtWeekday } from './ui.js';

let rerender = () => {};
export const setRerender = (fn) => { rerender = fn; };
export const NAME = 'Boxen';
const mmss = (ms) => { const t = Math.ceil(ms / 1000); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
const secText = (s) => (s % 60 ? `${s} s` : `${s / 60} Min`);
const config = () => BC.normalizeConfig(state.settings.box);
function setConfig(patch) { state.settings.box = { ...config(), ...patch }; save(); }

export const isBoxEx = (exId) => { const e = ex(exId); return !!e && e.box === true; };
const mainOf = (exId) => I.musclesOf(ex(exId)).main;
const excluded = (name) => Object.values(state.exercises).some((e) => e.name.toLowerCase() === name.toLowerCase() && e.feedback && e.feedback.v === 'down' && EXCLUSION_KEYS.includes(feedbackCategory(e.feedback)));

// ---------- Belastung (Erholung) ----------
export const boxLoad = (now = Date.now()) => (SG.currentNotice(state) ? null : BC.recentBoxLoad(state.sessions, isBoxEx, now));
/** Gehört die Übung zu den vom Boxen belasteten Muskeln, solange die Belastung noch frisch ist? */
export const holds = (exo) => !!exo && I.musclesOf(exo).main.some((g) => BC.BOX_GROUPS.includes(g)) && !!boxLoad();
export function loadHint(exo) {
  if (!holds(exo)) return null;
  const l = boxLoad();
  const when = dayKey(l.at) === dayKey() ? 'Heute' : dayKey(l.at) === dayKey(Date.now() - 864e5) ? 'Gestern' : `Am ${fmtWeekday(l.at)}`;
  return h('div', { class: 'up-hint', 'data-code': 'BOX_LOAD' }, `🥊 ${when} geboxt${l.rounds ? ` (${l.rounds} Runden)` : ''}: Schultern und Arme sind noch belastet. Heute lieber beim Gewicht bleiben.`);
}

// ---------- HIIT nur mit unauffälligem Sicherheitsprofil ----------
function hiitBlock(level) {
  if (level === 'new') return 'HIIT ist erst ab „Etwas Erfahrung“ wählbar.';
  const p = SG.profileState();
  const val = (k) => SG.profileValueOf(p.profile, k);
  if (p.state !== 'present' || SG.PROFILE_KEYS.some((k) => val(k) === undefined)) return 'Für HIIT bitte zuerst die Sicherheitsangaben im Profil ausfüllen.';
  if (val('ageBand') !== 'adult_18_64' || SG.PROFILE_KEYS.some((k) => k !== 'ageBand' && val(k) !== 'no')) return 'Nach deinen Sicherheitsangaben bietet AZM kein HIIT an. Kläre das bitte ärztlich ab.';
  return null;
}
/** Kalorien nicht zeigen, wenn Essstörung/„Ausgleichen“ angegeben oder offen ist. */
function kcalOk() {
  if (SG.currentNotice(state)) return false;
  const p = SG.profileState();
  const v = p.profile ? SG.profileValueOf(p.profile, 'answers.eatingDisorderOrCompensatoryExerciseConcern') : undefined;
  return v === undefined || v === 'no';
}
const weightKg = () => { const b = F.latestBodyweight(); const p = F.N().profile; return b ? b.kg : p && Number.isFinite(p.weight) ? p.weight : null; };

// ---------- Start ----------
/** @param {{ blocked: () => void, go: (hash: string) => void }} o @param {(started: boolean) => void} [then] */
export function open(o, then = () => {}) {
  if (state.active) { o.go('#/training'); return; }
  if (SG.currentNotice(state)) { o.blocked(); return; }
  if (excluded(NAME)) { toast('Du hast Boxen ausgeschlossen (Schmerzen oder nicht erlaubt).'); return; }
  unlockAudio();
  const setup = () => setupSheet(o, then);
  if (config().asked) setup(); else questions(setup);
}

function questions(then) {
  /** @type {string[]} */
  const gear = [];
  let level = 'new';
  let i = 0;
  openSheet('Dein Boxtraining', (close) => {
    const wrap = h('div', { class: 'stack', 'data-dialog': 'box-questions' });
    // Nach Handschuhen nur fragen, wenn es etwas zu schlagen gibt.
    const steps = () => [...BC.GEAR.filter(([k]) => k !== 'gloves' || gear.includes('bag') || gear.includes('partner')).map(([k, , q]) => ({ k, q, opts: [[true, 'Ja'], [false, 'Nein']] })),
      { k: 'level', q: 'Wie viel Boxerfahrung hast du?', opts: BC.LEVELS }];
    const draw = () => {
      const list = steps();
      if (i >= list.length) { setConfig({ gear: BC.GEAR.map((x) => x[0]).filter((k) => gear.includes(k)), level, asked: true, program: undefined }); close(); then(); return; }
      const st = list[i];
      const pick = (v) => {
        if (st.k === 'level') level = v || 'new';
        else { const at = gear.indexOf(st.k); if (at >= 0) gear.splice(at, 1); if (v === true) gear.push(st.k); }
        i++; draw();
      };
      wrap.replaceChildren(h('div', { class: 'small muted', 'data-step': String(i + 1) }, `Frage ${i + 1} von ${list.length}`),
        h('h3', {}, st.q),
        h('div', { class: 'stack', 'data-field': st.k }, st.opts.map(([v, l]) => h('button', { class: 'btn block', 'data-value': String(v), onclick: () => pick(v) }, l))),
        h('div', { class: 'row between' }, i > 0 ? h('button', { class: 'btn small', onclick: () => { i--; draw(); } }, 'Zurück') : h('span'),
          h('button', { class: 'btn small', 'data-action': 'box-skip', onclick: () => pick(null) }, 'Überspringen')));
    };
    draw();
    return wrap;
  });
}

const chips = (attr, list, cur, pick) => h('div', { class: 'chips', [attr]: '' }, list.map(([v, l]) => h('button', { class: `chip ${cur === v ? 'sel' : ''}`, 'data-value': String(v), 'aria-pressed': String(cur === v), onclick: () => pick(v) }, l)));
const toggleRow = (label, sub, on, fn, code) => h('button', { class: 'list-row', 'data-toggle': code, 'aria-pressed': String(on), onclick: fn },
  h('span', { class: 'grow left' }, h('div', {}, label), sub ? h('div', { class: 'small muted' }, sub) : null), h('span', { class: `cb ${on ? 'on' : ''}` }));
const kindsText = (kinds) => Object.entries(kinds).map(([k, n]) => `${n}× ${BC.SOURCES[k]}`).join(', ');

/** Eigenes Piktogramm zu einer Erklärung (js/boxing-art.js, statischer SVG-Text) oder null. @param {string} k @param {string} [cls] */
function techArt(k, cls = '') {
  const svg = artSvg(k);
  if (!svg) return null;
  const x = h('span', { class: `box-art ${cls}`.trim(), 'data-art': k, 'aria-hidden': 'true' });
  x.innerHTML = svg;
  return x;
}

/** Schläge erklärt: aufklappbare Liste. @param {(() => void)|null} back */
function techView(back) {
  const plain = (t) => h('details', { class: 'box-tech', 'data-tech': t.k },
    h('summary', {}, techArt(t.k, 'sm'), h('span', { class: 'box-tech-t' }, h('span', { class: 'strong' }, t.name), h('span', { class: 'small muted' }, t.short))),
    h('div', { class: 'box-tech-body' }, techArt(t.k, 'lg'), h('ol', {}, t.steps.map((x) => h('li', {}, x)))),
    h('p', { class: 'small' }, h('span', { class: 'strong' }, 'Häufiger Fehler: '), t.miss));
  return h('div', { class: 'stack', 'data-code': 'BOX_TECH' },
    h('p', { class: 'small muted' }, '„Vorne“ und „hinten“ gelten für Rechts- und Linkshänder. Übe jeden Schlag erst langsam im Stand, dann mit Schritten.'),
    h('div', {}, BC.TECH.map(plain)),
    h('p', { class: 'small muted' }, 'Abgeglichen mit Lehrunterlagen des Weltverbands AIBA, von Boxing Canada und mobilesport.ch. Ein Trainer sieht Fehler, die ein Text nicht zeigen kann.'),
    back ? h('button', { class: 'btn block', 'data-action': 'box-tech-back', onclick: back }, 'Zurück') : null);
}

function setupSheet(o, then) {
  let partnerToday = true, more = false;
  const variant = state.sessions.filter((s) => (s.entries || []).some((e) => isBoxEx(e.exId))).length;
  const easyArms = BC.recentArmSets(state.sessions, mainOf, Date.now()) >= BC.ARM_SETS_LIMIT;
  openSheet('Boxtraining', (close) => {
    const wrap = h('div', { class: 'stack', 'data-dialog': 'box-setup' });
    const draw = () => {
      const c = config();
      const hiitNo = hiitBlock(c.level);
      if (c.program === 'hiit' && hiitNo) c.program = c.level === 'new' ? 'begin' : 'cond';
      const t = BC.timesOf(c);
      const plan = BC.buildPlan({ ...c, partnerToday, easyArms, variant, noRope: excluded('Seilspringen') });
      const set = (p) => { setConfig(p); draw(); };
      wrap.replaceChildren(...[
        chips('data-box-program', BC.PROGRAMS.map(([k, l]) => [k, l]), c.program, (k) => {
          if (k === 'hiit' && hiitNo) return toast(hiitNo);
          set(k === 'free' ? { program: k, ...t } : { program: k });
        }),
        h('p', { class: 'strong', 'data-code': 'BOX_PLAN' }, `${t.rounds} Runden à ${secText(t.roundSec)}, ${secText(t.restSec)} Pause · ca. ${Math.round(BC.planSec(plan) / 60)} Min mit Aufwärmen und Dehnen`),
        c.program === 'free' ? h('div', { class: 'stack' },
          h('div', { class: 'small muted' }, 'Runden'), chips('data-box-rounds', BC.ROUNDS.map((n) => [n, String(n)]), c.rounds, (rounds) => set({ rounds })),
          h('div', { class: 'small muted' }, 'Rundenlänge'), chips('data-box-round', BC.ROUND_SECS.map((n) => [n, secText(n)]), c.roundSec, (roundSec) => set({ roundSec })),
          h('div', { class: 'small muted' }, 'Pause'), chips('data-box-rest', BC.REST_SECS.map((n) => [n, `${n} s`]), c.restSec, (restSec) => set({ restSec }))) : null,
        c.program === 'hiit' ? h('p', { class: 'warnbox small' }, 'HIIT ist sehr anstrengend. Nur gesund und ausgeruht, und immer sauber schlagen.') : null,
        h('p', { class: 'small muted', 'data-code': 'BOX_KINDS' }, kindsText(BC.countSources(plan.phases))),
        easyArms ? h('p', { class: 'small', 'data-code': 'BOX_EASY' }, 'Schultern oder Arme hast du gerade erst trainiert. Deshalb gibt es heute mehr Beinarbeit und weniger Schläge.') : null,
        plan.noGloves ? h('p', { class: 'small', 'data-code': 'BOX_NO_GLOVES' }, 'Ohne Handschuhe lässt AZM Sandsack und Pratzen weg. Hast du welche, trag sie im Profil ein.') : null,
        c.gear.includes('partner') && c.gear.includes('gloves') ? toggleRow('Heute mit Partner', null, partnerToday, () => { partnerToday = !partnerToday; draw(); }, 'partner') : null,
        more ? h('div', { class: 'stack' },
          h('div', { class: 'small', 'data-code': 'BOX_LIST' }, plan.phases.filter((p) => p.k === 'round').map((p) => h('div', {}, `Runde ${p.n}: ${p.title}`))),
          soundRows(c, set)) : null,
        h('button', { class: 'btn block', 'data-action': 'box-tech', onclick: () => wrap.replaceChildren(techView(draw)) }, 'Schläge erklärt'),
        h('button', { class: 'btn small ghost', 'data-action': 'box-more', onclick: () => { more = !more; draw(); } }, more ? 'Weniger anzeigen' : 'Ablauf und Ton anzeigen'),
        h('button', { class: 'btn primary block big', 'data-action': 'box-start', onclick: () => { close(); then(begin(plan, o)); } }, 'Los geht’s'),
        h('p', { class: 'small muted' }, 'Bei Atemnot, Schwindel oder Schmerzen sofort aufhören.')].filter(Boolean));
    };
    draw();
    return wrap;
  });
}
const soundRows = (c, set) => [
  toggleRow('Kombinationen ansagen', 'Die App ruft dir die Schläge zu', c.voice, () => set({ voice: !c.voice }), 'voice'),
  toggleRow('Glocke auch bei Stummschalter', 'Hält dafür Musik aus anderen Apps an', c.loud, () => set({ loud: !c.loud }), 'loud')];

function boxExercise() {
  const e = Object.values(state.exercises).find((x) => x.box === true) || (() => {
    // Gleichnamige eigene Übung anderen Typs nicht umdeuten.
    const same = Object.values(state.exercises).find((x) => x.name.toLowerCase() === NAME.toLowerCase());
    return same && same.type !== 'cardio' ? S.addExercise('Boxtraining (Runden)', 'cardio') : S.addExercise(NAME, 'cardio');
  })();
  e.box = true;
  if (e.demo === undefined) e.demo = ''; // keine Zufallsanimation
  return e;
}

function begin(plan, o) {
  if (state.active) { o.go('#/training'); return false; }
  // Startsperre zuerst: vorher wird keine Übung angelegt.
  if (!S.startGuided({ id: null, name: 'Boxtraining' }, [])) { o.blocked(); return false; }
  const entry = S.neutralEntry(boxExercise().id);
  entry.cardio.device = NAME;
  state.active.entries = [entry];
  state.active.box = { plan, run: BC.newRun(plan), effort: null };
  const c = config();
  audioMode(c.loud ? 'playback' : 'auto');
  if (c.voice) say('');
  BC.startRun(state.active.box.run, Date.now());
  save();
  startTicker();
  o.go('#/training');
  return true;
}

// ---------- Runden-Uhr ----------
/** @type {any} */
let ticker = null;
/** Nach „Weiter“: 3-2-1, dann läuft die Uhr. @type {{ at: number, last: number }|null} */
let resuming = null;
/** @type {any} */
let els = null;
let lastCall = '';
let savedAt = 0;
let gap = false;
const cur = () => { const a = state.active; return a && a.box && a.box.plan && a.box.run ? a : null; };
export const isRunning = () => { const s = cur(); return !!s && !SG.currentNotice(state); };

function startTicker() { if (!ticker) ticker = setInterval(loop, 100); }
function stopTicker() { if (ticker) { clearInterval(ticker); ticker = null; } resuming = null; say(null); }
/** Uhr anhalten; now fehlt, wenn die App weg war (dann zählt der letzte bekannte Stand). */
function halt(now) {
  const s = cur();
  stopTicker();
  if (!s) return;
  BC.pauseRun(s.box.run, now);
  if (!s.pausedAt && !s.box.run.done) S.togglePause(s); else save({ silent: true });
}
export function pause() { const s = cur(); if (s && !s.pausedAt) { halt(Date.now()); tick(true); rerender(); } }
function resume() {
  const s = cur();
  if (!s || resuming || !S.togglePause(s)) { rerender(); return; }
  unlockAudio(); const c = config(); audioMode(c.loud ? 'playback' : 'auto'); if (c.voice) say('');
  gap = false; lastCall = '';
  resuming = { at: Date.now() + 3000, last: 4 };
  startTicker(); rerender();
}
function skip(d) {
  const s = cur(); if (!s || s.box.run.done || s.pausedAt || resuming) return;
  const { run, plan } = s.box; const now = Date.now();
  // Zurück: erst an den Anfang der Phase, kurz nach Beginn zur vorigen.
  const early = plan.phases[run.i].sec * 1000 - BC.leftMs(run, now) < 3000;
  BC.jump(run, plan, d > 0 ? run.i + 1 : early ? run.i - 1 : run.i, now);
  lastCall = '';
  if (run.done) finished(); else if (plan.phases[run.i].k === 'round') boxingBell({ strikes: 1, loud: true });
  save({ silent: true }); rerender();
}
function finished() { stopTicker(); boxingBell({ strikes: 3, loud: true }); const s = cur(); if (s) save(); audioMode('auto'); }

function loop() {
  const s = cur();
  if (!s || SG.currentNotice(state)) { if (s) halt(Date.now()); else stopTicker(); audioMode('auto'); rerender(); return; }
  const now = Date.now();
  const { run, plan } = s.box;
  if (resuming) {
    const n = Math.ceil((resuming.at - now) / 1000);
    if (n <= 0) { resuming = null; BC.startRun(run, now); boxingBell({ strikes: 1, loud: true }); rerender(); }
    else { if (n !== resuming.last) { resuming.last = n; tick(n === 1); } update(); }
    return;
  }
  if (run.endAt === null) { stopTicker(); return; }
  const i0 = run.i;
  for (const ev of BC.tickRun(run, plan, now)) {
    if (ev.t === 'gap') { gap = true; halt(); rerender(); return; }
    if (ev.t === 'start') boxingBell({ strikes: 1, loud: true });
    else if (ev.t === 'end' && !run.done) boxingBell({ strikes: 3, loud: true });
    else if (ev.t === 'warn') clapper();
    else if (ev.t === 'count') tick(ev.n === 1);
    else if (ev.t === 'phase') tick(true);
    else if (ev.t === 'finish') { finished(); rerender(); return; }
  }
  if (run.i !== i0) { lastCall = ''; save({ silent: true }); savedAt = now; rerender(); }
  else if (now - savedAt > 10000) { savedAt = now; save({ silent: true }); }
  announce(s, now);
  update();
}
const lineAt = (s, now) => {
  const { run, plan } = s.box; const p = plan.phases[run.i];
  if (!p.lines.length) return '';
  return p.lines[BC.callIndex(plan, p, p.sec * 1000 - BC.leftMs(run, now)) % p.lines.length];
};
function announce(s, now) {
  const { run, plan } = s.box; const p = plan.phases[run.i];
  const done = p.sec * 1000 - BC.leftMs(run, now);
  if (!config().voice || done < 2000 || (p.k === 'round' && BC.leftMs(run, now) < 5000)) return;
  const key = `${run.i}|${BC.callIndex(plan, p, done)}`;
  if (key === lastCall) return;
  const first = !lastCall;
  lastCall = key;
  const next = plan.phases[run.i + 1];
  if (p.k === 'ready') return;
  if (p.k === 'rest') { if (first && next) say(`${p.title}. ${p.sec >= 30 ? `Danach Runde ${next.n}, ${next.title}.` : ''}`); return; }
  const line = lineAt(s, now).replace(/ – /g, ', ');
  say(first && p.k !== 'round' ? `${p.title}. ${line}` : line);
}
/** Nur Zahlen/Text der sichtbaren Uhr ändern (kein Neuaufbau). */
function update() {
  const s = cur(); if (!s || !els || !els.time.isConnected) return;
  const now = Date.now(); const { run, plan } = s.box;
  const left = BC.leftMs(run, now);
  const t = resuming ? String(Math.max(1, Math.ceil((resuming.at - now) / 1000))) : mmss(left);
  if (els.time.textContent !== t) els.time.textContent = t;
  els.bar.style.width = `${Math.min(100, 100 - (left / (plan.phases[run.i].sec * 10)))}%`;
  const line = lineAt(s, now);
  if (els.line.textContent !== line) els.line.textContent = line;
}

// App im Hintergrund: iOS hält Uhr und Töne ohnehin an → sauber anhalten statt Runden gutzuschreiben, die keiner gesehen hat.
document.addEventListener('visibilitychange', () => { const s = cur(); if (document.hidden && ticker && s && !s.pausedAt) { halt(Date.now()); gap = true; rerender(); } });

/** Ansicht der laufenden Einheit (ersetzt die normale Trainingsansicht). @param {{ finish: () => void, report: any }} o */
export function view(o) {
  const s = cur();
  const { run, plan } = s.box;
  // Nach Neuladen läuft keine Uhr mehr: mit dem zuletzt gesicherten Stand anhalten.
  if (!ticker && run.endAt !== null) { gap = true; halt(); }
  const now = Date.now();
  const p = plan.phases[run.i]; const next = plan.phases[run.i + 1];
  keepAwake(!s.pausedAt && !run.done);
  const head = h('div', { class: 'top' }, h('h1', {}, 'Boxtraining'), run.done ? null : h('button', { class: 'btn', 'data-action': 'box-end', onclick: () => { pause(); o.finish(); } }, 'Beenden'));
  if (run.done) {
    const st = BC.runStats(run, plan, now);
    return h('div', { class: 'page training' }, head, o.report, h('div', { class: 'card stack center box-clock', 'data-code': 'BOX_DONE' },
      h('div', { class: 'paused-icon' }, '🥊'), h('h2', {}, 'Geschafft!'),
      h('p', {}, `${st.rounds} ${st.rounds === 1 ? 'Runde' : 'Runden'} in ${Math.round(st.sec / 60)} Minuten`),
      h('button', { class: 'btn primary block big', 'data-action': 'box-save', onclick: o.finish }, 'Weiter zur Auswertung')));
  }
  const line = h('div', { class: 'box-line', 'aria-live': 'off' });
  const time = h('div', { class: 'box-time', 'data-code': 'BOX_TIME' });
  const bar = h('i');
  const pausedNow = !!s.pausedAt;
  const tip = p.k === 'rest' && !pausedNow ? BC.restTip(next) : null;
  const page = h('div', { class: 'page training' }, head,
    h('div', { class: `card stack center box-clock ${pausedNow ? 'paused' : p.k}`, 'data-code': 'BOX_CLOCK', 'data-phase': p.k, 'data-n': p.n ? String(p.n) : null },
      h('div', { class: 'box-k' }, pausedNow ? 'Angehalten' : resuming ? 'Gleich geht’s weiter' : p.k === 'round' ? `Runde ${p.n} von ${plan.rounds}` : p.k === 'rest' ? `Danach Runde ${next.n}` : p.k === 'warmup' ? 'Vor den Runden' : p.k === 'ready' ? 'Aufwärmen startet' : 'Zum Schluss'),
      h('h2', {}, p.title), time, h('div', { class: 'box-bar' }, bar), line,
      p.k === 'rest' ? h('div', { class: 'small' }, `Als Nächstes: ${next.title}`) : null,
      tip ? h('div', { class: 'box-tip', 'data-code': 'BOX_TIP' }, techArt(tip.k, 'tip'), h('span', {}, h('span', { class: 'strong' }, `${tip.name}: `), tip.text)) : null),
    gap && pausedNow ? h('p', { class: 'light-banner small', 'data-code': 'BOX_GAP' }, 'AZM war im Hintergrund. Die Uhr hat so lange gewartet.') : null,
    pausedNow ? h('button', { class: 'btn primary block big', 'data-action': 'box-resume', onclick: resume }, '▶ Weiter')
      : h('div', { class: 'box-ctl' },
        h('button', { class: 'btn', 'aria-label': 'Zurück', 'data-action': 'box-back', onclick: () => skip(-1) }, '⏮'),
        h('button', { class: 'btn primary', 'data-action': 'box-pause', disabled: !!resuming, onclick: pause }, '⏸ Pause'),
        h('button', { class: 'btn', 'aria-label': 'Nächster Abschnitt', 'data-action': 'box-next', onclick: () => skip(1) }, '⏭')),
    pausedNow ? h('button', { class: 'btn block', 'data-action': 'box-tech', onclick: () => openSheet('Schläge erklärt', techView(null)) }, 'Schläge erklärt') : null,
    p.k === 'round' ? h('p', { class: 'small muted center' }, plan.program === 'hiit' ? 'Schnell, aber sauber. Deckung oben, bei Schwindel aufhören.' : 'Zügig und kontrolliert: Du solltest noch kurz sprechen können. Deckung oben.') : null,
    o.report);
  els = { time, bar, line };
  time.textContent = mmss(BC.leftMs(run, now)); // auch ohne laufende Uhr richtig
  line.textContent = lineAt(s, now);
  bar.style.width = `${Math.min(100, 100 - (BC.leftMs(run, now) / (p.sec * 10)))}%`;
  return page;
}

// ---------- Beenden ----------
/** Zeilen für den Beenden-Dialog: Stand und Anstrengung 1–10. @param {any} s @param {() => void} redraw */
export function finishRows(s, redraw) {
  const st = BC.runStats(s.box.run, s.box.plan, Date.now());
  return h('div', { class: 'stack', 'data-code': 'BOX_FINISH' },
    h('p', {}, st.sec < 60 ? 'Unter einer Minute wird nichts gespeichert.' : `${st.rounds} von ${s.box.plan.rounds} Runden, ${Math.round(st.sec / 60)} Minuten.`),
    h('div', { class: 'small strong' }, 'Wie anstrengend war es? (1 = leicht, 10 = maximal)'),
    h('div', { class: 'box-effort' }, Array.from({ length: 10 }, (_, i) => i + 1).map((n) => h('button', { class: `rir-chip big ${s.box.effort === n ? 'on' : ''}`, 'data-effort': String(n), 'aria-pressed': String(s.box.effort === n),
      onclick: () => { s.box.effort = s.box.effort === n ? null : n; save({ silent: true }); redraw(); } }, String(n)))));
}
/** Vor S.finishSession: tatsächlich Gemachtes in den Eintrag übernehmen. Unter einer Minute bleibt der Eintrag offen (wird nicht gespeichert). */
export function settle(s) {
  if (!s || !s.box) return;
  const { run, plan, effort } = s.box;
  stopTicker(); audioMode('auto');
  BC.pauseRun(run, Date.now());
  const st = BC.runStats(run, plan, Date.now());
  const e = s.entries.find((x) => isBoxEx(x.exId) && x.cardio);
  if (e && st.sec >= 60) {
    e.cardio = { min: Math.max(1, Math.round(st.sec / 60)), device: NAME, hr: null, done: true, manual: { min: true } };
    e.box = { rounds: st.rounds, planned: plan.rounds, roundSec: plan.roundSec, restSec: plan.restSec, program: plan.program, kinds: st.kinds, effort: effort || null, kcal: BC.boxKcal(plan, st.spent, weightKg()) };
  }
  delete s.box;
}
export function discard() { stopTicker(); audioMode('auto'); }

// ---------- Anzeige gespeicherter Einheiten ----------
export const boxEntry = (s) => (s && s.entries || []).find((e) => e.box && e.cardio && e.cardio.done) || null;
export const line = (e) => `${e.cardio.min} Min. · ${e.box.rounds} ${e.box.rounds === 1 ? 'Runde' : 'Runden'} à ${secText(e.box.roundSec)}${e.box.effort ? ` · Anstrengung ${e.box.effort}/10` : ''}`;
/** @param {any} e @param {(v: string, l: string) => any} stat */
export function summary(e, stat) {
  const b = e.box;
  return h('div', { class: 'stack', 'data-code': 'BOX_SUMMARY' },
    h('div', { class: 'stats' }, stat(String(b.rounds), b.rounds === 1 ? 'Runde' : 'Runden'), stat(String(e.cardio.min), 'Minuten'),
      b.effort ? stat(`${b.effort}/10`, 'Anstrengung') : null, b.kcal && kcalOk() ? stat(`ca. ${b.kcal}`, 'kcal') : null),
    h('p', { class: 'small muted' }, kindsText(b.kinds)),
    b.kcal === null && kcalOk() ? h('p', { class: 'small muted' }, 'Für die Kalorien fehlt dein Körpergewicht. Du kannst es unter Fortschritt eintragen.') : null);
}
/** Essen-Tab: ungefährer Verbrauch des Tages. Wird nicht zum Tagesziel addiert (Training steckt dort schon drin). @param {string} k Tag */
export function foodCard(k) {
  if (!kcalOk()) return null;
  const list = state.sessions.filter((s) => dayKey(s.start) === k).map(boxEntry).filter(Boolean);
  const kcal = list.reduce((n, e) => n + (e.box.kcal || 0), 0);
  if (!kcal) return null;
  return h('div', { class: 'card stack', 'data-code': 'BOX_FOOD' },
    h('div', { class: 'row between' }, h('span', { class: 'strong' }, '🥊 Boxtraining'), h('span', {}, `ca. ${kcal} kcal`)),
    h('p', { class: 'small muted' }, `Grob geschätzt für ${list.reduce((n, e) => n + e.cardio.min, 0)} Minuten. Dein Tagesziel berücksichtigt Training schon, deshalb kommt hier nichts dazu.`));
}
/** Fortschritt › Muskelgruppen: Boxrunden getrennt nennen (keine Aufbau-Sätze). */
export function weekLine(from) {
  const list = state.sessions.filter((s) => s.start >= from).map(boxEntry).filter(Boolean);
  const n = list.reduce((a, e) => a + e.box.rounds, 0);
  return n ? h('p', { class: 'small', 'data-code': 'BOX_WEEK' }, `🥊 Dazu ${n} Boxrunden. Sie belasten vor allem Schultern und Arme, zählen aber nicht als Aufbau-Sätze.`) : null;
}

// ---------- Profil ----------
let openCard = false;
export function profileCard() {
  const c = config();
  if (!c.asked) return null;
  const label = (k) => BC.GEAR.find((x) => x[0] === k)[1];
  const set = (p) => { setConfig(p); rerender(); };
  const head = h('div', { class: 'row between' }, h('h2', {}, '🥊 Boxen'), h('button', { class: 'btn small', 'data-action': 'box-profile', onclick: () => { openCard = !openCard; rerender(); } }, openCard ? 'Fertig' : 'Ändern'));
  if (!openCard) return h('div', { class: 'card stack', 'data-code': 'BOX_PROFILE' }, head,
    h('p', { class: 'small muted' }, `${c.gear.length ? c.gear.map(label).join(', ') : 'Ohne Geräte (Schattenboxen)'} · ${BC.LEVELS.find((x) => x[0] === c.level)[1]}`));
  return h('div', { class: 'card stack', 'data-code': 'BOX_PROFILE' }, head,
    BC.GEAR.map(([k, l]) => toggleRow(l, null, c.gear.includes(k), () => set({ gear: c.gear.includes(k) ? c.gear.filter((x) => x !== k) : [...c.gear, k] }), k)),
    h('div', { class: 'small muted' }, 'Erfahrung'), chips('data-box-level', BC.LEVELS, c.level, (level) => set({ level })),
    soundRows(c, set));
}

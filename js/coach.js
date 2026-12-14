// Trainer-Funktionen: Scheiben-Rechner, Maximalkraft (1RM), Tagesform, leichte Woche (Deload),
// Abzeichen, Monatsbericht und Tabellen-Export.
import * as S from './store.js';
import { state, save, dayKey, history, workingSets } from './store.js';
import * as F from './nutrition.js';
import * as I from './insights.js';
import { h, openSheet, closeSheet, askNumber, toast, lineChart, fmtDate, fmtKg } from './ui.js';
import { gate, released } from './safety-gate.js';

let rerender = () => {};
export const setRerender = (fn) => { rerender = fn; };
const r0 = (x) => Math.round(x || 0);
const fmt1 = (x) => (Math.round(x * 10) / 10).toLocaleString('de-DE');
const round2 = (n) => Math.round(n * 100) / 100;
const stat = (v, l) => h('div', { class: 'stat' }, h('strong', {}, v), h('span', { class: 'muted small' }, l));
const fmtVol = (v) => (v >= 1000 ? `${fmt1(v / 1000)} t` : `${r0(v)} kg`);

// ---------- Scheiben-Rechner ----------
const PLATES = [25, 20, 15, 10, 5, 2.5, 1.25, 0.5];
const PLATE_CLASS = { 25: 'p25', 20: 'p20', 15: 'p15', 10: 'p10', 5: 'p5', 2.5: 'p2', 1.25: 'p1', 0.5: 'p0' };
const BARBELL_RE = /langhantel|barbell|\bsz\b|sz-|kniebeuge|squat|kreuzheben|deadlift|bankdrücken|bench press|military|nackendrücken|rudern vorgebeugt|bent.?over row|hip.?thrust/i;
const NOT_BAR_RE = /kurzhantel|dumbbell|maschine|machine|kabel|cable|multipresse|smith|beinpresse|leg press|hackenschmidt/i;

export function isBarbell(e) {
  if (!e || e.type !== 'weight') return false;
  if (e.barbell != null) return e.barbell;
  return BARBELL_RE.test(e.name) && !NOT_BAR_RE.test(e.name);
}
export const barOf = (e) => e.bar ?? (/\bsz\b|sz-/i.test(e.name) ? 10 : 20);

/** Scheiben pro Seite für ein Gesamtgewicht. rest > 0 heißt: geht mit den Standard-Scheiben nicht genau auf. */
export function plates(total, bar) {
  let side = round2((total - bar) / 2);
  if (side < 0) return null;
  const out = [];
  for (const p of PLATES) while (side >= p - 1e-9) { out.push(p); side = round2(side - p); }
  return { out, rest: round2(side * 2) };
}

function plateText(total, bar) {
  if (!total) return null;
  const p = plates(total, bar);
  if (!p) return `leichter als die Stange (${fmtKg(bar)} kg)`;
  if (!p.out.length) return bar ? `nur die Stange (${fmtKg(bar)} kg)` : 'keine Scheiben';
  return `${p.out.map(fmtKg).join(' + ')} pro Seite${p.rest ? ` (${fmtKg(p.rest)} kg fehlen)` : ''}`;
}

/** Kurze Zeile unter den Sätzen: Scheiben für den nächsten offenen Satz. */
export function plateLine(exo, entry) {
  if (!isBarbell(exo)) return null;
  const set = entry.sets.find((x) => !x.done && x.w) || entry.sets.filter((x) => x.w).pop();
  if (!set) return null;
  return h('button', { class: 'plate-line', onclick: () => plateSheet(exo, entry) },
    h('span', {}, '🏋️ '), h('span', { class: 'grow' }, `${fmtKg(set.w)} kg = ${plateText(set.w, barOf(exo))}`), h('span', { class: 'muted' }, '›'));
}

function plateViz(total, bar) {
  const p = plates(total, bar);
  if (!p || !p.out.length) return h('div', { class: 'bar-viz' }, h('div', { class: 'bar-rod' }));
  return h('div', { class: 'bar-viz' }, h('div', { class: 'bar-rod' }),
    h('div', { class: 'bar-plates' }, p.out.map((x) => h('div', { class: `plate ${PLATE_CLASS[x]}` }, fmtKg(x)))));
}

/** P0.1b.5 (B21): Übung gehört noch zum aktuellen Zustand (kein Schreiben in verwaiste Objekte). @param {any} exo */
const liveExo = (exo) => !!exo && !!state.exercises && state.exercises[exo.id] === exo;
/** Veraltete Einstellung sichtbar verwerfen. @param {() => void} close */
function stale(close) { close(); toast('Nicht übernommen: Die Anzeige war nicht mehr aktuell.'); rerender(); }

export function plateSheet(exo, entry) {
  openSheet(`🏋️ Scheiben: ${exo.name}`, (close) => {
    const wrap = h('div', { class: 'stack' });
    const draw = () => {
      const bar = barOf(exo);
      const sets = entry ? entry.sets.filter((x) => x.w) : [];
      const weights = [...new Set(sets.map((x) => x.w))];
      wrap.replaceChildren(
        h('p', { class: 'small muted' }, bar ? `Pro Seite der Stange, Stange ${fmtKg(bar)} kg. Verschluss nicht mitgerechnet.` : 'Pro Seite, ohne Stangengewicht (z. B. Beinpresse mit Scheiben).'),
        ...(weights.length ? weights : [null]).map((w) => w == null
          ? h('p', { class: 'muted' }, 'Noch kein Gewicht eingetragen.')
          : h('div', { class: 'card inner stack' }, h('div', { class: 'row between' }, h('strong', {}, `${fmtKg(w)} kg`), h('span', { class: 'small' }, plateText(w, bar))), plateViz(w, bar))),
        h('button', { class: 'btn block', onclick: () => askNumber('Anderes Gewicht ausrechnen', null, (v) => { if (v) toast(`${fmtKg(v)} kg = ${plateText(v, bar)}`); }, { unit: 'kg' }) }, '🧮 Anderes Gewicht ausrechnen'),
        h('div', { class: 'group-label' }, 'Stange'),
        h('div', { class: 'chips' }, [20, 15, 10, 0].map((b) => h('button', { class: `chip ${bar === b ? 'sel' : ''}`, onclick: () => { if (!liveExo(exo)) return stale(close); exo.bar = b; save(); draw(); } }, b === 0 ? 'keine (Gerät mit Scheiben)' : `${b} kg${b === 10 ? ' (SZ)' : b === 15 ? ' (Frauen)' : ''}`)),
          h('button', { class: 'chip', onclick: () => askNumber('Gewicht der Stange', bar, (v) => { if (!liveExo(exo)) return stale(close); if (v != null) { exo.bar = v; save(); setTimeout(() => plateSheet(exo, entry), 0); } }, { unit: 'kg' }) }, 'andere …')),
        h('button', { class: 'btn ghost block', onclick: () => { if (!liveExo(exo)) return stale(close); exo.barbell = false; save(); close(); rerender(); toast('Scheiben-Rechner für diese Übung aus'); } }, 'Keine Langhantel-Übung (ausblenden)'));
    };
    draw();
    return wrap;
  });
}

// ---------- Maximalkraft (1RM, Formel nach Epley) ----------
export const e1rm = (w, r) => (!w || !r ? 0 : r === 1 ? w : w * (1 + Math.min(r, 12) / 30));
export const entry1rm = (en) => Math.max(0, ...workingSets(en).map((s) => e1rm(s.w, s.r)));
const repsAt = (max, r) => max / (1 + r / 30);

export function strengthCard(e) {
  const hist = history(e.id).filter((x) => workingSets(x.entry).some((s) => s.w));
  if (!hist.length) return null;
  const pts = hist.slice().reverse().map((x) => ({ x: x.date, y: Math.round(entry1rm(x.entry) * 10) / 10 }));
  const best = Math.max(...pts.map((p) => p.y));
  const now = pts[pts.length - 1].y;
  const step = e.step || 2.5;
  const rnd = (x) => Math.round(x / step) * step;
  return h('div', { class: 'card stack' },
    h('h2', {}, '💪 Maximalkraft (geschätzt)'),
    h('div', { class: 'stats' }, stat(`${fmt1(now)} kg`, 'letztes Training'), stat(`${fmt1(best)} kg`, 'bester Wert')),
    pts.length > 1 ? lineChart(pts) : null,
    // P0.1b.2: kg-Vorschläge aus dem e1RM sind eine individuelle Lastempfehlung (Feature e1rm_load_suggestions).
    released(gate(state, 'coach.strengthCard.e1rm')) ? h('div', { class: 'small' }, h('div', { class: 'group-label' }, 'Damit schaffst du ungefähr'),
      h('div', { class: 'chips' }, [6, 8, 10, 12].map((r) => h('span', { class: 'chip' }, `${r} Wdh: ${fmtKg(rnd(repsAt(now, r)))} kg`)))) : null,
    h('p', { class: 'small muted' }, 'Berechnet aus deinem besten Satz pro Training (Formel nach Epley). Eine Schätzung aus deinen Daten, keine Vorgabe.'));
}

// ---------- Leichtere Trainings (Tagesform, Deload) ----------
function lighten(s, factor) {
  for (const en of s.entries) {
    const e = state.exercises[en.exId];
    if (!e || e.type !== 'weight') continue;
    const step = e.step || 2.5;
    for (const set of en.sets) {
      if (set.w == null || set.done) continue;
      set.w = Math.max(0, Math.round((set.w * factor) / step) * step);
      set.up = false;
    }
  }
}

export const deloadActive = () => !!(state.deload && state.deload.until && state.deload.until >= dayKey());

/** Nach dem Start eines Trainings: leichte Woche anwenden oder nach der Tagesform fragen. */
export function afterStart(s) {
  if (!s || !s.entries.some((en) => state.exercises[en.exId]?.type === 'weight')) return;
  // P0.1b.2: Leichte Woche (auto_deload) und Tagesform-Anpassung (auto_readiness_adjustment) sind automatische
  // Lastanpassungen. Ohne Freigabe keine Änderung an Sätzen und keine Tagesform-Abfrage, die eine Anpassung verspricht.
  if (s.mode === 'neutral') return;
  if (deloadActive() && !released(gate(state, 'coach.afterStart.deload', { sessionId: `session-${s.id}` }))) return;
  if (!deloadActive() && !released(gate(state, 'coach.afterStart.readiness', { sessionId: `session-${s.id}` }))) return;
  if (deloadActive()) {
    lighten(s, 0.6); s.light = 'deload'; save(); rerender();
    toast('Leichte Woche: Gewichte auf etwa 60 %');
    return;
  }
  if (state.settings.formCheck === false) return;
  const pick = (v) => {
    // P0.1b.3 (B10): bereits offener Dialog – das Gate wird beim Klick erneut geprüft (keine alte Freigabe).
    // P0.1b.4 (B16): ohne aktuelle Freigabe oder bei veralteter Session KEINE Nebenwirkung (auch kein s.form).
    if (s !== state.active || s.mode === 'neutral' || !released(gate(state, 'coach.afterStart.readiness', { sessionId: `session-${s.id}` }))) { closeFn(); return; }
    s.form = v;
    if (v <= 2) { lighten(s, 0.9); s.light = 'form'; toast('Heute etwa 10 % leichter. Technik vor Gewicht!'); }
    save(); closeFn();
  };
  let closeFn = closeSheet;
  closeFn = openSheet('Wie fühlst du dich heute?', h('div', { class: 'stack' },
    h('p', { class: 'small muted' }, 'Schlaf, Energie, Muskelkater: alles zusammen.'),
    h('div', { class: 'form-pick' }, [['😫', 'mies', 1], ['😕', 'müde', 2], ['😐', 'okay', 3], ['🙂', 'gut', 4], ['💪', 'top', 5]].map(([emo, l, v]) =>
      h('button', { class: 'form-btn', onclick: () => pick(v) }, h('span', { class: 'emo' }, emo), h('span', { class: 'small' }, l)))),
    h('p', { class: 'small muted' }, 'Bei „mies“ oder „müde“ schlägt die App heute etwa 10 % weniger Gewicht vor. Dieses Training zählt dann nicht als Vorlage fürs nächste Mal.'),
    h('button', { class: 'btn ghost block', onclick: () => closeFn() }, 'Überspringen'),
    h('button', { class: 'btn ghost block small', onclick: () => { state.settings.formCheck = false; save(); closeFn(); toast('Abfrage aus. Wieder einschalten unter Mehr.'); } }, 'Nicht mehr fragen')),
  { onClose: () => rerender() });
}

/** Wie viele Wochen in Folge (bis letzte Woche) mit mind. 2 Trainings, seit der letzten leichten Woche. */
function hardWeeks() {
  const mon = new Date(); mon.setHours(0, 0, 0, 0); mon.setDate(mon.getDate() - S.weekdayIndex(mon));
  const last = state.deload?.last || '';
  let n = 0;
  for (let k = 1; k < 30; k++) {
    const from = new Date(mon); from.setDate(from.getDate() - 7 * k);
    const to = new Date(from); to.setDate(to.getDate() + 7);
    if (last && dayKey(from) <= last) break;
    const c = state.sessions.filter((s) => s.start >= from.getTime() && s.start < to.getTime() && !s.light).length;
    if (c < 2) break;
    n++;
  }
  return n;
}

export function deloadDue() {
  if (deloadActive()) return null;
  const d = state.deload || {};
  if (d.snooze && d.snooze > dayKey()) return null;
  const weeks = hardWeeks();
  const stuck = Object.values(state.exercises).filter((e) => I.plateau(e.id)).map((e) => e.name);
  if (weeks >= 7) return { weeks, stuck };
  if (stuck.length >= 3 && weeks >= 4) return { weeks, stuck };
  return null;
}

function sundayKey() { const d = new Date(); d.setDate(d.getDate() + (6 - S.weekdayIndex(d))); return dayKey(d); }

export function deloadCard() {
  // P0.1b.2: Empfehlung und automatische Anwendung einer leichteren Woche brauchen die Freigabe auto_deload.
  if (!released(gate(state, 'coach.deloadCard'))) {
    if (!deloadActive()) return null;
    return h('div', { class: 'card stack deload', 'data-code': 'DELOAD_SUSPENDED' },
      h('h2', {}, '🧘 Leichte Woche ausgesetzt'),
      h('p', { class: 'small' }, 'Die automatische Gewichtsanpassung ist derzeit nicht verfügbar. Deine Gewichte werden nicht automatisch verändert.'),
      h('button', { class: 'btn ghost block', onclick: () => { state.deload.until = null; save(); rerender(); } }, 'Leichte Woche beenden'));
  }
  if (deloadActive()) {
    return h('div', { class: 'card stack deload' },
      h('h2', {}, '🧘 Leichte Woche läuft'),
      h('p', { class: 'small' }, `Bis Sonntag trainierst du mit etwa 60 % deiner Gewichte, gleiche Übungen und Sätze. So erholen sich Gelenke und Nerven, danach geht es meist stärker weiter.`),
      h('button', { class: 'btn ghost block', onclick: () => { state.deload.until = null; save(); rerender(); } }, 'Leichte Woche beenden'));
  }
  const due = deloadDue();
  if (!due) return null;
  const why = due.weeks >= 7 ? `Du trainierst seit ${due.weeks} Wochen am Stück hart.` : `Bei ${due.stuck.length} Übungen geht es gerade nicht weiter (${due.stuck.slice(0, 3).join(', ')}).`;
  return h('div', { class: 'card stack deload' },
    h('h2', {}, '🧘 Zeit für eine leichtere Woche?'),
    h('p', { class: 'small' }, `${why} Eine Woche mit etwa 60 % der Gewichte lässt den Körper aufholen. Danach bist du oft stärker als vorher.`),
    h('button', { class: 'btn primary block', onclick: () => {
      // P0.1b.3 (B10): Klick in einer bereits angezeigten Karte prüft das Gate erneut.
      if (!released(gate(state, 'coach.deloadCard'))) { rerender(); return; }
      state.deload = { ...(state.deload || {}), until: sundayKey(), last: dayKey() }; save(); rerender(); toast('Leichte Woche bis Sonntag aktiv'); } }, 'Diese Woche leichter trainieren'),
    h('button', { class: 'btn ghost block', onclick: () => { const d = new Date(); d.setDate(d.getDate() + 7); state.deload = { ...(state.deload || {}), snooze: dayKey(d) }; save(); rerender(); } }, 'In einer Woche nochmal fragen'));
}

// ---------- Abzeichen ----------
function badgeStats() {
  const sessions = state.sessions;
  let vol = 0, cardio = 0, prs = 0, early = false;
  const maxBy = {};
  for (const s of sessions) {
    if (new Date(s.start).getHours() < 7) early = true;
    for (const en of s.entries) {
      const ws = workingSets(en);
      vol += ws.reduce((a, x) => a + (x.w || 0) * x.r, 0);
      if (en.cardio && en.cardio.done) cardio++;
      if (!ws.length) continue;
      const top = Math.max(...ws.map((x) => x.w || 0));
      if (!top) continue;
      if (maxBy[en.exId] != null && top > maxBy[en.exId]) prs++;
      maxBy[en.exId] = Math.max(maxBy[en.exId] || 0, top);
    }
  }
  // perfekte Woche: alle geplanten Tage einer vergangenen Woche trainiert
  let perfect = false;
  const mon = new Date(); mon.setHours(0, 0, 0, 0); mon.setDate(mon.getDate() - S.weekdayIndex(mon));
  const days = new Set(sessions.map((s) => dayKey(s.start)));
  for (let k = 1; k <= 12 && !perfect; k++) {
    const from = new Date(mon); from.setDate(from.getDate() - 7 * k);
    let planned = 0, done = 0, any = 0;
    for (let i = 0; i < 7; i++) { const d = new Date(from); d.setDate(d.getDate() + i); if (S.planFor(d)) planned++; if (days.has(dayKey(d))) any++; }
    done = any;
    if (planned && done >= planned) perfect = true;
  }
  return { n: sessions.length, streak: S.streak(), vol, cardio, prs, early, perfect, bw: state.bodyweight.length };
}

const BADGES = [
  ['t1', '🎉', 'Erstes Training', (s) => [s.n, 1]],
  ['t10', '💪', '10 Trainings', (s) => [s.n, 10]],
  ['t25', '🥉', '25 Trainings', (s) => [s.n, 25]],
  ['t50', '🥈', '50 Trainings', (s) => [s.n, 50]],
  ['t100', '🥇', '100 Trainings', (s) => [s.n, 100]],
  ['s5', '🔥', '5 in Folge', (s) => [s.streak, 5]],
  ['s15', '🔥', '15 in Folge', (s) => [s.streak, 15]],
  ['s30', '🌋', '30 in Folge', (s) => [s.streak, 30]],
  ['pr1', '🏆', 'Erster Bestwert', (s) => [s.prs, 1]],
  ['pr25', '👑', '25 Bestwerte', (s) => [s.prs, 25]],
  ['v10', '🏗️', '10 Tonnen bewegt', (s) => [s.vol / 1000, 10]],
  ['v100', '🚛', '100 Tonnen bewegt', (s) => [s.vol / 1000, 100]],
  ['c10', '🏃', '10× Cardio', (s) => [s.cardio, 10]],
  ['week', '📅', 'Perfekte Woche', (s) => [s.perfect ? 1 : 0, 1]],
  ['early', '🌅', 'Frühaufsteher (vor 7 Uhr)', (s) => [s.early ? 1 : 0, 1]],
  ['bw10', '⚖️', '10× gewogen', (s) => [s.bw, 10]],
];

/** Neu verdiente Abzeichen speichern und zurückgeben. */
export function checkBadges() {
  const st = badgeStats();
  state.badges = state.badges || [];
  const fresh = [];
  for (const b of BADGES) {
    const [v, goal] = b[3](st);
    if (v >= goal && !state.badges.includes(b[0])) { state.badges.push(b[0]); fresh.push(b); }
  }
  if (fresh.length) save();
  return fresh.map(([id, emo, name]) => ({ id, emo, name }));
}

export function badgesCard() {
  checkBadges();
  const st = badgeStats();
  const have = state.badges || [];
  return h('div', { class: 'card stack' },
    h('h2', {}, `🎖 Abzeichen ${have.length}/${BADGES.length}`),
    h('div', { class: 'badges' }, BADGES.map(([id, emo, name, fn]) => {
      const [v, goal] = fn(st);
      const got = have.includes(id);
      return h('div', { class: `badge ${got ? 'got' : ''}` }, h('div', { class: 'emo' }, emo), h('div', { class: 'small' }, name),
        got ? null : goal > 1 ? h('div', { class: 'small muted' }, `${fmt1(Math.min(v, goal))}/${goal}`) : null);
    })));
}

// ---------- Monatsbericht ----------
let monthOffset = 0;
function monthStats(from, to) {
  const ss = state.sessions.filter((s) => s.start >= from.getTime() && s.start < to.getTime());
  let sets = 0, vol = 0, minutes = 0, cardio = 0;
  const prs = [];
  for (const s of ss) {
    if (s.end) minutes += (s.end - s.start - (s.pausedMs || 0)) / 60000;
    for (const en of s.entries) {
      const ws = workingSets(en);
      sets += ws.length;
      vol += ws.reduce((a, x) => a + (x.w || 0) * x.r, 0);
      if (en.cardio && en.cardio.done) cardio += en.cardio.min || 0;
      const e = state.exercises[en.exId];
      if (!e || e.type !== 'weight' || !ws.length) continue;
      const top = Math.max(...ws.map((x) => x.w || 0));
      const before = history(en.exId).filter((x) => x.date < from.getTime());
      const prevTop = Math.max(0, ...before.flatMap((x) => workingSets(x.entry).map((y) => y.w || 0)));
      const p = prs.find((x) => x.name === e.name);
      if (before.length && top > prevTop) { if (p) p.w = Math.max(p.w, top); else prs.push({ name: e.name, w: top, prev: prevTop }); }
    }
  }
  let planned = 0;
  const now = new Date();
  for (let d = new Date(from); d < to && d <= now; d.setDate(d.getDate() + 1)) if (S.planFor(d)) planned++;
  return { n: ss.length, planned, sets, vol, minutes, cardio, prs };
}

export function monthReportCard({ compact = false, offset = null } = {}) {
  const off = offset ?? monthOffset;
  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth() + off, 1);
  const to = new Date(now.getFullYear(), now.getMonth() + off + 1, 1);
  const prevFrom = new Date(now.getFullYear(), now.getMonth() + off - 1, 1);
  const m = monthStats(from, to);
  const p = monthStats(prevFrom, from);
  const delta = (a, b, unit = '') => (off < 0 && b && a !== b ? h('span', { class: a >= b ? 'ok' : '' }, ` ${a >= b ? '▲' : '▼'}${unit === '%' ? `${Math.abs(Math.round((a / b - 1) * 100))}\u00a0%` : Math.abs(r0(a - b))}`) : null);
  const inMonth = (d) => { const t = new Date(d + 'T12:00').getTime(); return t >= from.getTime() && t < to.getTime(); };
  const bw = state.bodyweight.filter((b) => inMonth(b.date));
  const bwBefore = state.bodyweight.filter((b) => new Date(b.date + 'T12:00') < from).pop();
  const bwEnd = bw.length ? bw[bw.length - 1].kg : null;
  const bwStart = bwBefore ? bwBefore.kg : bw.length > 1 ? bw[0].kg : null;
  const ms = (state.measures || []).filter((x) => inMonth(x.date) && x.waist != null);
  const msBefore = (state.measures || []).filter((x) => new Date(x.date + 'T12:00') < from && x.waist != null).pop();
  const waistEnd = ms.length ? ms[ms.length - 1].waist : null;
  const waistStart = msBefore ? msBefore.waist : ms.length > 1 ? ms[0].waist : null;
  const n = F.N();
  const days = {};
  for (const en of n.log || []) {
    if (en.deleted || !inMonth(en.date)) continue;
    const t = F.totals(en.items, en.factor);
    const d = days[en.date] || (days[en.date] = { kcal: 0, protein: 0 });
    d.kcal += t.kcal; d.protein += t.protein;
  }
  const dv = Object.values(days);
  const avg = (k) => (dv.length ? dv.reduce((a, d) => a + d[k], 0) / dv.length : 0);
  const title = from.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
  const signed = (x, u) => `${x >= 0 ? '+' : ''}${fmt1(x)} ${u}`;
  // Beta-Wunsch Hussein (14.12.): übersichtlicher – Kennzahlen oben, darunter Abschnitte (Training, Körper, Ernährung,
  // Bestwerte) als Zeilen; Bestwerte gekürzt mit „Alle anzeigen“.
  const row = (label, value, extra) => h('div', { class: 'list-row small' }, h('span', { class: 'grow muted' }, label), h('span', {}, value, extra || null));
  const section = (label, rows) => (rows.filter(Boolean).length ? h('div', { class: 'stack month-sec' }, h('div', { class: 'group-label' }, label), h('div', {}, rows.filter(Boolean))) : null);
  const more = !compact && monthMore;
  const prMax = more ? m.prs.length : 3;
  return h('div', { class: 'card stack', 'data-code': 'MONTH_REPORT' },
    h('div', { class: 'row between' },
      compact ? null : h('button', { class: 'btn icon', onclick: () => { monthOffset--; rerender(); } }, '‹'),
      h('h2', { class: compact ? '' : 'grow center' }, `🗓 ${compact ? `Monatsbericht ${title}` : title}`),
      compact ? h('a', { class: 'small muted', href: '#/progress' }, 'Mehr ›') : h('button', { class: 'btn icon', disabled: monthOffset >= 0, onclick: () => { monthOffset++; rerender(); } }, '›')),
    m.n ? h('div', { class: 'stats month-stats' },
      h('div', { class: 'stat' }, h('strong', {}, `${m.n}${m.planned ? ` / ${m.planned}` : ''}`), h('span', { class: 'muted small' }, 'Trainings', delta(m.n, p.n))),
      h('div', { class: 'stat' }, h('strong', {}, fmtVol(m.vol)), h('span', { class: 'muted small' }, 'bewegt', delta(m.vol, p.vol, '%'))),
      h('div', { class: 'stat' }, h('strong', {}, `${r0(m.minutes / 60 * 10) / 10}`.replace('.', ',') + ' h'), h('span', { class: 'muted small' }, 'trainiert'))) : h('p', { class: 'small muted' }, 'In diesem Monat noch kein Training.'),
    !more ? null : section('Training', m.n ? [
      row('Arbeitssätze', `${r0(m.sets)}`),
      m.cardio ? row('Cardio', `${r0(m.cardio)} Min.`) : null,
      p.n ? row('Vormonat', `${p.n} Trainings · ${fmtVol(p.vol)}`) : null] : []),
    !more ? null : section('Körper', [
      bwEnd != null ? row('Gewicht', `${fmt1(bwEnd)} kg`, bwStart != null ? h('span', { class: 'muted' }, ` (${signed(bwEnd - bwStart, 'kg')})`) : null) : null,
      waistEnd != null ? row('Bauchumfang', `${fmt1(waistEnd)} cm`, waistStart != null ? h('span', { class: 'muted' }, ` (${signed(waistEnd - waistStart, 'cm')})`) : null) : null]),
    !more ? null : section('Ernährung', dv.length ? [
      row('Ø Kalorien pro Tag', `${r0(avg('kcal'))} kcal`),
      row('Ø Eiweiß pro Tag', `${r0(avg('protein'))} g`),
      row('Tage erfasst', `${dv.length}`)] : []),
    m.prs.length ? h('div', { class: 'stack month-sec' },
      h('div', { class: 'group-label' }, `🏆 ${m.prs.length} neue Bestwert${m.prs.length === 1 ? '' : 'e'}`),
      h('div', {}, m.prs.slice(0, prMax).map((x) => row(x.name, `${fmt1(x.w)} kg`, h('span', { class: 'muted' }, ` (vorher ${fmt1(x.prev)})`)))),
      null) : null,
    compact ? null : h('button', { class: 'btn ghost block small', 'data-action': 'month-more', onclick: () => { monthMore = !monthMore; rerender(); } },
      monthMore ? 'Weniger anzeigen' : 'Mehr anzeigen'));
}
let monthMore = false;

/** In den ersten 3 Tagen eines Monats den Bericht vom Vormonat auf der Startseite zeigen. */
export function homeMonth() {
  if (new Date().getDate() > 3) return null;
  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  if (!state.sessions.some((s) => s.start >= from.getTime())) return null;
  return monthReportCard({ compact: true, offset: -1 });
}

// ---------- Export ----------
const csv = (rows) => '﻿' + rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';')).join('\n');
const num = (x) => (x == null || x === '' ? '' : String(Math.round(x * 100) / 100).replace('.', ','));

export function trainingCSV() {
  const rows = [['Datum', 'Uhrzeit', 'Einheit', 'Übung', 'Satz', 'Aufwärmen', 'Gewicht (kg)', 'Wdh.', 'Volumen (kg)', 'Max. geschätzt (kg)', 'Cardio Min.', 'Gerät', 'Puls', 'Tagesform', 'Leicht']];
  for (const s of state.sessions) {
    const dt = new Date(s.start);
    const d = dt.toLocaleDateString('de-DE');
    const t = dt.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    const light = s.light === 'deload' ? 'leichte Woche' : s.light === 'form' ? 'Tagesform' : '';
    for (const e of s.entries) {
      const name = state.exercises[e.exId]?.name || '?';
      if (e.cardio && e.cardio.done) rows.push([d, t, s.dayName, name, '', '', '', '', '', '', e.cardio.min, e.cardio.device, e.cardio.hr ?? '', s.form ?? '', light]);
      let n = 0;
      e.sets.filter((x) => x.done).forEach((x) => rows.push([d, t, s.dayName, name, x.warm ? 'A' : ++n, x.warm ? 'ja' : '', num(x.w), x.r, num((x.w || 0) * x.r), x.warm ? '' : num(e1rm(x.w, x.r)), '', '', '', s.form ?? '', light]));
    }
  }
  return csv(rows);
}

export function bodyCSV() {
  const dates = [...new Set([...state.bodyweight.map((b) => b.date), ...(state.measures || []).map((m) => m.date)])].sort();
  const rows = [['Datum', 'Gewicht (kg)', ...I.MEASURES.map(([, l]) => `${l} (cm)`)]];
  for (const d of dates) {
    const b = state.bodyweight.find((x) => x.date === d);
    const m = (state.measures || []).find((x) => x.date === d) || {};
    rows.push([new Date(d + 'T12:00').toLocaleDateString('de-DE'), num(b?.kg), ...I.MEASURES.map(([k]) => num(m[k]))]);
  }
  return csv(rows);
}

export function foodCSV() {
  const n = F.N();
  const days = {};
  for (const en of n.log || []) {
    if (en.deleted) continue;
    const t = F.totals(en.items, en.factor);
    const d = days[en.date] || (days[en.date] = { kcal: 0, protein: 0, carbs: 0, fat: 0, n: 0 });
    d.kcal += t.kcal || 0; d.protein += t.protein || 0; d.carbs += t.carbs || 0; d.fat += t.fat || 0; d.n++;
  }
  const water = n.water || {};
  const keys = [...new Set([...Object.keys(days), ...Object.keys(water)])].sort();
  const rows = [['Datum', 'Kalorien (kcal)', 'Eiweiß (g)', 'Kohlenhydrate (g)', 'Fett (g)', 'Einträge', 'Wasser (ml)']];
  for (const k of keys) { const d = days[k] || {}; rows.push([new Date(k + 'T12:00').toLocaleDateString('de-DE'), r0(d.kcal), r0(d.protein), r0(d.carbs), r0(d.fat), d.n || 0, water[k] || '']); }
  return csv(rows);
}

export function exportSheet(shareFile) {
  const k = dayKey();
  const go = (fn) => () => { closeSheet(); fn(); };
  openSheet('📤 Daten exportieren', h('div', { class: 'stack' },
    h('p', { class: 'small muted' }, 'Tabellen öffnen sich in Excel, Numbers oder Google Tabellen. Du kannst sie z. B. per Mail an deinen Trainer schicken.'),
    h('button', { class: 'btn block left', onclick: go(() => shareFile(`jabbynator-training-${k}.csv`, trainingCSV(), 'text/csv')) },
      h('span', { class: 'grow' }, h('div', {}, '🏋️ Training'), h('div', { class: 'small muted' }, 'Jeder Satz mit Gewicht, Wdh., Volumen und Maximalkraft'))),
    h('button', { class: 'btn block left', onclick: go(() => shareFile(`jabbynator-koerper-${k}.csv`, bodyCSV(), 'text/csv')) },
      h('span', { class: 'grow' }, h('div', {}, '⚖️ Körper'), h('div', { class: 'small muted' }, 'Gewicht und Körpermaße'))),
    h('button', { class: 'btn block left', onclick: go(() => shareFile(`jabbynator-ernaehrung-${k}.csv`, foodCSV(), 'text/csv')) },
      h('span', { class: 'grow' }, h('div', {}, '🍽 Ernährung'), h('div', { class: 'small muted' }, 'Kalorien, Makros und Wasser pro Tag'))),
    h('button', { class: 'btn block left', onclick: go(() => shareFile(`jabbynator-backup-${k}.json`, JSON.stringify(state), 'application/json')) },
      h('span', { class: 'grow' }, h('div', {}, '🗄 Komplette Sicherung'), h('div', { class: 'small muted' }, 'Alles in einer Datei, zum Wiederherstellen')))));
}

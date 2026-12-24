// Auswertungen: Wochenrückblick, Muskelgruppen, Stillstand-Erkennung, Körpermaße.
import * as S from './store.js';
import { gate, released } from './safety-gate.js';
import { state, save, dayKey, history, workingSets } from './store.js';
import * as F from './nutrition.js';
import { h, openSheet, askNumber, lineChart, fmtDate } from './ui.js';
import * as EXDB from './exercise-db.js';
import { AZM_COACH_UI } from './n2-dev-config.js';

let rerender = () => {};
export const setRerender = (fn) => { rerender = fn; };
const r0 = (x) => Math.round(x || 0);
const fmt1 = (x) => (Math.round(x * 10) / 10).toLocaleString('de-DE');

// ---------- Muskelgruppen ----------
export const MUSCLES = [
  ['chest', 'Brust'], ['back', 'Rücken'], ['shoulders', 'Schultern'], ['biceps', 'Bizeps'], ['triceps', 'Trizeps'],
  ['quads', 'Beine vorne'], ['hams', 'Beine hinten'], ['glutes', 'Po'], ['calves', 'Waden'], ['abs', 'Bauch'],
];
// Reihenfolge wichtig: spezifische Regeln zuerst. Werte: Hauptmuskel(n), danach Nebenmuskeln mit halber Wertung.
const RULES = [
  [/shrug|nacken/i, ['back'], []],
  [/crunch|bauch|beinheben|leg raise|plank|sit.?up|russian|ab.?roll|knee raise|hollow/i, ['abs'], []],
  [/wade|calf/i, ['calves'], []],
  [/hip.?thrust|glute|kickback.*(po|bein|glute)|po\b|abduktor|abduct/i, ['glutes'], ['hams']],
  [/beinbeuger|leg curl|rumänisch|romanian|rdl|kreuzheben gestreckt|stiff/i, ['hams'], ['glutes']],
  [/beinstrecker|leg extension/i, ['quads'], []],
  [/kniebeuge|squat|beinpresse|leg press|ausfallschritt|lunge|hackenschmidt|hack|step.?up|bulgar/i, ['quads'], ['glutes', 'hams']],
  [/kreuzheben|deadlift/i, ['hams', 'back'], ['glutes']],
  [/trizeps|triceps|french|skull|dips|pushdown|kickback|overhead ext/i, ['triceps'], []],
  [/bizeps|biceps|curl|scott|preacher|hammer/i, ['biceps'], []],
  [/seitheben|lateral|frontheben|front raise|reverse fly|butterfly reverse|face.?pull|schulter|shoulder|military|arnold|overhead press|nackendrücken|kopf/i, ['shoulders'], ['triceps']],
  [/klimmz[uü]g|pull.?up|\bchin|latzug|\blat\b|rudern|\brow|pullover|(^|[^a-zäöüß])rücken|\bback\b|hyperext|rückenstrecker/i, ['back'], ['biceps']],
  [/bank|bench|brust|chest|fly|butterfly|flys|cable cross|kabelzug.*(brust|cross)|liegestütz|push.?up|dips brust/i, ['chest'], ['triceps', 'shoulders']],
];
export function musclesOf(e) {
  if (!e || e.type === 'cardio') return { main: [], side: [] };
  if (e.muscles) return { main: e.muscles, side: [] };
  // P1: Katalogübungen (Bild azm:NN oder exakter Name) aus der Exercise Database 2.0 (Entwurf, fachlich ungeprüft).
  // Behebt u. a. Bankdrücken → Rücken („Bankdrücken“ enthält „rücken“), Adduktoren-Maschine → Rücken, Klimmzüge ohne Zuordnung.
  const r = EXDB.resolveUserExercise(e);
  if (r.status === 'resolved' && r.exerciseId) return EXDB.statsGroups(EXDB.byId(r.exerciseId));
  for (const [re, main, side] of RULES) if (re.test(e.name)) return { main, side };
  return { main: [], side: [] };
}

function weekStart(d = new Date()) {
  const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - S.weekdayIndex(x)); return x;
}
const inRange = (t, from, to) => t >= from.getTime() && t < to.getTime();

export function muscleSets(from, to) {
  const out = Object.fromEntries(MUSCLES.map(([k]) => [k, 0]));
  let unknown = 0;
  for (const s of state.sessions) {
    if (!inRange(s.start, from, to)) continue;
    for (const en of s.entries) {
      const e = state.exercises[en.exId];
      const n = workingSets(en).length;
      if (!n || !e) continue;
      const m = musclesOf(e);
      if (!m.main.length) { if (e.type !== 'cardio') unknown += n; continue; }
      m.main.forEach((k) => { out[k] += n; });
      m.side.forEach((k) => { out[k] += n / 2; });
    }
  }
  return { sets: out, unknown };
}

export function musclesCard() {
  const to = new Date(); to.setHours(24, 0, 0, 0);
  const from = new Date(to); from.setDate(from.getDate() - 7);
  const { sets, unknown } = muscleSets(from, to);
  const total = Object.values(sets).reduce((a, b) => a + b, 0);
  const card = h('div', { class: 'card stack' }, h('h2', {}, '💪 Muskelgruppen (7 Tage)'));
  if (!total) { card.append(h('p', { class: 'muted small' }, 'Nach deinen ersten Trainings siehst du hier, wie viele Sätze jede Muskelgruppe pro Woche bekommt.')); return card; }
  const max = Math.max(20, ...Object.values(sets));
  MUSCLES.forEach(([k, label]) => {
    const v = sets[k];
    const cls = v < 6 ? 'low' : v > 22 ? 'high' : 'good';
    card.append(h('div', { class: 'mg-row' },
      h('span', { class: 'mg-l' }, label),
      h('div', { class: 'mg-bar' }, h('div', { class: 'mg-zone' }), h('div', { class: `mg-fill ${cls}`, style: `width:${Math.min(100, (v / max) * 100)}%` })),
      h('span', { class: 'mg-v' }, fmt1(v))));
  });
  const low = MUSCLES.filter(([k]) => sets[k] < 6 && k !== 'calves').map(([, l]) => l);
  card.append(h('p', { class: 'small muted' }, 'Grün = etwa 6 bis 22 Arbeitssätze pro Woche, ein üblicher Bereich für Muskelaufbau. Nebenmuskeln zählen halb. Die Muskelzuordnung der Übungen ist noch nicht fachlich geprüft.'));
  if (low.length) card.append(h('p', { class: 'small' }, `Wenig trainiert: ${low.join(', ')}.`));
  if (unknown) card.append(h('p', { class: 'small muted' }, `${unknown} Sätze konnte die App keiner Muskelgruppe zuordnen.`));
  return card;
}

// ---------- Stillstand ----------
/** Stillstand: 3 Trainings hintereinander ohne Verbesserung (schwerstes Gewicht und Wdh. damit). */
export function plateau(exId) {
  const e = state.exercises[exId];
  if (!e || e.type !== 'weight') return null;
  const hist = S.refHistory(exId).slice(0, 4);
  if (hist.length < 4) return null;
  const score = (en) => { const ws = workingSets(en); const w = Math.max(...ws.map((s) => s.w || 0)); const r = Math.max(...ws.filter((s) => (s.w || 0) === w).map((s) => s.r)); return { w, r, vol: ws.reduce((a, s) => a + (s.w || 0) * s.r, 0) }; };
  const [a, b, c, base] = hist.map((x) => score(x.entry));
  const better = (x, y) => x.w > y.w || (x.w === y.w && x.r > y.r) || x.vol > y.vol * 1.03;
  if ([a, b, c].some((x) => better(x, base))) return null;
  return { since: hist[3].date, w: base.w, r: base.r };
}

export function plateauTips(e, p) {
  // P0.1b.2: Die Stillstand-Erkennung ist eine neutrale Leistungsbeschreibung. Individuelle kg-Vorschläge und
  // Übungswechsel-Empfehlungen sind Belastungsempfehlungen (auto_load_progression) und erscheinen nur mit Freigabe.
  if (!released(gate(state, 'insights.plateauTips'))) {
    return h('div', { class: 'card stack plateau', 'data-code': 'PLATEAU_NEUTRAL' },
      h('h2', {}, '⏸ Stillstand erkannt'),
      h('p', { class: 'small' }, `Seit ${fmtDate(p.since)} hat sich dein bester Satz bei ${e.name} nicht verbessert (${fmt1(p.w)} kg × ${p.r}).`),
      h('p', { class: 'small muted' }, 'Das ist eine Beschreibung deiner erfassten Werte, keine Empfehlung. Automatische Trainingsempfehlungen sind derzeit nicht verfügbar.'));
  }
  return h('div', { class: 'card stack plateau' },
    h('h2', {}, '⏸ Stillstand erkannt'),
    h('p', { class: 'small' }, `Seit ${fmtDate(p.since)} bist du bei ${e.name} nicht stärker geworden (${fmt1(p.w)} kg × ${p.r}). Das ist normal und lässt sich lösen. Probier eins davon:`),
    h('ol', { class: 'steps small' },
      h('li', {}, `Eine leichtere Woche: rund 10 % weniger Gewicht (${fmt1(Math.round(p.w * 0.9 / 2.5) * 2.5)} kg), danach wieder normal steigern.`),
      h('li', {}, 'Wiederholungen statt Gewicht: erst bei allen Sätzen 2 Wiederholungen mehr schaffen, dann erhöhen.'),
      h('li', {}, 'Für 4 bis 6 Wochen eine ähnliche Übung nehmen (z. B. Kurzhantel statt Langhantel oder Maschine).'),
      h('li', {}, 'Schlaf, Eiweiß und genug Kalorien prüfen, gerade in einer Diät.')));
}

// ---------- Wochenrückblick ----------
let reviewOffset = 0;
export function weekReviewCard({ compact = false } = {}) {
  const from = weekStart(); from.setDate(from.getDate() + reviewOffset * 7);
  const to = new Date(from); to.setDate(to.getDate() + 7);
  const now = new Date();
  const sessions = state.sessions.filter((s) => inRange(s.start, from, to));
  let planned = 0;
  for (let d = new Date(from); d < to && d <= now; d.setDate(d.getDate() + 1)) if (S.planFor(d)) planned++;
  let sets = 0; let vol = 0; let minutes = 0;
  const prs = [];
  for (const s of sessions) {
    for (const en of s.entries) {
      const ws = workingSets(en);
      sets += ws.length;
      vol += ws.reduce((a, x) => a + (x.w || 0) * x.r, 0);
      if (en.cardio && en.cardio.done) minutes += en.cardio.min || 0;
      const e = state.exercises[en.exId];
      if (!e || e.type !== 'weight' || !ws.length) continue;
      const top = Math.max(...ws.map((x) => x.w || 0));
      const before = history(en.exId).filter((x) => x.date < from.getTime());
      const prevTop = Math.max(0, ...before.flatMap((x) => workingSets(x.entry).map((y) => y.w || 0)));
      if (before.length && top > prevTop && !prs.some((p) => p.name === e.name)) prs.push({ name: e.name, w: top, prev: prevTop });
    }
  }
  // Ernährung
  const n = F.N();
  const days = {};
  for (const en of n.log || []) {
    if (en.deleted || !inRange(new Date(en.date + 'T12:00').getTime(), from, to)) continue;
    const t = F.totals(en.items, en.factor);
    const d = days[en.date] || (days[en.date] = { kcal: 0, protein: 0 });
    d.kcal += t.kcal; d.protein += t.protein;
  }
  const dayVals = Object.values(days);
  const avg = (k) => (dayVals.length ? dayVals.reduce((a, d) => a + d[k], 0) / dayVals.length : 0);
  // Gewicht
  const bw = state.bodyweight.filter((b) => inRange(new Date(b.date + 'T12:00').getTime(), from, to));
  const prevBw = state.bodyweight.filter((b) => new Date(b.date + 'T12:00') < from).pop();
  const bwNow = bw.length ? bw[bw.length - 1].kg : null;
  const bwRef = prevBw ? prevBw.kg : bw.length > 1 ? bw[0].kg : null;
  const plateaus = Object.values(state.exercises).filter((e) => plateau(e.id)).map((e) => e.name);

  const title = reviewOffset === 0 ? 'Diese Woche' : reviewOffset === -1 ? 'Letzte Woche' : `Woche ab ${fmtDate(from)}`;
  const stat = (v, l) => h('div', { class: 'stat' }, h('strong', {}, v), h('span', { class: 'muted small' }, l));
  const t = n.targets;
  const card = h('div', { class: 'card stack' },
    h('div', { class: 'row between' },
      compact ? null : h('button', { class: 'btn icon', onclick: () => { reviewOffset--; rerender(); } }, '‹'),
      h('h2', { class: compact ? '' : 'grow center' }, `📊 ${compact ? 'Wochenrückblick' : title}`),
      compact ? h('a', { class: 'small muted', href: '#/progress' }, 'Mehr ›') : h('button', { class: 'btn icon', disabled: reviewOffset >= 0, onclick: () => { reviewOffset++; rerender(); } }, '›')),
    h('div', { class: 'stats' },
      stat(`${sessions.length}${planned ? ` / ${planned}` : ''}`, 'Trainings'),
      stat(r0(sets), 'Arbeitssätze'),
      stat(vol >= 1000 ? `${fmt1(vol / 1000)} t` : `${r0(vol)} kg`, 'bewegt')),
    dayVals.length ? h('div', { class: 'stats' },
      stat(`${r0(avg('kcal'))}`, `kcal/Tag${t ? ` (Ziel ${t.kcal})` : ''}`),
      stat(`${r0(avg('protein'))} g`, `Eiweiß/Tag${t ? ` (Ziel ${t.protein})` : ''}`),
      stat(`${dayVals.length}`, 'Tage erfasst')) : null,
    reviewOffset === 0 || compact ? h('p', { class: 'small' }, `🔥 Serie: ${S.streak()} ${S.streak() === 1 ? 'Training' : 'Trainings'} in Folge`) : null,
    bwNow != null ? h('p', { class: 'small' }, `⚖️ Gewicht: ${fmt1(bwNow)} kg${bwRef != null ? ` (${bwNow - bwRef >= 0 ? '+' : ''}${fmt1(bwNow - bwRef)} kg)` : ''}`) : null,
    minutes ? h('p', { class: 'small' }, `🏃 Cardio: ${r0(minutes)} Minuten`) : null,
    prs.length ? h('div', { class: 'stack' }, h('div', { class: 'small strong' }, '🏆 Neue Bestwerte'),
      prs.slice(0, compact ? 3 : 10).map((p) => h('div', { class: 'small' }, `${p.name}: ${fmt1(p.w)} kg (vorher ${fmt1(p.prev)} kg)`))) : null,
    !compact && plateaus.length ? h('p', { class: 'small' }, `⏸ Stillstand bei: ${plateaus.join(', ')}. Tipps findest du in der jeweiligen Übung.`) : null,
    !sessions.length && !dayVals.length ? h('p', { class: 'small muted' }, 'In dieser Woche wurde noch nichts erfasst.') : null);
  return card;
}

/** Am Sonntag und Montag den Rückblick auf der Startseite zeigen (Montag: letzte Woche). */
export function homeReview() {
  // Mit Coach ersetzt durch den Wochenrückblick des Coaches (js/azm-coach-cards.js, einmal pro Woche, ohne Gewicht).
  if (AZM_COACH_UI) return null;
  const wd = S.weekdayIndex();
  if (wd !== 6 && wd !== 0) return null;
  const keep = reviewOffset;
  reviewOffset = wd === 0 ? -1 : 0;
  const card = weekReviewCard({ compact: true });
  reviewOffset = keep;
  return card;
}

// ---------- Körpermaße ----------
export const MEASURES = [['waist', 'Bauch'], ['chest', 'Brust'], ['arm', 'Oberarm'], ['thigh', 'Oberschenkel'], ['hips', 'Hüfte']];
let measureSel = 'waist';

export function measuresCard() {
  const list = state.measures || [];
  const pts = list.filter((m) => m[measureSel] != null).map((m) => ({ x: new Date(m.date + 'T12:00').getTime(), y: m[measureSel] }));
  const last = list[list.length - 1];
  return h('div', { class: 'card stack' },
    h('div', { class: 'row between' }, h('h2', {}, '📏 Körpermaße'), h('button', { class: 'btn small', onclick: enterMeasures }, 'Eintragen')),
    h('div', { class: 'chips' }, MEASURES.map(([k, l]) => h('button', { class: `chip ${measureSel === k ? 'sel' : ''}`, onclick: () => { measureSel = k; rerender(); } }, l))),
    pts.length ? lineChart(pts, { unit: 'cm' }) : h('p', { class: 'muted small' }, list.length ? 'Für dieses Maß gibt es noch keinen Wert.' : 'Miss am besten morgens, an derselben Stelle, Maßband locker anlegen. Einmal pro Woche reicht.'),
    last ? h('p', { class: 'small muted' }, `Zuletzt ${fmtDate(last.date + 'T12:00')}: ` + MEASURES.filter(([k]) => last[k] != null).map(([k, l]) => `${l} ${fmt1(last[k])} cm`).join(' · ')) : null);
}

function enterMeasures() {
  const k = dayKey();
  state.measures = state.measures || [];
  const prev = state.measures[state.measures.length - 1] || {};
  const cur = state.measures.find((m) => m.date === k) || { date: k };
  openSheet('Körpermaße heute', (close) => {
    const rows = h('div', { class: 'stack' });
    const draw = () => rows.replaceChildren(...MEASURES.map(([key, label]) => h('button', { class: 'list-row plain left', onclick: () => askNumber(`${label} (cm)`, cur[key] ?? prev[key] ?? null, (v) => {
      if (v == null || v === 0) delete cur[key]; else cur[key] = v;
      setTimeout(() => { enterAgain(); }, 0);
    }, { unit: 'cm' }) }, h('span', { class: 'grow' }, label), h('strong', {}, cur[key] != null ? `${fmt1(cur[key])} cm` : '–'), h('span', { class: 'muted' }, ' ✎'))));
    const enterAgain = () => openSheet('Körpermaße heute', (c2) => body(c2));
    const body = (c) => { draw(); return h('div', { class: 'stack' }, h('p', { class: 'small muted' }, 'Antippen und Wert eintragen. Leer lassen, was du nicht misst.'), rows,
      h('button', { class: 'btn primary block', onclick: () => {
        state.measures = state.measures.filter((m) => m.date !== k);
        if (MEASURES.some(([key]) => cur[key] != null)) state.measures.push(cur);
        state.measures.sort((a, b) => a.date.localeCompare(b.date));
        save(); c(); rerender();
      } }, 'Speichern')); };
    return body(close);
  });
}

// AZM 2.0 Coach – Vorschläge dort, wo sie hingehören (kein eigener Coach-Bereich):
//  * Startseite: Wochenrückblick (einmal pro Woche, ausblendbar) und verpasste Einheit nachholen (nur nach Bestätigung).
//  * Training: „Weniger Zeit heute“ (20/30/45 Min) und ein Stillstand-Vorschlag direkt an der Übung (übernehmen/überspringen).
// Die Logik steckt rein und getestet in js/azm-coach/ (stagnation.js, time-budget.js, week-review.js); hier nur Daten
// sammeln, anzeigen und nach Bestätigung anwenden. Der gespeicherte Plan bleibt immer unverändert. Nur mit AZM_COACH_UI.
// Safety: bei einer aktuellen Sicherheitsmeldung erscheint nichts; gemeldete Beschwerden im heutigen Check-in → kein Vorschlag;
// vorgeschlagen wird nie eine höhere Last.
import * as S from './store.js';
import * as SG from './safety-gate.js';
import * as EXDB from './exercise-db.js';
import * as F from './nutrition.js';
import * as CO from './azm-coach/index.js';
import { AZM_COACH_UI } from './n2-dev-config.js';
import { state, save, dayKey, workingSets } from './store.js';
import { h, openSheet, toast, fmtKg } from './ui.js';

const isObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
const st = () => /** @type {any} */ (state);
const on = () => AZM_COACH_UI === true;
const noop = () => {};
/** @param {string} k */
const dateOf = (k) => new Date(k + 'T12:00:00');
/** Gespeicherte Coach-Entscheidungen (geräteweit, mit dem App-Zustand synchronisiert). */
function mem() {
  const s = st();
  if (!isObj(s.coachCards)) s.coachCards = {};
  const m = s.coachCards;
  for (const k of ['review', 'missed', 'moved', 'stag']) if (!isObj(m[k])) m[k] = {};
  return m;
}
/** Alte Einträge (> 8 Wochen) entfernen. @param {Record<string, any>} o */
function prune(o) {
  const old = CO.addDays(dayKey(), -56);
  for (const k of Object.keys(o)) if (CO.isDate(k) && k < old) delete o[k];
}
const fmtNum = (/** @type {number} */ v, d = 0) => Number(v).toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const weekdayName = (/** @type {string} */ k) => S.WEEKDAYS[CO.weekdayOf(k)];
const shortDate = (/** @type {string} */ k) => dateOf(k).toLocaleDateString('de-DE', { day: 'numeric', month: 'short' });

/** Erfasste Einheiten als einfache Liste (alle Trainingsarten, auch Boxen). */
function sessionList() {
  return (Array.isArray(st().sessions) ? st().sessions : []).filter((/** @type {any} */ s) => s && typeof s.start === 'number').map((/** @type {any} */ s) => ({
    date: dayKey(s.start), name: s.dayName || 'Training', box: !!s.box,
    sets: (Array.isArray(s.entries) ? s.entries : []).flatMap((/** @type {any} */ e) => {
      const exo = st().exercises && st().exercises[e.exId];
      if (!exo || exo.type === 'cardio') return [];
      return workingSets(e).map((/** @type {any} */ w) => ({ exId: e.exId, name: exo.name, w: typeof w.w === 'number' ? w.w : 0, r: w.r }));
    }),
  }));
}
/** Geplante Einheiten (der EINE Plan inkl. Verschiebungen) für n Tage ab from. @param {string} from @param {number} n */
function plannedDays(from, n) {
  /** @type {{date: string, id: string, name: string}[]} */ const out = [];
  for (let k = 0; k < n; k++) {
    const d = CO.addDays(from, k);
    const p = S.planFor(dateOf(d));
    if (p) out.push({ date: d, id: p.id, name: p.name });
  }
  return out;
}
const blocked = () => !on() || !!st().active || !!SG.currentNotice(state);

// ───────────────────────── Startseite: Wochenrückblick ─────────────────────────
/** Kalorien je Tag aus dem Tagebuch (nur erfasste Tage). */
function nutritionDays() {
  try {
    const n = F.N();
    /** @type {Record<string, number>} */ const days = {};
    for (const en of n.log || []) {
      if (!en || en.deleted || !CO.isDate(en.date)) continue;
      days[en.date] = (days[en.date] || 0) + F.totals(en.items, en.factor).kcal;
    }
    const t = isObj(n.targets) && typeof n.targets.kcal === 'number' ? n.targets.kcal : null;
    return { days: Object.entries(days).map(([date, kcal]) => ({ date, kcal })), targetKcal: t };
  } catch (e) { console.error(e); return null; }
}

/** Kompakte Karte „Wochenrückblick“ (Sonntag bzw. erster Besuch danach; einmal pro Woche; ausblendbar).
 * @param {{rerender?: () => void}} [ctx] @returns {HTMLElement|null} */
export function weeklyReviewCard(ctx = {}) {
  try {
    if (blocked()) return null;
    const rerender = ctx.rerender || noop;
    const asOf = dayKey();
    const wk = CO.reviewWeek(asOf);
    const m = mem();
    const due = CO.reviewDue(asOf, m.review[wk.weekStart]);
    if (!due.show) return null;
    const sessions = sessionList();
    const r = /** @type {any} */ (CO.weeklyReview({ weekStart: wk.weekStart, asOf, planned: plannedDays(wk.weekStart, 7), sessions,
      nutrition: nutritionDays(), nextWeek: plannedDays(CO.addDays(wk.weekStart, 7), 7) }));
    if (!r.ok) return null;
    // Nur mit Daten: erfasste Einheiten/Essen in der Woche oder geplante Einheiten bei jemandem, der zuletzt trainiert hat.
    const recent = sessions.some((s) => s.date >= CO.addDays(wk.weekStart, -14) && s.date <= wk.weekEnd);
    if (!r.hasData && !(r.sessions.planned && recent)) return null;
    if (due.firstShow) { m.review[wk.weekStart] = { shownOn: asOf }; prune(m.review); save({ silent: true }); }
    const line = (/** @type {string} */ emo, /** @type {string} */ text, /** @type {string} */ code) => h('div', { class: 'small', 'data-review': code }, `${emo} ${text}`);
    const s = r.sessions;
    const lines = [
      line('🏋️', s.planned ? `Training: ${s.plannedDone} von ${s.planned} geplanten Einheiten${s.done > s.plannedDone ? ` · ${s.done - s.plannedDone} extra` : ''}` : `Training: ${s.done} ${s.done === 1 ? 'Einheit' : 'Einheiten'}`, 'sessions'),
      s.boxing ? line('🥊', `Davon Boxen: ${s.boxing}×`, 'boxing') : null,
      r.volume.kg > 0 ? line(r.volume.trend === 'up' ? '📈' : r.volume.trend === 'down' ? '📉' : '➖', `Bewegt: ${r.volume.kg >= 1000 ? `${fmtNum(r.volume.kg / 1000, 1)} t` : `${fmtNum(r.volume.kg)} kg`}${r.volume.trendPct !== null ? ` (${r.volume.trendPct >= 0 ? '+' : ''}${r.volume.trendPct} % zur Vorwoche)` : ''}`, 'volume') : null,
      r.prs.length ? line('🏆', `Neuer Bestwert: ${r.prs[0].name} ${fmtKg(r.prs[0].w)} kg (vorher ${fmtKg(r.prs[0].prev)} kg)`, 'pr')
        : r.best ? line('🏆', `Bester Satz: ${r.best.name} ${r.best.w > 0 ? `${fmtKg(r.best.w)} kg × ` : ''}${r.best.r}`, 'best') : null,
      r.nutrition ? line('🍽️', r.nutrition.inTarget !== null ? `Essen: ${r.nutrition.inTarget} von ${r.nutrition.loggedDays} erfassten Tagen im Kalorienziel` : `Essen: ${r.nutrition.loggedDays} Tage erfasst`, 'nutrition') : null,
      line('➡️', r.next.length ? `${wk.current ? 'Nächste Woche' : 'Diese Woche'}: ${r.next.length} ${r.next.length === 1 ? 'Einheit' : 'Einheiten'} (${r.next.map((/** @type {any} */ x) => S.WEEKDAYS[CO.weekdayOf(x.date)].slice(0, 2)).join(', ')})` : `${wk.current ? 'Nächste Woche' : 'Diese Woche'}: keine Einheit geplant`, 'next'),
    ].filter(Boolean);
    // Details eingeklappt („Mehr anzeigen“).
    const more = h('div', { class: 'stack', style: 'display:none', 'data-review-more': '1' },
      s.missed.length ? h('div', { class: 'small muted' }, `Ausgelassen: ${s.missed.map((/** @type {string} */ d) => weekdayName(d)).join(', ')}`) : null,
      r.prs.length > 1 ? h('div', { class: 'small' }, `Weitere Bestwerte: ${r.prs.slice(1).map((/** @type {any} */ p) => `${p.name} ${fmtKg(p.w)} kg`).join(' · ')}`) : null,
      r.prs.length && r.best ? h('div', { class: 'small muted' }, `Bester Satz: ${r.best.name} ${r.best.w > 0 ? `${fmtKg(r.best.w)} kg × ` : ''}${r.best.r}`) : null,
      r.volume.prevKg > 0 ? h('div', { class: 'small muted' }, `Vorwoche: ${r.volume.prevKg >= 1000 ? `${fmtNum(r.volume.prevKg / 1000, 1)} t` : `${fmtNum(r.volume.prevKg)} kg`} bewegt`) : null,
      r.next.length ? h('div', { class: 'small muted' }, r.next.map((/** @type {any} */ x) => `${weekdayName(x.date)}: ${x.name}`).join(' · ')) : null,
      h('div', { class: 'small muted' }, 'Bewegt = Gewicht × Wiederholungen aller Arbeitssätze.'));
    const toggle = h('button', { class: 'btn ghost small', 'data-action': 'review-more', onclick: () => { const open = more.style.display === 'none'; more.style.display = open ? '' : 'none'; toggle.textContent = open ? 'Weniger anzeigen' : 'Mehr anzeigen'; } }, 'Mehr anzeigen');
    return h('div', { class: 'card stack', 'data-code': 'COACH_WEEK_REVIEW', 'data-week': wk.weekStart },
      h('div', { class: 'row between' }, h('h2', {}, '📊 Wochenrückblick'), h('span', { class: 'small muted' }, `${shortDate(r.weekStart)} – ${shortDate(r.weekEnd)}`)),
      lines, more,
      h('div', { class: 'row between' }, toggle,
        h('button', { class: 'btn ghost small', 'data-action': 'review-dismiss', onclick: () => { mem().review[wk.weekStart] = { ...(mem().review[wk.weekStart] || {}), dismissed: true }; save(); rerender(); } }, 'Ausblenden')));
  } catch (e) { console.error(e); return null; }
}

// ───────────────────────── Startseite: verpasste Einheit ─────────────────────────
/**
 * Verpasste Einheit dieser Woche nachholen (heute oder nächster freier Tag). Ändert nur nach Tippen auf „nachholen“
 * (S.moveTraining: nur diese Termine, der Plan bleibt); „Nein, danke“ blendet sie aus.
 * @param {{start?: (dayId: string) => any, rerender?: () => void}} [ctx] @returns {HTMLElement|null}
 */
export function missedSessionCard(ctx = {}) {
  try {
    if (blocked()) return null;
    const rerender = ctx.rerender || noop;
    const asOf = dayKey();
    const m = mem();
    const sessions = sessionList();
    const doneOn = new Set(sessions.map((s) => s.date));
    // Nach dem Nachholen auf heute: beim Engine-Plan zeigt die Startkarte den Wochentag-Plan, deshalb hier der Start.
    const movedHere = m.moved[asOf];
    const todayPlan = S.planFor(new Date());
    if (movedHere && todayPlan && !doneOn.has(asOf) && S.planSource() === 'engine' && typeof ctx.start === 'function') {
      return h('div', { class: 'card stack', 'data-code': 'COACH_MOVED_TODAY' },
        h('div', { class: 'small muted' }, `Heute nachgeholt (von ${weekdayName(movedHere)})`), h('h2', {}, todayPlan.name),
        h('button', { class: 'btn primary block', 'data-action': 'moved-start', onclick: () => ctx.start && ctx.start(todayPlan.id) }, 'Training starten'));
    }
    const monday = CO.mondayOf(asOf);
    const n = CO.H_DEV_REVIEW.moveSearchDays.value + CO.diffDays(monday, asOf) + 1;
    const days = Array.from({ length: n }, (_, k) => {
      const d = CO.addDays(monday, k);
      const p = S.planFor(dateOf(d));
      return { date: d, planned: p ? { id: p.id, name: p.name } : null, done: doneOn.has(d) };
    });
    const last = sessions.reduce((a, s) => (s.date > a ? s.date : a), '');
    const ms = /** @type {any} */ (CO.missedSession({ asOf, days, lastSessionDate: last || null, dismissed: Object.keys(m.missed) }));
    if (!ms) return null;
    const move = (/** @type {string} */ to) => {
      // Bestätigung = Tippen auf „nachholen“. Veraltete Anzeige (inzwischen verschoben/erledigt): nichts ändern.
      const cur = S.planFor(dateOf(ms.date));
      if (!cur || cur.id !== ms.planned.id || S.planFor(dateOf(to))) { toast('Nicht übernommen: Die Anzeige war nicht mehr aktuell.'); rerender(); return; }
      S.moveTraining(dateOf(ms.date), dateOf(to));
      const mm = mem(); mm.missed[ms.date] = 'moved'; mm.moved[to] = ms.date; prune(mm.missed); prune(mm.moved); save();
      toast(to === asOf ? `${ms.planned.name}: heute nachholen` : `${ms.planned.name}: auf ${weekdayName(to)} gelegt`);
      rerender();
    };
    return h('div', { class: 'card stack', 'data-code': 'COACH_MISSED', 'data-missed': ms.date },
      h('h2', {}, `📅 ${weekdayName(ms.date)} verpasst`),
      h('p', { class: 'small' }, `${ms.planned.name} ist ausgefallen. Möchtest du die Einheit nachholen? Sonst bleibt alles, wie es ist.`),
      ms.today ? h('button', { class: 'btn primary block', 'data-action': 'missed-today', onclick: () => move(asOf) }, 'Heute nachholen') : null,
      ms.nextFree ? h('button', { class: `btn ${ms.today ? '' : 'primary '}block`, 'data-action': 'missed-next', onclick: () => move(ms.nextFree) }, `Auf ${weekdayName(ms.nextFree)} legen`) : null,
      h('button', { class: 'btn ghost block', 'data-action': 'missed-skip', onclick: () => { const mm = mem(); mm.missed[ms.date] = 'skipped'; prune(mm.missed); save(); rerender(); } }, 'Nein, danke'));
  } catch (e) { console.error(e); return null; }
}

// ───────────────────────── Training: Tagesform aus dem heutigen Check-in ─────────────────────────
/** @returns {{pain: boolean, cautious: boolean}} */
function todayCondition() {
  const t = dayKey();
  const list = (isObj(st().azmEngine) && Array.isArray(st().azmEngine.checkins) ? st().azmEngine.checkins : [])
    .filter((/** @type {any} */ c) => c && c.phase === 'pre' && typeof c.recordedAt === 'string' && dayKey(Date.parse(c.recordedAt)) === t);
  const c = list.length ? list[list.length - 1] : null;
  const a = st().active;
  const form = a && typeof a.form === 'number' ? a.form : null;
  if (!c) return { pain: false, cautious: form !== null && form <= 2 };
  return { pain: c.symptomStatus === 'reported' || c.symptomStatus === 'unsure',
    cautious: ['unusual', 'severe'].includes(c.fatigue) || c.readiness === 'much_lower' || ['easier', 'pause'].includes(c.userIntent) || (form !== null && form <= 2) };
}
/** Übung mit Schmerz-/Verbots-Rückmeldung? @param {any} exo */
const painFeedback = (exo) => { const k = exo ? SG.feedbackKind(exo.feedback) : null; return k === 'pain' || k === 'forbidden'; };
/** Laufende Einheit ohne erledigten Satz? @param {any} s */
const untouched = (s) => Array.isArray(s.entries) && !s.entries.some((/** @type {any} */ e) => workingSets(e).length || (e.cardio && e.cardio.done));

// ───────────────────────── Training: Stillstand an der Übung ─────────────────────────
/** Ähnliche Übung (Katalog-Kante „Abwechslung“), bevorzugt eine, die es in der App schon gibt. @param {any} exo @param {any} s */
function variantFor(exo, s) {
  const cat = EXDB.resolveUserExercise(exo).exerciseId;
  if (!cat) return null;
  const inSession = new Set((s.entries || []).map((/** @type {any} */ e) => e.exId));
  const appEx = /** @type {any[]} */ (Object.values(st().exercises || {}));
  const cands = EXDB.edgesFrom(cat, 'substitution', 'variety').map((/** @type {any} */ e) => EXDB.byId(e.to)).filter((/** @type {any} */ x) => x && EXDB.recommendable(x)).map((/** @type {any} */ x) => {
    const own = appEx.find((a) => EXDB.resolveUserExercise(a).exerciseId === x.exerciseId) || null;
    return { exerciseId: x.exerciseId, name: own ? own.name : x.names.de, own, unit: x.load && x.load.unit };
  }).filter((/** @type {any} */ c) => !(c.own && (inSession.has(c.own.id) || SG.feedbackKind(c.own.feedback))));
  cands.sort((/** @type {any} */ a, /** @type {any} */ b) => (b.own ? 1 : 0) - (a.own ? 1 : 0) || (a.exerciseId < b.exerciseId ? -1 : 1));
  return cands[0] || null;
}

/** Vorschlag für einen Eintrag (oder null). @param {any} s @param {any} e @param {any} exo */
export function stagnationFor(s, e, exo) {
  if (!exo || exo.type === 'cardio' || e.cardio || exo.box || painFeedback(exo)) return null;
  const hist = S.refHistory(e.exId).filter((x) => x.session !== s).slice(0, 8).map((x) => ({ date: x.date, sets: workingSets(x.entry).map((/** @type {any} */ w) => ({ w: w.w, r: w.r, rir: w.rir })) }));
  const stg = CO.detectStagnation(hist);
  if (!stg.stagnant) return null;
  const cond = todayCondition();
  const last = mem().stag[e.exId] || null;
  const days = last && CO.isDate(last.on) ? CO.diffDays(last.on, dayKey()) : null;
  return CO.stagnationSuggestion({ stagnation: stg, plannedReps: e.plan && e.plan.reps, plannedSets: e.plan && e.plan.sets ? e.plan.sets : e.sets.filter((/** @type {any} */ x) => !x.warm).length,
    variant: variantFor(exo, s), lastChoice: last, daysSinceChoice: days, cautious: cond.cautious, blocked: cond.pain });
}

/** @param {any} s @param {any} e @param {any} sug */
function applyStagnation(s, e, sug) {
  const i = s.entries.indexOf(e);
  if (i < 0) return null;
  if (sug.kind === 'reduce') {
    let extra = e.sets.filter((/** @type {any} */ x) => !x.warm).length - sug.toSets;
    for (let k = e.sets.length - 1; k >= 0 && extra > 0; k--) if (!e.sets[k].warm && !e.sets[k].done) { e.sets.splice(k, 1); extra--; }
    e.plan = { ...(e.plan || {}), sets: sug.toSets, rir: sug.rir };
    return e;
  }
  if (sug.kind === 'reps') { e.plan = { ...(e.plan || {}), reps: `${sug.toReps[0]}–${sug.toReps[1]}` }; return e; }
  if (sug.kind === 'swap') {
    const v = sug.variant;
    let exo = v.own || /** @type {any[]} */ (Object.values(st().exercises || {})).find((a) => EXDB.resolveUserExercise(a).exerciseId === v.exerciseId) || null;
    if (!exo) { exo = S.addExercise(v.name, v.unit === 'none' ? 'reps' : 'weight'); if (!exo.exerciseId) exo.exerciseId = v.exerciseId; }
    const p = e.plan || {};
    const n = S.guidedEntry({ exId: exo.id, sets: p.sets || e.sets.length, reps: p.reps || undefined, rir: p.rir || null, restSec: p.restSec ?? null, ss: !!e.ss });
    s.entries[i] = n;
    return n;
  }
  return null;
}

/**
 * Stillstand-Vorschlag direkt an der Übung (nur geführtes Training, vor dem ersten Satz dieser Übung, einmal je Einheit).
 * @param {any} e Eintrag @param {any} exo App-Übung @param {() => void} [rerender] @returns {HTMLElement|null}
 */
export function stagnationHint(e, exo, rerender = noop) {
  try {
    const s = st().active;
    if (!on() || !s || !s.guided || SG.currentNotice(state) || !Array.isArray(s.entries) || !s.entries.includes(e)) return null;
    const decided = isObj(s.coachStag) ? s.coachStag : {};
    if (decided[e.id]) return decided[e.id].choice === 'accept' && decided[e.id].text ? h('div', { class: 'small muted', 'data-code': 'COACH_STAG_APPLIED' }, `✓ ${decided[e.id].text}`) : null;
    if (workingSets(e).length) return null;
    const sug = /** @type {any} */ (stagnationFor(s, e, exo));
    if (!sug) return null;
    const decide = (/** @type {'accept'|'skip'} */ choice) => {
      const a = st().active;
      if (a !== s || !s.entries.includes(e) || workingSets(e).length) { toast('Nicht übernommen: Die Anzeige war nicht mehr aktuell.'); rerender(); return; }
      const target = choice === 'accept' ? applyStagnation(s, e, sug) : e;
      if (!target) { rerender(); return; }
      s.coachStag = { ...(isObj(s.coachStag) ? s.coachStag : {}), [target.id]: { choice, kind: sug.kind, text: choice === 'accept' ? `${sug.title} (nur heute)` : null } };
      const m = mem(); m.stag[e.exId] = { kind: sug.kind, choice, on: dayKey() };
      save();
      if (choice === 'accept') toast('Übernommen – gilt nur für heute.');
      rerender();
    };
    return h('div', { class: 'card stack coach-hint', 'data-code': 'COACH_STAGNATION', 'data-kind': sug.kind },
      h('div', { class: 'strong' }, `💡 ${sug.title}`),
      h('p', { class: 'small' }, sug.text),
      h('div', { class: 'row gap' },
        h('button', { class: 'btn primary small', 'data-action': 'stag-accept', onclick: () => decide('accept') }, 'Übernehmen'),
        h('button', { class: 'btn ghost small', 'data-action': 'stag-skip', onclick: () => decide('skip') }, 'Überspringen')));
  } catch (err) { console.error(err); return null; }
}

// ───────────────────────── Training: Weniger Zeit heute ─────────────────────────
/** Rolle eines Eintrags: Engine-Plan (main/secondary/accessory), sonst Bewegungsmuster aus dem Katalog. @param {any} e @param {any} exo */
function roleOf(e, exo) {
  if (!exo || exo.type === 'cardio' || e.cardio) return 'accessory';
  const cat = EXDB.resolveUserExercise(exo).exerciseId;
  const plan = isObj(st().azmEngine) && isObj(st().azmEngine.plan) && Array.isArray(st().azmEngine.plan.sessions) ? st().azmEngine.plan : null;
  if (plan && cat) for (const ps of plan.sessions) for (const x of ps.exercises || []) if (String(x.exerciseId || '').replace(/^sim\./, '') === cat && x.role) return x.role;
  const rec = cat ? EXDB.byId(cat) : null;
  return CO.roleOfPattern(rec && rec.movement ? rec.movement.primaryPattern : null) || 'secondary';
}
/** @param {any} s */
function timeItems(s) {
  return s.entries.map((/** @type {any} */ e) => {
    const exo = st().exercises && st().exercises[e.exId];
    const cardioMin = e.cardio ? (Number(String((e.targets || [])[0] || '').match(/\d+/)?.[0]) || CO.H_DEV_TIME.defaultCardioMin.value) : null;
    return { key: e.id, name: exo ? exo.name : 'Übung', role: roleOf(e, exo), sets: e.cardio ? 1 : e.sets.filter((/** @type {any} */ x) => !x.warm).length,
      restSec: (e.plan && e.plan.restSec) || (exo && exo.rest) || (st().settings && st().settings.defaultRest) || null, cardioMin };
  });
}

/** @param {any} s @param {any} res */
function applyTime(s, res) {
  const removed = []; const trimmed = [];
  for (const c of res.changes) {
    const i = s.entries.findIndex((/** @type {any} */ e) => e.id === c.key);
    if (i < 0) continue;
    const e = s.entries[i];
    if (c.kind === 'sets') {
      const cut = [];
      let extra = e.sets.filter((/** @type {any} */ x) => !x.warm).length - c.to;
      for (let k = e.sets.length - 1; k >= 0 && extra > 0; k--) if (!e.sets[k].warm && !e.sets[k].done) { cut.unshift(e.sets.splice(k, 1)[0]); extra--; }
      if (e.plan) e.plan = { ...e.plan, sets: c.to };
      trimmed.push({ entryId: e.id, sets: cut, planSets: c.from });
    }
  }
  for (const c of res.changes) {
    if (c.kind !== 'drop') continue;
    const i = s.entries.findIndex((/** @type {any} */ e) => e.id === c.key);
    if (i < 0) continue;
    const prevSs = i > 0 && !!s.entries[i - 1].ss;
    if (prevSs) s.entries[i - 1].ss = false;
    removed.push({ index: i, entry: s.entries.splice(i, 1)[0], prevSs, prevId: i > 0 ? s.entries[i - 1].id : null });
  }
  s.coachTime = { budget: res.budget, before: res.minutesBefore, after: res.minutesAfter, removed, trimmed };
}
/** @param {any} s */
function undoTime(s) {
  const t = s.coachTime;
  if (!isObj(t)) return;
  for (const r of (t.removed || []).slice().reverse()) {
    const at = r.prevId ? s.entries.findIndex((/** @type {any} */ e) => e.id === r.prevId) + 1 : 0;
    if (r.prevSs && at > 0) s.entries[at - 1].ss = true;
    s.entries.splice(Math.max(0, Math.min(at, s.entries.length)), 0, r.entry);
  }
  for (const tr of t.trimmed || []) {
    const e = s.entries.find((/** @type {any} */ x) => x.id === tr.entryId);
    if (!e) continue;
    e.sets.push(...tr.sets);
    if (e.plan) e.plan = { ...e.plan, sets: tr.planSets };
  }
  delete s.coachTime;
}

/**
 * „Weniger Zeit heute?“ im geführten Training vor dem ersten Satz; nach Übernahme: was gekürzt wurde, mit „Rückgängig“.
 * @param {any} s laufende Einheit @param {() => void} [rerender] @returns {HTMLElement|null}
 */
export function timeBudgetCard(s, rerender = noop) {
  try {
    if (!on() || !s || s !== st().active || !s.guided || SG.currentNotice(state) || !Array.isArray(s.entries) || !s.entries.length) return null;
    const names = (/** @type {any[]} */ list) => list.map((x) => x.name).join(', ');
    if (isObj(s.coachTime)) {
      const t = s.coachTime;
      const gone = (t.removed || []).map((/** @type {any} */ r) => ({ name: (st().exercises[r.entry.exId] || { name: 'Übung' }).name }));
      return h('div', { class: 'light-banner small stack', 'data-code': 'COACH_TIME_APPLIED', 'data-budget': String(t.budget) },
        h('div', {}, `⏱ Heute gekürzt auf ca. ${t.after} Min (statt ${t.before}).${gone.length ? ` Weggelassen: ${names(gone)}.` : ''}${(t.trimmed || []).length ? ' Weniger Sätze bei einigen Übungen.' : ''} Dein Plan bleibt gleich.`),
        untouched(s) ? h('button', { class: 'btn ghost small', 'data-action': 'time-undo', onclick: () => { if (st().active !== s) return; undoTime(s); save(); rerender(); } }, 'Rückgängig') : null);
    }
    if (!untouched(s)) return null;
    const items = timeItems(s);
    const est = CO.estimateMinutes(items);
    const opts = CO.TIME_OPTIONS.filter((b) => b + 5 <= est);
    if (!opts.length) return null;
    const pick = (/** @type {number} */ b) => {
      const res = /** @type {any} */ (CO.shortenForTime(items, b));
      if (!res.ok || !res.changes.length) { toast('Passt schon in die Zeit.'); return; }
      const drops = res.changes.filter((/** @type {any} */ c) => c.kind === 'drop');
      const sets = res.changes.filter((/** @type {any} */ c) => c.kind === 'sets');
      openSheet(`Heute nur ${b} Min`, (/** @type {() => void} */ close) => h('div', { class: 'stack', 'data-dialog': 'coach-time', 'data-budget': String(b) },
        h('p', { class: 'small' }, `Die Hauptübungen bleiben. So wird gekürzt (ca. ${res.minutesBefore} → ${res.minutesAfter} Min):`),
        drops.length ? h('div', { class: 'small', 'data-time-drop': String(drops.length) }, `Weglassen: ${names(drops)}`) : null,
        sets.map((/** @type {any} */ c) => h('div', { class: 'small', 'data-time-sets': c.key }, `${c.name}: ${c.from} → ${c.to} Sätze`)),
        res.fits ? null : h('p', { class: 'small muted' }, 'Ganz reicht die Zeit nicht – kürzer geht es nur ohne Hauptübungen.'),
        h('p', { class: 'small muted' }, 'Gilt nur heute. Dein Plan bleibt unverändert.'),
        h('button', { class: 'btn primary block', 'data-action': 'time-apply', onclick: () => {
          close();
          if (st().active !== s || !untouched(s)) { toast('Nicht übernommen: Die Anzeige war nicht mehr aktuell.'); rerender(); return; }
          applyTime(s, res); save(); rerender();
        } }, 'Übernehmen'),
        h('button', { class: 'btn ghost block', onclick: () => close() }, 'Abbrechen')));
    };
    return h('div', { class: 'card stack', 'data-code': 'COACH_TIME', 'data-estimate': String(est) },
      h('div', { class: 'row between' }, h('strong', {}, '⏱ Wenig Zeit heute?'), h('span', { class: 'small muted' }, `geplant ca. ${est} Min`)),
      h('div', { class: 'chips' }, opts.map((b) => h('button', { class: 'chip', 'data-time': String(b), onclick: () => pick(b) }, `Nur ${b} Min`))));
  } catch (err) { console.error(err); return null; }
}

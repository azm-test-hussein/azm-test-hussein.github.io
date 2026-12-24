// AZM 2.0 Coach – Wochenrückblick und verpasste Einheiten. Rein und deterministisch: Stichtag (asOf) und alle Daten kommen
// von außen (Kalendertage 'YYYY-MM-DD', Wochenstart Montag). Kein DOM, kein Netz, keine KI. Regeln = Produkt-Heuristik (H_DEV).

export const H_DEV_REVIEW = Object.freeze({
  kcalTolerancePct: Object.freeze({ value: 10, status: 'H_DEV', note: 'Tag gilt als „im Ziel“, wenn kcal höchstens so viele Prozent vom Ziel abweichen.' }),
  activeWindowDays: Object.freeze({ value: 14, status: 'H_DEV', note: 'Verpasste Einheiten nur anbieten, wenn in diesem Zeitraum trainiert wurde.' }),
  moveSearchDays: Object.freeze({ value: 6, status: 'H_DEV', note: 'So viele Tage nach heute wird ein freier Tag gesucht.' }),
});

const DAY = 864e5;
const isObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (/** @type {any} */ v) => typeof v === 'number' && Number.isFinite(v);
export const isDate = (/** @type {any} */ d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d + 'T00:00:00Z'));
/** @param {string} d @param {number} n */
export const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
/** Wochentag 0 = Montag. @param {string} d */
export const weekdayOf = (d) => (new Date(Date.parse(d + 'T00:00:00Z')).getUTCDay() + 6) % 7;
/** Montag der Woche. @param {string} d */
export const mondayOf = (d) => addDays(d, -weekdayOf(d));
/** Tage von a bis b. @param {string} a @param {string} b */
export const diffDays = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY);

/**
 * Welche Woche ist für den Rückblick fällig? Sonntag → die laufende Woche, sonst die Woche davor.
 * @param {string} asOf @returns {{weekStart: string, weekEnd: string, current: boolean}}
 */
export function reviewWeek(asOf) {
  const wd = weekdayOf(asOf);
  const weekStart = wd === 6 ? mondayOf(asOf) : addDays(mondayOf(asOf), -7);
  return { weekStart, weekEnd: addDays(weekStart, 6), current: wd === 6 };
}

/**
 * Einmal pro Woche zeigen: am ersten geöffneten Tag ab Sonntag (für die jeweilige Woche), danach nicht mehr; ausgeblendet = nie.
 * mark = gespeicherter Zustand für diese Woche ({ shownOn?, dismissed? }) oder null.
 * @param {string} asOf @param {any} mark @returns {{show: boolean, firstShow: boolean}}
 */
export function reviewDue(asOf, mark) {
  const m = isObj(mark) ? mark : {};
  if (m.dismissed === true) return { show: false, firstShow: false };
  if (!isDate(m.shownOn)) return { show: true, firstShow: true };
  return { show: m.shownOn === asOf, firstShow: false };
}

/** Bester Satz nach geschätzter Leistung (Epley; nur zum Vergleichen, keine Vorgabe). @param {number} w @param {number} r */
const setScore = (w, r) => (w > 0 ? w * (1 + r / 30) : r);

/**
 * Wochenrückblick.
 * input = { weekStart, asOf, planned: [{date, name}] (geplante Einheiten der Woche laut Plan),
 *   sessions: [{date, name?, box?: boolean, sets: [{exId, name, w, r}]}] (alle Einheiten, auch frühere – für Vorwoche und Bestwerte),
 *   nutrition?: { days: [{date, kcal}], targetKcal? }, nextWeek?: [{date, name}] }
 * @param {any} input
 */
export function weeklyReview(input) {
  const i = isObj(input) ? input : {};
  if (!isDate(i.weekStart)) return Object.freeze({ ok: false, code: 'WEEK_INVALID' });
  const from = i.weekStart; const to = addDays(from, 7); const prevFrom = addDays(from, -7);
  const inWeek = (/** @type {string} */ d, /** @type {string} */ a, /** @type {string} */ b) => isDate(d) && d >= a && d < b;
  const all = (Array.isArray(i.sessions) ? i.sessions : []).filter((s) => isObj(s) && isDate(s.date));
  const week = all.filter((s) => inWeek(s.date, from, to));
  const prev = all.filter((s) => inWeek(s.date, prevFrom, from));
  const sets = (/** @type {any} */ s) => (Array.isArray(s.sets) ? s.sets : []).filter((x) => isObj(x) && num(x.r) && x.r > 0);
  const volume = (/** @type {any[]} */ list) => Math.round(list.reduce((a, s) => a + sets(s).reduce((b, x) => b + (num(x.w) ? x.w : 0) * x.r, 0), 0));
  const planned = (Array.isArray(i.planned) ? i.planned : []).filter((p) => isObj(p) && inWeek(p.date, from, to));
  const doneDays = new Set(week.map((s) => s.date));
  const plannedDone = planned.filter((p) => doneDays.has(p.date)).length;
  const vol = volume(week); const prevVol = volume(prev);
  const trendPct = prevVol > 0 ? Math.round(((vol - prevVol) / prevVol) * 100) : null;
  // Bester Satz der Woche und neue Bestwerte (schwerstes Gewicht über allem davor).
  /** @type {any} */ let best = null;
  /** @type {Map<string, any>} */ const prs = new Map();
  for (const s of week) for (const x of sets(s)) {
    const w = num(x.w) ? x.w : 0;
    const sc = setScore(w, x.r);
    if (!best || sc > best.score) best = { exId: x.exId, name: x.name, w, r: x.r, date: s.date, score: sc };
    if (w > 0 && typeof x.exId === 'string') {
      const before = all.filter((o) => o.date < from).flatMap((o) => sets(o)).filter((y) => y.exId === x.exId);
      const prevTop = before.length ? Math.max(...before.map((y) => (num(y.w) ? y.w : 0))) : null;
      if (prevTop !== null && w > prevTop && (!prs.has(x.exId) || prs.get(x.exId).w < w)) prs.set(x.exId, { exId: x.exId, name: x.name, w, prev: prevTop });
    }
  }
  const n = isObj(i.nutrition) ? i.nutrition : null;
  let nutrition = null;
  if (n && Array.isArray(n.days)) {
    const days = n.days.filter((d) => isObj(d) && inWeek(d.date, from, to) && num(d.kcal) && d.kcal > 0);
    const t = num(n.targetKcal) && n.targetKcal > 0 ? n.targetKcal : null;
    const tol = H_DEV_REVIEW.kcalTolerancePct.value / 100;
    if (days.length) nutrition = Object.freeze({ loggedDays: days.length, inTarget: t ? days.filter((d) => Math.abs(d.kcal - t) <= t * tol).length : null, targetKcal: t });
  }
  const next = (Array.isArray(i.nextWeek) ? i.nextWeek : []).filter((p) => isObj(p) && inWeek(p.date, to, addDays(to, 7)));
  return Object.freeze({
    ok: true, weekStart: from, weekEnd: addDays(from, 6),
    sessions: Object.freeze({ done: week.length, days: doneDays.size, planned: planned.length, plannedDone, boxing: week.filter((s) => s.box === true).length,
      missed: Object.freeze(planned.filter((p) => !doneDays.has(p.date) && (!isDate(i.asOf) || p.date < i.asOf)).map((p) => p.date)) }),
    volume: Object.freeze({ kg: vol, prevKg: prevVol, trendPct, trend: trendPct === null ? 'unknown' : trendPct > 5 ? 'up' : trendPct < -5 ? 'down' : 'flat' }),
    best: best ? Object.freeze({ exId: best.exId, name: best.name, w: best.w, r: best.r, date: best.date }) : null,
    prs: Object.freeze([...prs.values()].sort((a, b) => (a.name < b.name ? -1 : 1))),
    nutrition, next: Object.freeze(next.map((p) => Object.freeze({ date: p.date, name: p.name }))),
    hasData: week.length > 0 || !!nutrition,
  });
}

/**
 * Verpasste Einheit dieser Woche finden und Ziele zum Nachholen anbieten.
 * input = { asOf, days: [{date, planned: {id, name}|null, done: boolean}] (mindestens Montag dieser Woche bis asOf + moveSearchDays),
 *   lastSessionDate?: string|null, dismissed?: string[] (Daten, die nicht mehr angeboten werden) }
 * Ergebnis: null oder { date, planned, today: boolean (heute frei), nextFree: string|null }
 * @param {any} input
 */
export function missedSession(input) {
  const i = isObj(input) ? input : {};
  if (!isDate(i.asOf)) return null;
  if (!isDate(i.lastSessionDate) || diffDays(i.lastSessionDate, i.asOf) > H_DEV_REVIEW.activeWindowDays.value) return null;
  const days = (Array.isArray(i.days) ? i.days : []).filter((d) => isObj(d) && isDate(d.date));
  const byDate = new Map(days.map((d) => [d.date, d]));
  const dismissed = new Set(Array.isArray(i.dismissed) ? i.dismissed : []);
  const monday = mondayOf(i.asOf);
  // Jüngste verpasste Einheit zuerst (gestern vor vorgestern …), nur diese Woche.
  let missed = null;
  for (let d = addDays(i.asOf, -1); d >= monday; d = addDays(d, -1)) {
    const x = byDate.get(d);
    if (x && isObj(x.planned) && !x.done && !dismissed.has(d)) { missed = x; break; }
  }
  if (!missed) return null;
  const free = (/** @type {string} */ d) => { const x = byDate.get(d); return !!x && !isObj(x.planned) && !x.done; };
  const today = free(i.asOf);
  let nextFree = null;
  for (let k = 1; k <= H_DEV_REVIEW.moveSearchDays.value && !nextFree; k++) if (free(addDays(i.asOf, k))) nextFree = addDays(i.asOf, k);
  if (!today && !nextFree) return null;
  return Object.freeze({ date: missed.date, planned: missed.planned, today, nextFree });
}

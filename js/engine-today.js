// Startseite: Was steht laut übernommenem Engine-Plan (state.azmEngine.plan) heute an? Reine Lesefunktion ohne Engine-Import,
// damit die Startseite den Plan zeigen kann, bevor das Engine-Modul geladen ist. Beta-Befund: Start zeigte den alten
// App-Wochenplan, der Coach den Engine-Plan.

/** @type {Record<string, string>} */
export const TYPE_LABEL = { full_a: 'Ganzkörper A', full_b: 'Ganzkörper B', full_c: 'Ganzkörper C', upper_a: 'Oberkörper A', upper_b: 'Oberkörper B', lower_a: 'Unterkörper A', lower_b: 'Unterkörper B', push: 'Drücken', pull: 'Ziehen', legs: 'Beine' };

/** @param {any} s */
export const sessionLabel = (s) => TYPE_LABEL[s.type] || String(s.type || 'Einheit');

/**
 * @param {any} engine state.azmEngine
 * @param {number} wd Wochentag 0 = Montag … 6 = Sonntag
 * @returns {null | { today: any, next: any, nextWeekday: number|null, minutes: (s: any) => number|null }}
 *   null, wenn kein gültiger Plan mit Wochentagen vorliegt (dann gilt der App-Plan).
 */
export function engineToday(engine, wd) {
  const plan = engine && typeof engine === 'object' ? engine.plan : null;
  if (!plan || plan.ok !== true || !Array.isArray(plan.sessions)) return null;
  const sessions = plan.sessions.filter((/** @type {any} */ s) => s && Number.isInteger(s.weekday) && s.weekday >= 0 && s.weekday <= 6);
  if (!sessions.length) return null;
  const today = sessions.find((/** @type {any} */ s) => s.weekday === wd) || null;
  let next = null, nextWeekday = null;
  for (let i = 1; i <= 7 && !next; i++) {
    const d = (wd + i) % 7;
    const s = sessions.find((/** @type {any} */ x) => x.weekday === d);
    if (s) { next = s; nextWeekday = d; }
  }
  const minutes = (/** @type {any} */ s) => {
    const m = s && s.timeline && s.timeline.minutes && s.timeline.minutes.typical;
    return Number.isFinite(m) ? m : null;
  };
  return { today, next, nextWeekday, minutes };
}

// AZM 2.0 Coach – Stillstand aus dem eigenen Verlauf erkennen und EINEN Vorschlag je Übung bilden.
// Rein und deterministisch (kein DOM, kein Netz, keine KI, keine Uhrzeit). Der Vorschlag ändert nur die heutige Einheit und
// erst nach Bestätigung; er schlägt nie eine höhere Last vor (keine Steigerung, keine kg-Angabe).
// Regeln = Produkt-Heuristik (H_DEV, fachlich nicht freigegeben).

export const H_DEV_STAGNATION = Object.freeze({
  minSessions: Object.freeze({ value: 3, status: 'H_DEV', note: 'Mindestens so viele Einheiten in Folge ohne Fortschritt.' }),
  swapAfter: Object.freeze({ value: 5, status: 'H_DEV', note: 'Ab so vielen Einheiten ohne Fortschritt wird eine Variante vorgeschlagen.' }),
  quietDays: Object.freeze({ value: 14, status: 'H_DEV', note: 'Nach einer Entscheidung (übernommen oder übersprungen) so lange nicht erneut fragen.' }),
});

const isObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (/** @type {any} */ v) => typeof v === 'number' && Number.isFinite(v);

/**
 * Kennwerte einer Einheit: schwerstes Gewicht und die meisten Wiederholungen mit diesem Gewicht; RIR-Angaben.
 * @param {{w?: number|null, r?: number|null, rir?: number|null}[]} sets erledigte Arbeitssätze
 */
export function sessionScore(sets) {
  const ws = (Array.isArray(sets) ? sets : []).filter((s) => isObj(s) && num(s.r) && /** @type {number} */ (s.r) > 0);
  if (!ws.length) return null;
  const w = Math.max(...ws.map((s) => (num(s.w) ? /** @type {number} */ (s.w) : 0)));
  const r = Math.max(...ws.filter((s) => (num(s.w) ? s.w : 0) === w).map((s) => /** @type {number} */ (s.r)));
  const rirs = ws.filter((s) => Number.isInteger(s.rir)).map((s) => /** @type {number} */ (s.rir));
  return { w, r, rirKnown: rirs.length, rirZero: rirs.length > 0 && rirs.every((x) => x === 0) };
}

/**
 * Stillstand erkennen. history = Einheiten dieser Übung, NEUESTE zuerst: [{ date, sets }] (nur normale Einheiten, keine
 * leichten Tage). Ergebnis: { stagnant, reason: 'same_load_reps'|'rir_zero'|null, sessions, w, r }.
 * @param {{date?: any, sets: any[]}[]} history
 */
export function detectStagnation(history) {
  const list = (Array.isArray(history) ? history : []).map((x) => (isObj(x) ? sessionScore(x.sets) : null)).filter(Boolean);
  const min = H_DEV_STAGNATION.minSessions.value;
  const none = Object.freeze({ stagnant: false, reason: null, sessions: 0, w: null, r: null });
  if (list.length < min) return none;
  const first = /** @type {any} */ (list[0]);
  // Gleiche Last und gleiche Wiederholungen in Folge (von der neuesten Einheit aus gezählt).
  let same = 1;
  while (same < list.length && /** @type {any} */ (list[same]).w === first.w && /** @type {any} */ (list[same]).r === first.r) same++;
  // Keine Reserve mehr: in den letzten Einheiten jede angegebene RIR = 0.
  let zero = 0;
  while (zero < list.length && /** @type {any} */ (list[zero]).rirZero) zero++;
  if (zero >= min) return Object.freeze({ stagnant: true, reason: 'rir_zero', sessions: zero, w: first.w, r: first.r });
  if (same >= min) return Object.freeze({ stagnant: true, reason: 'same_load_reps', sessions: same, w: first.w, r: first.r });
  return none;
}

/** Wiederholungsbereich aus Text („8–12“, „10“, „12/10/8“) → [min, max] oder null. @param {any} reps */
export function parseReps(reps) {
  const n = String(reps ?? '').match(/\d+/g);
  if (!n) return null;
  const v = n.map(Number).filter((x) => x > 0 && x <= 100);
  return v.length ? [Math.min(...v), Math.max(...v)] : null;
}

/** Neuer Bereich beim Wechsel: wer bisher eher viele Wdh. macht, wechselt auf 6–8, sonst auf 10–12. H_DEV. @param {number} top */
export const switchedRange = (top) => (top > 8 ? [6, 8] : [10, 12]);

/**
 * EINEN Vorschlag bilden.
 * o = { stagnation (detectStagnation), plannedReps?, plannedSets, variant?: { exId?, exerciseId?, name } | null,
 *   lastChoice?: { kind, choice, on } (letzte Entscheidung zu dieser Übung), asOfDays?: Tage seit lastChoice.on,
 *   cautious?: true, wenn die Tagesform heute keine Steigerung erlaubt, blocked?: true bei Schmerz/Sperre }
 * @param {any} o
 */
export function stagnationSuggestion(o) {
  const i = isObj(o) ? o : {};
  const st = isObj(i.stagnation) ? i.stagnation : null;
  if (!st || st.stagnant !== true || i.blocked === true) return null;
  const last = isObj(i.lastChoice) ? i.lastChoice : null;
  if (last && num(i.daysSinceChoice) && i.daysSinceChoice < H_DEV_STAGNATION.quietDays.value) return null;
  const sets = Number.isInteger(i.plannedSets) && i.plannedSets > 0 ? i.plannedSets : 3;
  const reduce = () => (sets <= 2 ? null : Object.freeze({ kind: 'reduce', fromSets: sets, toSets: sets - 1, rir: '1–2',
    title: `Heute ${sets - 1} statt ${sets} Sätze`,
    text: st.reason === 'rir_zero'
      ? `Bei den letzten ${st.sessions} Einheiten war bei jedem Satz keine Wiederholung mehr in Reserve. Heute ein Satz weniger und 1–2 Wiederholungen in Reserve lassen – so erholst du dich besser und kommst wieder voran.`
      : `Seit ${st.sessions} Einheiten gleich. Heute ein Satz weniger und 1–2 Wiederholungen in Reserve – danach geht es oft wieder weiter.`,
    reason: st.reason, sessions: st.sessions }));
  if (st.reason === 'rir_zero' || i.cautious === true) return reduce();
  const range = parseReps(i.plannedReps) || (num(st.r) ? [st.r, st.r] : null);
  const variant = isObj(i.variant) && typeof i.variant.name === 'string' ? i.variant : null;
  const repsTried = !!last && last.kind === 'reps' && last.choice === 'accept';
  if (variant && (st.sessions >= H_DEV_STAGNATION.swapAfter.value || repsTried || !range)) {
    return Object.freeze({ kind: 'swap', variant, title: `Heute ${variant.name} statt dieser Übung`,
      text: `Seit ${st.sessions} Einheiten kein Fortschritt. Eine ähnliche Übung setzt einen neuen Reiz. Gilt nur für heute, dein Plan bleibt gleich.`,
      reason: st.reason, sessions: st.sessions });
  }
  if (range) {
    const to = switchedRange(range[1]);
    if (to[0] === range[0] && to[1] === range[1]) return reduce();
    return Object.freeze({ kind: 'reps', fromReps: range, toReps: to, title: `Heute ${to[0]}–${to[1]} Wiederholungen`,
      text: `Seit ${st.sessions} Einheiten gleich (${num(st.w) && st.w > 0 ? `${String(st.w).replace('.', ',')} kg × ` : ''}${st.r} Wdh.). Ein anderer Wiederholungsbereich bringt oft wieder Fortschritt. Wähle das Gewicht so, dass noch 1–2 Wiederholungen gehen würden.`,
      reason: st.reason, sessions: st.sessions });
  }
  return reduce();
}

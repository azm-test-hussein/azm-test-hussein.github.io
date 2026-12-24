// Apple Health über einen iOS-Kurzbefehl (Shortcut). Eine Web-App kann HealthKit nicht lesen; der Kurzbefehl liest
// Gewicht und Schritte selbst aus Health und öffnet danach eine Adresse wie
//   https://moselbruch.github.io/Jabbynator/#/import?weight=82.4&date=2026-12-24&steps=8000
// Diese Datei prüft die Werte streng (reine Funktionen, ohne DOM). Gespeichert wird erst nach Bestätigung in der App.

export const APP_URL = 'https://moselbruch.github.io/Jabbynator/';
/** Erlaubte Grenzen (Plausibilität, keine medizinische Bewertung). */
export const LIMITS = Object.freeze({ kgMin: 30, kgMax: 300, stepsMax: 100000, maxAgeDays: 31 });
const KNOWN = ['weight', 'steps', 'date'];

/** Adressvorlage für den Kurzbefehl. @param {string} [base] */
export function urlTemplate(base = APP_URL) {
  return `${base}#/import?weight=[Gewicht]&steps=[Schritte]&date=[Datum]`;
}

/** Lokales Datum YYYY-MM-DD. @param {Date} d */
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Gültiges Kalenderdatum YYYY-MM-DD? @param {string} s */
function validDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

/** Gewicht: „82.4“, „82,4“, optional mit „kg“. Höchstens 2 Nachkommastellen. @param {string} raw @returns {number|null} */
export function parseKg(raw) {
  const s = String(raw).trim().replace(/\s*kg$/i, '');
  if (!/^\d{1,3}([.,]\d{1,2})?$/.test(s)) return null;
  const v = Number(s.replace(',', '.'));
  if (!Number.isFinite(v) || v < LIMITS.kgMin || v > LIMITS.kgMax) return null;
  return Math.round(v * 10) / 10;
}

/** Schritte: ganze Zahl („8000“, „8000.0“, „8000,0“) oder mit Tausendertrennzeichen („8.000“, „12.345“). @param {string} raw @returns {number|null} */
export function parseSteps(raw) {
  const s = String(raw).trim();
  let v = null;
  if (/^\d{1,6}$/.test(s)) v = Number(s);
  else if (/^\d{1,3}([.,]\d{3})+$/.test(s)) v = Number(s.replace(/[.,]/g, '')); // Tausenderpunkt („8.000“)
  else if (/^\d{1,6}[.,]0{1,2}$/.test(s)) v = Number(s.split(/[.,]/)[0]); // „8000.0“
  if (v === null || !Number.isInteger(v) || v < 0 || v > LIMITS.stepsMax) return null;
  return v;
}

/**
 * Adresse bzw. Hash zerlegen und streng prüfen. Fehlt das Datum, gilt heute. Ein Datum in der Zukunft oder älter als
 * LIMITS.maxAgeDays ist ungültig. Unbekannte Felder werden gemeldet, aber nicht übernommen.
 * @param {string} hash z. B. '#/import?weight=82.4&steps=8000'
 * @param {Date} [now]
 * @returns {{ ok: boolean, date: string|null, kg: number|null, steps: number|null, errors: string[], ignored: string[] }}
 */
export function parseImport(hash, now = new Date()) {
  const q = String(hash || '').split('?').slice(1).join('?');
  /** @type {URLSearchParams} */
  let p;
  try { p = new URLSearchParams(q); } catch { p = new URLSearchParams(); }
  const errors = [];
  const ignored = [];
  const seen = new Set();
  for (const k of p.keys()) {
    if (!KNOWN.includes(k)) { if (!ignored.includes(k)) ignored.push(k); continue; }
    if (seen.has(k) || p.getAll(k).length > 1) { if (!errors.includes(`${k}:doppelt`)) errors.push(`${k}:doppelt`); }
    seen.add(k);
  }
  const today = ymd(now);
  let date = today;
  if (p.has('date') && p.get('date') !== '') {
    const d = String(p.get('date')).trim().slice(0, 10);
    if (!validDate(d)) { errors.push('date'); date = null; }
    else {
      const age = Math.round((new Date(`${today}T12:00:00`).getTime() - new Date(`${d}T12:00:00`).getTime()) / 864e5);
      if (age < 0 || age > LIMITS.maxAgeDays) { errors.push('date'); date = null; } else date = d;
    }
  }
  let kg = null;
  if (p.has('weight') && p.get('weight') !== '') { kg = parseKg(/** @type {string} */ (p.get('weight'))); if (kg === null) errors.push('weight'); }
  let steps = null;
  if (p.has('steps') && p.get('steps') !== '') { steps = parseSteps(/** @type {string} */ (p.get('steps'))); if (steps === null) errors.push('steps'); }
  if (kg === null && steps === null && !errors.includes('weight') && !errors.includes('steps')) errors.push('empty');
  const ok = !errors.length && date !== null && (kg !== null || steps !== null);
  return { ok, date, kg, steps, errors, ignored };
}

/** Verständliche Fehlertexte. @param {string[]} errors */
export function errorTexts(errors) {
  /** @type {Record<string, string>} */
  const T = {
    weight: `Gewicht ist keine gültige Zahl zwischen ${LIMITS.kgMin} und ${LIMITS.kgMax} kg.`,
    steps: `Schritte sind keine gültige ganze Zahl zwischen 0 und ${LIMITS.stepsMax.toLocaleString('de-DE')}.`,
    date: `Datum fehlt im Format JJJJ-MM-TT, liegt in der Zukunft oder ist älter als ${LIMITS.maxAgeDays} Tage.`,
    empty: 'Es wurden weder Gewicht noch Schritte mitgeschickt.',
  };
  return errors.map((e) => (e.endsWith(':doppelt') ? `„${e.split(':')[0]}“ kommt mehrfach vor.` : T[e] || 'Unbekannter Fehler.'));
}

/**
 * Geprüfte Werte übernehmen (nur nach Bestätigung aufrufen). Gewicht ersetzt einen Eintrag desselben Tages,
 * Schritte ebenso. Gibt zurück, was geändert wurde.
 * @param {any} st App-Zustand @param {{date: string, kg?: number|null, steps?: number|null}} v
 */
export function applyImport(st, v) {
  const out = { kg: false, steps: false };
  if (!st || !v || !validDate(v.date)) return out;
  if (typeof v.kg === 'number' && v.kg >= LIMITS.kgMin && v.kg <= LIMITS.kgMax) {
    st.bodyweight = (Array.isArray(st.bodyweight) ? st.bodyweight : []).filter((/** @type {any} */ b) => b.date !== v.date);
    st.bodyweight.push({ date: v.date, kg: v.kg });
    st.bodyweight.sort((/** @type {any} */ a, /** @type {any} */ b) => a.date.localeCompare(b.date));
    out.kg = true;
  }
  if (Number.isInteger(v.steps) && /** @type {number} */ (v.steps) >= 0 && /** @type {number} */ (v.steps) <= LIMITS.stepsMax) {
    st.steps = (Array.isArray(st.steps) ? st.steps : []).filter((/** @type {any} */ b) => b && b.date !== v.date);
    st.steps.push({ date: v.date, n: v.steps });
    st.steps.sort((/** @type {any} */ a, /** @type {any} */ b) => a.date.localeCompare(b.date));
    out.steps = true;
  }
  return out;
}

/** Schritte zweier Stände zusammenführen (je Tag gewinnt der neuere Stand). @param {any} older @param {any} newer */
export function mergeSteps(older, newer) {
  const m = new Map();
  for (const x of [...(Array.isArray(older) ? older : []), ...(Array.isArray(newer) ? newer : [])]) if (x && typeof x.date === 'string') m.set(x.date, x);
  return [...m.values()].sort((a, b) => a.date.localeCompare(b.date));
}

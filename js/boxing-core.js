// AZM Boxtraining – reine Logik (ohne DOM, ohne Zustand): Einheit aus Ausrüstung/Erfahrung bauen, Runden-Uhr, Auswertung und
// Belastung für Schultern/Arme. Werte sind vorsichtige Produktannahmen (Entwurf, nicht fachlich geprüft): Tempo wird nur über
// „kontrolliert, du kannst noch kurz sprechen“ gesteuert, keine Pulsvorgaben. Das HIIT-Programm wählt nur die Person selbst (nie
// vorgeschlagen; Zugang prüft boxing.js über das Sicherheitsprofil). Die HIIT-Sperre der Trainingsengine bleibt davon unberührt.

export const GEAR = Object.freeze([
  ['bag', 'Sandsack', 'Hast du einen Sandsack?'],
  ['partner', 'Partner mit Pratzen', 'Trainierst du manchmal mit Partner und Pratzen?'],
  ['gloves', 'Boxhandschuhe', 'Hast du Boxhandschuhe?'],
  ['rope', 'Springseil', 'Hast du ein Springseil?'],
]);
export const LEVELS = Object.freeze([['new', 'Neu dabei'], ['some', 'Etwas Erfahrung'], ['pro', 'Erfahren']]);
/** Startwerte je Erfahrung (jederzeit änderbar). */
export const DEFAULTS = Object.freeze({ new: { rounds: 4, roundSec: 120, restSec: 60 }, some: { rounds: 6, roundSec: 120, restSec: 60 }, pro: { rounds: 8, roundSec: 180, restSec: 60 } });
/** Fertige Programme; „free“ = selbst einstellen. */
export const PROGRAMS = Object.freeze([
  ['begin', 'Anfänger', { rounds: 3, roundSec: 120, restSec: 60 }],
  ['cond', 'Kondition', { rounds: 6, roundSec: 180, restSec: 60 }],
  ['hiit', 'HIIT', { rounds: 8, roundSec: 60, restSec: 30 }],
  ['free', 'Eigenes', null],
]);
export const ROUNDS = Object.freeze([3, 4, 6, 8, 10]);
export const ROUND_SECS = Object.freeze([60, 120, 180]);
export const REST_SECS = Object.freeze([30, 60, 90]);
export const SOURCES = Object.freeze({ shadow: 'Schattenboxen', bag: 'Sandsack', pads: 'Pratzen', rope: 'Seilspringen', moves: 'Beinarbeit und Deckung' });

/**
 * Kombinationen und Technikpunkte, am 24.12.2026 abgeglichen mit Lehrunterlagen (kein Trainer hat die Texte geprüft):
 * [A] AIBA Coaches Manual (2010), Kap. 2.5, S. 34–69; [K] Boxing Canada, Club Coach Reference Material (2016), S. 36–63;
 * [M] mobilesport.ch, Light-Contact Boxing: Technik/Schläge und Box-Technik.
 * Folgen sind dort gelistet oder aus gelisteten Übergängen zusammengesetzt (Cross→Haken vorne A/K, Haken vorne→Cross A,
 * Haken vorne→Aufwärtshaken hinten zum Körper→Haken vorne K S. 53, Ausweichen→Haken vorne K S. 59, Doppelhaken K S. 47).
 */
export const COMBOS = {
  new: ['Jab', 'Jab – Jab', 'Jab – Cross', 'Jab – Cross – Jab', 'Jab – Jab – Cross', 'Jab – Cross – Schritt zurück'],
  some: ['Jab – Cross – Haken vorne', 'Jab – Jab – Cross', 'Haken vorne – Cross', 'Jab zum Körper – Cross', 'Jab – Cross – Ausweichen – Haken vorne', 'Aufwärtshaken hinten zum Körper – Haken vorne'],
  pro: ['Jab – Cross – Haken vorne – Cross', 'Jab – Jab – Cross – Haken vorne zum Körper', 'Haken vorne – Aufwärtshaken hinten zum Körper – Haken vorne', 'Jab – Cross – Abrollen – Haken vorne', 'Haken vorne zum Körper – Haken vorne – Cross', 'Jab – Ausweichen – Haken vorne zum Körper – Haken vorne'],
};
/** Erklärungen: so geht’s (steps), typischer Fehler (miss), match = Wort in den Kombinationen. */
export const TECH = Object.freeze([
  { k: 'stance', name: 'Grundstellung', short: 'So stehst du vor und nach jedem Schlag.', match: null,
    steps: ['Schräg stehen, Füße etwa schulterbreit, die stärkere Hand hinten.', 'Knie leicht beugen, Gewicht auf beide Fußballen verteilen.', 'Vordere Faust auf Augenhöhe, hintere Faust an die Wange.', 'Kinn tief, Ellbogen nah am Körper.'], miss: 'Kinn oben, Beine durchgestreckt oder Füße zu eng.' },
  { k: 'fist', name: 'Faust und Handgelenk', short: 'Schützt deine Hände.', match: null,
    steps: ['Daumen außen über die Finger legen, nie in die Faust.', 'Mit den Knöcheln treffen, Handgelenk gerade.', 'Locker bleiben und die Faust erst kurz vor dem Treffer fest schließen.', 'Am Sandsack und an Pratzen Bandagen unter den Handschuhen tragen.'], miss: 'Das Handgelenk knickt beim Treffer ab. Dann leichter schlagen.' },
  { k: 'jab', name: 'Jab', short: 'Gerader Schlag mit der vorderen Hand.', match: 'Jab',
    steps: ['Vorderen Arm gerade nach vorn strecken, Schulter dreht mit.', 'Am Ende zeigt der Handrücken nach oben.', 'Die hintere Hand bleibt an der Wange.', 'Auf demselben Weg schnell zurück.'], miss: 'Die Hand kommt tief zurück und das Gesicht ist offen.' },
  { k: 'cross', name: 'Cross', short: 'Gerader Schlag mit der hinteren Hand.', match: 'Cross',
    steps: ['Vom hinteren Fußballen abdrücken, die Ferse dreht nach außen.', 'Hüfte und Schulter drehen nach vorn, das Gewicht geht aufs vordere Bein.', 'Arm gerade strecken, Handrücken nach oben.', 'Die vordere Hand bleibt oben, danach gleich zurück.'], miss: 'Nur aus dem Arm schlagen, ohne den Körper zu drehen.' },
  { k: 'hook', name: 'Haken vorne', short: 'Seitlicher Schlag mit der vorderen Hand.', match: 'Haken vorne',
    steps: ['Ellbogen etwa rechtwinklig beugen, der Unterarm ist waagerecht.', 'Hüfte und vorderer Fuß drehen nach innen, der Arm geht mit.', 'Die hintere Hand bleibt am Kinn.', 'Auf kurzem Weg zurück.'], miss: 'Weit ausholen oder den Arm strecken.' },
  { k: 'upper', name: 'Aufwärtshaken hinten', short: 'Schlag von unten mit der hinteren Hand.', match: 'Aufwärtshaken hinten',
    steps: ['Knie leicht beugen, Oberkörper etwas zur hinteren Seite drehen.', 'Aus Beinen und Hüfte nach oben schlagen, der Ellbogen bleibt gebeugt.', 'Die Handfläche zeigt zu dir.', 'Die vordere Hand bleibt oben.'], miss: 'Die Hand vorher weit fallen lassen.' },
  { k: 'body', name: 'Zum Körper', short: 'Derselbe Schlag, nur tiefer.', match: 'zum Körper',
    steps: ['In die Knie gehen, bis die Schulter auf Höhe des Ziels ist.', 'Den Rücken gerade lassen und nach vorn schauen.', 'Die andere Hand schützt das Gesicht.', 'Danach gleich wieder hoch in die Grundstellung.'], miss: 'Nach unten schlagen, statt in die Knie zu gehen.' },
  { k: 'slip', name: 'Ausweichen', short: 'Den Kopf seitlich aus der Linie nehmen.', match: 'Ausweichen',
    steps: ['Knie leicht beugen, Hüfte und Schultern etwas zur Seite drehen.', 'Der Kopf geht nur eine Handbreit zur Seite.', 'Beide Hände bleiben oben, der Blick nach vorn.'], miss: 'Zu weit zur Seite kippen und das Gleichgewicht verlieren.' },
  { k: 'roll', name: 'Abrollen', short: 'Unter einem Haken durchtauchen.', match: 'Abrollen',
    steps: ['In die Knie gehen, dem gedachten Haken entgegen.', 'Oberkörper in einem kleinen Bogen auf die andere Seite bringen.', 'Wieder aufrichten, Hände die ganze Zeit oben.'], miss: 'Aus dem Rücken bücken oder auf den Boden schauen.' },
  { k: 'step', name: 'Schritt zurück', short: 'Mit den Füßen aus der Reichweite gehen.', match: 'Schritt zurück',
    steps: ['Vorne abdrücken, der hintere Fuß geht zuerst.', 'Der vordere Fuß folgt, der Abstand bleibt gleich.', 'Auf den Fußballen bleiben, Füße nie kreuzen.'], miss: 'Auf den Fersen landen oder die Hände sinken lassen.' },
]);
/** Welche Erklärungen kommen in diesen Zeilen vor? @param {string[]} lines */
export const techIn = (lines) => TECH.filter((t) => t.match && lines.some((l) => l.includes(/** @type {string} */ (t.match))));
/** Ein Techniktipp für die Pause: passend zur nächsten Runde, wechselt von Runde zu Runde. @param {any} next */
export function restTip(next) {
  if (!next || (next.src !== 'shadow' && next.src !== 'bag' && next.src !== 'pads')) return null;
  const list = techIn(next.lines);
  const t = list[(next.n - 1) % (list.length || 1)];
  return t ? { k: t.k, name: t.name, text: t.steps[Math.floor((next.n - 1) / list.length) % t.steps.length] } : null;
}
const MOVES = ['Kleine Schritte vor und zurück, Deckung oben', 'Seitlich gehen, Füße nie kreuzen', 'Oberkörper links und rechts ausweichen', 'Abrollen: in die Knie, unter dem Haken durch', 'Im Kreis bewegen, Richtung wechseln', 'Schritt zurück, Schritt vor, ein lockerer Jab'];
const ROPE = ['Locker mit beiden Füßen springen', 'Im Wechsel links und rechts', 'Locker weiter, Schultern entspannt'];

/** @param {any} v @param {readonly any[]} list @param {any} d */
const oneOf = (v, list, d) => (list.includes(v) ? v : d);
/** Rundenwerte des gewählten Programms (bei „Eigenes“ die eigenen). @param {any} c */
export const timesOf = (c) => /** @type {any} */ ((PROGRAMS.find((p) => p[0] === c.program) || [])[2]) || { rounds: c.rounds, roundSec: c.roundSec, restSec: c.restSec };
/** Gespeicherte Einstellungen prüfen (unbekannte Werte fallen auf Startwerte zurück). @param {any} c */
export function normalizeConfig(c) {
  const o = c && typeof c === 'object' && !Array.isArray(c) ? c : {};
  const level = oneOf(o.level, LEVELS.map((x) => x[0]), 'new');
  const d = /** @type {any} */ (DEFAULTS)[level];
  return { asked: o.asked === true, gear: GEAR.map((x) => x[0]).filter((k) => Array.isArray(o.gear) && o.gear.includes(k)), level,
    rounds: oneOf(o.rounds, ROUNDS, d.rounds), roundSec: oneOf(o.roundSec, ROUND_SECS, d.roundSec), restSec: oneOf(o.restSec, REST_SECS, d.restSec),
    program: oneOf(o.program, PROGRAMS.map((x) => x[0]), level === 'new' ? 'begin' : 'cond'), voice: o.voice !== false, loud: o.loud !== false };
}

/**
 * Einheit bauen. Ohne Handschuhe nie Schläge auf Sandsack/Pratzen. Runde 1 ist immer Schattenboxen (Technik, warm werden).
 * easyArms: Schultern/Arme kürzlich belastet → jede zweite Runde Beinarbeit bzw. Seil statt Schläge.
 * @param {{gear: string[], level: string, program?: string, rounds?: number, roundSec?: number, restSec?: number, partnerToday?: boolean, easyArms?: boolean, noRope?: boolean, variant?: number}} o
 */
export function buildPlan(o) {
  const conf = normalizeConfig(o);
  const c = { ...conf, ...timesOf(conf) };
  const has = (/** @type {string} */ k) => c.gear.includes(k);
  const rope = has('rope') && !o.noRope;
  const partner = has('partner') && o.partnerToday !== false;
  const hits = [...(partner && has('gloves') ? ['pads'] : []), ...(has('bag') && has('gloves') ? ['bag'] : [])];
  const soft = !hits.length;
  if (soft) hits.push('shadow');
  /** @type {string[]} */
  const src = [];
  let hit = 0, other = 0;
  for (let r = 0; r < c.rounds; r++) {
    const loose = o.easyArms ? r % 2 === 1 : c.level === 'new' || soft ? r % 3 === 2 : r % 4 === 3;
    if (r === 0) src.push('shadow');
    else if (loose) src.push(rope && other++ % 2 === 0 ? 'rope' : 'moves');
    else src.push(hits[hit++ % hits.length]);
  }
  const pool = /** @type {any} */ (COMBOS)[c.level];
  let k = Number.isInteger(o.variant) ? Math.abs(/** @type {number} */ (o.variant)) * 3 : 0;
  const take = (/** @type {string[]} */ list, /** @type {number} */ n) => Array.from({ length: n }, () => list[k++ % list.length]);
  /** @type {any[]} */
  const phases = [{ k: 'ready', sec: 10, title: 'Mach dich bereit', lines: [] },
    { k: 'warmup', sec: 180, title: 'Aufwärmen', lines: rope ? ROPE : ['Auf der Stelle gehen, dann locker traben', 'Schultern und Arme kreisen', 'Lockere Schritte in Boxstellung'] }];
  src.forEach((s, r) => {
    phases.push({ k: 'rest', sec: r === 0 ? 15 : c.restSec, title: r === 0 ? 'Gleich geht’s los' : 'Pause', lines: [] });
    phases.push({ k: 'round', n: r + 1, src: s, sec: c.roundSec, title: /** @type {any} */ (SOURCES)[s],
      lines: s === 'rope' ? ROPE : s === 'moves' ? take(MOVES, 3) : r === 0 ? COMBOS.new.slice(0, 3) : take(pool, 4) });
  });
  phases.push({ k: 'cooldown', sec: 60, title: 'Auslaufen', lines: ['Locker gehen, ruhig atmen'] },
    { k: 'stretch', sec: 40, title: 'Brust und Schultern dehnen', lines: ['Hände hinter dem Rücken verschränken, Brust öffnen'] },
    { k: 'stretch', sec: 40, title: 'Arme und Nacken dehnen', lines: ['Arm vor der Brust heranziehen, nach der Hälfte wechseln'] },
    { k: 'stretch', sec: 40, title: 'Waden und Hüfte dehnen', lines: ['Großer Ausfallschritt, Ferse am Boden, nach der Hälfte wechseln'] });
  return { program: c.program, rounds: c.rounds, roundSec: c.roundSec, restSec: c.restSec, level: c.level, easyArms: !!o.easyArms, phases,
    noGloves: !has('gloves') && (has('bag') || partner) };
}
/** Dauer in Sekunden. @param {any} plan */
export const planSec = (plan) => plan.phases.reduce((/** @type {number} */ n, /** @type {any} */ p) => n + p.sec, 0);
/** Runden je Art, z. B. { shadow: 1, bag: 3 }. @param {any[]} phases @param {(p: any, i: number) => boolean} [ok] */
export function countSources(phases, ok = () => true) {
  /** @type {Record<string, number>} */
  const out = {};
  phases.forEach((p, i) => { if (p.k === 'round' && ok(p, i)) out[p.src] = (out[p.src] || 0) + 1; });
  return out;
}

/** Abstand der Ansagen in Sekunden. @param {any} plan @param {any} p Phase */
export const callEvery = (plan, p) => (p.k !== 'round' || p.src === 'rope' || p.src === 'moves' ? 30 : plan.program === 'hiit' ? 10 : plan.level === 'new' ? 15 : 12);
/** Nummer der aktuellen Ansage (2 s nach der Glocke beginnend). @param {any} plan @param {any} p @param {number} elapsedMs */
export const callIndex = (plan, p, elapsedMs) => Math.max(0, Math.floor((elapsedMs - 2000) / 1000 / callEvery(plan, p)));

// ---------- Runden-Uhr ----------
// run = { i, leftMs, endAt (null = angehalten), lastAt, spent: ms je Phase, done }. Zeit läuft über Zeitstempel, nicht über Zählen.
export const GAP_MS = 5000;
/** @param {any} plan */
export const newRun = (plan) => ({ i: 0, leftMs: plan.phases[0].sec * 1000, endAt: null, lastAt: null, spent: plan.phases.map(() => 0), done: false });
/** @param {any} run @param {number} now */
export const leftMs = (run, now) => Math.max(0, run.endAt === null ? run.leftMs : run.endAt - now);
/** @param {any} run @param {number} now */
export function startRun(run, now) { if (!run.done && run.endAt === null) { run.endAt = now + run.leftMs; run.lastAt = now; } }
/** Anhalten. Ohne aktuelle Zeit (App war geschlossen) zählt der letzte bekannte Stand. @param {any} run @param {number} [now] */
export function pauseRun(run, now = run.lastAt) {
  if (run.endAt === null) return;
  const left = Math.max(0, run.endAt - now);
  run.spent[run.i] += Math.max(0, run.leftMs - left);
  run.leftMs = left; run.endAt = null;
}
/** Phase wechseln (Vor/Zurück oder Ende). @param {any} run @param {any} plan @param {number} i @param {number} now */
export function jump(run, plan, i, now) {
  const on = run.endAt !== null;
  pauseRun(run, now);
  if (i >= plan.phases.length) { run.i = plan.phases.length - 1; run.leftMs = 0; run.done = true; return; }
  run.i = Math.max(0, i); run.leftMs = plan.phases[run.i].sec * 1000; run.done = false;
  if (on) startRun(run, now);
}
/**
 * Uhr weiterstellen. Ereignisse für Töne: start (Runde beginnt), end (Runde vorbei), warn (10 s vor Rundenende),
 * count (3-2-1 vor einer Runde), phase (sonstiger Wechsel), finish, gap (App war weg → angehalten, nichts gutgeschrieben).
 * @param {any} run @param {any} plan @param {number} now @returns {{t: string, n?: number}[]}
 */
export function tickRun(run, plan, now) {
  if (run.done || run.endAt === null) return [];
  if (run.lastAt !== null && now - run.lastAt > GAP_MS) { pauseRun(run); return [{ t: 'gap' }]; }
  /** @type {{t: string, n?: number}[]} */
  const ev = [];
  const before = Math.ceil((run.endAt - run.lastAt) / 1000);
  const p = plan.phases[run.i];
  const next = plan.phases[run.i + 1];
  if (now >= run.endAt) {
    const at = run.endAt;
    jump(run, plan, run.i + 1, at);
    if (p.k === 'round') ev.push({ t: 'end' });
    if (run.done) ev.push({ t: 'finish' });
    else if (plan.phases[run.i].k === 'round') ev.push({ t: 'start' });
    else if (p.k !== 'round') ev.push({ t: 'phase' });
  } else {
    const left = Math.ceil((run.endAt - now) / 1000);
    if (left !== before) {
      if (p.k === 'round' && left === 10 && p.sec > 20) ev.push({ t: 'warn' });
      if (next && next.k === 'round' && left <= 3 && left >= 1) ev.push({ t: 'count', n: left });
    }
  }
  run.lastAt = now;
  return ev;
}
/** Tatsächlich Gemachtes: Eine Runde zählt ab der Hälfte ihrer Zeit. @param {any} run @param {any} plan @param {number} now */
export function runStats(run, plan, now) {
  const spent = run.spent.slice();
  if (run.endAt !== null) spent[run.i] += Math.max(0, run.leftMs - Math.max(0, run.endAt - now));
  const kinds = countSources(plan.phases, (p, i) => spent[i] >= p.sec * 500);
  return { spent, sec: Math.round(spent.reduce((/** @type {number} */ a, /** @type {number} */ b) => a + b, 0) / 1000), kinds, rounds: Object.values(kinds).reduce((a, b) => a + b, 0) };
}

/**
 * MET je Abschnitt, Compendium of Physical Activities 2024 (pacompendium.com): Sandsack 15110 = 5,8 (HIIT 15113 = 7,0),
 * Seil langsam 15552 = 8,3, Dehnen 02101 = 2,3. Schattenboxen/Pratzen vorsichtig wie Sandsack (Compendium: 15125 = 9,3 bzw. 15120 = 7,8);
 * Beinarbeit und Aufwärmen wie leichte Gymnastik (02030 = 3,5); Pause/Auslaufen 2,0 ist eine eigene Annahme.
 */
const MET = { shadow: 5.8, bag: 5.8, pads: 5.8, rope: 8.3, moves: 3.5, warmup: 3.5, rest: 2, ready: 1, cooldown: 2, stretch: 2.3 };
/** Ungefährer Mehrverbrauch über Ruhe hinaus (MET − 1), auf 10 kcal gerundet; ohne Gewicht null. @param {any} plan @param {number[]} spent ms @param {number|null} kg */
export function boxKcal(plan, spent, kg) {
  if (typeof kg !== 'number' || !Number.isFinite(kg) || kg <= 0) return null;
  const metH = plan.phases.reduce((/** @type {number} */ n, /** @type {any} */ p, /** @type {number} */ i) => {
    const hit = p.src === 'bag' || p.src === 'pads' || p.src === 'shadow';
    const met = plan.program === 'hiit' && hit ? 7 : /** @type {any} */ (MET)[p.src || p.k] || 1;
    return n + (met - 1) * (spent[i] || 0) / 3600e3;
  }, 0);
  return Math.round(metH * kg / 10) * 10;
}

// ---------- Belastung Schultern/Arme ----------
const HOUR = 3600e3;
/** Muskelgruppen (Schlüssel wie in insights.js), die Boxen vor allem belastet. */
export const BOX_GROUPS = Object.freeze(['shoulders', 'biceps', 'triceps']);
/** Belastung eines Box-Eintrags: Sandsack/Pratzen zählen voll, Schattenboxen halb, Beinarbeit/Seil nicht. Ohne Rundenangabe (nur
 * Minuten eingetragen) eine Runde je 5 Minuten. @param {any} entry */
export function boxUnits(entry) {
  if (!entry || !entry.cardio || entry.cardio.done !== true) return 0;
  const k = entry.box && entry.box.kinds;
  if (!k) return (entry.cardio.min || 0) / 5;
  return (k.bag || 0) + (k.pads || 0) + (k.shadow || 0) / 2;
}
/**
 * Sind Schultern/Arme vom Boxen noch belastet? Ab 3 Einheiten 48 Stunden, ab 1 Einheit 24 Stunden.
 * @param {any[]} sessions @param {(exId: string) => boolean} isBox @param {number} now @returns {{at: number, rounds: number|null}|null}
 */
export function recentBoxLoad(sessions, isBox, now) {
  for (let i = sessions.length - 1; i >= 0; i--) {
    const s = sessions[i];
    const at = s.end || s.start;
    if (now - at > 48 * HOUR) { if (now - s.start > 96 * HOUR) break; continue; }
    const list = (s.entries || []).filter((/** @type {any} */ e) => isBox(e.exId));
    const u = list.reduce((/** @type {number} */ n, /** @type {any} */ e) => n + boxUnits(e), 0);
    if (at <= now && (u >= 3 || (u >= 1 && now - at <= 24 * HOUR))) return { at, rounds: list.reduce((/** @type {any} */ n, /** @type {any} */ e) => (n === null || !e.box ? null : n + e.box.rounds), 0) };
  }
  return null;
}
/** Umgekehrt: Kraftsätze für Schultern/Arme in den letzten 36 Stunden (ab 8 Sätzen gilt „kürzlich belastet“).
 * @param {any[]} sessions @param {(exId: string) => string[]} mainOf @param {number} now */
export function recentArmSets(sessions, mainOf, now) {
  let n = 0;
  for (const s of sessions) {
    if (now - (s.end || s.start) > 36 * HOUR) continue;
    for (const e of s.entries || []) if (mainOf(e.exId).some((g) => BOX_GROUPS.includes(g))) n += (e.sets || []).filter((/** @type {any} */ x) => x.done && !x.warm).length;
  }
  return n;
}
export const ARM_SETS_LIMIT = 8;

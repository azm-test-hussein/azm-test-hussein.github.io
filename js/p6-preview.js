// P6 – interne Vorschau #/azm-preview (nur mit Schalter P6_PREVIEW). Synthetische Daten, simulierter Katalog, simulierte KI
// (kein Netz). Die deterministische Trainingsengine entscheidet; die (simulierte) KI formuliert oder wählt nur aus dem
// Engine-Kandidatenraum. Jede Änderung nur nach Bestätigung im Dialog. Keine Freigabe, keine echten Nutzerdaten.
import { h, openSheet, toast } from './ui.js';
import * as TE from './training-engine/index.js';
import * as F from './p6-preview/fixtures.js';
import { simulatedDb } from './p6-preview/sim-catalog.js';

const BANNER = 'Interne Vorschau · synthetische Daten · simulierter Katalog · keine Freigabe';
const AI_LABEL = 'Von der KI formuliert – Entscheidung und Zahlen aus der Engine';
const QUOTA_LIMIT = 5;
const DEADLINE_MS = 400;

/** @type {[string, string][]} */
const TABS = [['plan', 'Trainingsplaner'], ['history', 'Historie & Progression'], ['checkin', 'Regenerations-Check-in'], ['cardio', 'Cardio'], ['adapt', 'Anpassungen'], ['coach', 'KI-Coach']];
const DAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
/** @type {Record<string, string>} */
const TYPE_LABEL = { full_a: 'Ganzkörper A', full_b: 'Ganzkörper B', full_c: 'Ganzkörper C', upper_a: 'Oberkörper A', upper_b: 'Oberkörper B', lower_a: 'Unterkörper A', lower_b: 'Unterkörper B', push: 'Drücken', pull: 'Ziehen', legs: 'Beine' };
/** @type {Record<string, string>} */
const WARMUP_LABEL = { calibration: 'Kalibrierung', ramp_standard: 'Rampe (Standard)', ramp_extended: 'Rampe (erweitert)', already_prepared: 'bereits aufgewärmt', brief_specific: 'kurzer Aufwärmsatz', unloaded_probe: 'Probe ohne Last' };
/** @type {Record<string, string>} */
const LOAD_LABEL = { calibrate: 'kalibrieren', fixed: 'aus Verlauf', review: 'zur Prüfung' };
/** @type {Record<string, string>} */
const DAY_KIND = { rest: 'Ruhetag', strength_only: 'Kraft', cardio_only: 'Ausdauer', combined: 'Kraft + Ausdauer' };
/** @type {Record<string, string>} */
const TALK = { easy_talk: 'Unterhaltung locker möglich', talk_not_sing: 'Sprechen möglich, Singen nicht', few_words: 'nur wenige Worte möglich', unknown: 'unbekannt' };
/** @type {Record<string, string>} */
const SLOT_STATUS = { FITS: 'passt', TIME_BUDGET_RISK: 'Zeitbudget knapp – nichts wird still gekürzt', TIME_CONFLICT: 'passt nicht – bitte selbst entscheiden' };
/** @type {Record<string, string>} */
const AI_MODES = { normal: 'Normal', timeout: 'Zeitüberschreitung', invalid: 'Ungültige Antwort', quota: 'Kontingent erschöpft' };

/** Check-in-Felder (alle freiwillig; „keine Angabe“ = unbekannt). @type {[string, string, [string, string][]][]} */
const CHECKIN_FIELDS = [
  ['sleepQuality', 'Schlaf', [['good', 'gut'], ['usual', 'wie immer'], ['poor', 'schlecht']]],
  ['fatigue', 'Müdigkeit', [['usual', 'wie immer'], ['mild', 'leicht'], ['unusual', 'ungewöhnlich'], ['severe', 'stark']]],
  ['stress', 'Stress', [['usual', 'wie immer'], ['elevated', 'erhöht'], ['high', 'hoch']]],
  ['readiness', 'Bereitschaft', [['usual_or_better', 'wie immer oder besser'], ['somewhat_lower', 'etwas niedriger'], ['much_lower', 'deutlich niedriger']]],
  ['userIntent', 'Wunsch für heute', [['regular', 'normal trainieren'], ['easier', 'leichter'], ['pause', 'Pause']]],
];

const kg = (/** @type {number} */ n) => String(n).replace('.', ',');
const range = (/** @type {number[]} */ r) => (r && r.length === 2 ? (r[0] === r[1] ? String(r[0]) : `${r[0]}–${r[1]}`) : '–');
const mins = (/** @type {number} */ sec) => Math.round(sec / 60);

/** @type {any} */
let S = null;
/** @type {HTMLElement|null} */
let root = null;
let keyNo = 0;

function init() {
  const db = simulatedDb();
  const plan = TE.buildWeekPlan(/** @type {any} */ (F.REQ), db);
  S = {
    db, plan, basePlan: plan, planNo: 1, tab: 'plan',
    bind: { accountId: 'sim-konto', safetyRevision: 's-1', planVersion: 'plan-1' },
    aiMode: 'normal', quota: TE.createSimulatedQuota({ limit: QUOTA_LIMIT, used: 0 }),
    altBusy: false,
    /** @type {Record<string, any>} */
    progResult: {},
    /** @type {Record<string, string>} */
    checkin: {}, checkinReport: false, readiness: null,
    cardioResult: null,
    ready: false, adaptReport: false, deloadResult: null, reentryResult: null,
    explainKey: 'progression', coachResult: null, coachBusy: false,
  };
}

/** Lesetor der Vorschau: immer freigeschaltet, nie gesperrt, Bindung wie aktuell. */
const readGate = async () => ({ enabled: true, accountId: S.bind.accountId, safetyRevision: S.bind.safetyRevision, planVersion: S.bind.planVersion, safetyBlocked: false });

/** Simulierter Adapter je Aufruf; Verhalten nach gewähltem Fehlermodus, Kontingent gemeinsam. */
function makeAdapter() {
  /** @type {Record<string, any[]>} */
  const scripts = { normal: ['auto'], timeout: ['timeout'], invalid: ['invalid', 'invalid'], quota: ['auto'] };
  return TE.createAiAdapter({ transport: TE.createSimulatedTransport(scripts[S.aiMode] || ['auto']), quota: S.quota, readGate, deadlineMs: DEADLINE_MS, newKey: () => `p6-vorschau-${++keyNo}` });
}

/** Grund, warum der Engine-Text gezeigt wird. @param {string} code */
function fallbackNote(code) {
  if (/TIMEOUT|DEADLINE/.test(code)) return 'Zeitüberschreitung – Engine-Text';
  if (/QUOTA/.test(code)) return 'Kontingent erschöpft – Engine-Text';
  if (/INVALID|REJECTED|RESPONSE|NOT_JSON|INVENTED|NOT_IN|SCHEMA|TEXT|REVALIDATED/.test(code)) return 'Antwort ungültig – Engine-Text';
  return 'KI nicht verwendet – Engine-Text';
}

// ───────────────────────── Rahmen ─────────────────────────

/**
 * Einstieg aus app.js. @param {string} [arg] optionaler Tab-Schlüssel aus #/azm-preview/<tab>
 * @returns {HTMLElement}
 */
export function renderPreview(arg) {
  if (!S) init();
  if (arg && TABS.some(([k]) => k === arg)) S.tab = arg;
  root = h('div', { class: 'page stack', 'data-code': 'P6_PREVIEW' });
  refresh();
  return /** @type {HTMLElement} */ (root);
}

function refresh() {
  if (!root) return;
  const body = h('div', { class: 'stack', 'data-p6-body': '', 'data-tab-active': S.tab },
    h('div', { class: 'card small', 'data-code': 'P6_BANNER' }, BANNER),
    ...renderTab());
  root.replaceChildren(
    h('h1', {}, 'AZM-Vorschau'),
    h('div', { class: 'chips', role: 'tablist' }, TABS.map(([k, label]) =>
      h('button', { class: `chip ${S.tab === k ? 'sel' : ''}`, 'data-tab': k, role: 'tab', 'aria-selected': S.tab === k ? 'true' : 'false', onclick: () => { S.tab = k; refresh(); } }, label))),
    body);
}

/** @returns {HTMLElement[]} */
function renderTab() {
  switch (S.tab) {
    case 'history': return tabHistory();
    case 'checkin': return tabCheckin();
    case 'cardio': return tabCardio();
    case 'adapt': return tabAdapt();
    case 'coach': return tabCoach();
    default: return tabPlan();
  }
}

/** Vorher/Nachher-Zeile. @param {string} label @param {any} a @param {any} b */
const diffRow = (label, a, b) => h('div', { class: 'list-row' }, h('span', { class: 'grow' }, label), h('span', { class: a === b ? 'muted' : '' }, a === b ? `${a} (gleich)` : `${a} → ${b}`));

/** Dialog-Knöpfe. @param {string} prefix @param {string} okLabel @param {(choice: 'accept'|'reject') => void} done @param {() => void} close */
const dialogButtons = (prefix, okLabel, done, close) => h('div', { class: 'stack' },
  h('button', { class: 'btn primary block', 'data-action': `${prefix}-accept`, onclick: () => { close(); done('accept'); } }, okLabel),
  h('button', { class: 'btn block', 'data-action': `${prefix}-reject`, onclick: () => { close(); done('reject'); } }, 'Ablehnen'));

// ───────────────────────── Trainingsplaner ─────────────────────────

function tabPlan() {
  const p = S.plan;
  if (!p || !p.ok) return [h('div', { class: 'card' }, h('p', {}, `Kein Plan: ${p ? p.code : 'unbekannt'}`))];
  const head = h('div', { class: 'card stack' },
    h('div', { class: 'group-label' }, 'Wochenplan'),
    h('p', { 'data-code': 'PLAN_VERSION' }, `Planstand ${S.planNo} · ${p.sessions.length} Einheiten pro Woche`),
    h('p', { class: 'small muted' }, 'Wochenplan aus der Engine (Hypertrophie, 3 Tage, 60 Min, Studio). Alternativen kommen aus dem Engine-Kandidatenraum; die KI darf nur daraus wählen. Nichts wird ohne Bestätigung geändert.'),
    S.aiMode !== 'normal' ? h('p', { class: 'note small' }, `KI-Modus: ${AI_MODES[S.aiMode]} (simuliert)`) : null);
  const cards = p.sessions.map((/** @type {any} */ s, /** @type {number} */ si) => h('div', { class: 'card stack', 'data-session': String(si) },
    h('h3', {}, `${DAYS[s.weekday]} · ${TYPE_LABEL[s.type] || s.type}`),
    h('p', { class: 'small muted' }, `ca. ${s.timeline.minutes.typical} Min · lang bis ${s.timeline.minutes.long} Min${s.budget && s.budget.status === 'TIME_BUDGET_RISK' ? ' · Zeitbudget knapp' : ''}`),
    h('div', { class: 'list' }, s.exercises.map((/** @type {any} */ e) => h('div', { class: 'list-row', 'data-exercise-id': e.exerciseId },
      h('div', { class: 'grow' },
        h('div', {}, e.name, e.swappedFrom ? h('span', { class: 'pill' }, 'getauscht') : null),
        h('div', { class: 'small muted' }, `${e.sets} × ${range(e.repRange)} Wdh. · RIR ${range(e.rirRange)} · Pause ${e.restSec} s`),
        h('div', { class: 'small muted' }, `Last: ${LOAD_LABEL[e.load && e.load.mode] || (e.load && e.load.mode) || '–'} · Aufwärmen: ${WARMUP_LABEL[e.warmup && e.warmup.class] || (e.warmup && e.warmup.class) || '–'}`),
        (e.alternatives || []).length ? h('button', { class: 'btn small', 'data-action': 'suggest-alt', disabled: S.altBusy, onclick: () => suggestAlternative(si, e.exerciseId) }, 'Alternative vorschlagen') : null))))));
  return [head, ...cards];
}

/** @param {number} sessionIndex @param {string} exerciseId */
async function suggestAlternative(sessionIndex, exerciseId) {
  if (S.altBusy) return;
  S.altBusy = true;
  /** @type {any} */
  let alt = null;
  try { alt = await TE.coachAlternative(makeAdapter(), S.plan, F.REQ, S.db, { sessionIndex, exerciseId }, { ...S.bind }); } finally { S.altBusy = false; }
  refresh();
  if (!alt || !alt.ok) { toast(alt && alt.code === 'NO_FEASIBLE_ALTERNATIVE' ? 'Keine passende Alternative – nichts geändert.' : 'Keine Alternative möglich.'); return; }
  const c = alt.preview;
  const newEx = alt.plan.sessions[sessionIndex].exercises.find((/** @type {any} */ e) => e.exerciseId === c.to);
  const oldEx = S.plan.sessions[sessionIndex].exercises.find((/** @type {any} */ e) => e.exerciseId === c.from);
  const wu = (/** @type {string} */ k) => WARMUP_LABEL[k] || k;
  openSheet('Übung tauschen?', (/** @type {any} */ close) => h('div', { class: 'stack', 'data-dialog': 'swap' },
    h('p', {}, h('span', {}, oldEx ? oldEx.name : c.from), ' → ', h('strong', { 'data-code': 'SWAP_TO' }, newEx ? newEx.name : c.to)),
    alt.source === 'ai_selected'
      ? h('p', { class: 'small muted', 'data-code': 'AI_SELECTED' }, 'Von der KI aus dem Engine-Kandidatenraum gewählt – die Engine hat neu berechnet.')
      : h('p', { class: 'small muted', 'data-code': 'AI_FALLBACK' }, fallbackNote(alt.ai && alt.ai.code)),
    h('div', { class: 'list' },
      diffRow('Sätze', c.before.sets, c.after.sets),
      diffRow('Wiederholungen', range(c.before.repRange), range(c.after.repRange)),
      diffRow('RIR', range(c.before.rirRange), range(c.after.rirRange)),
      diffRow('Pause', `${c.before.restSec} s`, `${c.after.restSec} s`),
      diffRow('Aufwärmen', wu(c.before.warmup), wu(c.after.warmup)),
      diffRow('Minuten (typisch)', c.before.minutesTypical, c.after.minutesTypical)),
    c.historyNotTransferred ? h('p', { class: 'note small' }, 'Der Verlauf der alten Übung wird nicht übertragen; die Last wird neu kalibriert.') : null,
    alt.otherOptions && alt.otherOptions.length ? h('p', { class: 'small muted' }, `Weitere zulässige Optionen: ${alt.otherOptions.length}`) : null,
    dialogButtons('swap', 'Tausch übernehmen', (choice) => {
      const r = TE.applyCoachSwap(alt.proposal, { ...S.bind, safetyBlocked: false, plan: S.plan, req: F.REQ, db: S.db }, choice);
      if (r.applied) {
        S.plan = r.plan; S.planNo += 1; S.bind = { ...S.bind, planVersion: `plan-${S.planNo}` };
        toast(`Übernommen – Planstand ${S.planNo}`);
      } else toast(r.code === 'REJECTED_BY_USER' ? 'Abgelehnt – nichts geändert.' : `Nicht übernommen (${r.code}).`);
      refresh();
    }, close)));
}

// ───────────────────────── Historie & Progression ─────────────────────────

function tabHistory() {
  const intro = h('div', { class: 'card stack' },
    h('div', { class: 'group-label' }, 'Historie & Progression'),
    h('p', { class: 'small muted' }, 'Synthetische Verläufe. Die Engine entscheidet; eine Steigerung gilt erst nach deiner Bestätigung. Bestleistungen sind dokumentierte Sätze, kein gemessenes Maximum.'));
  const cards = F.historyCases().map((/** @type {any} */ c) => {
    const dec = /** @type {any} */ (TE.recommendProgression(c.ctx, S.db));
    const pb = /** @type {any} */ (TE.personalBests(c.ctx.exposures, c.proto));
    const res = S.progResult[c.key];
    const blocked = dec.decision === 'BLOCK_AUTOMATIC_PROGRESSION';
    const last = c.ctx.exposures[c.ctx.exposures.length - 1];
    return h('div', { class: 'card stack', 'data-history': c.key },
      h('h3', {}, c.name),
      h('div', { class: 'list' }, c.ctx.exposures.map((/** @type {any} */ x) => h('div', { class: 'list-row small' },
        h('span', { class: 'date' }, x.performedOn.split('-').reverse().slice(0, 2).join('.') + '.'),
        h('span', { class: 'grow' }, `${x.sets.map((/** @type {any} */ s) => s.reps).join(' / ')} Wdh. × ${kg(x.sets[0].load)} kg · RIR ${x.sets[0].rir}${x.sets.some((/** @type {any} */ s) => s.pain === 'present') ? ' · Schmerz gemeldet' : ''}`)))),
      pb && pb.ok && pb.bestVolumeLoad ? h('p', { class: 'small muted' }, `Bestes Satzvolumen: ${kg(pb.bestVolumeLoad.value)} kg (${pb.label})`) : null,
      dec.proposal ? h('p', {}, h('strong', {}, `${kg(dec.proposal.currentLoad)} → ${kg(dec.proposal.nextLoad)} kg`), ' für die nächste Einheit (Vorschlag)') : h('p', {}, `Aktuell: ${kg(last.sets[0].load)} kg`),
      blocked ? h('p', { class: 'warnbox', 'data-code': 'PROG_BLOCKED' }, 'Automatische Steigerung gesperrt') : null,
      h('div', { class: 'small' }, dec.explanation.map((/** @type {string} */ t) => h('p', {}, t))),
      res ? h('p', { class: 'note', 'data-code': 'PROG_RESULT' }, res.applied ? `Übernommen: nächste geplante Last ${kg(res.nextPlannedLoad)} kg` : `Abgelehnt – Last bleibt ${kg(dec.proposal ? dec.proposal.currentLoad : last.sets[0].load)} kg`) : null,
      dec.decision === 'PROPOSE_LOAD_INCREASE' && !res ? h('button', { class: 'btn primary block', 'data-action': 'prog-open', onclick: () => openProg(c, dec) }, 'Vorschlag ansehen') : null);
  });
  return [intro, ...cards];
}

/** @param {any} c @param {any} dec */
function openProg(c, dec) {
  openSheet('Steigerung übernehmen?', (/** @type {any} */ close) => h('div', { class: 'stack', 'data-dialog': 'prog' },
    h('p', {}, `${c.name}: ${kg(dec.proposal.currentLoad)} → ${kg(dec.proposal.nextLoad)} kg (+${kg(Math.round(dec.proposal.deltaPct * 10) / 10)} %)`),
    h('div', { class: 'small' }, dec.explanation.map((/** @type {string} */ t) => h('p', {}, t))),
    h('p', { class: 'small muted' }, 'Gilt für die nächste geplante Einheit. Die Historie bleibt unverändert.'),
    dialogButtons('prog', 'Steigerung übernehmen', (choice) => {
      const r = TE.applyProposal(dec, c.ctx, choice, S.db);
      if (r.applied || r.code === 'REJECTED_BY_USER') S.progResult[c.key] = r;
      else toast(`Nicht übernommen (${r.code}).`);
      refresh();
    }, close)));
}

// ───────────────────────── Check-in ─────────────────────────

function checkinRecord() {
  /** @type {Record<string, any>} */
  const c = { checkinId: 'sim-q1', sessionId: F.CHECKIN_SESSION.sessionId, phase: 'pre', recordedAt: F.CHECKIN_AT };
  for (const [k] of CHECKIN_FIELDS) if (S.checkin[k]) c[k] = S.checkin[k];
  return c;
}

function tabCheckin() {
  const form = h('div', { class: 'card stack' },
    h('div', { class: 'group-label' }, 'Freiwilliges Check-in vor dem Training'),
    h('p', { class: 'small muted' }, 'Alle Angaben sind freiwillig. „keine Angabe“ zählt als unbekannt – nie als „gut“.'),
    ...CHECKIN_FIELDS.map(([k, label, opts]) => h('div', { class: 'stack', 'data-field': k },
      h('div', { class: 'small' }, label),
      h('div', { class: 'chips' }, [['', 'keine Angabe'], ...opts].map(([v, l]) =>
        h('button', { class: `chip ${(S.checkin[k] || '') === v ? 'sel' : ''}`, 'data-value': v, onclick: () => { if (v) S.checkin[k] = v; else delete S.checkin[k]; S.readiness = null; refresh(); } }, l))))),
    h('button', { class: `chip ${S.checkinReport ? 'sel' : ''}`, 'data-action': 'toggle-report', onclick: () => { S.checkinReport = !S.checkinReport; S.readiness = null; refresh(); } },
      S.checkinReport ? 'Offene Schmerzmeldung (simuliert): an' : 'Offene Schmerzmeldung (simuliert): aus'),
    h('button', { class: 'btn primary block', 'data-action': 'checkin-assess', onclick: () => {
      const rec = checkinRecord();
      const issues = TE.validateCheckin(rec);
      const r = /** @type {any} */ (TE.assessReadiness({ safety: F.SAFE, phase: 'regular', session: F.CHECKIN_SESSION, preCheckin: rec, safetyReports: S.checkinReport ? [...F.OPEN_REPORT] : [] }));
      S.readiness = { r, rec, issues };
      refresh();
    } }, 'Bereitschaft einschätzen'));
  const out = [form];
  if (S.readiness) {
    const { r, rec, issues } = S.readiness;
    const blocked = r.decision === 'SAFETY_BLOCK' || r.decision === 'EMERGENCY_STOP';
    out.push(h('div', { class: 'card stack', 'data-code': 'READINESS', 'data-decision': r.decision },
      h('div', { class: 'group-label' }, 'Einschätzung der Engine'),
      h('div', { class: 'list' }, CHECKIN_FIELDS.map(([k, label, opts]) => {
        const hit = opts.find(([v]) => v === rec[k]);
        return h('div', { class: 'list-row small', 'data-summary': k }, h('span', { class: 'grow' }, label), h('span', {}, hit ? hit[1] : 'unbekannt'));
      })),
      blocked ? h('p', { class: 'warnbox', 'data-code': 'READY_BLOCKED' }, 'Gesperrt: offene Schmerz- oder Sicherheitsmeldung – bitte zuerst den Sicherheitsablauf nutzen.') : null,
      ...r.explanation.map((/** @type {string} */ t) => h('p', {}, t)),
      h('p', {}, `Steigerung heute: ${r.progressionAllowed ? 'erlaubt (nur mit Bestätigung)' : 'gesperrt'}`),
      h('p', { class: 'small muted' }, 'Kein Score, keine Diagnose. Automatisch geändert wird nichts.'),
      issues && issues.length ? h('p', { class: 'small muted' }, `Prüfhinweise: ${issues.join(', ')}`) : null));
  }
  return out;
}

// ───────────────────────── Cardio ─────────────────────────

function cardioTime(/** @type {any} */ slot) {
  const blk = F.CARDIO_BLOCK.segments.reduce((n, s) => n + s.durationSec, 0) + F.CARDIO_BLOCK.setupSec + F.CARDIO_BLOCK.bufferSec;
  return { budgetSec: slot.budgetMinutes * 60, kind: slot.budgetKind, otherTypicalSec: Math.max(0, slot.seconds.typical - blk), otherLongSec: Math.max(0, slot.seconds.long - blk) };
}

function tabCardio() {
  const w = /** @type {any} */ (TE.buildConcurrentWeekPlan(/** @type {any} */ ({ ...F.REQ, cardio: F.CARDIO }), S.db));
  if (!w.ok) return [h('div', { class: 'card' }, h('p', {}, `Kein kombinierter Plan: ${w.code}`))];
  const week = h('div', { class: 'card stack' },
    h('div', { class: 'group-label' }, 'Kombinierte Woche (Kraft + Ausdauer)'),
    h('div', { class: 'list' }, w.days.map((/** @type {any} */ d, /** @type {number} */ i) => h('div', { class: 'list-row', 'data-day': String(i), 'data-kind': d.kind },
      h('span', { class: 'date' }, DAYS[d.weekday]), h('span', { class: 'grow' }, DAY_KIND[d.kind] || d.kind)))),
    h('p', { class: 'small muted' }, 'Keine zusätzlichen Trainingstage für Cardio.'));
  const slots = h('div', { class: 'card stack' },
    h('div', { class: 'group-label' }, 'Termine: Minuten vs. Zeitbudget'),
    h('div', { class: 'list' }, w.slots.map((/** @type {any} */ s) => h('div', { class: 'list-row', 'data-slot': s.slotId },
      h('div', { class: 'grow' },
        h('div', {}, `${DAYS[s.weekday]} · ${DAY_KIND[s.kind] || s.kind}${s.order && s.order.length > 1 ? ` (${s.order.map((/** @type {string} */ o) => (o === 'strength' ? 'Kraft' : 'Ausdauer')).join(' → ')})` : ''}`),
        h('div', { class: 'small muted' }, `${s.minutes.typical} Min (lang ${s.minutes.long}) von ${s.budgetMinutes} Min ${s.budgetKind === 'hard' ? 'fest' : 'flexibel'}`),
        h('div', { class: 'small muted' }, SLOT_STATUS[s.status] || s.status))))));
  const blocks = h('div', { class: 'card stack' },
    h('div', { class: 'group-label' }, 'Ausdauerblöcke'),
    ...w.cardioBlocks.map((/** @type {any} */ b) => {
      const ii = b.intensityIntent || {};
      return h('div', { class: 'stack', 'data-block': b.blockId },
        h('div', {}, `${DAYS[(w.slots.find((/** @type {any} */ s) => s.slotId === b.slotId) || { weekday: 0 }).weekday]} · Rad (stationär, simuliert)`),
        h('div', { class: 'small muted' }, b.segments.map((/** @type {any} */ s) => `${s.kind === 'warmup' ? 'Einfahren' : s.kind === 'cooldown' ? 'Ausfahren' : 'Hauptteil'} ${mins(s.durationSec)} Min`).join(' · ')),
        h('div', { class: 'small' }, `Anstrengung ${range(ii.range || [])} auf der Skala 0–10 · Sprechtest: ${TALK[ii.talkIntent] || 'unbekannt'}`));
    }),
    h('p', { class: 'note small' }, 'Keine Herzfrequenz-Vorgabe und keine Energieangaben. Steuerung über Sprechtest und Anstrengung (0–10).'));
  const pr = /** @type {any} */ (TE.proposeCardioProgression({ safety: F.SAFE, readinessDecision: 'REGULAR', phase: 'regular', block: F.CARDIO_BLOCK, progressionOptIn: true, logs: F.CARDIO_LOGS, asOf: F.ASOF, planRevision: 'plan-1', profileRevision: 'prof-1', time: cardioTime(w.slots[0]) }));
  const held = /** @type {any} */ (TE.proposeCardioProgression({ safety: F.SAFE, readinessDecision: 'REGULAR', phase: 'regular', block: F.CARDIO_BLOCK, progressionOptIn: true, logs: F.CARDIO_LOGS_HELD, asOf: F.ASOF, planRevision: 'plan-1', profileRevision: 'prof-1', time: cardioTime(w.slots[0]) }));
  const ch = pr.proposal && pr.proposal.changes.workDurationSec;
  const logRow = (/** @type {any} */ l) => h('div', { class: 'list-row small' },
    h('span', { class: 'date' }, l.localDate.split('-').reverse().slice(0, 2).join('.') + '.'),
    h('span', { class: 'grow' }, `Hauptteil ${mins(l.actualSegments[1].durationSec)} Min · Anstrengung ${l.mainEffort.value}/10 · ${TALK[l.talkTest] || l.talkTest}`));
  const prog = h('div', { class: 'card stack' },
    h('div', { class: 'group-label' }, 'Ausdauer-Progression'),
    h('div', { class: 'list' }, F.CARDIO_LOGS.map(logRow)),
    ch ? h('p', {}, h('strong', {}, `Hauptteil ${mins(ch.from)} → ${mins(ch.to)} Min`), ' bei gleicher Intensität') : h('p', {}, TE.CARDIO_TEXT[/** @type {keyof typeof TE.CARDIO_TEXT} */ (pr.code)] || pr.code),
    ...pr.explanation.map((/** @type {string} */ t) => h('p', { class: 'small' }, t)),
    S.cardioResult ? h('p', { class: 'note', 'data-code': 'CARDIO_RESULT' }, S.cardioResult.applied ? `Übernommen: Hauptteil jetzt ${mins(S.cardioResult.newWorkDurationSec)} Min` : 'Abgelehnt – Dauer bleibt 20 Min') : null,
    ch && !S.cardioResult ? h('button', { class: 'btn primary block', 'data-action': 'cardio-open', onclick: () => openCardio(pr) }, 'Vorschlag ansehen') : null);
  const heldCard = h('div', { class: 'card stack' },
    h('div', { class: 'group-label' }, 'Vergleich: letzte Einheit nur wenige Worte möglich'),
    h('div', { class: 'list' }, F.CARDIO_LOGS_HELD.map(logRow)),
    h('p', { class: 'warnbox', 'data-code': 'CARDIO_HELD' }, `Keine Steigerung: ${TE.CARDIO_TEXT[/** @type {keyof typeof TE.CARDIO_TEXT} */ (held.code)] || held.code}`));
  return [week, slots, blocks, prog, heldCard];
}

/** @param {any} pr */
function openCardio(pr) {
  const ch = pr.proposal.changes.workDurationSec;
  openSheet('Ausdauer steigern?', (/** @type {any} */ close) => h('div', { class: 'stack', 'data-dialog': 'cardio' },
    h('div', { class: 'list' },
      diffRow('Hauptteil', `${mins(ch.from)} Min`, `${mins(ch.to)} Min`),
      diffRow('Intensität', 'moderat (Sprechen möglich, Singen nicht)', 'moderat (Sprechen möglich, Singen nicht)')),
    h('p', { class: 'small muted' }, 'Nur eine Größe ändert sich. Bisherige Einheiten bleiben unverändert.'),
    dialogButtons('cardio', 'Steigerung übernehmen', (choice) => {
      const r = TE.applyCardioProposal(pr.proposal, { planRevision: 'plan-1', profileRevision: 'prof-1', safety: F.SAFE }, choice);
      if (r.applied || r.code === 'REJECTED_BY_USER') S.cardioResult = r; else toast(`Nicht übernommen (${r.code}).`);
      refresh();
    }, close)));
}

// ───────────────────────── Anpassungen ─────────────────────────

function tabAdapt() {
  const reports = S.adaptReport ? [...F.OPEN_REPORT] : [];
  const vb = { planVersion: 'plan-1', safetyRevision: S.bind.safetyRevision };
  const cand = /** @type {any} */ (TE.deloadCandidate(F.DELOAD_SESSIONS, F.DELOAD_CHECKINS, F.ASOF, { safetyReports: reports }));
  const dl = cand.candidate ? /** @type {any} */ (TE.planDeload(S.basePlan, { ...vb, trigger: cand, durationDays: 7 })) : null;
  const re = /** @type {any} */ (TE.planReentry(S.basePlan, { ...vb, lastTrainingDate: F.LAST_TRAINING, asOf: F.ASOF, safety: F.SAFE, safetyReports: reports, readinessConfirmed: S.ready }));
  const toggle = h('div', { class: 'card stack' },
    h('div', { class: 'group-label' }, 'Anpassungen (Entlastung, Wiedereinstieg)'),
    h('p', { class: 'small muted' }, 'Vorschläge der Engine. Übernahme nur über den Dialog; Trainingstage bleiben gleich, nichts wird nachgeholt.'),
    h('button', { class: `chip ${S.adaptReport ? 'sel' : ''}`, 'data-action': 'toggle-adapt-report', onclick: () => { S.adaptReport = !S.adaptReport; refresh(); } },
      S.adaptReport ? 'Offene Schmerzmeldung (simuliert): an' : 'Offene Schmerzmeldung (simuliert): aus'));
  const deload = h('div', { class: 'card stack', 'data-adapt': 'deload' },
    h('h3', {}, 'Entlastungswoche'),
    h('p', { class: 'small muted' }, `Grundlage: ${F.DELOAD_SESSIONS.length} Einheiten mit vergleichbarem Leistungsabfall und gemeldeter ungewöhnlicher Ermüdung.`),
    S.adaptReport || !cand.candidate
      ? h('p', { class: 'warnbox', 'data-code': 'DELOAD_BLOCKED' }, cand.code === 'SAFETY_REVIEW_FIRST' ? 'Gesperrt: offene Schmerzmeldung – zuerst den Sicherheitsablauf nutzen. Kein Entlastungsvorschlag.' : `Kein Vorschlag (${cand.code}).`)
      : h('p', {}, dl && dl.ok ? `Vorschlag: 7 Tage leichter · Arbeitssätze pro Woche ${dl.weeklySets.before} → ${dl.weeklySets.after}` : `Kein Vorschlag (${dl ? dl.code : '–'}).`),
    S.deloadResult ? h('p', { class: 'note', 'data-code': 'DELOAD_RESULT' }, S.deloadResult.applied ? 'Übernommen: Entlastungswoche (7 Tage), danach Überprüfung.' : 'Abgelehnt – nichts geändert.') : null,
    !S.adaptReport && dl && dl.ok && !S.deloadResult ? h('button', { class: 'btn primary block', 'data-action': 'deload-open', onclick: () => openDeload(dl) }, 'Vorschlag ansehen') : null);
  const reBlocked = !re.ok;
  const reentry = h('div', { class: 'card stack', 'data-adapt': 'reentry' },
    h('h3', {}, 'Wiedereinstieg'),
    h('p', { class: 'small muted' }, `Letztes Training (synthetisch): ${F.LAST_TRAINING.split('-').reverse().join('.')}`),
    h('button', { class: `chip ${S.ready ? 'sel' : ''}`, 'data-action': 'toggle-ready', onclick: () => { S.ready = !S.ready; refresh(); } }, S.ready ? 'Ich bin bereit: bestätigt' : 'Ich bin bereit: noch nicht bestätigt'),
    reBlocked ? h('p', { class: 'warnbox', 'data-code': 'REENTRY_BLOCKED' }, re.code === 'SAFETY_BLOCK' ? 'Gesperrt: offene Schmerzmeldung – zuerst den Sicherheitsablauf nutzen.'
      : re.code === 'READINESS_CONFIRMATION_REQUIRED' ? 'Noch kein Vorschlag: bestätige zuerst, dass du bereit bist. Kein Wiedereinstieg allein durch Zeitablauf.' : `Kein Vorschlag (${re.code}).`)
      : h('p', {}, `Vorschlag nach ${re.gapDays} Tagen Pause: weniger Sätze, mehr Reserve, Last neu kalibrieren.`),
    S.reentryResult ? h('p', { class: 'note', 'data-code': 'REENTRY_RESULT' }, S.reentryResult.applied ? 'Übernommen: Wiedereinstieg.' : 'Abgelehnt – nichts geändert.') : null,
    !reBlocked && !S.reentryResult ? h('button', { class: 'btn primary block', 'data-action': 'reentry-open', onclick: () => openReentry(re) }, 'Vorschlag ansehen') : null);
  return [toggle, deload, reentry];
}

/** @param {any} dl */
function openDeload(dl) {
  openSheet('Entlastungswoche übernehmen?', (/** @type {any} */ close) => h('div', { class: 'stack', 'data-dialog': 'deload' },
    h('div', { class: 'list' },
      diffRow('Arbeitssätze pro Woche', dl.weeklySets.before, dl.weeklySets.after),
      diffRow('Trainingstage', 'gleich', 'gleich'),
      diffRow('Dauer', '–', '7 Tage')),
    ...dl.explanation.map((/** @type {string} */ t) => h('p', { class: 'small' }, t)),
    dialogButtons('deload', 'Entlastung übernehmen', (choice) => {
      const r = TE.applyAdaptation(dl.proposal, { planVersion: 'plan-1', safetyRevision: S.bind.safetyRevision, safety: F.SAFE, safetyReports: S.adaptReport ? [...F.OPEN_REPORT] : [], phase: 'deload_proposed' }, choice);
      if (r.applied || r.code === 'REJECTED_BY_USER') S.deloadResult = r; else toast(`Nicht übernommen (${r.code}).`);
      refresh();
    }, close)));
}

/** @param {any} re */
function openReentry(re) {
  const sets = (/** @type {any[]} */ ss) => ss.reduce((n, s) => n + s.exercises.reduce((/** @type {number} */ m, /** @type {any} */ e) => m + e.sets, 0), 0);
  openSheet('Wiedereinstieg übernehmen?', (/** @type {any} */ close) => h('div', { class: 'stack', 'data-dialog': 'reentry' },
    h('div', { class: 'list' },
      diffRow('Arbeitssätze pro Woche', sets(S.basePlan.sessions), sets(re.sessions)),
      diffRow('Last', 'bisher', 'neu kalibrieren'),
      diffRow('Ausgefallene Einheiten', '–', 'nicht nachholen')),
    ...re.explanation.map((/** @type {string} */ t) => h('p', { class: 'small' }, t)),
    dialogButtons('reentry', 'Wiedereinstieg übernehmen', (choice) => {
      const r = TE.applyAdaptation(re.proposal, { planVersion: 'plan-1', safetyRevision: S.bind.safetyRevision, safety: F.SAFE, safetyReports: S.adaptReport ? [...F.OPEN_REPORT] : [], phase: 'reentry_proposed' }, choice);
      if (r.applied || r.code === 'REJECTED_BY_USER') S.reentryResult = r; else toast(`Nicht übernommen (${r.code}).`);
      refresh();
    }, close)));
}

// ───────────────────────── KI-Coach ─────────────────────────

/** Zu erklärende Engine-Entscheidungen (alle aus der Engine berechnet). @returns {Record<string, any>} */
function explainables() {
  const bench = F.historyCases()[0];
  const dec = /** @type {any} */ (TE.recommendProgression(bench.ctx, S.db));
  const rd = /** @type {any} */ (TE.assessReadiness({ safety: F.SAFE, phase: 'regular', session: F.CHECKIN_SESSION, preCheckin: { checkinId: 'sim-q2', sessionId: F.CHECKIN_SESSION.sessionId, phase: 'pre', recordedAt: F.CHECKIN_AT, sleepQuality: 'poor' } }));
  /** @type {Record<string, any>} */
  const out = {
    progression: { label: 'Progression Bankdrücken', decision: dec.decision, codes: dec.codes, numbers: dec.proposal ? [dec.proposal.currentLoad, dec.proposal.nextLoad] : [], engineText: dec.explanation },
    readiness: { label: 'Check-in (Schlaf schlecht)', decision: rd.decision, codes: rd.codes, numbers: [], engineText: rd.explanation },
  };
  return out;
}

function tabCoach() {
  const ex = explainables();
  const modes = h('div', { class: 'card stack' },
    h('div', { class: 'group-label' }, 'Simulierte KI · Fehlermodus'),
    h('div', { class: 'chips' }, Object.entries(AI_MODES).map(([k, l]) => h('button', { class: `chip ${S.aiMode === k ? 'sel' : ''}`, 'data-ai-mode': k, onclick: () => {
      S.aiMode = k;
      if (k === 'quota') S.quota = TE.createSimulatedQuota({ limit: QUOTA_LIMIT, used: QUOTA_LIMIT });
      refresh();
    } }, l))),
    h('p', { class: 'small muted' }, `Zeitüberschreitung: Frist ${DEADLINE_MS} ms. Der Modus gilt auch für „Alternative vorschlagen“ im Trainingsplaner.`),
    h('div', { class: 'row' },
      h('span', { class: 'grow small', 'data-code': 'QUOTA' }, `KI-Kontingent (simuliert): ${S.quota.used} von ${S.quota.limit} genutzt`),
      h('button', { class: 'btn small', 'data-action': 'quota-reset', onclick: () => { S.quota = TE.createSimulatedQuota({ limit: QUOTA_LIMIT, used: 0 }); if (S.aiMode === 'quota') S.aiMode = 'normal'; refresh(); } }, 'Zurücksetzen')));
  const cur = ex[S.explainKey] || ex.progression;
  const r = S.coachResult;
  const ask = h('div', { class: 'card stack' },
    h('div', { class: 'group-label' }, 'Entscheidung erklären'),
    h('div', { class: 'chips' }, Object.entries(ex).map(([k, d]) => h('button', { class: `chip ${S.explainKey === k ? 'sel' : ''}`, 'data-explain': k, onclick: () => { S.explainKey = k; S.coachResult = null; refresh(); } }, d.label))),
    h('p', { class: 'small muted' }, `Engine-Entscheidung (Code): ${cur.decision} – die KI darf sie nur formulieren, nicht ändern.`),
    h('button', { class: 'btn primary block', 'data-action': 'coach-explain', disabled: S.coachBusy, onclick: () => explain(cur) }, S.coachBusy ? 'Wird formuliert …' : 'Erklären lassen'),
    r ? h('div', { class: 'stack', 'data-code': 'COACH_RESULT', 'data-source': r.source },
      r.source === 'ai_phrased' ? h('div', { class: 'pill', 'data-code': 'AI_LABEL' }, AI_LABEL) : h('div', { class: 'pill', 'data-code': 'AI_FALLBACK' }, fallbackNote(r.ai && r.ai.code)),
      h('p', {}, r.text),
      r.source === 'ai_phrased' ? h('p', { class: 'small muted' }, `Engine-Text: ${r.engineText}`) : null) : null);
  return [modes, ask];
}

/** @param {any} d */
async function explain(d) {
  if (S.coachBusy) return;
  S.coachBusy = true; S.coachResult = null; refresh();
  try { S.coachResult = await TE.coachExplain(makeAdapter(), { decision: d.decision, codes: d.codes, numbers: d.numbers, engineText: d.engineText }, { ...S.bind }); }
  catch { S.coachResult = { source: 'engine', text: d.engineText.join(' '), ai: { code: 'ERROR' } }; }
  finally { S.coachBusy = false; }
  refresh();
}

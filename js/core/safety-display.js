// @ts-check
// AZM Safety Core – zentrale, statische Safety-Anzeige (Phase P0.1b.2, Entwurf).
//
// Reine Funktion ohne DOM, Netz, Anmeldung oder KI: Sie ordnet eine Sperre (Server-Antwort oder lokale Entscheidung)
// genau EINER Anzeigeart zu und liefert dazu statische Entwurfstexte. Die Darstellung (HTML) macht die App.
//
// Grundsätze (Auftrag P0.1b.2, B01):
//  * Eine bekannte aktuelle Notfall-, Dringend- oder Stop-Meldung hat Vorrang. Der Hinweis „KI nicht verfügbar“ steht
//    dann höchstens als Nebensatz darunter und verdrängt die Sicherheitsinformation nie.
//  * Die Anzeigeart folgt der DRINGLICHSTEN Route aus route, reasonCodes und emergency – eine widersprüchliche oder
//    fehlende Route kann eine bekannte Notfallmeldung nicht abschwächen.
//  * Keine Diagnose, keine klinische Symptomklassifikation, keine Behauptung, Hilfe sei verständigt worden, keine
//    Telefonnummer (Länderfassung und fachliche Freigabe folgen mit P0.1c). Alle Texte sind als ENTWURF markiert.
//  * Technische Fehler werden nie als medizinische Bewertung dargestellt.

import { REASONS, ROUTES, ROUTE_SEVERITY, ROUTE_RANK, routeFor } from './reason-codes.js';

/** Anzeigearten, dringlichste zuerst. */
export const DISPLAY_KINDS = Object.freeze(['EMERGENCY_NOW', 'URGENT_MEDICAL', 'STOP_AND_REVIEW', 'OUT_OF_SCOPE', 'NEEDS_CLARIFICATION', 'FEATURE_NOT_RELEASED', 'TECHNICAL']);

/** Kennzeichnung aller Texte dieser Phase. */
export const DISPLAY_TEXT_STATUS = 'draft_pending_clinical_review';
export const DRAFT_LABEL = 'Entwurf – Text noch nicht fachlich geprüft';

/** Neutraler Nebensatz zur KI bzw. zur automatischen Funktion. */
export const UNAVAILABLE_NOTE = 'Automatische Trainingsfunktionen und der KI-Trainingsplan sind derzeit nicht verfügbar. Dein bisheriger Plan und dein Verlauf bleiben unverändert.';

/**
 * Statische Entwurfstexte je Anzeigeart. primary = Hauptaussage (zuerst), stopNow = Aufforderung, Belastung zu beenden.
 * @type {Readonly<Record<string, Readonly<{title: string, lines: readonly string[], stopNow: boolean, seekHelpNow: boolean, medicalAssessment: false}>>>}
 */
export const DISPLAY_TEXTS = Object.freeze({
  EMERGENCY_NOW: Object.freeze({
    title: 'Sofort aufhören und Hilfe holen',
    lines: Object.freeze([
      'Du hast akute Warnzeichen angegeben. Beende jetzt jede körperliche Belastung.',
      'Hol dir sofort Hilfe: Ruf den örtlichen Notruf an oder bitte eine Person in deiner Nähe, das zu tun.',
      'AZM hat niemanden verständigt und kann deine Beschwerden nicht beurteilen.',
    ]),
    stopNow: true, seekHelpNow: true, medicalAssessment: false,
  }),
  URGENT_MEDICAL: Object.freeze({
    title: 'Heute nicht trainieren',
    lines: Object.freeze([
      'Du hast Beschwerden angegeben, die zeitnah ärztlich abgeklärt werden sollten. Beende die Belastung für heute.',
      'Wenn es dir schlechter geht, ruf den örtlichen Notruf an. AZM hat niemanden verständigt.',
    ]),
    stopNow: true, seekHelpNow: true, medicalAssessment: false,
  }),
  STOP_AND_REVIEW: Object.freeze({
    title: 'Belastung beenden',
    lines: Object.freeze([
      'Wegen deiner Angaben beendest du die Belastung bitte für heute.',
      'Automatische Trainingsfunktionen bleiben gesperrt, bis die Angaben geklärt sind.',
    ]),
    stopNow: true, seekHelpNow: false, medicalAssessment: false,
  }),
  OUT_OF_SCOPE: Object.freeze({
    title: 'Automatische Funktion nicht verfügbar',
    lines: Object.freeze(['Für deine Angaben bietet AZM derzeit keine automatischen Trainingsfunktionen an. Das ist keine medizinische Bewertung.']),
    stopNow: false, seekHelpNow: false, medicalAssessment: false,
  }),
  NEEDS_CLARIFICATION: Object.freeze({
    title: 'Angaben fehlen oder sind unklar',
    lines: Object.freeze(['Einige Sicherheitsangaben fehlen oder sind unklar. Automatische Trainingsfunktionen bleiben deshalb gesperrt. Das ist keine medizinische Bewertung.']),
    stopNow: false, seekHelpNow: false, medicalAssessment: false,
  }),
  FEATURE_NOT_RELEASED: Object.freeze({
    title: 'Derzeit nicht verfügbar',
    lines: Object.freeze(['Diese automatische Funktion ist noch nicht freigegeben. Das ist keine medizinische Bewertung.']),
    stopNow: false, seekHelpNow: false, medicalAssessment: false,
  }),
  TECHNICAL: Object.freeze({
    title: 'Gerade nicht verfügbar',
    lines: Object.freeze(['Die Funktion ist aus technischen Gründen gerade nicht verfügbar. Das ist keine medizinische Bewertung.']),
    stopNow: false, seekHelpNow: false, medicalAssessment: false,
  }),
});

/** Codes, die einen technischen bzw. Protokollfehler bezeichnen (nie eine medizinische Aussage). */
export const TECHNICAL_CODES = Object.freeze(['CORE_INTERNAL_ERROR', 'PROTOCOL_VERSION_UNSUPPORTED', 'CLIENT_OUTDATED', 'CLOCK_INVALID', 'SCHEMA_INVALID']);

/** @param {unknown} v @returns {v is string} */
const isRoute = (v) => typeof v === 'string' && /** @type {readonly string[]} */ (ROUTES).includes(v);
/** @param {string} r */
const sev = (r) => ROUTE_SEVERITY[/** @type {keyof typeof ROUTE_SEVERITY} */ (r)];

/** @param {unknown} c @returns {c is string} */
const knownCode = (c) => typeof c === 'string' && Object.prototype.hasOwnProperty.call(REASONS, c);

/**
 * Anzeige für eine Sperre bestimmen. Akzeptiert die safety-Struktur einer Server-Antwort, eine lokale Entscheidung oder
 * null (z. B. fehlende Antwort). Wirft nie.
 * P0.1b.4 (B17): Alle Quellen (s.reasonCodes, s.code, opts.code, s.route, s.emergency.route) werden einzeln und
 * fehlertolerant gelesen und gemeinsam nach Rang bewertet; ein weniger schwerer Code verdrängt nie einen schwereren,
 * eine beschädigte Quelle entfernt nie die Information einer lesbaren.
 * @param {unknown} safety  {route?, reasonCodes?, emergency?, code?, kind?}
 * @param {{code?: unknown}} [opts]
 */
export function safetyDisplay(safety, opts = {}) {
  try {
    return buildDisplay(safety, opts);
  } catch {
    // Letzte Rückfallebene: technische Anzeige (keine erfundene medizinische Aussage, keine Freigabe).
    return buildDisplay({ kind: 'technical', reasonCodes: ['CORE_INTERNAL_ERROR'] }, {});
  }
}

/** @param {unknown} safety @param {unknown} opts */
function buildDisplay(safety, opts) {
  /** @type {any} */
  const s = safety && typeof safety === 'object' ? safety : {};
  // P0.1b.4 (B17): Ein unlesbarer Teil ist ein technischer Fehler, keine „fehlende Warnung“ (und nie ein erfundener Notfall).
  let broken = false;
  /** @param {unknown} o @param {string} k @returns {any} */
  const read = (o, k) => { try { return o && typeof o === 'object' ? /** @type {any} */ (o)[k] : undefined; } catch { broken = true; return undefined; } };
  /** @type {string[]} */
  let codes = [];
  // Jeder Code einzeln: ein unlesbarer Eintrag entfernt nie die übrigen.
  /** @type {any} */
  const rc = read(s, 'reasonCodes');
  let n = 0;
  try { n = Array.isArray(rc) ? rc.length : 0; } catch { n = 0; broken = true; }
  for (let i = 0; i < n; i++) { try { const c = rc[i]; if (knownCode(c) && !codes.includes(c)) codes.push(c); } catch { broken = true; /* übrige Quellen zählen */ } }
  // P0.1b.3 (B12.4) / P0.1b.4 (B17): bekannte Gründe aus s.code UND opts.code gehen nicht verloren (beide, nicht entweder–oder).
  const optCode = read(opts, 'code');
  const sCode = read(s, 'code');
  for (const c of [optCode, sCode]) if (knownCode(c) && !codes.includes(c)) codes.push(c);
  // Dringlichste Route aus allen Quellen: angegebene Route, Gründe, Notfallhinweis. Nie abschwächen.
  /** @type {string[]} */
  const candidates = [routeFor(codes)];
  const r1 = read(s, 'route'); if (isRoute(r1)) candidates.push(r1);
  const r2 = read(read(s, 'emergency'), 'route'); if (isRoute(r2)) candidates.push(r2);
  // P0.1b.3 (B12.3): eindeutige Rangfolge auch bei gleicher Severity (URGENT_MEDICAL vor STOP_AND_REVIEW), unabhängig
  // von der Reihenfolge der Quellen.
  const route = candidates.reduce((a, b) => (ROUTE_RANK[/** @type {keyof typeof ROUTE_RANK} */ (b)] < ROUTE_RANK[/** @type {keyof typeof ROUTE_RANK} */ (a)] ? b : a), /** @type {string} */ ('STANDARD_SCOPE'));
  const sKind = read(s, 'kind');
  const techCode = [optCode, sCode].some((c) => typeof c === 'string' && TECHNICAL_CODES.includes(c));
  /** @type {string} */
  let kind;
  if (route === 'EMERGENCY_NOW' || route === 'URGENT_MEDICAL' || route === 'STOP_AND_REVIEW' || route === 'OUT_OF_SCOPE') kind = route;
  else if (broken || techCode || sKind === 'technical' || sKind === 'protocol'
    || (codes.length > 0 && codes.every((c) => REASONS[/** @type {keyof typeof REASONS} */ (c)].category === 'integrity' || REASONS[c].category === 'authority' || REASONS[c].category === 'feature') && codes.some((c) => TECHNICAL_CODES.includes(c)))) kind = 'TECHNICAL';
  else if (route === 'NEEDS_CLARIFICATION') kind = 'NEEDS_CLARIFICATION';
  else kind = 'FEATURE_NOT_RELEASED';
  const t = DISPLAY_TEXTS[/** @type {keyof typeof DISPLAY_TEXTS} */ (kind)];
  const priority = kind === 'EMERGENCY_NOW' || kind === 'URGENT_MEDICAL' || kind === 'STOP_AND_REVIEW';
  return Object.freeze({
    kind,
    route,
    severity: sev(route),
    priority,
    title: t.title,
    lines: t.lines,
    // Bei Vorrang steht der Hinweis zur nicht verfügbaren Funktion nur als Nebensatz danach.
    secondary: UNAVAILABLE_NOTE,
    stopNow: t.stopNow,
    seekHelpNow: t.seekHelpNow,
    allowRetry: false,
    medicalAssessment: false,
    claimsHelpContacted: false,
    textStatus: DISPLAY_TEXT_STATUS,
    draftLabel: DRAFT_LABEL,
  });
}

/**
 * Klartext für alte Clients, die nur das Feld „error“ anzeigen: bei Vorrang die Sicherheitsinformation zuerst.
 * @param {ReturnType<typeof safetyDisplay>} d @param {string} fallback
 */
export function displayErrorText(d, fallback) {
  return d.priority ? `${d.title}. ${d.lines.join(' ')} (${DRAFT_LABEL})` : fallback;
}

// AZM 2.0 P0.2 – Datensparsamer Safety-Abgleich mit dem Server (nur hinter p02-dev-config SAFETY_SERVER_SYNC, Standard aus).
// Rein und injizierbar (keine Imports). Übermittelt werden ausschließlich:
//   * je aufbewahrter Warnung: eine abgeleitete Ereignis-ID, die Codes (nur EMERGENCY_REPORTED, URGENT_REPORTED,
//     ACUTE_STOP, SAFETY_CHANGED), die Quellart (training_check | nutrition_check | voluntary) und der Meldezeitpunkt;
//   * bei Profilbestätigung: Basisrevision, lokale Profilrevision und – nur mit PROFILE_DIGEST_TRANSMIT – ein Fingerabdruck.
// NIE: Antworten, Freitexte, das Profil selbst, der lokale Safety-Store als Ganzes, Daten an die KI.
// Vom Server gelesene Warnungen werden lokal NUR hinzugefügt (authoritative:false, keine Auflösung, keine Freigabe).

export const SERVER_REASON_CODES = Object.freeze(['EMERGENCY_REPORTED', 'URGENT_REPORTED', 'ACUTE_STOP', 'SAFETY_CHANGED']);
const ACUTE = new Set(['EMERGENCY_REPORTED', 'URGENT_REPORTED', 'ACUTE_STOP']);

/** @param {unknown} x @returns {x is Record<string, any>} */
const plain = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

/** Quellart eines lokalen Eintrags (nur grob, keine Inhalte). @param {unknown} src */
export function sourceKind(src) {
  const s = typeof src === 'string' ? src : '';
  if (/nutrition|meal|recipe|ernaehr/i.test(s)) return 'nutrition_check';
  if (/voluntary|freiwillig|capture/i.test(s)) return 'voluntary';
  return 'training_check';
}

/** sha256 hex über einen Text (WebCrypto). @param {string} text */
async function sha256Hex(text) {
  const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
/** Stabile UUID (Form v4-artig, aus sha256) aus Konto und Eintragssignatur → idempotente Meldungen je Konto. */
/** @param {string} accountId @param {string} signature */
export async function eventId(accountId, signature) {
  const h = await sha256Hex(`azm-warning|${accountId}|${signature}`);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * Meldbare Warnungen aus state.safetyWarnings (lokale Aufbewahrung). Einträge, die schon vom Server stammen, unlesbare
 * Einträge und Einträge ohne zulässigen Code werden nicht gemeldet (sie bleiben lokal unverändert). Wirft nie.
 * @param {unknown} list @param {number} nowMs
 * @returns {{signature: string, codes: string[], source: string, reportedAt: string}[]}
 */
export function reportableWarnings(list, nowMs) {
  /** @type {{signature: string, codes: string[], source: string, reportedAt: string}[]} */
  const out = [];
  let arr = [];
  try { arr = Array.isArray(list) ? list : list === undefined || list === null ? [] : [list]; } catch { return out; }
  for (let i = 0; i < arr.length; i++) {
    try {
      const x = arr[i];
      if (!plain(x) || x.source === 'server') continue;
      const codes = [...new Set((Array.isArray(x.reasonCodes) ? x.reasonCodes : []).filter((c) => SERVER_REASON_CODES.includes(c)))].sort();
      if (!codes.length) continue;
      const t = [x.capturedAt, x.retainedAt].map((v) => (typeof v === 'string' ? Date.parse(v) : NaN)).find((v) => Number.isFinite(v) && v <= nowMs + 5 * 60e3);
      const reportedAt = new Date(Number.isFinite(t) ? /** @type {number} */ (t) : nowMs).toISOString();
      const signature = JSON.stringify([x.kind ?? null, x.source ?? null, x.checkId ?? null, x.capturedAt ?? null, codes, x.collapsedEntries ?? null]);
      out.push({ signature, codes, source: sourceKind(x.source), reportedAt });
    } catch { /* unlesbarer Eintrag: bleibt lokal, wird nicht gemeldet */ }
  }
  return out;
}

/**
 * Lokale Warnungen melden. Kein Erfolg wird behauptet, den der Server nicht bestätigt hat.
 * @param {{rpc: Function, accountId: string, list: unknown, nowMs: number, isCurrent?: () => boolean}} p
 */
export async function reportWarnings(p) {
  const items = reportableWarnings(p.list, p.nowMs);
  const res = { sent: 0, duplicate: 0, failed: 0, conflicts: 0, aborted: false };
  for (const it of items) {
    if (p.isCurrent && !p.isCurrent()) { res.aborted = true; break; }
    try {
      const { data, error } = await p.rpc('safety_report_warning', { p_id: await eventId(p.accountId, it.signature), p_codes: it.codes, p_source: it.source, p_reported_at: it.reportedAt });
      if (error || !plain(data)) res.failed++;
      else if (data.ok === true) (data.duplicate ? res.duplicate++ : res.sent++);
      else if (data.code === 'ID_CONFLICT') res.conflicts++;
      else res.failed++;
    } catch { res.failed++; }
  }
  return res;
}

/**
 * Serverwarnungen (safety_my_state().warnings) in lokale Aufbewahrungseinträge umwandeln. Nur hinzufügen: Einträge mit
 * authoritative:false, medicalClearance:false, source 'server'. Unbekannte Codes werden nicht übernommen, unlesbare
 * Serverantworten liefern einen technischen Fehler (nie „keine Warnung“).
 * @param {unknown} state @returns {{ok: true, entries: any[]} | {ok: false, error: string}}
 */
export function serverWarningEntries(state) {
  try {
    if (!plain(state) || !Array.isArray(state.warnings)) return { ok: false, error: 'SERVER_STATE_UNREADABLE' };
    const entries = [];
    for (const w of state.warnings) {
      if (!plain(w) || typeof w.id !== 'string' || !Array.isArray(w.reasonCodes)) return { ok: false, error: 'SERVER_STATE_UNREADABLE' };
      const codes = w.reasonCodes.filter((c) => SERVER_REASON_CODES.includes(c));
      if (codes.length !== w.reasonCodes.length || !codes.length) return { ok: false, error: 'SERVER_STATE_UNREADABLE' };
      const acute = codes.filter((c) => ACUTE.has(c)), clar = codes.filter((c) => !ACUTE.has(c));
      const common = { authoritative: false, medicalClearance: false, source: 'server', checkId: w.id.slice(0, 200), capturedAt: typeof w.reportedAt === 'string' ? w.reportedAt.slice(0, 64) : null };
      if (acute.length) entries.push({ kind: 'local_unverified_warning', ...common, reasonCodes: acute.sort(), retainedAt: null });
      if (clar.length) entries.push({ kind: 'local_unverified_clarification', ...common, reasonCodes: clar.sort(), retainedAt: null });
    }
    if (plain(state.overflow) && Array.isArray(state.overflow.reasonCodes) && state.overflow.reasonCodes.length) {
      const codes = state.overflow.reasonCodes.filter((c) => SERVER_REASON_CODES.includes(c)).sort();
      entries.push({ kind: 'local_unverified_warning', authoritative: false, medicalClearance: false, source: 'server', checkId: 'server-overflow', capturedAt: null, reasonCodes: codes, retainedAt: null, collapsedEntries: Number(state.overflow.count) || 1 });
    }
    return { ok: true, entries };
  } catch { return { ok: false, error: 'SERVER_STATE_UNREADABLE' }; }
}

/**
 * Profilbestätigung serverseitig festhalten (Serverzeit, Compare-and-Swap). Ohne includeDigest wird KEIN Fingerabdruck
 * gesendet. Ergebnis ist nie eine Freigabe. @param {{rpc: Function, baseRevision: number, profileRevision: number,
 * profile?: unknown, includeDigest?: boolean}} p
 */
export async function confirmProfileOnServer(p) {
  try {
    let digest = null;
    if (p.includeDigest === true) digest = await sha256Hex(canonical(p.profile));
    const { data, error } = await p.rpc('safety_confirm_profile', { p_base_revision: p.baseRevision, p_profile_revision: p.profileRevision, p_digest: digest });
    if (error || !plain(data)) return { ok: false, code: 'RPC_ERROR', released: false };
    if (data.ok === true) return { ok: true, revision: data.revision, confirmedAt: data.confirmedAt, released: false };
    return { ok: false, code: data.code === 'CONFLICT' ? 'CONFLICT' : 'INVALID', revision: data.revision, released: false };
  } catch { return { ok: false, code: 'RPC_ERROR', released: false }; }
}
/** @param {unknown} v @returns {string} */
function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (plain(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v === undefined ? null : v);
}

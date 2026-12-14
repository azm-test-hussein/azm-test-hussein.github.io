// AZM 2.0 P0.2 – Absicherung asynchroner KI-Ergebnisse (Ernährungsplan, Rezept, Trainingsplan). Rein, injizierbar.
//
// Ein Ergebnis wird nur gespeichert/angezeigt, wenn UNMITTELBAR davor gilt:
//  * derselbe App-Kontext (kein Konto-/Gastwechsel, kein Abmelden, kein Zurücksetzen seit dem Start),
//  * dasselbe angemeldete Konto,
//  * dieselbe Safety-Lage (Warnungen, Klärungsbedarf, Profilstand) wie beim Start – jede Änderung verwirft das Ergebnis,
//    eine nicht lesbare Lage ebenso (nie „keine Warnung“),
//  * es ist die jüngste Anfrage dieser Art (spätere Antworten älterer Anfragen werden verworfen).
// Doppelte Anfragen derselben Art werden abgewiesen, solange eine läuft.

export const GUARD_REASONS = Object.freeze(['CONTEXT_CHANGED', 'ACCOUNT_CHANGED', 'SAFETY_CHANGED', 'SAFETY_UNREADABLE', 'SUPERSEDED', 'ENDED']);

/**
 * @param {{context: () => unknown, isCurrent: (ctx: unknown) => boolean, userId: () => (string|null),
 *  safetySig: () => (string|null)}} deps safetySig: Signatur der Safety-Lage; null = nicht lesbar
 */
export function createRequestGuards(deps) {
  /** @type {Map<string, number>} */
  const latest = new Map();
  /** @type {Set<string>} */
  const running = new Set();
  let seq = 0;
  /** @returns {string|null} */
  const sig = () => { try { const s = deps.safetySig(); return typeof s === 'string' ? s : null; } catch { return null; } };

  /** Anfrage beginnen. null = gleiche Art läuft schon (Doppelanfrage) oder Safety-Lage nicht lesbar. @param {string} key */
  function begin(key) {
    if (running.has(key)) return null;
    const start = sig();
    if (start === null) return null;
    const id = ++seq;
    latest.set(key, id);
    running.add(key);
    const ctx = deps.context();
    const uid = deps.userId();
    let ended = false;
    /** @returns {{ok: true} | {ok: false, reason: string}} */
    function check() {
      try {
        if (!deps.isCurrent(ctx)) return { ok: false, reason: 'CONTEXT_CHANGED' };
        if (deps.userId() !== uid) return { ok: false, reason: 'ACCOUNT_CHANGED' };
        if (latest.get(key) !== id) return { ok: false, reason: 'SUPERSEDED' };
        const now = sig();
        if (now === null) return { ok: false, reason: 'SAFETY_UNREADABLE' };
        if (now !== start) return { ok: false, reason: 'SAFETY_CHANGED' };
        return { ok: true };
      } catch { return { ok: false, reason: 'CONTEXT_CHANGED' }; }
    }
    return Object.freeze({
      key, id,
      /** Vor Speichern/Anzeigen aufrufen (auch in Bestätigungsdialogen, die später ausgelöst werden). */
      check,
      /** Laufende Anfrage abschließen (Doppelanfragesperre lösen); die Prüfung bleibt für spätere Dialoge gültig. */
      end() { if (!ended) { ended = true; running.delete(key); } },
    });
  }
  return { begin, isRunning: (/** @type {string} */ k) => running.has(k) };
}

/** Nutzertext je Verwerfungsgrund (keine medizinische Bewertung, keine Codes). @param {string} reason */
export function discardText(reason) {
  if (reason === 'SAFETY_CHANGED' || reason === 'SAFETY_UNREADABLE') return 'Deine Sicherheitsangaben haben sich während der Anfrage geändert. Das Ergebnis wurde nicht übernommen.';
  if (reason === 'SUPERSEDED') return 'Eine neuere Anfrage läuft. Dieses Ergebnis wurde nicht übernommen.';
  return 'Konto oder Gerätezustand haben sich geändert. Das Ergebnis wurde nicht übernommen.';
}

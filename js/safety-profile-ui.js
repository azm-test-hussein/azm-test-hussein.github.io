// P0.1c.3b.2 – Oberfläche für das Sicherheitsprofil (nur bei eingeschaltetem Entwicklungs-Flag).
//
// Grundsätze:
//  * Nur die vorhandenen Schemafelder (Altersgruppe + Trainingsthemen des Core) und die vorhandenen Werte; keine
//    Vorauswahl, keine Übernahme aus Altdaten, keine Ableitung (z. B. Schwangerschaft aus dem Geschlecht).
//  * Fehlend, „Weiß ich nicht“ und „Möchte ich nicht sagen“ sind nie „Nein“ und werden so angezeigt.
//  * Ablauf ausschließlich über safety-gate (beginProfileEdit → selectProfileField → confirmProfile), das die vorhandenen
//    Verträge des Erfassungsbausteins und des lokalen Safety-Stores nutzt. „Bestätigt“ erst nach verifiziertem Speichern.
//  * Keine Einstufung, keine Freigabe, keine Auflösung; kein automatischer Start des Trainingsplans.
//  * Akutmeldungen haben Vorrang: Warnanzeige oben im Dialog, Meldeknopf jederzeit erreichbar.
// Alle Texte sind redaktionelle Entwürfe, fachlich ungeprüft (O18/O19).
import { h, openSheet, closeSheet, toast } from './ui.js';
import * as SG from './safety-gate.js';
import * as SCU from './safety-check-ui.js';

const DRAFT = 'Entwurf – Texte fachlich ungeprüft';
let rerender = () => {};
/** @param {() => void} fn */
export const setRerender = (fn) => { rerender = fn; };
export const available = () => SG.storeIntegrationEnabled();

/** Anzeigetext eines Werts. @param {string} key @param {string|undefined} v */
const valueText = (key, v) => (v === undefined ? 'Nicht beantwortet' : key === 'ageBand' ? SG.AGE_TEXTS[v] || v : SG.ANSWER_TEXTS[/** @type {'yes'} */ (v)] || v);

/** Ergebnistexte (Entwürfe). */
const OUTCOME_TEXT = /** @type {Record<string, string>} */ ({
  SAVED: 'Bestätigt und auf diesem Gerät gespeichert (lokal, nicht geprüft). Das ist keine Freigabe; automatische Trainingsfunktionen bleiben gesperrt.',
  NO_CHANGE: 'Keine Änderung – deine bisher bestätigten Angaben gelten unverändert. Es wurde keine neue Bestätigung gespeichert.',
  INCOMPLETE: 'Noch nicht vollständig: Bitte beantworte alle Fragen. „Weiß ich nicht“ und „Möchte ich nicht sagen“ sind möglich.',
  PROFILE_CONFLICT: 'Nicht bestätigt: Dein Sicherheitsprofil wurde inzwischen an anderer Stelle geändert. Bitte öffne es neu.',
  SAVE_FAILED: 'Nicht bestätigt: Speichern ist fehlgeschlagen. Deine Angaben sind nicht gespeichert.',
  WRITE_UNVERIFIED: 'Nicht bestätigt: Es ist unklar, ob gespeichert wurde. Bitte öffne das Profil neu und prüfe es.',
  COORDINATION_UNAVAILABLE: 'Nicht bestätigt: In diesem Browser können Sicherheitsangaben nicht gespeichert werden.',
  STORE_UNREADABLE: 'Nicht bestätigt: Gespeicherte Sicherheitsangaben konnten nicht sicher gelesen werden.',
  CONTEXT_STALE: 'Die Anmeldung hat gewechselt – nichts wurde bestätigt.',
  CONFIRM_IN_PROGRESS: 'Die Bestätigung läuft bereits …',
});
const outcomeText = (/** @type {string} */ o) => OUTCOME_TEXT[o] || `Nicht bestätigt (technischer Fehler: ${o}).`;
/** Hinweis bei nicht verfügbarem Profil. @param {string} st @param {string|null} reason */
const unavailableText = (st, reason) => (st === 'unreadable' ? 'Gespeicherte Sicherheitsangaben konnten nicht sicher gelesen werden. Es wird nichts überschrieben.'
  : reason === 'CONTEXT_UNAVAILABLE' || reason === 'CONTEXT_INVALID' || reason === 'CONTEXT_UNKNOWN' ? 'Das Konto ist gerade nicht bestimmt. Das Sicherheitsprofil ist nicht verfügbar.'
    : 'Sicherheitsangaben sind auf diesem Gerät gerade nicht verfügbar.');

/** Teil der Einstellungskarte „Sicherheit“: Profil erfassen/anzeigen/ändern. */
export function settingsPart() {
  if (!available()) return null;
  const ps = SG.profileState();
  const st = ps.state;
  /** @type {any[]} */
  const parts = [h('h3', {}, 'Sicherheitsprofil')];
  if (st === 'present') {
    parts.push(h('p', { class: 'small', 'data-code': 'SAFETY_PROFILE_STATUS', 'data-state': 'present' }, `Bestätigt (lokale Revision ${ps.profile.revision}, nicht geprüft).`));
    parts.push(h('button', { class: 'btn block', 'data-code': 'SAFETY_PROFILE_VIEW', onclick: (/** @type {Event} */ e) => showProfile(/** @type {HTMLElement} */ (e.currentTarget)) }, 'Sicherheitsprofil anzeigen'));
    parts.push(h('button', { class: 'btn block', 'data-code': 'SAFETY_PROFILE_EDIT', onclick: (/** @type {Event} */ e) => openProfile(/** @type {HTMLElement} */ (e.currentTarget)) }, 'Sicherheitsangaben überprüfen oder ändern'));
  } else if (st === 'none') {
    parts.push(h('p', { class: 'small', 'data-code': 'SAFETY_PROFILE_STATUS', 'data-state': 'none' }, 'Noch kein Sicherheitsprofil vorhanden.'));
    parts.push(h('button', { class: 'btn block', 'data-code': 'SAFETY_PROFILE_EDIT', onclick: (/** @type {Event} */ e) => openProfile(/** @type {HTMLElement} */ (e.currentTarget)) }, 'Sicherheitsprofil erfassen'));
  } else {
    parts.push(h('p', { class: 'small', 'data-code': 'SAFETY_PROFILE_STATUS', 'data-state': st, 'data-reason': ps.reason || '' }, unavailableText(st, ps.reason)));
  }
  return h('div', { class: 'stack', 'data-code': 'SAFETY_PROFILE_PART' }, ...parts);
}

/**
 * Gespeichertes Profil nur anzeigen (keine Änderung, keine neue Zeitmarke).
 * P0.1c.3b.3 (B37): an Kontext und Generation gebunden (Kontowechsel, Gast, Abmelden → schließt; veraltete Knöpfe
 * bewirken nichts). Zeigt bei jeder Änderung der Safety-Lage (anderer Tab, Akutmeldung) den AKTUELLEN Stand: akute
 * Warnung und Meldeknopf oben; eine inzwischen geänderte Revision wird als solche ausgewiesen, nie die alte
 * Momentaufnahme als aktueller Stand. Ein nicht mehr lesbares Profil wird nicht mehr angezeigt.
 * @param {HTMLElement|null} [opener]
 */
export function showProfile(opener = null) {
  if (!available()) return null;
  const ps0 = SG.profileState();
  if (ps0.state !== 'present') { toast(ps0.state === 'none' ? 'Noch kein Sicherheitsprofil vorhanden.' : unavailableText(ps0.state, ps0.reason)); return null; }
  const guard = SG.contextGuard();
  const rev0 = ps0.profile.revision;
  const root = h('div', { class: 'stack', 'data-code': 'SAFETY_PROFILE_SHOW' });
  /** @type {() => void} */
  let unsub = () => {};
  const fr = { close: () => {}, alive: () => true, isClosed: () => false };
  const act = (/** @type {() => void} */ fn) => () => { if (!fr.alive()) return; if (!guard.current()) { stale(); return; } fn(); };
  const stale = () => { fr.close(); toast('Die Anmeldung hat gewechselt – der Dialog wurde geschlossen.'); };
  const n = (/** @type {unknown} */ a) => (Array.isArray(a) ? a.length : 0);
  const paint = () => {
    if (!fr.alive()) return;
    const ps = SG.profileState();
    const notice = SG.currentNotice(SCU.stateRef());
    root.innerHTML = '';
    /** @type {any[]} */
    const parts = [];
    if (notice) parts.push(SG.safetyBox(notice));
    parts.push(h('button', { class: 'btn block sc-entry', 'data-code': 'SAFETY_PROFILE_REPORT', 'data-key': 'report', onclick: act(() => { fr.close(); SCU.openReport(SCU.stateRef, 'voluntary', null); }) }, '🛡 Aktuelle Sicherheitsangaben melden'));
    const clar = SCU.clarBox(); if (clar) parts.push(clar);
    if (ps.state !== 'present') {
      root.setAttribute('data-state', ps.state); root.setAttribute('data-revision', '');
      parts.push(h('p', { class: 'small', 'data-code': 'SAFETY_PROFILE_SHOW_UNAVAILABLE' }, ps.state === 'none' ? 'Es ist kein Sicherheitsprofil mehr gespeichert.' : unavailableText(ps.state, ps.reason)));
    } else {
      const p = ps.profile;
      root.setAttribute('data-state', p.revision === rev0 ? 'current' : 'changed'); root.setAttribute('data-revision', String(p.revision));
      if (p.revision !== rev0) parts.push(h('p', { class: 'small', role: 'status', 'data-code': 'SAFETY_PROFILE_SHOW_CHANGED' }, `Das Sicherheitsprofil wurde inzwischen geändert (vorher Revision ${rev0}). Angezeigt wird jetzt der aktuelle Stand.`));
      parts.push(h('p', { class: 'small' }, `Bestätigte Momentaufnahme, lokale Revision ${p.revision}. Diese Angaben sind nicht geprüft und geben nichts frei.`));
      parts.push(h('dl', { class: 'sp-list' }, ...SG.PROFILE_KEYS.flatMap((k) => [h('dt', {}, SG.PROFILE_TEXTS[k]), h('dd', { 'data-key': k, 'data-value': SG.profileValueOf(p, k) || 'missing' }, valueText(k, SG.profileValueOf(p, k)))])));
      // P0.1d (C-72): Ernährungsfragen getrennt (optional für Training; fehlend/unklar sperrt nur automatisierte Ernährungsvorschläge).
      parts.push(h('h3', { class: 'sp-sub' }, 'Ernährung'));
      parts.push(h('dl', { class: 'sp-list', 'data-code': 'SAFETY_PROFILE_SHOW_NUTRITION' }, ...SG.NUTRITION_PROFILE_KEYS.flatMap((k) => [h('dt', {}, SG.PROFILE_TEXTS[k]), h('dd', { 'data-nkey': k, 'data-value': SG.profileValueOf(p, k) || 'missing' }, valueText(k, SG.profileValueOf(p, k)))])));
      parts.push(h('p', { class: 'small muted', 'data-code': 'SAFETY_PROFILE_HISTORY' }, `Frühere Hinweise: ${n(p.historyRefs)} · Unterbrechungen: ${n(p.stopLatches)} · Ausschlüsse: ${n(p.exclusions)} (bleiben erhalten, werden hier nicht geändert).`));
    }
    parts.push(h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' },
      h('button', { class: 'btn', 'data-code': 'SAFETY_STATIC_INFO_OPEN', 'data-key': 'static', onclick: act(() => { fr.close(); SCU.showStaticInfo(); }) }, '🆘 Notfall-Hilfe'),
      h('button', { class: 'btn', 'data-code': 'SAFETY_PROFILE_SHOW_CLOSE', 'data-key': 'close', onclick: () => fr.close() }, 'Schließen')));
    parts.push(h('p', { class: 'small muted' }, DRAFT));
    for (const x of parts) if (x != null) root.append(x);
  };
  paint();
  Object.assign(fr, dialog('Sicherheitsprofil', root, opener, () => unsub()));
  unsub = SG.onSafetyChange(() => { if (!fr.alive()) return; if (!guard.current()) { stale(); return; } paint(); });
  return root;
}

/**
 * Gemeinsamer Dialograhmen: role=dialog, aria-modal, Escape schließt, Tab bleibt im Dialog, Fokus zurück zum Auslöser.
 * @param {string} title @param {HTMLElement} root @param {HTMLElement|null} opener @param {(() => void)|null} onCleanup
 */
function dialog(title, root, opener, onCleanup) {
  let closed = false;
  /** @type {() => void} */
  let untrack = () => {};
  const sel = opener ? `[data-code="${opener.getAttribute('data-code') || ''}"]` : null;
  const refocus = () => { const el = opener && opener.isConnected ? opener : sel ? /** @type {HTMLElement|null} */ (document.querySelector(`#view ${sel}`)) : null; if (el) el.focus(); };
  const cleanup = () => { if (closed) return; closed = true; untrack(); document.removeEventListener('keydown', onKey, true); if (onCleanup) onCleanup(); };
  const alive = () => { if (closed) return false; if (root.isConnected) return true; cleanup(); return false; };
  const close = () => { if (closed) return; cleanup(); if (root.isConnected) closeSheet(); rerender(); refocus(); };
  /** @param {KeyboardEvent} e */
  const onKey = (e) => {
    if (!alive()) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key !== 'Tab') return;
    const card = document.querySelector('#sheet .sheet-card');
    if (!card) return;
    const f = /** @type {HTMLElement[]} */ ([...card.querySelectorAll('button:not([disabled]), a[href], input, [tabindex]:not([tabindex="-1"])')]);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  };
  openSheet(title, root, { onClose: () => { if (!closed) { cleanup(); rerender(); refocus(); } } });
  const card = document.querySelector('#sheet .sheet-card');
  if (card) {
    card.setAttribute('role', 'dialog'); card.setAttribute('aria-modal', 'true');
    const t = card.querySelector('.sheet-head h3'); if (t) { t.id = 'sp-title'; card.setAttribute('aria-labelledby', 'sp-title'); }
  }
  document.addEventListener('keydown', onKey, true);
  untrack = SG.trackDialog(root, cleanup); // B37: ersetzter Inhalt → sofort abmelden
  const first = /** @type {HTMLElement|null} */ (root.querySelector('button'));
  if (first) first.focus();
  return { close, alive, isClosed: () => closed };
}

/**
 * Profil erfassen bzw. ändern. Zwei Schritte: Fragen → Zusammenfassung → ausdrücklich bestätigen.
 * @param {HTMLElement|null} [opener]
 */
export function openProfile(opener = null) {
  if (!available()) return null;
  const pd = SG.beginProfileEdit();
  const guard = SG.contextGuard();
  const root = h('div', { class: 'stack', 'data-code': 'SAFETY_PROFILE' });
  const live = h('p', { class: 'small', role: 'status', 'aria-live': 'polite', 'data-code': 'SAFETY_PROFILE_LIVE' });
  let view = 'form';
  /** @type {string|null} */
  let outcome = null;
  /** @type {string|null} */
  let lastFocusKey = null;
  /** @type {() => void} */
  let unsub = () => {};
  const fr = { close: () => {}, alive: () => true, isClosed: () => false };
  // P0.1c.3b.3 (B37): Knöpfe wirken nur im noch gültigen Dialog desselben Kontexts.
  const act = (/** @type {() => void} */ fn) => () => { if (!fr.alive()) return; if (!guard.current() || !SG.profileEditCurrent(pd)) { fr.close(); toast('Die Anmeldung hat gewechselt – der Dialog wurde geschlossen.'); return; } fn(); };

  const stateCode = () => {
    if (pd.state === 'error') return pd.errors[0] || 'INTERNAL_ERROR';
    if (pd.confirming) return 'CONFIRMING';
    if (outcome) return outcome;
    if (pd.state === 'conflict') return 'PROFILE_CONFLICT';
    const missing = SG.profileMissingKeys(pd);
    if (missing.length) return 'INCOMPLETE';
    if (SG.profileChangedKeys(pd).length) return 'UNCONFIRMED_CHANGES';
    return pd.base ? 'UNCHANGED_DRAFT' : 'DRAFT';
  };
  const statusText = (/** @type {string} */ c) => (c === 'CONFIRMING' ? 'Bestätigung läuft …'
    : c === 'UNCONFIRMED_CHANGES' ? 'Änderungen sind noch nicht bestätigt.'
      : c === 'UNCHANGED_DRAFT' ? 'Keine Änderungen gewählt. Deine bisher bestätigten Angaben gelten.'
        : c === 'DRAFT' ? 'Entwurf – noch nicht bestätigt.'
          : c === 'INCOMPLETE' && !outcome ? `Noch offen: ${SG.profileMissingKeys(pd).length} von ${SG.PROFILE_KEYS.length} Fragen.`
            : pd.state === 'error' ? (pd.errors.includes('STORE_UNREADABLE') ? unavailableText('unreadable', null) : pd.errors.includes('COORDINATION_UNAVAILABLE') ? outcomeText('COORDINATION_UNAVAILABLE')
              : pd.errors.some((/** @type {string} */ e) => ['DRAFT_LIMIT', 'DRAFT_RETIRED', 'STORE_NOT_READY', 'ALREADY_PROCESSED'].includes(e)) ? `Das Sicherheitsprofil kann gerade nicht bearbeitet werden. Bitte schließe den Dialog und öffne ihn neu. Nichts wurde geändert. (technisch: ${pd.errors.join(', ')})`
                : `${unavailableText('unavailable', pd.errors[0] || null)} (technisch: ${pd.errors.join(', ')})`)
              : outcomeText(c));

  const paint = () => {
    if (!fr.alive()) return;
    const active = document.activeElement;
    lastFocusKey = active && root.contains(active) ? active.getAttribute('data-key') : lastFocusKey;
    const notice = SG.currentNotice(SCU.stateRef());
    const code = stateCode();
    const locked = pd.state !== 'open' || pd.confirming;
    root.innerHTML = '';
    root.setAttribute('data-state', code); root.setAttribute('data-view', view);
    /** @type {any[]} */
    const parts = [];
    // Vorrang: akute Warnung und Meldeknopf immer oben.
    if (notice) parts.push(SG.safetyBox(notice));
    parts.push(h('button', { class: 'btn block sc-entry', 'data-code': 'SAFETY_PROFILE_REPORT', 'data-key': 'report', onclick: act(() => { fr.close(); SCU.openReport(SCU.stateRef, 'voluntary', null); }) }, '🛡 Aktuelle Sicherheitsangaben melden'));
    parts.push(h('p', { class: 'small', id: 'sp-intro' }, pd.base
      ? 'Deine bestätigten Angaben stehen jeweils unter der Frage. Ändere nur, was nicht mehr stimmt; nichts wird ohne deine ausdrückliche Bestätigung übernommen.'
      : 'Bitte beantworte jede Frage selbst. Es ist nichts vorausgewählt. „Weiß ich nicht“ und „Möchte ich nicht sagen“ sind gültige Antworten und gelten nicht als „Nein“.'));
    if (pd.state !== 'error' && view === 'form') {
      // P0.1d: Ernährungsfragen nutzen eigene Attribute (data-nfield/…), damit die Pflichtfragen des Trainings unverändert zählen.
      const field = (/** @type {string} */ k, /** @type {number} */ i, /** @type {boolean} */ nut) => {
        const sel = pd.selections[k]; const prev = SG.profileValueOf(pd.base, k);
        const qid = `sp-q-${i}`;
        return h('fieldset', nut ? { class: 'card inner stack sc-field sn-field', 'data-nfield': k, 'data-nanswer': sel || 'none', 'data-nprev': prev || 'none' }
          : { class: 'card inner stack sc-field', 'data-field': k, 'data-answer': sel || 'none', 'data-prev': prev || 'none' },
          h('legend', { id: qid, class: 'sc-q' }, SG.PROFILE_TEXTS[k]),
          pd.base ? h('p', { class: 'small muted', 'data-code': nut ? 'SAFETY_PROFILE_NUTRITION_PREV' : 'SAFETY_PROFILE_PREV' }, `Bisher bestätigt: ${valueText(k, prev)}`) : null,
          h('div', { class: 'sc-answers', role: 'group', 'aria-labelledby': qid },
            ...SG.profileValues(k).map((v) => h('button', { type: 'button', class: `btn sc-a ${sel === v ? 'sel' : ''}`, 'data-key': `${k}:${v}`, 'data-value': v, 'aria-pressed': sel === v ? 'true' : 'false',
              disabled: locked ? true : null, onclick: () => pick(k, v) }, sel === v ? `✓ ${valueText(k, v)}` : valueText(k, v)))),
          h('p', { class: 'small muted sc-state', 'data-code': 'SAFETY_PROFILE_ANSWER_STATE' },
            sel === undefined ? (prev === undefined ? 'Noch nicht beantwortet' : 'Unverändert') : sel === prev ? 'Unverändert (gleiche Antwort gewählt)' : `Neu gewählt: ${valueText(k, sel)} – noch nicht bestätigt`));
      };
      for (const [i, k] of SG.PROFILE_KEYS.entries()) parts.push(field(k, i, false));
      parts.push(h('h3', { class: 'sp-sub', 'data-code': 'SAFETY_PROFILE_NUTRITION' }, 'Ernährung'));
      parts.push(h('p', { class: 'small muted' }, 'Diese Fragen sind für das Training nicht nötig. Ohne Antwort – oder mit „Weiß ich nicht“ / „Möchte ich nicht sagen“ – bleiben KI-Ernährungsplan und KI-Rezepte gesperrt. Dein Ernährungstagebuch bleibt immer nutzbar.'));
      for (const [j, k] of SG.NUTRITION_PROFILE_KEYS.entries()) parts.push(field(k, SG.PROFILE_KEYS.length + j, true));
      const missing = SG.profileMissingKeys(pd);
      if (missing.length) parts.push(h('div', { class: 'small', 'data-code': 'SAFETY_PROFILE_MISSING' }, h('p', {}, 'Noch nicht beantwortet:'), h('ul', {}, ...missing.map((k) => h('li', { 'data-key-missing': k }, SG.PROFILE_TEXTS[k])))));
      const nmissing = SG.profileNutritionMissingKeys(pd);
      if (nmissing.length) parts.push(h('div', { class: 'small muted', 'data-code': 'SAFETY_PROFILE_NUTRITION_MISSING' }, h('p', {}, 'Ernährung, noch offen (optional):'), h('ul', {}, ...nmissing.map((k) => h('li', { 'data-nkey-missing': k }, SG.PROFILE_TEXTS[k])))));
      parts.push(h('button', { class: 'btn primary block', 'data-code': 'SAFETY_PROFILE_NEXT', 'data-key': 'next', disabled: locked || missing.length ? true : null, onclick: () => { view = 'summary'; outcome = null; paint(); } }, 'Weiter zur Zusammenfassung'));
    }
    if (pd.state !== 'error' && view === 'summary') {
      const changed = SG.profileChangedKeys(pd);
      parts.push(h('h3', {}, 'Zusammenfassung'));
      parts.push(h('dl', { class: 'sp-list', 'data-code': 'SAFETY_PROFILE_SUMMARY' }, ...SG.PROFILE_KEYS.flatMap((k) => {
        const v = pd.selections[k] !== undefined ? pd.selections[k] : SG.profileValueOf(pd.base, k);
        return [h('dt', {}, SG.PROFILE_TEXTS[k]), h('dd', { 'data-key': k, 'data-value': v || 'missing', 'data-changed': changed.includes(k) ? 'true' : 'false' }, `${valueText(k, v)}${changed.includes(k) ? ' (geändert)' : ''}`)];
      })));
      parts.push(h('h3', { class: 'sp-sub' }, 'Ernährung'));
      parts.push(h('dl', { class: 'sp-list', 'data-code': 'SAFETY_PROFILE_SUMMARY_NUTRITION' }, ...SG.NUTRITION_PROFILE_KEYS.flatMap((k) => {
        const v = pd.selections[k] !== undefined ? pd.selections[k] : SG.profileValueOf(pd.base, k);
        return [h('dt', {}, SG.PROFILE_TEXTS[k]), h('dd', { 'data-nkey': k, 'data-value': v || 'missing', 'data-changed': changed.includes(k) ? 'true' : 'false' }, `${valueText(k, v)}${changed.includes(k) ? ' (geändert)' : ''}`)];
      })));
      if (pd.base) parts.push(h('p', { class: 'small muted', 'data-code': 'SAFETY_PROFILE_HISTORY' }, 'Frühere Hinweise, Unterbrechungen und Ausschlüsse bleiben unverändert erhalten.'));
      if (pd.state === 'open') {
        parts.push(h('p', { class: 'small' }, 'Mit „Angaben bestätigen“ bestätigst du diese Angaben ausdrücklich. Das ist keine medizinische Prüfung und gibt nichts frei.'));
        parts.push(h('button', { class: 'btn primary block', 'data-code': 'SAFETY_PROFILE_CONFIRM', 'data-key': 'confirm', disabled: pd.confirming ? true : null, 'aria-busy': pd.confirming ? 'true' : 'false', onclick: () => confirm() }, pd.confirming ? 'Bestätigung läuft …' : 'Angaben bestätigen'));
        parts.push(h('button', { class: 'btn block', 'data-code': 'SAFETY_PROFILE_BACK', 'data-key': 'back', disabled: pd.confirming ? true : null, onclick: () => { view = 'form'; paint(); } }, 'Zurück zu den Fragen'));
      }
    }
    // B41: SAVED/NO_CHANGE beschreiben die bei der Bestätigung nachgewiesene Speicherung; weicht der aktuelle Stand ab,
    // wird das ausdrücklich gesagt (nie die alte Bestätigung als aktueller Stand).
    const oc = outcome === 'SAVED' || outcome === 'NO_CHANGE' ? SG.profileOutcomeCurrent(pd) : 'none';
    if (oc === 'changed' || oc === 'missing' || oc === 'unreadable') parts.push(h('p', { class: 'small', role: 'status', 'data-code': 'SAFETY_PROFILE_OUTCOME_STALE', 'data-state': oc },
      oc === 'changed' ? 'Hinweis: Das gespeicherte Sicherheitsprofil hat sich seit dieser Bestätigung geändert (z. B. in einem anderen Tab). Bitte öffne es neu.'
        : oc === 'missing' ? 'Hinweis: Das bestätigte Sicherheitsprofil ist auf diesem Gerät nicht mehr gespeichert.'
          : 'Hinweis: Das gespeicherte Sicherheitsprofil kann gerade nicht sicher gelesen werden.'));
    if (outcome === 'SAVED' || outcome === 'NO_CHANGE') {
      parts.push(h('button', { class: 'btn block', 'data-code': 'SAFETY_PROFILE_TO_CHECK', 'data-key': 'to-check', onclick: act(() => { fr.close(); SCU.openReport(SCU.stateRef, 'action', null); }) }, 'Weiter: Angaben für einen KI-Trainingsplan bestätigen'));
    }
    if (pd.state === 'conflict' || outcome === 'WRITE_UNVERIFIED' || outcome === 'PROFILE_CONFLICT') {
      parts.push(h('button', { class: 'btn block', 'data-code': 'SAFETY_PROFILE_REOPEN', 'data-key': 'reopen', onclick: act(() => { fr.close(); openProfile(opener); }) }, 'Profil neu öffnen'));
    }
    parts.push(live);
    parts.push(h('button', { class: 'btn', 'data-code': 'SAFETY_PROFILE_CLOSE', 'data-key': 'close', onclick: () => fr.close() }, 'Schließen'));
    parts.push(h('p', { class: 'small muted' }, DRAFT));
    for (const p of parts) if (p != null) root.append(p);
    live.textContent = statusText(code);
    live.setAttribute('data-state', code);
    if (lastFocusKey) { const el = /** @type {HTMLElement|null} */ (root.querySelector(`[data-key="${lastFocusKey}"]`)); if (el && !(/** @type {any} */ (el)).disabled) el.focus(); else { const c = /** @type {HTMLElement|null} */ (root.querySelector('[data-code="SAFETY_PROFILE_LIVE"]')); if (c) { c.setAttribute('tabindex', '-1'); c.focus(); } } }
  };
  const stale = () => { fr.close(); toast('Die Anmeldung hat gewechselt – der Dialog wurde geschlossen.'); };
  const pick = (/** @type {string} */ k, /** @type {string} */ v) => {
    if (!fr.alive()) return;
    const r = SG.selectProfileField(pd, k, v);
    if (r.stale) { stale(); return; }
    outcome = null; paint();
  };
  const confirm = async () => {
    if (!fr.alive() || pd.confirming) return;
    const p = SG.confirmProfile(pd);
    paint(); // „Bestätigung läuft“ sofort sichtbar, Knopf gesperrt
    const r = await p;
    if (r.stale) { if (!fr.isClosed()) stale(); return; }
    outcome = r.outcome;
    if (outcome === 'INCOMPLETE') view = 'form';
    lastFocusKey = null;
    paint();
    const c = /** @type {HTMLElement|null} */ (root.querySelector('[data-code="SAFETY_PROFILE_LIVE"]')); if (c && fr.alive()) { c.setAttribute('tabindex', '-1'); c.focus(); }
  };
  // B40: beim Schließen/Ersetzen wird ein offener Entwurf aufgegeben (nie später bestätigbar); laufende Bestätigung bleibt.
  Object.assign(fr, dialog(pd.base ? 'Sicherheitsangaben überprüfen' : 'Sicherheitsprofil erfassen', root, opener, () => { unsub(); SG.abandonProfileEdit(pd); }));
  unsub = SG.onSafetyChange(() => { if (!fr.alive()) return; if (!SG.profileEditCurrent(pd)) { stale(); return; } paint(); });
  paint();
  const first = /** @type {HTMLElement|null} */ (root.querySelector('.sc-a') || root.querySelector('button'));
  if (first) first.focus();
  return pd;
}

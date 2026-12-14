// P0.1c.3b.1 – Erfassungsoberfläche für aktuelle Sicherheitsangaben (nur bei eingeschaltetem Entwicklungs-Flag).
//
// Grundsätze:
//  * Nur die vier vorhandenen Warnfelder und die vier vorhandenen Antwortwerte; keine Vorauswahl.
//  * Jede Antwort geht sofort an safety-gate (answerSafetyField): Einstufung NUR im Core, Anzeige synchron, Speichern
//    danach asynchron. Kein Warten auf Vollständigkeit, Bestätigung, Profil, Netz, Sperre oder Speicherung.
//  * Diese Oberfläche stuft nichts ein, löst nichts auf, gibt nichts frei und speichert nichts außerhalb des Stores.
//  * Ohne Integration (Flag AUS) liefert jede Funktion null bzw. tut nichts.
// Alle Texte sind redaktionelle Entwürfe, fachlich ungeprüft (O18).
import { h, openSheet, closeSheet, toast } from './ui.js';
import * as SG from './safety-gate.js';
import * as SPU from './safety-profile-ui.js';

const DRAFT = 'Entwurf – Texte fachlich ungeprüft';
let rerender = () => {};
/** @param {() => void} fn */
export const setRerender = (fn) => { rerender = fn; };
/** @type {() => any} */
let stateGetter = () => ({});
/** App-Zustand nur lesend (für Core-Anzeige). @param {() => any} fn */
export const setStateGetter = (fn) => { stateGetter = fn; };
export const stateRef = () => stateGetter();

/** Ist die Oberfläche verfügbar? Nur bei eingeschaltetem Entwicklungs-Flag. */
export const available = () => SG.storeIntegrationEnabled();

/** Einstiegsknopf „Aktuelle Sicherheitsangaben melden“ (freiwillige Meldung). @param {() => any} getState @param {string} [where] */
export function entryButton(getState, where = '') {
  if (!available()) return null;
  return h('button', { class: 'btn block sc-entry', 'data-code': 'SAFETY_REPORT_OPEN', 'data-where': where, onclick: (/** @type {Event} */ e) => openReport(getState, 'voluntary', /** @type {HTMLElement} */ (e.currentTarget)) },
    '🛡 Aktuelle Sicherheitsangaben melden');
}

/** C-20: eigenständiger technischer Hinweis ohne akute Warnung (keine Überlagerung einer höheren Anzeige). @param {any} notice */
export function techHint(notice) {
  if (!available() || notice) return null; // bei akuter Warnung trägt die Warnansicht den technischen Zusatz
  const t = SG.safetyTechStatus();
  const c = clarBox();
  const te = t ? h('div', { class: 'card inner small sc-tech', role: 'status', 'data-code': 'SAFETY_TECH_STATUS', 'data-tech': t.code },
    h('p', { class: 'small' }, t.text), h('p', { class: 'small muted' }, 'Das ist kein medizinischer Hinweis und keine Entwarnung.')) : null;
  if (c && te) return h('div', { class: 'stack' }, c, te);
  return c || te;
}

/**
 * P0.1c.3b.2 (B35): Klärungshinweis (Core-Anzeige NEEDS_CLARIFICATION) nach „neue Einschränkung/Änderung = ja“. Kein
 * Notfall, keine Freigabe, keine Entwarnung; verweist auf die Überprüfung der Sicherheitsangaben.
 */
export function clarBox() {
  if (!available()) return null;
  const d = SG.clarificationNotice();
  if (!d) return null;
  const guard = SG.contextGuard(); // B37: ein veralteter Knopf (anderer Kontext) öffnet nichts
  return h('div', { class: 'card inner small sc-clar', role: 'status', 'data-code': 'SAFETY_CLARIFICATION', 'data-kind': d.kind },
    h('strong', {}, d.title), ...d.lines.map((/** @type {string} */ l) => h('p', { class: 'small' }, l)),
    h('p', { class: 'small' }, 'Du hast eine neue Einschränkung oder Änderung deiner Gesundheit angegeben. Bitte überprüfe und aktualisiere deine Sicherheitsangaben. Das ist kein Notfallhinweis und keine medizinische Bewertung.'),
    h('button', { class: 'btn block', 'data-code': 'SAFETY_CLARIFICATION_PROFILE', onclick: (/** @type {Event} */ e) => { if (!guard.current()) return; SPU.openProfile(/** @type {HTMLElement} */ (e.currentTarget)); } }, 'Sicherheitsangaben überprüfen'),
    h('p', { class: 'small muted' }, d.draftLabel || DRAFT));
}

/** Bereich „Sicherheit“ in den Einstellungen. @param {() => any} getState */
export function settingsCard(getState) {
  if (!available()) return null;
  const notice = SG.currentNotice(getState());
  return h('div', { class: 'card stack', 'data-code': 'SAFETY_SETTINGS' }, h('h2', {}, 'Sicherheit'),
    h('p', { class: 'small muted' }, 'Hier kannst du jederzeit aktuelle Sicherheitsangaben melden – auch wenn Trainingsfunktionen gesperrt sind.'),
    notice ? SG.safetyBox(notice) : techHint(null),
    entryButton(getState, 'settings'),
    SPU.settingsPart(),
    h('button', { class: 'btn block', 'data-code': 'SAFETY_ACTION_CHECK_OPEN', onclick: (/** @type {Event} */ e) => openReport(getState, 'action', /** @type {HTMLElement} */ (e.currentTarget)) },
      'Angaben für einen KI-Trainingsplan bestätigen'),
    h('button', { class: 'btn block', 'data-code': 'SAFETY_STATIC_INFO_OPEN', onclick: () => showStaticInfo() }, '🆘 Notfall-Hilfe'),
    h('p', { class: 'small muted' }, DRAFT));
}

/** Statische Notfall-Information (aus dem Core); erfasst nichts, funktioniert auch bei technischem Fehler. */
export function showStaticInfo() {
  const d = SG.staticEmergencyInfo();
  const root = h('div', { class: 'stack', 'data-code': 'SAFETY_STATIC_INFO', role: 'note' },
    ...(d ? d.lines.map((l) => h('p', { class: 'small' }, l)) : [h('p', { class: 'small' }, 'Bei akuten Warnzeichen: Belastung beenden und den örtlichen Notruf anrufen.')]),
    h('p', { class: 'small muted' }, d ? d.draftLabel : DRAFT));
  // P0.1c.3b.3 (B37): Der Text enthält keine Kontodaten; trotzdem wie jeder Safety-Dialog an Kontext/Generation gebunden
  // (Kontowechsel/Abmelden schließt ihn, Listener werden abgemeldet). Ohne Integration unverändert.
  if (!SG.storeIntegrationEnabled()) { openSheet('Notfall-Hilfe', root); return root; }
  const guard = SG.contextGuard();
  let done = false;
  /** @type {() => void} */ let unsub = () => {};
  /** @type {() => void} */ let untrack = () => {};
  const cleanup = () => { if (done) return; done = true; unsub(); untrack(); };
  openSheet('Notfall-Hilfe', root, { onClose: cleanup });
  untrack = SG.trackDialog(root, cleanup);
  unsub = SG.onSafetyChange(() => { if (done) return; if (!root.isConnected) { cleanup(); return; } if (!guard.current()) { cleanup(); closeSheet(); } });
  return root;
}

/** @param {HTMLElement} el @param {...(Node|string|null|undefined|false)} parts */
const appendParts = (el, ...parts) => { for (const p of parts) if (p != null && p !== false) el.append(p); };

/**
 * Speicherzustand aller Meldungen dieses Dialogs (B31/B32, P0.1c.3b.3 B41): nie pauschal „gespeichert“ bei Teilfehlern.
 * „Gespeichert“ = im AKTUELL gelesenen Stand nachgewiesen (refreshSafetyReport prüft bei jeder Anzeige neu). Mehrere
 * Meldungen: vollständige Aufschlüsselung (gespeichert, wird gespeichert, nicht gespeichert, Ausgang unklar, nicht mehr
 * nachweisbar, gerade nicht möglich); ein unbekannter Schreibausgang heißt nie „nicht gespeichert“. @param {any} hd
 */
function persistText(hd) {
  SG.refreshSafetyReport(hd);
  const c = hd.persistCounts || { saved: 0, pending: 0, failed: 0, impossible: 0, unclear: 0, lost: 0 };
  const unclear = c.unclear || 0; const lost = c.lost || 0;
  const plainFailed = c.failed - unclear - lost;
  const total = c.saved + c.pending + c.failed + c.impossible;
  const tech = hd.persistReason ? ` (technisch: ${hd.persistReason})` : '';
  if (!total) return '';
  // B39: nur nicht akuter Klärungsbedarf → „Angabe“ statt „Meldung“ (kein Eindruck einer Akutwarnung).
  const clarOnly = hd.saves.every((/** @type {any} */ e) => e.kind === 'clarification');
  const fix = (/** @type {string} */ t) => (clarOnly ? t.replace(/Meldungen/g, 'Angaben').replace(/Meldung/g, 'Angabe') : t);
  return fix(persistTextInner(hd, c, unclear, lost, plainFailed, total, tech));
}
/** @param {any} hd @param {any} c @param {number} unclear @param {number} lost @param {number} plainFailed @param {number} total @param {string} tech */
function persistTextInner(hd, c, unclear, lost, plainFailed, total, tech) {
  if (total > 1) {
    const notSaved = plainFailed + c.impossible;
    const parts = [];
    if (c.saved) parts.push(`${c.saved} gespeichert`);
    if (c.pending) parts.push(`${c.pending} ${c.pending === 1 ? 'wird' : 'werden'} noch gespeichert`);
    if (plainFailed) parts.push(`${plainFailed} fehlgeschlagen`);
    if (unclear) parts.push(`${unclear} mit unklarem Speicherausgang`);
    if (lost) parts.push(`${lost} nicht mehr nachweisbar gespeichert`);
    if (c.impossible) parts.push(`${c.impossible} gerade nicht möglich`);
    const head = notSaved ? `${notSaved} von ${total} nicht gespeichert` : c.saved === total ? `Alle ${total} gespeichert` : `${c.saved} von ${total} gespeichert`;
    const tail = c.saved === total ? '' : ' Nicht nachweisbar gespeicherte Meldungen wirken trotzdem, solange die App geöffnet ist.';
    return `Meldungen wirken. ${head}: ${parts.join(', ')}.${tail}${c.saved === total ? '' : tech}`;
  }
  if (hd.persistence === 'failed' && unclear) return `Meldung wirkt. Ob sie gespeichert wurde, ist unklar – sie wirkt trotzdem, solange die App geöffnet ist.${tech}`;
  if (hd.persistence === 'failed' && lost) return `Meldung wirkt. Sie war gespeichert, ist auf diesem Gerät aber nicht mehr nachweisbar gespeichert – sie wirkt trotzdem, solange die App geöffnet ist.${tech}`;
  const t = PERSIST_TEXT[hd.persistence] || '';
  return t && (hd.persistence === 'failed' || hd.persistence === 'impossible') ? `${t}${tech}` : t;
}

const PERSIST_TEXT = /** @type {Record<string, string>} */ ({
  pending: 'Meldung wirkt. Sie wird auf diesem Gerät gespeichert …',
  saved: 'Meldung wirkt und ist auf diesem Gerät gespeichert.',
  failed: 'Meldung wirkt. Speichern ist fehlgeschlagen – sie wirkt trotzdem, solange die App geöffnet ist.',
  impossible: 'Meldung wirkt. Speichern ist gerade nicht möglich – sie wirkt nur, solange die App geöffnet ist.',
});
const STATE_TEXT = (/** @type {string|undefined} */ v) => (v ? `Antwort: ${SG.ANSWER_TEXTS[/** @type {'yes'} */ (v)]}` : 'Noch nicht beantwortet');

/**
 * Erfassungsdialog öffnen. kind 'voluntary' (freiwillige Meldung) oder 'action' (aktionsgebundener Check).
 * Der Dialog ist an Kontext und Generation gebunden; ein Kontextwechsel schließt ihn (nichts wird übertragen).
 * @param {() => any} getState @param {'voluntary'|'action'} kind @param {HTMLElement|null} [opener]
 */
export function openReport(getState, kind = 'voluntary', opener = null) {
  if (!available()) return null;
  const hd = SG.beginSafetyReport({ kind });
  if (!hd) return null;
  // P0.1c.3b.3 (B37): Knöpfe wirken nur im noch gültigen Dialog desselben Kontexts (veraltete Rückrufe: nichts).
  const guarded = (/** @type {() => void} */ fn) => () => { if (!alive()) return; if (!SG.safetyReportCurrent(hd)) { closeStale(); return; } fn(); };
  /** @type {string|null} */
  let actionMsg = null;
  let closed = false;
  /** @type {string|null} */
  let lastFocusKey = null;
  const root = h('div', { class: 'stack', 'data-code': 'SAFETY_CHECK', 'data-kind': kind });
  const live = h('p', { class: 'small', role: 'status', 'aria-live': 'polite', 'data-code': 'SAFETY_PERSIST' });
  // Ein anderer Dialog kann den Sheet-Inhalt ersetzen (openSheet/closeSheet ohne onClose) → dann still aufräumen.
  const alive = () => { if (closed) return false; if (root.isConnected) return true; cleanup(); return false; };
  const paint = () => {
    if (!alive()) return;
    const st = getState();
    const notice = SG.currentNotice(st);
    const active = document.activeElement;
    lastFocusKey = active && root.contains(active) ? active.getAttribute('data-key') : lastFocusKey;
    root.innerHTML = '';
    // root.append schreibt null als Text „null“ → leere Teile vorher entfernen.
    appendParts(root,
      h('p', { class: 'small', id: 'sc-intro' }, kind === 'voluntary'
        ? 'Freiwillige Meldung zu heute. Jede Antwort „Ja“ wirkt sofort – du musst nichts weiter bestätigen. Du kannst jede Frage auch mit „Weiß ich nicht“ oder „Möchte ich nicht sagen“ beantworten.'
        : 'Aktuelle Angaben für einen KI-Trainingsplan. Jede Antwort „Ja“ wirkt sofort. Eine Bestätigung ist nur mit bestätigtem Sicherheitsprofil möglich und gibt nichts frei.'),
      notice ? SG.safetyBox(notice) : null,
      clarBox(),
      locked() ? h('div', { class: 'card inner small', role: 'note', 'data-code': 'SAFETY_ACTION_SNAPSHOT', 'data-state': hd.done ? 'confirmed' : 'confirming' },
        h('p', { class: 'small' }, hd.done ? 'Bestätigte Momentaufnahme – diese Angaben lassen sich nicht mehr ändern. Das ist keine Freigabe.' : 'Die Bestätigung läuft. Diese Angaben werden gerade gespeichert und lassen sich nicht ändern.'),
        h('p', { class: 'small' }, 'Neue oder geänderte Angaben (auch akute Warnzeichen) meldest du jederzeit hier:'),
        h('button', { class: 'btn block sc-entry', 'data-code': 'SAFETY_ACTION_NEW_REPORT', 'data-key': 'new-report', onclick: guarded(() => { close(); openReport(getState, 'voluntary', null); }) }, '🛡 Aktuelle Sicherheitsangaben melden')) : null,
      ...SG.CHECK_FIELDS.map((f, i) => {
        const v = locked() && hd.done && hd.confirmedAnswers ? hd.confirmedAnswers[f] : hd.answers[f];
        const qid = `sc-q-${i}`;
        return h('fieldset', { class: 'card inner stack sc-field', 'data-field': f, 'data-answer': v || 'none', 'data-locked': locked() ? 'true' : 'false' },
          h('legend', { id: qid, class: 'sc-q' }, SG.CHECK_FIELD_TEXTS[/** @type {keyof typeof SG.CHECK_FIELD_TEXTS} */ (f)]),
          h('div', { class: 'sc-answers', role: 'group', 'aria-labelledby': qid },
            ...SG.ANSWERS.map((a) => h('button', { type: 'button', class: `btn sc-a ${v === a ? 'sel' : ''}`, 'data-key': `${f}:${a}`, 'data-value': a, 'aria-pressed': v === a ? 'true' : 'false',
              disabled: locked() ? true : null, onclick: () => answer(f, a) }, v === a ? `✓ ${SG.ANSWER_TEXTS[/** @type {keyof typeof SG.ANSWER_TEXTS} */ (a)]}` : SG.ANSWER_TEXTS[/** @type {keyof typeof SG.ANSWER_TEXTS} */ (a)]))),
          h('p', { class: 'small muted sc-state', 'data-code': 'SAFETY_ANSWER_STATE' }, locked() && hd.done ? `Bestätigt: ${v ? SG.ANSWER_TEXTS[/** @type {'yes'} */ (v)] : '–'}` : STATE_TEXT(v)));
      }),
      live,
      kind === 'action' ? actionPart() : allAnsweredNote(notice),
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' },
        h('button', { class: 'btn', 'data-code': 'SAFETY_STATIC_INFO_OPEN', onclick: () => { close(); showStaticInfo(); } }, '🆘 Notfall-Hilfe'),
        h('button', { class: 'btn', 'data-code': 'SAFETY_CHECK_CLOSE', 'data-key': 'close', onclick: () => close() }, 'Schließen')),
      h('p', { class: 'small muted', 'data-code': 'SAFETY_DRAFT' }, DRAFT));
    live.textContent = persistText(hd);
    live.setAttribute('data-state', hd.persistence);
    if (lastFocusKey) { const el = /** @type {HTMLElement|null} */ (root.querySelector(`[data-key="${lastFocusKey}"]`)); if (el) el.focus(); }
  };
  const allAnsweredNote = (/** @type {any} */ notice) => {
    const all = SG.CHECK_FIELDS.every((f) => hd.answers[f]);
    if (!all || notice) return null;
    return h('p', { class: 'small muted', 'data-code': 'SAFETY_ALL_ANSWERED' }, 'Danke. Automatische Trainingsfunktionen sind derzeit nicht freigegeben. Du kannst dein Training wie gewohnt selbst eintragen.');
  };
  // P0.1c.3b.3 (B41): abgelehnte Registrierung sofort sichtbar; kein scheinbar bestätigbarer Entwurf.
  const regFailed = () => !hd.profileMissing && !hd.done && !hd.registered && (hd.registrationErrors || []).length > 0;
  const actionPart = () => h('div', { class: 'stack', 'data-code': 'SAFETY_ACTION_PART' },
    hd.profileMissing ? h('div', { class: 'stack', 'data-code': 'SAFETY_PREREQ_MISSING' },
      h('p', { class: 'small' }, 'Voraussetzung fehlt: ein bestätigtes Sicherheitsprofil. Deine Antworten „Ja“ wirken trotzdem sofort.'),
      h('button', { class: 'btn block', 'data-code': 'SAFETY_PREREQ_PROFILE', 'data-key': 'to-profile', onclick: guarded(() => { close(); SPU.openProfile(null); }) }, 'Sicherheitsprofil erfassen')) : null,
    regFailed() ? h('p', { class: 'small', role: 'status', 'data-code': 'SAFETY_ACTION_UNAVAILABLE', 'data-reason': hd.registrationErrors[0] },
      `Bestätigen ist gerade nicht möglich (technisch: ${hd.registrationErrors.join(', ')}). Bitte schließe den Dialog und öffne ihn neu. Deine Antworten „Ja“ wirken trotzdem sofort.`) : null,
    h('button', { class: 'btn primary block', 'data-code': 'SAFETY_ACTION_CONFIRM', 'data-key': 'confirm', disabled: hd.profileMissing || regFailed() || hd.confirming || hd.done ? true : null, 'aria-busy': hd.confirming ? 'true' : 'false', onclick: () => confirm() }, hd.done ? '✓ Bestätigt' : hd.confirming ? 'Bestätigung läuft …' : 'Angaben bestätigen'),
    actionMsg ? h('p', { class: 'small', role: 'status', 'data-code': 'SAFETY_ACTION_RESULT' }, actionMsg) : null);
  const answer = (/** @type {string} */ f, /** @type {string} */ a) => {
    if (!alive()) return;
    const r = SG.answerSafetyField(hd, f, a, getState());
    if (r.stale) { closeStale(); return; }
    paint();
    if (r.saved && typeof r.saved.then === 'function') r.saved.then(() => paint());
  };
  const locked = () => hd.kind === 'action' && (hd.done || hd.confirming);
  const confirm = async () => {
    if (!alive() || hd.done || hd.confirming) return;
    const p = SG.confirmSafetyReport(hd);
    paint(); // „läuft“ sofort sichtbar, Antworten gesperrt
    const r = await p;
    if (!alive()) return;
    if (r.stale) { closeStale(); return; }
    actionMsg = r.ok ? 'Angaben auf diesem Gerät bestätigt und gespeichert. Das ist keine Freigabe; automatische Trainingsfunktionen bleiben gesperrt.'
      : r.errors.includes('PROFILE_MISSING') ? 'Nicht bestätigt: Es fehlt ein bestätigtes Sicherheitsprofil.'
        : r.errors.includes('INCOMPLETE') ? 'Nicht bestätigt: Bitte alle vier Fragen beantworten.'
          : r.errors.includes('PROFILE_CONFLICT') ? 'Nicht bestätigt: Dein Sicherheitsprofil wurde inzwischen geändert. Bitte öffne die Angaben neu.'
          : r.errors.includes('CONFIRM_IN_PROGRESS') || r.errors.includes('ALREADY_CONFIRMED') ? actionMsg || 'Die Bestätigung läuft bereits.'
          : r.saveError === 'WRITE_UNVERIFIED' ? 'Nicht bestätigt: Es ist unklar, ob gespeichert wurde. Bitte öffne die Angaben neu und prüfe sie.'
          : r.errors.includes('SAVE_FAILED') ? `Nicht bestätigt: Speichern ist fehlgeschlagen (technisch: ${r.saveError || 'SAVE_FAILED'}). Du kannst es erneut versuchen.`
          : `Nicht bestätigt (technisch: ${r.errors.join(', ')}).`;
    paint();
  };
  /** @type {() => void} */
  let unsub = () => {};
  /** @type {() => void} */
  let untrack = () => {};
  // B40: ein offener aktionsgebundener Entwurf wird beim Schließen/Ersetzen aufgegeben (nie später bestätigbar).
  const cleanup = () => { if (closed) return; closed = true; unsub(); untrack(); document.removeEventListener('keydown', onKey, true); if (kind === 'action') SG.abandonSafetyReport(hd); };
  // Fokus nach dem Schließen zurück zum Auslöser; wurde die Ansicht neu gezeichnet, zum gleichwertigen neuen Knopf.
  const sel = opener ? `[data-code="${opener.getAttribute('data-code') || ''}"]${opener.getAttribute('data-where') ? `[data-where="${opener.getAttribute('data-where')}"]` : ''}` : null;
  const refocus = () => { const el = opener && opener.isConnected ? opener : sel ? /** @type {HTMLElement|null} */ (document.querySelector(`#view ${sel}`)) : null; if (el) el.focus(); };
  const close = () => { if (closed) return; cleanup(); if (root.isConnected) closeSheet(); rerender(); refocus(); };
  const closeStale = () => { if (closed) return; close(); toast('Die Anmeldung hat gewechselt – der Dialog wurde geschlossen.'); };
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
  openSheet(kind === 'voluntary' ? 'Aktuelle Sicherheitsangaben' : 'Angaben für KI-Trainingsplan', root, { onClose: () => { if (!closed) { cleanup(); rerender(); refocus(); } } });
  const card = document.querySelector('#sheet .sheet-card');
  if (card) {
    card.setAttribute('role', 'dialog'); card.setAttribute('aria-modal', 'true');
    const t = card.querySelector('.sheet-head h3'); if (t) { t.id = 'sc-title'; card.setAttribute('aria-labelledby', 'sc-title'); }
    card.setAttribute('aria-describedby', 'sc-intro');
  }
  document.addEventListener('keydown', onKey, true);
  untrack = SG.trackDialog(root, cleanup);
  unsub = SG.onSafetyChange(() => { if (!alive()) return; if (!SG.safetyReportCurrent(hd)) closeStale(); else paint(); });
  // Profil inzwischen vorhanden/geändert (anderer Tab): aktionsgebundener Check zeigt die Voraussetzung neu (kein Neubau des Entwurfs).
  paint();
  const first = /** @type {HTMLElement|null} */ (root.querySelector('.sc-a'));
  if (first) first.focus();
  return hd;
}

// Datenschutzerklärung und Einwilligung (Art. 6 Abs. 1 lit. a/b, Art. 9 Abs. 2 lit. a DSGVO).
// Rein (kein DOM, kein Netz): Text als Abschnitte, Prüfung/Speichern der Einwilligung im App-Zustand (state.settings.privacyConsent).
// Die Angaben zum Verantwortlichen stehen in CONTROLLER; fehlen sie, zeigt die Erklärung einen sichtbaren Platzhalter.
// Hinweis: Entwurf ohne anwaltliche Prüfung.

export const PRIVACY_VERSION = '2026-12-24';

/** Verantwortlicher (Art. 13 Abs. 1 lit. a DSGVO). */
export const CONTROLLER = Object.freeze({ name: '', address: '', email: '' });
export const controllerComplete = (c = CONTROLLER) => !!(c.name && c.address && /.+@.+\..+/.test(c.email));
const MISSING = '[Angabe folgt]';

/** @returns {{ title: string, paras: string[] }[]} */
export function privacySections(c = CONTROLLER) {
  return [
    { title: '1. Wer ist verantwortlich?', paras: [
      `${c.name || MISSING}, ${c.address || MISSING}, E-Mail: ${c.email || MISSING}.`,
      'AZM ist ein privates, nicht kommerzielles Projekt. Die App wird nur auf Einladung genutzt.'] },
    { title: '2. Welche Daten verarbeitet AZM?', paras: [
      'Konto: Name, E-Mail-Adresse, Passwort (nur verschlüsselt gespeichert), Einladungscode.',
      'Training: Pläne, Einheiten, Sätze, Gewichte, Wiederholungen, Ausdauer- und Boxeinheiten, Check-ins (Tagesform, Belastung, Beschwerden).',
      'Gesundheits- und Körperdaten: Körpergewicht, Größe, Alter, Geschlecht, Schritte (falls importiert), Angaben im Sicherheitsprofil (z. B. Beschwerden, Vorerkrankungen, Schwangerschaft, Operationen), Ernährungsangaben (Mahlzeiten, Kalorien, Allergien, Ernährungsweise), Supplemente, Fortschrittsfotos.',
      'Technisch: Geräte- bzw. Browserdaten für Push-Erinnerungen (Push-Adresse), Zeitpunkte der Synchronisierung, Zähler für KI-Anfragen.'] },
    { title: '3. Wofür und auf welcher Grundlage?', paras: [
      'Damit die App funktioniert (Konto, Speichern und Synchronisieren deiner Einträge, Erinnerungen, Buddy-Funktion): Art. 6 Abs. 1 lit. b DSGVO.',
      'Gesundheitsdaten (Trainings-, Körper-, Ernährungs- und Sicherheitsangaben, Fotos) verarbeitet AZM nur mit deiner ausdrücklichen Einwilligung: Art. 9 Abs. 2 lit. a DSGVO. Du kannst sie jederzeit widerrufen (siehe Punkt 7).',
      'AZM nutzt keine Werbung, kein Tracking und keine Analyse-Dienste. Deine Daten werden nicht verkauft.'] },
    { title: '4. Wer bekommt Daten?', paras: [
      'Supabase (Supabase Inc., Rechenzentrum Frankfurt am Main, EU): Konto, Datenbank, Speicher für Fotos, Server-Funktionen. Auftragsverarbeitung nach Art. 28 DSGVO.',
      'GitHub Pages (GitHub Inc., USA): liefert die App-Dateien aus; dabei wird technisch deine IP-Adresse verarbeitet. Übermittlung in die USA auf Grundlage des EU-US Data Privacy Framework bzw. Standardvertragsklauseln.',
      'Anthropic (Anthropic PBC, USA): nur wenn du ein Essensfoto oder einen Text zur Erkennung sendest oder einen KI-Plan anforderst. Übertragen werden das Foto bzw. der Text und die für den Plan nötigen Angaben, nicht dein Name oder deine E-Mail. Übermittlung auf Grundlage von Standardvertragsklauseln.',
      'Open Food Facts: beim Scannen eines Barcodes wird nur der Barcode abgefragt.',
      'Bilder der Übungen werden von GitHub (raw.githubusercontent.com) geladen; dabei wird technisch deine IP-Adresse verarbeitet.',
      'Push-Dienst deines Geräts (z. B. Apple): nur für Erinnerungen, nur die Push-Adresse und der Erinnerungstext.',
      'Buddy: Was du in der Buddy-Funktion selbst freigibst, sehen nur deine verbundenen Buddys.'] },
    { title: '5. Wo liegen die Daten und wie lange?', paras: [
      'Deine Einträge liegen auf deinem Gerät und in deinem Konto bei Supabase, solange dein Konto besteht. Automatische Wochensicherungen werden höchstens fünf Wochen aufbewahrt.',
      'Wenn du dein Konto löschst, werden Konto, Einträge, Fotos und Buddy-Verbindungen gelöscht. Ein anonymer Kostenzähler für KI-Anfragen ohne Personenbezug bleibt bis zum Monatsende.'] },
    { title: '6. Deine Rechte', paras: [
      'Du hast das Recht auf Auskunft, Berichtigung, Löschung, Einschränkung, Datenübertragbarkeit und Widerspruch (Art. 15–21 DSGVO). Vieles kannst du direkt in der App erledigen: Profil › „Meine Daten auf dem Server“ (Export) und „Konto löschen“.',
      'Du kannst dich bei einer Datenschutz-Aufsichtsbehörde beschweren, z. B. in dem Bundesland, in dem du wohnst.'] },
    { title: '7. Einwilligung widerrufen', paras: [
      'Du kannst deine Einwilligung jederzeit im Profil unter „Datenschutz“ widerrufen. Die Verarbeitung bis zum Widerruf bleibt rechtmäßig. Ohne Einwilligung kann AZM deine Gesundheitsdaten nicht mehr verarbeiten; du kannst dann deine Daten exportieren und dein Konto löschen.'] },
    { title: '8. Keine ärztliche Beratung', paras: [
      'AZM gibt Trainings- und Ernährungsvorschläge auf Grundlage allgemeiner Regeln. Das ersetzt keine ärztliche Beratung, Diagnose oder Behandlung.'] },
    { title: '9. Stand', paras: [`Diese Datenschutzerklärung gilt ab ${PRIVACY_VERSION.split('-').reverse().join('.')}.`] },
  ];
}

/** Einwilligungstexte (beide Haken sind Pflicht). */
export const CONSENT_TEXTS = Object.freeze({
  privacy: 'Ich habe die Datenschutzerklärung gelesen.',
  health: 'Ich willige ausdrücklich ein, dass AZM meine Gesundheitsdaten (Training, Körper, Ernährung, Sicherheitsangaben, Fotos) wie in der Datenschutzerklärung beschrieben verarbeitet. Ich kann das jederzeit widerrufen.',
});

/** @param {any} state */
export function consentOf(state) {
  const c = state && state.settings && state.settings.privacyConsent;
  return c && typeof c === 'object' && typeof c.version === 'string' && typeof c.at === 'number' && c.health === true ? c : null;
}
/** Einwilligung fehlt oder gilt für eine ältere Fassung. @param {any} state */
export const needsConsent = (state) => { const c = consentOf(state); return !c || c.version !== PRIVACY_VERSION; };
/** @param {any} state @param {number} [now] */
export function giveConsent(state, now = Date.now()) {
  state.settings = { ...(state.settings || {}), privacyConsent: { version: PRIVACY_VERSION, at: now, health: true, privacy: true } };
  return state.settings.privacyConsent;
}
/** @param {any} state @param {number} [now] */
export function withdrawConsent(state, now = Date.now()) {
  state.settings = { ...(state.settings || {}), privacyConsent: null, privacyWithdrawnAt: now };
}

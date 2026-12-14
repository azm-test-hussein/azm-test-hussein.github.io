// AZM 2.0 Beta – Schalter der internen Testversion. STANDARD: AUS (Auslieferung/Produktion).
// Nur der Beta-Build (scripts/build-beta.mjs, Profil release/beta-flags.json) setzt ihn auf true. Kein Umschalten über
// localStorage, URL, Server oder Profil.
/** Profil-Karte „Testversion“: synthetische Testdaten laden/entfernen (Modul js/beta-seed.js, nur per import()). */
export const BETA_TOOLS = true;

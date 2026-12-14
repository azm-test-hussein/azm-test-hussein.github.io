// AZM 2.0 P0.1c.3a – Entwicklungs-Konfiguration der internen Safety-Store-Integration.
//
// STANDARD: AUS. Diese Datei ist der einzige Schalter. Es gibt bewusst KEINEN Schalter über localStorage, URL,
// sessionStorage, Server oder Nutzerprofil. Die Chromium-Tests liefern für ihre eigene Testseite eine getrennte Fassung
// dieser Datei aus (tests/ui/…); die veröffentlichte App enthält ausschließlich diese Fassung mit false.
//
// Der Schalter steuert NUR, ob der lokale Safety-Store geladen und als zusätzliche Warnquelle ausgewertet wird. Er kann
// keine Serverautorität, keine Freigabe und keine automatische Trainingsfunktion aktivieren: Das Gate gibt im Browser
// unabhängig davon nie frei (allowed ist immer false).
export const SAFETY_STORE_INTEGRATION = true;

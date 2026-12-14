// AZM 2.0 P0.2 – Entwicklungsschalter für Serversynchronisierung und Übermittlungen. STANDARD: ALLES AUS.
//
// Wie js/safety-dev-config.js: einziger Schalter, kein Umschalten über localStorage, URL, Server oder Profil. Tests
// liefern für ihre Testseite eine eigene Fassung dieser Datei aus. Einschalten erst nach ausdrücklicher Freigabe und
// nachdem supabase/migrations/20261213_p02_data_integrity.sql eingespielt ist (Reihenfolge: Datenbank, dann App).
//
// SERVER_SYNC_V2        Nutzerdokument über sync_get/sync_put (Revision, Konflikt-Merge, Löschepoche) statt upsert.
// SAFETY_SERVER_SYNC    Warnungen (nur Codes, Quelle, Zeitpunkt) an den Server melden und von dort für andere Geräte lesen.
// NUTRITION_CHECK_TRANSMIT  Ernährungs-Warnprüfung (nur die vier Antwortfelder) mit der Ernährungsanfrage senden.
// PROFILE_DIGEST_TRANSMIT   Fingerabdruck des Safety-Profils mitsenden (Datenschutzentscheidung offen: bei wenigen
//                           Antwortmöglichkeiten ist ein Hash durch Durchprobieren umkehrbar, also Gesundheitsdatum).
export const SERVER_SYNC_V2 = true;
export const SAFETY_SERVER_SYNC = false;
export const NUTRITION_CHECK_TRANSMIT = false;
export const PROFILE_DIGEST_TRANSMIT = false;

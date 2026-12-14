// P7 – Entwicklungsschalter für die Integration der AZM-Trainingsengine in die bestehenden Tabs. Alle aus (Auslieferung).
// AZM_ENGINE_UI: Engine-Bereiche in Training/Fortschritt/Start anzeigen (Modul js/azm-engine-ui.js wird erst dann geladen).
// AZM_TEST_CATALOG: simulierter Katalog für den Testbetrieb (keine Freigabe; echte Übungen bleiben Entwurf).
// PLAN_SERVER_V1: Planversionierung über den Server (plan_get/plan_commit); sonst „nur lokal, keine Serverautorität“.
// AI_COACH_CLIENT: KI-Coach über die Edge Function ai-coach; sonst nur simulierter Adapter im Testbetrieb, sonst Engine-Text.
export const AZM_ENGINE_UI = true;
export const AZM_TEST_CATALOG = true;
export const PLAN_SERVER_V1 = true;
export const AI_COACH_CLIENT = true;

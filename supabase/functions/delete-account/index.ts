// Supabase Edge Function "delete-account" (AZM 2.0 Release, VORBEREITET – nicht freigegeben, nicht deployt).
// Art. 17 DSGVO: vollständige Löschung des EIGENEN Kontos (Daten, Fotos, Auth-Konto). Logik in ./core.ts.
// Standardmäßig AUS: ohne AZM_ACCOUNT_DELETE_ENABLED="true" antwortet die Function mit 503 FEATURE_NOT_RELEASED.
// Beta (E-P8): nur mit frischer Passwort-Anmeldung (JWT-Claim amr, höchstens 300 s alt), sonst 401 REAUTH_REQUIRED.
// Voraussetzung in der Datenbank: supabase/migrations/20261217_release.sql (azm_account_delete_prepare, nur service_role).
// SUPABASE_URL und SUPABASE_SERVICE_ROLE_KEY stellt Supabase selbst bereit.
import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { handleDeleteAccount, PHOTO_BUCKET } from "./core.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  let body: unknown = null;
  try { body = req.method === "POST" ? await req.json() : null; } catch { body = null; }
  const enabled = Deno.env.get("AZM_ACCOUNT_DELETE_ENABLED") === "true";
  // Client nur bei Freigabe erzeugen (ohne Freigabe kein Datenbank-/Auth-Zugriff).
  const admin = enabled ? createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!) : null;
  const r = await handleDeleteAccount({ method: req.method, token: (req.headers.get("Authorization") || "").replace("Bearer ", ""), body }, {
    env: Deno.env,
    getUserId: async (token) => {
      const { data, error } = await admin!.auth.getUser(token);
      return error || !data?.user ? null : data.user.id;
    },
    isLastAdmin: async (uid) => {
      const { data, error } = await admin!.from("profiles").select("id").eq("is_admin", true);
      if (error || !Array.isArray(data)) throw new Error("PRECHECK");
      return data.some((p: { id: string }) => p.id === uid) && data.length === 1;
    },
    storage: {
      list: (prefix, o) => admin!.storage.from(PHOTO_BUCKET).list(prefix, { ...o, sortBy: { column: "name", order: "asc" } }),
      remove: (paths) => admin!.storage.from(PHOTO_BUCKET).remove(paths),
    },
    rpc: (name, args) => admin!.rpc(name, args),
    deleteUser: (uid) => admin!.auth.admin.deleteUser(uid),
    log: (e) => console.log("delete-account:", JSON.stringify(e)),
    now: () => Date.now(),
  });
  return new Response(JSON.stringify(r.body), { status: r.status, headers: { ...cors, "Content-Type": "application/json" } });
});

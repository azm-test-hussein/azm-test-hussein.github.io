// Supabase Edge Function "push": Buddy-Motivation senden und als Push-Benachrichtigung zustellen.
// Die Push-Schlüssel (VAPID) erzeugt die Funktion beim ersten Aufruf selbst und speichert sie in public.app_secrets.
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2.120.0";

const SITE = "https://moselbruch.github.io/Jabbynator/";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const KINDS: Record<string, string> = {
  go: "💪 Geh ins Training!",
  great: "🔥 Geil, du hast schon trainiert!",
  together: "🤝 Lass heute zusammen trainieren!",
  strong: "🏆 Starke Serie, weiter so!",
};
const DAILY_PER_BUDDY = 10;

// deno-lint-ignore no-explicit-any
async function vapid(admin: any) {
  const { data } = await admin.from("app_secrets").select("key, value").in("key", ["vapid_public", "vapid_private"]);
  const map = Object.fromEntries((data || []).map((r: { key: string; value: string }) => [r.key, r.value]));
  if (map.vapid_public && map.vapid_private) return { publicKey: map.vapid_public, privateKey: map.vapid_private };
  const keys = webpush.generateVAPIDKeys();
  await admin.from("app_secrets").upsert([
    { key: "vapid_public", value: keys.publicKey },
    { key: "vapid_private", value: keys.privateKey },
  ]);
  // Falls parallel schon jemand Schlüssel angelegt hat, die gespeicherten nehmen.
  const { data: again } = await admin.from("app_secrets").select("key, value").in("key", ["vapid_public", "vapid_private"]);
  const m2 = Object.fromEntries((again || []).map((r: { key: string; value: string }) => [r.key, r.value]));
  return { publicKey: m2.vapid_public, privateKey: m2.vapid_private };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Nur POST" }, 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const token = (req.headers.get("Authorization") || "").replace("Bearer ", "");
  const { data: userData, error: authError } = await admin.auth.getUser(token);
  if (authError || !userData.user) return json({ error: "Bitte melde dich an." }, 401);
  const me = userData.user.id;

  const { data: profile } = await admin.from("profiles").select("name, blocked").eq("id", me).maybeSingle();
  if (!profile || profile.blocked) return json({ error: "Kein Zugriff." }, 403);

  let body: { action?: string; to?: string; kind?: string };
  try { body = await req.json(); } catch { return json({ error: "Ungültige Anfrage." }, 400); }

  try {
    const keys = await vapid(admin);
    if (body.action === "key") return json({ publicKey: keys.publicKey });

    if (body.action === "buddy") {
      const text = KINDS[body.kind || ""];
      if (!text || !body.to) return json({ error: "Ungültige Nachricht." }, 400);
      const { data: link } = await admin.from("buddies").select("user_id").eq("user_id", me).eq("buddy_id", body.to).maybeSingle();
      if (!link) return json({ error: "Ihr seid keine Buddys." }, 403);

      const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
      const { count } = await admin.from("buddy_messages").select("id", { count: "exact", head: true })
        .eq("from_id", me).eq("to_id", body.to).gte("created_at", since);
      if ((count ?? 0) >= DAILY_PER_BUDDY) return json({ error: "Für heute hast du genug motiviert 😉" }, 429);

      await admin.from("buddy_messages").insert({ from_id: me, to_id: body.to, kind: body.kind });

      webpush.setVapidDetails(SITE, keys.publicKey, keys.privateKey);
      const { data: subs } = await admin.from("push_subscriptions").select("endpoint, sub").eq("user_id", body.to);
      const payload = JSON.stringify({ title: profile.name || "Dein Buddy", body: text, url: SITE });
      let sent = 0;
      for (const s of subs || []) {
        try {
          await webpush.sendNotification(s.sub, payload, { TTL: 6 * 3600, urgency: "high" });
          sent++;
        } catch (e) {
          // deno-lint-ignore no-explicit-any
          const code = (e as any)?.statusCode;
          if (code === 404 || code === 410) await admin.from("push_subscriptions").delete().eq("endpoint", s.endpoint);
          else console.error("push failed", code, e);
        }
      }
      return json({ ok: true, pushed: sent });
    }
    return json({ error: "Unbekannte Aktion." }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: "Fehler beim Senden." }, 500);
  }
});

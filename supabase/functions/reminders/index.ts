// Supabase Edge Function "reminders": wird alle 15 Minuten per pg_cron aufgerufen (siehe supabase/reminders.sql)
// und schickt fällige Erinnerungen (Supplemente morgens/abends, Trainingstag, Wasser, Essen, Wochenrückblick) als Push.
// Schutz: Header x-cron-secret muss zum Wert in public.app_secrets (key 'cron_secret') passen.
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2.120.0";

const SITE = "https://moselbruch.github.io/Jabbynator/";
const WINDOW_MIN = 15;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// deno-lint-ignore no-explicit-any
type Any = any;

function localParts(tz: string, at = new Date()) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" });
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
  const wd = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(p.weekday);
  return { day: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute), wd };
}
const toMin = (t: string) => { const m = /^(\d{1,2}):(\d{2})$/.exec(t || ""); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 864e5);

function planFor(st: Any, day: string, wd: number) {
  const o = st.overrides || {};
  const id = Object.prototype.hasOwnProperty.call(o, day) ? o[day] : (st.week || [])[wd];
  return (st.days || []).find((d: Any) => d.id === id) || null;
}
function trainedOn(st: Any, day: string, tz: string) {
  return (st.sessions || []).some((s: Any) => localParts(tz, new Date(s.start)).day === day);
}
function suppsDue(st: Any, day: string, wd: number, tz: string, times: string[]) {
  const training = !!planFor(st, day, wd) || trainedOn(st, day, tz);
  const done = new Set((st.suppLog || {})[day] || []);
  return (st.supps || []).filter((sp: Any) => {
    if (!times.includes(sp.time) || done.has(sp.id)) return false;
    if (sp.days === "training") return training;
    if (sp.days === "rest") return !training;
    if (sp.days === "alt") return daysBetween(sp.start || day, day) % 2 === 0;
    return true;
  });
}
const names = (list: Any[]) => [...new Set(list.map((s) => s.name))];

Deno.serve(async (req) => {
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: secrets } = await admin.from("app_secrets").select("key, value").in("key", ["cron_secret", "vapid_public", "vapid_private"]);
  const sec = Object.fromEntries((secrets || []).map((r: Any) => [r.key, r.value]));
  if (!sec.cron_secret || req.headers.get("x-cron-secret") !== sec.cron_secret) return json({ error: "Kein Zugriff." }, 403);
  if (!sec.vapid_public || !sec.vapid_private) return json({ error: "Push noch nicht eingerichtet." }, 500);
  webpush.setVapidDetails(SITE, sec.vapid_public, sec.vapid_private);

  const { data: subs } = await admin.from("push_subscriptions").select("user_id, endpoint, sub");
  const byUser = new Map<string, Any[]>();
  for (const s of subs || []) { if (!byUser.has(s.user_id)) byUser.set(s.user_id, []); byUser.get(s.user_id)!.push(s); }
  if (!byUser.size) return json({ ok: true, users: 0 });

  const { data: rows } = await admin.from("user_data").select("user_id, data").in("user_id", [...byUser.keys()]);
  let sent = 0;
  for (const row of rows || []) {
    const st = row.data || {};
    const set = st.settings || {};
    const r = set.reminders || {};
    if (!r.on) continue;
    const tz = set.tz || "Europe/Berlin";
    let now;
    try { now = localParts(tz); } catch { now = localParts("Europe/Berlin"); }
    const due = (t: string) => { const m = toMin(t); return m != null && now.minutes >= m && now.minutes < m + WINDOW_MIN; };
    const msgs: { kind: string; title: string; body: string }[] = [];
    const today = planFor(st, now.day, now.wd);
    const trained = trainedOn(st, now.day, tz);

    if (r.suppMorning !== false && due(set.remindMorning || "08:00")) {
      const list = names(suppsDue(st, now.day, now.wd, tz, ["morning", "meal"]));
      const extra = r.training !== false && today && !trained ? ` Heute: ${today.name}.` : "";
      if (list.length) msgs.push({ kind: "morning", title: "💊 Supplemente morgens", body: list.join(", ") + "." + extra });
      else if (extra) msgs.push({ kind: "morning", title: "💪 Trainingstag", body: extra.trim() });
    }
    if (r.suppEvening !== false && due(set.remindEvening || "21:00")) {
      const list = names(suppsDue(st, now.day, now.wd, tz, ["evening"]));
      if (list.length) msgs.push({ kind: "evening", title: "💊 Supplemente abends", body: list.join(", ") + "." });
    }
    if (r.training !== false && due(set.remindTraining || "17:00") && today && !trained) {
      msgs.push({ kind: "training", title: `🏋️ Heute ist ${today.name}`, body: "Dein Training wartet. Los geht's!" });
    }
    if (r.water !== false && due(set.remindWater || "15:00")) {
      const n = st.nutrition || {};
      const bw = (st.bodyweight || []).slice(-1)[0];
      const goal = n.waterGoal || Math.round((((bw && bw.kg) || 80) * 35) / 250) * 250;
      const ml = (n.water || {})[now.day] || 0;
      if (ml < goal * 0.5) msgs.push({ kind: "water", title: "💧 Trink was!", body: `Erst ${(ml / 1000).toFixed(1).replace(".", ",")} von ${(goal / 1000).toFixed(1).replace(".", ",")} Litern geschafft.` });
    }
    if (r.food !== false && due(set.remindFood || "20:00")) {
      const n = st.nutrition || {};
      const count = (n.log || []).filter((e: Any) => !e.deleted && e.date === now.day).length;
      if (count < 2) msgs.push({ kind: "food", title: "🍽️ Essen eintragen", body: count ? "Heute ist erst 1 Mahlzeit erfasst. Trag den Rest kurz nach, dann stimmen Kalorien und Eiweiß." : "Heute ist noch nichts erfasst. Ein Foto reicht, die App schätzt den Rest." });
    }
    if (r.week !== false && now.wd === 6 && due(set.remindWeek || "19:00")) {
      const from = new Date(Date.parse(now.day + "T12:00:00Z") - 6 * 864e5).toISOString().slice(0, 10);
      const inWeek = (d: string) => d >= from && d <= now.day;
      const trainings = new Set((st.sessions || []).map((x: Any) => localParts(tz, new Date(x.start)).day).filter(inWeek)).size;
      const days: Record<string, number> = {};
      for (const e of (st.nutrition || {}).log || []) {
        if (e.deleted || !inWeek(e.date)) continue;
        const f = e.factor || 1;
        days[e.date] = (days[e.date] || 0) + (e.items || []).reduce((a: number, it: Any) => a + (it.kcal || 0) * f, 0);
      }
      const vals = Object.values(days);
      const avg = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : 0;
      const body = `${trainings} ${trainings === 1 ? "Training" : "Trainings"} diese Woche` + (avg ? `, im Schnitt ${avg.toLocaleString("de-DE")} kcal am Tag` : "") + ". Tipp rein für deinen Wochenrückblick.";
      msgs.push({ kind: "week", title: "📊 Dein Wochenrückblick", body });
    }
    for (const m of msgs) {
      // Jede Erinnerung höchstens einmal pro Tag
      const { error: dup } = await admin.from("reminder_log").insert({ user_id: row.user_id, day: now.day, kind: m.kind });
      if (dup) continue;
      const payload = JSON.stringify({ title: m.title, body: m.body, url: SITE });
      for (const s of byUser.get(row.user_id) || []) {
        try { await webpush.sendNotification(s.sub, payload, { TTL: 3 * 3600, urgency: "normal" }); sent++; }
        catch (e) { const code = (e as Any)?.statusCode; if (code === 404 || code === 410) await admin.from("push_subscriptions").delete().eq("endpoint", s.endpoint); }
      }
    }
  }
  await admin.from("reminder_log").delete().lt("day", new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10));
  return json({ ok: true, sent });
});

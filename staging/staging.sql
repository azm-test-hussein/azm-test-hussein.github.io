-- AZM Staging: komplette Einrichtung für Projekt qecvcawjdsbxmzbkfqzt (azm-staging). ERZEUGT von scripts/build-beta.mjs – nicht im Produktivprojekt ausführen.

-- ===== supabase/setup.sql =====
-- Jabbynator: Datenbank einrichten.
-- Einmal komplett im Supabase SQL Editor ausführen (Run).

-- Profile: eins pro Konto. Das erste Konto wird automatisch Admin.
create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  name text,
  email text,
  is_admin boolean not null default false,
  blocked boolean not null default false,
  created_at timestamptz not null default now()
);

-- Einladungen: nur wer einen gültigen Code hat, kann ein Konto anlegen.
create table if not exists public.invites (
  code text primary key,
  created_by uuid references auth.users on delete set null,
  used_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  used_at timestamptz
);

-- Trainingsdaten: ein Dokument pro Nutzer.
create table if not exists public.user_data (
  user_id uuid primary key references auth.users on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.invites enable row level security;
alter table public.user_data enable row level security;

-- Jeder sieht nur sein eigenes Profil und seine eigenen Daten.
drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles for select using (auth.uid() = id);

drop policy if exists "own data read" on public.user_data;
create policy "own data read" on public.user_data for select
  using (auth.uid() = user_id and not exists (select 1 from public.profiles p where p.id = auth.uid() and p.blocked));
drop policy if exists "own data insert" on public.user_data;
create policy "own data insert" on public.user_data for insert
  with check (auth.uid() = user_id and not exists (select 1 from public.profiles p where p.id = auth.uid() and p.blocked));
drop policy if exists "own data update" on public.user_data;
create policy "own data update" on public.user_data for update
  using (auth.uid() = user_id and not exists (select 1 from public.profiles p where p.id = auth.uid() and p.blocked));
-- invites: kein direkter Zugriff, nur über die Funktionen unten.

-- Neues Konto: Einladung prüfen und Profil anlegen.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  first_user boolean;
  inv text := new.raw_user_meta_data ->> 'invite';
begin
  select not exists (select 1 from public.profiles) into first_user;
  if not first_user then
    update public.invites set used_by = new.id, used_at = now()
      where code = inv and used_by is null;
    if not found then
      raise exception 'Einladung ungültig oder schon benutzt';
    end if;
  end if;
  insert into public.profiles (id, name, email, is_admin)
    values (new.id, coalesce(new.raw_user_meta_data ->> 'name', ''), new.email, first_user);
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Admin: Einladungscode erzeugen.
create or replace function public.create_invite() returns text
language plpgsql security definer set search_path = public as $$
declare c text;
begin
  if not exists (select 1 from profiles where id = auth.uid() and is_admin) then
    raise exception 'Nur für Admins';
  end if;
  c := substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
  insert into invites (code, created_by) values (c, auth.uid());
  return c;
end $$;

-- Admin: Nutzerliste (ohne Trainingsdaten).
create or replace function public.list_users()
returns table (id uuid, name text, email text, is_admin boolean, blocked boolean, created_at timestamptz)
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from profiles where profiles.id = auth.uid() and profiles.is_admin) then
    raise exception 'Nur für Admins';
  end if;
  return query select p.id, p.name, p.email, p.is_admin, p.blocked, p.created_at from profiles p order by p.created_at;
end $$;

-- Admin: Zugang sperren oder freigeben.
create or replace function public.set_blocked(target uuid, value boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from profiles where id = auth.uid() and is_admin) then
    raise exception 'Nur für Admins';
  end if;
  if target = auth.uid() then raise exception 'Du kannst dich nicht selbst sperren'; end if;
  update profiles set blocked = value where id = target;
end $$;

revoke all on function public.create_invite() from anon;
revoke all on function public.list_users() from anon;
revoke all on function public.set_blocked(uuid, boolean) from anon;
grant execute on function public.create_invite() to authenticated;
grant execute on function public.list_users() to authenticated;
grant execute on function public.set_blocked(uuid, boolean) to authenticated;

-- Tabellenrechte für angemeldete Nutzer (die Zeilen-Regeln oben schränken weiter ein).
grant usage on schema public to authenticated;
grant select, insert, update on public.user_data to authenticated;
grant select on public.profiles to authenticated;

-- KI-Nutzung pro Tag (für das Tageslimit; nur die Edge Function schreibt hier).
create table if not exists public.ai_usage (
  user_id uuid references auth.users on delete cascade,
  day date not null,
  count int not null default 0,
  primary key (user_id, day)
);
alter table public.ai_usage enable row level security;

-- Fortschrittsfotos: siehe photos.sql

-- Zugriff für die Edge Functions (Server). Neue Supabase-Projekte vergeben diese Rechte nicht immer automatisch.
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
notify pgrst, 'reload schema';


-- ===== supabase/buddies.sql =====
-- Jabbynator Buddys: einmal im Supabase SQL Editor ausführen.
-- Buddys sehen nur die Trainings-Zusammenfassung (buddy_shares), nie Körpergewicht, Fotos oder Essen.

create table if not exists public.buddy_codes (
  code text primary key,
  owner uuid not null references auth.users on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.buddies (
  user_id uuid not null references auth.users on delete cascade,
  buddy_id uuid not null references auth.users on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, buddy_id)
);
create table if not exists public.buddy_shares (
  user_id uuid primary key references auth.users on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
create table if not exists public.buddy_messages (
  id bigint generated always as identity primary key,
  from_id uuid not null references auth.users on delete cascade,
  to_id uuid not null references auth.users on delete cascade,
  kind text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists buddy_messages_to on public.buddy_messages (to_id, created_at desc);

alter table public.buddy_codes enable row level security;
alter table public.buddies enable row level security;
alter table public.buddy_shares enable row level security;
alter table public.buddy_messages enable row level security;

drop policy if exists "own buddies" on public.buddies;
create policy "own buddies" on public.buddies for select using (auth.uid() = user_id);

drop policy if exists "share own or buddy" on public.buddy_shares;
create policy "share own or buddy" on public.buddy_shares for select using (
  auth.uid() = user_id or exists (select 1 from public.buddies b where b.user_id = auth.uid() and b.buddy_id = buddy_shares.user_id));
drop policy if exists "share insert own" on public.buddy_shares;
create policy "share insert own" on public.buddy_shares for insert with check (auth.uid() = user_id);
drop policy if exists "share update own" on public.buddy_shares;
create policy "share update own" on public.buddy_shares for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "msg read" on public.buddy_messages;
create policy "msg read" on public.buddy_messages for select using (auth.uid() in (from_id, to_id));
drop policy if exists "msg send" on public.buddy_messages;
create policy "msg send" on public.buddy_messages for insert with check (
  auth.uid() = from_id and exists (select 1 from public.buddies b where b.user_id = auth.uid() and b.buddy_id = to_id));
drop policy if exists "msg mark read" on public.buddy_messages;
create policy "msg mark read" on public.buddy_messages for update using (auth.uid() = to_id) with check (auth.uid() = to_id);

grant select on public.buddies to authenticated;
grant select, insert, update on public.buddy_shares to authenticated;
grant select, insert, update on public.buddy_messages to authenticated;

-- Eigenen Buddy-Code holen (bleibt gleich, bis man ihn neu erzeugt)
create or replace function public.my_buddy_code(renew boolean default false) returns text
language plpgsql security definer set search_path = public as $$
declare c text;
begin
  if auth.uid() is null then raise exception 'not logged in'; end if;
  if renew then delete from buddy_codes where owner = auth.uid(); end if;
  select code into c from buddy_codes where owner = auth.uid() limit 1;
  if c is null then
    c := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8));
    insert into buddy_codes (code, owner) values (c, auth.uid());
  end if;
  return c;
end $$;

-- Code einlösen: verbindet beide Seiten, gibt den Namen des Buddys zurück
create or replace function public.accept_buddy(buddy_code text) returns text
language plpgsql security definer set search_path = public as $$
declare o uuid; n text;
begin
  if auth.uid() is null then raise exception 'not logged in'; end if;
  select owner into o from buddy_codes where code = upper(trim(buddy_code));
  if o is null then raise exception 'invalid code'; end if;
  if o = auth.uid() then raise exception 'own code'; end if;
  insert into buddies (user_id, buddy_id) values (auth.uid(), o), (o, auth.uid()) on conflict do nothing;
  select name into n from profiles where id = o;
  return coalesce(n, 'Buddy');
end $$;

create or replace function public.remove_buddy(other uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from buddies where (user_id = auth.uid() and buddy_id = other) or (user_id = other and buddy_id = auth.uid());
end $$;

-- Buddys mit Namen und Trainingsdaten
create or replace function public.my_buddies()
returns table (id uuid, name text, data jsonb, updated_at timestamptz)
language sql security definer set search_path = public as $$
  select b.buddy_id, p.name, s.data, s.updated_at
  from buddies b join profiles p on p.id = b.buddy_id
  left join buddy_shares s on s.user_id = b.buddy_id
  where b.user_id = auth.uid() and not coalesce(p.blocked, false)
  order by p.name;
$$;

-- Ungelesene Nachrichten mit Absendername
create or replace function public.my_buddy_messages()
returns table (id bigint, from_id uuid, from_name text, kind text, created_at timestamptz)
language sql security definer set search_path = public as $$
  select m.id, m.from_id, p.name, m.kind, m.created_at
  from buddy_messages m join profiles p on p.id = m.from_id
  where m.to_id = auth.uid() and m.read_at is null and m.created_at > now() - interval '3 days'
  order by m.created_at desc limit 20;
$$;

grant execute on function public.my_buddy_code(boolean), public.accept_buddy(text), public.remove_buddy(uuid),
  public.my_buddies(), public.my_buddy_messages() to authenticated;

-- Push-Benachrichtigungen
create table if not exists public.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null references auth.users on delete cascade,
  sub jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
drop policy if exists "own subs" on public.push_subscriptions;
create policy "own subs" on public.push_subscriptions for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant select, insert, update, delete on public.push_subscriptions to authenticated;

-- Nur für den Server (keine Regeln = für App-Nutzer unsichtbar). Hier legt die Funktion "push" ihre Schlüssel ab.
create table if not exists public.app_secrets (
  key text primary key,
  value text not null
);
alter table public.app_secrets enable row level security;

notify pgrst, 'reload schema';

-- Zugriff für die Edge Functions (Server)
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
notify pgrst, 'reload schema';


-- ===== supabase/photos.sql =====
-- Jabbynator Fortschrittsfotos: einmal im Supabase SQL Editor ausführen.
-- Privater Speicher: jeder Nutzer sieht nur seine eigenen Fotos (Ordner = eigene Nutzer-ID).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('progress-photos', 'progress-photos', false, 5242880, array['image/jpeg'])
on conflict (id) do nothing;

drop policy if exists "progress photos read own" on storage.objects;
create policy "progress photos read own" on storage.objects for select to authenticated
  using (bucket_id = 'progress-photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "progress photos insert own" on storage.objects;
create policy "progress photos insert own" on storage.objects for insert to authenticated
  with check (bucket_id = 'progress-photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "progress photos update own" on storage.objects;
create policy "progress photos update own" on storage.objects for update to authenticated
  using (bucket_id = 'progress-photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "progress photos delete own" on storage.objects;
create policy "progress photos delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'progress-photos' and (storage.foldername(name))[1] = auth.uid()::text);


-- ===== supabase/nutrition.sql =====
-- Jabbynator Ernährung: einmal im Supabase SQL Editor ausführen.
create table if not exists public.ai_usage (
  user_id uuid references auth.users on delete cascade,
  day date not null,
  count int not null default 0,
  primary key (user_id, day)
);
alter table public.ai_usage enable row level security;


-- ===== supabase/reminders.sql =====
-- Push-Erinnerungen (Supplemente, Trainingstag). Einmal im SQL Editor ausführen.
-- Voraussetzung: buddies.sql wurde schon ausgeführt und die Function "reminders" ist angelegt
-- (dort "Verify JWT" bzw. "Enforce JWT verification" AUSSCHALTEN; geschützt wird sie über das cron_secret).

create extension if not exists pg_cron;
create extension if not exists pg_net;

create table if not exists public.reminder_log (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  kind text not null,
  primary key (user_id, day, kind)
);
alter table public.reminder_log enable row level security;
grant all on public.reminder_log to service_role;

insert into public.app_secrets (key, value)
values ('cron_secret', encode(extensions.gen_random_bytes(24), 'hex'))
on conflict (key) do nothing;

-- Alle 15 Minuten die Function aufrufen
select cron.unschedule('jabby-reminders') where exists (select 1 from cron.job where jobname = 'jabby-reminders');
select cron.schedule(
  'jabby-reminders',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := 'https://qecvcawjdsbxmzbkfqzt.supabase.co/functions/v1/reminders',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select value from public.app_secrets where key = 'cron_secret')),
    body := '{}'::jsonb
  );
  $$
);


-- ===== supabase/update-security-backup.sql =====
-- Jabbynator: Sicherheits-Update, KI-Übersicht für Admins und automatische Sicherung.
-- Einmal komplett im Supabase SQL Editor ausführen (Run). Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: setup.sql, buddies.sql und reminders.sql wurden schon ausgeführt.

-- 1) Hilfsfunktion: ist der angemeldete Nutzer aktiv (nicht gesperrt)?
create or replace function public.is_active() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (select 1 from profiles where id = auth.uid() and not blocked);
$$;
grant execute on function public.is_active() to authenticated;

-- 2) Gesperrte Nutzer dürfen auch Buddy-Daten, Nachrichten, Push und Fotos nicht mehr nutzen.
drop policy if exists "share own or buddy" on public.buddy_shares;
create policy "share own or buddy" on public.buddy_shares for select using (
  public.is_active() and (auth.uid() = user_id or exists (select 1 from public.buddies b where b.user_id = auth.uid() and b.buddy_id = buddy_shares.user_id)));
drop policy if exists "share insert own" on public.buddy_shares;
create policy "share insert own" on public.buddy_shares for insert with check (public.is_active() and auth.uid() = user_id);
drop policy if exists "share update own" on public.buddy_shares;
create policy "share update own" on public.buddy_shares for update using (public.is_active() and auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "msg send" on public.buddy_messages;
create policy "msg send" on public.buddy_messages for insert with check (
  public.is_active() and auth.uid() = from_id and exists (select 1 from public.buddies b where b.user_id = auth.uid() and b.buddy_id = to_id));
-- Empfänger darf nur „gelesen“ setzen, sonst nichts ändern
revoke update on public.buddy_messages from authenticated;
grant update (read_at) on public.buddy_messages to authenticated;

drop policy if exists "own subs" on public.push_subscriptions;
create policy "own subs" on public.push_subscriptions for all using (public.is_active() and auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "progress photos read own" on storage.objects;
create policy "progress photos read own" on storage.objects for select to authenticated
  using (bucket_id = 'progress-photos' and (storage.foldername(name))[1] = auth.uid()::text and public.is_active());
drop policy if exists "progress photos insert own" on storage.objects;
create policy "progress photos insert own" on storage.objects for insert to authenticated
  with check (bucket_id = 'progress-photos' and (storage.foldername(name))[1] = auth.uid()::text and public.is_active());

-- 3) Server-Funktionen nicht für nicht angemeldete Besucher freigeben
revoke execute on function public.my_buddy_code(boolean), public.accept_buddy(text), public.remove_buddy(uuid),
  public.my_buddies(), public.my_buddy_messages(), public.create_invite(), public.list_users(), public.set_blocked(uuid, boolean)
  from public, anon;
grant execute on function public.my_buddy_code(boolean), public.accept_buddy(text), public.remove_buddy(uuid),
  public.my_buddies(), public.my_buddy_messages(), public.create_invite(), public.list_users(), public.set_blocked(uuid, boolean)
  to authenticated;

-- Buddy-Code einlösen: höchstens 10 Fehlversuche pro Stunde (gegen Durchprobieren)
create table if not exists public.buddy_attempts (
  user_id uuid not null references auth.users on delete cascade,
  at timestamptz not null default now()
);
alter table public.buddy_attempts enable row level security;
create or replace function public.accept_buddy(buddy_code text) returns text
language plpgsql security definer set search_path = public as $$
declare o uuid; n text; tries int;
begin
  if not public.is_active() then raise exception 'not logged in'; end if;
  select count(*) into tries from buddy_attempts where user_id = auth.uid() and at > now() - interval '1 hour';
  if tries >= 10 then raise exception 'too many attempts'; end if;
  select owner into o from buddy_codes where code = upper(trim(buddy_code));
  if o is null then insert into buddy_attempts (user_id) values (auth.uid()); raise exception 'invalid code'; end if;
  if o = auth.uid() then raise exception 'own code'; end if;
  insert into buddies (user_id, buddy_id) values (auth.uid(), o), (o, auth.uid()) on conflict do nothing;
  select name into n from profiles where id = o;
  return coalesce(n, 'Buddy');
end $$;
revoke execute on function public.accept_buddy(text) from public, anon;
grant execute on function public.accept_buddy(text) to authenticated;

-- 4) KI-Nutzung für Admins: Anfragen pro Nutzer (heute, 7 Tage, 30 Tage)
create or replace function public.admin_ai_usage()
returns table (name text, email text, today int, week int, month int)
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from profiles where id = auth.uid() and is_admin) then raise exception 'Nur für Admins'; end if;
  return query
    select p.name, p.email,
      coalesce(sum(u.count) filter (where u.day = current_date), 0)::int,
      coalesce(sum(u.count) filter (where u.day > current_date - 7), 0)::int,
      coalesce(sum(u.count) filter (where u.day > current_date - 30), 0)::int
    from profiles p left join ai_usage u on u.user_id = p.id
    group by p.id, p.name, p.email
    order by 5 desc, p.name;
end $$;
revoke execute on function public.admin_ai_usage() from public, anon;
grant execute on function public.admin_ai_usage() to authenticated;

-- 5) Automatische Sicherung: jeden Sonntag 03:00 (UTC) eine Kopie aller Nutzerdaten, die letzten 5 Wochen bleiben.
create table if not exists public.user_data_backups (
  user_id uuid not null references auth.users on delete cascade,
  week date not null,
  data jsonb not null,
  created_at timestamptz not null default now(),
  primary key (user_id, week)
);
alter table public.user_data_backups enable row level security;
drop policy if exists "own backups" on public.user_data_backups;
create policy "own backups" on public.user_data_backups for select using (public.is_active() and auth.uid() = user_id);
grant select on public.user_data_backups to authenticated;
grant all on public.user_data_backups, public.buddy_attempts to service_role;

create or replace function public.weekly_backup() returns void
language sql security definer set search_path = public as $$
  insert into user_data_backups (user_id, week, data)
    select user_id, current_date, data from user_data
  on conflict (user_id, week) do update set data = excluded.data, created_at = now();
  delete from user_data_backups where week < current_date - 35;
  delete from buddy_attempts where at < now() - interval '1 day';
$$;
revoke execute on function public.weekly_backup() from public, anon, authenticated;

select cron.unschedule('jabby-backup') where exists (select 1 from cron.job where jobname = 'jabby-backup');
select cron.schedule('jabby-backup', '0 3 * * 0', $$ select public.weekly_backup(); $$);
select public.weekly_backup(); -- erste Sicherung sofort

notify pgrst, 'reload schema';


-- ===== supabase/migrations/20261213_p02_data_integrity.sql =====
-- AZM 2.0 P0.2 – Datenintegrität, Serverautorität und Privacy (ENTWURF, nicht produktiv ausgeführt).
-- Voraussetzung: setup.sql, buddies.sql, reminders.sql, update-security-backup.sql.
-- Idempotent ausführbar. Spezifikation: audit/AZM_P0_2_DATA_INTEGRITY_SPEC.md.
--
-- Grundsätze
--  * Kein direktes Schreiben der Nutzerdaten mehr durch den Client: nur über sync_put (Compare-and-Swap auf revision,
--    Zeilensperre, Größenlimit, Löschepoche). Ersetzt das bisherige Last-write-wins-upsert.
--  * Sicherheitsrelevante Angaben liegen NICHT im Nutzerdokument, sondern in eigenen, append-only Tabellen mit
--    Serverzeit und Serverrevision. Gespeichert werden nur Codes, Zeitpunkte und ein Profil-Fingerabdruck (sha256),
--    keine Antworten, keine Freitexte. Keine Auflösung, keine Löschung einzelner Warnungen durch den Client.
--  * Kontotrennung: jede Funktion arbeitet ausschließlich mit auth.uid(); keine Nutzer-ID als Parameter
--    (Ausnahme: Kontingentfunktionen, nur für service_role).
--  * Gesperrte Konten (is_active() = false) können nichts lesen oder schreiben.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1) Revision und Löschepoche am Nutzerdokument
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.user_data add column if not exists revision bigint not null default 0;
alter table public.user_data add column if not exists epoch int not null default 0;
alter table public.user_data add column if not exists device text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'user_data_size_limit') then
    alter table public.user_data add constraint user_data_size_limit check (octet_length(data::text) <= 4000000) not valid;
  end if;
end $$;

-- Direktes Einfügen/Ändern durch Clients entfällt (nur noch über sync_put). Lesen der eigenen Zeile bleibt.
revoke insert, update, delete on public.user_data from authenticated, anon;
drop policy if exists "own data insert" on public.user_data;
drop policy if exists "own data update" on public.user_data;

-- Löschprotokoll (Tombstones): verhindert, dass ein veraltetes Gerät gelöschte Daten wiederherstellt.
create table if not exists public.deletion_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  scope text not null check (scope in ('training', 'all')),
  epoch int not null,
  at timestamptz not null default now()
);
alter table public.deletion_log enable row level security;
drop policy if exists "own deletions" on public.deletion_log;
create policy "own deletions" on public.deletion_log for select using (public.is_active() and auth.uid() = user_id);
grant select on public.deletion_log to authenticated;

-- Sicherungen merken sich die Epoche; nach einer Löschung sind ältere Sicherungen nicht wiederherstellbar.
alter table public.user_data_backups add column if not exists epoch int not null default 0;
alter table public.user_data_backups add column if not exists revision bigint not null default 0;

-- Vereinigung der Alt-Warnungsliste (state.safetyWarnings) zweier Stände: nie verlieren, nie auflösen.
-- Einträge werden über ihren kanonischen JSON-Text dedupliziert (Reihenfolge: zuerst vorhandene, dann neue).
create or replace function public.azm_union_warnings(a jsonb, b jsonb) returns jsonb
language sql immutable as $$
  select coalesce(jsonb_agg(x order by ord), '[]'::jsonb) from (
    select distinct on (x::text) x, ord from (
      select e as x, 1 * 100000000 + n as ord from jsonb_array_elements(case when jsonb_typeof(a) = 'array' then a when a is null or a = 'null'::jsonb then '[]'::jsonb else jsonb_build_array(a) end) with ordinality t(e, n)
      union all
      select e, 2 * 100000000 + n from jsonb_array_elements(case when jsonb_typeof(b) = 'array' then b when b is null or b = 'null'::jsonb then '[]'::jsonb else jsonb_build_array(b) end) with ordinality t(e, n)
    ) u order by x::text, ord
  ) d;
$$;

-- Dokument mit erhaltenen Alt-Warnungen (Server erzwingt: eine neue Version entfernt nie gespeicherte Warnungen).
create or replace function public.azm_keep_warnings(old_doc jsonb, new_doc jsonb) returns jsonb
language sql immutable as $$
  select case
    when old_doc is null or not (old_doc ? 'safetyWarnings') then new_doc
    else jsonb_set(new_doc, '{safetyWarnings}', public.azm_union_warnings(old_doc -> 'safetyWarnings', new_doc -> 'safetyWarnings'), true)
  end;
$$;

-- Serialisierung je Konto (Transaktions-Advisory-Lock): Sync, Löschen und Wiederherstellen laufen nie verschränkt,
-- auch wenn noch keine Zeile existiert (sonst könnte ein paralleles Erstanlegen eine Löschung überholen).
create or replace function public.azm_lock_account(uid uuid) returns void
language sql as $$ select pg_advisory_xact_lock(7231, hashtext(uid::text)) $$;
revoke execute on function public.azm_lock_account(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2) Synchronisierung: lesen und Compare-and-Swap
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.sync_get() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r record;
begin
  if not public.is_active() then raise exception 'NOT_ACTIVE' using errcode = '42501'; end if;
  select data, revision, epoch, updated_at into r from user_data where user_id = auth.uid();
  if not found then return jsonb_build_object('exists', false, 'revision', 0, 'epoch', coalesce((select max(epoch) from deletion_log where user_id = auth.uid()), 0)); end if;
  return jsonb_build_object('exists', true, 'data', r.data, 'revision', r.revision, 'epoch', r.epoch, 'updatedAt', r.updated_at);
end $$;

-- Ergebnis: {ok:true, revision} | {ok:false, code:'CONFLICT', revision, epoch, data} | {ok:false, code:'EPOCH_MISMATCH', epoch}
--           | {ok:false, code:'DATA_TOO_LARGE'|'DATA_INVALID'}
create or replace function public.sync_put(p_base_revision bigint, p_epoch int, p_data jsonb, p_device text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; uid uuid := auth.uid(); last_epoch int;
begin
  if not public.is_active() then raise exception 'NOT_ACTIVE' using errcode = '42501'; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then return jsonb_build_object('ok', false, 'code', 'DATA_INVALID'); end if;
  if octet_length(p_data::text) > 4000000 then return jsonb_build_object('ok', false, 'code', 'DATA_TOO_LARGE'); end if;
  if p_base_revision is null or p_base_revision < 0 or p_epoch is null then return jsonb_build_object('ok', false, 'code', 'DATA_INVALID'); end if;
  perform public.azm_lock_account(uid);
  select data, revision, epoch into r from user_data where user_id = uid for update;
  if not found then
    last_epoch := coalesce((select max(epoch) from deletion_log where user_id = uid), 0);
    if p_epoch <> last_epoch then return jsonb_build_object('ok', false, 'code', 'EPOCH_MISMATCH', 'epoch', last_epoch); end if;
    if p_base_revision <> 0 then return jsonb_build_object('ok', false, 'code', 'CONFLICT', 'revision', 0, 'epoch', last_epoch, 'data', null); end if;
    begin
      insert into user_data (user_id, data, revision, epoch, device, updated_at) values (uid, p_data, 1, last_epoch, left(p_device, 64), now());
    exception when unique_violation then
      -- paralleles Erstanlegen: anderer Aufruf war schneller → Konflikt statt Überschreiben
      select data, revision, epoch into r from user_data where user_id = uid;
      return jsonb_build_object('ok', false, 'code', 'CONFLICT', 'revision', r.revision, 'epoch', r.epoch, 'data', r.data);
    end;
    return jsonb_build_object('ok', true, 'revision', 1, 'epoch', last_epoch);
  end if;
  if p_epoch <> r.epoch then return jsonb_build_object('ok', false, 'code', 'EPOCH_MISMATCH', 'epoch', r.epoch); end if;
  if p_base_revision <> r.revision then
    return jsonb_build_object('ok', false, 'code', 'CONFLICT', 'revision', r.revision, 'epoch', r.epoch, 'data', r.data);
  end if;
  update user_data set data = public.azm_keep_warnings(r.data, p_data), revision = r.revision + 1, device = left(p_device, 64), updated_at = now()
    where user_id = uid;
  return jsonb_build_object('ok', true, 'revision', r.revision + 1, 'epoch', r.epoch);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3) Serverautorität für Safety: Zustand, Profilbestätigung (nur Fingerabdruck), Warnungen (append-only)
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.safety_state (
  user_id uuid primary key references auth.users on delete cascade,
  revision bigint not null default 0,            -- Serverrevision aller Safety-Änderungen dieses Kontos
  profile_revision int,                          -- lokale Profilrevision zum Zeitpunkt der Bestätigung
  profile_digest text check (profile_digest is null or profile_digest ~ '^[0-9a-f]{64}$'),
  confirmed_at timestamptz,                      -- Serverzeit der Bestätigung (user_confirmed, keine Freigabe)
  updated_at timestamptz not null default now()
);
alter table public.safety_state enable row level security;
drop policy if exists "own safety state" on public.safety_state;
create policy "own safety state" on public.safety_state for select using (public.is_active() and auth.uid() = user_id);
grant select on public.safety_state to authenticated;

create table if not exists public.safety_warnings (
  id uuid primary key,                           -- Ereignis-ID des Clients (idempotent)
  user_id uuid not null references auth.users on delete cascade,
  reason_codes text[] not null check (cardinality(reason_codes) between 1 and 4
    and reason_codes <@ array['EMERGENCY_REPORTED', 'URGENT_REPORTED', 'ACUTE_STOP', 'SAFETY_CHANGED']::text[]),
  source text not null check (source in ('training_check', 'nutrition_check', 'voluntary')),
  reported_at timestamptz not null,
  received_at timestamptz not null default now(),
  server_revision bigint not null,
  state text not null default 'unresolved' check (state = 'unresolved')  -- keine Auflösung in P0.2
);
create index if not exists safety_warnings_user on public.safety_warnings (user_id, received_at);
alter table public.safety_warnings enable row level security;
drop policy if exists "own warnings" on public.safety_warnings;
create policy "own warnings" on public.safety_warnings for select using (public.is_active() and auth.uid() = user_id);
grant select on public.safety_warnings to authenticated;
revoke insert, update, delete on public.safety_warnings, public.safety_state from authenticated, anon;

-- Überlauf: ab 500 Einzelwarnungen werden weitere zusammengefasst (Codes vereinigt, Anzahl), nie verworfen.
create table if not exists public.safety_warning_overflow (
  user_id uuid primary key references auth.users on delete cascade,
  reason_codes text[] not null default '{}',
  count int not null default 0,
  last_received_at timestamptz
);
alter table public.safety_warning_overflow enable row level security;
drop policy if exists "own overflow" on public.safety_warning_overflow;
create policy "own overflow" on public.safety_warning_overflow for select using (public.is_active() and auth.uid() = user_id);
grant select on public.safety_warning_overflow to authenticated;

create or replace function public.azm_bump_safety(uid uuid) returns bigint
language plpgsql security definer set search_path = public as $$
declare rev bigint;
begin
  insert into safety_state (user_id, revision, updated_at) values (uid, 1, now())
    on conflict (user_id) do update set revision = safety_state.revision + 1, updated_at = now()
    returning revision into rev;
  return rev;
end $$;
revoke execute on function public.azm_bump_safety(uuid) from public, anon, authenticated;

-- Warnung melden (idempotent). {ok:true, duplicate, serverRevision} | {ok:false, code:'ID_CONFLICT'|'INVALID'}
create or replace function public.safety_report_warning(p_id uuid, p_codes text[], p_source text, p_reported_at timestamptz) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); ex record; rev bigint; n int; codes text[];
begin
  if not public.is_active() then raise exception 'NOT_ACTIVE' using errcode = '42501'; end if;
  if p_id is null or p_codes is null or p_source is null or p_reported_at is null then return jsonb_build_object('ok', false, 'code', 'INVALID'); end if;
  select array_agg(distinct c order by c) into codes from unnest(p_codes) c;
  if codes is null or cardinality(codes) = 0 or not (codes <@ array['EMERGENCY_REPORTED', 'URGENT_REPORTED', 'ACUTE_STOP', 'SAFETY_CHANGED']::text[])
     or p_source not in ('training_check', 'nutrition_check', 'voluntary') or p_reported_at > now() + interval '5 minutes' then
    return jsonb_build_object('ok', false, 'code', 'INVALID');
  end if;
  -- Serialisierung je Konto (Zeilensperre auf dem Safety-Zustand); Revision steigt nur bei echter Neuaufnahme.
  insert into safety_state (user_id, revision) values (uid, 0) on conflict (user_id) do nothing;
  perform 1 from safety_state where user_id = uid for update;
  select * into ex from safety_warnings where id = p_id;
  if found then
    if ex.user_id <> uid or ex.reason_codes <> codes or ex.source <> p_source then return jsonb_build_object('ok', false, 'code', 'ID_CONFLICT'); end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'serverRevision', ex.server_revision);
  end if;
  rev := public.azm_bump_safety(uid);
  select count(*) into n from safety_warnings where user_id = uid;
  if n >= 500 then
    insert into safety_warning_overflow (user_id, reason_codes, count, last_received_at) values (uid, codes, 1, now())
      on conflict (user_id) do update set reason_codes = (select array_agg(distinct c order by c) from unnest(safety_warning_overflow.reason_codes || codes) c),
        count = safety_warning_overflow.count + 1, last_received_at = now();
    return jsonb_build_object('ok', true, 'duplicate', false, 'collapsed', true, 'serverRevision', rev);
  end if;
  insert into safety_warnings (id, user_id, reason_codes, source, reported_at, server_revision) values (p_id, uid, codes, p_source, p_reported_at, rev);
  return jsonb_build_object('ok', true, 'duplicate', false, 'serverRevision', rev);
end $$;

-- Profilbestätigung (Serverautorität für user_confirmed; Fingerabdruck optional und standardmäßig NICHT gesendet,
-- Datenschutzentscheidung offen; Compare-and-Swap auf safety_state.revision).
-- {ok:true, revision, confirmedAt} | {ok:false, code:'CONFLICT', revision} | {ok:false, code:'INVALID'}
create or replace function public.safety_confirm_profile(p_base_revision bigint, p_profile_revision int, p_digest text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); cur bigint; rev bigint; t timestamptz := now();
begin
  if not public.is_active() then raise exception 'NOT_ACTIVE' using errcode = '42501'; end if;
  if (p_digest is not null and p_digest !~ '^[0-9a-f]{64}$') or p_profile_revision is null or p_profile_revision < 1 or p_base_revision is null then
    return jsonb_build_object('ok', false, 'code', 'INVALID');
  end if;
  insert into safety_state (user_id, revision) values (uid, 0) on conflict (user_id) do nothing;
  select revision into cur from safety_state where user_id = uid for update;
  if cur <> p_base_revision then return jsonb_build_object('ok', false, 'code', 'CONFLICT', 'revision', cur); end if;
  update safety_state set revision = cur + 1, profile_revision = p_profile_revision, profile_digest = p_digest, confirmed_at = t, updated_at = t
    where user_id = uid returning revision into rev;
  return jsonb_build_object('ok', true, 'revision', rev, 'confirmedAt', t);
end $$;

-- Aktuelle Safety-Lage dieses Kontos (für andere Geräte): Revision, Bestätigung, ungelöste Warnungen, Überlauf.
create or replace function public.safety_my_state() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if not public.is_active() then raise exception 'NOT_ACTIVE' using errcode = '42501'; end if;
  return jsonb_build_object(
    'revision', coalesce((select revision from safety_state where user_id = uid), 0),
    'profileRevision', (select profile_revision from safety_state where user_id = uid),
    'profileDigest', (select profile_digest from safety_state where user_id = uid),
    'confirmedAt', (select confirmed_at from safety_state where user_id = uid),
    'warnings', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'reasonCodes', reason_codes, 'source', source, 'reportedAt', reported_at,
      'receivedAt', received_at, 'serverRevision', server_revision, 'state', state) order by received_at, id) from safety_warnings where user_id = uid), '[]'::jsonb),
    'overflow', (select jsonb_build_object('reasonCodes', reason_codes, 'count', count) from safety_warning_overflow where user_id = uid));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4) KI-Kontingent atomar (nur Edge Functions / service_role)
-- ---------------------------------------------------------------------------------------------------------------------
-- Reserviert genau eine Anfrage, wenn unter dem Limit (Admins ohne Limit). Atomar: ein einziges UPSERT mit Bedingung.
create or replace function public.ai_quota_reserve(p_user uuid, p_day date, p_limit int, p_admin boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c int;
begin
  insert into ai_usage (user_id, day, count) values (p_user, p_day, 1)
    on conflict (user_id, day) do update set count = ai_usage.count + 1
    where p_admin or ai_usage.count < p_limit
    returning count into c;
  if c is null then return jsonb_build_object('ok', false, 'count', (select count from ai_usage where user_id = p_user and day = p_day)); end if;
  if not p_admin and c > p_limit then
    update ai_usage set count = count - 1 where user_id = p_user and day = p_day;  -- nur bei p_limit < 1
    return jsonb_build_object('ok', false, 'count', c - 1);
  end if;
  return jsonb_build_object('ok', true, 'count', c);
end $$;
-- Reservierung zurückgeben (fehlgeschlagene KI-Anfrage zählt nicht).
create or replace function public.ai_quota_release(p_user uuid, p_day date) returns jsonb
language sql security definer set search_path = public as $$
  update ai_usage set count = greatest(count - 1, 0) where user_id = p_user and day = p_day returning jsonb_build_object('ok', true, 'count', count);
$$;
revoke execute on function public.ai_quota_reserve(uuid, date, int, boolean), public.ai_quota_release(uuid, date) from public, anon, authenticated;
grant execute on function public.ai_quota_reserve(uuid, date, int, boolean), public.ai_quota_release(uuid, date) to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5) Löschung, Export, Wiederherstellung
-- ---------------------------------------------------------------------------------------------------------------------
-- scope 'training': Nutzerdokument (leer, neue Epoche) + Sicherungen. 'all': zusätzlich Safety-Daten des Kontos.
-- Fotos (Storage) und Buddy-Daten werden hier NICHT gelöscht (eigener Weg, offen: Register).
create or replace function public.delete_my_data(p_scope text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); e int;
begin
  if not public.is_active() then raise exception 'NOT_ACTIVE' using errcode = '42501'; end if;
  if p_scope not in ('training', 'all') then return jsonb_build_object('ok', false, 'code', 'INVALID'); end if;
  perform public.azm_lock_account(uid);
  perform 1 from user_data where user_id = uid for update;
  e := greatest(coalesce((select epoch from user_data where user_id = uid), 0), coalesce((select max(epoch) from deletion_log where user_id = uid), 0)) + 1;
  delete from user_data where user_id = uid;
  delete from user_data_backups where user_id = uid;
  if p_scope = 'all' then
    delete from safety_warnings where user_id = uid;
    delete from safety_warning_overflow where user_id = uid;
    delete from safety_state where user_id = uid;
  end if;
  insert into deletion_log (user_id, scope, epoch) values (uid, p_scope, e);
  return jsonb_build_object('ok', true, 'epoch', e);
end $$;

create or replace function public.export_my_data() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if not public.is_active() then raise exception 'NOT_ACTIVE' using errcode = '42501'; end if;
  return jsonb_build_object(
    'exportedAt', now(), 'format', 'azm-export-1',
    'userData', (select jsonb_build_object('data', data, 'revision', revision, 'epoch', epoch, 'updatedAt', updated_at) from user_data where user_id = uid),
    'backups', coalesce((select jsonb_agg(jsonb_build_object('week', week, 'revision', revision, 'epoch', epoch, 'createdAt', created_at) order by week) from user_data_backups where user_id = uid), '[]'::jsonb),
    'safety', public.safety_my_state(),
    'deletions', coalesce((select jsonb_agg(jsonb_build_object('scope', scope, 'epoch', epoch, 'at', at) order by id) from deletion_log where user_id = uid), '[]'::jsonb));
end $$;

-- Sicherung wiederherstellen: nur gleiche Epoche, Compare-and-Swap, Alt-Warnungen werden vereinigt (nie verloren).
-- Safety-Tabellen sind nie Teil einer Sicherung und werden daher nie auf einen älteren Stand zurückgesetzt.
create or replace function public.restore_backup(p_week date, p_base_revision bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); b record; r record;
begin
  if not public.is_active() then raise exception 'NOT_ACTIVE' using errcode = '42501'; end if;
  perform public.azm_lock_account(uid);
  select data, epoch into b from user_data_backups where user_id = uid and week = p_week;
  if not found then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND'); end if;
  select data, revision, epoch into r from user_data where user_id = uid for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND'); end if;
  if b.epoch <> r.epoch then return jsonb_build_object('ok', false, 'code', 'BACKUP_PREDATES_DELETION'); end if;
  if r.revision <> p_base_revision then return jsonb_build_object('ok', false, 'code', 'CONFLICT', 'revision', r.revision); end if;
  update user_data set data = public.azm_keep_warnings(r.data, b.data), revision = r.revision + 1, updated_at = now(), device = 'restore' where user_id = uid;
  return jsonb_build_object('ok', true, 'revision', r.revision + 1);
end $$;

create or replace function public.weekly_backup() returns void
language sql security definer set search_path = public as $$
  insert into user_data_backups (user_id, week, data, epoch, revision)
    select user_id, current_date, data, epoch, revision from user_data
  on conflict (user_id, week) do update set data = excluded.data, epoch = excluded.epoch, revision = excluded.revision, created_at = now();
  delete from user_data_backups where week < current_date - 35;
  delete from buddy_attempts where at < now() - interval '1 day';
$$;
revoke execute on function public.weekly_backup() from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6) Rechte
-- ---------------------------------------------------------------------------------------------------------------------
revoke execute on function public.sync_get(), public.sync_put(bigint, int, jsonb, text), public.safety_report_warning(uuid, text[], text, timestamptz),
  public.safety_confirm_profile(bigint, int, text), public.safety_my_state(), public.delete_my_data(text), public.export_my_data(),
  public.restore_backup(date, bigint) from public, anon;
grant execute on function public.sync_get(), public.sync_put(bigint, int, jsonb, text), public.safety_report_warning(uuid, text[], text, timestamptz),
  public.safety_confirm_profile(bigint, int, text), public.safety_my_state(), public.delete_my_data(text), public.export_my_data(),
  public.restore_backup(date, bigint) to authenticated;
grant all on public.deletion_log, public.safety_state, public.safety_warnings, public.safety_warning_overflow to service_role;
notify pgrst, 'reload schema';


-- ===== supabase/migrations/20261214_p7_integration.sql =====
-- AZM 2.0 P7 – Serverintegration: KI-Anfrage-Ledger, versionierte Trainingspläne, Löschung/Export (ENTWURF, nicht produktiv ausgeführt).
-- Voraussetzung: setup.sql, buddies.sql, nutrition.sql, update-security-backup.sql, 20261213_p02_data_integrity.sql.
-- Idempotent ausführbar (mehrfach einspielbar). Spezifikation: Master §11 (KI-Budget, Persistenz), MASTER-T21/T22.
--
-- Grundsätze
--  * KI-Kontingent je Anfrage-Schlüssel (idempotent): reserviert → gesendet → verbucht | storniert. Storniert wird nur,
--    solange sicher nichts gesendet wurde (Zustand reserved). Zählung weiterhin in ai_usage (kompatibel mit ai_quota_reserve).
--  * Admins haben ein ausdrückliches, endliches Limit (kein unendlicher Pfad).
--  * Trainingspläne sind versioniert (append-only Versionen + Kopfzeiger). Übernahme nur per Compare-and-Swap auf die
--    Basisversion, idempotent je decision_id, mit Safety-Nachprüfung in derselben Transaktion.
--  * Kontingentfunktionen nur für service_role; Planfunktionen nur für angemeldete, aktive Konten mit auth.uid().

-- ---------------------------------------------------------------------------------------------------------------------
-- 1) KI-Anfrage-Ledger
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.ai_requests (
  user_id uuid not null references auth.users on delete cascade,
  request_key text not null check (char_length(request_key) between 1 and 120),
  day date not null,
  state text not null default 'reserved' check (state in ('reserved', 'sent', 'committed', 'released')),
  outcome text check (outcome is null or outcome ~ '^[A-Z][A-Z0-9_]{0,39}$'),   -- nur Codes, nie Payloads
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, request_key)                                            -- unique(user_id, request_key)
);
create index if not exists ai_requests_user_day on public.ai_requests (user_id, day);
alter table public.ai_requests enable row level security;
-- Keine Policy: angemeldete Nutzer haben keinen direkten Zugriff (nur Edge Functions mit service_role).
revoke all on public.ai_requests from public, anon, authenticated;
grant all on public.ai_requests to service_role;

-- Reservierung je Schlüssel. Ergebnis: {ok, state, count, replay[, code]}
--  * gleicher Schlüssel → gleiches Ergebnis ohne zweite Zählung (replay:true)
--  * atomar gegen parallele Aufrufe: Zeilensperre auf ai_usage(user, day) serialisiert alle Reservierungen des Tages
--  * Admin: p_admin_limit (endlich, Pflicht), sonst p_limit
create or replace function public.ai_quota_reserve_key(p_user uuid, p_key text, p_day date, p_limit int, p_admin_limit int, p_admin boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ex record; c int; lim int;
begin
  if p_user is null or p_key is null or char_length(p_key) not between 1 and 120 or p_day is null or p_admin is null
     or p_limit is null or p_limit < 0 or p_admin_limit is null or p_admin_limit < 0 then
    return jsonb_build_object('ok', false, 'code', 'INVALID', 'state', null, 'count', null, 'replay', false);
  end if;
  lim := case when p_admin then p_admin_limit else p_limit end;
  -- Serialisierung je Konto und Tag (Zeile anlegen, falls nötig, dann sperren).
  insert into ai_usage (user_id, day, count) values (p_user, p_day, 0) on conflict (user_id, day) do nothing;
  select count into c from ai_usage where user_id = p_user and day = p_day for update;
  select * into ex from ai_requests where user_id = p_user and request_key = p_key for update;
  if found then
    -- Wiederholung: nie doppelt buchen. Ein stornierter Schlüssel bleibt verbraucht (neuer Schlüssel nötig).
    return jsonb_build_object('ok', ex.state <> 'released', 'state', ex.state, 'count', c, 'replay', true)
      || case when ex.state = 'released' then jsonb_build_object('code', 'KEY_RELEASED') else '{}'::jsonb end;
  end if;
  if c >= lim then
    return jsonb_build_object('ok', false, 'code', 'QUOTA_EXHAUSTED', 'state', null, 'count', c, 'replay', false);
  end if;
  update ai_usage set count = count + 1 where user_id = p_user and day = p_day returning count into c;
  insert into ai_requests (user_id, request_key, day, state) values (p_user, p_key, p_day, 'reserved');
  return jsonb_build_object('ok', true, 'state', 'reserved', 'count', c, 'replay', false);
end $$;

-- Als gesendet markieren: nur der Übergang reserved → sent liefert ok:true. Damit kann derselbe Schlüssel nie zweimal
-- gesendet werden (auch nicht von zwei parallelen Handlern). {ok, state[, code, replay]}
create or replace function public.ai_quota_mark_sent(p_user uuid, p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ex record;
begin
  select * into ex from ai_requests where user_id = p_user and request_key = p_key for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'state', null); end if;
  if ex.state = 'reserved' then
    update ai_requests set state = 'sent', updated_at = now() where user_id = p_user and request_key = p_key;
    return jsonb_build_object('ok', true, 'state', 'sent', 'replay', false);
  end if;
  return jsonb_build_object('ok', false, 'code', case when ex.state = 'released' then 'KEY_RELEASED' else 'ALREADY_SENT' end, 'state', ex.state, 'replay', true);
end $$;

-- Verbuchen (Zählung bleibt bestehen; sie wurde bei der Reservierung genommen). Wiederholung idempotent (erstes Ergebnis bleibt).
-- {ok, state, outcome[, code, replay]}
create or replace function public.ai_quota_commit(p_user uuid, p_key text, p_outcome text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ex record;
begin
  if p_outcome is null or p_outcome !~ '^[A-Z][A-Z0-9_]{0,39}$' then return jsonb_build_object('ok', false, 'code', 'INVALID'); end if;
  select * into ex from ai_requests where user_id = p_user and request_key = p_key for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'state', null); end if;
  if ex.state = 'committed' then return jsonb_build_object('ok', true, 'state', 'committed', 'outcome', ex.outcome, 'replay', true); end if;
  if ex.state = 'released' then return jsonb_build_object('ok', false, 'code', 'KEY_RELEASED', 'state', 'released'); end if;
  update ai_requests set state = 'committed', outcome = p_outcome, updated_at = now() where user_id = p_user and request_key = p_key;
  return jsonb_build_object('ok', true, 'state', 'committed', 'outcome', p_outcome, 'replay', false);
end $$;

-- Stornieren: NUR aus reserved (sicher nichts gesendet). Zählt genau einmal zurück; Wiederholung idempotent.
-- {ok, state, count[, code, replay]} · nach sent/committed: {ok:false, code:'ALREADY_SENT'}
create or replace function public.ai_quota_release_key(p_user uuid, p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ex record; c int;
begin
  select * into ex from ai_requests where user_id = p_user and request_key = p_key for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'state', null); end if;
  if ex.state = 'released' then return jsonb_build_object('ok', true, 'state', 'released', 'replay', true); end if;
  if ex.state <> 'reserved' then return jsonb_build_object('ok', false, 'code', 'ALREADY_SENT', 'state', ex.state); end if;
  update ai_requests set state = 'released', updated_at = now() where user_id = p_user and request_key = p_key;
  update ai_usage set count = greatest(count - 1, 0) where user_id = p_user and day = ex.day returning count into c;
  return jsonb_build_object('ok', true, 'state', 'released', 'count', c, 'replay', false);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2) Versionierte Trainingspläne
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.training_plans (
  user_id uuid not null references auth.users on delete cascade,
  plan_version int not null check (plan_version >= 1),
  decision_id uuid not null,
  kind text not null check (kind in ('generate', 'swap', 'deload', 'reentry', 'frequency', 'cardio', 'progression')),
  plan jsonb not null check (jsonb_typeof(plan) = 'object' and octet_length(plan::text) <= 262144),
  safety_revision bigint not null check (safety_revision >= 0),
  created_at timestamptz not null default now(),
  primary key (user_id, plan_version),
  unique (user_id, decision_id)
);
alter table public.training_plans enable row level security;
drop policy if exists "own plans" on public.training_plans;
create policy "own plans" on public.training_plans for select using (public.is_active() and auth.uid() = user_id);

create table if not exists public.training_plan_head (
  user_id uuid primary key references auth.users on delete cascade,
  current_version int not null check (current_version >= 0),
  updated_at timestamptz not null default now()
);
alter table public.training_plan_head enable row level security;
drop policy if exists "own plan head" on public.training_plan_head;
create policy "own plan head" on public.training_plan_head for select using (public.is_active() and auth.uid() = user_id);

revoke all on public.training_plans, public.training_plan_head from public, anon, authenticated;
grant select on public.training_plans, public.training_plan_head to authenticated;
grant all on public.training_plans, public.training_plan_head to service_role;

-- Aktuellen Plan lesen. {version:0, plan:null, safetyRevision:null} | {version, plan, safetyRevision, kind, decisionId, createdAt}
create or replace function public.plan_get() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); v int; r record;
begin
  if not public.is_active() then raise exception 'NOT_ACTIVE' using errcode = '42501'; end if;
  select current_version into v from training_plan_head where user_id = uid;
  if v is null or v = 0 then return jsonb_build_object('version', 0, 'plan', null, 'safetyRevision', null); end if;
  select * into r from training_plans where user_id = uid and plan_version = v;
  if not found then return jsonb_build_object('version', 0, 'plan', null, 'safetyRevision', null); end if;
  return jsonb_build_object('version', r.plan_version, 'plan', r.plan, 'safetyRevision', r.safety_revision, 'kind', r.kind,
    'decisionId', r.decision_id, 'createdAt', r.created_at);
end $$;

-- Plan übernehmen (MASTER-T21/T22).
-- {ok:true, version, replay, safetyRevision}
-- | {ok:false, code:'PLAN_VERSION_CONFLICT', current}
-- | {ok:false, code:'SAFETY_CHANGED', safetyRevision} | {ok:false, code:'SAFETY_BLOCK', safetyRevision}
-- | {ok:false, code:'DECISION_ID_CONFLICT', version} | {ok:false, code:'INVALID'|'PLAN_TOO_LARGE'}
create or replace function public.plan_commit(p_base_version int, p_decision_id uuid, p_kind text, p_plan jsonb, p_safety_revision bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); ex record; cur int; rev bigint; open_n bigint;
begin
  if not public.is_active() then raise exception 'NOT_ACTIVE' using errcode = '42501'; end if;
  if p_base_version is null or p_base_version < 0 or p_decision_id is null or p_safety_revision is null or p_safety_revision < 0
     or p_kind is null or p_kind not in ('generate', 'swap', 'deload', 'reentry', 'frequency', 'cardio', 'progression')
     or p_plan is null or jsonb_typeof(p_plan) <> 'object' then
    return jsonb_build_object('ok', false, 'code', 'INVALID');
  end if;
  if octet_length(p_plan::text) > 262144 then return jsonb_build_object('ok', false, 'code', 'PLAN_TOO_LARGE'); end if;
  -- Serialisierung je Konto (gleicher Lock wie Sync/Löschen/Wiederherstellen).
  perform public.azm_lock_account(uid);
  -- Idempotente Wiederholung je decision_id (vor CAS: die Basis ist nach der ersten Übernahme veraltet).
  select plan_version, kind, plan into ex from training_plans where user_id = uid and decision_id = p_decision_id;
  if found then
    if ex.kind <> p_kind or ex.plan <> p_plan then return jsonb_build_object('ok', false, 'code', 'DECISION_ID_CONFLICT', 'version', ex.plan_version); end if;
    return jsonb_build_object('ok', true, 'version', ex.plan_version, 'replay', true,
      'safetyRevision', (select safety_revision from training_plans where user_id = uid and plan_version = ex.plan_version));
  end if;
  cur := coalesce((select current_version from training_plan_head where user_id = uid), 0);
  if p_base_version <> cur then return jsonb_build_object('ok', false, 'code', 'PLAN_VERSION_CONFLICT', 'current', cur); end if;
  -- Safety-Nachprüfung in derselben Transaktion. Zeilensperre (share) hält parallele Warnmeldungen/Bestätigungen an,
  -- bis diese Übernahme abgeschlossen ist (safety_report_warning / safety_confirm_profile sperren dieselbe Zeile for update).
  insert into safety_state (user_id, revision) values (uid, 0) on conflict (user_id) do nothing;
  select revision into rev from safety_state where user_id = uid for share;
  select (select count(*) from safety_warnings where user_id = uid and state <> 'resolved')
       + coalesce((select count from safety_warning_overflow where user_id = uid), 0) into open_n;
  if open_n > 0 then return jsonb_build_object('ok', false, 'code', 'SAFETY_BLOCK', 'safetyRevision', rev); end if;
  if p_safety_revision <> rev then return jsonb_build_object('ok', false, 'code', 'SAFETY_CHANGED', 'safetyRevision', rev); end if;
  insert into training_plans (user_id, plan_version, decision_id, kind, plan, safety_revision)
    values (uid, cur + 1, p_decision_id, p_kind, p_plan, rev);
  insert into training_plan_head (user_id, current_version, updated_at) values (uid, cur + 1, now())
    on conflict (user_id) do update set current_version = excluded.current_version, updated_at = now();
  return jsonb_build_object('ok', true, 'version', cur + 1, 'replay', false, 'safetyRevision', rev);
end $$;

-- Serverseitiger Gate-Zustand für die Edge Function ai-coach (nur service_role).
-- {active, safetyRevision, openWarnings, planVersion}
create or replace function public.ai_coach_gate_state(p_user uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'active', exists (select 1 from profiles where id = p_user and not blocked),
    'safetyRevision', coalesce((select revision from safety_state where user_id = p_user), 0),
    'openWarnings', (select count(*) from safety_warnings where user_id = p_user and state <> 'resolved')
                    + coalesce((select count from safety_warning_overflow where user_id = p_user), 0),
    'planVersion', coalesce((select current_version from training_plan_head where user_id = p_user), 0));
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3) Löschung und Export (P0.2-Verhalten unverändert, ergänzt um Pläne und KI-Ledger)
-- ---------------------------------------------------------------------------------------------------------------------
-- scope 'training': Nutzerdokument (leer, neue Epoche) + Sicherungen + Pläne/Planzeiger.
-- 'all': zusätzlich Safety-Daten und KI-Anfrage-Ledger des Kontos (ai_usage-Zähler bleiben: Missbrauchsschutz des Tageslimits).
-- Fotos (Storage) und Buddy-Daten werden hier weiterhin NICHT gelöscht (offen: C-108).
create or replace function public.delete_my_data(p_scope text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); e int;
begin
  if not public.is_active() then raise exception 'NOT_ACTIVE' using errcode = '42501'; end if;
  if p_scope not in ('training', 'all') then return jsonb_build_object('ok', false, 'code', 'INVALID'); end if;
  perform public.azm_lock_account(uid);
  perform 1 from user_data where user_id = uid for update;
  e := greatest(coalesce((select epoch from user_data where user_id = uid), 0), coalesce((select max(epoch) from deletion_log where user_id = uid), 0)) + 1;
  delete from user_data where user_id = uid;
  delete from user_data_backups where user_id = uid;
  delete from training_plan_head where user_id = uid;
  delete from training_plans where user_id = uid;
  if p_scope = 'all' then
    delete from safety_warnings where user_id = uid;
    delete from safety_warning_overflow where user_id = uid;
    delete from safety_state where user_id = uid;
    delete from ai_requests where user_id = uid;
  end if;
  insert into deletion_log (user_id, scope, epoch) values (uid, p_scope, e);
  return jsonb_build_object('ok', true, 'epoch', e);
end $$;

create or replace function public.export_my_data() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if not public.is_active() then raise exception 'NOT_ACTIVE' using errcode = '42501'; end if;
  return jsonb_build_object(
    'exportedAt', now(), 'format', 'azm-export-1',
    'userData', (select jsonb_build_object('data', data, 'revision', revision, 'epoch', epoch, 'updatedAt', updated_at) from user_data where user_id = uid),
    'backups', coalesce((select jsonb_agg(jsonb_build_object('week', week, 'revision', revision, 'epoch', epoch, 'createdAt', created_at) order by week) from user_data_backups where user_id = uid), '[]'::jsonb),
    'safety', public.safety_my_state(),
    'deletions', coalesce((select jsonb_agg(jsonb_build_object('scope', scope, 'epoch', epoch, 'at', at) order by id) from deletion_log where user_id = uid), '[]'::jsonb),
    'planHead', (select jsonb_build_object('version', current_version, 'updatedAt', updated_at) from training_plan_head where user_id = uid),
    'plans', coalesce((select jsonb_agg(jsonb_build_object('version', plan_version, 'decisionId', decision_id, 'kind', kind, 'plan', plan,
      'safetyRevision', safety_revision, 'createdAt', created_at) order by plan_version) from training_plans where user_id = uid), '[]'::jsonb),
    'aiRequests', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'state', state, 'outcome', outcome, 'createdAt', created_at) order by created_at, request_key)
      from ai_requests where user_id = uid), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4) Rechte
-- ---------------------------------------------------------------------------------------------------------------------
revoke execute on function public.ai_quota_reserve_key(uuid, text, date, int, int, boolean), public.ai_quota_mark_sent(uuid, text),
  public.ai_quota_commit(uuid, text, text), public.ai_quota_release_key(uuid, text), public.ai_coach_gate_state(uuid) from public, anon, authenticated;
grant execute on function public.ai_quota_reserve_key(uuid, text, date, int, int, boolean), public.ai_quota_mark_sent(uuid, text),
  public.ai_quota_commit(uuid, text, text), public.ai_quota_release_key(uuid, text), public.ai_coach_gate_state(uuid) to service_role;
revoke execute on function public.plan_get(), public.plan_commit(int, uuid, text, jsonb, bigint) from public, anon;
grant execute on function public.plan_get(), public.plan_commit(int, uuid, text, jsonb, bigint) to authenticated;
revoke execute on function public.delete_my_data(text), public.export_my_data() from public, anon;
grant execute on function public.delete_my_data(text), public.export_my_data() to authenticated;
notify pgrst, 'reload schema';


-- ===== supabase/migrations/20261215_n1_server.sql =====
-- AZM 2.0 N1 – technische Serverpunkte (ENTWURF, nicht produktiv ausgeführt). Rein additiv zu 20261214_p7_integration.sql.
-- Voraussetzung: 20261214_p7_integration.sql. Idempotent ausführbar (mehrfach einspielbar).
--
--  1) C-161: Bereinigung hängengebliebener KI-Reservierungen (nur Zustand reserved → released, Zählung zurück wie Storno).
--  2) Serverkatalog der Übungen (Spiegel der Exercise Database 2.0, erzeugt durch scripts/build-catalog-sql.mjs) und
--     Server-Schalter (Standard: alles aus).
--  3) Verbindliche serverseitige Planvalidierung VOR jeder Übernahme: plan_commit prüft Schema, Plausibilität, Größe und
--     jede Übungs-ID gegen den Serverkatalog (existiert, erlaubt) in derselben Transaktion; zusätzlich prüft ein Trigger
--     jede Zeile in training_plans. Ein ungeprüfter Plan kann über keinen Weg (Client-RPC, service_role, direkter Insert)
--     mehr gespeichert werden. CAS, Idempotenz und Safety-Nachprüfung von plan_commit unverändert.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1) C-161: hängengebliebene Reservierungen sicher bereinigen (nur service_role)
-- ---------------------------------------------------------------------------------------------------------------------
-- Überführt NUR Zeilen im Zustand reserved, deren letzte Änderung älter als p_older_than ist, nach released und zählt
-- ai_usage je Zeile genau einmal zurück (gleiche Semantik wie ai_quota_release_key). sent/committed/released bleiben
-- unberührt: Ein gesendeter Aufruf zählt immer. Mindestalter 1 Minute (Edge-Deadline 20 s); eine spät eintreffende
-- mark_sent-Anfrage einer bereinigten Reservierung erhält KEY_RELEASED und sendet nicht.
-- Nebenläufigkeit: gleiche Sperrreihenfolge wie ai_quota_reserve_key (ai_usage → ai_requests), aber ausschließlich mit
-- SKIP LOCKED – die Bereinigung wartet nie, kann daher an keinem Deadlock beteiligt sein und blockiert laufende
-- Reservierungen/Stornos/Markierungen nicht; gesperrte Zeilen werden beim nächsten Lauf erfasst. Nach dem Sperren wird
-- der Zustand erneut geprüft (die Zeile kann inzwischen gesendet/storniert worden sein).
-- Ergebnis: {ok:true, released, skippedLocked} | {ok:false, code:'INVALID'}. Idempotent (zweiter Lauf: released = 0).
create index if not exists ai_requests_reserved_age on public.ai_requests (updated_at) where state = 'reserved';

create or replace function public.ai_quota_cleanup_stale(p_older_than interval, p_max int default 1000) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cand record; r record; n int := 0; skipped int := 0; cutoff timestamptz;
begin
  if p_older_than is null or p_older_than < interval '1 minute' or p_max is null or p_max < 1 or p_max > 10000 then
    return jsonb_build_object('ok', false, 'code', 'INVALID');
  end if;
  cutoff := now() - p_older_than;
  for cand in
    select user_id, request_key, day from ai_requests where state = 'reserved' and updated_at < cutoff
     order by updated_at, user_id, request_key limit p_max
  loop
    perform 1 from ai_usage where user_id = cand.user_id and day = cand.day for update skip locked;
    if not found and exists (select 1 from ai_usage where user_id = cand.user_id and day = cand.day) then
      skipped := skipped + 1; continue;   -- Tageszeile gerade gesperrt (laufende Reservierung/Storno) → nächster Lauf
    end if;
    select state, updated_at into r from ai_requests where user_id = cand.user_id and request_key = cand.request_key for update skip locked;
    if not found then skipped := skipped + 1; continue; end if;
    if r.state <> 'reserved' or r.updated_at >= cutoff then continue; end if;   -- inzwischen gesendet/storniert/erneuert
    update ai_requests set state = 'released', outcome = 'STALE_RELEASED', updated_at = now()
     where user_id = cand.user_id and request_key = cand.request_key;
    update ai_usage set count = greatest(count - 1, 0) where user_id = cand.user_id and day = cand.day;
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'released', n, 'skippedLocked', skipped);
end $$;

revoke execute on function public.ai_quota_cleanup_stale(interval, int) from public, anon, authenticated;
grant execute on function public.ai_quota_cleanup_stale(interval, int) to service_role;

-- Optionaler Zeitplan (pg_cron). Standard AUS: nur wenn pg_cron installiert ist UND der Betreiber beim Einspielen
-- ausdrücklich „set azm.enable_quota_cleanup_cron = 'on'“ gesetzt hat. Lokal (ohne pg_cron) passiert nichts.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron')
     and coalesce(current_setting('azm.enable_quota_cleanup_cron', true), '') = 'on' then
    perform cron.schedule('azm-ai-quota-cleanup-stale', '*/15 * * * *', $job$select public.ai_quota_cleanup_stale(interval '30 minutes')$job$);
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2) Serverkatalog und Server-Schalter
-- ---------------------------------------------------------------------------------------------------------------------
-- Spiegel der Exercise Database 2.0 (js/exercise-db.js). „allowed“ = gleiche Definition wie im gemeinsamen Server-Gate
-- (js/server-gate-core.js, catalogEntryAllowed): geprüft/empfohlen, nicht veraltet, nicht simuliert. Befüllung nur über
-- azm_exercise_catalog_sync (erzeugte Datei supabase/catalog/azm-exercise-catalog.generated.sql, nach jeder Kataloganpassung
-- einspielen). Simulierte IDs (sim.*) stehen nie im Serverkatalog.
create table if not exists public.azm_exercise_catalog (
  exercise_id text primary key check (exercise_id ~ '^[a-z0-9_.]{1,80}$' and exercise_id !~ '^sim[.]'),
  family_id text, category text, primary_pattern text, status text,
  allowed boolean not null default false,
  catalog_version text not null check (char_length(catalog_version) between 1 and 80),
  updated_at timestamptz not null default now()
);
alter table public.azm_exercise_catalog enable row level security;
revoke all on public.azm_exercise_catalog from public, anon, authenticated;
grant select on public.azm_exercise_catalog to service_role;

-- Server-Schalter (nur Betreiber/service_role). Fehlende Zeile = aus.
--  plan_commit_allow_simulated_catalog: Testbetrieb – Pläne mit simulierten IDs „sim.<id>“ werden angenommen, wenn <id> im
--  Serverkatalog existiert und nicht veraltet ist. NIE produktiv einschalten (keine Freigabe echter Übungen).
create table if not exists public.azm_server_flags (
  flag text primary key check (flag in ('plan_commit_allow_simulated_catalog')),
  enabled boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.azm_server_flags enable row level security;
revoke all on public.azm_server_flags from public, anon, authenticated;
grant all on public.azm_server_flags to service_role;

-- Katalog abgleichen: Zeilen upserten, nicht mehr enthaltene löschen (eine Transaktion). {ok, version, rows, allowed} | {ok:false, code}
create or replace function public.azm_exercise_catalog_sync(p_version text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x jsonb; n int := 0;
begin
  if p_version is null or char_length(p_version) not between 1 and 80 or p_rows is null or jsonb_typeof(p_rows) <> 'array'
     or jsonb_array_length(p_rows) = 0 or jsonb_array_length(p_rows) > 5000 then
    return jsonb_build_object('ok', false, 'code', 'INVALID');
  end if;
  for x in select value from jsonb_array_elements(p_rows) loop
    if jsonb_typeof(x) <> 'object' or jsonb_typeof(x->'id') <> 'string' or (x->>'id') !~ '^[a-z0-9_.]{1,80}$' or (x->>'id') ~ '^sim[.]'
       or jsonb_typeof(x->'allowed') <> 'boolean' then
      return jsonb_build_object('ok', false, 'code', 'INVALID');
    end if;
  end loop;
  delete from azm_exercise_catalog where exercise_id not in (select value->>'id' from jsonb_array_elements(p_rows));
  insert into azm_exercise_catalog (exercise_id, family_id, category, primary_pattern, status, allowed, catalog_version, updated_at)
    select value->>'id', value->>'family', value->>'category', value->>'pattern', value->>'status', (value->>'allowed')::boolean, p_version, now()
      from jsonb_array_elements(p_rows)
  on conflict (exercise_id) do update set family_id = excluded.family_id, category = excluded.category, primary_pattern = excluded.primary_pattern,
    status = excluded.status, allowed = excluded.allowed, catalog_version = excluded.catalog_version, updated_at = now();
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'version', p_version, 'rows', n, 'allowed', (select count(*) from azm_exercise_catalog where allowed));
end $$;
revoke execute on function public.azm_exercise_catalog_sync(text, jsonb) from public, anon, authenticated;
grant execute on function public.azm_exercise_catalog_sync(text, jsonb) to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3) Verbindliche Planvalidierung
-- ---------------------------------------------------------------------------------------------------------------------
-- Technische Plausibilitätsgrenzen (T, keine fachlichen Grenzwerte; großzügig über den Werten der Engine):
--   1–7 Einheiten, je 0–20 Übungen (mindestens eine Übung im Plan), Sätze 1–10 (ganzzahlig), Wiederholungen 1–100 (min ≤ max),
--   RIR 0–10, Pause 0–900 s, Zeit je Wiederholung 1–600 s, Last 0–2000 (kg|lb), höchstens 20 Alternativen je Übung,
--   Cardio-Hauptteil 0–240 min. Jede Übungs-ID (auch Alternativen) muss im Serverkatalog stehen und erlaubt sein.
-- Ergebnis {ok:true, exercises} | {ok:false, code, path}; path enthält nur Feldnamen/Indizes (keine Planinhalte).
-- Codes: PLAN_SCHEMA_INVALID | PLAN_VALUE_IMPLAUSIBLE | PLAN_EXERCISE_UNKNOWN | PLAN_EXERCISE_NOT_ALLOWED | PLAN_CATALOG_UNAVAILABLE | PLAN_TOO_LARGE
create or replace function public.azm_plan_validate(p_kind text, p_plan jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  sim_ok boolean := coalesce((select enabled from azm_server_flags where flag = 'plan_commit_allow_simulated_catalog'), false);
  s jsonb; e jsonb; v jsonb; a jsonb; si int; ei int; ai int; total int := 0; p text; id text; c record; n numeric; m numeric;
  ids text[] := '{}'; paths text[] := '{}'; k int;
begin
  if p_plan is null or jsonb_typeof(p_plan) <> 'object' then return jsonb_build_object('ok', false, 'code', 'PLAN_SCHEMA_INVALID', 'path', 'plan'); end if;
  if octet_length(p_plan::text) > 262144 then return jsonb_build_object('ok', false, 'code', 'PLAN_TOO_LARGE', 'path', 'plan'); end if;
  if jsonb_typeof(p_plan->'sessions') is distinct from 'array' or jsonb_array_length(p_plan->'sessions') not between 1 and 7 then
    return jsonb_build_object('ok', false, 'code', 'PLAN_SCHEMA_INVALID', 'path', 'sessions');
  end if;
  si := -1;
  for s in select value from jsonb_array_elements(p_plan->'sessions') loop
    si := si + 1;
    p := format('sessions[%s]', si);
    if jsonb_typeof(s) <> 'object' or jsonb_typeof(s->'exercises') is distinct from 'array' or jsonb_array_length(s->'exercises') > 20 then
      return jsonb_build_object('ok', false, 'code', 'PLAN_SCHEMA_INVALID', 'path', p || '.exercises');
    end if;
    ei := -1;
    for e in select value from jsonb_array_elements(s->'exercises') loop
      ei := ei + 1; total := total + 1;
      p := format('sessions[%s].exercises[%s]', si, ei);
      if jsonb_typeof(e) <> 'object' or jsonb_typeof(e->'exerciseId') is distinct from 'string' or (e->>'exerciseId') !~ '^[a-z0-9_.]{1,80}$' then
        return jsonb_build_object('ok', false, 'code', 'PLAN_SCHEMA_INVALID', 'path', p || '.exerciseId');
      end if;
      ids := ids || (e->>'exerciseId'); paths := paths || (p || '.exerciseId');
      -- Sätze: Pflicht, ganzzahlig 1–10
      v := e->'sets';
      if jsonb_typeof(v) is distinct from 'number' or (v::text)::numeric <> trunc((v::text)::numeric) or (v::text)::numeric not between 1 and 10 then
        return jsonb_build_object('ok', false, 'code', 'PLAN_VALUE_IMPLAUSIBLE', 'path', p || '.sets');
      end if;
      -- Wiederholungsbereich: fehlt/null oder [min, max] ganzzahlig 1–100, min ≤ max
      v := e->'repRange';
      if v is not null and jsonb_typeof(v) <> 'null' then
        if jsonb_typeof(v) <> 'array' or jsonb_array_length(v) <> 2 or jsonb_typeof(v->0) <> 'number' or jsonb_typeof(v->1) <> 'number' then
          return jsonb_build_object('ok', false, 'code', 'PLAN_VALUE_IMPLAUSIBLE', 'path', p || '.repRange');
        end if;
        n := ((v->0)::text)::numeric; m := ((v->1)::text)::numeric;
        if n <> trunc(n) or m <> trunc(m) or n < 1 or m > 100 or n > m then
          return jsonb_build_object('ok', false, 'code', 'PLAN_VALUE_IMPLAUSIBLE', 'path', p || '.repRange');
        end if;
      end if;
      -- RIR-Bereich und Ziel-RIR: fehlt/null oder 0–10
      v := e->'rirRange';
      if v is not null and jsonb_typeof(v) <> 'null' then
        if jsonb_typeof(v) <> 'array' or jsonb_array_length(v) <> 2 or jsonb_typeof(v->0) <> 'number' or jsonb_typeof(v->1) <> 'number'
           or ((v->0)::text)::numeric < 0 or ((v->1)::text)::numeric > 10 or ((v->0)::text)::numeric > ((v->1)::text)::numeric then
          return jsonb_build_object('ok', false, 'code', 'PLAN_VALUE_IMPLAUSIBLE', 'path', p || '.rirRange');
        end if;
      end if;
      foreach k in array array[1, 2, 3] loop
        v := e->(case k when 1 then 'targetRir' when 2 then 'restSec' else 'repTimeSec' end);
        if v is not null and jsonb_typeof(v) <> 'null' then
          if jsonb_typeof(v) <> 'number'
             or (k = 1 and (v::text)::numeric not between 0 and 10)
             or (k = 2 and (v::text)::numeric not between 0 and 900)
             or (k = 3 and (v::text)::numeric not between 1 and 600) then
            return jsonb_build_object('ok', false, 'code', 'PLAN_VALUE_IMPLAUSIBLE', 'path', p || '.' || (case k when 1 then 'targetRir' when 2 then 'restSec' else 'repTimeSec' end));
          end if;
        end if;
      end loop;
      -- Last: fehlt/null oder Objekt mit bekanntem Modus, Wert null oder 0–2000, Einheit kg|lb (leer/null erlaubt)
      v := e->'load';
      if v is not null and jsonb_typeof(v) <> 'null' then
        if jsonb_typeof(v) <> 'object'
           or (v ? 'mode' and jsonb_typeof(v->'mode') <> 'null' and (jsonb_typeof(v->'mode') <> 'string' or (v->>'mode') not in
               ('calibrate', 'absolute', 'machine', 'bodyweight', 'bodyweight_plus_external', 'assisted', 'band', 'not_applicable')))
           or (v ? 'unit' and jsonb_typeof(v->'unit') <> 'null' and (jsonb_typeof(v->'unit') <> 'string' or (v->>'unit') not in ('kg', 'lb', ''))) then
          return jsonb_build_object('ok', false, 'code', 'PLAN_VALUE_IMPLAUSIBLE', 'path', p || '.load');
        end if;
        if v ? 'value' and jsonb_typeof(v->'value') <> 'null'
           and (jsonb_typeof(v->'value') <> 'number' or ((v->'value')::text)::numeric not between 0 and 2000) then
          return jsonb_build_object('ok', false, 'code', 'PLAN_VALUE_IMPLAUSIBLE', 'path', p || '.load.value');
        end if;
      end if;
      -- Alternativen: fehlt/null oder höchstens 20 gültige IDs (ebenfalls gegen den Katalog geprüft)
      v := e->'alternatives';
      if v is not null and jsonb_typeof(v) <> 'null' then
        if jsonb_typeof(v) <> 'array' or jsonb_array_length(v) > 20 then
          return jsonb_build_object('ok', false, 'code', 'PLAN_SCHEMA_INVALID', 'path', p || '.alternatives');
        end if;
        ai := -1;
        for a in select value from jsonb_array_elements(v) loop
          ai := ai + 1;
          if jsonb_typeof(a) <> 'string' or (a #>> '{}') !~ '^[a-z0-9_.]{1,80}$' then
            return jsonb_build_object('ok', false, 'code', 'PLAN_SCHEMA_INVALID', 'path', format('%s.alternatives[%s]', p, ai));
          end if;
          ids := ids || (a #>> '{}'); paths := paths || format('%s.alternatives[%s]', p, ai);
        end loop;
      end if;
    end loop;
  end loop;
  if total = 0 then return jsonb_build_object('ok', false, 'code', 'PLAN_SCHEMA_INVALID', 'path', 'sessions'); end if;
  -- Cardio-Teil (Art „cardio“: Pflicht)
  v := p_plan->'cardio';
  if p_kind = 'cardio' and (v is null or jsonb_typeof(v) <> 'object') then return jsonb_build_object('ok', false, 'code', 'PLAN_SCHEMA_INVALID', 'path', 'cardio'); end if;
  if v is not null and jsonb_typeof(v) <> 'null' then
    if jsonb_typeof(v) <> 'object' then return jsonb_build_object('ok', false, 'code', 'PLAN_SCHEMA_INVALID', 'path', 'cardio'); end if;
    if v ? 'mainMinutes' and jsonb_typeof(v->'mainMinutes') <> 'null'
       and (jsonb_typeof(v->'mainMinutes') <> 'number' or ((v->'mainMinutes')::text)::numeric not between 0 and 240) then
      return jsonb_build_object('ok', false, 'code', 'PLAN_VALUE_IMPLAUSIBLE', 'path', 'cardio.mainMinutes');
    end if;
  end if;
  -- Katalog: jede ID existiert und ist erlaubt (fail closed ohne Katalog)
  if not exists (select 1 from azm_exercise_catalog) then return jsonb_build_object('ok', false, 'code', 'PLAN_CATALOG_UNAVAILABLE', 'path', 'catalog'); end if;
  for k in 1 .. coalesce(array_length(ids, 1), 0) loop
    id := ids[k];
    select allowed, status into c from azm_exercise_catalog where exercise_id = id;
    if found then
      if not c.allowed then return jsonb_build_object('ok', false, 'code', 'PLAN_EXERCISE_NOT_ALLOWED', 'path', paths[k]); end if;
    elsif sim_ok and id ~ '^sim[.]' then
      select allowed, status into c from azm_exercise_catalog where exercise_id = substr(id, 5);
      if not found then return jsonb_build_object('ok', false, 'code', 'PLAN_EXERCISE_UNKNOWN', 'path', paths[k]); end if;
      if c.status = 'deprecated' then return jsonb_build_object('ok', false, 'code', 'PLAN_EXERCISE_NOT_ALLOWED', 'path', paths[k]); end if;
    else
      return jsonb_build_object('ok', false, 'code', 'PLAN_EXERCISE_UNKNOWN', 'path', paths[k]);
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'exercises', total);
end $$;
revoke execute on function public.azm_plan_validate(text, jsonb) from public, anon, authenticated;
grant execute on function public.azm_plan_validate(text, jsonb) to service_role;

-- Herkunft der Validierung je Planversion (Audit; Altzeilen aus P7 bleiben null).
alter table public.training_plans add column if not exists plan_validator text check (plan_validator is null or char_length(plan_validator) <= 40);

-- plan_commit: unverändert bis auf die verbindliche Validierung (nach der idempotenten Wiederholung, vor CAS und Safety).
-- Zusätzliche Ergebnisse: {ok:false, code: PLAN_SCHEMA_INVALID|PLAN_VALUE_IMPLAUSIBLE|PLAN_EXERCISE_UNKNOWN|PLAN_EXERCISE_NOT_ALLOWED|PLAN_CATALOG_UNAVAILABLE, path}
-- Eine Wiederholung derselben decision_id mit identischem Plan liefert weiterhin das erste Ergebnis (der Plan war bei der
-- Übernahme geprüft).
create or replace function public.plan_commit(p_base_version int, p_decision_id uuid, p_kind text, p_plan jsonb, p_safety_revision bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); ex record; cur int; rev bigint; open_n bigint; vr jsonb;
begin
  if not public.is_active() then raise exception 'NOT_ACTIVE' using errcode = '42501'; end if;
  if p_base_version is null or p_base_version < 0 or p_decision_id is null or p_safety_revision is null or p_safety_revision < 0
     or p_kind is null or p_kind not in ('generate', 'swap', 'deload', 'reentry', 'frequency', 'cardio', 'progression')
     or p_plan is null or jsonb_typeof(p_plan) <> 'object' then
    return jsonb_build_object('ok', false, 'code', 'INVALID');
  end if;
  if octet_length(p_plan::text) > 262144 then return jsonb_build_object('ok', false, 'code', 'PLAN_TOO_LARGE'); end if;
  perform public.azm_lock_account(uid);
  select plan_version, kind, plan into ex from training_plans where user_id = uid and decision_id = p_decision_id;
  if found then
    if ex.kind <> p_kind or ex.plan <> p_plan then return jsonb_build_object('ok', false, 'code', 'DECISION_ID_CONFLICT', 'version', ex.plan_version); end if;
    return jsonb_build_object('ok', true, 'version', ex.plan_version, 'replay', true,
      'safetyRevision', (select safety_revision from training_plans where user_id = uid and plan_version = ex.plan_version));
  end if;
  -- N1: verbindliche Validierung (Schema, Plausibilität, Katalog) in derselben Transaktion.
  vr := public.azm_plan_validate(p_kind, p_plan);
  if (vr->>'ok') is distinct from 'true' then
    return jsonb_build_object('ok', false, 'code', coalesce(vr->>'code', 'PLAN_SCHEMA_INVALID'), 'path', vr->'path');
  end if;
  cur := coalesce((select current_version from training_plan_head where user_id = uid), 0);
  if p_base_version <> cur then return jsonb_build_object('ok', false, 'code', 'PLAN_VERSION_CONFLICT', 'current', cur); end if;
  insert into safety_state (user_id, revision) values (uid, 0) on conflict (user_id) do nothing;
  select revision into rev from safety_state where user_id = uid for share;
  select (select count(*) from safety_warnings where user_id = uid and state <> 'resolved')
       + coalesce((select count from safety_warning_overflow where user_id = uid), 0) into open_n;
  if open_n > 0 then return jsonb_build_object('ok', false, 'code', 'SAFETY_BLOCK', 'safetyRevision', rev); end if;
  if p_safety_revision <> rev then return jsonb_build_object('ok', false, 'code', 'SAFETY_CHANGED', 'safetyRevision', rev); end if;
  insert into training_plans (user_id, plan_version, decision_id, kind, plan, safety_revision, plan_validator)
    values (uid, cur + 1, p_decision_id, p_kind, p_plan, rev, 'azm_plan_validate-1');
  insert into training_plan_head (user_id, current_version, updated_at) values (uid, cur + 1, now())
    on conflict (user_id) do update set current_version = excluded.current_version, updated_at = now();
  return jsonb_build_object('ok', true, 'version', cur + 1, 'replay', false, 'safetyRevision', rev);
end $$;
-- Rechte von plan_commit bleiben (create or replace behält sie); zur Sicherheit erneut gesetzt.
revoke execute on function public.plan_commit(int, uuid, text, jsonb, bigint) from public, anon;
grant execute on function public.plan_commit(int, uuid, text, jsonb, bigint) to authenticated;

-- Direktes Schreiben in training_plans/training_plan_head bleibt für authenticated gesperrt (P7: nur select).
revoke insert, update, delete on public.training_plans, public.training_plan_head from authenticated;

-- Bindend für JEDEN Schreibweg (auch service_role oder künftige Funktionen): Trigger prüft jede neue/geänderte Planversion mit
-- derselben Validierung. Ungültig → Fehler 23514 (check_violation) mit dem Code als Meldung; nichts wird geschrieben.
create or replace function public.azm_training_plans_validate_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare vr jsonb;
begin
  vr := public.azm_plan_validate(new.kind, new.plan);
  if (vr->>'ok') is distinct from 'true' then
    raise exception '%', coalesce(vr->>'code', 'PLAN_SCHEMA_INVALID') using errcode = '23514', detail = coalesce(vr->>'path', '');
  end if;
  return new;
end $$;
revoke execute on function public.azm_training_plans_validate_trg() from public, anon, authenticated;
drop trigger if exists azm_training_plans_validate on public.training_plans;
create trigger azm_training_plans_validate before insert or update of plan, kind on public.training_plans
  for each row execute function public.azm_training_plans_validate_trg();

notify pgrst, 'reload schema';


-- ===== supabase/catalog/azm-exercise-catalog.generated.sql =====
-- GENERIERT – NICHT VON HAND ÄNDERN. Quelle: js/exercise-db.js über catalogRows() (js/server-gate-core.js).
-- Neu erzeugen: node scripts/build-catalog-sql.mjs   ·   Drift-Prüfung: node scripts/build-catalog-sql.mjs --check
-- sha256(js/exercise-db.js) = 14730e2a95c22c1fe9affbb0ef729106c8699fccfd58c53666c0ba222ec93201
-- 140 Einträge, davon erlaubt: 134. Voraussetzung: supabase/migrations/20261215_n1_server.sql.
select public.azm_exercise_catalog_sync('exdb-2.0.0', $azm$[{"id":"ab_wheel_rollout","family":"ab_wheel_rollout","category":"resistance","pattern":"anti_extension","status":"verified","allowed":true},{"id":"arnold_press","family":"shoulder_press","category":"resistance","pattern":"vertical_push","status":"verified","allowed":true},{"id":"back_extension","family":"back_extension","category":"resistance","pattern":"spinal_extension","status":"verified","allowed":true},{"id":"back_squat_barbell","family":"squat","category":"resistance","pattern":"knee_dominant","status":"verified","allowed":true},{"id":"band_biceps_curl","family":"biceps_curl","category":"resistance","pattern":"elbow_flexion","status":"verified","allowed":true},{"id":"band_pull_apart","family":"band_pull_apart","category":"resistance","pattern":"shoulder_horizontal_abduction","status":"verified","allowed":true},{"id":"band_row","family":"horizontal_row","category":"resistance","pattern":"horizontal_pull","status":"verified","allowed":true},{"id":"band_triceps_pushdown","family":"triceps_pushdown","category":"resistance","pattern":"elbow_extension","status":"verified","allowed":true},{"id":"barbell_curl","family":"biceps_curl","category":"resistance","pattern":"elbow_flexion","status":"verified","allowed":true},{"id":"barbell_row_bent_over","family":"horizontal_row","category":"resistance","pattern":"horizontal_pull","status":"verified","allowed":true},{"id":"battle_ropes","family":"battle_ropes","category":"cardio","pattern":"locomotion_cardio","status":"verified","allowed":false},{"id":"bench_dips","family":"dips","category":"resistance","pattern":"elbow_extension","status":"verified","allowed":true},{"id":"bench_press_barbell","family":"bench_press","category":"resistance","pattern":"horizontal_push","status":"verified","allowed":true},{"id":"bench_press_dumbbell","family":"bench_press","category":"resistance","pattern":"horizontal_push","status":"verified","allowed":true},{"id":"bicycle_crunch","family":"crunch","category":"resistance","pattern":"trunk_rotation","status":"verified","allowed":true},{"id":"bird_dog","family":"bird_dog","category":"resistance","pattern":"anti_rotation","status":"verified","allowed":true},{"id":"box_jump","family":"box_jump","category":"resistance","pattern":"jump","status":"verified","allowed":false},{"id":"bulgarian_split_squat_dumbbell","family":"lunge","category":"resistance","pattern":"knee_dominant","status":"verified","allowed":true},{"id":"cable_curl","family":"biceps_curl","category":"resistance","pattern":"elbow_flexion","status":"verified","allowed":true},{"id":"cable_fly_low_to_high","family":"chest_fly","category":"resistance","pattern":"shoulder_horizontal_adduction","status":"verified","allowed":true},{"id":"cable_glute_kickback","family":"glute_kickback","category":"resistance","pattern":"hip_extension","status":"verified","allowed":true},{"id":"cable_pullover","family":"pullover","category":"resistance","pattern":"shoulder_extension","status":"verified","allowed":true},{"id":"cable_row_seated","family":"horizontal_row","category":"resistance","pattern":"horizontal_pull","status":"verified","allowed":true},{"id":"calf_raise_bodyweight_standing","family":"calf_raise","category":"resistance","pattern":"ankle_plantarflexion","status":"verified","allowed":true},{"id":"calf_raise_dumbbell_standing","family":"calf_raise","category":"resistance","pattern":"ankle_plantarflexion","status":"verified","allowed":true},{"id":"calf_raise_machine","family":"calf_raise","category":"resistance","pattern":"ankle_plantarflexion","status":"verified","allowed":true},{"id":"chest_press_machine_flat","family":"chest_press","category":"resistance","pattern":"horizontal_push","status":"verified","allowed":true},{"id":"chest_press_machine_incline","family":"chest_press","category":"resistance","pattern":"horizontal_push","status":"verified","allowed":true},{"id":"chinup","family":"pullup","category":"resistance","pattern":"vertical_pull","status":"verified","allowed":true},{"id":"close_grip_bench_press","family":"bench_press","category":"resistance","pattern":"horizontal_push","status":"verified","allowed":true},{"id":"concentration_curl","family":"biceps_curl","category":"resistance","pattern":"elbow_flexion","status":"verified","allowed":true},{"id":"crunch","family":"crunch","category":"resistance","pattern":"trunk_flexion","status":"verified","allowed":true},{"id":"dead_bug","family":"dead_bug","category":"resistance","pattern":"anti_extension","status":"verified","allowed":true},{"id":"deadlift_barbell","family":"deadlift","category":"resistance","pattern":"hip_hinge","status":"verified","allowed":true},{"id":"dips_parallel_bars","family":"dips","category":"resistance","pattern":"vertical_push","status":"verified","allowed":true},{"id":"dumbbell_curl","family":"biceps_curl","category":"resistance","pattern":"elbow_flexion","status":"verified","allowed":true},{"id":"elliptical","family":"elliptical","category":"cardio","pattern":"locomotion_cardio","status":"verified","allowed":true},{"id":"external_rotation_band","family":"external_rotation","category":"resistance","pattern":"shoulder_rotation_external","status":"verified","allowed":true},{"id":"external_rotation_cable","family":"external_rotation","category":"resistance","pattern":"shoulder_rotation_external","status":"verified","allowed":true},{"id":"ez_bar_curl","family":"biceps_curl","category":"resistance","pattern":"elbow_flexion","status":"verified","allowed":true},{"id":"face_pull","family":"face_pull","category":"resistance","pattern":"shoulder_horizontal_abduction","status":"verified","allowed":true},{"id":"farmers_walk","family":"carry","category":"resistance","pattern":"carry","status":"verified","allowed":true},{"id":"fly_dumbbell","family":"chest_fly","category":"resistance","pattern":"shoulder_horizontal_adduction","status":"verified","allowed":true},{"id":"front_raise_dumbbell","family":"front_raise","category":"resistance","pattern":"shoulder_flexion","status":"verified","allowed":true},{"id":"front_squat_barbell","family":"squat","category":"resistance","pattern":"knee_dominant","status":"verified","allowed":true},{"id":"glute_bridge_bodyweight","family":"hip_thrust","category":"resistance","pattern":"hip_extension","status":"verified","allowed":true},{"id":"goblet_squat","family":"squat","category":"resistance","pattern":"knee_dominant","status":"verified","allowed":true},{"id":"good_morning","family":"good_morning","category":"resistance","pattern":"hip_hinge","status":"verified","allowed":true},{"id":"hack_squat_machine","family":"squat","category":"resistance","pattern":"knee_dominant","status":"verified","allowed":true},{"id":"hammer_curl_dumbbell","family":"hammer_curl","category":"resistance","pattern":"elbow_flexion","status":"verified","allowed":true},{"id":"hip_abduction_band","family":"hip_abduction","category":"resistance","pattern":"hip_abduction","status":"verified","allowed":true},{"id":"hip_abduction_machine","family":"hip_abduction","category":"resistance","pattern":"hip_abduction","status":"verified","allowed":true},{"id":"hip_adduction_machine","family":"hip_adduction","category":"resistance","pattern":"hip_adduction","status":"verified","allowed":true},{"id":"hip_thrust_barbell","family":"hip_thrust","category":"resistance","pattern":"hip_extension","status":"verified","allowed":true},{"id":"incline_bench_press_barbell","family":"incline_press","category":"resistance","pattern":"horizontal_push","status":"verified","allowed":true},{"id":"incline_dumbbell_curl","family":"biceps_curl","category":"resistance","pattern":"elbow_flexion","status":"verified","allowed":true},{"id":"incline_fly_dumbbell","family":"chest_fly","category":"resistance","pattern":"shoulder_horizontal_adduction","status":"verified","allowed":true},{"id":"incline_press_dumbbell","family":"incline_press","category":"resistance","pattern":"horizontal_push","status":"verified","allowed":true},{"id":"jump_rope","family":"jump_rope","category":"cardio","pattern":"locomotion_cardio","status":"verified","allowed":false},{"id":"kettlebell_swing","family":"kettlebell_swing","category":"resistance","pattern":"hip_hinge","status":"verified","allowed":false},{"id":"lat_pulldown_wide_grip","family":"lat_pulldown","category":"resistance","pattern":"vertical_pull","status":"verified","allowed":true},{"id":"lateral_raise_dumbbell","family":"lateral_raise","category":"resistance","pattern":"shoulder_abduction","status":"verified","allowed":true},{"id":"lateral_raise_machine","family":"lateral_raise","category":"resistance","pattern":"shoulder_abduction","status":"verified","allowed":true},{"id":"leg_curl_band","family":"leg_curl","category":"resistance","pattern":"knee_flexion","status":"verified","allowed":true},{"id":"leg_curl_lying","family":"leg_curl","category":"resistance","pattern":"knee_flexion","status":"verified","allowed":true},{"id":"leg_curl_seated","family":"leg_curl","category":"resistance","pattern":"knee_flexion","status":"verified","allowed":true},{"id":"leg_extension","family":"leg_extension","category":"resistance","pattern":"knee_extension","status":"verified","allowed":true},{"id":"leg_press","family":"leg_press","category":"resistance","pattern":"knee_dominant","status":"verified","allowed":true},{"id":"leg_raise","family":"leg_raise","category":"resistance","pattern":"trunk_flexion","status":"verified","allowed":true},{"id":"lunge_barbell","family":"lunge","category":"resistance","pattern":"knee_dominant","status":"verified","allowed":true},{"id":"lunge_dumbbell","family":"lunge","category":"resistance","pattern":"knee_dominant","status":"verified","allowed":true},{"id":"machine_row_wide_grip","family":"horizontal_row","category":"resistance","pattern":"horizontal_pull","status":"verified","allowed":true},{"id":"mobility_arm_circles","family":"mobility_shoulder","category":"mobility","pattern":"mobility","status":"verified","allowed":true},{"id":"mobility_cat_cow","family":"mobility_spine","category":"mobility","pattern":"mobility","status":"verified","allowed":true},{"id":"mobility_hip_circles","family":"mobility_hip","category":"mobility","pattern":"mobility","status":"verified","allowed":true},{"id":"mountain_climber","family":"mountain_climber","category":"resistance","pattern":"anti_extension","status":"verified","allowed":false},{"id":"one_arm_dumbbell_row","family":"horizontal_row","category":"resistance","pattern":"horizontal_pull","status":"verified","allowed":true},{"id":"overhead_press_barbell","family":"shoulder_press","category":"resistance","pattern":"vertical_push","status":"verified","allowed":true},{"id":"overhead_triceps_extension_cable","family":"overhead_triceps_extension","category":"resistance","pattern":"elbow_extension","status":"verified","allowed":true},{"id":"overhead_triceps_extension_dumbbell","family":"overhead_triceps_extension","category":"resistance","pattern":"elbow_extension","status":"verified","allowed":true},{"id":"overhead_triceps_extension_dumbbell_one_arm","family":"overhead_triceps_extension","category":"resistance","pattern":"elbow_extension","status":"verified","allowed":true},{"id":"overhead_triceps_extension_dumbbell_one_arm_seated","family":"overhead_triceps_extension","category":"resistance","pattern":"elbow_extension","status":"verified","allowed":true},{"id":"overhead_triceps_extension_ez_bar","family":"overhead_triceps_extension","category":"resistance","pattern":"elbow_extension","status":"verified","allowed":true},{"id":"pallof_press","family":"pallof_press","category":"resistance","pattern":"anti_rotation","status":"verified","allowed":true},{"id":"pec_deck_fly","family":"chest_fly","category":"resistance","pattern":"shoulder_horizontal_adduction","status":"verified","allowed":true},{"id":"pike_pushup","family":"shoulder_press","category":"resistance","pattern":"vertical_push","status":"verified","allowed":true},{"id":"plank","family":"plank","category":"resistance","pattern":"anti_extension","status":"verified","allowed":true},{"id":"preacher_curl","family":"biceps_curl","category":"resistance","pattern":"elbow_flexion","status":"verified","allowed":true},{"id":"pullup","family":"pullup","category":"resistance","pattern":"vertical_pull","status":"verified","allowed":true},{"id":"pullup_assisted_band","family":"pullup","category":"resistance","pattern":"vertical_pull","status":"verified","allowed":true},{"id":"pullup_assisted_machine","family":"pullup","category":"resistance","pattern":"vertical_pull","status":"verified","allowed":true},{"id":"pushup","family":"pushup","category":"resistance","pattern":"horizontal_push","status":"verified","allowed":true},{"id":"pushup_decline","family":"pushup","category":"resistance","pattern":"horizontal_push","status":"verified","allowed":true},{"id":"pushup_incline","family":"pushup","category":"resistance","pattern":"horizontal_push","status":"verified","allowed":true},{"id":"pushup_knee","family":"pushup","category":"resistance","pattern":"horizontal_push","status":"verified","allowed":true},{"id":"reverse_fly_dumbbell","family":"reverse_fly","category":"resistance","pattern":"shoulder_horizontal_abduction","status":"verified","allowed":true},{"id":"reverse_fly_machine","family":"reverse_fly","category":"resistance","pattern":"shoulder_horizontal_abduction","status":"verified","allowed":true},{"id":"reverse_lunge_bodyweight","family":"lunge","category":"resistance","pattern":"knee_dominant","status":"verified","allowed":true},{"id":"romanian_deadlift_barbell","family":"deadlift","category":"resistance","pattern":"hip_hinge","status":"verified","allowed":true},{"id":"romanian_deadlift_dumbbell","family":"deadlift","category":"resistance","pattern":"hip_hinge","status":"verified","allowed":true},{"id":"rowing_ergometer","family":"rowing_ergometer","category":"cardio","pattern":"locomotion_cardio","status":"verified","allowed":true},{"id":"run_outdoor","family":"run","category":"cardio","pattern":"locomotion_cardio","status":"verified","allowed":true},{"id":"russian_twist","family":"russian_twist","category":"resistance","pattern":"trunk_rotation","status":"verified","allowed":true},{"id":"shoulder_press_dumbbell_seated","family":"shoulder_press","category":"resistance","pattern":"vertical_push","status":"verified","allowed":true},{"id":"shoulder_press_machine","family":"shoulder_press","category":"resistance","pattern":"vertical_push","status":"verified","allowed":true},{"id":"shrug_barbell","family":"shrug","category":"resistance","pattern":"scapular_elevation","status":"verified","allowed":true},{"id":"shrug_smith_machine","family":"shrug","category":"resistance","pattern":"scapular_elevation","status":"verified","allowed":true},{"id":"side_plank","family":"side_plank","category":"resistance","pattern":"anti_lateral_flexion","status":"verified","allowed":true},{"id":"side_plank_knee","family":"side_plank","category":"resistance","pattern":"anti_lateral_flexion","status":"verified","allowed":true},{"id":"single_leg_glute_bridge","family":"hip_thrust","category":"resistance","pattern":"hip_extension","status":"verified","allowed":true},{"id":"skull_crusher_ez_bar","family":"lying_triceps_extension","category":"resistance","pattern":"elbow_extension","status":"verified","allowed":true},{"id":"smith_machine_squat","family":"squat","category":"resistance","pattern":"knee_dominant","status":"verified","allowed":true},{"id":"split_squat_bodyweight","family":"lunge","category":"resistance","pattern":"knee_dominant","status":"verified","allowed":true},{"id":"squat_bodyweight","family":"squat","category":"resistance","pattern":"knee_dominant","status":"verified","allowed":true},{"id":"stair_climber","family":"stair_climber","category":"cardio","pattern":"locomotion_cardio","status":"verified","allowed":false},{"id":"stationary_bike","family":"stationary_bike","category":"cardio","pattern":"locomotion_cardio","status":"verified","allowed":true},{"id":"stationary_bike_recumbent","family":"stationary_bike","category":"cardio","pattern":"locomotion_cardio","status":"verified","allowed":true},{"id":"stationary_bike_upright","family":"stationary_bike","category":"cardio","pattern":"locomotion_cardio","status":"verified","allowed":true},{"id":"step_up_dumbbell","family":"step_up","category":"resistance","pattern":"knee_dominant","status":"verified","allowed":true},{"id":"sumo_deadlift","family":"deadlift","category":"resistance","pattern":"hip_hinge","status":"verified","allowed":true},{"id":"sumo_squat_dumbbell","family":"squat","category":"resistance","pattern":"knee_dominant","status":"verified","allowed":true},{"id":"superman","family":"superman","category":"resistance","pattern":"spinal_extension","status":"verified","allowed":true},{"id":"swim_pool","family":"swim","category":"cardio","pattern":"locomotion_cardio","status":"verified","allowed":true},{"id":"tbar_row","family":"horizontal_row","category":"resistance","pattern":"horizontal_pull","status":"verified","allowed":true},{"id":"tibialis_raise","family":"tibialis_raise","category":"resistance","pattern":"ankle_dorsiflexion","status":"verified","allowed":true},{"id":"treadmill","family":"treadmill","category":"cardio","pattern":"locomotion_cardio","status":"verified","allowed":true},{"id":"treadmill_run","family":"treadmill","category":"cardio","pattern":"locomotion_cardio","status":"verified","allowed":true},{"id":"treadmill_walk","family":"treadmill","category":"cardio","pattern":"locomotion_cardio","status":"verified","allowed":true},{"id":"triceps_kickback_dumbbell","family":"triceps_kickback","category":"resistance","pattern":"elbow_extension","status":"verified","allowed":true},{"id":"triceps_pushdown","family":"triceps_pushdown","category":"resistance","pattern":"elbow_extension","status":"verified","allowed":true},{"id":"triceps_pushdown_ez_reverse_grip","family":"triceps_pushdown","category":"resistance","pattern":"elbow_extension","status":"verified","allowed":true},{"id":"triceps_pushdown_rope","family":"triceps_pushdown","category":"resistance","pattern":"elbow_extension","status":"verified","allowed":true},{"id":"two_dumbbell_row_bent_over","family":"horizontal_row","category":"resistance","pattern":"horizontal_pull","status":"verified","allowed":true},{"id":"upright_row_barbell","family":"upright_row","category":"resistance","pattern":"shoulder_abduction","status":"verified","allowed":true},{"id":"walk_outdoor","family":"walk","category":"cardio","pattern":"locomotion_cardio","status":"verified","allowed":true},{"id":"warmup_bike_light","family":"warmup_general","category":"warmup","pattern":"general_preparation","status":"verified","allowed":true},{"id":"warmup_elliptical_light","family":"warmup_general","category":"warmup","pattern":"general_preparation","status":"verified","allowed":true},{"id":"warmup_rower_light","family":"warmup_general","category":"warmup","pattern":"general_preparation","status":"verified","allowed":true},{"id":"warmup_walk_light","family":"warmup_general","category":"warmup","pattern":"general_preparation","status":"verified","allowed":true},{"id":"wrist_curl_dumbbell","family":"wrist_curl","category":"resistance","pattern":"wrist_flexion","status":"verified","allowed":true}]$azm$::jsonb);


-- ===== supabase/migrations/20261216_n2_privacy.sql =====
-- AZM 2.0 N2 – Datenschutz: vollständige Löschung und vollständiger Export, Rollout-Selbstprüfung (ENTWURF, nicht produktiv
-- ausgeführt). Rein additiv zu 20261215_n1_server.sql. Idempotent ausführbar (mehrfach einspielbar).
-- Voraussetzung: setup.sql, buddies.sql, photos.sql, reminders.sql, update-security-backup.sql, 20261213, 20261214, 20261215.
-- Runbook: audit/AZM_N2_ROLLOUT_RUNBOOK.md.
--
--  1) delete_my_data: Umfang 'training' unverändert (Nutzerdokument inkl. Ernährungs-/Coachdaten im Gesamtzustand, Sicherungen,
--     Pläne). Umfang 'all' zusätzlich (C-108): Buddy-Verbindungen (beide Richtungen, wie remove_buddy), eigene Freigabe,
--     Buddy-Code, gesendete und empfangene Buddy-Nachrichten, Push-Abos, Erinnerungsprotokoll, KI-Zähler vergangener Tage,
--     Fortschrittsfotos im Storage-Bucket „progress-photos“ (Ordner = eigene Nutzer-ID).
--     Missbrauchsschutz bleibt: KI-Zähler des laufenden Tages und Buddy-Fehlversuche der letzten Stunde werden nicht gelöscht
--     (beide verfallen von selbst: neuer Tag bzw. weekly_backup räumt Fehlversuche nach einem Tag ab).
--     Fotos: Löschung der Storage-Metadaten per SQL in einem eigenen Unterblock. Verweigert die Plattform das direkte Löschen
--     (Supabase kann direkte DELETEs auf storage.objects sperren; außerdem entfernt ein SQL-DELETE die Datei im Objektspeicher
--     nicht zwingend), bleibt der Rest der Löschung gültig und das Ergebnis nennt die offenen Pfade (photos.pending) –
--     verbindlicher Weg ist dann die Storage-API (Client remove() bzw. Edge Function), siehe Runbook. Nie stilles Scheitern.
--  2) export_my_data (Format azm-export-2): alle eigenen Daten maschinenlesbar, abwärtskompatibel (alle Schlüssel aus
--     azm-export-1 bleiben). Neu: Profil, Sicherungen MIT Inhalt, KI-Zähler, Buddy-Daten, Push-Abos (ohne Schlüsselmaterial),
--     Erinnerungsprotokoll, Foto-Metadaten (Dateien selbst über die Storage-API), Einladungen, Liste der Ausnahmen.
--     aiRequests (nur Metadaten, nie Inhalte) bleibt enthalten – offene Datenschutzentscheidung C-166.
--  3) azm_rollout_check(): Selbstprüfung für den Betreiber nach jedem Rollout-Schritt (nur service_role).

-- ---------------------------------------------------------------------------------------------------------------------
-- 0) Tabellenrechte härten (Verteidigung in der Tiefe)
-- ---------------------------------------------------------------------------------------------------------------------
-- Supabase vergibt per Standardrecht ALL auf neue Tabellen im Schema public an anon und authenticated; geschützt wurde bisher
-- nur über RLS (keine Schreib-Policy). Hier werden die Tabellenrechte zusätzlich auf das Nötige reduziert:
--  * anon: keinerlei Tabellenrechte im Schema public (die App braucht ohne Anmeldung keinen Tabellenzugriff).
--  * authenticated: nie TRUNCATE/REFERENCES/TRIGGER (TRUNCATE unterliegt nicht RLS); Schreibrechte nur dort, wo eine
--    Schreib-Policy existiert (buddy_shares insert/update, buddy_messages insert + update(read_at), push_subscriptions alles).
-- Lesen bleibt unverändert (RLS-Policies „own …“). service_role unverändert.
do $$
declare t text;
  client_write text[] := array['buddy_shares', 'buddy_messages', 'push_subscriptions'];
begin
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') loop
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke truncate, references, trigger on public.%I from authenticated', t);
    if not (t = any (client_write)) then
      execute format('revoke insert, update, delete on public.%I from authenticated', t);
    end if;
  end loop;
end $$;
revoke delete on public.buddy_shares, public.buddy_messages from authenticated;

-- Hilfsfunktion: Löschen in optionalen Tabellen (fehlt eine Tabelle, weil ein Altskript nicht eingespielt wurde → 0, kein Fehler).
create or replace function public.azm_delete_optional(p_table text, p_where text, p_uid uuid) returns int
language plpgsql security definer set search_path = public as $$
declare n int := 0;
begin
  if to_regclass(p_table) is null then return 0; end if;
  execute format('delete from %s where %s', p_table, p_where) using p_uid;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.azm_delete_optional(text, text, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1) Löschung
-- ---------------------------------------------------------------------------------------------------------------------
-- Ergebnis: {ok:true, epoch, scope, deleted:{…}, photos:{found, deleted, pending:[pfade], storageApiRequired}} | {ok:false, code:'INVALID'}
-- Abwärtskompatibel: ok und epoch wie bisher (js/cloud.js liest nur diese beiden Felder).
create or replace function public.delete_my_data(p_scope text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid(); e int; d jsonb := '{}'::jsonb; n int;
  ph_found int := 0; ph_deleted int := 0; ph_pending jsonb := '[]'::jsonb; ph_err text := null;
begin
  if not public.is_active() then raise exception 'NOT_ACTIVE' using errcode = '42501'; end if;
  if p_scope is null or p_scope not in ('training', 'all') then return jsonb_build_object('ok', false, 'code', 'INVALID'); end if;
  perform public.azm_lock_account(uid);
  perform 1 from user_data where user_id = uid for update;
  e := greatest(coalesce((select epoch from user_data where user_id = uid), 0), coalesce((select max(epoch) from deletion_log where user_id = uid), 0)) + 1;
  -- Umfang 'training' (unverändert seit P7): Gesamtzustand (enthält auch Ernährungsengine- und Coachdaten), Sicherungen, Pläne.
  delete from user_data where user_id = uid;
  delete from user_data_backups where user_id = uid; get diagnostics n = row_count; d := d || jsonb_build_object('backups', n);
  delete from training_plan_head where user_id = uid;
  delete from training_plans where user_id = uid; get diagnostics n = row_count; d := d || jsonb_build_object('plans', n);
  if p_scope = 'all' then
    delete from safety_warnings where user_id = uid; get diagnostics n = row_count; d := d || jsonb_build_object('safetyWarnings', n);
    delete from safety_warning_overflow where user_id = uid;
    delete from safety_state where user_id = uid;
    delete from ai_requests where user_id = uid; get diagnostics n = row_count; d := d || jsonb_build_object('aiRequests', n);
    -- KI-Zähler: laufender Tag bleibt (Tageslimit, Missbrauchsschutz), vergangene Tage werden gelöscht.
    delete from ai_usage where user_id = uid and day < current_date; get diagnostics n = row_count; d := d || jsonb_build_object('aiUsageDays', n);
    -- Buddy-Daten (C-108). Verbindungen in BEIDEN Richtungen (gleiches Modell wie remove_buddy: einseitig auflösbar).
    d := d || jsonb_build_object(
      'buddyLinks', public.azm_delete_optional('public.buddies', 'user_id = $1 or buddy_id = $1', uid),
      'buddyShare', public.azm_delete_optional('public.buddy_shares', 'user_id = $1', uid),
      'buddyCodes', public.azm_delete_optional('public.buddy_codes', 'owner = $1', uid),
      'buddyMessages', public.azm_delete_optional('public.buddy_messages', 'from_id = $1 or to_id = $1', uid),
      'buddyAttempts', public.azm_delete_optional('public.buddy_attempts', 'user_id = $1 and at < now() - interval ''1 hour''', uid),
      'pushSubscriptions', public.azm_delete_optional('public.push_subscriptions', 'user_id = $1', uid),
      'reminderLog', public.azm_delete_optional('public.reminder_log', 'user_id = $1', uid));
    -- Fortschrittsfotos (Storage). Eigener Unterblock: ein Fehler hier macht die übrige Löschung nicht rückgängig.
    if to_regclass('storage.objects') is not null then
      select count(*)::int into ph_found from storage.objects
        where bucket_id = 'progress-photos' and (storage.foldername(name))[1] = uid::text;
      if ph_found > 0 then
        begin
          delete from storage.objects where bucket_id = 'progress-photos' and (storage.foldername(name))[1] = uid::text;
          get diagnostics ph_deleted = row_count;
        exception when others then
          ph_deleted := 0; ph_err := sqlstate;
        end;
        select coalesce(jsonb_agg(name order by name), '[]'::jsonb) into ph_pending from storage.objects
          where bucket_id = 'progress-photos' and (storage.foldername(name))[1] = uid::text;
      end if;
    end if;
  end if;
  insert into deletion_log (user_id, scope, epoch) values (uid, p_scope, e);
  return jsonb_build_object('ok', true, 'epoch', e, 'scope', p_scope, 'deleted', d,
    'photos', jsonb_build_object('found', ph_found, 'deleted', ph_deleted, 'pending', ph_pending,
      'storageApiRequired', jsonb_array_length(ph_pending) > 0)
      || case when ph_err is not null then jsonb_build_object('errorCode', ph_err) else '{}'::jsonb end);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2) Export
-- ---------------------------------------------------------------------------------------------------------------------
-- Hilfsfunktion: Abfrage auf optionaler Tabelle als JSON (fehlt die Tabelle → Standardwert).
create or replace function public.azm_export_optional(p_table text, p_sql text, p_uid uuid, p_default jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if to_regclass(p_table) is null then return p_default; end if;
  execute p_sql into r using p_uid;
  return coalesce(r, p_default);
end $$;
revoke execute on function public.azm_export_optional(text, text, uuid, jsonb) from public, anon, authenticated;

create or replace function public.export_my_data() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if not public.is_active() then raise exception 'NOT_ACTIVE' using errcode = '42501'; end if;
  return jsonb_build_object(
    'exportedAt', now(), 'format', 'azm-export-2',
    'profile', (select jsonb_build_object('id', id, 'name', name, 'email', email, 'isAdmin', is_admin, 'blocked', blocked, 'createdAt', created_at)
      from profiles where id = uid),
    'userData', (select jsonb_build_object('data', data, 'revision', revision, 'epoch', epoch, 'device', device, 'updatedAt', updated_at) from user_data where user_id = uid),
    'backups', coalesce((select jsonb_agg(jsonb_build_object('week', week, 'revision', revision, 'epoch', epoch, 'createdAt', created_at, 'data', data) order by week)
      from user_data_backups where user_id = uid), '[]'::jsonb),
    'safety', public.safety_my_state(),
    'deletions', coalesce((select jsonb_agg(jsonb_build_object('scope', scope, 'epoch', epoch, 'at', at) order by id) from deletion_log where user_id = uid), '[]'::jsonb),
    'planHead', (select jsonb_build_object('version', current_version, 'updatedAt', updated_at) from training_plan_head where user_id = uid),
    'plans', coalesce((select jsonb_agg(jsonb_build_object('version', plan_version, 'decisionId', decision_id, 'kind', kind, 'plan', plan,
      'safetyRevision', safety_revision, 'planValidator', plan_validator, 'createdAt', created_at) order by plan_version) from training_plans where user_id = uid), '[]'::jsonb),
    -- C-166 (offen): nur Metadaten (Tag, Zustand, Ergebniscode, Zeit) – nie Prompt/Antwort, nie der Anfrage-Schlüssel.
    'aiRequests', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'state', state, 'outcome', outcome, 'createdAt', created_at) order by created_at, request_key)
      from ai_requests where user_id = uid), '[]'::jsonb),
    'aiUsage', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'count', count) order by day) from ai_usage where user_id = uid), '[]'::jsonb),
    'buddy', jsonb_build_object(
      'code', public.azm_export_optional('public.buddy_codes', 'select to_jsonb(min(code)) from buddy_codes where owner = $1', uid, 'null'::jsonb),
      -- Verbindungen: nur IDs und Zeitpunkt (Name/Daten des Buddys sind dessen Daten).
      'links', public.azm_export_optional('public.buddies', 'select jsonb_agg(jsonb_build_object(''buddyId'', buddy_id, ''since'', created_at) order by created_at, buddy_id) from buddies where user_id = $1', uid, '[]'::jsonb),
      'share', public.azm_export_optional('public.buddy_shares', 'select jsonb_build_object(''data'', data, ''updatedAt'', updated_at) from buddy_shares where user_id = $1', uid, 'null'::jsonb),
      'messagesSent', public.azm_export_optional('public.buddy_messages', 'select jsonb_agg(jsonb_build_object(''id'', id, ''toId'', to_id, ''kind'', kind, ''createdAt'', created_at, ''readAt'', read_at) order by id) from buddy_messages where from_id = $1', uid, '[]'::jsonb),
      'messagesReceived', public.azm_export_optional('public.buddy_messages', 'select jsonb_agg(jsonb_build_object(''id'', id, ''fromId'', from_id, ''kind'', kind, ''createdAt'', created_at, ''readAt'', read_at) order by id) from buddy_messages where to_id = $1', uid, '[]'::jsonb),
      'failedCodeAttempts', public.azm_export_optional('public.buddy_attempts', 'select to_jsonb(count(*)) from buddy_attempts where user_id = $1', uid, '0'::jsonb)),
    -- Push-Abos: Endpunkt und Zeitpunkt; Schlüsselmaterial (p256dh/auth) bewusst nicht (technisches Geheimnis des Geräts).
    'pushSubscriptions', public.azm_export_optional('public.push_subscriptions', 'select jsonb_agg(jsonb_build_object(''endpoint'', endpoint, ''createdAt'', created_at) order by created_at) from push_subscriptions where user_id = $1', uid, '[]'::jsonb),
    'reminderLog', public.azm_export_optional('public.reminder_log', 'select jsonb_agg(jsonb_build_object(''day'', day, ''kind'', kind) order by day, kind) from reminder_log where user_id = $1', uid, '[]'::jsonb),
    -- Fotos: Metadaten; die Bilddateien selbst lädt der Client über die Storage-API (signierte URLs), nicht über SQL.
    'photos', public.azm_export_optional('storage.objects', 'select jsonb_agg(jsonb_build_object(''bucket'', bucket_id, ''path'', name, ''createdAt'', created_at, ''updatedAt'', updated_at, ''size'', metadata->''size'', ''mimetype'', metadata->''mimetype'') order by name) from storage.objects where bucket_id = ''progress-photos'' and (storage.foldername(name))[1] = $1::text', uid, '[]'::jsonb),
    'invites', jsonb_build_object(
      'created', coalesce((select jsonb_agg(jsonb_build_object('code', code, 'createdAt', created_at, 'used', used_by is not null, 'usedAt', used_at) order by created_at) from invites where created_by = uid), '[]'::jsonb),
      'redeemedAt', (select to_jsonb(min(used_at)) from invites where used_by = uid)),
    'notIncluded', jsonb_build_array(
      'photoFiles: Bilddateien über die Storage-API (Pfade unter photos)',
      'pushKeys: Schlüsselmaterial der Push-Abos',
      'aiRequestKeys: Anfrage-Schlüssel des KI-Ledgers (technisch)',
      'buddyProfiles: Namen und Daten anderer Nutzer'),
    'openDecisions', jsonb_build_array('C-166'));
end $$;

revoke execute on function public.delete_my_data(text), public.export_my_data() from public, anon;
grant execute on function public.delete_my_data(text), public.export_my_data() to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3) Rollout-Selbstprüfung (nur service_role / Betreiber im SQL Editor)
-- ---------------------------------------------------------------------------------------------------------------------
-- {ok, checks:[{id, ok}]} – nur Strukturprüfungen (keine Nutzerdaten). Gedacht für die Nachkontrolle jedes Schritts im Runbook.
create or replace function public.azm_rollout_check() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  checks jsonb := '[]'::jsonb;
  rpc_only text[] := array['user_data', 'user_data_backups', 'deletion_log', 'safety_state', 'safety_warnings', 'safety_warning_overflow',
    'training_plans', 'training_plan_head', 'ai_requests', 'ai_usage', 'azm_exercise_catalog', 'azm_server_flags', 'app_secrets', 'invites',
    'profiles', 'buddy_attempts', 'reminder_log', 'buddy_codes', 'buddies'];
  t text; bad text[] := '{}';
begin
  -- a) RLS auf jeder Tabelle im Schema public
  select coalesce(array_agg(c.relname::text order by c.relname), '{}') into bad from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
  checks := checks || jsonb_build_object('id', 'rls_enabled_all_public_tables', 'ok', cardinality(bad) = 0, 'detail', to_jsonb(bad));
  -- b) Nur-RPC-Tabellen: keine Schreib-Policy (auch wenn Supabase per Standardrecht INSERT/UPDATE/DELETE vergibt, blockiert RLS)
  bad := '{}';
  foreach t in array rpc_only loop
    if exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')) then bad := bad || t; end if;
  end loop;
  checks := checks || jsonb_build_object('id', 'rpc_only_tables_without_write_policy', 'ok', cardinality(bad) = 0, 'detail', to_jsonb(bad));
  -- b2) Tabellenrechte: anon nichts; authenticated nie TRUNCATE, Schreibrecht nur auf der Freigabeliste
  select coalesce(array_agg(c.relname::text || ':' || p.priv order by c.relname, p.priv), '{}') into bad
    from pg_class c cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) p(priv)
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and (
      has_table_privilege('anon', c.oid, p.priv)
      or (p.priv = 'TRUNCATE' and has_table_privilege('authenticated', c.oid, p.priv))
      or (p.priv in ('INSERT', 'UPDATE', 'DELETE') and has_table_privilege('authenticated', c.oid, p.priv)
          and (c.relname::text || ':' || p.priv) <> all (array['buddy_shares:INSERT', 'buddy_shares:UPDATE', 'buddy_messages:INSERT',
            'push_subscriptions:INSERT', 'push_subscriptions:UPDATE', 'push_subscriptions:DELETE'])));
  checks := checks || jsonb_build_object('id', 'table_privileges_minimal', 'ok', cardinality(bad) = 0, 'detail', to_jsonb(bad));
  -- c) user_data: kein direktes Schreiben durch Clients (P0.2; ein erneut eingespieltes setup.sql würde das zurückdrehen)
  checks := checks || jsonb_build_object('id', 'user_data_no_client_write', 'ok',
    not has_table_privilege('authenticated', 'public.user_data', 'INSERT') and not has_table_privilege('authenticated', 'public.user_data', 'UPDATE')
    and not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'user_data' and cmd <> 'SELECT'));
  -- d) Funktionsstände (ein erneut eingespieltes Altskript würde neuere Fassungen überschreiben)
  checks := checks || jsonb_build_object('id', 'weekly_backup_has_epoch', 'ok',
    coalesce((select prosrc ~ 'epoch' from pg_proc where oid = 'public.weekly_backup()'::regprocedure), false));
  checks := checks || jsonb_build_object('id', 'plan_commit_validates', 'ok',
    coalesce((select prosrc ~ 'azm_plan_validate' from pg_proc where oid = 'public.plan_commit(int, uuid, text, jsonb, bigint)'::regprocedure), false));
  checks := checks || jsonb_build_object('id', 'plan_validate_trigger', 'ok',
    exists (select 1 from pg_trigger where tgname = 'azm_training_plans_validate' and tgrelid = 'public.training_plans'::regclass and not tgisinternal));
  checks := checks || jsonb_build_object('id', 'export_format_2', 'ok',
    coalesce((select prosrc ~ 'azm-export-2' from pg_proc where oid = 'public.export_my_data()'::regprocedure), false));
  checks := checks || jsonb_build_object('id', 'delete_covers_photos_buddies', 'ok',
    coalesce((select prosrc ~ 'progress-photos' and prosrc ~ 'buddy_messages' from pg_proc where oid = 'public.delete_my_data(text)'::regprocedure), false));
  -- e) Ausführungsrechte: Kontingent/Katalog/Validierung/Selbstprüfung nie für Clients
  bad := '{}';
  for t in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('ai_quota_reserve', 'ai_quota_release', 'ai_quota_reserve_key', 'ai_quota_mark_sent', 'ai_quota_commit',
      'ai_quota_release_key', 'ai_quota_cleanup_stale', 'ai_coach_gate_state', 'azm_exercise_catalog_sync', 'azm_plan_validate', 'azm_lock_account',
      'azm_bump_safety', 'weekly_backup', 'azm_delete_optional', 'azm_export_optional', 'azm_rollout_check')
  loop
    if has_function_privilege('authenticated', t, 'EXECUTE') or has_function_privilege('anon', t, 'EXECUTE') then bad := bad || t; end if;
  end loop;
  checks := checks || jsonb_build_object('id', 'service_functions_not_client_executable', 'ok', cardinality(bad) = 0, 'detail', to_jsonb(bad));
  -- f) Katalog geladen, Server-Schalter aus
  checks := checks || jsonb_build_object('id', 'catalog_loaded', 'ok', exists (select 1 from azm_exercise_catalog));
  checks := checks || jsonb_build_object('id', 'server_flags_off', 'ok', not exists (select 1 from azm_server_flags where enabled));
  -- g) Foto-Bucket privat
  checks := checks || jsonb_build_object('id', 'photo_bucket_private', 'ok',
    to_regclass('storage.buckets') is not null and exists (select 1 from storage.buckets where id = 'progress-photos' and public is not true));
  return jsonb_build_object('ok', not exists (select 1 from jsonb_array_elements(checks) x where (x->>'ok')::boolean is not true), 'checks', checks);
end $$;
revoke execute on function public.azm_rollout_check() from public, anon, authenticated;
grant execute on function public.azm_rollout_check() to service_role;

notify pgrst, 'reload schema';


-- ===== supabase/migrations/20261217_release.sql =====
-- AZM 2.0 Release – Betroffenenrechte und KI-Ledger (ENTWURF, nicht produktiv ausgeführt). Rein additiv zu 20261216_n2_privacy.sql.
-- Voraussetzung: 20261216_n2_privacy.sql. Idempotent ausführbar (mehrfach einspielbar). Rückweg: supabase/rollback/20261217_release.down.sql.
--
--  1) C-192: Export und Löschung der EIGENEN Daten auch für gesperrte Konten (Betroffenenrechte Art. 15/17/20 DSGVO).
--     Voraussetzung ist nur noch ein angemeldetes Konto mit Profil (azm_has_account), nicht mehr is_active(). Alle anderen
--     Funktionen (Sync, Pläne, Safety, Buddy, Fotos, KI) bleiben für gesperrte Konten gesperrt – kein sonstiger Zugriff.
--     Die Löschlogik liegt jetzt in azm_delete_user_data(uid, scope) (nur Server), delete_my_data ist die Client-Hülle.
--     Semantik unverändert (auch Buddy: 'all' entfernt Verbindungen beider Richtungen und Nachrichten beider Richtungen).
--  2) Art. 17 vollständige Kontolöschung (VORBEREITET, standardmäßig nicht erreichbar): azm_account_delete_prepare(uid)
--     (nur service_role) löscht alle Daten wie delete_my_data('all') und meldet die Fotopfade; das eigentliche Auth-Konto
--     löscht danach die Edge Function delete-account über die Admin-API (Sitzungen/Tokens werden dabei mit entfernt; alle
--     Tabellen hängen per ON DELETE CASCADE bzw. SET NULL an auth.users). Schutz: das letzte Admin-Konto kann nicht gelöscht
--     werden (LAST_ADMIN) – sonst würde die nächste Registrierung ohne Einladung Admin (handle_new_user: erstes Profil = Admin).
--  3) C-162: Bereinigung schließt zusätzlich hängengebliebene 'sent'-Zeilen (Commit fehlgeschlagen, QUOTA_COMMIT_FAILED) als
--     committed/COMMIT_MISSING ab. Zählung bleibt (der Aufruf ging möglicherweise raus). Gleiche Signatur, gleiche Sperrregeln.
--  4) C-166: aiRequests bleiben im Export (Metadaten sind personenbezogen); interne Registerkennung durch sachlichen Hinweis ersetzt.
--  5) azm_rollout_check(): erweitert um die Punkte 1–3.

-- ---------------------------------------------------------------------------------------------------------------------
-- 0) Hilfsfunktion: angemeldet und Konto vorhanden (gesperrt oder nicht)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.azm_has_account() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (select 1 from profiles where id = auth.uid());
$$;
revoke execute on function public.azm_has_account() from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1) Löschung: Kern (nur Server) + Client-Hülle
-- ---------------------------------------------------------------------------------------------------------------------
-- Ergebnis wie 20261216: {ok:true, epoch, scope, deleted:{…}, photos:{found, deleted, pending, storageApiRequired[, errorCode]}}
create or replace function public.azm_delete_user_data(p_uid uuid, p_scope text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := p_uid; e int; d jsonb := '{}'::jsonb; n int;
  ph_found int := 0; ph_deleted int := 0; ph_pending jsonb := '[]'::jsonb; ph_err text := null;
begin
  if uid is null then raise exception 'NO_USER' using errcode = '42501'; end if;
  if p_scope is null or p_scope not in ('training', 'all') then return jsonb_build_object('ok', false, 'code', 'INVALID'); end if;
  perform public.azm_lock_account(uid);
  perform 1 from user_data where user_id = uid for update;
  e := greatest(coalesce((select epoch from user_data where user_id = uid), 0), coalesce((select max(epoch) from deletion_log where user_id = uid), 0)) + 1;
  delete from user_data where user_id = uid;
  delete from user_data_backups where user_id = uid; get diagnostics n = row_count; d := d || jsonb_build_object('backups', n);
  delete from training_plan_head where user_id = uid;
  delete from training_plans where user_id = uid; get diagnostics n = row_count; d := d || jsonb_build_object('plans', n);
  if p_scope = 'all' then
    delete from safety_warnings where user_id = uid; get diagnostics n = row_count; d := d || jsonb_build_object('safetyWarnings', n);
    delete from safety_warning_overflow where user_id = uid;
    delete from safety_state where user_id = uid;
    delete from ai_requests where user_id = uid; get diagnostics n = row_count; d := d || jsonb_build_object('aiRequests', n);
    delete from ai_usage where user_id = uid and day < current_date; get diagnostics n = row_count; d := d || jsonb_build_object('aiUsageDays', n);
    d := d || jsonb_build_object(
      'buddyLinks', public.azm_delete_optional('public.buddies', 'user_id = $1 or buddy_id = $1', uid),
      'buddyShare', public.azm_delete_optional('public.buddy_shares', 'user_id = $1', uid),
      'buddyCodes', public.azm_delete_optional('public.buddy_codes', 'owner = $1', uid),
      'buddyMessages', public.azm_delete_optional('public.buddy_messages', 'from_id = $1 or to_id = $1', uid),
      'buddyAttempts', public.azm_delete_optional('public.buddy_attempts', 'user_id = $1 and at < now() - interval ''1 hour''', uid),
      'pushSubscriptions', public.azm_delete_optional('public.push_subscriptions', 'user_id = $1', uid),
      'reminderLog', public.azm_delete_optional('public.reminder_log', 'user_id = $1', uid));
    -- Fortschrittsfotos: Metadaten per SQL (eigener Unterblock). Verbindlich ist der Weg über die Storage-API (Client
    -- js/cloud.js removeAllProgressPhotos bzw. Edge Function delete-account), der auch die Dateien im Objektspeicher entfernt.
    if to_regclass('storage.objects') is not null then
      select count(*)::int into ph_found from storage.objects
        where bucket_id = 'progress-photos' and (storage.foldername(name))[1] = uid::text;
      if ph_found > 0 then
        begin
          delete from storage.objects where bucket_id = 'progress-photos' and (storage.foldername(name))[1] = uid::text;
          get diagnostics ph_deleted = row_count;
        exception when others then
          ph_deleted := 0; ph_err := sqlstate;
        end;
        select coalesce(jsonb_agg(name order by name), '[]'::jsonb) into ph_pending from storage.objects
          where bucket_id = 'progress-photos' and (storage.foldername(name))[1] = uid::text;
      end if;
    end if;
  end if;
  insert into deletion_log (user_id, scope, epoch) values (uid, p_scope, e);
  return jsonb_build_object('ok', true, 'epoch', e, 'scope', p_scope, 'deleted', d,
    'photos', jsonb_build_object('found', ph_found, 'deleted', ph_deleted, 'pending', ph_pending,
      'storageApiRequired', jsonb_array_length(ph_pending) > 0)
      || case when ph_err is not null then jsonb_build_object('errorCode', ph_err) else '{}'::jsonb end);
end $$;
revoke execute on function public.azm_delete_user_data(uuid, text) from public, anon, authenticated;

-- C-192: auch gesperrte Konten dürfen ihre eigenen Daten löschen (nur eigene, nur über auth.uid()).
create or replace function public.delete_my_data(p_scope text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.azm_has_account() then raise exception 'NOT_ACTIVE' using errcode = '42501'; end if;
  return public.azm_delete_user_data(auth.uid(), p_scope);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2) Export (Format azm-export-2, unverändert bis auf: gesperrte Konten erlaubt, sachlicher Hinweis statt Registerkennung)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.export_my_data() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if not public.azm_has_account() then raise exception 'NOT_ACTIVE' using errcode = '42501'; end if;
  return jsonb_build_object(
    'exportedAt', now(), 'format', 'azm-export-2',
    'profile', (select jsonb_build_object('id', id, 'name', name, 'email', email, 'isAdmin', is_admin, 'blocked', blocked, 'createdAt', created_at)
      from profiles where id = uid),
    'userData', (select jsonb_build_object('data', data, 'revision', revision, 'epoch', epoch, 'device', device, 'updatedAt', updated_at) from user_data where user_id = uid),
    'backups', coalesce((select jsonb_agg(jsonb_build_object('week', week, 'revision', revision, 'epoch', epoch, 'createdAt', created_at, 'data', data) order by week)
      from user_data_backups where user_id = uid), '[]'::jsonb),
    -- gleiche Struktur wie safety_my_state() (das gesperrten Konten verweigert wird)
    'safety', jsonb_build_object(
      'revision', coalesce((select revision from safety_state where user_id = uid), 0),
      'profileRevision', (select profile_revision from safety_state where user_id = uid),
      'profileDigest', (select profile_digest from safety_state where user_id = uid),
      'confirmedAt', (select confirmed_at from safety_state where user_id = uid),
      'warnings', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'reasonCodes', reason_codes, 'source', source, 'reportedAt', reported_at,
        'receivedAt', received_at, 'serverRevision', server_revision, 'state', state) order by received_at, id) from safety_warnings where user_id = uid), '[]'::jsonb),
      'overflow', (select jsonb_build_object('reasonCodes', reason_codes, 'count', count) from safety_warning_overflow where user_id = uid)),
    'deletions', coalesce((select jsonb_agg(jsonb_build_object('scope', scope, 'epoch', epoch, 'at', at) order by id) from deletion_log where user_id = uid), '[]'::jsonb),
    'planHead', (select jsonb_build_object('version', current_version, 'updatedAt', updated_at) from training_plan_head where user_id = uid),
    'plans', coalesce((select jsonb_agg(jsonb_build_object('version', plan_version, 'decisionId', decision_id, 'kind', kind, 'plan', plan,
      'safetyRevision', safety_revision, 'planValidator', plan_validator, 'createdAt', created_at) order by plan_version) from training_plans where user_id = uid), '[]'::jsonb),
    -- C-166: nur Metadaten (Tag, Zustand, Ergebniscode, Zeit) – nie Prompt/Antwort, nie der Anfrage-Schlüssel.
    'aiRequests', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'state', state, 'outcome', outcome, 'createdAt', created_at) order by created_at, request_key)
      from ai_requests where user_id = uid), '[]'::jsonb),
    'aiUsage', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'count', count) order by day) from ai_usage where user_id = uid), '[]'::jsonb),
    'buddy', jsonb_build_object(
      'code', public.azm_export_optional('public.buddy_codes', 'select to_jsonb(min(code)) from buddy_codes where owner = $1', uid, 'null'::jsonb),
      'links', public.azm_export_optional('public.buddies', 'select jsonb_agg(jsonb_build_object(''buddyId'', buddy_id, ''since'', created_at) order by created_at, buddy_id) from buddies where user_id = $1', uid, '[]'::jsonb),
      'share', public.azm_export_optional('public.buddy_shares', 'select jsonb_build_object(''data'', data, ''updatedAt'', updated_at) from buddy_shares where user_id = $1', uid, 'null'::jsonb),
      'messagesSent', public.azm_export_optional('public.buddy_messages', 'select jsonb_agg(jsonb_build_object(''id'', id, ''toId'', to_id, ''kind'', kind, ''createdAt'', created_at, ''readAt'', read_at) order by id) from buddy_messages where from_id = $1', uid, '[]'::jsonb),
      'messagesReceived', public.azm_export_optional('public.buddy_messages', 'select jsonb_agg(jsonb_build_object(''id'', id, ''fromId'', from_id, ''kind'', kind, ''createdAt'', created_at, ''readAt'', read_at) order by id) from buddy_messages where to_id = $1', uid, '[]'::jsonb),
      'failedCodeAttempts', public.azm_export_optional('public.buddy_attempts', 'select to_jsonb(count(*)) from buddy_attempts where user_id = $1', uid, '0'::jsonb)),
    'pushSubscriptions', public.azm_export_optional('public.push_subscriptions', 'select jsonb_agg(jsonb_build_object(''endpoint'', endpoint, ''createdAt'', created_at) order by created_at) from push_subscriptions where user_id = $1', uid, '[]'::jsonb),
    'reminderLog', public.azm_export_optional('public.reminder_log', 'select jsonb_agg(jsonb_build_object(''day'', day, ''kind'', kind) order by day, kind) from reminder_log where user_id = $1', uid, '[]'::jsonb),
    'photos', public.azm_export_optional('storage.objects', 'select jsonb_agg(jsonb_build_object(''bucket'', bucket_id, ''path'', name, ''createdAt'', created_at, ''updatedAt'', updated_at, ''size'', metadata->''size'', ''mimetype'', metadata->''mimetype'') order by name) from storage.objects where bucket_id = ''progress-photos'' and (storage.foldername(name))[1] = $1::text', uid, '[]'::jsonb),
    'invites', jsonb_build_object(
      'created', coalesce((select jsonb_agg(jsonb_build_object('code', code, 'createdAt', created_at, 'used', used_by is not null, 'usedAt', used_at) order by created_at) from invites where created_by = uid), '[]'::jsonb),
      'redeemedAt', (select to_jsonb(min(used_at)) from invites where used_by = uid)),
    'notIncluded', jsonb_build_array(
      'photoFiles: Bilddateien über die Storage-API (Pfade unter photos)',
      'pushKeys: Schlüsselmaterial der Push-Abos',
      'aiRequestKeys: Anfrage-Schlüssel des KI-Ledgers (technisch)',
      'buddyProfiles: Namen und Daten anderer Nutzer'),
    'notes', jsonb_build_array(
      'aiRequests: Protokoll deiner KI-Anfragen (Tag, Status, Ergebniscode, Zeitpunkt). Inhalte von Anfragen und Antworten werden nicht gespeichert.'),
    -- Abwärtskompatibel (azm-export-2): Schlüssel bleibt, keine internen Registerkennungen mehr.
    'openDecisions', '[]'::jsonb);
end $$;

revoke execute on function public.delete_my_data(text), public.export_my_data() from public, anon;
grant execute on function public.delete_my_data(text), public.export_my_data() to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3) Art. 17: Kontolöschung vorbereiten (nur service_role; Aufruf ausschließlich durch die Edge Function delete-account)
-- ---------------------------------------------------------------------------------------------------------------------
-- {ok:true, epoch, scope:'all', deleted, photos} | {ok:false, code:'NOT_FOUND'|'LAST_ADMIN'}
-- Danach: Fotos über die Storage-API entfernen, dann auth.admin.deleteUser(uid) (kaskadiert Profil, Protokolle, Zähler).
create or replace function public.azm_account_delete_prepare(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p record;
begin
  if p_user is null then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND'); end if;
  perform public.azm_lock_account(p_user);
  select id, is_admin into p from profiles where id = p_user for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND'); end if;
  if p.is_admin then
    -- Admin-Konten serialisieren (zwei Admins löschen sich nicht gleichzeitig gegenseitig weg).
    perform 1 from profiles where is_admin for update;
    if not exists (select 1 from profiles where is_admin and id <> p_user) then
      return jsonb_build_object('ok', false, 'code', 'LAST_ADMIN');
    end if;
  end if;
  return public.azm_delete_user_data(p_user, 'all');
end $$;
revoke execute on function public.azm_account_delete_prepare(uuid) from public, anon, authenticated;
grant execute on function public.azm_account_delete_prepare(uuid) to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4) C-162: hängengebliebene 'sent'-Zeilen abschließen (zusätzlich zu C-161 reserved → released)
-- ---------------------------------------------------------------------------------------------------------------------
-- 'sent' älter als p_older_than (≥ 1 min; Edge-Deadline 20 s + Aufräumzeit 3 s) → committed mit outcome COMMIT_MISSING.
-- ai_usage bleibt unverändert (ein gesendeter Aufruf zählt immer). Ergebnis zusätzlich: closedSent.
create index if not exists ai_requests_sent_age on public.ai_requests (updated_at) where state = 'sent';

create or replace function public.ai_quota_cleanup_stale(p_older_than interval, p_max int default 1000) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cand record; r record; n int := 0; skipped int := 0; closed int := 0; cutoff timestamptz;
begin
  if p_older_than is null or p_older_than < interval '1 minute' or p_max is null or p_max < 1 or p_max > 10000 then
    return jsonb_build_object('ok', false, 'code', 'INVALID');
  end if;
  cutoff := now() - p_older_than;
  for cand in
    select user_id, request_key, day from ai_requests where state = 'reserved' and updated_at < cutoff
     order by updated_at, user_id, request_key limit p_max
  loop
    perform 1 from ai_usage where user_id = cand.user_id and day = cand.day for update skip locked;
    if not found and exists (select 1 from ai_usage where user_id = cand.user_id and day = cand.day) then
      skipped := skipped + 1; continue;
    end if;
    select state, updated_at into r from ai_requests where user_id = cand.user_id and request_key = cand.request_key for update skip locked;
    if not found then skipped := skipped + 1; continue; end if;
    if r.state <> 'reserved' or r.updated_at >= cutoff then continue; end if;
    update ai_requests set state = 'released', outcome = 'STALE_RELEASED', updated_at = now()
     where user_id = cand.user_id and request_key = cand.request_key;
    update ai_usage set count = greatest(count - 1, 0) where user_id = cand.user_id and day = cand.day;
    n := n + 1;
  end loop;
  -- C-162: nur ai_requests-Zeile sperren (ai_usage wird nicht berührt → keine Sperrreihenfolge-Frage), SKIP LOCKED.
  for cand in
    select user_id, request_key from ai_requests where state = 'sent' and updated_at < cutoff
     order by updated_at, user_id, request_key limit p_max
  loop
    select state, updated_at into r from ai_requests where user_id = cand.user_id and request_key = cand.request_key for update skip locked;
    if not found then skipped := skipped + 1; continue; end if;
    if r.state <> 'sent' or r.updated_at >= cutoff then continue; end if;
    update ai_requests set state = 'committed', outcome = 'COMMIT_MISSING', updated_at = now()
     where user_id = cand.user_id and request_key = cand.request_key;
    closed := closed + 1;
  end loop;
  return jsonb_build_object('ok', true, 'released', n, 'skippedLocked', skipped, 'closedSent', closed);
end $$;
revoke execute on function public.ai_quota_cleanup_stale(interval, int) from public, anon, authenticated;
grant execute on function public.ai_quota_cleanup_stale(interval, int) to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5) Rollout-Selbstprüfung (Fassung 20261216 + Release-Punkte)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.azm_rollout_check() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  checks jsonb := '[]'::jsonb;
  rpc_only text[] := array['user_data', 'user_data_backups', 'deletion_log', 'safety_state', 'safety_warnings', 'safety_warning_overflow',
    'training_plans', 'training_plan_head', 'ai_requests', 'ai_usage', 'azm_exercise_catalog', 'azm_server_flags', 'app_secrets', 'invites',
    'profiles', 'buddy_attempts', 'reminder_log', 'buddy_codes', 'buddies'];
  t text; bad text[] := '{}';
begin
  select coalesce(array_agg(c.relname::text order by c.relname), '{}') into bad from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
  checks := checks || jsonb_build_object('id', 'rls_enabled_all_public_tables', 'ok', cardinality(bad) = 0, 'detail', to_jsonb(bad));
  bad := '{}';
  foreach t in array rpc_only loop
    if exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')) then bad := bad || t; end if;
  end loop;
  checks := checks || jsonb_build_object('id', 'rpc_only_tables_without_write_policy', 'ok', cardinality(bad) = 0, 'detail', to_jsonb(bad));
  select coalesce(array_agg(c.relname::text || ':' || p.priv order by c.relname, p.priv), '{}') into bad
    from pg_class c cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) p(priv)
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and (
      has_table_privilege('anon', c.oid, p.priv)
      or (p.priv = 'TRUNCATE' and has_table_privilege('authenticated', c.oid, p.priv))
      or (p.priv in ('INSERT', 'UPDATE', 'DELETE') and has_table_privilege('authenticated', c.oid, p.priv)
          and (c.relname::text || ':' || p.priv) <> all (array['buddy_shares:INSERT', 'buddy_shares:UPDATE', 'buddy_messages:INSERT',
            'push_subscriptions:INSERT', 'push_subscriptions:UPDATE', 'push_subscriptions:DELETE'])));
  checks := checks || jsonb_build_object('id', 'table_privileges_minimal', 'ok', cardinality(bad) = 0, 'detail', to_jsonb(bad));
  checks := checks || jsonb_build_object('id', 'user_data_no_client_write', 'ok',
    not has_table_privilege('authenticated', 'public.user_data', 'INSERT') and not has_table_privilege('authenticated', 'public.user_data', 'UPDATE')
    and not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'user_data' and cmd <> 'SELECT'));
  checks := checks || jsonb_build_object('id', 'weekly_backup_has_epoch', 'ok',
    coalesce((select prosrc ~ 'epoch' from pg_proc where oid = 'public.weekly_backup()'::regprocedure), false));
  checks := checks || jsonb_build_object('id', 'plan_commit_validates', 'ok',
    coalesce((select prosrc ~ 'azm_plan_validate' from pg_proc where oid = 'public.plan_commit(int, uuid, text, jsonb, bigint)'::regprocedure), false));
  checks := checks || jsonb_build_object('id', 'plan_validate_trigger', 'ok',
    exists (select 1 from pg_trigger where tgname = 'azm_training_plans_validate' and tgrelid = 'public.training_plans'::regclass and not tgisinternal));
  checks := checks || jsonb_build_object('id', 'export_format_2', 'ok',
    coalesce((select prosrc ~ 'azm-export-2' from pg_proc where oid = 'public.export_my_data()'::regprocedure), false));
  -- Release: Löschkern deckt Fotos/Buddy ab; Client-Hülle nutzt ihn.
  checks := checks || jsonb_build_object('id', 'delete_covers_photos_buddies', 'ok',
    coalesce((select prosrc ~ 'progress-photos' and prosrc ~ 'buddy_messages' from pg_proc where to_regprocedure('public.azm_delete_user_data(uuid, text)') = oid), false)
    and coalesce((select prosrc ~ 'azm_delete_user_data' from pg_proc where oid = 'public.delete_my_data(text)'::regprocedure), false));
  -- Release (C-192): Export/Löschung auch für gesperrte Konten (nicht an is_active gebunden).
  checks := checks || jsonb_build_object('id', 'data_rights_for_blocked_accounts', 'ok',
    coalesce((select bool_and(prosrc ~ 'azm_has_account' and prosrc !~ 'is_active') from pg_proc
      where oid in ('public.delete_my_data(text)'::regprocedure, 'public.export_my_data()'::regprocedure)), false));
  -- Release (C-162): Bereinigung schließt hängengebliebene 'sent'-Zeilen ab.
  checks := checks || jsonb_build_object('id', 'cleanup_closes_sent', 'ok',
    coalesce((select prosrc ~ 'COMMIT_MISSING' from pg_proc where oid = 'public.ai_quota_cleanup_stale(interval, int)'::regprocedure), false));
  bad := '{}';
  for t in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('ai_quota_reserve', 'ai_quota_release', 'ai_quota_reserve_key', 'ai_quota_mark_sent', 'ai_quota_commit',
      'ai_quota_release_key', 'ai_quota_cleanup_stale', 'ai_coach_gate_state', 'azm_exercise_catalog_sync', 'azm_plan_validate', 'azm_lock_account',
      'azm_bump_safety', 'weekly_backup', 'azm_delete_optional', 'azm_export_optional', 'azm_rollout_check', 'azm_delete_user_data',
      'azm_account_delete_prepare', 'azm_has_account')
  loop
    if has_function_privilege('authenticated', t, 'EXECUTE') or has_function_privilege('anon', t, 'EXECUTE') then bad := bad || t; end if;
  end loop;
  checks := checks || jsonb_build_object('id', 'service_functions_not_client_executable', 'ok', cardinality(bad) = 0, 'detail', to_jsonb(bad));
  checks := checks || jsonb_build_object('id', 'catalog_loaded', 'ok', exists (select 1 from azm_exercise_catalog));
  checks := checks || jsonb_build_object('id', 'server_flags_off', 'ok', not exists (select 1 from azm_server_flags where enabled));
  checks := checks || jsonb_build_object('id', 'photo_bucket_private', 'ok',
    to_regclass('storage.buckets') is not null and exists (select 1 from storage.buckets where id = 'progress-photos' and public is not true));
  return jsonb_build_object('ok', not exists (select 1 from jsonb_array_elements(checks) x where (x->>'ok')::boolean is not true), 'checks', checks);
end $$;
revoke execute on function public.azm_rollout_check() from public, anon, authenticated;
grant execute on function public.azm_rollout_check() to service_role;

notify pgrst, 'reload schema';


-- ===== supabase/migrations/20261218_beta.sql =====
-- AZM 2.0 Beta – verbindliche serverseitige KI-Kostenbegrenzung (E-K3, VORBEREITET; ENTWURF, nicht produktiv ausgeführt).
-- Voraussetzung: 20261217_release.sql. Rein additiv, idempotent ausführbar. Rückweg: supabase/rollback/20261218_beta.down.sql.
--
--  1) ai_cost_log: Kostenprotokoll je echtem KI-Aufruf (nur service_role; RLS an, keine Policies, keine Client-Rechte).
--     Gespeichert werden NUR user_id, Zeitpunkt, Zweck, Modell, Tokenzahlen und die geschätzten Kosten in USD – nie Prompt,
--     Antwort oder Anfrage-Schlüssel. user_id hängt mit ON DELETE SET NULL an auth.users: nach einer Kontolöschung bleibt
--     der Betrag (anonym) für die Monatssumme erhalten. delete_my_data('all') anonymisiert die Einträge ebenso (Betrag bleibt
--     für den Budgetschutz, der Personenbezug entfällt).
--  2) ai_budget_month: ein Merker je Kalendermonat (UTC) – Zeitpunkt der ersten Warnung (Warnschwelle) bzw. der ersten
--     Ausschöpfung und das zuletzt von den Edge Functions gemeldete Budget (für die Admin-Karte). Nur service_role.
--  3) Funktionen (nur service_role): ai_cost_record (Eintrag), ai_month_cost (Monatssumme), ai_budget_check (Prüfung vor
--     dem Aufruf: Monatssumme gegen Budget, einmalige Warnung je Monat). Kalendermonat immer in UTC.
--     Admin (authenticated, nur is_admin): admin_ai_month_cost() für die Admin-Karte.
--     Die Prüfung ist bewusst „weich“ gegenüber parallel laufenden Aufrufen: sie zählt nur bereits verbuchte Kosten, gleichzeitige
--     Aufrufe können das Budget um ihre eigenen Kosten überschreiten (je Aufruf höchstens einige Cent bis wenige Dollar).
--  4) Export (aiCosts) und Löschung 'all' (Anonymisierung des Kostenprotokolls) – Betroffenenrechte auch für die neue Tabelle.
--  5) azm_rollout_check(): erweitert um die Punkte 1–3.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1) Kostenprotokoll
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.ai_cost_log (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  purpose text not null check (purpose in ('coach', 'food', 'label', 'plan_training', 'plan_meal', 'recipe')),
  model text not null check (char_length(model) between 1 and 64),
  input_tokens bigint not null default 0 check (input_tokens >= 0),
  output_tokens bigint not null default 0 check (output_tokens >= 0),
  est_usd numeric(12, 6) not null check (est_usd >= 0 and est_usd < 10000)
);
create index if not exists ai_cost_log_created on public.ai_cost_log (created_at);
alter table public.ai_cost_log enable row level security;
revoke all on public.ai_cost_log from public, anon, authenticated;
grant select, insert on public.ai_cost_log to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2) Monatsmerker (Warnung einmal je Monat, zuletzt gemeldetes Budget)
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.ai_budget_month (
  month date primary key check (extract(day from month) = 1),
  budget_usd numeric(12, 2),
  warn_ratio numeric(4, 3),
  warned_at timestamptz,
  exhausted_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.ai_budget_month enable row level security;
revoke all on public.ai_budget_month from public, anon, authenticated;
grant select, insert, update on public.ai_budget_month to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3) Funktionen
-- ---------------------------------------------------------------------------------------------------------------------
-- Erster Tag des Kalendermonats (UTC) eines Zeitpunkts.
create or replace function public.azm_ai_month(p_at timestamptz) returns date
language sql stable set search_path = public as $$
  select date_trunc('month', p_at at time zone 'UTC')::date;
$$;
revoke execute on function public.azm_ai_month(timestamptz) from public, anon, authenticated;
grant execute on function public.azm_ai_month(timestamptz) to service_role;

-- Summe eines Kalendermonats (UTC). p_month null → laufender Monat. Ergebnis {ok, month:'YYYY-MM', spentUsd, calls, inputTokens, outputTokens}.
create or replace function public.ai_month_cost(p_month date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m date := public.azm_ai_month(coalesce(p_month::timestamp at time zone 'UTC', now())); r record;
begin
  select coalesce(sum(est_usd), 0) as usd, count(*) as n, coalesce(sum(input_tokens), 0) as i, coalesce(sum(output_tokens), 0) as o into r
    from ai_cost_log
   where created_at >= (m::timestamp at time zone 'UTC') and created_at < ((m + interval '1 month')::timestamp at time zone 'UTC');
  return jsonb_build_object('ok', true, 'month', to_char(m, 'YYYY-MM'), 'spentUsd', round(r.usd, 6), 'calls', r.n, 'inputTokens', r.i, 'outputTokens', r.o);
end $$;
revoke execute on function public.ai_month_cost(date) from public, anon, authenticated;
grant execute on function public.ai_month_cost(date) to service_role;

-- Kosteneintrag nach einem echten Aufruf (nur Metadaten). {ok:true, id} | {ok:false, code:'INVALID'}.
-- Unbekannter Nutzer (z. B. Konto inzwischen gelöscht) → Eintrag ohne user_id (der Betrag zählt weiter).
create or replace function public.ai_cost_record(p_user uuid, p_purpose text, p_model text, p_input_tokens bigint, p_output_tokens bigint, p_est_usd numeric)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := p_user; new_id bigint;
begin
  if p_purpose is null or p_purpose not in ('coach', 'food', 'label', 'plan_training', 'plan_meal', 'recipe')
     or p_model is null or char_length(p_model) not between 1 and 64
     or p_input_tokens is null or p_input_tokens < 0 or p_output_tokens is null or p_output_tokens < 0
     or p_est_usd is null or p_est_usd < 0 or p_est_usd >= 10000 then
    return jsonb_build_object('ok', false, 'code', 'INVALID');
  end if;
  if uid is not null and not exists (select 1 from auth.users where id = uid) then uid := null; end if;
  insert into ai_cost_log (user_id, purpose, model, input_tokens, output_tokens, est_usd)
    values (uid, p_purpose, p_model, p_input_tokens, p_output_tokens, round(p_est_usd, 6)) returning id into new_id;
  return jsonb_build_object('ok', true, 'id', new_id);
end $$;
revoke execute on function public.ai_cost_record(uuid, text, text, bigint, bigint, numeric) from public, anon, authenticated;
grant execute on function public.ai_cost_record(uuid, text, text, bigint, bigint, numeric) to service_role;

-- Prüfung VOR einem KI-Aufruf. Budget und Warnschwelle kommen aus der Umgebung der Edge Function.
-- {ok:true, month, spentUsd, budgetUsd, warnRatio, exhausted, warn, warnFirst} | {ok:false, code:'INVALID'}.
-- warnFirst ist genau einmal je Kalendermonat true (Merker in ai_budget_month; Zeilensperre beim Setzen von warned_at).
create or replace function public.ai_budget_check(p_budget_usd numeric, p_warn_ratio numeric) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m date := public.azm_ai_month(now()); spent numeric; exhausted boolean; warn boolean; first_warn boolean := false; n int;
begin
  if p_budget_usd is null or p_budget_usd <= 0 or p_budget_usd >= 1000000 or p_warn_ratio is null or p_warn_ratio <= 0 or p_warn_ratio > 1 then
    return jsonb_build_object('ok', false, 'code', 'INVALID');
  end if;
  spent := (public.ai_month_cost(m)->>'spentUsd')::numeric;
  exhausted := spent >= p_budget_usd;
  warn := spent >= p_budget_usd * p_warn_ratio;
  insert into ai_budget_month as b (month, budget_usd, warn_ratio, exhausted_at)
    values (m, p_budget_usd, p_warn_ratio, case when exhausted then now() end)
    on conflict (month) do update set budget_usd = excluded.budget_usd, warn_ratio = excluded.warn_ratio, updated_at = now(),
      exhausted_at = coalesce(b.exhausted_at, excluded.exhausted_at);
  if warn then
    -- Zeilensperre: bei gleichzeitigen Prüfungen setzt genau eine den Merker (die andere sieht danach warned_at gesetzt).
    update ai_budget_month set warned_at = now() where month = m and warned_at is null;
    get diagnostics n = row_count; first_warn := n > 0;
  end if;
  return jsonb_build_object('ok', true, 'month', to_char(m, 'YYYY-MM'), 'spentUsd', spent, 'budgetUsd', p_budget_usd, 'warnRatio', p_warn_ratio,
    'exhausted', exhausted, 'warn', warn, 'warnFirst', coalesce(first_warn, false));
end $$;
revoke execute on function public.ai_budget_check(numeric, numeric) from public, anon, authenticated;
grant execute on function public.ai_budget_check(numeric, numeric) to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3b) Betroffenenrechte: Export enthält das eigene Kostenprotokoll (aiCosts); Löschung 'all' anonymisiert es (user_id → null).
--     Fassungen aus 20261217_release.sql, nur um diese beiden Stellen ergänzt.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.azm_delete_user_data(p_uid uuid, p_scope text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := p_uid; e int; d jsonb := '{}'::jsonb; n int;
  ph_found int := 0; ph_deleted int := 0; ph_pending jsonb := '[]'::jsonb; ph_err text := null;
begin
  if uid is null then raise exception 'NO_USER' using errcode = '42501'; end if;
  if p_scope is null or p_scope not in ('training', 'all') then return jsonb_build_object('ok', false, 'code', 'INVALID'); end if;
  perform public.azm_lock_account(uid);
  perform 1 from user_data where user_id = uid for update;
  e := greatest(coalesce((select epoch from user_data where user_id = uid), 0), coalesce((select max(epoch) from deletion_log where user_id = uid), 0)) + 1;
  delete from user_data where user_id = uid;
  delete from user_data_backups where user_id = uid; get diagnostics n = row_count; d := d || jsonb_build_object('backups', n);
  delete from training_plan_head where user_id = uid;
  delete from training_plans where user_id = uid; get diagnostics n = row_count; d := d || jsonb_build_object('plans', n);
  if p_scope = 'all' then
    delete from safety_warnings where user_id = uid; get diagnostics n = row_count; d := d || jsonb_build_object('safetyWarnings', n);
    delete from safety_warning_overflow where user_id = uid;
    delete from safety_state where user_id = uid;
    delete from ai_requests where user_id = uid; get diagnostics n = row_count; d := d || jsonb_build_object('aiRequests', n);
    delete from ai_usage where user_id = uid and day < current_date; get diagnostics n = row_count; d := d || jsonb_build_object('aiUsageDays', n);
    -- Beta (E-K3): Kostenprotokoll anonymisieren (Betrag bleibt für die Monatssumme, der Personenbezug entfällt).
    update ai_cost_log set user_id = null where user_id = uid; get diagnostics n = row_count; d := d || jsonb_build_object('aiCostsAnonymized', n);
    d := d || jsonb_build_object(
      'buddyLinks', public.azm_delete_optional('public.buddies', 'user_id = $1 or buddy_id = $1', uid),
      'buddyShare', public.azm_delete_optional('public.buddy_shares', 'user_id = $1', uid),
      'buddyCodes', public.azm_delete_optional('public.buddy_codes', 'owner = $1', uid),
      'buddyMessages', public.azm_delete_optional('public.buddy_messages', 'from_id = $1 or to_id = $1', uid),
      'buddyAttempts', public.azm_delete_optional('public.buddy_attempts', 'user_id = $1 and at < now() - interval ''1 hour''', uid),
      'pushSubscriptions', public.azm_delete_optional('public.push_subscriptions', 'user_id = $1', uid),
      'reminderLog', public.azm_delete_optional('public.reminder_log', 'user_id = $1', uid));
    -- Fortschrittsfotos: Metadaten per SQL (eigener Unterblock). Verbindlich ist der Weg über die Storage-API (Client
    -- js/cloud.js removeAllProgressPhotos bzw. Edge Function delete-account), der auch die Dateien im Objektspeicher entfernt.
    if to_regclass('storage.objects') is not null then
      select count(*)::int into ph_found from storage.objects
        where bucket_id = 'progress-photos' and (storage.foldername(name))[1] = uid::text;
      if ph_found > 0 then
        begin
          delete from storage.objects where bucket_id = 'progress-photos' and (storage.foldername(name))[1] = uid::text;
          get diagnostics ph_deleted = row_count;
        exception when others then
          ph_deleted := 0; ph_err := sqlstate;
        end;
        select coalesce(jsonb_agg(name order by name), '[]'::jsonb) into ph_pending from storage.objects
          where bucket_id = 'progress-photos' and (storage.foldername(name))[1] = uid::text;
      end if;
    end if;
  end if;
  insert into deletion_log (user_id, scope, epoch) values (uid, p_scope, e);
  return jsonb_build_object('ok', true, 'epoch', e, 'scope', p_scope, 'deleted', d,
    'photos', jsonb_build_object('found', ph_found, 'deleted', ph_deleted, 'pending', ph_pending,
      'storageApiRequired', jsonb_array_length(ph_pending) > 0)
      || case when ph_err is not null then jsonb_build_object('errorCode', ph_err) else '{}'::jsonb end);
end $$;
revoke execute on function public.azm_delete_user_data(uuid, text) from public, anon, authenticated;

create or replace function public.export_my_data() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if not public.azm_has_account() then raise exception 'NOT_ACTIVE' using errcode = '42501'; end if;
  return jsonb_build_object(
    'exportedAt', now(), 'format', 'azm-export-2',
    'profile', (select jsonb_build_object('id', id, 'name', name, 'email', email, 'isAdmin', is_admin, 'blocked', blocked, 'createdAt', created_at)
      from profiles where id = uid),
    'userData', (select jsonb_build_object('data', data, 'revision', revision, 'epoch', epoch, 'device', device, 'updatedAt', updated_at) from user_data where user_id = uid),
    'backups', coalesce((select jsonb_agg(jsonb_build_object('week', week, 'revision', revision, 'epoch', epoch, 'createdAt', created_at, 'data', data) order by week)
      from user_data_backups where user_id = uid), '[]'::jsonb),
    -- gleiche Struktur wie safety_my_state() (das gesperrten Konten verweigert wird)
    'safety', jsonb_build_object(
      'revision', coalesce((select revision from safety_state where user_id = uid), 0),
      'profileRevision', (select profile_revision from safety_state where user_id = uid),
      'profileDigest', (select profile_digest from safety_state where user_id = uid),
      'confirmedAt', (select confirmed_at from safety_state where user_id = uid),
      'warnings', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'reasonCodes', reason_codes, 'source', source, 'reportedAt', reported_at,
        'receivedAt', received_at, 'serverRevision', server_revision, 'state', state) order by received_at, id) from safety_warnings where user_id = uid), '[]'::jsonb),
      'overflow', (select jsonb_build_object('reasonCodes', reason_codes, 'count', count) from safety_warning_overflow where user_id = uid)),
    'deletions', coalesce((select jsonb_agg(jsonb_build_object('scope', scope, 'epoch', epoch, 'at', at) order by id) from deletion_log where user_id = uid), '[]'::jsonb),
    'planHead', (select jsonb_build_object('version', current_version, 'updatedAt', updated_at) from training_plan_head where user_id = uid),
    'plans', coalesce((select jsonb_agg(jsonb_build_object('version', plan_version, 'decisionId', decision_id, 'kind', kind, 'plan', plan,
      'safetyRevision', safety_revision, 'planValidator', plan_validator, 'createdAt', created_at) order by plan_version) from training_plans where user_id = uid), '[]'::jsonb),
    -- C-166: nur Metadaten (Tag, Zustand, Ergebniscode, Zeit) – nie Prompt/Antwort, nie der Anfrage-Schlüssel.
    'aiRequests', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'state', state, 'outcome', outcome, 'createdAt', created_at) order by created_at, request_key)
      from ai_requests where user_id = uid), '[]'::jsonb),
    'aiUsage', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'count', count) order by day) from ai_usage where user_id = uid), '[]'::jsonb),
    -- Beta (E-K3): Kostenprotokoll der eigenen KI-Aufrufe (nur Metadaten).
    'aiCosts', coalesce((select jsonb_agg(jsonb_build_object('createdAt', created_at, 'purpose', purpose, 'model', model, 'inputTokens', input_tokens,
      'outputTokens', output_tokens, 'estUsd', est_usd) order by created_at, id) from ai_cost_log where user_id = uid), '[]'::jsonb),
    'buddy', jsonb_build_object(
      'code', public.azm_export_optional('public.buddy_codes', 'select to_jsonb(min(code)) from buddy_codes where owner = $1', uid, 'null'::jsonb),
      'links', public.azm_export_optional('public.buddies', 'select jsonb_agg(jsonb_build_object(''buddyId'', buddy_id, ''since'', created_at) order by created_at, buddy_id) from buddies where user_id = $1', uid, '[]'::jsonb),
      'share', public.azm_export_optional('public.buddy_shares', 'select jsonb_build_object(''data'', data, ''updatedAt'', updated_at) from buddy_shares where user_id = $1', uid, 'null'::jsonb),
      'messagesSent', public.azm_export_optional('public.buddy_messages', 'select jsonb_agg(jsonb_build_object(''id'', id, ''toId'', to_id, ''kind'', kind, ''createdAt'', created_at, ''readAt'', read_at) order by id) from buddy_messages where from_id = $1', uid, '[]'::jsonb),
      'messagesReceived', public.azm_export_optional('public.buddy_messages', 'select jsonb_agg(jsonb_build_object(''id'', id, ''fromId'', from_id, ''kind'', kind, ''createdAt'', created_at, ''readAt'', read_at) order by id) from buddy_messages where to_id = $1', uid, '[]'::jsonb),
      'failedCodeAttempts', public.azm_export_optional('public.buddy_attempts', 'select to_jsonb(count(*)) from buddy_attempts where user_id = $1', uid, '0'::jsonb)),
    'pushSubscriptions', public.azm_export_optional('public.push_subscriptions', 'select jsonb_agg(jsonb_build_object(''endpoint'', endpoint, ''createdAt'', created_at) order by created_at) from push_subscriptions where user_id = $1', uid, '[]'::jsonb),
    'reminderLog', public.azm_export_optional('public.reminder_log', 'select jsonb_agg(jsonb_build_object(''day'', day, ''kind'', kind) order by day, kind) from reminder_log where user_id = $1', uid, '[]'::jsonb),
    'photos', public.azm_export_optional('storage.objects', 'select jsonb_agg(jsonb_build_object(''bucket'', bucket_id, ''path'', name, ''createdAt'', created_at, ''updatedAt'', updated_at, ''size'', metadata->''size'', ''mimetype'', metadata->''mimetype'') order by name) from storage.objects where bucket_id = ''progress-photos'' and (storage.foldername(name))[1] = $1::text', uid, '[]'::jsonb),
    'invites', jsonb_build_object(
      'created', coalesce((select jsonb_agg(jsonb_build_object('code', code, 'createdAt', created_at, 'used', used_by is not null, 'usedAt', used_at) order by created_at) from invites where created_by = uid), '[]'::jsonb),
      'redeemedAt', (select to_jsonb(min(used_at)) from invites where used_by = uid)),
    'notIncluded', jsonb_build_array(
      'photoFiles: Bilddateien über die Storage-API (Pfade unter photos)',
      'pushKeys: Schlüsselmaterial der Push-Abos',
      'aiRequestKeys: Anfrage-Schlüssel des KI-Ledgers (technisch)',
      'buddyProfiles: Namen und Daten anderer Nutzer'),
    'notes', jsonb_build_array(
      'aiRequests: Protokoll deiner KI-Anfragen (Tag, Status, Ergebniscode, Zeitpunkt). Inhalte von Anfragen und Antworten werden nicht gespeichert.',
      'aiCosts: Kostenprotokoll deiner KI-Aufrufe (Zeitpunkt, Zweck, Modell, Tokenzahlen, geschätzte Kosten in USD). Bei der Löschung werden die Einträge anonymisiert.'),
    -- Abwärtskompatibel (azm-export-2): Schlüssel bleibt, keine internen Registerkennungen mehr.
    'openDecisions', '[]'::jsonb);
end $$;

revoke execute on function public.delete_my_data(text), public.export_my_data() from public, anon;
grant execute on function public.delete_my_data(text), public.export_my_data() to authenticated;

-- Admin-Karte: Monatssumme (laufender Kalendermonat, UTC) und zuletzt gemeldetes Budget. Nur für Admins (sonst Fehler).
-- {ok, month, spentUsd, calls, inputTokens, outputTokens, budgetUsd, warnRatio, warnedAt, exhaustedAt}
create or replace function public.admin_ai_month_cost() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c jsonb; b record;
begin
  if not exists (select 1 from profiles where id = auth.uid() and is_admin) then raise exception 'Nur für Admins' using errcode = '42501'; end if;
  c := public.ai_month_cost(null);
  select budget_usd, warn_ratio, warned_at, exhausted_at into b from ai_budget_month where month = public.azm_ai_month(now());
  return c || jsonb_build_object('budgetUsd', b.budget_usd, 'warnRatio', b.warn_ratio, 'warnedAt', b.warned_at, 'exhaustedAt', b.exhausted_at);
end $$;
revoke execute on function public.admin_ai_month_cost() from public, anon;
grant execute on function public.admin_ai_month_cost() to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5) Rollout-Selbstprüfung (Fassung 20261217 + Beta-Punkte)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.azm_rollout_check() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  checks jsonb := '[]'::jsonb;
  rpc_only text[] := array['user_data', 'user_data_backups', 'deletion_log', 'safety_state', 'safety_warnings', 'safety_warning_overflow',
    'training_plans', 'training_plan_head', 'ai_requests', 'ai_usage', 'azm_exercise_catalog', 'azm_server_flags', 'app_secrets', 'invites',
    'profiles', 'buddy_attempts', 'reminder_log', 'buddy_codes', 'buddies', 'ai_cost_log', 'ai_budget_month'];
  t text; bad text[] := '{}';
begin
  select coalesce(array_agg(c.relname::text order by c.relname), '{}') into bad from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
  checks := checks || jsonb_build_object('id', 'rls_enabled_all_public_tables', 'ok', cardinality(bad) = 0, 'detail', to_jsonb(bad));
  bad := '{}';
  foreach t in array rpc_only loop
    if exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')) then bad := bad || t; end if;
  end loop;
  checks := checks || jsonb_build_object('id', 'rpc_only_tables_without_write_policy', 'ok', cardinality(bad) = 0, 'detail', to_jsonb(bad));
  select coalesce(array_agg(c.relname::text || ':' || p.priv order by c.relname, p.priv), '{}') into bad
    from pg_class c cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) p(priv)
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and (
      has_table_privilege('anon', c.oid, p.priv)
      or (p.priv = 'TRUNCATE' and has_table_privilege('authenticated', c.oid, p.priv))
      or (p.priv in ('INSERT', 'UPDATE', 'DELETE') and has_table_privilege('authenticated', c.oid, p.priv)
          and (c.relname::text || ':' || p.priv) <> all (array['buddy_shares:INSERT', 'buddy_shares:UPDATE', 'buddy_messages:INSERT',
            'push_subscriptions:INSERT', 'push_subscriptions:UPDATE', 'push_subscriptions:DELETE'])));
  checks := checks || jsonb_build_object('id', 'table_privileges_minimal', 'ok', cardinality(bad) = 0, 'detail', to_jsonb(bad));
  checks := checks || jsonb_build_object('id', 'user_data_no_client_write', 'ok',
    not has_table_privilege('authenticated', 'public.user_data', 'INSERT') and not has_table_privilege('authenticated', 'public.user_data', 'UPDATE')
    and not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'user_data' and cmd <> 'SELECT'));
  checks := checks || jsonb_build_object('id', 'weekly_backup_has_epoch', 'ok',
    coalesce((select prosrc ~ 'epoch' from pg_proc where oid = 'public.weekly_backup()'::regprocedure), false));
  checks := checks || jsonb_build_object('id', 'plan_commit_validates', 'ok',
    coalesce((select prosrc ~ 'azm_plan_validate' from pg_proc where oid = 'public.plan_commit(int, uuid, text, jsonb, bigint)'::regprocedure), false));
  checks := checks || jsonb_build_object('id', 'plan_validate_trigger', 'ok',
    exists (select 1 from pg_trigger where tgname = 'azm_training_plans_validate' and tgrelid = 'public.training_plans'::regclass and not tgisinternal));
  checks := checks || jsonb_build_object('id', 'export_format_2', 'ok',
    coalesce((select prosrc ~ 'azm-export-2' from pg_proc where oid = 'public.export_my_data()'::regprocedure), false));
  -- Release: Löschkern deckt Fotos/Buddy ab; Client-Hülle nutzt ihn.
  checks := checks || jsonb_build_object('id', 'delete_covers_photos_buddies', 'ok',
    coalesce((select prosrc ~ 'progress-photos' and prosrc ~ 'buddy_messages' from pg_proc where to_regprocedure('public.azm_delete_user_data(uuid, text)') = oid), false)
    and coalesce((select prosrc ~ 'azm_delete_user_data' from pg_proc where oid = 'public.delete_my_data(text)'::regprocedure), false));
  -- Release (C-192): Export/Löschung auch für gesperrte Konten (nicht an is_active gebunden).
  checks := checks || jsonb_build_object('id', 'data_rights_for_blocked_accounts', 'ok',
    coalesce((select bool_and(prosrc ~ 'azm_has_account' and prosrc !~ 'is_active') from pg_proc
      where oid in ('public.delete_my_data(text)'::regprocedure, 'public.export_my_data()'::regprocedure)), false));
  -- Release (C-162): Bereinigung schließt hängengebliebene 'sent'-Zeilen ab.
  checks := checks || jsonb_build_object('id', 'cleanup_closes_sent', 'ok',
    coalesce((select prosrc ~ 'COMMIT_MISSING' from pg_proc where oid = 'public.ai_quota_cleanup_stale(interval, int)'::regprocedure), false));
  -- Beta (E-K3): Kostenprotokoll und Monatsmerker nur für service_role (RLS an, keine Policies, keine Client-Rechte);
  -- Budgetprüfung vorhanden; Admin-Monatssumme nur für Admins.
  checks := checks || jsonb_build_object('id', 'ai_cost_tables_service_only', 'ok',
    coalesce((select bool_and(c.relrowsecurity and not has_table_privilege('authenticated', c.oid, 'SELECT') and not has_table_privilege('anon', c.oid, 'SELECT')
      and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname))
      from pg_class c where c.oid in (to_regclass('public.ai_cost_log'), to_regclass('public.ai_budget_month'))), false)
    and to_regclass('public.ai_cost_log') is not null and to_regclass('public.ai_budget_month') is not null);
  checks := checks || jsonb_build_object('id', 'ai_budget_check_present', 'ok',
    coalesce((select prosrc ~ 'warned_at' and prosrc ~ 'ai_month_cost' from pg_proc where to_regprocedure('public.ai_budget_check(numeric, numeric)') = oid), false));
  checks := checks || jsonb_build_object('id', 'admin_month_cost_admin_only', 'ok',
    coalesce((select prosrc ~ 'is_admin' from pg_proc where to_regprocedure('public.admin_ai_month_cost()') = oid), false)
    and not coalesce(has_function_privilege('anon', 'public.admin_ai_month_cost()', 'EXECUTE'), true));
  bad := '{}';
  for t in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('ai_quota_reserve', 'ai_quota_release', 'ai_quota_reserve_key', 'ai_quota_mark_sent', 'ai_quota_commit',
      'ai_quota_release_key', 'ai_quota_cleanup_stale', 'ai_coach_gate_state', 'azm_exercise_catalog_sync', 'azm_plan_validate', 'azm_lock_account',
      'azm_bump_safety', 'weekly_backup', 'azm_delete_optional', 'azm_export_optional', 'azm_rollout_check', 'azm_delete_user_data',
      'azm_account_delete_prepare', 'azm_has_account', 'azm_ai_month', 'ai_month_cost', 'ai_cost_record', 'ai_budget_check')
  loop
    if has_function_privilege('authenticated', t, 'EXECUTE') or has_function_privilege('anon', t, 'EXECUTE') then bad := bad || t; end if;
  end loop;
  checks := checks || jsonb_build_object('id', 'service_functions_not_client_executable', 'ok', cardinality(bad) = 0, 'detail', to_jsonb(bad));
  checks := checks || jsonb_build_object('id', 'catalog_loaded', 'ok', exists (select 1 from azm_exercise_catalog));
  checks := checks || jsonb_build_object('id', 'server_flags_off', 'ok', not exists (select 1 from azm_server_flags where enabled));
  checks := checks || jsonb_build_object('id', 'photo_bucket_private', 'ok',
    to_regclass('storage.buckets') is not null and exists (select 1 from storage.buckets where id = 'progress-photos' and public is not true));
  return jsonb_build_object('ok', not exists (select 1 from jsonb_array_elements(checks) x where (x->>'ok')::boolean is not true), 'checks', checks);
end $$;
revoke execute on function public.azm_rollout_check() from public, anon, authenticated;
grant execute on function public.azm_rollout_check() to service_role;

notify pgrst, 'reload schema';


-- ===== release/staging-setup.sql =====
-- AZM 2.0 Beta – Einrichtung NUR für das Supabase-STAGING-Projekt der internen Testversion. NIE im Produktivprojekt ausführen.
--
-- Voraussetzung: Staging hat die vollständige Kette eingespielt (Altskripte A1–A6, Migrationen M1–M4, 20261217_release,
-- 20261218_beta, Katalog K; Reihenfolge AZM_N2_ROLLOUT_RUNBOOK.md §2).
--
-- Sicherung gegen das falsche Projekt (einfach und dauerhaft):
--  1. Beim ERSTEN Lauf: im Supabase-Dashboard oben links prüfen, dass das STAGING-Projekt geöffnet ist. Dann in Zeile
--     „BESTAETIGUNG“ unten 'NEIN' durch den Namen dieses Staging-Projekts ersetzen (z. B. 'azm-staging') und ausführen.
--     Das Skript legt dann die Markierungstabelle public.azm_environment (name = dieser Projektname, kind = 'staging') an.
--  2. Jeder weitere Lauf (Zeile wieder 'NEIN' oder derselbe Name) prüft nur noch die Markierung. Ohne Markierung bricht
--     das Skript ab, ebenso bei abweichendem Namen oder wenn die Datenbank mehr als 50 Konten hat (Hinweis auf Produktion).
--  Alles läuft in EINER Transaktion: Ein Abbruch ändert nichts (SQL Editor und psql mit/ohne ON_ERROR_STOP).
--
-- Gesetzte Staging-Schalter:
--  * azm_server_flags.plan_commit_allow_simulated_catalog = true: plan_commit nimmt Pläne mit simulierten Übungs-IDs
--    („sim.<id>“) an (Testbetrieb; echte Übungen bleiben Entwurf, allowed = false). Folge: azm_rollout_check meldet
--    server_flags_off = false – auf Staging erwartet, in Produktion ein Fehler.
--
-- Zusätzlich (nicht per SQL, sondern als Secrets der Edge Functions im Staging-Projekt):
--   supabase secrets set --project-ref <STAGING-REF> AZM_AI_TRANSPORT=simulated AI_COACH_SERVER_ENABLED=true
--   NICHT setzen: ANTHROPIC_API_KEY, AI_COACH_REAL_TRANSPORT (mit AZM_AI_TRANSPORT=simulated ist kein Schlüssel nötig).
--
-- Rückgängig (Staging): delete from public.azm_server_flags where flag = 'plan_commit_allow_simulated_catalog';
--                       (die Markierung public.azm_environment darf bleiben)

begin;

select set_config('azm.staging_bestaetigt', 'azm-staging', true); -- BESTAETIGUNG: beim ersten Lauf 'NEIN' → Name des Staging-Projekts

create table if not exists public.azm_environment (
  id boolean primary key default true check (id),
  kind text not null check (kind = 'staging'),
  name text not null check (length(name) between 3 and 80),
  marked_at timestamptz not null default now()
);
alter table public.azm_environment enable row level security;
revoke all on public.azm_environment from public, anon, authenticated;
grant select on public.azm_environment to service_role;

do $$
declare
  confirmed text := nullif(btrim(coalesce(current_setting('azm.staging_bestaetigt', true), '')), '');
  marker text := (select name from public.azm_environment where id);
  users int := 0;
begin
  if confirmed = 'NEIN' then confirmed := null; end if;
  if to_regclass('auth.users') is not null then execute 'select count(*) from auth.users' into users; end if;
  if users > 50 then
    raise exception 'ABBRUCH: % Konten – das sieht nach Produktion aus. staging-setup.sql nur im Staging-Projekt ausführen.', users;
  end if;
  if marker is null and confirmed is null then
    raise exception 'ABBRUCH: Datenbank ist nicht als Staging markiert. Projektnamen im Dashboard prüfen und in der Zeile BESTAETIGUNG eintragen.';
  end if;
  if marker is not null and confirmed is not null and confirmed <> marker then
    raise exception 'ABBRUCH: Markierung „%“ passt nicht zum bestätigten Namen „%“.', marker, confirmed;
  end if;
  if marker is null then
    insert into public.azm_environment (kind, name) values ('staging', confirmed);
    raise notice 'Datenbank als Staging markiert: %', confirmed;
  end if;
end $$;

-- Testkatalog-Schalter (nur Staging; siehe 20261215_n1_server.sql)
insert into public.azm_server_flags (flag, enabled, updated_at) values ('plan_commit_allow_simulated_catalog', true, now())
  on conflict (flag) do update set enabled = true, updated_at = now();

commit;

-- Kontrolle (optional): select * from public.azm_environment; select * from public.azm_server_flags;


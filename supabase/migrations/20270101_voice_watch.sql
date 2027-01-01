-- Voice watch (Ike, 1 Jan 2027: "every time a case comes in, it must be recorded automatically
-- immediately", "make sure it doesn't happen again and track these issues").
-- 1. voice_config: where the clip recorder lives (set once its free host is up) and when it was last woken.
-- 2. voice_issues: the voice issue log. Themba reads it, Admin shows it.
-- 3. A trigger on site_files: the moment a case file, the standup, the top story or the City and
--    Themba talk change, voice-render runs and records the new lines. The 15 minute schedule stays
--    as a backstop, and anything it has to catch is logged as a fault.

create table if not exists public.voice_config (
  id int primary key default 1 check (id = 1),
  recorder_url text,
  last_kick timestamptz,
  last_kick_reason text,
  pending boolean not null default false
);
insert into public.voice_config (id) values (1) on conflict do nothing;
alter table public.voice_config enable row level security;

create table if not exists public.voice_issues (
  id bigserial primary key,
  issue_key text not null,
  opened_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  what_broke text not null,
  lines_affected int not null default 0,
  cause text not null,
  fix text,
  status text not null default 'open' check (status in ('open', 'fixed', 'verified')),
  fixed_at timestamptz,
  verified_live_at timestamptz,
  verified_by text
);
create unique index if not exists voice_issues_one_open on public.voice_issues (issue_key) where status = 'open';
alter table public.voice_issues enable row level security;

create or replace function public.kick_voice_render() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare woke boolean;
begin
  if new.name not in ('soc.json', 'standup.json', 'latest.json', 'news.json', 'events.json', 'city_talk.json', 'themba_talk.json') then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.body is not distinct from old.body then
    return new;
  end if;
  -- One run per 20 seconds: a refresh writes several files at once, and one run covers them all.
  update public.voice_config set last_kick = now(), last_kick_reason = 'change:' || new.name
   where id = 1 and (last_kick is null or last_kick < now() - interval '20 seconds')
  returning true into woke;
  if not coalesce(woke, false) then
    -- A change inside the 20 seconds: the running pass picks it up with one more run when it ends.
    update public.voice_config set pending = true where id = 1;
  else
    perform net.http_post(
      url := 'https://zrzcjwnqibgowgodeimx.supabase.co/functions/v1/voice-render',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-desk-key', (select key from public.desk_runner limit 1)),
      body := jsonb_build_object('reason', 'change:' || new.name),
      timeout_milliseconds := 150000);
  end if;
  return new;
end $$;
revoke all on function public.kick_voice_render() from public, anon, authenticated;

drop trigger if exists site_files_kick_voice on public.site_files;
create trigger site_files_kick_voice after insert or update on public.site_files
  for each row execute function public.kick_voice_render();

-- Called by voice-render when its run ends: if a file changed while it ran, run once more now.
create or replace function public.voice_rerun_if_pending() returns boolean
language plpgsql security definer set search_path = public, extensions as $$
declare again boolean;
begin
  update public.voice_config set pending = false, last_kick = now(), last_kick_reason = 'changed during a run'
   where id = 1 and pending returning true into again;
  if coalesce(again, false) then
    perform net.http_post(
      url := 'https://zrzcjwnqibgowgodeimx.supabase.co/functions/v1/voice-render',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-desk-key', (select key from public.desk_runner limit 1)),
      body := jsonb_build_object('reason', 'change:during-run'),
      timeout_milliseconds := 150000);
  end if;
  return coalesce(again, false);
end $$;
revoke all on function public.voice_rerun_if_pending() from public, anon, authenticated;
grant execute on function public.voice_rerun_if_pending() to service_role;

-- Entry one of the log: the gap Ike found on 1 Jan 2027.
insert into public.voice_issues (issue_key, opened_at, what_broke, lines_affected, cause, fix)
select 'outage-2027-01-01', '2027-01-01T06:00:00Z',
  '60 of 288 spoken lines had no recording on the morning of 1 Jan, across 7 of 18 open cases and the new standup; phones showed them as captions only.',
  60,
  'The automatic recorder has been off since the site moved to Cloudflare on 28 Dec, because Cloudflare serves only files and cannot run the voice engine. New lines were recorded by hand in batches, so each new day''s cases and standup waited for the next batch.',
  'The 60 lines were recorded and checked by Mandla on 1 Jan. Recording now starts the moment a case or the standup is written, with a 15 minute sweep as backup; Themba alerts when a line waits over 30 minutes or a run is missed. Fully automatic once the free recorder host is up.'
where not exists (select 1 from public.voice_issues where issue_key = 'outage-2027-01-01');

-- Entry two: Zanele's name (Ike, 1 Jan: "Fix Zanele's voice").
insert into public.voice_issues (issue_key, opened_at, what_broke, lines_affected, cause, fix, status, fixed_at)
select 'zanele-2027-01-01', '2026-12-31T15:40:00Z',
  'Johan''s line "Right, Zanele. My advice: not a cyber incident." failed Mandla''s check on 31 Dec and 1 Jan: the name was heard as "on Ella", so the line showed as a caption only.',
  1,
  'After a comma the voice ran the name into the word before it, and the sounds set for Zanele came out unclear in 5 of 7 test lines.',
  'A longer pause before a name spoken straight after a comma, and clearer sounds for Zanele (now heard whole in 5 of 7 lines, against 2 of 7). The held line was re-recorded and Mandla heard "Right, Zanele". Mandla checks every Zanele line on each recording.',
  'fixed', '2027-01-01T09:10:00Z'
where not exists (select 1 from public.voice_issues where issue_key = 'zanele-2027-01-01');

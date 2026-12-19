-- Public threat alerts sign-up, built for POPIA.
-- Contact details live only here, never in public JSON. Row level security is on with no policies,
-- and the browser roles have no grants, so only the alerts edge function (service role) can read
-- or write. Retention is enforced by alerts_retention(), run daily by pg_cron.

create table if not exists public.alert_subscribers (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending', 'active')),
  manage_hash text not null unique,          -- sha256 of the private manage link token
  level text not null default 'high' check (level in ('critical', 'high')),
  -- Telegram: verified when the person presses Start in the bot with their one-time link.
  tg_consent_at timestamptz,
  tg_token_hash text unique,
  tg_chat_id text,
  tg_verified_at timestamptz,
  -- Web push: verified when the person taps the confirmation notification.
  push_consent_at timestamptz,
  push_sub jsonb,
  push_token_hash text unique,
  push_verified_at timestamptz,
  -- Email: slot ready, sends only once an email provider key is added.
  email_consent_at timestamptz,
  email text,
  email_token_hash text unique,
  email_verified_at timestamptz,
  -- Sending caps.
  alerts_day date,
  alerts_today int not null default 0,
  last_alert_at timestamptz
);

-- Evidence of consent. No contact details: the subscriber is a one-way reference, so the log
-- still proves consent after the person's details are deleted.
create table if not exists public.alert_consent_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  subscriber_ref text not null,
  action text not null,   -- opt_in, verified, preferences, unsubscribed, access, deleted, expired
  channel text,           -- telegram, push, email, all
  purpose text,
  notice_version text,
  detail text
);
create index if not exists alert_consent_log_at on public.alert_consent_log (at);

-- Abuse protection: counts per hashed address per hour (the salt rotates daily).
create table if not exists public.alert_rate (
  key text not null,
  window_start timestamptz not null,
  count int not null default 0,
  primary key (key, window_start)
);

-- Cases already alerted, so nobody gets the same case twice.
create table if not exists public.alert_sent (
  case_id text primary key,
  sent_at timestamptz not null default now(),
  recipients int not null default 0
);

-- Small private state: Telegram update offset, push keys, the daily salt.
create table if not exists public.alert_state (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.alert_subscribers enable row level security;
alter table public.alert_consent_log enable row level security;
alter table public.alert_rate enable row level security;
alter table public.alert_sent enable row level security;
alter table public.alert_state enable row level security;
revoke all on public.alert_subscribers, public.alert_consent_log, public.alert_rate, public.alert_sent, public.alert_state from anon, authenticated;
revoke all on sequence public.alert_consent_log_id_seq from anon, authenticated;

-- Retention: unverified sign-ups go after 48 hours, rate counts after a day, consent evidence
-- after three years. Unsubscribing or asking for deletion removes the subscriber row at once.
create or replace function public.alerts_retention() returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into alert_consent_log (subscriber_ref, action, channel, detail)
    select encode(sha256(id::text::bytea), 'hex'), 'expired', 'all', 'not confirmed within 48 hours, details deleted'
    from alert_subscribers where status = 'pending' and created_at < now() - interval '48 hours';
  delete from alert_subscribers where status = 'pending' and created_at < now() - interval '48 hours';
  delete from alert_rate where window_start < now() - interval '1 day';
  delete from alert_consent_log where at < now() - interval '3 years';
  delete from alert_sent where sent_at < now() - interval '90 days';
end $$;
revoke all on function public.alerts_retention() from public, anon, authenticated;

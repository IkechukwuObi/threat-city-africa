-- Recorder hand-off from Ike's laptop (1 Jan 2027). Only the SHA-256 of the laptop's key is kept.
alter table public.voice_config add column if not exists register_key_sha256 text;
alter table public.voice_config add column if not exists recorder_seen_at timestamptz;
alter table public.voice_config add column if not exists recorder_down_since timestamptz;
create table if not exists public.recorder_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  url text not null,
  event text not null
);
alter table public.recorder_log enable row level security;

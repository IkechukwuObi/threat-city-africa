# Threat City code map

Version: 2026-12-19.1. For agents that do not read the whole code: where each part lives.

- web/: the public site (Next.js on Vercel).
  - components/SocDesk.tsx: the SOC desk (tiles, queue, cases, handover, human lane).
  - components/CityView.tsx and lib/city.ts: the city view and where each alert lands.
  - components/Guide.tsx and lib/guide.ts: Thandi's guide, the welcome, the section briefs.
  - lib/voice.ts, lib/voices.ts, lib/narrate.ts: voices, pre-made clips, per-case stories.
  - components/AdminPanel.tsx: the private admin page (owner sign-in only).
  - app/alerts, app/privacy: the public alerts sign-up and privacy notice.
- supabase/functions/: the agents, run by pg_cron.
  - attack-refresh: Sipho, Pieter, Riaan, Craig, Michelle, Kagiso, Bongani, Johan, Zanele, Mandla, Thandi, Sarah, Tumelo on the attack feeds.
  - desk-refresh: Lerato, Zanele, Sarah, Tumelo on news and advisories.
  - agent-supervisor: checks every agent ran on time; writes agents.json, quality.json, skeptic.json.
  - voice-render: the voice list and which clips still need making.
  - helpdesk: Palesa, every 15 minutes.
  - alerts: the public alerts sign-up and sending.
- Data: Supabase table site_files holds the JSON the site reads; private tables hold decisions, alerts subscribers and logs.
- docs/agents/: this brief, the role cards and this map.

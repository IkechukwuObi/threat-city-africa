# Running the desk on Supabase (phase one)

While GitHub Actions is unavailable on the owner's account, the news side of the desk can run on
the Supabase free tier: `supabase/functions/desk-refresh` is an Edge Function that pg_cron calls
every 15 minutes through pg_net.

What it does each run:
- reads all 19 news, advisory and breach feeds (News24 with its two backup routes, and SANReN's page)
- turns breach headlines into findings, one per incident across outlets, and opens, moves and
  closes their cases on evidence, applying the human analyst's decisions from `case_decisions`
- lets Lindela record each source's health and open a health case while the attack feeds are paused
- writes news.json, events.json, soc.json and sources.json to `site_files`, which the site reads

What it does not do yet (phase two): the blocklists, DShield and CISA KEV, which need the Python
pipeline. Their last snapshot stays on the desk and Lindela says so.

Free tier fit: one call every 15 minutes is about 3,000 calls a month (500,000 are free). Each run
spends well under the 2 second CPU limit, because fetching is waiting, not computing.

Setup, done once by the owner or with the owner's approval (it changes the Supabase project):
1. Enable the pg_cron and pg_net extensions.
2. Create `desk_runner` (one row, a random key), row level security on and no policies, so only
   the service role reads it.
3. Deploy the function with JWT checks off (it checks the `x-desk-key` header against that row).
4. Schedule it: `cron.schedule('desk-refresh', '*/15 * * * *', ...)` calling
   `net.http_post` with the key read from `desk_runner`.

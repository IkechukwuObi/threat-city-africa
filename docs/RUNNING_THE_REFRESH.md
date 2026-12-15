# Running the refresh

The 15 minute refresh (feeds, silver, gold, cases, warehouse write) is not running on GitHub Actions at the moment. It runs as a loop from one machine:

    python scripts\run_local.py --loop

- It needs `.env.local` with `SUPABASE_SERVICE_KEY`. Never commit that file (`.env.*` is already gitignored).
- The machine must stay awake. A sleeping laptop is the usual reason the site shows "DELAYED".
- This mode skips the analyst model and voice clips, because they need Ollama.
- Windows: `deploy\start_loop.bat` restarts the loop after a crash. Put a shortcut to it in `shell:startup` to start it at login.
- Linux server: `deploy/threatcity-refresh.service` runs it under systemd and restarts it on failure.

The site shows "LIVE" under 30 minutes of data age, "CATCHING UP" up to 4 hours, then "DELAYED".

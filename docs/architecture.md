# Architecture

## Layers

1. **Threat feeds and telemetry.** Open blocklists from blocklist.de and Emerging Threats (about 20,000 attacking addresses a day, each tagged with what it was caught doing and the matching MITRE ATT&CK technique), SANS ISC DShield (top ports and attacking networks), CISA KEV (exploited vulnerabilities). Later: synthetic telemetry for a fictional Johannesburg company, with attacker addresses drawn from the real feed.
2. **Data pipeline.** `pipeline/threatcity`. Each run, every 15 minutes, writes:
   * **bronze**: the raw rows, exactly as fetched, with fetch time and data mode, as Parquet partitioned by ingest hour.
   * **silver**: cleaned rows shaped like OCSF. Attack sources become Network Activity (class 4001), enriched with country through an ASOF range join against DB-IP in DuckDB. KEV becomes Vulnerability Finding (class 2002).
   * **gold**: small JSON files in `web/public/data` (`latest.json`, `kev.json`, `history.json`). `history.json` also holds the 15 minute series the ML models will learn from.
3. **Detection and ML.** Planned: Sigma style rules mapped to MITRE ATT&CK; spike detection with PyOD and river, scored for precision against injected spikes.
4. **Triage and case management.** Planned: risk scoring, cases, 3D attack graph.
5. **AI analyst.** Planned: tool using agent over the gold data. One setting switches the model between a local Ollama model and Claude on AWS Bedrock. Nothing runs on AWS without approval.
6. **The experience.** `web/`: a Next.js app rendering a three.js globe with postprocessing, a HUD, and an eight chapter tour.

## Hosting

* The pipeline runs on GitHub Actions every 15 minutes and commits the gold files. Bronze and silver are kept for seven days in the Actions cache.
* The site runs on Vercel and redeploys on each push. Deployment protection is on for every deployment.

## Data modes

`live` means the run fetched the real feeds. `sample` is for offline development: it draws random addresses from real DB-IP country ranges. The HUD always shows which mode it is in.

# Threat City Africa

A live, AI run security operations centre for South Africa, working 24/7 on real public threat intelligence: open attack feeds, exploited flaws and breach news. It analyses that intelligence, not a client's own network, and publishes it as a live intelligence feed on a city map. Every 15 minutes, open source threat intelligence and the cyber news of the day flow through a medallion data pipeline and a desk of thirteen SOC agents. Each agent speaks to its own evidence in its own voice, with the source on screen. A skeptic agent, Mandla, challenges every finding against a written checklist before it publishes, and a verifier agent checks every line against the fetched records before it goes on air. South Africa comes first.

Engineered by Martin Obi as a capability showpiece across data engineering, security operations, machine learning and generative AI.

## Architecture

> **Current run mode:** the 15 minute refresh runs from a single machine with `scripts/run_local.py --loop`, not on GitHub Actions, and without the open model or voice clips. See [docs/RUNNING_THE_REFRESH.md](docs/RUNNING_THE_REFRESH.md). The diagram below shows the full design.

```mermaid
flowchart LR
  subgraph Sources["Public sources"]
    IP["IP reputation lists<br/>blocklist.de, FireHOL, ET"]
    DS["SANS ISC DShield"]
    KEV["CISA KEV"]
    NEWS["Cyber news and notices<br/>Information Regulator, SABRIC, gov.za,<br/>MyBroadband, TechCentral, ITWeb, world outlets"]
  end

  subgraph Runner["GitHub Actions, every 15 minutes"]
    B["Bronze<br/>raw Parquet"] --> S["Silver<br/>OCSF, geolocated"] --> G["Gold<br/>JSON for the site"]
    G --> A["Analytics agents<br/>Craig: robust z score<br/>Michelle: behaviour<br/>Kagiso: risk score"]
    A --> C["Zanele: cases"]
    NEWS --> L["Lerato: news,<br/>South Africa confidence tag"]
    A --> D["Desk running order"]
    L --> D
    C --> D
    D --> M["Open model rewrite<br/>Qwen2.5 7B on the runner (Ollama)"]
    M --> V["Sarah: every line checked<br/>against the fetched records"]
    V --> T["Voices<br/>edge-tts en-ZA, Kokoro fallback"]
    T --> O["Ops record<br/>latency, cost, evals, failures"]
  end

  IP --> B
  DS --> B
  KEV --> B
  O -->|"gold JSON on main,<br/>clips on the audio branch"| W["Vercel: static Next.js site<br/>3D globe, live desk, SOC and ops panels"]
```

* **Pipeline** (`pipeline/`): Python 3.12, DuckDB, Polars and Parquet. Bronze keeps feeds exactly as ingested, silver normalises them to OCSF and adds geolocation, gold is the JSON the site reads. DShield is fetched at most hourly, as SANS asks.
* **Agents** (`pipeline/threatcity/`): `analyst.py`, `soc.py`, `desk.py`, `verify.py` and `feeds/news.py`. Deterministic code produces the numbers; the open model only rewords them, and its output is checked.
* **Site** (`web/`): Next.js static export, React Three Fiber and three-globe, MapLibre for street level. The desk player loops the running order continuously and picks up new data without a reload.
* **Schedule**: a Cloudflare Worker on a 15 minute cron calls GitHub's `workflow_dispatch` API, because GitHub's own schedule skipped runs on this repository. The GitHub schedule stays on as a backup. The site shows a stale data flag when the newest refresh is over 45 minutes old.
* **Serving**: each refresh is written to Supabase, and the site reads it from there at runtime with the publishable key (row level security, read only). The repo copy, and a Vercel deploy, follow every six hours, so the free plan's daily deploy limit is never at risk.

## The desk

The site opens on a ten second city map intro, once per visit and skippable (skipped with reduced
motion), then the SOC desk as the main screen: the triage queue ordered by SLA due time, each case's
analyst thread in time order (ticket updates, triage read, enrichment, verification, containment
call), and a flat Africa context map shaded by listed addresses per country, with South Africa at
province level. No alerts animate on the map. The SOC Lead (Thandi) speaks only on Sev 1 and Sev 2;
there is no narrator. Every agent is named by job title and call sign, with its job on hover or tap.
The globe stays one press away.

| Call sign | Meaning | Job |
|---|---|---|
| Thandi | isiZulu: voice | SOC Lead and shift manager; speaks only on Sev 1 and Sev 2 |
| Lerato | isiZulu: a gathering to share news | Scouts the news and official notices, South Africa first |
| Sipho | isiZulu: harvest | Collects the threat intelligence |
| Pieter | Afrikaans: interpreter | Maps raw records to OCSF |
| Riaan | isiZulu: place | Adds geolocation and context |
| Craig | isiZulu: thunder, a rumble | Spike detection: robust z score against each country's rolling baseline |
| Michelle | isiXhosa: knowledge | Behavioural analytics on source addresses |
| Kagiso | isiZulu: choose | Scores and ranks risk |
| Zanele | isiZulu: keep, look after | Opens and tracks cases |
| Bongani | isiXhosa: home | Hunts South African address space and gives the home angle |
| Johan | isiXhosa: put right | Recommends containment |
| Mandla | isiZulu: ask | Challenges every finding against a nine point checklist before it publishes |
| Sarah | isiZulu: truth | Verifies every line against the fetched sources before it is spoken |

The queue holds critical and high findings; medium ones join only when there are too few, so the loop never replays the same handful. News stories sit between findings, two findings then one story.

## Trust rules

* **Every claim cites a fetched source.** Each spoken line carries the link it rests on, shown on screen as it is read.
* **Sarah checks before air.** A line passes only if every number is in the records (or is a rounding or simple calculation of them), every name is in the records, its link is the item's own source, and it adds no trend or certainty word the records do not support. A failing line is struck; a failing open model line falls back to the checked template wording. Sarah reports its tally on air at the end of each loop.
* **Organisations are named only from a confirmed source:** the organisation's own statement, a regulator such as the Information Regulator, or a credible outlet, with the report linked. Otherwise the desk says "an unnamed organisation" or "reported". Nothing is ever named from IP or network data.
* **South Africa confidence tag on every story:** *South African authority* (published by an SA public body), *Names South Africa* (the report names SA or an SA place or body), *South African outlet, South Africa not named*, or *International*.
* Activity is labelled by country, behaviour and sector. IP addresses are partially masked.

The national Cybersecurity Hub publishes no public feed, so government cyber statements come in through the gov.za news feed.

## Governance: how far each agent may go

Ideas taken from current agentic SOC practice and kept at zero cost.

- **Autonomy dial.** Every agent has a level: observe, recommend or act. Observers only read and report; recommenders can propose a response; Zanele, Sarah and Thandi act only on this project's own data and broadcast. Nothing touches a live system.
- **Approval lane.** Any case Johan moves to "Response recommended" waits in the Approvals tab for an analyst. No agent goes past recommend on its own.
- **Verdict card.** Each case carries a call, a confidence score with the factors behind it (source confidence, how many lists agree, trend, baseline depth), the evidence links and the steps so far.
- **Accuracy scoreboard.** Once a day Lerato's "is this story about South Africa?" call is scored against `pipeline/evals/sa_labels.jsonl`, a labelled set of real SA incident headlines plus recent feed items. Precision, recall and the latest misses show in the ops panel. The first labels were set by Claude and are open for review.
- **Correction loop.** Anyone can file a correction with the issue template. It reaches an agent's prompt only if a maintainer filed or confirmed it, it names a real agent, it carries no steering text, its source is one this refresh fetched, and Sarah's check passes. Everything else is held, with the reason shown.

## Refresh timer

GitHub's own schedule does not fire reliably on this repo, so `timer/` holds a Cloudflare Worker on the free plan that dispatches the pipeline every 15 minutes. The GitHub token sits only in the Worker's encrypted secret, scoped to this one repo.

## Ops

The **Ops** button opens a side panel that stays closed until asked for:

* **Latency**: each step's time in the current run, from GitHub's own job record, and the median per step over the last 96 runs.
* **Failures and retries**: runs, failures and re-runs in the last 24 hours, with links to failed runs.
* **Eval scores**: Sarah's pass rate, the share of open model lines that passed their fact checks, and the share of analyst write-ups that passed their number checks.
* **Cost per refresh**, line by line.

## Cost reasoning

The design target was a feed that runs around the clock at zero running cost, without giving up the parts a real SOC would have.

| Part | Choice | Cost per refresh | Why |
|---|---|---|---|
| Compute | GitHub Actions on a public repo | $0 | Standard runners are free for public repositories. A refresh takes a few minutes of runner time. |
| Analysis model | Qwen2.5 7B (Apache 2.0) on the runner through Ollama | $0 | A hosted model would bill per token on every refresh. A local 7B model is enough to reword checked facts, and Sarah catches what it gets wrong. It writes the lead segments afresh every refresh, with short working notes per agent, and a repeat check rejects any line too close to the last 400 the desk said. Its weights are cached between runs. |
| Voices | Microsoft Edge read-aloud voices through edge-tts, South African English (Leah and Luke) and isiZulu (Thando and Themba) reading English, at their natural pitch; Kokoro 82M (Apache 2.0) on the runner as the fallback | $0 | No account or key. The service behind edge-tts is unofficial and could stop answering, so any failure drops to Kokoro for that run. Piper has no South African English voice (only Afrikaans), and no openly licensed en-ZA model was found. Unchanged lines reuse their clip. An Azure Speech key, if ever added, takes priority. |
| Audio storage | One orphan commit on the `audio` branch, replaced each refresh | $0 | Keeps clips out of the main branch history, so the repo stays small at 96 refreshes a day. |
| Hosting | Static site on Vercel | $0 per refresh | No servers or functions run per visit; the browser reads static JSON. |

What would change at production scale: a managed scheduler instead of a free timer, a hosted model behind a cost guard (for example Claude on Amazon Bedrock with a daily budget), and a paid speech tier once the audience outgrows the free allowance. The ops panel's cost lines are where each of those would show up.

## Skeptic, data quality and the warehouse

**Mandla, the skeptic** (`pipeline/threatcity/skeptic.py`) challenges every finding before anything is built on it. It never writes a finding and never adds a fact; it re-derives each claim from the records the refresh fetched. The checklist: a https source link; the link answers; the number or record re-counted from the feed; a company named only when the source names it; inside its freshness window; severity matching the scoring rule; a place that traces to the IP lookup; "AI-powered" only on the source's word; two independent sources for anything critical. A finding that fails a hard check is held back and listed, never shown as fact. A critical finding with one source is capped at high and marked single source. Every verdict is logged.

**Data quality tests** (`quality.py`) run on what a refresh is about to publish: schema, nulls, duplicates, valid coordinates, a source link on everything, and that nothing Mandla held reached the board. A failed test stops the refresh publishing, so the site keeps the last good data. **The freshness check** gives each feed a window (refresh and blocklists 45 minutes, DShield 3 hours, CISA KEV 4 days, news 45 minutes); a stale feed shows as an error on the run and in `quality.json`.

**The warehouse** (`warehouse.py`) writes every refresh to Supabase Postgres on the free tier: runs, sources, findings with their first and last sightings and Mandla's verdict, per refresh snapshots, country activity, stories and every check result. Trend views (`country_daily`, `severity_daily`) read from it. Row level security is on and the public role can only read. History is pruned to 90 days (60 for check results) to stay inside the free 500 MB.

## Improvement list

1. **An evidence label on every finding.** The kind of evidence it rests on (official advisory, press report, threat feed, sensor network), shown with Mandla's verdict.
2. **A history slider.** Replay the board over time from the warehouse.
3. **Search.** Find an IP, a CVE or a case.
4. **Trend views on the site.** Attacks by country and behaviour, day on day and week on week, read from the warehouse.
5. **Sharper South African imagery.** The national 25 cm aerial photos from NGI, once their terms are confirmed for a public site.

Satellite: when the build has `NEXT_PUBLIC_ESRI_KEY` (an ArcGIS Location Platform key restricted to basemaps and the site's address, set in Vercel by the owner), the satellite view uses Esri World Imagery, credited "Powered by Esri" with its sources. Without the key it falls back to EOxCloudless (Sentinel-2, 10 m).

## Secrets

Every key the Supabase functions read has a blank, commented slot in `supabase/.env.secrets.example`,
with a line on where to get it. Copy it to `supabase/.env.secrets` (Git ignores that copy), paste the keys,
then send them all at once:

```
supabase secrets set --env-file supabase/.env.secrets --project-ref zrzcjwnqibgowgodeimx
```

Real keys never go into the repository or into chat.

## Run locally

```bash
# pipeline: offline sample data, then the tests
cd pipeline && pip install -e '.[dev]' && python -m threatcity.run --mode sample && pytest -q

# site
cd web && npm install && npm run dev
```

## Quality gates

Every push runs pipeline lint and tests, web type checks, unit tests and a production build, a secret scan, and a terminology check.

## Data and credits

See [CREDITS.md](CREDITS.md), which opens with a licence register marking what a paid version could use. IP Geolocation by [DB-IP](https://db-ip.com). IP addresses are partially masked, and South African addresses are shown no finer than a province (POPIA). Corrections: open an issue on this repository.

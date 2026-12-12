# Threat City Africa

A 24/7 agent-run security operations centre for South Africa, published as a live intelligence feed on a 3D globe. Every 15 minutes, open source threat intelligence and the cyber news of the day flow through a medallion data pipeline and a desk of twelve SOC agents. Each agent speaks to its own evidence in its own voice, with the source on screen, and a verifier agent checks every line against the fetched records before it goes on air. South Africa comes first.

Engineered by Martin Obi as a capability showpiece across data engineering, security operations, machine learning and generative AI.

## Architecture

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
    G --> A["Analytics agents<br/>Dumo: robust z score<br/>Lwazi: behaviour<br/>Khetha: risk score"]
    A --> C["Gcina: cases"]
    NEWS --> L["Indaba: news,<br/>South Africa confidence tag"]
    A --> D["Desk running order"]
    L --> D
    C --> D
    D --> M["Open model rewrite<br/>Qwen2.5 7B on the runner (Ollama)"]
    M --> V["Qiniso: every line checked<br/>against the fetched records"]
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
* **Schedule**: an outside timer (cron-job.org) calls GitHub's `workflow_dispatch` API every 15 minutes, because GitHub's own schedule can lag or skip on busy hours. The GitHub schedule stays on as a backup.

## The desk

| Call sign | Meaning | Job |
|---|---|---|
| Izwi | isiZulu: voice | Presents the desk and the headline of each item |
| Indaba | isiZulu: a gathering to share news | Scouts the news and official notices, South Africa first |
| Vuna | isiZulu: harvest | Collects the threat intelligence |
| Tolk | Afrikaans: interpreter | Maps raw records to OCSF |
| Ndawo | isiZulu: place | Adds geolocation and context |
| Dumo | isiZulu: thunder, a rumble | Spike detection: robust z score against each country's rolling baseline |
| Lwazi | isiXhosa: knowledge | Behavioural analytics on source addresses |
| Khetha | isiZulu: choose | Scores and ranks risk |
| Gcina | isiZulu: keep, look after | Opens and tracks cases |
| Khaya | isiXhosa: home | Hunts South African address space and gives the home angle |
| Lungisa | isiXhosa: put right | Recommends containment |
| Qiniso | isiZulu: truth | Verifies every line against the fetched sources before it is spoken |

The queue holds critical and high findings; medium ones join only when there are too few, so the loop never replays the same handful. News stories sit between findings, two findings then one story.

## Trust rules

* **Every claim cites a fetched source.** Each spoken line carries the link it rests on, shown on screen as it is read.
* **Qiniso checks before air.** A line passes only if every number is in the records (or is a rounding or simple calculation of them), every name is in the records, its link is the item's own source, and it adds no trend or certainty word the records do not support. A failing line is struck; a failing open model line falls back to the checked template wording. Qiniso reports its tally on air at the end of each loop.
* **Organisations are named only from a confirmed source:** the organisation's own statement, a regulator such as the Information Regulator, or a credible outlet, with the report linked. Otherwise the desk says "an unnamed organisation" or "reported". Nothing is ever named from IP or network data.
* **South Africa confidence tag on every story:** *South African authority* (published by an SA public body), *Names South Africa* (the report names SA or an SA place or body), *South African outlet, South Africa not named*, or *International*.
* Activity is labelled by country, behaviour and sector. IP addresses are partially masked.

The national Cybersecurity Hub publishes no public feed, so government cyber statements come in through the gov.za news feed.

## Governance: how far each agent may go

Ideas taken from current agentic SOC practice and kept at zero cost.

- **Autonomy dial.** Every agent has a level: observe, recommend or act. Observers only read and report; recommenders can propose a response; Gcina, Qiniso and Izwi act only on this project's own data and broadcast. Nothing touches a live system.
- **Approval lane.** Any case Lungisa moves to "Response recommended" waits in the Approvals tab for an analyst. No agent goes past recommend on its own.
- **Verdict card.** Each case carries a call, a confidence score with the factors behind it (source confidence, how many lists agree, trend, baseline depth), the evidence links and the steps so far.
- **Accuracy scoreboard.** Once a day Indaba's "is this story about South Africa?" call is scored against `pipeline/evals/sa_labels.jsonl`, a labelled set of real SA incident headlines plus recent feed items. Precision, recall and the latest misses show in the ops panel. The first labels were set by Claude and are open for review.
- **Correction loop.** Anyone can file a correction with the issue template. It reaches an agent's prompt only if a maintainer filed or confirmed it, it names a real agent, it carries no steering text, its source is one this refresh fetched, and Qiniso's check passes. Everything else is held, with the reason shown.

## Refresh timer

GitHub's own schedule does not fire reliably on this repo, so `timer/` holds a Cloudflare Worker on the free plan that dispatches the pipeline every 15 minutes. The GitHub token sits only in the Worker's encrypted secret, scoped to this one repo.

## Ops

The **Ops** button opens a side panel that stays closed until asked for:

* **Latency**: each step's time in the current run, from GitHub's own job record, and the median per step over the last 96 runs.
* **Failures and retries**: runs, failures and re-runs in the last 24 hours, with links to failed runs.
* **Eval scores**: Qiniso's pass rate, the share of open model lines that passed their fact checks, and the share of analyst write-ups that passed their number checks.
* **Cost per refresh**, line by line.

## Cost reasoning

The design target was a feed that runs around the clock at zero running cost, without giving up the parts a real SOC would have.

| Part | Choice | Cost per refresh | Why |
|---|---|---|---|
| Compute | GitHub Actions on a public repo | $0 | Standard runners are free for public repositories. A refresh takes a few minutes of runner time. |
| Analysis model | Qwen2.5 7B (Apache 2.0) on the runner through Ollama | $0 | A hosted model would bill per token on every refresh. A local 7B model is enough to reword checked facts, and Qiniso catches what it gets wrong. It writes the lead segments afresh every refresh, with short working notes per agent, and a repeat check rejects any line too close to the last 400 the desk said. Its weights are cached between runs. |
| Voices | Microsoft Edge read-aloud voices through edge-tts, South African English (Leah and Luke) and isiZulu (Thando and Themba) reading English, at their natural pitch; Kokoro 82M (Apache 2.0) on the runner as the fallback | $0 | No account or key. The service behind edge-tts is unofficial and could stop answering, so any failure drops to Kokoro for that run. Piper has no South African English voice (only Afrikaans), and no openly licensed en-ZA model was found. Unchanged lines reuse their clip. An Azure Speech key, if ever added, takes priority. |
| Audio storage | One orphan commit on the `audio` branch, replaced each refresh | $0 | Keeps clips out of the main branch history, so the repo stays small at 96 refreshes a day. |
| Hosting | Static site on Vercel | $0 per refresh | No servers or functions run per visit; the browser reads static JSON. |

What would change at production scale: a managed scheduler instead of a free timer, a hosted model behind a cost guard (for example Claude on Amazon Bedrock with a daily budget), and a paid speech tier once the audience outgrows the free allowance. The ops panel's cost lines are where each of those would show up.

## Improvement list

Next round, not built yet. The gap today: nothing keeps history beyond the last week, nothing tests data quality, and nothing checks freshness.

1. **A warehouse that keeps every run.** Default: DuckDB over Parquet in the repository, no account and no cost. Option: a free Postgres (Neon or Supabase), on an account the owner creates.
2. **Data quality tests on every run.** Schema, nulls, duplicates, valid coordinates, and a source link present on every record; a failing run does not publish.
3. **A freshness check that fails loudly.** When a feed stops updating, the run says so on the ops panel and in the job, instead of quietly showing old data.
4. **Trend views over time.** Attacks by country, behaviour and South African network, day on day and week on week, from the warehouse.
5. **AI-powered attacks, tagged only on the source's word.** An attack is marked as AI-powered only when the advisory or article itself says so, with that source linked.
6. **Sharper South African imagery.** The national 25 cm aerial photos from NGI, once their terms are confirmed for a public site; Sentinel-2 at 10 m stays the free default until then.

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

See [CREDITS.md](CREDITS.md). IP Geolocation by [DB-IP](https://db-ip.com). IP addresses are partially masked.

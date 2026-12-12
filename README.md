# Threat City Africa

An agent-run security operations centre for general threats to South Africa, rendered as a live 3D threat map. On every refresh, open source threat intelligence flows through a medallion data pipeline and a chain of ten SOC agents: ingestion, normalisation, enrichment, statistical spike detection, behavioural analytics, triage, case management, threat hunting, response and briefing. The result is presented as a narrated briefing with two voices, an anchor for the headlines and Martin on the analysis desk, with Johannesburg at the centre of the view.

Engineered by Martin Obi as a capability showpiece across data engineering, security operations, machine learning and generative AI.

## Capabilities

| # | Capability | Discipline | Status |
|---|---|---|---|
| 01 | Threat intelligence ingestion on a medallion architecture (bronze, silver, gold) | Data engineering | Live |
| 02 | Normalisation to OCSF, multi source correlation and geolocation enrichment | Data quality, threat intel fusion | Live |
| 03 | Spike detection per country: robust z score (median and MAD) against each country's rolling baseline | Machine learning | Live |
| 04 | Behavioural analytics on source addresses: multi vector sources, repeat offenders, city concentration | Behavioural analytics | Live |
| 05 | Risk based triage, most critical first, with an assessment, confidence and recommended action per finding | SOC operations | Live |
| 06 | Case management: cases open, move through triage, investigation, response and monitoring, and close on their own | Incident response | Live |
| 07 | AI assisted SOC analyst, retrieval grounded, on a local model or Claude on Amazon Bedrock | Generative AI | Planned |
| 08 | Securing the AI: prompt injection red teaming, guardrails and observability | AI security | Planned |

## Intelligence briefing

The console opens as a live briefing desk: a priority queue of the five highest risk threats, most critical first, a lower third that tracks the current item, a scrolling threat feed and a narrated briefing. The anchor reads each headline, the map flies into the city, then Martin reads what the analyst agents found. The narration is built from the live data by rules and statistics. On each finding card, an open language model (Qwen2.5 7B, run inside the pipeline job with Ollama) turns the agents' findings into a short analyst note; every number and every claim word in the note is checked against the agent findings and a note that fails is dropped, so the agents' own wording shows instead. Narration is pre-rendered in the pipeline: South African English neural voices (Azure AI Speech free tier) when a key is configured, otherwise Kokoro 82M, with the visitor's own South African device voice preferred over a non South African clip. It starts only when the visitor presses play, and captions are always shown.

The **SOC agents** panel shows what each agent did on the latest refresh, who it handed to, and the case queue with each case's history.

Activity is labelled by country, behaviour and sector. No company is named unless the incident is publicly confirmed, and every item links to its intelligence source.

## Architecture

```
Open source intel ──► bronze (raw Parquet) ──► silver (OCSF) ──► gold (JSON) ──► 3D console
 IP reputation, KEV     immutable, as ingested    normalised, enriched   analytics ready    Next.js, three.js
```

* **Pipeline** (`pipeline/`): Python, DuckDB, Polars and Parquet, scheduled every 15 minutes on GitHub Actions (the SANS ISC DShield feed is fetched at most hourly, as SANS asks). Each run publishes the gold layer to the console.
* **Console** (`web/`): Next.js, React Three Fiber, three-globe and postprocessing. Africa as a dot matrix, South Africa raised, threat flows into a Johannesburg sensor, and every indicator mapped to MITRE ATT&CK.
* **SOC agents** (`pipeline/threatcity/analyst.py`, `soc.py`): deterministic agents that run inside every pipeline refresh and write `events.json` analysis and `soc.json` (agent log and cases).

Full design: [docs/architecture.md](docs/architecture.md).

## Run locally

```bash
# pipeline: offline sample data, no internet needed after the first geolocation download
cd pipeline && pip install -e '.[dev]' && python -m threatcity.run --mode sample && pytest -q

# console
cd web && npm install && npm run dev
```

## Quality gates

Every push runs pipeline lint and tests, web type checks, unit tests and a production build, a secret scan, and a terminology check.

## Data and credits

See [CREDITS.md](CREDITS.md). IP addresses are partially masked.

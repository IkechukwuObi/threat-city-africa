# Threat City Africa

An AI driven Cyber Intelligence Centre for Africa, rendered as a live 3D threat map. Open source threat intelligence is ingested every 15 minutes, normalised through a medallion data pipeline, prioritised by risk score and presented as a narrated intelligence briefing, with Johannesburg at the centre of the view.

Engineered by Martin Obi as a capability showpiece across data engineering, security operations, machine learning and generative AI.

## Capabilities

| # | Capability | Discipline | Status |
|---|---|---|---|
| 01 | Threat intelligence ingestion on a medallion architecture (bronze, silver, gold) | Data engineering | Live |
| 02 | Normalisation to OCSF, multi source correlation and geolocation enrichment | Data quality, threat intel fusion | Live |
| 03 | Anomaly detection on surges by country and ATT&CK technique, with published precision and recall | Machine learning | In build |
| 04 | User and entity behaviour analytics (UEBA) on a simulated Johannesburg enterprise | Behavioural analytics | Planned |
| 05 | Risk based alert triage and prioritisation | SOC operations | Planned |
| 06 | Investigation and case management with MITRE ATT&CK attack graphs | Incident response | Planned |
| 07 | AI assisted SOC analyst, retrieval grounded, on a local model or Claude on Amazon Bedrock | Generative AI | Planned |
| 08 | Securing the AI: prompt injection red teaming, guardrails and observability | AI security | Planned |

## Intelligence briefing

The console opens as a live briefing desk: a priority queue of the five highest risk threats, a lower third that tracks the current item, a scrolling threat feed and a narrated briefing presented by Martin. Narration is scripted deterministically from the live data and spoken with the browser's own speech engine. It starts only when the visitor presses play, and captions are always shown.

Activity is labelled by country, behaviour and sector. No company is named unless the incident is publicly confirmed, and every item links to its intelligence source.

## Architecture

```
Open source intel ──► bronze (raw Parquet) ──► silver (OCSF) ──► gold (JSON) ──► 3D console
 IP reputation, KEV     immutable, as ingested    normalised, enriched   analytics ready    Next.js, three.js
```

* **Pipeline** (`pipeline/`): Python, DuckDB, Polars and Parquet, scheduled every 15 minutes on GitHub Actions (the SANS ISC DShield feed is fetched at most hourly, as SANS asks). Each run publishes the gold layer to the console.
* **Console** (`web/`): Next.js, React Three Fiber, three-globe and postprocessing. Africa as a dot matrix, South Africa raised, threat flows into a Johannesburg sensor, and every indicator mapped to MITRE ATT&CK.
* **AI analyst** (`analyst/`): a later milestone.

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

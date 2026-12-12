# Threat City Africa

An AI powered SIEM for Africa, in 3D. Real threat intelligence flows through a data pipeline, machine learning flags what is unusual, and an AI analyst explains it in plain words. Johannesburg sits at the heart of the view.

Built by Martin Obi as a portfolio piece across data engineering, machine learning, security operations and generative AI.

## What it shows

| Chapter | Skill | Status |
|---|---|---|
| 01 Ingest | Data engineering: 30 minute pipeline, bronze, silver and gold layers | Built |
| 02 Refine | Data quality: IP to country enrichment, OCSF schema, tests | Built |
| 03 Detect | Machine learning: spike detection with measured precision | In progress |
| 04 Behave | Behavioural analytics on a fictional Johannesburg company | Planned |
| 05 Triage | Risk scoring that turns alerts into a ranked list | Planned |
| 06 Investigate | Case management with a 3D attack graph and MITRE ATT&CK | Planned |
| 07 Ask | Gen AI analyst: local model in development, Claude on AWS Bedrock for the recorded tour | Planned |
| 08 Defend the AI | Prompt injection red teaming, guardrails and traces | Planned |

## How it works

```
Open feeds   ──► bronze (raw Parquet) ──► silver (OCSF shaped) ──► gold (JSON) ──► 3D view
 blocklists, KEV    as fetched              cleaned, enriched         small, served      Next.js, three.js
```

* **Pipeline** (`pipeline/`): Python, DuckDB, Polars and Parquet. Runs every 30 minutes on GitHub Actions and publishes the gold layer to the site.
* **View** (`web/`): Next.js, React Three Fiber, three-globe and postprocessing. Night lights Earth, Africa as a dot matrix, South Africa raised, attack arcs into a Johannesburg sensor.
* **Analyst** (`analyst/`): coming in a later milestone.

See [docs/architecture.md](docs/architecture.md) for the full design.

## Run it locally

```bash
# pipeline: offline sample data, no internet needed after the first geolocation download
cd pipeline && pip install -e '.[dev]' && python -m threatcity.run --mode sample && pytest -q

# view
cd web && npm install && npm run dev
```

## Quality gates

Every push runs: pipeline lint and tests, web type check, tests and build, a secret scan, and a word check that keeps banned terms out of the codebase.

## Data and credits

See [CREDITS.md](CREDITS.md). Attacking addresses are shown with the last part hidden.

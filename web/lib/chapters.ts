/**
 * The tour. Each chapter shows one skill. Narration is written in Martin's own voice,
 * in the first person. Chapters marked ready: false are still being built.
 */
export type Chapter = {
  id: string;
  n: string;
  title: string;
  skill: string;
  ready: boolean;
  narration: string;
  points: string[];
};

export const CHAPTERS: Chapter[] = [
  {
    id: 'ingest',
    n: '01',
    title: 'Threat intelligence ingestion',
    skill: 'Data engineering',
    ready: true,
    narration:
      "I'm Martin. Every 15 minutes this platform ingests open source threat intelligence: IP reputation feeds covering brute force, web application exploitation and mail server abuse, scanner telemetry from the SANS Internet Storm Center, and the CISA catalogue of vulnerabilities being exploited in the wild. Every indicator on the globe began as a raw record in one of those feeds.",
    points: [
      'Scheduled, serverless ingestion on GitHub Actions',
      'Medallion architecture: bronze for raw and immutable, silver for normalised, gold for analytics ready',
      'Silver normalised to OCSF, the open schema behind Amazon Security Lake',
      'Gold published as lightweight JSON and served from the edge',
    ],
  },
  {
    id: 'refine',
    n: '02',
    title: 'Normalisation and enrichment',
    skill: 'Data quality and threat intel fusion',
    ready: true,
    narration:
      'Feeds rarely agree on format. I normalise every indicator, correlate and de-duplicate across sources, enrich each IP with geolocation, and quarantine anything that fails validation. Every alert you see carries its provenance back to the original source.',
    points: [
      'Multi source correlation and de-duplication in DuckDB',
      'IP geolocation enrichment with DB-IP',
      'Schema validation: failed records are quarantined, never inferred',
      'Unit and end to end tests run in CI on every commit',
    ],
  },
  {
    id: 'detect',
    n: '03',
    title: 'Anomaly detection',
    skill: 'Machine learning',
    ready: false,
    narration:
      'Statistical and machine learning baselines that flag abnormal surges by country and ATT&CK technique, with precision and recall published.',
    points: [],
  },
  {
    id: 'behave',
    n: '04',
    title: 'User and entity behaviour analytics',
    skill: 'UEBA',
    ready: false,
    narration:
      'Behavioural baselines for a simulated Johannesburg enterprise, surfacing the deviations that signal account compromise and insider risk.',
    points: [],
  },
  {
    id: 'triage',
    n: '05',
    title: 'Risk based alert triage',
    skill: 'Alert prioritisation',
    ready: false,
    narration:
      'Severity, asset criticality and threat context combined into one risk score, so alert fatigue becomes a short, ranked queue an analyst can work.',
    points: [],
  },
  {
    id: 'investigate',
    n: '06',
    title: 'Investigation and case management',
    skill: 'Incident response',
    ready: false,
    narration: 'Every incident as an interactive attack graph, mapped technique by technique to MITRE ATT&CK.',
    points: [],
  },
  {
    id: 'ask',
    n: '07',
    title: 'AI assisted SOC analyst',
    skill: 'Generative AI',
    ready: false,
    narration:
      'A retrieval grounded AI analyst that answers in plain language and cites its evidence, running on a local model or Claude on Amazon Bedrock.',
    points: [],
  },
  {
    id: 'defend',
    n: '08',
    title: 'Securing the AI',
    skill: 'LLM red teaming',
    ready: false,
    narration:
      'Adversarial testing of the AI analyst against prompt injection and data exfiltration, with guardrails and full observability.',
    points: [],
  },
];

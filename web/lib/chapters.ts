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
    title: 'Ingest',
    skill: 'Data engineering',
    ready: true,
    narration:
      "I'm Martin. Every 30 minutes, my pipeline pulls real threat intelligence: thousands of addresses caught brute forcing logins, attacking websites and abusing mail servers, plus every vulnerability attackers are known to be exploiting right now. Each light you see started as a raw record.",
    points: [
      'Runs every 30 minutes on GitHub Actions, no servers to run',
      'Raw feeds land untouched in a bronze layer',
      'Cleaned into a silver layer shaped like OCSF, the schema AWS Security Lake uses',
      'Gold layer serves this view as small JSON files',
    ],
  },
  {
    id: 'refine',
    n: '02',
    title: 'Refine',
    skill: 'Data quality and enrichment',
    ready: true,
    narration:
      "Raw data lies. Addresses arrive zero padded, some don't map to anywhere, feeds change shape. I clean them, place each address in a country, and test the pipeline every time it changes, so the picture you see can be trusted.",
    points: [
      'IP to country enrichment with DB-IP, joined in DuckDB',
      'Bad rows rejected, not guessed',
      'Unit and end to end tests on every push',
      'Parquet files, columnar and cheap to query',
    ],
  },
  {
    id: 'detect',
    n: '03',
    title: 'Detect',
    skill: 'Machine learning',
    ready: false,
    narration: 'Machine learning that flags unusual spikes, with its precision measured and published.',
    points: [],
  },
  {
    id: 'behave',
    n: '04',
    title: 'Behave',
    skill: 'Behavioural analytics',
    ready: false,
    narration: 'A fictional Johannesburg company, and the user behaviour that gives an attacker away.',
    points: [],
  },
  {
    id: 'triage',
    n: '05',
    title: 'Triage',
    skill: 'Triage and risk scoring',
    ready: false,
    narration: 'Hundreds of alerts become a short, ranked list a person can act on.',
    points: [],
  },
  {
    id: 'investigate',
    n: '06',
    title: 'Investigate',
    skill: 'Case management',
    ready: false,
    narration: 'Each case as a 3D attack graph, mapped to MITRE ATT&CK.',
    points: [],
  },
  {
    id: 'ask',
    n: '07',
    title: 'Ask',
    skill: 'Gen AI analyst',
    ready: false,
    narration: 'An AI analyst that answers from the data, cites it, and runs locally or on AWS Bedrock.',
    points: [],
  },
  {
    id: 'defend',
    n: '08',
    title: 'Defend the AI',
    skill: 'AI security',
    ready: false,
    narration: 'Red teaming the analyst against prompt injection, with guardrails and traces.',
    points: [],
  },
];

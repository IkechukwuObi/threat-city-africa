import type { Latest, ThreatEvent } from './types';

/** Scripts for the live desk. Martin reads them in the first person; the words come from the live data. */

const THE = new Set([
  'United States of America',
  'United Kingdom',
  'Netherlands',
  'Philippines',
  'United Arab Emirates',
  'Czech Republic',
  'Dominican Republic',
  'Russian Federation',
  'Central African Republic',
  'Democratic Republic of the Congo',
  'Republic of the Congo',
  'Gambia',
  'Bahamas',
  'Maldives',
  'Seychelles',
  'Comoros',
]);

const ORDINAL = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

export function countryPhrase(name: string | null): string {
  if (!name) return 'around the world';
  const short = name === 'United States of America' ? 'United States' : name;
  return THE.has(name) ? `the ${short}` : short;
}

/** Round big numbers the way a presenter would say them. */
export function spoken(n: number): string {
  if (!Number.isFinite(n)) return '';
  if (n < 1000) return String(Math.round(n));
  if (n < 10000) return n.toLocaleString('en-ZA').replace(/\s/g, ',');
  if (n < 1_000_000) return `about ${Math.round(n / 1000)} thousand`;
  return `about ${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')} million`;
}

export function greeting(now: Date = new Date()): string {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Africa/Johannesburg' }).format(now),
  );
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

const FLAW = /\b(Improper|Missing|Incorrect|Insufficient|Uncontrolled|Unrestricted|Unspecified|Authorization|Authentication|Use[- ]After[- ]Free|Out[- ]of[- ]Bounds|Heap|Stack|Buffer|Command|Code Injection|SQL|Cross[- ]Site|Path|Deserialization|Server[- ]Side|OS Command|Integer|Type Confusion|Race|Hard[- ]coded|Exposure|Privilege|Memory|Arbitrary)\b.*?(?= Vulnerability|$)/;

/** "CVE-...: Vendor Product Improper Thing Vulnerability. CISA ..." -> "improper thing" */
export function flawPhrase(detail: string): string | null {
  const body = detail.split('. CISA')[0].replace(/^CVE-[\d-]+:\s*/, '');
  const m = body.match(FLAW);
  if (!m) return null;
  return m[0].trim().toLowerCase().replace(/\bos\b/, 'O S').replace(/\bsql\b/, 'S Q L');
}

function daysAgo(iso: string, now: Date): string {
  const d = Math.round((now.getTime() - new Date(iso).getTime()) / 86_400_000);
  if (d <= 0) return 'today';
  if (d === 1) return 'yesterday';
  return `${ORDINAL[d - 1] ?? d} days ago`;
}

/** The body of a story, without the "story one" lead. */
export function storyBody(e: ThreatEvent, now: Date = new Date()): string[] {
  const cat = e.category.toLowerCase().replace('ssh', 'S S H');
  const where = countryPhrase(e.country);
  switch (e.kind) {
    case 'wave':
      return [
        `A ${cat} wave out of ${where}.`,
        `${spoken(e.metric ?? 0)} addresses there were caught on ${cat} in the latest block lists.`,
      ];
    case 'home':
      return [
        `Closer to home: ${spoken(e.metric ?? 0)} attack sources are sitting inside South Africa right now.`,
        `Most were caught on ${cat}. These are local machines that need cleaning up.`,
      ];
    case 'network': {
      const owner = e.title.replace(/ network scanning hard$/, '');
      const who = owner === 'An unnamed' ? 'An unnamed network' : `The ${owner} network`;
      return [
        `${who} is scanning hard.`,
        `Sensors at the SANS Internet Storm Center logged ${spoken(e.metric ?? 0)} attacks from one of its address blocks in ${where}.`,
      ];
    }
    case 'exploited': {
      const product = e.title.replace(/ under active attack$/, '');
      const flaw = flawPhrase(e.detail);
      return [
        `${product} is under active attack.`,
        flaw ? `It is ${/^[aeiou]/.test(flaw) ? 'an' : 'a'} ${flaw} flaw.` : '',
        `The US cyber agency, CISA, added it to its known exploited list ${daysAgo(e.observed_at, now)}. If you run it, patch now.`,
      ].filter(Boolean);
    }
  }
}

export function storyScript(e: ThreatEvent, n: number, now: Date = new Date()): string[] {
  const lead = n === 1 && e.severity === 'critical' ? 'Breaking. Story one.' : `Story ${ORDINAL[n - 1] ?? n}.`;
  return [`${lead} ${e.severity === 'critical' ? 'Critical.' : e.severity === 'high' ? 'High.' : ''}`.trim(), ...storyBody(e, now)];
}

export function introScript(data: Latest, stories: number, now: Date = new Date()): string[] {
  const t = data.totals;
  return [
    `${greeting(now)} from Johannesburg. I'm Martin, and this is Threat City Africa, live.`,
    `In the last 24 hours my pipeline tracked ${spoken(t.sources)} attack sources across ${t.countries} countries.`,
    `${spoken(t.za_sources)} of them are inside South Africa.`,
    `Here are the top ${ORDINAL[stories - 1] ?? stories} stories right now.`,
  ];
}

export function outroScript(): string[] {
  return [
    "That's the top five.",
    'The feed refreshes every 30 minutes. Pick any light on the globe, and I will talk you through it.',
  ];
}

export function cardScript(e: ThreatEvent, now: Date = new Date()): string[] {
  return [...storyBody(e, now), `The source is the ${e.source_name}. The link is on screen.`];
}

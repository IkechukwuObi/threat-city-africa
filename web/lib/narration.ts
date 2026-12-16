import { categoryLabel } from './events';
import type { ThreatEvent } from './types';

/** Spoken lines built on the site from the live data: a finding's card, and the fallback headline when the desk file has not loaded. The desk itself comes from the pipeline (see desk.ts). */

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

/** Round numbers the way a presenter would say them (this also lets recorded lines be reused between refreshes). */
export function spoken(n: number): string {
  if (!Number.isFinite(n)) return '';
  if (n < 100) return String(Math.round(n));
  if (n < 1000) return Math.round(n / 10) * 10 === n ? String(n) : `about ${Math.round(n / 10) * 10}`;
  if (n < 10000) {
    const r = Math.round(n / 100) * 100;
    return `${r === n ? '' : 'about '}${r.toLocaleString('en-ZA').replace(/\s/g, ',')}`;
  }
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

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The body of a briefing item, without the priority lead. */
export function storyBody(e: ThreatEvent, now: Date = new Date()): string[] {
  const cat = categoryLabel(e.category).toLowerCase().replace('ssh', 'SSH');
  const art = /^(SSH|[aeiou])/.test(cat) ? 'An' : 'A';
  const where = countryPhrase(e.country);
  switch (e.kind) {
    case 'breach':
      return [`${e.title}.`, `Reported by ${(e as ThreatEvent & { outlets?: string[] }).outlets?.join(', ') ?? e.source_name}.`];
    case 'wave':
      return [
        `${art} ${cat} surge originating in ${where}.`,
        `${cap(spoken(e.metric ?? 0))} malicious IP addresses there were flagged for ${cat} in this intelligence cycle.`,
      ];
    case 'home':
      return [
        `Local exposure: ${spoken(e.metric ?? 0)} South African IP addresses are flagged for malicious activity.`,
        `The leading behaviour is ${cat}. These are likely compromised hosts, and a priority for ISP and CSIRT remediation.`,
      ];
    case 'network': {
      return [
        `Reconnaissance activity from hosting infrastructure in ${where}.`,
        `SANS Internet Storm Center sensors recorded ${spoken(e.metric ?? 0)} hostile connections from address ranges in ${where}.`,
      ];
    }
    case 'exploited': {
      const product = e.title.replace(/ under active exploitation$/, '');
      const flaw = flawPhrase(e.detail);
      return [
        `${product} is under active exploitation.`,
        flaw ? `The weakness is ${/^[aeiou]/.test(flaw) ? 'an' : 'a'} ${flaw} flaw.` : '',
        `CISA added it to the Known Exploited Vulnerabilities catalogue ${daysAgo(e.observed_at, now)}. Organisations running it should patch as a priority.`,
      ].filter(Boolean);
    }
  }
}

export function storyScript(e: ThreatEvent, n: number, now: Date = new Date()): string[] {
  const lead = n === 1 && e.severity === 'critical' ? 'Breaking. Priority one.' : `Priority ${ORDINAL[n - 1] ?? n}.`;
  const sev = e.severity === 'critical' ? 'Critical.' : e.severity === 'high' ? 'High.' : 'Advisory.';
  return [`${lead} ${sev}`, ...storyBody(e, now)];
}

export function cardScript(e: ThreatEvent, now: Date = new Date()): string[] {
  return [...storyBody(e, now), `Intelligence source: ${e.source_name}. The reference is on screen.`];
}

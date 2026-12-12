import type { Events, Severity, ThreatEvent } from './types';

export const SEVERITY_COLOR: Record<Severity, string> = {
  critical: '#ff3b5c',
  high: '#ffb020',
  medium: '#4fd8ff',
};

export const KIND_LABEL: Record<ThreatEvent['kind'], string> = {
  wave: 'Threat surge',
  home: 'Local exposure',
  network: 'Reconnaissance',
  exploited: 'Known exploited vulnerability',
};

/** The headline events in order, skipping any id that is missing from the list. */
export function headlineEvents(ev: Events | null): ThreatEvent[] {
  if (!ev) return [];
  const byId = new Map(ev.events.map((e) => [e.id, e]));
  return ev.headline.map((id) => byId.get(id)).filter((e): e is ThreatEvent => !!e);
}

export function place(e: ThreatEvent): string {
  return e.global ? 'Global' : (e.country ?? 'Unknown');
}

/** Only https links to the sources the pipeline reads may leave the page. */
const ALLOWED_HOSTS = [
  'lists.blocklist.de',
  'www.blocklist.de',
  'rules.emergingthreats.net',
  'feeds.dshield.org',
  'isc.sans.edu',
  'nvd.nist.gov',
  'www.cisa.gov',
];

export function safeSourceUrl(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && ALLOWED_HOSTS.includes(u.hostname) ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Professional names for the behaviour each block list records. Keys are the pipeline's finding categories. */
export const CATEGORY_LABEL: Record<string, string> = {
  'SSH brute force': 'SSH brute force',
  'Login brute force': 'Credential brute force',
  'Web attack': 'Web application exploitation',
  'Mail abuse': 'Mail server abuse',
  'Compromised host': 'Compromised host activity',
  Scanning: 'Network reconnaissance',
  'Exploited vulnerability': 'Vulnerability exploitation',
};

export const categoryLabel = (c: string) => CATEGORY_LABEL[c] ?? c;

import { describe, expect, it } from 'vitest';
import { headlineEvents, place, safeSourceUrl } from './events';
import type { Events, ThreatEvent } from './types';

const base: ThreatEvent = {
  id: 'a', kind: 'wave', score: 80, severity: 'high', title: 't', detail: 'd', category: 'c', technique: 'T1110',
  country: 'Russia', iso2: 'RU', lat: 1, lng: 2, global: false, metric: 3, source_name: 's',
  source_url: 'https://lists.blocklist.de/lists/ssh.txt', observed_at: '2026-12-12T07:00:00+00:00',
};

describe('events', () => {
  it('keeps headline order and drops missing ids', () => {
    const ev: Events = { generated_at: '', headline: ['b', 'x', 'a'], events: [base, { ...base, id: 'b' }] };
    expect(headlineEvents(ev).map((e) => e.id)).toEqual(['b', 'a']);
  });
  it('labels global events', () => {
    expect(place({ ...base, global: true, country: null })).toBe('Global');
    expect(place(base)).toBe('Russia');
  });
  it('only lets known https sources through', () => {
    expect(safeSourceUrl('https://nvd.nist.gov/vuln/detail/CVE-2026-1')).toContain('nvd.nist.gov');
    expect(safeSourceUrl('http://nvd.nist.gov/x')).toBeNull();
    expect(safeSourceUrl('https://evil.example/x')).toBeNull();
    expect(safeSourceUrl('javascript:alert(1)')).toBeNull();
  });
});

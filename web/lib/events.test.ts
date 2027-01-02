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
    const ev: Events = { generated_at: '', headline: ['b', 'x', 'a'], events: [base, { ...base, id: 'b', title: 'u' }] };
    expect(headlineEvents(ev).map((e) => e.id)).toEqual(['b', 'a']);
  });
  it('shows each story once and puts exploited flaws ahead of blocklist counts', () => {
    const flaw = { ...base, kind: 'exploited' as const, title: 'Acronis Backup under active exploitation' };
    const ev: Events = { generated_at: '', headline: ['a', 'f1', 'f2'], events: [base, { ...flaw, id: 'f1' }, { ...flaw, id: 'f2' }, { ...flaw, id: 'm', title: 'Mitel MiCollab under active exploitation' }, { ...flaw, id: 'm2', title: 'Mitel MiVoice under active exploitation' }, { ...base, id: 'za', kind: 'breach' as const, severity: 'medium' as const, title: 'Retailer breach', country: 'South Africa', iso2: 'ZA' }] };
    expect(headlineEvents(ev).map((e) => e.id)).toEqual(['za', 'f1', 'm']);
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

import { southAfricanVoice } from './voice';

describe('southAfricanVoice', () => {
  const v = (name: string, lang: string) => ({ name, lang }) as SpeechSynthesisVoice;
  it('prefers a male South African voice and ignores other English voices', () => {
    const list = [v('Microsoft Sonia Online (Natural) - English (United Kingdom)', 'en-GB'), v('Microsoft Leah Online (Natural) - English (South Africa)', 'en-ZA'), v('Microsoft Luke Online (Natural) - English (South Africa)', 'en-ZA')];
    expect(southAfricanVoice(list)?.name).toContain('Luke');
    expect(southAfricanVoice(list.slice(0, 2))?.name).toContain('Leah');
    expect(southAfricanVoice(list.slice(0, 1))).toBeNull();
  });
});

describe('briefing order', () => {
  it('always opens with the most critical finding', async () => {
    const { headlineEvents } = await import('./events');
    const mk = (id: string, severity: string, score: number) => ({ id, severity, score }) as unknown as import('./types').ThreatEvent;
    const ev = { generated_at: '', headline: ['a', 'b', 'c'], events: [mk('a', 'high', 78), mk('b', 'critical', 86), mk('c', 'critical', 95)] };
    expect(headlineEvents(ev).map((e) => e.id)).toEqual(['c', 'b', 'a']);
  });
});

describe('line timeout', () => {
  it('gives longer lines more time but never stalls', async () => {
    const { lineBudgetMs } = await import('./voice');
    expect(lineBudgetMs('Short line.')).toBeLessThan(lineBudgetMs('A much longer line with many more words in it to read aloud.'));
  });
});

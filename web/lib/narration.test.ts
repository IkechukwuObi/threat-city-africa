import { describe, expect, it } from 'vitest';
import { countryPhrase, flawPhrase, greeting, introScript, spoken, segmentCues, storyScript } from './narration';
import type { Latest, ThreatEvent } from './types';

const base: ThreatEvent = {
  id: 'x',
  kind: 'wave',
  score: 88,
  severity: 'critical',
  title: 'Web application exploitation surge from United States of America',
  detail: '',
  category: 'Web attack',
  technique: 'T1190',
  country: 'United States of America',
  iso2: 'US',
  lat: 1,
  lng: 2,
  global: false,
  metric: 4273,
  source_name: 'blocklist.de web attack list',
  source_url: 'https://lists.blocklist.de/lists/apache.txt',
  observed_at: '2026-12-12T09:00:00+00:00',
};

describe('narration', () => {
  it('says countries the way people do', () => {
    expect(countryPhrase('United States of America')).toBe('the United States');
    expect(countryPhrase('South Africa')).toBe('South Africa');
    expect(countryPhrase(null)).toBe('around the world');
  });
  it('rounds big numbers', () => {
    expect(spoken(353)).toBe('about 350');
    expect(spoken(42)).toBe('42');
    expect(spoken(4271)).toBe('about 4,300');
    expect(spoken(22345)).toBe('about 22 thousand');
    expect(spoken(1_250_000)).toBe('about 1.3 million');
  });
  it('greets by Johannesburg time', () => {
    expect(greeting(new Date('2026-12-12T06:00:00Z'))).toBe('Good morning');
    expect(greeting(new Date('2026-12-12T17:00:00Z'))).toBe('Good evening');
  });
  it('pulls the flaw out of a KEV line', () => {
    expect(
      flawPhrase(
        'CVE-2026-1: JetBrains TeamCity Authorization Bypass Through User-Controlled Key Vulnerability. CISA added it',
      ),
    ).toBe('authorization bypass through user-controlled key');
  });
  it('leads the first critical story as breaking, with no codes read out', () => {
    const lines = storyScript(base, 1, new Date('2026-12-12T10:00:00Z'));
    expect(lines[0]).toBe('Breaking. Priority one. Critical.');
    expect(lines.join(' ')).toContain('the United States');
    expect(lines.join(' ')).toContain('web application exploitation');
    expect(lines.join(' ')).not.toMatch(/T1190|https?:/);
  });
  it('starts every line with a capital and uses an before SSH', () => {
    const lines = storyScript({ ...base, category: 'SSH brute force' }, 2, new Date('2026-12-12T10:00:00Z'));
    expect(lines[1]).toMatch(/^An SSH brute force surge/);
    for (const l of lines) expect(l).toMatch(/^[A-Z0-9]/);
  });
  it('reads an exploited flaw with how long ago CISA added it', () => {
    const e: ThreatEvent = {
      ...base,
      kind: 'exploited',
      title: 'Vite under active exploitation',
      detail: 'CVE-2026-2: Vite Improper Encoding or Escaping of Output Vulnerability. CISA added it',
      global: true,
      observed_at: '2026-12-11T00:00:00+00:00',
    };
    const text = storyScript(e, 2, new Date('2026-12-12T10:00:00Z')).join(' ');
    expect(text).toContain('Priority two.');
    expect(text).toContain('an improper encoding or escaping of output flaw');
    expect(text).toContain('yesterday');
    expect(text).not.toContain('CVE');
  });
  it('names no company behind a scanning range', () => {
    const e: ThreatEvent = { ...base, kind: 'network', title: 'Reconnaissance surge from hosting infrastructure in Brazil', country: 'Brazil' };
    const text = storyScript(e, 3, new Date('2026-12-12T10:00:00Z')).join(' ');
    expect(text).toContain('hosting infrastructure in Brazil');
    expect(text).toContain('Priority three.');
  });
  it('opens with the totals', () => {
    const data = { totals: { sources: 22345, countries: 165, za_sources: 106 } } as unknown as Latest;
    const d = { ...data, categories: [{ category: 'SSH brute force' }, { category: 'Web attack' }] } as unknown as Latest;
    const lines = introScript(d, 3, new Date('2026-12-12T18:00:00Z'), undefined, ['Gauteng', 'the Western Cape', 'KwaZulu-Natal']);
    expect(lines[0]).toBe('Good evening, and welcome to Threat City Africa, your live cyber intelligence briefing from Johannesburg.');
    expect(lines[1]).toContain('Martin');
    expect(lines[2]).toBe(
      "Tonight we're tracking suspicious activity across Gauteng, the Western Cape and KwaZulu-Natal, with SSH brute force and web application exploitation still leading the queue.",
    );
    expect(lines.join(' ')).toContain('flagged three priority threats, most critical first');
  });

  it('gives the anchor the headline and Martin the analysis, each line tagged with its agent', () => {
    const e = {
      id: 'wave-ng-web-attack', kind: 'wave', severity: 'critical', score: 88, category: 'Web attack', country: 'Nigeria', metric: 120,
      observed_at: '2026-12-12T10:00:00Z', title: 't', detail: '', global: false,
      analysis: { signals: [], trend: 'spike', z: 4, assessment: '', confidence: 'medium', action: '', lines: ['My read: a genuine spike.'], speakers: ['Anomaly agent'] },
    } as unknown as ThreatEvent;
    const cues = segmentCues(e, 1, new Date('2026-12-12T10:05:00Z'));
    expect(cues[0]).toEqual({ text: 'Breaking. Priority one. Critical.', voice: 'anchor', agent: 'Briefing agent' });
    expect(cues[cues.length - 1]).toEqual({ text: 'My read: a genuine spike.', voice: 'analyst', agent: 'Anomaly agent' });
  });
});

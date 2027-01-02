import { describe, expect, it } from 'vitest';
import { caseScript, caseScripts, checkScripts, nearDuplicates, similarity } from './narrate';

const wave = (id: string, place: string, metric: number) => ({
  id, title: `Mail server abuse: listed addresses in ${place}`, severity: 'medium', state: 'Monitoring', score: 40, place, metric, trend: 'steady', event_id: `wave-${place}`,
  verdict: { action: `Block the addresses on the blocklist.de mail list at your firewall; it held ${metric} addresses from ${place} this refresh.`, factors: ['Analyst agents rate this high confidence (80 percent)', `Michelle, behaviour: 0 percent of ${metric} addresses sit on more than one attack list`, 'Craig, baseline: steady against the recent baseline'], evidence: [{ label: 'Raw feed: blocklist.de mail list' }] },
});

describe('case narration', () => {
  it('writes each case from its own facts, in the agents own voices', () => {
    const s = caseScript(wave('TC-1', 'India', 437));
    const text = s.map((x) => x.text).join(' ');
    expect(text).toContain('437');
    expect(text).toContain('India');
    expect(s[0].agent).toBe('Thandi');
    expect(s.at(-1)!.text).toMatch(/^For the business:/);
    expect(s.some((x) => x.agent === 'Michelle' && /None of the 437/.test(x.text))).toBe(true);
    expect(text).not.toMatch(/https?:|undefined|null|Case TC-/);
  });
  it('gives same-kind cases different wording, so they never read alike', () => {
    const cases = ['India', 'Brazil', 'Russia', 'China', 'Kenya', 'Nigeria'].map((p, i) => wave(`TC-${i}`, p, 400 + i * 37));
    const scripts = [...caseScripts(cases).values()].map((s) => s.map((x) => x.text).join(' '));
    expect(new Set(scripts.map((s) => s.split(':')[0].split(' ').slice(0, 3).join(' '))).size).toBeGreaterThan(1);
    expect(nearDuplicates(cases)).toEqual([]);
  });
  it('catches two open cases for the same story', () => {
    const a = wave('TC-1', 'India', 437);
    const b = { ...wave('TC-2', 'India', 437) };
    const f = checkScripts({ cases: [a, b] });
    expect(f[0].ok).toBe(false);
    expect(f[0].finding).toContain('TC-1 = TC-2');
    expect(similarity('a b c d e', 'a b c d e')).toBe(1);
  });
  it('repairs two news cases that would read alike (2 Jan: TC-20261229-023 and TC-20261230-007 at 67 percent)', () => {
    const news = (id: string, title: string, outlet: string) => ({
      id, title, severity: 'medium', state: 'Triaged', score: 70, place: 'South Africa', metric: 1, event_id: `breach-${id}`,
      next_step: 'Investigate only when new evidence arrives: a second outlet, an official notice or a higher severity.',
      verdict: { call: 'Reported breach, one source so far', action: 'If you are a customer of the organisation named, change your password there and watch for phishing that uses the leak.', factors: [`Reported by 1 outlet: ${outlet}`] },
      thread: [{ agent: 'Lerato', text: `${outlet} reports a breach: ${title}.` }, { agent: 'Kagiso', text: 'Scored 70, medium. One outlet so far, so it stays capped until a second source confirms it.' }],
    });
    const cases = [
      news('TC-20261229-023', "Transnet breach raises alarm over security of SA's critical infrastructure", 'IOL'),
      news('TC-20261230-007', 'Major South African wealth manager warns customers after data breach exposes ID and phone numers', 'MyBroadband'),
      news('TC-20261229-021', 'Sportsman’s Warehouse data breach highlights cybersecurity risks for retailers', 'IOL'),
      news('TC-20261229-024', 'Pick n Pay restores online shopping after data breach affecting 34 customers', 'IOL'),
      news('TC-20270101-005', 'Nine in 10 SA organisations hit by cyber attacks as IT teams flag culture gaps', 'IOL'),
      news('TC-20261222-001', 'Absa says stockbroking outage not a response to cyberattack', 'TechCentral'),
    ];
    expect(nearDuplicates(cases)).toEqual([]);
    expect(checkScripts({ cases })[1].ok).toBe(true);
  });
});

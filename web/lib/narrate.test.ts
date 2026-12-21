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
});

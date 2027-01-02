import { describe, expect, it } from 'vitest';
import { apply, check, due, factsKey, stepsClaimed, tidy, write, type Cache } from './caseNotes';

const finding = {
  id: 'breach-1', kind: 'finding', severity: 'high', title: 'Blackboard takes its learning platform offline worldwide over security incident', place: 'Global',
  lines: [
    { agent: 'anchor', text: 'Blackboard took its learning platform offline worldwide after a security incident, cutting off universities, reported by DataBreaches.net.', cite: { label: 'DataBreaches.net', url: 'https://databreaches.net/x' } },
    { agent: 'marshal', text: 'Recommended: If Blackboard holds your data, ask Blackboard what of yours was exposed.' },
  ],
};
const kev = {
  id: 'kev-1', kind: 'finding', severity: 'high', title: 'SonicWall SMA1000 Appliances under active exploitation', place: 'Global',
  lines: [
    { agent: 'anchor', text: 'CISA lists SonicWall SMA1000 Appliances as exploited in attacks; NVD lists versions before 12.4.3 as affected (CVE-2026-152654).' },
    { agent: 'marshal', text: 'Recommended: Upgrade SonicWall SMA1000 Appliances to a fixed release.' },
  ],
};
const desk = () => ({ segments: [structuredClone(finding), structuredClone(kev)] });
const empty = (): Cache => ({ entries: {}, history: [] });
const f = (seg: typeof kev, i: number) => `${seg.lines[i].text} ${seg.title} ${seg.place}`;

describe('fact check', () => {
  it('refuses the steps nobody took that the Groq trial wrote', () => {
    expect(check('Sipho, initiated containment on the SonicWall appliances.', f(kev, 1)).why).toMatch(/step nobody took: initiated/);
    expect(check('We have blocked the SonicWall addresses at the firewall.', f(kev, 1)).why).toMatch(/step nobody took/);
    expect(check('Johan is isolating the affected appliances right now.', f(kev, 1)).why).toMatch(/step nobody took: isolating/);
    expect(check('Patching is under way across SonicWall SMA1000 Appliances.', f(kev, 1)).why).toMatch(/step nobody took/);
    expect(check('The SonicWall SMA1000 Appliances were patched overnight.', f(kev, 1)).why).toMatch(/step nobody took: patched/);
  });
  it('lets a recommendation stay a recommendation', () => {
    expect(check('My advice is simple: upgrade your SonicWall SMA1000 Appliances to a fixed release.', f(kev, 1)).text).toBeTruthy();
    expect(check('Johan recommends upgrading SonicWall SMA1000 Appliances to a fixed release.', f(kev, 1)).text).toBeTruthy();
  });
  it('allows a step the facts do state', () => {
    expect(stepsClaimed('Blackboard took the platform offline.', f(finding as never, 0))).toEqual([]);
  });
  it('refuses numbers, claims and names the facts do not hold', () => {
    expect(check('About 4,000 universities were cut off by Blackboard.', f(finding as never, 0)).why).toMatch(/numbers/);
    expect(check('Blackboard was hit by ransomware, cutting off universities.', f(finding as never, 0)).why).toMatch(/claims/);
    expect(check('Blackboard and Moodle both went offline worldwide.', f(finding as never, 0)).why).toMatch(/names not in the facts: Moodle/);
  });
  it('refuses banned words, links and long lines', () => {
    expect(check('This is only a simulation of Blackboard going offline.', f(finding as never, 0)).text).toBeNull();
    expect(check('See https://databreaches.net for Blackboard.', f(finding as never, 0)).text).toBeNull();
    expect(check('One. Two. Three.', 'One Two Three').why).toBe('too long');
  });
  it('refuses numbers written as words, which the digit check would miss', () => {
    expect(check('Around fifty thousand universities lost Blackboard worldwide.', f(finding as never, 0)).why).toMatch(/numbers written as words: fifty, thousand/);
  });
  it('refuses a line that changes what a version number means', () => {
    expect(check('Upgrade SonicWall SMA1000 Appliances to a version newer than 12.4.3.', f(kev, 0)).why).toMatch(/changes what the numbers mean: newer/);
    expect(check('NVD lists versions before 12.4.3 of SonicWall SMA1000 Appliances as affected.', f(kev, 0)).text).toBeTruthy();
  });
  it('turns non breaking hyphens into plain ones', () => {
    expect(tidy('An AI\u2011assisted attack.')).toBe('An AI-assisted attack.');
  });
  it('turns dashes into commas', () => {
    expect(tidy('blackboard is offline \u2013 universities are cut off.')).toBe('Blackboard is offline, universities are cut off.');
  });
});

describe('writing and applying', () => {
  const good = JSON.stringify({ segments: [
    { id: 'breach-1', lines: [
      { agent: 'anchor', text: 'Universities lost Blackboard today: the learning platform went offline worldwide after a security incident, says DataBreaches.net.', notes: ['Read the DataBreaches.net report.'] },
      { agent: 'marshal', text: 'We have contained the exposure for Blackboard customers.', notes: [] },
    ] },
    { id: 'kev-1', lines: [
      { agent: 'anchor', text: 'CISA says SonicWall SMA1000 Appliances are being exploited, and NVD lists versions before 12.4.3 as affected.', notes: ['Matched CVE-2026-152654 to the CISA list.'] },
      { agent: 'marshal', text: 'If you run SonicWall SMA1000 Appliances, upgrade to a fixed release today.', notes: [] },
    ] },
  ] });
  const retryOk = JSON.stringify({ segments: [{ id: 'breach-1', lines: [
    { agent: 'anchor', text: 'x' },
    { agent: 'marshal', text: 'If Blackboard holds your data, ask Blackboard what of yours was exposed.', notes: [] },
  ] }] });

  it('keeps passing lines, retries the rejected one once, and puts the template in was', async () => {
    const calls: boolean[] = [];
    const ask = async (_s: string, _p: string, retry: boolean) => { calls.push(retry); return retry ? retryOk : good; };
    const now = new Date('2026-12-29T11:00:00Z');
    const d = desk();
    const cache = await write(d, empty(), ask, now);
    expect(calls).toEqual([false, true]);
    expect(cache.stats).toMatchObject({ tried: 4, passed: 4, steps_blocked: 1, calls: 2 });
    const out = apply(d, cache);
    expect(out.segments[0].lines[1].text).toMatch(/^If Blackboard holds your data/);
    expect(out.segments[0].lines[1].was).toMatch(/^Recommended:/);
    expect(out.segments[0].lines[0].cite.url).toBe('https://databreaches.net/x');
    expect(out.segments[0].fresh).toBe(true);
    expect(out.ai).toMatchObject({ segments: 2, at: now.toISOString() });
    expect(JSON.stringify(out)).not.toMatch(/contained/);
  });

  it('keeps the template when every try fails, and asks again only when facts change or after an hour', async () => {
    const d = desk();
    const cache = await write(d, empty(), async () => 'not json', new Date('2026-12-29T11:00:00Z'));
    expect(apply(d, cache).ai).toBeNull();
    expect(d.segments[0].lines[0].text).toBe(finding.lines[0].text);

    const ok = await write(desk(), empty(), async () => good, new Date('2026-12-29T11:00:00Z'));
    expect(due(desk(), ok, new Date('2026-12-29T11:30:00Z')).length).toBe(0);
    expect(due(desk(), ok, new Date('2026-12-29T12:01:00Z')).length).toBe(2);
    const changed = desk();
    changed.segments[1].title = 'SonicWall SMA1000 under attack';
    expect(due(changed, ok, new Date('2026-12-29T11:30:00Z')).map((s: { id: string }) => s.id)).toEqual(['kev-1']);
    expect(factsKey(changed.segments[1])).not.toBe(factsKey(kev));
  });

  it('stops calling at the daily cap and keeps the last wording', async () => {
    let calls = 0;
    const cache = await write(desk(), { entries: {}, history: [], daily: { day: '2026-12-29', calls: 48 } }, async () => { calls++; return good; }, new Date('2026-12-29T11:00:00Z'));
    expect(calls).toBe(0);
    expect(cache.stats?.error).toMatch(/daily cap/);
    const next = await write(desk(), { entries: {}, history: [], daily: { day: '2026-12-28', calls: 48 } }, async () => { calls++; return good; }, new Date('2026-12-29T11:00:00Z'));
    expect(calls).toBe(2);
    expect(next.daily).toEqual({ day: '2026-12-29', calls: 2 });
  });
  it('records a failed call without throwing', async () => {
    const cache = await write(desk(), empty(), async () => { throw new Error('429 rate limited'); }, new Date());
    expect(cache.stats?.error).toMatch(/429/);
    expect(Object.keys(cache.entries)).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';
import { narrationPlan } from './voices';

describe("Themba's play-through", () => {
  it('lists the intro and every open case in play order, with the clip file or none', () => {
    const soc = { cases: [{ id: 'TC-1', title: 'Rain hacked and customer data exposed', state: 'Triaged', severity: 'medium', event_id: 'breach-a', metric: 1, verdict: { factors: [] } }, { id: 'TC-2', title: 'x', state: 'Closed' }] };
    const runs = narrationPlan(soc, { intro_story: "Today's top story, from MyBroadband: something.", clips: {} });
    expect(runs).toHaveLength(2);
    expect(runs[0][0].agent).toBe('Narrator');
    expect(runs[1][0].part).toMatch(/case TC-1/);
    expect(runs.flat().every((j) => j.file === null)).toBe(true);
  });
});

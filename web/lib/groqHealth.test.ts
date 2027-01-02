import { describe, expect, it } from 'vitest';
import { groqWatch } from './groqHealth';

const now = new Date('2027-01-02T07:18:00Z');
const notes = (error: string | null, calls = 2) => ({ stats: { at: '2027-01-02T07:04:01Z', calls, tried: 8, passed: 3, error } });
const talk = (themba = 'kept') => ({ at: '2027-01-02T07:08:01Z', daily: { day: '2027-01-02', calls: 40 }, stats: { written: 1, waiting: 0, themba } });

describe('Themba watching the Groq writers', () => {
  it('flags an outage on the first run that fails, not hours later', () => {
    const { findings, state } = groqWatch(notes('Groq 429 on openai/gpt-oss-20b: every model busy, keeping the last checked wording', 0), talk(), { 'Case notes': { state: 'up', since: '2027-01-01T12:00:00Z', reason: '' } }, now);
    const f = findings.find((x) => x.agent === 'Case notes')!;
    expect(f.changed).toBe('down');
    expect(f.finding).toMatch(/went down/);
    expect(state['Case notes'].state).toBe('down');
  });
  it('reports the recovery with how long it was down', () => {
    const { findings } = groqWatch(notes(null), talk(), { 'Case notes': { state: 'down', since: '2027-01-02T06:00:00Z', reason: 'x' } }, now);
    const f = findings.find((x) => x.agent === 'Case notes')!;
    expect(f.changed).toBe('up');
    expect(f.minutesDown).toBe(78);
  });
  it("catches Themba's own lines failing on a 429", () => {
    const { findings } = groqWatch(notes(null), talk('Error: Groq 429'), {}, now);
    expect(findings.find((x) => x.agent.startsWith('City talk'))!.state.state).toBe('down');
  });
  it('keeps the last state when the writer itself did not run', () => {
    const { state } = groqWatch({ stats: { at: '2027-01-02T05:00:00Z', error: null } }, talk(), { 'Case notes': { state: 'down', since: '2027-01-02T04:00:00Z', reason: 'x' } }, now);
    expect(state['Case notes']).toMatchObject({ state: 'down', since: '2027-01-02T04:00:00Z' });
  });
});

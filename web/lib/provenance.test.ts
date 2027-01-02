import { describe, expect, it } from 'vitest';
import { confidenceOf, stampProvenance } from './consistency';

const breach = (over: Record<string, unknown> = {}) => ({
  id: 'TC-1', event_id: 'breach-abc', title: 'Rain hacked and customer data exposed', severity: 'medium', state: 'Triaged', metric: 1, missed: 0,
  opened_at: '2026-12-23T08:00:00Z', verdict: { factors: ['Reported by 1 outlet: MyBroadband'] }, history: [], thread: [], ...over,
});
const mine = () => true;

describe('provenance on every case', () => {
  it('labels from the real sources: one outlet, several, the organisation itself, CISA, feeds', () => {
    expect(confidenceOf(breach())).toMatchObject({ label: 'Unverified' });
    expect(confidenceOf(breach()).reason).toContain('MyBroadband');
    expect(confidenceOf(breach({ metric: 3 })).label).toBe('Likely');
    expect(confidenceOf(breach({ corroboration: { primary: { source: 'JSE SENS', url: 'https://x', at: '2026-12-29T10:00:00Z' }, confirmed_by: ['News24'] } })).label).toBe('Confirmed');
    expect(confidenceOf({ event_id: 'kev-CVE-2026-1', title: 'Flaw under active exploitation' }).label).toBe('Confirmed');
    expect(confidenceOf({ event_id: 'home-za', verdict: { call: 'Mail server abuse activity confirmed on public feeds' } }).label).toBe('Confirmed');
  });
  it('keeps first seen, and moves last confirmed only when this refresh found the story', () => {
    const c: any = breach();
    stampProvenance([c], '2027-01-02T07:00:00Z', mine);
    expect(c.observed).toMatchObject({ first_seen: '2026-12-23T08:00:00Z', last_confirmed: '2027-01-02T07:00:00Z' });
    c.missed = 3;
    stampProvenance([c], '2027-01-02T07:45:00Z', mine);
    expect(c.observed.last_confirmed).toBe('2027-01-02T07:00:00Z');
    stampProvenance([c], '2027-01-02T08:00:00Z', () => false);
    expect(c.observed.last_confirmed).toBe('2027-01-02T07:00:00Z');
  });
  it('logs every correction in plain words, and folds a swinging severity into one line a day', () => {
    const c: any = breach();
    stampProvenance([c], '2027-01-02T07:00:00Z', mine);
    c.lane = 'fraud';
    stampProvenance([c], '2027-01-02T07:15:00Z', mine);
    c.severity = 'high'; c.metric = 2;
    stampProvenance([c], '2027-01-02T07:30:00Z', mine);
    c.severity = 'medium'; c.metric = 1;
    stampProvenance([c], '2027-01-02T07:45:00Z', mine);
    c.state = 'Closed'; c.close_reason = 'Not an incident: commentary or a story that is not a cyber attack';
    stampProvenance([c], '2027-01-02T08:00:00Z', mine);
    expect(c.corrections.map((x: any) => x.what)).toEqual(['lane', 'severity', 'closed']);
    expect(c.corrections[0].text).toMatch(/^Moved to the Fraud and corruption lane/);
    expect(c.corrections[1]).toMatchObject({ times: 2, to: 'medium' });
    expect(c.corrections[1].text).toMatch(/2 times today/);
    expect(c.corrections[2].text).toMatch(/^Closed as a correction: Not an incident/);
  });
  it('fills in the changes already on record for cases opened before', () => {
    const c: any = breach({ history: [{ at: '2026-12-30T10:00:00Z', note: 'Severity changed from medium to high.' }], thread: [{ at: '2026-12-31T09:00:00Z', text: 'Moved to the Fraud and corruption lane: this is a bribery story.' }] });
    stampProvenance([c], '2027-01-02T07:00:00Z', mine);
    expect(c.corrections.map((x: any) => x.what)).toEqual(['severity', 'lane']);
  });
});

import { describe, expect, it } from 'vitest';
import { CITIES, SHIELD_M, bearingTo, shotPath, shotsFor } from './city';
import type { Arc, ThreatEvent } from './types';

const arc = (iso2: string, name: string, attacks: number, category: string): Arc => ({
  iso2,
  name,
  startLat: 55,
  startLng: 37,
  endLat: -26,
  endLng: 28,
  attacks,
  sources: attacks,
  category,
});
const flaw = (id: string, title: string): ThreatEvent =>
  ({ id, kind: 'exploited', title, source_name: 'CISA KEV', source_url: 'https://www.cisa.gov/known-exploited-vulnerabilities-catalog' }) as ThreatEvent;

describe('city shots', () => {
  const [jhb] = CITIES;
  const shots = shotsFor(
    jhb,
    [arc('RU', 'Russia', 5480, 'Web attack'), arc('ZA', 'South Africa', 120, 'Mail abuse'), arc('CN', 'China', 1650, 'SSH brute force')],
    [flaw('k1', 'Fortinet FortiAnalyzer and FortiManager under active exploitation'), flaw('k2', 'Vite under active exploitation')],
  );

  it('stops listed traffic at the shield and lets through only a flaw the city runs', () => {
    const through = shots.filter((s) => s.outcome === 'through');
    expect(through).toHaveLength(1);
    expect(through[0].target.kind).toBe('hospital');
    expect(shots.find((s) => s.id.includes('k2'))?.outcome).toBe('stopped');
    expect(shots.some((s) => s.from.name === 'South Africa')).toBe(false);
    expect(shots.find((s) => s.from.name === 'Russia')?.target.kind).toBe('bank');
  });

  it('draws stopped shots to the shield edge, not the building', () => {
    const s = shots.find((x) => x.outcome === 'stopped' && x.from.name)!;
    const end = shotPath(s).at(-1)!;
    const dx = (end[0] - s.target.lng) * 111_320 * Math.cos((s.target.lat * Math.PI) / 180);
    const dy = (end[1] - s.target.lat) * 110_574;
    expect(Math.round(Math.hypot(dx, dy))).toBeCloseTo(SHIELD_M, -1);
  });

  it('points the line toward the attackers', () => {
    expect(Math.round(bearingTo(28, -26, 28, 10))).toBe(0);
  });
});

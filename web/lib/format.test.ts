import { describe, expect, it } from 'vitest';
import { ago, compact, flag, logScale, pct } from './format';

describe('format', () => {
  it('compacts big numbers', () => {
    expect(compact(950)).toBe('950');
    expect(compact(1250)).toBe('1.3K');
    expect(compact(157911)).toBe('158K');
    expect(compact(2_400_000)).toBe('2.4M');
  });
  it('gives percentages', () => {
    expect(pct(94, 1000)).toBe('9.4%');
    expect(pct(1, 0)).toBe('0%');
  });
  it('says how long ago', () => {
    const now = new Date('2026-12-12T08:00:00Z');
    expect(ago('2026-12-12T07:58:00Z', now)).toBe('2 min ago');
    expect(ago('2026-12-12T05:00:00Z', now)).toBe('3 h ago');
  });
  it('turns ISO codes into flags', () => {
    expect(flag('ZA')).toBe('🇿🇦');
    expect(flag('ZZ')).toBe('');
  });
  it('log scales into a range', () => {
    expect(logScale(0, 100, 1, 5)).toBe(1);
    expect(logScale(100, 100, 1, 5)).toBe(5);
  });
});

export function compact(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${(n / 1e9).toFixed(1).replace(/\.0$/, '')}B`;
  if (abs >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
  if (abs >= 1e4) return `${Math.round(n / 1e3)}K`;
  if (abs >= 1e3) return `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}K`;
  return String(Math.round(n));
}

export function pct(part: number, whole: number): string {
  if (!whole) return '0%';
  const v = (100 * part) / whole;
  return `${v < 10 ? v.toFixed(1) : Math.round(v)}%`;
}

/** Minutes or hours since an ISO time, in plain words. */
export function ago(iso: string, now: Date = new Date()): string {
  const mins = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

export function flag(iso2: string): string {
  if (!/^[A-Z]{2}$/.test(iso2) || iso2 === 'ZZ') return '';
  return String.fromCodePoint(...[...iso2].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

/** Log scale helper for tower heights and arc widths, so one huge source does not flatten the rest. */
export function logScale(value: number, max: number, outMin: number, outMax: number): number {
  if (max <= 0 || value <= 0) return outMin;
  const t = Math.log1p(value) / Math.log1p(max);
  return outMin + t * (outMax - outMin);
}

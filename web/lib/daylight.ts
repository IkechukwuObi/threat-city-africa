/**
 * Day or night in Johannesburg. Approximate sunrise and sunset (SAST, minutes after midnight) for
 * the middle of each month, from January to December. The site switches its look at these times.
 */
export const SUN: [number, number][] = [
  [320, 1145], [345, 1130], [365, 1100], [380, 1070], [395, 1050], [410, 1045],
  [410, 1055], [395, 1070], [365, 1085], [335, 1100], [315, 1120], [310, 1140],
];

/** The month and minute of the day in Johannesburg for a given moment. */
export function sastClock(d: Date = new Date()): { month: number; minute: number } {
  const s = new Date(d.getTime() + 2 * 3_600_000);
  return { month: s.getUTCMonth(), minute: s.getUTCHours() * 60 + s.getUTCMinutes() };
}

export function sunTheme(d: Date = new Date()): "day" | "night" {
  const { month, minute } = sastClock(d);
  const [rise, set] = SUN[month];
  return minute >= rise && minute < set ? "day" : "night";
}

/** "05:10" from minutes after midnight. */
export const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

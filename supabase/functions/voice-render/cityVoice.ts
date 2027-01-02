// The City view's briefing, written once for the site and the voice job (Ike, 29 Dec: "I never hear
// anything from here, ever"). The player read lines that had no recorded clip, so every word had to
// be made on the visitor's phone first, which takes 15 to 25 seconds a line: the player looked silent.
// The voice job now lists these exact lines for every city, so they are recorded ahead like the desk.
import { CITIES, cityAlerts, type Shot } from "./city.ts";
import { rankHeadlines, type NewsItem } from "./headlines.ts";
import type { Arc, ThreatEvent } from "./types.ts";
import { keyOf } from "./voices.ts";

/** The analyst read, beat two: technique, confidence and source, from the shot's own record. */
export function readOf(s: Shot): string {
  const conf = s.confidence.charAt(0).toLowerCase() + s.confidence.slice(1);
  return `${s.technique}. Confidence ${conf}.${s.source ? ` Source: ${s.source.label}.` : ""}`;
}

export const NEXT_ALERT = "Shall I read the next alert?";
export const sourceLine = (label: string) => `The source is ${label}. Tap Open source to read it.`;

/** The agents' conversation for each alert, written by Groq and checked by Mandla (city_talk.json),
 * keyed by the alert's anchor line (Ike, 30 Dec: "I want it to be a conversation"). */
export type CityTalk = Record<string, { lines?: { agent: string; text: string }[] }>;

/** The greeting Thandi opens a listen with, for the hour in South Africa, so it is never the wrong one. */
export function greeting(now = Date.now()): string {
  const h = (new Date(now).getUTCHours() + 2) % 24;
  return h < 12 ? "Good morning." : h < 17 ? "Good afternoon." : "Good evening.";
}
export const GREETINGS = ["Good morning.", "Good afternoon.", "Good evening."];

/** The spoken beats of one alert: its own conversation when there is one, else the checked template. */
export function cityBeats(s: Shot, talk?: CityTalk | null): { text: string; voice: string; agent: string }[] {
  const lines = talk?.[s.anchor]?.lines;
  if (lines?.length) return lines.map((l) => ({ text: l.text, voice: keyOf(l.agent), agent: l.agent }));
  return [
    { text: (s.severity === "critical" ? "Breaking. " : "") + s.anchor, voice: "anchor", agent: "Thandi" },
    { text: readOf(s), voice: "sentinel", agent: "Kagiso" },
    { text: `What to do: ${s.action}`, voice: "marshal", agent: "Johan" },
  ];
}

/** Every line the City view can read today, for all three cities, from the same data the site loads. */
export function cityLines(
  latest: { arcs?: Arc[]; categories?: { category: string; technique: string }[] } | null,
  events: { events?: ThreatEvent[] } | null,
  news: { items?: NewsItem[] } | null,
  now = Date.now(),
  talk: CityTalk | null = null,
): { agent: string; text: string }[] {
  const arcs = latest?.arcs ?? [];
  const evs = events?.events ?? [];
  const techniques = Object.fromEntries((latest?.categories ?? []).map((c) => [c.category, c.technique]));
  const heads = rankHeadlines(news?.items ?? [], evs, now);
  const out: { agent: string; text: string }[] = [{ agent: "Thandi", text: NEXT_ALERT }, ...GREETINGS.map((text) => ({ agent: "Thandi", text }))];
  for (const city of CITIES)
    for (const s of cityAlerts(city, arcs, evs, techniques, heads)) {
      // Both: the conversation when Groq has written one, and the template it falls back to.
      for (const b of cityBeats(s, talk)) out.push({ agent: b.agent, text: b.text });
      if (talk?.[s.anchor]?.lines?.length) for (const b of cityBeats(s)) out.push({ agent: b.agent, text: b.text });
      // The brief a tap on the alert plays when no open case speaks for it.
      out.push({ agent: "Kagiso", text: `${s.why} ${readOf(s)}` });
      if (s.source) out.push({ agent: "Thandi", text: sourceLine(s.source.label) });
    }
  return out;
}

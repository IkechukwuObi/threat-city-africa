/**
 * The 24/7 desk on the site: the running order the pipeline publishes in desk.json, turned into
 * cues the player can speak, plus the lines that open the desk and join one loop to the next.
 * Every finding and story line comes from the pipeline with its evidence link; only the opening
 * and the joins are written here, and they hold no facts beyond the desk's own counts.
 */
import type { Desk, DeskSegment, Latest } from './types';
import type { Cue } from './voice';
import { greeting } from './narration';

/** Call sign and role for each agent id, used when desk.json has not loaded yet. */
export const AGENTS: Record<string, { name: string; role: string }> = {
  anchor: { name: 'Thandi', role: 'Presents the briefing' },
  lookout: { name: 'Lerato', role: 'Scouts the news and advisories' },
  harvester: { name: 'Sipho', role: 'Collects threat intelligence' },
  translator: { name: 'Pieter', role: 'Maps data to OCSF' },
  cartographer: { name: 'Riaan', role: 'Adds geolocation and context' },
  seismograph: { name: 'Craig', role: 'Statistical spike detection' },
  profiler: { name: 'Michelle', role: 'Behavioural analytics' },
  sentinel: { name: 'Kagiso', role: 'Scores and ranks risk' },
  custodian: { name: 'Zanele', role: 'Opens and tracks cases' },
  tracker: { name: 'Bongani', role: 'Hunts South African address space' },
  marshal: { name: 'Johan', role: 'Recommends containment' },
  auditor: { name: 'Sarah', role: 'Verifies every line against the sources' },
  skeptic: { name: 'Mandla', role: 'Challenges every finding before it publishes' },
};

export function agentOf(id: string, desk?: Desk | null): { name: string; role: string } {
  const r = desk?.roster.find((a) => a.id === id);
  return r ? { name: r.name, role: r.role } : (AGENTS[id] ?? AGENTS.anchor);
}

export const GREETINGS = ['Good morning', 'Good afternoon', 'Good evening'];

function list(xs: string[]): string {
  if (xs.length < 2) return xs[0] ?? '';
  return `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The opening, in Ike's words, with the desk's own counts. */
export function deskIntro(latest: Latest, desk: Desk, greet: string = greeting()): string[] {
  const c = desk.counts;
  const parts = [
    c.critical ? plural(c.critical, 'critical finding', 'critical findings') : '',
    c.high ? plural(c.high, 'high priority finding', 'high priority findings') : '',
    c.news ? plural(c.news, 'story from the press', 'stories from the press') : '',
  ].filter(Boolean);
  return [
    `${greet}, and welcome to Threat City Africa, your live cyber intelligence desk from Johannesburg.`,
    'The desk runs around the clock on our SOC agents, and each agent speaks to its own evidence, with the source on screen.',
    parts.length
      ? `On the queue right now: ${list(parts)}, South Africa first.`
      : 'The queue is quiet right now, so we will take you through what the sensors are seeing.',
  ];
}

export const LOOP_END = 'That is the full queue. Stay sharp, patch early, and remember, in cybersecurity, the quiet nights are the ones we prepare for.';
export const LOOP_AGAIN = 'Back to the top of the queue, with the latest.';
export const LOOP_FRESH = 'Fresh intelligence just landed. Here is the updated queue.';

/** Every line the anchor may say outside a segment, for the pipeline to pre-render. */
export function joinLines(): string[] {
  return [LOOP_END, LOOP_AGAIN, LOOP_FRESH];
}

export type DeskCue = Cue & { cite?: { label: string; url: string }; notes?: string[] };

export function segmentCues(seg: DeskSegment, desk?: Desk | null): DeskCue[] {
  return seg.lines.map((l) => ({ text: l.text, voice: l.agent, agent: agentOf(l.agent, desk).name, cite: l.cite, notes: l.notes }));
}

export function anchorCues(lines: string[]): DeskCue[] {
  return lines.map((text) => ({ text, voice: 'anchor', agent: 'Thandi' }));
}

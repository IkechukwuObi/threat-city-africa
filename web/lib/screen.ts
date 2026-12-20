/**
 * What Izwi says when you tap her in the corner: a short account of the page you are on, built
 * from that page's own live facts at the moment you tap. Each page registers a function that
 * writes it; the newest one on screen wins (the city view over the desk, for example).
 */
type Brief = () => string | null;
const stack: Brief[] = [];

export function registerScreenBrief(f: Brief): () => void {
  stack.push(f);
  return () => {
    const i = stack.lastIndexOf(f);
    if (i >= 0) stack.splice(i, 1);
  };
}

export function currentScreenBrief(): string | null {
  for (let i = stack.length - 1; i >= 0; i--) {
    try {
      const t = stack[i]();
      if (t) return t;
    } catch {
      /* a page that cannot write its brief yet: try the one under it */
    }
  }
  return null;
}

const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
const ago = (m: number) => (m < 2 ? "just now" : m < 60 ? `${m} minutes ago` : m < 120 ? "about an hour ago" : `${Math.round(m / 60)} hours ago`);

export function deskBrief(x: {
  open: number;
  critical: number;
  high: number;
  waiting: number;
  ageMin: number;
  top?: { id: string; title: string; state: string } | null;
}): string {
  const parts: string[] = ["This is the SOC desk, where the agents work every case live."];
  if (!x.open) parts.push("No cases are open right now.");
  else {
    const urgent = [x.critical ? `${x.critical} critical` : "", x.high ? `${x.high} high` : ""].filter(Boolean).join(" and ");
    parts.push(`${n(x.open, "case is", "cases are")} open${urgent ? `, ${urgent}` : ""}.`);
    if (x.top) parts.push(`At the top of the queue is case ${x.top.id}: ${x.top.title.replace(/[.\s]+$/, "")}. It is at the ${x.top.state.toLowerCase()} stage.`);
  }
  parts.push(x.waiting ? `${n(x.waiting, "decision waits", "decisions wait")} on Martin, the human analyst.` : "Nothing is waiting on Martin, the human analyst.");
  parts.push(`The cases and news last refreshed ${ago(x.ageMin)}.`);
  parts.push("Open any case to see its evidence, or press Hear the case story.");
  return parts.join(" ");
}

export function cityBrief(x: { city: string; alerts: number; stopped: number; atRisk: number; now?: string | null; breaking: number }): string {
  const parts = [`This is the city view of ${x.city}, on a real map.`];
  parts.push(x.alerts ? `${n(x.alerts, "alert is", "alerts are")} pinned where they happened: ${x.stopped} stopped, ${x.atRisk} at risk.` : "No alerts are pinned to this city right now.");
  if (x.now) parts.push(`On screen now: ${x.now.replace(/[.\s]+$/, "")}.`);
  parts.push(x.breaking ? `${n(x.breaking, "breaking story runs", "breaking stories run")} along the bottom.` : "There is no breaking news in the last six hours.");
  parts.push("Tap the headline at the bottom for the details, or pick another city at the top.");
  return parts.join(" ");
}

export function standupBrief(x: { at: string; lines: { agent: string }[]; proposals: number; weekly: boolean }): string {
  const who = [...new Set(x.lines.map((l) => l.agent))];
  const when = new Date(x.at).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg", weekday: "long", hour: "2-digit", minute: "2-digit" });
  const parts = [`This is the agents' standup, recorded ${when}.`, `${n(who.length, "agent reports", "agents report")} from what they logged: the numbers, the patterns, the noisy sources and today's focus.`];
  parts.push(x.proposals ? `There ${x.proposals === 1 ? "is 1 proposal" : `are ${x.proposals} proposals`} for today.` : "There is no proposal today.");
  if (x.weekly) parts.push("It is Friday, so the weekly review is below.");
  parts.push("Press Hear the standup to listen to each agent in their own voice.");
  return parts.join(" ");
}

export function alertsBrief(live: string[]): string {
  const list = live.length ? (live.length === 1 ? live[0] : `${live.slice(0, -1).join(", ")} and ${live[live.length - 1]}`) : "";
  return [
    "This is where you sign up for free alerts when the desk opens a new critical or high case affecting South Africa.",
    list ? `Live now: ${list}.` : "",
    "Nothing is sent until you confirm, and every alert tells you how to stop.",
  ].filter(Boolean).join(" ");
}

/** Pages with no live facts of their own. */
export function pageBrief(path: string): string {
  if (path.startsWith("/explained")) return "This page explains how Threat City works: where the data comes from, what the agents do, what is machine learning and what is plain rules, and what a human signs off.";
  if (path.startsWith("/privacy")) return "This is the privacy notice for alerts: what we keep, why, where it is stored, and how to delete it.";
  if (path.startsWith("/voices")) return "This page lists the agents' voices. Each agent has its own open source voice, and no two agents share one.";
  if (path.startsWith("/standup")) return "This is the agents' standup. Every morning at half past seven the agents report the last day's numbers, the patterns, the noisy sources and today's focus. Press Hear the standup to listen.";
  if (path.startsWith("/alerts")) return "This is where you sign up for free alerts when the desk opens a new critical or high case affecting South Africa.";
  if (path.startsWith("/admin")) return "This page is for the analyst only. It shows the agents, the sources and the sign off lane after signing in.";
  return "This is Threat City, South Africa's live cyber desk.";
}

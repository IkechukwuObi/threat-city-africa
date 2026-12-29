// Themba's problem, worked out from the public files alone (agents.json and sources.json).
export type Agent = { agent: string; status?: string; errors?: number; note?: string };
export type AgentsFile = { ok?: boolean; agents?: Agent[] };
export type HealthCase = { id: string; state: string; title?: string; history?: { agent?: string; note?: string }[] };
export type SourcesFile = { cases?: HealthCase[] };
export type Problem = { key: string; line: string; who: string | null; seen: number | null; tool: "laptop" | "tester" | "crimper"; long: boolean; steps: string[]; outcome?: string };

/** The problem Themba works on, from the public files alone: an agent that is not on schedule, or an
 * open health case. His words come from the agents' own log lines: who handed it over, and how often
 * it has been seen. */
export function problemOf(agents: AgentsFile | null, sources: SourcesFile | null, latestFix = false): Problem | null {
  const bad = latestFix ? undefined : (agents?.agents ?? []).find((a) => a.status && !/on schedule|ok|empty is fine/i.test(a.status));
  const cases = sources?.cases ?? [];
  // For a replay, the latest health case, open or closed: a real fix from the log, not an invented one.
  const open = latestFix ? cases[cases.length - 1] ?? cases[0] : cases.find((c) => c.state === "Open");
  if (!bad && !open) return null;
  const hist = open?.history ?? [];
  const who = hist.find((h) => h.agent && h.agent !== "Themba")?.agent ?? null;
  const seen = Number((hist.map((h) => h.note ?? "").join(" ").match(/seen (\d+) times/i) ?? [])[1]) || null;
  const text = `${open?.title ?? ""} ${bad?.note ?? ""} ${hist.map((h) => h.note ?? "").join(" ")}`;
  const tool = /feed|pull|network|stale|offline|answer/i.test(text) ? "crimper" : /voice|clip|record/i.test(text) ? "laptop" : "tester";
  // His words come from the log: who has it, and how often it has come back.
  const line = seen && seen >= 3
    ? `This one again? Seen ${seen} times.${who ? ` ${who} has it logged,` : ""} so I fix it properly on my morning run.`
    : `${who ? `${who} flagged it` : "The checks flagged it"}. Let me look.`;
  return { key: `${bad?.agent ?? ""}|${open?.id ?? ""}`, line, who, seen, tool, long: !!(seen && seen >= 3), steps: stepsOf(what(bad?.note, open?.title), who, seen, seen && seen >= 3 && tool === "tester" ? "laptop" : tool) };
}

const JOB: Record<string, string> = { "agent-supervisor": "the agent supervisor", helpdesk: "my own checks", "desk-refresh": "the news pull", "attack-refresh": "the attack pull", "voice-render": "the voice clips" };

/** What is wrong, in a few plain words, from the agent's own note or the health case title. */
export function what(note?: string, title?: string): string | null {
  const plain = note && !/:/.test(note) ? note : undefined;
  const asked = title?.match(/asked for help:\s*(.+)/i)?.[1];
  const warn = note?.match(/Early warning:\s*([^(;]+)/i)?.[1] ?? note?.match(/needs? you:\s*([^(;]+)/i)?.[1] ?? plain ?? (asked ? `My ${asked} check needs a hand` : title) ?? null;
  if (!warn) return null;
  const t = warn.replace(/\b(agent-supervisor|helpdesk|desk-refresh|attack-refresh|voice-render)\b/g, (j) => JOB[j]).trim().replace(/[.:]$/, "");
  const t2 = t.replace(/^(.+?) errors are rising$/i, "Errors are rising in $1");
  const short = t2.length > 70 ? t2.slice(0, 70).replace(/\s+\S*$/, "") + "..." : t2;
  return short.charAt(0).toUpperCase() + short.slice(1);
}

/** His step by step narration while he works, built only from the log: who flagged it, what it is,
 * the tool he takes and the recheck he runs. */
export function stepsOf(issue: string | null, who: string | null, seen: number | null, tool: Problem["tool"]): string[] {
  const grab = { crimper: "Grabbing my RJ45 crimper.", laptop: "Grabbing my laptop.", tester: "Grabbing my cable tester." }[tool];
  const work = { crimper: "Crimping a fresh end on this line.", laptop: "Patching it.", tester: "Testing the line end to end." }[tool];
  return [
    seen && seen >= 3 ? `This one again? Seen ${seen} times.` : `${who ? `${who} flagged it` : "The checks flagged it"}. Let me look.`,
    ...(issue ? [`${issue}.`.replace(/\.\.+$/, "...")] : []),
    grab,
    work,
    "Running the check again.",
  ];
}

/** One entry of Themba's work log (helpdesk.json fixes, or the public themba_log.json on launch day). */
export type Fix = { at: string; first_at?: string; check: string; finding: string; action: string; result: string; times: number };

/** A past fix, replayed: the same walk, tool and narration, built from that log entry alone. */
export function problemFromFix(f: Fix): Problem {
  const text = `${f.check} ${f.finding} ${f.action}`;
  const tool: Problem["tool"] = /feed|pull|network|stale|offline|answer/i.test(text) ? "crimper" : /voice|clip|record/i.test(text) ? "laptop" : "tester";
  const seen = f.times >= 3 ? f.times : null;
  const steps = stepsOf(what(undefined, f.finding.split(/[;(]/)[0]), null, seen, seen && tool === "tester" ? "laptop" : tool);
  steps[0] = seen ? `This one again? Seen ${seen} times.` : `My ${f.check} check flagged it. Let me look.`;
  const did = f.action && f.action !== "None" ? f.action.replace(/https?:\/\/\S+/g, "").trim() : "";
  if (did) steps[steps.length - 2] = (did.length > 70 ? did.slice(0, 70).replace(/\s+\S*$/, "") + "..." : did).replace(/([^.])$/, "$1.");
  const outcome = f.result === "fixed" ? "Fixed and checked." : "Handed to Tumelo to fix properly.";
  return { key: `fix|${f.check}|${f.at}`, line: steps[0], who: null, seen, tool, long: !!seen, steps, outcome };
}

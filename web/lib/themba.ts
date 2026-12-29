// Themba's problem, worked out from the public files alone (agents.json and sources.json).
export type Agent = { agent: string; status?: string; errors?: number; note?: string };
export type AgentsFile = { ok?: boolean; agents?: Agent[] };
export type HealthCase = { id: string; state: string; title?: string; history?: { agent?: string; note?: string }[] };
export type SourcesFile = { cases?: HealthCase[] };
export type Problem = { key: string; line: string; who: string | null; seen: number | null; tool: "laptop" | "tester" | "crimper"; long: boolean };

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
  return { key: `${bad?.agent ?? ""}|${open?.id ?? ""}`, line, who, seen, tool, long: !!(seen && seen >= 3) };
}

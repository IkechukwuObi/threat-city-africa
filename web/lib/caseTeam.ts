import type { Soc, ThreatEvent } from "./types";

type Case = Soc["cases"][number];

/** What each agent on a case says when the team briefs: its latest note, in its own voice, then
 * Buza on the checks. The same function feeds the pre-rendered audio, so the words match. */
export function caseTeamLines(
  kase: Case,
  checks?: ThreatEvent["checks"] | null,
): [string, string][] {
  const last = new Map<string, string>();
  for (const h of kase.history)
    last.set(h.agent.replace(/ agent$/, ""), h.note);
  const out: [string, string][] = [...last].map(([agent, note]) => [
    agent,
    note,
  ]);
  if (checks)
    out.push([
      "Buza",
      `I checked this finding against its sources: ${checks.passed} of ${checks.total} checks passed.`,
    ]);
  if (kase.next_step)
    out.push([
      kase.owner?.replace(/ agent$/, "") || "Gcina",
      `Next step: ${kase.next_step}`,
    ]);
  return out;
}

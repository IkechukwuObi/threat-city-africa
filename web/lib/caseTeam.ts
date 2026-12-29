import type { Soc, ThreatEvent } from "./types";
import { collapseRepeats } from "./conversation";

type Case = Soc["cases"][number];

/** What the team says when a case is read aloud: Thandi's brief first, then the case thread, the
 * same lines the SOC desk shows and the voice job pre-renders, so the audio matches the page.
 * Older cases with no thread fall back to each agent's latest note, then Mandla on the checks. */
export function caseTeamLines(
  kase: Case,
  checks?: ThreatEvent["checks"] | null,
): [string, string][] {
  const name = (a: string) => a.replace(/ agent$/, "");
  const thread = collapseRepeats((kase.thread ?? []).filter((r) => r.text?.trim()));
  if (thread.length) return thread.map((r) => [name(r.agent), r.text]);
  const last = new Map<string, string>();
  for (const h of kase.history) last.set(name(h.agent), h.note);
  const out: [string, string][] = [...last];
  if (checks)
    out.push([
      "Mandla",
      `I checked this finding against its sources: ${checks.passed} of ${checks.total} checks passed.`,
    ]);
  if (kase.next_step)
    out.push([name(kase.owner || "Zanele"), `Advisory: ${kase.next_step}`]);
  return out;
}

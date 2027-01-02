/**
 * Themba's watch on the agents that write with a model on Groq (2 Jan: the case notes were down for
 * 41 hours and the morning report caught it only after they came back). Every 15 minute help desk run
 * reads what each writer said about its own last run, so an outage is flagged, and texted, within one
 * cycle, and its recovery is reported the same way.
 * Pure: the help desk passes in the files and the last state, and keeps the new state.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

export type GroqAgentState = { state: "up" | "down" | "unknown"; since: string; reason: string };
export type GroqState = Record<string, GroqAgentState>;
export type GroqFinding = { agent: string; state: GroqAgentState; changed: "down" | "up" | null; minutesDown: number; finding: string };

const mins = (a: string, b: Date) => Math.max(0, Math.round((+b - Date.parse(a)) / 6e4));
const hhmm = (iso: string) => `${iso.slice(11, 16)} UTC`;

/** What each writer's own record says about its last run. */
function readings(caseNotes: Any, cityTalk: Any, now: Date): { agent: string; state: GroqAgentState["state"]; reason: string }[] {
  const out: { agent: string; state: GroqAgentState["state"]; reason: string }[] = [];
  const st = caseNotes?.stats ?? null;
  if (!st?.at || mins(st.at, now) > 40) out.push({ agent: "Case notes", state: "unknown", reason: st?.at ? `no run for ${mins(st.at, now)} minutes` : "no run on record" });
  else if (st.error) out.push({ agent: "Case notes", state: "down", reason: String(st.error).slice(0, 140) });
  else out.push({ agent: "Case notes", state: "up", reason: `${st.calls ?? 0} model calls, ${st.passed ?? 0} of ${st.tried ?? 0} lines passed the checks` });
  const ct = cityTalk?.stats ?? null;
  const themba = String(ct?.themba ?? "");
  if (!cityTalk?.at || mins(cityTalk.at, now) > 40) out.push({ agent: "City talk and Themba's lines", state: "unknown", reason: cityTalk?.at ? `no run for ${mins(cityTalk.at, now)} minutes` : "no run on record" });
  else if (ct?.error || /^(Error|TypeError)|Groq \d{3}|every model busy/i.test(themba)) out.push({ agent: "City talk and Themba's lines", state: "down", reason: String(ct?.error ?? themba).slice(0, 140) });
  else out.push({ agent: "City talk and Themba's lines", state: "up", reason: `${ct?.written ?? 0} new, ${ct?.waiting ?? 0} waiting${cityTalk?.daily ? `, ${cityTalk.daily.calls} calls today` : ""}` });
  return out;
}

export function groqWatch(caseNotes: Any, cityTalk: Any, prev: GroqState | null | undefined, now: Date): { state: GroqState; findings: GroqFinding[] } {
  const at = now.toISOString();
  const state: GroqState = {};
  const findings: GroqFinding[] = [];
  for (const r of readings(caseNotes, cityTalk, now)) {
    const was = prev?.[r.agent];
    // "unknown" (the writer itself did not run) keeps the last known state; the job check re-runs it.
    const cur = r.state === "unknown" ? (was?.state ?? "unknown") : r.state;
    const same = was?.state === cur;
    const s: GroqAgentState = { state: cur, since: same && was ? was.since : at, reason: r.reason };
    state[r.agent] = s;
    const changed = !was || was.state === "unknown" ? (cur === "down" ? "down" : null) : same ? null : cur === "down" ? "down" : cur === "up" ? "up" : null;
    const minutesDown = changed === "up" && was ? mins(was.since, now) : cur === "down" ? mins(s.since, now) : 0;
    const finding =
      cur === "down" ? `${r.agent} on Groq ${changed ? "went down" : `has been down since ${hhmm(s.since)} (${minutesDown} minutes)`}: ${r.reason}`
      : changed === "up" ? `${r.agent} on Groq recovered after ${minutesDown} minutes: ${r.reason}`
      : cur === "up" ? `${r.agent} on Groq are running: ${r.reason}`
      : `${r.agent} on Groq: ${r.reason}`;
    findings.push({ agent: r.agent, state: s, changed, minutesDown, finding });
  }
  return { state, findings };
}

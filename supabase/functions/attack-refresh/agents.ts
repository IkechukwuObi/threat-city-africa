/**
 * Every agent on the desk, what it does on each Supabase refresh, and the supervisor's rules.
 *
 * Each refresh writes one heartbeat row per agent (started, finished, items, errors) into the
 * agent_runs table. The supervisor runs on its own pg_cron schedule, separate from the refreshes,
 * so it also notices a refresh that never ran: it flags any agent that missed its runs, produced
 * nothing, or hit errors, opens a health case for Tumelo, and writes agents.json for the admin
 * page's status strip and the desk's one line.
 *
 * Shared word for word with the Supabase functions (scripts/sync_shared.sh). No imports.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

export type Refresh = "attack-refresh" | "desk-refresh" | "voice-render" | "agent-supervisor" | "helpdesk";
export type AgentPlan = { agent: string; role: string; refresh: Refresh; job: string; mayBeZero?: boolean; lateMin?: number };

/** What each agent does, on which refresh. Both refreshes run every 15 minutes; the supervisor too. */
export const PLAN: AgentPlan[] = [
  { agent: "Sipho", role: "Collects threat intelligence", refresh: "attack-refresh", job: "pulls the six attack lists, SANS ISC DShield and CISA KEV" },
  { agent: "Pieter", role: "Maps data to a common schema", refresh: "attack-refresh", job: "turns raw list rows into one record per address" },
  { agent: "Riaan", role: "Adds geolocation and context", refresh: "attack-refresh", job: "places every address with DB-IP Lite" },
  { agent: "Craig", role: "Statistical spike detection", refresh: "attack-refresh", job: "scores each finding against its baseline" },
  { agent: "Michelle", role: "Behavioural analytics", refresh: "attack-refresh", job: "profiles the addresses behind each finding" },
  { agent: "Kagiso", role: "Scores and ranks risk", refresh: "attack-refresh", job: "scores and ranks the findings" },
  { agent: "Bongani", role: "Hunts South African address space", refresh: "attack-refresh", job: "counts South African addresses and their towns", mayBeZero: true },
  { agent: "Johan", role: "Recommends containment", refresh: "attack-refresh", job: "attaches a playbook to each open case", mayBeZero: true },
  { agent: "Lerato", role: "Scouts the news and advisories", refresh: "desk-refresh", job: "reads 20 news and advisory feeds" },
  { agent: "Zanele", role: "Opens and tracks cases", refresh: "attack-refresh", job: "opens, moves and closes attack cases" },
  { agent: "Zanele", role: "Opens and tracks cases", refresh: "desk-refresh", job: "opens, moves and closes breach cases", mayBeZero: true },
  { agent: "Mandla", role: "Challenges every finding before it publishes", refresh: "attack-refresh", job: "checks each finding against its feed" },
  { agent: "Thandi", role: "Presents the briefing", refresh: "attack-refresh", job: "writes the case briefs and the SOC Lead line" },
  { agent: "Sarah", role: "Verifies every line against the sources", refresh: "attack-refresh", job: "runs the consistency check on every agent line" },
  { agent: "Sarah", role: "Verifies every line against the sources", refresh: "desk-refresh", job: "runs the consistency check on every agent line" },
  { agent: "Tumelo", role: "Pipeline health analyst", refresh: "attack-refresh", job: "checks the attack sources and opens health cases" },
  { agent: "Tumelo", role: "Pipeline health analyst", refresh: "desk-refresh", job: "checks the news sources and opens health cases" },
  { agent: "Thandi", role: "Presents the briefing", refresh: "voice-render", job: "checks every agent has its own open source voice and publishes the voice list", mayBeZero: true },
  { agent: "Themba", role: "Technical help desk", refresh: "helpdesk", job: "checks pulls, schedules, data and feeds every 15 minutes and fixes what is safe to fix", mayBeZero: true, lateMin: 35 },
];

/** Runs logged under an agent's old name count under its current one. */
export const RENAMED: Record<string, string> = { Lungisa: "Johan", Qiniso: "Sarah", Tolk: "Pieter", Izwi: "Thandi", Indaba: "Lerato", Vuna: "Sipho", Ndawo: "Riaan", Dumo: "Craig", Lwazi: "Michelle", Khetha: "Kagiso", Khaya: "Bongani", Gcina: "Zanele", Buza: "Mandla", Lindela: "Tumelo", Siza: "Themba", Palesa: "Themba" };
// Palesa was the help desk until 22 Dec; his runs count as Themba's. Drop that mapping once Palesa, now the newsroom editor, logs runs of his own.

/** A run is late after two missed 15 minute refreshes and a little slack. */
export const LATE_MIN = 35;

export type Beat = { agent: string; refresh: string; started_at: string; finished_at: string; items: number; errors: number; note?: string | null };

/** One heartbeat row per agent for a refresh, from the counts the refresh gathered. */
export function beatsFor(refresh: Refresh, startedAt: string, finishedAt: string, counts: Record<string, { items: number; errors?: number; note?: string }>): Beat[] {
  return PLAN.filter((p) => p.refresh === refresh).map((p) => {
    const c = counts[p.agent] ?? { items: 0, errors: 1, note: "no count reported" };
    return { agent: p.agent, refresh, started_at: startedAt, finished_at: finishedAt, items: Math.max(0, Math.round(c.items)), errors: Math.max(0, Math.round(c.errors ?? 0)), note: c.note ?? null };
  });
}

export type AgentStatus = {
  agent: string; role: string; refresh: string; job: string;
  status: "on schedule" | "late" | "produced nothing" | "errors" | "never ran";
  last_run: string | null; minutes_ago: number | null; items: number | null; errors: number | null; runs_3h: number; note: string;
};

/** The supervisor's read of the heartbeats: one line per agent and refresh. */
export function supervise(runs: Beat[], now: Date) {
  const out: AgentStatus[] = [];
  for (const p of PLAN.filter((x) => x.refresh !== "agent-supervisor")) {
    const mine = runs.filter((r) => (RENAMED[r.agent] ?? r.agent) === p.agent && r.refresh === p.refresh).sort((a, b) => b.finished_at.localeCompare(a.finished_at));
    const last = mine[0] ?? null;
    const failed = runs.filter((r) => r.agent === p.refresh && r.errors > 0).sort((a, b) => b.finished_at.localeCompare(a.finished_at))[0] ?? null;
    const mins = last ? (+now - +new Date(last.finished_at)) / 6e4 : null;
    const recent = mine.filter((r) => +now - +new Date(r.finished_at) <= 3 * 36e5).length;
    let status: AgentStatus["status"] = "on schedule";
    let note = `${p.job}: ${last ? `${last.items.toLocaleString("en-ZA")} items` : "no run yet"}`;
    if (!last) { status = "never ran"; note = `${p.job}: no heartbeat in the last 3 hours`; }
    else if (mins! > (p.lateMin ?? LATE_MIN)) {
      status = "late";
      note = `${p.job}: last ran ${Math.round(mins!)} min ago, missed ${Math.floor(mins! / 15) - 1} runs` + (failed && failed.finished_at > last.finished_at ? ` (the ${p.refresh} failed: ${failed.note ?? "no detail"})` : "");
    } else if (last.errors > 0) { status = "errors"; note = `${p.job}: ${last.errors} error${last.errors === 1 ? "" : "s"}${last.note ? `, ${last.note}` : ""}`; }
    else if (last.items === 0 && !p.mayBeZero) { status = "produced nothing"; note = `${p.job}: the last run produced nothing`; }
    out.push({ agent: p.agent, role: p.role, refresh: p.refresh, job: p.job, status, last_run: last?.finished_at ?? null, minutes_ago: mins === null ? null : Math.round(mins), items: last?.items ?? null, errors: last?.errors ?? null, runs_3h: recent, note });
  }
  const bad = out.filter((a) => a.status !== "on schedule");
  const names = new Set(out.map((a) => a.agent));
  const badNames = new Set(bad.map((a) => a.agent));
  const summary = bad.length
    ? `${names.size - badNames.size} of ${names.size} agents on schedule; ${[...badNames].join(", ")} need${badNames.size === 1 ? "s" : ""} attention.`
    : `All ${names.size} agents ran on schedule in the last ${LATE_MIN} minutes.`;
  return { at: now.toISOString(), ok: bad.length === 0, agents_total: names.size, agents_ok: names.size - badNames.size, summary, agents: out };
}

/** Tumelo's health cases for the supervisor: one per agent and refresh that needs attention. */
export function agentCases(sources: Any, sup: ReturnType<typeof supervise>, now: Date) {
  if (!sources) return sources;
  const at = now.toISOString();
  const cs: Any[] = sources.cases ?? [];
  const seq: Record<string, number> = { ...(sources.seq ?? {}) };
  for (const c of cs) { const m = /^HC-(\d{8})-(\d{3})$/.exec(c.id ?? ""); if (m) seq[m[1]] = Math.max(seq[m[1]] ?? 0, +m[2]); }
  for (const a of sup.agents) {
    const key = `agent:${a.agent}:${a.refresh}`;
    const open = cs.find((c) => c.state === "Open" && c.key === key);
    if (a.status !== "on schedule" && !open) {
      const d = at.slice(0, 10).replace(/-/g, "");
      seq[d] = (seq[d] ?? 0) + 1;
      cs.unshift({ id: `HC-${d}-${String(seq[d]).padStart(3, "0")}`, key, title: `${a.agent} ${a.status} on the ${a.refresh}`, severity: a.status === "late" || a.status === "never ran" ? "high" : "medium", state: "Open", opened_at: at, updated_at: at, owner: "Tumelo", history: [{ at, agent: "Tumelo", state: "Open", note: `Opened by the agent supervisor: ${a.note}.` }] });
    } else if (a.status !== "on schedule" && open) {
      open.updated_at = at;
    } else if (a.status === "on schedule" && open) {
      open.state = "Closed"; open.close_reason = `${a.agent} ran on schedule again`; open.updated_at = at;
      open.history = [...(open.history ?? []), { at, agent: "Tumelo", state: "Closed", note: `Closed: ${a.note}.` }];
    }
  }
  const openHc = cs.filter((c) => c.state === "Open");
  return { ...sources, seq, cases: [...openHc, ...cs.filter((c) => c.state !== "Open" && +now - +new Date(c.updated_at) <= 48 * 36e5).slice(0, 10)] };
}

/** Thandi's guide lines (with the short briefs and the welcome), read from the source of web/lib/guide.ts, so the voice step can record them. */
export function guideLines(source: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(/\b(?:text|brief):\s*"((?:[^"\\]|\\.)*)"/g)) {
    try { out.push(JSON.parse(`"${m[1]}"`)); } catch { /* skip a line that does not parse */ }
  }
  return out;
}

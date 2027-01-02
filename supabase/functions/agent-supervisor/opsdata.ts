/**
 * The ops side of the desk, built on Supabase every 15 minutes by the agent supervisor, from the live
 * data alone: the freshness guard over every data file and every agent, the pipeline ops panel
 * (ops.json), the data quality checks (quality.json), Mandla's skeptic record (skeptic.json) and the
 * desk's running order (desk.json). These used to come from the old laptop pipeline.
 * Pure functions, shared word for word with the supervisor (scripts/sync_shared.sh).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

export const FRESH_LIMIT_MIN = 60;

/** Who writes each data file, so a stale one says which job to look at. */
export const WRITER: Record<string, string> = {
  "latest.json": "attack-refresh", "events.json": "attack-refresh", "soc.json": "attack-refresh", "history.json": "attack-refresh",
  "advisories.json": "attack-refresh", "kev.json": "attack-refresh", "sources.json": "attack-refresh",
  "news.json": "desk-refresh", "incidents.json": "desk-refresh", "scoreboard.json": "desk-refresh", "closed_cases.json": "desk-refresh",
  "agents.json": "agent-supervisor", "ops.json": "agent-supervisor", "quality.json": "agent-supervisor", "skeptic.json": "agent-supervisor", "desk.json": "agent-supervisor", "case_notes.json": "agent-supervisor",
  "city_talk.json": "city-talk", "themba_talk.json": "city-talk",
  "voice.json": "voice-render", "voice_jobs.json": "voice-render", "helpdesk.json": "helpdesk", "screens.json": "helpdesk",
};
/** Files only the old laptop pipeline wrote. The site no longer reads them, so they are listed, not flagged. */
// city_talk_sample.json is the first hand-made sample of City talk; nothing writes it and the site does not read it.
export const RETIRED = new Set(["writeups.json", "feedback.json", "changes.json", "audio_manifest.json", "desk_ai.json", "city_talk_sample.json"]);
/** Files written less often than every 15 minutes, with their own limit in minutes. */
/** Files written once a day (the agents' standup) are fresh for a day, not an hour. */
export const LIMIT: Record<string, number> = {
  "helpdesk.json": 40, "screens.json": 140,
  // Themba's own lines are rewritten only when the desk's facts change, at most once an hour.
  "themba_talk.json": 360,
  "standup.json": 1500, "standup_history.json": 1500, "improvements.json": 1500,
};
/** How many minutes old a file may be before it counts as stale. */
export const freshLimit = (name: string): number => LIMIT[name] ?? FRESH_LIMIT_MIN;

export type FileAge = { name: string; updated_at: string };
export type AgentLast = { agent: string; refresh: string; last: string };

/** The freshness guard: every data file and every agent the database knows, flagged past an hour. */
export function freshness(files: FileAge[], agents: AgentLast[], renamed: Record<string, string>, now: Date) {
  const mins = (iso: string) => Math.round((+now - +new Date(iso)) / 6e4);
  // Files only the retired laptop pipeline wrote are left off the list (Ike, 29 Dec: they read as live problems).
  const f = files.filter((x) => !RETIRED.has(x.name)).map((x) => {
    const m = mins(x.updated_at);
    const retired = RETIRED.has(x.name);
    const limit = LIMIT[x.name] ?? FRESH_LIMIT_MIN;
    return { name: x.name, minutes: m, writer: WRITER[x.name] ?? (retired ? "old laptop pipeline, retired" : "unknown"), retired, ok: retired || m <= limit };
  }).sort((a, b) => Number(a.ok) - Number(b.ok) || b.minutes - a.minutes);
  // Every agent name the database holds, with runs under an old name counted under the new one.
  const latest = new Map<string, AgentLast>();
  for (const a of agents) {
    const name = renamed[a.agent] ?? a.agent;
    const key = `${name}|${a.refresh}`;
    const cur = latest.get(key);
    if (!cur || a.last > cur.last) latest.set(key, { agent: name, refresh: a.refresh, last: a.last });
  }
  const ag = [...latest.values()].filter((a) => !a.agent.endsWith("-refresh")).map((a) => {
    const m = mins(a.last);
    // The standup runs once a day at 07:30 SAST, so its agent is fresh for a day, like its files (Ike, 29 Dec:
    // the admin page flagged "Thandi, agent-standup, 364 minutes" as stale every afternoon).
    const limit = a.refresh === "helpdesk" ? 40 : a.refresh === "agent-standup" ? 1500 : FRESH_LIMIT_MIN;
    return { agent: a.agent, refresh: a.refresh, minutes: m, ok: m <= limit };
  }).sort((a, b) => Number(a.ok) - Number(b.ok) || b.minutes - a.minutes);
  const staleFiles = f.filter((x) => !x.ok).map((x) => x.name);
  const staleAgents = [...new Set(ag.filter((x) => !x.ok).map((x) => x.agent))];
  const names = new Set(ag.map((a) => a.agent));
  return {
    checked_at: now.toISOString(), limit_minutes: FRESH_LIMIT_MIN,
    ok: !staleFiles.length && !staleAgents.length,
    summary: staleFiles.length || staleAgents.length
      ? `Over an hour old: ${[...staleFiles, ...staleAgents].join(", ")}.`
      : `All ${f.filter((x) => !x.retired).length} live data files and all ${names.size} agents updated within the hour.`,
    renamed: Object.entries(renamed).map(([from, to]) => `${from} is now ${to}`),
    files: f, agents: ag,
  };
}

const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const r1 = (x: number) => Math.round(x * 10) / 10;

/** ops.json for the pipeline ops panel, from the agent heartbeats of the last 24 hours. */
export function buildOps(beats: Any[], soc: Any, sources: Any, voice: Any, scoreboard: Any, now: Date) {
  // One run per job and start time; its length is the longest agent row in it.
  const runs = new Map<string, { job: string; at: string; seconds: number; ok: boolean }>();
  for (const b of beats) {
    if (b.agent === "Supervisor" && b.refresh !== "agent-supervisor") continue;
    const key = `${b.refresh}|${b.started_at}`;
    const secs = Math.max(0, (+new Date(b.finished_at) - +new Date(b.started_at)) / 1000);
    const cur = runs.get(key) ?? { job: b.refresh, at: b.started_at, seconds: 0, ok: true };
    cur.seconds = Math.max(cur.seconds, secs);
    if (b.agent === b.refresh && b.errors > 0) cur.ok = false;
    runs.set(key, cur);
  }
  const all = [...runs.values()].sort((a, b) => a.at.localeCompare(b.at));
  const jobs = [...new Set(all.map((r) => r.job))].sort();
  const last = all[all.length - 1];
  const failed = all.filter((r) => !r.ok);
  const cons = soc?.consistency;
  const items = (sources?.groups ?? []).flatMap((g: Any) => g.items ?? []).filter((x: Any) => x.status !== "planned");
  return {
    generated_at: now.toISOString(),
    runner: "Supabase Edge Functions on pg_cron",
    current: { at: last?.at ?? now.toISOString(), run_id: null, attempt: 1, seconds: last ? r1(last.seconds) : null, ok: last?.ok ?? true, steps: jobs.map((j) => { const rs = all.filter((r) => r.job === j); const l = rs[rs.length - 1]; return { name: j, seconds: r1(l.seconds), ok: l.ok }; }) },
    latency: {
      median_seconds: median(all.map((r) => r.seconds)),
      steps: jobs.map((j) => { const rs = all.filter((r) => r.job === j); return { name: j, median_seconds: r1(median(rs.map((r) => r.seconds)) ?? 0), last_seconds: r1(rs[rs.length - 1].seconds) }; }),
    },
    reliability: { runs_24h: all.length, failed_24h: failed.length, retried_24h: 0, failed: failed.slice(-5).map((r) => ({ id: 0, attempt: 1, started: r.at, conclusion: `${r.job} reported an error`, url: null })) },
    cost: {
      per_refresh_usd: 0,
      azure_chars_month: 0,
      lines: [
        { item: "Refresh runner", detail: "Supabase Edge Functions on the free plan, run by pg_cron every 15 minutes", usd: 0 },
        { item: "Data warehouse", detail: "Supabase Postgres, free plan", usd: 0 },
        { item: "Voices", detail: "Kokoro 82M, open source (Apache 2.0), one voice per agent, made in the visitor's browser: no key and no charge per line", usd: 0 },
        { item: "Tracing", detail: "Langfuse Cloud, free Hobby plan", usd: 0 },
        { item: "Website", detail: "Vercel, free Hobby plan", usd: 0 },
      ],
    },
    evals: {
      auditor: { pass_rate: cons?.total ? cons.passed / cons.total : null, checked: cons?.total ?? 0, struck: cons ? cons.total - cons.passed : 0, restored: 0, reasons: [] },
      model_lines: { tried: 0, passed: 0, pass_rate: null },
      writeups: { tried: 0, passed: 0, pass_rate: null },
      ...(scoreboard?.date ? { scoreboard } : {}),
    },
    feeds: items.map((x: Any) => ({ name: x.name, ok: x.status === "healthy" || x.status === "quiet", rows: typeof x.count === "number" ? x.count : null, ...(x.error ? { error: x.error } : {}) })),
    runs: all.slice(-48).map((r) => ({ at: r.at, run_id: null, attempt: 1, seconds: r1(r.seconds), ok: r.ok, steps: [{ name: r.job, seconds: r1(r.seconds), ok: r.ok }] })),
  };
}

type Check = { check: string; kind: "test" | "freshness"; passed: boolean; failing_rows: number; detail: string };

/** quality.json: schema, nulls, duplicates and freshness checks over the live files. */
export function buildQuality(files: Record<string, Any>, fresh: ReturnType<typeof freshness>, now: Date) {
  const results: Check[] = [];
  const test = (check: string, rows: Any[], bad: (r: Any) => boolean, detail: string) => {
    const n = rows.filter(bad).length;
    results.push({ check, kind: "test", passed: n === 0, failing_rows: n, detail: n ? detail : "" });
  };
  const ev = files["events.json"]?.events ?? [];
  test("schema: findings", ev, (e) => !e.id || !e.title || !e.severity, "findings missing an id, title or severity");
  test("nulls: finding sources", ev, (e) => !e.source_url && !(e.evidence ?? []).length, "findings with no source link");
  test("duplicates: findings", ev, (e) => ev.filter((x: Any) => x.id === e.id).length > 1, "finding ids used twice");
  const news = files["news.json"]?.items ?? [];
  test("schema: stories", news, (s) => !s.title || !s.outlet || !s.published, "stories missing a title, outlet or date");
  test("links: stories", news, (s) => !/^https:\/\//.test(s.url ?? ""), "stories without an https link");
  test("duplicates: stories", news, (s) => news.filter((x: Any) => x.id === s.id).length > 1, "story ids used twice");
  const cases = files["soc.json"]?.cases ?? [];
  test("schema: cases", cases, (c) => !c.id || !c.state || !c.severity || !c.opened_at, "cases missing an id, state, severity or open time");
  test("duplicates: cases", cases, (c) => cases.filter((x: Any) => x.id === c.id).length > 1, "case ids used twice");
  test("states: cases", cases, (c) => !["New", "Triaged", "Investigating", "Monitoring", "Contained", "Closed", "Escalated", "Resolved"].includes(c.state), "cases in an unknown state");
  const cons = files["soc.json"]?.consistency;
  if (cons) results.push({ check: "consistency: every agent line read back", kind: "test", passed: cons.passed === cons.total, failing_rows: cons.total - cons.passed, detail: cons.passed === cons.total ? "" : `${cons.total - cons.passed} lines disagree with the cases` });
  for (const f of fresh.files.filter((x) => !x.retired)) results.push({ check: `freshness: ${f.name}`, kind: "freshness", passed: f.ok, failing_rows: f.ok ? 0 : 1, detail: f.ok ? "" : `${f.minutes} minutes old, written by ${f.writer}` });
  return { generated_at: now.toISOString(), passed: results.every((r) => r.passed), stale: fresh.files.filter((x) => !x.ok).map((x) => x.name), results };
}

/** skeptic.json: Mandla's checklist and verdicts, from the latest attack refresh. */
export function buildSkeptic(soc: Any, now: Date) {
  const fp = soc?.false_positives ?? {};
  const t = fp.this_refresh ?? {};
  return {
    agent: "Mandla", generated_at: now.toISOString(), from_refresh: soc?.attack_refreshed_at ?? soc?.generated_at ?? null,
    checklist: [
      { rule: "source_link", text: "Links its public source over https" },
      { rule: "source_live", text: "The source link answers" },
      { rule: "claim_in_source", text: "The number or record is re-counted from the fetched feed" },
      { rule: "fresh", text: "Still on the feed this refresh" },
    ],
    counts: { findings: t.findings ?? 0, checks: t.checks ?? 0, passed: t.passed ?? 0, held_or_capped: t.held_or_capped ?? 0, checks_today: fp.today?.checks ?? 0, refreshes_today: fp.today?.refreshes ?? 0 },
    verdicts: (fp.items ?? []).slice(0, 20),
    news: [],
  };
}

/** desk.json: the running order for the broadcast and the city ticker, from the live cases and news. */
export function buildDesk(prev: Any, soc: Any, news: Any, incidents: Any, now: Date) {
  const sev = (s: string) => (s === "critical" || s === "high" ? s : "medium") as "critical" | "high" | "medium";
  const open = (soc?.cases ?? []).filter((c: Any) => c.state !== "Closed").slice(0, 8);
  const findings = open.map((c: Any) => {
    const brief = (c.thread ?? []).find((t: Any) => t.kind === "brief")?.text ?? c.title;
    const ev = c.verdict?.evidence?.[0];
    return {
      id: c.event_id ?? c.id, kind: "finding", event_id: c.event_id, severity: sev(c.severity), title: c.title, place: c.place ?? "Global",
      lines: [
        { agent: "anchor", text: brief, ...(ev?.url ? { cite: { label: ev.label, url: ev.url } } : {}) },
        ...(c.verdict?.action ? [{ agent: "marshal", text: `Recommended: ${c.verdict.action}` }] : []),
      ],
    };
  });
  const running = (incidents?.incidents ?? []).filter((i: Any) => i.state === "Open").map((i: Any) => ({
    id: i.id, kind: "news", severity: i.severity, title: `Running: ${i.title}`, place: "South Africa", sa: true, sa_confidence: "certain",
    outlet: i.updates?.[0]?.outlet, url: i.updates?.[0]?.url, published: i.last_update_at,
    lines: [{ agent: "lookout", text: `${i.summary} Latest: ${i.updates?.[0]?.title ?? "no new report"} (${i.updates?.[0]?.outlet ?? ""}).`, ...(i.updates?.[0]?.url ? { cite: { label: i.updates[0].outlet, url: i.updates[0].url } } : {}) }],
  }));
  const stories = (news?.items ?? []).slice(0, 10).map((s: Any) => ({
    id: s.id, kind: "news", severity: "medium", title: s.title, place: s.sa ? "South Africa" : "Global", outlet: s.outlet, url: s.url, published: s.published,
    sa: s.sa, sa_confidence: s.sa_confidence, official: s.official, fresh: true,
    lines: [{ agent: "lookout", text: `${s.outlet}: ${s.title}.${s.summary ? ` ${s.summary}` : ""}`, cite: { label: s.outlet, url: s.url } }],
  }));
  const segments = [...findings, ...running, ...stories];
  return {
    ...(prev ?? {}),
    generated_at: now.toISOString(),
    cycle: (prev?.cycle ?? 0) + 1,
    roster: prev?.roster ?? [],
    counts: {
      findings: findings.length,
      critical: findings.filter((f: Any) => f.severity === "critical").length,
      high: findings.filter((f: Any) => f.severity === "high").length,
      news: stories.length + running.length,
      sa_news: stories.filter((s: Any) => s.sa).length + running.length,
    },
    segments,
    ai: null,
    audit: undefined, repeats_reworded: undefined, ai_eval: undefined,
  };
}

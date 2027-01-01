// The agent supervisor, owned by Tumelo. It runs on its own pg_cron schedule (4, 19, 34 and 49
// minutes past each hour), apart from the two refreshes, so it notices a refresh that never ran.
// It reads every agent's heartbeats from agent_runs, flags any agent that missed its runs,
// produced nothing or hit errors, opens or closes Tumelo's health cases, and writes agents.json
// for the admin page's status strip and the desk's one line. It keeps three days of heartbeats.

import { agentCases, supervise, PLAN, RENAMED, type Beat } from "./agents.ts";
import { freshness, buildOps, buildQuality, buildSkeptic, buildDesk } from "./opsdata.ts";
import { langfuseProject, recentTraces } from "./tracing.ts";
import { apply as applyNotes, write as writeNotes, MODEL, FALLBACK_MODEL, SPARE_MODEL, type Ask, type Cache } from "./caseNotes.ts";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const KEY = (() => {
  try {
    const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (k.default) return k.default as string;
  } catch { /* fall through */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();
const H: Record<string, string> = KEY.startsWith("sb_")
  ? { apikey: KEY, "Content-Type": "application/json" }
  : { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" };

async function keyOk(req: Request) {
  const given = req.headers.get("x-desk-key");
  if (!given) return false;
  const r = await fetch(`${URL_}/rest/v1/desk_runner?select=key&id=eq.1`, { headers: H });
  return r.ok && (await r.json())[0]?.key === given;
}
async function readFile(name: string) {
  const r = await fetch(`${URL_}/rest/v1/site_files?select=body&name=eq.${name}`, { headers: H });
  const rows = r.ok ? await r.json() : [];
  return rows[0]?.body ?? null;
}
/** One call to Groq's chat API. gpt-oss-120b first; when Groq says its free allowance is used up for
 * now (429), the same prompt goes to gpt-oss-20b, and every line still has to pass the fact check
 * (1 Jan: the notes had stopped on a 429 because the City conversations used the 120b allowance).
 * The key never leaves this function. */
function groqAsk(key: string): Ask {
  return async (system, prompt, retry) => {
    let last = "";
    for (const model of [MODEL, FALLBACK_MODEL, SPARE_MODEL]) {
      const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "User-Agent": "threat-city-pipeline/0.1 (portfolio research project)" },
        body: JSON.stringify({ model, temperature: retry ? 1 : 0.8, max_completion_tokens: 4000, ...(model.startsWith("openai/gpt-oss") ? { reasoning_effort: "low", include_reasoning: false } : {}), response_format: { type: "json_object" }, messages: [{ role: "system", content: system }, { role: "user", content: prompt }] }),
        signal: AbortSignal.timeout(45000),
      });
      if (r.status === 429) { const why = ((await r.text()).match(/(tokens|requests) per (minute|day)[^.]*/i) ?? [""])[0]; last = `Groq 429 on ${model} (${why || "limit"}; retry after ${r.headers.get("retry-after") ?? "?"} s)`; continue; }
      if (!r.ok) throw new Error(`Groq ${r.status} ${(await r.text()).slice(0, 120)}`);
      const j = await r.json();
      return String(j?.choices?.[0]?.message?.content ?? "");
    }
    throw new Error(`${last || "Groq 429"}: every model busy, keeping the last checked wording`);
  };
}

/** The A I written case notes on the lead segments: new wording only when it passes the fact check. */
async function caseNotes(desk: Record<string, unknown>, prev: Cache | null, now: Date): Promise<Cache> {
  const cache: Cache = { entries: prev?.entries ?? {}, history: prev?.history ?? [], stats: prev?.stats, model: prev?.model };
  const key = Deno.env.get("GROQ_API_KEY");
  if (!key) return { ...cache, stats: { at: now.toISOString(), tried: 0, passed: 0, repeats_blocked: 0, steps_blocked: 0, calls: 0, error: "GROQ_API_KEY is not set" } };
  try {
    return await writeNotes(desk, cache, groqAsk(key), now);
  } catch (e) {
    return { ...cache, stats: { at: now.toISOString(), tried: 0, passed: 0, repeats_blocked: 0, steps_blocked: 0, calls: 0, error: String(e).slice(0, 160) } };
  }
}

async function writeFiles(files: Record<string, unknown>, at: string) {
  const rows = Object.entries(files).map(([name, body]) => ({ name, body, generated_at: at, updated_at: at }));
  const r = await fetch(`${URL_}/rest/v1/site_files?on_conflict=name`, { method: "POST", headers: { ...H, Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(rows) });
  if (!r.ok) throw new Error(`site_files write ${r.status} ${await r.text()}`);
}

Deno.serve(async (req) => {
  if (!(await keyOk(req))) return new Response("forbidden", { status: 403 });
  const now = new Date();
  const at = now.toISOString();
  const since = new Date(+now - 3 * 36e5).toISOString();
  const r = await fetch(`${URL_}/rest/v1/agent_runs?select=agent,refresh,started_at,finished_at,items,errors,note&finished_at=gte.${since}&order=finished_at.desc&limit=2000`, { headers: H });
  if (!r.ok) return new Response(JSON.stringify({ ok: false, error: `agent_runs read ${r.status}` }), { status: 500 });
  const runs: Beat[] = await r.json();
  const sup = supervise(runs, now);
  const sources = await readFile("sources.json");
  // Where the voices come from: the open source model in the visitor's browser, so no key is involved.
  const voice = { engine: "Kokoro 82M in the browser", checked_at: at };
  // Quality, speed and cost per agent over the last 24 hours, for the admin charts. The same runs go to
  // Langfuse as traces when its keys are set (each refresh sends them itself).
  const day = await fetch(`${URL_}/rest/v1/agent_runs?select=agent,refresh,started_at,finished_at,items,errors&finished_at=gte.${new Date(+now - 864e5).toISOString()}&limit=20000`, { headers: H }).then((x) => (x.ok ? x.json() : [])).catch(() => []) as Beat[];
  const [soc, vj] = await Promise.all([readFile("soc.json"), readFile("voice.json")]);
  const byAgent = new Map<string, { runs: number; clean: number; secs: number; items: number }>();
  // Runs logged before the renames count under the agent's current name.
  // (The full rename list is imported from agents.ts; a short local copy here kept the 21 Dec names apart.)
  const byRefresh = new Map<string, { runs: Set<string>; secs: number; n: number }>();
  for (const b of day) {
    if (b.agent === "Supervisor" || b.agent.endsWith("-refresh")) continue;
    b.agent = RENAMED[b.agent] ?? b.agent;
    const rf = byRefresh.get(b.refresh) ?? { runs: new Set<string>(), secs: 0, n: 0 };
    if (!rf.runs.has(b.started_at)) { rf.runs.add(b.started_at); rf.secs += Math.max(0, (+new Date(b.finished_at) - +new Date(b.started_at)) / 1000); rf.n++; }
    byRefresh.set(b.refresh, rf);
    const m = byAgent.get(b.agent) ?? { runs: 0, clean: 0, secs: 0, items: 0 };
    m.runs++; if (!b.errors) m.clean++;
    m.secs += Math.max(0, (+new Date(b.finished_at) - +new Date(b.started_at)) / 1000);
    m.items += b.items ?? 0;
    byAgent.set(b.agent, m);
  }
  const bz = soc?.false_positives?.this_refresh ?? {};
  const cons = soc?.consistency;
  const urgent = (soc?.cases ?? []).filter((c: { state: string; severity: string }) => c.state !== "Closed" && (c.severity === "critical" || c.severity === "high")).length;
  const metrics = {
    window: "last 24 hours",
    at,
    agents: [...byAgent.entries()].map(([agent, m]) => ({
      agent, runs: m.runs, clean_rate: m.runs ? m.clean / m.runs : 0, avg_seconds: m.runs ? m.secs / m.runs : 0, items_per_run: m.runs ? m.items / m.runs : 0,
      // No agent uses a paid model: the agents run on code and public feeds, the voices on an open source model.
      cost_chars_per_case: 0,
    })).sort((a, b) => a.agent.localeCompare(b.agent)),
    // How long each scheduled job takes from start to finish, averaged over its runs today.
    jobs: [...byRefresh.entries()].map(([refresh, r]) => ({ refresh, runs: r.n, avg_seconds: r.n ? r.secs / r.n : 0 })).sort((a, b) => a.refresh.localeCompare(b.refresh)),
    quality: {
      buza_pass_rate: bz.checks ? (bz.passed ?? 0) / bz.checks : null,
      consistency: cons?.total ? cons.passed / cons.total : null,
    },
    cost: { paid_chars_today: 0, urgent_cases: urgent },
  };
  // Read back the newest traces from Langfuse, so the admin page shows they really landed.
  const landed = await recentTraces((k) => Deno.env.get(k), 10);
  const project = await langfuseProject((k) => Deno.env.get(k));
  const langfuse = { landed, project, configured: Boolean(Deno.env.get("LANGFUSE_PUBLIC_KEY") && Deno.env.get("LANGFUSE_SECRET_KEY")), host: (Deno.env.get("LANGFUSE_HOST") ?? Deno.env.get("LANGFUSE_BASE_URL") ?? "https://cloud.langfuse.com").replace(/\/+$/, "") };
  // The freshness guard: every data file and every agent the database knows (three days of
  // heartbeats, plus every planned agent), flagged when over an hour old.
  const [fileRows, lastRows] = await Promise.all([
    fetch(`${URL_}/rest/v1/site_files?select=name,updated_at`, { headers: H }).then((x) => (x.ok ? x.json() : [])).catch(() => []),
    fetch(`${URL_}/rest/v1/agent_runs?select=agent,refresh,finished_at&order=finished_at.desc&limit=20000`, { headers: H }).then((x) => (x.ok ? x.json() : [])).catch(() => []),
  ]);
  const seenLast = new Map<string, { agent: string; refresh: string; last: string }>();
  for (const b of lastRows as { agent: string; refresh: string; finished_at: string }[]) {
    const k = `${b.agent}|${b.refresh}`;
    if (!seenLast.has(k)) seenLast.set(k, { agent: b.agent, refresh: b.refresh, last: b.finished_at });
  }
  for (const p of PLAN) {
    const k = `${p.agent}|${p.refresh}`;
    if (![...seenLast.values()].some((x) => (RENAMED[x.agent] ?? x.agent) === p.agent && x.refresh === p.refresh)) seenLast.set(k, { agent: p.agent, refresh: p.refresh, last: "1970-01-01T00:00:00Z" });
  }
  const fresh = freshness(fileRows, [...seenLast.values()].filter((x) => x.agent !== "Supervisor" || x.refresh === "agent-supervisor"), RENAMED, now);
  // The ops files the old laptop pipeline used to write, now built here from the live data.
  const [news, latestEv, incidents, scoreboard, prevDesk, prevNotes] = await Promise.all([readFile("news.json"), readFile("events.json"), readFile("incidents.json"), readFile("scoreboard.json"), readFile("desk.json"), readFile("case_notes.json")]);
  const ops = buildOps(day, soc, sources, vj, scoreboard, now);
  const quality = buildQuality({ "events.json": latestEv, "news.json": news, "soc.json": soc }, fresh, now);
  const desk = buildDesk(prevDesk, soc, news, incidents, now);
  const notes = await caseNotes(desk, prevNotes, now);
  const files: Record<string, unknown> = {
    "agents.json": { ...sup, voice, metrics, langfuse, freshness: fresh, generated_at: at, by: "Tumelo", schedule: "every 15 minutes, apart from the refreshes" },
    "ops.json": ops,
    "quality.json": quality,
    "skeptic.json": buildSkeptic(soc, now),
    "desk.json": applyNotes(desk, notes),
    "case_notes.json": notes,
  };
  if (sources?.groups?.length) files["sources.json"] = agentCases(sources, sup, now);
  await writeFiles(files, at);
  // Its own heartbeat, and three days of history kept on the free tier.
  await fetch(`${URL_}/rest/v1/agent_runs`, { method: "POST", headers: { ...H, Prefer: "return=minimal" }, body: JSON.stringify([{ agent: "Supervisor", refresh: "agent-supervisor", started_at: at, finished_at: new Date().toISOString(), items: sup.agents.length, errors: sup.agents.filter((a) => a.status !== "on schedule").length, note: sup.summary }]) });
  await fetch(`${URL_}/rest/v1/agent_runs?finished_at=lt.${new Date(+now - 3 * 864e5).toISOString()}`, { method: "DELETE", headers: H });
  return Response.json({ ok: true, at, langfuse: landed, summary: sup.summary, freshness: fresh.summary, quality_passed: quality.passed, voice_engine: voice.engine, case_notes: { segments: (files["desk.json"] as { ai?: { segments?: number } | null }).ai?.segments ?? 0, ...notes.stats }, flagged: sup.agents.filter((a) => a.status !== "on schedule").map((a) => `${a.agent} (${a.refresh}): ${a.status}`) });
});

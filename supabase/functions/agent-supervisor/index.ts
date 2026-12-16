// The agent supervisor, owned by Lindela. It runs on its own pg_cron schedule (4, 19, 34 and 49
// minutes past each hour), apart from the two refreshes, so it notices a refresh that never ran.
// It reads every agent's heartbeats from agent_runs, flags any agent that missed its runs,
// produced nothing or hit errors, opens or closes Lindela's health cases, and writes agents.json
// for the admin page's status strip and the desk's one line. It keeps three days of heartbeats.

import { agentCases, supervise, type Beat } from "./agents.ts";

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
  // Where the voices come from: whether an ElevenLabs key is set as a Supabase secret (never the key itself).
  const voice = { elevenlabs_key_set: Boolean(Deno.env.get("ELEVENLABS_API_KEY")), checked_at: at };
  const files: Record<string, unknown> = { "agents.json": { ...sup, voice, generated_at: at, by: "Lindela", schedule: "every 15 minutes, apart from the refreshes" } };
  if (sources?.groups?.length) files["sources.json"] = agentCases(sources, sup, now);
  await writeFiles(files, at);
  // Its own heartbeat, and three days of history kept on the free tier.
  await fetch(`${URL_}/rest/v1/agent_runs`, { method: "POST", headers: { ...H, Prefer: "return=minimal" }, body: JSON.stringify([{ agent: "Supervisor", refresh: "agent-supervisor", started_at: at, finished_at: new Date().toISOString(), items: sup.agents.length, errors: sup.agents.filter((a) => a.status !== "on schedule").length, note: sup.summary }]) });
  await fetch(`${URL_}/rest/v1/agent_runs?finished_at=lt.${new Date(+now - 3 * 864e5).toISOString()}`, { method: "DELETE", headers: H });
  return Response.json({ ok: true, at, summary: sup.summary, elevenlabs_key_set: voice.elevenlabs_key_set, flagged: sup.agents.filter((a) => a.status !== "on schedule").map((a) => `${a.agent} (${a.refresh}): ${a.status}`) });
});

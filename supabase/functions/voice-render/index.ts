// Izwi's voice step. The voices are open source now: Kokoro 82M (Apache 2.0) runs in the visitor's
// browser, one distinct voice per agent (voices.ts), so nothing is voiced or paid for here.
// This step runs on its own pg_cron schedule (10, 25, 40 and 55 past each hour) and publishes
// voice.json: the engine, each agent's voice, and a check that every agent speaking on an open case
// has a voice of its own. Siza reads the same file in its voice checks.

import { sendTrace } from "./tracing.ts";
import { beatsFor, PLAN } from "./agents.ts";
import { AGENT_VOICES, ENGINE, checkVoices } from "./voices.ts";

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
async function writeFile(name: string, body: unknown, at: string) {
  const r = await fetch(`${URL_}/rest/v1/site_files?on_conflict=name`, { method: "POST", headers: { ...H, Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify([{ name, body, generated_at: at, updated_at: at }]) });
  if (!r.ok) throw new Error(`site_files write ${r.status} ${await r.text()}`);
}

Deno.serve(async (req) => {
  if (!(await keyOk(req))) return new Response("forbidden", { status: 403 });
  const at = new Date().toISOString();
  const soc = await readFile("soc.json");
  const body = {
    engine: `${ENGINE.name} (${ENGINE.licence}), run ${ENGINE.runs}`,
    model: ENGINE.model,
    fallback: "the browser's own voice, on a device that cannot run the model",
    voices: AGENT_VOICES.map((v) => ({ agent: v.agent, key: v.key, role: v.role, voice: v.voice, speed: v.speed, why: v.why })),
    clips: {},
    generated_at: at,
  };
  const checks = checkVoices(PLAN.map((p) => p.agent), soc, body);
  const problems = checks.filter((c) => !c.ok);
  await writeFile("voice.json", { ...body, checks }, at);
  const done_at = new Date().toISOString();
  const beats = beatsFor("voice-render", at, done_at, { Izwi: { items: AGENT_VOICES.length, errors: problems.length, note: problems.length ? problems.map((p) => p.finding).join("; ").slice(0, 200) : `${AGENT_VOICES.length} agent voices set, every open case line has a voice` } });
  await fetch(`${URL_}/rest/v1/agent_runs`, { method: "POST", headers: { ...H, Prefer: "return=minimal" }, body: JSON.stringify(beats) });
  const trace = await sendTrace((k) => Deno.env.get(k), "voice-render", at, done_at, beats,
    [{ name: "voice_checks", value: checks.length ? (checks.length - problems.length) / checks.length : 1, agent: "Izwi", comment: `${checks.length - problems.length} of ${checks.length} voice checks passed` }], []);
  return Response.json({ ok: true, at, voices: AGENT_VOICES.length, checks, langfuse: trace });
});

// Thandi's voice step. The voices are open source: Kokoro 82M (Apache 2.0), one distinct voice per
// agent (voices.ts). Runs on its own pg_cron schedule (10, 25, 40 and 55 past each hour).
// - Lists every line worth pre-making (the SOC Lead line, every open case, Thandi's explanations),
//   split into the same sentence chunks the site plays.
// - Reads which clips already exist from the manifest in web/public/clips on main (the site serves them).
// - voice.json: each agent's voice, the checks, and the clips that exist (key to file, with the
//   commit they live on), so phones play small files. voice_jobs.json: the clips still to make.
// - When clips are missing, starts the voice-clips workflow on GitHub's free runners, which makes
//   them with Kokoro and publishes them to the tag. That needs the GITHUB_DISPATCH_TOKEN secret
//   (a fine grained token for this repo with Actions read and write only). Without it, nothing
//   breaks: the browser makes any missing line itself.

import { sendTrace } from "./tracing.ts";
import { beatsFor, PLAN } from "./agents.ts";
import { AGENT_VOICES, ELEVEN_MODEL, ELEVEN_VOICE_IDS, ENGINE, LEXICON_IPA, VOICE_PROVIDER, checkVoices, clipJobs, introStory, voiceLines } from "./voices.ts";
import { guideLines } from "./agents.ts";

const UA = "threat-city-pipeline/0.1 (portfolio research project)";
const REPO = "IkechukwuObi/threat-city-africa";
const GUIDE_URL = `https://raw.githubusercontent.com/${REPO}/main/web/lib/guide.ts`;
const MANIFEST_URL = `https://raw.githubusercontent.com/${REPO}/main/web/public/clips/manifest.json`;
const DISPATCH_TOKEN = Deno.env.get("GITHUB_DISPATCH_TOKEN") ?? "";
// Clips made per runner job, most urgent first; the rest wait for the next run.
const JOB_CAP = 600;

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
async function sha16(text: string) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
}
async function writeFile(name: string, body: unknown, at: string) {
  const r = await fetch(`${URL_}/rest/v1/site_files?on_conflict=name`, { method: "POST", headers: { ...H, Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify([{ name, body, generated_at: at, updated_at: at }]) });
  if (!r.ok) throw new Error(`site_files write ${r.status} ${await r.text()}`);
}

Deno.serve(async (req) => {
  if (!(await keyOk(req))) return new Response("forbidden", { status: 403 });
  const at = new Date().toISOString();
  const [soc, prev, standup, news] = await Promise.all([readFile("soc.json"), readFile("voice.json"), readFile("standup.json"), readFile("news.json")]);
  // Every clip the desk could play, and which exist on the site already.
  const guide = await fetch(GUIDE_URL, { headers: { "User-Agent": UA } }).then((r) => (r.ok ? r.text() : "")).then(guideLines).catch(() => [] as string[]);
  // The morning standup is new each day: its lines are queued too, each in its own agent's voice.
  const standupLines = ((standup?.lines ?? []) as { agent?: string; text?: string }[])
    .filter((l) => typeof l.agent === "string" && typeof l.text === "string" && l.text.trim())
    .map((l) => ({ agent: l.agent as string, text: l.text as string }));
  const jobs = clipJobs([...voiceLines(soc, guide, news ?? {}), ...standupLines]);
  // Today's top story for Thandi's intro: the site reads it from voice.json, so the words it plays are
  // exactly the words listed for a clip here.
  const introLine = introStory(soc, news ?? {});
  const manifest: { ref?: string; files?: string[] } = await fetch(`${MANIFEST_URL}?t=${Date.now()}`, { headers: { "User-Agent": UA } })
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}));
  const have = new Set(manifest.files ?? []);
  const ref = manifest.ref === "site" || (manifest.ref && /^[a-f0-9]{40}$/.test(manifest.ref)) ? manifest.ref! : null;
  const clips: Record<string, string> = {};
  const needed: (typeof jobs[number] & { file: string })[] = [];
  const live: string[] = [];
  for (const j of jobs) {
    const file = `${await sha16(j.key)}.mp3`;
    live.push(file);
    if (ref && have.has(file)) clips[j.key] = file;
    else needed.push({ ...j, file });
  }
  // Start the runner when clips are missing, at most once every 12 minutes.
  let dispatch = prev?.dispatch ?? { at: null, status: null };
  const since = dispatch.at ? (Date.now() - Date.parse(dispatch.at)) / 60000 : Infinity;
  if (needed.length && since >= 12) {
    if (!DISPATCH_TOKEN) dispatch = { at: dispatch.at, status: "the Supabase schedule lists new lines every 15 minutes; they stay silent until the next batch of clips is recorded" };
    else {
      const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/voice-clips.yml/dispatches`, {
        method: "POST",
        headers: { Authorization: `Bearer ${DISPATCH_TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": UA, "X-GitHub-Api-Version": "2022-11-28" },
        body: JSON.stringify({ ref: "main" }),
      }).catch((e) => ({ ok: false, status: 0, text: async () => String(e) } as unknown as Response));
      dispatch = { at, status: r.ok ? `started the clip maker for ${needed.length} lines` : `GitHub answered ${r.status}: ${(await r.text()).slice(0, 120)}` };
    }
  }
  await writeFile("voice_jobs.json", { generated_at: at, provider: VOICE_PROVIDER, eleven_model: ELEVEN_MODEL, lexicon: LEXICON_IPA, needed: needed.slice(0, JOB_CAP), more: Math.max(0, needed.length - JOB_CAP), live_files: live }, at);
  const body = {
    engine: VOICE_PROVIDER === "elevenlabs"
      ? `ElevenLabs (${ELEVEN_MODEL}), pre-made clips, with ${ENGINE.name} ${ENGINE.runs} when a clip is missing`
      : `${ENGINE.name} (${ENGINE.licence}), pre-made clips, and made ${ENGINE.runs} when a clip is missing`,
    provider: VOICE_PROVIDER,
    eleven_slots: Object.values(ELEVEN_VOICE_IDS).filter(Boolean).length,
    model: ENGINE.model,
    fallback: "the browser's own voice, on a device that cannot run the model and has no clip",
    voices: AGENT_VOICES.map((v) => ({ agent: v.agent, key: v.key, role: v.role, voice: v.voice, speed: v.speed, why: v.why })),
    audio_ref: ref,
    clips,
    premade: { ready: Object.keys(clips).length, missing: needed.length, total: jobs.length },
    intro_story: introLine,
    dispatch,
    token_set: Boolean(DISPATCH_TOKEN),
    generated_at: at,
  };
  const checks = checkVoices(PLAN.map((p) => p.agent), soc, body);
  const problems = checks.filter((c) => !c.ok);
  await writeFile("voice.json", { ...body, checks }, at);
  const done_at = new Date().toISOString();
  const beats = beatsFor("voice-render", at, done_at, { Thandi: { items: Object.keys(clips).length, errors: problems.length, note: problems.length ? problems.map((p) => p.finding).join("; ").slice(0, 200) : `${Object.keys(clips).length} of ${jobs.length} lines pre-made, ${needed.length} still to make; ${dispatch.status ?? "clip maker not needed"}` } });
  await fetch(`${URL_}/rest/v1/agent_runs`, { method: "POST", headers: { ...H, Prefer: "return=minimal" }, body: JSON.stringify(beats) });
  const trace = await sendTrace((k) => Deno.env.get(k), "voice-render", at, done_at, beats,
    [{ name: "voice_checks", value: checks.length ? (checks.length - problems.length) / checks.length : 1, agent: "Thandi", comment: `${checks.length - problems.length} of ${checks.length} voice checks passed` }], []);
  return Response.json({ ok: true, at, voices: AGENT_VOICES.length, premade: body.premade, dispatch, checks, langfuse: trace });
});

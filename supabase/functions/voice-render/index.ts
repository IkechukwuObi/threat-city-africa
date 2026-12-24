// Thandi's voice step. The voices are open source: Kokoro 82M (Apache 2.0), one distinct voice per
// agent (voices.ts). Runs on its own pg_cron schedule (10, 25, 40 and 55 past each hour).
// - Lists every line worth pre-making (the SOC Lead line, every open case, Thandi's explanations),
//   split into the same sentence chunks the site plays.
// - Reads which clips already exist from the manifest in web/public/clips on main (the site serves them).
// - voice.json: each agent's voice, the checks, and the clips that exist (key to file, with the
//   commit they live on), so phones play small files. voice_jobs.json: the clips still to make.
// - When clips are missing, asks Thandi's clip recorder on the site (web/api/clip.py, Kokoro 82M on
//   Vercel) to make them, a few at a time, and keeps them in Supabase Storage (bucket "clips"), where
//   the site plays them from. Until 24 Dec this step started a GitHub runner that needed a token
//   nobody set, so the list of missing clips grew while the job still reported success; now a run
//   whose recorder fails, or whose backlog grows, is reported as a problem.

import { sendTrace } from "./tracing.ts";
import { beatsFor, PLAN } from "./agents.ts";
import { AGENT_VOICES, ELEVEN_MODEL, ELEVEN_VOICE_IDS, ENGINE, LEXICON_IPA, VOICE_PROVIDER, checkVoices, clipJobs, introStory, voiceLines } from "./voices.ts";
import { guideLines } from "./agents.ts";

const UA = "threat-city-pipeline/0.1 (portfolio research project)";
const REPO = "IkechukwuObi/threat-city-africa";
const GUIDE_URL = `https://raw.githubusercontent.com/${REPO}/main/web/lib/guide.ts`;
const MANIFEST_URL = `https://raw.githubusercontent.com/${REPO}/main/web/public/clips/manifest.json`;
// Lines kept in the list, most urgent first; the rest wait for the next run.
const JOB_CAP = 600;
// Thandi's clip recorder on the site, and how it is asked: a few calls at once, each told which
// files to make (it makes only lines on this list, within about 40 seconds).
const RECORDER = Deno.env.get("CLIP_RECORDER_URL") ?? "https://threat-city-africa.vercel.app/api/clip";
const RECORDER_CALLS = 3;
const PER_CALL = 8;
const BUCKET = "clips";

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

// The clips kept in Supabase Storage.
async function storedClips(): Promise<Set<string>> {
  const out = new Set<string>();
  for (let offset = 0; offset < 20000; offset += 1000) {
    const r = await fetch(`${URL_}/storage/v1/object/list/${BUCKET}`, { method: "POST", headers: H, body: JSON.stringify({ prefix: "", limit: 1000, offset }) });
    if (!r.ok) break;
    const rows = (await r.json()) as { name?: string }[];
    for (const o of rows) if (o.name && /^[a-f0-9]{16}\.mp3$/.test(o.name)) out.add(o.name);
    if (rows.length < 1000) break;
  }
  return out;
}
async function storeClip(file: string, b64: string): Promise<boolean> {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  if (bytes.length < 500) return false;
  const r = await fetch(`${URL_}/storage/v1/object/${BUCKET}/${file}`, { method: "POST", headers: { ...H, "Content-Type": "audio/mpeg", "x-upsert": "true", "cache-control": "31536000" }, body: bytes });
  return r.ok;
}
async function dropClips(files: string[]) {
  for (let i = 0; i < files.length; i += 100) {
    await fetch(`${URL_}/storage/v1/object/${BUCKET}`, { method: "DELETE", headers: H, body: JSON.stringify({ prefixes: files.slice(i, i + 100) }) });
  }
}
type Recorded = { made: string[]; failed: number; errors: string[] };
// Ask the recorder for the most urgent missing clips, in a few calls at once, and keep what it makes.
async function record(files: string[], deskKey: string): Promise<Recorded> {
  const out: Recorded = { made: [], failed: 0, errors: [] };
  const batches: string[][] = [];
  for (let i = 0; i < Math.min(files.length, RECORDER_CALLS * PER_CALL); i += PER_CALL) batches.push(files.slice(i, i + PER_CALL));
  await Promise.all(batches.map(async (batch) => {
    try {
      const r = await fetch(RECORDER, { method: "POST", headers: { "Content-Type": "application/json", "x-desk-key": deskKey, "User-Agent": UA }, body: JSON.stringify({ files: batch }), signal: AbortSignal.timeout(75000) });
      if (!r.ok) { out.errors.push(`recorder answered ${r.status}`); return; }
      const res = (await r.json()) as { made?: { file: string; mp3: string }[]; failed?: unknown[] };
      out.failed += res.failed?.length ?? 0;
      for (const m of res.made ?? []) {
        if (/^[a-f0-9]{16}\.mp3$/.test(m.file) && (await storeClip(m.file, m.mp3))) out.made.push(m.file);
        else out.failed += 1;
      }
    } catch (e) {
      out.errors.push(`recorder unreachable: ${String(e).slice(0, 80)}`);
    }
  }));
  return out;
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
  const stored = await storedClips();
  const clips: Record<string, string> = {};
  const needed: (typeof jobs[number] & { file: string })[] = [];
  const live: string[] = [];
  for (const j of jobs) {
    const file = `${await sha16(j.key)}.mp3`;
    live.push(file);
    if ((ref && have.has(file)) || stored.has(file)) clips[j.key] = file;
    else needed.push({ ...j, file });
  }
  // List first, so the recorder reads exactly these lines; then record the most urgent.
  await writeFile("voice_jobs.json", { generated_at: at, provider: VOICE_PROVIDER, eleven_model: ELEVEN_MODEL, lexicon: LEXICON_IPA, needed: needed.slice(0, JOB_CAP), more: Math.max(0, needed.length - JOB_CAP), live_files: live }, at);
  const deskKey = req.headers.get("x-desk-key") ?? "";
  let recorded: Recorded = { made: [], failed: 0, errors: [] };
  if (needed.length && VOICE_PROVIDER === "kokoro") recorded = await record(needed.map((n) => n.file), deskKey);
  const madeSet = new Set(recorded.made);
  for (const n of needed) if (madeSet.has(n.file)) { clips[n.key] = n.file; stored.add(n.file); }
  const stillNeeded = needed.filter((n) => !madeSet.has(n.file));
  // Clips no longer on the desk leave Storage, so it stays small.
  const liveSet = new Set(live);
  const gone = [...stored].filter((f) => !liveSet.has(f));
  if (gone.length) { await dropClips(gone); for (const f of gone) stored.delete(f); }
  const prevMissing = (prev?.premade?.missing as number | undefined) ?? null;
  const dispatch = {
    at,
    status: !needed.length
      ? "every line has a clip"
      : recorded.errors.length && !recorded.made.length
        ? `recorder failed (${recorded.errors[0]}); ${stillNeeded.length} lines still silent`
        : `recorded ${recorded.made.length} of ${needed.length} missing lines${recorded.failed ? `, ${recorded.failed} failed` : ""}`,
    recorded: recorded.made.length,
    failed: recorded.failed,
    errors: recorded.errors.slice(0, 3),
  };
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
    premade: { ready: Object.keys(clips).length, missing: stillNeeded.length, total: jobs.length },
    // Clips kept in Supabase Storage (the rest are on the site in web/public/clips).
    stored: [...stored].filter((f) => liveSet.has(f)).sort(),
    stored_base: `${URL_}/storage/v1/object/public/${BUCKET}/`,
    intro_story: introLine,
    dispatch,
    recorder: RECORDER,
    generated_at: at,
  };
  const checks = checkVoices(PLAN.map((p) => p.agent), soc, body);
  // The job is only a success when the recorder works and the backlog is not growing.
  const recorderBroken = needed.length > 0 && VOICE_PROVIDER === "kokoro" && !recorded.made.length;
  const growing = prevMissing !== null && stillNeeded.length > prevMissing && stillNeeded.length > 10;
  if (recorderBroken) checks.push({ ok: false, check: "clip recorder", finding: `the clip recorder made nothing this run (${recorded.errors[0] ?? `${recorded.failed} failed`}); ${stillNeeded.length} lines are silent on phones` } as typeof checks[number]);
  if (growing) checks.push({ ok: false, check: "clip backlog", finding: `missing clips grew from ${prevMissing} to ${stillNeeded.length}` } as typeof checks[number]);
  const problems = checks.filter((c) => !c.ok);
  await writeFile("voice.json", { ...body, checks }, at);
  const done_at = new Date().toISOString();
  const beats = beatsFor("voice-render", at, done_at, { Thandi: { items: Object.keys(clips).length, errors: problems.length, note: problems.length ? problems.map((p) => p.finding).join("; ").slice(0, 200) : `${Object.keys(clips).length} of ${jobs.length} lines pre-made, ${stillNeeded.length} still to make; ${dispatch.status}` } });
  await fetch(`${URL_}/rest/v1/agent_runs`, { method: "POST", headers: { ...H, Prefer: "return=minimal" }, body: JSON.stringify(beats) });
  const trace = await sendTrace((k) => Deno.env.get(k), "voice-render", at, done_at, beats,
    [{ name: "voice_checks", value: checks.length ? (checks.length - problems.length) / checks.length : 1, agent: "Thandi", comment: `${checks.length - problems.length} of ${checks.length} voice checks passed` }], []);
  return Response.json({ ok: true, at, voices: AGENT_VOICES.length, premade: body.premade, dispatch, checks, langfuse: trace });
});

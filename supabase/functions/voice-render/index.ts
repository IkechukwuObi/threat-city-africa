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
import { cityLines } from "./cityVoice.ts";
import { beatsFor, PLAN } from "./agents.ts";
import { AGENT_VOICES, ELEVEN_LIVE, ELEVEN_MODEL, ELEVEN_VOICE_IDS, ENGINE, LEXICON_IPA, THEMBA_QUIPS, NARRATOR, VOICE_PROVIDER, checkVoices, clipJobs, introStory, voiceLines, withPauses } from "./voices.ts";

const UA = "threat-city-pipeline/0.1 (portfolio research project)";
const REPO = "IkechukwuObi/threat-city-africa";
const GUIDE_URL = `https://raw.githubusercontent.com/${REPO}/main/web/lib/guide.ts`;
const MANIFEST_URL = `https://raw.githubusercontent.com/${REPO}/main/web/public/clips/manifest.json`;
// Lines kept in the list, most urgent first; the rest wait for the next run.
const JOB_CAP = 600;
// Thandi's clip recorder on the site, and how it is asked: a few calls at once, each told which
// files to make (it makes only lines on this list, within about 40 seconds).
// Off since the move to Cloudflare Pages (28 Dec): the site is static files there and cannot run the
// Python recorder. Set CLIP_RECORDER_URL to a host that runs recorder/clip.py to turn it back on
// (recorder/README.md: a free Hugging Face Space; Mandla listens to every clip before it is stored).
// Until then, ElevenLabs makes the clips of the voices Ike has picked, and a line with no clip is made
// on the visitor's own device, with the model served by the site itself (public/kokoro, since 29 Dec).
// Since 1 Jan the address can also be kept in voice_config.recorder_url, so it is set once, with no redeploy.
const RECORDER_ENV = Deno.env.get("CLIP_RECORDER_URL") ?? "";
let RECORDER = RECORDER_ENV;
const RECORDER_CALLS = 3;
const PER_CALL = 8;
const BUCKET = "clips";
// ElevenLabs, for the four voices Ike picked by ear (ELEVEN_LIVE; parked since 29 Dec, ELEVEN_ON in voices.ts). Its characters are paid for, so a
// cap per day and per month keeps the bill inside his plan; lines past the cap play the open source
// clip of the same agent until the next day.
const ELEVEN_KEY = Deno.env.get("ELEVENLABS_API_KEY") ?? "";
const ELEVEN_FIRST_DAY_CAP = 12000; // the first day fills the welcome, the tour and the top cases
const ELEVEN_DAY_CAP = 2500;
const ELEVEN_MONTH_CAP = 20000;
const ELEVEN_RUN_CAP = 4000;
const ELEVEN_SETTINGS = { stability: 0.5, similarity_boost: 0.8, style: 0.15, use_speaker_boost: true, speed: 1.0 };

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

// Lines from web/lib/guide.ts and who says them: the welcome, the tour and the short section briefs
// are the narrator's; the longer section explanations and the page lines are Thandi's.
function guideCues(source: string): { agent: string; text: string }[] {
  const out: { agent: string; text: string }[] = [];
  for (const sec of source.split(/\nexport const /)) {
    const name = sec.split(/[:\s=]/)[0];
    for (const m of sec.matchAll(/\b(text|brief):\s*"((?:[^"\\]|\\.)*)"/g)) {
      let text = "";
      try { text = JSON.parse(`"${m[2]}"`); } catch { continue; }
      const narrator = name === "TOUR_LINES" || name === "WELCOME" || name === "WELCOME_CLOSE" || (name === "GUIDE" && m[1] === "brief");
      out.push({ agent: narrator ? NARRATOR.agent : "Thandi", text });
    }
  }
  return out;
}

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
// The voice issue log (Ike, 1 Jan: "track these issues"). One open entry per kind of fault; a fault that
// keeps happening updates its entry, and the entry closes when the lines are recorded again.
async function openIssue(key: string, what: string, lines: number, cause: string) {
  const now = new Date().toISOString();
  const r = await fetch(`${URL_}/rest/v1/voice_issues?select=id,lines_affected&status=eq.open&issue_key=eq.${encodeURIComponent(key)}`, { headers: H });
  const rows = r.ok ? ((await r.json()) as { id: number; lines_affected: number }[]) : [];
  if (rows[0]) {
    await fetch(`${URL_}/rest/v1/voice_issues?id=eq.${rows[0].id}`, { method: "PATCH", headers: { ...H, Prefer: "return=minimal" }, body: JSON.stringify({ last_seen: now, what_broke: what, lines_affected: Math.max(rows[0].lines_affected, lines) }) });
  } else {
    await fetch(`${URL_}/rest/v1/voice_issues`, { method: "POST", headers: { ...H, Prefer: "return=minimal" }, body: JSON.stringify({ issue_key: key, what_broke: what, lines_affected: lines, cause }) });
  }
}
async function closeIssues(keys: string[], fix: string) {
  const now = new Date().toISOString();
  await fetch(`${URL_}/rest/v1/voice_issues?status=eq.open&issue_key=in.(${keys.join(",")})`, { method: "PATCH", headers: { ...H, Prefer: "return=minimal" }, body: JSON.stringify({ status: "fixed", fixed_at: now, fix }) });
}
async function recorderFromConfig(): Promise<string> {
  const r = await fetch(`${URL_}/rest/v1/voice_config?select=recorder_url&id=eq.1`, { headers: H }).catch(() => null);
  const url = r && r.ok ? ((await r.json()) as { recorder_url?: string | null }[])[0]?.recorder_url ?? "" : "";
  // Only the service role writes this row. The address gets the desk key, so it must be https.
  return /^https:\/\/[a-z0-9.-]+(:\d+)?\/?[a-z0-9/_-]*$/i.test(url) ? url : "";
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

type Usage = { start_day: string; day: string; day_chars: number; month: string; month_chars: number };
// Make the most urgent ElevenLabs clips this run can afford, a few at a time, and keep them.
async function elevenRecord(jobs: { file: string; text: string; eleven_id: string }[], usage: Usage): Promise<Recorded> {
  const out: Recorded = { made: [], failed: 0, errors: [] };
  if (!ELEVEN_KEY || !jobs.length) return out;
  const dayCap = usage.day === usage.start_day ? ELEVEN_FIRST_DAY_CAP : ELEVEN_DAY_CAP;
  let budget = Math.min(ELEVEN_RUN_CAP, dayCap - usage.day_chars, ELEVEN_MONTH_CAP - usage.month_chars);
  const pick: typeof jobs = [];
  for (const j of jobs) {
    // A line too long for what is left today waits; shorter lines behind it still go.
    if (j.text.length > budget) continue;
    budget -= j.text.length;
    pick.push(j);
  }
  for (let i = 0; i < pick.length; i += 3) {
    await Promise.all(pick.slice(i, i + 3).map(async (j) => {
      try {
        const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${j.eleven_id}?output_format=mp3_44100_64`, {
          method: "POST",
          headers: { "xi-api-key": ELEVEN_KEY, "Content-Type": "application/json", Accept: "audio/mpeg" },
          body: JSON.stringify({ text: withPauses(j.text), model_id: ELEVEN_MODEL, voice_settings: ELEVEN_SETTINGS }),
          signal: AbortSignal.timeout(45000),
        });
        if (!r.ok) { out.failed += 1; out.errors.push(`ElevenLabs answered ${r.status}`); return; }
        const bytes = new Uint8Array(await r.arrayBuffer());
        usage.day_chars += j.text.length;
        usage.month_chars += j.text.length;
        if (bytes.length < 500) { out.failed += 1; return; }
        const s = await fetch(`${URL_}/storage/v1/object/${BUCKET}/${j.file}`, { method: "POST", headers: { ...H, "Content-Type": "audio/mpeg", "x-upsert": "true", "cache-control": "31536000" }, body: bytes });
        if (s.ok) out.made.push(j.file); else out.failed += 1;
      } catch (e) {
        out.failed += 1;
        out.errors.push(`ElevenLabs unreachable: ${String(e).slice(0, 60)}`);
      }
    }));
  }
  return out;
}

Deno.serve(async (req) => {
  if (!(await keyOk(req))) return new Response("forbidden", { status: 403 });
  const at = new Date().toISOString();
  // Why this run started: a file changed (the trigger on site_files, 1 Jan) or the 15 minute sweep.
  const reason: string = await req.clone().json().then((b) => (typeof b?.reason === "string" ? b.reason.slice(0, 60) : "sweep")).catch(() => "sweep");
  const sweep = reason === "sweep";
  // A refresh writes several files in a few seconds: give it a moment so this run sees all of them.
  if (!sweep) await new Promise((r) => setTimeout(r, 6000));
  // Read the address fresh on every run: a warm instance kept the 1 Jan address after the laptop sent
  // a new one on 2 Jan, so the new tunnel was never used (2 Jan 13:40).
  RECORDER = RECORDER_ENV || (await recorderFromConfig());
  const prevJobs = await readFile("voice_jobs.json");
  // When each missing line was first listed, so a line left waiting is caught (30 minutes, Ike 1 Jan).
  const since = new Map<string, string>(((prevJobs?.needed ?? []) as { file?: string; since?: string }[]).filter((n) => n.file).map((n) => [n.file as string, n.since ?? (prevJobs?.generated_at as string) ?? at]));
  const [soc, prev, standup, news, latest, events, talk, themba] = await Promise.all([readFile("soc.json"), readFile("voice.json"), readFile("standup.json"), readFile("news.json"), readFile("latest.json"), readFile("events.json"), readFile("city_talk.json"), readFile("themba_talk.json")]);
  // Every clip the desk could play, and which exist on the site already.
  const guide = await fetch(GUIDE_URL, { headers: { "User-Agent": UA } }).then((r) => (r.ok ? r.text() : "")).then(guideCues).catch(() => [] as { agent: string; text: string }[]);
  // The morning standup is new each day: its lines are queued too, each in its own agent's voice.
  const standupLines = ((standup?.lines ?? []) as { agent?: string; text?: string }[])
    .filter((l) => typeof l.agent === "string" && typeof l.text === "string" && l.text.trim())
    .map((l) => ({ agent: l.agent as string, text: l.text as string }));
  // The City view's briefing for all three cities, from the same files the site reads (Ike, 29 Dec:
  // the City player was silent because none of its lines had a recorded clip).
  let city: { agent: string; text: string }[] = [];
  try { city = cityLines(latest, events, news, Date.now(), talk?.talks ?? null); } catch { city = []; }
  // Themba's tap-to-hear lines, in his own voice (city-talk writes them from the agents' real talk).
  const thembaLines = [themba?.opening, ...((themba?.lines ?? []) as unknown[])].filter((t): t is string => typeof t === "string" && !!t.trim()).concat(THEMBA_QUIPS).map((text) => ({ agent: "Themba", text }));
  const jobs = clipJobs([...voiceLines(soc, guide, news ?? {}), ...standupLines, ...city, ...thembaLines]);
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
  const needed: (typeof jobs[number] & { file: string; since: string })[] = [];
  const live: string[] = [];
  for (const j of jobs) {
    const file = `${await sha16(j.key)}.mp3`;
    live.push(file);
    if ((ref && have.has(file)) || stored.has(file)) clips[j.key] = file;
    else needed.push({ ...j, file, since: since.get(file) ?? at });
  }
  // The intro never goes quiet halfway (Ike, 2 Jan: "the intro stopped halfway"). Until today's top
  // story has its recording, the intro keeps the last top story that has one; the new one is still
  // listed above for the recorder and takes over the moment its clip exists.
  let introSpoken = introLine;
  {
    const keysOf = (line: string) => clipJobs([{ agent: NARRATOR.agent, text: line }]).filter((j) => j.provider !== "elevenlabs").map((j) => j.key);
    const ready = (line: string, map: Record<string, string>) => !!line && keysOf(line).every((k) => map[k] && ((ref && have.has(map[k])) || stored.has(map[k])));
    const before = typeof prev?.intro_story === "string" ? prev.intro_story : "";
    if (!ready(introLine, clips) && before && before !== introLine && ready(before, prev?.clips ?? {})) {
      introSpoken = before;
      for (const k of keysOf(before)) clips[k] = prev.clips[k];
    }
  }
  // The open source recorder makes the open source lines; ElevenLabs makes the four picked voices.
  const kokoroNeeded = needed.filter((n) => n.provider !== "elevenlabs");
  const elevenNeeded = needed.filter((n) => n.provider === "elevenlabs")
    .sort((a, b) => Number(b.agent === NARRATOR.agent) - Number(a.agent === NARRATOR.agent));
  // List first, so the recorder reads exactly these lines; then record the most urgent.
  await writeFile("voice_jobs.json", { generated_at: at, reason, provider: VOICE_PROVIDER, eleven_model: ELEVEN_MODEL, lexicon: LEXICON_IPA, needed: kokoroNeeded.slice(0, JOB_CAP), more: Math.max(0, kokoroNeeded.length - JOB_CAP), eleven_needed: elevenNeeded.length, live_files: live }, at);
  const deskKey = req.headers.get("x-desk-key") ?? "";
  const today = at.slice(0, 10);
  const pu = (prev?.eleven_usage ?? {}) as Partial<Usage>;
  const usage: Usage = {
    start_day: pu.start_day ?? today,
    day: today,
    day_chars: pu.day === today ? pu.day_chars ?? 0 : 0,
    month: today.slice(0, 7),
    month_chars: pu.month === today.slice(0, 7) ? pu.month_chars ?? 0 : 0,
  };
  const [kRec, eRec] = await Promise.all([
    RECORDER && kokoroNeeded.length && VOICE_PROVIDER === "kokoro" ? record(kokoroNeeded.map((n) => n.file), deskKey) : Promise.resolve({ made: [], failed: 0, errors: [] } as Recorded),
    elevenRecord(elevenNeeded, usage),
  ]);
  const recorded: Recorded = kRec;
  const madeSet = new Set([...kRec.made, ...eRec.made]);
  for (const n of needed) if (madeSet.has(n.file)) { clips[n.key] = n.file; stored.add(n.file); }
  const stillNeeded = needed.filter((n) => !madeSet.has(n.file));
  // Clips no longer on the desk leave Storage, so it stays small.
  const liveSet = new Set(live);
  const gone = [...stored].filter((f) => !liveSet.has(f));
  if (gone.length) { await dropClips(gone); for (const f of gone) stored.delete(f); }
  const prevMissing = (prev?.premade?.missing as number | undefined) ?? null;
  const kokoroMissingNow = stillNeeded.filter((n) => n.provider !== "elevenlabs").length;
  const dispatch = {
    at,
    status: !kokoroNeeded.length
      ? "every line has an open source clip"
      : !RECORDER
        ? `recorder off; ${kokoroMissingNow} open source lines are voiced on the visitor's device, with the model served by the site`
      : recorded.errors.length && !recorded.made.length
        ? `recorder failed (${recorded.errors[0]}); ${kokoroMissingNow} lines still silent`
        : `recorded ${recorded.made.length} of ${kokoroNeeded.length} missing lines${recorded.failed ? `, ${recorded.failed} failed` : ""}`,
    recorded: recorded.made.length,
    failed: recorded.failed,
    errors: recorded.errors.slice(0, 3),
  };
  // Why ElevenLabs lines are waiting, in plain words, so the backlog is never a mystery.
  const dayCapNow = usage.day === usage.start_day ? ELEVEN_FIRST_DAY_CAP : ELEVEN_DAY_CAP;
  const elevenWaiting = elevenNeeded.length - eRec.made.length;
  const nextMonth = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 1)).toISOString().slice(0, 10);
  const elevenStatus = !Object.keys(ELEVEN_LIVE).length
    ? "ElevenLabs parked until launch; every voice is open source"
    : !elevenWaiting
    ? "every ElevenLabs line is made"
    : !ELEVEN_KEY
      ? `${elevenWaiting} ElevenLabs lines wait: no ElevenLabs key is set; they play the open source voice`
      : usage.month_chars >= ELEVEN_MONTH_CAP - 50
        ? `${elevenWaiting} ElevenLabs lines wait for the monthly cap to reset on ${nextMonth} (${usage.month_chars} of ${ELEVEN_MONTH_CAP} characters used); they play the open source voice until then`
        : usage.day_chars >= dayCapNow - 50
          ? `${elevenWaiting} ElevenLabs lines wait for tomorrow's allowance (${usage.day_chars} of ${dayCapNow} characters used today); they play the open source voice until then`
          : eRec.errors.length || eRec.failed
            ? `${elevenWaiting} ElevenLabs lines wait: ${eRec.errors[0] ?? `${eRec.failed} clips could not be saved`}`
            : `made ${eRec.made.length} ElevenLabs lines, ${elevenWaiting} to go`;
  const body = {
    engine: Object.keys(ELEVEN_LIVE).length ? `${ENGINE.name} (${ENGINE.licence}) for most agents, ElevenLabs (${ELEVEN_MODEL}) for ${Object.keys(ELEVEN_LIVE).length} voices Ike picked` : VOICE_PROVIDER === "elevenlabs"
      ? `ElevenLabs (${ELEVEN_MODEL}), pre-made clips, with ${ENGINE.name} ${ENGINE.runs} when a clip is missing`
      : `${ENGINE.name} (${ENGINE.licence}), pre-made clips, and made ${ENGINE.runs} when a clip is missing`,
    provider: VOICE_PROVIDER,
    eleven_slots: Object.values(ELEVEN_VOICE_IDS).filter(Boolean).length,
    model: ENGINE.model,
    fallback: "the browser's own voice, on a device that cannot run the model and has no clip",
    voices: AGENT_VOICES.map((v) => ({ agent: v.agent, key: v.key, role: v.role, voice: v.voice, speed: v.speed, why: v.why })),
    audio_ref: ref,
    clips,
    premade: { ready: Object.keys(clips).length, missing: stillNeeded.filter((n) => n.provider !== "elevenlabs").length, total: jobs.length },
    // Clips kept in Supabase Storage (the rest are on the site in web/public/clips).
    // A clip the site itself ships wins over an older stored copy, so a re-recorded line (a fixed
    // pronunciation) is what plays (Ike, 29 Dec: Thandi still heard as "Tondi" from a stored copy).
    stored: [...stored].filter((f) => liveSet.has(f) && !(ref === "site" && have.has(f))).sort(),
    stored_base: `${URL_}/storage/v1/object/public/${BUCKET}/`,
    intro_story: introSpoken,
    intro_story_next: introSpoken === introLine ? null : introLine,
    dispatch,
    recorder: RECORDER,
    eleven_live: Object.keys(ELEVEN_LIVE),
    eleven_usage: usage,
    eleven: { made: eRec.made.length, failed: eRec.failed, errors: eRec.errors.slice(0, 3), still_needed: elevenWaiting, status: elevenStatus },
    generated_at: at,
  };
  const checks = checkVoices(PLAN.map((p) => p.agent), soc, body);
  // The job is only a success when the recorder works and the backlog is not growing.
  const recorderBroken = !!RECORDER && kokoroNeeded.length > 0 && VOICE_PROVIDER === "kokoro" && !recorded.made.length;
  const kokoroMissing = stillNeeded.filter((n) => n.provider !== "elevenlabs").length;
  const growing = !!RECORDER && prevMissing !== null && kokoroMissing > prevMissing && kokoroMissing > 10;
  if (recorderBroken) checks.push({ ok: false, check: "clip recorder", finding: `the clip recorder made nothing this run (${recorded.errors[0] ?? `${recorded.failed} failed`}); ${stillNeeded.length} lines are silent on phones` } as typeof checks[number]);
  if (growing) checks.push({ ok: false, check: "clip backlog", finding: `missing clips grew from ${prevMissing} to ${kokoroMissing}` } as typeof checks[number]);
  // ElevenLabs failing outright is a problem; waiting for its allowance is the caps doing their job.
  if (elevenWaiting && ELEVEN_KEY && (eRec.errors.length || eRec.failed) && !eRec.made.length) checks.push({ ok: false, check: "ElevenLabs", finding: elevenStatus } as typeof checks[number]);
  else if (elevenWaiting) checks.push({ ok: true, check: "ElevenLabs", finding: elevenStatus } as typeof checks[number]);
  // Lines left waiting, and the voice issue log.
  const late = stillNeeded.filter((n) => n.provider !== "elevenlabs" && Date.parse(n.since) <= Date.parse(at) - 30 * 60000);
  const oldestWaitMin = stillNeeded.length ? Math.round((Date.parse(at) - Math.min(...stillNeeded.map((n) => Date.parse(n.since)))) / 60000) : 0;
  const caught = sweep ? recorded.made.filter((f) => { const n = needed.find((x) => x.file === f); return n && Date.parse(n.since) < Date.parse(at) - 5 * 60000; }) : [];
  try {
    if (kokoroMissing && !RECORDER) await openIssue("recorder-off", `${kokoroMissing} spoken lines wait for a recording; phones show them as captions only`, kokoroMissing, "The automatic recorder has no host yet (the site moved to Cloudflare on 28 Dec, which serves only files), so lines are recorded by hand in batches");
    if (recorderBroken) await openIssue("recorder-failed", `The recorder made nothing this run; ${kokoroMissing} lines wait`, kokoroMissing, recorded.errors[0] ?? `${recorded.failed} clips failed Mandla's check or could not be saved`);
    if (late.length) await openIssue("lines-late", `${late.length} spoken lines have waited over 30 minutes for a recording (oldest ${oldestWaitMin} minutes)`, late.length, RECORDER ? "The recorder is on but has not caught up" : "No automatic recorder host");
    // Each catch by the sweep is its own entry: the sweep fixed it, but the instant path should have.
    if (caught.length) await fetch(`${URL_}/rest/v1/voice_issues`, { method: "POST", headers: { ...H, Prefer: "return=minimal" }, body: JSON.stringify({ issue_key: `backstop-${at}`, what_broke: `The 15 minute sweep had to record ${caught.length} lines the instant path missed`, lines_affected: caught.length, cause: "The recording that starts when a case is written did not finish these lines", fix: "Recorded by the sweep", status: "fixed", fixed_at: at }) });
    if (!kokoroMissing) await closeIssues(["recorder-off", "recorder-failed", "lines-late"], "Every spoken line has a recording again");
    else if (RECORDER && recorded.made.length) await closeIssues(["recorder-failed"], "The recorder made clips again");
  } catch { /* the log never stops a run */ }
  if (late.length) checks.push({ ok: false, check: "lines waiting", finding: `${late.length} lines have waited over 30 minutes for a recording (oldest ${oldestWaitMin} minutes)` } as typeof checks[number]);
  const problems = checks.filter((c) => !c.ok);
  await writeFile("voice.json", { ...body, checks, run: { reason, at, oldest_wait_min: oldestWaitMin, late: late.length, caught_by_sweep: caught.length } }, at);
  const done_at = new Date().toISOString();
  const beats = beatsFor("voice-render", at, done_at, { Thandi: { items: Object.keys(clips).length, errors: problems.length, note: problems.length ? problems.map((p) => p.finding).join("; ").slice(0, 200) : `${Object.keys(clips).length} of ${jobs.length} lines pre-made; ${dispatch.status}; ${elevenStatus}`.slice(0, 300) } });
  await fetch(`${URL_}/rest/v1/agent_runs`, { method: "POST", headers: { ...H, Prefer: "return=minimal" }, body: JSON.stringify(beats) });
  const trace = await sendTrace((k) => Deno.env.get(k), "voice-render", at, done_at, beats,
    [{ name: "voice_checks", value: checks.length ? (checks.length - problems.length) / checks.length : 1, agent: "Thandi", comment: `${checks.length - problems.length} of ${checks.length} voice checks passed` }], []);
  // A file that changed while this run worked gets one more run now.
  await fetch(`${URL_}/rest/v1/rpc/voice_rerun_if_pending`, { method: "POST", headers: H, body: "{}" }).catch(() => undefined);
  return Response.json({ ok: true, at, reason, voices: AGENT_VOICES.length, premade: body.premade, dispatch, checks, langfuse: trace });
});

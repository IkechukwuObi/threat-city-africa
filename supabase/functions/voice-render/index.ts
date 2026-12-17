// Izwi's voice step: renders new desk lines with ElevenLabs, the primary voice.
// Runs on its own pg_cron schedule (10, 25, 40 and 55 past each hour), after the refreshes.
// - Lines: the SOC Lead line, the hover guide's explanations, then every line of the open critical and high cases, each in its agent's ElevenLabs voice (pipeline/threatcity/eleven_voices.json).
// - Cache: one mp3 per agent voice and text, named by a hash, in the public "voice" storage
//   bucket. A line already voiced is never paid for again.
// - Cost: characters sent to ElevenLabs are logged per run in voice.json, with today's and this
//   month's totals, inside a daily cap.
// - Fallback: if ElevenLabs fails or the cap is reached, nothing breaks. The site plays the last
//   pre-rendered free clips (Microsoft Leah and Luke, Kokoro), else the browser's South African voice.
// The key is read from the ELEVENLABS_API_KEY secret and never written anywhere.

import { sendTrace } from "./tracing.ts";
import { beatsFor, guideLines } from "./agents.ts";

const UA = "threat-city-pipeline/0.1 (portfolio research project)";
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
const EL_KEY = Deno.env.get("ELEVENLABS_API_KEY") ?? "";
const MODEL = Deno.env.get("ELEVENLABS_MODEL") ?? "eleven_flash_v2_5";
const GUIDE_URL = "https://raw.githubusercontent.com/IkechukwuObi/threat-city-africa/main/web/lib/guide.ts";
const VOICES_URL = "https://raw.githubusercontent.com/IkechukwuObi/threat-city-africa/main/pipeline/threatcity/eleven_voices.json";
// The ElevenLabs switch. Ike turned it back on on 17 Dec 2026. Set false to pause: nothing is then sent
// to ElevenLabs, voice.json says paused and the site uses the free voices. Clips already made stay in
// storage and the cache, so switching back on costs nothing for lines already voiced.
const VOICES_LIVE = true;
const BASE_CAP = Number(Deno.env.get("ELEVENLABS_DAILY_CHARS") ?? 8000);
// One-day raises Ike approved, by UTC day. Every other day uses the normal cap.
const EXTRA_CHARS: Record<string, number> = { "2026-12-17": 1500 };
const RUN_CAP = 6000;
// Agent name on the desk to its voice key in eleven_voices.json.
const VOICE_KEY: Record<string, string> = {
  Izwi: "anchor", Indaba: "lookout", Vuna: "harvester", Pieter: "translator", Ndawo: "cartographer", Dumo: "seismograph",
  Lwazi: "profiler", Khetha: "sentinel", Gcina: "custodian", Khaya: "tracker", Johan: "marshal", Sarah: "auditor", Buza: "skeptic",
};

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
async function sha(text: string) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 24);
}

type Line = { key: string; agent: string; text: string; why: string };

function linesFrom(soc: any, onlyCase: string | null, guide: string[] = []): Line[] {
  const out: Line[] = [];
  const add = (agent: string, text: string, why: string) => {
    const k = VOICE_KEY[agent];
    const t = String(text ?? "").trim();
    if (k && t && !out.some((l) => l.key === k && l.text === t)) out.push({ key: k, agent, text: t, why });
  };
  const open = (soc?.cases ?? []).filter((c: any) => c.state !== "Closed");
  if (onlyCase) {
    const c = open.find((x: any) => x.id === onlyCase);
    const b = (c?.thread ?? []).find((t: any) => t.kind === "brief");
    if (b) add(b.agent, b.text, `brief ${c.id}`);
    return out;
  }
  if (soc?.lead?.text) add("Izwi", soc.lead.text, "SOC Lead line");
  // The hover guide: short fixed lines, voiced once and kept.
  for (const g of guide) add("Izwi", g, "hover guide");
  for (const c of open.filter((c: any) => c.severity === "critical" || c.severity === "high"))
    for (const t of c.thread ?? []) add(t.agent, t.text, `case ${c.id}`);
  // Other cases play with the browser's voice until the cap is raised.
  return out;
}

Deno.serve(async (req) => {
  if (!(await keyOk(req))) return new Response("forbidden", { status: 403 });
  const u = new URL(req.url);
  // Read-only look at the voices: what each configured voice is, and South African or African
  // accented voices in ElevenLabs' library. Never returns the key.
  if (u.searchParams.get("voices") === "1") {
    if (!EL_KEY) return Response.json({ ok: false, error: "no key" });
    const H2 = { "xi-api-key": EL_KEY };
    const ids: Record<string, string> = await fetch(VOICES_URL, { headers: { "User-Agent": UA } }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
    const configured: Record<string, unknown> = {};
    for (const [k, id] of Object.entries(ids)) {
      const v = await fetch(`https://api.elevenlabs.io/v1/voices/${id}`, { headers: H2 }).then((r) => (r.ok ? r.json() : { error: r.status })).catch((e) => ({ error: String(e) }));
      configured[k] = { id, name: v.name, category: v.category, labels: v.labels, description: (v.description ?? "").slice(0, 160), error: v.error };
    }
    const search = async (q: string) => {
      const r = await fetch(`https://api.elevenlabs.io/v1/shared-voices?page_size=40&language=en&${q}`, { headers: H2 });
      if (!r.ok) return { error: r.status };
      const j = await r.json();
      return (j.voices ?? []).map((v: any) => ({ id: v.voice_id, owner: v.public_owner_id, name: v.name, accent: v.accent, gender: v.gender, age: v.age, category: v.category, use_case: v.use_case, descriptive: v.descriptive, cloned_by: v.cloned_by_count, description: (v.description ?? "").slice(0, 140) }));
    };
    const mine = await fetch("https://api.elevenlabs.io/v2/voices?page_size=100", { headers: H2 }).then((r) => (r.ok ? r.json() : { error: r.status })).then((j) => (j.voices ?? []).map((v: any) => ({ id: v.voice_id, name: v.name, category: v.category, accent: v.labels?.accent }))).catch(() => []);
    return Response.json({ ok: true, configured, my_voices: mine, south_african: await search("accent=south%20african"), african: await search("accent=african") });
  }
  const now = new Date();
  const at = now.toISOString();
  const day = at.slice(0, 10), month = at.slice(0, 7);
  const [soc, prev] = await Promise.all([readFile("soc.json"), readFile("voice.json")]);
  const clips: Record<string, string> = { ...(prev?.clips ?? {}) };
  // When an agent's voice changes, its old clips go, so the new voice is voiced fresh.
  const voices: Record<string, string> = VOICES_LIVE && EL_KEY ? await fetch(VOICES_URL, { headers: { "User-Agent": UA } }).then((r) => (r.ok ? r.json() : {})).catch(() => ({})) : {};
  // voice.json before 16 Dec had no voice_ids; these were the voices then.
  const prevIds: Record<string, string> = prev?.voice_ids ?? {
    anchor: "Hh6qV44EDLMN7luK65n0", lookout: "sVA93IA0GbmJsFel9ltt", harvester: "n0ewC1nRdE3icIL01Xrs", translator: "s8LzLXDLQjmmZeX8IdDx",
    cartographer: "nV2afREa5mKDMAIpqMu0", seismograph: "ODKfF1EGCDiD1nUTJmqW", profiler: "ZbI9lWkt1RyZ47WRzQ7t", sentinel: "Tar3VOTqUrIW205XlnAi",
    custodian: "kfeWp1Lrq1l9xBqSCE0c", tracker: "Cry1BNi5ZXg9kqcNvHJM", marshal: "YPtbPhafrxFTDAeaPP4w", auditor: "nV2afREa5mKDMAIpqMu0", skeptic: "ODKfF1EGCDiD1nUTJmqW",
  };
  if (Object.keys(voices).length)
    for (const k of Object.keys(clips)) {
      const key = k.split("|")[0];
      if (voices[key] && voices[key] !== prevIds[key]) delete clips[k];
    }
  const usage = prev?.usage ?? {};
  const today = usage.today?.day === day ? usage.today : { day, chars: 0 };
  const DAILY_CAP = BASE_CAP + (EXTRA_CHARS[day] ?? 0);
  const thisMonth = usage.month?.month === month ? usage.month : { month, chars: 0 };
  const runCap = Math.min(RUN_CAP, Number(u.searchParams.get("max") ?? RUN_CAP));
  const guide = await fetch(GUIDE_URL, { headers: { "User-Agent": UA } }).then((r) => (r.ok ? r.text() : "")).then(guideLines).catch(() => [] as string[]);
  const lines = linesFrom(soc, u.searchParams.get("case"), guide);
  let sent = 0, voiced = 0, cached = 0, failed = 0, credits = 0;
  let stopped: string | null = !VOICES_LIVE ? "ElevenLabs paused until go live" : EL_KEY ? null : "no ElevenLabs key set";
  const done: { why: string; agent: string; chars: number; url: string }[] = [];
  for (const l of lines) {
    const id = `${l.key}|${l.text}`;
    if (clips[id]) { cached++; continue; }
    if (stopped) continue;
    const voiceId = voices[l.key];
    if (!voiceId) continue;
    if (sent + l.text.length > runCap) { stopped = "run cap reached, the rest waits for the next run"; continue; }
    if (today.chars + sent + l.text.length > DAILY_CAP) { stopped = `daily cap of ${DAILY_CAP} characters reached`; continue; }
    const path = `${l.key}/${await sha(`${MODEL}|${voiceId}|${l.text}`)}.mp3`;
    try {
      const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=mp3_22050_32`, {
        method: "POST",
        headers: { "xi-api-key": EL_KEY, "Content-Type": "application/json", Accept: "audio/mpeg" },
        body: JSON.stringify({ text: l.text, model_id: MODEL, voice_settings: { stability: 0.5, similarity_boost: 0.75 } }),
        signal: AbortSignal.timeout(30000),
      });
      if (!r.ok) {
        const msg = (await r.text()).slice(0, 160);
        failed++;
        // Out of credit, a bad key or a rate limit stops this run; the free voices carry on.
        if ([401, 402, 403, 429].includes(r.status) || /quota|credits/i.test(msg)) stopped = `ElevenLabs answered ${r.status}: ${msg}`;
        continue;
      }
      // Characters sent count toward the cap; ElevenLabs' own charge (its character-cost header) is logged beside them.
      const cost = l.text.length;
      credits += Number(r.headers.get("character-cost") ?? 0) || 0;
      const mp3 = new Uint8Array(await r.arrayBuffer());
      const up = await fetch(`${URL_}/storage/v1/object/voice/${path}`, { method: "POST", headers: { ...H, "Content-Type": "audio/mpeg", "x-upsert": "true", "Cache-Control": "31536000" }, body: mp3 });
      if (!up.ok) { failed++; stopped = `storage upload ${up.status}`; continue; }
      const url = `${URL_}/storage/v1/object/public/voice/${path}`;
      clips[id] = url; sent += cost; voiced++;
      done.push({ why: l.why, agent: l.agent, chars: cost, url });
    } catch (e) {
      failed++;
      stopped = `ElevenLabs did not answer: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200);
    }
  }
  today.chars += sent; thisMonth.chars += sent;
  // Keep the clips for lines still on the desk, plus the newest 300.
  const live = new Set(linesFrom(soc, null, guide).map((l) => `${l.key}|${l.text}`));
  const keep = Object.fromEntries(Object.entries(clips).filter(([k], i, all) => live.has(k) || i >= all.length - 300));
  const run = { at, lines: lines.length, voiced, cached, failed, chars: sent, elevenlabs_charge: credits, stopped };
  const body = {
    engine: "ElevenLabs", model: MODEL, fallback: "pre-rendered free clips (Microsoft Leah and Luke, Kokoro), else the browser's South African voice",
    key_set: Boolean(EL_KEY), paused: !VOICES_LIVE, daily_cap: DAILY_CAP, clips: keep,
    voice_ids: Object.keys(voices).length ? voices : prevIds,
    usage: { today, month: thisMonth, runs: [run, ...(usage.runs ?? [])].slice(0, 30) },
    generated_at: at,
  };
  await writeFile("voice.json", body, at);
  const done_at = new Date().toISOString();
  const beats = beatsFor("voice-render", at, done_at, { Izwi: { items: voiced + cached, errors: failed, note: `${voiced} voiced with ElevenLabs (${sent} characters), ${cached} from the cache${stopped ? `; ${stopped}` : ""}` } });
  await fetch(`${URL_}/rest/v1/agent_runs`, { method: "POST", headers: { ...H, Prefer: "return=minimal" }, body: JSON.stringify(beats) });
  // Langfuse: the voice step as a generation, with the ElevenLabs characters it used and the cache rate.
  const trace = await sendTrace((k) => Deno.env.get(k), "voice-render", at, done_at, beats,
    [{ name: "cache_rate", value: voiced + cached ? cached / (voiced + cached) : 1, agent: "Izwi", comment: `${cached} of ${voiced + cached} lines from the cache` }],
    sent ? [{ name: "elevenlabs", model: MODEL, startTime: at, endTime: done_at, units: sent, unit: "CHARACTERS", output: `${voiced} lines voiced` }] : []);
  return Response.json({ ok: true, at, ...run, today: today.chars, month: thisMonth.chars, done, langfuse: trace });
});

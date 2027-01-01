// City view conversations (Ike, 30 Dec: "the what to do ... is always the same statements ... the
// guy that comes after Thandi ... it's the same text, just different company names ... I want it to
// be a conversation ... that's the reason why we're using these Groq bots").
// For each City view alert, Groq writes a short exchange between Thandi and the agent who covers that
// kind of alert, then Johan's advice for that alert's own audience, from that alert's facts only.
// Mandla's fact check (agent-supervisor/caseNotes.ts) reads every line before it is kept, and a line
// too close to one written for another alert is sent back. Runs every 15 minutes (pg_cron); writes
// city_talk.json, which the City view plays and voice-render records.
import { CITIES, cityAlerts, type Shot } from "../voice-render/city.ts";
import { rankHeadlines } from "../voice-render/headlines.ts";
import { check, similarity, tidy, MODEL, ROSTER } from "../agent-supervisor/caseNotes.ts";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const KEY = (() => {
  try {
    const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (k.default) return k.default as string;
  } catch { /* fall through */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();
const H: Record<string, string> = KEY.startsWith("sb_") ? { apikey: KEY } : { apikey: KEY, Authorization: `Bearer ${KEY}` };
const UA = "threat-city-pipeline/0.1 (portfolio research project)";
const TOO_CLOSE = 0.45;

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

type Any = Record<string, any>;
type Line = { agent: string; text: string };

/** Who covers an alert besides Thandi: breach and scam news is Lerato's, attack data is Craig's. */
function coverOf(s: Shot): string {
  return /blocklist|scann|password guess|brute|listed address/i.test(`${s.technique} ${s.anchor}`) ? "seismograph" : "lookout";
}

/** Everything the lines may say about one alert, and nothing else. */
function factsOf(s: Shot, kase: Any | null, city: string, ev: Any | null): string {
  const f = [
    `City: ${city}.`,
    `What happened: ${s.anchor}`,
    `Why it matters: ${s.why}`,
    `Kind: ${s.technique}. Confidence: ${s.confidence}.`,
    s.severity ? `Severity: ${s.severity}.` : "",
    s.source ? `Source: ${s.source.label}.` : "",
    // The stock news advice is left out, so it is not copied back as Johan's line (Ike, 30 Dec).
    /read the story/i.test(s.action) ? "" : `Recommended action: ${s.action}`,
  ];
  if (ev) {
    if (ev.organisation) f.push(`Organisation: ${ev.organisation}.`);
    if (ev.summary) f.push(`Summary: ${String(ev.summary).slice(0, 400)}`);
    const outs = (ev.outlets ?? []).map((o: Any) => (typeof o === "string" ? o : o?.name)).filter(Boolean);
    if (outs.length) f.push(`Reported by: ${outs.slice(0, 4).join(", ")}.`);
  }
  if (kase) {
    f.push(`Case ${kase.id}, stage ${kase.state}${kase.score ? `, scored ${kase.score}` : ""}.`);
    if (kase.corroboration?.line) f.push(`Sources: ${kase.corroboration.line}`);
    if (kase.business) f.push(`For the business: ${kase.business}`);
    if (kase.recommended_action) f.push(`Case advice: ${kase.recommended_action}`);
  }
  // Desk wording that means nothing to a listener (map pins, the news "slow lane") stays out of the facts.
  for (let i = 0; i < f.length; i++) f[i] = f[i].split(/(?<=[.!?])\s+/).filter((x) => !/\bpin\b|slow lane|skeptic check|wakes anyone/i.test(x)).join(" ");
  // The same verbs in other tenses ("restores" in the facts, "restored" in a line), so the fact check
  // does not take a reported step for one the desk claims.
  const forms = new Set<string>();
  for (const w of f.join(" ").toLowerCase().match(/[a-z]{4,}s\b/g) ?? []) { const b = w.slice(0, -1); forms.add(`${b}d`); forms.add(`${b}ed`); forms.add(`${b.replace(/e$/, "")}ing`); }
  if (forms.size) f.push(`(Word forms: ${[...forms].join(" ")}.)`);
  return f.filter(Boolean).join("\n");
}

const SYSTEM =
  "You write a short spoken conversation for the City view of Threat City Africa, a live South African cyber news desk run by AI agents. " +
  "Ordinary people, small business owners and IT staff listen on their phones. It must sound like colleagues talking on a newsroom floor: natural, warm, a little personality, never a script read with names swapped. " +
  "Use ONLY the facts given for this alert. Never add a number, name, organisation, cause, motive, date, trend or attribution that is not in the facts. Never say who is behind an attack. " +
  "No greetings and no time of day (the app adds the greeting), and never tell people they are safe or fine. " +
  "The desk watches no network, not even its own: never say our network, our systems, our operations or our edge. " +
  "Never say any step was taken (blocked, contained, patched, notified and so on): the desk reads public reports and recommends. " +
  "Write every number as digits exactly as in the facts, never as words (2, not two). Never use words like taken, done or under way about actions. Plain words, no jargon, no dashes, no lists, no links. Each line one or two short sentences, at most 30 words. " +
  "Thandi's question must be about something a listener cares about for this story: who is affected, what the attackers could do with what they got, what to watch for, or what the company has said. Never ask how sure or confident we are. " +
  "The last line is Johan's advice: one or two concrete things the people this alert affects can do today, worded for this alert only. For a company's customers: what scam messages to expect in that company's name and what never to share. For businesses: what to check with that supplier or on their own systems. Never tell people to read the article or to review their exposure in general. " +
  "Do not reuse stock phrases like 'ask your IT team' or 'stay vigilant'. " +
  'Answer as JSON: {"lines":[{"agent":"Thandi","text":"..."},...]}';

function promptFor(facts: string, cover: string, avoid: string[], fix?: string): string {
  const r = ROSTER[cover];
  return [
    `Speakers, in this order: Thandi (SOC Lead, ${ROSTER.anchor.manner}) opens with what happened; ${r.name} (${r.role}, ${r.manner}) answers with what is known and how sure; Thandi asks one short natural question; ${r.name} answers it; Johan (Containment, ${ROSTER.marshal.manner}) closes with the advice.`,
    `Facts for this alert:\n${facts}`,
    avoid.length ? `Lines already written for other alerts. Do not sound like these:\n${avoid.slice(-12).map((a) => `- ${a}`).join("\n")}` : "",
    fix ? `Your last try was refused: ${fix}. Write it again within the facts.` : "",
  ].filter(Boolean).join("\n\n");
}

// gpt-oss-20b first, so the bigger model's free daily allowance stays for the case notes (1 Jan: the
// City conversations used it up and the notes stopped); the bigger one only when the smaller is busy.
const MODELS = ["openai/gpt-oss-20b", MODEL];

async function ask(key: string, prompt: string, retry: boolean): Promise<Line[]> {
  let last = "";
  for (const model of MODELS) {
    const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "User-Agent": UA },
      body: JSON.stringify({ model, temperature: retry ? 1 : 0.9, max_completion_tokens: 1200, reasoning_effort: "low", include_reasoning: false, response_format: { type: "json_object" }, messages: [{ role: "system", content: SYSTEM }, { role: "user", content: prompt }] }),
      signal: AbortSignal.timeout(40000),
    });
    if (r.status === 429) { last = `Groq 429 on ${model}, retry after ${r.headers.get("retry-after") ?? "?"} s`; continue; }
    if (!r.ok) throw new Error(`Groq ${r.status} ${(await r.text()).slice(0, 100)}`);
    const j = await r.json();
    const out = JSON.parse(String(j?.choices?.[0]?.message?.content ?? "{}"));
    return (out.lines ?? []).filter((l: Any) => typeof l?.agent === "string" && typeof l?.text === "string").map((l: Any) => ({ ...l, model }));
  }
  throw new Error(last || "Groq busy");
}

/** Mandla's read of one conversation: every line within its facts, and none too close to another alert's. */
function mandla(lines: Line[], facts: string, cover: string, others: string[]): { ok: Line[] | null; why: string } {
  const want = ["Thandi", ROSTER[cover].name, "Thandi", ROSTER[cover].name, "Johan"];
  // Thandi's question changes from alert to alert: never the same "how sure are we" (Ike, 30 Dec: the
  // same text with different company names is what he does not want).
  if (/\b(confident|confidence|certain|reliable|sure)\b/i.test(lines[2]?.text ?? "")) return { ok: null, why: "Thandi asks how sure we are again" };
  if (lines.length !== 5 || lines.some((l, i) => l.agent !== want[i])) return { ok: null, why: "speakers out of order" };
  const STOCK = "If the story names a supplier, system or bank you use, check your own exposure today and ask your IT team.";
  if (similarity(lines[4]?.text ?? "", STOCK) >= 0.3 || /supplier,? system or bank|your own exposure|it team/i.test(lines.map((l) => l.text).join(" "))) return { ok: null, why: "repeats the stock advice" };
  const kept: Line[] = [];
  for (const l of lines) {
    // Greetings are added at play time for the hour in South Africa, so a line never says the wrong one.
    if (/\bgood (morning|afternoon|evening|night)\b|\btonight\b|you'?re fine|you are fine|nothing (else )?to (do|worry)/i.test(l.text)) return { ok: null, why: `${l.agent}: a greeting, a time of day or a promise of safety` };
    // "A human analyst gives the final yes" means it still waits: never say the yes was given.
    if (/\b(gave|given|signed off|approved)\b[^.]*\b(final yes|containment)\b|\banalyst (gave|approved|signed)/i.test(l.text) && !/\b(gave|approved|signed off)\b/i.test(facts)) return { ok: null, why: `${l.agent} says a human approval was given` };
    if (/\bpin\b/i.test(l.text)) return { ok: null, why: `${l.agent} talks about the map pin` };
    // The desk reads public reports; it watches no one's network, its own included (Ike, 27 Dec).
    if (/\b(our|my|your own|the desk's) (own )?(network|systems?|operations|servers?|edge|firewall)\b/i.test(l.text)) return { ok: null, why: `${l.agent} talks as if the desk watches a network` };
    const c = check(l.text, facts, 220);
    if (!c.text) return { ok: null, why: `${l.agent}: ${c.why}` };
    const near = others.find((o) => similarity(c.text!, o) >= TOO_CLOSE);
    if (near) return { ok: null, why: `${l.agent}'s line is too close to another alert's: "${near.slice(0, 60)}"` };
    kept.push({ agent: l.agent, text: tidy(c.text), ...((l as Any).model ? { model: (l as Any).model } : {}) });
  }
  return { ok: kept, why: "ok" };
}

// Themba's tap-to-hear lines (Ike, 29 Dec: "lines from real agent conversations, Thandi flagged case
// 10..."). Groq writes a few short lines in his voice from what the agents really said today, Mandla
// checks each against those facts, and the site plays one per tap after his opening line.
const THEMBA_SYSTEM =
  "You are Themba, the technical guy on Threat City Africa, a live South African cyber news desk run by AI agents. " +
  "You are cheeky, humble and practical, you talk like a friendly South African colleague having a quick word, never like a report, and you credit the other agents by name for what they did. " +
  "Each line is one thing you noticed today, said with a bit of fun, for example how Thandi flagged a case, what Craig spotted, or how busy the desk was. " +
  "'Pre-approved, a human analyst gives the final yes' means the case is still waiting for the human: never say the yes was given. " +
  "Use ONLY the facts given. Never add a number, name, company, cause or step that is not in the facts. Never say who is behind an attack. Never say a step was taken unless the facts say so. " +
  "Write every number as digits exactly as in the facts. Each line one or two short sentences, at most 25 words, no dashes, no lists, no links, no greetings. " +
  'Answer as JSON: {"lines":["...","..."]} with 5 lines, each about a different fact.';

function thembaFacts(soc: Any, standup: Any): string {
  const out: string[] = [];
  const open = (soc?.cases ?? []).filter((c: Any) => c.state !== "Closed");
  for (const c of open.slice(0, 6)) {
    const t = (c.thread ?? []).slice(-2).map((x: Any) => `${x.agent} said: ${String(x.text).slice(0, 220)}`).join(" ");
    out.push(`Case ${String(c.id).split("-").pop()?.replace(/^0+/, "")} (${c.severity}): ${c.title}. ${t}`);
  }
  for (const l of (standup?.lines ?? []).filter((x: Any) => /positives|negatives|last 24 hours/i.test(x.item ?? "")).slice(0, 3))
    out.push(`Standup, ${l.agent} said: ${String(l.text).slice(0, 300)}`);
  return out.join("\n");
}

async function thembaLines(key: string, facts: string): Promise<{ lines: string[]; refused: string[] }> {
  const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "User-Agent": UA },
    body: JSON.stringify({ model: "openai/gpt-oss-20b", temperature: 0.9, max_completion_tokens: 1200, reasoning_effort: "low", include_reasoning: false, response_format: { type: "json_object" }, messages: [{ role: "system", content: THEMBA_SYSTEM }, { role: "user", content: `Facts from today's desk:\n${facts}` }] }),
    signal: AbortSignal.timeout(40000),
  });
  if (!r.ok) throw new Error(`Groq ${r.status}`);
  const j = await r.json();
  const raw: unknown[] = JSON.parse(String(j?.choices?.[0]?.message?.content ?? "{}"))?.lines ?? [];
  const lines: string[] = [], refused: string[] = [];
  for (const x of raw) {
    if (typeof x !== "string") continue;
    if (/\bgood (morning|afternoon|evening|night)\b|\btonight\b|\b(our|my) (network|systems?|servers?)\b/i.test(x)) { refused.push(`${x.slice(0, 50)}: greeting or network claim`); continue; }
    if (/\b(gave|given|signed off|approved)\b[^.]*\b(final yes|containment)\b|\banalyst (gave|approved|signed)/i.test(x)) { refused.push(`${x.slice(0, 50)}: says a human approval was given`); continue; }
    const c = check(x, facts, 200);
    if (!c.text) { refused.push(`${x.slice(0, 50)}: ${c.why}`); continue; }
    if (lines.some((l) => similarity(l, c.text!) >= TOO_CLOSE)) { refused.push(`${x.slice(0, 50)}: too close to another line`); continue; }
    lines.push(tidy(c.text));
  }
  return { lines, refused };
}

/** A short stable hash of an alert's facts: a conversation is written again only when they change. */
function hashOf(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

async function writeFile(name: string, body: unknown) {
  const at = new Date().toISOString();
  await fetch(`${URL_}/rest/v1/site_files?on_conflict=name`, { method: "POST", headers: { ...H, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify([{ name, body, generated_at: at, updated_at: at }]) });
}

// Writing stops after this long, so the run ends well inside the function's time limit; the rest
// wait for the next run (every 15 minutes), most urgent first.
const BUDGET_MS = 100_000;
// Groq's free tier gives each gpt-oss model 100 requests a day, shared with the case notes. The City
// conversations keep to 60 a day in all, so the notes always have room (1 Jan: the conversations had
// used both models' allowance and the case notes stopped).
const CITY_DAILY_CAP = 60;

Deno.serve(async (req) => {
  if (!(await keyOk(req))) return new Response("forbidden", { status: 403 });
  const started = Date.now();
  const key = Deno.env.get("GROQ_API_KEY");
  if (!key) return Response.json({ error: "GROQ_API_KEY is not set" });
  const [latest, events, news, soc, prev, standup, themba] = await Promise.all([readFile("latest.json"), readFile("events.json"), readFile("news.json"), readFile("soc.json"), readFile("city_talk.json"), readFile("standup.json"), readFile("themba_talk.json")]);
  // Themba first, at most once an hour and only when the desk's facts changed: it is one short call.
  const tf = thembaFacts(soc, standup);
  const th = hashOf(tf);
  const old = themba?.at ? Date.now() - Date.parse(themba.at) : Infinity;
  let thembaNote = "kept";
  if (tf && (themba?.hash !== th || !themba?.lines?.length || themba?.v !== 2) && (old > 3600_000 || themba?.v !== 2)) {
    try {
      const got = await thembaLines(key, tf);
      if (got.lines.length >= 2) {
        await writeFile("themba_talk.json", { v: 2, at: new Date().toISOString(), hash: th, opening: "Don't mind me, I'm the technical guy.", lines: got.lines, refused: got.refused.slice(0, 5) });
        thembaNote = `wrote ${got.lines.length}, refused ${got.refused.length}`;
      } else thembaNote = `kept the last lines, Mandla refused ${got.refused.length}`;
    } catch (e) { thembaNote = String(e).slice(0, 80); }
  }
  const arcs = latest?.arcs ?? [];
  const evs: Any[] = events?.events ?? [];
  const techniques = Object.fromEntries((latest?.categories ?? []).map((c: Any) => [c.category, c.technique]));
  const heads = rankHeadlines(news?.items ?? [], evs as never);
  const cases: Any[] = soc?.cases ?? [];
  const evById = new Map<string, Any>(evs.map((e) => [e.id, e]));
  // Every alert the City view can read today, in every city, once each, most severe first.
  const all: { s: Shot; city: string }[] = [];
  const seen = new Set<string>();
  for (const city of CITIES)
    for (const s of cityAlerts(city, arcs, evs as never, techniques, heads)) {
      if (seen.has(s.anchor)) continue;
      seen.add(s.anchor);
      all.push({ s, city: city.name });
    }
  const rank = (x: Shot) => (x.severity === "critical" ? 0 : x.severity === "high" ? 1 : x.severity === "medium" ? 2 : 3);
  all.sort((a, b) => rank(a.s) - rank(b.s));
  const before: Record<string, Any> = prev?.talks ?? {};
  const talks: Record<string, Any> = {};
  const todo: { s: Shot; city: string; facts: string; hash: string; kase: Any | null }[] = [];
  for (const { s, city } of all) {
    const kase = cases.find((c) => c.state !== "Closed" && s.eventId && c.event_id === s.eventId) ?? null;
    const facts = factsOf(s, kase, city, evById.get(s.eventId ?? "") ?? null);
    // The prompt's version is part of the hash, so a better prompt rewrites every conversation once.
    const hash = hashOf(`v3|${facts}`);
    const had = before[s.anchor];
    if (had?.hash === hash && had?.lines?.length) talks[s.anchor] = had;
    else todo.push({ s, city, facts, hash, kase });
  }
  // Lines already kept for other alerts: a new conversation may not sound like any of them.
  const others: string[] = Object.values(talks).flatMap((t: Any) => (t.lines ?? []).map((l: Line) => l.text));
  const day = new Date().toISOString().slice(0, 10);
  const daily = { day, calls: prev?.daily?.day === day ? Number(prev.daily.calls) || 0 : 0 };
  if (thembaNote !== "kept") daily.calls++;
  let written = 0, refused = 0, waiting = 0;
  const refusals: string[] = [];
  let busy = false;
  for (const t of todo) {
    // Groq's free tier allows so many words a minute: once it says busy, the rest wait for the next run.
    if (busy || daily.calls >= CITY_DAILY_CAP || Date.now() - started > BUDGET_MS) { waiting++; continue; }
    const cover = coverOf(t.s);
    let why = "";
    let lines: Line[] | null = null;
    for (let n = 0; n < 3 && !lines && daily.calls < CITY_DAILY_CAP && Date.now() - started < BUDGET_MS; n++) {
      daily.calls++;
      try {
        const got = await ask(key, promptFor(t.facts, cover, others, why || undefined), n > 0);
        const m = mandla(got, t.facts, cover, others);
        lines = m.ok;
        why = m.why;
      } catch (e) { why = String(e).slice(0, 120); if (/429/.test(why)) { busy = true; break; } }
    }
    if (busy && !lines) { waiting++; continue; }
    if (lines) {
      written++;
      others.push(...lines.map((l) => l.text));
      talks[t.s.anchor] = { hash: t.hash, city: t.city, case: t.kase?.id ?? null, cover: ROSTER[cover].name, lines, at: new Date().toISOString() };
    } else {
      refused++;
      refusals.push(`${t.s.anchor.slice(0, 60)}: ${why}`);
    }
    await new Promise((ok) => setTimeout(ok, 2000));
  }
  const body = {
    model: MODEL,
    at: new Date().toISOString(),
    // What the City view plays: for each alert, by its anchor line, the agents' conversation. An alert
    // with no entry yet plays its checked template lines.
    talks,
    daily,
    stats: { alerts: all.length, with_talk: Object.keys(talks).length, written, refused, waiting, refusals: refusals.slice(0, 6), themba: thembaNote },
  };
  await writeFile("city_talk.json", body);
  return Response.json(body.stats);
});

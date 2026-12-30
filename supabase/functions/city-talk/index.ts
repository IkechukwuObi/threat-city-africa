// City view conversations (Ike, 30 Dec: "the what to do ... is always the same statements ... the
// guy that comes after Thandi ... it's the same text, just different company names ... I want it to
// be a conversation ... that's the reason why we're using these Groq bots").
// For each City view alert, Groq writes a short exchange between Thandi and the agent who covers that
// kind of alert, then Johan's advice for that alert's own audience, from that alert's facts only.
// Mandla's fact check (agent-supervisor/caseNotes.ts) reads every line before it is kept, and a line
// too close to one written for another alert is sent back. This first version answers with the lines
// and writes nothing, so Ike can hear samples before the site uses them.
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
  "The desk watches no network, not even its own: never say our network, our systems, our operations or our edge. " +
  "Never say any step was taken (blocked, contained, patched, notified and so on): the desk reads public reports and recommends. " +
  "Write every number as digits exactly as in the facts, never as words (2, not two). Never use words like taken, done or under way about actions. Plain words, no jargon, no dashes, no lists, no links. Each line one or two short sentences, at most 30 words. " +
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

// gpt-oss-120b first, as the case notes use; its smaller sibling (also open weights) when Groq's
// free tier says the bigger one is busy, so the sample never waits on one model's minute limit.
const MODELS = [MODEL, "openai/gpt-oss-20b"];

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
  if (lines.length !== 5 || lines.some((l, i) => l.agent !== want[i])) return { ok: null, why: "speakers out of order" };
  const STOCK = "If the story names a supplier, system or bank you use, check your own exposure today and ask your IT team.";
  if (similarity(lines[4]?.text ?? "", STOCK) >= 0.3 || /supplier,? system or bank|your own exposure|it team/i.test(lines.map((l) => l.text).join(" "))) return { ok: null, why: "repeats the stock advice" };
  const kept: Line[] = [];
  for (const l of lines) {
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

Deno.serve(async (req) => {
  if (!(await keyOk(req))) return new Response("forbidden", { status: 403 });
  const key = Deno.env.get("GROQ_API_KEY");
  if (!key) return Response.json({ error: "GROQ_API_KEY is not set" });
  const body = await req.json().catch(() => ({}));
  const limit = Math.min(Number(body?.limit) || 3, 6);
  const [latest, events, news, soc] = await Promise.all([readFile("latest.json"), readFile("events.json"), readFile("news.json"), readFile("soc.json")]);
  const arcs = latest?.arcs ?? [];
  const evs = events?.events ?? [];
  const techniques = Object.fromEntries((latest?.categories ?? []).map((c: Any) => [c.category, c.technique]));
  const heads = rankHeadlines(news?.items ?? [], evs);
  const cases: Any[] = soc?.cases ?? [];
  const picked: { s: Shot; city: string }[] = [];
  const seen = new Set<string>();
  for (const city of CITIES)
    for (const s of cityAlerts(city, arcs, evs, techniques, heads)) {
      if (seen.has(s.anchor)) continue;
      seen.add(s.anchor);
      picked.push({ s, city: city.name });
    }
  // Different kinds first, so the sample shows the range: a breach, a scam warning, attack data.
  picked.sort((a, b) => (coverOf(a.s) === coverOf(b.s) ? 0 : coverOf(a.s) === "lookout" ? -1 : 1));
  // A named company's breach first (richer facts make a real conversation), then attack data.
  const evById = new Map<string, Any>((evs as Any[]).map((e) => [e.id, e]));
  const named = picked.filter((p) => coverOf(p.s) === "lookout" && evById.get(p.s.eventId ?? "")?.organisation && !/information regulator/i.test(evById.get(p.s.eventId ?? "")?.organisation ?? ""));
  const chosen = [...named.slice(0, limit - 1), ...picked.filter((p) => coverOf(p.s) !== "lookout").slice(0, 1)].slice(0, limit);
  // One alert a call keeps each call inside the function's time limit; earlier lines come back in.
  const only = Number.isInteger(body?.only) ? Number(body.only) : null;
  const others: string[] = Array.isArray(body?.avoid) ? body.avoid.filter((x: unknown) => typeof x === "string").slice(-30) : [];
  if (only !== null) chosen.splice(0, chosen.length, ...chosen.slice(only, only + 1));
  const talks: Any[] = [];
  for (const { s, city } of chosen) {
    const kase = cases.find((c) => c.state !== "Closed" && s.eventId && (c.event_id === s.eventId || c.finding_id === s.eventId)) ?? null;
    const facts = factsOf(s, kase, city, evById.get(s.eventId ?? "") ?? null);
    const cover = coverOf(s);
    let why = "";
    let lines: Line[] | null = null;
    for (let t = 0; t < 3 && !lines; t++) {
      try {
        const got = await ask(key, promptFor(facts, cover, others, why || undefined), t > 0);
        const m = mandla(got, facts, cover, others);
        lines = m.ok;
        why = m.why;
      } catch (e) { why = String(e).slice(0, 120); }
    }
    if (lines) others.push(...lines.map((l) => l.text));
    // Groq's free tier counts tokens a minute: a short pause between alerts keeps under it.
    await new Promise((ok) => setTimeout(ok, 2500));
    talks.push({ alert: s.anchor, city, case: kase?.id ?? null, cover: ROSTER[cover].name, lines, refused: lines ? null : why });
    // Kept as a sample file (the site does not read it yet), so a slow answer is never lost.
    const prev = (await readFile("city_talk_sample.json")) ?? { talks: [] };
    const merged = [...(prev.talks ?? []).filter((t: Any) => t.alert !== s.anchor), talks[talks.length - 1]];
    await fetch(`${URL_}/rest/v1/site_files?on_conflict=name`, { method: "POST", headers: { ...H, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify([{ name: "city_talk_sample.json", body: { model: MODEL, at: new Date().toISOString(), talks: merged }, generated_at: new Date().toISOString(), updated_at: new Date().toISOString() }]) });
  }
  return Response.json({ model: MODEL, at: new Date().toISOString(), talks });
});

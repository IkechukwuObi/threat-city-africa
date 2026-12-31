// The agents' morning standup, 07:30 SAST every day, before Themba's 07:53 briefing.
//
// Built only from what the agents recorded: the case file (soc.json), the closed cases, the run
// history, Themba's log and registry, and the source health. Nothing is scripted. Each agenda item is
// spoken by the agent that owns that data. Rule changes are proposed, never applied here: a small,
// reversible one is listed for Themba's briefing, anything bigger is a pitch for Ike's yes.
// On Fridays it adds the weekly review: this week against last week, and what the improvements did.
// Writes standup.json (latest), standup_history.json (last 30) and improvements.json (the log).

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
const MISSION_VERSION = "2026-12-19.1";

async function rest(path: string, init: RequestInit = {}) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { ...init, headers: { ...H, ...(init.headers ?? {}) } });
  if (!r.ok) throw new Error(`${path.split("?")[0]} ${r.status} ${(await r.text()).slice(0, 160)}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
const file = async (name: string) => (await rest(`site_files?select=body&name=eq.${name}`).catch(() => []))[0]?.body ?? null;
const put = (name: string, body: unknown, at: string) =>
  rest("site_files?on_conflict=name", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify([{ name, body, generated_at: at, updated_at: at }]) });

type Case = { id: string; title: string; severity: string; state: string; opened_at: string; updated_at?: string; missed?: number; history?: { at: string; agent: string; note: string }[] };
type Closed = { id: string; title: string; reason?: string; closed_at: string; opened_at: string; minutes_open?: number; closed_by?: string };
type Line = { agent: string; item: string; text: string };
type Improvement = { at: string; by: string; kind: "tweak" | "improvement"; text: string; why: string; size: "small, reversible" | "needs Ike's yes"; status: string };

// The kind of case, not its exact story: blocklist cases by what the addresses do, the rest by type.
const kindOf = (t: string) =>
  /: listed addresses in /i.test(t) ? t.replace(/: listed addresses in .*/i, "").trim()
  : / under active exploitation$/i.test(t) ? "Exploited flaws"
  : /^Busiest scanning ranges/i.test(t) ? "Busy scanning ranges"
  : /addresses on public blocklists/i.test(t) ? "South African listed addresses"
  : "Breach and news reports";
const n = (x: number) => x.toLocaleString("en-US");
const plural = (x: number, one: string, many = `${one}s`) => `${n(x)} ${x === 1 ? one : many}`;
const median = (a: number[]) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : 0; };

function weekStats(open: Case[], closed: Closed[], from: number, to: number) {
  const inRange = (iso: string) => { const t = Date.parse(iso); return t >= from && t < to; };
  const opened = [...open, ...closed].filter((c) => inRange(c.opened_at)).length;
  const done = closed.filter((c) => inRange(c.closed_at));
  const noise = done.filter((c) => /noise/i.test(c.reason ?? "")).length;
  const duplicates = done.filter((c) => /duplicate/i.test(c.reason ?? "")).length;
  return { opened, closed: done.length, noise, duplicates, median_hours_to_close: Math.round(median(done.map((c) => (c.minutes_open ?? (Date.parse(c.closed_at) - Date.parse(c.opened_at)) / 6e4) / 60)) * 10) / 10 };
}

Deno.serve(async (req) => {
  const key = (await rest("desk_runner?select=key&id=eq.1"))[0]?.key;
  if (!key || req.headers.get("x-desk-key") !== key) return new Response("forbidden", { status: 403 });
  const now = Date.now();
  const at = new Date(now).toISOString();
  const day = 864e5;
  const [soc, closedFile, sources, registry, prevImp, history, news, desk, voice, events] = await Promise.all([
    file("soc.json"), file("closed_cases.json"), file("sources.json"), file("siza_registry.json"), file("improvements.json"), file("standup_history.json"), file("news.json"),
    file("desk.json"), file("voice.json"), file("events.json"),
  ]);
  const open: Case[] = ((soc?.cases ?? []) as Case[]).filter((c) => c.state !== "Closed");
  const closed: Closed[] = (closedFile?.cases ?? []) as Closed[];
  const runs = (await rest(`agent_runs?select=agent,refresh,started_at,finished_at,errors&started_at=gte.${new Date(now - day).toISOString()}&limit=5000`).catch(() => [])) as { agent: string; refresh: string; started_at: string; finished_at: string | null; errors: number | null }[];
  const lines: Line[] = [];
  const proposals: Improvement[] = [];

  // 1. The last 24 hours, in real numbers (Zanele keeps the case file).
  const last = weekStats(open, closed, now - day, now + 1);
  const waiting = ((soc?.approvals ?? []) as { needs?: string; decision?: string }[]).filter((a) => a.needs === "human" && (a.decision ?? "waiting") === "waiting").length;
  const bySev = ["critical", "high", "medium"].map((s) => [s, open.filter((c) => c.severity === s).length] as const).filter(([, k]) => k);
  lines.push({ agent: "Zanele", item: "Last 24 hours", text: `In the last 24 hours we opened ${plural(last.opened, "case")} and closed ${n(last.closed)}${last.noise ? `, ${n(last.noise)} of them as noise` : ""}${last.duplicates ? `${last.noise ? " and" : ","} ${n(last.duplicates)} as duplicates of a story already open` : ""}. ${plural(open.length, "case is", "cases are")} open${bySev.length ? `: ${bySev.map(([s, k]) => `${n(k)} ${s}`).join(", ")}` : ""}. ${waiting ? `${plural(waiting, "case waits", "cases wait")} on Martin.` : "Nothing waits on Martin."}` });

  // 2. Repeated patterns (Michelle profiles behaviour): the kinds of case that keep coming back this week.
  const week = [...open, ...closed].filter((c) => Date.parse(c.opened_at) >= now - 7 * day);
  const kinds = new Map<string, number>();
  for (const c of week) kinds.set(kindOf(c.title), (kinds.get(kindOf(c.title)) ?? 0) + 1);
  const top = [...kinds].sort((a, b) => b[1] - a[1]).slice(0, 3).filter(([, k]) => k >= 3);
  const stories = new Map<string, number>();
  for (const c of week) stories.set(c.title, (stories.get(c.title) ?? 0) + 1);
  const repeat = [...stories].sort((a, b) => b[1] - a[1])[0];
  const repeatLine = repeat && repeat[1] >= 5 ? ` One story was opened as a new case ${n(repeat[1])} times this week: ${repeat[0]}. That is a duplicate problem, not a real pattern.` : "";
  lines.push({ agent: "Michelle", item: "Patterns", text: (top.length ? `What keeps coming back this week: ${top.map(([k, c]) => `${k.toLowerCase()} (${plural(c, "case")})`).join(", ")}.` : "No kind of case came back three times or more this week.") + repeatLine });

  // 3. Noisy sources and false alarms (Tumelo watches the sources; Mandla's closes as noise).
  const noisyKinds = new Map<string, number>();
  for (const c of closed.filter((c) => Date.parse(c.closed_at) >= now - 7 * day && /noise/i.test(c.reason ?? ""))) noisyKinds.set(kindOf(c.title), (noisyKinds.get(kindOf(c.title)) ?? 0) + 1);
  const noisy = [...noisyKinds].sort((a, b) => b[1] - a[1])[0];
  const items = ((sources?.groups ?? []) as { name: string; items: { name: string; status: string }[] }[]).flatMap((g) => g.items ?? [])
    // Planned sources are not connected yet, so they never count as answering (Ike, 23 Dec: the
    // standup said 27 answered when 24 are live).
    .filter((i) => i.status !== "planned");
  // The same rule as the feed check on the Sources page: a source is down after 3 missed pulls in a
  // row. One missed pull is normal (Ike, 30 Dec: the standup called two sources noisy that the feed
  // check showed as answering).
  const down = items.filter((i) => i.status === "failing");
  // Answering is not the same as fresh (Ike, 30 Dec): a stale feed is named, and an outlet on a break is said as such.
  const staleS = items.filter((i) => i.status === "stale").map((i) => i.name);
  const resting = items.filter((i) => i.status === "not publishing").map((i) => i.name);
  const and = (a: string[]) => a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`;
  const fresh = `${staleS.length ? ` ${and(staleS)} ${staleS.length === 1 ? "answers" : "answer"} but ${staleS.length === 1 ? "has" : "have"} nothing new for over two days, so I'm working on ${staleS.length === 1 ? "it" : "them"}.` : ""}${resting.length ? ` ${and(resting)} ${resting.length === 1 ? "has" : "have"} not published anything for over two days, which is a break on their side.` : ""}`;
  lines.push({ agent: "Tumelo", item: "Noisy sources", text: `${down.length ? `${down.map((d) => d.name).join(", ")} ${down.length === 1 ? "is" : "are"} not answering cleanly.` : `All ${n(items.length)} live sources answered.`}${fresh} ${noisy ? `The noisiest kind this week is ${noisy[0].toLowerCase()}: ${plural(noisy[1], "case")} closed as noise.` : "No kind of case was closed as noise more than once this week."}` });

  // 4. Rule tweaks (Kagiso owns the scores): proposed only, each small and reversible.
  if (noisy && noisy[1] >= 3) proposals.push({ at, by: "Kagiso", kind: "tweak", text: `Group ${noisy[0].toLowerCase()} into one background row instead of a case each time`, why: `${n(noisy[1])} of these closed as noise this week`, size: "small, reversible", status: "proposed" });
  const stale = open.filter((c) => (c.missed ?? 0) > 0);
  if (stale.length >= 5) proposals.push({ at, by: "Zanele", kind: "tweak", text: "Close a case after one extra missed refresh, not two, when it is medium and off the feeds", why: `${n(stale.length)} open cases have dropped off the feeds at least once`, size: "small, reversible", status: "proposed" });
  lines.push({ agent: "Kagiso", item: "Rule tweaks", text: proposals.length ? `I propose ${proposals.length === 1 ? "one tweak" : `${n(proposals.length)} tweaks`}: ${proposals.map((p) => `${p.text.toLowerCase()} (${p.why})`).join("; ")}. Each one is small and can be undone.` : "No rule tweak this morning: nothing in the numbers asks for one." });

  // 5. Today's focus (Zanele): cases past their response time, and cases that have not moved in two days.
  const past = open.filter((c) => (c as unknown as { sla?: { state?: string } }).sla?.state === "breached").map((c) => c.id);
  const stuck = open.filter((c) => Date.parse(c.updated_at ?? c.opened_at) < now - 2 * day || ((c.history ?? []).at(-1) && Date.parse(c.history!.at(-1)!.at) < now - 2 * day)).map((c) => c.id);
  lines.push({ agent: "Zanele", item: "Today's focus", text: `${past.length ? `Past their response time: ${past.slice(0, 3).join(", ")}${past.length > 3 ? ` and ${n(past.length - 3)} more` : ""}.` : "No case is past its response time."} ${stuck.length ? `${plural(stuck.length, "case has", "cases have")} not moved in two days.` : "Every open case moved in the last two days."}` });

  // 6. One platform improvement a day (Themba), from what actually went wrong or slowed the agents.
  const entries = ((registry?.entries ?? []) as { check: string; finding: string; times: number; status: string }[]);
  const recurring = entries.filter((e) => e.status !== "clear, still watched").sort((a, b) => b.times - a.times)[0];
  const bigger = (e: { check: string; finding: string }) => ["access", "github"].includes(e.check) || /policy|Ike|code/i.test(e.finding);
  const slow = [...new Set(runs.map((r) => r.refresh))].map((job) => {
    const secs = runs.filter((r) => r.refresh === job && r.finished_at).map((r) => (Date.parse(r.finished_at!) - Date.parse(r.started_at)) / 1000);
    return { job, secs: median(secs) };
  }).sort((a, b) => b.secs - a.secs)[0];
  // Errors are counted from the agents' own jobs. Themba's escalations are findings, not errors (on
  // 21 Dec her old false alarms were counted as 98 agent errors and blamed on a coverage gap).
  const agentRuns = runs.filter((r) => r.refresh !== "helpdesk" && r.agent !== "Themba");
  const errs = agentRuns.reduce((k, r) => k + (r.errors ?? 0), 0);
  const errJob = [...new Set(agentRuns.map((r) => r.refresh))].map((job) => ({ job, errs: agentRuns.filter((r) => r.refresh === job).reduce((k, r) => k + (r.errors ?? 0), 0) })).sort((a, b) => b.errs - a.errs)[0];
  // The South African coverage gap is measured, not assumed: outlets that carried a South African
  // security story in the last week.
  const saOutlets = new Set(((news?.items ?? []) as { sa?: boolean; outlet?: string; published?: string }[]).filter((i) => i.sa && Date.parse(i.published ?? "") >= now - 7 * day).map((i) => i.outlet));
  let imp: Improvement | null;
  if (recurring) imp = { at, by: "Themba", kind: "improvement", text: `Fix the cause of an open problem: ${recurring.finding.slice(0, 160)}`, why: recurring.times > 1 ? `I have seen it ${n(recurring.times)} times` : "I found it on my last run", size: bigger(recurring) ? "needs Ike's yes" : "small, reversible", status: "proposed" };
  else if (down.length) imp = { at, by: "Themba", kind: "improvement", text: `Add a backup source for ${down[0].name}`, why: "it is not answering cleanly", size: "needs Ike's yes", status: "proposed" };
  else if (slow && slow.secs > 60) imp = { at, by: "Themba", kind: "improvement", text: `Speed up ${slow.job}`, why: `its runs take about ${Math.round(slow.secs)} s of a 150 s limit`, size: "needs Ike's yes", status: "proposed" };
  else if (errs > 0 && errJob?.errs) imp = { at, by: "Themba", kind: "improvement", text: `Find the cause of the errors in ${errJob.job}`, why: `it logged ${plural(errJob.errs, "error")} in the last 24 hours`, size: "small, reversible", status: "proposed" };
  else if (saOutlets.size < 3) imp = { at, by: "Themba", kind: "improvement", text: "Add one more independent news source for South African breaches", why: `only ${plural(saOutlets.size, "outlet")} carried a South African security story this week${saOutlets.size ? ` (${[...saOutlets].slice(0, 3).join(", ")})` : ""}`, size: "needs Ike's yes", status: "proposed" };
  else imp = null;
  if (imp) proposals.push(imp);
  lines.push({ agent: "Themba", item: "Today's improvement", text: imp
    ? `${imp.text}, because ${imp.why}. ${imp.size === "small, reversible" ? "It is small and can be undone, so it goes on my list for this morning." : "It is bigger than a quick fix, so it goes to Ike as a pitch first."}`
    : `No platform change today: the agents' jobs logged no errors, nothing is slow, and ${n(saOutlets.size)} outlets carried South African stories this week.` });

  // The case notes as they are now, read from the desk itself (Ike, 30 Dec: the standup quoted a stale
  // finding that said they last ran 15 days ago, an hour after Groq wrote them).
  const ai = (desk?.ai ?? null) as { at?: string; model?: string } | null;
  const evalN = (desk?.ai_eval ?? null) as { tried?: number; passed?: number } | null;
  const notesMin = ai?.at ? Math.round((now - Date.parse(ai.at)) / 6e4) : null;
  const notesFresh = notesMin !== null && notesMin <= 6 * 60;
  const notesAgo = notesMin === null ? "never" : notesMin < 90 ? `${plural(notesMin, "minute")} ago` : notesMin < 48 * 60 ? `${plural(Math.round(notesMin / 60), "hour")} ago` : `${plural(Math.round(notesMin / 1440), "day")} ago`;
  lines.push({ agent: "Sarah", item: "Case notes", text: notesFresh
    ? `The A I case notes last ran ${notesAgo}${ai?.model ? ` on ${ai.model.replace(/, open weights, on Groq$/, " on Groq")}` : ""}.${evalN?.tried ? ` Mandla passed ${n(evalN.passed ?? 0)} of the ${n(evalN.tried)} lines it checked; the rest stay on the checked template.` : ""}`
    : `The A I case notes last ran ${notesAgo}, so every case is on its checked template wording until they run again.` });

  // Positives and negatives, each measure counted toward 100 percent (Ike, 30 Dec: "a negative and a
  // positive ... reaching 100% threshold"). Every number is read from a live check.
  const pct = (a: number, b: number) => (b ? Math.round((100 * a) / b) : 100);
  const liveUp = items.filter((i) => i.status !== "failing").length;
  const evs = ((events?.events ?? []) as { checks?: { passed?: number; total?: number } }[]);
  const ckP = evs.reduce((k, e) => k + (e.checks?.passed ?? 0), 0), ckT = evs.reduce((k, e) => k + (e.checks?.total ?? 0), 0);
  const cons = (soc?.consistency ?? null) as { passed?: number; total?: number } | null;
  const pre = (voice?.premade ?? null) as { ready?: number; total?: number } | null;
  const inTime = open.filter((c) => (c as unknown as { sla?: { state?: string } }).sla?.state !== "breached").length;
  const card: { name: string; have: number; of: number; pct: number; need: string }[] = [
    { name: "Sources answering", have: liveUp, of: items.length, pct: pct(liveUp, items.length), need: `${plural(items.length - liveUp, "source")} to bring back: ${down.map((d) => d.name).join(", ")}` },
    { name: "Fact checks passed (Mandla)", have: ckP, of: ckT, pct: pct(ckP, ckT), need: `${plural(ckT - ckP, "check")} held back: those findings need a second source or a named organisation` },
    { name: "Desk read back against its sources (Sarah)", have: cons?.passed ?? 0, of: cons?.total ?? 0, pct: pct(cons?.passed ?? 0, cons?.total ?? 0), need: "the lines that disagree get rebuilt from their cases" },
    { name: "Lines with a recorded voice", have: pre?.ready ?? 0, of: pre?.total ?? 0, pct: pct(pre?.ready ?? 0, pre?.total ?? 0), need: `${plural((pre?.total ?? 0) - (pre?.ready ?? 0), "line")} still to record, or phones skip them` },
    { name: "A I case notes passing the fact check", have: evalN?.passed ?? 0, of: evalN?.tried ?? 0, pct: pct(evalN?.passed ?? 0, evalN?.tried ?? 0), need: "the notes that failed the check stay on the template until Groq writes them to the facts" },
    { name: "Open cases inside their response time", have: inTime, of: open.length, pct: pct(inTime, open.length), need: `${plural(open.length - inTime, "case")} past response time to move first` },
  ].filter((m) => m.of > 0);
  const good = card.filter((m) => m.pct >= 100), short_ = card.filter((m) => m.pct < 100).sort((a, b) => a.pct - b.pct);
  lines.push({ agent: "Sarah", item: "Positives", text: good.length ? `At 100 percent: ${good.map((m) => `${m.name.replace(/ \(.*\)$/, "")}, ${n(m.have)} of ${n(m.of)}`).join("; ")}.` : "Nothing is at 100 percent this morning." });
  lines.push({ agent: "Sarah", item: "Negatives", text: short_.length ? `Below 100 percent: ${short_.map((m) => `${m.name.replace(/ \(.*\)$/, "")} at ${m.pct} percent, ${n(m.have)} of ${n(m.of)}`).join("; ")}. To reach 100: ${short_.slice(0, 3).map((m) => m.need).join("; ")}.` : "Every measure is at 100 percent." });

  // Yesterday's minutes come first, read by the chair before the agenda (Ike, 29 Dec: "before we even start
  // the meeting, the minutes must be read to us of yesterday's meeting"). They come from the last stored
  // standup: its numbers, what was proposed and where each proposal stands now. Before this the history kept
  // counts only, so there were no minutes to read.
  const prev = ((history?.items ?? []) as { at: string; numbers?: Record<string, any>; minutes?: { proposals?: { text: string; by: string }[]; focus?: string } }[])[0];
  if (prev?.at && now - Date.parse(prev.at) < 3 * day) {
    const when = new Date(prev.at).toLocaleDateString("en-ZA", { timeZone: "Africa/Johannesburg", weekday: "long", day: "numeric", month: "long" });
    const pn = prev.numbers ?? {};
    const was = (prev.minutes?.proposals ?? ((prevImp?.log ?? []) as Improvement[]).filter((i) => Math.abs(Date.parse(i.at) - Date.parse(prev.at)) < 6 * 36e5)).slice(0, 3);
    const openFindings = ((registry?.entries ?? []) as { finding: string; status: string }[]).filter((e) => e.status !== "clear, still watched").map((e) => e.finding.slice(0, 120));
    // A proposal to fix a problem that has since cleared is read back as cleared, not as still proposed
    // (Ike, 30 Dec: the minutes said the A I notes last ran 15 days ago an hour after they ran).
    const stand = (t: string) => {
      const m = /^Fix the cause of an open problem: (.*)$/s.exec(t);
      if (m && /case notes last ran/i.test(m[1]) && notesFresh) return `cleared: the notes ran ${notesAgo}`;
      if (m && !openFindings.some((f) => m[1].startsWith(f.slice(0, 60)) || f.startsWith(m[1].slice(0, 60)))) return "cleared";
      return ((prevImp?.log ?? []) as Improvement[]).find((i) => i.text === t)?.status ?? "proposed";
    };
    const short = (t: string) => t.replace(/^Fix the cause of an open problem: /, "fix ").replace(/\s*\([^)]*\)/g, "").replace(/: every case is on its checked template wordi?n?g?$/, "").replace(/\.$/, "");
    // Read back as plain sentences, one per proposal (31 Dec: "We agreed to look at close a case" read badly).
    const said = was.length ? ` ${was.length === 1 ? "One proposal was" : `${was.length} proposals were`} raised. ${was.map((w) => `${w.by} proposed to ${short(w.text).replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase()).replace(/^fix /, "fix this: ")}, and it is ${stand(w.text) === "proposed" ? "still open" : stand(w.text)}.`).join(" ")}` : " No proposals were raised.";
    lines.unshift({ agent: "Thandi", item: "Yesterday's minutes", text: `First, the minutes of ${when}. ${pn.open !== undefined ? `We had ${plural(Number(pn.open), "case")} open, ${n(Number(pn.last_24h?.opened ?? 0))} opened and ${n(Number(pn.last_24h?.closed ?? 0))} closed in the day before, with ${plural(Number(pn.waiting_on_human ?? 0), "case")} waiting on Martin.` : ""}${said}${prev.minutes?.focus ? ` Focus for the day: ${prev.minutes.focus}` : ""}` });
  }

  // Thandi opens and closes, so the standup reads as one meeting.
  lines.unshift({ agent: "Thandi", item: "Opening", text: `${(() => { const h = (new Date(now).getUTCHours() + 2) % 24; return h < 12 ? "Morning" : h < 17 ? "Afternoon" : "Evening"; })()}, team. Standup for ${new Date(now).toLocaleDateString("en-ZA", { timeZone: "Africa/Johannesburg", weekday: "long", day: "numeric", month: "long" })}.` });
  lines.push({ agent: "Thandi", item: "Close", text: `That's the standup: ${plural(proposals.length, "proposal")} for today, and Themba briefs Ike at 07:53.` });

  // Friday: the weekly review, this week against last week, and what the improvements did.
  const friday = new Date(now + 2 * 36e5).getUTCDay() === 5;
  let weekly: Record<string, unknown> | null = null;
  if (friday) {
    const thisW = weekStats(open, closed, now - 7 * day, now + 1), lastW = weekStats(open, closed, now - 14 * day, now - 7 * day);
    const done = ((prevImp?.log ?? []) as Improvement[]).filter((i) => Date.parse(i.at) >= now - 7 * day);
    weekly = { this_week: thisW, last_week: lastW, improvements: done };
    lines.splice(lines.length - 1, 0, { agent: "Sarah", item: "Weekly review", text: `This week we opened ${n(thisW.opened)} cases against ${n(lastW.opened)} last week, closed ${n(thisW.closed)} against ${n(lastW.closed)}, and ${n(thisW.noise)} closed as noise against ${n(lastW.noise)}. A case took about ${thisW.median_hours_to_close} hours to close, against ${lastW.median_hours_to_close}. ${done.length ? `${plural(done.length, "improvement was", "improvements were")} proposed this week; ${done.filter((d) => d.status === "shipped").length} shipped.` : "No improvements were logged this week."}` });
  }

  const standup = { at, mission_version: MISSION_VERSION, by: "Thandi", schedule: "07:30 SAST daily; weekly review on Fridays", lines, proposals, weekly, scorecard: card, numbers: { last_24h: last, open: open.length, waiting_on_human: waiting, past_response_time: past.length, not_moved_2_days: stuck.length } };
  const log = [...proposals, ...((prevImp?.log ?? []) as Improvement[])].slice(0, 200);
  // Today's minutes, kept for tomorrow's chair to read back.
  const minutes = { proposals: proposals.map((p) => ({ text: p.text, by: p.by })), focus: lines.find((l) => l.item === "Today's focus")?.text ?? null };
  const hist = [{ at, lines: lines.length, proposals: proposals.length, numbers: standup.numbers, minutes }, ...((history?.items ?? []) as unknown[])].slice(0, 30);
  await put("standup.json", standup, at);
  await put("improvements.json", { updated_at: at, rule: "Small, reversible changes ship and are logged with an undo; bigger ones wait for Ike's yes.", log }, at);
  await put("standup_history.json", { items: hist }, at);
  await rest("agent_runs", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify([{ agent: "Thandi", refresh: "agent-standup", started_at: at, finished_at: new Date().toISOString(), items: lines.length, errors: 0, note: `Standup: ${lines.length} lines, ${proposals.length} proposals` }]) }).catch(() => undefined);
  return Response.json({ ok: true, at, lines: lines.length, proposals: proposals.length, weekly: !!weekly });
});

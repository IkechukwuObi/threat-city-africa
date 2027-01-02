// Themba, the technical help desk agent. Runs every 15 minutes on pg_cron (3, 18, 33 and 48 past) and
// looks after the rest of the system the way an on-call engineer would:
//   0. the pulls themselves: attack data and news older than 30 minutes get their job re-run, and if
//      that does not bring them back an SMS goes to the on-call phone (at most one per two hours);
//   1. the schedule: every expected pg_cron job exists, is active and its last run succeeded;
//   2. every job's agents: a job whose newest heartbeat is late gets re-run once;
//   3. every live data file: one over an hour old has its writer re-run;
//   4. feeds: a source Tumelo calls failing gets one retry through its refresh;
//   5. errors: a refresh that reported an error in the last two hours;
//   6. the bug hunt: real defects in what the site shows. Empty or malformed files, totals that do
//      not add up, raw HTML in titles, stories filed as breaches that are not about security, too few
//      headlines for the city view, and agent written lines that name a CVE, place or number their own
//      record does not hold (a likely made-up detail). Report only;
//   7. the pages: the home page and admin page answer, and front end errors and failed view checks
//      (what the SOC desk and city view actually render in visitors' browsers)
//      reported in the last two hours (client_errors), grouped by message. Report only;
//   8. screenshots: every two hours, Microlink's free service (no account, 50 a day) renders the home
//      page on a desktop and on a phone. Themba keeps the pictures in Supabase storage for the admin
//      page and flags a render that fails or comes back nearly blank. Report only.
// It fixes only what is safe at runtime (re-run a job, put a job back on its schedule) and checks the
// result after. It never changes code, secrets or billing and never deletes data. Anything it cannot
// fix, or that needs a code change, is escalated to the admin page. Every check and action is logged
// in helpdesk_log, with the state before and after, and summed up in helpdesk.json.

import { PLAN, RENAMED, LATE_MIN } from "./agents.ts";
import { WRITER, RETIRED, FRESH_LIMIT_MIN, freshLimit } from "./opsdata.ts";
import { groqWatch, type GroqState } from "./groqHealth.ts";
import { bugHunt } from "./bughunt.ts";
import { caseVoiceCoverage, checkVoices, narrationPlan } from "./voices.ts";
import { checkScripts } from "./narrate.ts";
import { storyOf } from "./archive.ts";

const SITE = "https://threat-city-africa.ikeobi31.workers.dev";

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

const JOBS = ["desk-refresh", "attack-refresh", "agent-supervisor", "voice-render"] as const;
type Entry = { check_name: string; finding: string; action: string; before_state?: string; after_state?: string; result: "fixed" | "ok" | "escalated" | "not fixed"; escalated?: boolean };

async function rest(path: string, init: RequestInit = {}) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { ...init, headers: { ...H, ...(init.headers ?? {}) } });
  if (!r.ok) throw new Error(`${path.split("?")[0]} ${r.status} ${(await r.text()).slice(0, 160)}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
async function deskKey(): Promise<string> {
  return (await rest("desk_runner?select=key&id=eq.1"))[0]?.key;
}
const minsSince = (iso: string | null | undefined, now: number) => (iso ? Math.round((now - +new Date(iso)) / 6e4) : null);

/** The newest heartbeat of each job (any agent row on that refresh). */
async function lastBeats(): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  await Promise.all(JOBS.map(async (j) => {
    const rows = await rest(`agent_runs?select=finished_at,errors,agent&refresh=eq.${j}&order=finished_at.desc&limit=1`);
    out[j] = rows[0]?.finished_at ?? null;
  }));
  return out;
}
/** The on-call alert: a Telegram message when the bot settings are in the secrets (free), and an SMS
 * through Twilio when its settings are. Numbers and tokens live in secrets, never in the code or the log. */
/**
 * The live site as Themba's own 15 minute run saw it (2 Jan: the morning report's network could not
 * open the site, so pages and phone layout went unchecked). The help desk runs on Supabase, which can
 * reach the site, so the morning report reads this block instead of opening the site itself.
 */
function liveSite(log: { check_name: string; finding: string; result: string }[], screens: { taken_at: string; shots: { view: string; ok: boolean; note: string; bytes: number }[] } | null, at: string) {
  const pages = log.filter((l) => l.check_name === "pages").map((l) => ({ ok: l.result === "ok", finding: l.finding }));
  const deploy = log.find((l) => l.check_name === "deploy");
  const shots = (screens?.shots ?? []).map((s) => ({ view: s.view, ok: s.ok, note: s.note, kb: Math.round(s.bytes / 1024) }));
  const ok = pages.length > 0 && pages.every((p) => p.ok) && shots.every((s) => s.ok) && deploy?.result !== "escalated";
  return {
    checked_at: at,
    checked_from: "Supabase, where the help desk runs every 15 minutes",
    ok,
    pages,
    screenshots: { taken_at: screens?.taken_at ?? null, shots, note: "Desktop 1280 by 800 and phone 390 by 844, rendered every two hours; the pictures are on the admin page" },
    deploy: deploy ? { ok: deploy.result !== "escalated", finding: deploy.finding } : null,
  };
}

async function sendSms(text: string): Promise<string> {
  const out: string[] = [];
  const tg = Deno.env.get("TELEGRAM_BOT_TOKEN"), chat = Deno.env.get("TELEGRAM_CHAT_ID");
  if (tg && chat) {
    const r = await fetch(`https://api.telegram.org/bot${tg}/sendMessage`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chat, text: text.slice(0, 1000) }), signal: AbortSignal.timeout(15000),
    }).catch(() => null);
    out.push(r?.ok ? "sent" : `Telegram answered ${r?.status ?? "nothing"}`);
  }
  const sms = await sendTwilio(text);
  if (sms !== "skip") out.push(sms);
  return out.length ? (out.includes("sent") ? "sent" : out.join("; ")) : "not set up: no Telegram or Twilio settings in the secrets yet";
}

async function sendTwilio(text: string): Promise<string> {
  const sid = Deno.env.get("TWILIO_ACCOUNT_SID"), token = Deno.env.get("TWILIO_AUTH_TOKEN");
  const from = Deno.env.get("TWILIO_FROM"), to = Deno.env.get("ALERT_SMS_TO");
  if (!sid || !token || !from || !to) return "skip";
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: "POST",
    headers: { Authorization: `Basic ${btoa(`${sid}:${token}`)}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ From: from, To: to, Body: text.slice(0, 300) }),
    signal: AbortSignal.timeout(15000),
  });
  return r.ok ? "sent" : `Twilio answered ${r.status}`;
}

// At most two re-runs per run, so Themba stays inside the function's time limit; the rest waits 15 minutes.
let budget = 2;
async function rerun(job: string, key: string): Promise<{ status: number; body: string }> {
  if (budget <= 0) return { status: 0, body: "re-run budget for this run used; tried again in 15 minutes" };
  budget--;
  const r = await fetch(`${URL_}/functions/v1/${job}`, { method: "POST", headers: { "Content-Type": "application/json", "x-desk-key": key }, body: "{}", signal: AbortSignal.timeout(140000) });
  return { status: r.status, body: (await r.text()).slice(0, 200) };
}

Deno.serve(async (req) => {
  const key = await deskKey().catch(() => null);
  if (!key || req.headers.get("x-desk-key") !== key) return new Response("forbidden", { status: 403 });
  const started = new Date();
  const runAt = started.toISOString();
  const log: Entry[] = [];
  const reran = new Set<string>();
  const now = () => Date.now();

  // 0. The pulls themselves. A job can report a heartbeat and still not land fresh data, so this reads
  // the time inside the data: when attack data was last pulled, and when the news was last written.
  const PULL_LIMIT = 30;
  const pulls = async () => {
    const latest = (await rest("site_files?select=body&name=eq.latest.json"))[0]?.body;
    const news = (await rest("site_files?select=updated_at&name=eq.news.json"))[0];
    return { "attack-refresh": (latest?.generated_at as string | undefined) ?? null, "desk-refresh": (news?.updated_at as string | undefined) ?? null } as Record<string, string | null>;
  };
  const stalePulls: string[] = [];
  try {
    const p0 = await pulls();
    for (const [job, at] of Object.entries(p0)) {
      const m = minsSince(at, now());
      const what = job === "attack-refresh" ? "Attack data" : "News and cases";
      if (m !== null && m <= PULL_LIMIT) continue;
      const r = await rerun(job, key).catch((e) => ({ status: 0, body: String(e) }));
      reran.add(job);
      const am = minsSince((await pulls())[job], now());
      const ok = am !== null && am <= 2;
      if (!ok) stalePulls.push(`${what} last pulled ${m === null ? "never" : `${m} min ago`}`);
      log.push({ check_name: "pull", finding: `${what} was last pulled ${m === null ? "never" : `${m} min ago`}, over the ${PULL_LIMIT} minute limit`, action: `Re-ran ${job}`, before_state: m === null ? "no pull time" : `${m} min old`, after_state: ok ? "pulled again just now" : `still ${am ?? "?"} min old, the job answered ${r.status}`, result: ok ? "fixed" : "escalated", escalated: !ok });
    }
    if (!log.some((l) => l.check_name === "pull")) log.push({ check_name: "pull", finding: `Attack data and news were both pulled in the last ${PULL_LIMIT} minutes`, action: "None", result: "ok" });
  } catch (e) {
    stalePulls.push("Could not read when the data was last pulled");
    log.push({ check_name: "pull", finding: "Could not read when the data was last pulled", action: "None", after_state: String(e).slice(0, 160), result: "escalated", escalated: true });
  }
  // One SMS per stale spell: none if one went out in the last two hours.
  if (stalePulls.length) {
    const since2h = new Date(now() - 2 * 36e5).toISOString();
    const recentSms = await rest(`helpdesk_log?select=at&check_name=eq.sms&result=eq.fixed&at=gte.${since2h}&limit=1`).catch(() => []);
    if (!recentSms.length) {
      const status = await sendSms(`Threat City: no fresh pull. ${stalePulls.join("; ")}. Themba re-ran the job and it did not recover. threat-city-africa.ikeobi31.workers.dev/admin`).catch((e) => `failed: ${String(e).slice(0, 80)}`);
      log.push({ check_name: "sms", finding: "Pulls are stale after a re-run", action: "Sent an alert to the on-call phone", after_state: status, result: status === "sent" ? "fixed" : "not fixed" });
    }
  }

  // 1. The schedule.
  try {
    const jobs: { jobname: string; schedule: string | null; present: boolean; active: boolean; expected_schedule: string; last_status: string | null; last_start: string | null; last_message: string | null }[] = await rest("rpc/helpdesk_jobs", { method: "POST", body: "{}" });
    for (const j of jobs) {
      const wrong = !j.present || !j.active || j.schedule !== j.expected_schedule;
      if (wrong) {
        const before = !j.present ? "missing from pg_cron" : !j.active ? "switched off" : `on ${j.schedule}`;
        try {
          const msg = await rest("rpc/helpdesk_ensure_job", { method: "POST", body: JSON.stringify({ p_jobname: j.jobname }) });
          log.push({ check_name: "schedule", finding: `${j.jobname} was ${before}`, action: "Put it back on its schedule", before_state: before, after_state: String(msg), result: "fixed" });
        } catch (e) {
          log.push({ check_name: "schedule", finding: `${j.jobname} was ${before}`, action: "Tried to put it back on its schedule", before_state: before, after_state: String(e).slice(0, 160), result: "escalated", escalated: true });
        }
      } else if (j.last_status && j.last_status !== "succeeded" && j.jobname !== "helpdesk") {
        log.push({ check_name: "schedule", finding: `${j.jobname}'s last scheduled call ended "${j.last_status}"`, action: "Left for the job check below, which re-runs it if its agents are late", before_state: (j.last_message ?? "").slice(0, 160), result: "ok" });
      }
    }
    if (!log.some((l) => l.check_name === "schedule" && l.result !== "ok")) log.push({ check_name: "schedule", finding: `All ${jobs.length} jobs are on pg_cron, active and on their schedule`, action: "None", result: "ok" });
  } catch (e) {
    log.push({ check_name: "schedule", finding: "Could not read the pg_cron schedule", action: "None", after_state: String(e).slice(0, 160), result: "escalated", escalated: true });
  }

  // 2. Each job's agents: re-run a job whose newest heartbeat is late.
  const before = await lastBeats();
  for (const j of JOBS) {
    const m = minsSince(before[j], now());
    const late = PLAN.filter((p) => p.refresh === j).reduce((x, p) => Math.max(x, p.lateMin ?? LATE_MIN), j === "agent-supervisor" ? LATE_MIN : 0) || LATE_MIN;
    if (m === null || m > late) {
      const r = await rerun(j, key).catch((e) => ({ status: 0, body: String(e) }));
      reran.add(j);
      const after = (await lastBeats())[j];
      const am = minsSince(after, now());
      const ok = am !== null && am <= 2;
      log.push({ check_name: "agents", finding: `${j} last ran ${m === null ? "never" : `${m} min ago`}, late after ${late} min`, action: `Re-ran ${j}`, before_state: m === null ? "no heartbeat" : `${m} min since its last heartbeat`, after_state: ok ? "fresh heartbeat just now" : `answered ${r.status}: ${r.body}`, result: ok ? "fixed" : "escalated", escalated: !ok });
    }
  }
  if (!log.some((l) => l.check_name === "agents")) log.push({ check_name: "agents", finding: `All ${JOBS.length} jobs have a heartbeat within their limit`, action: "None", result: "ok" });

  // 3b. Access control: nobody without the owner's sign-in may read admin data. Every admin file and
  // table is fetched with only the public key, the way any visitor could; each must come back empty.
  try {
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const PRIVATE = ["site_files?select=name&name=in.(helpdesk.json,quality.json,skeptic.json,changes.json,desk_ai.json,feedback.json,screens.json,siza_registry.json)", "helpdesk_log?select=id&limit=1", "admin_health?select=id&limit=1", "case_decisions?select=case_id&limit=1", "alert_subscribers?select=id&limit=1", "alert_consent_log?select=id&limit=1", "desk_runner?select=id&limit=1"];
    const open: string[] = [];
    for (const q of PRIVATE) {
      const r = await fetch(`${URL_}/rest/v1/${q}`, { headers: { apikey: anonKey, "User-Agent": "threat-city-helpdesk/0.1 (portfolio research project)" } });
      const body = r.ok ? await r.json().catch(() => []) : [];
      if (Array.isArray(body) && body.length) open.push(q.split("?")[0] + (q.includes("name=in") ? ` (${body.map((b: { name?: string }) => b.name).join(", ")})` : ""));
    }
    log.push(open.length
      ? { check_name: "access", finding: `Readable without signing in: ${open.join("; ")}`, action: "None: closing it needs a database policy change, which waits for Ike's yes", result: "escalated", escalated: true }
      : { check_name: "access", finding: `All ${PRIVATE.length} admin files and tables refuse a visitor who has not signed in`, action: "None", result: "ok" });
  } catch (e) {
    log.push({ check_name: "access", finding: "Could not test the admin access rules", action: "None", after_state: String(e).slice(0, 160), result: "escalated", escalated: true });
  }

  // 3. Data files over an hour old: re-run the job that writes each one.
  const files: { name: string; updated_at: string }[] = await rest("site_files?select=name,updated_at");
  const stale = files.filter((f) => !RETIRED.has(f.name) && f.name !== "helpdesk.json" && f.name !== "screens.json" && (minsSince(f.updated_at, now()) ?? 0) > freshLimit(f.name));
  for (const f of stale) {
    const writer = WRITER[f.name];
    const m = minsSince(f.updated_at, now());
    if (!writer || writer === "helpdesk") {
      log.push({ check_name: "data", finding: `${f.name} is ${m} min old and no job is known to write it`, action: "None", before_state: `${m} min old`, result: "escalated", escalated: true });
      continue;
    }
    if (!reran.has(writer)) { await rerun(writer, key).catch(() => null); reran.add(writer); }
    const fresh = (await rest(`site_files?select=updated_at&name=eq.${encodeURIComponent(f.name)}`))[0]?.updated_at;
    const am = minsSince(fresh, now());
    const ok = am !== null && am <= 5;
    log.push({ check_name: "data", finding: `${f.name} was ${m} min old`, action: `Re-ran ${writer}, which writes it`, before_state: `${m} min old`, after_state: ok ? "rewritten just now" : `still ${am} min old`, result: ok ? "fixed" : "escalated", escalated: !ok });
  }
  if (!stale.length) log.push({ check_name: "data", finding: `All ${files.filter((f) => !RETIRED.has(f.name)).length} live data files are within their limits (an hour, or a day for the standup files)`, action: "None", result: "ok" });

  // 3b. One case per story (Ike's rule): two open cases on the same story is a duplicate. The desk merges copies into the first case on each
  // refresh, so re-run it and check again; anything left is flagged for a person.
  try {
    // A story is matched by its stored story key (the desk sets one per story: a product's flaws
    // added the same day, a country's scanning lists, a breach), or by its finding or headline.
    const dupes = async () => {
      const soc = (await rest("site_files?select=body&name=eq.soc.json"))[0]?.body;
      const open = (soc?.cases ?? []).filter((c: { state?: string; story_of?: string }) => c.state !== "Closed" && !c.story_of);
      const seen = new Map<string, string[]>();
      for (const c of open) { const k = storyOf(c); seen.set(k, [...(seen.get(k) ?? []), `${c.id} ${c.title ?? ""}`.trim()]); }
      const openDupes = [...seen.values()].filter((v) => v.length > 1).map((v) => `${v.length} open cases on one story (${v.map((x) => x.split(" ")[0]).join(", ")})`);
      return { openDupes, openN: open.length };
    };
    const before = await dupes();
    if (!before.openDupes.length) log.push({ check_name: "duplicates", finding: `One case per story: ${before.openN} open cases, no story open twice`, action: "None", result: "ok" });
    else {
      if (!reran.has("attack-refresh")) { await rerun("attack-refresh", key).catch(() => null); reran.add("attack-refresh"); }
      if (!reran.has("desk-refresh")) { await rerun("desk-refresh", key).catch(() => null); reran.add("desk-refresh"); }
      const after = await dupes();
      const left = after.openDupes.length;
      log.push({ check_name: "duplicates", finding: `Duplicate cases: ${before.openDupes.slice(0, 4).join("; ")}`, action: "Re-ran both desk refreshes, which merge copies into the first case", before_state: `${before.openDupes.length} stories open more than once`, after_state: left ? `${left} still open more than once: ${after.openDupes.slice(0, 2).join("; ")}` : "merged into one case each", result: left ? "escalated" : "fixed", escalated: left > 0 });
    }
  } catch (e) {
    log.push({ check_name: "duplicates", finding: "Could not check for duplicate cases", action: "None", after_state: String(e).slice(0, 160), result: "escalated", escalated: true });
  }

  // 4. Feeds Tumelo calls failing: one retry through their refresh.
  try {
    const src = (await rest("site_files?select=body&name=eq.sources.json"))[0]?.body;
    const failing = (src?.groups ?? []).flatMap((g: { name: string; items: { name: string; status: string; fails?: number; error?: string }[] }) => g.items.map((i) => ({ ...i, group: g.name }))).filter((i: { status: string }) => i.status === "failing");
    if (failing.length) {
      const desk = failing.filter((f: { group: string }) => /news|advis|breach/i.test(f.group));
      const job = desk.length >= failing.length / 2 ? "desk-refresh" : "attack-refresh";
      if (!reran.has(job)) { await rerun(job, key).catch(() => null); reran.add(job); }
      const after = (await rest("site_files?select=body&name=eq.sources.json"))[0]?.body;
      const still = (after?.groups ?? []).flatMap((g: { items: { name: string; status: string }[] }) => g.items).filter((i: { name: string; status: string }) => i.status === "failing").map((i: { name: string }) => i.name);
      for (const f of failing as { name: string; fails?: number; error?: string }[]) {
        const ok = !still.includes(f.name);
        log.push({ check_name: "feeds", finding: `${f.name} failing, ${f.fails ?? "several"} pulls in a row${f.error ? ` (${f.error})` : ""}`, action: `Retried it through ${job}`, before_state: "failing", after_state: ok ? "answering again" : "still failing; the source itself is not answering", result: ok ? "fixed" : "escalated", escalated: !ok });
      }
    } else log.push({ check_name: "feeds", finding: "No source is failing", action: "None", result: "ok" });
  } catch (e) {
    log.push({ check_name: "feeds", finding: "Could not read the source health", action: "None", after_state: String(e).slice(0, 160), result: "escalated", escalated: true });
  }

  // 5. Errors a refresh reported in the last two hours (a re-run above may already have fixed them).
  const since = new Date(now() - 2 * 36e5).toISOString();
  const errs: { refresh: string; finished_at: string; note: string | null }[] = await rest(`agent_runs?select=refresh,finished_at,note&errors=gt.0&finished_at=gte.${since}&order=finished_at.desc&limit=50`);
  const jobErrs = errs.filter((e) => (JOBS as readonly string[]).includes(e.refresh) && e.note && /error|failed|status|\b5\d\d\b/i.test(e.note ?? ""));
  const after = await lastBeats();
  for (const j of new Set(jobErrs.map((e) => e.refresh))) {
    const lastErr = jobErrs.find((e) => e.refresh === j)!;
    const cleanSince = after[j] && after[j]! > lastErr.finished_at;
    log.push({ check_name: "errors", finding: `${j} reported an error at ${lastErr.finished_at.slice(11, 16)} UTC: ${(lastErr.note ?? "").slice(0, 120)}`, action: cleanSince ? "None: it has run cleanly since" : "Escalated: an error that a re-run does not clear needs a look at the code", result: cleanSince ? "ok" : "escalated", escalated: !cleanSince });
  }
  if (!jobErrs.length) log.push({ check_name: "errors", finding: "No refresh reported an error in the last two hours", action: "None", result: "ok" });

  // 5b. The A I written notes. The desk falls back to its checked template wording without a word when
  // no model has written for a while, so a stopped model looked like a working one (Ike, 23 Dec: the
  // A I notes had silently stopped on 14 Dec). Flag it once the newest model writing is over 6 hours old.
  try {
    const rows: { name: string; body: { generated_at?: string; model?: string; ai?: { at?: string; model?: string; segments?: number } | null } }[] =
      await rest(`site_files?select=name,body&name=in.(writeups.json,desk.json)`);
    const deskAi = rows.find((r) => r.name === "desk.json")?.body?.ai;
    // The notes are written on Supabase by the agent supervisor with Groq now; the old laptop's writeups.json is the fallback.
    const old = rows.find((r) => r.name === "writeups.json")?.body;
    const wu = deskAi?.at ? { generated_at: deskAi.at, model: deskAi.model } : old;
    const at = wu?.generated_at ? Date.parse(wu.generated_at) : NaN;
    const hours = Number.isFinite(at) ? Math.round((now() - at) / 36e5) : null;
    const fresh = hours !== null && hours <= 6;
    log.push({
      check_name: "ai-notes",
      finding: fresh
        ? `The A I written case notes ran ${hours} h ago (${wu?.model ?? "open model"})`
        : `The A I written case notes last ran ${hours === null ? "never" : hours >= 48 ? `${Math.round(hours / 24)} days ago` : `${hours} h ago`}${wu?.model ? ` (${wu.model})` : ""}, and the desk has ${deskAi ? "some" : "no"} model lines: every case is on its checked template wording`,
      action: fresh ? "None" : "Flagged for a person: the model that writes the notes is not running, and a re-run here cannot start it",
      result: fresh ? "ok" : "escalated",
      escalated: !fresh,
    });
  } catch (e) {
    log.push({ check_name: "ai-notes", finding: "Could not read when the A I notes last ran", action: "None", after_state: String(e).slice(0, 160), result: "escalated", escalated: true });
  }

  // 5c. The Groq writers, every run (Ike, 2 Jan: "if he's supposed to check the platform every 15
  // minutes, the Groq agents should have been picked up 5 hours ago"). Each writer's own record of its
  // last run says up or down; a change either way is flagged in this run and texted once.
  let groq: GroqState | null = null;
  try {
    const rows: { name: string; body: Record<string, unknown> }[] = await rest(`site_files?select=name,body&name=in.(case_notes.json,city_talk.json,helpdesk.json)`);
    const get = (n: string) => rows.find((r) => r.name === n)?.body as Record<string, unknown> | undefined;
    const w = groqWatch(get("case_notes.json"), get("city_talk.json"), get("helpdesk.json")?.groq as GroqState | undefined, new Date(now()));
    groq = w.state;
    for (const f of w.findings) {
      const down = f.state.state === "down";
      let action = down ? "Escalated: the model is refusing or failing; the desk keeps the last checked wording until it answers" : "None";
      if (f.changed === "down" || (f.changed === "up" && f.minutesDown >= 30)) {
        const text = f.changed === "down"
          ? `Threat City: ${f.agent} on Groq went down at ${f.state.since.slice(11, 16)} UTC (${f.state.reason.slice(0, 80)}). Themba will text again when it recovers.`
          : `Threat City: ${f.agent} on Groq recovered after ${f.minutesDown} minutes.`;
        const status = await sendSms(text).catch((e) => `failed: ${String(e).slice(0, 80)}`);
        log.push({ check_name: "sms", finding: `Groq ${f.changed === "down" ? "outage" : "recovery"}: ${f.agent}`, action: "Sent an alert to the on-call phone", after_state: status, result: status === "sent" ? "fixed" : "not fixed" });
        if (down) action += "; texted the on-call phone";
      }
      log.push({ check_name: "groq", finding: f.finding, action, result: down ? "escalated" : "ok", escalated: down });
    }
  } catch (e) {
    log.push({ check_name: "groq", finding: "Could not read the Groq writers' last runs", action: "None", after_state: String(e).slice(0, 160), result: "escalated", escalated: true });
  }

  // 5d. The play-through (2 Jan). Every clip of the intro's top story and of every open case is fetched
  // in the order a visitor hears it. A line with no clip, a clip that will not load, or a clip too
  // short for its words is where playback would stop, and it is flagged this run.
  try {
    const rows: { name: string; body: unknown }[] = await rest(`site_files?select=name,body&name=in.(soc.json,voice.json)`);
    const get = (n: string) => rows.find((r) => r.name === n)?.body;
    const vf = (get("voice.json") ?? {}) as { stored?: string[]; stored_base?: string };
    const stored = new Set(vf.stored ?? []);
    const runs = narrationPlan(get("soc.json"), get("voice.json"));
    const urlOf = (f: string) => (stored.has(f) && vf.stored_base ? `${vf.stored_base}${f}` : `${SITE}/clips/${f}`);
    const sizes = new Map<string, number>();
    const files = [...new Set(runs.flat().map((j) => j.file).filter((f): f is string => !!f))];
    for (let i = 0; i < files.length; i += 10)
      await Promise.all(files.slice(i, i + 10).map(async (f) => {
        try {
          const r = await fetch(urlOf(f), { method: "HEAD", headers: { "User-Agent": "threat-city-helpdesk/0.1 (portfolio research project)" } });
          sizes.set(f, r.ok ? Number(r.headers.get("content-length") ?? 0) || 1 : 0);
        } catch { sizes.set(f, 0); }
      }));
    const stops: string[] = [];
    let full = 0;
    runs.forEach((run, ri) => {
      const where = ri === 0 && runs.length && run[0]?.agent === "Narrator" ? "the intro" : `case ${run[0]?.part.match(/case (\S+?)\.?$/)?.[1] ?? ri}`;
      const at = run.findIndex((j) => !j.file || !sizes.get(j.file) || (sizes.get(j.file)! > 1 && sizes.get(j.file)! < j.words * 900));
      if (at < 0) { full++; return; }
      const j = run[at];
      const why = !j.file ? "has no recording" : !sizes.get(j.file) ? "will not load" : "is too short for its words";
      stops.push(`${where} stops at line ${at + 1} of ${run.length} (${j.agent}: "${j.part.slice(0, 50)}" ${why})`);
    });
    log.push({
      check_name: "voice-play",
      finding: stops.length ? `Played through ${runs.length} narrations: ${full} play to the end, ${stops.length} stop early: ${stops.slice(0, 4).join("; ")}` : `Played through ${runs.length} narrations (the intro and every open case): all ${files.length} clips load and every one plays to the end`,
      action: stops.length ? "Escalated: a narration that stops early needs its missing clips recorded; the recorder records them when it answers" : "None",
      result: stops.length ? "escalated" : "ok",
      escalated: stops.length > 0,
    });
  } catch (e) {
    log.push({ check_name: "voice-play", finding: "Could not play through the narration", action: "None", after_state: String(e).slice(0, 160), result: "escalated", escalated: true });
  }

  // 6. The bug hunt. Reads every live file once and checks what a visitor would actually see.
  try {
    const rows: { name: string; body: unknown; updated_at: string }[] = await rest("site_files?select=name,body,updated_at");
    const files = Object.fromEntries(rows.map((r) => [r.name, r.body]));
    for (const f of bugHunt(files, now()))
      log.push({ check_name: f.check, finding: f.finding, action: f.ok ? "None" : "Flagged for a person: this needs a code or data fix, not a re-run", result: f.ok ? "ok" : "escalated", escalated: !f.ok });
    // The voices: every agent has its own open source voice, and every open case line can be voiced.
    for (const f of checkVoices(PLAN.map((p) => p.agent), files["soc.json"], files["voice.json"]))
      log.push({ check_name: f.check, finding: f.finding, action: f.ok ? "None" : "Flagged for a person: a voice setting needs a fix", result: f.ok ? "ok" : "escalated", escalated: !f.ok });
    // Every open case plays in recorded voices: name any case with lines that have no clip yet.
    {
      const cov = caseVoiceCoverage(files["soc.json"], files["voice.json"]);
      const dispatch = (files["voice.json"] as { dispatch?: { status?: string } } | null)?.dispatch?.status ?? "";
      const off = /next batch|not connected|off on the account/i.test(dispatch);
      log.push({
        check_name: "voices",
        finding: cov.missing.length ? `${cov.missing.length} of ${cov.cases} open cases have lines with no recorded clip yet: ${cov.missing.slice(0, 5).map((m) => `${m.id} (${m.lines} of ${m.of})`).join(", ")}` : `All ${cov.cases} open cases play fully in recorded voices`,
        action: cov.missing.length ? (off ? "Needs a clip batch: the Supabase schedule lists the new lines, and they stay silent until the next batch of clips is recorded" : "Waiting for the next batch of clips") : "None",
        result: cov.missing.length ? "escalated" : "ok",
        escalated: cov.missing.length > 0 && off,
      });
    }
    // The narration: each case has its own story, and no two read alike.
    for (const f of checkScripts(files["soc.json"]))
      log.push({ check_name: f.check, finding: f.finding, action: f.ok ? "None" : "Flagged for a person: duplicate cases or narration need a fix", result: f.ok ? "ok" : "escalated", escalated: !f.ok });
    // The retired files: the old pipeline wrote them; the site no longer reads them, so their age is expected.
    const old = rows.filter((r) => RETIRED.has(r.name)).map((r) => `${r.name} (${Math.round((minsSince(r.updated_at, now()) ?? 0) / 1440)} d)`);
    if (old.length) log.push({ check_name: "retired", finding: `${old.length} retired files are not refreshed and the site does not read them: ${old.join(", ")}`, action: "None", result: "ok" });
  } catch (e) {
    log.push({ check_name: "bugs", finding: "Could not run the bug hunt", action: "None", after_state: String(e).slice(0, 160), result: "escalated", escalated: true });
  }

  // 7. The pages themselves, and errors visitors' browsers reported.
  for (const path of ["/", "/admin", "/alerts"]) {
    try {
      const r = await fetch(`${SITE}${path}`, { redirect: "manual", headers: { "User-Agent": "threat-city-helpdesk/0.1 (portfolio research project)" } });
      const html = r.status === 200 ? await r.text() : "";
      const ok = r.status === 200 && html.includes("Threat City");
      log.push({ check_name: "pages", finding: ok ? `${path} answers 200 with the site` : `${path} answered ${r.status}${r.status === 200 ? " without the site in it" : ""}`, action: ok ? "None" : "Flagged for a person", result: ok ? "ok" : "escalated", escalated: !ok });
    } catch (e) {
      log.push({ check_name: "pages", finding: `${path} did not answer`, action: "Flagged for a person", after_state: String(e).slice(0, 160), result: "escalated", escalated: true });
    }
  }
  try {
    const since2 = new Date(now() - 2 * 36e5).toISOString();
    const errsC: { page: string; message: string; source: string | null; line: number | null }[] = await rest(`client_errors?select=page,message,source,line&at=gte.${since2}&order=at.desc&limit=200`);
    const groups = new Map<string, { n: number; page: string; where: string }>();
    for (const e of errsC) {
      const g = groups.get(e.message) ?? { n: 0, page: e.page, where: e.source ? `${e.source}:${e.line ?? "?"}` : "" };
      g.n++;
      groups.set(e.message, g);
    }
    for (const [msg, g] of [...groups].sort((a, b) => b[1].n - a[1].n).slice(0, 5))
      log.push({ check_name: "frontend", finding: `${g.n} visitor${g.n === 1 ? "" : "s"} hit "${msg.slice(0, 120)}" on ${g.page}${g.where ? ` (${g.where})` : ""}`, action: "Flagged for a person: a front end code fix", result: "escalated", escalated: true });
    if (!groups.size) log.push({ check_name: "frontend", finding: "No front end errors reported from visitors' browsers in the last two hours", action: "None", result: "ok" });
  } catch (e) {
    log.push({ check_name: "frontend", finding: "Could not read the front end error reports", action: "None", after_state: String(e).slice(0, 160), result: "escalated", escalated: true });
  }

  // 8. Screenshots of what a visitor sees, rendered by Microlink's free tier (50 a day, no account).
  // Two views every two hours is 24 a day, inside the limit even with a manual run or two.
  let screens: { taken_at: string; shots: { view: string; path: string; bytes: number; ok: boolean; note: string }[] } | null = null;
  try {
    const prev = (await rest("site_files?select=body&name=eq.screens.json"))[0]?.body as typeof screens;
    screens = prev ?? null;
    const age = minsSince(prev?.taken_at, now());
    if (age === null || age >= 115) {
      const views = [
        { view: "Home page, desktop", path: "home-desktop.png", w: 1280, h: 800, mobile: false },
        { view: "Home page, phone", path: "home-phone.png", w: 390, h: 844, mobile: true },
      ];
      const shots: { view: string; path: string; bytes: number; ok: boolean; note: string }[] = [];
      for (const v of views) {
        const q = new URLSearchParams({
          url: `${SITE}/?intro=0`,
          screenshot: "true",
          meta: "false",
          waitForTimeout: "9000",
          "viewport.width": String(v.w),
          "viewport.height": String(v.h),
          "viewport.isMobile": String(v.mobile),
          "viewport.deviceScaleFactor": "1",
        });
        try {
          const r = await fetch(`https://api.microlink.io/?${q}`, { headers: { "User-Agent": "threat-city-helpdesk/0.1 (portfolio research project)" } });
          const j = await r.json().catch(() => null);
          const img = j?.data?.screenshot?.url as string | undefined;
          if (!r.ok || j?.status !== "success" || !img?.startsWith("https://")) {
            shots.push({ view: v.view, path: v.path, bytes: 0, ok: false, note: `Microlink answered ${r.status}${j?.message ? `: ${String(j.message).slice(0, 100)}` : ""}` });
            continue;
          }
          const pic = await fetch(img);
          const buf = new Uint8Array(await pic.arrayBuffer());
          await fetch(`${URL_}/storage/v1/object/siza-screens/${v.path}`, {
            method: "POST",
            headers: { ...H, "Content-Type": "image/png", "x-upsert": "true", "cache-control": "60" },
            body: buf,
          });
          // A page that renders nearly empty compresses to a very small picture.
          const blank = buf.length < 25_000;
          shots.push({ view: v.view, path: v.path, bytes: buf.length, ok: !blank, note: blank ? "The page rendered nearly blank" : "Rendered" });
        } catch (e) {
          shots.push({ view: v.view, path: v.path, bytes: 0, ok: false, note: `Could not render: ${String(e).slice(0, 100)}` });
        }
      }
      screens = { taken_at: new Date().toISOString(), shots };
      await rest("site_files?on_conflict=name", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify([{ name: "screens.json", body: screens, generated_at: screens.taken_at, updated_at: screens.taken_at }]) });
      for (const sh of shots)
        log.push({ check_name: "screenshot", finding: sh.ok ? `${sh.view} rendered (${Math.round(sh.bytes / 1024)} KB)` : `${sh.view}: ${sh.note}`, action: sh.ok ? "Kept the picture for the admin page" : "Flagged for a person", result: sh.ok ? "ok" : "escalated", escalated: !sh.ok });
    }
  } catch (e) {
    log.push({ check_name: "screenshot", finding: "Could not take the screenshots", action: "None", after_state: String(e).slice(0, 160), result: "escalated", escalated: true });
  }

  // 9. GitHub: is the clip maker able to run? Public read of the repository's workflows and last run.
  try {
    const gh = (path: string) => fetch(`https://api.github.com/repos/IkechukwuObi/threat-city-africa/${path}`, { headers: { "User-Agent": "threat-city-helpdesk/0.1 (portfolio research project)", Accept: "application/vnd.github+json" } }).then((r) => (r.ok ? r.json() : null));
    const [wf, runs] = await Promise.all([gh("actions/workflows"), gh("actions/runs?per_page=1")]);
    const flows = (wf?.workflows ?? []) as { name: string; state: string }[];
    const off = flows.filter((f) => f.state !== "active");
    const last = runs?.workflow_runs?.[0]?.created_at as string | undefined;
    const days = last ? Math.round((now() - Date.parse(last)) / 864e5) : null;
    // Ike (21 Dec): nothing runs on GitHub Actions any more; the desk, the voices and the refreshes run on
    // Supabase schedules. This stays a record, never an escalation.
    log.push({ check_name: "github", finding: `GitHub Actions is not used by the desk (it runs on Supabase schedules): ${flows.length} workflows on record${off.length ? `, ${off.length} switched off` : ""}, last run ${days === null ? "unknown" : days === 0 ? "today" : days === 1 ? "1 day ago" : `${days} days ago`}`, action: "None", result: "ok" });
  } catch (e) {
    log.push({ check_name: "github", finding: "Could not read GitHub Actions", action: "None", after_state: String(e).slice(0, 160), result: "not fixed" });
  }

  // 10. Early warnings: trends that point at a breakage before it happens, from the run history.
  // A job whose run time keeps growing toward its 150 second limit, and a job whose error count is rising.
  const predicted: { what: string; why: string; when: string }[] = [];
  try {
    const runs = await rest(`agent_runs?select=refresh,started_at,finished_at,errors&started_at=gte.${new Date(now() - 2 * 864e5).toISOString()}&order=started_at.desc&limit=2000`) as { refresh: string; started_at: string; finished_at: string | null; errors: number | null }[];
    const byJob = new Map<string, typeof runs>();
    for (const r of runs) if (r.finished_at) byJob.set(r.refresh, [...(byJob.get(r.refresh) ?? []), r]);
    const med = (a: number[]) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : 0; };
    for (const [job, rs] of byJob) {
      if (rs.length < 12) continue;
      const secs = rs.map((r) => (Date.parse(r.finished_at!) - Date.parse(r.started_at)) / 1000);
      const recent = med(secs.slice(0, 4)), before = med(secs.slice(4, 16));
      if (before > 0 && recent > before * 1.5 && recent > 60) {
        const left = Math.max(0, 150 - recent);
        predicted.push({ what: `${job} is slowing down`, why: `runs now take about ${Math.round(recent)} s, up from ${Math.round(before)} s; the limit is 150 s`, when: left < 30 ? "could start timing out within hours" : "worth a look this week" });
      }
      // Themba's own check and the supervisor only count errors they found in other jobs. Counting those
      // as their own errors made a loop: one warning raised both counts, which raised the warning again.
      if (job === "helpdesk" || job === "agent-supervisor") continue;
      const errNow = rs.slice(0, 4).reduce((n, r) => n + (r.errors ?? 0), 0), errBefore = rs.slice(4, 16).reduce((n, r) => n + (r.errors ?? 0), 0) / 3;
      if (errNow >= 2 && errNow > errBefore * 2) predicted.push({ what: `${job} errors are rising`, why: `${errNow} errors in its last 4 runs against about ${Math.round(errBefore)} before`, when: "likely to fail outright if it keeps climbing" });
    }
    log.push(predicted.length
      ? { check_name: "predict", finding: `Early warning: ${predicted.map((p) => `${p.what} (${p.why}; ${p.when})`).join("; ")}`, action: "Flagged before it breaks", result: "escalated", escalated: true }
      : { check_name: "predict", finding: `No job is slowing toward its limit or gathering errors (${byJob.size} jobs, last 2 days)`, action: "None", result: "ok" });
  } catch (e) {
    log.push({ check_name: "predict", finding: "Could not read the run history for trends", action: "None", after_state: String(e).slice(0, 160), result: "not fixed" });
  }

  // deno-lint-ignore no-explicit-any
  let voiceIssues: any[] = [];
  // 10a. Voice backlog (Ike, 31 Dec: 61 lines went unrecorded overnight, "make sure that it never happens
  // again"). Every line without a recorded clip is a line a phone skips, so 10 or more waiting is a fault
  // that reaches Ike by SMS, at most once every two hours like the other alerts.
  try {
    const v = (await rest("site_files?select=body&name=eq.voice.json"))[0]?.body;
    const missing = Number(v?.premade?.missing ?? 0), total = Number(v?.premade?.total ?? 0);
    const recorder = !!v?.recorder;
    const LIMIT = 10;
    // Since 1 Jan (Ike: "it needs to be fixed in real time"): any line waiting over 30 minutes is a fault,
    // and so is a voice run that did not happen (the schedule is every 15 minutes, plus a run the moment
    // a case or the standup is written).
    const oldest = Number(v?.run?.oldest_wait_min ?? 0), late = Number(v?.run?.late ?? 0);
    const runAge = minsSince(v?.generated_at, now()) ?? 999;
    if (runAge > 20) {
      log.push({ check_name: "voice-run", finding: `The voice run has not run for ${runAge} minutes (it runs every 15 minutes and whenever a case is written)`, action: "Re-ran it and logged a voice issue", result: "escalated", escalated: true });
      await rerun("voice-render", await deskKey()).catch(() => undefined);
      const key13 = `missed-run-${runAt.slice(0, 13)}`;
      const had = await rest(`voice_issues?select=id&issue_key=eq.${key13}&limit=1`).catch(() => []);
      if (!had.length) await rest("voice_issues", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ issue_key: key13, what_broke: `The voice run missed its schedule (${runAge} minutes since the last one)`, lines_affected: missing, cause: "The voice-render job did not run or did not finish", fix: "Themba re-ran it", status: "fixed", fixed_at: runAt }) }).catch(() => undefined);
    } else log.push({ check_name: "voice-run", finding: `The voice run last ran ${runAge} minutes ago (${v?.run?.reason ?? "sweep"})`, action: "None", result: "ok" });
    // The recorder on Ike's laptop (1 Jan): ping it every run; unreachable for over 30 minutes is a fault.
    const vc = (await rest("voice_config?select=recorder_url,recorder_seen_at,recorder_down_since&id=eq.1").catch(() => []))[0];
    if (vc?.recorder_url) {
      const up = await fetch(String(vc.recorder_url).replace(/\/$/, "") + "/", { signal: AbortSignal.timeout(12000) }).then((r) => (r.ok ? r.json() : null)).then((j) => !!j?.ok).catch(() => false);
      if (up) {
        await rest("voice_config?id=eq.1", { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ recorder_seen_at: runAt, recorder_down_since: null }) }).catch(() => undefined);
        await rest("voice_issues?status=eq.open&issue_key=eq.recorder-unreachable", { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status: "fixed", fixed_at: runAt, fix: "The recorder answered again" }) }).catch(() => undefined);
        log.push({ check_name: "recorder", finding: "The recorder answered its health check", action: "None", result: "ok" });
      } else {
        const since = vc.recorder_down_since ?? runAt;
        if (!vc.recorder_down_since) await rest("voice_config?id=eq.1", { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ recorder_down_since: runAt }) }).catch(() => undefined);
        const downMin = minsSince(since, now()) ?? 0;
        if (downMin >= 30) {
          log.push({ check_name: "recorder", finding: `The recorder has not answered for ${downMin} minutes (the laptop may be off or asleep), so new lines are not being recorded`, action: "Escalated: switch the laptop on, or move the recorder to an always-on server", result: "escalated", escalated: true });
          const had = await rest("voice_issues?select=id&status=eq.open&issue_key=eq.recorder-unreachable").catch(() => []);
          if (had.length) await rest(`voice_issues?id=eq.${had[0].id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ last_seen: runAt, lines_affected: missing }) }).catch(() => undefined);
          else await rest("voice_issues", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ issue_key: "recorder-unreachable", what_broke: `The recorder stopped answering ${downMin} minutes ago; new lines wait`, lines_affected: missing, cause: "The recorder runs on Ike's laptop behind a temporary tunnel; the laptop is off, asleep or offline" }) }).catch(() => undefined);
        } else log.push({ check_name: "recorder", finding: `The recorder did not answer this run (down ${downMin} minutes, alert at 30)`, action: "None yet", result: "ok" });
      }
    }
    if (late > 0 || missing >= LIMIT) {
      log.push({ check_name: "voice-backlog", finding: `${missing} of ${total} spoken lines have no recording, so phones skip them${late ? `; ${late} have waited over 30 minutes (oldest ${oldest} minutes)` : ""}`, action: recorder ? "The recorder is on; flagged in case it has stalled" : "Escalated: the automatic recorder is off, so new lines wait for a hand-made batch", result: "escalated", escalated: true });
      const since2h = new Date(now() - 2 * 36e5).toISOString();
      const recentSms = await rest(`helpdesk_log?select=at&check_name=eq.sms&result=eq.fixed&at=gte.${since2h}&limit=1`).catch(() => []);
      if (!recentSms.length) {
        const status = await sendSms(`Threat City: ${missing} spoken lines have no recording yet${late ? `, ${late} of them for over 30 minutes` : ""}, so phones skip them. ${recorder ? "The recorder may have stalled." : "The automatic recorder is off."} threat-city-africa.ikeobi31.workers.dev/admin`).catch((e) => `failed: ${String(e).slice(0, 80)}`);
        log.push({ check_name: "sms", finding: `Voice backlog: ${missing} lines unrecorded`, action: "Sent an alert to the on-call phone", after_state: status, result: status === "sent" ? "fixed" : "not fixed" });
      }
    } else log.push({ check_name: "voice-backlog", finding: missing ? `${missing} of ${total} spoken lines wait for a recording, none for over 30 minutes` : `Every one of ${total} spoken lines has a recording`, action: "None", result: "ok" });
    // Themba reads the voice issue log: every open entry is reported until it is fixed.
    voiceIssues = await rest("voice_issues?select=id,issue_key,opened_at,last_seen,what_broke,lines_affected,cause,fix,status,fixed_at,verified_live_at,verified_by&order=opened_at.desc&limit=30").catch(() => []);
    const open = voiceIssues.filter((i: { status: string }) => i.status === "open");
    log.push(open.length
      ? { check_name: "voice-issues", finding: `${open.length} open voice issue${open.length > 1 ? "s" : ""}: ${open.map((i: { what_broke: string }) => i.what_broke).join("; ").slice(0, 300)}`, action: "Reported until fixed and checked live by Mandla", result: "escalated", escalated: true }
      : { check_name: "voice-issues", finding: "No open voice issues", action: "None", result: "ok" });
  } catch (e) {
    log.push({ check_name: "voice-backlog", finding: "Could not read the voice file", action: "None", after_state: String(e).slice(0, 160), result: "not fixed" });
  }

  // 10b. Everything else on the platform reports to Themba, so he tells Ike first (Ike, 30 Dec: "every
  // single thing on this platform should feed into Themba... Themba should be the person to tell me").
  // Fresh news: a source that answers but carries nothing new is a fault, unless the outlet itself is on a break.
  try {
    const src = (await rest("site_files?select=body&name=eq.sources.json"))[0]?.body;
    const all = (src?.groups ?? []).flatMap((g: { items: { name: string; status: string; newest?: string | null }[] }) => g.items ?? []);
    const stale = all.filter((i: { status: string }) => i.status === "stale");
    const resting = all.filter((i: { status: string }) => i.status === "not publishing");
    log.push(stale.length
      ? { check_name: "freshness", finding: `${stale.length} source${stale.length === 1 ? "" : "s"} answer but carry nothing new for over 2 days: ${stale.map((i: { name: string; newest?: string | null }) => `${i.name} (newest ${String(i.newest ?? "unknown").slice(0, 10)})`).join(", ")}`, action: "Flagged for a backup route; Tumelo has a health case open for each", result: "escalated", escalated: true }
      : { check_name: "freshness", finding: `Every answering source carries fresh news${resting.length ? `; ${resting.map((i: { name: string }) => i.name).join(", ")} ${resting.length === 1 ? "is" : "are"} on a break and publishing nothing` : ""}`, action: "None", result: "ok" });
  } catch (e) {
    log.push({ check_name: "freshness", finding: "Could not read the source freshness", action: "None", after_state: String(e).slice(0, 160), result: "not fixed" });
  }
  // The live site runs the newest code on main.
  try {
    const [ver, head] = await Promise.all([
      fetch(`https://threat-city-africa.ikeobi31.workers.dev/version.json?x=${now()}`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch("https://api.github.com/repos/IkechukwuObi/threat-city-africa/commits/main", { headers: { "User-Agent": "threat-city-helpdesk/0.1 (portfolio research project)", Accept: "application/vnd.github+json" } }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    const build = String(ver?.build ?? ""), sha = String(head?.sha ?? ""), when = head?.commit?.committer?.date ? Date.parse(head.commit.committer.date) : NaN;
    const behind = !!build && !!sha && !sha.startsWith(build.slice(0, 7)) && !/^t\d/.test(build) && Number.isFinite(when) && now() - when > 20 * 6e4;
    log.push(!build || !sha
      ? { check_name: "deploy", finding: `Could not compare the live build with main (${!build ? "site" : "GitHub"} did not answer)`, action: "None", result: "not fixed" }
      : behind
        ? { check_name: "deploy", finding: `The live site runs build ${build.slice(0, 7)}, but main is at ${sha.slice(0, 7)} since ${new Date(when).toISOString().slice(11, 16)} UTC`, action: "Escalated: the site has not rebuilt from the newest code", result: "escalated", escalated: true }
        : { check_name: "deploy", finding: `The live site runs the newest code on main (${sha.slice(0, 7)})`, action: "None", result: "ok" });
  } catch (e) {
    log.push({ check_name: "deploy", finding: "Could not check the live build", action: "None", after_state: String(e).slice(0, 160), result: "not fixed" });
  }
  // South Africa only (Ike, 29 Dec): an open case about another country with no South African link is a fault.
  try {
    const soc = (await rest("site_files?select=body&name=eq.soc.json"))[0]?.body;
    const SAy = /\b(south africa\w*|sa\b|mzansi|johannesburg|joburg|jozi|pretoria|tshwane|cape town|durban|ethekwini|gauteng|kwazulu|natal|limpopo|mpumalanga|free state|eastern cape|western cape|northern cape|north west|sars|sassa|transnet|eskom|absa|fnb|nedbank|capitec|standard bank|pepkor|pick n pay|shoprite|telkom|vodacom|mtn|rain|popia)\b/i;
    const FAR = /\b(malta|ireland|italy|spain|germany|france|united states|usa|uk|britain|london|india|china|russia|australia|canada|japan|brazil|nigeria|kenya|ghana|egypt|dubai|uae|singapore|philippines|indonesia|turkey|mexico|poland|netherlands|sweden|norway)\b/i;
    const off = ((soc?.cases ?? []) as { id: string; title: string; state: string; lane?: string }[]).filter((c) => c.state !== "Closed" && FAR.test(c.title) && !SAy.test(c.title));
    // Since 1 Jan the check also covers every narrated line and every story the City brief can read out:
    // a Gucci owner's apology reached Thandi's City brief because its outlet was South African.
    const news = (await rest("site_files?select=body&name=eq.news.json"))[0]?.body;
    const voice = (await rest("site_files?select=body&name=eq.voice.json"))[0]?.body;
    const CYBERY = /\b(cyber\w*|hack\w*|ransomware|malware|phishing|scam\w*|fraud\w*|breach\w*|data leak\w*|leak\w*|sim[- ]swap\w*|infostealer\w*|spyware|ddos|vulnerab\w*|zero[- ]day|exploit\w*|popia|information regulator|deepfake\w*|identity theft|stolen data|compromis\w*|exposed data|personal information|extortion)\b/i;
    const OFFPAGE = /\/(?:lifestyle|fashion(?:-and-beauty)?|entertainment|celebrity|celebs|showbiz|sport|sports|soccer|rugby|cricket|motoring|travel|food)\//i;
    const recent = ((news?.items ?? []) as { id: string; title: string; summary?: string; url?: string; sa?: boolean; published?: string }[])
      .filter((n) => n.sa && (minsSince(n.published, now()) ?? 1e9) < 48 * 60);
    const offStories = recent.filter((n) => OFFPAGE.test(n.url ?? "") || !CYBERY.test(`${n.title} ${n.summary ?? ""}`) || (FAR.test(n.title) && !SAy.test(`${n.title} ${n.summary ?? ""}`)));
    const lines = Object.keys((voice?.clips ?? {}) as Record<string, string>).map((k) => k.split("|").slice(2).join("|"));
    const offLines = lines.filter((t) => FAR.test(t) && !SAy.test(t) || offStories.some((n) => t.includes(n.title.slice(0, 40))));
    if (offStories.length || offLines.length) log.push({ check_name: "sa-only", finding: `${offStories.length} story${offStories.length === 1 ? "" : "ies"} on the public desk and ${offLines.length} narrated line${offLines.length === 1 ? "" : "s"} may not be South African cyber news: ${[...offStories.map((n) => `"${n.title.slice(0, 70)}"`), ...offLines.map((t) => `"${t.slice(0, 70)}"`)].slice(0, 4).join("; ")}`, action: "Escalated: the desk is South Africa only and cyber only", result: "escalated", escalated: true });
    log.push(off.length
      ? { check_name: "sa-only", finding: `${off.length} open case${off.length === 1 ? "" : "s"} may not be South African: ${off.slice(0, 4).map((c) => `${c.id} "${c.title.slice(0, 70)}"`).join("; ")}`, action: "Escalated: the desk is South Africa only", result: "escalated", escalated: true }
      : { check_name: "sa-only", finding: "Every open case is South African or names a South African link", action: "None", result: "ok" });
  } catch (e) {
    log.push({ check_name: "sa-only", finding: "Could not read the cases", action: "None", after_state: String(e).slice(0, 160), result: "not fixed" });
  }
  // The City view conversations Groq writes: how many alerts still wait, and whether the free tier is holding them back.
  try {
    const talk = (await rest("site_files?select=body&name=eq.city_talk.json"))[0]?.body;
    const at = talk?.at ? Date.parse(talk.at) : NaN, hours = Number.isFinite(at) ? (now() - at) / 36e5 : null;
    const st = talk?.stats ?? {};
    const late = hours === null || hours > 2;
    log.push(late
      ? { check_name: "groq", finding: `The City conversations last ran ${hours === null ? "at an unknown time" : `${Math.round(hours)} hours ago`}`, action: "Escalated: city-talk should run every 15 minutes", result: "escalated", escalated: true }
      : { check_name: "groq", finding: `Groq wrote City conversations ${Math.round(hours! * 60)} minutes ago: ${st.with_talk ?? 0} alerts have one, ${st.waiting ?? 0} wait${st.refused ? `, Mandla refused ${st.refused} line${st.refused === 1 ? "" : "s"}` : ""}`, action: "None", result: "ok" });
  } catch (e) {
    log.push({ check_name: "groq", finding: "Could not read the City conversations", action: "None", after_state: String(e).slice(0, 160), result: "not fixed" });
  }

  // 11. Learning: every problem Themba finds becomes a permanent entry in his registry. Each run he
  // marks whether it came back, so a problem that was fixed once is still watched for good.
  let registry: { key: string; check: string; finding: string; first_seen: string; last_seen: string; times: number; status: string }[] = [];
  let repeats: { check: string; finding: string; times: number; first_seen: string }[] = [];
  try {
    registry = ((await rest("site_files?select=body&name=eq.siza_registry.json"))[0]?.body?.entries ?? []) as typeof registry;
    const norm = (t: string) => t.replace(/\d+([.,]\d+)?/g, "#").slice(0, 160);
    const ran = new Set(log.map((l) => l.check_name));
    for (const l of log.filter((x) => x.escalated)) {
      const key = `${l.check_name}:${norm(l.finding)}`;
      const e = registry.find((r) => r.key === key);
      if (e) { e.last_seen = runAt; e.times++; e.status = "came back"; e.finding = l.finding.slice(0, 300); }
      else registry.push({ key, check: l.check_name, finding: l.finding.slice(0, 300), first_seen: runAt, last_seen: runAt, times: 1, status: "new" });
    }
    for (const e of registry) if (e.last_seen !== runAt && ran.has(e.check)) e.status = "clear, still watched";
    // Ike's rule (22 Dec): a problem seen 3 or more times is a repeat. Tumelo holds it as a health case
    // and Themba's morning run fixes it in code: tested, pushed, checked live, rolled back if any check
    // fails, and reported after. Never secrets, access rules, paid services or anything Ike decided.
    repeats = registry.filter((e) => e.last_seen === runAt && e.times >= 3).map((e) => ({ check: e.check, finding: e.finding, times: e.times, first_seen: e.first_seen }));
    registry = registry.sort((a, b) => b.last_seen.localeCompare(a.last_seen)).slice(0, 300);
    await rest("site_files?on_conflict=name", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify([{ name: "siza_registry.json", body: { agent: "Themba", updated_at: runAt, rule: "Every problem found is kept and re-checked on every run, even after it is fixed.", entries: registry }, generated_at: runAt, updated_at: runAt }]) });
  } catch { /* the registry is a record; the checks above already ran */ }

  // The log, a summary file for the admin page, and Themba's own heartbeat.
  await rest("helpdesk_log", { method: "POST", headers: { Prefer: "return=minimal" }, // Every row carries the same keys: PostgREST refuses a batch whose rows differ ("All object keys
  // must match"), which silently stopped Themba's log from 16:33 to 19:00 on 19 Dec.
  body: JSON.stringify(log.map((l) => ({ check_name: l.check_name, finding: l.finding, action: l.action, before_state: l.before_state ?? null, after_state: l.after_state ?? null, result: l.result, escalated: l.escalated ?? false, run_at: runAt }))) });
  const recent = await rest("helpdesk_log?select=at,check_name,finding,action,before_state,after_state,result,escalated&order=at.desc&limit=60");
  // Themba's work log (Ike, 29 Dec: "log Themba's fixes... they can see all what Themba's been working
  // on"): every problem he fixed or handed on in the last 30 days, one entry per problem with how often it
  // came back, so the Admin tab can replay each one. Built from his own check log, nothing invented.
  type Fix = { at: string; first_at: string; check: string; finding: string; action: string; before: string | null; after: string | null; result: string; times: number };
  const fixes: Fix[] = [];
  try {
    const rows = await rest(`helpdesk_log?select=at,check_name,finding,action,before_state,after_state,result&result=in.(fixed,escalated,not%20fixed)&at=gte.${new Date(now() - 30 * 864e5).toISOString()}&order=at.desc&limit=1500`) as { at: string; check_name: string; finding: string; action: string; before_state: string | null; after_state: string | null; result: string }[];
    const bySig = new Map<string, Fix>();
    for (const r of rows) {
      const sig = `${r.check_name}|${(r.finding ?? "").replace(/\d+/g, "#").slice(0, 120)}`;
      const had = bySig.get(sig);
      if (had) { had.times++; had.first_at = r.at; continue; }
      bySig.set(sig, { at: r.at, first_at: r.at, check: r.check_name, finding: (r.finding ?? "").slice(0, 300), action: (r.action ?? "").slice(0, 200), before: r.before_state?.slice(0, 160) ?? null, after: r.after_state?.slice(0, 160) ?? null, result: r.result, times: 1 });
    }
    fixes.push(...[...bySig.values()].slice(0, 40));
  } catch { /* the work log is a view of the check log; a failed read leaves it empty for this run */ }
  // Launch day (Ike, 29 Dec): visitors can watch Themba's work log, read only. It is published only while
  // the THEMBA_LOG_PUBLIC secret is set to 1 in Supabase, which Ike sets himself, and it carries the plain
  // findings alone: no before or after states, no links, nothing from the approvals.
  const openLog = Deno.env.get("THEMBA_LOG_PUBLIC") === "1";
  const plain = (t: string) => t.replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim();
  try {
    await rest("site_files?on_conflict=name", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify([{ name: "themba_log.json", body: openLog ? { public: true, updated_at: runAt, fixes: fixes.map((f) => ({ at: f.at, first_at: f.first_at, check: f.check, finding: plain(f.finding), action: plain(f.action), result: f.result, times: f.times })) } : { public: false, updated_at: runAt, fixes: [] }, generated_at: runAt, updated_at: runAt }]) });
  } catch { /* the public copy is optional */ }
  const fixed = log.filter((l) => l.result === "fixed").length, esc = log.filter((l) => l.escalated).length;
  const summary = esc ? `${fixed} fixed, ${esc} need${esc === 1 ? "s" : ""} you: ${log.filter((l) => l.escalated).map((l) => l.finding).join("; ")}` : fixed ? `${fixed} fixed, nothing needs you.` : "All checks passed, nothing to fix.";
  const finished = new Date().toISOString();
  await rest("site_files?on_conflict=name", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify([{ name: "helpdesk.json", body: { agent: "Themba", role: "Technical help desk", schedule: "every 15 minutes, at 3, 18, 33 and 48 past", last_run: runAt, summary, fixed, escalated: esc, checks: log, recent, fixes, screens, briefing: { fixed: log.filter((l) => l.result === "fixed").map((l) => `${l.finding}: ${l.action}`), found: log.filter((l) => l.escalated && l.check_name !== "predict").map((l) => l.finding), predicted, needs_yes: log.filter((l) => l.escalated && /yes|Ike/.test(l.action)).map((l) => l.finding) }, handoff: esc ? { to: "Tumelo", at: finished, items: log.filter((l) => l.escalated && l.check_name !== "predict").map((l) => `${l.check_name}: ${l.finding}`.slice(0, 200)), status: "Tumelo owns each one as a health case on the desk until it clears." } : null, registry_size: registry.length, repeats, voice_issues: voiceIssues, groq, live_site: liveSite(log, screens, finished), rules: "Repeat problems (seen 3 or more times) are fixed in code on Themba's morning run: tested, pushed, checked live, rolled back automatically if any check fails, and reported after; never secrets, access rules, paid services, design decisions or anything Ike decided. Each 15 minute run fixes only runtime issues: re-runs a late job or a stale pull, puts a job back on its schedule, retries failing feeds. Texts the on-call phone when a pull stays stale. Hunts for real defects every run (empty files, totals that do not add up, raw HTML, mis-filed stories, a city view without headlines, agent lines that name details their record does not hold, pages down, front end errors) and flags them; the 15 minute run itself does not change code. Never changes secrets or billing, never deletes data. Escalates the rest." }, generated_at: finished, updated_at: finished }]) });
  // A clip backlog waits on the next recording batch; it is not Themba failing, so it does not turn his
  // run into an error (that put the agents stage of the health strip in amber on 22 Dec).
  const runErrors = log.filter((l) => l.escalated && l.check_name !== "voices").length;
  await rest("agent_runs", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify([{ agent: "Themba", refresh: "helpdesk", started_at: runAt, finished_at: finished, items: log.length, errors: runErrors, note: summary.slice(0, 300) }]) });
  // Themba's own place on the agent desk: status and last run, refreshed in soc.json each time. Read
  // fresh right before writing, so a refresh that ran meanwhile is kept.
  try {
    const soc = (await rest("site_files?select=body&name=eq.soc.json"))[0]?.body;
    if (soc && Array.isArray(soc.agents)) {
      const siza = {
        name: "Themba",
        role: "Technical help desk",
        action: `Ran ${log.length} checks at ${finished.slice(11, 16)} UTC: ${summary}`.slice(0, 280),
        at: finished,
        handoff: esc ? "Martin" : null,
        status: esc ? "needs you" : "ok",
        autonomy: { rank: 2, level: "act", scope: "Re-runs a late job or a stale pull and puts jobs back on their schedule; never changes code, secrets or billing." },
      };
      const agents = soc.agents.filter((a: { name: string }) => a.name !== "Themba").concat([siza]);
      await rest("site_files?name=eq.soc.json", { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ body: { ...soc, agents } }) });
    }
  } catch { /* the desk entry is a nicety; the log and heartbeat above already hold the run */ }
  return Response.json({ ok: true, at: runAt, summary, checks: log.length, fixed, escalated: esc, renamed: RENAMED });
});

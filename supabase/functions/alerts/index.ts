// Public threat alerts, built for POPIA (Protection of Personal Information Act, South Africa).
//
// What it does:
// - config: which channels are live. Telegram and browser notifications are free and live; email
//   goes live once an email provider key is added; SMS and voice calls stay off until a paid provider
//   is chosen (carriers charge for every SMS and call to a South African number).
// - subscribe: explicit, unticked opt in per channel, with the purpose stated. Nothing is sent until
//   the person confirms on that channel (double opt in): Start in the Telegram bot, a tap on the
//   confirmation notification, or the link in the email.
// - manage, update, access, delete: change preferences, download everything held, or delete it, with
//   the private manage link. Every alert carries a way to stop.
// - tick (pg_cron, every 2 minutes, needs the desk key): reads Telegram replies (/start, /stop) and
//   sends new critical and high cases from the desk to confirmed subscribers, capped per day.
//
// Only contact details and choices are stored, in tables no browser role can read. Each consent,
// confirmation, change and deletion is logged with a timestamp and no contact details.

import webpush from "npm:web-push@3.6.7";

const NOTICE_VERSION = "2026-12-19";
const SITE = "https://threat-city-africa.ikeobi31.workers.dev";
const UA = "threat-city-alerts/0.1 (portfolio research project)";
const ALLOWED_ORIGINS = [SITE, "http://localhost:3123", "http://localhost:3000"];
const PURPOSE = {
  telegram: "Send you Telegram messages about new critical or high threats on the Threat City desk.",
  push: "Show browser notifications about new critical or high threats on the Threat City desk.",
  email: "Email you about new critical or high threats on the Threat City desk.",
} as const;
type Channel = keyof typeof PURPOSE;
const MAX_PER_DAY = 4;
const SIGNUPS_PER_HOUR = 5;
const ACTIONS_PER_HOUR = 30;
const SIGNUPS_PER_DAY = 300;
const PUSH_HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com|[a-z0-9.-]+\.push\.apple\.com)$/;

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
const TG = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const OWNER_CHAT = Deno.env.get("TELEGRAM_CHAT_ID") ?? "";
// Email goes through Brevo's free plan (300 emails a day, no card) with one verified sender address,
// or through Resend once the site has its own domain. Whichever key is set is used; Brevo first.
const BREVO = Deno.env.get("BREVO_API_KEY") ?? "";
const RESEND = Deno.env.get("RESEND_API_KEY") ?? "";
const EMAIL_FROM = Deno.env.get("ALERTS_EMAIL_FROM") ?? "";

// ---------- small helpers ----------
const enc = new TextEncoder();
async function sha256(text: string) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text)));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function token() {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const isToken = (t: unknown): t is string => typeof t === "string" && /^[A-Za-z0-9_-]{20,64}$/.test(t);
async function rest(path: string, init: RequestInit = {}) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { ...init, headers: { ...H, ...(init.headers as Record<string, string> ?? {}) } });
  if (!r.ok) throw new Error(`${init.method ?? "GET"} ${path.split("?")[0]} ${r.status} ${(await r.text()).slice(0, 160)}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
const q = encodeURIComponent;
async function getState<T>(key: string): Promise<T | null> {
  const rows = await rest(`alert_state?select=value&key=eq.${q(key)}`);
  return rows[0]?.value ?? null;
}
async function setState(key: string, value: unknown) {
  await rest("alert_state?on_conflict=key", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify([{ key, value, updated_at: new Date().toISOString() }]) });
}
async function log(id: string, action: string, channel: string, detail = "", purpose = "") {
  await rest("alert_consent_log", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify([{ subscriber_ref: await sha256(id), action, channel, purpose: purpose || null, notice_version: NOTICE_VERSION, detail: detail || null }]) });
}
async function keyOk(req: Request) {
  const given = req.headers.get("x-desk-key");
  if (!given) return false;
  const rows = await rest("desk_runner?select=key&id=eq.1");
  return rows[0]?.key === given;
}

// Abuse protection: counts per hashed address and hour. The salt changes every day and is never
// stored with the counts, so an address cannot be recovered from them.
async function limited(req: Request, kind: string, max: number) {
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  const day = new Date().toISOString().slice(0, 10);
  let salt = await getState<{ day: string; v: string }>("salt");
  if (!salt || salt.day !== day) {
    salt = { day, v: token() };
    await setState("salt", salt);
  }
  const key = `${kind}:${(await sha256(salt.v + ip)).slice(0, 24)}`;
  const hour = new Date();
  hour.setUTCMinutes(0, 0, 0);
  const w = hour.toISOString();
  const rows = await rest(`alert_rate?select=count&key=eq.${q(key)}&window_start=eq.${q(w)}`);
  const n = (rows[0]?.count ?? 0) + 1;
  await rest("alert_rate?on_conflict=key,window_start", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify([{ key, window_start: w, count: n }]) });
  return n > max;
}

// ---------- channels ----------
let bot: { username: string } | null = null;
async function botName() {
  if (bot || !TG) return bot?.username ?? null;
  const r = await fetch(`https://api.telegram.org/bot${TG}/getMe`, { headers: { "User-Agent": UA } });
  const j = r.ok ? await r.json() : null;
  bot = j?.ok ? { username: j.result.username } : null;
  return bot?.username ?? null;
}
async function tgSend(chat: string, text: string) {
  const r = await fetch(`https://api.telegram.org/bot${TG}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": UA },
    body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }),
  });
  return r.ok;
}
async function vapid() {
  let v = await getState<{ publicKey: string; privateKey: string }>("vapid");
  if (!v) {
    v = webpush.generateVAPIDKeys();
    await setState("vapid", v);
  }
  return v;
}
async function pushSend(sub: unknown, payload: Record<string, string>) {
  const v = await vapid();
  webpush.setVapidDetails(SITE, v.publicKey, v.privateKey);
  try {
    await webpush.sendNotification(sub as webpush.PushSubscription, JSON.stringify(payload), { TTL: 3600 * 6 });
    return "ok";
  } catch (e) {
    const code = (e as { statusCode?: number }).statusCode ?? 0;
    return code === 404 || code === 410 ? "gone" : "failed";
  }
}
async function emailSend(to: string, subject: string, text: string) {
  if (!EMAIL_FROM || !(BREVO || RESEND)) return false;
  if (BREVO) {
    const r = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": BREVO, "Content-Type": "application/json", Accept: "application/json", "User-Agent": UA },
      body: JSON.stringify({ sender: { name: "Threat City alerts", email: EMAIL_FROM }, to: [{ email: to }], subject, textContent: text }),
    });
    return r.ok;
  }
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${RESEND}`, "Content-Type": "application/json", "User-Agent": UA },
    body: JSON.stringify({ from: EMAIL_FROM, to: [to], subject, text }),
  });
  return r.ok;
}
async function config() {
  const name = await botName();
  return {
    notice_version: NOTICE_VERSION,
    channels: {
      telegram: { live: !!name, note: name ? "Free. Confirm by pressing Start in the Threat City bot." : "Not connected yet." },
      push: { live: true, note: "Free. Confirm by tapping the first notification. On iPhone, add the site to your Home Screen first.", key: (await vapid()).publicKey },
      email: { live: !!((BREVO || RESEND) && EMAIL_FROM), note: (BREVO || RESEND) && EMAIL_FROM ? "Free. Confirm with the link we email you." : "Coming soon: needs an email service to be connected." },
      sms: { live: false, note: "Not available yet: every SMS to a South African number costs a carrier fee, so this waits for a paid provider." },
      call: { live: false, note: "Not available yet: voice calls cost a carrier fee, so this waits for a paid provider." },
    },
  };
}

// ---------- actions ----------
type Sub = Record<string, unknown> & { id: string; status: string; level: string };
async function byManage(t: unknown): Promise<Sub | null> {
  if (!isToken(t)) return null;
  const rows = await rest(`alert_subscribers?select=*&manage_hash=eq.${await sha256(t)}`);
  return rows[0] ?? null;
}
function manageUrl(t: string) {
  return `${SITE}/alerts/manage#t=${t}`;
}
function view(s: Sub) {
  return {
    status: s.status,
    level: s.level,
    created_at: s.created_at,
    channels: {
      telegram: s.tg_consent_at ? (s.tg_verified_at ? "confirmed" : "waiting for you to press Start") : "off",
      push: s.push_consent_at ? (s.push_verified_at ? "confirmed" : "waiting for you to tap the notification") : "off",
      email: s.email_consent_at ? (s.email_verified_at ? "confirmed" : "waiting for you to open the email link") : "off",
    },
  };
}

async function subscribe(req: Request, b: Record<string, unknown>) {
  // A bot fills every field and is fast: the hidden field must be empty and the form open 3 s.
  const started = Number(b.started_at ?? 0);
  if (b.website || !started || Date.now() - started < 3000 || Date.now() - started > 7200_000) return { error: "Please try again." };
  if (b.notice !== true) return { error: "Please confirm you have read the privacy notice." };
  if (await limited(req, "signup", SIGNUPS_PER_HOUR)) return { error: "Too many sign-ups from this connection. Please try again in an hour." };
  const today = new Date().toISOString().slice(0, 10);
  const day = (await getState<{ day: string; n: number }>("signups")) ?? { day: today, n: 0 };
  const n = day.day === today ? day.n + 1 : 1;
  if (n > SIGNUPS_PER_DAY) return { error: "Sign-ups are paused for today. Please try again tomorrow." };
  await setState("signups", { day: today, n });

  const cfg = await config();
  const want = (b.channels ?? {}) as Record<string, unknown>;
  const chosen = (Object.keys(PURPOSE) as Channel[]).filter((c) => want[c] === true && cfg.channels[c].live);
  if (!chosen.length) return { error: "Tick at least one channel that is available." };
  const level = b.level === "critical" ? "critical" : "high";
  const now = new Date().toISOString();
  const manage = token();
  const row: Record<string, unknown> = { manage_hash: await sha256(manage), level };
  const out: Record<string, unknown> = { manage_token: manage, manage_url: manageUrl(manage) };
  let tg = "", pt = "", et = "";
  if (chosen.includes("telegram")) {
    tg = token();
    Object.assign(row, { tg_consent_at: now, tg_token_hash: await sha256(tg) });
    out.telegram_link = `https://t.me/${await botName()}?start=${tg}`;
  }
  if (chosen.includes("push")) {
    const sub = b.push_sub as { endpoint?: string; keys?: { p256dh?: string; auth?: string } } | undefined;
    let host = "";
    try { host = new URL(sub?.endpoint ?? "").host; } catch { /* */ }
    if (!sub?.endpoint?.startsWith("https://") || !PUSH_HOSTS.test(host) || !sub.keys?.p256dh || !sub.keys?.auth) return { error: "Browser notifications could not be set up on this device." };
    pt = token();
    Object.assign(row, { push_consent_at: now, push_sub: { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } }, push_token_hash: await sha256(pt) });
  }
  if (chosen.includes("email")) {
    const email = String(b.email ?? "").trim().toLowerCase();
    if (!/^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/.test(email)) return { error: "Please check the email address." };
    et = token();
    Object.assign(row, { email_consent_at: now, email, email_token_hash: await sha256(et) });
  }
  const [saved] = await rest("alert_subscribers", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify([row]) });
  for (const c of chosen) await log(saved.id, "opt_in", c, `level ${level}`, PURPOSE[c]);
  if (pt) out.push_sent = (await pushSend(row.push_sub, { title: "Confirm Threat City alerts", body: "Tap to confirm you want these alerts. Nothing else is sent until you do.", url: `${SITE}/alerts?confirm=push#t=${pt}` })) === "ok";
  if (et) out.email_sent = await emailSend(row.email as string, "Confirm your Threat City alerts", `Open this link to confirm you want Threat City threat alerts by email:\n${SITE}/alerts?confirm=email#t=${et}\n\nIf you did not ask for this, ignore this email. Your address is deleted after 48 hours.\n`);
  return out;
}

async function confirm(b: Record<string, unknown>) {
  const ch = b.channel === "email" ? "email" : b.channel === "push" ? "push" : null;
  if (!ch || !isToken(b.token)) return { error: "This link is not valid." };
  const col = ch === "push" ? "push_token_hash" : "email_token_hash";
  const rows = await rest(`alert_subscribers?select=*&${col}=eq.${await sha256(b.token)}`);
  const s = rows[0] as Sub | undefined;
  if (!s) return { error: "This link has expired or was already used." };
  const now = new Date().toISOString();
  await rest(`alert_subscribers?id=eq.${s.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status: "active", [col]: null, [`${ch}_verified_at`]: now }) });
  await log(s.id, "verified", ch);
  return { ok: true };
}

async function update(b: Record<string, unknown>) {
  const s = await byManage(b.token);
  if (!s) return { error: "This manage link is not valid." };
  const patch: Record<string, unknown> = {};
  if (b.level === "critical" || b.level === "high") patch.level = b.level;
  const off = Array.isArray(b.off) ? (b.off as string[]).filter((c) => c in PURPOSE) as Channel[] : [];
  for (const c of off) {
    if (c === "telegram") Object.assign(patch, { tg_consent_at: null, tg_token_hash: null, tg_chat_id: null, tg_verified_at: null });
    if (c === "push") Object.assign(patch, { push_consent_at: null, push_sub: null, push_token_hash: null, push_verified_at: null });
    if (c === "email") Object.assign(patch, { email_consent_at: null, email: null, email_token_hash: null, email_verified_at: null });
  }
  const left = (Object.keys(PURPOSE) as Channel[]).filter((c) => !off.includes(c) && s[c === "telegram" ? "tg_consent_at" : `${c}_consent_at`]);
  if (!left.length) return await remove(s, "unsubscribed");
  await rest(`alert_subscribers?id=eq.${s.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify(patch) });
  await log(s.id, "preferences", off.length ? off.join(",") : "all", [patch.level ? `level ${patch.level}` : "", off.length ? `stopped ${off.join(", ")}` : ""].filter(Boolean).join("; "));
  const fresh = await byManage(b.token);
  return { ok: true, subscription: fresh ? view(fresh) : null };
}

async function access(b: Record<string, unknown>) {
  const s = await byManage(b.token);
  if (!s) return { error: "This manage link is not valid." };
  await log(s.id, "access", "all", "copy of personal information given");
  const logRows = await rest(`alert_consent_log?select=at,action,channel,purpose,notice_version,detail&subscriber_ref=eq.${await sha256(s.id)}&order=at`);
  const data = { ...s } as Record<string, unknown>;
  for (const k of ["id", "manage_hash", "tg_token_hash", "push_token_hash", "email_token_hash"]) delete data[k];
  return { held: data, consent_log: logRows, notice_version: NOTICE_VERSION };
}

async function remove(s: Sub, why: "deleted" | "unsubscribed") {
  await rest(`alert_subscribers?id=eq.${s.id}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
  await log(s.id, why, "all", "contact details deleted");
  return { ok: true, deleted: true };
}

// ---------- the 2 minute tick ----------
async function pollTelegram() {
  if (!TG) return { telegram: "not connected" };
  const offset = (await getState<number>("tg_offset")) ?? 0;
  const r = await fetch(`https://api.telegram.org/bot${TG}/getUpdates?timeout=0&allowed_updates=${q('["message"]')}${offset ? `&offset=${offset}` : ""}`, { headers: { "User-Agent": UA } });
  const j = r.ok ? await r.json() : null;
  if (!j?.ok) return { telegram: `getUpdates ${r.status}` };
  let last = offset, started = 0, stopped = 0;
  for (const u of j.result as { update_id: number; message?: { chat: { id: number; type: string }; text?: string } }[]) {
    last = Math.max(last, u.update_id + 1);
    const m = u.message;
    if (!m?.text || m.chat.type !== "private") continue;
    const chat = String(m.chat.id);
    const text = m.text.trim();
    const start = text.match(/^\/start\s+([A-Za-z0-9_-]{20,64})$/);
    if (start) {
      const rows = await rest(`alert_subscribers?select=*&tg_token_hash=eq.${await sha256(start[1])}`);
      const s = rows[0] as Sub | undefined;
      if (!s) { await tgSend(chat, "That link has expired or was already used. Sign up again at " + SITE + "/alerts"); continue; }
      await rest(`alert_subscribers?id=eq.${s.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status: "active", tg_chat_id: chat, tg_token_hash: null, tg_verified_at: new Date().toISOString() }) });
      await log(s.id, "verified", "telegram");
      await tgSend(chat, `You're signed up for Threat City alerts: new ${s.level === "critical" ? "critical" : "critical and high"} threats on the desk, at most ${MAX_PER_DAY} a day.\n\nSend /stop at any time to stop and delete your details. Your manage link, from the sign-up page, changes your choices.`);
      started++;
    } else if (/^\/(stop|unsubscribe)\b/i.test(text) || /^stop$/i.test(text)) {
      const rows = await rest(`alert_subscribers?select=*&tg_chat_id=eq.${q(chat)}`);
      for (const s of rows as Sub[]) {
        const others = s.push_verified_at || s.email_verified_at;
        if (others) {
          await rest(`alert_subscribers?id=eq.${s.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ tg_consent_at: null, tg_chat_id: null, tg_verified_at: null }) });
          await log(s.id, "unsubscribed", "telegram", "stopped in Telegram");
        } else await remove(s, "unsubscribed");
      }
      if (chat !== OWNER_CHAT || rows.length) await tgSend(chat, rows.length ? "Stopped. Your Threat City alert details are deleted." : "You have no Threat City alerts on this chat.");
      stopped++;
    }
  }
  if (last !== offset) await setState("tg_offset", last);
  return { telegram: `ok, ${started} confirmed, ${stopped} stopped` };
}

type Case = { id: string; title: string; severity: string; state: string; opened_at?: string; next_step?: string; place?: string };
async function dispatch() {
  const rows = await rest("site_files?select=body&name=eq.soc.json");
  const cases = ((rows[0]?.body?.cases ?? []) as Case[]).filter((c) => (c.severity === "critical" || c.severity === "high") && c.state !== "Closed");
  const sent = new Set(((await rest("alert_sent?select=case_id")) as { case_id: string }[]).map((r) => r.case_id));
  // First run: the cases already on the desk are history, not news.
  if (!(await getState<boolean>("dispatch_ready"))) {
    if (cases.length) await rest("alert_sent?on_conflict=case_id", { method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=minimal" }, body: JSON.stringify(cases.map((c) => ({ case_id: c.id, recipients: 0 }))) });
    await setState("dispatch_ready", true);
    return { dispatch: `ready, ${cases.length} existing cases marked as already known` };
  }
  const fresh = cases.filter((c) => !sent.has(c.id) && (!c.opened_at || Date.now() - Date.parse(c.opened_at) < 6 * 3600_000)).slice(0, 3);
  if (!fresh.length) return { dispatch: "no new cases" };
  const subs = (await rest("alert_subscribers?select=*&status=eq.active")) as Sub[];
  const today = new Date().toISOString().slice(0, 10);
  let total = 0;
  for (const c of fresh) {
    let n = 0;
    for (const s of subs) {
      if (s.level === "critical" && c.severity !== "critical") continue;
      const count = s.alerts_day === today ? Number(s.alerts_today) : 0;
      if (count >= MAX_PER_DAY) continue;
      const line = `Threat City alert (${c.severity}): ${c.title}.${c.next_step ? ` Next step: ${c.next_step}` : ""}`;
      let any = false;
      if (s.tg_verified_at && s.tg_chat_id) any = (await tgSend(String(s.tg_chat_id), `${line}\n\n${SITE}\n\nSend /stop to stop these alerts.`)) || any;
      if (s.push_verified_at && s.push_sub) {
        const res = await pushSend(s.push_sub, { title: `Threat City: ${c.severity} threat`, body: c.title, url: SITE });
        if (res === "gone") {
          await rest(`alert_subscribers?id=eq.${s.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ push_consent_at: null, push_sub: null, push_verified_at: null }) });
          await log(s.id, "unsubscribed", "push", "browser removed the notification permission");
        } else any = res === "ok" || any;
      }
      if (s.email_verified_at && s.email) any = (await emailSend(String(s.email), `Threat City alert: ${c.title}`, `${line}\n\n${SITE}\n\nTo change or stop these alerts, open the manage link you were given when you signed up, at ${SITE}/alerts/manage.\n`)) || any;
      if (any) {
        n++;
        s.alerts_day = today;
        s.alerts_today = count + 1;
        await rest(`alert_subscribers?id=eq.${s.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ alerts_day: today, alerts_today: count + 1, last_alert_at: new Date().toISOString() }) });
      }
    }
    await rest("alert_sent?on_conflict=case_id", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify([{ case_id: c.id, recipients: n }]) });
    total += n;
  }
  return { dispatch: `${fresh.length} new cases, ${total} alerts sent` };
}

// ---------- server ----------
function cors(req: Request) {
  const o = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(o) ? o : SITE,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, apikey, authorization, x-client-info",
    "Vary": "Origin",
  };
}
Deno.serve(async (req) => {
  const c = cors(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: c });
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...c, "Content-Type": "application/json", "Cache-Control": "no-store" } });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { return json({ error: "Bad request" }, 400); }
  try {
    if (b.action === "tick") {
      if (!(await keyOk(req))) return json({ error: "forbidden" }, 403);
      return json({ ...(await pollTelegram()), ...(await dispatch()) });
    }
    if (b.action === "config") return json(await config());
    if (b.action === "subscribe") return json(await subscribe(req, b));
    if (await limited(req, "act", ACTIONS_PER_HOUR)) return json({ error: "Too many requests. Please try again in an hour." }, 429);
    if (b.action === "confirm") return json(await confirm(b));
    if (b.action === "manage") {
      const s = await byManage(b.token);
      return json(s ? { subscription: view(s) } : { error: "This manage link is not valid, or the details were deleted." });
    }
    if (b.action === "update") return json(await update(b));
    if (b.action === "access") return json(await access(b));
    if (b.action === "delete") {
      const s = await byManage(b.token);
      return json(s ? await remove(s, "deleted") : { error: "This manage link is not valid, or the details were already deleted." });
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
});

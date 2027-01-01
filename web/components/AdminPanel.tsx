'use client';

import Logo from './Logo';
import { useCallback, useEffect, useState } from 'react';
import SourcesPanel, { SOURCES_CSS } from './SourcesPanel';
import VoiceTest from './VoiceTest';
import CaseVoices from './CaseVoices';
import type { Sources } from '../lib/types';
import type { Fix } from '../lib/themba';

const URL_ = 'https://zrzcjwnqibgowgodeimx.supabase.co';
// A publishable key, the same one the public site uses. It reads nothing private on its own: the
// admin_health table only answers to the owner's signed in account.
const KEY = 'sb_publishable_kSRRt0pal_bZ0KMZX9hQJA_WbPBzZrK';
const TOKEN = 'tc_admin_session';
type Session = { access: string; refresh: string | null; exp: number };

/** The admin session lives in this browser's local storage, so the tab that opened the email link and
 * the tab already showing the admin page both sign in. It refreshes itself before the hour runs out. */
function readSession(): Session | null {
  try {
    const j = JSON.parse(localStorage.getItem(TOKEN) ?? 'null');
    return j && typeof j.access === 'string' ? j : null;
  } catch {
    return null;
  }
}
function saveSession(x: Session | null) {
  try {
    if (x) localStorage.setItem(TOKEN, JSON.stringify(x));
    else localStorage.removeItem(TOKEN);
    sessionStorage.removeItem('tc_admin_token');
  } catch {}
}
async function freshSession(): Promise<Session | null> {
  const s = readSession();
  if (!s) return null;
  if (s.exp - Date.now() > 120000) return s;
  if (!s.refresh) return null;
  try {
    const r = await fetch(`${URL_}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: { apikey: KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: s.refresh }),
    });
    if (!r.ok) return null;
    const j = await r.json();
    const next = { access: j.access_token, refresh: j.refresh_token ?? null, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
    saveSession(next);
    return next;
  } catch {
    return null;
  }
}
const COOLDOWN_S = 60;

type Source = {
  kind: string;
  why: string;
  status: 'failing' | 'degraded' | 'quiet' | 'healthy';
  count: number | null;
  history: string;
  consecutive_failures: number;
  last_ok: string | null;
  last_fail: string | null;
  last_change: string | null;
  last_error: string | null;
  expect_hours: number;
};

type Waiting = {
  case: string;
  title: string;
  severity: string;
  action: string;
  needs: string;
  why_human?: string[];
  decision?: string;
  since: string;
};
type Decision = { case_id: string; decision: string; note: string | null; decided_at: string };
// A case the agents decided alone under Ike's low-risk rule (gap one), shown so Martin can undo it.
type AutoDecided = { case: string; title: string; severity: string; action: string; reasons: string[]; at: string };


function ago(iso: string | null | undefined): string {
  if (!iso) return 'never';
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} d ago`;
}

/** The private admin section: source and agent health, voices, and the human approval lane.
 * Part of the one app (a section beside the SOC desk and the city), and at /admin for sign-in links. */
export default function AdminPanel({ onBack }: { onBack?: () => void } = {}) {
  const [token, setToken] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [msg, setMsg] = useState('');
  const [state, setState] = useState<'idle' | 'loading' | 'denied' | 'empty' | 'error'>('idle');
  const [lane, setLane] = useState<Waiting[]>([]);
  const [auto, setAuto] = useState<AutoDecided[]>([]);
  const [done, setDone] = useState<Decision[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const [sources, setSources] = useState<Sources | null>(null);
  const [agents, setAgents] = useState<Agents | null>(null);
  const [desk, setDesk] = useState<Helpdesk | null>(null);

  const [sentAt, setSentAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [blockedUntil, setBlockedUntil] = useState<number | null>(null);

  // The sign in link brings the visitor back with the session, or the reason it failed, in the address
  // fragment. Any open tab of the site picks the session up.
  useEffect(() => {
    try {
      const h = new URLSearchParams(window.location.hash.replace(/^#/, ''));
      const t = h.get('access_token');
      if (t) {
        const exp = Number(h.get('expires_at')) ? Number(h.get('expires_at')) * 1000 : Date.now() + Number(h.get('expires_in') || 3600) * 1000;
        saveSession({ access: t, refresh: h.get('refresh_token'), exp });
        history.replaceState(null, '', window.location.pathname);
      } else if (h.get('error_code') || h.get('error_description')) {
        const code = h.get('error_code') ?? '';
        setMsg(code === 'otp_expired'
          ? 'That sign in link was already used or has expired. Links work once and for one hour. Ask for a new one below.'
          : `The sign in link did not work: ${(h.get('error_description') ?? code).replace(/\+/g, ' ')}. Ask for a new one below.`);
        history.replaceState(null, '', window.location.pathname);
      }
    } catch {}
    freshSession().then((x) => setToken(x?.access ?? null));
    const onStore = (e: StorageEvent) => { if (e.key === TOKEN) setToken(readSession()?.access ?? null); };
    window.addEventListener('storage', onStore);
    return () => window.removeEventListener('storage', onStore);
  }, []);

  // Keep the session fresh while the page is open, and tick the resend countdown.
  useEffect(() => {
    const id = setInterval(() => {
      setNow(Date.now());
      if (readSession()) freshSession().then((x) => { if (x && x.access !== token) setToken(x.access); });
    }, 1000 * 30);
    return () => clearInterval(id);
  }, [token]);
  useEffect(() => {
    if (!sentAt && !blockedUntil) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [sentAt, blockedUntil]);

  // Nothing on this page loads until the owner's session is verified: the agent record, the source
  // health and Themba's log are read with the session token, and the database answers only to it.
  const [verified, setVerified] = useState(false);
  // Launch day: Themba's work log, readable by anyone only while Ike has switched it on in Supabase.
  const [publicLog, setPublicLog] = useState<{ public: boolean; fixes: Fix[] } | null>(null);
  useEffect(() => {
    fetch(`${URL_}/rest/v1/site_files?select=body&name=eq.themba_log.json`, { headers: { apikey: KEY }, cache: 'no-store' })
      .then((x) => (x.ok ? x.json() : []))
      .then((rows: { body: { public: boolean; fixes: Fix[] } }[]) => setPublicLog(rows[0]?.body ?? null))
      .catch(() => {});
  }, []);
  // Replay one entry: Themba walks out on the live desk and does that fix again, from the log alone.
  const replay = (f: Fix) => {
    sessionStorage.setItem("tb-replay", JSON.stringify({ at: f.at, check: f.check, finding: f.finding, action: f.action, result: f.result, times: f.times }));
    if (onBack) onBack(); else window.location.href = "/";
  };
  useEffect(() => {
    if (!verified || !token) return;
    const h = { apikey: KEY, Authorization: `Bearer ${token}` };
    const pull = () => {
      fetch(`${URL_}/rest/v1/site_files?select=body&name=eq.agents.json`, { headers: h, cache: 'no-store' })
        .then((x) => (x.ok ? x.json() : []))
        .then((rows: { body: Agents }[]) => setAgents(rows[0]?.body ?? null))
        .catch(() => {});
      fetch(`${URL_}/rest/v1/site_files?select=body&name=eq.sources.json`, { headers: h, cache: 'no-store' })
        .then((x) => (x.ok ? x.json() : []))
        .then((rows: { body: Sources }[]) => setSources(rows[0]?.body ?? null))
        .catch(() => {});
      fetch(`${URL_}/rest/v1/site_files?select=body&name=eq.helpdesk.json`, { headers: h, cache: 'no-store' })
        .then((x) => (x.ok ? x.json() : []))
        .then((rows: { body: Helpdesk }[]) => setDesk(rows[0]?.body ?? null))
        .catch(() => {});
    };
    pull();
    const id = setInterval(pull, 60000);
    return () => clearInterval(id);
  }, [verified, token]);
  useEffect(() => {
    if (token) return;
    setVerified(false);
    setAgents(null);
    setSources(null);
    setDesk(null);
  }, [token]);

  const load = useCallback(async (t: string) => {
    setState('loading');
    try {
      const r = await fetch(`${URL_}/rest/v1/admin_health?select=body&id=eq.sources`, {
        headers: { apikey: KEY, Authorization: `Bearer ${t}` },
        cache: 'no-store',
      });
      if (r.status === 401 || r.status === 403) {
        try {
          saveSession(null);
        } catch {}
        setToken(null);
        setVerified(false);
        setState('denied');
        return;
      }
      if (!r.ok) throw new Error(String(r.status));
      setVerified(true);
      // The old Python engine record is no longer shown: the live refresh on Supabase is the one source of truth.
      setState('idle');
      // The approval lane is public in soc.json; decisions are private to this account.
      const [soc, dec] = await Promise.all([
        fetch(`${URL_}/rest/v1/site_files?select=body&name=eq.soc.json`, { headers: { apikey: KEY }, cache: 'no-store' })
          .then((x) => (x.ok ? x.json() : []))
          .catch(() => []),
        fetch(`${URL_}/rest/v1/case_decisions?select=case_id,decision,note,decided_at&order=decided_at.desc&limit=20`, {
          headers: { apikey: KEY, Authorization: `Bearer ${t}` },
          cache: 'no-store',
        })
          .then((x) => (x.ok ? x.json() : []))
          .catch(() => []),
      ]);
      const body = (soc as { body: { approvals?: Waiting[]; auto_decided?: AutoDecided[] } }[])[0]?.body;
      const approvals = (body?.approvals ?? []) as Waiting[];
      setLane(approvals.filter((a) => a.needs === 'human' && (a.decision ?? 'waiting') === 'waiting'));
      setAuto(body?.auto_decided ?? []);
      setDone(dec as Decision[]);
    } catch {
      setState('error');
    }
  }, []);

  useEffect(() => {
    if (!token) return;
    load(token);
    const id = setInterval(() => load(token), 60000);
    return () => clearInterval(id);
  }, [token, load]);

  async function decide(caseId: string, decision: 'approve' | 'send_back' | 'close') {
    if (!token) return;
    setSaving(caseId);
    setSaid('');
    try {
      const r = await fetch(`${URL_}/rest/v1/case_decisions`, {
        method: 'POST',
        headers: { apikey: KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify({ case_id: caseId, decision, note: (notes[caseId] || '').slice(0, 280) || null }),
      });
      if (!r.ok) throw new Error(String(r.status));
      setSaid(`Recorded for ${caseId}. The next refresh applies it to the case.`);
      load(token);
    } catch {
      setSaid(`Could not record the decision for ${caseId}. Sign in again and retry.`);
    } finally {
      setSaving(null);
    }
  }

  async function signIn(e?: React.FormEvent) {
    e?.preventDefault();
    setMsg('');
    let r: Response;
    try {
      r = await fetch(`${URL_}/auth/v1/otp?redirect_to=${encodeURIComponent(window.location.origin + '/admin')}`, {
        method: 'POST',
        headers: { apikey: KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, create_user: false }),
      });
    } catch {
      setMsg('Could not reach the sign in service. Check the connection and try again.');
      return;
    }
    if (r.status === 429) {
      // Supabase's built in email service only sends a few sign in emails an hour for the whole project.
      const wait = Number(r.headers.get('retry-after')) || 3600;
      setBlockedUntil(Date.now() + wait * 1000);
      setMsg(`No email was sent: the sign in email limit for this hour is reached. The newest link already in your inbox still works if it is under an hour old and unused. A new one can go out after ${new Date(Date.now() + wait * 1000).toLocaleTimeString('en-ZA', { timeZone: 'Africa/Johannesburg', hour: '2-digit', minute: '2-digit' })} SAST.`);
      return;
    }
    if (!r.ok && r.status >= 500) {
      setMsg(`The sign in service answered ${r.status}, so no email was sent. Try again in a minute.`);
      return;
    }
    // The same answer whether or not the address is allowed, so the page never says who can sign in.
    setSent(true);
    setSentAt(Date.now());
  }

  const wait = Math.max(0, Math.ceil(((blockedUntil ?? 0) > now ? (blockedUntil as number) - now : sentAt ? sentAt + COOLDOWN_S * 1000 - now : 0) / 1000));

  return (
    <main className="adm">
      <style>{CSS + SOURCES_CSS}</style>
      <header className="adm-head">
        <div className="adm-brand">
          <Logo size={42} />
          <div>
            <h1>Pipeline control room</h1>
            <small>Threat City Africa, source and engine health.{!verified && publicLog?.public ? " Open to view today; changes stay private." : " Private to you."}</small>
          </div>
        </div>
        <nav>
          {onBack ? (
            <button className="adm-ghost" onClick={onBack}>
              Back to the SOC desk
            </button>
          ) : (
            <a href="/">Back to the SOC</a>
          )}
          {token && (
            <button
              className="adm-ghost"
              onClick={() => {
                // Ike, 29 Dec: watch Themba on the live desk on demand. He replays the latest real fix
                // from the health log; nothing is invented and nothing changes.
                sessionStorage.setItem("tb-replay", "1");
                if (onBack) onBack(); else window.location.href = "/";
              }}
            >
              Replay Themba&apos;s latest real fix
            </button>
          )}
          {token && (
            <button
              className="adm-ghost"
              onClick={() => {
                saveSession(null);
                setToken(null);
                setSent(false);
              }}
            >
              Sign out
            </button>
          )}
        </nav>
      </header>
      <div className="adm-band" aria-hidden />
      {!verified && publicLog?.public && (
        <section className="adm-card" aria-label="Themba's work log, view only">
          <h2>Themba&apos;s work log, view only</h2>
          <p className="adm-sub">Open for launch day: every problem Themba, the technical help desk agent, fixed or handed on in the last 30 days, from his own check log. Press Replay to watch him do it on the live desk. Approvals and changes stay with the signed in owner.</p>
          <WorkLog fixes={publicLog.fixes} onReplay={replay} />
        </section>
      )}
      {!token && (
        <section className="adm-card">
          {state === 'denied' && <p className="adm-bad">That session was not accepted or has expired. Sign in again.</p>}
          {sent && sentAt ? (
            <div className="adm-sent">
              <p>
                If {email} may sign in, a link went to it at {new Date(sentAt).toLocaleTimeString('en-ZA', { timeZone: 'Africa/Johannesburg', hour: '2-digit', minute: '2-digit' })} SAST. Open it in this browser. This page signs in by itself as soon as you do, even in this tab.
              </p>
              <p className="adm-sub">Nothing after a few minutes? Check spam for an email from Supabase Auth, then resend.</p>
              <div className="adm-btns">
                <button type="button" disabled={wait > 0} onClick={() => signIn()}>
                  {wait > 0 ? `Resend link in ${wait >= 120 ? `${Math.ceil(wait / 60)} min` : `${wait} s`}` : 'Resend link'}
                </button>
                <button type="button" className="adm-ghost" onClick={() => { setSent(false); setSentAt(null); setMsg(''); }}>Use another email</button>
              </div>
            </div>
          ) : (
            <form onSubmit={signIn}>
              <p className="adm-sub">This page is for the analyst only. Sign in to see the agents, the sources and the sign off lane.</p>
              <label htmlFor="e">Email</label>
              <input id="e" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
              <button type="submit" disabled={wait > 0}>{wait > 0 ? `Email me a sign in link (in ${wait >= 120 ? `${Math.ceil(wait / 60)} min` : `${wait} s`})` : 'Email me a sign in link'}</button>
            </form>
          )}
          {msg && <p className="adm-bad">{msg}</p>}
        </section>
      )}
      {token && state === 'error' && <p className="adm-card adm-bad">Could not read the sign off lane. It retries every minute.</p>}
      {verified && agents && (
        <section className="adm-card adm-agents" aria-label="Agent status">
          <h2>Agents</h2>
          <p className={agents.ok ? 'adm-ok' : 'adm-bad'}>{agents.summary} Checked by the supervisor at {new Date(agents.at).toLocaleTimeString('en-ZA', { timeZone: 'Africa/Johannesburg', hour: '2-digit', minute: '2-digit' })} SAST.</p>
          <ul className="adm-strip">
            {agents.agents.map((a) => (
              <li key={a.agent + a.refresh} className={`adm-agent adm-${a.status.replace(/ /g, '-')}`} title={a.note}>
                <b>{a.agent}</b>
                <span>{({ 'desk-refresh': 'news', 'attack-refresh': 'attack', 'voice-render': 'voice check', helpdesk: 'help desk' } as Record<string, string>)[a.refresh] ?? a.refresh}</span>
                <small>{a.status}{a.minutes_ago !== null ? `, ${a.minutes_ago} min ago` : ''}{a.items !== null ? `, ${a.items.toLocaleString('en-ZA')} items` : ''}</small>
              </li>
            ))}
          </ul>
          <p className="adm-sub">Voices: every agent has its own open source voice (Kokoro 82M), made in the visitor's browser. ElevenLabs is no longer used. Hear and test each voice below.</p>
        </section>
      )}
      {verified && agents?.freshness && (
        <section className="adm-card" aria-label="Freshness guard">
          <h2>Freshness guard</h2>
          <p className={agents.freshness.ok ? 'adm-ok' : 'adm-bad'}>{agents.freshness.summary} Checked by the supervisor at {sast(agents.freshness.checked_at)} SAST; anything over {agents.freshness.limit_minutes} minutes is flagged.</p>
          <details>
            <summary>Every data file and agent</summary>
            <table className="adm-table adm-work">
              <thead><tr><th>Data file</th><th>Age</th><th>Written by</th></tr></thead>
              <tbody>
                {agents.freshness.files.map((f) => (
                  <tr key={f.name}><td>{f.name}</td><td className={f.ok ? '' : 'adm-bad'}>{f.retired ? 'retired' : `${f.minutes} min`}</td><td>{f.writer}</td></tr>
                ))}
              </tbody>
            </table>
            <table className="adm-table adm-work">
              <thead><tr><th>Agent</th><th>Job</th><th>Last ran</th></tr></thead>
              <tbody>
                {agents.freshness.agents.map((a) => (
                  <tr key={a.agent + a.refresh}><td>{a.agent}</td><td>{a.refresh}</td><td className={a.ok ? '' : 'adm-bad'}>{a.minutes > 100000 ? 'never' : `${a.minutes} min ago`}</td></tr>
                ))}
              </tbody>
            </table>
            {agents.freshness.renamed.length > 0 && <p className="adm-sub">Runs under old names count under the new ones: {agents.freshness.renamed.join(', ')}.</p>}
          </details>
        </section>
      )}
      {verified && <div className="adm-card"><CaseVoices /></div>}
      {verified && <div className="adm-card"><VoiceTest /></div>}
      {verified && desk && (
        <section className="adm-card" aria-label="Help desk">
          <h2>Themba, technical help desk</h2>
          <p className={desk.escalated ? 'adm-bad' : 'adm-ok'}>Last run {sast(desk.last_run)} SAST: {desk.summary}</p>
          <p className="adm-sub">{desk.rules} Runs {desk.schedule}.</p>
          {desk.handoff && (
            <p className="adm-sub">Handed to {desk.handoff.to} at {sast(desk.handoff.at)} SAST: {desk.handoff.items.join('; ')}. {desk.handoff.status}</p>
          )}
          <h3>Voice issue log</h3>
          <p className="adm-sub">Every voice fault, newest first. Themba reports an open entry until it is fixed, and an entry counts as verified only after Mandla&apos;s listening check passes on the live site.</p>
          <div className="adm-scroll">
          <table className="adm-table adm-work adm-voice-log">
            <thead><tr><th>Date</th><th>What broke</th><th>Lines</th><th>Cause</th><th>Fix</th><th>Verified live</th></tr></thead>
            <tbody>
              {(desk.voice_issues ?? []).map((v) => (
                <tr key={v.id}>
                  <td>{sast(v.opened_at)}</td>
                  <td>{v.what_broke}</td>
                  <td>{v.lines_affected}</td>
                  <td>{v.cause}</td>
                  <td>{v.fix ?? 'Not fixed yet'}</td>
                  <td className={v.status === 'verified' ? 'adm-ok' : v.status === 'open' ? 'adm-bad' : ''}>{v.status === 'verified' ? `${v.verified_by ?? 'Mandla'}, ${sast(v.verified_live_at ?? '')}` : v.status === 'open' ? 'open' : 'fixed, live check to come'}</td>
                </tr>
              ))}
              {!(desk.voice_issues ?? []).length && <tr><td colSpan={6}>No voice issues logged.</td></tr>}
            </tbody>
          </table>
          </div>
          <h3>This run, check by check</h3>
          <table className="adm-table adm-work">
            <thead><tr><th>Check</th><th>What it covers</th><th>What it found</th><th>What changed</th><th>Result</th></tr></thead>
            <tbody>
              {(desk.checks ?? []).map((r, i) => (
                <tr key={r.check_name + i}>
                  <td>{r.check_name}</td>
                  <td>{COVERS[r.check_name] ?? ''}</td>
                  <td>{r.finding}</td>
                  <td>{r.action === 'None' ? 'Nothing needed' : `${r.action}${r.before_state ? `. Before: ${r.before_state}` : ''}${r.after_state ? `. After: ${r.after_state}` : ''}`}</td>
                  <td className={r.escalated ? 'adm-bad' : 'adm-ok'}>{r.escalated ? 'needs you' : r.result}</td>
                </tr>
              ))}
              {!(desk.checks ?? []).length && <tr><td colSpan={5}>No check list in the last run.</td></tr>}
            </tbody>
          </table>
          <h3>Work log: every problem in the last 30 days, ready to replay</h3>
          <WorkLog fixes={desk.fixes ?? []} onReplay={replay} />
          <h3>Log: every fix and every escalation</h3>
          <table className="adm-table adm-work">
            <thead><tr><th>When</th><th>Check</th><th>Found</th><th>Did</th><th>Before</th><th>After</th><th>Result</th></tr></thead>
            <tbody>
              {desk.recent.filter((r) => r.result !== 'ok').slice(0, 30).map((r, i) => (
                <tr key={r.at + i}><td>{sast(r.at)}</td><td>{r.check_name}</td><td>{r.finding}</td><td>{r.action}</td><td>{r.before_state ?? ''}</td><td>{r.after_state ?? ''}</td><td className={r.escalated ? 'adm-bad' : 'adm-ok'}>{r.escalated ? 'needs you' : r.result}</td></tr>
              ))}
              {!desk.recent.some((r) => r.result !== 'ok') && <tr><td colSpan={7}>No fixes or escalations yet. Every check passed.</td></tr>}
            </tbody>
          </table>
          {desk.screens?.shots?.length ? (
            <details className="adm-screens"><summary>Screenshots of the public pages</summary>
              <p className="adm-sub">What a visitor sees, rendered by Microlink at {sast(desk.screens.taken_at)} SAST (every two hours):</p>
              <div className="adm-screens-row">
                {desk.screens.shots.map((sh) => (
                  <figure key={sh.path}>
                    {sh.bytes > 0 ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={`${URL_}/storage/v1/object/public/siza-screens/${sh.path}?t=${encodeURIComponent(desk.screens!.taken_at)}`} alt={`${sh.view}, as Themba saw it`} loading="lazy" />
                    ) : null}
                    <figcaption className={sh.ok ? 'adm-ok' : 'adm-bad'}>{sh.view}: {sh.note}</figcaption>
                  </figure>
                ))}
              </div>
            </details>
          ) : null}
        </section>
      )}
      {verified && agents && (
        <section className="adm-card adm-lf" aria-label="Agent quality, speed and cost">
          <h2>Agent quality, speed and cost</h2>
          {agents.metrics ? (() => {
            const m = agents.metrics;
            const flaky = m.agents.filter((a) => a.clean_rate < 1).sort((x, y) => x.clean_rate - y.clean_rate);
            const clean = m.agents.length - flaky.length;
            return (
              <>
                <p className="adm-lead">
                  In the last 24 hours, {clean} of {m.agents.length} agents finished every run with no errors.{' '}
                  {flaky.length
                    ? flaky.map((a) => `${a.agent} had errors in ${a.runs - Math.round(a.clean_rate * a.runs)} of ${a.runs} runs`).join('; ') + '.'
                    : 'None had an error.'}{' '}
                  Worked out by the supervisor from every run it logged, at {sast(m.at ?? agents.at)} SAST.
                </p>
                <div className="adm-lf-kpis">
                  <div><b>{pct(m.quality.buza_pass_rate)}</b><span>of Mandla&apos;s checks passed in the latest refresh</span></div>
                  <div><b>{pct(m.quality.consistency)}</b><span>of lines matched when Sarah read the site back</span></div>
                </div>
                <div className="adm-lf-charts">
                  <Chart title="Accuracy: share of runs with no errors" rows={[...m.agents].sort((x, y) => x.clean_rate - y.clean_rate).map((a) => ({ label: a.agent, value: a.clean_rate, text: pct(a.clean_rate) }))} max={1} />
                  {m.jobs && m.jobs.length > 0 && (
                    <Chart title="Speed: seconds per run of each job" rows={m.jobs.map((j) => ({ label: JOB[j.refresh] ?? j.refresh, value: j.avg_seconds, text: `${j.avg_seconds.toFixed(1)} s` }))} wide />
                  )}
                </div>
                <table className="adm-table adm-work">
                  <thead><tr><th>Agent</th><th>Runs</th><th>Items per run</th><th>Runs with errors</th></tr></thead>
                  <tbody>
                    {m.agents.map((a) => (
                      <tr key={a.agent}><td>{a.agent}</td><td>{a.runs}</td><td>{Math.round(a.items_per_run).toLocaleString('en-ZA')}</td><td className={a.clean_rate < 1 ? 'adm-bad' : ''}>{a.runs - Math.round(a.clean_rate * a.runs)}</td></tr>
                    ))}
                  </tbody>
                </table>
                <p className="adm-sub">Nothing on the desk is paid per case: the agents run on code and public feeds, and the voices on an open source model in the visitor&apos;s browser.</p>
              </>
            );
          })() : (
            <p className="adm-sub">The supervisor has not written its first numbers yet. It runs every 15 minutes.</p>
          )}
          <p className="adm-sub">
            {agents.langfuse?.configured ? (
              agents.langfuse.landed?.ok && agents.langfuse.landed.names?.length ? (
                <>Langfuse is receiving every run{agents.langfuse.project?.name ? `, in the project "${agents.langfuse.project.name}"` : ''}. At {sast(agents.at)} SAST the supervisor read back the newest traces: {agents.langfuse.landed.names.slice(0, 3).map((n) => `${n.name} at ${sast(n.at)}`).join(', ')}.{' '}
                  <a href={agents.langfuse.project?.id ? `${agents.langfuse.host}/project/${agents.langfuse.project.id}/traces` : agents.langfuse.host} target="_blank" rel="noopener noreferrer">Open the traces in Langfuse</a></>
              ) : (
                `Langfuse keys are set, but the supervisor could not read traces back at ${sast(agents.at)} SAST${agents.langfuse.landed?.reason ? `: ${agents.langfuse.landed.reason}` : ''}.`
              )
            ) : (
              'Langfuse has no keys on Supabase, so runs are not traced there.'
            )}
          </p>
        </section>
      )}
      {verified && sources && (
        <section className="adm-card adm-sources">
          <SourcesPanel sources={sources} stale={false} />
        </section>
      )}
      {verified && (
        <section className="adm-lane" aria-labelledby="adm-lane-h">
          <h2 id="adm-lane-h">Cases waiting for your sign off: {lane.length}</h2>
          <p className="adm-sub">
            The SOC Manager agent pre-approved these. Your decision is recorded here and the next refresh moves the case, with your note as the reason.
          </p>
          {said && <p role="status">{said}</p>}
          {lane.length === 0 && <p className="adm-ok">Nothing is waiting for you. A case lands here only when the SOC Manager agent needs a human decision.</p>}
          {lane.map((a) => (
            <div className="adm-card adm-item" key={a.case}>
              <b>
                {a.case}, {a.severity}
              </b>
              <span>{a.title}</span>
              <small>Proposed: {a.action}</small>
              {a.why_human && a.why_human.length > 0 && <small>Needs you because {a.why_human.join(' and ')}.</small>}
              <label htmlFor={`n-${a.case}`}>Your reason (shown on the case)</label>
              <input
                id={`n-${a.case}`}
                maxLength={280}
                value={notes[a.case] ?? ''}
                onChange={(e) => setNotes({ ...notes, [a.case]: e.target.value })}
              />
              <div className="adm-btns">
                <button disabled={saving === a.case} onClick={() => decide(a.case, 'approve')}>
                  Approve
                </button>
                <button className="adm-ghost" disabled={saving === a.case} onClick={() => decide(a.case, 'send_back')}>
                  Send back
                </button>
                <button className="adm-ghost" disabled={saving === a.case} onClick={() => decide(a.case, 'close')}>
                  Close the case
                </button>
              </div>
            </div>
          ))}
          <h2 id="adm-auto-h">Decided by the agents under your low-risk rule: {auto.length}</h2>
          <p className="adm-sub">
            Medium or low cases whose advice is only to block a public blocklist or patch a product, after Mandla&apos;s checks all passed. Undo sends a case back to your queue, and the rule leaves it alone after that.
          </p>
          {auto.length === 0 && <p className="adm-ok">The agents have not decided any case on their own yet.</p>}
          {auto.map((a) => (
            <div className="adm-card adm-item" key={`auto-${a.case}`}>
              <b>
                {a.case}, {a.severity}
              </b>
              <span>{a.title}</span>
              <small>Approved: {a.action}</small>
              <small>Why the agents could decide alone: {a.reasons.join('; ')}. ({ago(a.at)})</small>
              <label htmlFor={`n-${a.case}`}>Your reason for undoing (shown on the case)</label>
              <input id={`n-${a.case}`} maxLength={280} value={notes[a.case] ?? ''} onChange={(e) => setNotes({ ...notes, [a.case]: e.target.value })} />
              <div className="adm-btns">
                <button className="adm-ghost" disabled={saving === a.case} onClick={() => decide(a.case, 'send_back')}>
                  Undo and send to my queue
                </button>
              </div>
            </div>
          ))}
          {done.length > 0 && (
            <details>
              <summary>Your recent decisions</summary>
              <ul>
                {done.map((d) => (
                  <li key={d.case_id + d.decided_at}>
                    {d.case_id}: {d.decision.replace('_', ' ')}
                    {d.note ? `, ${d.note}` : ''} ({ago(d.decided_at)})
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}
    </main>
  );
}

const JOB: Record<string, string> = { 'attack-refresh': 'Attack feeds', 'desk-refresh': 'News and desk', 'voice-render': 'Voice check' };
/** Themba's work log: one card per problem, newest first, each with a Replay button. Cards, not a
 * table, so it reads on a phone. */
function WorkLog({ fixes, onReplay }: { fixes: Fix[]; onReplay: (f: Fix) => void }) {
  if (!fixes.length) return <p className="adm-sub">Nothing to show yet: no fixes or hand offs in the last 30 days.</p>;
  const when = (iso: string) => new Date(iso).toLocaleString('en-ZA', { timeZone: 'Africa/Johannesburg', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return (
    <ul className="tb-log">
      {fixes.map((f, i) => (
        <li key={f.check + f.at + i}>
          <div className="tb-log-top">
            <span className={f.result === 'fixed' ? 'adm-ok' : 'adm-bad'}>{f.result === 'fixed' ? 'Fixed' : 'Handed on'}</span>
            <span>{f.check} check</span>
            <span>{when(f.at)} SAST{f.times > 1 ? `, seen ${f.times} times` : ''}</span>
          </div>
          <p><b>Found:</b> {f.finding}</p>
          <p><b>Did:</b> {f.action === 'None' ? 'Looked, nothing to change' : f.action}</p>
          <button type="button" className="adm-ghost" onClick={() => onReplay(f)}>Replay</button>
        </li>
      ))}
    </ul>
  );
}

function sast(iso: string) {
  return new Date(iso).toLocaleTimeString('en-ZA', { timeZone: 'Africa/Johannesburg', hour: '2-digit', minute: '2-digit' });
}

function pct(v: number | null | undefined) {
  return v == null ? 'n/a' : `${Math.round(v * 100)} percent`;
}

/** A plain horizontal bar chart: one row per agent. */
function Chart({ title, rows, max, wide }: { title: string; rows: { label: string; value: number; text: string }[]; max?: number; wide?: boolean }) {
  const top = max ?? Math.max(1e-9, ...rows.map((r) => r.value));
  return (
    <figure className={`adm-chart${wide ? ' adm-chart-wide' : ''}`}>
      <figcaption>{title}</figcaption>
      <ul>
        {rows.map((r) => (
          <li key={r.label}>
            <span>{r.label}</span>
            <span className="adm-bar" aria-hidden><i style={{ width: `${Math.max(2, Math.min(100, (100 * r.value) / top))}%` }} /></span>
            <b>{r.text}</b>
          </li>
        ))}
      </ul>
    </figure>
  );
}

type Agents = {
  at: string; ok: boolean; summary: string; 
  langfuse?: { configured: boolean; host: string; project?: { id: string; name: string } | null; landed?: { ok: boolean; count?: number; names?: { name: string; at: string }[]; reason?: string } };
  metrics?: {
    window: string;
    at?: string;
    jobs?: { refresh: string; runs: number; avg_seconds: number }[];
    agents: { agent: string; runs: number; clean_rate: number; avg_seconds: number; items_per_run: number; cost_chars_per_case: number }[];
    quality: { buza_pass_rate: number | null; consistency: number | null };
    cost: { paid_chars_today?: number; urgent_cases: number };
  };
  agents: { agent: string; refresh: string; status: string; minutes_ago: number | null; items: number | null; note: string }[];
  freshness?: {
    checked_at: string; limit_minutes: number; ok: boolean; summary: string; renamed: string[];
    files: { name: string; minutes: number; writer: string; retired: boolean; ok: boolean }[];
    agents: { agent: string; refresh: string; minutes: number; ok: boolean }[];
  };
};

type Helpdesk = {
  last_run: string; summary: string; rules: string; schedule: string; fixed: number; escalated: number;
  recent: { at: string; check_name: string; finding: string; action: string; before_state: string | null; after_state: string | null; result: string; escalated: boolean }[];
  fixes?: Fix[];
  screens?: { taken_at: string; shots: { view: string; path: string; bytes: number; ok: boolean; note: string }[] } | null;
  checks?: { check_name: string; finding: string; action: string; before_state?: string | null; after_state?: string | null; result: string; escalated?: boolean }[];
  handoff?: { to: string; at: string; items: string[]; status: string } | null;
  voice_issues?: VoiceIssue[];
};
type VoiceIssue = { id: number; issue_key: string; opened_at: string; last_seen: string; what_broke: string; lines_affected: number; cause: string; fix: string | null; status: 'open' | 'fixed' | 'verified'; fixed_at: string | null; verified_live_at: string | null; verified_by: string | null };

/** What each of Themba's checks covers, in plain English. */
const COVERS: Record<string, string> = {
  schedule: 'Every job ran on its timetable, and any late job was started again',
  pull: 'The attack feeds and the news were pulled in the last 30 minutes',
  'voice-run': 'The voice run happened on time: every 15 minutes, and the moment a case or the standup is written',
  'voice-issues': 'Every open entry in the voice issue log',
  recorder: 'The clip recorder answered its health check (alert after 30 minutes without an answer)',
  access: 'Admin files and tables refuse a visitor who is not signed in',
  data: 'Every data file the site reads is fresh (an hour, or a day for the standup)',
  duplicates: 'One case per story: no story open twice',
  feeds: 'Every outside source answers; a failing one is retried',
  agents: 'Every agent ran and produced work',
  errors: 'The functions logged no errors',
  pages: 'Every public page answers',
  frontend: 'Pages load without errors in the browser',
  github: 'The code and its checks on GitHub are healthy',
  screenshot: 'What a visitor sees, rendered as a picture',
  shape: 'Every data file has the fields the site needs',
  numbers: 'Totals add up and counts match the case list',
  text: 'No raw HTML codes or broken text in what visitors read',
  headlines: 'The city view leads with security headlines',
  cityview: 'Each city opens on news and flaws, not blocklist noise',
  facts: 'Agent lines only state facts their record holds',
  tagging: 'South African stories are tagged as South African',
  voices: 'Every agent has its own voice and every case line can be voiced',
  narration: 'Case scripts read differently from each other',
  predict: 'What is likely to break next, before it does',
  retired: 'Old files nobody writes any more are ignored',
  sms: 'The on-call phone alert works when a pull stays stale',
  phone: 'Every open case fits a phone screen',
};

const CSS = `
.adm-lf-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 8px; margin: 10px 0; }
.adm-lf-kpis div { padding: 10px 12px; border: 1px solid rgba(255,255,255,.14); border-radius: 8px; display: grid; gap: 2px; }
.adm-lf-kpis b { font-size: 22px; }
.adm-lf-kpis span { font-size: 12.5px; opacity: .8; }
.adm-lf-charts { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 12px; }
.adm-chart { margin: 0; padding: 10px 12px; border: 1px solid rgba(255,255,255,.14); border-radius: 8px; }
.adm-chart figcaption { font-weight: 600; margin-bottom: 6px; }
.adm-chart ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
.adm-chart li { display: grid; grid-template-columns: 70px 1fr 74px; align-items: center; gap: 8px; font-size: 12.5px; }
.adm-chart li b { text-align: right; font-weight: 600; }
.adm-chart-wide li { grid-template-columns: 110px 1fr 60px; }
.adm-lead { font-size: 15px; line-height: 1.5; margin: 6px 0 4px; }
.adm-work { margin-top: 12px; }
.adm-bar { height: 8px; border-radius: 4px; background: rgba(255,255,255,.08); overflow: hidden; }
.adm-bar i { display: block; height: 100%; border-radius: 4px; background: linear-gradient(90deg, #2fb3d4, #7fe7f5); }
.adm-strip { list-style: none; margin: 8px 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 6px; }
.adm-agent { padding: 8px 10px; border-radius: 8px; border: 1px solid rgba(255,255,255,.14); border-left: 3px solid #3fb27f; display: grid; gap: 2px; font-size: 13px; }
.adm-agent span { font-size: 11.5px; opacity: .75; }
.adm-agent small { font-size: 12px; opacity: .85; }
.adm-agent.adm-late, .adm-agent.adm-never-ran { border-left-color: #e5533a; }
.adm-agent.adm-errors, .adm-agent.adm-produced-nothing { border-left-color: #f2994a; }
.adm-ok { color: #8fd6b0; }
.adm-sent { display: grid; gap: 8px; }
.adm-btns button:disabled, .adm form button:disabled { opacity: .55; cursor: not-allowed; }
.adm-sub { font-size: 13px; opacity: .8; }

.adm { position: fixed; inset: 0; overflow-y: auto; color: var(--text); padding: 20px 20px 72px; background: radial-gradient(1000px 500px at 10% -10%, rgba(196,69,43,.16), transparent 60%), radial-gradient(800px 400px at 100% 0%, rgba(244,185,66,.12), transparent 60%), var(--bg); font-family: var(--sans); }
.adm > * { max-width: 1180px; margin-left: auto; margin-right: auto; }
.adm-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.adm-brand { display: flex; align-items: center; gap: 12px; }
.adm h1 { font-family: var(--cond); font-size: 26px; margin: 0; letter-spacing: .01em; }
.adm-head small { color: var(--muted); font-size: 12px; }
.adm-head nav { display: flex; align-items: center; gap: 10px; }
.adm-head nav a { color: var(--amber); text-decoration: none; font-size: 13px; border: 1px solid var(--edge-strong); border-radius: 999px; padding: 6px 12px; }
.adm-band { height: 12px; margin-bottom: 18px; border-radius: 3px; background: var(--band) repeat-x; background-size: 64px 12px; }
.adm-card { background: var(--glass-strong); border: 1px solid var(--edge); border-top: 3px solid var(--amber); border-radius: 12px; padding: 12px 14px; display: grid; gap: 4px; align-content: start; box-shadow: var(--sheen); }
.adm-top .adm-card:nth-child(3n) { border-top-color: #c4452b; }
.adm-top .adm-card:nth-child(3n+1) { border-top-color: var(--green); }
.adm-card b { font-size: 12px; color: var(--muted); font-weight: 500; text-transform: uppercase; letter-spacing: .06em; }
.adm-card small, .adm-table small { display: block; color: var(--muted); font-size: 12px; }
.adm-top { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 20px; }
.adm form { display: grid; gap: 10px; max-width: 380px; }
.adm label { font-size: 12px; color: var(--muted); }
.adm input { padding: 11px 12px; border-radius: 8px; border: 1px solid var(--edge-strong); background: rgba(0,0,0,.25); color: var(--text); font: inherit; }
.adm button { padding: 10px 16px; border-radius: 8px; border: 1px solid transparent; background: linear-gradient(180deg, #f7c85e, #e0a22c); color: #1b1006; font: inherit; font-weight: 700; cursor: pointer; }
.adm button.adm-ghost { background: none; color: var(--text-2); border-color: var(--edge-strong); font-weight: 500; padding: 6px 12px; }
.adm-bad { color: var(--critical, #f06257); }
.adm-n { font-size: 30px; font-weight: 700; font-family: var(--cond); }
.adm-failing { color: var(--critical, #f06257); }
.adm-degraded { color: var(--high, #f2994a); }
.adm-quiet { color: #f4d35e; }
.adm-healthy { color: var(--green); }
.adm-table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 13px; background: var(--glass-strong); border: 1px solid var(--edge); border-radius: 12px; overflow: hidden; }
.adm-table th { text-align: left; color: var(--muted); font-weight: 500; padding: 10px 12px; border-bottom: 1px solid var(--edge-strong); background: rgba(0,0,0,.2); font-size: 12px; text-transform: uppercase; letter-spacing: .05em; }
.adm-table td { padding: 10px 12px; border-bottom: 1px solid var(--edge); vertical-align: top; }
.adm-table tr:last-child td { border-bottom: 0; }
.adm-dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 7px; background: currentColor; box-shadow: 0 0 8px currentColor; }
.adm-hist { display: inline-flex; gap: 1px; align-items: flex-end; height: 16px; }
.adm-hist i { width: 3px; height: 14px; background: var(--edge); }
.adm-hist i.ok { background: var(--green); }
.adm-hist i.miss { background: var(--critical, #f06257); }
.adm-lane { display: grid; gap: 10px; margin-bottom: 20px; }
.adm-lane h2 { font-family: var(--cond); font-size: 20px; margin: 0; }
.adm-sub { color: var(--muted); font-size: 13px; margin: 0; }
.adm-item label { font-size: 12px; color: var(--muted); margin-top: 6px; }
.adm-btns { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 6px; }
.adm-btns button { min-height: 44px; }
.adm-lane summary { cursor: pointer; min-height: 44px; display: flex; align-items: center; }
@media (max-width: 800px) { .adm-table { display: block; overflow-x: auto; } }
/* Phones: the admin page never scrolls sideways (Ike, 21 Dec). Wide tables scroll inside their own
   box; long ids, links and log lines wrap; charts and cards shrink to the screen. */
.adm { overflow-x: hidden; }
.adm > *, .adm-lf-charts > *, .adm-lf-kpis > * { min-width: 0; }
.adm img, .adm svg, .adm canvas, .adm pre, .adm table, .adm iframe { max-width: 100%; }
.adm pre, .adm code { white-space: pre-wrap; overflow-wrap: anywhere; }
.adm td, .adm th, .adm p, .adm li, .adm small, .adm span, .adm b { overflow-wrap: anywhere; }
@media (max-width: 640px) {
  .adm { padding: 14px 12px 72px; }
  .adm-lf-charts { grid-template-columns: minmax(0, 1fr); }
  .adm-strip { grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); }
  .adm-chart li, .adm-chart-wide li { grid-template-columns: 64px minmax(0, 1fr) 56px; }
}
`;

'use client';

import { useCallback, useEffect, useState } from 'react';
import SourcesPanel, { SOURCES_CSS } from './SourcesPanel';
import type { Sources } from '../lib/types';

const URL_ = 'https://zrzcjwnqibgowgodeimx.supabase.co';
// A publishable key, the same one the public site uses. It reads nothing private on its own: the
// admin_health table only answers to the owner's signed in account.
const KEY = 'sb_publishable_kSRRt0pal_bZ0KMZX9hQJA_WbPBzZrK';
const TOKEN = 'tc_admin_token';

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
type Health = {
  generated_at: string;
  sources: Record<string, Source>;
  summary: Record<string, number>;
  engine: {
    runs_24h?: number | null;
    failed_24h?: number | null;
    minutes_since_success?: number | null;
    last_run_seconds?: number | null;
  };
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

const ORDER = ['failing', 'degraded', 'quiet', 'healthy'] as const;
const LABEL: Record<string, string> = {
  failing: 'Failing',
  degraded: 'Missed last pull',
  quiet: 'Answering, nothing new',
  healthy: 'Healthy',
};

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
  const [data, setData] = useState<Health | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'denied' | 'empty' | 'error'>('idle');
  const [lane, setLane] = useState<Waiting[]>([]);
  const [done, setDone] = useState<Decision[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const [sources, setSources] = useState<Sources | null>(null);
  const [agents, setAgents] = useState<Agents | null>(null);
  const [voice, setVoice] = useState<Voice | null>(null);

  // The sign in link brings the visitor back here with the session in the address fragment.
  useEffect(() => {
    try {
      const h = new URLSearchParams(window.location.hash.replace(/^#/, ''));
      const t = h.get('access_token');
      if (t) {
        sessionStorage.setItem(TOKEN, t);
        history.replaceState(null, '', window.location.pathname);
      }
      setToken(sessionStorage.getItem(TOKEN));
    } catch {
      setToken(null);
    }
  }, []);

  const load = useCallback(async (t: string) => {
    setState('loading');
    // The agent supervisor's record (agents.json): every agent's last run, items and status.
    fetch(`${URL_}/rest/v1/site_files?select=body&name=eq.agents.json`, { headers: { apikey: KEY }, cache: 'no-store' })
      .then((x) => (x.ok ? x.json() : []))
      .then((rows: { body: Agents }[]) => setAgents(rows[0]?.body ?? null))
      .catch(() => {});
    // Izwi's voice step (voice.json): ElevenLabs usage per run, today and this month.
    fetch(`${URL_}/rest/v1/site_files?select=body&name=eq.voice.json`, { headers: { apikey: KEY }, cache: 'no-store' })
      .then((x) => (x.ok ? x.json() : []))
      .then((rows: { body: Voice }[]) => setVoice(rows[0]?.body ?? null))
      .catch(() => {});
    // Every source and Lindela's health cases, from the live refresh (sources.json).
    fetch(`${URL_}/rest/v1/site_files?select=body&name=eq.sources.json`, { headers: { apikey: KEY }, cache: 'no-store' })
      .then((x) => (x.ok ? x.json() : []))
      .then((rows: { body: Sources }[]) => setSources(rows[0]?.body ?? null))
      .catch(() => {});
    try {
      const r = await fetch(`${URL_}/rest/v1/admin_health?select=body&id=eq.sources`, {
        headers: { apikey: KEY, Authorization: `Bearer ${t}` },
        cache: 'no-store',
      });
      if (r.status === 401 || r.status === 403) {
        try {
          sessionStorage.removeItem(TOKEN);
        } catch {}
        setToken(null);
        setState('denied');
        return;
      }
      if (!r.ok) throw new Error(String(r.status));
      const rows = (await r.json()) as { body: Health }[];
      if (!rows.length) {
        setState('empty');
        return;
      }
      setData(rows[0].body);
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
      const approvals = ((soc as { body: { approvals?: Waiting[] } }[])[0]?.body?.approvals ?? []) as Waiting[];
      setLane(approvals.filter((a) => a.needs === 'human' && (a.decision ?? 'waiting') === 'waiting'));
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

  async function signIn(e: React.FormEvent) {
    e.preventDefault();
    setMsg('');
    const r = await fetch(`${URL_}/auth/v1/otp?redirect_to=${encodeURIComponent(window.location.origin + '/admin')}`, {
      method: 'POST',
      headers: { apikey: KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, create_user: false }),
    });
    // The same answer whether or not the address is allowed, so the page never says who can sign in.
    setSent(true);
    if (!r.ok && r.status >= 500) setMsg('The sign in service did not answer. Try again in a minute.');
  }

  const rows = data
    ? Object.entries(data.sources).sort(
        (a, b) => ORDER.indexOf(a[1].status) - ORDER.indexOf(b[1].status) || a[0].localeCompare(b[0]),
      )
    : [];
  const old = data ? Date.now() - Date.parse(data.generated_at) > 45 * 60000 : false;

  return (
    <main className="adm">
      <style>{CSS + SOURCES_CSS}</style>
      <header className="adm-head">
        <div className="adm-brand">
          <svg viewBox="0 0 64 64" aria-hidden width="38" height="38">
            <rect width="64" height="64" rx="14" fill="#150d09" />
            <path d="M32 6 54 14v16c0 14-9.5 23.5-22 28C19.5 53.5 10 44 10 30V14z" fill="#f4b942" />
            <path d="M20 19h24v8h-8v22h-8V27h-8z" fill="#150d09" />
          </svg>
          <div>
            <h1>Pipeline control room</h1>
            <small>Threat City Africa, source and engine health. Private to you.</small>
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
                try {
                  sessionStorage.removeItem(TOKEN);
                } catch {}
                setToken(null);
                setData(null);
                setSent(false);
              }}
            >
              Sign out
            </button>
          )}
        </nav>
      </header>
      <div className="adm-band" aria-hidden />
      {!token && (
        <section className="adm-card">
          {state === 'denied' && <p className="adm-bad">That session was not accepted or has expired. Sign in again.</p>}
          {sent ? (
            <p>If that address is allowed, a sign in link is on its way. Open it in this same browser. If it lands on a page that will not load, the Supabase Site URL still needs to be this site's address.</p>
          ) : (
            <form onSubmit={signIn}>
              <label htmlFor="e">Email</label>
              <input id="e" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
              <button type="submit">Email me a sign in link</button>
            </form>
          )}
          {msg && <p className="adm-bad">{msg}</p>}
        </section>
      )}
      {token && state === 'empty' && <p className="adm-card">Signed in. The engine record from the Python pipeline is not there yet; the live source health above comes from the Supabase refresh every 15 minutes.</p>}
      {token && state === 'error' && <p className="adm-card adm-bad">Could not read the health record. It retries every minute.</p>}
      {token && agents && (
        <section className="adm-card adm-agents" aria-label="Agent status">
          <h2>Agents</h2>
          <p className={agents.ok ? 'adm-ok' : 'adm-bad'}>{agents.summary} Checked by the supervisor at {new Date(agents.at).toLocaleTimeString('en-ZA', { timeZone: 'Africa/Johannesburg', hour: '2-digit', minute: '2-digit' })} SAST.</p>
          <ul className="adm-strip">
            {agents.agents.map((a) => (
              <li key={a.agent + a.refresh} className={`adm-agent adm-${a.status.replace(/ /g, '-')}`} title={a.note}>
                <b>{a.agent}</b>
                <span>{a.refresh === 'desk-refresh' ? 'news' : 'attack'}</span>
                <small>{a.status}{a.minutes_ago !== null ? `, ${a.minutes_ago} min ago` : ''}{a.items !== null ? `, ${a.items.toLocaleString('en-ZA')} items` : ''}</small>
              </li>
            ))}
          </ul>
          <p className="adm-sub">
            Voices:{' '}
            {voice?.key_set
              ? `ElevenLabs (${voice.model}) is the primary voice. ${voice.usage.today.chars.toLocaleString('en-ZA')} characters today and ${voice.usage.month.chars.toLocaleString('en-ZA')} this month (daily cap ${voice.daily_cap.toLocaleString('en-ZA')}); ${Object.keys(voice.clips).length} lines saved. Last run: ${voice.usage.runs[0] ? `${voice.usage.runs[0].voiced} voiced, ${voice.usage.runs[0].cached} from the cache, ${voice.usage.runs[0].chars} characters${voice.usage.runs[0].stopped ? `, ${voice.usage.runs[0].stopped}` : ''}` : 'none yet'}. Fallback: ${voice.fallback}.`
              : agents?.voice?.elevenlabs_key_set
                ? 'An ElevenLabs key is set on Supabase; the first voice run has not reported yet.'
                : "No ElevenLabs key is set on Supabase, so lines play with the last pre-rendered free clips or the browser's South African voice."}
          </p>
        </section>
      )}
      {token && agents && (
        <section className="adm-card adm-lf" aria-label="Agent quality, speed and cost">
          <h2>Agent quality, speed and cost</h2>
          <p className={agents.langfuse?.configured ? 'adm-ok' : 'adm-sub'}>
            {agents.langfuse?.configured ? (
              <>Every refresh is traced to Langfuse: one trace per run, a span per agent, scores for Buza&apos;s checks and the consistency check, and the ElevenLabs characters as a generation.{' '}
                {agents.langfuse.landed?.ok
                  ? `Langfuse holds ${agents.langfuse.landed.count?.toLocaleString('en-ZA')} traces; the newest is ${agents.langfuse.landed.names?.[0]?.name ?? 'none yet'}${agents.langfuse.landed.names?.[0]?.at ? ` at ${new Date(agents.langfuse.landed.names[0].at).toLocaleTimeString('en-ZA', { timeZone: 'Africa/Johannesburg', hour: '2-digit', minute: '2-digit' })} SAST` : ''}. `
                  : agents.langfuse.landed?.reason ? `Could not read traces back: ${agents.langfuse.landed.reason}. ` : ''}
                <a href={agents.langfuse.host} target="_blank" rel="noopener noreferrer">Open Langfuse</a></>
            ) : (
              'Langfuse is ready but has no keys yet. Add LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY and LANGFUSE_HOST as Supabase secrets and the next refresh starts sending traces. Until then these charts read the supervisor\'s own record of the same runs.'
            )}
          </p>
          {agents.metrics ? (
            <>
              <div className="adm-lf-kpis">
                <div><b>{pct(agents.metrics.quality.buza_pass_rate)}</b><span>Buza&apos;s checks passed, last refresh</span></div>
                <div><b>{pct(agents.metrics.quality.consistency)}</b><span>Consistency check, every line read back</span></div>
                <div><b>{agents.metrics.cost.urgent_cases ? Math.round(agents.metrics.cost.elevenlabs_chars_today / agents.metrics.cost.urgent_cases).toLocaleString('en-ZA') : '0'}</b><span>ElevenLabs characters per critical or high case today</span></div>
              </div>
              <div className="adm-lf-charts">
                <Chart title="Accuracy: runs with no errors" rows={agents.metrics.agents.map((a) => ({ label: a.agent, value: a.clean_rate, text: pct(a.clean_rate) }))} max={1} />
                <Chart title="Speed: seconds per run" rows={agents.metrics.agents.map((a) => ({ label: a.agent, value: a.avg_seconds, text: `${a.avg_seconds.toFixed(1)} s` }))} />
                <Chart title="Work: items per run" rows={agents.metrics.agents.map((a) => ({ label: a.agent, value: a.items_per_run, text: Math.round(a.items_per_run).toLocaleString('en-ZA') }))} />
              </div>
              <p className="adm-sub">
                {agents.metrics.window}. Speed is the length of the refresh each agent ran in. Only Izwi&apos;s voice uses a paid model (ElevenLabs); the other agents run on code and public feeds, so their model cost per case is zero.
              </p>
            </>
          ) : (
            <p className="adm-sub">The supervisor has not written its first metrics yet. They appear within 15 minutes.</p>
          )}
        </section>
      )}
      {token && sources && (
        <section className="adm-card adm-sources">
          <SourcesPanel sources={sources} stale={false} />
        </section>
      )}
      {data && (
        <>
          <section className="adm-top">
            <div className="adm-card">
              <b>Record updated</b>
              <span className={old ? 'adm-bad' : ''}>{ago(data.generated_at)}</span>
              {old && <small>The pipeline has not reported for over 45 minutes.</small>}
            </div>
            <div className="adm-card">
              <b>Engine, last 24 h</b>
              <span>
                {data.engine.runs_24h ?? '?'} runs, {data.engine.failed_24h ?? '?'} failed
              </span>
              <small>
                Last success{' '}
                {data.engine.minutes_since_success != null ? `${data.engine.minutes_since_success} min ago` : 'unknown'}
                {data.engine.last_run_seconds ? `, run took ${Math.round(data.engine.last_run_seconds / 60)} min` : ''}
              </small>
            </div>
            {ORDER.map((k) => (
              <div className="adm-card" key={k}>
                <b>{LABEL[k]}</b>
                <span className={`adm-n adm-${k}`}>{data.summary[k] ?? 0}</span>
              </div>
            ))}
          </section>
          <section className="adm-lane" aria-labelledby="adm-lane-h">
            <h2 id="adm-lane-h">Waiting for your sign off</h2>
            <p className="adm-sub">
              The SOC Manager agent pre-approved these. Your decision is recorded here and the next refresh moves the case, with your note as the reason.
            </p>
            {said && <p role="status">{said}</p>}
            {lane.length === 0 && <p>Nothing is waiting for you.</p>}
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
          <table className="adm-table">
            <thead>
              <tr>
                <th>Source</th>
                <th>Status</th>
                <th>Last answered</th>
                <th>Last new item</th>
                <th>Recent pulls</th>
                <th>Why we need it</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([name, s]) => (
                <tr key={name}>
                  <td>
                    <b>{name}</b>
                    <small>{s.kind}</small>
                  </td>
                  <td>
                    <span className={`adm-dot adm-${s.status}`} aria-hidden />
                    {LABEL[s.status]}
                    {s.last_error && s.consecutive_failures > 0 && (
                      <small className="adm-bad">
                        {s.last_error}, {s.consecutive_failures} in a row
                      </small>
                    )}
                  </td>
                  <td>{ago(s.last_ok)}</td>
                  <td>
                    {ago(s.last_change)}
                    <small>normally within {s.expect_hours >= 48 ? `${Math.round(s.expect_hours / 24)} d` : `${s.expect_hours} h`}</small>
                  </td>
                  <td>
                    <span className="adm-hist" aria-label={`${s.history.split('0').length - 1} missed in the last ${s.history.length} pulls`}>
                      {s.history.split('').map((c, i) => (
                        <i key={i} className={c === '1' ? 'ok' : 'miss'} />
                      ))}
                    </span>
                  </td>
                  <td>{s.why}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </main>
  );
}

function pct(v: number | null | undefined) {
  return v == null ? 'n/a' : `${Math.round(v * 100)} percent`;
}

/** A plain horizontal bar chart: one row per agent. */
function Chart({ title, rows, max }: { title: string; rows: { label: string; value: number; text: string }[]; max?: number }) {
  const top = max ?? Math.max(1e-9, ...rows.map((r) => r.value));
  return (
    <figure className="adm-chart">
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
  at: string; ok: boolean; summary: string; voice?: { elevenlabs_key_set: boolean };
  langfuse?: { configured: boolean; host: string; landed?: { ok: boolean; count?: number; names?: { name: string; at: string }[]; reason?: string } };
  metrics?: {
    window: string;
    agents: { agent: string; runs: number; clean_rate: number; avg_seconds: number; items_per_run: number; cost_chars_per_case: number }[];
    quality: { buza_pass_rate: number | null; consistency: number | null };
    cost: { elevenlabs_chars_today: number; urgent_cases: number };
  };
  agents: { agent: string; refresh: string; status: string; minutes_ago: number | null; items: number | null; note: string }[];
};

type Voice = {
  key_set: boolean; model: string; daily_cap: number; fallback: string; clips: Record<string, string>;
  usage: { today: { chars: number }; month: { chars: number }; runs: { voiced: number; cached: number; chars: number; stopped: string | null }[] };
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
.adm-bar { height: 8px; border-radius: 4px; background: rgba(255,255,255,.08); overflow: hidden; }
.adm-bar i { display: block; height: 100%; border-radius: 4px; background: linear-gradient(90deg, #2fb3d4, #7fe7f5); }
.adm-strip { list-style: none; margin: 8px 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 6px; }
.adm-agent { padding: 8px 10px; border-radius: 8px; border: 1px solid rgba(255,255,255,.14); border-left: 3px solid #3fb27f; display: grid; gap: 2px; font-size: 13px; }
.adm-agent span { font-size: 11.5px; opacity: .75; }
.adm-agent small { font-size: 12px; opacity: .85; }
.adm-agent.adm-late, .adm-agent.adm-never-ran { border-left-color: #e5533a; }
.adm-agent.adm-errors, .adm-agent.adm-produced-nothing { border-left-color: #f2994a; }
.adm-ok { color: #8fd6b0; }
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
`;

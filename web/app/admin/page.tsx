'use client';

import { useCallback, useEffect, useState } from 'react';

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

export default function Admin() {
  const [token, setToken] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [msg, setMsg] = useState('');
  const [data, setData] = useState<Health | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'denied' | 'empty' | 'error'>('idle');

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
      <style>{CSS}</style>
      <h1>Pipeline admin</h1>
      {!token && (
        <section className="adm-card">
          {state === 'denied' && <p className="adm-bad">That session was not accepted or has expired. Sign in again.</p>}
          {sent ? (
            <p>If that address is allowed, a sign in link is on its way. Open it on this device.</p>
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
      {token && state === 'empty' && <p className="adm-card">Signed in, but no health record exists yet. It appears after the next pipeline refresh.</p>}
      {token && state === 'error' && <p className="adm-card adm-bad">Could not read the health record. It retries every minute.</p>}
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

const CSS = `
.adm { max-width: 1180px; margin: 0 auto; padding: 24px 16px 64px; color: var(--text); }
.adm h1 { font-family: var(--cond); font-size: 28px; margin: 0 0 16px; }
.adm-card { background: var(--solid); border: 1px solid var(--edge); border-radius: 8px; padding: 12px 14px; display: grid; gap: 4px; align-content: start; }
.adm-card small, .adm-table small { display: block; color: var(--muted); font-size: 12px; }
.adm-top { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; margin-bottom: 18px; }
.adm form { display: grid; gap: 10px; max-width: 360px; }
.adm input { padding: 10px; border-radius: 6px; border: 1px solid var(--edge); background: transparent; color: var(--text); font: inherit; }
.adm button { padding: 10px 14px; border-radius: 6px; border: 1px solid var(--edge); background: var(--amber, #e9c46a); color: #0b0f16; font: inherit; font-weight: 600; cursor: pointer; }
.adm-bad { color: var(--critical, #f06257); }
.adm-n { font-size: 26px; font-weight: 700; }
.adm-failing { color: var(--critical, #f06257); }
.adm-degraded { color: var(--high, #f2994a); }
.adm-quiet { color: #f4d35e; }
.adm-healthy { color: var(--text-2); }
.adm-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.adm-table th { text-align: left; color: var(--muted); font-weight: 500; padding: 6px 8px; border-bottom: 1px solid var(--edge); }
.adm-table td { padding: 8px; border-bottom: 1px solid var(--edge); vertical-align: top; }
.adm-dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 6px; background: currentColor; }
.adm-hist { display: inline-flex; gap: 1px; align-items: flex-end; height: 16px; }
.adm-hist i { width: 3px; height: 14px; background: var(--edge); }
.adm-hist i.ok { background: var(--text-2); }
.adm-hist i.miss { background: var(--critical, #f06257); }
@media (max-width: 800px) { .adm-table { display: block; overflow-x: auto; } }
`;

'use client';

import { useEffect, useState } from 'react';
import { alertsCall, hashToken } from '@/lib/alerts';
import { CSS } from './AlertsSignup';

type View = { status: string; level: 'high' | 'critical'; created_at: string; channels: Record<'telegram' | 'push' | 'email', string> };
const LABEL = { telegram: 'Telegram', push: 'Browser notifications', email: 'Email' } as const;

/** Change, download or delete what is held, with the private manage link. */
export default function AlertsManage() {
  const [token, setToken] = useState<string | null>(null);
  const [v, setV] = useState<View | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let t = hashToken();
    try {
      if (t) localStorage.setItem('tc-alerts-manage', t);
      else t = localStorage.getItem('tc-alerts-manage');
    } catch { /* private mode */ }
    setToken(t);
    if (!t) return setMsg('Open the manage link from your sign-up to see your alerts.');
    alertsCall<{ subscription?: View }>('manage', { token: t }).then((r) => (r.subscription ? setV(r.subscription) : setMsg(r.error ?? 'Nothing found.')));
  }, []);

  const act = async (action: string, extra: Record<string, unknown> = {}) => {
    if (!token) return;
    setBusy(true);
    setMsg(null);
    const r = await alertsCall<{ subscription?: View; deleted?: boolean; held?: unknown; consent_log?: unknown }>(action, { token, ...extra });
    setBusy(false);
    if (r.error) return setMsg(r.error);
    if (r.deleted) {
      try { localStorage.removeItem('tc-alerts-manage'); } catch { /* */ }
      setGone(true);
      return;
    }
    if (action === 'access') {
      const blob = new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'threat-city-alerts-my-data.json';
      a.click();
      setMsg('Your copy has downloaded: everything we hold about you and the record of your choices.');
      return;
    }
    if (r.subscription) setV(r.subscription);
    setMsg('Saved.');
  };

  if (gone)
    return (
      <section className="al-card" aria-live="polite">
        <h2>Done: your alert details are deleted</h2>
        <p>No more alerts will be sent. We keep only a dated record that you signed up and left, with no contact details, as proof of consent.</p>
        <a className="btn btn-ghost al-btn" href="/alerts">Sign up again</a>
        <style>{CSS}</style>
      </section>
    );

  return (
    <section className="al-card">
      <h2>Your Threat City alerts</h2>
      {v ? (
        <>
          <ul className="explain-points">
            {(Object.keys(LABEL) as (keyof typeof LABEL)[]).map((c) => (
              <li key={c}>
                <b>{LABEL[c]}:</b> {v.channels[c]}{' '}
                {v.channels[c] !== 'off' && (
                  <button className="btn btn-ghost al-btn" disabled={busy} onClick={() => act('update', { off: [c] })}>
                    Stop {LABEL[c].toLowerCase()}
                  </button>
                )}
              </li>
            ))}
          </ul>
          <fieldset>
            <legend>Which cases?</legend>
            <label className="al-opt">
              <input type="radio" name="level" checked={v.level === 'high'} disabled={busy} onChange={() => act('update', { level: 'high' })} />
              <span>Critical and high</span>
            </label>
            <label className="al-opt">
              <input type="radio" name="level" checked={v.level === 'critical'} disabled={busy} onChange={() => act('update', { level: 'critical' })} />
              <span>Critical only</span>
            </label>
          </fieldset>
          <p>
            <button className="btn btn-ghost al-btn" disabled={busy} onClick={() => act('access')}>Download my data</button>{' '}
            <button className="btn btn-ghost al-btn" disabled={busy} onClick={() => { if (window.confirm('Stop all alerts and delete your details?')) act('delete'); }}>
              Stop all alerts and delete my details
            </button>
          </p>
        </>
      ) : (
        <p>{msg ?? 'Loading…'}</p>
      )}
      {v && msg && <p className="al-msg" role="status">{msg}</p>}
      <style>{CSS}</style>
    </section>
  );
}

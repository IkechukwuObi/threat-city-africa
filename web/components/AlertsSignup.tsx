'use client';

import { useEffect, useRef, useState } from 'react';
import { alertsBrief, registerScreenBrief } from '@/lib/screen';
import { alertsCall, hashToken, pushSubscription, type AlertsConfig } from '@/lib/alerts';

const LABEL = { telegram: 'Telegram message', push: 'Browser notification', email: 'Email', sms: 'SMS', call: 'Phone call' } as const;
const PURPOSE = {
  telegram: 'We use your Telegram chat only to send you these alerts.',
  push: 'We use this browser only to show you these alerts.',
  email: 'We use your email address only to send you these alerts.',
  sms: '',
  call: '',
} as const;
type Ch = keyof typeof LABEL;

type Result = { manage_token?: string; manage_url?: string; telegram_link?: string; push_sent?: boolean; email_sent?: boolean; error?: string };

/** The public alerts sign-up: every channel unticked, the purpose beside each, nothing sent until
 * the person confirms on that channel. */
export default function AlertsSignup() {
  const [cfg, setCfg] = useState<AlertsConfig | null>(null);
  const [pick, setPick] = useState<Record<Ch, boolean>>({ telegram: false, push: false, email: false, sms: false, call: false });
  const [email, setEmail] = useState('');
  const [level, setLevel] = useState<'high' | 'critical'>('high');
  const [notice, setNotice] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [done, setDone] = useState<Result | null>(null);
  const [confirmed, setConfirmed] = useState<string | null>(null);
  // What Izwi says when you tap her here: which channels are live right now.
  const cfgRef = useRef<AlertsConfig | null>(null);
  cfgRef.current = cfg;
  useEffect(
    () => registerScreenBrief(() => alertsBrief(cfgRef.current ? (Object.keys(cfgRef.current.channels) as Ch[]).filter((c) => cfgRef.current!.channels[c].live).map((c) => ({ push: 'browser notifications', telegram: 'Telegram', email: 'email', sms: 'SMS', call: 'phone calls' })[c]) : [])),
    [],
  );
  const started = useRef(0);
  const trap = useRef<HTMLInputElement>(null);

  useEffect(() => {
    started.current = Date.now();
    alertsCall<AlertsConfig>('config').then((c) => (c.error ? setMsg(c.error) : setCfg(c)));
    // Arrived from a confirmation notification or email.
    const p = new URLSearchParams(window.location.search);
    const ch = p.get('confirm');
    const t = hashToken();
    if ((ch === 'push' || ch === 'email') && t) {
      alertsCall('confirm', { channel: ch, token: t }).then((r) => {
        setConfirmed(r.error ? r.error : ch === 'push' ? 'Confirmed: this browser will show Threat City alerts.' : 'Confirmed: Threat City alerts will come to your email.');
        history.replaceState(null, '', '/alerts');
      });
    }
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    if (!cfg) return;
    const chosen = (Object.keys(pick) as Ch[]).filter((c) => pick[c] && cfg.channels[c].live);
    if (!chosen.length) return setMsg('Tick at least one way to receive alerts.');
    if (!notice) return setMsg('Please confirm you have read the privacy notice.');
    setBusy(true);
    let push_sub: unknown;
    if (pick.push) {
      const s = await pushSubscription(cfg.channels.push.key ?? '');
      if (typeof s === 'string') {
        setBusy(false);
        return setMsg(s);
      }
      push_sub = s;
    }
    const r = await alertsCall<Result>('subscribe', {
      channels: { telegram: pick.telegram, push: pick.push, email: pick.email },
      email: pick.email ? email : undefined,
      push_sub,
      level,
      notice,
      started_at: started.current,
      website: trap.current?.value ?? '',
    });
    setBusy(false);
    if (r.error) return setMsg(r.error);
    try {
      if (r.manage_token) localStorage.setItem('tc-alerts-manage', r.manage_token);
    } catch { /* private mode */ }
    setDone(r);
  };

  if (confirmed) {
    return (
      <section className="al-card" aria-live="polite">
        <h2>{confirmed}</h2>
        <p>Each alert says how to stop. You can change or delete everything with your manage link.</p>
        <a className="btn btn-ghost al-btn" href="/alerts/manage">Manage my alerts</a>
        <style>{CSS}</style>
      </section>
    );
  }

  if (done) {
    return (
      <section className="al-card" aria-live="polite">
        <h2>One more step: confirm</h2>
        <p>Nothing is sent until you confirm. Unconfirmed sign-ups are deleted after 48 hours.</p>
        <ul className="explain-points">
          {done.telegram_link && (
            <li>
              <b>Telegram:</b> <a className="btn btn-primary al-btn" href={done.telegram_link} target="_blank" rel="noopener">Open Telegram and press Start</a>
            </li>
          )}
          {done.push_sent !== undefined && (
            <li><b>Browser:</b> {done.push_sent ? 'tap the notification we just sent to this browser.' : 'the confirmation notification could not be sent. Please try again later.'}</li>
          )}
          {done.email_sent !== undefined && <li><b>Email:</b> {done.email_sent ? 'open the link in the email we just sent.' : 'the email could not be sent. Please try again later.'}</li>}
        </ul>
        {done.manage_url && (
          <p>
            <b>Keep your manage link.</b> It is the only way to change your choices, download what we hold or delete it, and it is saved in this browser too:{' '}
            <a href={done.manage_url}>manage my alerts</a>.
          </p>
        )}
        <style>{CSS}</style>
      </section>
    );
  }

  return (
    <form className="al-card" onSubmit={submit} noValidate>
      <h2>Get alerts about threats to South Africa</h2>
      <p>
        When the desk opens a new critical or high case, we can tell you. At most four alerts a day. Free, and you can stop
        at any time.
      </p>
      <fieldset>
        <legend>How should alerts reach you? Tick each one you agree to.</legend>
        {cfg ? (
          (Object.keys(LABEL) as Ch[]).map((c) => (
            <label key={c} className={`al-opt ${cfg.channels[c].live ? '' : 'al-off'}`}>
              <input type="checkbox" checked={pick[c]} disabled={!cfg.channels[c].live} onChange={(e) => setPick({ ...pick, [c]: e.target.checked })} />
              <span>
                <b>{LABEL[c]}</b> {PURPOSE[c]} <small>{cfg.channels[c].note}</small>
              </span>
            </label>
          ))
        ) : (
          <p>{msg ?? 'Loading the channels…'}</p>
        )}
        {pick.email && (
          <label className="al-field">
            Email address
            <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
        )}
      </fieldset>
      <fieldset>
        <legend>Which cases?</legend>
        <label className="al-opt">
          <input type="radio" name="level" checked={level === 'high'} onChange={() => setLevel('high')} />
          <span>Critical and high</span>
        </label>
        <label className="al-opt">
          <input type="radio" name="level" checked={level === 'critical'} onChange={() => setLevel('critical')} />
          <span>Critical only</span>
        </label>
      </fieldset>
      <label className="al-opt">
        <input type="checkbox" checked={notice} onChange={(e) => setNotice(e.target.checked)} />
        <span>
          I have read the <a href="/privacy">privacy notice</a>, including that my details are stored in London, United Kingdom.
        </span>
      </label>
      {/* Left empty by people; bots fill it. */}
      <input ref={trap} name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" className="al-trap" />
      {msg && cfg && <p className="al-msg" role="alert">{msg}</p>}
      <button className="btn btn-primary al-btn" type="submit" disabled={busy || !cfg}>
        {busy ? 'Signing you up…' : 'Sign up'}
      </button>
      <style>{CSS}</style>
    </form>
  );
}

export const CSS = `.al-card{border:1px solid var(--edge);border-radius:14px;padding:18px;margin:16px 0;background:var(--panel, transparent)}.al-card fieldset{border:0;padding:0;margin:14px 0}.al-card legend{font-weight:700;margin-bottom:6px}.al-opt{display:flex;gap:10px;align-items:flex-start;min-height:44px;padding:6px 0;cursor:pointer}.al-opt input{width:22px;height:22px;margin-top:2px;flex:none}.al-opt small{display:block;opacity:.75}.al-off{opacity:.55;cursor:default}.al-field{display:flex;flex-direction:column;gap:4px;margin:8px 0}.al-field input{min-height:44px;border-radius:8px;border:1px solid var(--edge);padding:0 10px;font:inherit;background:transparent;color:inherit}.al-btn{min-height:44px;display:inline-flex;align-items:center}.al-msg{color:#ff8a65}.al-trap{position:absolute;left:-9999px;width:1px;height:1px;opacity:0}`;

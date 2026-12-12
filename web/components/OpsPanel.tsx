'use client';

import type { Ops } from '@/lib/types';

const pct = (x: number | null | undefined) => (x == null ? 'n/a' : `${Math.round(x * 100)}%`);
const secs = (x: number | null | undefined) => {
  if (x == null) return 'n/a';
  return x >= 90 ? `${Math.floor(x / 60)}m ${Math.round(x % 60)}s` : `${Math.round(x)}s`;
};

/** A small bar chart of recent run times, newest on the right. */
function RunBars({ ops }: { ops: Ops }) {
  const runs = ops.runs.filter((r) => r.seconds != null).slice(-24);
  if (runs.length < 2) return <p className="ops-note">Run times build up as the pipeline refreshes.</p>;
  const max = Math.max(...runs.map((r) => r.seconds ?? 0));
  return (
    <div className="ops-bars" role="img" aria-label={`Last ${runs.length} run times, up to ${secs(max)}`}>
      {runs.map((r, i) => (
        <span key={`${r.run_id}-${r.attempt}-${i}`} style={{ height: `${Math.max(8, ((r.seconds ?? 0) / max) * 100)}%` }} className={r.ok === false ? 'fail' : r.attempt > 1 ? 'retry' : ''} />
      ))}
    </div>
  );
}

export default function OpsPanel({ ops, onClose }: { ops: Ops; onClose: () => void }) {
  const r = ops.reliability;
  const ev = ops.evals;
  const slow = [...ops.latency.steps].sort((a, b) => b.median_seconds - a.median_seconds).slice(0, 5);
  const down = ops.feeds.filter((f) => !f.ok);
  return (
    <section className="ops" role="dialog" aria-label="Pipeline operations">
      <header className="ops-head">
        <div>
          <b>Pipeline ops</b>
          <small>How each refresh ran, what it cost and how well its checks did</small>
        </div>
        <button className="x" onClick={onClose} aria-label="Close pipeline ops">
          ×
        </button>
      </header>

      <div className="ops-kpis">
        <span>
          <b className="num">{secs(ops.current.seconds ?? ops.latency.median_seconds)}</b>
          last run
        </span>
        <span>
          <b className="num">${ops.cost.per_refresh_usd.toFixed(2)}</b>
          per refresh
        </span>
        <span>
          <b className="num">{pct(ev.auditor.pass_rate)}</b>
          lines verified
        </span>
        <span>
          <b className={`num ${r.failed_24h ? 'warn' : ''}`}>{r.failed_24h}</b>
          failed in 24h
        </span>
      </div>

      <h3>Latency</h3>
      <RunBars ops={ops} />
      <ul className="ops-list">
        {slow.map((s) => (
          <li key={s.name}>
            <span>{s.name}</span>
            <span className="num">{secs(s.median_seconds)} median</span>
          </li>
        ))}
      </ul>

      <h3>Eval scores</h3>
      <ul className="ops-list">
        <li>
          <span>Auditor: lines traced to a fetched source</span>
          <span className="num">
            {ev.auditor.checked != null ? `${(ev.auditor.checked ?? 0) - (ev.auditor.struck ?? 0)} of ${ev.auditor.checked}` : 'n/a'}
          </span>
        </li>
        <li>
          <span>Open model lines that passed the fact checks</span>
          <span className="num">{ev.model_lines.tried ? `${ev.model_lines.passed} of ${ev.model_lines.tried}` : 'none this hour'}</span>
        </li>
        <li>
          <span>Analyst write-ups that passed the number checks</span>
          <span className="num">{ev.writeups.tried ? `${ev.writeups.passed} of ${ev.writeups.tried}` : 'none new'}</span>
        </li>
      </ul>

      <h3>Accuracy scoreboard</h3>
      {ev.scoreboard?.date ? (
        <>
          <p className="ops-note">
            {ev.scoreboard.task ?? 'Is this story about South Africa?'} Scored on {ev.scoreboard.n} labelled headlines ({ev.scoreboard.positives} about SA), {ev.scoreboard.date}.
          </p>
          <div className="ops-kpis ops-kpis-3">
            <span>
              <b className="num">{pct(ev.scoreboard.precision)}</b>
              precision
            </span>
            <span>
              <b className="num">{pct(ev.scoreboard.recall)}</b>
              recall
            </span>
            <span>
              <b className="num">{pct(ev.scoreboard.f1)}</b>
              F1
            </span>
          </div>
          {ev.scoreboard.misses?.length ? (
            <p className="ops-note">Missed most recently: {ev.scoreboard.misses.slice(0, 3).join('; ')}.</p>
          ) : null}
          {ev.scoreboard.labelled_by && <p className="ops-note">{ev.scoreboard.labelled_by}</p>}
        </>
      ) : (
        <p className="ops-note">The first score lands on the next daily run.</p>
      )}

      <h3>Corrections</h3>
      <p className="ops-note">
        {ev.feedback ? `${ev.feedback.accepted} accepted, ${ev.feedback.held} held. ` : ''}A correction only reaches an agent once the Auditor traces it to a source this refresh fetched.{' '}
        <a href="https://github.com/IkechukwuObi/threat-city-africa/issues/new?template=correction.yml" target="_blank" rel="noopener noreferrer">
          Suggest a correction
        </a>
      </p>

      <h3>Failures and retries</h3>
      <p className="ops-note">
        {r.runs_24h} runs in the last 24 hours, {r.failed_24h} failed, {r.retried_24h} retried.
        {down.length ? ` Feeds not answering this run: ${down.map((f) => f.name).join(', ')}.` : ' Every feed answered this run.'}
      </p>
      {r.failed.length > 0 && (
        <ul className="ops-list">
          {r.failed.slice(0, 4).map((f) => (
            <li key={`${f.id}-${f.attempt}`}>
              <span>{f.started ? new Date(f.started).toLocaleString('en-ZA', { dateStyle: 'medium', timeStyle: 'short' }) : 'Run'}</span>
              {f.url && f.url.startsWith('https://github.com/') ? (
                <a href={f.url} target="_blank" rel="noopener noreferrer">
                  {f.conclusion?.replace('_', ' ') ?? 'failed'}
                </a>
              ) : (
                <span>{f.conclusion ?? 'failed'}</span>
              )}
            </li>
          ))}
        </ul>
      )}

      <h3>Cost per refresh</h3>
      <ul className="ops-list ops-cost">
        {ops.cost.lines.map((c) => (
          <li key={c.item}>
            <span>
              <b>{c.item}</b>
              <small>{c.detail}</small>
            </span>
            <span className="num">${c.usd.toFixed(2)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

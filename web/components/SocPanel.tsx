import { useState } from 'react';
import { ago } from '@/lib/format';
import { SEVERITY_COLOR, SEVERITY_LABEL } from '@/lib/events';
import type { Soc } from '@/lib/types';

const STATE_TONE: Record<string, string> = {
  New: 'st-new',
  Triaged: 'st-triaged',
  Investigating: 'st-invest',
  'Response recommended': 'st-response',
  Monitoring: 'st-monitor',
  Closed: 'st-closed',
};

/** The SOC desk: what each agent did on the latest refresh, who it handed to, and the case queue. */
export default function SocPanel({ soc, onOpen, onClose }: { soc: Soc; onOpen: (eventId: string) => void; onClose: () => void }) {
  const [tab, setTab] = useState<'agents' | 'cases'>('agents');
  const [openCase, setOpenCase] = useState<string | null>(null);
  const c = soc.counts;
  return (
    <section className="soc" role="dialog" aria-label="SOC agents">
      <header className="soc-head">
        <div>
          <b>Automated SOC</b>
          <small>
            {soc.agents.length} agents ran {ago(soc.generated_at)}, on every refresh
          </small>
        </div>
        <button className="x" onClick={onClose} aria-label="Close SOC agents">
          ×
        </button>
      </header>
      <div className="soc-stats">
        <span>
          <b className="num">{c.open ?? 0}</b> open cases
        </span>
        <span>
          <b className="num">{c.critical ?? 0}</b> critical
        </span>
        <span>
          <b className="num">{c.spikes ?? 0}</b> spikes
        </span>
        <span>
          <b className="num">{c.opened ?? 0}</b> opened this refresh
        </span>
      </div>
      <div className="soc-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'agents'} className={tab === 'agents' ? 'on' : ''} onClick={() => setTab('agents')}>
          Agent activity
        </button>
        <button role="tab" aria-selected={tab === 'cases'} className={tab === 'cases' ? 'on' : ''} onClick={() => setTab('cases')}>
          Cases
        </button>
      </div>
      {tab === 'agents' ? (
        <ol className="soc-agents">
          {soc.agents.map((a, i) => (
            <li key={a.name} style={{ ['--i' as string]: i }}>
              <span className="soc-dot" aria-hidden />
              <div>
                <p className="soc-name">
                  <b>{a.name}</b> <small>{a.role}</small>
                </p>
                <p className="soc-action">{a.action}</p>
                {a.handoff && <p className="soc-handoff">Handed to {a.handoff}</p>}
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <ul className="soc-cases">
          {soc.cases.map((k) => (
            <li key={k.id} className={k.state === 'Closed' ? 'is-closed' : ''}>
              <button className="soc-case" onClick={() => setOpenCase(openCase === k.id ? null : k.id)} aria-expanded={openCase === k.id}>
                <span className="soc-sev" style={{ background: SEVERITY_COLOR[k.severity] }} title={SEVERITY_LABEL[k.severity]} />
                <span className="soc-case-text">
                  <b>{k.title}</b>
                  <small>
                    {k.id}, {k.place}, opened {ago(k.opened_at)}
                  </small>
                </span>
                <span className={`soc-state ${STATE_TONE[k.state] ?? ''}`}>{k.state}</span>
              </button>
              {openCase === k.id && (
                <div className="soc-trail">
                  <ol>
                    {k.history.map((h, i) => (
                      <li key={i}>
                        <b>{h.state}</b> by {h.agent}, {ago(h.at)}. {h.note}
                      </li>
                    ))}
                  </ol>
                  {k.state !== 'Closed' && (
                    <button className="btn btn-ghost" onClick={() => onOpen(k.event_id)}>
                      Open the finding
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

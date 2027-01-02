import { useEffect, useState } from 'react';
import { ago } from '@/lib/format';
import { SEVERITY_COLOR, SEVERITY_LABEL } from '@/lib/events';
import type { Soc, Verdict } from '@/lib/types';
import { CaseOwner, CaseStepper, clock } from './CaseProgress';

const STATE_TONE: Record<string, string> = {
  New: 'st-new',
  Triaged: 'st-triaged',
  Investigating: 'st-invest',
  'Response recommended': 'st-response',
  Monitoring: 'st-monitor',
  Closed: 'st-closed',
};

const LEVELS = ['observe', 'recommend', 'act'] as const;
const LEVEL_LABEL: Record<string, string> = { observe: 'Observe', recommend: 'Recommend', act: 'Act' };

/** Three steps, lit up to the agent's level: how far it may go without an analyst. */
function AutonomyDial({ level, scope }: { level: string; scope: string }) {
  const rank = LEVELS.indexOf(level as (typeof LEVELS)[number]);
  return (
    <p className="dial" title={scope}>
      <span className="dial-steps" aria-hidden>
        {LEVELS.map((l, i) => (
          <i key={l} className={i <= rank ? 'on' : ''} />
        ))}
      </span>
      <span>
        May {LEVEL_LABEL[level]?.toLowerCase() ?? level}. <small>{scope}</small>
      </span>
    </p>
  );
}

function VerdictCard({ v }: { v: Verdict }) {
  const pct = Math.round(v.confidence * 100);
  return (
    <div className="verdict">
      <p className="verdict-call">
        <b>Verdict:</b> {v.call}
      </p>
      <p className="verdict-conf">
        <span>Confidence {pct}%</span>
        <span className="verdict-bar" aria-hidden>
          <i style={{ width: `${pct}%` }} />
        </span>
      </p>
      {v.factors.length > 0 && (
        <ul className="verdict-list">
          {v.factors.map((f, i) => (
            <li key={i}>{f}</li>
          ))}
        </ul>
      )}
      {v.evidence.length > 0 && (
        <p className="verdict-ev">
          Evidence:{' '}
          {v.evidence.map((e, i) => (
            <span key={e.url}>
              {i > 0 && ', '}
              <a href={e.url} target="_blank" rel="noreferrer">
                {e.label}
              </a>
            </span>
          ))}
        </p>
      )}
      {v.action && (
        <p className="verdict-act">
          <b>Recommended:</b> {v.action}
        </p>
      )}
    </div>
  );
}

/** The SOC desk: what each agent did on the latest refresh, who it handed to, which cases it is
 * accountable for, and a tracker for every case. */
export default function SocPanel({
  soc,
  focus,
  onFocus,
  onOpen,
  onClose,
}: {
  soc: Soc;
  focus: string | null;
  onFocus: (agent: string | null) => void;
  onOpen: (eventId: string) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'queue' | 'agents' | 'cases' | 'approvals' | 'fp'>(focus ? 'cases' : 'queue');
  const [openCase, setOpenCase] = useState<string | null>(null);
  useEffect(() => {
    if (focus) setTab('cases');
  }, [focus]);
  const c = soc.counts;
  const cases = focus ? soc.cases.filter((k) => k.owner === focus && k.state !== 'Closed') : soc.cases;
  return (
    <section className="soc" role="dialog" aria-label="SOC agents">
      <header className="soc-head">
        <div>
          <b>SOC desk</b>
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
          <b className="num">{c.advanced ?? 0}</b> moved on this refresh
        </span>
        <span>
          <b className="num">{c.opened ?? 0}</b> opened this refresh
        </span>
      </div>
      {soc.handover && (
        <div className="soc-handover" aria-label="Shift handover">
          <p className="soc-tiers">
            {(['L1', 'L2', 'L3'] as const).map((t) => (
              <span key={t} title={soc.handover?.tier_roles[t]}>
                <b className="num">{soc.handover?.tiers[t] ?? 0}</b> {t} {t === 'L1' ? 'triage' : t === 'L2' ? 'investigation' : 'response'}
              </span>
            ))}
            {soc.handover.sla_breached > 0 && <span className="sla-breached">{soc.handover.sla_breached} past SLA</span>}
          </p>
          <p className="soc-handover-text">{soc.handover.text}</p>
        </div>
      )}
      <p className="soc-showcase">
        A showcase of how a SOC would work these findings. It runs on public feeds and protects no network of its own.
      </p>
      <div className="soc-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'queue'} className={tab === 'queue' ? 'on' : ''} onClick={() => setTab('queue')}>
          Triage queue
        </button>
        <button role="tab" aria-selected={tab === 'agents'} className={tab === 'agents' ? 'on' : ''} onClick={() => setTab('agents')}>
          Agents
        </button>
        <button role="tab" aria-selected={tab === 'cases'} className={tab === 'cases' ? 'on' : ''} onClick={() => setTab('cases')}>
          Case tracker
        </button>
        <button role="tab" aria-selected={tab === 'approvals'} className={tab === 'approvals' ? 'on' : ''} onClick={() => setTab('approvals')}>
          Approvals{soc.approvals?.length ? ` (${soc.approvals.length})` : ''}
        </button>
        <button role="tab" aria-selected={tab === 'fp'} className={tab === 'fp' ? 'on' : ''} onClick={() => setTab('fp')}>
          False positives
        </button>
      </div>
      {tab === 'queue' ? (
        <div className="soc-approvals">
          <p className="soc-filter">Open cases, the one closest to its SLA first. L1 triage, L2 investigation, L3 response.</p>
          <ul className="soc-cases">
            {soc.cases
              .filter((k) => k.state !== 'Closed')
              .sort((a, b) => (a.sla?.due ?? '9').localeCompare(b.sla?.due ?? '9'))
              .map((k) => (
                <li key={k.id}>
                  <button className="soc-queue-row" onClick={() => onOpen(k.event_id)}>
                    <span className="soc-tier">{k.tier ?? 'L1'}</span>
                    <span>
                      <b>{k.title}</b>
                      <small>
                        {' '}
                        {k.id}, {(k.queue_state ?? k.state).toLowerCase()}
                        {k.mitre ? `, ${k.mitre.tactic}` : ''}
                      </small>
                    </span>
                    {k.sla && (
                      <span className={`soc-sla sla-${k.sla.state.replace(' ', '-')}`}>
                        {k.sla.state.startsWith('met') ? `SLA ${k.sla.state}` : `${k.sla.clock}: ${k.sla.state}`}
                      </span>
                    )}
                  </button>
                </li>
              ))}
          </ul>
        </div>
      ) : tab === 'fp' ? (
        <div className="soc-approvals">
          <p className="soc-filter">
            What Mandla held back or capped, and cases closed as noise.
            {soc.false_positives
              ? ` This refresh: ${soc.false_positives.this_refresh.held_or_capped} of ${soc.false_positives.this_refresh.checked} findings held or capped.`
              : ''}
          </p>
          {!soc.false_positives?.items.length && <p className="soc-empty">Nothing held, capped or closed as noise yet.</p>}
          <ul className="soc-cases">
            {(soc.false_positives?.items ?? []).slice(0, 40).map((f, i) => (
              <li key={`${f.id}-${i}`} className="soc-fp-row">
                <b>{f.title ?? f.id}</b>
                <small>
                  {f.by}: {f.reason}. {ago(f.at)}
                </small>
              </li>
            ))}
          </ul>
        </div>
      ) : tab === 'agents' ? (
        <ol className="soc-agents">
          {soc.agents.map((a, i) => (
            <li key={a.name} style={{ ['--i' as string]: i }} className={a.name === focus ? 'is-focus' : ''}>
              <span className="soc-dot" aria-hidden />
              <div>
                <p className="soc-name">
                  <b>{a.name}</b> <small>{a.role}</small>
                </p>
                <p className="soc-action">{a.action}</p>
                {a.autonomy && <AutonomyDial level={a.autonomy.level} scope={a.autonomy.scope} />}
                {a.handoff && <p className="soc-handoff">Handed to {a.handoff}</p>}
                {a.owns ? (
                  <button className="btn btn-ghost soc-owns" onClick={() => onFocus(a.name)}>
                    Accountable for {a.owns} open case{a.owns === 1 ? '' : 's'}
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
      ) : tab === 'approvals' ? (
        <div className="soc-approvals">
          <p className="soc-filter">
            Anything above recommend waits here for an analyst. No agent acts on a live system without a person saying yes.
          </p>
          {!soc.approvals?.length && <p className="soc-empty">Nothing is waiting for approval right now.</p>}
          <ul className="soc-cases">
            {(soc.approvals ?? []).map((a) => (
              <li key={a.case}>
                <div className="soc-case is-static">
                  <span className="soc-sev" style={{ background: SEVERITY_COLOR[a.severity] }} title={SEVERITY_LABEL[a.severity]} />
                  <span className="soc-case-text">
                    <b>{a.title}</b>
                    <small>
                      {a.case}, {a.agent} recommends: {a.action}
                    </small>
                    <small>
                      {a.status}, since {ago(a.since)}
                    </small>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <>
          {focus && (
            <p className="soc-filter">
              Cases <b>{focus}</b> is accountable for: {cases.length}
              <button className="btn btn-ghost" onClick={() => onFocus(null)}>
                Show all cases
              </button>
            </p>
          )}
          {!cases.length && <p className="soc-empty">No open cases with this agent right now.</p>}
          <ul className="soc-cases">
            {cases.map((k) => (
              <li key={k.id} className={k.state === 'Closed' ? 'is-closed' : ''}>
                <button className="soc-case" onClick={() => setOpenCase(openCase === k.id ? null : k.id)} aria-expanded={openCase === k.id}>
                  <span className="soc-sev" style={{ background: SEVERITY_COLOR[k.severity] }} title={SEVERITY_LABEL[k.severity]} />
                  <span className="soc-case-text">
                    <b>{k.title}</b>
                    <small>
                      {k.id}, {k.place}, opened {ago(k.opened_at)}
                      {k.owner ? `, ${k.owner} accountable` : ''}
                    </small>
                    <span className="soc-bar" aria-hidden>
                      <i style={{ width: `${(((k.stage ?? 0) + 1) / 6) * 100}%` }} />
                    </span>
                  </span>
                  <span className="soc-case-tags">
                    {k.tier && <span className="soc-tier">{k.tier}</span>}
                    <span className={`soc-state ${STATE_TONE[k.state] ?? ''}`}>{k.queue_state ?? k.state}</span>
                    {k.sla && <span className={`soc-sla sla-${k.sla.state.replace(' ', '-')}`}>{k.sla.state === 'met' || k.sla.state === 'met late' ? `SLA ${k.sla.state}` : `${k.sla.clock}: ${k.sla.state}`}</span>}
                  </span>
                </button>
                {openCase === k.id && (
                  <div className="soc-trail">
                    <CaseOwner c={k} />
                    <CaseStepper c={k} />
                    {k.mitre && (
                      <p className="soc-mitre">
                        MITRE ATT&amp;CK:{' '}
                        <a href={k.mitre.url} target="_blank" rel="noopener noreferrer">
                          {k.mitre.technique} ({k.mitre.id})
                        </a>
                        , tactic {k.mitre.tactic}
                      </p>
                    )}
                    {k.playbook && (
                      <div className="soc-playbook">
                        <b>{/^Advisory/.test(k.playbook.name) ? k.playbook.name : `Playbook ${k.playbook.name}`}</b>
                        <ol>
                          {k.playbook.steps.map((st) => (
                            <li key={st}>{st}</li>
                          ))}
                        </ol>
                      </div>
                    )}
                    {k.verdict && <VerdictCard v={k.verdict} />}
                    <ol className="trail">
                      {k.history.map((h, i) => (
                        <li key={i}>
                          <time className="num">{clock(h.at)}</time>
                          <span>
                            <b>{h.agent}</b>{' '}
                            {i > 0 && k.history[i - 1].agent !== h.agent ? `took over from ${k.history[i - 1].agent}, ` : ''}
                            set it to {h.state.toLowerCase()}. {h.note}
                          </span>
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
        </>
      )}
    </section>
  );
}

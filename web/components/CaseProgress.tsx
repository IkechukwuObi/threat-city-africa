import { ago } from '@/lib/format';
import type { SocCase } from '@/lib/types';

export const STAGES = ['New', 'Triaged', 'Investigating', 'Response recommended', 'Monitoring', 'Closed'];
const SHORT = ['New', 'Triage', 'Hunt', 'Response', 'Monitor', 'Closed'];

const clock = (iso: string) =>
  new Intl.DateTimeFormat('en-ZA', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Africa/Johannesburg' }).format(new Date(iso));

/** How far a case has got: each stage, when it was reached and by which agent, or that it was skipped. */
export function CaseStepper({ c }: { c: SocCase }) {
  const stage = c.stage ?? Math.max(0, STAGES.indexOf(c.state));
  const reached = new Map(c.history.map((h) => [h.state, h]));
  return (
    <ol className="case-steps" aria-label={`Case progress: ${c.state}, stage ${stage + 1} of ${STAGES.length}`}>
      {STAGES.map((s, i) => {
        const h = reached.get(s);
        const status = i === stage ? 'now' : i < stage ? (h ? 'done' : 'skipped') : 'todo';
        return (
          <li key={s} className={`cs cs-${status}`} title={h ? `${s} by ${h.agent} at ${clock(h.at)}` : status === 'skipped' ? `${s} skipped` : s}>
            <span className="cs-dot" aria-hidden />
            <span className="cs-label">{SHORT[i]}</span>
            <span className="cs-when">{h ? clock(h.at) : status === 'skipped' ? 'Skipped' : ''}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** Who is accountable for the case now, and what happens next. */
export function CaseOwner({ c, compact = false }: { c: SocCase; compact?: boolean }) {
  return (
    <div className={`case-owner ${compact ? 'is-compact' : ''}`}>
      <p>
        <span className="owner-tag">Accountable</span> <b>{c.owner ?? c.history[c.history.length - 1]?.agent}</b>
        <small>
          {' '}
          {c.id}, {c.state.toLowerCase()} since {ago(c.history[c.history.length - 1]?.at ?? c.updated_at)}
          {c.handoffs ? `, ${c.handoffs} hand-off${c.handoffs === 1 ? '' : 's'}` : ''}
        </small>
      </p>
      {!compact && c.next_step && (
        <p className="case-next">
          <b>Next:</b> {c.next_agent ? `${c.next_agent}. ` : ''}
          {c.next_step}
        </p>
      )}
    </div>
  );
}

export { clock };

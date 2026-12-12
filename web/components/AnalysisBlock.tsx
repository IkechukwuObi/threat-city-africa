import type { Analysis } from '@/lib/types';

const TREND: Record<string, string> = { spike: 'Spike', rising: 'Rising', steady: 'Steady', falling: 'Easing' };

/** What the analyst agents wrote for one finding: the assessment, each agent's evidence, the action. */
export default function AnalysisBlock({ a }: { a?: Analysis }) {
  if (!a) return null;
  return (
    <section className="analysis" aria-label="Agent analysis">
      <header>
        <b>Agent analysis</b>
        {a.trend && <span className={`chip trend-${a.trend}`}>{TREND[a.trend]}</span>}
        <span className="chip">Confidence {a.confidence}</span>
      </header>
      {a.note ? (
        <figure className="analysis-note">
          <blockquote>{a.note}</blockquote>
          <figcaption>
            Analyst note written by an open model ({a.noteModel}) from the agent findings. Every number and
            claim is checked against those findings.
          </figcaption>
        </figure>
      ) : (
        <p className="analysis-assess">{a.assessment}</p>
      )}
      <ul>
        {a.signals.map((s) => (
          <li key={s.agent}>
            <b>{s.agent}:</b> {s.finding}
          </li>
        ))}
      </ul>
      <p className="analysis-action">
        <b>Recommended action:</b> {a.action}
      </p>
    </section>
  );
}

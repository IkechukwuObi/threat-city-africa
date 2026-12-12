import type { Soc } from '@/lib/types';

const short = (name: string) => name.replace(/ agent$/, '');

/** The SOC desk on screen: every agent, the one speaking lit up, the one accountable for the current case marked. */
export default function AgentRail({
  soc,
  speaking,
  owner,
  onPick,
}: {
  soc: Soc;
  speaking: string | null;
  owner: string | null;
  onPick: (agent: string) => void;
}) {
  return (
    <div className="rail" role="group" aria-label="SOC agents on the desk">
      <p className="rail-head">
        {speaking ? (
          <>
            <span className="rail-live" aria-hidden /> <b>{speaking}</b> speaking
          </>
        ) : (
          <>SOC agents on the desk</>
        )}
        {owner && (
          <small>
            {speaking ? ', ' : ''}
            <b>{owner}</b> accountable for this case
          </small>
        )}
      </p>
      <ul>
        {soc.agents.map((a) => {
          const on = a.name === speaking;
          const owns = a.name === owner;
          return (
            <li key={a.name}>
              <button
                className={`rail-chip ${on ? 'is-on' : ''} ${owns ? 'is-owner' : ''}`}
                onClick={() => onPick(a.name)}
                aria-pressed={on}
                title={`${a.name}: ${a.role}. ${a.owns ? `Accountable for ${a.owns} open case${a.owns === 1 ? '' : 's'}.` : ''}`}
              >
                <span className="rail-dot" aria-hidden />
                {short(a.name)}
                {a.owns ? <em className="num">{a.owns}</em> : null}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

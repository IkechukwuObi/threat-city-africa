import { useState } from 'react';
import type { Soc } from '@/lib/types';
import { TEAM, titled } from '@/lib/titles';

const short = (name: string) => name.replace(/ agent$/, '');

// What each call sign means and what the agent does, in plain words.
export const PLAIN: Record<string, string> = {
  Thandi: 'the voice: reads the briefing out loud',
  Lerato: 'the gathering: scouts the news and advisories, South Africa first',
  Sipho: 'the harvest: pulls in the threat feeds',
  Pieter: 'the translator: turns raw data into one standard format',
  Riaan: 'the place: works out where each attack comes from',
  Craig: 'the thunder: spots sudden spikes in attacks',
  Michelle: 'the knowledge: learns normal behaviour and flags what is odd',
  Kagiso: 'the chooser: scores and ranks the risk',
  Zanele: 'the keeper: opens and tracks the cases',
  Bongani: 'home: hunts threats in South African networks',
  Johan: 'the responder: recommends how to contain each threat',
  Mandla: 'the question: challenges every finding before it is published, and never adds a fact',
  Sarah: 'the auditor: checks every line against its source before it is spoken',
};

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
  const [looking, setLooking] = useState<string | null>(null);
  const shown = looking ?? speaking ?? owner;
  const what = shown ? (TEAM[short(shown)]?.does ?? PLAIN[short(shown)] ?? soc.agents.find((a) => a.name === shown)?.role) : null;
  return (
    <div className="rail" role="group" aria-label="SOC agents on the desk">
      <p className="rail-head">
        {speaking ? (
          <>
            <span className="rail-live" aria-hidden /> <b>{titled(speaking)}</b> speaking
          </>
        ) : (
          <>SOC agents on the desk</>
        )}
        {owner && (
          <small>
            {speaking ? ', ' : ''}
            <b>{titled(owner)}</b> accountable for this case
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
                onClick={() => {
                  setLooking(a.name);
                  onPick(a.name);
                }}
                onMouseEnter={() => setLooking(a.name)}
                onMouseLeave={() => setLooking(null)}
                onFocus={() => setLooking(a.name)}
                onBlur={() => setLooking(null)}
                aria-pressed={on}
                title={`${titled(a.name)}: ${TEAM[short(a.name)]?.does ?? a.role} ${a.owns ? `Accountable for ${a.owns} open case${a.owns === 1 ? '' : 's'}.` : ''}`}
              >
                <span className="rail-dot" aria-hidden />
                <span className="rail-name">
                  <small>{TEAM[short(a.name)]?.title ?? ''}</small>
                  {short(a.name)}
                </span>
                {a.owns ? <em className="num">{a.owns}</em> : null}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="rail-what" aria-live="polite">
        {shown && what ? (
          <>
            <b>{titled(shown)}</b>: {what}
          </>
        ) : (
          'Point at or tap an analyst to see their job'
        )}
      </p>
    </div>
  );
}

'use client';

import { useEffect, useRef, useState } from 'react';
import { getLive } from '@/lib/live';
import { setDeviceFirst, speakLines, stopSpeaking, unlockSpeech } from '@/lib/voice';
import { AGENT_VOICES, keyOf } from '@/lib/voices';
import { colourOf } from '@/lib/titles';
import { registerScreenBrief, standupBrief } from '@/lib/screen';

type Line = { agent: string; item: string; text: string };
type Improvement = { at: string; by: string; kind: string; text: string; why: string; size: string; status: string };
type StandupFile = {
  at: string;
  lines: Line[];
  proposals: Improvement[];
  weekly: { this_week: Week; last_week: Week; improvements: Improvement[] } | null;
};
type Week = { opened: number; closed: number; noise: number; median_hours_to_close: number };

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-ZA', { timeZone: 'Africa/Johannesburg', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** The agents' standup as it was recorded, with each line in its agent's own voice. */
export default function Standup() {
  const [s, setS] = useState<StandupFile | null>(null);
  const [log, setLog] = useState<Improvement[]>([]);
  const [now, setNow] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  // What Izwi says when you tap her here: when this standup was recorded and who reports.
  const facts = useRef<StandupFile | null>(null);
  facts.current = s;
  useEffect(
    () => registerScreenBrief(() => (facts.current ? standupBrief({ at: facts.current.at, lines: facts.current.lines, proposals: facts.current.proposals?.length ?? 0, weekly: !!facts.current.weekly }) : null)),
    [],
  );
  useEffect(() => {
    getLive<StandupFile>('/data/standup.json', 'standup.json').then(setS).catch(() => setFailed(true));
    getLive<{ log: Improvement[] }>('/data/improvements.json', 'improvements.json').then((x) => setLog(x?.log ?? [])).catch(() => undefined);
    // The standup is new every morning, so a line without a pre-made clip is read by the phone's own
    // voice straight away rather than waiting for the voice model to download.
    setDeviceFirst(true);
    return () => {
      setDeviceFirst(false);
      stopSpeaking();
    };
  }, []);
  if (failed) return <p>The first standup runs at 07:30. Its notes appear here once it has.</p>;
  if (!s) return <p>Loading the standup.</p>;
  const hear = () => {
    if (now !== null) {
      stopSpeaking();
      setNow(null);
      return;
    }
    unlockSpeech();
    setNow(0);
    speakLines(
      s.lines.map((l) => ({ text: l.text, voice: keyOf(l.agent), agent: l.agent })),
      (text) => setNow(s.lines.findIndex((l) => l.text === text)),
      () => setNow(null),
    );
  };
  return (
    <section className="standup">
      <p className="standup-meta">
        Recorded {when(s.at)} SAST. Every line comes from what that agent logged: the case file, the run history, the source
        health and Siza&apos;s problem list.
      </p>
      <button className="btn btn-primary" onClick={hear} aria-pressed={now !== null}>
        {now !== null ? 'Stop' : 'Hear the standup'}
      </button>
      <ol className="standup-lines">
        {s.lines.map((l, i) => (
          <li key={i} className={now === i ? 'on' : ''} style={{ borderLeftColor: colourOf(l.agent) }}>
            <b>{l.agent}</b> <span>{AGENT_VOICES.find((v) => v.agent === l.agent)?.role}, {l.item.toLowerCase()}</span>
            <p>{l.text}</p>
          </li>
        ))}
      </ol>
      {s.weekly && (
        <>
          <h2>Weekly review</h2>
          <table className="standup-week">
            <thead><tr><th></th><th>This week</th><th>Last week</th></tr></thead>
            <tbody>
              <tr><td>Cases opened</td><td>{s.weekly.this_week.opened}</td><td>{s.weekly.last_week.opened}</td></tr>
              <tr><td>Cases closed</td><td>{s.weekly.this_week.closed}</td><td>{s.weekly.last_week.closed}</td></tr>
              <tr><td>Closed as noise</td><td>{s.weekly.this_week.noise}</td><td>{s.weekly.last_week.noise}</td></tr>
              <tr><td>Hours to close (median)</td><td>{s.weekly.this_week.median_hours_to_close}</td><td>{s.weekly.last_week.median_hours_to_close}</td></tr>
            </tbody>
          </table>
        </>
      )}
      <h2>Improvements log</h2>
      <p className="standup-meta">Small, reversible changes ship and are logged with an undo. Bigger ones wait for Ike&apos;s yes.</p>
      <ul className="standup-log">
        {log.slice(0, 30).map((x, i) => (
          <li key={i}>
            <b>{x.text}</b>
            <span>{x.by}, {when(x.at)}: {x.why}. {x.size}, {x.status}.</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

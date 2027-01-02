'use client';
/**
 * The voice test: every agent's own open source voice, reading the most urgent live case. Press
 * Play on a row to hear one agent, Play all to hear the whole team, or Test every case to check
 * that every line of every open case can be voiced on this device. Failures are reported to Themba.
 */
import { useEffect, useRef, useState } from 'react';
import { getLive } from '@/lib/live';
import { AGENT_VOICES, ENGINE, type AgentVoice } from '@/lib/voices';
import { loadTts, onTts, synth, ttsState, ttsSupported } from '@/lib/tts';
import { chunks, clipCount, loadClips, speakLines, stopSpeaking, unlockSpeech } from '@/lib/voice';
import type { Soc, SocCase } from '@/lib/types';

const rank: Record<string, number> = { critical: 0, high: 1, medium: 2 };

/** What each agent says about the case: its own line on the case when it has one, else a line in
 * its role built from the case's own facts. */
export function lineFor(a: AgentVoice, c: SocCase | null): string {
  const own = c?.thread?.find((t) => t.agent === a.agent)?.text;
  if (own && a.agent !== 'Zanele') return `I'm ${a.agent}, ${a.role.toLowerCase()}. ${own}`;
  if (!c) return `I'm ${a.agent}, ${a.role.toLowerCase()} on the Threat City desk.`;
  const t = c.title;
  const sev = c.severity;
  const lines: Record<string, string> = {
    Thandi: `I'm Thandi, the SOC lead. ${t}. Case ${c.id} is open, rated ${sev}.`,
    Lerato: `I'm Lerato, threat intel. I watch the news and advisory feeds for any report on ${t}, South Africa first.`,
    Sipho: `I'm Sipho, the feed engineer. I pulled the public feed behind case ${c.id} on the last refresh.`,
    Pieter: `I'm Pieter, the data engineer. I mapped the feed entry for this case into one record, so every agent reads the same fields.`,
    Riaan: `I'm Riaan, enrichment. I place what can be placed, and never finer than the data allows. This case is listed as ${c.place}.`,
    Craig: `I'm Craig, detection. I hold each finding against its baseline before I call a spike.`,
    Michelle: `I'm Michelle, behaviour. I look for the same addresses doing more than one thing.`,
    Kagiso: `I'm Kagiso, triage. I rated case ${c.id} ${sev}.`,
    Bongani: `I'm Bongani. I check what this case means for South African organisations first.`,
    Johan: `I'm Johan, containment. ${c.playbook?.steps?.[0] ?? 'I attach the first step to contain each open case.'}`,
    Zanele: `I'm Zanele, case manager. Case ${c.id} is at ${c.queue_state ?? c.state}${c.tier ? `, level ${c.tier.slice(1)}` : ''}.`,
    Mandla: `I'm Mandla. I check every finding against its source before anything is built on it.`,
    Sarah: `I'm Sarah. I read every line on this case back against its source before it goes on air.`,
    Tumelo: `I'm Tumelo, pipeline health. If a source behind this case stops answering, I open a health case.`,
    Themba: `I'm Themba, the help desk. I check the pages and the data every fifteen minutes, and fix what is safe to fix.`,
  };
  return lines[a.agent] ?? `I'm ${a.agent}.`;
}

type Row = { state: 'idle' | 'making' | 'playing' | 'ok' | 'failed'; note?: string };

export default function VoiceTest() {
  const [soc, setSoc] = useState<Soc | null>(null);
  const [eng, setEng] = useState(ttsState());
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [sweep, setSweep] = useState<string | null>(null);
  const player = useRef<HTMLAudioElement | null>(null);
  // Known only in the browser, so the first render matches the server's.
  const [supported, setSupported] = useState(true);
  const [premade, setPremade] = useState(0);
  useEffect(() => {
    setSupported(ttsSupported());
    loadClips().then(() => setPremade(clipCount()));
    getLive<Soc>('/data/soc.json', 'soc.json').then(setSoc).catch(() => undefined);
    return onTts(() => setEng(ttsState()));
  }, []);
  useEffect(() => () => stopSpeaking(), []);
  const open = (soc?.cases ?? []).filter((c) => c.state !== 'Closed').sort((a, b) => (rank[a.severity] ?? 9) - (rank[b.severity] ?? 9));
  const top = open[0] ?? null;
  const set = (agent: string, r: Row) => setRows((x) => ({ ...x, [agent]: r }));

  const play = async (a: AgentVoice) => {
    unlockSpeech();
    stopSpeaking();
    const text = lineFor(a, top);
    set(a.agent, { state: 'making' });
    const t0 = performance.now();
    try {
      const url = await synth(text, a.agent);
      const made = (performance.now() - t0) / 1000;
      const el = player.current ?? (player.current = new Audio());
      el.src = url;
      set(a.agent, { state: 'playing', note: `made in ${made.toFixed(1)} s` });
      el.onended = () => set(a.agent, { state: 'ok', note: `made in ${made.toFixed(1)} s, ${el.duration.toFixed(1)} s of speech` });
      await el.play();
    } catch (e) {
      set(a.agent, { state: 'failed', note: String((e as Error).message ?? e).slice(0, 120) });
    }
  };

  const playAll = () => {
    unlockSpeech();
    speakLines(
      AGENT_VOICES.map((a) => ({ text: lineFor(a, top), voice: a.key, agent: a.agent })),
      (_l, _v, agent) => agent && set(agent, { state: 'playing' }),
      () => undefined,
    );
  };

  // Every line of every open case, voiced in its agent's voice without playing: the count shows
  // whether the reader can get through all of them, not just the first case.
  const testAll = async () => {
    loadTts();
    const lines = open.flatMap((c) => (c.thread ?? []).map((t) => ({ c: c.id, agent: t.agent, text: t.text })));
    let ok = 0;
    const bad: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      setSweep(`Voicing line ${i + 1} of ${lines.length} (case ${lines[i].c}, ${lines[i].agent})`);
      try {
        for (const part of chunks(lines[i].text)) await synth(part, lines[i].agent);
        ok++;
      } catch {
        bad.push(`${lines[i].c} ${lines[i].agent}`);
      }
    }
    const msg = `${ok} of ${lines.length} lines across ${open.length} open cases voiced on this device${bad.length ? `. Failed: ${bad.slice(0, 5).join(', ')}` : '.'}`;
    setSweep(msg);
    if (bad.length) window.dispatchEvent(new CustomEvent('tc-report', { detail: `Voice check: ${bad.length} of ${lines.length} case lines failed to voice` }));
  };

  const status = !supported
    ? "This browser cannot run the voice model, so the desk uses the browser's own voice here."
    : eng.state === 'idle'
      ? `The voices load the first time you press Play: about ${ENGINE.download_mb} MB, once, then kept by your browser.`
      : eng.state === 'loading'
        ? `Loading the voice model: ${Math.round(eng.progress * 100)}%`
        : eng.state === 'ready'
          ? 'The voice model is ready on this device.'
          : `The voice model could not run here (${eng.failure}). The desk falls back to the browser's own voice.`;

  return (
    <section className="vt" aria-label="Voice test">
      <h2>Agent voices</h2>
      <p className="vt-sub">
        Each agent has its own voice from {ENGINE.name} ({ENGINE.licence}), made {ENGINE.runs}: no key, no account and no cost per line. The South African accented voice models we found are licensed for non-commercial use only, so the voices are British and American English, taught to say South African names, places and words the way South Africans say them.
      </p>
      <p className="vt-status" role="status">{status}</p>
      <p className="vt-status">{premade ? `${premade} lines are pre-made with Kokoro and the South African word list, so phones play them as small files with no download of the model.` : 'No pre-made clips yet, so every line is made on this device.'}</p>
      <p className="vt-case">{top ? `Reading case ${top.id}: ${top.title} (${top.severity}).` : 'Waiting for the live cases.'}</p>
      <div className="vt-actions">
        <button className="btn btn-primary" onClick={playAll}>Play all</button>
        <button
          className="btn btn-ghost"
          disabled={!top?.thread?.length}
          onClick={() => {
            unlockSpeech();
            if (top) speakLines((top.thread ?? []).map((t) => ({ text: t.text, voice: t.agent, agent: t.agent })), () => undefined, () => undefined);
          }}
        >
          Play the case as phones hear it
        </button>
        <button className="btn btn-ghost" onClick={testAll} disabled={!open.length}>Test every case</button>
        <button className="btn btn-ghost" onClick={() => { stopSpeaking(); player.current?.pause(); }}>Stop</button>
      </div>
      {sweep && <p className="vt-status">{sweep}</p>}
      <ul className="vt-list">
        {AGENT_VOICES.map((a) => {
          const r = rows[a.agent] ?? { state: 'idle' };
          return (
            <li key={a.agent} className={`vt-${r.state}`}>
              <button className="btn btn-ghost vt-play" onClick={() => play(a)} aria-label={`Play ${a.agent}'s voice`}>
                {r.state === 'making' ? '…' : r.state === 'playing' ? '■' : '▶'}
              </button>
              <div>
                <b>{a.agent}</b> <span>{a.role}</span>
                <small>{a.voice}: {a.why}{r.note ? `. ${r.note}` : ''}{r.state === 'failed' ? ' (failed)' : ''}</small>
              </div>
            </li>
          );
        })}
      </ul>
      <style>{`.vt{display:grid;gap:8px}.vt h2{margin:0}.vt-sub,.vt-case{margin:0;font-size:14px;opacity:.85}.vt-status{margin:0;font-size:14px}.vt-actions{display:flex;gap:8px;flex-wrap:wrap}.vt-actions .btn{min-height:44px}.vt-list{list-style:none;margin:0;padding:0;display:grid;gap:6px}.vt-list li{display:flex;gap:10px;align-items:center;padding:6px 8px;border:1px solid var(--edge,rgba(255,255,255,.14));border-radius:8px}.vt-list li div{display:grid}.vt-list small{opacity:.75}.vt-play{min-width:44px;min-height:44px}.vt-playing{border-color:var(--amber,#ffb84d)!important}.vt-failed{border-color:#d9534f!important}`}</style>
    </section>
  );
}

'use client';

import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KIND_LABEL, SEVERITY_COLOR, SEVERITY_LABEL, place, safeSourceUrl } from '@/lib/events';
import { asAgent, briefingPlaces, cardScript, introScript, outroScript, segmentCues } from '@/lib/narration';
import type { Kev, Latest, Soc, ThreatEvent } from '@/lib/types';
import AgentRail from './AgentRail';
import { type Cue, loadClips, narrationSupported, playSting, speakLines, stopSpeaking, unlockSpeech } from '@/lib/voice';

type Props = {
  data: Latest;
  kev: Kev | null;
  events: ThreatEvent[];
  headline: ThreatEvent[];
  selected: ThreatEvent | null;
  onSelect: (id: string | null) => void;
  onZoom: (id: string) => void;
  rundownOpen: boolean;
  setRundownOpen: (v: boolean) => void;
  soc: Soc | null;
  onAgent: (agent: string) => void;
};

function Icon({ name }: { name: 'play' | 'pause' | 'prev' | 'next' | 'sound' | 'mute' | 'list' }) {
  const p = {
    play: 'M8 5v14l11-7z',
    pause: 'M7 5h4v14H7zM13 5h4v14h-4z',
    prev: 'M6 5h2v14H6zM20 5v14L9 12z',
    next: 'M16 5h2v14h-2zM4 5v14l11-7z',
    sound: 'M4 9v6h4l5 5V4L8 9H4zm12.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z',
    mute: 'M4 9v6h4l5 5V4L8 9H4zm12.6 3 2.7-2.7-1.4-1.4-2.7 2.7-2.7-2.7-1.4 1.4 2.7 2.7-2.7 2.7 1.4 1.4 2.7-2.7 2.7 2.7 1.4-1.4z',
    list: 'M4 6h16v2H4zM4 11h16v2H4zM4 16h16v2H4z',
  }[name];
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden focusable="false">
      <path d={p} fill="currentColor" />
    </svg>
  );
}

/** Full width "breaking news" sweep when the page opens. */
function BreakingIntro({ count, onWatch, onDone }: { count: number; onWatch: () => void; onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, 5200);
    return () => clearTimeout(t);
  }, [onDone]);
  return (
    <section className="bk-intro" aria-label="Breaking news">
      <div className="bk-band">
        <div className="bk-slab">BREAKING</div>
        <div className="bk-copy">
          <b>Top {count} priority threats this intelligence cycle</b>
          <span>Live from Johannesburg, refreshed every 15 minutes from open threat intelligence.</span>
        </div>
      </div>
      <button className="btn btn-primary bk-watch" onClick={onWatch}>
        <Icon name="sound" /> Play the live briefing with sound
      </button>
    </section>
  );
}

function AnchorDesk({
  on,
  speaking,
  caption,
  who,
  supported,
  onToggle,
  rail,
}: {
  on: boolean;
  speaking: boolean;
  caption: string;
  who: string;
  supported: boolean;
  onToggle: () => void;
  rail: ReactNode;
}) {
  return (
    <aside className={`anchor ${on ? 'anchor-on' : ''}`} aria-label="Briefing desk">
      <div className="anchor-head">
        <div className={`anchor-mark ${speaking ? 'talking' : ''}`} aria-hidden>
          M
        </div>
        <div className="anchor-who">
          <b>Martin Obi</b>
          <small>Threat intelligence briefing</small>
        </div>
        <div className={`wave ${speaking ? 'wave-on' : ''}`} aria-hidden>
          {Array.from({ length: 5 }, (_, i) => (
            <i key={i} style={{ animationDelay: `${i * 0.11}s` }} />
          ))}
        </div>
      </div>
      {supported ? (
        <button className={`btn ${on ? 'btn-ghost' : 'btn-primary'} anchor-btn`} onClick={onToggle} aria-pressed={on}>
          <Icon name={on ? 'mute' : 'sound'} /> {on ? 'Mute briefing' : 'Play the live briefing'}
        </button>
      ) : (
        <p className="anchor-note">This browser cannot play audio. Captions only.</p>
      )}
      <p className="caption" aria-live="polite">
        {caption && who && <b className="cap-who">{who}</b>}
        {caption || (on ? '' : 'Press play for a narrated briefing on the priority threats as they come in.')}
      </p>
      {rail}
    </aside>
  );
}

function Rundown({
  items,
  current,
  onPick,
  onClose,
}: {
  items: ThreatEvent[];
  current: number;
  onPick: (i: number) => void;
  onClose: () => void;
}) {
  return (
    <section className="rundown" aria-label="Priority queue">
      <header>
        <span className="live-dot" /> <b>Priority queue</b>
        <button className="x" onClick={onClose} aria-label="Close priority queue">
          ×
        </button>
      </header>
      <ol>
        {items.map((e, i) => (
          <li key={e.id}>
            <button className={`rd-row ${i === current ? 'on' : ''}`} onClick={() => onPick(i)}>
              <span className="rd-n">{i + 1}</span>
              <span className="rd-text">
                <b>{e.title}</b>
                <small>
                  {KIND_LABEL[e.kind]}, {place(e)}
                </small>
              </span>
              <span className={`sev sev-${e.severity}`} style={{ ['--sev' as string]: SEVERITY_COLOR[e.severity] }}>
                {SEVERITY_LABEL[e.severity]}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

export default function Broadcast({ data, kev, events, headline, selected, onSelect, onZoom, rundownOpen, setRundownOpen, soc, onAgent }: Props) {
  const [intro, setIntro] = useState(true);
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [hover, setHover] = useState(false);
  const [narrate, setNarrate] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [caption, setCaption] = useState('');
  const [speaker, setSpeaker] = useState<string | null>(null);
  const [who, setWho] = useState('');
  const [supported, setSupported] = useState(true);
  const narrateRef = useRef(false);
  const timers = useRef<number[]>([]);
  const selfPick = useRef<string | null>(null);
  const current = useRef(0);
  const lastCard = useRef<string | null>(null);

  const at = useMemo(() => new Date(data.generated_at), [data.generated_at]);
  const updatedAt = useMemo(
    () =>
      new Intl.DateTimeFormat('en-ZA', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Africa/Johannesburg' }).format(
        new Date(events.reduce((t, e) => (e.observed_at > t ? e.observed_at : t), data.generated_at)),
      ),
    [events, data.generated_at],
  );
  useEffect(() => {
    setSupported(narrationSupported());
    loadClips();
  }, []);
  useEffect(() => () => stopSpeaking(), []);

  const clearTimers = () => {
    timers.current.forEach((t) => clearTimeout(t));
    timers.current = [];
  };
  const later = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  };

  const say = useCallback((lines: Cue[], done: () => void) => {
    setSpeaking(true);
    speakLines(
      lines,
      (line, voice, agent) => {
        setSpeaker(agent ?? null);
        setWho(agent ? (voice === 'analyst' ? `${agent}, read by Martin` : agent) : voice === 'analyst' ? 'Martin' : '');
        setCaption(line);
      },
      () => {
        setSpeaking(false);
        setSpeaker(null);
        done();
      },
    );
  }, []);

  const readStory = useCallback(
    (i: number) => {
      if (!narrateRef.current || !headline[i]) return;
      const e = headline[i];
      setIdx(i);
      current.current = i;
      selfPick.current = e.id;
      lastCard.current = null;
      // "We'll take you straight to each location": city events drop into the street map.
      if (!e.global && e.lat != null && e.lng != null) onZoom(e.id);
      else onSelect(e.id);
      say(segmentCues(e, i + 1, at), () => {
        if (!narrateRef.current) return;
        later(() => {
          if (!narrateRef.current) return;
          if (i + 1 < headline.length) readStory(i + 1);
          else
            say(asAgent(outroScript()), () => {
              setCaption('');
            });
        }, 900);
      });
    },
    [headline, onSelect, onZoom, say, at],
  );

  const startNarration = useCallback(() => {
    setIntro(false);
    narrateRef.current = true;
    setNarrate(true);
    setPlaying(false);
    clearTimers();
    setCaption('Going live from Johannesburg.');
    unlockSpeech();
    playSting().then(() => {
      if (!narrateRef.current) return;
      say(asAgent(introScript(data, headline.length, new Date(), undefined, briefingPlaces(events))), () => later(() => readStory(0), 500));
    });
  }, [data, events, headline.length, readStory, say]);

  const stopNarration = useCallback(() => {
    narrateRef.current = false;
    setNarrate(false);
    setSpeaking(false);
    setSpeaker(null);
    setCaption('');
    clearTimers();
    stopSpeaking();
    setPlaying(true);
  }, []);

  // Read the card aloud when the visitor picks something themselves while narration is on.
  useEffect(() => {
    if (!selected) return;
    if (selected.id === selfPick.current || selected.id === lastCard.current) return;
    selfPick.current = null;
    lastCard.current = selected.id;
    if (!narrateRef.current) return;
    clearTimers();
    // Read the visitor's pick, then carry on with the rest of the queue.
    say(asAgent(cardScript(selected, at), 'Triage agent'), () => {
      if (!narrateRef.current) return;
      later(() => {
        if (!narrateRef.current) return;
        const n = current.current + 1;
        if (n < headline.length) readStory(n);
        else say(asAgent(outroScript()), () => setCaption(''));
      }, 900);
    });
  }, [selected, say, at, headline.length, readStory]);

  // Silent cycling of the lower third when narration is off.
  useEffect(() => {
    if (narrate || !playing || hover || selected || intro || headline.length < 2) return;
    const t = setInterval(() => setIdx((n) => (n + 1) % headline.length), 9000);
    return () => clearInterval(t);
  }, [narrate, playing, hover, selected, intro, headline.length]);

  const go = (i: number) => {
    const n = (i + headline.length) % headline.length;
    if (narrateRef.current) {
      clearTimers();
      readStory(n);
    } else setIdx(n);
  };

  const feed = useMemo(() => {
    const items = events.map((e) => ({ id: e.id, sev: e.severity, text: e.title, where: place(e) }));
    const have = new Set(events.map((e) => e.cve).filter(Boolean));
    for (const v of kev?.latest ?? []) {
      if (have.has(v.cve)) continue;
      const name = v.product.toLowerCase().startsWith(v.vendor.toLowerCase()) ? v.product : `${v.vendor} ${v.product}`;
      items.push({ id: '', sev: v.ransomware ? 'critical' : 'high', text: `${name} added to CISA known exploited catalogue`, where: v.cve });
    }
    return items;
  }, [events, kev]);

  if (!headline.length) return null;
  const cur = headline[Math.min(idx, headline.length - 1)];
  const lead = idx === 0 && cur.severity === 'critical' ? 'BREAKING' : cur.severity === 'critical' ? 'Critical' : cur.severity === 'high' ? 'High priority' : 'Advisory';
  const target = cur.precision === 'city' && cur.city ? cur.city : cur.country;
  const url = safeSourceUrl(cur.source_url);
  const kase = soc?.cases.find((c) => c.event_id === cur.id && c.state !== 'Closed') ?? null;

  return (
    <>
      {intro && <BreakingIntro count={headline.length} onWatch={startNarration} onDone={() => setIntro(false)} />}

      <AnchorDesk
        on={narrate}
        speaking={speaking}
        caption={caption}
        who={who}
        supported={supported}
        onToggle={narrate ? stopNarration : startNarration}
        rail={soc && <AgentRail soc={soc} speaking={speaker} owner={kase?.owner ?? null} onPick={onAgent} />}
      />

      {rundownOpen && (
        <Rundown
          items={headline}
          current={idx}
          onPick={(i) => {
            setRundownOpen(false);
            go(i);
            if (!narrateRef.current) onSelect(headline[i].id);
          }}
          onClose={() => setRundownOpen(false)}
        />
      )}

      <section
        className={`lower ${intro ? 'lower-wait' : ''}`}
        aria-label="Live threat headlines"
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        onFocus={() => setHover(true)}
        onBlur={() => setHover(false)}
      >
        <div className="lt-main" style={{ ['--sev' as string]: SEVERITY_COLOR[cur.severity] }}>
          <div key={`slab-${cur.id}`} className={`lt-slab lt-${cur.severity}${lead === 'BREAKING' ? ' is-breaking' : ''}`}>
            {lead}
          </div>
          <div className="lt-count">
            <b>{idx + 1}</b>/{headline.length}
          </div>
          <button key={cur.id} className="lt-story" onClick={() => onSelect(cur.id)} title="Locate on the globe">
            <b>{cur.title}</b>
            <span>
              {cur.new && <em className="lt-new">New</em>}
              {KIND_LABEL[cur.kind]}, {place(cur)}
            </span>
            {kase && (
              <span className="lt-case">
                {kase.id}: {kase.owner} accountable, {kase.state.toLowerCase()}
              </span>
            )}
          </button>
          <div className="lt-actions">
            <button className="btn btn-primary" onClick={() => (cur.global ? onSelect(cur.id) : onZoom(cur.id))}>
              {cur.global ? 'Show global view' : `Fly in to ${target}`}
            </button>
            {url && (
              <a className="btn btn-ghost" href={url} target="_blank" rel="noopener noreferrer">
                View intel source <svg className="ext" viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M4.5 2.5h5v5M9.5 2.5 3 9" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>
              </a>
            )}
          </div>
          <div className="lt-ctrl" role="group" aria-label="Headline controls">
            <button onClick={() => go(idx - 1)} aria-label="Previous threat">
              <Icon name="prev" />
            </button>
            {!narrate && (
              <button onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause rotation' : 'Resume rotation'}>
                <Icon name={playing ? 'pause' : 'play'} />
              </button>
            )}
            <button onClick={() => go(idx + 1)} aria-label="Next threat">
              <Icon name="next" />
            </button>
            <button
              onClick={() => setRundownOpen(!rundownOpen)}
              aria-label="Show the priority queue"
              aria-pressed={rundownOpen}
            >
              <Icon name="list" />
            </button>
          </div>
        </div>
        <Crawl feed={feed} onSelect={onSelect} updated={updatedAt} />
      </section>
    </>
  );
}

function Crawl({
  feed,
  onSelect,
  updated,
}: {
  feed: { id: string; sev: string; text: string; where: string }[];
  onSelect: (id: string | null) => void;
  updated: string;
}) {
  const [paused, setPaused] = useState(false);
  const row = (k: string, hidden: boolean) =>
    feed.map((f, i) => (
      <button
        key={`${k}-${i}`}
        className="crawl-item"
        tabIndex={hidden || !f.id ? -1 : 0}
        aria-hidden={hidden || undefined}
        onClick={() => f.id && onSelect(f.id)}
        disabled={!f.id}
      >
        <i className={`crawl-dot crawl-${f.sev}`} />
        <b>{f.text}</b>
        <span>{f.where}</span>
      </button>
    ));
  return (
    <div className="lt-crawl">
      <div className="crawl-label">
        <span className="live-dot" /> Threat feed
        <time className="crawl-time num">Updated {updated}</time>
      </div>
      <div className="crawl-track">
        <div className={`crawl-move ${paused ? 'paused' : ''}`} style={{ animationDuration: `${Math.max(60, feed.length * 6)}s` }}>
          {row('a', false)}
          {row('b', true)}
        </div>
      </div>
      <button className="crawl-pause" onClick={() => setPaused((p) => !p)} aria-label={paused ? 'Resume the feed' : 'Pause the feed'}>
        <Icon name={paused ? 'play' : 'pause'} />
      </button>
    </div>
  );
}

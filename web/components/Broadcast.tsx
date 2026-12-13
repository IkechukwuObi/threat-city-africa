"use client";

import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  KIND_LABEL,
  SEVERITY_COLOR,
  SEVERITY_LABEL,
  place,
  safeSourceUrl,
} from "@/lib/events";
import { cardScript, storyScript } from "@/lib/narration";
import {
  type DeskCue,
  LOOP_AGAIN,
  LOOP_END,
  LOOP_FRESH,
  agentOf,
  anchorCues,
  deskIntro,
  segmentCues,
} from "@/lib/desk";
import type {
  Desk,
  DeskSegment,
  Kev,
  Latest,
  Soc,
  ThreatEvent,
} from "@/lib/types";
import AgentRail from "./AgentRail";
import StreamText from "./StreamText";
import {
  type Cue,
  loadClips,
  narrationSupported,
  playSting,
  speakLines,
  stopSpeaking,
  unlockSpeech,
} from "@/lib/voice";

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
  desk: Desk | null;
  onAgent: (agent: string) => void;
};

function Icon({
  name,
}: {
  name: "play" | "pause" | "prev" | "next" | "sound" | "mute" | "list";
}) {
  const p = {
    play: "M8 5v14l11-7z",
    pause: "M7 5h4v14H7zM13 5h4v14h-4z",
    prev: "M6 5h2v14H6zM20 5v14L9 12z",
    next: "M16 5h2v14h-2zM4 5v14l11-7z",
    sound:
      "M4 9v6h4l5 5V4L8 9H4zm12.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z",
    mute: "M4 9v6h4l5 5V4L8 9H4zm12.6 3 2.7-2.7-1.4-1.4-2.7 2.7-2.7-2.7-1.4 1.4 2.7 2.7-2.7 2.7 1.4 1.4 2.7-2.7 2.7 2.7 1.4-1.4z",
    list: "M4 6h16v2H4zM4 11h16v2H4zM4 16h16v2H4z",
  }[name];
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      aria-hidden
      focusable="false"
    >
      <path d={p} fill="currentColor" />
    </svg>
  );
}

/** Full width "breaking news" sweep when the page opens. */
function BreakingIntro({
  count,
  onWatch,
  onDone,
}: {
  count: number;
  onWatch: () => void;
  onDone: () => void;
}) {
  useEffect(() => {
    const t = setTimeout(onDone, 5200);
    return () => clearTimeout(t);
  }, [onDone]);
  return (
    <section className="bk-intro" aria-label="Breaking news">
      <span className="bk-slab">BREAKING</span>
      <b className="bk-copy">{count} items on the live desk</b>
      <button className="btn btn-primary bk-watch" onClick={onWatch}>
        <Icon name="sound" /> Listen
      </button>
      <button className="bk-close" onClick={onDone} aria-label="Dismiss">
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      </button>
    </section>
  );
}

type Item = {
  seg: DeskSegment;
  event: ThreatEvent | null;
};

/** The running order: the pipeline's desk when it has loaded, else the headline findings. */
function buildQueue(
  desk: Desk | null,
  events: ThreatEvent[],
  headline: ThreatEvent[],
  at: Date,
): Item[] {
  const byId = new Map(events.map((e) => [e.id, e]));
  if (desk?.segments.length) {
    return desk.segments.map((seg) => ({
      seg,
      event: seg.event_id ? (byId.get(seg.event_id) ?? null) : null,
    }));
  }
  return headline.map((e, i) => ({
    event: e,
    seg: {
      id: e.id,
      kind: "finding",
      event_id: e.id,
      severity:
        e.severity === "critical" || e.severity === "high"
          ? e.severity
          : "medium",
      title: e.title,
      place: place(e),
      lines: storyScript(e, i + 1, at).map((text) => ({
        agent: "anchor",
        text,
        cite: safeSourceUrl(e.source_url)
          ? { label: e.source_name, url: e.source_url }
          : undefined,
      })),
    },
  }));
}

/** How sure Indaba is that a story is South African, in plain words. */
const SA_TAG: Record<string, string> = {
  certain: "South African authority",
  high: "Names South Africa",
  low: "South African outlet, South Africa not named",
  none: "International",
};

function newsLine(seg: DeskSegment): string {
  return `${seg.outlet}, ${SA_TAG[seg.sa_confidence ?? (seg.sa ? "high" : "none")]}`;
}

function AnchorDesk({
  on,
  speaking,
  caption,
  who,
  role,
  cite,
  notes,
  supported,
  onToggle,
  rail,
  open,
  onOpen,
}: {
  open: boolean;
  onOpen: (open: boolean) => void;
  on: boolean;
  speaking: boolean;
  caption: string;
  who: string;
  role: string;
  cite: { label: string; url: string } | null;
  notes: string[];
  supported: boolean;
  onToggle: () => void;
  rail: ReactNode;
}) {
  const link = cite && safeSourceUrl(cite.url);
  // Closed, the desk is one slim bar so the map stays clear; it opens on Listen or on request.
  if (!open) {
    return (
      <aside
        className={`anchor anchor-pill ${on ? "anchor-on" : ""}`}
        aria-label="Live desk"
      >
        <div className={`anchor-mark ${speaking ? "talking" : ""}`} aria-hidden>
          {(who || "Threat City")[0]}
        </div>
        <button
          className="pill-open"
          onClick={() => onOpen(true)}
          aria-expanded={false}
        >
          <b>{on && who ? who : "Live desk"}</b>
          <small>
            {on
              ? caption || "Going live from Johannesburg."
              : "SOC agents on shift, tap to open"}
          </small>
        </button>
        {supported && (
          <button
            className={`btn ${on ? "btn-ghost" : "btn-primary"} pill-listen`}
            onClick={onToggle}
            aria-pressed={on}
          >
            <Icon name={on ? "pause" : "sound"} /> {on ? "Pause" : "Listen"}
          </button>
        )}
      </aside>
    );
  }
  return (
    <aside className={`anchor ${on ? "anchor-on" : ""}`} aria-label="Live desk">
      <div className="anchor-head">
        <div className={`anchor-mark ${speaking ? "talking" : ""}`} aria-hidden>
          {(who || "Threat City")[0]}
        </div>
        <div className="anchor-who">
          <b>{who || "Threat City desk"}</b>
          <small>{role || "Live SOC intelligence feed, 24/7"}</small>
        </div>
        <div className={`wave ${speaking ? "wave-on" : ""}`} aria-hidden>
          {Array.from({ length: 5 }, (_, i) => (
            <i key={i} style={{ animationDelay: `${i * 0.11}s` }} />
          ))}
        </div>
        <button
          className="anchor-hide"
          onClick={() => onOpen(false)}
          aria-expanded={true}
          aria-label="Collapse the live desk"
        >
          <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
            <path
              d="M3 7.5 6 4.5l3 3"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            />
          </svg>
        </button>
      </div>
      {supported ? (
        <button
          className={`btn ${on ? "btn-ghost" : "btn-primary"} anchor-btn`}
          onClick={onToggle}
          aria-pressed={on}
        >
          <Icon name={on ? "pause" : "sound"} />{" "}
          {on ? "Pause the desk" : "Listen to the live desk"}
        </button>
      ) : (
        <p className="anchor-note">
          This browser cannot play audio. Captions only.
        </p>
      )}
      {caption && notes.length > 0 && (
        <div className="notes" aria-label={`${who} working notes`}>
          <small>Working notes, written this refresh</small>
          {notes.map((n, i) => (
            <StreamText
              key={`${caption}-${i}`}
              className="note"
              text={n}
              cps={70}
            />
          ))}
        </div>
      )}
      <p className="caption" aria-live="polite">
        {caption ? (
          <StreamText text={caption} />
        ) : on ? (
          ""
        ) : (
          "Press listen for the live desk: each agent speaks to its own evidence, around the clock."
        )}
      </p>
      {caption && link && (
        <a
          className="cap-cite"
          href={link}
          target="_blank"
          rel="noopener noreferrer"
        >
          Evidence: {cite.label}
        </a>
      )}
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
  items: Item[];
  current: number;
  onPick: (i: number) => void;
  onClose: () => void;
}) {
  return (
    <section className="rundown" aria-label="Desk queue">
      <header>
        <span className="live-dot" /> <b>Desk queue</b>
        <button
          className="x"
          onClick={onClose}
          aria-label="Close the desk queue"
        >
          ×
        </button>
      </header>
      <ol>
        {items.map(({ seg, event }, i) => (
          <li key={seg.id}>
            <button
              className={`rd-row ${i === current ? "on" : ""}`}
              onClick={() => onPick(i)}
            >
              <span className="rd-n">{i + 1}</span>
              <span className="rd-text">
                <b>{seg.title}</b>
                <small>
                  {seg.kind === "news"
                    ? newsLine(seg)
                    : `${event ? KIND_LABEL[event.kind] : "Finding"}, ${seg.place}`}
                </small>
              </span>
              <span
                className={`sev sev-${seg.severity}`}
                style={{ ["--sev" as string]: SEVERITY_COLOR[seg.severity] }}
              >
                {seg.kind === "news"
                  ? seg.sa
                    ? "South Africa"
                    : "News"
                  : SEVERITY_LABEL[seg.severity]}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

export default function Broadcast({
  data,
  kev,
  events,
  headline,
  selected,
  onSelect,
  onZoom,
  rundownOpen,
  setRundownOpen,
  soc,
  desk,
  onAgent,
}: Props) {
  const at = useMemo(() => new Date(data.generated_at), [data.generated_at]);
  const queue = useMemo(
    () => buildQueue(desk, events, headline, at),
    [desk, events, headline, at],
  );
  const [intro, setIntro] = useState(true);
  const [deskOpen, setDeskOpen] = useState(false);
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [hover, setHover] = useState(false);
  const [narrate, setNarrate] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [caption, setCaption] = useState("");
  const [speaker, setSpeaker] = useState<string | null>(null);
  const [who, setWho] = useState("");
  const [role, setRole] = useState("");
  const [cite, setCite] = useState<{ label: string; url: string } | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [supported, setSupported] = useState(true);
  const narrateRef = useRef(false);
  const timers = useRef<number[]>([]);
  const selfPick = useRef<string | null>(null);
  const current = useRef(0);
  const lastCard = useRef<string | null>(null);
  // The loop reads the newest queue when it comes round, so fresh data joins without a restart.
  const queueRef = useRef(queue);
  const playedStamp = useRef<string | null>(null);
  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);
  const deskRef = useRef(desk);
  useEffect(() => {
    deskRef.current = desk;
  }, [desk]);

  const updatedAt = useMemo(
    () =>
      new Intl.DateTimeFormat("en-ZA", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "Africa/Johannesburg",
      }).format(new Date(desk?.generated_at ?? data.generated_at)),
    [desk, data.generated_at],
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
      (line, voice, agent, cue) => {
        const a = agentOf(voice, deskRef.current);
        setSpeaker(agent ?? a.name);
        setWho(agent ?? a.name);
        setRole(a.role);
        setCite(cue && typeof cue !== "string" && cue.cite ? cue.cite : null);
        setNotes(cue && typeof cue !== "string" && cue.notes ? cue.notes : []);
        setCaption(line);
      },
      () => {
        setSpeaking(false);
        setSpeaker(null);
        done();
      },
    );
  }, []);

  const readItem = useCallback(
    (i: number) => {
      const q = queueRef.current;
      if (!narrateRef.current || !q[i]) return;
      const { seg, event } = q[i];
      setIdx(i);
      current.current = i;
      lastCard.current = null;
      if (event) {
        selfPick.current = event.id;
        // Located findings fly in; the rest show the global view.
        if (!event.global && event.lat != null && event.lng != null)
          onZoom(event.id);
        else onSelect(event.id);
      }
      say(segmentCues(seg, deskRef.current), () => {
        if (!narrateRef.current) return;
        later(() => {
          if (!narrateRef.current) return;
          if (i + 1 < queueRef.current.length) {
            readItem(i + 1);
            return;
          }
          // End of the queue: sign off, then go round again with whatever is newest.
          const stamp = deskRef.current?.generated_at ?? null;
          const fresh = stamp !== playedStamp.current;
          playedStamp.current = stamp;
          // Qiniso reports what it checked before air, then the anchor goes round again.
          const audit = deskRef.current?.audit?.line;
          const tally: DeskCue[] = audit
            ? [
                {
                  text: audit.text,
                  voice: "auditor",
                  agent: agentOf("auditor", deskRef.current).name,
                },
              ]
            : [];
          say(
            [
              ...tally,
              ...anchorCues([LOOP_END, fresh ? LOOP_FRESH : LOOP_AGAIN]),
            ],
            () => later(() => readItem(0), 700),
          );
        }, 700);
      });
    },
    [onSelect, onZoom, say],
  );

  const startNarration = useCallback(() => {
    setIntro(false);
    narrateRef.current = true;
    setNarrate(true);
    setPlaying(false);
    clearTimers();
    setCaption("Going live from Johannesburg.");
    setNotes([]);
    unlockSpeech();
    playedStamp.current = deskRef.current?.generated_at ?? null;
    playSting().then(() => {
      if (!narrateRef.current) return;
      const opening = deskRef.current ? deskIntro(data, deskRef.current) : [];
      say(anchorCues(opening), () => later(() => readItem(0), 500));
    });
  }, [data, readItem, say]);

  const stopNarration = useCallback(() => {
    narrateRef.current = false;
    setNarrate(false);
    setSpeaking(false);
    setSpeaker(null);
    setWho("");
    setRole("");
    setCaption("");
    setNotes([]);
    setCite(null);
    clearTimers();
    stopSpeaking();
    setPlaying(true);
  }, []);

  // When the visitor picks something themselves while the desk is on, Khetha reads its card,
  // then the desk carries on from where it was.
  useEffect(() => {
    if (!selected) return;
    if (selected.id === selfPick.current || selected.id === lastCard.current)
      return;
    selfPick.current = null;
    lastCard.current = selected.id;
    if (!narrateRef.current) return;
    clearTimers();
    const url = safeSourceUrl(selected.source_url);
    const cues: DeskCue[] = cardScript(selected, at).map((text) => ({
      text,
      voice: "sentinel",
      agent: "Khetha",
      cite: url ? { label: selected.source_name, url } : undefined,
    }));
    say(cues, () => {
      if (!narrateRef.current) return;
      later(
        () =>
          narrateRef.current &&
          readItem(
            (current.current + 1) % Math.max(1, queueRef.current.length),
          ),
        700,
      );
    });
  }, [selected, say, at, readItem]);

  // Silent cycling of the lower third when the desk is not speaking.
  useEffect(() => {
    if (narrate || !playing || hover || selected || intro || queue.length < 2)
      return;
    const t = setInterval(() => setIdx((n) => (n + 1) % queue.length), 9000);
    return () => clearInterval(t);
  }, [narrate, playing, hover, selected, intro, queue.length]);

  const go = (i: number) => {
    const n = (i + queue.length) % queue.length;
    if (narrateRef.current) {
      clearTimers();
      readItem(n);
    } else setIdx(n);
  };

  const feed = useMemo(() => {
    const items = events.map((e) => ({
      id: e.id,
      sev: e.severity as string,
      text: e.title,
      where: place(e),
      href: "",
      sa: e.iso2 === "ZA" || e.kind === "home",
    }));
    for (const s of desk?.segments ?? []) {
      if (s.kind === "news" && s.url)
        items.push({
          id: "",
          sev: s.sa ? "high" : "medium",
          text: s.title,
          where: s.outlet ?? "",
          href: s.url,
          sa: !!s.sa,
        });
    }
    const have = new Set(events.map((e) => e.cve).filter(Boolean));
    for (const v of kev?.latest ?? []) {
      if (have.has(v.cve)) continue;
      const name = v.product.toLowerCase().startsWith(v.vendor.toLowerCase())
        ? v.product
        : `${v.vendor} ${v.product}`;
      items.push({
        id: "",
        sev: v.ransomware ? "critical" : "high",
        text: `${name} added to CISA known exploited catalogue`,
        where: v.cve,
        href: /^CVE-\d{4}-\d{4,}$/.test(v.cve) ? `https://nvd.nist.gov/vuln/detail/${v.cve}` : "",
        sa: false,
      });
    }
    // South Africa first: home findings and South African stories lead the crawl.
    return [...items.filter((x) => x.sa), ...items.filter((x) => !x.sa)];
  }, [events, kev, desk]);

  if (!queue.length) return null;
  const cur = queue[Math.min(idx, queue.length - 1)];
  const { seg, event } = cur;
  const news = seg.kind === "news";
  const lead = news
    ? seg.official
      ? "Official notice"
      : seg.sa
        ? "South Africa"
        : "Cyber news"
    : seg.severity === "critical"
      ? "BREAKING"
      : seg.severity === "high"
        ? "High priority"
        : "Advisory";
  const target = event
    ? event.precision === "city" && event.city
      ? event.city
      : event.country
    : null;
  const url = safeSourceUrl(
    news
      ? (seg.url ?? "")
      : (event?.source_url ?? seg.lines.find((l) => l.cite)?.cite?.url ?? ""),
  );
  const kase = event
    ? (soc?.cases.find(
        (c) => c.event_id === event.id && c.state !== "Closed",
      ) ?? null)
    : null;
  const sevColor = news
    ? SEVERITY_COLOR[seg.sa ? "high" : "medium"]
    : SEVERITY_COLOR[seg.severity];

  return (
    <>
      {intro && (
        <BreakingIntro
          count={queue.length}
          onWatch={startNarration}
          onDone={() => setIntro(false)}
        />
      )}

      <div className={`desk-col ${narrate ? "is-on" : ""}`}>
        <AnchorDesk
          on={narrate}
          speaking={speaking}
          caption={caption}
          notes={notes}
          who={who}
          role={role}
          cite={cite}
          supported={supported}
          onToggle={narrate ? stopNarration : startNarration}
          open={deskOpen}
          onOpen={setDeskOpen}
          rail={
            soc && (
              <AgentRail
                soc={soc}
                speaking={speaker}
                owner={kase?.owner ?? null}
                onPick={onAgent}
              />
            )
          }
        />

        {rundownOpen && (
          <Rundown
            items={queue}
            current={idx}
            onPick={(i) => {
              setRundownOpen(false);
              go(i);
              const ev = queue[i].event;
              if (!narrateRef.current && ev) onSelect(ev.id);
            }}
            onClose={() => setRundownOpen(false)}
          />
        )}
      </div>

      <section
        className="lower"
        aria-label="Live desk headlines"
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        onFocus={() => setHover(true)}
        onBlur={() => setHover(false)}
      >
        <div className="lt-main" style={{ ["--sev" as string]: sevColor }}>
          <div
            key={`slab-${seg.id}`}
            className={`lt-slab lt-${news ? "news" : seg.severity}${lead === "BREAKING" ? " is-breaking" : ""}`}
          >
            {lead}
          </div>
          <div className="lt-count">
            <b>{idx + 1}</b>/{queue.length}
          </div>
          <button
            key={seg.id}
            className="lt-story"
            onClick={() => event && onSelect(event.id)}
            title={event ? "Locate on the globe" : seg.title}
          >
            <b>{seg.title}</b>
            <span>
              {event?.new && <em className="lt-new">New</em>}
              {news
                ? newsLine(seg)
                : `${event ? KIND_LABEL[event.kind] : "Finding"}, ${seg.place}`}
            </span>
            {kase && (
              <span className="lt-case">
                {kase.id}: {kase.owner} accountable, {kase.state.toLowerCase()}
              </span>
            )}
          </button>
          <div className="lt-actions">
            {event && (
              <button
                className="btn btn-primary"
                onClick={() =>
                  event.global ? onSelect(event.id) : onZoom(event.id)
                }
              >
                {event.global ? "Show global view" : `Fly in to ${target}`}
              </button>
            )}
            {url && (
              <a
                className={`btn ${event ? "btn-ghost" : "btn-primary"}`}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {news ? "Read the report" : "View intel source"}{" "}
                <svg
                  className="ext"
                  viewBox="0 0 12 12"
                  width="11"
                  height="11"
                  aria-hidden="true"
                >
                  <path
                    d="M4.5 2.5h5v5M9.5 2.5 3 9"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.4"
                  />
                </svg>
              </a>
            )}
          </div>
          <div className="lt-ctrl" role="group" aria-label="Desk controls">
            <button onClick={() => go(idx - 1)} aria-label="Previous item">
              <Icon name="prev" />
            </button>
            {!narrate && (
              <button
                onClick={() => setPlaying((p) => !p)}
                aria-label={playing ? "Pause rotation" : "Resume rotation"}
              >
                <Icon name={playing ? "pause" : "play"} />
              </button>
            )}
            <button onClick={() => go(idx + 1)} aria-label="Next item">
              <Icon name="next" />
            </button>
            <button
              onClick={() => setRundownOpen(!rundownOpen)}
              aria-label="Show the desk queue"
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
  feed: {
    id: string;
    sev: string;
    text: string;
    where: string;
    href: string;
  }[];
  onSelect: (id: string | null) => void;
  updated: string;
}) {
  const [paused, setPaused] = useState(false);
  const row = (k: string, hidden: boolean) =>
    feed.map((f, i) => {
      // News links come from the outlets the pipeline reads; any other https link falls back to the allow list.
      const href = f.href && (safeSourceUrl(f.href) || (/^https:\/\//.test(f.href) ? f.href : null));
      const inner = (
        <>
          <i className={`crawl-dot crawl-${f.sev}`} />
          <b>{f.text}</b>
          <span>{f.where}</span>
        </>
      );
      return href ? (
        <a
          key={`${k}-${i}`}
          className="crawl-item"
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          tabIndex={hidden ? -1 : 0}
          aria-hidden={hidden || undefined}
        >
          {inner}
        </a>
      ) : (
        <button
          key={`${k}-${i}`}
          className="crawl-item"
          tabIndex={hidden || !f.id ? -1 : 0}
          aria-hidden={hidden || undefined}
          onClick={() => f.id && onSelect(f.id)}
          disabled={!f.id}
        >
          {inner}
        </button>
      );
    });
  return (
    <div className="lt-crawl">
      <div className="crawl-label">
        <span className="live-dot" /> Threat feed
        <time className="crawl-time num">Updated {updated}</time>
      </div>
      <div className="crawl-track">
        <div
          className={`crawl-move ${paused ? "paused" : ""}`}
          style={{ animationDuration: `${Math.max(60, feed.length * 6)}s` }}
        >
          {row("a", false)}
          {row("b", true)}
        </div>
      </div>
      <button
        className="crawl-pause"
        onClick={() => setPaused((p) => !p)}
        aria-label={paused ? "Resume the feed" : "Pause the feed"}
      >
        <Icon name={paused ? "play" : "pause"} />
      </button>
    </div>
  );
}

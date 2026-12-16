"use client";

import { useEffect, useRef, useState } from "react";
import type { Latest, Soc, ThreatEvent } from "../lib/types";

const BEAT_MS = 4600;
/** The loader is the pipeline itself: each beat is a stage, and its agent carries the data along the line. */
const STAGES = [
  { label: "Pull", agent: "Vuna", doing: "is pulling tonight's feeds" },
  { label: "Clean", agent: "Pieter", doing: "is turning raw rows into one format" },
  { label: "Place", agent: "Ndawo", doing: "is placing addresses on the map" },
  { label: "Check", agent: "Buza", doing: "is checking every line against its source" },
  { label: "Brief", agent: "Izwi", doing: "is writing the brief for the desk" },
];
const EXIT_MS = 700;

type NewsFile = { items?: { title: string; outlet?: string; published?: string; sa?: boolean }[] } | null;

/** One line whose words arrive one after another. */
function Words({ text, start = 0 }: { text: string; start?: number }) {
  return (
    <>
      {text.split(" ").map((w, i) => (
        <span key={`${w}-${i}`} className="iw" style={{ animationDelay: `${start + i * 55}ms` }}>
          {w}{" "}
        </span>
      ))}
    </>
  );
}

/** The opening titles over the live city map. Every figure and headline comes from the latest
 * refresh, so the intro changes as the data does. The text sits in a see-through panel in the lower
 * left, away from the middle where the alerts land. Pause, skip, a loader and a fade into the desk. */
export default function IntroOverlay({
  data,
  soc,
  events,
  news,
  onDone,
}: {
  data: Latest;
  soc: Soc | null;
  events: ThreatEvent[];
  news?: NewsFile;
  onDone: () => void;
}) {
  const n = (v: number) => v.toLocaleString("en-ZA");
  const za = events.find((e) => e.id === "home-za");
  const towns = (za?.towns ?? [])
    .filter((t) => t.n >= 3 && t.province !== "Western Cape")
    .slice(0, 3)
    .map((t) => t.town);
  const open = (soc?.cases ?? []).filter((c) => c.state !== "Closed");
  const urgent = open.filter((c) => c.severity === "critical" || c.severity === "high");
  // Today's headlines: the newest news first (South African stories ahead), then the top open case.
  const heads = [...(news?.items ?? [])]
    .sort((a, b) => Number(!!b.sa) - Number(!!a.sa) || +new Date(b.published ?? 0) - +new Date(a.published ?? 0))
    .slice(0, 2)
    .map((x) => `${x.outlet ?? "News"}: ${x.title}`);
  if (urgent[0]) heads.push(`Desk: ${urgent[0].title}`);
  const beats: { kicker: string; title: string; line: string; list?: string[] }[] = [
    {
      kicker: "Johannesburg, live",
      title: "Threat City Africa",
      line: "A security operations centre run by AI agents, working from real public threat feeds.",
    },
    {
      kicker: "What a SOC does",
      title: "Watch, decide, act",
      line: "A SOC watches for attacks, decides which ones matter and says what to do. Here the agents do the watching and the first call, and a person signs off.",
    },
    {
      kicker: "Tonight's feeds",
      title: `${n(data.totals.sources)} addresses`,
      line: `Listed for attacks on the public feeds, from ${n(data.totals.countries)} countries. ${n(data.totals.za_sources)} are in South Africa${towns.length ? `, most in ${towns.join(", ")} (approximate, ISP location)` : ""}.`,
    },
    ...(heads.length
      ? [{ kicker: "Latest headlines", title: "On the desk now", line: "From the news feeds and the case queue, refreshed every 15 minutes.", list: heads }]
      : []),
    {
      kicker: "The desk",
      title: `${n(open.length)} cases open`,
      line: `${urgent.length ? `${n(urgent.length)} critical or high. ` : ""}Agents triage, Buza checks every line, and Martin signs off.`,
    },
  ];
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const left = useRef(BEAT_MS);
  const started = useRef(0);
  const leave = () => {
    if (leaving) return;
    setLeaving(true);
    window.setTimeout(onDone, EXIT_MS);
  };
  useEffect(() => {
    if (paused || leaving) return;
    started.current = performance.now();
    const t = window.setTimeout(() => {
      left.current = BEAT_MS;
      if (i >= beats.length - 1) leave();
      else setI(i + 1);
    }, left.current);
    return () => {
      clearTimeout(t);
      left.current = Math.max(400, left.current - (performance.now() - started.current));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i, paused, leaving]);
  const b = beats[i];
  const pct = Math.round(((i + 1) / beats.length) * 100);
  return (
    <div className={`intro-titles ${leaving ? "leaving" : ""}`} aria-live="polite">
      <div className="intro-card" key={i}>
        <p className="intro-kicker">{b.kicker}</p>
        <h2 className="intro-title"><Words text={b.title} /></h2>
        <p className="intro-line"><Words text={b.line} start={220} /></p>
        {b.list && (
          <ul className="intro-list">
            {b.list.map((h, k) => (
              <li key={h} style={{ animationDelay: `${500 + k * 260}ms` }}>{h}</li>
            ))}
          </ul>
        )}
      </div>
      <div className="intro-bar">
        <div className={`intro-pipe ${paused ? "paused" : ""}`} aria-hidden>
          {beats.map((x, k) => {
            const st = STAGES[k % STAGES.length];
            return (
              <div key={x.kicker} className={`ip-node ${k < i ? "done" : k === i ? "now" : ""}`}>
                {k > 0 && (
                  <span className="ip-line">
                    {k === i && <><i /><i /><i /></>}
                  </span>
                )}
                <span className="ip-dot">{k === i ? st.agent.slice(0, 2) : ""}</span>
                <span className="ip-label">{st.label}</span>
              </div>
            );
          })}
        </div>
        <span className="intro-loading">
          {leaving ? "Handing over to the SOC desk" : `${STAGES[i % STAGES.length].agent} ${STAGES[i % STAGES.length].doing}`}
        </span>
        <button className="btn btn-ghost" onClick={() => setPaused((p) => !p)} aria-pressed={paused}>
          {paused ? "Play" : "Pause"}
        </button>
        <button className="btn btn-primary" onClick={leave} autoFocus>
          Skip to the SOC desk
        </button>
      </div>
    </div>
  );
}

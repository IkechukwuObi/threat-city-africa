"use client";

import { useEffect, useRef, useState } from "react";
import type { Latest, Soc, ThreatEvent } from "../lib/types";

const BEAT_MS = 4200;

/** The opening titles over the live city map: five short beats built from today's real numbers,
 * with a pause and a skip. Nothing here is scripted data: every figure comes from the feeds. */
export default function IntroOverlay({
  data,
  soc,
  events,
  onDone,
}: {
  data: Latest;
  soc: Soc | null;
  events: ThreatEvent[];
  onDone: () => void;
}) {
  const n = (v: number) => v.toLocaleString("en-ZA");
  const za = events.find((e) => e.id === "home-za");
  const towns = (za?.towns ?? [])
    .filter((t) => t.n >= 3 && t.province !== "Western Cape")
    .slice(0, 3)
    .map((t) => t.town);
  const open = (soc?.cases ?? []).filter((c) => c.state !== "Closed");
  const urgent = open.filter((c) => c.severity === "critical" || c.severity === "high").length;
  const beats: { kicker: string; title: string; line: string }[] = [
    {
      kicker: "Johannesburg, live",
      title: "Threat City Africa",
      line: "A security operations centre run by AI agents, working from real public threat feeds.",
    },
    {
      kicker: "Tonight's feeds",
      title: `${n(data.totals.sources)} addresses`,
      line: `Listed for attacks on the public feeds, from ${n(data.totals.countries)} countries.`,
    },
    {
      kicker: "South Africa",
      title: `${n(data.totals.za_sources)} at home`,
      line: towns.length
        ? `DB-IP places the most in ${towns.join(", ")}. Town locations are approximate.`
        : "DB-IP places each by its internet provider's town, which is approximate.",
    },
    {
      kicker: "The desk",
      title: `${n(open.length)} cases open`,
      line: `${urgent ? `${n(urgent)} of them critical or high. ` : ""}Agents triage, Buza checks every line, and a person signs off.`,
    },
    {
      kicker: "Next",
      title: "The SOC desk",
      line: "Open a case to hear the team brief it, or come back to the city map at any time.",
    },
  ];
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const left = useRef(BEAT_MS);
  const started = useRef(0);
  useEffect(() => {
    if (paused) return;
    started.current = performance.now();
    const t = window.setTimeout(() => {
      left.current = BEAT_MS;
      if (i >= beats.length - 1) onDone();
      else setI(i + 1);
    }, left.current);
    return () => {
      clearTimeout(t);
      left.current = Math.max(400, left.current - (performance.now() - started.current));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i, paused]);
  const b = beats[i];
  return (
    <div className="intro-titles" aria-live="polite">
      <div className="intro-card" key={i}>
        <p className="intro-kicker">{b.kicker}</p>
        <h2 className="intro-title">{b.title}</h2>
        <p className="intro-line">{b.line}</p>
      </div>
      <div className="intro-bar">
        <ol className="intro-steps" aria-label={`Part ${i + 1} of ${beats.length}`}>
          {beats.map((x, k) => (
            <li
              key={x.kicker}
              className={k < i ? "done" : k === i ? (paused ? "now paused" : "now") : ""}
              style={k === i ? { animationDuration: `${BEAT_MS}ms` } : undefined}
            />
          ))}
        </ol>
        <button className="btn btn-ghost" onClick={() => setPaused((p) => !p)} aria-pressed={paused}>
          {paused ? "Play" : "Pause"}
        </button>
        <button className="btn btn-primary" onClick={onDone} autoFocus>
          Skip to the SOC desk
        </button>
      </div>
    </div>
  );
}

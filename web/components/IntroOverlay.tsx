"use client";

import { useEffect, useRef, useState } from "react";
import type { Latest, Soc, ThreatEvent } from "../lib/types";
import WaterPipe from "./WaterPipe";

const BEAT_MS = 4600;
const EXIT_MS = 700;

type NewsFile = { items?: { title: string; outlet?: string; published?: string; sa?: boolean }[] } | null;

/** One line whose words arrive one after another. */
function Words({ text, start = 0 }: { text: string; start?: number }) {
  return (
    <>
      {text.split(" ").map((w, i) => (
        <span key={`${w}-${i}`} className="iw" data-delay={start + i * 70}>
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
  cityName = "Johannesburg",
}: {
  data: Latest;
  soc: Soc | null;
  events: ThreatEvent[];
  news?: NewsFile;
  onDone: () => void;
  /** Today's intro city, which changes daily. */
  cityName?: string;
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
  const beats: { kicker: string; title: string; line: string; list?: string[]; stage: string; agent: string; doing: string }[] = [
    {
      kicker: `${cityName}, live`,
      title: "Threat City Africa",
      line: "A security operations centre run by AI agents, working from real public threat feeds.",
      stage: "Start", agent: "Thandi", doing: "is opening tonight's briefing",
    },
    {
      kicker: "What a SOC does",
      title: "Watch, decide, act",
      line: "A SOC watches for attacks, decides which ones matter and says what to do. Here the agents do the watching and the first call, and a person signs off.",
      stage: "The SOC", agent: "Zanele", doing: "is lining up the case queue",
    },
    {
      kicker: "Tonight's feeds",
      title: `${n(data.totals.sources)} addresses`,
      line: `Listed for attacks on the public feeds, from ${n(data.totals.countries)} countries. ${n(data.totals.za_sources)} are in South Africa${towns.length ? `, most in ${towns.join(", ")} (approximate, ISP location)` : ""}.`,
      stage: "Feeds", agent: "Sipho", doing: "has pulled tonight's feeds and Riaan has placed them",
    },
    ...(heads.length
      ? [{ kicker: "Latest headlines", title: "On the desk now", line: "From the news feeds and the case queue, refreshed every 15 minutes.", list: heads, stage: "News", agent: "Lerato", doing: "is reading the latest headlines" }]
      : []),
    {
      kicker: "The desk",
      title: `${n(open.length)} cases open`,
      line: `${urgent.length ? `${n(urgent.length)} critical or high. ` : ""}Agents triage, Mandla checks every line, and Martin signs off.`,
      stage: "Desk", agent: "Mandla", doing: "is checking every line before the desk opens",
    },
  ];
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  // Water position along the pipe, 0 to 1, advanced each frame; title k shows while the water runs
  // from stage k to stage k + 1, so each stage lights exactly when its title arrives.
  const progress = useRef(0);
  const clock = useRef({ beat: 0, into: 0, last: 0 });
  const leave = () => {
    if (leaving) return;
    setLeaving(true);
    const wrap = root.current?.closest(".intro") as HTMLElement | null;
    // Fade and lift the whole intro away to reveal the desk (Web Animations, so it always runs).
    wrap?.animate([{ opacity: 1, transform: "scale(1)", filter: "blur(0)" }, { opacity: 0, transform: "scale(1.06)", filter: "blur(6px)" }], { duration: EXIT_MS, easing: "ease-in", fill: "forwards" });
    window.setTimeout(onDone, EXIT_MS);
  };
  useEffect(() => {
    let raf = 0;
    const tick = (now: number) => {
      const c = clock.current;
      if (!c.last) c.last = now;
      const dt = now - c.last;
      c.last = now;
      if (!paused && !leaving) {
        c.into += dt;
        if (c.into >= BEAT_MS) {
          c.into = 0;
          if (c.beat >= beats.length - 1) { progress.current = 1; leave(); }
          else {
            c.beat += 1;
            const next = c.beat;
            // The old title eases up and out, then the new one rises in: no hard cut between beats.
            const out = card.current?.animate(
              [{ opacity: 1, transform: "translateY(0)", filter: "blur(0)" }, { opacity: 0, transform: "translateY(-14px)", filter: "blur(4px)" }],
              { duration: 420, easing: "cubic-bezier(.4,0,.6,1)", fill: "forwards" },
            );
            if (out) out.onfinish = () => setI(next);
            else setI(next);
          }
        }
      }
      if (!leaving) progress.current = (c.beat + Math.min(1, c.into / BEAT_MS)) / beats.length;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused, leaving]);
  // Words rise in softly, one after another, each time a title arrives.
  useEffect(() => {
    const el = card.current;
    if (!el) return;
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const rise = calm ? 6 : 16;
    el.querySelectorAll<HTMLElement>(".iw, .intro-kicker, .intro-list li").forEach((w, k) => {
      const delay = Number(w.dataset.delay ?? (w.classList.contains("intro-kicker") ? 0 : 600 + k * 90));
      w.animate(
        [
          { opacity: 0, transform: `translateY(${rise}px)`, filter: "blur(5px)" },
          { opacity: 1, transform: "translateY(0)", filter: "blur(0)" },
        ],
        { duration: 820, delay, easing: "cubic-bezier(.16,1,.3,1)", fill: "backwards" },
      );
    });
  }, [i]);
  const b = beats[i];
  return (
    <div ref={root} className="intro-titles" aria-live="polite">
      <div ref={card} className="intro-card" key={i}>
        <p className="intro-kicker">{b.kicker}</p>
        <h2 className="intro-title"><Words text={b.title} /></h2>
        <p className="intro-line"><Words text={b.line} start={220} /></p>
        {b.list && (
          <ul className="intro-list">
            {b.list.map((h, k) => (
              <li key={h}>{h}</li>
            ))}
          </ul>
        )}
      </div>
      <div className="intro-bar">
        <WaterPipe progressRef={progress} done={leaving} />
        <span className="intro-loading">
          {leaving ? "The desk is live" : `${b.agent} ${b.doing}`}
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

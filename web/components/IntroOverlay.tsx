"use client";

import { useEffect, useRef, useState } from "react";
import type { Latest, Soc, ThreatEvent } from "../lib/types";
import WaterPipe from "./WaterPipe";
import { unlockSpeech } from "../lib/voice";

/** Morning, afternoon or tonight, by the clock in South Africa. */
function partOfDay(): string {
  const h = Number(new Intl.DateTimeFormat("en-ZA", { hour: "numeric", hourCycle: "h23", timeZone: "Africa/Johannesburg" }).format(new Date()));
  return h < 12 ? "this morning" : h < 17 ? "this afternoon" : "tonight";
}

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
  const when = partOfDay();
  const beats: { id: string; kicker: string; title: string; line: string; list?: string[]; stage: string; agent: string; doing: string }[] = [
    {
      id: "welcome",
      kicker: `${cityName}, live`,
      title: "Threat City Africa",
      line: "South Africa's live cyber newsroom: who is being hacked or scammed, and what it means for you.",
      stage: "Start", agent: "Thandi", doing: `is opening ${when}'s news`,
    },
    {
      id: "how",
      kicker: "How it works",
      title: "Spot, check, explain",
      line: "A team of AI agents spots attacks and scams as they are reported, checks them, and explains them in plain words. A person signs off the big calls.",
      stage: "The team", agent: "Zanele", doing: "is lining up the stories",
    },
    {
      id: "attacks",
      kicker: "Attacks right now",
      title: `${n(data.totals.za_sources)} in South Africa`,
      line: `Computers in South Africa seen attacking others on public blocklists${towns.length ? `, most near ${towns.join(", ")}` : ""}. Out of ${n(data.totals.sources)} seen worldwide today.`,
      stage: "Attacks", agent: "Sipho", doing: "is checking today's attack lists",
    },
    ...(heads.length
      ? [{ id: "story", kicker: "Latest headlines", title: "In the news now", line: "From South African and world news, updated every 15 minutes.", list: heads, stage: "News", agent: "Lerato", doing: "is reading the latest headlines" }]
      : []),
    {
      id: "close",
      kicker: "The newsroom",
      title: `${n(open.length)} stories open`,
      line: `${urgent.length ? `${n(urgent.length)} of them serious. ` : ""}Every story is checked twice before it goes out.`,
      stage: "Desk", agent: "Mandla", doing: "is checking every story",
    },
  ];
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  // Phones play no sound until a tap. "Start the tour" is that tap: Thandi then says the welcome
  // over the map, and the titles wait for her before they hand over to the desk and the tour.
  const [narrated, setNarrated] = useState(false);
  const narratedRef = useRef(false);
  narratedRef.current = narrated;
  const start = () => {
    if (narrated) return;
    unlockSpeech();
    setNarrated(true);
    window.dispatchEvent(new Event("tc-intro-start"));
  };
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
      if (!paused && !leaving && !narratedRef.current) {
        c.into += dt;
        if (c.into >= BEAT_MS) {
          c.into = 0;
          if (c.beat >= beats.length - 1) {
            // While Thandi is talking, the last title stays up until she hands over.
            if (!narratedRef.current) { progress.current = 1; leave(); }
          }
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
  // While Thandi talks, the titles follow her: each line she starts brings up the title it is about,
  // so what you read is what you hear (Ike, 24 Dec: the intro and its titles did not sync).
  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      let k = beats.findIndex((b) => b.id === id);
      if (k < 0 && id === "story") k = beats.findIndex((b) => b.id === "attacks");
      if (k < 0 || k === clock.current.beat) return;
      clock.current.beat = k;
      clock.current.into = 0;
      const out = card.current?.animate(
        [{ opacity: 1, transform: "translateY(0)", filter: "blur(0)" }, { opacity: 0, transform: "translateY(-14px)", filter: "blur(4px)" }],
        { duration: 320, easing: "cubic-bezier(.4,0,.6,1)", fill: "forwards" },
      );
      if (out) out.onfinish = () => setI(k);
      else setI(k);
    };
    window.addEventListener("tc-intro-line", on);
    return () => window.removeEventListener("tc-intro-line", on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [beats.length]);
  // Thandi has said "let me show you around": fade into the desk, where the tour starts.
  useEffect(() => {
    const go = () => leave();
    window.addEventListener("tc-intro-finish", go);
    return () => window.removeEventListener("tc-intro-finish", go);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leaving]);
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
          {leaving ? "The newsroom is live" : narrated ? "Thandi is talking you through it" : `${b.agent} ${b.doing}`}
        </span>
        <button className="btn btn-ghost" onClick={() => setPaused((p) => !p)} aria-pressed={paused}>
          {paused ? "Play" : "Pause"}
        </button>
        {!narrated && (
          <button className="btn btn-primary intro-start" onClick={start} autoFocus>
            <span aria-hidden>&#9654;</span> Start the tour, with sound
          </button>
        )}
        <button className={`btn ${narrated ? "btn-primary" : "btn-ghost"}`} onClick={leave} autoFocus={narrated}>
          Skip to the newsroom
        </button>
      </div>
    </div>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { GUIDE, PAGES, TOUR_LINES, WELCOME, WELCOME_CLOSE } from "@/lib/guide";
import { currentScreen } from "@/lib/screen";
import { armSpeechUnlock, introStoryLine, modelWorthFetching, isCaseReading, isSpeaking, lineBudgetMs, loadClips, playableNow, preloadCues, speakLines, speechUnlocked, stopSpeaking, unlockSpeech } from "@/lib/voice";
import { loadTts } from "@/lib/tts";

/**
 * Thandi, the desk's guide: one small face in the same corner of every page. Tap her and she tells
 * you, out loud, what is on this page right now, from its live facts. She only speaks: no caption
 * or panel ever covers the page. A ring pulses round her while she talks; tap again to stop.
 * On a laptop she also explains the part the pointer rests on; on a phone, the part pressed and held.
 */
// Most specific first: the first selector that contains the pointed part wins.
const EXPLAIN: [string, string | ((el: Element) => string)][] = [
  [".sd-sev", "severity"],
  [".cfo-line", "business"],
  [".sd-lead", "lead"],
  [".sd-tiles button, .sd-tiles > *", (el) => (/buza|fact-checked/i.test(el.textContent ?? "") ? "buza" : "tiles")],
  [".sd-headlines", "headlines"],
  [".ri", "incidents"],
  [".sd-flow", "health"],
  [".cf-stages, .stage-chip", "stages"],
  [".sd-queue", "queue"],
  [".sd-approval, .cf-approval", "human"],
  [".cf-box, .cf-how", "verdict"],
  [".sd-log", "log"],
  [".sd-meta", "mitre"],
  [".sd-thread-head .btn", "story"],
  [".sd-thread-head", "case"],
  [".sd-handover", "handover"],
  [".sd-za", "province"],
  [".sd-map", "map"],
  [".sd-feed, .feed-text", "feed"],
  [".ticker", "news"],
  [".sd-actions", "controls"],
  [".sd-head", "fresh"],
];

/** The parts that get a one line brief as they scroll into view, once per part per visit. */
const BRIEF_PARTS: [string, string][] = [
  [".sd-lead", "lead"],
  [".sd-tiles", "tiles"],
  [".sd-headlines", "headlines"],
  [".ri", "incidents"],
  [".sd-flow", "health"],
  [".sd-queue", "queue"],
  [".cf-stages", "stages"],
  [".sd-approval, .cf-approval", "human"],
  [".sd-log", "log"],
  [".sd-thread-head", "case"],
  [".sd-za", "province"],
  [".sd-map", "map"],
  [".sd-feed", "feed"],
  [".ticker", "news"],
];

/** The section sitting in the middle of the screen: the smallest explained part that covers the
 * screen's centre line, or failing that the one nearest to it. */
function sectionInView(): { id: string; host: Element } | null {
  if (typeof window === "undefined") return null;
  const mid = window.innerHeight / 2;
  let best: { id: string; host: Element; dist: number; area: number } | null = null;
  for (const [sel, key] of EXPLAIN) {
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect();
      if (r.width < 40 || r.height < 16 || r.bottom < 0 || r.top > window.innerHeight) continue;
      if (el.closest(".izwi, .site-menu")) continue;
      const id = typeof key === "function" ? key(el) : key;
      if (!GUIDE.find((g) => g.id === id)) continue;
      const dist = r.top <= mid && r.bottom >= mid ? 0 : Math.min(Math.abs(r.top - mid), Math.abs(r.bottom - mid));
      const area = r.width * r.height;
      if (!best || dist < best.dist || (dist === best.dist && area < best.area)) best = { id, host: el, dist, area };
    }
  }
  return best && best.dist < window.innerHeight * 0.35 ? { id: best.id, host: best.host } : null;
}

/** Sections the visitor has muted this visit. Mute holds for that one section only, and tapping Thandi
 * or holding that section always plays it again (and unmutes it). */
const MUTE_KEY = "tc-izwi-muted";
function mutedSet(): Set<string> {
  try { return new Set(JSON.parse(sessionStorage.getItem(MUTE_KEY) ?? "[]")); } catch { return new Set(); }
}
function setMuted(id: string, on: boolean) {
  const m = mutedSet();
  if (on) m.add(id); else m.delete(id);
  try { sessionStorage.setItem(MUTE_KEY, JSON.stringify([...m])); } catch { /* */ }
}

/** The guided tour, in the order the parts sit on the desk. She scrolls to each part, outlines it,
 * and says its line while it is on screen. The health strip goes part by part. Runs once on the
 * first visit after the welcome, and again whenever the visitor picks Guided tour in the menu. */
const TOUR: { id: string; sel: string }[] = [
  { id: "tiles", sel: ".sd-tiles" },
  { id: "headlines", sel: ".sd-headlines" },
  { id: "incidents", sel: ".ri" },
  { id: "news", sel: ".ticker" },
  { id: "health-feeds", sel: '.sd-flow [data-part="feeds"]' },
  { id: "health-agents", sel: '.sd-flow [data-part="agents"]' },
  { id: "health-checks", sel: '.sd-flow [data-part="checks"]' },
  { id: "lead", sel: ".sd-lead" },
  { id: "queue", sel: ".sd-queue" },
  { id: "fraud", sel: ".sd-fraud" },
  { id: "case", sel: ".sd-thread-head" },
  { id: "log", sel: ".sd-log" },
  { id: "convo", sel: ".sd-convo" },
  { id: "feed", sel: ".sd-feed" },
  { id: "map", sel: ".sd-map" },
  { id: "province", sel: ".sd-za" },
  { id: "handover", sel: ".sd-handover" },
  { id: "closed", sel: "section.sd-closed" },
];
const tourLine = (id: string) => TOUR_LINES.find((t) => t.id === id)?.text ?? GUIDE.find((g) => g.id === id)?.brief;
const TOUR_KEY = "tc-izwi-tour";

function explainFor(t: Element | null): { id: string; host: Element } | null {
  if (!t) return null;
  for (const [sel, key] of EXPLAIN) {
    const h = t.closest(sel);
    if (h) return { id: typeof key === "function" ? key(h) : key, host: h };
  }
  return null;
}


/** Thandi as a small character: headset, bright eyes, a mouth that moves while she talks. */
function IzwiFace() {
  return (
    <svg viewBox="0 0 56 56" aria-hidden>
      <defs>
        <radialGradient id="iz-skin" cx="45%" cy="38%" r="70%">
          <stop offset="0" stopColor="#b57850" />
          <stop offset="1" stopColor="#7a4a2f" />
        </radialGradient>
        <linearGradient id="iz-cloth" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#c4452b" />
          <stop offset="1" stopColor="#f4b942" />
        </linearGradient>
      </defs>
      <circle className="guide-ring" cx="28" cy="28" r="27" fill="#1c1209" stroke="#f4b942" strokeWidth="1.8" />
      {/* shoulders in kitenge cloth */}
      <path d="M7 54c1-11 9-15 21-15s20 4 21 15z" fill="url(#iz-cloth)" />
      <path d="M14 52l4-6 4 6M26 52l4-6 4 6M38 52l4-6 4 6" fill="none" stroke="#fff4e2" strokeWidth="1.1" opacity=".8" />
      <rect x="23.5" y="34" width="9" height="7" rx="3.5" fill="#7a4a2f" />
      {/* hair: a full natural crown */}
      <circle cx="28" cy="13" r="10" fill="#120d0a" />
      <circle cx="19" cy="16" r="6.5" fill="#120d0a" />
      <circle cx="37" cy="16" r="6.5" fill="#120d0a" />
      <circle cx="23" cy="9" r="5.5" fill="#120d0a" />
      <circle cx="33" cy="9" r="5.5" fill="#120d0a" />
      {/* face */}
      <ellipse cx="28" cy="25" rx="10" ry="11.5" fill="url(#iz-skin)" />
      <path d="M18.5 20c3-5.5 16-5.5 19 0c-5-2.2-14-2.2-19 0z" fill="#120d0a" />
      <path d="M21 19.6q2.4-1.4 4.8-.4M30.2 19.2q2.4-1 4.8.4" fill="none" stroke="#120d0a" strokeWidth="1.1" strokeLinecap="round" />
      <ellipse cx="23.2" cy="24.2" rx="1.9" ry="2.1" fill="#fff" />
      <ellipse cx="32.8" cy="24.2" rx="1.9" ry="2.1" fill="#fff" />
      <circle cx="23.5" cy="24.4" r="1" fill="#1a0f08" />
      <circle cx="33.1" cy="24.4" r="1" fill="#1a0f08" />
      <circle cx="23.9" cy="24" r=".35" fill="#fff" />
      <circle cx="33.5" cy="24" r=".35" fill="#fff" />
      <circle cx="21" cy="29" r="2.2" fill="#d9633a" opacity=".28" />
      <circle cx="35" cy="29" r="2.2" fill="#d9633a" opacity=".28" />
      <path d="M28 25.5c-.8 1.6-.8 2.4.4 2.8" fill="none" stroke="#5e3721" strokeWidth=".9" strokeLinecap="round" />
      <ellipse className="guide-mouth" cx="28" cy="31.4" rx="3.4" ry="1.5" fill="#5a1f1f" />
      <path d="M24.6 31c1.2.8 5.6.8 6.8 0" fill="none" stroke="#fff" strokeWidth=".6" opacity=".7" />
      {/* gold headset, mic and earrings */}
      <path d="M16.2 25a11.8 11.8 0 0 1 23.6 0" fill="none" stroke="#f4b942" strokeWidth="2.2" />
      <rect x="13.8" y="22.6" width="3.6" height="7" rx="1.8" fill="#f4b942" />
      <rect x="38.6" y="22.6" width="3.6" height="7" rx="1.8" fill="#f4b942" />
      <path d="M40 29c0 4.6-4.6 7-9.4 7" fill="none" stroke="#f4b942" strokeWidth="1.4" />
      <circle cx="29.8" cy="36" r="1.6" fill="#f4b942" />
      <circle cx="15.5" cy="33" r="1.3" fill="#f4b942" />
      <circle cx="40.5" cy="33" r="1.3" fill="#f4b942" />
    </svg>
  );
}

/** She explains a part on hover once a visit (Ike, 29 Dec: "she talks too much" as the pointer moves).
 * A tap or a press and hold still explains any part again, whenever asked. */
const REPEAT_MS = Number.POSITIVE_INFINITY;
/** And she speaks unasked (on hover or after a scroll) at most once every two minutes. */
const UNASKED_GAP_MS = 2 * 60 * 1000;
let lastUnasked = 0;
const unaskedOk = () => Date.now() - lastUnasked >= UNASKED_GAP_MS;
const IZWI = { voice: "anchor" as const, agent: "Thandi", anyVoice: true };
/** The welcome and the tour are told by the narrator, a Black South African man (Ike, 24 Dec). */
const NARRATOR = { voice: "narrator" as const, agent: "Narrator", anyVoice: true };

export default function Guide() {
  const path = usePathname() ?? "/";
  const [ok, setOk] = useState(false);
  const [touch, setTouch] = useState(false);
  const [speaking, setSpeaking] = useState<string | null>(null);
  const [hello, setHello] = useState(false);
  // The section she is talking about right now, for the "Mute this part" button.
  const [about, setAbout] = useState<{ id: string; label: string } | null>(null);
  const litRef = useRef<Element | null>(null);
  const tourRef = useRef(false);
  const step = useRef(-1);
  const speakingRef = useRef<string | null>(null);
  speakingRef.current = speaking;
  const heard = useRef<Record<string, number>>({});
  // Browsers play no sound until the visitor taps once. Until then, a first-time visitor on the desk
  // sees a clear "Hear the intro" button, so the intro is never missed (Ike, 23 Dec).
  const [needTap, setNeedTap] = useState(false);
  useEffect(() => {
    const look = () => {
      let done = false;
      try { done = sessionStorage.getItem("tc-welcome") === "1"; } catch { /* */ }
      setNeedTap(!done && !speechUnlocked() && !!document.querySelector(".socdesk") && !document.querySelector(".intro-titles"));
    };
    look();
    const id = window.setInterval(look, 700);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const q = window.matchMedia("(min-width: 1000px) and (pointer: fine)");
    const sync = () => {
      setOk(true);
      setTouch(!q.matches);
    };
    sync();
    q.addEventListener("change", sync);
    const disarm = armSpeechUnlock();
    try { heard.current = JSON.parse(sessionStorage.getItem("tc-guide-heard") ?? "{}"); } catch { /* */ }
    // Get the welcome ready before you reach the desk: the clip list and the welcome's own audio,
    // so she starts the moment you arrive instead of loading first.
    preloadCues([{ text: WELCOME.text, ...NARRATOR }, { text: WELCOME_CLOSE.text, ...NARRATOR }]);
    // Today's top story: preload its clip, or, if it has none yet, start the voice model early so the
    // story can still be said in her own voice.
    loadClips().then(() => {
      const story = introStoryLine();
      if (!story) return;
      preloadCues([{ text: story, ...NARRATOR }]);
      if (!playableNow(story, NARRATOR.agent) && modelWorthFetching()) loadTts();
    });
    // The first time on any page this visit, her face pulses once so you can see she is there.
    try {
      if (sessionStorage.getItem("tc-izwi-hello") !== "1") {
        sessionStorage.setItem("tc-izwi-hello", "1");
        setHello(true);
        window.setTimeout(() => setHello(false), 5000);
      }
    } catch { /* */ }
    return () => {
      q.removeEventListener("change", sync);
      disarm();
    };
  }, []);

  // quick: a line written from live facts has no recorded clip, so if the voice model is not on
  // this device yet the device's own voice reads it at once rather than making you wait.
  const unlight = () => {
    litRef.current?.classList.remove("guide-hl", "guide-tour");
    litRef.current = null;
  };
  const speak = (key: string, text: string, quick = false, section?: { id: string; host?: Element | null }, done?: () => void) => {
    setSpeaking(key);
    unlight();
    if (section?.host) { section.host.classList.add("guide-hl"); if (key.startsWith("tour:")) section.host.classList.add("guide-tour"); litRef.current = section.host; }
    const g = section ? GUIDE.find((x) => x.id === section.id) : null;
    setAbout(section && g ? { id: section.id, label: g.label } : null);
    speakLines([{ text, ...(key.startsWith("tour:") ? NARRATOR : IZWI), quick }], () => undefined, () => {
      setSpeaking((k) => {
        if (k !== key) return k;
        unlight();
        setAbout(null);
        return null;
      });
      done?.();
    });
  };
  /** One section, explained in full. Asked for by a tap or a hold, so it plays even if muted. */
  const explainSection = (sec: { id: string; host: Element | null }) => {
    const g = GUIDE.find((x) => x.id === sec.id);
    if (!g) return false;
    setMuted(sec.id, false);
    heard.current[sec.id] = Date.now();
    try { sessionStorage.setItem("tc-guide-heard", JSON.stringify(heard.current)); } catch { /* */ }
    speak(`sec:${sec.id}`, g.text, false, sec);
    return true;
  };

  // Laptop: rest the pointer on a part of the desk and she explains it, once per part.
  useEffect(() => {
    if (!ok || touch) return;
    let timer: number | undefined;
    let lit: Element | null = null;
    const clear = () => {
      window.clearTimeout(timer);
      lit?.classList.remove("guide-hl");
      lit = null;
    };
    const over = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t || t.closest(".izwi")) return clear();
      const hit = explainFor(t);
      if (!hit) return clear();
      if (hit.host === lit) return;
      clear();
      lit = hit.host;
      lit.classList.add("guide-hl");
      if ((hit.id in heard.current && Date.now() - heard.current[hit.id] < REPEAT_MS) || !unaskedOk() || isCaseReading() || !speechUnlocked() || mutedSet().has(hit.id) || tourRef.current) return;
      timer = window.setTimeout(() => {
        if (isCaseReading() || isSpeaking() || !unaskedOk()) return;
        const g = GUIDE.find((x) => x.id === hit.id);
        if (!g) return;
        lastUnasked = Date.now();
        heard.current[hit.id] = Date.now();
        try { sessionStorage.setItem("tc-guide-heard", JSON.stringify(heard.current)); } catch { /* */ }
        speak(hit.id, g.text, false, { id: hit.id, host: null });
      }, 250);
    };
    document.addEventListener("pointerover", over);
    return () => {
      document.removeEventListener("pointerover", over);
      clear();
    };
  }, [ok, touch]);

  // Every device: press and hold a section (its heading or anywhere in it) for about half a second
  // and she explains just that section when you let go.
  useEffect(() => {
    if (!ok) return;
    let timer: number | undefined;
    let start: { x: number; y: number } | null = null;
    let lit: Element | null = null;
    let swallow = false;
    let pending: string | null = null;
    const cancel = () => {
      window.clearTimeout(timer);
      start = null;
    };
    const down = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const t = e.target as Element | null;
      if (!t || t.closest(".izwi, .izwi-mute, input, textarea, select")) return;
      const hit = explainFor(t);
      if (!hit) return;
      start = { x: e.clientX, y: e.clientY };
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        start = null;
        swallow = true;
        lit?.classList.remove("guide-hl");
        lit = hit.host;
        lit.classList.add("guide-hl");
        window.getSelection()?.removeAllRanges();
        if (navigator.vibrate) navigator.vibrate(15);
        pending = hit.id;
        window.setTimeout(() => lit?.classList.remove("guide-hl"), 6000);
      }, 480);
    };
    const lift = () => {
      if (!pending) return;
      // A case being read is never cut off by a hold; the part can be explained once it ends.
      if (isCaseReading()) { pending = null; return; }
      const id = pending;
      const host = lit;
      pending = null;
      unlockSpeech();
      stopTour();
      explainSection({ id, host });
    };
    const move = (e: PointerEvent) => {
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 12) cancel();
    };
    const click = (e: MouseEvent) => {
      if (!swallow) return;
      swallow = false;
      e.preventDefault();
      e.stopPropagation();
    };
    const up = () => {
      cancel();
      lift();
      window.setTimeout(() => (swallow = false), 400);
    };
    const menu = (e: Event) => {
      if (swallow || start) e.preventDefault();
    };
    document.addEventListener("pointerdown", down, { passive: true });
    document.addEventListener("pointermove", move, { passive: true });
    document.addEventListener("pointerup", up);
    document.addEventListener("touchend", lift);
    document.addEventListener("pointercancel", cancel);
    document.addEventListener("click", click, true);
    document.addEventListener("contextmenu", menu);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("touchend", lift);
      document.removeEventListener("pointercancel", cancel);
      document.removeEventListener("click", click, true);
      document.removeEventListener("contextmenu", menu);
      window.clearTimeout(timer);
      lit?.classList.remove("guide-hl");
    };
  }, [ok]);

  const stopTour = () => {
    if (!tourRef.current) return;
    tourRef.current = false;
  };

  // The welcome, once a visit, the moment the desk is on screen and the browser lets sound play
  // (it needs one tap). The welcome goes first: the desk waits for her before it reads anything.
  useEffect(() => {
    if (!ok) return;
    let timer: number | undefined;
    let tries = 0;
    const done = () => { try { return sessionStorage.getItem("tc-welcome") === "1"; } catch { return false; } };
    const go = () => {
      window.clearTimeout(timer);
      if (done()) return;
      // A tap on "Start the tour" over the map lets her talk over the map; otherwise she waits for the desk.
      const overMap = introTapped;
      if (!speechUnlocked() || !document.querySelector(".socdesk") || (!overMap && document.querySelector(".intro"))) {
        // Not on the desk yet (the intro is still on): look again shortly.
        if (++tries < 600) timer = window.setTimeout(go, 250);
        return;
      }
      if (isCaseReading()) {
        if (++tries < 600) timer = window.setTimeout(go, 250);
        return;
      }
      try { sessionStorage.setItem("tc-welcome", "1"); } catch { /* */ }
      // The intro: the welcome, today's top story, and the hand over to the tour. The story is said only
      // in her own voice: when it has no clip yet and the voice model is not loaded, she leaves it out
      // rather than switch to another voice.
      const story = introStoryLine();
      const cues = [WELCOME.text, ...(story && playableNow(story, NARRATOR.agent) ? [story] : []), WELCOME_CLOSE.text];
      setSpeaking("welcome");
      speakLines(cues.map((text) => ({ text, ...NARRATOR })), () => undefined, () => {
        setSpeaking((k) => (k === "welcome" ? null : k));
        // "Come, let me show you around": the map hands over to the desk and the tour starts, every
        // time the welcome plays (it plays once a visit). Before 24 Dec the tour ran once per device,
        // so a returning visitor heard the promise and then nothing.
        window.dispatchEvent(new Event("tc-intro-finish"));
        // Hold the part-by-part briefs back while the map fades, so none starts and gets cut.
        tourRef.current = true;
        startTour(true);
      });
    };
    let introTapped = false;
    const fromIntro = () => { introTapped = true; tries = 0; go(); };
    window.addEventListener("tc-intro-start", fromIntro);
    // The tour runs once ever, after the welcome on the first visit. Any tap, scroll wheel or key
    // ends it at once, and it never comes back.
    const startTour = (force = false) => {
      if (!force) { try { if (localStorage.getItem(TOUR_KEY) === "1") return; } catch { return; } }
      // Only on the desk itself: if the city view is up, wait until the visitor opens the desk,
      // and never over other speech.
      if (currentScreen(window.location.pathname) !== "desk" || isCaseReading() || (!force && isSpeaking()) || document.querySelector(".intro")) {
        if (++tries < 1200) timer = window.setTimeout(() => startTour(force), 1000);
        return;
      }
      if (force) stopSpeaking();
      try { localStorage.setItem(TOUR_KEY, "1"); } catch { /* */ }
      const muted = mutedSet();
      const stops = TOUR.map((t) => ({ id: t.id, host: [...document.querySelectorAll(t.sel)].find((e) => e.getBoundingClientRect().width > 40) ?? null }))
        .filter((x) => x.host && !muted.has(x.id.replace(/^health-.*/, "health")) && tourLine(x.id));
      if (!stops.length) { tourRef.current = false; return; }
      tourRef.current = true;
      const end = () => {
        tourRef.current = false;
        window.removeEventListener("click", cut, true);
        window.removeEventListener("keydown", cut, true);
      };
      // Only a real tap somewhere on the page, or Escape, ends the tour. Scrolling does not: she carries
      // on to the end (Ike, 23 Dec: she stopped halfway).
      const cut = (e: Event) => {
        if ((e.target as Element | null)?.closest?.(".izwi, .izwi-mute")) return;
        // On a phone a thumb lands on the page all the time while scrolling: only a tap on something
        // that does a thing (a button, a link, a case) ends the tour there (Ike, 30 Dec).
        if (e.type === "click" && window.matchMedia("(pointer: coarse)").matches && !(e.target as Element | null)?.closest?.("a, button, [role=button], input, select, textarea, summary")) return;
        if (e.type === "keydown" && (e as KeyboardEvent).key !== "Escape") return;
        if (!tourRef.current) return end();
        end();
        stopSpeaking();
      };
      // The click that picked Guided tour must not end it: listen from the next tick.
      window.setTimeout(() => {
        window.addEventListener("click", cut, true);
        window.addEventListener("keydown", cut, true);
      }, 0);
      let said: string[] = [];
      try { said = JSON.parse(sessionStorage.getItem("tc-brief-said") ?? "[]"); } catch { /* */ }
      const next = (i: number) => {
        if (!tourRef.current) return end();
        if (i >= stops.length) {
          // Finished: back to the top of the desk, where the visitor started, and her closing line.
          const top = document.querySelector(".socdesk");
          top?.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
          step.current = -1;
          speak("tour:end", tourLine("end")!, false, undefined, end);
          return;
        }
        const st = stops[i];
        const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        // Move the screen to the part first, so she is always talking about what you can see.
        st.host!.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
        said.push(st.id.replace(/^health-.*/, "health"));
        try { sessionStorage.setItem("tc-brief-said", JSON.stringify(said)); } catch { /* */ }
        window.setTimeout(() => {
          if (!tourRef.current) return end();
          // The tour never waits on one line for ever: if a line's end never arrives (a phone that
          // drops the clip's end, or a line still being made), she moves on (Ike, 30 Dec: it stopped
          // after the health strip on his phone).
          let moved = false;
          const go = () => { if (moved) return; moved = true; window.clearTimeout(dog); window.setTimeout(() => next(i + 1), 350); };
          const line = tourLine(st.id)!;
          const dog = window.setTimeout(() => { if (tourRef.current && step.current === i) go(); }, lineBudgetMs(line) + 9000);
          step.current = i;
          speak(`tour:${st.id}`, line, false, st, go);
        }, reduce ? 150 : 700);
      };
      next(0);
    };
    const replay = () => { tries = 0; startTour(true); };
    window.addEventListener("tc-tour", replay);
    go();
    window.addEventListener("tc-voice-unlocked", go);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("tc-voice-unlocked", go);
      window.removeEventListener("tc-tour", replay);
      window.removeEventListener("tc-intro-start", fromIntro);
    };
  }, [ok]);

  // Scroll briefs: as a part of the desk settles into view, one short line on what it is, once
  // per part per visit, only after the welcome and never over other speech.
  useEffect(() => {
    if (!ok) return;
    let said: string[] = [];
    try { said = JSON.parse(sessionStorage.getItem("tc-brief-said") ?? "[]"); } catch { /* */ }
    let timer: number | undefined;
    const pick = () => {
      const H = window.innerHeight;
      let best: { id: string; area: number } | null = null;
      for (const [sel, id] of BRIEF_PARTS) {
        if (said.includes(id) || mutedSet().has(id) || !GUIDE.find((g) => g.id === id)?.brief) continue;
        const el = [...document.querySelectorAll(sel)].find((e) => e.getBoundingClientRect().width > 40);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (r.top > H * 0.55 || r.bottom < H * 0.3) continue;
        const shown = Math.min(r.bottom, H) - Math.max(r.top, 0);
        if (shown < Math.min(r.height, H) * 0.6) continue;
        const area = r.width * r.height;
        if (!best || area < best.area) best = { id, area };
      }
      return best?.id ?? null;
    };
    const settle = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        let welcomed = false;
        try { welcomed = sessionStorage.getItem("tc-welcome") === "1"; } catch { /* */ }
        if (!welcomed || !speechUnlocked() || isSpeaking() || isCaseReading() || tourRef.current || !unaskedOk()) return;
        const id = pick();
        if (!id) return;
        lastUnasked = Date.now();
        said.push(id);
        try { sessionStorage.setItem("tc-brief-said", JSON.stringify(said)); } catch { /* */ }
        const host = [...document.querySelectorAll(BRIEF_PARTS.find(([, k]) => k === id)![0])].find((e) => e.getBoundingClientRect().width > 40) ?? null;
        speak(`brief:${id}`, GUIDE.find((x) => x.id === id)!.brief!, false, { id, host });
      }, 900);
    };
    document.addEventListener("scroll", settle, { capture: true, passive: true });
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("scroll", settle, { capture: true });
    };
  }, [ok]);

  if (!ok) return null;

  const tap = () => {
    unlockSpeech();
    stopTour();
    setHello(false);
    // Tapped while she explains a section or this page: stop. Tapped during the welcome, the tour or
    // a scroll brief: she moves straight on to the section in the middle of the screen.
    const k = speakingRef.current;
    if (k === "page" || k?.startsWith("sec:")) {
      stopSpeaking();
      setSpeaking(null);
      setAbout(null);
      unlight();
      return;
    }
    stopSpeaking();
    const sec = sectionInView();
    if (sec && explainSection(sec)) return;
    const id = currentScreen(path);
    // On the City view her brief leads straight into the headlines (Ike, 29 Dec).
    speak("page", (PAGES.find((p) => p.id === id) ?? PAGES[PAGES.length - 1]).text, false, undefined, id === "city" ? () => window.dispatchEvent(new Event("tc-city-brief-done")) : undefined);
  };

  const mute = () => {
    if (!about) return;
    setMuted(about.id, true);
    stopTour();
    stopSpeaking();
    setSpeaking(null);
    setAbout(null);
    unlight();
  };

  const on = speaking === "page" || !!speaking?.startsWith("sec:");
  return (
    <>
      {about && (
        <button type="button" className="izwi-mute" onClick={mute} aria-label={`Mute Thandi on ${about.label.toLowerCase()} only`}>
          Mute this part
        </button>
      )}
      {needTap && (
        <button type="button" className="izwi-start" onClick={() => { unlockSpeech(); setNeedTap(false); }}>
          <span aria-hidden>&#9654;</span> Start the tour, with sound
        </button>
      )}
      <button
        type="button"
        className={`izwi ${speaking ? "izwi-on" : ""} ${hello ? "izwi-hello" : ""}`}
        onClick={tap}
        aria-pressed={on}
        aria-label={on ? "Stop Thandi" : "Thandi: hear about the part in the middle of the screen"}
        title={on ? "Tap to stop" : "Tap me to hear about this part"}
      >
        <span className="izwi-face" aria-hidden>
          <IzwiFace />
        </span>
        <span className="izwi-hint" aria-hidden>Tap me, or hold any part</span>
      </button>
    </>
  );
}

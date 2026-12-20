"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { GUIDE, PAGES, WELCOME } from "@/lib/guide";
import { currentScreen } from "@/lib/screen";
import { armSpeechUnlock, isCaseReading, isSpeaking, preloadCues, speakLines, speechUnlocked, stopSpeaking, unlockSpeech } from "@/lib/voice";

/**
 * Izwi, the desk's guide: one small face in the same corner of every page. Tap her and she tells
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

function explainFor(t: Element | null): { id: string; host: Element } | null {
  if (!t) return null;
  for (const [sel, key] of EXPLAIN) {
    const h = t.closest(sel);
    if (h) return { id: typeof key === "function" ? key(h) : key, host: h };
  }
  return null;
}


/** Izwi as a small character: headset, bright eyes, a mouth that moves while she talks. */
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

/** After this long she may explain the same part again on hover. */
const REPEAT_MS = 30 * 60 * 1000;
const IZWI = { voice: "anchor" as const, agent: "Izwi", anyVoice: true };

export default function Guide() {
  const path = usePathname() ?? "/";
  const [ok, setOk] = useState(false);
  const [touch, setTouch] = useState(false);
  const [speaking, setSpeaking] = useState<string | null>(null);
  const [hello, setHello] = useState(false);
  const speakingRef = useRef<string | null>(null);
  speakingRef.current = speaking;
  const heard = useRef<Record<string, number>>({});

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
    preloadCues([{ text: WELCOME.text, ...IZWI }]);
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
  const speak = (key: string, text: string, quick = false) => {
    setSpeaking(key);
    speakLines([{ text, ...IZWI, quick }], () => undefined, () => setSpeaking((k) => (k === key ? null : k)));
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
      if (Date.now() - (heard.current[hit.id] ?? 0) < REPEAT_MS || isCaseReading() || !speechUnlocked()) return;
      timer = window.setTimeout(() => {
        if (isCaseReading() || isSpeaking()) return;
        const g = GUIDE.find((x) => x.id === hit.id);
        if (!g) return;
        heard.current[hit.id] = Date.now();
        try { sessionStorage.setItem("tc-guide-heard", JSON.stringify(heard.current)); } catch { /* */ }
        speak(hit.id, g.text);
      }, 250);
    };
    document.addEventListener("pointerover", over);
    return () => {
      document.removeEventListener("pointerover", over);
      clear();
    };
  }, [ok, touch]);

  // Phones: press and hold a part for about half a second and she explains it when you lift.
  useEffect(() => {
    if (!ok || !touch) return;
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
      if (e.pointerType === "mouse") return;
      const t = e.target as Element | null;
      if (!t || t.closest(".izwi")) return;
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
      const id = pending;
      pending = null;
      const g = GUIDE.find((x) => x.id === id);
      if (!g) return;
      unlockSpeech();
      speak(id, g.text);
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
  }, [ok, touch]);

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
      if (!speechUnlocked() || !document.querySelector(".socdesk")) {
        // Not on the desk yet (the intro is still on): look again shortly.
        if (++tries < 600) timer = window.setTimeout(go, 250);
        return;
      }
      if (isCaseReading()) {
        if (++tries < 600) timer = window.setTimeout(go, 250);
        return;
      }
      try { sessionStorage.setItem("tc-welcome", "1"); } catch { /* */ }
      speak("welcome", WELCOME.text);
    };
    go();
    window.addEventListener("tc-voice-unlocked", go);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("tc-voice-unlocked", go);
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
        if (said.includes(id) || !GUIDE.find((g) => g.id === id)?.brief) continue;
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
        if (!welcomed || !speechUnlocked() || isSpeaking() || isCaseReading()) return;
        const id = pick();
        if (!id) return;
        said.push(id);
        try { sessionStorage.setItem("tc-brief-said", JSON.stringify(said)); } catch { /* */ }
        speak(`brief:${id}`, GUIDE.find((x) => x.id === id)!.brief!);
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
    // Tapped while she explains this page: stop. Tapped during the welcome or a scroll brief:
    // she moves straight on to this page.
    if (speakingRef.current === "page") {
      stopSpeaking();
      setSpeaking(null);
      return;
    }
    stopSpeaking();
    setHello(false);
    const id = currentScreen(path);
    speak("page", (PAGES.find((p) => p.id === id) ?? PAGES[PAGES.length - 1]).text);
  };

  return (
    <button
      type="button"
      className={`izwi ${speaking ? "izwi-on" : ""} ${hello ? "izwi-hello" : ""}`}
      onClick={tap}
      aria-pressed={speaking === "page"}
      aria-label={speaking === "page" ? "Stop Izwi" : "Izwi: hear what is on this page"}
      title={speaking === "page" ? "Tap to stop" : "Tap me to hear what is on this page"}
    >
      <span className="izwi-face" aria-hidden>
        <IzwiFace />
      </span>
      <span className="izwi-hint" aria-hidden>Tap me for this page</span>
    </button>
  );
}

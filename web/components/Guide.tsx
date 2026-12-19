"use client";

import { useEffect, useRef, useState } from "react";
import { GUIDE, WELCOME } from "@/lib/guide";
import { createPortal } from "react-dom";
import { armSpeechUnlock, isCaseReading, isSpeaking, speakLines, speechUnlocked, stopSpeaking, unlockSpeech } from "@/lib/voice";

/** Izwi's guide: a see-through panel you can drag anywhere. On a laptop she explains the part the
 * pointer rests on; on a phone, the part that is pressed and held. */
function setLook() {
  const el = document.documentElement;
  const next = el.dataset.skin === "classic" ? "africa" : "classic";
  el.dataset.skin = next;
  try {
    localStorage.setItem("tc-skin", next);
  } catch {
    /* the look still changes for this visit */
  }
}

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

/** One tap-to-listen speaker per section, so a phone (no hover) and a keyboard can hear every
 * part. The first visible match of each is used. */
const SPEAK: [string, string][] = [
  [".cfo-line", "business"],
  [".sd-lead", "lead"],
  [".sd-tiles", "tiles"],
  [".sd-headlines", "headlines"],
  [".ri", "incidents"],
  [".sd-flow", "health"],
  [".sd-queue", "queue"],
  [".cf-stages", "stages"],
  [".sd-sev", "severity"],
  [".sd-approval, .cf-approval", "human"],
  [".cf-box, .cf-how", "verdict"],
  [".sd-log", "log"],
  [".sd-meta", "mitre"],
  [".sd-thread-head", "case"],
  [".sd-handover", "handover"],
  [".sd-za", "province"],
  [".sd-map", "map"],
  [".sd-feed", "feed"],
  [".ticker", "news"],
  [".sd-actions", "controls"],
  [".sd-head", "fresh"],
];

const IZWI_MINI = `<svg viewBox="8 2 40 44" aria-hidden="true"><path d="M7 56c1-11 9-15 21-15s20 4 21 15z" fill="#c4452b"/><rect x="23.5" y="34" width="9" height="7" rx="3.5" fill="#7a4a2f"/><circle cx="28" cy="13" r="10" fill="#120d0a"/><circle cx="19" cy="16" r="6.5" fill="#120d0a"/><circle cx="37" cy="16" r="6.5" fill="#120d0a"/><ellipse cx="28" cy="25" rx="10" ry="11.5" fill="#94603e"/><path d="M18.5 20c3-5.5 16-5.5 19 0c-5-2.2-14-2.2-19 0z" fill="#120d0a"/><circle cx="23.4" cy="24.4" r="1.5" fill="#fff"/><circle cx="32.9" cy="24.4" r="1.5" fill="#fff"/><circle cx="23.6" cy="24.6" r=".8" fill="#1a0f08"/><circle cx="33.1" cy="24.6" r=".8" fill="#1a0f08"/><path d="M25 31c1.4 1 4.6 1 6 0" fill="none" stroke="#5a1f1f" stroke-width="1.2" stroke-linecap="round"/><path d="M16.2 25a11.8 11.8 0 0 1 23.6 0" fill="none" stroke="#f4b942" stroke-width="2.2"/><rect x="13.8" y="22.6" width="3.6" height="7" rx="1.8" fill="#f4b942"/><rect x="38.6" y="22.6" width="3.6" height="7" rx="1.8" fill="#f4b942"/><path d="M40 29c0 4.6-4.6 7-9.4 7" fill="none" stroke="#f4b942" stroke-width="1.4"/></svg>`;

/** A small Izwi on each part of the desk: it sits inside the part, so it scrolls with it and never
 * floats or lags while the page moves. A tap or click on it plays that part's explanation. */
function InfoDots({ onSay, speaking }: { onSay: (id: string) => void; speaking: string | null }) {
  const sayRef = useRef(onSay);
  sayRef.current = onSay;
  useEffect(() => {
    const place = () => {
      const used = new Set<Element>();
      for (const [sel, id] of SPEAK) {
        const el = [...document.querySelectorAll(sel)].find((e) => {
          const r = e.getBoundingClientRect();
          // Small parts (a severity chip, a one-line strip) get no face: it would cover their words.
          return r.width >= 140 && r.height >= 40 && !e.closest(".guide") && !used.has(e);
        }) as HTMLElement | undefined;
        if (!el) continue;
        used.add(el);
        if (el.querySelector(`:scope > .tc-info[data-speak="${id}"]`)) continue;
        if (getComputedStyle(el).position === "static") el.style.position = "relative";
        const b = document.createElement("button");
        b.type = "button";
        b.className = "tc-info";
        // The news banner keeps its pause button in the corner, so Izwi sits just left of it.
        if (id === "news") b.style.right = "84px";
        b.dataset.speak = id;
        const label = GUIDE.find((t) => t.id === id)?.label ?? id;
        b.setAttribute("aria-label", `Ask Izwi about ${label.toLowerCase()}`);
        b.innerHTML = `<span class="tc-ask" aria-hidden="true">Ask Izwi</span><span class="tc-face">${IZWI_MINI}</span>`;
        const stop = (e: Event) => e.stopPropagation();
        b.addEventListener("pointerdown", stop);
        b.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          unlockSpeech();
          sayRef.current(id);
        });
        el.appendChild(b);
      }
    };
    // The first time each one comes into view, it pulses once so you can see it is something to tap.
    let seen: string[] = [];
    try { seen = JSON.parse(sessionStorage.getItem("tc-ask-seen") ?? "[]"); } catch { /* */ }
    const io = new IntersectionObserver((es) => {
      for (const e of es) {
        const b = e.target as HTMLElement;
        const id = b.dataset.speak ?? "";
        if (!e.isIntersecting || seen.includes(id)) continue;
        seen.push(id);
        try { sessionStorage.setItem("tc-ask-seen", JSON.stringify(seen)); } catch { /* */ }
        // Only the very first one also shows its "Ask Izwi" label, so the page never fills with labels.
        b.classList.add("hello");
        if (seen.length === 1) b.classList.add("hello-label");
        window.setTimeout(() => b.classList.remove("hello", "hello-label"), seen.length === 1 ? 4000 : 2200);
        io.unobserve(b);
      }
    }, { threshold: 1 });
    const watch = () => document.querySelectorAll<HTMLElement>(".tc-info:not([data-watched])").forEach((b) => { b.dataset.watched = "1"; io.observe(b); });
    place();
    watch();
    const iv = window.setInterval(() => { place(); watch(); }, 1200);
    return () => {
      window.clearInterval(iv);
      io.disconnect();
      document.querySelectorAll(".tc-info").forEach((b) => b.remove());
    };
  }, []);
  useEffect(() => {
    document.querySelectorAll<HTMLElement>(".tc-info").forEach((b) => b.classList.toggle("on", b.dataset.speak === speaking));
  }, [speaking]);
  return null;
}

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

export default function Guide() {
  const [ok, setOk] = useState(false);
  // A phone or tablet: no hover, so a part is explained when it is pressed and held.
  const [touch, setTouch] = useState(false);
  const [tip, setTip] = useState(false);
  const [open, setOpen] = useState(false);
  // Opened by a hold or a speaker on a phone: show only her words, so the panel covers little of
  // the desk. "Show" or a tap on her face brings back the full list.
  const [brief, setBrief] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [now, setNow] = useState<string | null>(null);
  const [explain, setExplain] = useState(true);
  // Remembered between visits: whether her voice is muted, and which parts she has explained.
  const [muted, setMuted] = useState(false);
  // Which parts she has explained in this browser session, and when: once per part per session,
  // and again only after half an hour.
  const heard = useRef<Record<string, number>>({});
  useEffect(() => {
    try {
      setMuted(localStorage.getItem("tc-guide-muted") === "1");
      const e = localStorage.getItem("tc-guide-explain");
      if (e !== null) setExplain(e === "1");
      heard.current = JSON.parse(sessionStorage.getItem("tc-guide-heard") ?? "{}");
    } catch { /* private mode: defaults */ }
  }, []);
  // After her first read, a small (i) sits on the part being pointed at: tap it to hear it again.
  const [replay, setReplay] = useState<{ id: string; x: number; y: number } | null>(null);
  const mutedRef = useRef(false);
  mutedRef.current = muted;
  const remember = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* */ } };
  const [dragging, setDragging] = useState(false);
  const nowRef = useRef<string | null>(null);
  nowRef.current = now;
  const drag = useRef<{ dx: number; dy: number; sx: number; sy: number; face: boolean } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const sayRef = useRef<(id: string, held?: boolean) => void>(() => undefined);

  useEffect(() => {
    const q = window.matchMedia("(min-width: 1000px) and (pointer: fine)");
    const sync = () => {
      setOk(true);
      setTouch(!q.matches);
    };
    sync();
    q.addEventListener("change", sync);
    const disarm = armSpeechUnlock();
    return () => {
      q.removeEventListener("change", sync);
      disarm();
      stopSpeaking();
    };
  }, []);

  // Explain mode: rest the pointer on a part of the page and Izwi explains it.
  useEffect(() => {
    if (!ok || !explain || touch) return;
    let timer: number | undefined;
    let lit: Element | null = null;
    const clear = () => {
      window.clearTimeout(timer);
      lit?.classList.remove("guide-hl");
      lit = null;
      setReplay(null);
    };
    const over = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (t?.closest(".guide-replay")) return;
      if (!t || t.closest(".guide")) return clear();
      const hit = explainFor(t);
      if (!hit) return clear();
      const { id, host } = hit;
      if (host === lit) return;
      clear();
      lit = host;
      lit.classList.add("guide-hl");
      // She speaks the first time each part is pointed at, then stays quiet on repeat hovers
      // (the highlight still shows). Muted, she never speaks on hover.
      const fresh = Date.now() - (heard.current[id] ?? 0) < REPEAT_MS;
      // A case being read aloud comes first: she stays quiet, and explains this part another time.
      if (mutedRef.current || fresh || isCaseReading()) {
        const r = host.getBoundingClientRect();
        void r;
        return;
      }
      timer = window.setTimeout(() => {
        if (isCaseReading()) return;
        heard.current[id!] = Date.now();
        try { sessionStorage.setItem("tc-guide-heard", JSON.stringify(heard.current)); } catch { /* */ }
        if (nowRef.current !== id) sayRef.current(id!);
      }, 250);
    };
    document.addEventListener("pointerover", over);
    return () => {
      document.removeEventListener("pointerover", over);
      clear();
    };
  }, [ok, explain, touch]);

  // Phones: press and hold a part of the desk for about half a second and Izwi explains it.
  // A quick tap still does what it always did; the hold only adds the explanation.
  useEffect(() => {
    if (!ok || !explain || !touch) return;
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
      if (!t || t.closest(".guide")) return;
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
        // Speak when the finger lifts: phones (iPhones above all) only let sound start inside a
        // tap, and a timer is not one. The highlight and the buzz show the hold was felt.
        pending = hit.id;
        window.setTimeout(() => lit?.classList.remove("guide-hl"), 6000);
      }, 480);
    };
    const lift = () => {
      if (!pending) return;
      const id = pending;
      pending = null;
      heard.current[id] = Date.now();
      sayRef.current(id, true);
    };
    const move = (e: PointerEvent) => {
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 12) cancel();
    };
    // The tap that ends a hold should not also open what was held.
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
    // First visit on a phone: say once how it works.
    try {
      if (localStorage.getItem("tc-guide-tip") !== "1") {
        setTip(true);
        localStorage.setItem("tc-guide-tip", "1");
        window.setTimeout(() => setTip(false), 9000);
      }
    } catch { /* */ }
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
  }, [ok, explain, touch]);

  // The desk's welcome: Izwi says what Threat City is, once a visit, as soon as the browser lets
  // sound play (it needs a first tap). If something else is speaking, she waits her turn.
  useEffect(() => {
    if (!ok) return;
    let tries = 0;
    let timer: number | undefined;
    const done = () => { try { return sessionStorage.getItem("tc-welcome") === "1"; } catch { return false; } };
    const go = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (done() || mutedRef.current || !document.querySelector(".socdesk")) return;
        if (isSpeaking() || isCaseReading()) {
          if (++tries < 45) go();
          return;
        }
        try { sessionStorage.setItem("tc-welcome", "1"); } catch { /* */ }
        setNow("welcome");
        speakLines([{ text: WELCOME.text, voice: "anchor", agent: "Izwi", anyVoice: true }], () => undefined, () => setNow((n) => (n === "welcome" ? null : n)));
      }, tries ? 2000 : 450);
    };
    if (speechUnlocked()) go();
    window.addEventListener("tc-voice-unlocked", go);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("tc-voice-unlocked", go);
    };
  }, [ok]);

  // Scroll briefs: when a part of the desk settles into view, Izwi says in one short line what it
  // is, once per part per visit. Only after the welcome, never over other narration, never muted.
  useEffect(() => {
    if (!ok || !explain) return;
    let said: string[] = [];
    try { said = JSON.parse(sessionStorage.getItem("tc-brief-said") ?? "[]"); } catch { /* */ }
    let timer: number | undefined;
    const pick = () => {
      const H = window.innerHeight;
      let best: { id: string; area: number } | null = null;
      for (const [sel, id] of SPEAK) {
        if (said.includes(id)) continue;
        if (!GUIDE.find((g) => g.id === id)?.brief) continue;
        const el = [...document.querySelectorAll(sel)].find((e) => e.getBoundingClientRect().width > 40 && !e.closest(".guide"));
        if (!el) continue;
        const r = el.getBoundingClientRect();
        // The part must cross the middle of the screen and be mostly on it.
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
        if (!welcomed || !speechUnlocked() || mutedRef.current || isSpeaking() || isCaseReading()) return;
        const id = pick();
        if (!id) return;
        said.push(id);
        try { sessionStorage.setItem("tc-brief-said", JSON.stringify(said)); } catch { /* */ }
        const g = GUIDE.find((x) => x.id === id)!;
        setNow(`brief:${id}`);
        speakLines([{ text: g.brief!, voice: "anchor", agent: "Izwi", anyVoice: true }], () => undefined, () => setNow((n) => (n === `brief:${id}` ? null : n)));
      }, 900);
    };
    document.addEventListener("scroll", settle, { capture: true, passive: true });
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("scroll", settle, { capture: true });
    };
  }, [ok, explain]);

  if (!ok) return null;

  const clamp = (x: number, y: number) => {
    const w = box.current?.offsetWidth ?? 300;
    const h = box.current?.offsetHeight ?? 120;
    return {
      x: Math.min(Math.max(0, x), window.innerWidth - w),
      y: Math.min(Math.max(0, y), window.innerHeight - h),
    };
  };
  const down = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    // Where the press began: once the bar captures the pointer, the lift reports the bar, not her face.
    drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top, sx: e.clientX, sy: e.clientY, face: !!(e.target as Element).closest(".guide-face") };
    setDragging(true);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    if (drag.current) setPos(clamp(e.clientX - drag.current.dx, e.clientY - drag.current.dy));
  };
  const up = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    setDragging(false);
    // A tap on her face (no drag) opens or folds the panel.
    if (d && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 5 && d.face) {
      setOpen((o) => !o);
      setBrief(false);
      stopSpeaking();
      setNow(null);
    }
  };
  const say = (id: string, held = false) => {
    const g = GUIDE.find((x) => x.id === id);
    if (!g) return;
    window.dispatchEvent(new CustomEvent("tc-guide-say", { detail: id }));
    // A hold on a phone opens the panel so the words show while she speaks.
    if (held) {
      setBrief(touch && !open ? true : brief);
      setOpen(true);
    }
    if (now === id && !held) {
      stopSpeaking();
      setNow(null);
      return;
    }
    setNow(id);
    if (mutedRef.current) return;
    unlockSpeech();
    speakLines([{ text: g.text, voice: "anchor", agent: "Izwi", anyVoice: true }], () => undefined, () => setNow(null));
  };

  sayRef.current = say;
  const style: React.CSSProperties = pos
    ? { left: pos.x, top: pos.y }
    : touch
      ? { left: 10, bottom: 10 }
      : { right: 24, bottom: 24 };

  return (
    <div ref={box} className={`guide ${touch ? "guide-touch" : ""} ${open ? "" : "guide-min"} ${now ? "guide-speaking" : ""} ${dragging ? "guide-dragging" : ""}`} style={style} role="complementary" aria-label="Guide">
      {explain && <InfoDots onSay={(id) => { if (nowRef.current === id) { stopSpeaking(); setNow(null); } else say(id, true); }} speaking={now} />}
      <div className="guide-bar" onPointerDown={down} onPointerMove={move} onPointerUp={up}>
        <span className="guide-face" title="Izwi: tap me, or drag me anywhere">
          <IzwiFace />
        </span>
        <b>Izwi</b>
        <span className="guide-grip" aria-hidden>
          drag me
        </span>
        <button
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => {
            setMuted((m) => {
              remember("tc-guide-muted", m ? "0" : "1");
              return !m;
            });
            stopSpeaking();
            setNow(null);
          }}
          aria-pressed={muted}
          aria-label={muted ? "Unmute Izwi" : "Mute Izwi"}
          title={muted ? "Izwi is muted. Tap to let her speak" : "Mute Izwi. Remembered next visit"}
        >
          {muted ? "Unmute" : "Mute"}
        </button>
        <button
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => {
            setExplain((x) => {
              remember("tc-guide-explain", x ? "0" : "1");
              return !x;
            });
            stopSpeaking();
            setNow(null);
          }}
          aria-pressed={explain}
          title="Explain what I point at"
        >
          {explain ? "ⓘ on" : "ⓘ off"}
        </button>
        <button
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => {
            if (open && brief) setBrief(false);
            else setOpen((o) => !o);
            stopSpeaking();
            setNow(null);
          }}
          aria-expanded={open && !brief}
        >
          {open && !brief ? "Hide" : "Show"}
        </button>
      </div>
      {open && !brief && (
        <ul className="guide-list">
          {GUIDE.map((g) => (
            <li key={g.id}>
              <button className={now === g.id ? "on" : ""} onClick={() => say(g.id)}>
                <span aria-hidden>{now === g.id ? "■" : "▶"}</span> {g.label}
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && !brief && (
        <p className="guide-hint">
          Look:{" "}
          <button className="guide-look" onClick={() => setLook()}>
            {typeof document !== "undefined" && document.documentElement.dataset.skin === "classic" ? "Classic (tap for Africa)" : "Africa (tap for Classic)"}
          </button>
        </p>
      )}
      {open && !brief && touch && <p className="guide-hint">{explain ? "ⓘ is on: tap my small face on any part of the desk and I will explain it. Pick a topic above to hear it again." : "ⓘ is off: pick a topic above."}</p>}
      {open && !touch && <p className="guide-hint">{explain ? muted ? "ⓘ is on and I'm muted: rest your pointer on a part of the page to see what it is." : "ⓘ is on: rest your pointer on a tile, the queue, the map or the feed and I will explain it once. Pick a topic above to hear it again." : "ⓘ is off: pick a topic above."}</p>}
      <style>{`.guide-hl{outline:2px dashed rgba(255,184,77,.85);outline-offset:3px;border-radius:6px}.guide-hint{margin:6px 10px 8px;font-size:12px;opacity:.8}.guide-look{background:none;border:1px solid rgba(255,255,255,.2);color:inherit;border-radius:999px;padding:1px 8px;font:inherit;cursor:pointer}`}</style>
      {replay && createPortal(
        <button
          className="guide-replay"
          style={{ left: replay.x, top: replay.y }}
          onClick={() => {
            const id = replay.id;
            if (mutedRef.current) {
              setMuted(false);
              remember("tc-guide-muted", "0");
              mutedRef.current = false;
            }
            sayRef.current(id);
          }}
          aria-label="Hear Izwi explain this again"
          title="Hear this again"
        >
          <span aria-hidden>i</span>
        </button>,
        document.body,
      )}
      <style>{`.tc-info{position:absolute;top:0;right:0;z-index:5;width:44px;height:44px;display:flex;align-items:flex-start;justify-content:flex-end;gap:6px;padding:7px;background:none;border:0;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation}.tc-face{flex:none;width:22px;height:22px;border-radius:50%;overflow:hidden;display:block;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.16);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);opacity:.55;transition:opacity .2s,transform .2s,box-shadow .2s}.tc-face svg{width:100%;height:100%;display:block}.tc-ask{position:absolute;right:36px;top:9px;white-space:nowrap;font:600 11px/18px var(--sans,system-ui);letter-spacing:.02em;padding:0 8px;border-radius:999px;color:var(--text,#f5ead8);background:rgba(8,11,17,.62);border:1px solid rgba(255,255,255,.12);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);opacity:0;transform:translateX(4px);pointer-events:none;transition:opacity .18s,transform .18s}.tc-info:hover .tc-face,.tc-info:focus-visible .tc-face,.tc-info.on .tc-face{opacity:1;transform:scale(1.08);box-shadow:0 0 0 3px rgba(244,185,66,.18)}.tc-info:hover .tc-ask,.tc-info:focus-visible .tc-ask,.tc-info.hello-label .tc-ask{opacity:1;transform:none}.tc-info.on .tc-face{box-shadow:0 0 0 3px rgba(244,185,66,.35)}.tc-info.hello .tc-face{opacity:.95;animation:tcHello 1.6s ease-out 1}@keyframes tcHello{0%{box-shadow:0 0 0 0 rgba(244,185,66,.55)}100%{box-shadow:0 0 0 12px rgba(244,185,66,0)}}@media (prefers-reduced-motion:reduce){.tc-info.hello .tc-face{animation:none}}html[data-theme="day"] .tc-face{background:rgba(255,255,255,.5);border-color:rgba(110,70,38,.25)}html[data-theme="day"] .tc-ask{background:rgba(251,245,234,.92);color:#3b2a1e;border-color:rgba(110,70,38,.25)}.guide-replay{position:fixed;z-index:60;width:44px;height:44px;display:grid;place-items:center;background:none;border:0;padding:0;cursor:pointer}.guide-replay span{width:24px;height:24px;border-radius:50%;display:grid;place-items:center;background:rgba(8,11,17,.85);border:1px solid rgba(255,184,77,.85);color:#ffb84d;font:600 13px/1 Georgia,serif;font-style:italic}.guide-replay:hover span,.guide-replay:focus-visible span{background:#ffb84d;color:#0b0f17}`}</style>
      {tip && !open && <p className="guide-tip" role="status">Tap my face on any part of the desk and I will explain it.</p>}
      <style>{`.guide-touch{max-width:calc(100vw - 20px)}.guide-touch .guide-grip{display:none}.guide-touch .guide-bar button{min-height:44px;min-width:44px}.guide-touch .guide-list{max-height:40vh;overflow:auto}.guide-touch .guide-list button{min-height:44px}.guide-tip{position:absolute;left:0;bottom:calc(100% + 8px);width:min(260px,80vw);margin:0;padding:8px 10px;border-radius:10px;background:rgba(8,11,17,.92);color:#fff;font-size:13px;border:1px solid rgba(255,184,77,.85)}.socdesk{-webkit-touch-callout:none}`}</style>
      {open && now && <p className="guide-text">{now === "welcome" ? WELCOME.text : now.startsWith("brief:") ? GUIDE.find((g) => g.id === now.slice(6))?.brief : GUIDE.find((g) => g.id === now)?.text}</p>}
    </div>
  );
}

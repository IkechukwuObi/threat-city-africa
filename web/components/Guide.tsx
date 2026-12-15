"use client";

import { useEffect, useRef, useState } from "react";
import { GUIDE } from "@/lib/guide";
import { speakLines, stopSpeaking, unlockSpeech } from "@/lib/voice";

/** Izwi's guide: a see-through panel you can drag anywhere. Desktop only. */
const EXPLAIN: [string, string | ((el: Element) => string)][] = [
  [".sd-tiles button, .sd-tiles > *", (el) => (/buza|fact-checked/i.test(el.textContent ?? "") ? "buza" : "tiles")],
  [".sd-queue", "queue"],
  [".cf-stages, .stage-chip", "stages"],
  [".sd-sev", "severity"],
  [".sd-approval", "human"],
  [".sd-map", "map"],
  [".sd-feed, .feed-text", "feed"],
  [".ticker", "news"],
  [".sd-head", "fresh"],
  [".sd-headlines", "story"],
];

/** Izwi as a small character: headset, bright eyes, a mouth that moves while she talks. */
function IzwiFace() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden>
      <circle cx="24" cy="24" r="23" fill="#142033" stroke="#e9c46a" strokeWidth="1.5" />
      <path d="M8 46c1-9 8-12 16-12s15 3 16 12z" fill="#2b6f88" />
      <rect x="20" y="30" width="8" height="6" rx="3" fill="#7a4a2f" />
      <circle cx="24" cy="12.5" r="9.5" fill="#15110f" />
      <ellipse cx="24" cy="22" rx="9" ry="10" fill="#8d5a3b" />
      <path d="M15 17c3-6 15-6 18 0c-4-2-14-2-18 0z" fill="#15110f" />
      <circle cx="20.3" cy="21.5" r="1.5" fill="#fff" />
      <circle cx="27.7" cy="21.5" r="1.5" fill="#fff" />
      <circle cx="20.6" cy="21.6" r=".7" fill="#0b0f16" />
      <circle cx="28" cy="21.6" r=".7" fill="#0b0f16" />
      <ellipse className="guide-mouth" cx="24" cy="28.5" rx="3" ry="1.4" fill="#4a1d1d" />
      <path d="M13.5 22a10.5 10.5 0 0 1 21 0" fill="none" stroke="#e9c46a" strokeWidth="2" />
      <rect x="11.5" y="20" width="3" height="6" rx="1.5" fill="#e9c46a" />
      <rect x="33.5" y="20" width="3" height="6" rx="1.5" fill="#e9c46a" />
      <path d="M35 25c0 4-4 6-8 6" fill="none" stroke="#e9c46a" strokeWidth="1.3" />
      <circle cx="26.5" cy="31" r="1.4" fill="#e9c46a" />
    </svg>
  );
}

export default function Guide() {
  const [ok, setOk] = useState(false);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [now, setNow] = useState<string | null>(null);
  const [explain, setExplain] = useState(true);
  const nowRef = useRef<string | null>(null);
  nowRef.current = now;
  const drag = useRef<{ dx: number; dy: number; sx: number; sy: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const sayRef = useRef<(id: string) => void>(() => undefined);

  useEffect(() => {
    const q = window.matchMedia("(min-width: 1000px) and (pointer: fine)");
    const sync = () => setOk(q.matches);
    sync();
    q.addEventListener("change", sync);
    return () => {
      q.removeEventListener("change", sync);
      stopSpeaking();
    };
  }, []);

  // Explain mode: rest the pointer on a part of the page and Izwi explains it.
  useEffect(() => {
    if (!ok || !explain) return;
    let timer: number | undefined;
    let lit: Element | null = null;
    const clear = () => {
      window.clearTimeout(timer);
      lit?.classList.remove("guide-hl");
      lit = null;
    };
    const over = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t || t.closest(".guide")) return clear();
      let id: string | null = null;
      let host: Element | null = null;
      for (const [sel, key] of EXPLAIN) {
        const h = t.closest(sel);
        if (h) {
          id = typeof key === "function" ? key(h) : key;
          host = h;
          break;
        }
      }
      if (!id || !host) return clear();
      if (host === lit) return;
      clear();
      lit = host;
      lit.classList.add("guide-hl");
      timer = window.setTimeout(() => {
        if (nowRef.current !== id) sayRef.current(id!);
      }, 700);
    };
    document.addEventListener("pointerover", over);
    return () => {
      document.removeEventListener("pointerover", over);
      clear();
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
    drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top, sx: e.clientX, sy: e.clientY };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    if (drag.current) setPos(clamp(e.clientX - drag.current.dx, e.clientY - drag.current.dy));
  };
  const up = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    // A tap on her face (no drag) opens or folds the panel.
    if (d && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 5 && (e.target as Element).closest(".guide-face")) {
      setOpen((o) => !o);
      stopSpeaking();
      setNow(null);
    }
  };
  const say = (id: string) => {
    const g = GUIDE.find((x) => x.id === id);
    if (!g) return;
    if (now === id) {
      stopSpeaking();
      setNow(null);
      return;
    }
    unlockSpeech();
    setNow(id);
    speakLines([{ text: g.text, voice: "anchor", agent: "Izwi", anyVoice: true }], () => undefined, () => setNow(null));
  };

  sayRef.current = say;
  const style: React.CSSProperties = pos
    ? { left: pos.x, top: pos.y }
    : { right: 24, bottom: 24 };

  return (
    <div ref={box} className={`guide ${open ? "" : "guide-min"} ${now ? "guide-speaking" : ""}`} style={style} role="complementary" aria-label="Guide">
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
            setExplain((x) => !x);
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
            setOpen((o) => !o);
            stopSpeaking();
            setNow(null);
          }}
          aria-expanded={open}
        >
          {open ? "Hide" : "Show"}
        </button>
      </div>
      {open && (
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
      {open && <p className="guide-hint">{explain ? "ⓘ is on: rest your pointer on a tile, the queue, the map or the feed and I will explain it." : "ⓘ is off: pick a topic above."}</p>}
      <style>{`.guide-hl{outline:2px dashed rgba(255,184,77,.85);outline-offset:3px;border-radius:6px}.guide-hint{margin:6px 10px 8px;font-size:12px;opacity:.8}`}</style>
      {open && now && <p className="guide-text">{GUIDE.find((g) => g.id === now)?.text}</p>}
    </div>
  );
}

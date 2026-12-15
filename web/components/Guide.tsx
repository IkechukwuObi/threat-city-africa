"use client";

import { useEffect, useRef, useState } from "react";
import { GUIDE } from "@/lib/guide";
import { speakLines, stopSpeaking, unlockSpeech } from "@/lib/voice";

/** Izwi's guide: a see-through panel you can drag anywhere. Desktop only. */
export default function Guide() {
  const [ok, setOk] = useState(false);
  const [open, setOpen] = useState(true);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [now, setNow] = useState<string | null>(null);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);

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
    drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    if (drag.current) setPos(clamp(e.clientX - drag.current.dx, e.clientY - drag.current.dy));
  };
  const up = () => {
    drag.current = null;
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
    speakLines([{ text: g.text, voice: "anchor", agent: "Izwi" }], () => undefined, () => setNow(null));
  };

  const style: React.CSSProperties = pos
    ? { left: pos.x, top: pos.y }
    : { right: 24, bottom: 24 };

  return (
    <div ref={box} className={`guide ${open ? "" : "guide-min"}`} style={style} role="complementary" aria-label="Guide">
      <div className="guide-bar" onPointerDown={down} onPointerMove={move} onPointerUp={up}>
        <span className="guide-face" aria-hidden>
          Iz
        </span>
        <b>Izwi, your guide</b>
        <span className="guide-grip" aria-hidden>
          drag me
        </span>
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
      {open && now && <p className="guide-text">{GUIDE.find((g) => g.id === now)?.text}</p>}
    </div>
  );
}

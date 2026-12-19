"use client";

import { useEffect, useRef, useState } from "react";
import { GUIDE } from "@/lib/guide";
import { createPortal } from "react-dom";
import { armSpeechUnlock, isCaseReading, speakLines, stopSpeaking, unlockSpeech } from "@/lib/voice";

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

type Spot = { id: string; x: number; y: number; label: string };

/** Where each speaker sits right now: the top right corner of its section, if on screen. */
function spots(): Spot[] {
  const out: Spot[] = [];
  const W = window.innerWidth;
  const H = window.innerHeight;
  for (const [sel, id] of SPEAK) {
    const el = [...document.querySelectorAll(sel)].find((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 16 && r.height > 12 && !e.closest(".guide");
    });
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (r.bottom < 10 || r.top > H - 10) continue;
    // A roomy section gets the speaker in its top right corner; a short or narrow one (a single
    // line, a chip) gets it just beside its right edge, centred on it.
    const roomy = r.height >= 56 && r.width >= 120;
    let x = roomy ? Math.min(r.right, W) - 46 : r.right + 2;
    let y = roomy ? Math.max(r.top, 0) + 2 : r.top + r.height / 2 - 22;
    if (x > W - 44) x = Math.min(r.right, W) - 46;
    y = Math.min(Math.max(y, 0), H - 44);
    const g = GUIDE.find((t) => t.id === id);
    out.push({ id, x: Math.max(2, x), y, label: g?.label ?? id });
  }
  return out;
}

function Speakers({ onSay, speaking }: { onSay: (id: string) => void; speaking: string | null }) {
  const [list, setList] = useState<Spot[]>([]);
  useEffect(() => {
    let raf = 0;
    const update = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setList(spots()));
    };
    update();
    const iv = window.setInterval(update, 1500);
    window.addEventListener("scroll", update, { capture: true, passive: true });
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(raf);
      window.clearInterval(iv);
      window.removeEventListener("scroll", update, { capture: true });
      window.removeEventListener("resize", update);
    };
  }, []);
  return createPortal(
    <div className="guide-speakers">
      {list.map((s) => (
        <button
          key={s.id}
          type="button"
          className={`guide-speaker ${speaking === s.id ? "on" : ""}`}
          data-speak={s.id}
          style={{ left: s.x, top: s.y }}
          aria-label={`Listen: ${s.label}`}
          title={`Listen: ${s.label}`}
          onClick={(e) => {
            e.stopPropagation();
            unlockSpeech();
            onSay(s.id);
          }}
        >
          <span aria-hidden>
            <svg viewBox="0 0 24 24" width="15" height="15"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor" /><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
          </span>
        </button>
      ))}
      <style>{`.guide-speakers{position:fixed;inset:0;pointer-events:none;z-index:61}.guide-speaker{position:fixed;width:44px;height:44px;display:grid;place-items:center;background:none;border:0;padding:0;cursor:pointer;pointer-events:auto;-webkit-tap-highlight-color:transparent}.guide-speaker span{width:28px;height:28px;border-radius:50%;display:grid;place-items:center;background:rgba(8,11,17,.82);border:1px solid rgba(255,184,77,.85);color:#ffb84d}.guide-speaker:hover span,.guide-speaker:focus-visible span,.guide-speaker.on span{background:#ffb84d;color:#0b0f17}`}</style>
    </div>,
    document.body,
  );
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
        setReplay({ id, x: Math.min(window.innerWidth - 48, r.right - 46), y: Math.max(4, r.top + 2) });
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
      {explain && <Speakers onSay={(id) => say(id, true)} speaking={now} />}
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
      {open && !brief && touch && <p className="guide-hint">{explain ? "ⓘ is on: tap a speaker on any part of the desk, or press and hold the part, and I will explain it. Pick a topic above to hear it again." : "ⓘ is off: pick a topic above."}</p>}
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
      <style>{`.guide-replay{position:fixed;z-index:60;width:44px;height:44px;display:grid;place-items:center;background:none;border:0;padding:0;cursor:pointer}.guide-replay span{width:24px;height:24px;border-radius:50%;display:grid;place-items:center;background:rgba(8,11,17,.85);border:1px solid rgba(255,184,77,.85);color:#ffb84d;font:600 13px/1 Georgia,serif;font-style:italic}.guide-replay:hover span,.guide-replay:focus-visible span{background:#ffb84d;color:#0b0f17}`}</style>
      {tip && !open && <p className="guide-tip" role="status">Tap a speaker on any part of the desk to hear what it is, or press and hold the part.</p>}
      <style>{`.guide-touch{max-width:calc(100vw - 20px)}.guide-touch .guide-grip{display:none}.guide-touch .guide-bar button{min-height:44px;min-width:44px}.guide-touch .guide-list{max-height:40vh;overflow:auto}.guide-touch .guide-list button{min-height:44px}.guide-tip{position:absolute;left:0;bottom:calc(100% + 8px);width:min(260px,80vw);margin:0;padding:8px 10px;border-radius:10px;background:rgba(8,11,17,.92);color:#fff;font-size:13px;border:1px solid rgba(255,184,77,.85)}.socdesk{-webkit-touch-callout:none}`}</style>
      {open && now && <p className="guide-text">{GUIDE.find((g) => g.id === now)?.text}</p>}
    </div>
  );
}

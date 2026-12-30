"use client";

/* Themba, the technical guy (Ike, 29 Dec). A small person who lives in a spot in the bottom left corner.
   When the public check log shows a real problem, he walks out to the part of the desk it touches,
   climbs onto it and works with tech kit that fits the problem, until the check clears. On another
   view he says Follow me and jumps into the view switch. He never takes a tap: the overlay ignores
   the pointer, except the small Follow me chip. Original art, drawn for Threat City. */

import { useEffect, useRef, useState } from "react";
import { getLive } from "@/lib/live";
import { playableNow, speakLines, stopSpeaking, unlockSpeech } from "@/lib/voice";
import { problemFromFix, problemOf, type AgentsFile, type Fix, type Problem, type SourcesFile } from "@/lib/themba";

const SVG: string ='<svg viewBox="0 0 40 64" xmlns="http://www.w3.org/2000/svg">'+
'<ellipse cx="20" cy="62.5" rx="9" ry="1.6" fill="#000" opacity=".35"/>'+
'<g class="thighB"><path d="M19 36 L19 46" stroke="#24304a" stroke-width="4.2" stroke-linecap="round"/><g class="shinB"><path d="M19 46 L19 57" stroke="#24304a" stroke-width="3.8" stroke-linecap="round"/><path d="M18 59 h4.5" stroke="#1d1410" stroke-width="3" stroke-linecap="round"/></g></g>'+
'<g class="armB"><path d="M16 20 L14 28" stroke="#c96f28" stroke-width="3.4" stroke-linecap="round"/><g class="foreB"><path d="M14 28 L14 34" stroke="#6b4226" stroke-width="3" stroke-linecap="round"/></g></g>'+
'<g class="torso"><path d="M14 19 Q20 15.5 26 19 L25 37 L15 37 Z" fill="#e8893a"/><path d="M17 19 L17 37 M23 19 L23 37" stroke="#f6d27a" stroke-width="1.1"/><rect x="14.5" y="34" width="11" height="2.6" rx="1" fill="#5a3216"/>'+
'<g class="head"><rect x="18.5" y="14" width="3" height="3" fill="#6b4226"/><circle cx="20" cy="10" r="5" fill="#6b4226"/><path d="M14.5 9.2 Q14.5 3.3 20 3.3 Q25.5 3.3 25.5 9.2 Z" fill="#f2b632"/><rect x="13.5" y="8.4" width="13" height="1.7" rx=".8" fill="#d99a1e"/><circle cx="22.4" cy="11" r=".75" fill="#1d1410"/><path d="M21.2 13.4 Q22.5 14.2 23.7 13.4" stroke="#1d1410" stroke-width=".7" fill="none" stroke-linecap="round"/></g></g>'+
'<g class="thighF"><path d="M21 36 L21 46" stroke="#2f3d5c" stroke-width="4.2" stroke-linecap="round"/><g class="shinF"><path d="M21 46 L21 57" stroke="#2f3d5c" stroke-width="3.8" stroke-linecap="round"/><path d="M20 59 h4.5" stroke="#1d1410" stroke-width="3" stroke-linecap="round"/></g></g>'+
'<g class="armF"><path d="M24 20 L26 28" stroke="#e8893a" stroke-width="3.4" stroke-linecap="round"/><g class="foreF"><path d="M26 28 L26 34" stroke="#6b4226" stroke-width="3" stroke-linecap="round"/><circle cx="26" cy="34.6" r="1.6" fill="#6b4226"/>'+
'<path class="thumbup" d="M26 33 L26 30.5" stroke="#6b4226" stroke-width="1.3" stroke-linecap="round"/>'+
'<g class="tool tester"><rect x="23.6" y="34.2" width="5" height="7" rx="1" fill="#f2b632"/><rect x="24.5" y="35.2" width="3.2" height="2" fill="#103a1c"/><circle class="blink" cx="26.1" cy="39.4" r=".7" fill="#5fe37c"/><path d="M26 41.2 Q26 45 30 45.5" stroke="#3a7bd5" stroke-width=".9" fill="none"/><rect x="29.6" y="44.6" width="2.4" height="1.8" fill="#c9d1d9"/></g>'+'<g class="tool crimper"><path d="M25 34.5 L23.5 41.5 M27 34.5 L28.5 41.5" stroke="#c0392b" stroke-width="1.4" stroke-linecap="round"/><rect x="24.4" y="32.6" width="3.2" height="2.4" rx=".5" fill="#9aa3ad"/></g>'+'<g class="tool laptop"><path d="M21 39 L31 39 L32.5 41 L19.5 41 Z" fill="#3a3f4a"/><rect x="21.4" y="33" width="9.2" height="6" rx=".6" fill="#2b3550"/><rect class="screen" x="22.2" y="33.7" width="7.6" height="4.6" fill="#3fb6ff" opacity=".85"/><path d="M23 35 h4 M23 36.4 h5.5" stroke="#e6f6ff" stroke-width=".5"/></g>'+
'</g></g>'+
'<g class="spark"><path d="M31 44l2.5-1.5M32 47h3M30.5 49.5l2 1.5" stroke="#ffd36b" stroke-width="1" stroke-linecap="round"/></g>'+
'</svg>';

/** Themba's tap-to-hear lines: Groq writes them from the agents' real talk, Mandla checks them. */
type ThembaTalk = { opening?: string; lines?: string[] };
const OPENING = "Don't mind me, I'm the technical guy.";

export default function Themba({ view, onDesk }: { view: "soc" | "city"; onDesk?: () => void }) {
  const [problem, setProblem] = useState<Problem | null>(null);
  // Tap his house to hear him (Ike, 29 Dec): his opening line, then one line from today's desk.
  const [talk, setTalk] = useState<ThembaTalk | null>(null);
  const [speaking, setSpeaking] = useState<string | null>(null);
  const turn = useRef(0);
  useEffect(() => {
    let live = true;
    const get = () => getLive<ThembaTalk>("/data/themba_talk.json", "themba_talk.json").then((t) => live && setTalk(t && typeof t === "object" ? t : null)).catch(() => undefined);
    get();
    const id = setInterval(get, 10 * 60_000);
    return () => { live = false; clearInterval(id); };
  }, []);
  const hear = () => {
    if (speaking) { stopSpeaking(); setSpeaking(null); return; }
    unlockSpeech();
    // Only lines with a recorded clip, so a tap is never answered with silence.
    const lines = (talk?.lines ?? []).filter((l) => typeof l === "string" && l.trim() && playableNow(l, "Themba"));
    const line = lines.length ? lines[turn.current++ % lines.length] : null;
    const cues = [{ text: talk?.opening || OPENING, voice: "helpdesk", agent: "Themba" }, ...(line ? [{ text: line, voice: "helpdesk", agent: "Themba" }] : [])];
    setSpeaking(cues[0].text);
    speakLines(cues, (text) => setSpeaking(text), () => setSpeaking(null));
  };
  const layer = useRef<HTMLDivElement>(null), th = useRef<HTMLDivElement>(null), cap = useRef<HTMLDivElement>(null), home = useRef<HTMLDivElement>(null), chip = useRef<HTMLButtonElement>(null);
  const run = useRef(0);

  useEffect(() => {
    let live = true;
    const get = () => Promise.all([getLive<AgentsFile>("/data/agents.json", "agents.json").catch(() => null), getLive<SourcesFile>("/data/sources.json", "sources.json").catch(() => null)])
      .then(([a, s]) => {
        if (!live) return;
        // Admin's "Replay Themba's latest real fix": he works on the latest real health case, then clears.
        const ask = sessionStorage.getItem("tb-replay");
        if (ask) {
          sessionStorage.removeItem("tb-replay");
          // A chosen entry of his work log, or the latest real health case.
          let p: Problem | null = null;
          try { const f = JSON.parse(ask) as Fix; if (f && typeof f === "object" && f.check) p = problemFromFix(f); } catch { /* "1": the latest */ }
          p = p ?? problemOf(a, s, true);
          if (p) { setProblem(p); setTimeout(() => live && setProblem(null), 75000); return; }
        }
        // Same problem as last poll: keep the same object, so he carries on rather than starting over.
        const next = problemOf(a, s);
        setProblem((prev) => (prev && next && prev.key === next.key ? prev : next));
      });
    get();
    const t = setInterval(get, 60_000);
    return () => { live = false; clearInterval(t); };
  }, []);

  // He lives in the page, not on the glass: the layer that holds him and his words moves with the
  // desk's own scroll, so he stays on the row he is fixing however far you scroll.
  useEffect(() => {
    const L = layer.current;
    if (!L) return;
    let raf = 0;
    const sync = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { const sc = document.querySelector<HTMLElement>(".socdesk"); L.style.transform = `translate3d(0,${-(sc?.scrollTop ?? 0)}px,0)`; }); };
    sync();
    document.addEventListener("scroll", sync, { capture: true, passive: true });
    return () => { cancelAnimationFrame(raf); document.removeEventListener("scroll", sync, { capture: true }); };
  }, [view]);

  useEffect(() => {
    const el = th.current, c = cap.current, h = home.current, f = chip.current;
    if (!el || !c || !h || !f) return;
    el.innerHTML = SVG;
    const me = ++run.current;
    const alive = () => me === run.current;
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // Positions are kept in the desk's scrolled content; the tools below take screen positions.
    const sy = () => document.querySelector<HTMLElement>(".socdesk")?.scrollTop ?? 0;
    const pos = () => ({ x: parseFloat(el.style.left) || 0, y: (parseFloat(el.style.top) || 0) - sy() });
    const setPose = (p: string) => { const left = el.classList.contains("left"); el.className = `tb on ${p}${left ? " left" : ""}`; };
    const place = (x: number, y: number) => { el.style.transition = "opacity .25s"; el.style.left = `${x}px`; el.style.top = `${y + sy()}px`; };
    let capT: ReturnType<typeof setTimeout> | undefined, follow = 0, stop = () => {};
    // The caption sits just above his head and follows him every frame while it shows.
    const stick = () => {
      const r = el.getBoundingClientRect(), cw = c.offsetWidth, ch = c.offsetHeight;
      c.style.left = `${Math.max(6, Math.min(innerWidth - cw - 6, r.left + r.width / 2 - cw / 2))}px`;
      c.style.top = `${Math.max(6, r.top - ch - 4) + sy()}px`;
      if (c.classList.contains("on")) follow = requestAnimationFrame(stick);
    };
    const say = (html: string, ms = 2400) => {
      c.innerHTML = html; c.classList.add("on"); cancelAnimationFrame(follow); stick();
      clearTimeout(capT); capT = setTimeout(() => { c.classList.remove("on"); cancelAnimationFrame(follow); }, ms);
    };
    const narrate = async (lines: string[], gap = 2600) => { for (const l of lines) { if (!alive()) return; say(`<b>${l}</b>`, gap - 200); await wait(gap); } };
    const walkTo = async (x: number, y: number) => {
      const p = pos(), d = Math.hypot(x - p.x, y - p.y), ms = still ? 0 : Math.max(500, (d / (innerWidth < 700 ? 85 : 120)) * 1000);
      el.classList.toggle("left", x < p.x); setPose("walk");
      el.style.transition = `left ${ms}ms linear, top ${ms}ms linear, opacity .25s`; el.style.left = `${x}px`; el.style.top = `${y + sy()}px`;
      await wait(ms + 40); setPose("idle");
    };
    const climbTo = async (x: number, y: number) => { setPose("climb"); el.style.transition = still ? "none" : "left 1s ease-in-out, top 1s ease-in-out, opacity .25s"; el.style.left = `${x}px`; el.style.top = `${y + sy()}px`; await wait(still ? 50 : 1040); };
    const doorXY = () => { const r = h.getBoundingClientRect(); return { x: r.left + r.width * 0.35, y: r.bottom - el.offsetHeight }; };
    const stepOut = async () => { h.classList.add("open"); await wait(380); const d = doorXY(); place(d.x, d.y); el.classList.remove("left"); setPose("idle"); await wait(250); const r = h.getBoundingClientRect(); await walkTo(r.right + 6, d.y); h.classList.remove("open"); };
    const goInside = async () => { const d = doorXY(); await walkTo(d.x, d.y); h.classList.add("open"); await wait(250); el.classList.remove("on"); await wait(350); h.classList.remove("open"); };

    // His home stays faint while he is in; it lights up only while he has work, so it never sits
    // on top of a label or a badge at full strength (Ike's launch test, 29 Dec).
    h.classList.toggle("active", !!problem);
    (async () => {
      f.classList.remove("on");
      if (!problem) return;
      el.className = "tb"; el.dataset.tool = problem.tool;
      const followed = sessionStorage.getItem("tb-follow") === problem.key;
      if (view === "city") {
        // The problem is on the desk: he jumps into the view switch and asks you to follow.
        const sw = document.querySelector<HTMLElement>(".viewswitch button");
        if (!sw) return;
        await wait(2500); if (!alive()) return;
        await stepOut(); const t = sw.getBoundingClientRect(), w = el.offsetWidth;
        await walkTo(t.left + t.width / 2 - w / 2, t.bottom + 14); if (!alive()) return;
        sw.classList.add("tb-pulse"); f.style.left = `${t.left}px`; f.style.top = `${t.bottom + 6}px`; f.classList.add("on"); say("<b>Follow me.</b>", 1800);
        await wait(900); const p = pos();
        el.animate([{ transform: "translate(0,0) scale(1) rotate(0)", opacity: 0.82 }, { transform: `translate(${(t.left - p.x) / 2}px,${t.top - p.y - 24}px) scale(.8) rotate(-20deg)`, opacity: 0.82, offset: 0.5 }, { transform: `translate(${t.left + t.width / 2 - w / 2 - p.x}px,${t.top - p.y}px) scale(.1) rotate(-200deg)`, opacity: 0 }], { duration: still ? 1 : 800, easing: "ease-in" });
        await wait(820); el.classList.remove("on");
        sessionStorage.setItem("tb-follow", problem.key);
        setTimeout(() => { sw.classList.remove("tb-pulse"); f.classList.remove("on"); }, 12000);
        return;
      }
      const target = document.querySelector<HTMLElement>('.sd-flow-stage[data-part="agents"]') ?? document.querySelector<HTMLElement>('[aria-label="Pipeline health"]');
      if (!target) return;
      await wait(followed ? 300 : 2500); if (!alive()) return;
      sessionStorage.removeItem("tb-follow");
      target.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" }); await wait(600);
      if (followed) { const r = target.getBoundingClientRect(); place(r.left, r.bottom - el.offsetHeight); setPose("idle"); }
      else await stepOut();
      let r = target.getBoundingClientRect(); const w = el.offsetWidth, hh = el.offsetHeight;
      // He says what he is doing as he does it, step by step, from the log.
      const [first, ...rest] = problem.steps;
      const issue = rest.length > 3 ? rest[0] : null, [grab, fix, check] = rest.slice(-3);
      await walkTo(r.left - w - 4, r.bottom - hh + 4); setPose("glance"); say(`<b>${first}</b>`); await wait(2200); if (!alive()) return;
      await climbTo(r.left + Math.min(r.width * 0.4, 90), r.top - hh + 12); el.classList.remove("left");
      el.dataset.tool = "tester"; setPose("work");
      if (issue) { say(`<b>${issue}</b>`, 2600); await wait(2800); if (!alive()) return; }
      if (problem.long || problem.tool !== "tester") {
        // A trip home for the right tool.
        say(`<b>${grab}</b>`); await climbTo(r.left - w - 4, r.bottom - hh + 4); await goInside(); await wait(700); if (!alive()) return;
        el.dataset.tool = problem.tool === "tester" ? "laptop" : problem.tool; await stepOut();
        r = target.getBoundingClientRect(); await walkTo(r.left - w - 4, r.bottom - hh + 4);
        await climbTo(r.left + Math.min(r.width * 0.4, 90), r.top - hh + 12); el.classList.remove("left"); setPose("work");
      } else { say(`<b>${grab}</b>`); await wait(1800); }
      if (!alive()) return;
      // A resize, a turned phone or the page moving under him: he steps back onto the same row.
      const reanchor = () => { if (!alive() || !el.classList.contains("work")) return; const q = target.getBoundingClientRect(); el.style.transition = "opacity .25s"; el.style.left = `${q.left + Math.min(q.width * 0.4, 90)}px`; el.style.top = `${q.top - hh + 12 + sy()}px`; };
      const ro = new ResizeObserver(reanchor); ro.observe(target); ro.observe(document.body);
      addEventListener("resize", reanchor); addEventListener("orientationchange", reanchor);
      // News loading above the row moves it without resizing it, so he also checks once a second.
      const tick = setInterval(reanchor, 1000);
      stop = () => { ro.disconnect(); clearInterval(tick); removeEventListener("resize", reanchor); removeEventListener("orientationchange", reanchor); };
      await narrate([fix, check], 3200);
      // He stays at work until the check clears (a new problem value), then steps back and checks it.
    })();
    return () => { run.current++; clearTimeout(capT); cancelAnimationFrame(follow); stop(); };
  }, [problem, view]);

  // The check cleared: he steps back, looks at it, gives a thumbs up and walks home.
  const had = useRef<Problem | null>(null);
  useEffect(() => {
    const prev = had.current; had.current = problem;
    const el = th.current, c = cap.current, h = home.current;
    if (!prev || problem || !el || !c || !h || !el.classList.contains("on")) return;
    (async () => {
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
      el.innerHTML = SVG; const left = (p: string) => (el.className = `tb on ${p} left`);
      c.innerHTML = `<b>${prev.outcome ?? "Fixed and checked."}</b>`; const sy0 = document.querySelector<HTMLElement>(".socdesk")?.scrollTop ?? 0; const r0 = el.getBoundingClientRect(); c.style.left = `${Math.max(6, Math.min(innerWidth - c.offsetWidth - 6, r0.left + r0.width / 2 - c.offsetWidth / 2))}px`; c.style.top = `${Math.max(6, r0.top - c.offsetHeight - 4) + sy0}px`; c.classList.add("on"); setTimeout(() => c.classList.remove("on"), 1800);
      left("chin"); await wait(1100); left("nod"); await wait(1050); left("thumb"); await wait(900);
      const r = h.getBoundingClientRect(); el.className = "tb on walk left"; el.style.transition = "left 4s linear, top 4s linear"; el.style.left = `${r.left}px`; el.style.top = `${r.bottom - el.offsetHeight + (document.querySelector<HTMLElement>(".socdesk")?.scrollTop ?? 0)}px`;
      await wait(4000); el.className = "tb";
    })();
  }, [problem]);

  return (
    <>
      <div className="tb-home" ref={home} aria-hidden="true">
        <svg viewBox="0 0 30 26"><path d="M2 12 L15 2 L28 12" fill="none" stroke="#e8893a" strokeWidth="2" strokeLinejoin="round" /><rect x="5" y="11" width="20" height="14" rx="1.5" fill="#2a1a10" stroke="#e8893a" strokeWidth="1.2" /><rect x="11" y="15" width="8" height="10" fill="#120a06" /><rect className="door" x="11" y="15" width="8" height="10" fill="#e8893a" /></svg>
      </div>
      <div className="tb-layer" ref={layer} aria-hidden="true">
        <div className="tb" ref={th} />
        <div className="tb-cap" ref={cap} />
      </div>
      <button type="button" className="tb-follow-chip" ref={chip} onClick={() => onDesk?.()}>Follow me</button>
      <button type="button" className={`tb-talk${speaking ? " on" : ""}`} onClick={hear} aria-label={speaking ? "Stop Themba" : "Tap to hear Themba, the technical guy"} />
    </>
  );
}

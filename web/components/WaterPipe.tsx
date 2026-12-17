"use client";

import { useEffect, useRef } from "react";

type P = { s: number; lane: number; v: number; ph: number; r: number; gold: boolean };

/**
 * The intro loader: a line of flowing data. Braided streams of small glowing particles run along a
 * gentle path from the first stage to the front, and each stage marker lights up with a burst as
 * the stream reaches it. The front reaches stage k exactly as title k appears, so the line and the
 * text stay in step. Drawn on a canvas every frame. progressRef holds 0..1 along the whole line.
 */
export default function WaterPipe({
  stages,
  progressRef,
  active,
}: {
  stages: string[];
  progressRef: React.MutableRefObject<number>;
  active: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    const ps: P[] = [];
    const lit: number[] = stages.map(() => -1);
    let last = performance.now();
    const rnd = (a: number, b: number) => a + Math.random() * (b - a);
    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const t = now / 1000;
      const dpr = window.devicePixelRatio || 1;
      const w = cv.clientWidth, h = cv.clientHeight;
      // A hidden or not yet laid out canvas has no width: drawing the route then would never end.
      if (w < 48 || h < 8 || document.hidden) { raf = requestAnimationFrame(draw); return; }
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const pad = 16, y0 = 16;
      const len = w - 2 * pad;
      const n = stages.length;
      const path = (s: number) => [pad + s * len, y0 + Math.sin(s * Math.PI * 3) * 3] as const;
      const p = Math.max(0, Math.min(1, progressRef.current));
      // Night: gold on the dark map. Day: deep brown on the light sand, drawn normally rather than added as light.
      const day = document.documentElement.dataset.theme === "day";
      const C = day
        ? { guide: "rgba(60,40,24,0.3)", a: (x: number) => `rgba(92,52,22,${x})`, b: (x: number) => `rgba(140,86,40,${x})`, head: "rgba(60,32,12,0.95)", ring: (x: number) => `rgba(92,52,22,${x})`, dotOn: "#3b220f", dot: "#6e4626", dotOff: "rgba(60,40,24,0.35)", text: "#140d07", textOff: "rgba(20,13,7,0.6)", glow: "rgba(110,70,38,0.7)", blend: "source-over" as GlobalCompositeOperation }
        : { guide: "rgba(255,255,255,0.18)", a: (x: number) => `rgba(233,196,106,${x})`, b: (x: number) => `rgba(251,231,176,${x})`, head: "rgba(255,255,255,0.95)", ring: (x: number) => `rgba(233,196,106,${x})`, dotOn: "#ffffff", dot: "#e9c46a", dotOff: "rgba(255,255,255,0.3)", text: "#ffffff", textOff: "rgba(255,255,255,0.55)", glow: "rgba(233,196,106,0.95)", blend: "lighter" as GlobalCompositeOperation };

      // The route ahead: a faint dotted guide.
      ctx.fillStyle = C.guide;
      for (let s = p, step = Math.max(0.002, 6 / len); s <= 1; s += step) {
        const [x, y] = path(s);
        ctx.fillRect(x, y - 0.5, 1.5, 1);
      }

      // Particles: dense braided streams from the start to the front.
      const want = Math.floor(p * 340);
      while (ps.length < want) ps.push({ s: rnd(0, p), lane: rnd(-1, 1), v: rnd(0.12, 0.3), ph: rnd(0, 6.28), r: rnd(0.6, 1.6), gold: Math.random() < 0.55 });
      if (ps.length > want) ps.length = want;
      ctx.globalCompositeOperation = C.blend;
      for (const q of ps) {
        q.s += q.v * dt;
        if (q.s > p) { q.s = Math.random() * 0.02; q.v = rnd(0.12, 0.3); }
        const [x, y] = path(q.s);
        // three braided strands that cross and separate as they flow
        const strand = Math.sin(q.s * 40 + q.ph * 3 - t * 3) * 4.5 * q.lane;
        const near = Math.max(0, 1 - (p - q.s) * 20);
        const a = 0.45 + 0.4 * Math.abs(Math.sin(t * 3 + q.ph)) + near * 0.3;
        ctx.fillStyle = q.gold ? C.a(Math.min(1, a)) : C.b(Math.min(1, a));
        ctx.beginPath();
        ctx.arc(x, y + strand, q.r + near * 0.8, 0, Math.PI * 2);
        ctx.fill();
      }
      // the front: a bright head with a soft glow
      if (p > 0) {
        const [fx, fy] = path(p);
        const g = ctx.createRadialGradient(fx, fy, 0, fx, fy, 16);
        g.addColorStop(0, C.head);
        g.addColorStop(0.25, C.a(0.6));
        g.addColorStop(1, C.a(0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(fx, fy, 16, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = "source-over";

      // Stage markers: light up with a burst when the stream arrives.
      for (let k = 0; k < n; k++) {
        const s = k / (n - 1);
        const [x, y] = path(s);
        const reached = p >= s - 0.002;
        if (reached && lit[k] < 0) lit[k] = t;
        const on = k === activeRef.current;
        if (lit[k] >= 0) {
          const age = t - lit[k];
          if (age < 0.9) {
            ctx.strokeStyle = C.ring(0.8 * (1 - age / 0.9));
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(x, y, 6 + age * 24, 0, Math.PI * 2);
            ctx.stroke();
          }
          // a few particles orbit a reached stage
          ctx.globalCompositeOperation = C.blend;
          for (let j = 0; j < 6; j++) {
            const ang = t * (on ? 2.4 : 1.2) + (j * Math.PI) / 3;
            ctx.fillStyle = j % 3 ? C.b(0.85) : C.a(0.85);
            ctx.beginPath();
            ctx.arc(x + Math.cos(ang) * 8, y + Math.sin(ang) * 8, 1.1, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.globalCompositeOperation = "source-over";
        }
        ctx.beginPath();
        ctx.arc(x, y, on ? 5 : 3.5, 0, Math.PI * 2);
        ctx.fillStyle = reached ? (on ? C.dotOn : C.dot) : C.dotOff;
        if (on) { ctx.shadowColor = C.glow; ctx.shadowBlur = 14 + Math.sin(t * 5) * 4; }
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.font = `${on ? 600 : 400} 11px Inter, system-ui, sans-serif`;
        ctx.textAlign = k === 0 ? "left" : k === n - 1 ? "right" : "center";
        ctx.fillStyle = reached ? C.text : C.textOff;
        ctx.fillText(stages[k], k === 0 ? x - 4 : k === n - 1 ? x + 4 : x, y + 22);
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stages.join("|"), progressRef]);
  return <canvas ref={ref} className="intro-water" aria-hidden />;
}

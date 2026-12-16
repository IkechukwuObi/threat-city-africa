"use client";

import { useEffect, useRef } from "react";

/** A short line of flowing data on the SOC desk: braided streams of glowing particles, drawn on a
 * canvas so it always runs. Slower and red when the stage it leads from is down. */
export default function DataStream({ bad = false }: { bad?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const ps = Array.from({ length: 60 }, () => ({ s: Math.random(), lane: Math.random() * 2 - 1, v: 0.35 + Math.random() * 0.45, r: 0.5 + Math.random() * 1.1, ph: Math.random() * 6.28, gold: Math.random() < 0.15 }));
    let raf = 0, last = performance.now();
    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const t = now / 1000;
      const dpr = window.devicePixelRatio || 1;
      const w = cv.clientWidth, h = cv.clientHeight;
      if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = "lighter";
      const mid = h / 2;
      for (const p of ps) {
        p.s += p.v * dt * (bad ? 0.3 : 1);
        if (p.s > 1) p.s -= 1;
        const x = 3 + p.s * (w - 6);
        const y = mid + Math.sin(p.s * 14 + p.ph * 2 - t * 3) * (h / 2 - 2) * 0.6 * p.lane;
        // fade in at the start and out at the end, so it reads as one continuous flow
        const edge = Math.min(1, p.s * 6, (1 - p.s) * 6);
        const a = edge * (0.5 + 0.45 * Math.abs(Math.sin(t * 3 + p.ph)));
        ctx.fillStyle = bad ? `rgba(243,150,130,${a})` : p.gold ? `rgba(233,196,106,${a})` : `rgba(127,231,245,${a})`;
        ctx.beginPath();
        ctx.arc(x, y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = "source-over";
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [bad]);
  return <canvas ref={ref} className="sd-flow-stream" aria-hidden />;
}

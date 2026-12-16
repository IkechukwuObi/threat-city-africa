"use client";

import { useEffect, useRef } from "react";

/** A short pipe on the SOC desk with data particles flowing through it, drawn on a canvas so it always runs. */
export default function DataStream({ bad = false }: { bad?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const ps = Array.from({ length: 26 }, () => ({ x: Math.random(), y: Math.random() * 2 - 1, v: 0.25 + Math.random() * 0.5, r: 0.6 + Math.random() * 1, ph: Math.random() * 6.28 }));
    let raf = 0, last = performance.now();
    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const dpr = window.devicePixelRatio || 1;
      const w = cv.clientWidth, h = cv.clientHeight;
      if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.beginPath();
      ctx.roundRect(0.5, 0.5, w - 1, h - 1, h / 2);
      ctx.strokeStyle = bad ? "rgba(229,83,58,0.45)" : "rgba(127,231,245,0.35)";
      ctx.stroke();
      ctx.globalCompositeOperation = "lighter";
      for (const p of ps) {
        p.x += p.v * dt * (bad ? 0.35 : 1);
        if (p.x > 1) p.x -= 1;
        const yy = h / 2 + p.y * (h / 2 - 2) + Math.sin(now / 300 + p.ph) * 0.8;
        ctx.fillStyle = bad ? "rgba(243,180,166,0.85)" : p.ph < 0.8 ? "rgba(233,196,106,0.9)" : "rgba(127,231,245,0.9)";
        ctx.beginPath();
        ctx.arc(2 + p.x * (w - 4), yy, p.r, 0, Math.PI * 2);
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

"use client";

import { useEffect, useRef } from "react";

/**
 * A short glass pipe on the SOC desk that fills with water and then keeps
 * flowing. Its colour is the health of the stage it leads from: green when everything answers, amber
 * when a few do not, red when many do not, and the water drops and slows as it gets worse.
 */
export type FlowLevel = "ok" | "warn" | "bad";
const PALETTE: Record<FlowLevel, { edge: string; top: string; mid: string; low: string; level: number; speed: number }> = {
  ok: { edge: "rgba(63,180,137,0.55)", top: "#b9f0d6", mid: "#3fb489", low: "#1d5c44", level: 0.8, speed: 1 },
  warn: { edge: "rgba(233,196,106,0.55)", top: "#fbe7b0", mid: "#e9c46a", low: "#8a6420", level: 0.6, speed: 0.6 },
  bad: { edge: "rgba(243,150,130,0.55)", top: "#f6b3a3", mid: "#e5533a", low: "#7a2617", level: 0.35, speed: 0.35 },
};

/* Day mode on the sand base: the same three states, deeper and stronger so they read in daylight. */
const DAY: typeof PALETTE = {
  ok: { edge: "rgba(13,138,74,0.65)", top: "#46c486", mid: "#0d8a4a", low: "#05502a", level: 0.8, speed: 1 },
  warn: { edge: "rgba(168,116,0,0.65)", top: "#f0b23a", mid: "#b87400", low: "#6b4200", level: 0.6, speed: 0.6 },
  bad: { edge: "rgba(192,21,12,0.65)", top: "#ef5b4e", mid: "#c0150c", low: "#6e0b06", level: 0.35, speed: 0.35 },
};

export default function DataStream({ level: health = "ok" }: { level?: FlowLevel }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const bubbles = Array.from({ length: 9 }, (_, k) => ({ s: k / 9 + Math.random() * 0.08, v: 0.22 + Math.random() * 0.2, r: 0.4 + Math.random() * 0.5, ph: Math.random() * 6.28 }));
    const born = performance.now();
    let c = PALETTE[health];
    let raf = 0, last = born, level = c.level;
    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const t = now / 1000;
      c = (document.documentElement.dataset.theme === "day" ? DAY : PALETTE)[health];
      const dpr = window.devicePixelRatio || 1;
      const w = cv.clientWidth, h = cv.clientHeight;
      if (w < 16 || h < 6 || document.hidden) { raf = requestAnimationFrame(draw); return; }
      if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const pad = 2, tube = Math.min(5, h - 2), y = h / 2, top = y - tube / 2, bottom = y + tube / 2;
      const speed = c.speed;
      // Fill from left to right when it first appears, then stay full and keep flowing.
      const fillP = Math.min(1, (now - born) / 1400);
      const front = pad + (w - 2 * pad) * (1 - Math.pow(1 - fillP, 3));
      level += (c.level - level) * Math.min(1, dt * 2);
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(pad, top, w - 2 * pad, tube, tube / 2);
      ctx.fillStyle = "rgba(255,255,255,0.05)";
      ctx.fill();
      ctx.strokeStyle = c.edge;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.clip();
      // Water with a wavy surface and, while it fills, a rounded leading edge.
      const surface = bottom - tube * level;
      const g = ctx.createLinearGradient(0, surface, 0, bottom);
      g.addColorStop(0, c.top); g.addColorStop(0.5, c.mid); g.addColorStop(1, c.low);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(pad, bottom);
      for (let x = pad; x <= front; x += 1.5) {
        const s = Math.sin(x / 7 - t * 5 * speed) * 0.5 + Math.sin(x / 3 + t * 3 * speed) * 0.2;
        ctx.lineTo(x, surface + s);
      }
      if (fillP < 1) ctx.quadraticCurveTo(front + 4 + Math.sin(t * 6), (surface + bottom) / 2, front, bottom);
      else ctx.lineTo(w - pad, bottom);
      ctx.closePath();
      ctx.fill();
      // A brighter current sliding along with the flow.
      const cx = pad + ((t * 40 * speed) % (w + 40)) - 20;
      const x0 = Math.max(pad, cx - 20), x1 = Math.min(front, cx + 20);
      if (x1 > x0) {
        const cg = ctx.createLinearGradient(cx - 20, 0, cx + 20, 0);
        cg.addColorStop(0, "rgba(255,248,225,0)");
        cg.addColorStop(0.5, "rgba(255,248,225,0.4)");
        cg.addColorStop(1, "rgba(255,248,225,0)");
        ctx.fillStyle = cg;
        ctx.fillRect(x0, surface, x1 - x0, bottom - surface);
      }
      // Bubbles carried along by the water.
      ctx.fillStyle = "rgba(255,255,255,0.7)";
      for (const b of bubbles) {
        b.s += b.v * dt * speed;
        if (b.s > 1) b.s -= 1;
        const bx = pad + b.s * (w - 2 * pad);
        if (bx > front - 3) continue;
        const by = Math.max(surface + 1, y + 1 + Math.sin(b.s * 20 + b.ph + t * 2) * tube * level * 0.25);
        ctx.beginPath();
        ctx.arc(bx, by, b.r, 0, Math.PI * 2);
        ctx.fill();
      }
      // Glass shine.
      ctx.fillStyle = "rgba(255,255,255,0.14)";
      ctx.fillRect(pad + 3, top + 0.6, w - 2 * pad - 6, 0.8);
      ctx.restore();
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [health]);
  return <canvas ref={ref} className="sd-flow-stream" aria-hidden />;
}

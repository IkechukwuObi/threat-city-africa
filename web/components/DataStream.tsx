"use client";

import { useEffect, useRef } from "react";

/**
 * A short glass pipe on the SOC desk that fills with water in the site's gold accent, then keeps
 * flowing: a wavy surface, a moving current and bubbles carried along. Drawn on a canvas so it always
 * runs. When the stage it leads from is down, the water drops low, slows and turns the alert red.
 */
export default function DataStream({ bad = false }: { bad?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const bubbles = Array.from({ length: 9 }, (_, k) => ({ s: k / 9 + Math.random() * 0.08, v: 0.22 + Math.random() * 0.2, r: 0.7 + Math.random() * 0.9, ph: Math.random() * 6.28 }));
    const born = performance.now();
    let raf = 0, last = born, level = bad ? 0.35 : 0.8;
    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const t = now / 1000;
      const dpr = window.devicePixelRatio || 1;
      const w = cv.clientWidth, h = cv.clientHeight;
      if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const pad = 2, tube = Math.min(12, h - 4), y = h / 2, top = y - tube / 2, bottom = y + tube / 2;
      const speed = bad ? 0.35 : 1;
      // Fill from left to right when it first appears, then stay full and keep flowing.
      const fillP = Math.min(1, (now - born) / 1400);
      const front = pad + (w - 2 * pad) * (1 - Math.pow(1 - fillP, 3));
      level += ((bad ? 0.35 : 0.8) - level) * Math.min(1, dt * 2);
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(pad, top, w - 2 * pad, tube, tube / 2);
      ctx.fillStyle = "rgba(255,255,255,0.05)";
      ctx.fill();
      ctx.strokeStyle = bad ? "rgba(243,150,130,0.5)" : "rgba(233,196,106,0.5)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.clip();
      // Water with a wavy surface and, while it fills, a rounded leading edge.
      const surface = bottom - tube * level;
      const g = ctx.createLinearGradient(0, surface, 0, bottom);
      if (bad) { g.addColorStop(0, "#f6b3a3"); g.addColorStop(0.55, "#e5533a"); g.addColorStop(1, "#7a2617"); }
      else { g.addColorStop(0, "#fbe7b0"); g.addColorStop(0.5, "#e9c46a"); g.addColorStop(1, "#8a6420"); }
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(pad, bottom);
      for (let x = pad; x <= front; x += 1.5) {
        const s = Math.sin(x / 7 - t * 5 * speed) * 1.1 + Math.sin(x / 3 + t * 3 * speed) * 0.4;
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
        const by = Math.max(surface + 2, y + 1 + Math.sin(b.s * 20 + b.ph + t * 2) * tube * level * 0.25);
        ctx.beginPath();
        ctx.arc(bx, by, b.r, 0, Math.PI * 2);
        ctx.fill();
      }
      // Glass shine.
      ctx.fillStyle = "rgba(255,255,255,0.14)";
      ctx.fillRect(pad + 3, top + 1.5, w - 2 * pad - 6, 1.5);
      ctx.restore();
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [bad]);
  return <canvas ref={ref} className="sd-flow-stream" aria-hidden />;
}

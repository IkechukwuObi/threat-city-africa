"use client";

import { useEffect, useRef } from "react";

/**
 * The intro loader: a glass pipe that fills with moving water, drawn on a canvas each frame so it
 * runs whatever the page's CSS motion rules are. Water reaches stage k exactly as title k appears,
 * so the pipeline and the text move together. progressRef holds 0..1 along the whole pipe.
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
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    const draw = (now: number) => {
      const dpr = window.devicePixelRatio || 1;
      const w = cv.clientWidth, h = cv.clientHeight;
      if (cv.width !== w * dpr || cv.height !== h * dpr) { cv.width = w * dpr; cv.height = h * dpr; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const pad = 16, y = 18, tube = 12, r = 12;
      const n = stages.length;
      const xs = stages.map((_, k) => pad + ((w - 2 * pad) * k) / (n - 1));
      const p = Math.max(0, Math.min(1, progressRef.current));
      const front = pad + (w - 2 * pad) * p;
      const t = now / 1000;
      // Glass pipe.
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(pad, y - tube / 2, w - 2 * pad, tube, tube / 2);
      ctx.fillStyle = "rgba(255,255,255,0.06)";
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.28)";
      ctx.lineWidth = 1;
      ctx.stroke();
      // Water inside the pipe, up to the front, with a moving wavy surface and a rounded leading edge.
      ctx.clip();
      if (front > pad) {
        const g = ctx.createLinearGradient(0, y - tube / 2, 0, y + tube / 2);
        g.addColorStop(0, "#7fe7f5");
        g.addColorStop(0.5, "#2fb3d4");
        g.addColorStop(1, "#13668f");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(pad, y + tube / 2);
        for (let x = pad; x <= front; x += 2) {
          const s = Math.sin(x / 9 - t * 5) * 1.6 + Math.sin(x / 4 + t * 3) * 0.6;
          ctx.lineTo(x, y - tube / 2 + 3 + s);
        }
        // the leading edge swells and wobbles like a moving front
        const bulge = 5 + Math.sin(t * 6) * 1.5;
        ctx.quadraticCurveTo(front + bulge, y, front, y + tube / 2);
        ctx.closePath();
        ctx.fill();
        // Highlight streaks and bubbles moving along the flow.
        ctx.fillStyle = "rgba(255,255,255,0.55)";
        for (let k = 0; k < 14; k++) {
          const bx = pad + (((t * 60 + k * 47) % (w - 2 * pad)));
          if (bx > front - 4) continue;
          const by = y + Math.sin(k * 1.7 + t * 2) * 2.5;
          ctx.beginPath();
          ctx.arc(bx, by, 1 + (k % 3) * 0.5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = "rgba(255,255,255,0.18)";
        ctx.fillRect(pad, y - tube / 2 + 1, front - pad, 2);
      }
      ctx.restore();
      // Stage tanks: they fill as the water reaches them.
      xs.forEach((x, k) => {
        const reached = front >= x - 1;
        const fill = reached ? Math.min(1, (front - x) / 30 + (k === n - 1 && p >= 1 ? 1 : 0.35)) : 0;
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(6,10,17,0.85)";
        ctx.fill();
        ctx.clip();
        if (fill > 0) {
          const top = y + r - fill * 2 * r;
          const g = ctx.createLinearGradient(0, top, 0, y + r);
          g.addColorStop(0, "#7fe7f5");
          g.addColorStop(1, "#13668f");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.moveTo(x - r, y + r);
          for (let xx = x - r; xx <= x + r; xx += 1.5) ctx.lineTo(xx, top + Math.sin(xx / 3 + t * 4 + k) * 1.4);
          ctx.lineTo(x + r, y + r);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.lineWidth = k === active ? 2.5 : 1.5;
        ctx.strokeStyle = k === active ? "#ffffff" : reached ? "#7fe7f5" : "rgba(255,255,255,0.35)";
        if (k === active) { ctx.shadowColor = "rgba(127,231,245,0.9)"; ctx.shadowBlur = 12 + Math.sin(t * 5) * 4; }
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.font = `${k === active ? 600 : 400} 11px Inter, system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.fillStyle = reached ? "#ffffff" : "rgba(255,255,255,0.6)";
        ctx.fillText(stages[k], x, y + r + 15);
      });
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [stages, progressRef, active]);
  return <canvas ref={ref} className="intro-water" aria-hidden />;
}

"use client";

import { useEffect, useRef } from "react";

type P = { x: number; y: number; v: number; ph: number; r: number; hue: number };

/**
 * The intro loader: a glass pipe that fills with data. Hundreds of small glowing particles stream
 * along it and pool behind the front like water, and each stage's tank fills with swirling particles
 * when the flow reaches it. Drawn on a canvas every frame, so it runs whatever the page's CSS motion
 * rules are. The front reaches stage k exactly as title k appears, so pipe and text stay in step.
 * progressRef holds 0..1 along the whole pipe.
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
    const flow: P[] = [];
    const tanks: P[][] = stages.map(() => []);
    let last = performance.now();
    const rnd = (a: number, b: number) => a + Math.random() * (b - a);
    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const dpr = window.devicePixelRatio || 1;
      const w = cv.clientWidth, h = cv.clientHeight;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const pad = 16, y = 18, tube = 12, r = 12;
      const n = stages.length;
      const xs = stages.map((_, k) => pad + ((w - 2 * pad) * k) / (n - 1));
      const p = Math.max(0, Math.min(1, progressRef.current));
      const front = pad + (w - 2 * pad) * p;
      const t = now / 1000;

      // Glass pipe.
      ctx.beginPath();
      ctx.roundRect(pad, y - tube / 2, w - 2 * pad, tube, tube / 2);
      ctx.fillStyle = "rgba(255,255,255,0.04)";
      ctx.fill();
      ctx.strokeStyle = "rgba(127,231,245,0.30)";
      ctx.lineWidth = 1;
      ctx.stroke();

      // Data particles: enough to fill the length behind the front, streaming forward and pooling.
      const want = Math.floor(Math.max(0, front - pad) * 1.6);
      while (flow.length < want) flow.push({ x: rnd(pad, Math.max(pad + 1, front)), y: rnd(-1, 1), v: rnd(30, 90), ph: rnd(0, 6.28), r: rnd(0.7, 1.7), hue: Math.random() < 0.12 ? 40 : 188 });
      if (flow.length > want) flow.length = want;
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(pad, y - tube / 2, w - 2 * pad, tube, tube / 2);
      ctx.clip();
      ctx.globalCompositeOperation = "lighter";
      // a faint body of light behind the particles, so it reads as filled
      if (front > pad) {
        const g = ctx.createLinearGradient(pad, 0, front, 0);
        g.addColorStop(0, "rgba(47,179,212,0.10)");
        g.addColorStop(1, "rgba(127,231,245,0.30)");
        ctx.fillStyle = g;
        ctx.fillRect(pad, y - tube / 2, front - pad, tube);
      }
      for (const q of flow) {
        q.x += q.v * dt;
        if (q.x > front) { q.x = pad + Math.random() * 6; q.v = rnd(30, 90); }
        // near the front they crowd and slow, like water piling up
        const near = Math.max(0, 1 - (front - q.x) / 40);
        const yy = y + q.y * (tube / 2 - 2) * (1 - near * 0.3) + Math.sin(t * 4 + q.ph + q.x / 12) * 1.4;
        ctx.fillStyle = q.hue === 40 ? `rgba(233,196,106,${0.75 + near * 0.25})` : `rgba(127,231,245,${0.55 + near * 0.45})`;
        ctx.beginPath();
        ctx.arc(q.x, yy, q.r + near * 0.6, 0, Math.PI * 2);
        ctx.fill();
      }
      // the front: a bright, wobbling crest of data
      if (front > pad) {
        const crest = ctx.createRadialGradient(front, y, 0, front, y, 14);
        crest.addColorStop(0, "rgba(255,255,255,0.9)");
        crest.addColorStop(0.3, "rgba(127,231,245,0.6)");
        crest.addColorStop(1, "rgba(127,231,245,0)");
        ctx.fillStyle = crest;
        ctx.fillRect(front - 14, y - tube / 2, 18, tube);
      }
      ctx.restore();

      // Stage tanks: particles swirl in and pool as the flow arrives.
      xs.forEach((x, k) => {
        const reached = front >= x - 1;
        const level = reached ? Math.min(1, 0.25 + (front - x) / 40) : 0;
        const pool = tanks[k];
        const target = Math.round(level * 70);
        while (pool.length < target) pool.push({ x: rnd(-r, r), y: r, v: rnd(1, 2.5), ph: rnd(0, 6.28), r: rnd(0.8, 1.6), hue: Math.random() < 0.15 ? 40 : 188 });
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(6,10,17,0.9)";
        ctx.fill();
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, r - 1, 0, Math.PI * 2);
        ctx.clip();
        ctx.globalCompositeOperation = "lighter";
        const surface = y + r - level * 2 * r;
        for (const q of pool) {
          // each settles below the surface and drifts in a slow eddy
          const homeY = surface + 2 + ((q.ph * 37) % (Math.max(2, y + r - surface - 2)));
          q.y += (homeY - (y + q.y)) * 0.08;
          const px = x + q.x + Math.sin(t * q.v + q.ph) * 2.2;
          const py = y + q.y + Math.cos(t * q.v * 0.8 + q.ph) * 1.2;
          ctx.fillStyle = q.hue === 40 ? "rgba(233,196,106,0.85)" : "rgba(127,231,245,0.8)";
          ctx.beginPath();
          ctx.arc(px, py, q.r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
        const on = k === activeRef.current;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.lineWidth = on ? 2.5 : 1.5;
        ctx.strokeStyle = on ? "#ffffff" : reached ? "#7fe7f5" : "rgba(255,255,255,0.35)";
        if (on) { ctx.shadowColor = "rgba(127,231,245,0.9)"; ctx.shadowBlur = 12 + Math.sin(t * 5) * 4; }
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.font = `${on ? 600 : 400} 11px Inter, system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.fillStyle = reached ? "#ffffff" : "rgba(255,255,255,0.6)";
        ctx.fillText(stages[k], x, y + r + 15);
      });
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stages.join("|"), progressRef]);
  return <canvas ref={ref} className="intro-water" aria-hidden />;
}

"use client";

import { useEffect, useRef } from "react";

/** One piece of data on its way through the pipeline. */
type P = { s: number; lane: number; v: number; ph: number; r: number; sev: number; tag: number; held: boolean };

/** The real stages of Threat City's pipeline, the agents that work each one, and the form the data
 * takes when it leaves that stage. Pieter maps every record to OCSF, Ndawo places it, the detection
 * agents score it, Buza holds or caps what does not stand up, and Gcina opens the case. */
export const PIPELINE = [
  { stage: "Ingest", agents: "Vuna, Indaba", out: "raw feed lines" },
  { stage: "Normalise", agents: "Pieter", out: "OCSF records" },
  { stage: "Enrich", agents: "Ndawo", out: "placed records" },
  { stage: "Detect", agents: "Dumo, Lwazi, Khetha", out: "scored findings" },
  { stage: "Fact check", agents: "Buza", out: "checked findings" },
  { stage: "Desk", agents: "Gcina, Martin", out: "cases" },
];

/**
 * The intro loader, drawn as the data pipeline it is. Data flows left to right and changes form at
 * each stage: loose raw lines, then neat records in rows, then records tagged with a place, then
 * fewer and larger findings coloured by severity, then checked findings (some held back at the
 * check), and finally case cards arriving on the desk. progressRef holds 0..1 along the whole line,
 * kept in step with the titles. Night draws in gold light; day draws in deep brown ink.
 */
export default function WaterPipe({
  progressRef,
  done,
}: {
  progressRef: React.MutableRefObject<number>;
  done: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const doneRef = useRef(done);
  doneRef.current = done;
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    const ps: P[] = [];
    const n = PIPELINE.length;
    const lit: number[] = PIPELINE.map(() => -1);
    let last = performance.now();
    const rnd = (a: number, b: number) => a + Math.random() * (b - a);
    const rgba = (c: number[], a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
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
      const day = document.documentElement.dataset.theme === "day";
      const narrow = w < 560;
      const C = day
        ? { raw: [92, 52, 22], rec: [110, 70, 38], tag: [11, 106, 140], sev: [[192, 21, 12], [209, 77, 0], [168, 116, 0]], ink: [20, 13, 7], guide: [60, 40, 24], card: [251, 245, 234], cardEdge: [110, 70, 38], node: [110, 70, 38], blend: "source-over" as GlobalCompositeOperation }
        : { raw: [233, 196, 106], rec: [251, 231, 176], tag: [116, 194, 189], sev: [[240, 98, 87], [242, 153, 74], [242, 201, 76]], ink: [255, 255, 255], guide: [255, 255, 255], card: [251, 231, 176], cardEdge: [233, 196, 106], node: [233, 196, 106], blend: "lighter" as GlobalCompositeOperation };
      const pad = 18, y0 = 26;
      const len = w - 2 * pad;
      const xAt = (s: number) => pad + s * len;
      const p = Math.max(0, Math.min(1, doneRef.current ? 1 : progressRef.current));
      const seg = (s: number) => Math.min(n - 2, Math.max(0, Math.floor(s * (n - 1))));
      const nodeS = (k: number) => k / (n - 1);

      // The pipe: a faint track ahead, a stronger one behind the front.
      ctx.lineCap = "round";
      ctx.lineWidth = 16;
      ctx.strokeStyle = rgba(C.guide, day ? 0.12 : 0.08);
      ctx.beginPath(); ctx.moveTo(xAt(0), y0); ctx.lineTo(xAt(1), y0); ctx.stroke();
      if (p > 0) {
        ctx.strokeStyle = rgba(C.guide, day ? 0.1 : 0.07);
        ctx.beginPath(); ctx.moveTo(xAt(0), y0); ctx.lineTo(xAt(p), y0); ctx.stroke();
      }

      // What the data is called while it travels each stretch, written above the pipe.
      if (!narrow) {
        ctx.font = "italic 10px Ubuntu, Inter, system-ui, sans-serif";
        ctx.textAlign = "center";
        for (let k = 0; k < n - 1; k++) {
          const mid = (nodeS(k) + nodeS(k + 1)) / 2;
          ctx.fillStyle = rgba(C.ink, p >= nodeS(k) ? 0.75 : 0.32);
          ctx.fillText(PIPELINE[k].out, xAt(mid), y0 - 12);
        }
      }

      // The data itself. Its shape follows the stretch it is on.
      const want = Math.floor(p * 220);
      while (ps.length < want) ps.push({ s: rnd(0, p), lane: rnd(-1, 1), v: rnd(0.1, 0.22), ph: rnd(0, 6.28), r: rnd(0.6, 1.5), sev: Math.floor(rnd(0, 3)), tag: Math.random() < 0.5 ? 0 : 1, held: Math.random() < 0.18 });
      if (ps.length > want) ps.length = want;
      ctx.globalCompositeOperation = C.blend;
      for (const q of ps) {
        q.s += q.v * dt;
        if (q.s > p) { q.s = Math.random() * 0.03; q.v = rnd(0.1, 0.22); q.held = Math.random() < 0.18; }
        const k = seg(q.s);
        // Held at the check: a finding that does not stand up stops at Buza.
        if (q.held && q.s > nodeS(4)) continue;
        const x = xAt(q.s);
        const fade = q.held && k === 3 ? Math.max(0.15, 1 - (q.s - nodeS(3)) / (nodeS(4) - nodeS(3))) : 1;
        if (k === 0) {
          // Raw lines: loose, jittery, every size.
          const y = y0 + q.lane * 6 + Math.sin(t * 9 + q.ph * 5) * 1.6;
          ctx.fillStyle = rgba(C.raw, 0.55 + 0.35 * Math.abs(Math.sin(t * 3 + q.ph)));
          ctx.fillRect(x - q.r * 2, y - 0.6, q.r * 4, 1.3);
        } else if (k === 1) {
          // OCSF records: one shape, three neat rows.
          const y = y0 + Math.round(q.lane) * 4.5;
          ctx.fillStyle = rgba(C.rec, 0.9);
          ctx.fillRect(x - 1.6, y - 1.6, 3.2, 3.2);
        } else if (k === 2) {
          // Placed records: the same rows, each with a place tag.
          const y = y0 + Math.round(q.lane) * 4.5;
          ctx.fillStyle = rgba(C.rec, 0.9);
          ctx.fillRect(x - 1.6, y - 1.6, 3.2, 3.2);
          ctx.fillStyle = rgba(q.tag ? C.tag : C.sev[1], 0.95);
          ctx.beginPath(); ctx.arc(x + 3.4, y - 1.6, 1.2, 0, Math.PI * 2); ctx.fill();
        } else if (k === 3) {
          // Scored findings: fewer, larger, coloured by severity.
          if (q.r < 1) continue;
          const y = y0 + q.lane * 3;
          const d = 2.6 + q.r;
          ctx.fillStyle = rgba(C.sev[q.sev], 0.95 * fade);
          ctx.beginPath(); ctx.moveTo(x, y - d); ctx.lineTo(x + d, y); ctx.lineTo(x, y + d); ctx.lineTo(x - d, y); ctx.closePath(); ctx.fill();
        } else {
          // Checked findings becoming cases: small cards with the severity on the edge.
          if (q.r < 1) continue;
          const y = y0 + q.lane * 2;
          ctx.globalCompositeOperation = "source-over";
          ctx.fillStyle = rgba(C.card, day ? 1 : 0.95);
          ctx.strokeStyle = rgba(C.cardEdge, 0.9);
          ctx.lineWidth = 0.8;
          ctx.beginPath(); ctx.rect(x - 4.5, y - 3, 9, 6); ctx.fill(); ctx.stroke();
          ctx.fillStyle = rgba(C.sev[q.sev], 1);
          ctx.fillRect(x - 4.5, y - 3, 1.8, 6);
          ctx.globalCompositeOperation = C.blend;
        }
      }
      ctx.globalCompositeOperation = "source-over";

      // Stage markers: each lights with a ring when the data reaches it.
      const on = doneRef.current ? n - 1 : Math.min(n - 1, Math.floor(p * (n - 1) + 0.002));
      for (let k = 0; k < n; k++) {
        const s = nodeS(k);
        const x = xAt(s);
        const reached = p >= s - 0.002;
        if (reached && lit[k] < 0) lit[k] = t;
        if (lit[k] >= 0) {
          const age = t - lit[k];
          if (age < 0.9) {
            ctx.strokeStyle = rgba(C.node, 0.8 * (1 - age / 0.9));
            ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(x, y0, 9 + age * 22, 0, Math.PI * 2); ctx.stroke();
          }
        }
        ctx.beginPath();
        ctx.arc(x, y0, k === on ? 7 : 5.5, 0, Math.PI * 2);
        ctx.fillStyle = reached ? rgba(C.node, 1) : rgba(C.guide, day ? 0.22 : 0.25);
        if (k === on && !day) { ctx.shadowColor = rgba(C.node, 0.95); ctx.shadowBlur = 12 + Math.sin(t * 5) * 4; }
        ctx.fill();
        ctx.shadowBlur = 0;
        if (reached) {
          ctx.fillStyle = day ? "#fbf5ea" : "#1a120c";
          ctx.font = "700 8px Ubuntu, Inter, system-ui, sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(String(k + 1), x, y0 + 3);
        }
        const tx = k === 0 ? x - 6 : k === n - 1 ? x + 6 : x;
        ctx.textAlign = k === 0 ? "left" : k === n - 1 ? "right" : "center";
        ctx.font = `${k === on ? 700 : 600} 11px Ubuntu, Inter, system-ui, sans-serif`;
        ctx.fillStyle = rgba(C.ink, reached ? 1 : 0.55);
        ctx.fillText(PIPELINE[k].stage, tx, y0 + 22);
        if (!narrow) {
          ctx.font = "10px Ubuntu, Inter, system-ui, sans-serif";
          ctx.fillStyle = rgba(C.ink, reached ? 0.72 : 0.4);
          ctx.fillText(PIPELINE[k].agents, tx, y0 + 35);
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [progressRef]);
  return (
    <div className="intro-pipeline">
      <div className="ipl-head">
        <b>Data pipeline</b>
        <span>Public feeds in, checked cases out</span>
      </div>
      <canvas ref={ref} className="intro-water" aria-hidden />
      <p className="sr-only">
        Data pipeline: {PIPELINE.map((s) => `${s.stage} by ${s.agents}, giving ${s.out}`).join("; ")}.
      </p>
    </div>
  );
}

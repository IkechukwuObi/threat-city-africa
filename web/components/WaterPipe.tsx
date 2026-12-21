"use client";

import { useEffect, useRef } from "react";

/** One piece of data on its way through the pipeline. */
type P = { s: number; lane: number; v: number; ph: number; r: number; sev: number; tag: number; held: boolean; bit: string };

/** The real stages of Threat City's pipeline, the agents that work each one, and the form the data
 * takes when it leaves that stage. Pieter maps every record to OCSF, Riaan places it, the detection
 * agents score it, Mandla holds or caps what does not stand up, and Zanele opens the case. */
export const PIPELINE = [
  { stage: "Ingest", agents: "Sipho, Lerato", out: "raw feed lines" },
  { stage: "Normalise", agents: "Pieter", out: "OCSF records" },
  { stage: "Enrich", agents: "Riaan", out: "placed records" },
  { stage: "Detect", agents: "Craig, Michelle, Kagiso", out: "scored findings" },
  { stage: "Fact check", agents: "Mandla", out: "checked findings" },
  { stage: "Desk", agents: "Zanele, Martin", out: "cases" },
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
      const tight = w < 400;
      const C = day
        ? { raw: [92, 52, 22], rec: [110, 70, 38], tag: [11, 106, 140], sev: [[192, 21, 12], [209, 77, 0], [168, 116, 0]], ink: [20, 13, 7], guide: [60, 40, 24], card: [251, 245, 234], cardEdge: [110, 70, 38], node: [110, 70, 38], blend: "source-over" as GlobalCompositeOperation }
        : { raw: [233, 196, 106], rec: [251, 231, 176], tag: [47, 214, 198], sev: [[255, 74, 61], [255, 138, 31], [255, 210, 63]], ink: [255, 250, 240], guide: [255, 255, 255], card: [251, 231, 176], cardEdge: [233, 196, 106], node: [233, 196, 106], blend: "lighter" as GlobalCompositeOperation };
      const pad = 24, y0 = 28;
      const len = w - 2 * pad;
      const xAt = (s: number) => pad + s * len;
      const p = Math.max(0, Math.min(1, doneRef.current ? 1 : progressRef.current));
      const seg = (s: number) => Math.min(n - 2, Math.max(0, Math.floor(s * (n - 1))));
      const nodeS = (k: number) => k / (n - 1);

      // The pipe: a rounded glass tube, lit behind the data front.
      const tubeH = 18, tx0 = xAt(0) - 10, tw = len + 20;
      const tube = () => { ctx.beginPath(); ctx.roundRect(tx0, y0 - tubeH / 2, tw, tubeH, tubeH / 2); };
      const g0 = ctx.createLinearGradient(0, y0 - tubeH / 2, 0, y0 + tubeH / 2);
      g0.addColorStop(0, rgba(C.guide, day ? 0.05 : 0.07));
      g0.addColorStop(0.5, rgba(C.guide, day ? 0.12 : 0.03));
      g0.addColorStop(1, rgba(C.guide, day ? 0.06 : 0.09));
      ctx.fillStyle = g0; tube(); ctx.fill();
      if (p > 0) {
        const gl = ctx.createLinearGradient(tx0, 0, xAt(p), 0);
        gl.addColorStop(0, rgba(C.node, 0));
        gl.addColorStop(1, rgba(C.node, day ? 0.16 : 0.2));
        ctx.save(); tube(); ctx.clip();
        ctx.fillStyle = gl; ctx.fillRect(tx0, y0 - tubeH / 2, xAt(p) - tx0, tubeH);
        ctx.restore();
      }
      ctx.strokeStyle = rgba(C.guide, day ? 0.3 : 0.22); ctx.lineWidth = 1; tube(); ctx.stroke();
      ctx.strokeStyle = rgba(day ? [255, 255, 255] : C.guide, day ? 0.6 : 0.12);
      ctx.beginPath(); ctx.moveTo(tx0 + 10, y0 - tubeH / 2 + 2.5); ctx.lineTo(tx0 + tw - 10, y0 - tubeH / 2 + 2.5); ctx.stroke();

      // What the data is called while it travels each stretch, written above the pipe.
      if (!narrow) {
        ctx.font = "italic 10px Ubuntu, Inter, system-ui, sans-serif";
        ctx.textAlign = "center";
        for (let k = 0; k < n - 1; k++) {
          const mid = (nodeS(k) + nodeS(k + 1)) / 2;
          ctx.fillStyle = rgba(C.ink, p >= nodeS(k) ? 0.75 : 0.32);
          ctx.fillText(PIPELINE[k].out, xAt(mid), y0 - 14);
        }
      }

      // The data itself. Its shape follows the stretch it is on.
      const want = Math.floor(p * 220);
      while (ps.length < want) ps.push({ s: rnd(0, p), lane: rnd(-1, 1), v: rnd(0.1, 0.22), ph: rnd(0, 6.28), r: rnd(0.6, 1.5), sev: Math.floor(rnd(0, 3)), tag: Math.random() < 0.5 ? 0 : 1, held: Math.random() < 0.18, bit: Math.random() < 0.5 ? "0" : "1" });
      if (ps.length > want) ps.length = want;
      ctx.globalCompositeOperation = C.blend;
      ctx.textAlign = "center";
      for (const q of ps) {
        q.s += q.v * dt;
        if (q.s > p) { q.s = Math.random() * 0.03; q.v = rnd(0.1, 0.22); q.held = Math.random() < 0.18; }
        const k = seg(q.s);
        // Held at the check: a finding that does not stand up stops at Mandla.
        if (q.held && q.s > nodeS(4)) continue;
        const x = xAt(q.s);
        const fade = q.held && k === 3 ? Math.max(0.15, 1 - (q.s - nodeS(3)) / (nodeS(4) - nodeS(3))) : 1;
        if (k === 0) {
          // Raw feed lines: loose binary, flickering as it streams in.
          if (Math.random() < 0.04) q.bit = q.bit === "0" ? "1" : "0";
          const y = y0 + q.lane * 5 + Math.sin(t * 7 + q.ph * 5) * 1.2;
          ctx.font = `${q.r > 1.1 ? 600 : 400} ${q.r > 1.1 ? 9 : 8}px ui-monospace, SFMono-Regular, Menlo, monospace`;
          ctx.fillStyle = rgba(C.raw, 0.45 + 0.45 * Math.abs(Math.sin(t * 3 + q.ph)));
          ctx.fillText(q.bit, x, y + 3);
        } else if (k === 1) {
          // OCSF records: the same bits, now in three steady rows.
          const y = y0 + Math.round(q.lane) * 5;
          ctx.font = "600 8px ui-monospace, SFMono-Regular, Menlo, monospace";
          ctx.fillStyle = rgba(C.rec, 0.92);
          ctx.fillText(q.bit, x, y + 3);
        } else if (k === 2) {
          // Placed records: rows of bits, each carrying a place tag.
          const y = y0 + Math.round(q.lane) * 5;
          ctx.font = "600 8px ui-monospace, SFMono-Regular, Menlo, monospace";
          ctx.fillStyle = rgba(C.rec, 0.92);
          ctx.fillText(q.bit, x, y + 3);
          ctx.fillStyle = rgba(q.tag ? C.tag : C.sev[1], 0.95);
          ctx.beginPath(); ctx.arc(x + 4, y - 2, 1.3, 0, Math.PI * 2); ctx.fill();
        } else if (k === 3) {
          // Scored findings: fewer, larger, coloured by severity.
          if (q.r < 1) continue;
          const y = y0 + q.lane * 3;
          const d = 2.6 + q.r;
          ctx.fillStyle = rgba(C.sev[q.sev], 0.95 * fade);
          if (!day) { ctx.shadowColor = rgba(C.sev[q.sev], 0.9); ctx.shadowBlur = 8; }
          ctx.beginPath(); ctx.moveTo(x, y - d); ctx.lineTo(x + d, y); ctx.lineTo(x, y + d); ctx.lineTo(x - d, y); ctx.closePath(); ctx.fill();
          ctx.shadowBlur = 0;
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
        ctx.arc(x, y0, k === on ? 10 : 8.5, 0, Math.PI * 2);
        ctx.fillStyle = day ? "#fbf5ea" : "#2a170d";
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = reached ? rgba(C.node, 1) : rgba(C.guide, day ? 0.3 : 0.3);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, y0, k === on ? 7 : 6, 0, Math.PI * 2);
        ctx.fillStyle = reached ? rgba(C.node, 1) : rgba(C.guide, day ? 0.16 : 0.18);
        if (k === on && !day) { ctx.shadowColor = rgba(C.node, 0.95); ctx.shadowBlur = 12 + Math.sin(t * 5) * 4; }
        ctx.fill();
        ctx.shadowBlur = 0;
        if (reached) {
          ctx.fillStyle = day ? "#fbf5ea" : "#1a120c";
          ctx.font = "700 9px Ubuntu, Inter, system-ui, sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(String(k + 1), x, y0 + 3);
        }
        const tx = k === 0 ? x - 6 : k === n - 1 ? x + 6 : x;
        ctx.textAlign = k === 0 ? "left" : k === n - 1 ? "right" : "center";
        ctx.font = `${k === on ? 700 : 600} 11px Ubuntu, Inter, system-ui, sans-serif`;
        ctx.fillStyle = rgba(C.ink, reached ? 1 : 0.55);
        // On a phone the six names do not fit side by side: name only the stage running now.
        if (!tight || k === on) ctx.fillText(PIPELINE[k].stage, tx, y0 + 25);
        if (!narrow) {
          ctx.font = "10px Ubuntu, Inter, system-ui, sans-serif";
          ctx.fillStyle = rgba(C.ink, reached ? 0.72 : 0.4);
          ctx.fillText(PIPELINE[k].agents, tx, y0 + 38);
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

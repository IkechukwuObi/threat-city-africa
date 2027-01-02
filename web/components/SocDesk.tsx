"use client";

import { businessLine } from "@/lib/business";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  Desk,
  Latest,
  Soc,
  SocCase,
  Sources,
  ThreatEvent,
} from "@/lib/types";

import { colourOf, does, styleOf, titled } from "@/lib/titles";
import { freshness, freshRank } from "@/lib/caseFresh";
import { preloadCues, setCaseReading, speakLines, stopSpeaking, unlockSpeech } from "@/lib/voice";
import { AGENT_VOICES, keyOf } from "@/lib/voices";
import { assignCombos, caseScript } from "@/lib/narrate";
import { registerScreen } from "@/lib/screen";
import { caseConversation, collapseRepeats } from "@/lib/conversation";
import { checkDesk, socLead } from "@/lib/consistency";
import { safeSourceUrl } from "@/lib/events";
import { eventScope } from "@/lib/scope";
import DataStream, { type FlowLevel } from "./DataStream";
import Logo from "./Logo";
import RunningIncidents, { RI_CSS } from "./RunningIncidents";
import { getLive } from "@/lib/live";
import ClosedCases from "./ClosedCases";
import ContextMap, { isFresh } from "./ContextMap";

const SEV: Record<string, { n: number; label: string }> = {
  critical: { n: 1, label: "Critical" },
  high: { n: 2, label: "High" },
  medium: { n: 3, label: "Medium" },
  low: { n: 4, label: "Low" },
};
const sevOf = (s: string) => SEV[s] ?? SEV.medium;
const SAST = "Africa/Johannesburg";

const clock = (iso: string) =>
  new Intl.DateTimeFormat("en-ZA", {
    timeZone: SAST,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
const dayOf = (iso: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: SAST }).format(new Date(iso));
/** "13:13" today, "12 Dec 13:13" on an earlier day. */
/** When a finding was last confirmed: attack findings every refresh; a flaw or breach when it came onto the desk. */
const seenAt = (e: ThreatEvent) =>
  e.kind === "wave" || e.kind === "home" || e.kind === "network"
    ? e.observed_at
    : (e.first_seen ?? e.observed_at);
const when = (iso: string, today: string) =>
  dayOf(iso) === today
    ? clock(iso)
    : `${new Intl.DateTimeFormat("en-ZA", { timeZone: SAST, day: "numeric", month: "short" }).format(new Date(iso))} ${clock(iso)}`;

const SLA_TEXT: Record<string, string> = {
  "on track": "On track",
  "at risk": "At risk",
  breached: "Breached",
  met: "Response met",
  "met late": "Responded late",
};

/** When the first version of Threat City started running: 12 Oct 2026, 10:50 SAST. */
const LIVE_SINCE = "2026-10-12T08:50:00Z";

/** "2 mo 5 d 3 h" since the start, counted in calendar months in Johannesburg time. */
function runningFor(from: string, now: number): string {
  const sast = (ms: number) => new Date(ms + 2 * 3_600_000);
  const a = sast(new Date(from).getTime());
  const b = sast(now);
  let months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  const anchor = (m: number) => Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + m, a.getUTCDate(), a.getUTCHours(), a.getUTCMinutes());
  if (anchor(months) > b.getTime()) months -= 1;
  const restH = Math.max(0, Math.floor((b.getTime() - anchor(months)) / 3_600_000));
  const d = Math.floor(restH / 24), h = restH % 24;
  return `${months > 0 ? `${months} mo ` : ""}${d} d ${h} h`;
}


/** Due first: breached and nearest SLA at the top, the way an analyst works a queue. */
function byDue(a: SocCase, b: SocCase) {
  const due = (c: SocCase) =>
    c.sla && !c.sla.state.startsWith("met")
      ? new Date(c.sla.due).getTime()
      : Number.MAX_SAFE_INTEGER;
  return (
    due(a) - due(b) ||
    sevOf(a.severity).n - sevOf(b.severity).n ||
    (b.updated_at ?? "").localeCompare(a.updated_at ?? "")
  );
}

/** Where a finding's listed addresses sit, never finer than the data allows. */
function placeOf(e: ThreatEvent): string {
  if (e.kind === "breach" && e.lane === "fraud") return e.iso2 === "ZA" ? "Fraud and corruption, South Africa" : "Fraud and corruption";
  if (e.kind === "breach") return e.iso2 === "ZA" ? "Reported breach, South Africa" : "Reported breach";
  if (e.kind === "exploited") return "Exploited flaw, worldwide";
  if (e.global) return "Worldwide";
  if (e.region) return `${e.region}, ${e.country}`;
  return e.country ?? "Unknown";
}

function Avatar({ name }: { name: string }) {
  const n = name.replace(/ agent$/, "");
  return (
    <span
      className="avatar"
      style={{ background: colourOf(n) }}
      aria-hidden
    >
      {n.slice(0, 2)}
    </span>
  );
}

/** An agent's name with its job card, on hover, focus or tap. */
function Agent({ name }: { name: string }) {
  const [open, setOpen] = useState(false);
  const job = does(name);
  const style = styleOf(name);
  return (
    <span
      className="agent-tag"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
      >
        <Avatar name={name} />
        {titled(name)}
      </button>
      {open && job && (
        <span className="agent-card" role="tooltip">
          <b>{titled(name)}</b>
          {job}
          {style && <em>Writes: {style}</em>}
        </span>
      )}
    </span>
  );
}

function Ticker({
  items,
}: {
  items: { id: string; title: string; outlet?: string; url?: string; sa?: boolean; published?: string }[];
}) {
  const [paused, setPaused] = useState(false);
  if (!items.length) return null;
  const age = (iso?: string) => {
    const t = iso ? Date.parse(iso) : NaN;
    if (Number.isNaN(t)) return "";
    const m = Math.max(0, Math.round((Date.now() - t) / 60000));
    return m < 60 ? `${Math.max(1, m)} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
  };
  const newest = [...items].sort((a, b) => (Date.parse(b.published ?? "") || 0) - (Date.parse(a.published ?? "") || 0));
  const row = newest.map((n) => (
    <span key={n.id} className={`tick ${n.sa ? "tick-za" : ""}`}>
      {n.url ? (
        <a href={n.url} target="_blank" rel="noreferrer">
          {n.title}
        </a>
      ) : (
        n.title
      )}
      {n.outlet ? <small>{n.outlet}</small> : null}
      {age(n.published) ? <small className="tick-age">{age(n.published)}</small> : null}
    </span>
  ));
  return (
    <section className="ticker" aria-label="Cyber news">
      <span className="ticker-label">News</span>
      <div className={`ticker-track ${paused ? "paused" : ""}`}>
        <div className="ticker-run">
          {row}
          <span aria-hidden className="ticker-copy">
            {row}
          </span>
        </div>
      </div>
      <button
        className="ticker-pause"
        onClick={() => setPaused((p) => !p)}
        aria-pressed={paused}
      >
        {paused ? "Play" : "Pause"}
      </button>
    </section>
  );
}

const STAGES = ["New", "Triaged", "Investigating", "Response", "Monitoring", "Closed"];
const STAGE_HELP = [
  "The case was just opened from a new finding and is waiting for triage.",
  "Tier 1 scored and ranked it. It moves on only when new evidence arrives, not because time passes.",
  "New evidence came in, written on the case. An analyst agent is checking what else is linked to it.",
  "High or critical, with more than one source agreeing. The SOC Manager pre-approves; a human signs off before it moves on.",
  "The response is approved, by the SOC Manager or the human analyst. The case closes when the finding leaves every feed.",
  "Closed, with the reason written down. The resolution is above.",
];

const CASE_CSS = `
.cf { margin: 14px 0 6px; display: grid; gap: 12px; }
.cf-status { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; padding: 10px 12px; border: 1px solid var(--edge); border-radius: var(--r-sm); background: rgba(255,255,255,0.03); }
.cf-badge { font-family: var(--cond); font-weight: 700; font-size: 15px; letter-spacing: 0.06em; padding: 3px 10px; border-radius: 999px; border: 1px solid var(--text-2); color: var(--text); }
.cf-badge.closed { background: var(--text-2); color: var(--bg); }
.cf-fact { font-size: 13px; color: var(--text-2); }
.cf-fact b { color: var(--text); font-weight: 600; }
.cf-stages { display: grid; grid-template-columns: repeat(auto-fit, minmax(84px, 1fr)); gap: 4px; list-style: none; margin: 0; padding: 0; }
.cf-stages li { font-size: 11.5px; color: var(--muted); border-top: 3px solid var(--edge); padding-top: 4px; display: flex; flex-direction: column; align-items: flex-start; gap: 2px; }
.stage .cf-stages li { overflow-wrap: normal; word-break: normal; white-space: nowrap; }
.cf-stages li.done { color: var(--text-2); border-top-color: var(--text-2); }
.cf-stages li.now { color: var(--text); font-weight: 700; border-top-color: var(--text); }
.cf-resolution { border: 1px solid var(--text-2); border-radius: var(--r-sm); padding: 10px 12px; }
.cf-resolution h3, .cf-box h3, .cf-time h3 { margin: 0 0 6px; font-family: var(--cond); font-size: 16px; }
.cf-box { border: 1px solid var(--edge); border-radius: var(--r-sm); padding: 10px 12px; }
.cf-box p { margin: 0 0 6px; font-size: 13.5px; }
.cf-how { margin-top: 8px; } .cf-how summary { min-height: 44px; display: flex; align-items: center; cursor: pointer; font-weight: 600; } .cf-how ul { margin: 4px 0 0; padding-left: 18px; font-size: 13.5px; } .cf-how li { margin: 0 0 6px; } .cf-how a { color: var(--amber); }
.cf-box ul { margin: 0; padding-left: 18px; font-size: 13px; color: var(--text-2); }
.cf-approval { border-left: 4px solid var(--amber); }
.cf-approved { border-left-color: var(--green); }
.cf-sent-back { border-left-color: var(--high, #f2994a); }
.cf-time ol { list-style: none; margin: 0; padding: 0 0 0 14px; border-left: 2px solid var(--edge); display: grid; gap: 10px; }
.cf-time li { position: relative; font-size: 13.5px; }
.cf-time li::before { content: ""; position: absolute; left: -20px; top: 6px; width: 10px; height: 10px; border-radius: 50%; background: var(--bg); border: 2px solid var(--text-2); }
.cf-time li.change::before { background: var(--text); }
.cf-time time { display: block; font-size: 12px; color: var(--muted); }
.cf-time .tag { display: inline-block; font-size: 11px; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; border: 1px solid var(--text-2); border-radius: 999px; padding: 0 7px; margin-left: 6px; }

:root { --medium: #f4d35e; }
.ticker { width: 100%; box-sizing: border-box; }
.ticker .ticker-track { display: block; flex: 1 1 0; min-width: 0; padding-left: 0; gap: 0; animation: none; overflow: hidden; }
.ticker .ticker-run { display: inline-flex; width: max-content; animation: ticker 150s linear infinite; }
.ticker .ticker-run:hover { animation-play-state: paused; }
.guide { position: fixed; z-index: 60; width: 232px; background: rgba(8, 11, 17, 0.14); border: 1px solid rgba(255,255,255,0.08); border-radius: 14px; color: var(--text); text-shadow: 0 1px 3px rgba(0,0,0,0.85); touch-action: none; transition: background .15s, border-color .15s; }
.guide:hover { background: rgba(8, 11, 17, 0.3); }
.guide-face svg { opacity: 0.72; }
.guide-dragging, .guide-dragging:hover { background: transparent; border-color: rgba(255,255,255,0.04); opacity: 0.4; }
.guide-bar { display: flex; align-items: center; gap: 6px; padding: 5px 8px; cursor: grab; user-select: none; }
.guide-bar:active { cursor: grabbing; }
.guide-bar b { font-size: 12px; flex: 1; }
.guide-bar button { background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.14); color: var(--text-2); border-radius: 999px; padding: 1px 8px; cursor: pointer; font: inherit; font-size: 11px; }
.guide-face { width: 54px; height: 54px; flex: none; display: inline-flex; border-radius: 50%; animation: guideGlow 2.6s ease-in-out infinite; cursor: pointer; }
@keyframes guideGlow { 0%,100% { box-shadow: 0 0 10px 2px rgba(244,185,66,0.55), 0 0 26px 6px rgba(244,185,66,0.25); } 50% { box-shadow: 0 0 18px 5px rgba(244,185,66,0.85), 0 0 44px 12px rgba(244,185,66,0.38); } }
.guide-speaking .guide-face { animation-duration: 0.9s; }
.guide-face svg { width: 100%; height: 100%; }
.guide-mouth { transform-origin: 28px 31.4px; }
.guide-speaking .guide-mouth { animation: guideTalk .28s ease-in-out infinite alternate; }
@keyframes guideTalk { from { transform: scaleY(0.5); } to { transform: scaleY(1.5); } }
.guide-grip { display: none; }
.guide-list { list-style: none; margin: 0; padding: 4px 6px 6px; display: grid; gap: 1px; max-height: 34vh; overflow: auto; }
.guide-list button { width: 100%; text-align: left; background: none; border: 0; color: var(--text-2); padding: 4px 8px; border-radius: 6px; cursor: pointer; font: inherit; font-size: 12px; }
.guide-list button:hover, .guide-list button.on { background: rgba(255,255,255,0.1); color: var(--text); }
.guide-text { margin: 0; padding: 6px 10px 10px; font-size: 11px; line-height: 1.4; color: var(--text-2); border-top: 1px solid rgba(255,255,255,0.1); }
.guide-min { width: auto; background: transparent; border-color: transparent; box-shadow: none; backdrop-filter: none; }
.guide-min .guide-bar { padding: 0; }
.guide-min .guide-bar b, .guide-min .guide-bar button { display: none; }
.tick-age { color: var(--text-2); font-variant-numeric: tabular-nums; }
.sd-tiles { margin: 12px 0 0; display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; }
.sd-tiles .tile { text-align: left; cursor: pointer; display: grid; gap: 2px; align-content: start; background: var(--solid); color: var(--text); border: 1px solid var(--edge); border-top: 3px solid var(--text-2); border-radius: var(--r-sm); padding: 8px 12px; font: inherit; }
.sd-tiles .tile:hover, .sd-tiles .tile:focus-visible { border-color: var(--text-2); }
.sd-tiles .tile.on { background: rgba(255,255,255,0.06); border-top-color: var(--text); }
.sd-tiles .t-l { color: var(--muted); font-size: 12.5px; }
.sd-tiles .t-v { font-family: var(--cond); font-size: 24px; font-weight: 600; line-height: 1.15; }
.sd-tiles small { color: var(--muted); font-size: 12px; }
.sd-tiles .t-more { margin-top: 4px; font-size: 11.5px; color: var(--text-2); text-decoration: underline; }
.tile-panel { margin: 8px 0 0; padding: 12px 14px; background: var(--solid); border: 1px solid var(--edge); border-radius: var(--r-sm); font-size: 13.5px; }
.tile-panel h3 { margin: 0 0 6px; font-family: var(--cond); font-size: 17px; }
.tile-panel h4 { margin: 10px 0 4px; font-size: 13px; color: var(--text-2); }
.tile-panel p { margin: 0 0 6px; }
.tile-panel ul { margin: 0; padding-left: 18px; display: grid; gap: 3px; }
.tile-panel .linkish { background: none; border: 0; padding: 0; color: var(--text); font: inherit; text-decoration: underline; cursor: pointer; text-align: left; }
:root { --band: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='32' height='12' viewBox='0 0 32 12'%3E%3Cpath d='M16 .75 23.25 6 16 11.25 8.75 6Z' fill='none' stroke='%23d2cbbb' stroke-width='1.5'/%3E%3Cpath d='M16 3.5 19.5 6 16 8.5 12.5 6Z' fill='%23e9c46a'/%3E%3Cpath d='M0 4h3v4H0zM29 4h3v4h-3z' fill='%23a7a18f'/%3E%3C/svg%3E"); }
.sd-head::after { height: 12px; background-size: 32px 12px; opacity: 0.7; }
.cf-stages li { position: relative; }
.cf-stages li::before { content: ""; position: absolute; top: -3px; left: 0; right: 0; height: 3px; background: var(--text-2); transform: scaleX(0); transform-origin: left; }
.cf-stages li.done::before, .cf-stages li.now::before { animation: cf-fill 0.55s ease-out forwards; animation-delay: calc(var(--i) * 140ms); }
.cf-stages li.now::before { background: var(--text); }
.cf-stages .n { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; border-radius: 50%; border: 1px solid var(--muted); font-size: 10px; margin-right: 2px; }
.cf-stages li.done .n { background: var(--text-2); color: var(--bg); border-color: var(--text-2); }
.cf-stages li.now .n { background: var(--text); color: var(--bg); border-color: var(--text); animation: cf-pulse 1.8s ease-in-out infinite; }
.cf-help { margin: 0; font-size: 13px; color: var(--text-2); }
.cf-help b { color: var(--text); }
.stage-chip { display: inline-block; margin-left: 6px; padding: 0 7px; font-size: 11px; border: 1px solid var(--edge); border-radius: 999px; color: var(--text-2); }
@keyframes cf-fill { to { transform: scaleX(1); } }
@keyframes cf-pulse { 0%, 100% { box-shadow: 0 0 0 0 rgba(243,239,230,0.5); } 50% { box-shadow: 0 0 0 5px rgba(243,239,230,0); } }
@media (prefers-reduced-motion: reduce) { .cf-stages li::before { animation: none !important; transform: scaleX(1); } .cf-stages li.now .n { animation: none; } }
@media (max-width: 1180px) { .sd-queue { order: 1; } .sd-thread { order: 2; } .sd-context { order: 3; } }
@media (max-width: 1180px) { .sd-tiles { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (max-width: 760px) { .sd-tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
`;


function CaseFile({ kase, today }: { kase: SocCase; today: string }) {
  const closed = kase.state === "Closed" || kase.queue_state === "Closed";
  const stage = Math.max(0, Math.min(5, kase.stage ?? (closed ? 5 : 2)));
  const steps = kase.history ?? [];
  const closing = [...steps].reverse().find((x) => x.state === "Closed");
  const v = kase.verdict;
  return (
    <div className="cf">
      <div className="cf-status" role="status">
        <span className={`cf-badge ${closed ? "closed" : ""}`}>
          {closed ? "CLOSED" : "OPEN"}
        </span>
        <span className="cf-fact">
          Stage <b>{kase.state}</b>
        </span>
        <span className="cf-fact">
          Opened <b>{when(kase.opened_at, today)}</b>
        </span>
        <span className="cf-fact">
          {closed ? "Closed" : "Last checked"}{" "}
          <b>{when(kase.updated_at, today)}</b>
        </span>
        {kase.owner && (
          <span className="cf-fact">
            Owner <b>{titled(kase.owner)}</b>
          </span>
        )}
        {kase.sla && (
          <span className={`cf-fact sla-${kase.sla.state.replace(" ", "-")}`}>
            SLA <b>{SLA_TEXT[kase.sla.state] ?? kase.sla.state}</b>, {kase.sla.clock}
          </span>
        )}
      </div>
      {kase.corroboration?.line && (
        <p className={`cf-corro ${kase.corroboration.primary ? "primary" : ""}`}>
          <span className="cf-corro-k">{kase.corroboration.primary ? "Primary source" : "Sources"}</span>{" "}
          {kase.corroboration.primary?.url ? (
            <a href={kase.corroboration.primary.url} target="_blank" rel="noopener noreferrer">{kase.corroboration.line}</a>
          ) : (
            kase.corroboration.line
          )}
        </p>
      )}
      {(() => {
        // New today, or back in the news and why, with the date of the last new report, so an old case
        // never passes for a new one (Ike, 30 Dec).
        const f = freshness(kase);
        const ago = (iso: string) => { const h = Math.max(0, Math.round((Date.now() - +new Date(iso)) / 3600e3)); return h < 1 ? "less than an hour ago" : h === 1 ? "an hour ago" : `${h} hours ago`; };
        const when = (iso: string) => new Date(iso).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
        return (
          <div className={`cf-fresh ${f.tag ? `fresh-${f.tag}` : ""}`}>
            {f.tag === "new" && <p><b>New</b>, opened {when(kase.opened_at as string)} SAST, {ago(kase.opened_at as string)}.</p>}
            {f.tag === "resurfaced" && (
              <>
                <p><b>Resurfaced</b> (opened {when(kase.opened_at as string)} SAST). Why it came back:</p>
                <ol>{f.reasons.map((r, i) => <li key={i}><span className="num">{when(r.at)}</span> {r.agent ? `${r.agent}: ` : ""}{r.text}</li>)}</ol>
              </>
            )}
            {!f.tag && f.lastNew && <p>No new report since <b>{when(f.lastNew)} SAST</b>. It stays open while the story is still on the feeds.</p>}
          </div>
        );
      })()}
      {(() => {
        // Confidence, observation times and corrections (2 Jan, from a reader on the AI Lounge post):
        // so a visitor can tell a fresh, confirmed finding from a stale or unconfirmed one.
        const k = kase as SocCase;
        const when = (iso: string) => new Date(iso).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
        const fixes = k.corrections ?? [];
        if (!k.confidence && !k.observed && !fixes.length) return null;
        return (
          <div className="cf-prov">
            {k.confidence && (
              <p>
                <span className={`conf-chip conf-${k.confidence.label.toLowerCase()}`}>{k.confidence.label}</span> {k.confidence.reason}
              </p>
            )}
            {k.observed && (
              <p className="num">
                First seen <b>{when(k.observed.first_seen)} SAST</b>. Last confirmed <b>{when(k.observed.last_confirmed)} SAST</b>.
              </p>
            )}
            {fixes.length > 0 && (
              <details className="cf-corrections">
                <summary>Corrections ({fixes.length})</summary>
                <ol>{[...fixes].reverse().map((x, i) => <li key={i}><span className="num">{when(x.at)}</span> {x.text}</li>)}</ol>
              </details>
            )}
          </div>
        );
      })()}
      <ol className="cf-stages" aria-label="Case stage" key={kase.id}>
        {STAGES.map((n, i) => (
          <li
            key={n}
            className={i < stage ? "done" : i === stage ? "now" : ""}
            style={{ ["--i" as string]: i }}
            aria-current={i === stage ? "step" : undefined}
          >
            <span className="n">{i + 1}</span> {n}
          </li>
        ))}
      </ol>
      <p className="cf-help">
        <b>{STAGES[stage]}.</b> {STAGE_HELP[stage]}
      </p>
      {kase.approval?.needs === "human" && !closed && (
        <div className={`cf-box cf-approval cf-${kase.approval.status.replace(" ", "-")}`}>
          <h3>Human sign off</h3>
          <p>
            {kase.approval.status === "waiting"
              ? "Pre-approved by Thandi, the SOC Manager. Waiting for Martin, the human analyst, because " +
                (kase.approval.why ?? []).join(" and ") +
                "."
              : kase.approval.status === "approved"
                ? `Approved by ${kase.approval.by ?? "Martin"}${kase.approval.note ? `: ${kase.approval.note}` : "."}`
                : `Sent back by ${kase.approval.by ?? "Martin"}${kase.approval.note ? `: ${kase.approval.note}` : "."}`}
          </p>
        </div>
      )}
      {closed && (
        <div className="cf-resolution">
          <h3>Resolution</h3>
          <p>
            {closing?.note ?? "Closed."}{" "}
            {closing ? `${titled(closing.agent)}, ${when(closing.at, today)} SAST.` : ""}
          </p>
        </div>
      )}
      {v && (
        <div className="cf-box">
          <h3>
            Verdict, {Math.round(v.confidence * 100)} percent confidence
          </h3>
          <p>{v.call}</p>
          {v.factors.length > 0 && (
            <ul>
              {v.factors.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          )}
          {v.findings.length > 0 && (
            <details className="cf-how">
              <summary>How the call was made</summary>
              <p className="sd-sub">
                Each agent adds one view. The live feeds decide; behaviour and the baseline
                sharpen the call; news intel adds context and a small lift, and never opens or
                escalates a case by itself.
              </p>
              <ul>
                {v.findings.map((f) => (
                  <li key={f.agent + f.text}>
                    <b>{titled(f.agent)}:</b> {f.text}
                    {f.cites?.map((c) => {
                      const u = safeSourceUrl(c.url);
                      return u ? (
                        <span key={c.url}>
                          {" "}
                          <a href={u} target="_blank" rel="noopener noreferrer">{c.label}</a>
                        </span>
                      ) : null;
                    })}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {!closed && (kase.next_step || v.action) && (
            <p style={{ marginTop: 8 }}>
              <b>Advisory:</b> {kase.playbook?.steps?.[0] ?? v.action}
            </p>
          )}
        </div>
      )}
      {steps.length > 0 && (
        <div className="cf-time">
          <h3>What changed, step by step</h3>
          <ol>
            {steps.map((x, i) => {
              const change = /severity changed/i.test(x.note);
              return (
                <li key={`${x.at}-${i}`} className={change ? "change" : ""}>
                  <time dateTime={x.at}>{when(x.at, today)} SAST</time>
                  <b>{titled(x.agent)}</b>, {x.state}
                  {change && <span className="tag">Severity change</span>}
                  <div>{x.note}</div>
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </div>
  );
}

const FEEDS_CSS = `
.sd-feeds{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-height:44px;padding:10px 14px;border:1px solid var(--line,rgba(255,255,255,.12));border-radius:10px;color:inherit;text-decoration:none;font-size:14px}
.sd-feeds .sd-dot{width:9px;height:9px;border-radius:50%;background:#3fb27f;display:inline-block}
.sd-feeds.bad{border-color:#c4452b;color:#f3b4a6}
.sd-feeds.bad .sd-dot{background:#e5533a}
.sd-feeds-go{margin-left:auto;text-decoration:underline;opacity:.85}
.sd-title{display:flex;align-items:center;gap:12px}
.sd-flow{display:flex;align-items:center;flex-wrap:wrap;gap:4px 0;margin:10px 0 0;font-size:13px}
.sd-flow-stage{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 6px;color:inherit;text-decoration:none;border-radius:8px}
.sd-flow-stage:hover b{text-decoration:underline}
.sd-flow-stage span:last-child{color:var(--text-2,#9aa7b4)}
.sd-flow-stage.bad b,.sd-flow-stage.bad span:last-child{color:#f3b4a6}
.sd-flow-dot{width:9px;height:9px;border-radius:50%;background:#3fb27f;box-shadow:0 0 0 0 rgba(63,178,127,.6);animation:sd-live 2s ease-in-out infinite}
.sd-flow-stage.bad .sd-flow-dot{background:#e5533a;box-shadow:0 0 0 0 rgba(229,83,58,.6)}
.sd-flow-pipe{position:relative;width:64px;height:6px;border-radius:3px;background:rgba(95,211,230,.12);border:1px solid rgba(95,211,230,.35);overflow:hidden;margin:0 6px}
.sd-flow-pipe i{position:absolute;top:0;left:-20%;width:14px;height:4px;border-radius:2px;background:linear-gradient(90deg,rgba(127,231,245,0),#7fe7f5);box-shadow:0 0 6px #7fe7f5;animation:sd-run 1.6s linear infinite}
.sd-flow-pipe i:nth-child(2){animation-delay:.8s}
@keyframes sd-run{from{left:-20%}to{left:100%}}
.sd-flow-stream{display:block;width:96px;height:9px;margin:0 6px}
@media (max-width:760px){.sd-flow-stream{display:none}}
.sd-flow-stage:focus-visible{outline:2px solid var(--amber,#e9c46a);outline-offset:2px}
@keyframes sd-live{50%{box-shadow:0 0 0 5px rgba(63,178,127,0)}}
@media (max-width:760px){.sd-flow-pipe{display:none}.sd-flow{flex-direction:column;align-items:flex-start}}
.sd-feeds:focus-visible{outline:2px solid var(--amber,#e9c46a);outline-offset:2px}
`;

/** The shift on the desk right now, by the clock in Johannesburg. */
/** Shift bands in Johannesburg time: morning 06:00 to 11:59, afternoon 12:00 to 17:59,
 * evening 18:00 to 21:59, night 22:00 to 05:59. */
export function shiftOf(h: number): string {
  if (h >= 22 || h < 6) return "night shift";
  if (h >= 18) return "evening shift";
  if (h >= 12) return "afternoon shift";
  return "morning shift";
}

function shiftNow(t: number): string {
  const h = Number(new Intl.DateTimeFormat("en-ZA", { timeZone: "Africa/Johannesburg", hour: "2-digit", hour12: false }).format(new Date(t))) % 24;
  return shiftOf(h);
}

export default function SocDesk({
  data,
  events,
  headline,
  soc,
  desk,
  sources = null,
  news: newsFile = null,
  onCity,
  onAdmin,
  onReplayIntro,
}: {
  data: Latest;
  events: ThreatEvent[];
  headline: ThreatEvent[];
  soc: Soc | null;
  desk: Desk | null;
  sources?: Sources | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  news?: any;
  onCity?: () => void;
  onAdmin?: () => void;
  onReplayIntro?: () => void;
}) {
  const cases = useMemo(() => soc?.cases ?? [], [soc]);
  const allOpen = useMemo(
    // New cases lead, then resurfaced ones, then the rest by response time (Ike, 30 Dec).
    () => cases.filter((c) => c.state !== "Closed").sort((a, b) => freshRank(a) - freshRank(b) || byDue(a, b)),
    [cases],
  );
  // Fraud and corruption stories have their own lane (Ike, 22 Dec). They are not cyber incidents, so
  // the triage queue, the tiles and every cyber count leave them out.
  const open = useMemo(() => allOpen.filter((c) => c.lane !== "fraud"), [allOpen]);
  const fraud = useMemo(() => allOpen.filter((c) => c.lane === "fraud"), [allOpen]);
  // The desk shows cases closed in the last day; older ones live in the closed case archive.
  const closed = useMemo(
    () => cases.filter((c) => c.state === "Closed" && !(c as { story_of?: string }).story_of && Date.now() - +new Date(c.updated_at ?? 0) <= 24 * 3600e3),
    [cases],
  );
  // Ike's rule: blocklist and scanning cases stay at a third of the queue at most. The rest wait
  // under one "background noise" row, still one tap away.
  const [shownQueue, noiseHidden] = useMemo(() => {
    const isNoise = (c: { event_id?: string }) => /^(wave|subnet|home)-/.test(c.event_id ?? "");
    const news = open.filter((c) => !isNoise(c)).length;
    const cap = Math.max(3, Math.floor(news / 2));
    let n = 0;
    const shown: typeof open = [], hidden: typeof open = [];
    for (const c of open) (isNoise(c) && ++n > cap ? hidden : shown).push(c);
    return [shown, hidden];
  }, [open]);
  const [showNoise, setShowNoise] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  const [tile, setTile] = useState<string | null>(null);
  // Phones: long sections show their first screen, with Show more for the rest.
  const [unfold, setUnfold] = useState<{ thread?: boolean; queue?: boolean; context?: boolean }>({});
  const kase = cases.find((c) => c.id === pick) ?? open[0] ?? closed[0] ?? null;
  const ev = events.find((e) => e.id === kase?.event_id) ?? null;
  const [playing, setPlaying] = useState(false);
  const playingRef = useRef(false);
  playingRef.current = playing;
  const [line, setLine] = useState<number | null>(null);
  // The case log shows its newest steps; the earlier ones open on request (Ike, 22 Dec: the log ran
  // far down the page and pushed everything after it out of proportion).
  const [logAll, setLogAll] = useState<string | null>(null);
  const caseRef = useRef<HTMLElement>(null);
  const today = dayOf(new Date().toISOString());

  // On a phone the queue sits above the thread, so opening a case scrolls to it.
  const openCase = (id: string) => {
    setPick(id);
    if (window.matchMedia("(max-width: 760px)").matches)
      requestAnimationFrame(() =>
        caseRef.current?.scrollIntoView({
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)")
            .matches
            ? "auto"
            : "smooth",
          block: "start",
        }),
      );
  };
  const openEvent = (eventId: string) => {
    const c = cases.find((x) => x.event_id === eventId && x.state !== "Closed");
    if (c) openCase(c.id);
  };

  // The SOC Lead speaks up only when a critical or high case is open. The line comes from the same
  // live cases as the queue (the refresh writes it; the page rebuilds it if the file predates that),
  // and the consistency check reads it back before it shows.
  const lead = useMemo(
    () => (soc && "lead" in soc ? (soc.lead ?? null) : socLead(cases, events, new Date())),
    [soc, cases, events],
  );
  const check = useMemo(
    () =>
      soc
        ? checkDesk({
            soc: soc && "lead" in soc ? soc : { ...soc, lead },
            events: { events, headline: headline.map((e) => e.id) },
            latest: data,
            ages: {
              "Attack data": data.generated_at,
              "Cases": soc.attack_refreshed_at ?? soc.generated_at ?? null,
              "News": newsFile?.fetched_at ?? null,
            },
            now: new Date(),
          })
        : null,
    [soc, lead, events, headline, data, newsFile],
  );
  const leadBad = !!soc?.lead_held || !!check?.checks.some((c) => c.id === "lead" && !c.ok);
  const urgent = lead && !leadBad ? (open.find((c) => c.id === lead.case_id) ?? null) : null;
  const leadLine = urgent ? lead!.text : null;
  const urgentOpen = open.filter((c) => c.severity === "critical" || c.severity === "high");
  const failed = [
    ...(soc?.consistency?.checks.filter((c) => !c.ok) ?? []),
    ...(check?.checks.filter((c) => !c.ok && !soc?.consistency?.checks.some((x) => x.id === c.id && !x.ok)) ?? []),
  ];

  // The agent supervisor's one line: every agent's heartbeat, checked on its own schedule.
  const [agents, setAgents] = useState<{ at: string; ok: boolean; summary: string } | null>(null);
  useEffect(() => {
    const get = () => getLive<{ at: string; ok: boolean; summary: string }>("/data/agents.json", "agents.json").then(setAgents).catch(() => setAgents(null));
    get();
    const id = window.setInterval(get, 180_000);
    const back = () => document.visibilityState === "visible" && get();
    document.addEventListener("visibilitychange", back);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", back); };
  }, []);

  // A heartbeat that ticks while the page is open.
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setTick(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  // Two clocks: the desk (news, breach cases, decisions) refreshes on Supabase every 15
  // minutes; the attack data (blocklists, DShield, CISA KEV) has its own time.
  const minsSince = (iso: string) => Math.max(0, Math.round((tick - new Date(iso).getTime()) / 60000));
  const deskAt =
    soc?.desk_refreshed_at && new Date(soc.desk_refreshed_at) > new Date(data.generated_at)
      ? soc.desk_refreshed_at
      : data.generated_at;
  const ageMin = minsSince(deskAt);
  const attackMin = minsSince(data.generated_at);
  const attackPaused = attackMin > 60;
  const agentsFresh = !!agents && minsSince(agents.at) <= 35;
  const approvals = soc?.approvals ?? [];
  const autoDecided = soc?.auto_decided ?? [];
  const waiting = approvals.filter(
    (a) => a.needs === "human" && (a.decision ?? "waiting") === "waiting",
  );
  const decided = approvals.filter(
    (a) => a.needs === "human" && a.decision && a.decision !== "waiting",
  );
  // A few missed refreshes is "catching up"; only hours of silence is a real outage.
  const stale = ageMin > 30;
  const outage = ageMin > 240;
  const full = (iso: string) =>
    new Intl.DateTimeFormat("en-ZA", { timeZone: SAST, dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
  // Minutes under an hour, then hours, then days.
  const ago = (m: number) => (m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`);
  const ageText = ago(ageMin);
  // Thandi plays the desk's own explanation when she is tapped here.
  useEffect(() => registerScreen("desk"), []);
  const attackText = ago(attackMin);
  const nextText =
    ageMin <= 15
      ? `next data in about ${Math.max(1, 15 - ageMin)} min`
      : ageMin <= 30
        ? "refreshing now"
        : outage
          ? "refresh overdue, check the pipeline"
          : "next refresh is running late";
  const urgentCount = open.filter(
    (c) => c.severity === "critical" || c.severity === "high",
  ).length;
  const closedToday = cases.filter(
    (c) => c.state === "Closed" && dayOf(c.updated_at) === today,
  ).length;
  // Mandla's tile counts every individual check on the findings now on the desk, from the findings
  // themselves, so it moves whenever the findings or their checks change.
  const tally = useMemo(() => {
    let checks = 0, passed = 0, held = 0, findings = 0;
    for (const e of events) {
      if (!e.checks) continue;
      findings++;
      checks += e.checks.total ?? 1;
      passed += e.checks.passed ?? (e.checks.verdict === "pass" ? (e.checks.total ?? 1) : 0);
      if (e.checks.verdict !== "pass") held++;
    }
    return { checks, passed, held, findings };
  }, [events]);
  const consistencyN = soc?.consistency?.total ?? check?.total ?? 0;
  const consistencyOk = soc?.consistency?.passed ?? check?.passed ?? 0;
  const buzaChecked = tally.checks;
  const buzaHeld = tally.held;
  const checksToday = soc?.false_positives?.today?.checks ?? null;

  const idOf = (name: string) =>
    desk?.roster.find((r) => r.name === name)?.id ?? "sentinel";
  const thread = collapseRepeats(kase?.thread ?? []);
  const LOG_SHOWN = 6;
  const logOpen = logAll === kase?.id || playing || thread.length <= LOG_SHOWN + 2;
  const logFrom = logOpen ? 0 : thread.length - LOG_SHOWN;

  // What the agents did, counted from the case logs.
  const newToday = open.filter((c) => dayOf(c.opened_at) === today).length;

  // South Africa first (Ike, 29 Dec): the event feed and the map markers show only findings that
  // relate to South Africa. The map shading still shows where listed addresses sit, for context.
  const saEvents = useMemo(() => {
    const saNews = ((newsFile?.items ?? []) as { title: string; summary?: string; outlet?: string; url?: string; sa?: boolean }[])
      .filter((n) => n.sa).map((n) => ({ title: n.title, summary: n.summary, outlet: n.outlet ?? "", url: n.url ?? "" }));
    return events.filter((e) => eventScope(e as never, saNews).ok);
  }, [events, newsFile]);
  const feed = useMemo(
    () =>
      // Newest activity first: when the finding was last confirmed on its feed (attack findings are
      // re-confirmed every refresh), with when it first came onto the desk shown beside it.
      [...saEvents]
        .sort((a, b) => seenAt(b).localeCompare(seenAt(a)) || b.score - a.score)
        .slice(0, 10),
    [saEvents],
  );
  // The ticker reads news.json from the Supabase desk refresh; the old pipeline's desk.json is
  // only a fallback when that file has not loaded.
  const newsItems: { id: string; title: string; outlet?: string; url?: string; sa?: boolean; published?: string }[] =
    newsFile?.items ?? [];
  const news = newsItems.length
    ? newsItems.slice(0, 16).map((n) => ({ id: n.id, title: n.title, outlet: n.outlet, url: n.url, sa: n.sa, published: n.published }))
    : (desk?.segments ?? [])
    .filter((s) => s.kind === "news")
    .map((s) => {
      const n = s as unknown as {
        id: string;
        title: string;
        outlet?: string;
        url?: string;
        sa?: boolean;
        published?: string;
      };
      return { id: n.id, title: n.title, outlet: n.outlet, url: n.url, sa: n.sa, published: n.published };
    });

  // Hear the case story reads this case, then carries on through the next open cases in the
  // queue, most urgent first, until the last one or until Stop is pressed.
  const keepReading = useRef(false);
  const advancing = useRef<string | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  // Each case is read as its own story, written from its facts, not the raw case log, so no two
  // cases sound the same. The wording each case gets depends on the other open cases.
  const combos = useMemo(() => assignCombos(open as never), [open]);
  const scriptOf = (c: SocCase) =>
    caseScript(c as never, combos.get(c.id)).map((x) => ({ text: x.text, voice: keyOf(x.agent), agent: x.agent }));
  // Each case is read on its own (Ike, 23 Dec: "only read the case I'm asking to be read ... without
  // approval, don't read the next case"). At the end Thandi asks, on screen and in one short line,
  // whether to read the next one, and the reader moves on only when the listener taps yes.
  const [askNext, setAskNext] = useState<string | null>(null);
  const nextAfter = (id: string) => {
    const list = openRef.current;
    const at = list.findIndex((x) => x.id === id);
    return list.slice(at + 1).find((x) => (x.thread ?? []).length);
  };
  const readCase = (c: SocCase, first: boolean) => {
    const cues = scriptOf(c);
    // Moving on to the next case, Thandi says which case it is.
    if (!first) cues.unshift({ text: `Next, case ${c.id}.`, voice: "anchor", agent: "Thandi" });
    setAskNext(null);
    setPlaying(true);
    // While a case reads, a touch, a hover or a scroll never cuts it off (Ike, 29 Dec: a case "stopped
    // randomly"; on a phone a finger resting on the page for half a second asked for a part explained,
    // and that stopped the case).
    setCaseReading(true);
    speakLines(
      cues,
      () => setLine(null),
      () => {
        setCaseReading(false);
        setLine(null);
        setPlaying(false);
        const next = c.state !== "Closed" ? nextAfter(c.id) : undefined;
        if (!next) return;
        setAskNext(next.id);
        speakLines([{ text: "Shall I read the next case?", voice: "anchor", agent: "Thandi" }], () => undefined, () => undefined);
      },
    );
  };
  const readNext = () => {
    const id = askNext;
    setAskNext(null);
    const next = openRef.current.find((x) => x.id === id);
    if (!next) return;
    unlockSpeech();
    advancing.current = next.id;
    setPick(next.id);
    readCase(next, false);
  };
  const hear = () => {
    if (playing) {
      keepReading.current = false;
      setCaseReading(false);
      stopSpeaking();
      setPlaying(false);
      setLine(null);
      return;
    }
    if (!kase) return;
    unlockSpeech();
    readCase(kase, true);
  };
  useEffect(() => {
    // The reader moved on to this case itself: keep going.
    if (advancing.current && advancing.current === kase?.id) {
      advancing.current = null;
      return;
    }
    keepReading.current = false;
    setAskNext(null);
    // Only stop a case that is being read: never cut Thandi off while she welcomes you or explains the page.
    if (playingRef.current) { setCaseReading(false); stopSpeaking(); }
    setPlaying(false);
    setLine(null);
    // Make the first lines' audio as soon as a case opens, so pressing play starts at once.
    // Every line of the case is fetched into memory now, so the read-out never waits on the network
    // between agents (Ike, 30 Dec). Clips are small, about 30 KB a line.
    if (kase) preloadCues([{ text: `Next, case ${kase.id}.`, voice: "anchor", agent: "Thandi" }, ...scriptOf(kase), { text: "Shall I read the next case?", voice: "anchor", agent: "Thandi" }]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kase?.id]);
  useEffect(() => () => stopSpeaking(), []);
  // The menu's Watch the intro.
  useEffect(() => {
    if (!onReplayIntro) return;
    const go = () => onReplayIntro();
    window.addEventListener("tc-replay-intro", go);
    return () => window.removeEventListener("tc-replay-intro", go);
  }, [onReplayIntro]);
  // While a case is read aloud, Thandi's hover explanations wait.
  useEffect(() => {
    setCaseReading(playing);
    return () => setCaseReading(false);
  }, [playing]);

  const za = events.find((e) => e.id === "home-za") ?? null;

  return (
    <div className="socdesk">
      <style>{CASE_CSS + FEEDS_CSS + RI_CSS}</style>
      <header className="sd-head">
        <div className="sd-brand">
          <h1 className="sd-title"><Logo size={44} />Threat City Africa</h1>
          <p>
            A SOC run by AI agents
            {`, ${shiftNow(tick)}`}
          </p>
          <p className="sd-intro">
            Watch AI agents triage real public threat feeds. Start with the
            open case below, or press City view to see findings on the map.
          </p>
        </div>
        <p className="sd-live" role="status">
          <span className="sd-dot" aria-hidden /> {outage ? "DELAYED" : stale ? "CATCHING UP" : "LIVE"}{" "}
          <span className="num">
            Cases and news refreshed {ageText} ago, at {clock(deskAt)} SAST
          </span>
          <span className={`num ${attackPaused ? "sd-stale" : ""}`}>
            Attack data pulled {attackText} ago, at {clock(data.generated_at)} SAST
            {attackPaused ? ", feeds paused" : ""}
          </span>
          <span className="num sd-since">
            Running since 12 Oct 2026, {runningFor(LIVE_SINCE, tick)}
          </span>
          {stale && (
            <span className="sd-stale">Last refresh {ageText} ago</span>
          )}
        </p>
        <div className="sd-actions">
          {onCity && (
            <button className="btn btn-primary" onClick={onCity}>
              City view
            </button>
          )}
          {/* Pages live in the menu at the top right on every screen size (Ike, 22 Dec): no second set here. */}
        </div>
      </header>


      <div className="sd-tiles" role="group" aria-label="Summary, select a tile to see what is behind it">
        {[
          {
            id: "urgent",
            label: "Critical and high cases open",
            value: String(urgentCount),
            note: `of ${open.length} open cases`,
          },
          {
            id: "today",
            label: "Cases today",
            value: `${newToday} new`,
            note: `${closedToday} closed`,
          },
          {
            id: "buza",
            label: "Fact-checked by Mandla",
            value: `${tally.passed} of ${buzaChecked} checks`,
            note: `${buzaHeld ? `${buzaHeld} of ${tally.findings} findings held or capped` : `all ${tally.findings} findings passed`}${checksToday ? `, ${checksToday.toLocaleString("en-ZA")} checks today` : ""}`,
          },
          {
            id: "human",
            label: "Waiting on a human",
            value: String(waiting.length),
            note: waiting.length ? "needs analyst approval" : "nothing waiting",
          },
          {
            id: "age",
            label: "Cases and news refreshed",
            value: `${ageText} ago`,
            note: `attack data ${attackText} ago`,
          },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            className={`tile ${tile === t.id ? "on" : ""}`}
            aria-expanded={tile === t.id}
            onClick={() => setTile(tile === t.id ? null : t.id)}
          >
            <span className="t-l">{t.label}</span>
            <span className="t-v num">{t.value}</span>
            <small>{t.note}</small>
            <span className="t-more" aria-hidden>
              {tile === t.id ? "Hide details" : "Details"}
            </span>
          </button>
        ))}
      </div>
      {tile && (
        <div className="tile-panel" role="region" aria-label="Tile details">
          {tile === "urgent" && (
            <>
              <h3>Critical and high cases open now</h3>
              {open.filter((c) => c.severity === "critical" || c.severity === "high").length === 0 ? (
                <p>None. Everything open is medium or low.</p>
              ) : (
                <ul>
                  {open
                    .filter((c) => c.severity === "critical" || c.severity === "high")
                    .map((c) => (
                      <li key={c.id}>
                        <button type="button" className="linkish" onClick={() => { openCase(c.id); setTile(null); }}>
                          {sevOf(c.severity).label}: {c.title}
                        </button>
                      </li>
                    ))}
                </ul>
              )}
            </>
          )}
          {tile === "today" && (
            <>
              <h3>Cases opened and closed today</h3>
              <p>
                <b>New</b> means the case was opened today. <b>Closed</b> means it was
                closed today, most often because its finding dropped off the feeds, not because an attack was
                fixed. Each one is kept in the Closed cases list with its reason.
              </p>
              <h4>New today ({newToday})</h4>
              <ul>
                {open
                  .filter((c) => dayOf(c.opened_at) === today)
                  .map((c) => (
                    <li key={c.id}>
                      <button type="button" className="linkish" onClick={() => { openCase(c.id); setTile(null); }}>
                        {c.title}
                      </button>
                    </li>
                  ))}
                {newToday === 0 && <li>None yet today.</li>}
              </ul>
              <h4>Closed today ({closedToday})</h4>
              <ul>
                {cases
                  .filter((c) => c.state === "Closed" && dayOf(c.updated_at) === today)
                  .map((c) => (
                    <li key={c.id}>
                      <button type="button" className="linkish" onClick={() => { openCase(c.id); setTile(null); }}>
                        {c.title}
                      </button>
                    </li>
                  ))}
                {closedToday === 0 && <li>None yet today.</li>}
              </ul>
            </>
          )}
          {tile === "buza" && (
            <>
              <h3>Who is Mandla?</h3>
              <p>
                Mandla is the Verification agent, the desk&apos;s fact-checker. Every
                refresh he re-checks each finding on the desk against the feed it came
                from. Right now that is {buzaChecked} checks on {tally.findings} findings:
                {" "}{tally.passed} passed, and {buzaHeld} finding{buzaHeld === 1 ? " is" : "s are"} held
                or capped, shown with a caution instead of as confirmed.
              </p>
              <h4>What Mandla checks</h4>
              <ul>
                <li>Attack findings: the blocklist answered this refresh, the count is re-counted from the raw list, and DB-IP placed the addresses</li>
                <li>Exploited flaws: CISA&apos;s catalogue answered, the CVE id is well formed, and CISA&apos;s date is not in the future</li>
                <li>Breaches: the source link is https, two outlets or an official notice confirm it, and a company is named only when the headline names it</li>
              </ul>
              <h4>And the consistency check</h4>
              <p>
                Tumelo then reads every agent line back against the case data: the SOC
                Lead&apos;s line, the counts, the handover, the case briefs, the headlines
                and this tile. {consistencyN ? `${consistencyOk} of ${consistencyN} passed on the last check.` : ""} A
                line that disagrees is held back and opens a health case.
              </p>
            </>
          )}
          {tile === "human" && (
            <>
              <h3>Waiting on a human</h3>
              <p>
                Agents do the work, but a human analyst gives the final yes on
                containment of critical and high cases, on anything that would take a
                business system down, and on closing a case as a false positive.
              </p>
              {waiting.length === 0 ? (
                <p>Nothing is waiting right now.</p>
              ) : (
                <ul>
                  {waiting.map((a) => (
                    <li key={a.case + a.action}>
                      <button type="button" className="linkish" onClick={() => { openCase(a.case); setTile(null); }}>
                        {a.title}
                      </button>
                      : {a.action} {a.why_human?.length ? `(${a.why_human.join(" and ")})` : ""}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          {tile === "age" && (
            <>
              <h3>How fresh is the data?</h3>
              <p>
                Two refreshes feed this page. News, breach cases and analyst decisions
                refresh about every 15 minutes, last at {clock(deskAt)} SAST, {ageText}{" "}
                ago. {nextText}. The attack data (open blocklists, DShield and CISA KEV)
                was last pulled at {clock(data.generated_at)} SAST, {attackText} ago
                {attackPaused ? ", and its feeds are paused" : ""}.
              </p>
              <p>
                If it passes 30 minutes, a warning appears at the top of the page.
              </p>
            </>
          )}
        </div>
      )}

      {headline.length > 0 && (
        <section className="sd-headlines" aria-label="Headlines">
          {headline
            .filter((e, i, all) => all.findIndex((o) => o.title === e.title) === i)
            .slice(0, 3)
            .map((e) => (
            <button
              key={e.id}
              className={`sd-headline sev-${e.severity}`}
              onClick={() => openEvent(e.id)}
            >
              {e.severity === "critical" && (
                <span className="breaking">BREAKING</span>
              )}
              <span className="sd-sev">{sevOf(e.severity).label}</span>
              <b>{e.title}</b>
              <small>{placeOf(e)}</small>
            </button>
          ))}
        </section>
      )}

      <RunningIncidents />
      <Ticker items={news} />
      {/* The pipeline at a glance, under the alerts and the news: feeds in, agents working, every line checked. */}
      {(() => {
        const items = sources ? sources.groups.flatMap((g) => g.items).filter((x) => x.status !== "planned") : [];
        const ok = items.filter((x) => x.status === "healthy" || x.status === "quiet").length;
        const down = items.filter((x) => x.status === "failing" || x.status === "degraded");
        const agentsOk = !!agents && agents.ok && agentsFresh;
        // Pipe colours: green when every feed answers; amber when one or two are down (under a fifth);
        // red when three or more, or a fifth or more, are down. Agents: amber when any is flagged, red when the supervisor is late.
        const feedLevel: FlowLevel = !down.length ? "ok" : down.length >= 3 || down.length / Math.max(1, items.length) >= 0.2 ? "bad" : "warn";
        const agentLevel: FlowLevel = !agents || !agentsFresh ? "bad" : agents.ok ? "ok" : "warn";
        const stage = (key: string, good: boolean, label: string, detail: string) => (
          <span key={key} data-part={key} className={`sd-flow-stage ${good ? "" : "bad"}`} title={detail}>
            <span className="sd-flow-dot" aria-hidden />
            <b>{label}</b>
            <span>{detail}</span>
          </span>
        );
        return (
          <nav className="sd-flow" aria-label="Pipeline health">
            {sources && stage("feeds", !down.length, `${ok} of ${items.length} feeds`, down.length ? `${down.map((d) => d.name).join(", ")} down` : "all answering")}
            <DataStream level={feedLevel} />
            {agents && stage("agents", agentsOk, agentsFresh ? (agents.summary.match(/^\d+ of \d+ agents/)?.[0] ?? "Agents") : "Supervisor late", agentsFresh ? (agents.ok ? "on schedule" : agents.summary.replace(/^[^;]*;\s*/, "")) : `last check ${Math.round((tick - new Date(agents.at).getTime()) / 60000)} min ago`)}
            <DataStream level={agentLevel} />
            {consistencyN > 0 && stage("checks", consistencyOk === consistencyN, `${consistencyOk} of ${consistencyN} checks`, "Sarah reads every line back")}
          </nav>
        );
      })()}

      <p className="sd-note">
        A live, AI run SOC on real South African and global threat intelligence.
        It analyses public attack feeds, exploited flaws and breach news, not a
        client's own network. Counts are addresses on public blocklists, not victims.
      </p>

      {urgent && leadLine ? (
        <section
          className={`sd-lead sev-${urgent.severity}`}
          aria-label="SOC Lead"
        >
          <span className="sd-sev">{sevOf(urgent.severity).label}</span>
          <p className="cfo-line">
            <b>For the business:</b> {businessLine({ title: urgent.title })}
          </p>
          <p>
            <Agent name="Thandi" /> {leadLine}
          </p>
          <button className="btn btn-ghost" onClick={() => openCase(urgent.id)}>
            Open {urgent.id}
          </button>
        </section>
      ) : leadBad && urgentOpen.length ? (
        <p className="sd-quiet sd-held" role="status">
          {urgentOpen.length} critical or high case{urgentOpen.length === 1 ? " is" : "s are"} open. Tumelo held
          back the SOC Lead&apos;s line because it did not match the case data; open the
          queue for the cases themselves.
        </p>
      ) : (
        <p className="sd-quiet">
          No critical or high cases open, so the SOC Lead stays quiet.
        </p>
      )}


      {failed.length > 0 && (
        <section className="sd-warn" role="alert" aria-label="Consistency check">
          <b>Consistency check: {failed.length} line{failed.length === 1 ? "" : "s"} disagree with the data.</b>
          <ul>
            {failed.slice(0, 4).map((c) => (
              <li key={c.id}>
                {c.panel}: {c.detail}
              </li>
            ))}
          </ul>
          <small>Tumelo opened a health case and holds the line back until it matches.</small>
        </section>
      )}

      <div className="sd-grid">
        <aside className={`sd-context fold ${unfold.context ? "unfolded" : ""}`} aria-label="Context">
          <section className="sd-feed" aria-labelledby="sd-feed-h">
            <h3 id="sd-feed-h">Live event feed</h3>
            <p className="sd-sub">Newest first. Places are listed addresses, not victims.</p>
            <ul>
              {feed.map((e) => (
                <li key={e.id}>
                  <button onClick={() => openEvent(e.id)}>
                    <time className="num" title={`Last confirmed ${full(seenAt(e))}`}>
                      {when(seenAt(e), today)}
                    </time>
                    <span className={`dot sev-${e.severity}`} aria-hidden />
                    <span className="feed-text">
                      <b>{e.title}</b>
                      <small>
                        {sevOf(e.severity).label}, {placeOf(e)}
                        {isFresh(e)
                          ? ", just in"
                          : e.first_seen && e.first_seen !== seenAt(e)
                            ? `, on the desk since ${when(e.first_seen, today)}`
                            : ""}
                      </small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <ContextMap data={data} events={saEvents} onPick={openEvent} />
          {za && (
            <div className="sd-za">
              <h3>South Africa by province</h3>
              <p>
                <span className="num">{za.metric}</span> South African
                addresses on public blocklists this refresh.
                {za.region
                  ? ` DB-IP places the largest share in ${za.region}.`
                  : ""}
              </p>
              <p className="sd-sub">
                Province level is the finest this data allows.
              </p>
            </div>
          )}
          <section className="sd-gates" aria-labelledby="sd-gates-h">
            <h3 id="sd-gates-h">Human in the loop</h3>
            <p className="sd-sub">
              Agents do the work. The SOC Manager agent pre-approves, and a
              human analyst gives the final yes on: containment on critical and
              high cases, anything that would take down a business system, and
              closing a case as a false positive.
            </p>
            <p>
              <span className="num">{waiting.length}</span> waiting for a
              human analyst.
            </p>
            <p className="sd-sub">
              Martin, the human analyst, signs these off on a private admin
              page. The next refresh applies the decision to the case, with
              his reason.
            </p>
            {decided.length > 0 && (
              <p>
                <span className="num">{decided.length}</span> decided by a
                human so far.
              </p>
            )}
            {autoDecided.length > 0 && (
              <p className="sd-sub">
                <span className="num">{autoDecided.length}</span> low-risk
                case{autoDecided.length === 1 ? "" : "s"} the agents
                approved on their own: medium or low, block a public blocklist
                or patch a product, and every one of Mandla&apos;s checks
                passed. Martin can undo any of them.
              </p>
            )}
            <ul>
              {waiting.slice(0, 5).map((a) => (
                <li key={a.case + a.action}>
                  <button onClick={() => openCase(a.case)}>
                    <b>{a.case}</b> {a.action}
                  </button>
                </li>
              ))}
            </ul>
          </section>
          {soc?.handover && (
            <div className="sd-handover">
              <h3>Shift handover</h3>
              <Agent name={soc.handover.by} />
              <p>{soc.handover.text}</p>
            </div>
          )}
          <button type="button" className="fold-more btn btn-ghost" aria-expanded={!!unfold.context} onClick={() => setUnfold((u) => ({ ...u, context: !u.context }))}>
            {unfold.context ? "Show less" : "Show more"}
          </button>
        </aside>
        <section
          ref={caseRef}
          className={`sd-thread fold ${unfold.thread ? "unfolded" : ""} ${kase ? `sev-${kase.severity}` : ""}`}
          aria-labelledby="sd-thread-h"
        >
          {kase ? (
            <>
              <div className="sd-thread-head">
                <span className="sd-sev">{sevOf(kase.severity).label}</span>
                <h2 id="sd-thread-h">{kase.title}</h2>
                <p className="cfo-line">
                  <b>For the business:</b>{" "}
                  {businessLine({ kind: ev?.kind, title: kase.title, category: ev?.category, detail: ev?.detail, organisation: (ev as { organisation?: string | null } | undefined)?.organisation ?? null })}
                </p>
                <p className="sd-meta num">
                  {kase.id}, {kase.queue_state ?? kase.state}
                  {kase.tier ? `, ${kase.tier}` : ""}, opened{" "}
                  {when(kase.opened_at, today)} SAST
                  {kase.updated_at ? `, last checked ${clock(kase.updated_at)} SAST` : ""}
                  {ev && !ev.global ? `, listed addresses in ${placeOf(ev)}` : ""}
                </p>
                {kase.mitre && (
                  <p className="sd-meta">
                    MITRE ATT&amp;CK{" "}
                    <a href={kase.mitre.url} target="_blank" rel="noreferrer">
                      {kase.mitre.id} {kase.mitre.technique}
                    </a>
                    , {kase.mitre.tactic}
                  </p>
                )}
                <button
                  className="btn btn-primary"
                  onClick={hear}
                  disabled={!thread.length}
                  aria-pressed={playing}
                >
                  {playing ? "Stop reading" : "Hear the case story"}
                </button>
                {askNext && !playing && (
                  <p className="sd-ask-next" role="group" aria-label="Read the next case?">
                    <span>Read the next case?</span>
                    <button type="button" className="btn btn-primary" onClick={readNext}>Yes, read it</button>
                    <button type="button" className="btn btn-ghost" onClick={() => { setAskNext(null); stopSpeaking(); }}>No thanks</button>
                  </p>
                )}
              </div>
              <CaseFile kase={kase} today={today} />
              {logFrom > 0 && (
                <button type="button" className="btn btn-ghost sd-log-more" aria-expanded={false} onClick={() => setLogAll(kase.id)}>
                  Show the {logFrom} earlier {logFrom === 1 ? "step" : "steps"}
                </button>
              )}
              <ol className="sd-log">
                {thread.map((r, i) => {
                  if (i < logFrom) return null;
                  const prev = thread[i - 1];
                  const handoff =
                    prev && prev.agent !== r.agent && r.kind !== "latest";
                  return (
                    <li
                      key={`${r.at}-${i}`}
                      className={`log-${r.kind} ${line === i ? "speaking" : ""}`}
                      style={{ borderLeftColor: colourOf(r.agent) }}
                    >
                      <time className="num" dateTime={r.at}>
                        {when(r.at, today)}
                      </time>
                      {handoff && (
                        <span className="handoff">
                          Handed from {titled(prev.agent)}
                        </span>
                      )}
                      <Agent name={r.agent} />
                      <p>{r.text}{r.times ? <small className="sd-said"> Said {r.times} times since {when(r.since!, today)}, as the case moved back and forth.</small> : null}</p>
                      {r.cite && (
                        <p className="raw">
                          <a href={r.cite.url} target="_blank" rel="noreferrer">
                            {r.cite.label}
                          </a>
                          {r.cite.at ? `, pulled ${when(r.cite.at, today)} SAST` : ""}
                        </p>
                      )}
                    </li>
                  );
                })}
                {logAll === kase.id && thread.length > LOG_SHOWN + 2 && !playing && (
                  <li className="sd-log-less">
                    <button type="button" className="btn btn-ghost" onClick={() => setLogAll(null)}>Show only the newest {LOG_SHOWN} steps</button>
                  </li>
                )}
                {!thread.length && (
                  <li className="log-story">
                    <p>The case story arrives with the next refresh.</p>
                  </li>
                )}
              </ol>
              {(kase.thread ?? []).length > 0 && (
                <details className="sd-convo" open>
                  <summary>The agents talking this case through</summary>
                  <p className="sd-convo-note">Every line is a real entry from this case&apos;s log, by the agent who wrote it, in order. Technical words are explained in plain English the first time they come up.</p>
                  <ol>
                    {caseConversation(collapseRepeats(kase.thread ?? [])).map((t, i) => (
                      <li key={i} className={`sd-chat ${i % 2 ? "alt" : ""}`} style={{ borderLeftColor: colourOf(t.agent) }}>
                        <b>{t.agent}</b> <span className="sd-convo-role">{AGENT_VOICES.find((v) => v.agent === t.agent)?.role ?? ""}{t.to ? `, to ${t.to}` : ""}</span>
                        <p>{t.text}</p>
                      </li>
                    ))}
                  </ol>
                </details>
              )}
              {kase.playbook && (
                <div className="sd-playbook">
                  <h3>{/^Advisory/.test(kase.playbook.name) ? kase.playbook.name : `Playbook ${kase.playbook.name}`}</h3>
                  <ol>
                    {kase.playbook.steps.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ol>
                </div>
              )}
              {approvals
                .filter((a) => a.case === kase.id)
                .map((a) => (
                  <div className="sd-approval" key={a.case + a.action}>
                    <h3>Approval</h3>
                    <p>
                      <b>{a.action}</b>
                    </p>
                    <p className="sd-meta">
                      Proposed by {titled(a.agent)}. {a.status}.
                      {a.why_human?.length
                        ? ` A human signs off because ${a.why_human.join(" and ")}.`
                        : ""}
                    </p>
                    <div className="sd-override">
                      <button className="btn btn-ghost" disabled>
                        Human override
                      </button>
                      <small>
                        An analyst signs in to approve or overrule. It is not
                        open on the public site, so nothing here can be
                        pressed.
                      </small>
                    </div>
                  </div>
                ))}
              {ev?.source_url && (
                <p className="sd-meta">
                  Source:{" "}
                  <a href={ev.source_url} target="_blank" rel="noreferrer">
                    {ev.source_name}
                  </a>
                </p>
              )}
            </>
          ) : (
            <p>No cases on the desk yet. The next refresh opens them.</p>
          )}
          <button type="button" className="fold-more btn btn-ghost" aria-expanded={!!unfold.thread} onClick={() => setUnfold((u) => ({ ...u, thread: !u.thread }))}>
            {unfold.thread ? "Show less" : "Show more"}
          </button>
        </section>

        <section className={`sd-queue fold ${unfold.queue ? "unfolded" : ""}`} aria-labelledby="sd-queue-h">
          <h2 id="sd-queue-h">
            Triage queue <span className="num">{open.length} open</span>
          </h2>
          <p className="sd-sub">
            New cases first, then cases back in the news, then the rest by
            response time. A case stays open while its finding is still on the feeds.
          </p>
          <ul>
            {(showNoise ? open : shownQueue).map((c) => (
              <li key={c.id}>
                <button
                  className={`sd-case ${kase?.id === c.id ? "on" : ""}`}
                  aria-current={kase?.id === c.id ? "true" : undefined}
                  onClick={() => openCase(c.id)}
                >
                  <span className={`sd-bar sev-${c.severity}`} aria-hidden />
                  <span className="sd-case-text">
                    <b>{c.title}</b>
                    <small className="num">
                      {sevOf(c.severity).label}, {c.id}
                      {c.tier ? `, ${c.tier}` : ""}
                      <span className="stage-chip">{c.state}</span>
                      {(() => { const f = freshness(c); return f.tag ? <span className={`fresh-chip fresh-${f.tag}`}>{f.tag === "new" ? "New" : "Resurfaced"}</span> : null; })()}
                      {c.confidence && <span className={`conf-chip conf-${c.confidence.label.toLowerCase()}`}>{c.confidence.label}</span>}
                    </small>
                    <small className="num">
                      {dayOf(c.opened_at) === today
                        ? `New today, ${clock(c.opened_at)}`
                        : `Opened ${when(c.opened_at, today)}`}
                      {c.updated_at ? `, seen ${clock(c.updated_at)}` : ""}
                    </small>
                  </span>
                  {c.sla && (
                    <span
                      className={`sd-sla sla-${c.sla.state.replace(" ", "-")}`}
                    >
                      {SLA_TEXT[c.sla.state] ?? c.sla.state}
                      {!c.sla.state.startsWith("met") && (
                        <small className="num" title={full(c.sla.due)}>
                          due {when(c.sla.due, today)}
                        </small>
                      )}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
          {noiseHidden.length > 0 && (
            <button type="button" className="btn btn-ghost sd-noise-more" aria-expanded={showNoise} onClick={() => setShowNoise((v) => !v)}>
              {showNoise ? "Hide background noise" : `Background noise: ${noiseHidden.length} more blocklist and scanning ${noiseHidden.length === 1 ? "case" : "cases"}`}
            </button>
          )}
          {fraud.length > 0 && (
            <div className="sd-fraud" aria-labelledby="sd-fraud-h">
              <h3 id="sd-fraud-h">
                Fraud and corruption <span className="num">{fraud.length} open</span>
              </h3>
              <p className="sd-sub">
                Bribery, extortion and corruption stories from South African news. They are not cyber
                incidents, so they stay out of the cyber counts and the city map.
              </p>
              <ul>
                {fraud.map((c) => (
                  <li key={c.id}>
                    <button
                      className={`sd-case ${kase?.id === c.id ? "on" : ""}`}
                      aria-current={kase?.id === c.id ? "true" : undefined}
                      onClick={() => openCase(c.id)}
                    >
                      <span className="sd-bar sev-fraud" aria-hidden />
                      <span className="sd-case-text">
                        <b>{c.title}</b>
                        <small className="num">
                          <span className="lane-chip">Fraud and corruption</span> {c.id}
                        </small>
                        <small className="num">
                          {dayOf(c.opened_at) === today
                            ? `New today, ${clock(c.opened_at)}`
                            : `Opened ${when(c.opened_at, today)}`}
                          {c.updated_at ? `, seen ${clock(c.updated_at)}` : ""}
                        </small>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {closed.length > 0 && (
            <details className="sd-closed">
              <summary>Closed ({closed.length})</summary>
              <ul>
                {closed.map((c) => (
                  <li key={c.id}>
                    <button
                      className={`sd-case ${kase?.id === c.id ? "on" : ""}`}
                      onClick={() => openCase(c.id)}
                    >
                      <span
                        className={`sd-bar sev-${c.severity}`}
                        aria-hidden
                      />
                      <span className="sd-case-text">
                        <b>{c.title}</b>
                        <small className="num">{c.id}, closed</small>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <button type="button" className="fold-more btn btn-ghost" aria-expanded={!!unfold.queue} onClick={() => setUnfold((u) => ({ ...u, queue: !u.queue }))}>
            {unfold.queue ? "Show less" : "Show more"}
          </button>
        </section>

      </div>

      <ClosedCases />

      <footer className="sd-foot">
        <a href="https://db-ip.com" target="_blank" rel="noreferrer">
          IP Geolocation by DB-IP
        </a>
        <a
          href="https://github.com/IkechukwuObi/threat-city-africa/blob/main/CREDITS.md"
          target="_blank"
          rel="noreferrer"
        >
          Sources and licences
        </a>
      </footer>
    </div>
  );
}

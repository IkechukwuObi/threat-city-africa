"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Desk, Latest, Soc, SocCase, ThreatEvent } from "@/lib/types";
import { does, titled } from "@/lib/titles";
import { speakLines, stopSpeaking, unlockSpeech } from "@/lib/voice";
import AfricaMap from "./AfricaMap";

const SEV: Record<string, { n: number; label: string }> = {
  critical: { n: 1, label: "Sev 1" },
  high: { n: 2, label: "Sev 2" },
  medium: { n: 3, label: "Sev 3" },
  low: { n: 4, label: "Sev 4" },
};
const sevOf = (s: string) => SEV[s] ?? SEV.medium;

const clock = (iso: string) =>
  new Intl.DateTimeFormat("en-ZA", {
    timeZone: "Africa/Johannesburg",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));

const SLA_TEXT: Record<string, string> = {
  "on track": "On track",
  "at risk": "At risk",
  breached: "Breached",
  met: "Met",
  "met late": "Met late",
};

/** Due first: breached and nearest SLA at the top, the way an analyst works a queue. */
function byDue(a: SocCase, b: SocCase) {
  const due = (c: SocCase) =>
    c.sla && !c.sla.state.startsWith("met")
      ? new Date(c.sla.due).getTime()
      : Number.MAX_SAFE_INTEGER;
  return (
    due(a) - due(b) ||
    sevOf(a.severity).n - sevOf(b.severity).n ||
    a.opened_at.localeCompare(b.opened_at)
  );
}

/** An agent's name with its one-line job card, on hover, focus or tap. */
function Agent({ name }: { name: string }) {
  const [open, setOpen] = useState(false);
  const job = does(name);
  return (
    <span
      className="agent-tag"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
      >
        {titled(name)}
      </button>
      {open && job && (
        <span className="agent-card" role="tooltip">
          {job}
        </span>
      )}
    </span>
  );
}

export default function SocDesk({
  data,
  events,
  soc,
  desk,
  onGlobe,
  onReplayIntro,
}: {
  data: Latest;
  events: ThreatEvent[];
  soc: Soc | null;
  desk: Desk | null;
  onGlobe?: () => void;
  onReplayIntro?: () => void;
}) {
  const cases = useMemo(() => soc?.cases ?? [], [soc]);
  const open = useMemo(
    () => cases.filter((c) => c.state !== "Closed").sort(byDue),
    [cases],
  );
  const closed = useMemo(
    () => cases.filter((c) => c.state === "Closed"),
    [cases],
  );
  const [pick, setPick] = useState<string | null>(null);
  const kase =
    cases.find((c) => c.id === pick) ?? open[0] ?? closed[0] ?? null;
  const ev = events.find((e) => e.id === kase?.event_id) ?? null;
  const [playing, setPlaying] = useState(false);
  const [line, setLine] = useState<number | null>(null);
  const threadRef = useRef<HTMLOListElement>(null);
  const caseRef = useRef<HTMLElement>(null);
  // On a phone the queue sits above the thread, so opening a case scrolls to it.
  const open_ = (id: string) => {
    setPick(id);
    if (window.matchMedia("(max-width: 760px)").matches)
      requestAnimationFrame(() =>
        caseRef.current?.scrollIntoView({
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
            ? "auto"
            : "smooth",
          block: "start",
        }),
      );
  };

  // The SOC Lead speaks up only when a Sev 1 or Sev 2 is open.
  const urgent = open.find((c) => sevOf(c.severity).n <= 2) ?? null;
  const leadLine = urgent
    ? desk?.segments
        .find((s) => s.event_id === urgent.event_id)
        ?.lines.find((l) => l.agent === "anchor")?.text
    : null;

  const now = Date.now();
  const ageMin = Math.round(
    (now - new Date(data.generated_at).getTime()) / 60000,
  );
  const stale = ageMin > 45;

  const idOf = (name: string) =>
    desk?.roster.find((r) => r.name === name)?.id ?? "sentinel";
  const thread = kase?.thread ?? [];

  const hear = () => {
    if (playing) {
      stopSpeaking();
      setPlaying(false);
      setLine(null);
      return;
    }
    unlockSpeech();
    setPlaying(true);
    let i = -1;
    speakLines(
      thread.map((r) => ({ text: r.text, voice: idOf(r.agent), agent: r.agent })),
      () => setLine(++i),
      () => {
        setPlaying(false);
        setLine(null);
      },
    );
  };
  // Stop the voices when the case changes or the desk closes.
  useEffect(() => {
    stopSpeaking();
    setPlaying(false);
    setLine(null);
  }, [kase?.id]);
  useEffect(() => () => stopSpeaking(), []);

  const za = events.find((e) => e.id === "home-za") ?? null;

  return (
    <div className="socdesk">
      <header className="sd-head">
        <div className="sd-brand">
          <h1>Threat City Africa</h1>
          <p>
            SOC desk{soc?.handover ? `, ${soc.handover.shift.toLowerCase()}` : ""}
          </p>
        </div>
        <p className="sd-live" role="status">
          <span className="sd-dot" aria-hidden /> LIVE{" "}
          <span className="num">Refreshed {clock(data.generated_at)} SAST</span>
          {stale && (
            <span className="sd-stale">
              Last refresh {ageMin} minutes ago
            </span>
          )}
        </p>
        <div className="sd-actions">
          {onReplayIntro && (
            <button className="btn btn-ghost" onClick={onReplayIntro}>
              Replay map intro
            </button>
          )}
          {onGlobe && (
            <button className="btn btn-ghost" onClick={onGlobe}>
              Globe view
            </button>
          )}
        </div>
      </header>

      <p className="sd-note">
        A simulated SOC run by software agents on public threat feeds. It
        protects no network. Counts are addresses on public blocklists, not
        victims.
      </p>

      {urgent && leadLine ? (
        <section
          className={`sd-lead sev-${urgent.severity}`}
          aria-label="SOC Lead"
        >
          <span className="sd-sev">{sevOf(urgent.severity).label}</span>
          <p>
            <Agent name="Izwi" /> {leadLine}
          </p>
          <button className="btn btn-ghost" onClick={() => open_(urgent.id)}>
            Open {urgent.id}
          </button>
        </section>
      ) : (
        <p className="sd-quiet">
          No Sev 1 or Sev 2 open, so the SOC Lead stays quiet.
        </p>
      )}

      <div className="sd-grid">
        <section className="sd-queue" aria-labelledby="sd-queue-h">
          <h2 id="sd-queue-h">
            Triage queue <span className="num">{open.length} open</span>
          </h2>
          <p className="sd-sub">Ordered by SLA due time.</p>
          <ul>
            {open.map((c) => (
              <li key={c.id}>
                <button
                  className={`sd-case ${kase?.id === c.id ? "on" : ""}`}
                  aria-current={kase?.id === c.id ? "true" : undefined}
                  onClick={() => open_(c.id)}
                >
                  <span className={`sd-bar sev-${c.severity}`} aria-hidden />
                  <span className="sd-case-text">
                    <b>{c.title}</b>
                    <small className="num">
                      {sevOf(c.severity).label}, {c.id}
                      {c.tier ? `, ${c.tier}` : ""}
                    </small>
                  </span>
                  {c.sla && (
                    <span className={`sd-sla sla-${c.sla.state.replace(" ", "-")}`}>
                      {SLA_TEXT[c.sla.state] ?? c.sla.state}
                      <small className="num">{clock(c.sla.due)}</small>
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
          {closed.length > 0 && (
            <details className="sd-closed">
              <summary>Closed ({closed.length})</summary>
              <ul>
                {closed.map((c) => (
                  <li key={c.id}>
                    <button
                      className={`sd-case ${kase?.id === c.id ? "on" : ""}`}
                      onClick={() => open_(c.id)}
                    >
                      <span className={`sd-bar sev-${c.severity}`} aria-hidden />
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
        </section>

        <section
          ref={caseRef}
          className={`sd-thread ${kase ? `sev-${kase.severity}` : ""}`}
          aria-labelledby="sd-thread-h"
        >
          {kase ? (
            <>
              <div className="sd-thread-head">
                <span className={`sd-sev sev-${kase.severity}`}>
                  {sevOf(kase.severity).label}
                </span>
                <h2 id="sd-thread-h">{kase.title}</h2>
                <p className="sd-meta num">
                  {kase.id}, {kase.queue_state ?? kase.state}
                  {kase.tier ? `, ${kase.tier}` : ""}, opened{" "}
                  {clock(kase.opened_at)} SAST
                  {kase.place ? `, source area ${kase.place}` : ""}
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
                  {playing ? "Stop the thread" : "Hear the thread"}
                </button>
              </div>
              <ol className="sd-log" ref={threadRef}>
                {thread.map((r, i) => (
                  <li
                    key={`${r.at}-${i}`}
                    className={`log-${r.kind} ${line === i ? "speaking" : ""}`}
                  >
                    <time className="num" dateTime={r.at}>
                      {clock(r.at)}
                    </time>
                    <div>
                      <Agent name={r.agent} />
                      <p>{r.text}</p>
                    </div>
                  </li>
                ))}
                {!thread.length && (
                  <li className="log-note">
                    <div>
                      <p>
                        The analyst thread arrives with the next refresh.
                      </p>
                    </div>
                  </li>
                )}
              </ol>
              {kase.playbook && (
                <div className="sd-playbook">
                  <h3>Playbook {kase.playbook.name}</h3>
                  <ol>
                    {kase.playbook.steps.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ol>
                </div>
              )}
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
        </section>

        <aside className="sd-context" aria-label="Context">
          <AfricaMap data={data} />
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
                Province level is the finest this data allows. Province
                shapes are not drawn yet.
              </p>
            </div>
          )}
          {soc?.handover && (
            <div className="sd-handover">
              <h3>Shift handover</h3>
              <p>
                <Agent name={soc.handover.by} />
              </p>
              <p>{soc.handover.text}</p>
            </div>
          )}
        </aside>
      </div>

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

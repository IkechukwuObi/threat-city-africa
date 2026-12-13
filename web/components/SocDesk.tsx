"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type {
  Desk,
  Latest,
  Soc,
  SocCase,
  ThreatEvent,
} from "@/lib/types";
import { colourOf, does, styleOf, titled } from "@/lib/titles";
import { speakLines, stopSpeaking, unlockSpeech } from "@/lib/voice";
import ContextMap, { isFresh } from "./ContextMap";

const SEV: Record<string, { n: number; label: string }> = {
  critical: { n: 1, label: "Sev 1" },
  high: { n: 2, label: "Sev 2" },
  medium: { n: 3, label: "Sev 3" },
  low: { n: 4, label: "Sev 4" },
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
const when = (iso: string, today: string) =>
  dayOf(iso) === today
    ? clock(iso)
    : `${new Intl.DateTimeFormat("en-ZA", { timeZone: SAST, day: "numeric", month: "short" }).format(new Date(iso))} ${clock(iso)}`;

const SLA_TEXT: Record<string, string> = {
  "on track": "On track",
  "at risk": "At risk",
  breached: "Breached",
  met: "Met",
  "met late": "Met late",
};

/** When the desk first went live on the public site. */
const LIVE_SINCE = "2026-12-12T08:29:00Z";

/** Each logged agent step counts as this many analyst minutes: our assumption, not a measurement. */
const MINUTES_PER_STEP = 5;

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
  if (e.global) return "Advisory, no place";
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
  items: { id: string; title: string; outlet?: string; url?: string; sa?: boolean }[];
}) {
  const [paused, setPaused] = useState(false);
  if (!items.length) return null;
  const row = items.map((n) => (
    <span key={n.id} className={`tick ${n.sa ? "tick-za" : ""}`}>
      {n.url ? (
        <a href={n.url} target="_blank" rel="noreferrer">
          {n.title}
        </a>
      ) : (
        n.title
      )}
      {n.outlet ? <small>{n.outlet}</small> : null}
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

export default function SocDesk({
  data,
  events,
  headline,
  soc,
  desk,
  onCity,
  onReplayIntro,
}: {
  data: Latest;
  events: ThreatEvent[];
  headline: ThreatEvent[];
  soc: Soc | null;
  desk: Desk | null;
  onCity?: () => void;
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
  const kase = cases.find((c) => c.id === pick) ?? open[0] ?? closed[0] ?? null;
  const ev = events.find((e) => e.id === kase?.event_id) ?? null;
  const [playing, setPlaying] = useState(false);
  const [line, setLine] = useState<number | null>(null);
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

  // The SOC Lead speaks up only when a Sev 1 or Sev 2 is open.
  const urgent = open.find((c) => sevOf(c.severity).n <= 2) ?? null;
  const leadLine = urgent
    ? desk?.segments
        .find((s) => s.event_id === urgent.event_id)
        ?.lines.find((l) => l.agent === "anchor")?.text
    : null;

  // A heartbeat that ticks while the page is open.
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setTick(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  const ageMin = Math.max(
    0,
    Math.round((tick - new Date(data.generated_at).getTime()) / 60000),
  );
  const liveH = Math.floor((tick - new Date(LIVE_SINCE).getTime()) / 3_600_000);
  const approvals = soc?.approvals ?? [];
  const waiting = approvals.filter((a) => a.needs === "human");
  const stale = ageMin > 30;
  const nextText =
    ageMin <= 15
      ? `next data in about ${Math.max(1, 15 - ageMin)} min`
      : ageMin <= 30
        ? "refreshing now"
        : "late, check the pipeline";
  const urgentCount = open.filter(
    (c) => c.severity === "critical" || c.severity === "high",
  ).length;
  const closedToday = cases.filter(
    (c) => c.state === "Closed" && dayOf(c.updated_at) === today,
  ).length;
  const fp = soc?.false_positives?.this_refresh;
  const buzaChecked = fp?.checked ?? events.length;
  const buzaHeld = fp?.held_or_capped ?? 0;

  const idOf = (name: string) =>
    desk?.roster.find((r) => r.name === name)?.id ?? "sentinel";
  const thread = kase?.thread ?? [];

  // What the agents did, counted from the case logs.
  const steps = cases.reduce((n, c) => n + (c.history?.length ?? 0), 0);
  const newToday = open.filter((c) => dayOf(c.opened_at) === today).length;
  const hours = Math.round((steps * MINUTES_PER_STEP) / 6) / 10;

  const feed = useMemo(
    () =>
      [...events]
        .sort((a, b) =>
          (b.first_seen ?? b.observed_at).localeCompare(
            a.first_seen ?? a.observed_at,
          ),
        )
        .slice(0, 10),
    [events],
  );
  const news = (desk?.segments ?? [])
    .filter((s) => s.kind === "news")
    .map((s) => {
      const n = s as unknown as {
        id: string;
        title: string;
        outlet?: string;
        url?: string;
        sa?: boolean;
      };
      return { id: n.id, title: n.title, outlet: n.outlet, url: n.url, sa: n.sa };
    });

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
      thread.map((r) => ({
        text: r.text,
        voice: idOf(r.agent),
        agent: r.agent,
      })),
      () => setLine(++i),
      () => {
        setPlaying(false);
        setLine(null);
      },
    );
  };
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
            A SOC run by AI agents
            {soc?.handover ? `, ${soc.handover.shift.toLowerCase()}` : ""}
          </p>
        </div>
        <p className="sd-live" role="status">
          <span className="sd-dot" aria-hidden /> LIVE{" "}
          <span className="num">
            Last pull {ageMin} min ago, at {clock(data.generated_at)} SAST
          </span>
          <span className="num sd-since">
            Live since 12 Dec, {Math.floor(liveH / 24)} d {liveH % 24} h
          </span>
          {stale && (
            <span className="sd-stale">Last refresh {ageMin} minutes ago</span>
          )}
        </p>
        <div className="sd-actions">
          {onReplayIntro && (
            <button className="btn btn-ghost" onClick={onReplayIntro}>
              Replay map intro
            </button>
          )}
          {onCity && (
            <button className="btn btn-ghost" onClick={onCity}>
              City view
            </button>
          )}
        </div>
      </header>

      <dl className="sd-stats">
        <div title="Open cases rated critical or high. These need attention first.">
          <dt>Critical and high, open now</dt>
          <dd className="num">
            {urgentCount} <small>of {open.length} open cases</small>
          </dd>
        </div>
        <div title="Cases opened and closed since midnight, SAST.">
          <dt>Opened and closed today</dt>
          <dd className="num">
            {newToday} <small>opened, {closedToday} closed</small>
          </dd>
        </div>
        <div title="Buza re-checks every finding against its source before it is shown.">
          <dt>Buza&apos;s checks this refresh</dt>
          <dd className="num">
            {buzaChecked - buzaHeld} <small>of {buzaChecked} passed, {buzaHeld} held or capped</small>
          </dd>
        </div>
        <div title="Containment on critical and high cases always needs a human analyst.">
          <dt>Waiting on a human</dt>
          <dd className="num">
            {waiting.length}{" "}
            <small>{waiting[0]?.why_human?.[0] ?? "nothing needs a human right now"}</small>
          </dd>
        </div>
        <div title="Data is pulled every 15 minutes. A run takes about 9 minutes.">
          <dt>Data age</dt>
          <dd className="num">
            {ageMin} min <small>{nextText}</small>
          </dd>
        </div>
      </dl>
      <p className="sd-sub">
        Analyst time saved, estimate: about {hours} h across {steps} logged agent
        steps, at {MINUTES_PER_STEP} minutes a step. This is our assumption, not a
        measurement.
      </p>

      {headline.length > 0 && (
        <section className="sd-headlines" aria-label="Headlines">
          {headline.slice(0, 3).map((e) => (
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

      <Ticker items={news} />

      <p className="sd-note">
        A simulated SOC run by AI agents on public threat feeds, to show what
        an agent run SOC could look like. It protects no network. Counts are
        addresses on public blocklists, not victims.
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
          <button className="btn btn-ghost" onClick={() => openCase(urgent.id)}>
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
          <p className="sd-sub">
            Ordered by SLA due time. A case stays open while its finding is
            still on the feeds.
          </p>
          <ul>
            {open.map((c) => (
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
                      <small className="num">{when(c.sla.due, today)}</small>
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
        </section>

        <section
          ref={caseRef}
          className={`sd-thread ${kase ? `sev-${kase.severity}` : ""}`}
          aria-labelledby="sd-thread-h"
        >
          {kase ? (
            <>
              <div className="sd-thread-head">
                <span className="sd-sev">{sevOf(kase.severity).label}</span>
                <h2 id="sd-thread-h">{kase.title}</h2>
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
                  {playing ? "Stop the case story" : "Hear the case story"}
                </button>
              </div>
              <ol className="sd-log">
                {thread.map((r, i) => {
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
                      <p>{r.text}</p>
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
                {!thread.length && (
                  <li className="log-story">
                    <p>The case story arrives with the next refresh.</p>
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
        </section>

        <aside className="sd-context" aria-label="Context">
          <section className="sd-feed" aria-labelledby="sd-feed-h">
            <h3 id="sd-feed-h">Live event feed</h3>
            <p className="sd-sub">Newest first. Places are listed addresses, not victims.</p>
            <ul>
              {feed.map((e) => (
                <li key={e.id}>
                  <button onClick={() => openEvent(e.id)}>
                    <time className="num">
                      {when(e.first_seen ?? e.observed_at, today)}
                    </time>
                    <span className={`dot sev-${e.severity}`} aria-hidden />
                    <span className="feed-text">
                      <b>{e.title}</b>
                      <small>
                        {sevOf(e.severity).label}, {placeOf(e)}
                        {isFresh(e) ? ", just in" : ""}
                      </small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <ContextMap data={data} events={events} onPick={openEvent} />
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
              human analyst gives the final yes on: containment on Sev 1 and
              Sev 2, anything that would take down a business system, and
              closing a case as a false positive.
            </p>
            <p>
              <span className="num">{waiting.length}</span> waiting for a
              human analyst.
            </p>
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

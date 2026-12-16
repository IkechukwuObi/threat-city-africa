"use client";

import type { Sources, SourceItem } from "@/lib/types";

const SAST = "Africa/Johannesburg";
const at = (iso: string) =>
  new Intl.DateTimeFormat("en-ZA", {
    timeZone: SAST,
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));

const LABEL: Record<SourceItem["status"], string> = {
  healthy: "Healthy",
  quiet: "Quiet",
  degraded: "Missed last pull",
  failing: "Failing",
  planned: "Planned",
};

/** The log sources behind the desk and Lindela's health cases on them. */
export default function SourcesPanel({
  sources,
  stale,
}: {
  sources: Sources | null;
  stale: boolean;
}) {
  if (!sources) return null;
  const open = sources.cases.filter((c) => c.state === "Open");
  const closed = sources.cases.filter((c) => c.state === "Closed").slice(0, 3);
  return (
    <section className="sp" aria-labelledby="sp-h">
      <h3 id="sp-h">Sources and pipeline health</h3>
      <p className="sp-agent">
        <b>Lindela</b>, pipeline health analyst. {sources.agent.action}
      </p>
      {stale && (
        <p className="sp-case sp-high">
          <b>The refresh has stopped.</b> Lindela records the gap as a health
          case as soon as the next refresh runs.
        </p>
      )}
      {open.map((c) => (
        <div key={c.id} className={`sp-case sp-${c.severity}`}>
          <b>
            {c.id}: {c.title}
          </b>
          <span>{c.history[c.history.length - 1]?.note}</span>
          <small>Opened {at(c.opened_at)} SAST</small>
        </div>
      ))}
      {closed.map((c) => (
        <div key={c.id} className="sp-case sp-closed">
          <b>
            {c.id}: {c.title}
          </b>
          <span>Closed: {c.close_reason}.</span>
        </div>
      ))}
      <details className="sp-list" open>
        <summary>Every source, live status</summary>
        {sources.groups.map((g) => (
          <div key={g.name} className="sp-group">
            <h4>{g.name}</h4>
            <ul>
              {g.items.map((s) => (
                <li key={s.name} className={`sp-${s.status}`}>
                  <span className="sp-dot" aria-hidden />
                  <span className="sp-name">{s.name}</span>
                  <span className="sp-say">
                    <span className="sp-label">{LABEL[s.status]}</span>
                    {s.status === "planned"
                      ? `, ${s.say}`
                      : s.status === "failing"
                        ? `, ${s.fails} pulls in a row`
                        : typeof s.count === "number"
                          ? `, ${s.count.toLocaleString("en-ZA")} items in the latest pull`
                          : ""}
                    {s.last_ok && s.status !== "planned" ? `, last answered ${at(s.last_ok)}` : ""}
                    {s.route ? `, via ${s.route}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <p className="sp-note">
          Checked {at(sources.generated_at)} SAST. Planned sources are built
          but switched off until their free accounts exist.
        </p>
      </details>
    </section>
  );
}

export const SOURCES_CSS = `
.sp { display: grid; gap: 8px; }
.sp h3 { margin: 0; }
.sp-agent { margin: 0; font-size: 14px; color: var(--text-2, var(--text)); }
.sp-case { display: grid; gap: 2px; padding: 8px 10px; border-radius: 8px; background: rgba(0,0,0,.22); border-left: 3px solid var(--amber); font-size: 13px; margin: 0; }
.sp-case small { color: var(--muted); }
.sp-high { border-left-color: var(--critical, #f06257); }
.sp-medium { border-left-color: var(--high, #f2994a); }
.sp-low { border-left-color: #f4d35e; }
.sp-closed { border-left-color: var(--green); opacity: .9; }
.sp-list summary { cursor: pointer; min-height: 44px; display: flex; align-items: center; font-weight: 500; }
.sp-group h4 { margin: 8px 0 4px; font-size: 13px; color: var(--amber); font-weight: 500; }
.sp-group ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
.sp-group li { display: grid; grid-template-columns: 12px minmax(0, 1fr); column-gap: 8px; align-items: baseline; font-size: 13px; }
.sp-dot { width: 10px; height: 10px; border-radius: 50%; background: currentColor; align-self: center; }
.sp-say { grid-column: 2; color: var(--muted); font-size: 12px; }
.sp-label { font-weight: 500; }
.sp-healthy .sp-dot, .sp-healthy .sp-label { color: var(--green); }
.sp-quiet .sp-dot, .sp-quiet .sp-label { color: #f4d35e; }
.sp-degraded .sp-dot, .sp-degraded .sp-label { color: var(--high, #f2994a); }
.sp-failing .sp-dot, .sp-failing .sp-label { color: var(--critical, #f06257); }
.sp-planned .sp-dot { background: transparent; border: 2px solid #8fb3d9; }
.sp-planned .sp-label { color: #8fb3d9; }
.sp-note { font-size: 12px; color: var(--muted); margin: 8px 0 0; }
`;

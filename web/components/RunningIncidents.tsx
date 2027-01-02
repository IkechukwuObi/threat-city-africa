"use client";

import { useEffect, useState } from "react";
import { getLive } from "@/lib/live";
import type { Incident } from "@/lib/incidents";

const day = (iso: string) => new Intl.DateTimeFormat("en-ZA", { timeZone: "Africa/Johannesburg", day: "numeric", month: "short" }).format(new Date(iso));

/** Big South African incidents Lerato keeps pinned while reports keep coming, with every update and its source. */
export default function RunningIncidents() {
  const [list, setList] = useState<Incident[]>([]);
  useEffect(() => {
    const get = () => getLive<{ incidents: Incident[] }>("/data/incidents.json").then((x) => setList((x?.incidents ?? []).filter((i) => i.state === "Open"))).catch(() => {});
    get();
    const id = setInterval(get, 180000);
    return () => clearInterval(id);
  }, []);
  if (!list.length) return null;
  return (
    <section className="ri" aria-label="Running incidents">
      {list.map((i) => {
        const days = Math.max(1, Math.ceil((Date.now() - +new Date(i.opened_at)) / 864e5));
        const latest = i.updates[0];
        return (
          <details key={i.id} className={`ri-card sev-${i.severity}`}>
            <summary>
              <span className="ri-tag">Running incident</span>
              <b>{i.title}</b>
              <span className="ri-meta">
                {i.id}, open since {day(i.opened_at)} (day {days}), {i.updates.length} report{i.updates.length === 1 ? "" : "s"}
                {latest ? `, latest ${day(latest.at)} from ${latest.outlet}` : ""}
              </span>
            </summary>
            <p className="ri-sum">{i.summary}</p>
            <ol className="ri-updates">
              {i.updates.map((u) => (
                <li key={u.url}>
                  <span>{day(u.at)}</span>
                  <a href={u.url} target="_blank" rel="noopener noreferrer">{u.title}</a>
                  <small>{u.outlet}</small>
                </li>
              ))}
            </ol>
            <p className="ri-rule">Lerato adds every new report from the news feeds. It stays pinned until 14 days pass with no new report.</p>
          </details>
        );
      })}
    </section>
  );
}

export const RI_CSS = `
.ri{display:grid;gap:8px;margin:10px 0 0}
.ri-card{border-left:3px solid var(--critical,#f06257);padding:4px 0 4px 12px}
.ri-card.sev-high{border-left-color:var(--high,#f2994a)}
.ri-card summary{cursor:pointer;list-style:none;display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 10px;min-height:44px}
.ri-card summary::-webkit-details-marker{display:none}
.ri-tag{font-size:11px;font-weight:600;color:#150d09;background:var(--critical,#f06257);border-radius:4px;padding:2px 6px}
.ri-card.sev-high .ri-tag{background:var(--high,#f2994a)}
.ri-card b{font-size:16px}
.ri-meta{font-size:12.5px;color:var(--muted)}
.ri-sum{margin:4px 0 6px;font-size:14px;max-width:900px}
.ri-updates{margin:0;padding:0;list-style:none;display:grid;gap:4px}
.ri-updates li{display:grid;grid-template-columns:56px minmax(0,1fr) auto;gap:8px;font-size:13px;align-items:baseline}
.ri-updates li span{color:var(--muted)}
.ri-updates a{color:var(--text)}
.ri-updates small{color:var(--amber)}
.ri-rule{font-size:12px;color:var(--muted);margin:6px 0 0}
`;

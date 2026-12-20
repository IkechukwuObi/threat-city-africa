"use client";
import { useEffect, useState } from "react";
import { getLive } from "@/lib/live";
import { byStory, durationText, type Archive } from "@/lib/archive";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

const SEV: Record<string, string> = { critical: "Critical", high: "High", medium: "Medium" };

/** Every case the desk has closed, kept for good: how long it was open, what happened and why it closed. */
export default function ClosedCases() {
  const [data, setData] = useState<Archive | null>(null);
  const [shown, setShown] = useState(10);
  useEffect(() => {
    const get = () => getLive<Archive>("/data/closed_cases.json", "closed_cases.json").then(setData).catch(() => setData(null));
    get();
    const id = window.setInterval(get, 300_000);
    return () => clearInterval(id);
  }, []);
  if (!data?.cases?.length) return null;
  // One entry per story: a story that came back several times shows once, with its count.
  const stories = byStory(data.cases);
  const list = stories.slice(0, shown);
  return (
    <section className="sd-closed" aria-labelledby="sd-closed-h">
      <h2 id="sd-closed-h">
        Closed cases <span className="num">{stories.length} {stories.length === 1 ? "story" : "stories"}</span>
      </h2>
      <p className="sd-sub">
        Every story the desk has closed, newest first, with how long it was open and why it closed. A story that came
        back is shown once, with how many times it was seen. Times are the case&apos;s own stored times, in SAST.
      </p>
      <ul className="sd-closed-list">
        {list.map((c) => (
          <li key={c.id} className={`sev-${c.severity}`}>
            <details>
              <summary>
                <span className="sd-sev">{SEV[c.severity] ?? "Medium"}</span>
                <b>{c.title}</b>
                {c.times > 1 && <span className="sd-closed-times">Seen {c.times} times</span>}
                <small>
                  Open {durationText(c.minutes_open)}, {when(c.opened_at)} to {when(c.closed_at)}. Closed
                  {c.closed_by ? ` by ${c.closed_by}` : ""}: {c.reason.charAt(0).toLowerCase() + c.reason.slice(1)}.
                </small>
              </summary>
              <ol className="sd-closed-steps">
                {c.steps.map((s, i) => (
                  <li key={i}>
                    <time>{when(s.at)}</time> {s.agent ? <b>{s.agent}</b> : null} {s.note ?? s.state}
                  </li>
                ))}
              </ol>
              <p className="sd-closed-id">{c.id}{c.place ? `, ${c.place}` : ""}</p>
            </details>
          </li>
        ))}
      </ul>
      {stories.length > shown && (
        <button type="button" className="btn btn-ghost sd-closed-more" onClick={() => setShown((n) => n + 20)}>
          Show more closed cases
        </button>
      )}
    </section>
  );
}

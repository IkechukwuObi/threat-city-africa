/**
 * Lists every line the desk can speak for the current data, so the pipeline can pre-render them as
 * audio in each agent's own voice. Uses the same functions as the site, so the text matches.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CITIES, shotsFor } from "../lib/city";
import { caseTeamLines } from "../lib/caseTeam";
import { cardScript } from "../lib/narration";
import { GUIDE } from "../lib/guide";
import type { Desk, Events, Latest, Soc } from "../lib/types";

const pub = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
const read = <T>(p: string): T | null => {
  try {
    return JSON.parse(readFileSync(join(pub, p), "utf8")) as T;
  } catch {
    return null;
  }
};

const events = read<Events>("data/events.json");
const latest = read<Latest>("data/latest.json");
const desk = read<Desk>("data/desk.json");
const at = new Date(events?.generated_at ?? Date.now());

// Each line is keyed by the agent that speaks it, so every agent keeps its own voice.
const lines = new Map<string, { text: string; voice: string }>();
const add = (xs: string[], voice = "anchor") =>
  xs.forEach(
    (x) =>
      x.trim() && lines.set(`${voice}|${x.trim()}`, { text: x.trim(), voice }),
  );

// The on-screen guide: Thandi's explainer lines, recorded first so they always have a clip.
add(GUIDE.map((g) => g.text), "anchor");

// No narrator intro or loop joins: the SOC Lead speaks only inside Sev 1 and Sev 2 cases.
for (const seg of desk?.segments ?? [])
  for (const l of seg.lines) add([l.text], l.agent);
if (desk?.audit) add([desk.audit.line.text], "auditor");
// A visitor's pick: Kagiso reads the card for any finding on the globe.
events?.events.forEach((e) => add(cardScript(e, at), "sentinel"));
// The city screen: Thandi reads the anchor line for every case in every city.
if (latest) {
  const tech = Object.fromEntries(
    (latest.categories ?? []).map((c) => [c.category, c.technique]),
  );
  for (const c of CITIES) {
    const shots = shotsFor(c, latest.arcs, events?.events ?? [], tech);
    add(
      shots.map(
        (x) => (x.severity === "critical" ? "Breaking. " : "") + x.anchor,
      ),
      "anchor",
    );
    add(
      shots.map((x) => `What to do: ${x.action}`),
      "marshal",
    );
  }
}
// The case team: on a case pin, every agent on the case briefs in its own voice.
const soc = read<Soc>("data/soc.json");
const idOf = (name: string) =>
  desk?.roster.find((r) => r.name === name)?.id ?? "anchor";
for (const k of soc?.cases ?? []) {
  const ev = events?.events.find((e) => e.id === k.event_id);
  for (const [agent, text] of caseTeamLines(k, ev?.checks))
    add([text], idOf(agent));
}

// The case thread: every analyst entry on every case, open or closed, in that analyst's voice,
// so an older case is never read in the device's own voice.
for (const k of soc?.cases ?? [])
  for (const r of k.thread ?? []) add([r.text], idOf(r.agent));

mkdirSync(join(pub, "audio"), { recursive: true });
writeFileSync(
  join(pub, "audio", "lines.json"),
  JSON.stringify([...lines.values()], null, 1),
);
console.log(`${lines.size} desk lines`);

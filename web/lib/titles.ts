/** Each agent as a SOC team member: job title, call sign, colour, and one line on what it does
 * and how it writes. The colours sit apart from the severity colours and from South Africa's amber. */
export const TEAM: Record<
  string,
  { title: string; does: string; colour: string; voice: string }
> = {
  Thandi: { title: "SOC Lead", does: "Shift manager. Speaks up only on Sev 1 and Sev 2.", colour: "#f1f5f9", voice: "Calm, brief, sets the stakes." },
  Lerato: { title: "Threat Intel", does: "Reads the news and official advisories, South Africa first, and always names the source.", colour: "#f9a8d4", voice: "Cites every source." },
  Sipho: { title: "Feed Engineer", does: "Pulls in the public threat feeds every 15 minutes.", colour: "#86efac", voice: "Counts what came in." },
  Pieter: { title: "Data Engineer", does: "Maps raw records to the OCSF schema.", colour: "#93c5fd", voice: "Talks schemas only." },
  Riaan: { title: "Enrichment", does: "Says where the addresses sit, never finer than the data allows.", colour: "#5eead4", voice: "Places, and how sure." },
  Craig: { title: "Detection Engineer", does: "Flags spikes against each country's baseline.", colour: "#a3e635", voice: "Numbers first." },
  Michelle: { title: "Behaviour Analyst", does: "Finds the same addresses doing more than one thing.", colour: "#f472b6", voice: "Patterns across lists." },
  Kagiso: { title: "Tier 1 Triage", does: "Scores, ranks and assigns every new finding.", colour: "#60a5fa", voice: "Terse: score, severity, reason." },
  Zanele: { title: "Case Manager", does: "Owns the queue, the SLA clocks and the shift handover.", colour: "#e2c799", voice: "Orderly status notes." },
  Bongani: { title: "Tier 2 Hunter", does: "Investigates and hunts, South African address space first.", colour: "#34d399", voice: "Investigative: what else is linked." },
  Johan: { title: "Tier 3 IR", does: "Makes the containment call and sets the playbook steps.", colour: "#fda4af", voice: "Decisive: the call and the first step." },
  Mandla: { title: "Verification", does: "Challenges every finding before it publishes.", colour: "#d6d3d1", voice: "Sceptical: what passed, what did not." },
  Themba: { title: "Help desk", does: "Checks the pulls, schedules and feeds every 15 minutes, fixes what is safe and texts on-call when a pull stays stale.", colour: "#fcd34d", voice: "Plain: what broke, what it did." },
  Palesa: { title: "Newsroom editor", does: "Presents the newsroom and the market section: who is buying, what competitors ship and what to build next.", colour: "#f9a8d4", voice: "Friendly and clear." },
  Sarah: { title: "QA Review", does: "Checks every line against the sources before it airs.", colour: "#bef264", voice: "Checks, then signs off." },
};

const bare = (name: string) => name.replace(/ agent$/, "");

/** "Tier 1 Triage, Kagiso" */
export function titled(name: string): string {
  const t = TEAM[bare(name)];
  return t ? `${t.title}, ${bare(name)}` : bare(name);
}

export function does(name: string): string | undefined {
  return TEAM[bare(name)]?.does;
}

export function colourOf(name: string): string {
  return TEAM[bare(name)]?.colour ?? "#94a3b8";
}

export function styleOf(name: string): string | undefined {
  return TEAM[bare(name)]?.voice;
}

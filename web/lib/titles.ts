/** Each agent as a SOC team member: a job title, its call sign, and one line on what it does. */
export const TEAM: Record<string, { title: string; does: string }> = {
  Izwi: { title: 'SOC Lead', does: 'Shift manager. Speaks up only on Sev 1 and Sev 2.' },
  Indaba: { title: 'Threat Intel', does: 'Reads the news and official advisories, South Africa first.' },
  Vuna: { title: 'Feed Engineer', does: 'Pulls in the public threat feeds every 15 minutes.' },
  Tolk: { title: 'Data Engineer', does: 'Maps raw records to the OCSF schema.' },
  Ndawo: { title: 'Enrichment', does: 'Says where the addresses sit, never finer than the data allows.' },
  Dumo: { title: 'Detection Engineer', does: "Flags spikes against each country's baseline." },
  Lwazi: { title: 'Behaviour Analyst', does: 'Finds the same addresses doing more than one thing.' },
  Khetha: { title: 'Tier 1 Triage', does: 'Scores, ranks and assigns every new finding.' },
  Gcina: { title: 'Case Manager', does: 'Owns the queue, the SLA clocks and the shift handover.' },
  Khaya: { title: 'Tier 2 Hunter', does: 'Investigates and hunts across South African address space.' },
  Lungisa: { title: 'Tier 3 IR', does: 'Makes the containment call and sets the playbook steps.' },
  Buza: { title: 'Verification', does: 'Challenges every finding before it publishes.' },
  Qiniso: { title: 'QA Review', does: 'Checks every line against the sources before it airs.' },
};

const bare = (name: string) => name.replace(/ agent$/, '');

/** "Tier 1 Triage, Khetha" */
export function titled(name: string): string {
  const t = TEAM[bare(name)];
  return t ? `${t.title}, ${bare(name)}` : bare(name);
}

export function does(name: string): string | undefined {
  return TEAM[bare(name)]?.does;
}

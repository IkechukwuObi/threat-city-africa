/**
 * A case as the agents talk it through: every turn is a real entry from the case's own log, in the
 * order the agents wrote it, with who spoke. What changes is only how it reads: each agent answers
 * the one before by name, and the first time a technical term comes up it gets a few plain words
 * of explanation, so someone who is not technical (a recruiter, someone from HR) can follow it.
 * Nothing is added that the log does not say.
 */
export type LogEntry = { at: string; agent: string; kind: string; text: string; cite?: { label: string; url: string } };
export type Turn = { at: string; agent: string; to: string | null; kind: string; text: string; cite?: { label: string; url: string } };

/** Technical words, each explained once, the first time it appears in the conversation. */
const PLAIN: [RegExp, string][] = [
  [/\bDShield\b/, "DShield (a network of volunteer sensors that record attacks on the internet)"],
  [/\bSANS ISC\b/, "SANS ISC (the Internet Storm Center, a public early warning service)"],
  [/\bblock ?lists?\b/i, "$& (public lists of addresses caught attacking others)"],
  [/\bblocklist\.de\b/, "blocklist.de (a public list of addresses caught attacking servers)"],
  [/\bCISA\b/, "CISA (the United States cyber defence agency)"],
  [/\bKEV\b/, "KEV (CISA's list of software flaws attackers are already using)"],
  [/\bCVE-\d{4}-\d+\b/, "$& (the public ID of a known software flaw)"],
  [/\bexploited\b/i, "$& (already being used by attackers)"],
  [/\bscanning\b/i, "$& (machines knocking on many doors to find one left open)"],
  [/\bphishing\b/i, "$& (fake messages that trick people into giving away logins)"],
  [/\bransomware\b/i, "$& (software that locks files until a ransom is paid)"],
  [/\bbrute.?force\b/i, "$& (guessing passwords over and over)"],
  [/\bweb firewall\b/i, "$& (a filter in front of a website that blocks bad traffic)"],
  [/\bedge\b/, "edge (the network's front door to the internet)"],
  [/\bMITRE ATT&CK\b|\bATT&CK\b/, "$& (a public catalogue of how attackers work)"],
  [/\bSLA\b/, "SLA (the agreed time to respond)"],
  [/\bIOCs?\b/, "$& (clues that show an attacker was there)"],
  [/\bDB-IP\b/, "DB-IP (a public database of where internet addresses are registered)"],
];

/** How an agent picks up from the one before, by what kind of entry it is. Plain, short, varied. */
function lead(kind: string, prev: string | null, i: number): string {
  if (!prev) return "";
  const pick = (opts: string[]) => opts[i % opts.length].replace("{p}", prev);
  switch (kind) {
    case "check":
      return pick(["Let me check that, {p}. ", "{p}, I tested that against other sources. ", "Before we go on, {p}, I checked it. "]);
    case "action":
      return pick(["Thanks, {p}. ", "Understood, {p}. ", "{p}, that is enough for me to act. "]);
    case "approval":
      return pick(["{p}, ", "Seen, {p}. ", "{p}, I have looked at it. "]);
    case "change":
      return pick(["Update, team. ", "{p}, the numbers moved. ", "Heads up, {p}. "]);
    case "latest":
      return pick(["Where it stands now: ", "Latest, team: ", "Quick update: "]);
    case "brief":
      return "";
    default:
      return pick(["{p}, ", "Adding to that, {p}. ", "Picking up from {p}: ", ""]);
  }
}

export function caseConversation(log: LogEntry[]): Turn[] {
  const said = new Set<string>();
  const out: Turn[] = [];
  let prev: string | null = null;
  log.forEach((e, i) => {
    let text = e.text.trim();
    if (!text) return;
    for (const [re, plain] of PLAIN) {
      const key = re.source;
      const m = re.exec(text);
      if (said.has(key) || !m) continue;
      said.add(key);
      // Leave it be where the agent already explains it, or where it sits inside brackets.
      const before = text.slice(0, m.index);
      const after = text.slice(m.index + m[0].length);
      const inBrackets = (before.match(/\(/g)?.length ?? 0) > (before.match(/\)/g)?.length ?? 0);
      if (inBrackets || /^\s*(\(|,\s*(the|a|an)\b)/i.test(after)) continue;
      text = before + m[0].replace(re, plain) + after;
    }
    const to = prev && prev !== e.agent ? prev : null;
    const opener = e.kind === "brief" && i === 0 ? "Team, a new case. " : to ? lead(e.kind, to, i) : "";
    // Keep the agent's own sentence intact: only lower its first letter when a lead goes before it.
    const body = opener && /[,:]\s$/.test(opener) && /^[A-Z][a-z]/.test(text) && !/^(I|I'm|I've)\b/.test(text) && !/^[A-Z][a-z]+[A-Z]/.test(text) && !/^(South|United|SANS|Case|BleepingComputer|The Hacker|DShield|CISA)\b/.test(text)
      ? text[0].toLowerCase() + text.slice(1)
      : text;
    out.push({ at: e.at, agent: e.agent, to, kind: e.kind, text: opener + body, cite: e.cite });
    prev = e.agent;
  });
  return out;
}

/** A case whose severity moves back and forth writes the same lines again each time (the Rain case:
 * Johan's recommendation and Thandi's pre-approval three times). Each line by the same agent shows
 * once, at its latest place in the log, with how many times it was said and since when. */
export function collapseRepeats<T extends { at: string; agent: string; text: string }>(log: T[]): (T & { times?: number; since?: string })[] {
  const key = (e: T) => `${e.agent}|${e.text.trim()}`;
  const count = new Map<string, { n: number; first: string }>();
  for (const e of log) { const k = key(e); const c = count.get(k); if (c) { c.n++; if (e.at < c.first) c.first = e.at; } else count.set(k, { n: 1, first: e.at }); }
  const lastAt = new Map<string, number>();
  log.forEach((e, i) => lastAt.set(key(e), i));
  return log.flatMap((e, i) => {
    const k = key(e);
    if (lastAt.get(k) !== i) return [];
    const c = count.get(k)!;
    return [c.n > 1 ? { ...e, times: c.n, since: c.first } : e];
  });
}

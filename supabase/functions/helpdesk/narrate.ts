/**
 * The spoken story of each case, written from that case's own facts: what happened, how sure the
 * desk is, what the agents found, where it stands, what to do, and what it means for a business.
 * The wording is varied per case so two cases never read from the same frame: each case gets its
 * own combination of openings and turns of phrase, and no two open cases of the same kind share one.
 * Themba checks the result: no two case scripts may be near-duplicates.
 *
 * No imports, so the Supabase functions can use the same file.
 */

export type ScriptCase = {
  id: string;
  title: string;
  /** "fraud" for the Fraud and corruption lane. */
  lane?: string;
  severity?: string;
  state?: string;
  score?: number;
  place?: string;
  metric?: number | null;
  trend?: string | null;
  event_id?: string;
  next_step?: string;
  sla?: { state?: string } | null;
  mitre?: { technique?: string; tactic?: string } | null;
  verdict?: { call?: string; action?: string; factors?: string[]; evidence?: { label?: string; url?: string }[] } | null;
  thread?: { agent: string; text: string; kind?: string }[];
};
export type Cue = { agent: string; text: string };
type Kind = "exploited" | "news" | "wave";

function h32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
// Spoken and written counts are rounded the way a presenter says them (Ike, 22 Dec: the exact count
// changes every refresh, so exact numbers went stale between refreshes and left clips unrecorded).
const about = (x: number) => {
  const v = Math.round(Number(x));
  if (!Number.isFinite(v)) return "";
  if (v < 100) return String(v);
  const step = v < 1000 ? 10 : v < 100000 ? 100 : 1000;
  const r = Math.round(v / step) * step;
  return `${r === v ? "" : "about "}${r.toLocaleString("en-US")}`;
};
const n = (x: number | null | undefined) => (x == null ? "" : about(Number(x)));
const lc = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const uc = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const end = (s: string) => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);
const noUrl = (s: string) =>
  s.replace(/\s*\(?(?:as published )?(?:at )?https?:\/\/\S+?\)?(?=[.,;]?(?:\s|$))/g, "").replace(/\s+and(?=[.,;]|$)/g, "").replace(/\s{2,}/g, " ").trim();

export function kindOf(c: ScriptCase): Kind {
  if ((c.event_id ?? "").startsWith("breach-")) return "news";
  if (/under active exploitation|new flaw in/i.test(c.title)) return "exploited";
  return "wave";
}

function outletOf(c: ScriptCase): string {
  const t = (c.thread ?? []).find((x) => / reports a (?:breach|fraud and corruption story): /.test(x.text));
  if (t) return t.text.split(/ reports a (?:breach|fraud and corruption story): /)[0];
  const f = (c.verdict?.factors ?? []).find((x) => /^Reported by \d+ outlets?:/.test(x));
  return f ? f.replace(/^Reported by \d+ outlets?:\s*/, "").split(",")[0].trim() : "one outlet";
}
function outletCount(c: ScriptCase): number {
  const f = (c.verdict?.factors ?? []).find((x) => /^Reported by \d+ outlets?/.test(x));
  return f ? Number(f.match(/\d+/)![0]) : Number(c.metric ?? 1);
}
function productOf(c: ScriptCase): string {
  return c.title.replace(/ under active exploitation$/i, "").replace(/^New flaw in /i, "").trim();
}
function cveOf(c: ScriptCase): string | null {
  const m = `${c.verdict?.action ?? ""} ${(c.thread ?? []).map((t) => t.text).join(" ")}`.match(/CVE-\d{4}-\d+/);
  return m ? m[0] : null;
}
function behaviourOf(c: ScriptCase): string {
  const t = c.title.toLowerCase();
  if (t.startsWith("mail server abuse")) return "mail server abuse";
  if (t.startsWith("ssh brute force")) return "SSH password guessing";
  if (t.startsWith("login brute force")) return "password guessing on login pages";
  if (t.startsWith("web application exploitation")) return "attacks on web applications";
  if (t.includes("scanning")) return "internet scanning";
  // "South African addresses on public blocklists" is not a behaviour: say what the lists log.
  if (t.includes("addresses on public blocklists")) return "scanning, password guessing and spam";
  return lc(c.title.split(":")[0]);
}
function listOf(c: ScriptCase): string {
  const e = (c.verdict?.evidence ?? []).map((x) => x.label ?? "").find((l) => /blocklist|DShield/i.test(l));
  if (e) return e.replace(/^Raw feed:\s*/i, "");
  return (c.thread ?? []).some((t) => /DShield/.test(t.text)) ? "SANS ISC DShield list" : "blocklist.de lists";
}
function confidenceOf(c: ScriptCase): number | null {
  const f = (c.verdict?.factors ?? []).find((x) => /confidence \((\d+) percent\)/.test(x));
  return f ? Number(f.match(/\((\d+) percent\)/)![1]) : null;
}
/** The agents' own findings on this case, as their own lines. */
function findings(c: ScriptCase): Cue[] {
  const out: Cue[] = [];
  for (const f of c.verdict?.factors ?? []) {
    const m = f.match(/^(Michelle|Craig|Riaan|Lerato|Mandla|Bongani|Pieter), [^:]+:\s*(.+)$/);
    if (!m) continue;
    let text = m[2].trim();
    if (m[1] === "Lerato" && /^No news report/i.test(text)) text = "No outlet has written about it in the last two weeks, so this rests on the feeds alone";
    const share = text.match(/^(\d+) percent of ([\d,]+) addresses sit on more than one attack list(.*)$/);
    if (share) {
      const p = Number(share[1]);
      text = p === 0 ? `None of the ${share[2]} addresses shows up on a second attack list, so this looks like one kind of abuse, not a toolkit`
        : p >= 60 ? `${p} percent of them are on more than one attack list. That's automated tooling, hitting anything it can`
        : `${p} percent of the ${share[2]} turn up on other attack lists too`;
    }
    const base = text.match(/^(Steady|A spike|Rising|Easing|Falling) against the recent baseline/i);
    if (base) text = { steady: "Against its usual level, this is steady", "a spike": "This is a spike against its usual level", rising: "It's rising against its usual level", easing: "It's easing off its usual level", falling: "It's falling below its usual level" }[base[1].toLowerCase()] ?? text;
    out.push({ agent: m[1], text: end(uc(noUrl(text))) });
  }
  return out;
}
const SEV: Record<string, string> = { critical: "critical", high: "high", medium: "medium", low: "low" };
const state = (c: ScriptCase) => (c.state ?? "open").toLowerCase();
const TREND: Record<string, string> = { spike: "spiking", rising: "rising", steady: "steady", falling: "falling", easing: "easing" };
const trend = (c: ScriptCase) => (c.trend ? TREND[c.trend] ?? c.trend : "");

// Each slot has its own wordings. A case's combination is picked from its id, and no two open
// cases of the same kind get the same combination.
type Slot = (c: ScriptCase) => string;
const OPEN: Record<Kind, Slot[]> = {
  exploited: [
    (c) => `${productOf(c)} is under attack right now. CISA has confirmed criminals are exploiting ${cveOf(c) ?? "a flaw in it"}.`,
    (c) => `Patch alert for anyone running ${productOf(c)}: CISA lists ${cveOf(c) ?? "its newest flaw"} as exploited in the wild.`,
    (c) => `CISA has added ${cveOf(c) ?? "a flaw"} in ${productOf(c)} to its list of bugs attackers are using today.`,
    (c) => `Attackers have found a way into ${productOf(c)}, and CISA says it is being used in real attacks${cveOf(c) ? `, tracked as ${cveOf(c)}` : ""}.`,
  ],
  news: [
    (c) => `${outletOf(c)} is reporting this: ${end(c.title)}`,
    (c) => `From ${outletOf(c)}: ${end(c.title)}`,
    (c) => `${end(c.title)} That's the ${outletOf(c)} story on the board${c.place === "South Africa" ? ", and it's South African" : ""}.`,
    (c) => `${c.lane === "fraud" ? "A fraud and corruption story" : "A breach report"}${c.place === "South Africa" ? " close to home" : ""}. ${outletOf(c)} writes: ${end(c.title)}`,
  ],
  wave: [
    (c) => `${n(c.metric)} addresses in ${c.place} are on public blocklists for ${behaviourOf(c)}.`,
    (c) => `The blocklists picked up ${n(c.metric)} addresses from ${c.place}, all doing ${behaviourOf(c)}.`,
    (c) => `On the ${listOf(c)} tonight: ${n(c.metric)} addresses in ${c.place}, flagged for ${behaviourOf(c)}.`,
    (c) => `${uc(behaviourOf(c))} from ${c.place}: ${n(c.metric)} addresses on tonight's ${listOf(c)}.`,
  ],
};
const RATE: Record<Kind, Slot[]> = {
  exploited: [
    (c) => `Confirmed exploitation puts it at ${SEV[c.severity ?? ""] ?? c.severity}, ${c.score} out of 100.`,
    (c) => `I scored it ${c.score}. A flaw in active use doesn't wait, so it sits at ${c.severity}.`,
    (c) => `${uc(c.severity ?? "")}, ${c.score}. When attackers already have a working method, I rate it high and early.`,
  ],
  news: [
    (c) => (outletCount(c) > 1 ? `${outletCount(c)} outlets carry it now, so it scores ${c.score}, ${c.severity}.` : `Only ${outletOf(c)} has it so far, so I'm holding it at ${c.severity} until a second outlet confirms.`),
    (c) => (outletCount(c) > 1 ? `With ${outletCount(c)} independent reports, I'm treating it as confirmed: ${c.score}, ${c.severity}.` : `One source, so it stays ${c.severity} at ${c.score} until someone else reports it.`),
    (c) => (outletCount(c) > 1 ? `More than one newsroom has it, ${outletCount(c)} in all. Score ${c.score}.` : `It scores ${c.score}. A single report is a lead, not a fact yet.`),
  ],
  wave: [
    (c) => `Scored ${c.score}, ${c.severity}.${confidenceOf(c) ? ` The agents put their confidence at ${confidenceOf(c)} percent.` : ""}`,
    (c) => `I have it at ${c.severity}, ${c.score} out of 100. Noisy, but real.`,
    (c) => `${uc(c.severity ?? "")} at ${c.score}.${confidenceOf(c) ? ` We're ${confidenceOf(c)} percent sure of the read.` : ""}`,
  ],
};
const STAND: Slot[] = [
  (c) => `It's ${state(c)} now${trend(c) ? `, and the count is ${trend(c)}` : ""}.${c.sla?.state === "breached" ? " It has gone past its response time." : ""}`,
  (c) => `Where it stands: ${state(c)}.${c.trend === "rising" ? " The numbers are still climbing." : c.trend === "falling" ? " The numbers are easing off." : ""}${c.sla?.state === "breached" ? " We're late on it." : ""}`,
  (c) => `The case sits at ${state(c)}${c.sla?.state === "breached" ? ", and the response clock has run out" : c.sla?.state ? ", inside its response time" : ""}.`,
];
const ACT: Slot[] = [
  (c) => `What to do: ${end(lc(noUrl(c.verdict?.action ?? "")))}`,
  (c) => end(uc(noUrl(c.verdict?.action ?? ""))),
  (c) => `My advice: ${end(lc(noUrl(c.verdict?.action ?? "")))}`,
];
const BIZ: Record<Kind, Slot[]> = {
  exploited: [
    (c) => `For the business: if ${productOf(c)} is anywhere in your estate, this goes on this week's change list. Patching costs far less than a breach.`,
    (c) => `For the business: ask IT one question, do we run ${productOf(c)}? If yes, the patch is due today.`,
    (c) => `For the business: the cost of waiting is someone else using ${productOf(c)} as a front door into your network.`,
  ],
  news: [
    (c) => `For the business: if you buy from or share data with the company in this story, expect phishing that uses what leaked.`,
    (c) => `For the business: check whether this organisation is one of your suppliers${c.place === "South Africa" ? ", which is likely for South African firms" : ""}, and what you've shared with them.`,
    (c) => `For the business: no action unless you deal with them. If you do, ask them in writing what of yours was exposed.`,
  ],
  wave: [
    (c) => `For the business: nothing to buy. A firewall that uses the ${listOf(c)} already drops these ${n(c.metric)} addresses from ${c.place}.`,
    (c) => `For the business: this is the background hum of the internet. Keep the blocklists switched on and it costs you nothing.`,
    (c) => `For the business: no spend needed. Make sure your edge pulls the public lists, and ${c.place}'s ${n(c.metric)} addresses never reach you.`,
  ],
};
const ORDERS = [
  ["rate", "find", "stand", "act"],
  ["find", "rate", "act", "stand"],
  ["rate", "act", "find", "stand"],
];
const SIZES = (k: Kind) => [OPEN[k].length, RATE[k].length, STAND.length, ACT.length, BIZ[k].length, ORDERS.length];
const total = (k: Kind) => SIZES(k).reduce((a, b) => a * b, 1);
function digits(k: Kind, combo: number): number[] {
  const out: number[] = [];
  let x = combo;
  for (const s of SIZES(k)) {
    out.push(x % s);
    x = Math.floor(x / s);
  }
  return out;
}

/** Which wording each open case gets: from its id, moved on if another case of its kind took it. */
export function assignCombos(cases: ScriptCase[]): Map<string, number> {
  const used: Record<Kind, Set<number>> = { exploited: new Set(), news: new Set(), wave: new Set() };
  const out = new Map<string, number>();
  const settled: string[] = [];
  for (const c of [...cases].sort((a, b) => a.id.localeCompare(b.id))) {
    const k = kindOf(c);
    const t = total(k);
    let combo = h32(c.id) % t;
    // Step by a large prime so the next free combination differs in every slot, not just the first.
    for (let i = 0; i < t && used[k].has(combo); i++) combo = (combo + 7919) % t;
    // Themba's repair (2 Jan: two cases read 67 percent alike and it waited for a person). If this
    // script reads too close to one already settled, try other free combinations and keep the one
    // that reads least like the rest. Only a case that clashes changes, so recorded lines stay put.
    const clash = (x: number) => {
      const txt = scriptText(caseScript(c, x));
      let worst = 0;
      for (const other of settled) worst = Math.max(worst, similarity(txt, other));
      return worst;
    };
    let worst = settled.length ? clash(combo) : 0;
    if (worst >= REPAIR_AT) {
      let cand = combo;
      for (let i = 0; i < Math.min(t, 240) && worst >= REPAIR_AT; i++) {
        cand = (cand + 7919) % t;
        if (used[k].has(cand)) continue;
        const w = clash(cand);
        if (w < worst) { worst = w; combo = cand; }
      }
    }
    used[k].add(combo);
    out.set(c.id, combo);
    settled.push(scriptText(caseScript(c, combo)));
  }
  return out;
}
/** Scripts are repaired below this, under the 60 percent Themba flags, so only a real clash changes a recorded script. */
const REPAIR_AT = 0.55;
const scriptText = (cues: Cue[]) => cues.map((x) => x.text).join(" ");

/** The case's spoken story, each line in the voice of the agent who would say it. */
export function caseScript(c: ScriptCase, combo?: number): Cue[] {
  const k = kindOf(c);
  const [o, r, s, a, b, ord] = digits(k, combo ?? h32(c.id) % total(k));
  const parts: Record<string, Cue[]> = {
    rate: [{ agent: "Kagiso", text: RATE[k][r](c) }],
    find: findings(c).slice(0, 2),
    stand: [{ agent: k === "news" ? "Zanele" : c.state === "Investigating" ? "Bongani" : "Zanele", text: STAND[s](c) }],
    act: c.verdict?.action ? [{ agent: "Johan", text: ACT[a](c) }] : [],
  };
  const out: Cue[] = [{ agent: "Thandi", text: OPEN[k][o](c) }];
  for (const p of ORDERS[ord]) out.push(...parts[p]);
  out.push({ agent: "Thandi", text: BIZ[k][b](c) });
  return handOffs(out.filter((x) => x.text && !/undefined|null/.test(x.text)), c.id);
}

// The agents talk to each other (Ike, 23 Dec: "they should name each other, like 'Hey, Thandi, thank you
// for that'"). Natural, not on every line: at most two hand-offs a case, never on two lines in a row, and
// never one agent naming itself. Which lines get one, and the words, follow from the case id.
const THANKS = [(p: string) => `Thanks, ${p}.`, (p: string) => `Good, ${p}.`, (p: string) => `Right, ${p}.`, (p: string) => `Thank you, ${p}.`];
const OVER = [(n: string) => `${n}, over to you.`, (n: string) => `${n}, what do you make of it?`, (n: string) => `${n}, your read?`];
export function handOffs(cues: Cue[], id: string): Cue[] {
  const out = cues.map((x) => ({ ...x }));
  let made = 0, last = -2;
  for (let i = 1; i < out.length && made < 2; i++) {
    const prev = out[i - 1], cur = out[i];
    if (prev.agent === cur.agent || i - last < 2) continue;
    const r = h32(`${id}:${i}`);
    if (r % 3 !== 0) continue;
    if (r % 2 === 0) cur.text = `${THANKS[r % THANKS.length](prev.agent)} ${cur.text}`;
    else prev.text = `${prev.text.replace(/\s*$/, "")} ${OVER[r % OVER.length](cur.agent)}`;
    made++;
    last = i;
  }
  return out;
}

/** Scripts for all open cases, each with its own wording. */
export function caseScripts(cases: ScriptCase[]): Map<string, Cue[]> {
  const open = cases.filter((c) => c.state !== "Closed");
  const combos = assignCombos(open);
  return new Map(open.map((c) => [c.id, caseScript(c, combos.get(c.id))]));
}

function shingles(text: string): Set<string> {
  const w = text.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
  const s = new Set<string>();
  for (let i = 0; i + 2 < w.length; i++) s.add(`${w[i]} ${w[i + 1]} ${w[i + 2]}`);
  return s;
}
export function similarity(a: string, b: string): number {
  const A = shingles(a), B = shingles(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

/** Themba's check: pairs of open cases whose scripts read almost the same. */
export function nearDuplicates(cases: ScriptCase[], limit = 0.6): { a: string; b: string; score: number }[] {
  const scripts = caseScripts(cases);
  const ids = [...scripts.keys()];
  const text = new Map(ids.map((id) => [id, scripts.get(id)!.map((x) => x.text).join(" ")]));
  const out: { a: string; b: string; score: number }[] = [];
  for (let i = 0; i < ids.length; i++)
    for (let j = i + 1; j < ids.length; j++) {
      const s = similarity(text.get(ids[i])!, text.get(ids[j])!);
      if (s >= limit) out.push({ a: ids[i], b: ids[j], score: Math.round(s * 100) / 100 });
    }
  return out.sort((x, y) => y.score - x.score);
}

/** Themba's narration checks: one open case per story, and no two case scripts that read alike. */
export function checkScripts(soc: unknown): { check: string; ok: boolean; finding: string }[] {
  const cases = (((soc ?? {}) as { cases?: ScriptCase[] }).cases ?? []).filter((c) => c.state !== "Closed");
  const byStory = new Map<string, string[]>();
  for (const c of cases) if (c.event_id) byStory.set(c.event_id, [...(byStory.get(c.event_id) ?? []), c.id]);
  const dupes = [...byStory.values()].filter((ids) => ids.length > 1);
  const near = nearDuplicates(cases);
  return [
    {
      check: "narration",
      ok: !dupes.length,
      finding: dupes.length ? `${dupes.length} stories have more than one open case: ${dupes.map((d) => d.join(" = ")).slice(0, 4).join("; ")}` : `One open case per story (${cases.length} open cases)`,
    },
    {
      check: "narration",
      ok: !near.length,
      finding: near.length ? `${near.length === 1 ? "1 pair" : `${near.length} pairs`} of case scripts read almost the same: ${near.slice(0, 4).map((x) => `${x.a} and ${x.b} (${Math.round(x.score * 100)} percent alike)`).join("; ")}` : `Every case script reads differently (${cases.length} scripts, none over 60 percent alike)`,
    },
  ];
}

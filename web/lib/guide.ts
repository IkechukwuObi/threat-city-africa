/** What Thandi says in the on-screen guide. On a laptop she explains a part when the pointer rests
 * on it; on a phone, when it is pressed and held. Each line is voiced on the device in her voice. */
export const GUIDE: { id: string; label: string; text: string; brief?: string }[] = [
  {
    id: "intro",
    label: "What is this?",
    text: "I'm Thandi, the SOC lead. This is a live security desk run by fifteen AI agents on real public threat intelligence. Pick a topic and I'll explain it.",
  },
  {
    id: "tiles",
    label: "The five tiles",
    text: "The five tiles at the top show the desk at a glance: urgent cases, today's cases, how many checks Mandla ran on the findings, what waits on a human, and how old the data is. Tap any tile for the detail.",
    brief: "These tiles show the whole desk at a glance.",
  },
  {
    id: "queue",
    label: "The triage queue",
    text: "The triage queue lists every open case, most urgent first. The chip on each card shows the stage that case has reached.",
    brief: "This is the triage queue, most urgent case first.",
  },
  {
    id: "stages",
    label: "Case stages",
    text: "Every case moves through six stages: new, triaged, investigating, response, monitoring, and closed. The bar at the top of a case fills as it moves along.",
    brief: "Every case moves through six stages, from new to closed.",
  },
  {
    id: "severity",
    label: "Red, orange, yellow",
    text: "Red is critical, orange is high, yellow is medium, and grey is neutral. Severity comes from the evidence, not from how long a case has been open.",
    brief: "The colours show how serious each case is.",
  },
  {
    id: "buza",
    label: "Who is Mandla?",
    text: "Mandla is the verification agent. He is rule code, not an AI model, and he checks every finding against nine tests before anything is built on it.",
  },
  {
    id: "feed",
    label: "The live feed",
    text: "The live event feed shows the newest findings first. The places named are listed addresses on public blocklists, not victims.",
    brief: "The live feed shows the newest findings first.",
  },
  {
    id: "map",
    label: "The map",
    text: "The map shows where listed addresses sit across South African provinces. Address locations are never finer than a city.",
    brief: "The map shows where the listed addresses sit.",
  },
  {
    id: "fresh",
    label: "Why things repeat",
    text: "The pipeline refreshes about every fifteen minutes. Many findings come from slow sources, such as the government list of exploited vulnerabilities, so the same items can stay on the board for a day.",
    brief: "This shows how fresh the data is.",
  },
  {
    id: "human",
    label: "Waiting on a human",
    text: "The agents prepare each case, but a human analyst approves anything that changes the outcome. Those cases show under the waiting on a human tile.",
    brief: "These cases wait on a human to approve them.",
  },
  {
    id: "news",
    label: "The news banner",
    text: "The news banner carries South African and global cyber stories, newest first, with their age. Open a story to read it at the source.",
    brief: "The news banner carries the latest cyber stories.",
  },
  {
    id: "story",
    label: "Hear a case",
    text: "Open a case and press hear the case story. Each agent on the case speaks in their own voice, and I carry on through the next open cases until you press stop.",
  },
  {
    id: "lead",
    label: "The SOC Lead card",
    text: "The SOC Lead card is my line: the case to work first right now, why, and what to do about it. It only shows when a critical or high case is open.",
    brief: "This is the SOC lead card: the case to work first.",
  },
  {
    id: "business",
    label: "For the business",
    text: "The for the business line says what a case means in money and time: whether to spend, patch, or leave it. It is written for a manager or a finance head, not an engineer.",
    brief: "This line says what the case means for the business.",
  },
  {
    id: "headlines",
    label: "The headlines",
    text: "The headlines row picks the biggest stories right now: exploited flaws and reported breaches, South African stories first. Tap one to open its case.",
    brief: "These are the biggest threat stories right now.",
  },
  {
    id: "incidents",
    label: "Running incidents",
    text: "A running incident is a story that keeps developing. Lerato adds each new news report to it, and it stays pinned until fourteen days pass with no new report.",
    brief: "These are running incidents, stories that are still developing.",
  },
  {
    id: "health",
    label: "The health strip",
    text: "The health strip shows the pipeline behind the desk: how many feeds answered on the last pull, how many agents ran on time, and how many checks passed. Tap it for the detail.",
    brief: "This strip shows the pipeline behind the desk is healthy.",
  },
  {
    id: "case",
    label: "The open case",
    text: "This is the open case: its number, stage, level, when it opened, and when an agent last checked it.",
    brief: "This is the open case you are reading.",
  },
  {
    id: "mitre",
    label: "The MITRE line",
    text: "The MITRE attack line names the attacker technique this case matches, from the public MITRE attack catalogue. Open it to read how the technique works.",
    brief: "This names the attacker technique the case matches.",
  },
  {
    id: "verdict",
    label: "The verdict",
    text: "The verdict box is the team's call on the case, how confident they are, and the evidence behind it. Open how the call was made to see each check.",
    brief: "This is the team's call on the case, and the evidence behind it.",
  },
  {
    id: "log",
    label: "The case log",
    text: "The case log lists every step: who did what, and when. The colour on the left edge shows which agent spoke.",
    brief: "The case log shows who did what, and when.",
  },
  {
    id: "handover",
    label: "Shift handover",
    text: "The shift handover is Zanele's note for the next shift: how many cases are open at each level, what closed, what is past its deadline, and which cases to watch first.",
    brief: "This is the note for the next shift.",
  },
  {
    id: "province",
    label: "South Africa by province",
    text: "South Africa by province counts the South African addresses on public blocklists this refresh. Province is the finest the location data allows.",
    brief: "South African addresses on public blocklists, by province.",
  },
  {
    id: "controls",
    label: "The buttons up top",
    text: "Up here you can switch between day and night, watch the intro again, open the city view, read the plain language explainer, or sign up for alerts.",
    brief: "These buttons switch the look and the views.",
  },
];

/** The guided tour: Thandi scrolls the desk to each part, outlines it, and says one line while it
 * is on screen. The health strip is walked part by part (feeds, agents, checks), so each line has
 * its own outline. A step with no line here uses the part's brief above. */
export const TOUR_LINES: { id: string; text: string }[] = [
  { id: "health-feeds", text: "This is the health strip. First, the feeds: how many public threat feeds answered on the last pull." },
  { id: "health-agents", text: "Next, the agents: how many of them ran on schedule." },
  { id: "health-checks", text: "And the checks: Sarah reads every line on the desk back against its source." },
  { id: "fraud", text: "This is the fraud and corruption lane: bribery and extortion stories from South African news, kept apart from the cyber cases." },
  { id: "convo", text: "Here the agents talk the case through, one after another, in plain words." },
  { id: "closed", text: "Closed cases stay on record here, each with the reason it closed." },
  { id: "end", text: "That's the whole desk. Tap me any time, or press and hold any part, and I'll explain it." },
];

/** The intro Thandi says once a visit, the moment the desk is on screen (Ike approved it, 22 Dec).
 * Between the two fixed lines sits today's top story, written from the live desk by introStory() in
 * voices.ts, so it changes whenever the top story does. Then she takes the visitor through the desk. */
export const WELCOME = {
  text: "Hey, welcome to Threat City Africa, South Africa's live cyber newsroom. Our AI agents catch cyber criminals live, and we show you what it means for you.",
};
export const WELCOME_CLOSE = { text: "Come, let me show you around." };

/** What Thandi says when you tap her in the corner, one recorded explanation per page, so her voice
 * is always the same recorded Kokoro voice and never the phone's own. */
export const PAGES: { id: string; text: string }[] = [
  { id: "desk", text: "This is the SOC desk. The tiles at the top show the whole desk at a glance: how many serious cases are open, what came in today, what the fact checker passed, and what waits on a human. Below them is the triage queue, most urgent first, and the open case, where you can read the evidence and hear the agents talk it through." },
  { id: "city", text: "This is the city view. Each alert is pinned on a real map of the city, where the news or the data places it, and the camera glides across the city as new ones come in. Tap the headline at the bottom for the details, or pick another city at the top." },
  { id: "standup", text: "This is the agents' standup. Every morning at half past seven the agents report the last day's numbers, the patterns they see, the noisy sources, and today's focus. Press Hear the standup to listen to each agent in their own voice." },
  { id: "alerts", text: "This is where you sign up for free alerts when the desk opens a new critical or high case affecting South Africa. Nothing is sent until you confirm, and every alert tells you how to stop." },
  { id: "explained", text: "This page explains how Threat City works: where the data comes from, what each agent does, what is machine learning and what is plain rules, and what a human signs off." },
  { id: "privacy", text: "This is the privacy notice for alerts: what we keep, why, where it is stored, and how to have it deleted." },
  { id: "voices", text: "This page lists the agents' voices. Each agent has its own open source voice, and no two agents share one." },
  { id: "home", text: "This is Threat City, South Africa's live cyber desk, run by AI agents with a human making the big calls." },
];

/** The explainer page, narrated (Ike, 29 Dec: "we want the explained parts also to be narrated").
 * The tour guide reads one short spoken version of each section, in plain words. Each line is what
 * the page itself says, so it never claims more than the page. */
export const EXPLAINED_LINES: { id: string; text: string }[] = [
  { id: "top", text: "Welcome to Threat City, explained. It's a security operations centre run by software agents, built in South Africa on real public threat intelligence. Every fifteen minutes it reads the feeds and the news, opens cases, checks its own work, and a human makes the big calls." },
  { id: "short", text: "The short version. The agents do the legwork, and Martin, the human analyst, gives the final yes on the serious calls. Low risk cases the agents settle themselves, and he can undo any of them. Everything runs on public feeds, each one named and linked." },
  { id: "data", text: "Where the data comes from. Open attack lists, the government list of flaws attackers are using, South African outlets like ITWeb, MyBroadband and News24, and world newsrooms like BleepingComputer and The Record. Every number on the site traces back to one of them." },
  { id: "honest", text: "How honest the data is. A blocklist names addresses that misbehaved, not victims, and locations are approximate. Mandla challenges every finding before it is used, Sarah checks every line against its source, and anything that fails is held back." },
  { id: "works", text: "How it works, without the jargon. Collect, clean, enrich, analyse, act, check, and brief. Each step belongs to a named agent, and each one has to show its working." },
  { id: "ml", text: "What is machine learning, and what is not. Scoring, spike detection and the checks are clear rules and statistics, so every call can be explained. The case notes are drafted by an open language model, and every line is fact checked before it shows. The voices come from an open source speech model." },
  { id: "agents", text: "The agents. Fifteen of them, each with one job, from Sipho collecting the attack feeds to Themba on the technical help desk. A supervisor notices when any agent is late or fails, and opens a health case." },
  { id: "sa", text: "Why build it in South Africa. Global tools rank global news. South African organisations need a desk that reads local sources first, and knows that a Transnet outage matters here." },
  { id: "future", text: "Where the agentic SOC is going. Agents collect, connect and check, and people decide. Next up: a voice that can call the on call engineer in a real emergency, and the same desk reading an organisation's own logs." },
];

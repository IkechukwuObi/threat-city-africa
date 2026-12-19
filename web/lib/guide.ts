/** What Izwi says in the on-screen guide. On a laptop she explains a part when the pointer rests
 * on it; on a phone, when it is pressed and held. Each line is voiced on the device in her voice. */
export const GUIDE: { id: string; label: string; text: string }[] = [
  {
    id: "intro",
    label: "What is this?",
    text: "I'm Izwi, the SOC lead. This is a live security desk run by fifteen AI agents on real public threat intelligence. Pick a topic and I'll explain it.",
  },
  {
    id: "tiles",
    label: "The five tiles",
    text: "The five tiles at the top show the desk at a glance: urgent cases, today's cases, how many checks Buza ran on the findings, what waits on a human, and how old the data is. Tap any tile for the detail.",
  },
  {
    id: "queue",
    label: "The triage queue",
    text: "The triage queue lists every open case, most urgent first. The chip on each card shows the stage that case has reached.",
  },
  {
    id: "stages",
    label: "Case stages",
    text: "Every case moves through six stages: new, triaged, investigating, response, monitoring, and closed. The bar at the top of a case fills as it moves along.",
  },
  {
    id: "severity",
    label: "Red, orange, yellow",
    text: "Red is critical, orange is high, yellow is medium, and grey is neutral. Severity comes from the evidence, not from how long a case has been open.",
  },
  {
    id: "buza",
    label: "Who is Buza?",
    text: "Buza is the verification agent. He is rule code, not an AI model, and he checks every finding against nine tests before anything is built on it.",
  },
  {
    id: "feed",
    label: "The live feed",
    text: "The live event feed shows the newest findings first. The places named are listed addresses on public blocklists, not victims.",
  },
  {
    id: "map",
    label: "The map",
    text: "The map shows where listed addresses sit across South African provinces. Address locations are never finer than a city.",
  },
  {
    id: "fresh",
    label: "Why things repeat",
    text: "The pipeline refreshes about every fifteen minutes. Many findings come from slow sources, such as the government list of exploited vulnerabilities, so the same items can stay on the board for a day.",
  },
  {
    id: "human",
    label: "Waiting on a human",
    text: "The agents prepare each case, but a human analyst approves anything that changes the outcome. Those cases show under the waiting on a human tile.",
  },
  {
    id: "news",
    label: "The news banner",
    text: "The news banner carries South African and global cyber stories, newest first, with their age. Open a story to read it at the source.",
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
  },
  {
    id: "business",
    label: "For the business",
    text: "The for the business line says what a case means in money and time: whether to spend, patch, or leave it. It is written for a manager or a finance head, not an engineer.",
  },
  {
    id: "headlines",
    label: "The headlines",
    text: "The headlines row picks the biggest stories right now: exploited flaws and reported breaches, South African stories first. Tap one to open its case.",
  },
  {
    id: "incidents",
    label: "Running incidents",
    text: "A running incident is a story that keeps developing. Indaba adds each new news report to it, and it stays pinned until fourteen days pass with no new report.",
  },
  {
    id: "health",
    label: "The health strip",
    text: "The health strip shows the pipeline behind the desk: how many feeds answered on the last pull, how many agents ran on time, and how many checks passed. Tap it for the detail.",
  },
  {
    id: "case",
    label: "The open case",
    text: "This is the open case: its number, stage, level, when it opened, and when an agent last checked it.",
  },
  {
    id: "mitre",
    label: "The MITRE line",
    text: "The MITRE attack line names the attacker technique this case matches, from the public MITRE attack catalogue. Open it to read how the technique works.",
  },
  {
    id: "verdict",
    label: "The verdict",
    text: "The verdict box is the team's call on the case, how confident they are, and the evidence behind it. Open how the call was made to see each check.",
  },
  {
    id: "log",
    label: "The case log",
    text: "The case log lists every step: who did what, and when. The colour on the left edge shows which agent spoke.",
  },
  {
    id: "handover",
    label: "Shift handover",
    text: "The shift handover is Gcina's note for the next shift: how many cases are open at each level, what closed, what is past its deadline, and which cases to watch first.",
  },
  {
    id: "province",
    label: "South Africa by province",
    text: "South Africa by province counts the South African addresses on public blocklists this refresh. Province is the finest the location data allows.",
  },
  {
    id: "controls",
    label: "The buttons up top",
    text: "Up here you can switch between day and night, watch the intro again, open the city view, read the plain language explainer, or open the admin page.",
  },
];

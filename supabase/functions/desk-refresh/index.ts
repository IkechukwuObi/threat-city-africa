// Threat City Africa, desk refresh on Supabase (phase one).
//
// Runs every 15 minutes from pg_cron through pg_net. While GitHub Actions is unavailable it keeps
// the desk live from the news side: it reads every news, advisory and breach feed, turns breach
// headlines into findings (one per incident across outlets), opens and moves their cases on
// evidence, applies the human analyst's decisions, and lets Tumelo, the pipeline health analyst,
// record each source's health. The attack feeds (blocklists, DShield, CISA KEV) still need the
// Python pipeline; their last snapshot is kept as it is and Tumelo says so.
//
// Mirrors pipeline/threatcity/feeds/news.py, breaches.py, soc.py (evidence rules) and lindela.py.

const UA = "threat-city-pipeline/0.1 (portfolio research project)";
import { sendTrace } from "./tracing.ts";
import { archiveClosed, cleanCases } from "./archive.ts";
import { capNoise, finishDesk, healthCases, sizaHandoff, stampProvenance } from "./consistency.ts";
import { beatsFor, type Beat } from "./agents.ts";
import { trackIncidents, type Incident } from "./incidents.ts";
import { LABELS, LABELLED_BY } from "./labels.ts";
import { SCOPE_REASON } from "./scope.ts";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const KEY = (() => {
  try {
    const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (k.default) return k.default as string;
  } catch { /* fall through */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();
// New secret keys (sb_secret_) go in the apikey header only; a legacy service role key is a JWT.
const H: Record<string, string> = KEY.startsWith("sb_")
  ? { apikey: KEY, "Content-Type": "application/json" }
  : { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" };
const SITE = "https://threat-city-africa.ikeobi31.workers.dev";

type Feed = [string, string | string[], "official" | "local" | "world", boolean, number];
const FEEDS: Feed[] = [
  ["Information Regulator", "https://inforegulator.org.za/feed/", "official", false, 24 * 45],
  ["SABRIC", "https://www.sabric.co.za/feed/", "official", true, 24 * 45],
  ["SA Government", "https://www.gov.za/news-feed", "official", true, 24 * 7],
  ["MyBroadband", ["https://mybroadband.co.za/news/feed", "https://news.google.com/rss/search?q=site:mybroadband.co.za+(cyber+OR+hack+OR+breach+OR+ransomware+OR+fraud)&hl=en-ZA&gl=ZA&ceid=ZA:en", "https://www.bing.com/news/search?q=site%3amybroadband.co.za+(cyber+OR+hack+OR+hacked+OR+breach+OR+ransomware+OR+fraud+OR+phishing)&format=rss"], "local", true, 72],
  ["TechCentral", "https://techcentral.co.za/feed/", "local", true, 72],
  ["ITWeb", "https://www.itweb.co.za/rss", "local", true, 72],
  ["BusinessTech", ["https://businesstech.co.za/news/feed/", "https://news.google.com/rss/search?q=site:businesstech.co.za+(cyber+OR+hack+OR+breach+OR+ransomware+OR+fraud)&hl=en-ZA&gl=ZA&ceid=ZA:en", "https://www.bing.com/news/search?q=site%3abusinesstech.co.za+(cyber+OR+hack+OR+hacked+OR+breach+OR+ransomware+OR+fraud+OR+phishing)&format=rss"], "local", true, 72],
  ["Daily Maverick", "https://www.dailymaverick.co.za/dmrss/", "local", true, 72],
  ["Moneyweb", "https://www.moneyweb.co.za/feed/", "local", true, 72],
  ["TimesLIVE", "https://www.timeslive.co.za/arc/outboundfeeds/rss/category/news/", "local", true, 72],
  ["News24", [
    "https://feeds.news24.com/articles/news24/TopStories/rss",
    "https://feeds.capi24.com/v1/Search/articles/news24/TopStories/rss",
    "https://news.google.com/rss/search?q=site:news24.com+(cyber+OR+hack+OR+breach+OR+ransomware+OR+fraud)&hl=en-ZA&gl=ZA&ceid=ZA:en",
    // Bing News carries News24's newest cyber stories when its own feeds stall (30 Dec).
    "https://www.bing.com/news/search?q=site%3anews24.com+(cyber+OR+hack+OR+hacked+OR+breach+OR+ransomware+OR+fraud+OR+phishing)&format=rss",
  ], "local", true, 72],
  // Direct South African outlets (Ike, 29 Dec: "Add those 5 feeds"). EWN and SABC News publish no
  // feed this runner can read (EWN answers 404, SABC's certificate fails), so they come through Google News.
  // IOL's and eNCA's own feeds carry only their latest few stories, so their searches go first.
  // Their searches leave out the word fraud: on these outlets it brings back court cases, not cyber attacks.
  ["IOL", ["https://news.google.com/rss/search?q=site:iol.co.za+(cyber+OR+cyberattack+OR+hacked+OR+hackers+OR+ransomware+OR+phishing+OR+%22data+breach%22)&hl=en-ZA&gl=ZA&ceid=ZA:en", "https://www.iol.co.za/rss"], "local", true, 72],
  ["The Citizen", ["https://www.citizen.co.za/feed/", "https://news.google.com/rss/search?q=site:citizen.co.za+(cyber+OR+cyberattack+OR+hacked+OR+hackers+OR+ransomware+OR+phishing+OR+%22data+breach%22)&hl=en-ZA&gl=ZA&ceid=ZA:en"], "local", true, 72],
  ["eNCA", ["https://news.google.com/rss/search?q=site:enca.com+(cyber+OR+cyberattack+OR+hacked+OR+hackers+OR+ransomware+OR+phishing+OR+%22data+breach%22)&hl=en-ZA&gl=ZA&ceid=ZA:en", "https://www.enca.com/rss.xml"], "local", true, 72],
  ["EWN", ["https://news.google.com/rss/search?q=site:ewn.co.za+(cyber+OR+cyberattack+OR+hacked+OR+hackers+OR+ransomware+OR+phishing+OR+%22data+breach%22)&hl=en-ZA&gl=ZA&ceid=ZA:en", "https://www.bing.com/news/search?q=site%3aewn.co.za+(cyber+OR+cyberattack+OR+hack+OR+hacked+OR+breach+OR+ransomware+OR+fraud+OR+phishing)&format=rss"], "local", true, 72],
  ["SABC News", ["https://news.google.com/rss/search?q=site:sabcnews.com+(cyber+OR+cyberattack+OR+hacked+OR+hackers+OR+ransomware+OR+phishing+OR+%22data+breach%22)&hl=en-ZA&gl=ZA&ceid=ZA:en", "https://www.bing.com/news/search?q=site%3asabcnews.com+(cyber+OR+cyberattack+OR+hack+OR+hacked+OR+breach+OR+ransomware+OR+fraud+OR+phishing)&format=rss"], "local", true, 72],
  // More South African outlets (Ike, 30 Dec: "I want all other things like TechCentral to be added there").
  // Each feed was checked from this runner first. IT News Africa and Engineering News were left out:
  // one answers with a bot check and the other has no feed. Daily Investor blocks the runner, so it comes through Google News.
  ["Mail & Guardian", "https://mg.co.za/rss/", "local", true, 72],
  ["Business Day", "https://www.businesslive.co.za/arc/outboundfeeds/rss/?outputType=xml", "local", true, 72],
  ["Fin24", "https://www.news24.com/fin24/rss", "local", true, 72],
  ["Brainstorm", "https://brainstorm.itweb.co.za/rss", "local", true, 72],
  ["htxt.africa", "https://www.htxt.co.za/feed/", "local", true, 72],
  ["Bizcommunity", "https://www.bizcommunity.com/rss/196/11.html", "local", true, 72],
  ["TechFinancials", "https://techfinancials.co.za/feed/", "local", true, 72],
  ["Gadget", "https://gadget.co.za/feed/", "local", true, 72],
  ["Stuff", "https://www.stuff.co.za/feed/", "local", true, 72],
  ["The South African", "https://www.thesouthafrican.com/feed/", "local", true, 72],
  ["Daily Investor", "https://news.google.com/rss/search?q=site:dailyinvestor.com+(cyber+OR+cyberattack+OR+hacked+OR+hackers+OR+ransomware+OR+phishing+OR+%22data+breach%22)&hl=en-ZA&gl=ZA&ceid=ZA:en", "local", true, 72],
  // Foreign outlets stay only where they report attacks on South African organisations, and only
  // stories that name South Africa get through (Ike, 29 Dec: "It all relates back to SA").
  // Dropped 30 Dec as not South African: CISA advisories, BleepingComputer, The Hacker News,
  // SecurityWeek, BBC News technology and Have I Been Pwned.
  ["The Record", "https://therecord.media/feed", "world", false, 72],
  ["DataBreaches.net", "https://databreaches.net/feed/", "world", false, 72],
];
// The general news outlets added on 30 Dec carry everything from heatwaves to gadget reviews, so their
// stories need a cyber word in the headline itself ("a compromise worth making" is a product review).
const STRICT_OUTLETS = new Set(["Mail & Guardian", "Business Day", "Fin24", "Brainstorm", "htxt.africa", "Bizcommunity", "TechFinancials", "Gadget", "Stuff", "The South African", "Daily Investor"]);
const STRICT = /\b(cyber\w*|hack\w*|ransomware|malware|phishing|scam\w*|fraud\w*|breach\w*|data leak\w*|leak(?:ed|s)?|sim[- ]swap\w*|infostealer\w*|spyware|ddos|vulnerabilit(?:y|ies)|zero[- ]day|exploit(?!ation)\w*|popia|information regulator|deepfake\w*|identity theft|stolen data)\b/i;
const DROPPED = ["CISA advisories", "BleepingComputer", "The Hacker News", "SecurityWeek", "BBC News", "Have I Been Pwned"];
export const OFF_DESK_PAGES = /\/(?:lifestyle|fashion(?:-and-beauty)?|entertainment|celebrity|celebs|showbiz|tshisa-live|sport|sports|soccer|rugby|cricket|motoring|travel|food)\//i;
const SECURITY = /\b(cyber\w*|hack\w*|ransomware|malware|breach\w*|data leak\w*|leak\w*|phishing|scam\w*|fraud\w*|vulnerabilit(?:y|ies)|exploit(?!ation)\w*|zero[- ]day|ddos|spyware|infostealer\w*|botnet\w*|popia|information regulator|csirt|cert|patch\w*|compromis\w*|stolen data|identity theft|sim swap\w*|extortion|hijack\w*|remote access|rat attacks?|banking app|one time pin|otp|privacy|paia|enforcement notice)\b/i;
const SA = /\b(south afric\w*|mzansi|johannesburg|joburg|cape town|durban|pretoria|tshwane|gauteng|western cape|kwazulu|sars|sassa|eskom|transnet|telkom|vodacom|mtn|cell c|capitec|absa|fnb|standard bank|nedbank|discovery bank|discovery health|popia|information regulator|sabric|sarb|south african reserve bank|home affairs|ekurhuleni|nelson mandela bay|old mutual|sanlam|momentum (?:group|metropolitan|health|insure)|liberty (?:group|holdings|life)|santam|hollard|outsurance|rand mutual|mip holdings|african bank|tymebank|investec|shoprite|pick n pay|woolworths sa|takealot|mweb|afrihost|prasa|metrorail|gautrain|sita|csir|sabc|saps|npa|nhls|dirco|sahpra|city of (?:joburg|tshwane|ekurhuleni)|mangaung|buffalo city|polokwane|limpopo|mpumalanga|free state|north west province|eastern cape|northern cape|sasol|mr price|curro|dis-chem|clicks|multichoice|dstv|showmax|city power|rand water|joburg water|johannesburg water|netcare|life healthcare|mediclinic|stats sa|statistics south africa|iitpsa|nsfas|gems|government employees medical|dept of|department of (?:health|home affairs|justice|education|labour|employment)|co\.za)\b/i;
const MAX_ITEMS = 14;

type Item = {
  id: string; title: string; summary: string; outlet: string; url: string; published: string;
  sa_confidence: string; sa: boolean; official: boolean; topic: string; via?: string;
  /** A primary disclosure's own text (a SENS announcement's body), used to match news reports to it. Not published. */
  text?: string; primary?: boolean;
};

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', ndash: "-", mdash: "-", hellip: "..." };
function text(x: string | undefined): string {
  let t = (x ?? "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, " ");
  // Decoded up to three times, so a double encoded code such as "&amp;nbsp;" ends as a space.
  for (let i = 0; i < 3 && /&(#\d+|#x[0-9a-f]+|[a-z]+);/i.test(t); i++)
    t = t.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
      .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
  t = t.replace(/\u00a0/g, " ");
  return t.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}
function tag(block: string, name: string): string | undefined {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  return m?.[1];
}
async function sha1(s: string): Promise<string> {
  const b = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
// A story from a South African outlet is about South Africa unless its headline or summary names
// somewhere or someone abroad. The story's own link is never read for this: every local outlet's link
// ends in co.za, which tagged Poland, Nvidia and HMRC stories as South African (Ike, 23 Dec), while
// Sasol, Mr Price and Curro stories only counted when a fixed list happened to name them.
const FOREIGN = /\b(asia|asian|hong kong|hk|united states|u\.s\.|us|usa|america\w*|uk|britain|british|england|english|europe\w*|eu|china|chinese|russia\w*|india\w*|australia\w*|canada|canadian|japan\w*|korea\w*|iran\w*|israel\w*|ukrain\w*|poland|polish|german\w*|france|french|swiss|switzerland|nigeria\w*|kenya\w*|ghana\w*|egypt\w*|zimbabwe\w*|namibia\w*|botswana\w*|worldwide|microsoft|google|apple|meta|amazon|nvidia|ivanti|oracle|cisco|fortinet|openai|tesla|x\.com|whatsapp|facebook|instagram|tiktok|telegram|crypto exchange|coinbase|binance|singapore|malta|maltese|ireland|irish|italy|italian|spain|spanish|portugal|portuguese|netherlands|dutch|belgium|belgian|sweden|swedish|norway|norwegian|denmark|danish|finland|finnish|austria|greece|greek|turkey|turkish|mexico|brazil\w*|argentina|chile|colombia|peru|pakistan\w*|bangladesh|indonesia\w*|malaysia\w*|philippin\w*|thailand|vietnam\w*|taiwan\w*|dubai|uae|saudi\w*|qatar\w*|kuwait|morocco|moroccan|tunisia|algeria|ethiopia\w*|uganda\w*|tanzania\w*|rwanda\w*|zambia\w*|malawi\w*|mozambique|angola\w*|lesotho|eswatini|new zealand|android|iphone|ios|samsung|chrome|windows|linux|kaspersky|global|international)\b/i;
export function saConf(origin: string, blob: string): string {
  const text = blob.replace(/https?:\/\/\S+/g, " ");
  if (origin === "official") return "certain";
  if (SA.test(text)) return origin === "local" ? "certain" : "high";
  if (origin === "local") return FOREIGN.test(text) ? "low" : "high";
  return "low";
}
function topicOf(blob: string): string {
  const T: [string, RegExp][] = [["Ransomware", /ransomware|extortion/i], ["Data breach", /breach|leak|stolen data|exposed/i], ["Scam and fraud", /scam|fraud|phishing|sim swap|identity theft/i], ["Vulnerability", /vulnerabilit|exploit(?!ation)|zero[- ]day|patch|cve-/i], ["Malware", /malware|spyware|infostealer|botnet|trojan/i]];
  return T.find(([, r]) => r.test(blob))?.[0] ?? "Cyber";
}

async function parse(xml: string, outlet: string, origin: string, filtered: boolean, keep: number, now: Date): Promise<Item[]> {
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) ?? xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) ?? [];
  const out: Item[] = [];
  for (const b of blocks) {
    const title = text(tag(b, "title"));
    let link = text(tag(b, "link"));
    if (!link) link = b.match(/<link[^>]*href="([^"]+)"/i)?.[1] ?? "";
    // Bing News wraps each story in a click-through link: the outlet's own address is in its url field.
    if (/^https?:\/\/www\.bing\.com\/news\/apiclick/i.test(link)) { try { link = new URL(link.replace(/&amp;/g, "&")).searchParams.get("url") ?? ""; } catch { link = ""; } }
    if (!/^https:\/\/[^\s"'<>]+$/.test(link)) continue;
    const raw = tag(b, "pubDate") ?? tag(b, "published") ?? tag(b, "updated") ?? tag(b, "dc:date");
    const when = raw ? new Date(text(raw).replace(/ Z$/, " GMT")) : null;
    if (!title || !when || isNaN(+when)) continue;
    const age = (+now - +when) / 3600e3;
    if (age > keep || age < -2) continue;
    let summary = text(tag(b, "description") ?? tag(b, "summary") ?? tag(b, "content"));
    // "A breach of contract" is not a cyber story, and opinion columns are not news (Themba caught a
    // rail opinion piece filed as cyber because its summary said "breach of contract").
    // Fashion, lifestyle, entertainment and sport pages are never cyber news (1 Jan: a Gucci owner's
    // apology over a leaked video reached the City brief). A leaked memo or internal video that was not
    // meant to go public still counts as a data leak (Ike, 1 Jan).
    const blob = `${title} ${summary}`.replace(/\bbreach(?:es)? of (?:contract|duty|trust|promise|the peace)\b/gi, "");
    if (filtered && !SECURITY.test(blob)) continue;
    if (STRICT_OUTLETS.has(outlet) && !STRICT.test(title)) continue;
    if (/\bhack(?:ed|ing)? (?:\w+ )?to death\b|\bmurder\w*|\bkilled\b/i.test(title)) continue;
    if (/\/(?:opinionista|opinion|opinions|op-ed|columnists?)\//i.test(link)) continue;
    if (OFF_DESK_PAGES.test(link)) continue;
    if (summary.length > 280) summary = summary.slice(0, 280).replace(/\s+\S*$/, "") + "...";
    // A foreign outlet's story is kept only when it names South Africa; everything else is dropped here.
    if (origin === "world" && !SA.test(blob.replace(/https?:\/\/\S+/g, " "))) continue;
    const conf = origin === "world" && !SA.test(title) ? "low" : saConf(origin, `${blob} ${link}`);
    out.push({ id: "news-" + (await sha1(link)).slice(0, 10), title, summary, outlet, url: link, published: when.toISOString(), sa_confidence: conf, sa: conf === "certain" || conf === "high", official: origin === "official", topic: topicOf(blob) });
  }
  return out;
}

/** When the feed's newest story of any kind was published, before any filter: a feed that answers
 * but has published nothing for days is stale, and stale is a fault (Ike, 30 Dec: News24 "answered"
 * while its newest story was from 16 Dec). */
function newestIn(xml: string): string | null {
  let best = 0;
  for (const m of xml.matchAll(/<(pubDate|published|updated|dc:date)>([^<]+)<\/\1>/gi)) {
    const t = +new Date(m[2].trim().replace(/ Z$/, " GMT"));
    if (!isNaN(t) && t > best && t < Date.now() + 2 * 3600e3) best = t;
  }
  return best ? new Date(best).toISOString() : null;
}

async function get(url: string): Promise<string> {
  const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/rss+xml, application/xml, text/xml, text/html" }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return await r.text();
}
const why = (e: unknown) => (e instanceof Error ? (e.name === "TimeoutError" ? "timed out" : e.message.startsWith("HTTP") ? e.message : "connection failed") : "failed");

// ---------- primary South African sources (Ike, 30 Dec: "start on these things first, and then build them in") ----------
// A listed company must tell the JSE about a material cyber incident on SENS, often before any outlet
// writes about it. The JSE's own SENS site sits behind a bot check, so the runner reads Sharenet's public
// SENS sitemap (its robots.txt allows it) and opens only announcements it has not seen.
const SENS_CYBER = /\b(cyber[\s-]?(?:security\s)?(?:incident|attack|event|breach)s?|ransomware|data breach|security (?:breach|incident|compromise)|information security incident|unauthori[sz]ed (?:access|third party)|threat actor|malware|data (?:leak|compromise)|systems? (?:outage|disruption|interruption)s? (?:caused by|following|due to) (?:a |an )?(?:cyber|security|malicious))\b/i;
async function sens(now: Date, seen: Record<string, any>): Promise<{ items: Item[]; seen: Record<string, any>; read: number; listed: number }> {
  const xml = await get("https://www.sharenet.co.za/sitemap-sens.xml");
  const ids = [...xml.matchAll(/https:\/\/www\.sharenet\.co\.za\/sens\/(\d{12}[A-Z])/g)].map((m) => m[1]);
  const day = (id: string) => new Date(Date.UTC(+id.slice(0, 4), +id.slice(4, 6) - 1, +id.slice(6, 8)));
  const fresh = [...new Set(ids)].filter((id) => (+now - +day(id)) / 3600e3 <= 72);
  const todo = fresh.filter((id) => !seen[id]).slice(0, 40);
  for (let i = 0; i < todo.length; i += 5) {
    await Promise.all(todo.slice(i, i + 5).map(async (id) => {
      try {
        const html = await get(`https://www.sharenet.co.za/sens/${id}`);
        const head = text(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s*\|\s*SENS\s*\|\s*Sharenet\s*$/i, "");
        const at = html.match(/"datePublished"\s*:\s*"([^"]+)"/)?.[1] ?? null;
        const body = text(html.match(/<pre[^>]*>([\s\S]*?)<\/pre>/i)?.[1] ?? "").replace(/\s+/g, " ");
        const hit = SENS_CYBER.test(`${head} ${body}`);
        seen[id] = { at, head: head.slice(0, 160), hit, ...(hit ? { body: body.slice(0, 3000) } : {}) };
      } catch { /* tried again on the next run */ }
    }));
  }
  for (const id of Object.keys(seen)) if ((+now - +day(id)) / 3600e3 > 96) delete seen[id];
  const items: Item[] = [];
  for (const id of fresh) {
    const s = seen[id];
    if (!s?.hit || !s.at || isNaN(+new Date(s.at))) continue;
    const url = `https://www.sharenet.co.za/sens/${id}`;
    const company = s.head.split(":")[0].replace(/\s*\([A-Z0-9]{2,6}\)\s*$/, "").trim();
    const sentence = (s.body.match(new RegExp(`[^.]*${SENS_CYBER.source}[^.]*\\.`, "i"))?.[0] ?? s.body).trim().slice(0, 280);
    items.push({ id: "news-" + (await sha1(url)).slice(0, 10), title: s.head, summary: sentence, outlet: "JSE SENS", url, published: new Date(s.at).toISOString(), sa_confidence: "certain", sa: true, official: true, topic: topicOf(`${s.head} ${sentence}`), text: `${company} ${s.body}`.toLowerCase(), primary: true });
  }
  return { items, seen, read: todo.length, listed: fresh.length };
}

// The Information Regulator posts its media statements (security compromises, enforcement notices, fines)
// as PDFs on one page; its RSS feed has not carried one since 2025.
async function regulator(now: Date): Promise<Item[]> {
  const html = await get("https://inforegulator.org.za/media-statements/");
  const out: Item[] = [];
  const M = "january february march april may june july august september october november december".split(" ");
  for (const m of html.matchAll(/<a[^>]+href="(https:\/\/inforegulator\.org\.za\/wp-content\/uploads\/[^"]+\.pdf)"[^>]*>([\s\S]*?)<\/a>\.?\s*(\d{1,2}) ([A-Za-z]+) (\d{4})/g)) {
    const title = text(m[2]).replace(/\.$/, "");
    const mo = M.indexOf(m[4].toLowerCase());
    if (!title || mo < 0) continue;
    const when = new Date(Date.UTC(+m[5], mo, +m[3], 10));
    if ((+now - +when) / 3600e3 > 24 * 45 || !/\b(breach\w*|compromis\w*|enforcement|fine[sd]?|penalt\w*|infringement|contravention\w*|security|hack\w*|leak\w*|ransomware)\b/i.test(title)) continue;
    out.push({ id: "news-" + (await sha1(m[1])).slice(0, 10), title, summary: "", outlet: "Information Regulator", url: m[1], published: when.toISOString(), sa_confidence: "certain", sa: true, official: true, topic: topicOf(title), primary: true });
  }
  return out;
}

async function sanren(now: Date): Promise<Item[]> {
  const html = await get("https://csirt.sanren.ac.za/announcements/advisories/");
  const out: Item[] = [];
  const re = /href="((?:https:\/\/csirt\.sanren\.ac\.za)?\/announcements\/advisory-[^"]+)"/g;
  const M = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
  for (const m of html.matchAll(re)) {
    const link = m[1].startsWith("/") ? "https://csirt.sanren.ac.za" + m[1] : m[1];
    if (out.some((x) => x.url === link)) continue;
    const before = html.slice(Math.max(0, m.index! - 1500), m.index!);
    const heads = [...before.matchAll(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/g)];
    const title = heads.length ? text(heads[heads.length - 1][1]) : "";
    const d = html.slice(m.index! + m[0].length, m.index! + m[0].length + 600).match(/\b([A-Z][a-z]{2,8})\.? (\d{1,2}), (\d{4})/);
    if (!title || !d || !M.includes(d[1].slice(0, 3).toLowerCase())) continue;
    const when = new Date(Date.UTC(+d[3], M.indexOf(d[1].slice(0, 3).toLowerCase()), +d[2], 12));
    if ((+now - +when) / 3600e3 > 24 * 45) continue;
    out.push({ id: "news-" + (await sha1(link)).slice(0, 10), title, summary: "", outlet: "SANReN CSIRT", url: link, published: when.toISOString(), sa_confidence: "certain", sa: true, official: true, topic: topicOf(title) });
  }
  return out;
}

// ---------- breaches.py ----------
const BREACH = /\b(hackers? (?:steal|stole|force|hit|breach|target)\w*|steal(?:s|ing)?|stole|data breach|breach(?:ed|es)?|data leak|leak(?:ed|s)?|ransomware|cyber ?-?attack(?:s|ed)?|hacked|compromised|exposed (?:data|records|customer)|stolen data|extortion|cyber incident|security incident|breached accounts|systems? (?:down|offline))\b/i;
const NOT_INCIDENT = /\b(how to|tips|what is|explained|webinar|podcast|breach of contract|opinion|guide to|lessons from|sponsored|partner content|is your|denies|denied|warn(?:s|ed)? (?:of|about|against)|meet the|weakness(?:es)?|red light|breaches (?:top|accelerate|surge|rise)|as breaches|roundup|underscores|limits of|hacked to death|hack(?:ed|ing)? (?:him|her|them) to death|(?:bigger|biggest|greatest|growing|top|main|major) (?:risk|threat)s?|more scared of|scared of hackers|fears? hackers|risk than|every \d+ (?:seconds|minutes|hours)|unread|predictions?|linked to \d+\s?%|not (?:a response to|caused by|due to|linked to|related to) (?:an? )?cyber\w*|(?:one|two|three|four|five|six|seven|eight|nine|\d+) in (?:10|ten|every|five|\d+) (?:sa |south african )?(?:organisations|organizations|companies|businesses|firms|people)|\d+(?:\.\d+)? (?:million|billion) (?:cyber ?-?attacks|attacks|threats|attempts)|surveys?|study (?:finds|shows))\b|\?/i;
const OFFICIAL = new Set(["JSE SENS", "Information Regulator", "SABRIC", "SANReN CSIRT", "SA Government"]);
const STOP = new Set(`id one your major top worst biggest largest cyberattacks a an the and or of in on at to for from with by after as into over amid via new news south africa african sa global world report reports reported says said confirms confirmed hit hits hackers hacker breach breaches data leak leaks ransomware attack attacks cyber cyberattack incident security millions million thousands customers users accounts records exposed stolen alleged probe police government department minister city hospital bank banks company group firm us uk eu china russia north korea iran chinese russian microsoft windows google apple linux android ios chrome monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december top big major largest biggest`.split(/\s+/));
const LEAK = /\b(data breach|breach(?:ed|es)?|data leak|leak(?:ed|s)?|ransomware|stolen data|exposed (?:data|records|customer)|extortion|breached accounts|customer data|personal (?:data|information))\b/i;
const VULN_ONLY = /\b(exploit(?!ation)\w*|vulnerab\w*|flaw|cve-\d+|patch\w*|zero[- ]day|worm|botnet|malware campaign)\b/i;
// Fraud and corruption (Ike, 22 Dec): bribery, extortion and graft stories are worth carrying, in
// their own lane, so the cyber feed stays clean. A story that names a cyber attack stays cyber.
const FRAUD = /\b(brib\w*|corrupt\w*|fraud\w*|kickbacks?|extort\w*|embezzl\w*|money laundering|graft|state capture|tender irregularit\w*)\b/i;
const CYBER = /\b(cyber\w*|hack\w*|ransomware|malware|phishing|data breach|data leak|leak(?:ed|s)?|breached accounts|sim[- ]swap|account takeover|online|digital|personal (?:data|information)|customer data|passwords?)\b/i;
// Violent crime that only mentions fraud is not a fraud and corruption story (a murder appeal led on 23 Dec).
const VIOLENT = /\b(killer|killed|murder\w*|rape\w*|stabb\w*|shot dead|shooting|assault\w*)\b/i;
const laneOf = (title: string, summary = ""): "fraud" | undefined => (FRAUD.test(title) && !VIOLENT.test(title) && !CYBER.test(`${title} ${summary}`) ? "fraud" : undefined);
const isIncident = (n: Item) => {
  if (VIOLENT.test(n.title) || /\bhacked to death\b/i.test(n.title)) return false;
  if (n.outlet === "Have I Been Pwned") return true;
  // A South African fraud or corruption headline comes in for its own lane.
  if (n.sa && laneOf(n.title, n.summary) && !NOT_INCIDENT.test(n.title)) return true;
  // "A breach of contract" in the summary is not a data breach (Themba caught one filed as a breach).
  const blob = `${n.title} ${n.summary}`.replace(/\bbreach(?:es)? of (?:contract|duty|trust|promise|the peace)\b/gi, "");
  if (!BREACH.test(blob) || NOT_INCIDENT.test(n.title)) return false;
  // The headline itself has to name an attack or a leak. A column that only mentions breaches in
  // its summary is commentary, not an incident (an AI tools column led the city view on 20 Dec).
  if (!OFFICIAL.has(n.outlet) && !BREACH.test(n.title.replace(/\bbreach(?:es)? of (?:contract|duty|trust|promise|the peace)\b/gi, "")) && !LEAK.test(n.title)) return false;
  // A story about a flaw or a worm is a vulnerability story unless it names stolen or leaked data.
  return !(VULN_ONLY.test(n.title) && !LEAK.test(n.title));
};
function orgOf(title: string): string | null {
  // Names that a capitalised-word run would cut ("Pick n Pay" became "Pick").
  const known = title.match(/\b(Pick n Pay|Sportsman’s Warehouse|Mr Price|Dis-Chem|Cell C|Old Mutual|Standard Bank|Discovery Bank|African Bank|Woolworths SA)\b/i);
  if (known) return known[1];
  if (title.includes(" - ") && title.trimEnd().endsWith("accounts")) return title.split(" - ")[0].trim() || null;
  const words = title.match(/[A-Za-z][\w&.'-]*/g) ?? [];
  const runs: string[][] = [];
  let run: string[] = [];
  for (const w of words) {
    const c = w.replace(/^[.'-]+|[.'-]+$/g, "");
    if ((c[0] === c[0]?.toUpperCase() && /[A-Z]/.test(c[0])) && !STOP.has(c.toLowerCase()) && c.length > 1 && !/^R\d/.test(c)) run.push(c);
    else { if (run.length) runs.push(run); run = []; }
  }
  if (run.length) runs.push(run);
  // "Major South African wealth manager": words that describe a company are not its name, and an
  // outlet that reports the story is not the company it is about (30 Dec: a case named MyBroadband).
  for (const r of runs) {
    const best = [...r];
    while (best.length && GENERIC.has(best[0].toLowerCase())) best.shift();
    if (best.length && !OUTLET_NAMES.has(best.join(" ").toLowerCase()) && !OUTLET_NAMES.has(best[0].toLowerCase())) return best.slice(0, 4).join(" ");
  }
  return null;
}
const OUTLET_NAMES = new Set([...FEEDS.map((f) => f[0].toLowerCase()), "mybroadband", "news24", "businesstech", "techcentral", "itweb", "iol", "the citizen", "citizen", "moneyweb", "bizcommunity", "sabc", "sabc news", "eyewitness news", "ewn", "timeslive", "daily maverick", "scam alert", "alert"]);
/** The key that matches one company however a headline writes it ("Pepkor" and "Pepkor Holdings"). */
const orgKey = (o: unknown) => String(o ?? "").toLowerCase().replace(/[’']s$/, "").replace(/\b(holdings|group|limited|ltd|plc|inc|pty|sa|south africa)\b\.?/g, "").replace(/\s+/g, " ").trim();
const GENERIC = new Set(["scam", "alert", "breaking", "update", "watch", "fraudsters", "scammers", "hackers", "criminals", "major", "south", "african", "africa", "sa", "large", "leading", "big", "local", "popular", "well-known", "top", "national", "global", "international", "another", "new", "sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "december", "january"]);
/** The company a story is about: from its headline, else from its summary when the headline only
 * describes it (30 Dec: "Major South African wealth manager", named in the summary as Citadel). */
const orgOfItem = (n: { title: string; summary?: string }) => orgOf(n.title) ?? orgOf(n.summary ?? "");
const tokens = (t: string) => new Set((t.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w: string) => !STOP.has(w) && w.length > 2));
// How many people a breach reaches, from the headline: "1,234 breached accounts" (Have I Been Pwned)
// or "27.6 million records" (Ike, 23 Dec: a one-outlet story about millions of people is still a case).
const accounts = (n: Item) => {
  const hibp = n.title.match(/([\d,]+) breached accounts/);
  if (hibp) return +hibp[1].replace(/,/g, "");
  const m = n.title.match(/([\d.,]+)\s*(million|m|billion|bn)\s+(?:records|people|customers|users|accounts|individuals|patients|members|taxpayers|clients|subscribers)\b/i);
  if (!m) return 0;
  const v = parseFloat(m[1].replace(/,/g, ""));
  return Number.isFinite(v) ? Math.round(v * (/^b/i.test(m[2]) ? 1e9 : 1e6)) : 0;
};

// Established outlets and official sources only (Ike, 23 Dec: no blogs or content farms). A story that
// one feed carried can be confirmed by one of these, found by Lerato in a news search.
const RELIABLE = new Set(["Reuters", "Associated Press", "AP News", "BBC", "BBC News", "The Guardian", "Financial Times", "Bloomberg", "The Record", "The Record from Recorded Future News", "BleepingComputer", "SecurityWeek", "The Hacker News", "TechCrunch", "The Register", "WIRED", "Wired", "CNN", "NBC News", "CBS News", "ABC News", "Nikkei Asia", "The Japan Times", "Japan Today", "DataBreaches.net", "Cybersecurity Dive", "Dark Reading", "SC Media", "Infosecurity Magazine", "Help Net Security", "CyberScoop", "News24", "TimesLIVE", "Moneyweb", "MyBroadband", "BusinessTech", "TechCentral", "Daily Maverick", "IOL", "eNCA", "SABC News", "ITWeb", "Mail & Guardian", "Business Day", "Fin24", "Brainstorm", "htxt.africa", "Bizcommunity", "TechFinancials", "Daily Investor", "The Straits Times", "South China Morning Post", "Al Jazeera", "Forbes", "The Wall Street Journal", "The New York Times", "The Washington Post", "Sky News", "The Times", "The Independent"]);

/** Lerato looks a one-outlet breach story up in the news: other established outlets that carry the
 * same story in the last week join it as reports, each with its own link. Searches at most a few
 * stories a run, so the refresh stays quick. */
async function corroborate(items: Item[], now: Date): Promise<Item[]> {
  const single = new Map<string, Item[]>();
  for (const n of items.filter(isIncident)) {
    const org = orgOf(n.title);
    if (!org || n.sa) continue;
    const k = org.toLowerCase();
    single.set(k, [...(single.get(k) ?? []), n]);
  }
  const extra: Item[] = [];
  let looked = 0;
  for (const [k, ms] of single) {
    if (looked >= 4 || new Set(ms.map((m) => m.outlet)).size >= 2 || !LEAK.test(ms[0].title) && !BREACH.test(ms[0].title)) continue;
    looked++;
    try {
      const q = encodeURIComponent(`"${orgOf(ms[0].title)}" (breach OR hack OR cyberattack OR ransomware OR leak)`);
      const xml = await get(`https://news.google.com/rss/search?q=${q}&hl=en&gl=US&ceid=US:en`);
      const lead = tokens(ms[0].title);
      for (const b of (xml.match(/<item[\s>][\s\S]*?<\/item>/gi) ?? []).slice(0, 15)) {
        const source = text(tag(b, "source"));
        const link = text(tag(b, "link"));
        const raw = tag(b, "pubDate");
        const title = text(tag(b, "title")).replace(new RegExp(`\\s+-\\s+${source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`), "");
        if (!RELIABLE.has(source) || ms.some((m) => m.outlet === source) || !/^https:\/\//.test(link) || !raw) continue;
        const when = new Date(text(raw));
        if (isNaN(+when) || +now - +when > 7 * 864e5) continue;
        const shared = [...tokens(title)].filter((t) => lead.has(t)).length;
        if (!title.toLowerCase().includes(k) && shared < 2) continue;
        if (!BREACH.test(title) && !LEAK.test(title)) continue;
        extra.push({ id: "news-" + (await sha1(link)).slice(0, 10), title, summary: "", outlet: source, url: link, published: when.toISOString(), sa_confidence: "none", sa: false, official: false, topic: "Data breach", via: "Lerato's news search" });
        if (extra.filter((x) => orgOf(x.title)?.toLowerCase() === k || x.title.toLowerCase().includes(k)).length >= 2) break;
      }
    } catch { /* a search that fails leaves the story as it was */ }
  }
  return extra;
}


// More South African sources (Ike, 29 Dec: "eagle eye over South Africa"). Lerato searches the news for
// South African cyber stories, keeps only established outlets and South African outlets, and credits
// each story to the outlet that carried it. Each search is one request a run.
const SA_OUTLETS = new Set(["Fin24", "Brainstorm", "htxt.africa", "TechFinancials", "Gadget", "Stuff", "IOL", "The Citizen", "eNCA", "SABC News", "EWN", "Business Day", "Financial Mail", "Daily Investor", "Polity.org.za", "South African Government News Agency", "Parliament of South Africa", "The South African", "Jacaranda FM", "Bizcommunity", "Cape Times", "The Mercury.co.za", "businessreport.co.za", "Mail & Guardian", "Engineering News", "Moneyweb", "News24", "TimesLIVE", "MyBroadband", "BusinessTech", "TechCentral", "ITWeb", "Daily Maverick"]);
const SA_SEARCHES = [
  '"South Africa" (cyberattack OR ransomware OR hacked OR hackers) when:14d',
  '"South Africa" ("data breach" OR "security compromise" OR "data leak") when:14d',
  '("Information Regulator" OR SABRIC) (breach OR fraud OR cyber OR enforcement) when:30d',
  '(Hawks OR SAPS OR NPA) (cybercrime OR "online fraud" OR "sim swap" OR phishing) when:30d',
  '(SENS OR JSE OR "listed company") ("cyber incident" OR cyberattack OR "cyber attack") when:30d',
];
async function saSearch(now: Date): Promise<Item[]> {
  const out: Item[] = [];
  for (const q of SA_SEARCHES) {
    const xml = await get(`https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-ZA&gl=ZA&ceid=ZA:en`);
    for (const b of xml.match(/<item[\s>][\s\S]*?<\/item>/gi) ?? []) {
      const source = text(tag(b, "source"));
      const link = text(tag(b, "link"));
      const raw = tag(b, "pubDate");
      if (!(SA_OUTLETS.has(source) || RELIABLE.has(source)) || !/^https:\/\//.test(link) || !raw) continue;
      const title = text(tag(b, "title")).replace(new RegExp(`\\s+-\\s+${source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`), "");
      const when = new Date(text(raw));
      if (isNaN(+when) || +now - +when > 14 * 864e5) continue;
      // A South African outlet's story counts as local; any other outlet's only when it names South Africa.
      const conf = saConf(SA_OUTLETS.has(source) ? "local" : "world", title);
      if (!SECURITY.test(title) || !(conf === "certain" || conf === "high")) continue;
      // Not a cyber story: a violent crime that says "hacked", a denial, or commentary.
      if (VIOLENT.test(title) || NOT_INCIDENT.test(title) || /\bhack(?:ed|ing)? (?:\w+ )?to death\b/i.test(title)) continue;
      out.push({ id: "news-" + (await sha1(link)).slice(0, 10), title, summary: "", outlet: source, url: link, published: when.toISOString(), sa_confidence: conf, sa: true, official: false, topic: topicOf(title), via: "Lerato's South African news search" });
    }
  }
  return out;
}

const and = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
/** How a case is sourced (Ike, 30 Dec): the organisation's own disclosure first, the news as the second source. */
export function corroborationOf(members: { outlet: string; url: string; published: string }[], org: string | null) {
  const byTime = [...members].sort((a, b) => a.published.localeCompare(b.published));
  const prim = byTime.find((m) => OFFICIAL.has(m.outlet));
  const news = [...new Set(byTime.filter((m) => !OFFICIAL.has(m.outlet)).map((m) => m.outlet))];
  if (prim) {
    const who = prim.outlet === "JSE SENS" ? `Disclosed by ${org ?? "the company"} on JSE SENS` : prim.outlet === "Information Regulator" ? "Announced by the Information Regulator" : `Announced by ${prim.outlet}`;
    return { primary: { source: prim.outlet, url: prim.url, at: prim.published }, confirmed_by: news, line: news.length ? `${who}, confirmed by ${and(news.slice(0, 3))}${news.length > 3 ? ` and ${news.length - 3} more` : ""}.` : `${who}. No news outlet has confirmed it yet.` };
  }
  const [first, ...rest] = news;
  return { primary: null, confirmed_by: rest, line: rest.length ? `Reported by ${first}, confirmed by ${and(rest.slice(0, 3))}${rest.length > 3 ? ` and ${rest.length - 3} more` : ""}.` : `Reported by ${first} only. Waiting for a second source.` };
}

export async function breachFindings(items: Item[]) {
  const groups: { key: string | null; toks: Set<string>; members: Item[]; text: string }[] = [];
  for (const n of [...items].filter(isIncident).sort((a, b) => a.published.localeCompare(b.published))) {
    // A SENS announcement names its listed company ("Purple Group") while the news names the brand
    // ("EasyEquities"): a report joins a disclosure whose own text names the same organisation.
    const org = n.primary && n.outlet === "JSE SENS" ? n.title.split(":")[0].replace(/\s*\([A-Z0-9]{2,6}\)\s*$/, "").replace(/\s+(?:Limited|Ltd|Holdings|Group Limited)$/i, "").trim() || orgOf(n.title) : orgOfItem(n);
    const key = org ? org.toLowerCase() : null, toks = tokens(n.title);
    const g = groups.find((g) => {
      const same = key && g.key && (key === g.key || key.includes(g.key) || g.key.includes(key));
      const named = (key && key.length > 3 && g.text.includes(key)) || (g.key && g.key.length > 3 && (n.text ?? "").includes(g.key));
      const inter = [...toks].filter((t) => g.toks.has(t)).length, uni = new Set([...toks, ...g.toks]).size;
      return same || named || inter / Math.max(1, uni) >= 0.5;
    });
    if (g) { g.members.push(n); toks.forEach((t) => g.toks.add(t)); if (n.text) g.text += " " + n.text; } else groups.push({ key, toks, members: [n], text: n.text ?? "" });
  }
  const out = [];
  for (const { members } of groups) {
    const outlets = [...new Set(members.map((m) => m.outlet))].sort();
    // A group is South African when a report in it is, unless no report names South Africa outright and
    // one names somewhere abroad (an American arrest story was tagged South African on 23 Dec through a
    // local outlet's copy).
    const za = members.some((m) => m.sa) && (members.some((m) => SA.test(`${m.title} ${m.summary}`)) || !members.some((m) => FOREIGN.test(`${m.title} ${m.summary}`))), official = members.some((m) => OFFICIAL.has(m.outlet));
    const acc = Math.max(0, ...members.map(accounts));
    // South Africa first (Ike, 29 Dec): a foreign breach with no South African link is not a case here.
    if (!za) continue;
    // A one-outlet story that names nobody is not a case: we cannot say who it is about (it is usually
    // another outlet's copy of a story that does name them).
    if (outlets.length === 1 && !official && !orgOfItem(members.find((m) => OFFICIAL.has(m.outlet)) ?? members[0])) continue;
    const lead = members.find((m) => OFFICIAL.has(m.outlet)) ?? members[0];
    const org = orgOfItem(lead);
    // A regulator's general statement (a spike in breaches, enforcement notices) is news, not an
    // incident: it becomes a case only when it names the organisation that was breached (30 Dec: the
    // Regulator's 9 Dec statement opened as a high case on its own).
    if (members.every((m) => m.outlet === "Information Regulator") && (!org || /information regulator/i.test(org) || !/\b(security compromise|breach(?:ed)? at|compromise at|breach of|hacked)\b/i.test(lead.title))) continue;
    const ransom = members.some((m) => /ransomware/i.test(`${m.title} ${m.summary}`));
    const n = outlets.length;
    // One outlet keeps a story at medium until a second outlet or an official notice confirms it, even when
    // it names ransomware (Old Mutual sat at high on one source from 20 Dec; Ike approved the fix 22 Dec).
    const severity = za ? (n >= 2 || official ? "high" : "medium") : n >= 3 ? "high" : "medium";
    const score = za ? Math.min(95, 70 + 8 * (n - 1) + (official ? 6 : 0) + (ransom ? 4 : 0)) : Math.min(80, 55 + 6 * (n - 1) + (acc >= 1e7 ? 5 : 0));
    const lane = za ? laneOf(lead.title, lead.summary) : undefined;
    const id = "breach-" + (await sha1((org ?? lead.title).toLowerCase().replace(/\W+/g, " ").trim())).slice(0, 10);
    const first = members.map((m) => m.published).sort()[0];
    const single = n === 1 && !official;
    const others = outlets.filter((o) => o !== lead.outlet);
    const corroboration = corroborationOf(members, org);
    out.push({
      id, kind: "breach", lane, category: lane ? "Fraud and corruption" : "Data breach", technique: null, title: lead.title, organisation: org,
      severity: lane ? "medium" : severity, score, metric: n,
      outlets, reports: members.slice(0, 8).map((m) => ({ outlet: m.outlet, title: m.title, url: m.url, published: m.published })),
      accounts: acc || null, country: za ? "South Africa" : null, iso2: za ? "ZA" : null, region: null, global: true, lat: null, lng: null,
      precision: "none", observed_at: first, first_seen: first, new: false,
      detail: `${lead.outlet} reports: ${lead.summary || lead.title}` + (others.length ? ` Also reported by ${others.join(", ")}.` : ""),
      summary: lead.summary, source_name: lead.outlet, source_url: lead.url, single_source: single,
      evidence: official ? (members.some((m) => m.outlet === "JSE SENS") ? "Company disclosure on JSE SENS" : "Official notice") : "News report",
      corroboration,
      // Mandla's three checks on a breach: the source link is https, two outlets or an official notice
      // confirm it, and an organisation is named only when the headline names one.
      checks: ((list: boolean[]) => ({ by: "Mandla", verdict: list.every(Boolean) ? "pass" : "capped", passed: list.filter(Boolean).length, total: list.length, sources: outlets }))([
        String(lead.url).startsWith("https://"), !single, !org || lead.title.toLowerCase().includes(String(org).toLowerCase()),
      ]),
      analysis: { confidence: n >= 2 || official ? "high" : "medium", signals: [{ agent: "Lerato", finding: `Reported by ${n} outlet${n === 1 ? "" : "s"}: ${outlets.join(", ")}.` }], action: lane ? "Not a cyber incident. If the organisation named is your supplier, ask how it is handling the allegation." : "If you are a customer of the organisation named, change your password there and watch for phishing that uses the leak." },
    });
  }
  // The Fraud and corruption lane carries the six newest stories at most, so it never crowds the desk.
  const fraud = out.filter((e) => e.lane).sort((a, b) => String(b.first_seen).localeCompare(String(a.first_seen))).slice(0, 6);
  return out.filter((e) => !e.lane || fraud.includes(e)).sort((a, b) => b.score - a.score);
}

// ---------- soc.py, the evidence rules for breach cases ----------
type Case = Record<string, any>;
const TITLE: Record<string, string> = { Zanele: "Case Manager, Zanele", Kagiso: "Tier 1 Triage, Kagiso", Bongani: "Tier 2 Hunter, Bongani", Johan: "Response, Johan", Thandi: "SOC Manager, Thandi", Lerato: "Threat Intel, Lerato", Mandla: "Verification, Mandla", Martin: "Human analyst, Martin" };
const PLAYBOOK = { name: "Advisory: reported breach", steps: [
  "Reset passwords that staff reused on the breached service, turn on multi factor sign-in there, and warn staff that phishing may use the leaked data.",
  "Under POPIA section 22, a confirmed compromise of personal data must be reported to the Information Regulator and to the people affected.",
] };
// Advice for organisations, built from the breach finding itself: who is named, where it was reported.
// Fraud and corruption stories get their own advice (2 Jan: a KZN bribery case carried the breach
// advice to reset passwords, which means nothing for a bribe).
const FRAUD_PLAYBOOK = { name: "Advisory: fraud and corruption report", steps: [
  "Report any approach for a bribe, a kickback or a fake invoice to SAPS or the Hawks, and keep the records; there is no system to patch or password to reset.",
  "If the organisation named is your supplier or partner, check your recent dealings with it against the report, and take any irregular payment to the Hawks.",
] };
function breachAdvisory(e: any, lane?: string) {
  const org = e?.organisation ?? null;
  if ((e?.lane ?? lane) === "fraud") return { name: `${FRAUD_PLAYBOOK.name}${org ? ` about ${org}` : ""}`, steps: FRAUD_PLAYBOOK.steps };
  const steps: string[] = [];
  if (org && e?.source_url?.startsWith("https://")) steps.push(`If ${org} holds your data or is your supplier, ask ${org} what of yours was exposed. ${e.source_name ?? "The report"} has the details.`);
  if ((e?.outlets ?? []).includes("Have I Been Pwned")) steps.push("Check your organisation's email domain against the breach at https://haveibeenpwned.com/DomainSearch.");
  return { name: `Advisory: reported breach${org ? ` at ${org}` : ""}`, steps: [...steps, ...PLAYBOOK.steps] };
}
const OWNER: Record<string, string> = { New: "Zanele", Triaged: "Kagiso", Investigating: "Bongani", "Response recommended": "Johan", Monitoring: "Zanele", Closed: "Zanele" };
const NEXT: Record<string, [string | null, string]> = {
  Triaged: ["Bongani", "Investigate only when new evidence arrives: a second outlet, an official notice or a higher severity."],
  Investigating: ["Johan", "Recommend a response when it is high, more than one source agrees, and an official notice or several outlets confirm it."],
  "Response recommended": ["Thandi", "The SOC Manager pre-approves; a human gives the final yes before it moves on."],
  Monitoring: ["Zanele", "Close once no outlet carries it for two refreshes; a human can also close it with a reason."],
  Closed: [null, "No further action."],
};
const STAGES = ["New", "Triaged", "Investigating", "Response recommended", "Monitoring", "Closed"];
const QUEUE: Record<string, string> = { New: "New", Triaged: "Triaged", Investigating: "Investigating", Monitoring: "Investigating", "Response recommended": "Escalated", Closed: "Closed" };
const TIER: Record<string, string> = { New: "L1", Triaged: "L1", Investigating: "L2", Monitoring: "L2", "Response recommended": "L3" };

function step(c: Case, state: string, agent: string, note: string, at: string, kind = "story") {
  c.state = state;
  c.history.push({ at, state, agent, note });
  c.thread = c.thread ?? [];
  c.thread.push({ at, agent, title: TITLE[agent] ?? agent, kind, text: note });
}
function caseId(seq: Record<string, number>, now: Date) {
  const day = now.toISOString().slice(0, 10).replace(/-/g, "");
  seq[day] = (seq[day] ?? 0) + 1;
  return `TC-${day}-${String(seq[day]).padStart(3, "0")}`;
}
function finishCase(c: Case, e: any) {
  const [na, ns] = NEXT[c.state] ?? [null, ""];
  c.owner = OWNER[c.state] ?? "Zanele"; c.next_agent = na; c.next_step = ns;
  c.stage = Math.max(0, STAGES.indexOf(c.state)); c.queue_state = QUEUE[c.state] ?? c.state;
  c.tier = c.state === "Closed" ? null : TIER[c.state] ?? null; c.playbook = breachAdvisory(e, c.lane);
  c.history = c.history.slice(-8); c.thread = (c.thread ?? []).slice(-12);
  const agents = c.history.map((h: any) => h.agent);
  c.handoffs = agents.filter((a: string, i: number) => i && a !== agents[i - 1]).length;
  if (e?.corroboration) c.corroboration = e.corroboration;
  if (e) c.verdict = { call: (e.lane ?? c.lane) === "fraud" ? (e.single_source ? "Fraud and corruption report, one source so far" : "Fraud and corruption report, confirmed by more than one source") : e.corroboration?.primary ? (e.corroboration.confirmed_by.length ? "Disclosed by the organisation, confirmed by the news" : "Disclosed by the organisation, no news confirmation yet") : e.single_source ? "Reported breach, one source so far" : "Reported breach, confirmed by more than one source", confidence: e.single_source ? 0.6 : 0.8, factors: [`Reported by ${e.metric} outlet${e.metric === 1 ? "" : "s"}: ${e.outlets.join(", ")}`], evidence: e.reports.map((r: any) => ({ label: r.outlet, url: r.url })), findings: [], steps: c.history, action: e.analysis.action };
}

/** A headline reduced to its words, so the same story from two outlets matches. */
function storyHead(t: string): string {
  return String(t ?? "").toLowerCase().replace(/&[a-z#0-9]+;/g, " ").replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 3).slice(0, 8).sort().join(" ");
}

function breachCases(prev: Case[], seqIn: Record<string, number>, found: any[], decisions: Record<string, any>, now: Date) {
  const at = now.toISOString();
  const seq = { ...seqIn };
  const cases = prev.filter((c) => (c.event_id ?? "").startsWith("breach-"));
  const others = prev.filter((c) => !(c.event_id ?? "").startsWith("breach-"));
  // One case per story. The map used to keep whichever case came last for a story, so when that one
  // was closed a fresh case opened every refresh beside the open one (29 copies of 3 stories on
  // 19 Dec). Now the earliest open case wins, and any other open copy is closed as a duplicate.
  // Ike's rule (20 Dec): one case per story. Every later report or source about the same story goes
  // on that case's timeline; only a different story opens a new case. A story is matched by its
  // event id, by the organisation it names, or by a headline that reads the same.
  const tally = { opened: 0, advanced: 0, closed: 0, reopened: 0, merged: 0 };
  const byEvent = new Map<string, Case>();
  const byOrg = new Map<string, Case>();
  const byHead = new Map<string, Case>();
  const keep1 = (c: Case) => {
    byEvent.set(c.event_id, c);
    if (c.organisation && !OUTLET_NAMES.has(String(c.organisation).toLowerCase()) && orgKey(c.organisation).length > 2) byOrg.set(orgKey(c.organisation), c);
    byHead.set(storyHead(c.title), c);
  };
  const byOpened = [...cases].sort((a, b) => String(a.opened_at).localeCompare(String(b.opened_at)));
  for (const c of byOpened) {
    const had = byEvent.get(c.event_id) ?? (orgKey(c.organisation).length > 2 ? byOrg.get(orgKey(c.organisation)) : undefined) ?? byHead.get(storyHead(c.title));
    if (!had) { keep1(c); continue; }
    // A copy of a story that already has a case: its history joins the first case, and the copy
    // is merged away (closed and kept in the archive under the first case's story).
    if (c.state !== "Closed") {
      c.close_reason = `Merged into ${had.id}, the same story`;
      step(c, "Closed", "Zanele", `Merged into ${had.id}: the same story, so its updates carry on in that case.`, at);
      c.updated_at = at; tally.merged++;
    }
    c.story_of = had.id;
    c.story = had.story ?? had.event_id;
    had.returns = (had.returns ?? 0) + (c.returns ?? 0) + 1;
  }
  // A case whose headline is not an incident (commentary, statistics, or a violent crime that says
  // "hacked") closes with the reason. Fraud and corruption cases follow their own lane.
  for (const c of cases) {
    if (c.state === "Closed" || c.lane === "fraud" || isIncident({ title: c.title, summary: "", outlet: "" } as Item)) continue;
    c.close_reason = "Not an incident: commentary or a story that is not a cyber attack";
    step(c, "Closed", "Mandla", "Closed: the headline is commentary or not a cyber attack, so it is not a case.", at);
    c.updated_at = at; tally.closed++;
  }
  for (const c of cases) {
    if (c.state === "Closed" || c.place === "South Africa") continue;
    c.close_reason = SCOPE_REASON;
    step(c, "Closed", "Zanele", "Closed: no South African link. Threat City covers South Africa, so this one leaves the public desk.", at);
    c.updated_at = at; tally.closed++;
  }
  // A fraud story and a cyber story about the same organisation are two stories (2 Jan: an Absa outage
  // case flipped in and out of the fraud lane 12 times because an Absa fraud story matched it by name).
  const sameLane = (c: Case | undefined, e: any) => (c && !!c.lane === !!e.lane ? c : undefined);
  const findCase = (e: any) => byEvent.get(e.id) ?? (orgKey(e.organisation).length > 2 ? sameLane(byOrg.get(orgKey(e.organisation)), e) : undefined) ?? byHead.get(storyHead(e.title));
  const live = new Map(found.map((e) => [e.id, e]));
  for (const e of found) {
    let c = findCase(e);
    // The story came back into the news after its case closed: it carries on in the same case.
    // A case Martin closed stays closed unless the story grew (more outlets than before).
    if (c && c.state === "Closed" && !c.story_of && (c.close_reason?.startsWith("Closed by the human analyst") ? e.metric > (c.metric ?? 1) : true)) {
      c.returns = (c.returns ?? 0) + 1; c.missed = 0; c.close_reason = undefined;
      step(c, "Triaged", "Lerato", `Back in the news: ${e.source_name} reports it again. Same story, so it carries on in this case, not a new one.`, at);
      tally.reopened++;
    }
    // Martin closed it and the story has not grown: it stays closed, and no new case opens for it.
    if (c && c.state === "Closed" && !c.story_of) continue;
    if (c && c.state === "Closed" && c.story_of) c = undefined;
    if (!c || c.state === "Closed") {
      c = { id: caseId(seq, now), event_id: e.id, title: e.title, severity: e.severity, place: e.country ?? "Global", opened_at: at, missed: 0, rules: "evidence-1", history: [], thread: [] };
      c.lane = e.lane;
      step(c, "New", "Lerato", e.lane ? `${e.source_name} reports a fraud and corruption story: ${e.title}. It goes in the Fraud and corruption lane, not the cyber queue.` : `${e.source_name} reports a breach: ${e.title}.`, at);
      c.thread[c.thread.length - 1].cite = { label: `Report: ${e.source_name}`, url: e.source_url, at };
      step(c, "Triaged", "Kagiso", `Scored ${Math.round(e.score)}, ${e.severity}. ${e.single_source ? "One outlet so far, so it stays capped until a second source confirms it." : `Already confirmed by ${e.metric} outlets.`}`, at);
      c.organisation = e.organisation ?? null;
      c.story = e.id;
      keep1(c); cases.push(c); tally.opened++;
    } else {
      c.missed = 0;
      if (e.lane && c.lane !== "fraud") {
        c.lane = "fraud";
        // Said once per case, never again on a later refresh.
        if (!(c.thread ?? []).some((t: any) => /^Moved to the Fraud and corruption lane/.test(t.text ?? "")))
        step(c, c.state, "Zanele", "Moved to the Fraud and corruption lane: this is a bribery, extortion or corruption story, not a cyber attack, so it stays out of the cyber counts and is tracked there instead of closed.", at);
      } else if (!e.lane && c.lane) delete c.lane;
      // Matched by organisation or headline under a new finding id: follow the new id, so the case
      // keeps counting as live, and keep the story it started as.
      if (c.event_id !== e.id) { c.story = c.story ?? c.event_id; c.event_id = e.id; byEvent.set(e.id, c); }
      const rank = ["low", "medium", "high", "critical"];
      const ev: string[] = [];
      if (e.metric > (c.metric ?? 1)) ev.push(`${e.metric} outlets now report it, up from ${c.metric ?? 1}`);
      if (rank.indexOf(e.severity) > rank.indexOf(c.severity)) ev.push(`severity rose from ${c.severity} to ${e.severity}`);
      const legs = e.metric >= 2 || e.evidence === "Official notice";
      const d = decisions[c.id] && decisions[c.id].at > (c.decided_at ?? "") ? decisions[c.id] : null;
      if (d) c.decided_at = d.at;
      if (c.lane === "fraud") {
        // Its own lane: no cyber response, so it never moves to investigating or a recommended response.
      } else if (c.state === "Triaged" && (ev.length || (legs && e.iso2 === "ZA"))) {
        step(c, "Investigating", "Bongani", `Moved to investigating: ${ev.length ? ev.join("; ") : "more than one source confirms it and it concerns South Africa"}.`, at); tally.advanced++;
      } else if (c.state === "Investigating" && e.severity === "high" && legs) {
        step(c, "Response recommended", "Johan", `I recommended a response because it is high and ${e.evidence === "Official notice" ? "an official notice confirms it" : `${e.metric} outlets report it`}.`, at, "action");
        c.approval = { needs: "human", status: "waiting", why: ["it is containment on a Sev 2 case"], since: at };
        step(c, "Response recommended", "Thandi", "Pre-approved. A human analyst gives the final yes, because it is containment on a Sev 2 case.", at, "approval");
        tally.advanced++;
      } else if (d) {
        const note = (d.note ?? "").trim();
        if (d.decision === "approve" && c.state === "Response recommended") { c.approval = { ...c.approval, status: "approved", by: "Martin", at: d.at, note }; step(c, "Monitoring", "Martin", `Approved by the human analyst${note ? `: ${note}` : "."} Watching for change.`, at, "approval"); tally.advanced++; }
        else if (d.decision === "send_back" && c.state === "Response recommended") { c.approval = { ...c.approval, status: "sent back", by: "Martin", at: d.at, note }; step(c, "Investigating", "Martin", `Sent back by the human analyst${note ? `: ${note}` : "."} More evidence needed.`, at, "approval"); }
        else if (d.decision === "close") { c.close_reason = `Closed by the human analyst: ${note || "no reason given"}`; step(c, "Closed", "Martin", c.close_reason + ".", at); tally.closed++; }
      }
      if (c.severity !== e.severity) { c.history.push({ at, state: c.state, agent: "Kagiso", note: `Severity changed from ${c.severity} to ${e.severity}.` }); c.severity = e.severity; }
      // A response is recommended only for a high case. When fewer outlets carry it and it drops below
      // high before the human decides, the recommendation is withdrawn (Quest Diagnostics, 21 Dec).
      if (c.state === "Response recommended" && c.severity !== "high" && c.severity !== "critical" && c.approval?.status === "waiting") {
        c.approval = { ...c.approval, status: "withdrawn" };
        step(c, "Investigating", "Johan", `Recommendation withdrawn: it dropped to ${c.severity} because fewer outlets carry it now. It goes back to investigating and returns here if it is high again.`, at);
        tally.advanced++;
      }
    }
    c.title = e.title; c.updated_at = at; c.metric = e.metric; c.score = Math.round(e.score); c.place = e.country ?? "Global";
    if (e.organisation && (!c.organisation || OUTLET_NAMES.has(String(c.organisation).toLowerCase()))) c.organisation = e.organisation;
  }
  for (const c of cases) {
    if (live.has(c.event_id) || c.state === "Closed") continue;
    c.missed = (c.missed ?? 0) + 1;
    // A full day off the feeds before it closes (it was two hours, and stories bounced open and closed:
    // 302 closings for 40 stories by 22 Dec). A story that comes back still reopens in this same case.
    if (c.missed >= 96) { c.close_reason = "No outlet has carried it for a day"; step(c, "Closed", "Zanele", "Closed: no outlet has carried it for a day. If the story comes back, it reopens in this same case.", at); c.updated_at = at; tally.closed++; }
  }
  // Closed cases stay on the desk for 24 hours, and are remembered for a week so a story that comes
  // back reopens its own case. Merged copies are dropped once the archive holds them.
  const keep = cases.filter((c) => c.state !== "Closed" || (!c.story_of && +now - +new Date(c.updated_at) <= 7 * 24 * 3600e3) || (c.story_of && +now - +new Date(c.updated_at) <= 3600e3));
  keep.forEach((c) => finishCase(c, live.get(c.event_id)));
  return { cases: [...keep, ...others], seq, tally };
}

// ---------- lindela.py ----------
function lindela(prev: any, status: any[], news: any, now: Date, attackAt: string | null) {
  const at = now.toISOString();
  const state = prev?.state?.sources ?? {};
  for (const f of status) {
    const s = state[f.outlet] ?? { history: "", consecutive_failures: 0, last_ok: null, last_change: null, fp: null, first_seen: at, expect_hours: 72 };
    s.history = (s.history + (f.ok ? "1" : "0")).slice(-96);
    s.count = f.items ?? null; s.last_attempt = at;
    if (f.ok) {
      const fp = news.items.filter((i: Item) => i.outlet === f.outlet).map((i: Item) => i.id).sort().join(",");
      if (s.fp !== fp || !s.last_change) s.last_change = at;
      s.fp = fp; s.consecutive_failures = 0; s.last_ok = at; s.last_error = null;
    } else { s.consecutive_failures += 1; s.last_fail = at; s.last_error = f.error; }
    if (f.ok && f.newest) s.newest = f.newest;
    // Answering is not enough: a news outlet whose newest story of any kind is two days old is stale,
    // and stale is a fault Themba works on (Ike, 30 Dec: News24 looked fine while stuck on 16 Dec).
    const staleH = s.newest ? (+new Date(at) - +new Date(s.newest)) / 3600e3 : null;
    const old = !!(f.ok && f.newest !== undefined && staleH !== null && staleH > 48 && f.outlet && !/Regulator|SABRIC|Government|SANReN|JSE|search/.test(f.outlet));
    s.stale = old && !f.paused;
    s.paused = old && !!f.paused;
    s.status = s.consecutive_failures >= 3 ? "failing" : s.consecutive_failures > 0 ? "degraded" : s.stale ? "stale" : s.paused ? "not publishing" : (s.last_change && (+new Date(s.last_attempt) - +new Date(s.last_change)) / 3600e3 > (s.expect_hours ?? 72) ? "quiet" : "healthy");
    state[f.outlet] = s;
  }
  const seq: Record<string, number> = { ...(prev?.seq ?? {}) };
  for (const c of prev?.cases ?? []) { const m = /^HC-(\d{8})-(\d{3})$/.exec(c.id ?? ""); if (m) seq[m[1]] = Math.max(seq[m[1]] ?? 0, +m[2]); }
  const open = new Map<string, any>((prev?.cases ?? []).filter((c: any) => c.state === "Open").map((c: any) => [c.key ?? (c.source ? `source:${c.source}` : `case:${c.id}`), c]));
  const closed = (prev?.cases ?? []).filter((c: any) => c.state === "Closed");
  const newId = () => { const d = at.slice(0, 10).replace(/-/g, ""); seq[d] = (seq[d] ?? 0) + 1; return `HC-${d}-${String(seq[d]).padStart(3, "0")}`; };
  const openCase = (key: string, title: string, severity: string, note: string) => open.set(key, { id: newId(), key, title, severity, state: "Open", opened_at: at, updated_at: at, owner: "Tumelo", history: [{ at, agent: "Tumelo", state: "Open", note }] });
  const closeCase = (key: string, reason: string) => { const c = open.get(key); if (!c) return; c.state = "Closed"; c.close_reason = reason; c.updated_at = at; c.history.push({ at, agent: "Tumelo", state: "Closed", note: `Closed: ${reason}.` }); closed.push(c); open.delete(key); };
  for (const [name, s] of Object.entries<any>(state)) {
    const key = `source:${name}`;
    if (s.status === "failing" && !open.has(key)) openCase(key, `${name} feed failing`, "medium", `Opened: no answer on ${s.consecutive_failures} refreshes in a row (${s.last_error ?? "no answer"}). The desk carries on without it.`);
    else if (s.status === "stale" && !open.has(key)) openCase(key, `${name} feed stale`, "medium", `Opened: it answers, but its newest story was published ${String(s.newest).slice(0, 16).replace("T", " ")} UTC, over 2 days ago, so nothing new gets through.`);
    else if (s.status === "healthy" && open.has(key) && status.some((f) => f.outlet === name)) closeCase(key, `${name} answered again at ${at.slice(11, 16)} UTC with fresh data`);
    else if (s.status === "not publishing" && open.has(key)) closeCase(key, `${name}'s own feed answers; the outlet has published nothing since ${String(s.newest).slice(0, 10)}, so it is a break on their side, not a fault here`);
  }
  const ageH = attackAt ? (+now - +new Date(attackAt)) / 3600e3 : null;
  if (ageH !== null && ageH > 1 && !open.has("attack:paused")) openCase("attack:paused", "Attack feeds paused", "high", `Opened: the blocklists, DShield and CISA KEV last refreshed at ${attackAt!.slice(0, 16).replace("T", " ")} UTC. The attack-refresh job on Supabase has not finished since then. News, advisories and breach cases keep refreshing every 15 minutes.`);
  if (ageH !== null && ageH <= 1) closeCase("attack:paused", "the attack feeds refreshed again");
  const groups = (prev?.groups ?? []).map((g: any) => ({ ...g, items: g.items.map((i: any) => {
    const s = state[i.name];
    if (!s || i.status === "planned") return i;
    return { ...i, status: s.status, say: { healthy: "answering", quiet: "answering, nothing new for longer than usual", stale: "answering, but its newest story is over 2 days old", "not publishing": "answering; the outlet itself has published nothing for over 2 days", degraded: "missed the last refresh", failing: "failing" }[s.status as string] ?? s.status, newest: s.newest ?? null, count: s.count, last_ok: s.last_ok, last_new: s.last_change, fails: s.consecutive_failures, error: s.last_error, history: (s.history ?? "").slice(-12) };
  }) }));
  // Sources added since the last Python run go in their group.
  const WORLD = "Foreign outlets, South African stories only";
  const place: Record<string, string> = { "DataBreaches.net": WORLD, "The Record": WORLD, "JSE SENS": "South African official", "Information Regulator statements": "South African official" };
  for (const n of ["Daily Maverick", "Moneyweb", "TimesLIVE", "IOL", "The Citizen", "eNCA", "EWN", "SABC News", ...FEEDS.filter((f) => f[2] === "local").map((f) => f[0])]) place[n] = "South African news";
  // Feeds dropped as not South African leave the health board too.
  for (const n of DROPPED) delete state[n];
  for (const g of groups) { g.items = g.items.filter((i: any) => !DROPPED.includes(i.name)); if (g.name === "World news and advisories") g.name = WORLD; }
  for (const [n, g] of Object.entries(place)) {
    const grp = groups.find((x: any) => x.name === g);
    const s = state[n];
    if (grp && s && !grp.items.some((i: any) => i.name === n)) grp.items.push({ name: n, status: s.status, say: s.status === "healthy" ? "answering" : s.status, count: s.count, fails: s.consecutive_failures, history: s.history.slice(-12) });
  }
  const counts: Record<string, number> = {};
  for (const s of Object.values<any>(state)) counts[s.status] = (counts[s.status] ?? 0) + 1;
  const bad = Object.entries<any>(state).filter(([, s]) => ["failing", "degraded"].includes(s.status)).map(([n]) => n).sort();
  const openList = [...open.values()];
  return {
    generated_at: at, run_at: prev?.run_at ?? at, desk_refreshed_at: at, runner: "Supabase Edge Function",
    agent: { name: "Tumelo", role: "Pipeline health analyst", action: `Checked ${Object.keys(state).length} sources: ${counts.healthy ?? 0} healthy, ${counts.quiet ?? 0} quiet, ${counts.stale ?? 0} stale, ${counts["not publishing"] ?? 0} not publishing, ${bad.length} failing${bad.length ? ` (${bad.join(", ")})` : ""}; ${openList.length} health case${openList.length === 1 ? "" : "s"} open.` },
    groups, counts, refresh: prev?.refresh ?? { previous: null, gap_minutes: null },
    cases: [...openList, ...closed.filter((c: any) => +now - +new Date(c.updated_at) <= 48 * 3600e3).slice(-10).reverse()],
    seq, state: { ...(prev?.state ?? {}), sources: state },
  };
}

// ---------- warehouse ----------
async function readFile(name: string): Promise<any> {
  const r = await fetch(`${URL_}/rest/v1/site_files?select=body&name=eq.${name}`, { headers: H });
  const rows = r.ok ? await r.json() : [];
  return rows[0]?.body ?? null;
}
async function writeFiles(files: Record<string, any>, at: string) {
  const rows = Object.entries(files).map(([name, body]) => ({ name, body, generated_at: at, updated_at: at }));
  const r = await fetch(`${URL_}/rest/v1/site_files?on_conflict=name`, { method: "POST", headers: { ...H, Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(rows) });
  if (!r.ok) throw new Error(`site_files write ${r.status} ${await r.text()}`);
}
async function decisions(): Promise<Record<string, any>> {
  const r = await fetch(`${URL_}/rest/v1/case_decisions?select=case_id,decision,note,decided_at&order=decided_at.desc&limit=200`, { headers: H });
  const out: Record<string, any> = {};
  for (const d of r.ok ? await r.json() : []) out[d.case_id] ??= { decision: d.decision, note: d.note, at: d.decided_at };
  return out;
}
async function cronKeyOk(req: Request): Promise<boolean> {
  const given = req.headers.get("x-desk-key");
  if (!given) return false;
  const r = await fetch(`${URL_}/rest/v1/desk_runner?select=key&id=eq.1`, { headers: H });
  const rows = r.ok ? await r.json() : [];
  return rows[0]?.key === given;
}

async function main(req: Request): Promise<Response> {
  if (!(await cronKeyOk(req))) return new Response("forbidden", { status: 403 });
  const now = new Date();
  const at = now.toISOString();
  const status: any[] = [];
  const results = await Promise.all(FEEDS.map(async ([outlet, url, origin, filtered, keep]) => {
    const routes = Array.isArray(url) ? url : [url];
    // Every route is read and their stories merged (30 Dec: the first route that answered won, so
    // News24's own feed, stuck on 16 Dec, hid the fresh stories its other routes carried).
    const tries = await Promise.all(routes.map(async (r) => {
      try {
        const xml = await get(r);
        let got = await parse(xml, outlet, origin, filtered, keep, now);
        if (r.includes("news.google.com") || r.includes("bing.com")) got = got.map((g) => ({ ...g, title: g.title.replace(new RegExp(`\\s+-\\s+${outlet}$`), ""), via: r.includes("bing.com") ? "Bing News" : "Google News" }));
        return { r, ok: true as const, got, newest: newestIn(xml) };
      } catch (e) { return { r, ok: false as const, error: why(e) }; }
    }));
    const okT = tries.filter((t) => t.ok) as { r: string; ok: true; got: Item[]; newest: string | null }[];
    if (!okT.length) { status.push({ outlet, ok: false, error: [...new Set(tries.map((t: any) => t.error))].join("; ") }); return [] as Item[]; }
    const byKey = new Map<string, Item>();
    for (const t of okT) for (const g of t.got) { const k = g.title.toLowerCase().replace(/\W+/g, " ").trim(); if (!byKey.has(k)) byKey.set(k, g); }
    const newest = okT.map((t) => t.newest).filter(Boolean).sort().pop() ?? null;
    // The outlet's own feed lists everything it publishes, so when that answered and its newest story
    // is as old as every route's, the outlet itself has not published (a holiday break), and that is
    // not a fault in the pipeline (31 Dec: htxt.africa and Gadget, quiet since 23 and 16 Dec).
    const own = okT.filter((t) => !/news\.google\.com|bing\.com/.test(t.r));
    const ownNewest = own.map((t) => t.newest).filter(Boolean).sort().pop() ?? null;
    const paused = !!own.length && ownNewest !== null && ownNewest === newest;
    const failed = tries.filter((t) => !t.ok).map((t: any) => `${t.r.includes("google") ? "Google News" : t.r.includes("bing") ? "Bing News" : "own feed"}: ${t.error}`);
    status.push({ outlet, ok: true, items: byKey.size, newest, paused, routes: okT.length, ...(failed.length ? { route_errors: failed } : {}) });
    return [...byKey.values()];
  }));
  let pool = results.flat();
  try { const s = await saSearch(now); pool = pool.concat(s); status.push({ outlet: "South African news search", ok: true, items: s.length }); }
  catch (e) { status.push({ outlet: "South African news search", ok: false, error: why(e) }); }
  try { const s = await sanren(now); pool = pool.concat(s); status.push({ outlet: "SANReN CSIRT", ok: true, items: s.length }); }
  catch (e) { status.push({ outlet: "SANReN CSIRT", ok: false, error: why(e) }); }
  const primPrev = await readFile("primary_seen.json");
  let primSeen: Record<string, any> | null = null;
  try { const r = await sens(now, primPrev?.sens ?? {}); primSeen = r.seen; pool = pool.concat(r.items); status.push({ outlet: "JSE SENS", ok: true, items: r.items.length, read: r.read, listed: r.listed }); }
  catch (e) { status.push({ outlet: "JSE SENS", ok: false, error: why(e) }); }
  try { const r = await regulator(now); pool = pool.concat(r); status.push({ outlet: "Information Regulator statements", ok: true, items: r.length }); }
  catch (e) { status.push({ outlet: "Information Regulator statements", ok: false, error: why(e) }); }

  const seen = new Set<string>();
  const uniq = pool.sort((a, b) => b.published.localeCompare(a.published)).filter((x) => { const k = x.title.toLowerCase().replace(/\W+/g, " ").trim(); if (seen.has(k)) return false; seen.add(k); return true; });
  // Last gate before the public desk: a story reaches the site (and the City brief that reads it out)
  // only when it is about security. Official sources always pass. 1 Jan: a royal funeral, a TV guide and
  // a Gucci owner's apology had slipped through as South African cyber news.
  // Leaking pipes are not a data leak, and a year roundup or a markets outlook that only mentions
  // cyber attacks in passing is not cyber news (2 Jan: Gauteng water outages, investor fears for
  // 2027 and KZN court cases of 2026 sat in the cyber news).
  const NOT_CYBER_NEWS = /\b(?:water outages?|load ?shedding|that defined \d{4}|fear most|investors? fear|predictions?|year in review|things to watch|what to expect in \d{4})\b/i;
  const clean = (t: string) => t.replace(/\bhijack\w*\b(?![^.]*\b(?:account|whatsapp|sim|email|session|domain|website|number)s?\b)/gi, "").replace(/\bleak\w*\s+(?:pipes?|water|taps?|roofs?)\b|\b(?:water|pipe)\s+leak\w*|\bleaking\b/gi, "");
  const onDesk = (x: Item) => x.official || (!OFF_DESK_PAGES.test(x.url) && !NOT_CYBER_NEWS.test(x.title) && SECURITY.test(clean(`${x.title} ${x.summary}`)));
  // Fraud with no cyber side (a car finance scam on fake payslips) belongs in the Fraud and corruption
  // lane, not the cyber news (Ike, 29 Dec: cyber only).
  const fraudOnly = (x: Item) => !!laneOf(x.title, x.summary) || (FRAUD.test(`${x.title} ${x.summary}`) && !CYBER.test(`${x.title} ${x.summary}`) && !STRICT.test(x.title.replace(FRAUD, "")));
  const za = uniq.filter((x) => x.sa && onDesk(x) && !fraudOnly(x)), world = uniq.filter((x) => !x.sa);
  // South Africa first (Ike, 29 Dec): the headlines are South African stories only.
  const news = { fetched_at: at, items: za.slice(0, MAX_ITEMS).map(({ text: _t, ...rest }) => rest), world_left_out: world.length, feeds: status, runner: "Supabase Edge Function" };

  const [events, soc, sources, latest, dec, prevInc, prevClosed, help] = await Promise.all([readFile("events.json"), readFile("soc.json"), readFile("sources.json"), readFile("latest.json"), decisions(), readFile("incidents.json"), readFile("closed_cases.json"), readFile("helpdesk.json")]);
  // Running incidents: Lerato adds every new report on each open one, and opens one when two outlets
  // report an attack on the same South African organisation.
  const inc = trackIncidents((prevInc?.incidents ?? []) as Incident[], uniq, now);
  // The accuracy scoreboard: Lerato's South Africa tag against the labelled real headlines.
  const sb = scoreboard(now);
  // Lerato confirms one-outlet breach stories from other established outlets before the desk decides.
  const found = await breachFindings([...uniq, ...(await corroborate(uniq, now))]);
  const ev = events ?? { events: [], headline: [] };
  ev.events = [...(ev.events ?? []).filter((e: any) => e.kind !== "breach"), ...found].sort((a: any, b: any) => b.score - a.score);
  const lead = found.filter((e) => e.iso2 === "ZA" && !e.lane).slice(0, 2).map((e) => e.id);
  ev.headline = [...lead, ...(ev.headline ?? []).filter((i: string) => !i.startsWith("breach-") && !lead.includes(i))];
  ev.desk_refreshed_at = at;

  const s0 = soc ?? { cases: [], seq: {}, approvals: [], counts: {} };
  const { cases, seq, tally } = breachCases(s0.cases ?? [], s0.seq ?? {}, found, dec, now);
  cleanCases(cases);
  // An open South African case stays on the map and the City view until it closes, even after its
  // story drops out of the 72 hour news window (Ike, 30 Dec: the City view had few alerts once the
  // desk went South Africa only). The event is rebuilt from the case's own record and sources.
  {
    const have = new Set((ev.events ?? []).map((e: any) => e.id));
    for (const c of cases as Case[]) {
      const id = c.event_id ?? "";
      if (c.state === "Closed" || !id.startsWith("breach-") || have.has(id) || !c.title) continue;
      const evd = (c.verdict?.evidence ?? []).filter((x: any) => typeof x?.url === "string" && x.url.startsWith("https://"));
      if (!evd.length) continue;
      const outlets = [...new Set(evd.map((x: any) => String(x.label)))];
      ev.events.push({
        id, kind: "breach", lane: c.lane, category: c.lane ? "Fraud and corruption" : "Data breach", technique: null, title: c.title, organisation: orgOf(c.title),
        severity: c.severity, score: c.score ?? 70, metric: outlets.length, outlets, reports: evd.slice(0, 8).map((x: any) => ({ outlet: x.label, title: c.title, url: x.url, published: c.opened_at })),
        accounts: null, country: "South Africa", iso2: "ZA", region: null, global: true, lat: null, lng: null, precision: "none",
        observed_at: c.first_opened ?? c.opened_at, first_seen: c.first_opened ?? c.opened_at, new: false,
        detail: `${outlets[0]} reports: ${c.title}` + (outlets.length > 1 ? ` Also reported by ${outlets.slice(1).join(", ")}.` : ""),
        summary: "", source_name: outlets[0], source_url: evd[0].url, single_source: outlets.length === 1, evidence: "News report",
        corroboration: c.corroboration, carried: true,
        checks: { by: "Mandla", verdict: outlets.length > 1 ? "pass" : "capped", passed: outlets.length > 1 ? 3 : 2, total: 3, sources: outlets },
        analysis: { confidence: outlets.length > 1 ? "high" : "medium", signals: [{ agent: "Lerato", finding: `Open case ${c.id}, reported by ${outlets.join(", ")}.` }], action: c.verdict?.action ?? "" },
      });
      have.add(id);
    }
  }
  // Blocklist and scanning items stay at or under a third of the findings (Ike's rule).
  ev.events = capNoise(ev.events, [...(ev.headline ?? []), ...cases.filter((c: Case) => c.state !== "Closed").map((c: Case) => c.event_id)]);
  const approvals = [...(s0.approvals ?? []).filter((a: any) => !cases.some((c: Case) => c.id === a.case && (c.event_id ?? "").startsWith("breach-"))),
    ...cases.filter((c: Case) => (c.event_id ?? "").startsWith("breach-") && c.approval && c.approval.status !== "withdrawn" && c.state !== "Closed").map((c: Case) => ({ case: c.id, title: c.title, severity: c.severity, agent: "Johan", action: PLAYBOOK.steps[0], pre_approved_by: "Thandi", needs: "human", why_human: c.approval.why, decision: c.approval.status, decided_by: c.approval.by ?? null, decided_at: c.approval.at ?? null, decision_note: c.approval.note ?? null, status: c.approval.status === "waiting" ? "Pre-approved by the SOC Manager, waiting for the human analyst" : c.approval.status === "approved" ? "Approved by Martin" : "Sent back by the human analyst for more evidence", since: c.approval.since }))];
  const order: Record<string, number> = { critical: 0, high: 1, medium: 2 };
  cases.sort((a: Case, b: Case) => Number(a.state === "Closed") - Number(b.state === "Closed") || (order[a.severity] ?? 3) - (order[b.severity] ?? 3) || a.opened_at.localeCompare(b.opened_at));
  const openN = cases.filter((c: Case) => c.state !== "Closed" && c.lane !== "fraud").length;
  const socOut = { ...s0, cases: cases.slice(0, 60), seq, approvals, desk_refreshed_at: at, counts: { ...(s0.counts ?? {}), open: openN, breach_opened: tally.opened, breach_advanced: tally.advanced, breach_closed: tally.closed } };
  // Before the first run there is no sources.json in the warehouse: start from the copy built into the site.
  const prevSources = sources ?? await fetch(`${SITE}/data/sources.json`, { headers: { "User-Agent": UA } }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  // The same consistency check as the attack refresh: every agent line rebuilt from the cases, then
  // read back against them, and Tumelo opens a health case for any line that still disagrees.
  // Confidence, first seen and last confirmed, and the correction history, on every case (2 Jan).
  stampProvenance(cases, at, (c: any) => String(c.event_id ?? "").startsWith("breach-"));
  const consistency = finishDesk(socOut, ev, latest, { "Cases and news": at, "Attack data": latest?.generated_at ?? null }, now);
  // Themba hands Tumelo what he could not fix; Tumelo owns it as a health case until it clears.
  const src = sizaHandoff(healthCases(lindela(prevSources, status, news, now, latest?.generated_at ?? null), consistency, now), help, now);
  const files: Record<string, any> = { "news.json": news, "events.json": ev, "soc.json": socOut, "incidents.json": { generated_at: at, by: "Lerato", rule: "Pinned while reports keep coming; closes after 14 days with no new report.", incidents: inc.incidents }, "scoreboard.json": sb };
  if (src.groups.length) files["sources.json"] = src;
  if (primSeen) files["primary_seen.json"] = { generated_at: at, sens: primSeen };
  // Every closed case is kept for good in the archive, before the desk drops it after 24 hours.
  files["closed_cases.json"] = archiveClosed(prevClosed, cases, at);
  await writeFiles(files, at);
  const beats = beatsFor("desk-refresh", at, new Date().toISOString(), {
    // A single missed feed is normal; Lerato reports an error only for a feed Tumelo calls failing (3 misses in a row).
    Lerato: { items: uniq.length + inc.added, errors: status.filter((f) => src.state?.sources?.[f.outlet]?.status === "failing").length, note: `${status.filter((f) => f.ok).length} of ${status.length} feeds answered; ${inc.incidents.filter((i) => i.state === "Open").length} running incidents, ${inc.added} new reports` },
    Zanele: { items: cases.filter((c: Case) => c.state !== "Closed" && c.lane !== "fraud" && (c.event_id ?? "").startsWith("breach-")).length, note: `${tally.opened} opened, ${tally.advanced} moved, ${tally.closed} closed` },
    Sarah: { items: consistency.total, errors: consistency.total - consistency.passed, note: consistency.checks.filter((c) => !c.ok).map((c) => c.detail).join(" ").slice(0, 300) || undefined },
    Tumelo: { items: Object.keys(src.state?.sources ?? {}).length },
  });
  await writeBeats(beats);
  const trace = await sendTrace((k) => Deno.env.get(k), "desk-refresh", at, new Date().toISOString(), beats, [
    { name: "consistency", value: consistency.total ? consistency.passed / consistency.total : 1, agent: "Sarah", comment: `${consistency.passed} of ${consistency.total}` },
    { name: "feeds_answered", value: status.length ? status.filter((f) => f.ok).length / status.length : 0, agent: "Lerato" },
  ]);
  return new Response(JSON.stringify({ ok: true, at, langfuse: trace, feeds: status.length, answered: status.filter((f) => f.ok).length, stories: uniq.length, breach_findings: found.length, ...tally, consistency: `${consistency.passed} of ${consistency.total}`, failed: consistency.checks.filter((c) => !c.ok).map((c) => c.detail) }), { headers: { "Content-Type": "application/json" } });
}

/** Scores Lerato's South Africa tag (certain or high) against the labelled headlines. */
function scoreboard(now: Date) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  const misses: string[] = [], falseAlarms: string[] = [];
  for (const r of LABELS) {
    const said = ["certain", "high"].includes(saConf(r.origin, `${r.title} ${r.summary}`));
    if (said && r.sa) tp++; else if (said) { fp++; falseAlarms.push(r.title); } else if (r.sa) { fn++; misses.push(r.title); } else tn++;
  }
  const precision = tp + fp ? tp / (tp + fp) : null, recall = tp + fn ? tp / (tp + fn) : null;
  const f1 = precision && recall ? (2 * precision * recall) / (precision + recall) : null;
  const r3 = (x: number | null) => (x == null ? null : Math.round(x * 1000) / 1000);
  return { date: now.toISOString().slice(0, 10), scored_at: now.toISOString(), task: "Is this story about South Africa?", method: "Lerato's South Africa tag (certain or high) against labelled real headlines, scored on Supabase every refresh.", labelled_by: LABELLED_BY, n: LABELS.length, positives: tp + fn, tp, fp, fn, tn, precision: r3(precision), recall: r3(recall), f1: r3(f1), misses: misses.slice(0, 8), false_alarms: falseAlarms.slice(0, 8) };
}

// The supervisor's heartbeats: one row per agent per run, and a row for the refresh itself when it fails.
async function writeBeats(beats: Beat[]) {
  const r = await fetch(`${URL_}/rest/v1/agent_runs`, { method: "POST", headers: { ...H, Prefer: "return=minimal" }, body: JSON.stringify(beats) });
  if (!r.ok) console.error(`agent_runs write ${r.status} ${await r.text()}`);
}
Deno.serve(async (req) => {
  const started = new Date().toISOString();
  try {
    const res = await main(req);
    if (res.status >= 500) await writeBeats([{ agent: "desk-refresh", refresh: "desk-refresh", started_at: started, finished_at: new Date().toISOString(), items: 0, errors: 1, note: (await res.clone().text()).slice(0, 300) }]);
    return res;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await writeBeats([{ agent: "desk-refresh", refresh: "desk-refresh", started_at: started, finished_at: new Date().toISOString(), items: 0, errors: 1, note: msg.slice(0, 300) }]);
    return new Response(JSON.stringify({ ok: false, error: msg }), { status: 500, headers: { "Content-Type": "application/json" } });
  }
});

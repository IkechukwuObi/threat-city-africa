/**
 * The agents' voices: one open source voice per agent, matched to its job.
 *
 * Engine: Kokoro 82M (Apache 2.0 model, MIT kokoro-js), run in the visitor's own browser. No key,
 * no account and no charge per line, so every case line can be voiced. The South African
 * accented open models found so far are licensed for non-commercial use only, so the voices are
 * British and American English with SA_LEXICON for South African names and words. When a
 * device cannot run the model, the browser's own voice reads the line instead.
 *
 * Shared word for word with Themba's checks (scripts/sync_shared.sh). No imports.
 */

import { caseScripts } from "./narrate.ts";

export const ENGINE = {
  name: "Kokoro 82M",
  licence: "Apache 2.0 model, MIT library",
  model: "onnx-community/Kokoro-82M-v1.0-ONNX",
  dtype: "q8",
  runs: "in the visitor's browser",
  download_mb: 92,
};

/** Which service makes the voices. Switching back to ElevenLabs is this one line plus a voice id per
 * agent in ELEVEN_VOICE_IDS (and the ELEVENLABS_API_KEY secret where the clips are made). Every agent
 * keeps the same place in the roster, and Themba checks that no two agents share a voice on either. */
export type VoiceProvider = "kokoro" | "elevenlabs";
export const VOICE_PROVIDER: VoiceProvider = "kokoro";
/** ElevenLabs model to use when VOICE_PROVIDER is "elevenlabs". */
export const ELEVEN_MODEL = "eleven_multilingual_v2";
/** ElevenLabs voice id per agent key, empty until the switch back. One distinct id per agent. */
export const ELEVEN_VOICE_IDS: Record<string, string> = {
  anchor: "", lookout: "", harvester: "", translator: "", cartographer: "", seismograph: "", profiler: "", sentinel: "",
  tracker: "", marshal: "", custodian: "", skeptic: "", auditor: "", health: "", helpdesk: "", editor: "",
};

export type AgentVoice = { agent: string; key: string; role: string; voice: string; speed: number; why: string };

/** The narrator who tells the welcome and the tour: a Black South African man (Ike, 24 Dec). Not a
 * desk agent, so not in the roster below; the open source voice is his fallback. */
export const NARRATOR: AgentVoice = { agent: "Narrator", key: "narrator", role: "Tour guide", voice: "am_adam", speed: 1, why: "the voice that welcomes you and shows you around" };

/** Ike's ElevenLabs picks by ear (24 Dec): narrator Sizwe, Thandi Katlego, Johan Marcel, Michelle Sim.
 * Parked on 29 Dec (Ike: ElevenLabs was only for the test run; go back to the open source voices and
 * switch back at launch). To switch back, set ELEVEN_ON to true: the picks below go live again. */
export const ELEVEN_ON = false;
export const ELEVEN_PICKS: Record<string, string> = {
  narrator: "qp5KnBkVXn1iOyKYgIDA",
  anchor: "GWxVpgZHEljuUpLKSxHI",
  marshal: "Kbmk5ZFvBwyoQIcE8k3j",
  profiler: "Sy7d8PNbkbjIJxf1li2K",
};
/** ElevenLabs voices that are live now, by voice key. Empty while ElevenLabs is parked, so every
 * agent and the narrator speak with the open source voices. */
export const ELEVEN_LIVE: Record<string, string> = ELEVEN_ON ? ELEVEN_PICKS : {};

/** How ElevenLabs is told to say South African names (Ike's way of saying them). Places and other
 * words are left as written: ElevenLabs reads them better than a respelling. */
const ELEVEN_SAY: [RegExp, string][] = [
  [/\bThandi\b/g, "Tandi"], [/\bThemba\b/g, "Temba"], [/\bSipho\b/g, "Sipo"], [/\bPalesa\b/g, "Balesa"],
  [/\bJohan\b/g, "Jo-han"], [/\bAI\b/g, "A.I."], [/\bCISA\b/g, "C.I.S.A."], [/\bSOC\b/g, "sock"],
];

/** A sentence as ElevenLabs is asked to say it. */
export function elevenSpoken(text: string): string {
  let t = String(text ?? "");
  for (const [re, rep] of LEXICON) if (!/SOC/.test(String(re))) t = t.replace(re, rep as never);
  for (const [re, rep] of ELEVEN_SAY) t = t.replace(re, rep);
  return t.replace(/\s{2,}/g, " ").trim();
}

/** The same sentence with short pauses where a reader breathes: after a comma, a colon or a
 * semicolon, and between sentences (Ike, 24 Dec: "take a break when there's a punctuation"). Only
 * sent to ElevenLabs; the clip is still stored under the plain words. */
export function withPauses(text: string): string {
  return text
    .replace(/([,;:])\s+/g, '$1 <break time="0.25s"/> ')
    .replace(/([.!?])\s+(?=[A-Z0-9"'])/g, '$1 <break time="0.45s"/> ');
}

/** One distinct Kokoro voice per agent. key is the desk roster id the case threads use. */
export const AGENT_VOICES: AgentVoice[] = [
  { agent: "Thandi", key: "anchor", role: "SOC Lead", voice: "af_heart", speed: 1, why: "warm and clear, the voice that sets the scene" },
  { agent: "Lerato", key: "lookout", role: "Threat intel", voice: "af_bella", speed: 1.04, why: "quick and bright, brings in the news" },
  { agent: "Sipho", key: "harvester", role: "Feed engineer", voice: "am_echo", speed: 0.98, why: "steady and plain, counts what came in" },
  { agent: "Pieter", key: "translator", role: "Data engineer", voice: "bm_george", speed: 0.97, why: "precise, talks records and fields" },
  { agent: "Riaan", key: "cartographer", role: "Enrichment", voice: "bm_daniel", speed: 0.96, why: "unhurried, says where and how sure" },
  { agent: "Craig", key: "seismograph", role: "Detection engineer", voice: "bm_lewis", speed: 0.95, why: "low and dry, numbers first" },
  { agent: "Michelle", key: "profiler", role: "Behaviour analyst", voice: "bf_isabella", speed: 0.97, why: "methodical and calm" },
  { agent: "Kagiso", key: "sentinel", role: "Triage", voice: "am_michael", speed: 1, why: "direct, gives the score and the reason" },
  { agent: "Bongani", key: "tracker", role: "South Africa hunter", voice: "am_puck", speed: 1.02, why: "lively, the home ground voice" },
  { agent: "Johan", key: "marshal", role: "Containment", voice: "bm_fable", speed: 0.97, why: "firm, says what to do" },
  { agent: "Zanele", key: "custodian", role: "Case manager", voice: "af_kore", speed: 0.98, why: "orderly, keeps the case log" },
  { agent: "Mandla", key: "skeptic", role: "Skeptic", voice: "am_onyx", speed: 0.95, why: "deep and doubtful, checks before anything is built on it" },
  { agent: "Sarah", key: "auditor", role: "Auditor", voice: "bf_lily", speed: 0.98, why: "careful, reads every line back" },
  { agent: "Tumelo", key: "health", role: "Pipeline health", voice: "am_eric", speed: 0.98, why: "matter of fact, watches the sources" },
  { agent: "Themba", key: "helpdesk", role: "Help desk", voice: "am_liam", speed: 1, why: "steady and practical, checks and fixes" },
  { agent: "Palesa", key: "editor", role: "Newsroom editor", voice: "af_sarah", speed: 1, why: "friendly and clear, presents the newsroom" },
];

// Old names still in stored case lines play in the agent's own voice (renamed by Ike, 21 Dec).
const ALIAS: Record<string, string> = { analyst: "sentinel", Lungisa: "Johan", Qiniso: "Sarah", Tolk: "Pieter", Izwi: "Thandi", Indaba: "Lerato", Vuna: "Sipho", Ndawo: "Riaan", Dumo: "Craig", Lwazi: "Michelle", Khetha: "Kagiso", Khaya: "Bongani", Gcina: "Zanele", Buza: "Mandla", Lindela: "Tumelo", Siza: "Themba", Martin: "Zanele" };
// Martin, the human analyst, is Ike: his decision lines ("Approved by the human analyst") are read by Zanele,
// the case manager, so no voice of his, and never his cloned voice, is used (29 Dec).
// Until 22 Dec Palesa was the help desk: his old case lines are Themba's now (Ike renamed the technical agent).

/** The voice for an agent name ("Kagiso", "Kagiso agent") or a roster key ("sentinel"). */
export function voiceOf(who: string | undefined | null): AgentVoice {
  const w = ALIAS[(who ?? "").replace(/ agent$/, "")] ?? (who ?? "").replace(/ agent$/, "");
  if (w === NARRATOR.agent || w === NARRATOR.key) return NARRATOR;
  return AGENT_VOICES.find((v) => v.key === w || v.agent === w) ?? AGENT_VOICES[0];
}

/** The roster key for an agent name, for code that only has the name. */
export function keyOf(agent: string | undefined | null): string {
  return voiceOf(agent).key;
}

// How the voices say the desk's terms: the caption keeps the written form, the voice reads these.
const LEXICON: [RegExp, string | ((...m: string[]) => string)][] = [
  [/\s*\(?(?:as published )?(?:at )?https?:\/\/\S+?\)?(?=[.,;]?(?:\s|$))/g, ""],
  [/\s+and(?=[.,;]|$)/g, ""],
  [/\bATT&CK\b/g, "attack"],
  // "A I" or "a i" spelled apart is still AI, said as letters (Ike, 29 Dec; the standup wrote "a i written").
  [/\b[Aa] [Ii](?=[\s-])/g, "AI"],
  // A data file is said as what it is, never as its file name (2 Jan: "city underscore talk sample dot json" was read aloud).
  [/\b([a-z]+(?:_[a-z]+)*)\.json\b/g, (_m: string, n: string) => `the ${n.replace(/_/g, " ")} file`],
  [/\b(\d+) min old\b/g, "$1 minutes old"],
  [/\bDB-IP\b/g, "D B I P"],
  [/\bDShield\b/g, "D Shield"],
  [/\bPAN-OS\b/g, "Pan O S"],
  [/\bCSIRTs?\b/g, "cyber response team"],
  [/\bMITRE\b/g, "Mitre"],
  [/\bSev ([1-4])\b/g, "Severity $1"],
  [/\bL([1-3])\b/g, "Level $1"],
  [/\b([Cc]ase )TC-\d{8}-0*(\d+)\b/g, "$1$2"],
  [/\bTC-\d{8}-0*(\d+)\b/g, "case $1"],
  [/\bRI-\d{8}-0*(\d+)\b/g, "running incident $1"],
  [/\bCVE-(\d{4})-(\d+)\b/g, "C V E $1, $2"],
  [/\bOCSF\b/g, "O C S F"],
  [/\bSOC\b/g, "sock"],
  [/\bKEV\b/g, "K E V"],
  [/\bSAST\b/g, "South African time"],
  [/\b(SSH|SLA|ISP|IP|DNS|RDP|VPN|URL|API|ML|UTC|ID|IR)(s?)\b/g, (_m, a, s) => a.split("").join(" ") + (s ? "'s" : "")],
  [/\bblocklist\.de\b/g, "blocklist dot D E"],
  [/\bSANS ISC\b/g, "Sans I S C"],
];


/** South African names, places, agent names and isiZulu, Sesotho and Afrikaans words, said the
 * way South Africans say them. `say` is a respelling any voice can read (the in-browser voice and the
 * phone's own voice use it); `ipa` is the exact sound Kokoro makes for the pre-made clips and the
 * in-browser model, so the clips never guess. Kokoro has no click sounds, so the clicks in Zanele and
 * Gqeberha are said as a hard g, the way many South Africans say them in English. */
export const SA_LEXICON: { word: string; say: string; ipa: string }[] = [
  // Agents. Ike, 22 Dec: Southern African p, t and k are soft (no puff of air), and th and ph are a
  // plain t and p, never the English "th" or "f": Thandi "Tahn-dee", Themba "Tem-ba", Palesa almost
  // "Balesa", Sipho "Si-po", Bongani "Bon-gani". Ike, 29 Dec: Kagiso "Ka-chi-so", the g a throaty sound as in
  // Afrikaans or Setswana, never a hard g; Johan "Jo-han", said like the start of Johannesburg.
  { word: "Thandi", say: "Tahn-dee", ipa: "tˈandi" },
  { word: "Lerato", say: "Leh-rah-toh", ipa: "lɛɹˈɑːtɔ" },
  { word: "Sipho", say: "See-po", ipa: "sˈipɔ" },
  { word: "Pieter", say: "Peeter", ipa: "pˈiːtəɹ" },
  { word: "Riaan", say: "Ree-ahn", ipa: "ɹiˈɑːn" },
  { word: "Craig", say: "Craig", ipa: "kɹˈeɪɡ" },
  { word: "Michelle", say: "Michelle", ipa: "mɪʃˈɛl" },
  { word: "Kagiso", say: "Ka-chee-so", ipa: "kɑxˈiːsɔ" },
  { word: "Bongani", say: "Bawn-gah-nee", ipa: "bɔnɡˈɑːni" },
  { word: "Johan", say: "Jo-hahn", ipa: "dʒoʊhˈɑn" },
  { word: "Zanele", say: "Zah-neh-leh", ipa: "zanˈeːle" }, // 1 Jan: heard whole 5 of 7 times, against 2 of 7 for zɑnˈɛːlɛ
  { word: "Mandla", say: "Mahnd-lah", ipa: "mˈandla" },
  { word: "Tumelo", say: "Too-meh-loh", ipa: "tuːmˈɛːlɔ" },
  { word: "Themba", say: "Tem-bah", ipa: "tˈɛmbɑ" },
  { word: "Palesa", say: "Bah-leh-sah", ipa: "bɑlˈɛːsɑ" },
  // Ike, 22 Dec: AI is the two letters "A, I", never "eye" (the lone letter A was read as "uh").
  { word: "AI", say: "Eh-eye", ipa: "ˈeɪˈaɪ" },
  // Ike, 23 Dec: CISA is the four letters "C, I, S, A", never "Sissa".
  { word: "CISA", say: "See-eye-ess-eh", ipa: "sˌiːˌaɪˌɛsˈeɪ" },
  // Places
  { word: "Gqeberha", say: "Gheh-beh-rha", ipa: "ɡɛbˈɛːxɑ" },
  { word: "Mopani", say: "Mopahnee", ipa: "mɔpˈɑːni" },
  { word: "Polokwane", say: "Polo-kwahneh", ipa: "pɔlɔkwˈɑːnɛ" },
  { word: "Mbombela", say: "Mbombehlah", ipa: "mbɔmbˈɛːlɑ" },
  { word: "eThekwini", say: "Eh-teh-kweenee", ipa: "ɛtɛkwˈiːni" },
  { word: "Tshwane", say: "Tshwahneh", ipa: "ʧwˈɑːnɛ" },
  { word: "Soweto", say: "Sowehto", ipa: "sɔwˈɛtɔ" },
  { word: "Khayelitsha", say: "Kai-eh-leetsha", ipa: "kɑːjɛlˈiːʧɑ" },
  { word: "Mangaung", say: "Mungowng", ipa: "mɑŋɡˈaʊŋ" },
  { word: "Gauteng", say: "Howteng", ipa: "xaʊtˈɛŋ" },
  { word: "Ekurhuleni", say: "Eh-koo-roo-lehnee", ipa: "ɛkuːɹuːlˈɛni" },
  { word: "Mthatha", say: "Mtahtah", ipa: "mtˈɑːtɑ" },
  { word: "Bloemfontein", say: "Bloomfontayn", ipa: "blˈuːmfɔntˌeɪn" },
  { word: "Braamfontein", say: "Brahmfontayn", ipa: "bɹˈɑːmfɔntˌeɪn" },
  { word: "Mpumalanga", say: "Mpoomahlanga", ipa: "mpuːmɑlˈɑŋɡɑ" },
  { word: "KwaZulu-Natal", say: "Kwah-Zooloo Natahl", ipa: "kwɑːzˈuːluː nɑtˈɑːl" },
  { word: "Msunduzi", say: "Msoondoozee", ipa: "msundˈuːzi" },
  { word: "Emfuleni", say: "Emfoolehnee", ipa: "ɛmfuːlˈɛni" },
  { word: "eMalahleni", say: "Emah-lah-shlehnee", ipa: "ɛmɑlɑʃlˈɛni" },
  { word: "Mamelodi", say: "Mahmeh-lordee", ipa: "mɑmɛlˈɔːdi" },
  { word: "Umhlanga", say: "Oomshlanga", ipa: "umʃlˈɑŋɡɑ" },
  { word: "Makhanda", say: "Makahnda", ipa: "mɑkˈɑndɑ" },
  { word: "Komani", say: "Komahnee", ipa: "kɔmˈɑːni" },
  { word: "Diepsloot", say: "Deepsloot", ipa: "dˈiːpsluːt" },
  { word: "Mzansi", say: "Mzahnsee", ipa: "mzˈɑːnsi" },
  // Banks and companies
  { word: "Absa", say: "Absah", ipa: "ˈæbsɑ" },
  { word: "Capitec", say: "Cappitek", ipa: "kˈæpɪtɛk" },
  { word: "Investec", say: "Investek", ipa: "ɪnvˈɛstɛk" },
  // Words
  { word: "Ubuntu", say: "Oobuntoo", ipa: "uːbˈuntu" },
  { word: "Lekgotla", say: "Lekhotla", ipa: "lɛxˈɔtlɑ" },
  { word: "Batho Pele", say: "Bahto Pehleh", ipa: "bˈɑːtɔ pˈɛlɛ" },
];

const LEX_RE = new RegExp(`\\b(${SA_LEXICON.map((l) => l.word.replace(/-/g, "\\-")).join("|")})\\b`, "g");
const LEX_SAY = new Map(SA_LEXICON.map((l) => [l.word, l.say]));
/** Respelling to Kokoro sound, for the engines that take sounds directly. */
export const LEXICON_IPA: Record<string, string> = Object.fromEntries(SA_LEXICON.map((l) => [l.say, l.ipa]));

/** The line as the voice should read it: links dropped, shorthand said in full. */
export function spoken(text: string): string {
  let t = String(text ?? "");
  for (const [re, rep] of LEXICON) t = t.replace(re, rep as never);
  t = t.replace(LEX_RE, (w) => LEX_SAY.get(w) ?? w);
  return t.replace(/\s{2,}/g, " ").trim();
}

/** Every voice Kokoro 82M v1.0 ships in English. */
export const KOKORO_VOICES = [
  "af_heart", "af_alloy", "af_aoede", "af_bella", "af_jessica", "af_kore", "af_nicole", "af_nova", "af_river", "af_sarah", "af_sky",
  "am_adam", "am_echo", "am_eric", "am_fenrir", "am_liam", "am_michael", "am_onyx", "am_puck", "am_santa",
  "bf_alice", "bf_emma", "bf_isabella", "bf_lily", "bm_daniel", "bm_fable", "bm_george", "bm_lewis",
];

export type VoiceFinding = { check: string; ok: boolean; finding: string };

/** Themba's voice checks: every agent has its own real Kokoro voice, every agent that speaks on an
 * open case can be voiced, and no paid voice service is in use. */
export function checkVoices(agents: string[], soc: unknown, voiceFile: unknown): VoiceFinding[] {
  const out: VoiceFinding[] = [];
  const names = new Set(AGENT_VOICES.map((v) => v.agent));
  const missing = [...new Set(agents)].filter((a) => !names.has(a));
  out.push({ check: "voices", ok: !missing.length, finding: missing.length ? `No voice set for ${missing.join(", ")}` : `All ${names.size} agents have a voice` });
  const seen = new Map<string, string>();
  const shared: string[] = [];
  for (const v of AGENT_VOICES) {
    if (seen.has(v.voice)) shared.push(`${seen.get(v.voice)} and ${v.agent} share ${v.voice}`);
    seen.set(v.voice, v.agent);
  }
  out.push({ check: "voices", ok: !shared.length, finding: shared.length ? `Two agents share a voice: ${shared.join("; ")}` : `No two agents share a voice: ${AGENT_VOICES.length} agents, ${seen.size} distinct voices` });
  const bad = AGENT_VOICES.filter((v) => !KOKORO_VOICES.includes(v.voice)).map((v) => `${v.agent} (${v.voice})`);
  out.push({ check: "voices", ok: !bad.length, finding: bad.length ? `Not a Kokoro voice: ${bad.join(", ")}` : "Every voice is a real Kokoro 82M voice" });
  // Every line of every open case: is its speaker one the reader can voice?
  const cases = ((soc as { cases?: { id: string; state: string; thread?: { agent: string }[] }[] })?.cases ?? []).filter((c) => c.state !== "Closed");
  let lines = 0;
  const unvoiced = new Set<string>();
  for (const c of cases)
    for (const t of c.thread ?? []) {
      lines++;
      const a = (ALIAS[t.agent.replace(/ agent$/, "")] ?? t.agent.replace(/ agent$/, ""));
      if (!names.has(a)) unvoiced.add(t.agent);
    }
  out.push({
    check: "voices",
    ok: !unvoiced.size,
    finding: unvoiced.size ? `Open case lines by ${[...unvoiced].join(", ")} have no voice of their own` : `All ${lines} lines on ${cases.length} open cases have a speaker with a voice`,
  });
  const vf = voiceFile as { engine?: string } | null;
  const wantPaid = (VOICE_PROVIDER as VoiceProvider) === "elevenlabs";
  const paid = /^ElevenLabs/i.test(vf?.engine ?? "");
  out.push({
    check: "voices",
    ok: wantPaid ? paid : !paid && /kokoro/i.test(vf?.engine ?? ""),
    finding: !vf?.engine ? "voice.json has no engine set yet" : paid !== wantPaid ? `voice.json says ${vf.engine} but the switch is set to ${VOICE_PROVIDER}` : `Voice engine: ${vf.engine}`,
  });
  // The ElevenLabs slots: one per agent, and no two agents on the same voice there either.
  const ids = AGENT_VOICES.map((v) => [v.agent, ELEVEN_VOICE_IDS[v.key]] as const);
  const noSlot = AGENT_VOICES.filter((v) => !(v.key in ELEVEN_VOICE_IDS)).map((v) => v.agent);
  const filled = ids.filter(([, id]) => id);
  const dupIds = filled.filter(([, id], i) => filled.findIndex(([, j]) => j === id) !== i).map(([a]) => a);
  const emptyWhenOn = wantPaid ? ids.filter(([, id]) => !id).map(([a]) => a) : [];
  out.push({
    check: "voices",
    ok: !noSlot.length && !dupIds.length && !emptyWhenOn.length,
    finding: noSlot.length ? `No ElevenLabs slot for ${noSlot.join(", ")}`
      : dupIds.length ? `ElevenLabs voice id shared by ${dupIds.join(", ")} and another agent`
      : emptyWhenOn.length ? `ElevenLabs is switched on but ${emptyWhenOn.join(", ")} has no voice id`
      : `ElevenLabs slot ready for all ${ids.length} agents (${filled.length} filled, switch set to ${VOICE_PROVIDER})`,
  });
  return out;
}

/** A line split into sentences, short ones kept with the next, for sentence by sentence voicing. */
export function chunks(line: string): string[] {
  const out: string[] = [];
  for (const s of String(line ?? "").split(/(?<=[.!?])\s+(?=[A-Z0-9"'])/)) {
    const t = s.trim();
    if (!t) continue;
    if (out.length && out[out.length - 1].length < 40) out[out.length - 1] += ` ${t}`;
    else out.push(t);
  }
  return out.length ? out : [line];
}

/** The key a pre-made clip is stored under: the voice, its speed and the words as said. */
export function clipKey(who: string, part: string, provider?: VoiceProvider): string {
  const v = voiceOf(who);
  const p = provider ?? (ELEVEN_LIVE[v.key] ? "elevenlabs" : VOICE_PROVIDER);
  if (p === "elevenlabs") return `eleven:${ELEVEN_LIVE[v.key] || ELEVEN_VOICE_IDS[v.key] || ""}|${ELEVEN_MODEL}|${elevenSpoken(part)}`;
  return `${v.voice}|${v.speed}|${spoken(part)}`;
}

/** Where to look for a sentence's clip, best first: the agent's ElevenLabs clip, then the agent's open
 * source clip, and for the narrator, until his own clips exist, Thandi's open source clip. */
export function clipKeys(who: string, part: string): string[] {
  const v = voiceOf(who);
  const keys = [clipKey(who, part)];
  if (ELEVEN_LIVE[v.key]) keys.push(clipKey(who, part, "kokoro"));
  if (v.key === NARRATOR.key) keys.push(clipKey("Thandi", part, "kokoro"));
  return [...new Set(keys)];
}

export type ClipJob = { key: string; agent: string; voice: string; speed: number; lang: string; text: string; provider: VoiceProvider; eleven_id: string };

type Case = { id: string; title: string; state: string; severity?: string; thread?: { agent: string; text: string }[] };

// An attack, a breach or a scam outranks other cyber news (an appointment, a report) for the intro.
const CYBER_TOP = /\b(fraud\w*|cyber\w*|hack\w*|breach\w*|ransomware|malware|data leak\w*|leak(?:ed|s)?|phishing|exploit(?!ation)\w*|vulnerab\w*|scam\w*|spyware|infostealer|ddos|sim swap\w*|popia|information regulator|inforeg|stolen data|data)\b/i;
const CRIME = /\b(sexual|exploitation|killer|killed|murder\w*|rape\w*|stabb\w*|shot dead|shooting|life sentence|assault\w*)\b/i;
const INCIDENT = /\b(breach|hack|hacked|hackers?|attack|cyberattack|ransomware|malware|leak|leaked|exploit|scam|fraud|stolen|outage|phishing)\b/i;
type IntroCase = Case & { lane?: string; opened_at?: string; updated_at?: string };
type NewsItem = { title?: string; outlet?: string; published?: string; sa?: boolean };

/** Today's top story, for the line in the middle of Thandi's intro (Ike, 22 Dec: "today's top story
 * is always today's top story"). The most serious open cyber case if one is critical; otherwise the
 * newest cyber story of the last 24 hours, South African stories first; otherwise the most serious
 * open case. Said in plain words, from the case title, which already follows the naming rule. */
export function introStory(soc: unknown, news: unknown, now = Date.now()): string {
  const s = (soc ?? {}) as { cases?: IntroCase[] };
  const open = (s.cases ?? []).filter((c) => c.state !== "Closed" && c.lane !== "fraud");
  const newest = (a: IntroCase, b: IntroCase) => +new Date(b.updated_at ?? b.opened_at ?? 0) - +new Date(a.updated_at ?? a.opened_at ?? 0);
  const plain = (title: string) => {
    const t = title.replace(/\s+/g, " ").trim().replace(/[.!]+$/, "");
    const flaw = t.match(/^(.+?) under active exploitation/i);
    if (flaw) return `criminals breaking into ${flaw[1]} through a weak spot that many organisations have not fixed yet`;
    const wave = t.match(/listed addresses in (.+)$/i);
    if (wave) return `a wave of computer attacks coming from ${wave[1]}`;
    return t.charAt(0).toLowerCase() + t.slice(1);
  };
  const critical = open.filter((c) => c.severity === "critical").sort(newest)[0];
  if (critical) return `Right now, the biggest story is ${plain(critical.title)}.`;
  const items = ((news as { items?: NewsItem[] } | null)?.items ?? [])
    // Only a cyber story can be the top story: a murder trial that mentions fraud led the intro on 23 Dec.
    // South African stories only (Ike, 29 Dec: SA only; on 30 Dec a Malta bank led the intro).
    .filter((x) => x.title && x.published && x.sa && now - +new Date(x.published) < 864e5 && CYBER_TOP.test(x.title) && !CRIME.test(x.title))
    .sort((a, b) => Number(!!b.sa) - Number(!!a.sa) || Number(INCIDENT.test(b.title!)) - Number(INCIDENT.test(a.title!)) || +new Date(b.published!) - +new Date(a.published!));
  const top = items[0];
  // News search titles end in " - outlet" or " - outlet.co.za": the outlet is said already.
  if (top) return `Today's top story, from ${top.outlet ?? "the news"}: ${top.title!.replace(/\s+/g, " ").trim().replace(/\s+-\s+[\w.&' ]+$/, "").replace(/[.!]+$/, "")}.`;
  const high = open.filter((c) => c.severity === "high").sort(newest)[0];
  if (high) return `Right now, the biggest story is ${plain(high.title)}.`;
  return "Right now, the desk is quiet, and that is good news.";
}

/** Every line worth pre-making, most urgent first: the SOC Lead line, the critical and high
 * cases, Thandi's explanations, then every other open case, each with the "Next case" line the
 * reader says when it moves on. */
export function voiceLines(soc: unknown, guide: (string | { agent: string; text: string })[], news?: unknown): { agent: string; text: string }[] {
  const s = (soc ?? {}) as { lead?: { text?: string }; cases?: Case[] };
  const open = (s.cases ?? []).filter((c) => c.state !== "Closed");
  const rank = (c: Case) => (c.severity === "critical" ? 0 : c.severity === "high" ? 1 : 2);
  // The same per-case stories the desk reads aloud (narrate.ts), with the same wording per case.
  const scripts = caseScripts(open as never);
  const out: { agent: string; text: string }[] = [];
  // Today's top story in the welcome comes first, so the newest story is never long without a clip.
  if (news !== undefined) out.push({ agent: NARRATOR.agent, text: introStory(soc, news) });
  if (s.lead?.text) out.push({ agent: "Thandi", text: s.lead.text });
  const caseLines = (c: Case) => {
    out.push({ agent: "Thandi", text: `Next, case ${c.id}.` });
    for (const t of scripts.get(c.id) ?? []) out.push({ agent: t.agent, text: t.text });
  };
  for (const c of open.filter((c) => rank(c) < 2)) caseLines(c);
  for (const g of guide) out.push(typeof g === "string" ? { agent: "Thandi", text: g } : g);
  for (const c of open.filter((c) => rank(c) === 2)) caseLines(c);
  return out;
}

/** The lines as clips to make: one per sentence chunk and voice, no repeats. */
export function clipJobs(lines: { agent: string; text: string }[]): ClipJob[] {
  const seen = new Set<string>();
  const out: ClipJob[] = [];
  for (const l of lines)
    for (const part of chunks(l.text)) {
      const v = voiceOf(l.agent);
      if (!spoken(part)) continue;
      // The open source clip is always made: it plays while the ElevenLabs clip waits its turn.
      const key = clipKey(l.agent, part, VOICE_PROVIDER);
      if (!seen.has(key)) {
        seen.add(key);
        out.push({
          key, agent: v.agent, voice: v.voice, speed: v.speed, lang: v.voice.startsWith("b") ? "en-gb" : "en-us", text: spoken(part),
          provider: VOICE_PROVIDER, eleven_id: ELEVEN_VOICE_IDS[v.key] ?? "",
        });
      }
      const id = ELEVEN_LIVE[v.key];
      const ek = id ? clipKey(l.agent, part, "elevenlabs") : "";
      if (id && !seen.has(ek)) {
        seen.add(ek);
        out.push({ key: ek, agent: v.agent, voice: v.voice, speed: 1, lang: "en", text: elevenSpoken(part), provider: "elevenlabs", eleven_id: id });
      }
    }
  return out;
}

/**
 * Ike's rule: every open case plays in recorded voices (no device voice). For each open case, are
 * all of its spoken lines in the clip list? A case with missing clips plays partly silent until the
 * clip maker runs, so Themba checks this on every run and names the cases.
 */
export function caseVoiceCoverage(soc: unknown, voiceFile: unknown): { cases: number; complete: number; missing: { id: string; lines: number; of: number }[] } {
  const s = (soc ?? {}) as { cases?: Case[] };
  const open = (s.cases ?? []).filter((c) => c.state !== "Closed");
  const have = new Set(Object.keys(((voiceFile ?? {}) as { clips?: Record<string, string> }).clips ?? {}));
  const scripts = caseScripts(open as never);
  const missing: { id: string; lines: number; of: number }[] = [];
  for (const c of open) {
    const lines = [{ agent: "Thandi", text: `Next, case ${c.id}.` }, ...(scripts.get(c.id) ?? []).map((t) => ({ agent: t.agent, text: t.text }))];
    const jobs = clipJobs(lines);
    const gone = jobs.filter((j) => !have.has(j.key)).length;
    if (gone) missing.push({ id: c.id, lines: gone, of: jobs.length });
  }
  return { cases: open.length, complete: open.length - missing.length, missing };
}

/**
 * Themba's play-through (2 Jan: the intro stopped halfway and cases went quiet on Ike's phone while
 * 51 lines waited for a recording). The narration in the order a visitor hears it: the intro's top
 * story, then each open case from its opening line to its last. Each line carries its clip file if
 * one is recorded, so the help desk can fetch every clip and say where playback would stop.
 */
export function narrationPlan(soc: unknown, voiceFile: unknown): { part: string; agent: string; key: string; file: string | null; words: number }[][] {
  const v = (voiceFile ?? {}) as { clips?: Record<string, string>; intro_story?: string };
  const clips = v.clips ?? {};
  const open = (((soc ?? {}) as { cases?: Case[] }).cases ?? []).filter((c) => c.state !== "Closed");
  const scripts = caseScripts(open as never);
  const runs: { agent: string; text: string }[][] = [];
  if (v.intro_story) runs.push([{ agent: "Narrator", text: v.intro_story }]);
  for (const c of open) runs.push([{ agent: "Thandi", text: `Next, case ${c.id}.` }, ...(scripts.get(c.id) ?? []).map((t) => ({ agent: t.agent, text: t.text }))]);
  return runs.map((lines) => clipJobs(lines).filter((j) => j.provider !== "elevenlabs").map((j) => ({ part: j.text, agent: j.agent, key: j.key, file: clips[j.key] ?? null, words: j.text.split(/\s+/).length })));
}

/** Themba's short lines while he fixes something (Ike, 30 Dec: varied, reassuring, never the same twice in a row). */
export const THEMBA_QUIPS = [
  "Don't worry, your data won't get lost.",
  "Just tightening things up.",
  "Won't be long, then it's sorted.",
  "Keep reading, I've got this.",
  "Almost there, hang tight.",
  "This one's a quick fix.",
  "Making sure the news keeps flowing.",
  "Eish, who wired this? Sorting it now.",
  "Fresh news coming right up.",
  "Nothing broken that I can't fix.",
];

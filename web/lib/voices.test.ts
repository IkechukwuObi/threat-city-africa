import { describe, expect, it } from 'vitest';
import { AGENT_VOICES, ELEVEN_VOICE_IDS, KOKORO_VOICES, LEXICON_IPA, SA_LEXICON, VOICE_PROVIDER, checkVoices, chunks, clipKey, spoken, voiceOf } from './voices';
import { PLAN } from './agents';

describe('agent voices', () => {
  it('gives every agent on the plan its own real Kokoro voice', () => {
    const agents = [...new Set(PLAN.map((p) => p.agent))];
    for (const a of agents) expect(AGENT_VOICES.some((v) => v.agent === a)).toBe(true);
    expect(new Set(AGENT_VOICES.map((v) => v.voice)).size).toBe(AGENT_VOICES.length);
    for (const v of AGENT_VOICES) expect(KOKORO_VOICES).toContain(v.voice);
  });
  it('finds a voice by name, roster key or old name', () => {
    expect(voiceOf('Kagiso').voice).toBe('am_michael');
    expect(voiceOf('sentinel').agent).toBe('Kagiso');
    expect(voiceOf('Lungisa agent').agent).toBe('Johan');
  });
  it('reads the desk shorthand aloud and drops links', () => {
    const s = spoken("Apply the vendor's fix for CVE-2026-152070 as published at https://a.example/x and https://b.example/y. Case TC-20261218-069 is at L2.");
    expect(s).toBe("Apply the vendor's fix for C V E 2026, 152070. Case 69 is at Level 2.");
    expect(spoken('The SOC lead, from CISA KEV.')).toBe('The sock lead, from See-eye-ess-eh K E V.');
  });
  it('flags an open case line whose speaker has no voice', () => {
    const soc = { cases: [{ id: 'c', state: 'Triaged', thread: [{ agent: 'Thandi' }, { agent: 'Nobody' }] }] };
    const f = checkVoices(['Thandi'], soc, { engine: 'Kokoro 82M' });
    expect(f.find((x) => /no voice of their own/.test(x.finding))?.ok).toBe(false);
    expect(checkVoices(['Thandi'], { cases: [] }, { engine: 'Kokoro 82M' }).every((x) => x.ok)).toBe(true);
  });
});

describe('sentence chunks', () => {
  it('splits a long line by sentence and keeps short ones together', async () => {
    const { chunks } = await import('./voice');
    expect(chunks('Scored 88. Case opened from a new finding on the CISA list today. It stays high.')).toEqual(['Scored 88. Case opened from a new finding on the CISA list today.', 'It stays high.']);
    expect(chunks('One line only')).toEqual(['One line only']);
  });
});

// Kokoro 82M's sound set (kokoro-onnx tokenizer vocab).
const KOKORO_SOUNDS = new Set([..." !\"(),.:;?AIOQSTWYabcdefhijklmnopqrstuvwxyzæçðøŋœɐɑɒɔɕɖəɚɛɜɟɡɣɤɥɨɪɯɰɲɳɴɸɹɻɽɾʁʂʃʈʊʋʌʎʒʔʝʣʤʥʦʧʨʰʲˈˌː̃βθχᵊᵝᵻ—“”…→↓↗↘ꭧ"]);

describe("South African pronunciation", () => {
  it("never lets two agents share a voice", () => {
    const ids = AGENT_VOICES.map((v) => v.voice);
    expect(new Set(ids).size).toBe(ids.length);
    const f = checkVoices(AGENT_VOICES.map((v) => v.agent), { cases: [] }, { engine: "Kokoro 82M" });
    expect(f.find((x) => x.finding.startsWith("No two agents share a voice"))?.ok).toBe(true);
  });
  it("respells names, places and words the way South Africans say them", () => {
    expect(spoken("Michelle and Themba checked Gqeberha, eThekwini and Gauteng.")).toBe("Michelle and Tem-bah checked Gheh-beh-rha, Eh-teh-kweenee and Howteng.");
    expect(spoken("An Absa and Capitec lure in KwaZulu-Natal")).toBe("An Absah and Cappitek lure in Kwah-Zooloo Natahl");
    expect(spoken("Thandi")).toBe("Tahn-dee");
  });
  it("gives every agent name a lexicon entry", () => {
    const words = new Set(SA_LEXICON.map((l) => l.word));
    const missing = AGENT_VOICES.map((v) => v.agent).filter((a) => !words.has(a) && !["Sarah"].includes(a));
    expect(missing).toEqual([]);
  });
  it("uses only sounds Kokoro can make, and one respelling per word", () => {
    for (const l of SA_LEXICON) for (const ch of l.ipa) expect(KOKORO_SOUNDS.has(ch), `${l.word}: ${ch}`).toBe(true);
    const says = SA_LEXICON.map((l) => l.say);
    expect(new Set(says).size).toBe(says.length);
    expect(Object.keys(LEXICON_IPA).length).toBe(says.length);
  });
});

describe("ElevenLabs slot", () => {
  it("has one empty slot per agent and stays on Kokoro", () => {
    expect(VOICE_PROVIDER).toBe("kokoro");
    for (const v of AGENT_VOICES) expect(ELEVEN_VOICE_IDS[v.key]).toBe("");
    const f = checkVoices(AGENT_VOICES.map((v) => v.agent), { cases: [] }, { engine: "Kokoro 82M" });
    expect(f.find((x) => x.finding.startsWith("ElevenLabs slot ready for all 16"))?.ok).toBe(true);
  });
  it("keys clips by provider so a switch makes fresh clips", () => {
    expect(clipKey("Thandi", "Hello.", "kokoro")).not.toBe(clipKey("Thandi", "Hello.", "elevenlabs"));
  });
});

import { introStory } from "./voices";
describe("intro story", () => {
  const now = Date.parse("2026-12-22T16:00:00Z");
  const news = { items: [
    { title: "Ramaphosa appoints a new chair", outlet: "TechCentral", published: "2026-12-22T12:00:00Z", sa: true },
    { title: "Malware baked into Android firmware spreading on cheap devices", outlet: "TechCentral", published: "2026-12-22T10:00:00Z", sa: true },
    { title: "USPS confirms cyberattack", outlet: "The Record", published: "2026-12-22T15:00:00Z", sa: false },
  ] };
  it("leads with an open critical case, in plain words", () => {
    const soc = { cases: [{ id: "a", title: "Acronis Backup under active exploitation, 2 flaws", state: "Investigating", severity: "critical" }] };
    expect(introStory(soc, news, now)).toBe("Right now, the biggest story is criminals breaking into Acronis Backup through a weak spot that many organisations have not fixed yet.");
  });
  it("otherwise takes today's South African attack story, never a stale one or a fraud lane case", () => {
    const soc = { cases: [{ id: "f", title: "Bribery claims", state: "New", severity: "critical", lane: "fraud" }] };
    expect(introStory(soc, news, now)).toBe("Today's top story, from TechCentral: Malware baked into Android firmware spreading on cheap devices.");
    expect(introStory({ cases: [] }, news, now + 2 * 864e5)).toBe("Right now, the desk is quiet, and that is good news.");
  });
});

describe("intro story title", () => {
  it("drops the outlet a news search adds to the end of a title", () => {
    const news = { items: [{ title: "Absa fraud warning - businesstech.co.za", outlet: "BusinessTech", published: "2026-12-23T05:00:00Z", sa: true }] };
    expect(introStory({ cases: [] }, news, Date.parse("2026-12-23T09:00:00Z"))).toBe("Today's top story, from BusinessTech: Absa fraud warning.");
  });
});

// Ike, 23 Dec: "I taught you how to say these names and you're still saying them wrong." A line with no
// recorded clip is read from its plain respelling, so each respelling is pinned to the one that
// scripts/check_pronunciation.py heard as the right sound. Change one only after that script passes.
describe("names Ike taught keep their checked respellings", () => {
  const checked: [string, string][] = [
    ["Thandi", "Tahn-dee"], ["Themba", "Tem-bah"], ["Palesa", "Bah-leh-sah"], ["Lerato", "Leh-rah-toh"],
    ["Sipho", "See-po"], ["Kagiso", "Ka-ghee-so"], ["Bongani", "Bawn-gah-nee"], ["Mandla", "Mahnd-lah"],
    ["Tumelo", "Too-meh-loh"], ["Zanele", "Zah-neh-leh"], ["Johan", "Yo-hahn"], ["AI", "Eh-eye"], ["CISA", "See-eye-ess-eh"],
  ];
  for (const [name, say] of checked) it(`${name} is said ${say}`, () => expect(spoken(`Thanks, ${name}.`)).toBe(`Thanks, ${say}.`));
  it("no raw name survives in a spoken line", () => {
    const line = spoken("Thandi, Lerato and Themba checked it; Palesa, Sipho, Kagiso, Bongani, Mandla and Tumelo agreed with the AI read.");
    expect(line).not.toMatch(/\b(Thandi|Themba|Palesa|Lerato|Sipho|Kagiso|Bongani|Mandla|Tumelo|AI)\b/);
  });
});

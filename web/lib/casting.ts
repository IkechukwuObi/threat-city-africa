// Voice casting rule (Ike, 22 and 24 Dec): Black South African names get Black South African voices,
// white names get white South African voices, each matching the agent's gender, and no two agents share
// a voice. Thandi must never sound white. The narrator (the guide voice that is not a named agent) is
// a Black South African male. This table is the rule in code: the ElevenLabs ids in voices.ts come
// from here, the render refuses a cast that breaks it, and Themba's check flags any break.

export type Heritage = "black" | "white";
export type Gender = "female" | "male";
/** A voice in Ike's ElevenLabs library, with how ElevenLabs itself describes it. */
export type ElevenVoice = { id: string; name: string; heritage: Heritage; gender: Gender; described: string };

/** The South African voices in Ike's ElevenLabs library (read 24 Dec), as their descriptions say. */
export const SA_VOICES: ElevenVoice[] = [
  { id: "Cry1BNi5ZXg9kqcNvHJM", name: "Sebotsa", heritage: "black", gender: "male", described: "warm South African male, natural Sesotho accent" },
  { id: "kfeWp1Lrq1l9xBqSCE0c", name: "Senzokhaya", heritage: "black", gender: "male", described: "smooth, confident, distinctly South African male" },
  { id: "4bSnEy0K5TXdv7EEYf9t", name: "Joseph", heritage: "black", gender: "male", described: "clear, vibrant African male accent" },
  { id: "Tar3VOTqUrIW205XlnAi", name: "Sekou (raspy)", heritage: "black", gender: "male", described: "deep, raspy South African male" },
  { id: "YPtbPhafrxFTDAeaPP4w", name: "Sekou (rich)", heritage: "black", gender: "male", described: "deep, rich South African male" },
  { id: "13SMxgZX6Y3GVlBXWTE8", name: "Jade", heritage: "black", gender: "female", described: "young African female, conversational" },
  { id: "M4LD0oQR3qzTWe6AcPso", name: "Violah", heritage: "black", gender: "female", described: "deep, calm African female" },
  { id: "8B4Pfz8BwZh0sAFOespj", name: "Ira Queen", heritage: "black", gender: "female", described: "middle-aged African lady, narrator" },
  { id: "Y5DBfC9OXFsodBOHrchq", name: "Faithful", heritage: "white", gender: "male", described: "South African male, natural Afrikaans accent" },
  { id: "Hh6qV44EDLMN7luK65n0", name: "Alan", heritage: "white", gender: "male", described: "South African male" },
  { id: "nV2afREa5mKDMAIpqMu0", name: "Annabel", heritage: "white", gender: "female", described: "white South African female from Pretoria" },
  { id: "sVA93IA0GbmJsFel9ltt", name: "Positiva", heritage: "white", gender: "female", described: "neutral South African accent, softly British" },
];

/** Each agent's heritage and gender (Ike's list, 22 Dec), and the voice cast for them. An empty voice
 * means the library has no voice left that fits: one has to be added from the ElevenLabs Voice Library. */
export const CAST: { agent: string; key: string; heritage: Heritage; gender: Gender; voice: string }[] = [
  { agent: "Narrator", key: "narrator", heritage: "black", gender: "male", voice: "Cry1BNi5ZXg9kqcNvHJM" },
  { agent: "Thandi", key: "anchor", heritage: "black", gender: "female", voice: "13SMxgZX6Y3GVlBXWTE8" },
  { agent: "Lerato", key: "lookout", heritage: "black", gender: "female", voice: "M4LD0oQR3qzTWe6AcPso" },
  { agent: "Palesa", key: "editor", heritage: "black", gender: "female", voice: "8B4Pfz8BwZh0sAFOespj" },
  { agent: "Zanele", key: "custodian", heritage: "black", gender: "female", voice: "" },
  { agent: "Themba", key: "helpdesk", heritage: "black", gender: "male", voice: "kfeWp1Lrq1l9xBqSCE0c" },
  { agent: "Kagiso", key: "sentinel", heritage: "black", gender: "male", voice: "4bSnEy0K5TXdv7EEYf9t" },
  { agent: "Mandla", key: "skeptic", heritage: "black", gender: "male", voice: "Tar3VOTqUrIW205XlnAi" },
  { agent: "Bongani", key: "tracker", heritage: "black", gender: "male", voice: "YPtbPhafrxFTDAeaPP4w" },
  { agent: "Sipho", key: "harvester", heritage: "black", gender: "male", voice: "" },
  { agent: "Tumelo", key: "health", heritage: "black", gender: "male", voice: "" },
  { agent: "Johan", key: "marshal", heritage: "white", gender: "male", voice: "Y5DBfC9OXFsodBOHrchq" },
  { agent: "Pieter", key: "translator", heritage: "white", gender: "male", voice: "Hh6qV44EDLMN7luK65n0" },
  { agent: "Riaan", key: "cartographer", heritage: "white", gender: "male", voice: "" },
  { agent: "Craig", key: "seismograph", heritage: "white", gender: "male", voice: "" },
  { agent: "Michelle", key: "profiler", heritage: "white", gender: "female", voice: "nV2afREa5mKDMAIpqMu0" },
  { agent: "Sarah", key: "auditor", heritage: "white", gender: "female", voice: "sVA93IA0GbmJsFel9ltt" },
];

/** Every break of the casting rule, in plain words; empty when the cast holds. */
export function castingProblems(cast = CAST, voices = SA_VOICES): string[] {
  const out: string[] = [];
  const byId = new Map(voices.map((v) => [v.id, v]));
  const seen = new Map<string, string>();
  for (const c of cast) {
    if (!c.voice) { out.push(`${c.agent} has no voice yet: needs a ${c.heritage === "black" ? "Black" : "white"} South African ${c.gender} voice`); continue; }
    const v = byId.get(c.voice);
    if (!v) { out.push(`${c.agent}'s voice is not one of the South African voices in the library`); continue; }
    if (v.heritage !== c.heritage) out.push(`${c.agent} is cast with ${v.name}, a ${v.heritage} voice, but needs a ${c.heritage} voice`);
    if (v.gender !== c.gender) out.push(`${c.agent} is cast with ${v.name}, a ${v.gender} voice, but needs a ${c.gender} voice`);
    if (seen.has(c.voice)) out.push(`${c.agent} and ${seen.get(c.voice)} share ${v.name}`);
    seen.set(c.voice, c.agent);
  }
  return out;
}

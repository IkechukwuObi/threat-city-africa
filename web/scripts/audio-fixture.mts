// Builds a voice.json for the audio check from the clips in web/public/clips, the same way the
// voice-render function does (same line list, same keys), using the data files given.
// Usage: npx tsx scripts/audio-fixture.mts SOC NEWS OUT
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { clipJobs, introStory, voiceLines } from "../lib/voices.ts";
import { guideLines } from "../lib/agents.ts";

const [socPath, newsPath, out] = process.argv.slice(2);
const soc = JSON.parse(readFileSync(socPath, "utf8"));
const news = JSON.parse(readFileSync(newsPath, "utf8"));
const guide = guideLines(readFileSync(new URL("../lib/guide.ts", import.meta.url), "utf8"));
const have = new Set((JSON.parse(readFileSync(new URL("../public/clips/manifest.json", import.meta.url), "utf8")).files ?? []) as string[]);
const clips: Record<string, string> = {};
let missing = 0;
for (const j of clipJobs(voiceLines(soc, guide, news))) {
  const f = `${createHash("sha256").update(j.key).digest("hex").slice(0, 16)}.mp3`;
  if (have.has(f)) clips[j.key] = f; else missing++;
}
writeFileSync(out, JSON.stringify({ audio_ref: "site", clips, intro_story: introStory(soc, news) }));
console.log(`${Object.keys(clips).length} clips, ${missing} lines with no clip`);

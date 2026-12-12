/**
 * Lists every line the briefing desk can speak for the current data, so the pipeline can
 * pre-render them as audio. Uses the same script functions as the site, so the text matches.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { headlineEvents } from '../lib/events';
import { GREETINGS, analysisScript, briefingPlaces, cardScript, introScript, outroScript, storyScript } from '../lib/narration';
import type { Events, Latest } from '../lib/types';

const pub = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const read = <T>(p: string): T => JSON.parse(readFileSync(join(pub, p), 'utf8')) as T;

const events = read<Events>('data/events.json');
const latest = read<Latest>('data/latest.json');
const at = new Date(events.generated_at);
const head = headlineEvents(events);

// The anchor reads headlines and cards; Martin reads the analysis.
const lines = new Map<string, { text: string; voice: 'anchor' | 'analyst' }>();
const add = (xs: string[], voice: 'anchor' | 'analyst' = 'anchor') =>
  xs.forEach((x) => x.trim() && lines.set(`${voice}|${x.trim()}`, { text: x.trim(), voice }));
const places = briefingPlaces(events.events);
for (const g of GREETINGS) add(introScript(latest, head.length, at, g, places));
head.forEach((e, i) => add(storyScript(e, i + 1, at)));
head.forEach((e) => add(analysisScript(e), 'analyst'));
add(outroScript());
events.events.forEach((e) => add(cardScript(e, at)));

mkdirSync(join(pub, 'audio'), { recursive: true });
writeFileSync(join(pub, 'audio', 'lines.json'), JSON.stringify([...lines.values()], null, 1));
console.log(`${lines.size} briefing lines`);

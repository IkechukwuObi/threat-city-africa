/**
 * Lists every line the briefing desk can speak for the current data, so the pipeline can
 * pre-render them as audio. Uses the same script functions as the site, so the text matches.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { headlineEvents } from '../lib/events';
import { GREETINGS, briefingPlaces, cardScript, introScript, outroScript, storyScript } from '../lib/narration';
import type { Events, Latest } from '../lib/types';

const pub = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const read = <T>(p: string): T => JSON.parse(readFileSync(join(pub, p), 'utf8')) as T;

const events = read<Events>('data/events.json');
const latest = read<Latest>('data/latest.json');
const at = new Date(events.generated_at);
const head = headlineEvents(events);

const lines = new Set<string>();
const add = (xs: string[]) => xs.forEach((x) => x.trim() && lines.add(x.trim()));
const places = briefingPlaces(events.events);
for (const g of GREETINGS) add(introScript(latest, head.length, at, g, places));
head.forEach((e, i) => add(storyScript(e, i + 1, at)));
add(outroScript());
events.events.forEach((e) => add(cardScript(e, at)));

mkdirSync(join(pub, 'audio'), { recursive: true });
writeFileSync(join(pub, 'audio', 'lines.json'), JSON.stringify([...lines], null, 1));
console.log(`${lines.size} briefing lines`);

/**
 * The live desk voices: every agent on the desk has its own open source voice (lib/voices.ts),
 * made on the visitor's device by Kokoro 82M (lib/tts.ts). If the device cannot run the model,
 * the browser's own voice reads the line, with the caption on screen either way. Nothing plays
 * until the visitor presses play or taps to hear a part explained.
 */
import { getLive } from './live';
import { isMade, synth, ttsState, ttsSupported } from './tts';
import { chunks, clipKeys, spoken as spokenText } from './voices';
export { chunks };


/** An agent id from the desk roster, such as 'anchor' or 'sentinel'. */
export type Voice = string;
export type Cue =
  | string
  | { text: string; voice: Voice; agent?: string; cite?: { label: string; url: string }; notes?: string[]; anyVoice?: boolean; quick?: boolean };

/** For the device voice fallback: which South African voice suits each agent, and its pitch. */
const PROFILE: Record<string, { za: 'female' | 'male'; pitch: number; rate: number }> = {
  anchor: { za: 'female', pitch: 1.02, rate: 1 },
  lookout: { za: 'female', pitch: 1.12, rate: 1.06 },
  harvester: { za: 'male', pitch: 1.06, rate: 1 },
  translator: { za: 'male', pitch: 0.94, rate: 0.98 },
  cartographer: { za: 'male', pitch: 0.9, rate: 0.96 },
  seismograph: { za: 'male', pitch: 0.82, rate: 0.95 },
  profiler: { za: 'female', pitch: 0.86, rate: 0.97 },
  sentinel: { za: 'male', pitch: 1, rate: 1.04 },
  custodian: { za: 'female', pitch: 1.04, rate: 0.98 },
  tracker: { za: 'male', pitch: 1.1, rate: 1.02 },
  marshal: { za: 'male', pitch: 0.94, rate: 1 },
  auditor: { za: 'female', pitch: 0.97, rate: 0.98 },
  analyst: { za: 'male', pitch: 0.9, rate: 1 },
};
const profile = (v: Voice) => PROFILE[v] ?? PROFILE.anchor;

const cueText = (c: Cue) => (typeof c === 'string' ? c : c.text);
const cueVoice = (c: Cue): Voice => (typeof c === 'string' ? 'anchor' : c.voice);
const cueAgent = (c: Cue): string | undefined => (typeof c === 'string' ? undefined : c.agent);

// A case being read is the top priority: Thandi's hover explanations wait while it plays.
let caseReading = false;
/** Mark a case read as playing or finished. Hover explanations are skipped while it plays. */
let busy = false;

export function setCaseReading(on: boolean) {
  caseReading = on;
}
export function isCaseReading(): boolean {
  return caseReading;
}

let chosen: SpeechSynthesisVoice | null = null;
let run = 0;
let player: HTMLAudioElement | null = null;

// Pre-made clips: Kokoro on GitHub's runners voices every case line and explanation ahead of
// time, so a phone plays a small file instead of making the line itself. voice.json maps each
// clip key (voice, speed, words) to its file in web/public/clips, served by the site.
let clips: Map<string, string> = new Map();
let clipRef: string | null = null;
// Clips kept in Supabase Storage by Thandi's clip recorder, and where they are served from.
let stored: Set<string> = new Set();
let storedBase = '';
let clipsLoading: Promise<void> | null = null;
let introLine = '';
// Whether the line just finished was really heard (a clip or the voice model played), so the next line
// can follow at once instead of waiting out the reading time of a caption (Ike, 23 Dec: the gaps
// between sentences and between agents were too long).
let lastPlayed = false;
const CLIP_HOST = 'https://cdn.jsdelivr.net/gh/IkechukwuObi/threat-city-africa@';
// The only place stored clips may come from: this project's public clips bucket.
const STORED_BASE = 'https://zrzcjwnqibgowgodeimx.supabase.co/storage/v1/object/public/clips/';

/** Fetch the list of pre-made clips once a visit (and again after ten minutes). */
let clipsAt = 0;
export function loadClips(): Promise<void> {
  if (clipsLoading && Date.now() - clipsAt < 600000) return clipsLoading;
  clipsAt = Date.now();
  clipsLoading = getLive<{ clips?: Record<string, string>; audio_ref?: string | null; intro_story?: string; stored?: string[]; stored_base?: string }>('/data/voice.json', 'voice.json')
    .then((v) => {
      introLine = typeof v?.intro_story === 'string' ? v.intro_story : '';
      clipRef = v?.audio_ref === 'site' || (v?.audio_ref && /^[a-f0-9]{40}$/.test(v.audio_ref)) ? v.audio_ref : null;
      clips = new Map(Object.entries(v?.clips ?? {}).filter(([, f]) => /^[a-f0-9]{16}\.mp3$/.test(f)));
      storedBase = v?.stored_base === STORED_BASE ? STORED_BASE : '';
      stored = new Set(storedBase ? (v?.stored ?? []).filter((f) => /^[a-f0-9]{16}\.mp3$/.test(f)) : []);
    })
    .catch(() => undefined);
  return clipsLoading;
}

/** Today's top story for Thandi's intro, as the voice step wrote it (and listed it for a clip). */
export function introStoryLine(): string {
  return introLine;
}

/** Whether a line can play in its agent's own voice right now: every sentence has a clip, or the
 * voice model is already loaded on this device. */
export function playableNow(text: string, who: string): boolean {
  return chunks(text).every((p) => !!clipFor(p, who)) || (ttsSupported() && ttsState().state === 'ready');
}

/** The pre-made clip for a sentence in an agent's voice, if there is one. */
export function clipFor(part: string, who: string): string | null {
  const f = clipKeys(who, part).map((k) => clips.get(k)).find(Boolean);
  if (!f) return null;
  if (stored.has(f)) return `${storedBase}${f}`;
  if (!clipRef) return null;
  // "site": the clips are served by the site itself, from web/public/clips.
  return clipRef === 'site' ? `/clips/${f}` : `${CLIP_HOST}${clipRef}/clips/${f}`;
}

/** How many pre-made clips there are, for the voice test. */
export function clipCount(): number {
  return clipRef || stored.size ? clips.size : 0;
}

/** Recorded clips already fetched into memory, so a line starts the moment it is asked for, with no
 * request to the site in between (Ike, 30 Dec: a long pause before a case starts, and longer ones
 * between agents, on his phone). */
const warmed = new Map<string, Promise<string>>();
/** Clips already in memory, by their address: these start at once. */
const ready = new Map<string, string>();
/** Clips whose download has begun. */
const started = new Set<string>();
/** Clips wait their turn and are fetched two at a time, in the order they will be spoken, so on a slow
 * phone the first lines arrive first instead of every clip of the standup sharing the line at once
 * (Ike, 30 Dec: long gaps in the standup on another phone). */
const fetchQueue: { url: string; go: () => void }[] = [];
let fetching = 0;
const FETCH_AT_ONCE = 2;
function pump() {
  while (fetching < FETCH_AT_ONCE && fetchQueue.length) {
    const job = fetchQueue.shift()!;
    fetching++;
    job.go();
  }
}
function warm(url: string, first = false): Promise<string> {
  let w = warmed.get(url);
  if (w) {
    // Asked for again ahead of its place: move it to the front of the queue.
    if (first) {
      const at = fetchQueue.findIndex((j) => j.url === url);
      if (at > 0) fetchQueue.unshift(...fetchQueue.splice(at, 1));
    }
    return w;
  }
  w = new Promise<string>((resolve) => {
    const go = () => {
      started.add(url);
      return fetch(url)
        .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
        .then((b) => {
          const u = URL.createObjectURL(b);
          ready.set(url, u);
          resolve(u);
        })
        .catch(() => {
          warmed.delete(url);
          resolve(url);
        })
        .finally(() => {
          fetching--;
          pump();
        });
    };
    if (first) fetchQueue.unshift({ url, go });
    else fetchQueue.push({ url, go });
    pump();
  });
  warmed.set(url, w);
  return w;
}
/** The address to play a clip from now: the copy in memory if it has arrived, else the clip itself,
 * which the phone streams and starts after its first few kilobytes rather than waiting for all of it. */
function playable(url: string): Promise<string> {
  const have = ready.get(url);
  if (have) return Promise.resolve(have);
  // Already on its way: the rest of it is quicker than starting again.
  const w = warmed.get(url);
  if (w && started.has(url)) return w;
  // Not started: take it out of the queue and let the player stream it, so one download serves it.
  const at = fetchQueue.findIndex((j) => j.url === url);
  if (at >= 0) {
    fetchQueue.splice(at, 1);
    warmed.delete(url);
  }
  return Promise.resolve(url);
}
/** A line that had no recording and was shown as a caption only: counted, so the gap is seen. */
let lastSkipped = false;

function report(message: string) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('tc-report', { detail: message }));
}

/** Use the open source voices unless this device has shown it cannot run them. */
function useModel(): boolean {
  return ttsSupported() && ttsState().state !== 'failed';
}

function audio(): HTMLAudioElement {
  if (!player) {
    player = new Audio();
    player.preload = 'auto';
    // Clips can come from Supabase Storage; asking for them with CORS keeps the sound usable by the
    // audio check (scripts/audio-check.cjs), which records what this player plays.
    player.crossOrigin = 'anonymous';
  }
  return player;
}

export function speechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
}

/** A South African English voice if the device has one, then a British male voice, then any English. */
export function pickVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const en = voices.filter((v) => v.lang?.toLowerCase().startsWith('en'));
  const by = (test: (v: SpeechSynthesisVoice) => boolean) => en.find(test) ?? null;
  return (
    by((v) => v.lang.toLowerCase() === 'en-za') ??
    by((v) => /google uk english male|daniel|ryan|arthur|george|oliver|thomas/i.test(v.name)) ??
    by((v) => v.lang.toLowerCase() === 'en-gb') ??
    by((v) => /natural|neural|premium|enhanced/i.test(v.name)) ??
    en[0] ??
    null
  );
}

/** The device's South African English voice that suits the agent (Luke or Leah in Edge, for example). */
export function southAfricanVoice(voices: SpeechSynthesisVoice[], voice: Voice = 'sentinel'): SpeechSynthesisVoice | null {
  const za = voices.filter((v) => v.lang?.toLowerCase().replace('_', '-') === 'en-za');
  const male = za.find((v) => /luke|\bmale|man\b/i.test(v.name) && !/female/i.test(v.name));
  const female = za.find((v) => /leah|female|woman/i.test(v.name));
  return (profile(voice).za === 'male' ? male : female) ?? za[0] ?? null;
}

/** The nicest English voice on this device for the agent: a South African one, then the neural
 * "Natural" voices Edge and Windows ship, then Google's, then whatever English voice there is. */
export function bestVoice(voices: SpeechSynthesisVoice[], gender: 'female' | 'male'): SpeechSynthesisVoice | null {
  const female = /female|zira|hazel|susan|libby|sonia|natasha|aria|jenny|leah|emma|michelle|ana\b|clara|maisie|olivia|samantha|karen|moira|tessa|fiona/i;
  const male = /\bmale|david|mark\b|george|ryan|thomas|guy\b|christopher|eric|roger|steffan|luke|liam|brian|andrew|davis|daniel|oliver|arthur/i;
  let best: SpeechSynthesisVoice | null = null;
  let top = -1;
  for (const v of voices) {
    const lang = (v.lang ?? '').toLowerCase().replace('_', '-');
    if (!lang.startsWith('en')) continue;
    let sc = 0;
    if (lang === 'en-za') sc += 100;
    else if (lang === 'en-gb' || lang === 'en-au' || lang === 'en-ie') sc += 12;
    else if (lang === 'en-us') sc += 6;
    if (/natural|neural|online|premium|enhanced/i.test(v.name)) sc += 60;
    if (/google/i.test(v.name)) sc += 25;
    if (/espeak|compact/i.test(v.name)) sc -= 40;
    const isFemale = female.test(v.name) && !/\bmale\b/i.test(v.name.replace(/female/i, ''));
    const isMale = male.test(v.name) && !isFemale;
    if (gender === 'female' ? isFemale : isMale) sc += 30;
    if (sc > top) {
      top = sc;
      best = v;
    }
  }
  return best;
}

function zaNow(voice: Voice): SpeechSynthesisVoice | null {
  return speechSupported() ? southAfricanVoice(window.speechSynthesis.getVoices(), voice) : null;
}

function ensureVoice() {
  if (!speechSupported()) return;
  if (!chosen) chosen = pickVoice(window.speechSynthesis.getVoices());
}

if (typeof window !== 'undefined' && speechSupported()) {
  window.speechSynthesis.onvoiceschanged = () => {
    chosen = pickVoice(window.speechSynthesis.getVoices());
  };
}

/** Stop the narration. With a token, only stop if that run is still the one playing, so one
 * part of the page cannot cut off narration that another part started. */
export function stopSpeaking(token?: number) {
  if (token !== undefined && token !== run) return;
  run++;
  busy = false;
  if (speechSupported()) window.speechSynthesis.cancel();
  if (player) {
    player.pause();
    player.onended = null;
    player.onerror = null;
  }
}

/** The narration can play if either recorded clips or the browser voice are available. */
export function narrationSupported(): boolean {
  return typeof window !== 'undefined' && ('Audio' in window || speechSupported());
}

/** Longest a line should take, so a browser that never reports the end cannot stall the briefing. */
export function lineBudgetMs(line: string): number {
  const words = line.trim().split(/\s+/).length;
  return 4000 + words * 650;
}

/** On a page whose lines change every day (the standup), a line with no pre-made clip is read at
 * once by the device's own voice instead of waiting for the open source model to download. */
let deviceFirst = false;
export function setDeviceFirst(on: boolean) {
  deviceFirst = on;
}

function speakOne(cue: Cue, mine: number, begin: () => void, onEnd: () => void) {
  const line = cueText(cue);
  const voice = cueVoice(cue);
  const who = cueAgent(cue) ?? voice;
  let finished = false;
  let started = false;
  const onStart = () => {
    if (started) return;
    started = true;
    begin();
  };
  let guard: number | undefined;
  function finish() {
    if (finished) return;
    finished = true;
    clearTimeout(guard);
    if (mine !== run) return;
    onStart();
    onEnd();
  }
  // The open source voice: a pre-made clip when there is one, else made on the device, then
  // played on the shared player, a sentence at a time.
  const parts = chunks(line);
  const premade = parts.map((p) => clipFor(p, who));
  // A phone never waits for the 90 MB model: a line with no recorded clip is passed over at once, with
  // its caption, so the tour, the standup and the case read-outs carry on without a silence (Ike, 30 Dec).
  const quick = deviceFirst || (typeof cue === 'object' && !!cue.quick) || onPhone();
  if (premade[0] || (useModel() && !(quick && ttsState().state !== 'ready'))) {
    const modelOk = useModel() && !(quick && ttsState().state !== 'ready');
    if (modelOk) parts.forEach((p, i) => !premade[i] && synth(p, who).catch(() => undefined));
    let gaveUp = false;
    // Only a line that must be made on the device can keep the listener waiting.
    const loading = ttsState().state !== 'ready';
    const wait = premade[0]
      ? undefined
      : window.setTimeout(() => {
          if (mine !== run || finished) return;
          gaveUp = true;
          report(`Voice check: a ${who} line took too long to make on this device`);
          device(line, voice, mine, onStart, finish);
        // A line with no recorded clip waits for the voice model to finish loading on this device (a
        // phone can take a minute the first time), so the line is spoken late rather than skipped. A
        // 6 second wait (23 Dec) skipped every unrecorded line on phones, and cases went silent.
        // On a phone the 90 MB model can take minutes to arrive, which left long silences in the tour,
        // the welcome and the standup (Ike, 30 Dec). A phone waits a few seconds, then moves on.
        }, loading ? (onPhone() ? 8000 : 90000) : onPhone() ? 12000 : 30000);
    // Show the caption while the line is made, if it is not ready at once.
    const early = window.setTimeout(() => mine === run && onStart(), premade[0] || isMade(parts[0], who) ? 1500 : 600);
    let k = 0;
    const playPart = () => {
      if (mine !== run || finished || gaveUp) return;
      if (k >= parts.length) return finish();
      const i = k++;
      const part = parts[i];
      const src: Promise<string> = premade[i]
        ? playable(premade[i] as string)
        : modelOk
          ? synth(part, who)
          : Promise.reject(new Error('no clip and no model'));
      src
        .then((url) => {
          clearTimeout(wait);
          clearTimeout(early);
          if (mine !== run || finished || gaveUp) return;
          const a = audio();
          let retried = false;
          a.onended = () => {
            clearTimeout(guard);
            playPart();
          };
          a.onerror = () => {
            // A pre-made clip that will not load: make it on the device instead, if it can.
            if (premade[i] && !retried && useModel()) {
              retried = true;
              synth(part, who)
                .then((u) => {
                  a.src = u;
                  return a.play();
                })
                .catch(() => finish());
              return;
            }
            report(`Voice check: a ${who} line would not play`);
            finish();
          };
          a.onloadedmetadata = () => {
            clearTimeout(guard);
            guard = window.setTimeout(finish, (isFinite(a.duration) ? a.duration * 1000 : lineBudgetMs(part)) + 30000);
          };
          a.src = url;
          a.currentTime = 0;
          a.muted = false;
          onStart();
          clearTimeout(guard);
          guard = window.setTimeout(finish, lineBudgetMs(part) + 30000);
          a.play().then(() => { lastPlayed = true; }).catch(() => (i === 0 ? device(line, voice, mine, onStart, finish) : finish()));
        })
        .catch(() => {
          clearTimeout(wait);
          clearTimeout(early);
          if (mine !== run || finished || gaveUp) return;
          // The first sentence failed: the device voice reads the whole line. Later: move on.
          if (i === 0) device(line, voice, mine, onStart, finish);
          else if (quick) device(parts.slice(i).join(' '), voice, mine, () => undefined, finish);
          else finish();
        });
    };
    playPart();
    return;
  }
  guard = window.setTimeout(() => finish(), lineBudgetMs(line));
  device(line, voice, mine, onStart, finish);
}

const NEVER_DEVICE_VOICE = true;
/** Whether this device should fetch the 90 MB voice model ahead of time. Never on a phone or tablet,
 * a slow or data saving connection, or a low memory device: the download fought the recorded clips
 * for the line, and the standup and cases lagged on a phone that had not visited before (Ike, 30 Dec). */
export function modelWorthFetching(): boolean {
  if (typeof navigator === 'undefined' || onPhone()) return false;
  const c = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (c?.saveData || (c?.effectiveType && c.effectiveType !== '4g')) return false;
  const mem = (navigator as { deviceMemory?: number }).deviceMemory;
  return !(mem && mem < 4);
}

/** The browser's own voice, for a device that cannot run the model. Switched off: see device(). */
/** A phone or tablet: a touch screen with no fine pointer. */
function onPhone(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(pointer: coarse)').matches && !window.matchMedia('(any-pointer: fine)').matches;
}

function device(line: string, voice: Voice, mine: number, onStart: () => void, finish: () => void) {
  // Ike's rule: one voice everywhere. The phone's own voice sounds nothing like the recorded
  // Kokoro voices, so it is never used: a line with no clip and no model is skipped quietly,
  // after the time it would take to read it, so captions and the queue still move on.
  if (NEVER_DEVICE_VOICE || !speechSupported()) {
    onStart();
    lastSkipped = true;
    report(`Voice check: a line had no recording yet and was shown as a caption: ${line.slice(0, 90)}`);
    // A short beat only: a long silent hold read as the voice stalling (Ike, 30 Dec).
    setTimeout(finish, 900);
    return;
  }
  ensureVoice();
  const u = new SpeechSynthesisUtterance(spokenText(line));
  const za = zaNow(voice);
  const v = za ?? bestVoice(window.speechSynthesis.getVoices(), profile(voice).za) ?? chosen;
  if (v) {
    u.voice = v;
    u.lang = v.lang;
  } else {
    u.lang = 'en-ZA';
  }
  u.pitch = profile(voice).pitch;
  u.rate = Math.min(1, profile(voice).rate) * 0.97;
  u.onstart = () => mine === run && onStart();
  u.onend = finish;
  u.onerror = finish;
  // Chrome drops the end of long lines now and then: never let one line hold the queue.
  window.setTimeout(finish, lineBudgetMs(line) + 2000);
  window.speechSynthesis.speak(u);
}

/** Play lines one after another, recorded clip first, browser voice as the fallback.
 * Returns a token that stopSpeaking(token) can use to stop only this run. */
/** How many lines ahead of the one playing are made or fetched. */
const LOOKAHEAD = 4;

export function speakLines(
  lines: Cue[],
  onLine: (line: string, voice: Voice, agent?: string, cue?: Cue) => void,
  onDone: () => void,
): number {
  stopSpeaking();
  const mine = ++run;
  const queue = lines.filter((l) => cueText(l).trim());
  if (!queue.length) {
    onDone();
    return mine;
  }
  busy = true;
  const finished = onDone;
  onDone = () => {
    if (mine === run) busy = false;
    finished();
  };
  loadClips().then(() => {
    let i = 0;
    const next = () => {
      if (mine !== run) return;
      if (i >= queue.length) {
        onDone();
        return;
      }
      const cue = queue[i++];
      // Make the next few lines while this one plays, so the voice engine never sits idle between
      // lines (Ike, 29 Dec: gaps of seconds one time and minutes the next). Before, only the very next
      // line was made, so the engine waited while each line played and every unrecorded line started late.
      // Four lines ahead keeps the queue short enough that Stop still frees the engine quickly.
      const ahead: string[] = [];
      for (const after of queue.slice(i, i + LOOKAHEAD))
        for (const p of chunks(cueText(after))) {
          const who = cueAgent(after) ?? cueVoice(after);
          const c = clipFor(p, who);
          if (c) ahead.push(c);
          else if (useModel() && modelWorthFetching()) synth(p, who).catch(() => undefined);
        }
      for (const u of [...ahead].reverse()) void warm(u, true);
      // If the voice fails or ends at once, hold the caption long enough to read (about 180 words a minute).
      let shown = Date.now();
      const words = cueText(cue).split(/\s+/).length;
      const hold = Math.max(1800, words * 330);
      lastPlayed = false;
      lastSkipped = false;
      speakOne(
        cue,
        mine,
        () => {
          shown = Date.now();
          onLine(cueText(cue), cueVoice(cue), cueAgent(cue), cue);
        },
        () => setTimeout(next, lastPlayed ? 120 : lastSkipped ? 150 : Math.max(260, hold - (Date.now() - shown))),
      );
    };
    next();
  });
  return mine;
}

/** Make the first lines of a case ahead of time, once the model is already on this device. */
export function preloadCues(cues: Cue[]) {
  if (typeof window === 'undefined') return;
  loadClips().then(() => {
    // The newest request is what the visitor is about to hear, so its clips go to the front of the
    // queue, in the order they will be spoken, ahead of anything asked for earlier on the page.
    const urls: string[] = [];
    for (const c of cues)
      for (const p of chunks(cueText(c))) {
        const who = cueAgent(c) ?? cueVoice(c);
        const url = clipFor(p, who);
        if (url) urls.push(url);
        else if (ttsState().state === 'ready') synth(p, who).catch(() => undefined);
      }
    for (const u of [...urls].reverse()) void warm(u, true);
  });
}

/** Call inside the click that turns narration on: some phones only allow speech that starts from a tap. */
let unlocked = false;
/** A twentieth of a second of silence: played inside the first tap so phones let later lines play. */
const SILENT = 'data:audio/wav;base64,UklGRrQBAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YZABAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA';
let unlocking = false;

export function unlockSpeech() {
  // Fetch the pre-made clip list; the model itself loads only if a line has no clip.
  loadClips();
  // Phones only let audio play from a tap, so the shared player is started inside one. It counts
  // as unlocked only once that play really started: a call from a timer (a press and hold) fails on
  // iPhones and must not stop the next real tap from unlocking it.
  if (unlocked || unlocking) return;
  try {
    const a = audio();
    if (a.src && a.src !== SILENT && !a.paused) {
      unlocked = true; // a line is already playing, so the player is unlocked
      window.dispatchEvent(new Event('tc-voice-unlocked'));
    } else {
      unlocking = true;
      const before = a.src;
      a.muted = true;
      a.src = SILENT;
      a.play()
        .then(() => {
          unlocked = true;
          window.dispatchEvent(new Event('tc-voice-unlocked'));
        })
        .catch(() => undefined)
        .finally(() => {
          unlocking = false;
          // A line that started meanwhile has its own source: leave it playing.
          if (a.src === SILENT || a.src === before) a.pause();
          a.muted = false;
        });
    }
  } catch {
    /* no audio element */
  }
  if (!speechSupported()) return;
  ensureVoice();
  const u = new SpeechSynthesisUtterance(' ');
  u.volume = 0;
  window.speechSynthesis.speak(u);
}

/** Unlock the voice on the first real tap, click or key anywhere on the page, so a press and hold
 * (which fires from a timer) and lines read after it can play on phones. */
export function armSpeechUnlock(): () => void {
  if (typeof document === 'undefined') return () => undefined;
  const events = ['touchend', 'pointerup', 'click', 'keydown'] as const;
  const on = () => {
    unlockSpeech();
    if (unlocked) off();
  };
  const off = () => events.forEach((e) => document.removeEventListener(e, on, true));
  events.forEach((e) => document.addEventListener(e, on, true));
  return off;
}

/** True while any narration is playing on this page. */
export function isSpeaking(): boolean {
  return busy;
}

/** True once a tap has unlocked the voice on this page. */
export function speechUnlocked(): boolean {
  return unlocked;
}

/** A short news sting made from three tones, played once when narration is switched on. */
export function playSting(): Promise<void> {
  return new Promise((resolve) => {
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      const notes = [
        { f: 587.33, t: 0 },
        { f: 880, t: 0.16 },
        { f: 739.99, t: 0.32 },
        { f: 1174.66, t: 0.5 },
      ];
      const master = ctx.createGain();
      master.gain.value = 0.18;
      master.connect(ctx.destination);
      for (const n of notes) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine';
        o.frequency.value = n.f;
        g.gain.setValueAtTime(0, ctx.currentTime + n.t);
        g.gain.linearRampToValueAtTime(1, ctx.currentTime + n.t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + n.t + 0.55);
        o.connect(g).connect(master);
        o.start(ctx.currentTime + n.t);
        o.stop(ctx.currentTime + n.t + 0.6);
      }
      setTimeout(() => {
        ctx.close().catch(() => undefined);
        resolve();
      }, 1250);
    } catch {
      resolve();
    }
  });
}

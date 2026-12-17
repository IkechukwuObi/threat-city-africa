/**
 * The live desk voices: every agent on the desk has its own voice. Lines play as clips
 * pre-rendered by the pipeline.
 * When those clips are not South African English and the device has a South African voice (for
 * example Microsoft Leah or Luke in Edge), the device voice is used instead. A line with no clip
 * uses the device's South African voice if it has one; otherwise the caption shows and nothing
 * plays, so the desk never speaks with an American or British voice. Nothing plays until the
 * visitor presses play.
 */
import { getLive } from './live';

/** An agent id from the desk roster, such as 'anchor' or 'sentinel'. */
export type Voice = string;
export type Cue =
  | string
  | { text: string; voice: Voice; agent?: string; cite?: { label: string; url: string }; notes?: string[]; anyVoice?: boolean };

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

// A case being read is the top priority: Izwi's hover explanations wait while it plays.
let caseReading = false;
/** Mark a case read as playing or finished. Hover explanations are skipped while it plays. */
export function setCaseReading(on: boolean) {
  caseReading = on;
}
export function isCaseReading(): boolean {
  return caseReading;
}

let chosen: SpeechSynthesisVoice | null = null;
let run = 0;
let clips: Map<string, string> | null = null;
// Same text, any agent's clip: a recorded South African line beats the device's own voice.
let anyClip: Map<string, string> = new Map();
let clipAccent = 'en-gb';
let clipsLoading: Promise<void> | null = null;
let audioRef: string | null = null;
type Manifest = { clips?: Record<string, string | Record<string, string>>; accent?: string; audio_ref?: string };
let player: HTMLAudioElement | null = null;

/** Fetch the clip manifest once. */
// ElevenLabs clips, voiced on Supabase (voice.json): agent voice and text to the clip's public URL.
let eleven: Map<string, string> = new Map();
const ELEVEN_HOST = 'https://zrzcjwnqibgowgodeimx.supabase.co/storage/v1/object/public/voice/';

export function loadClips(): Promise<void> {
  if (clipsLoading) return clipsLoading;
  // ElevenLabs first; the pre-rendered free clips and the browser's voice are the fallback.
  // While the ElevenLabs voices are paused (until go live), its clips are not played and the
  // free voices carry the narration: pre-rendered Leah, Luke and Kokoro clips, else the browser's voice.
  const elevenLoading = getLive<{ clips?: Record<string, string>; paused?: boolean }>('/data/voice.json', 'voice.json')
    .then((v) => {
      eleven = v?.paused
        ? new Map()
        : new Map(Object.entries(v?.clips ?? {}).filter(([, url]) => url.startsWith(ELEVEN_HOST) && url.endsWith('.mp3')));
    })
    .catch(() => undefined);
  clipsLoading = getLive<Manifest>('/audio/manifest.json', 'audio_manifest.json')
    .catch(() => null)
    .then((m: Manifest | null) => {
      clips = new Map();
      // Clips live on the audio branch; this commit of it is served by a public CDN, so a line
      // voiced after the last deploy still plays.
      audioRef = m?.audio_ref && /^[a-f0-9]{40}$/.test(m.audio_ref) ? m.audio_ref : null;
      clipAccent = (m?.accent ?? 'en-gb').toLowerCase();
      for (const [k, v] of Object.entries(m?.clips ?? {})) {
        // new manifests group clips by voice; older ones were a flat list for one voice
        if (typeof v === 'string') clips.set(`anchor|${k}`, v);
        else
          for (const [text, name] of Object.entries(v)) {
            clips.set(`${k}|${text}`, name);
            if (!anyClip.has(text)) anyClip.set(text, name);
          }
      }
    })
    .catch(() => {
      clips = new Map();
    });
  clipsLoading = Promise.all([clipsLoading, elevenLoading]).then(() => undefined);
  return clipsLoading;
}

export function clipFor(line: string, voice: Voice = 'anchor'): string | null {
  const el = eleven.get(`${voice}|${line.trim()}`);
  if (el) return el;
  const name =
    clips?.get(`${voice}|${line.trim()}`) ?? clips?.get(`anchor|${line.trim()}`) ?? anyClip.get(line.trim());
  if (!name || !/^[a-f0-9]{16}\.mp3$/.test(name)) return null;
  return audioRef ? `https://cdn.jsdelivr.net/gh/IkechukwuObi/threat-city-africa@${audioRef}/${name}` : `/audio/${name}`;
}

function audio(): HTMLAudioElement {
  if (!player) {
    player = new Audio();
    player.preload = 'auto';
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

function speakOne(cue: Cue, mine: number, begin: () => void, onEnd: () => void) {
  const line = cueText(cue);
  const voice = cueVoice(cue);
  let finished = false;
  let started = false;
  // A voice that fails before it starts still shows its caption.
  const onStart = () => {
    if (started) return;
    started = true;
    begin();
  };
  // Some browsers drop the end event (long Web Speech lines in Chrome, a stalled clip); move on anyway.
  const guard = window.setTimeout(() => finish(), lineBudgetMs(line));
  function finish() {
    if (finished) return;
    finished = true;
    clearTimeout(guard);
    if (mine !== run) return;
    onStart();
    onEnd();
  }
  const clip = clipFor(line, voice);
  // Recorded South African clips (or a mix) always play; British only clips give way to a South
  // African device voice when there is one.
  // ElevenLabs clips always play: they are the paid, primary voice.
  const za = clip && (clip.startsWith(ELEVEN_HOST) || clipAccent !== 'en-gb') ? null : zaNow(voice);
  const src = za ? null : clip;
  if (src) {
    const a = audio();
    a.onended = finish;
    // If the CDN copy fails, try the copy built into the site before staying quiet.
    let retried = false;
    a.onerror = () => {
      if (!retried && src.startsWith('https://cdn.jsdelivr.net/')) {
        retried = true;
        a.src = `/audio/${src.split('/').pop()}`;
        a.play().catch(finish);
        return;
      }
      finish();
    };
    a.src = src;
    a.currentTime = 0;
    a.muted = false;
    onStart();
    a.play().catch(finish);
    return;
  }
  // No recorded clip and no South African voice on this device: show the line and stay quiet,
  // never an American or British voice. The guide is the one exception (anyVoice) until her
  // clips are recorded, so she is never silent.
  if (!speechSupported()) {
    onStart();
    setTimeout(finish, Math.max(1800, line.split(/\s+/).length * 330));
    return;
  }
  ensureVoice();
  const u = new SpeechSynthesisUtterance(line);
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
  window.speechSynthesis.speak(u);
}

/** Play lines one after another, recorded clip first, browser voice as the fallback.
 * Returns a token that stopSpeaking(token) can use to stop only this run. */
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
  loadClips().then(() => {
    let i = 0;
    const next = () => {
      if (mine !== run) return;
      if (i >= queue.length) {
        onDone();
        return;
      }
      const cue = queue[i++];
      // warm the next clip so there is no gap between lines
      const after = queue[i] && clipFor(cueText(queue[i]), cueVoice(queue[i]));
      if (after) fetch(after).catch(() => undefined);
      // If the voice fails or ends at once, hold the caption long enough to read (about 180 words a minute).
      let shown = Date.now();
      const words = cueText(cue).split(/\s+/).length;
      const hold = Math.max(1800, words * 330);
      speakOne(
        cue,
        mine,
        () => {
          shown = Date.now();
          onLine(cueText(cue), cueVoice(cue), cueAgent(cue), cue);
        },
        () => setTimeout(next, Math.max(260, hold - (Date.now() - shown))),
      );
    };
    next();
  });
  return mine;
}

/** Warm the audio for the first lines of a briefing, so it starts the moment play is pressed. */
const warmed = new Set<string>();
export function preloadCues(cues: Cue[]) {
  if (typeof window === 'undefined') return;
  loadClips().then(() => {
    for (const c of cues) {
      const url = clipFor(cueText(c), cueVoice(c));
      if (!url || warmed.has(url)) continue;
      warmed.add(url);
      fetch(url).catch(() => undefined);
    }
  });
}

/** Call inside the click that turns narration on: some phones only allow speech that starts from a tap. */
let unlocked = false;
export function unlockSpeech() {
  loadClips();
  // Only once per page, and never while a line is about to play: the silent priming used to pause
  // the shared player just after a hover line started on it, so hover explanations stayed quiet.
  if (unlocked) return;
  unlocked = true;
  try {
    // phones only let audio play from a tap, so start the shared player inside it
    const a = audio();
    const before = a.src;
    a.muted = true;
    a.play()
      .catch(() => undefined)
      .finally(() => {
        // A line that started meanwhile has its own source: leave it playing.
        if (a.src === before) a.pause();
        a.muted = false;
      });
  } catch {
    /* no audio element */
  }
  if (!speechSupported()) return;
  ensureVoice();
  const u = new SpeechSynthesisUtterance(' ');
  u.volume = 0;
  window.speechSynthesis.speak(u);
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

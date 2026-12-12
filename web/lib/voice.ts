/**
 * The live desk voice. When the device has a South African English voice (for example Microsoft
 * Luke or Leah on Windows and Edge), Martin speaks with it, because no open voice model offers a
 * South African accent yet. Otherwise lines play as clips pre-rendered by the pipeline with an
 * open voice model, and a line with no clip falls back to the browser's own speech engine.
 * Nothing plays until the visitor presses the narration button.
 */

let chosen: SpeechSynthesisVoice | null = null;
let run = 0;
let clips: Map<string, string> | null = null;
let clipsLoading: Promise<void> | null = null;
let player: HTMLAudioElement | null = null;

/** Fetch the clip manifest once. */
export function loadClips(): Promise<void> {
  if (clipsLoading) return clipsLoading;
  clipsLoading = fetch('/audio/manifest.json', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((m: { clips?: Record<string, string> } | null) => {
      clips = new Map(Object.entries(m?.clips ?? {}));
    })
    .catch(() => {
      clips = new Map();
    });
  return clipsLoading;
}

export function clipFor(line: string): string | null {
  const name = clips?.get(line.trim());
  return name && /^[a-f0-9]{16}\.mp3$/.test(name) ? `/audio/${name}` : null;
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

/** The device's South African English voice, a male one first since Martin presents. */
export function southAfricanVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const za = voices.filter((v) => v.lang?.toLowerCase().replace('_', '-') === 'en-za');
  return za.find((v) => /luke|\bmale|man\b/i.test(v.name) && !/female/i.test(v.name)) ?? za[0] ?? null;
}

function zaNow(): SpeechSynthesisVoice | null {
  return speechSupported() ? southAfricanVoice(window.speechSynthesis.getVoices()) : null;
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

export function stopSpeaking() {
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

function speakOne(line: string, mine: number, onStart: () => void, onEnd: () => void) {
  const za = zaNow();
  if (za) chosen = za;
  const src = za ? null : clipFor(line);
  if (src) {
    const a = audio();
    a.onended = () => mine === run && onEnd();
    a.onerror = () => mine === run && onEnd();
    a.src = src;
    a.currentTime = 0;
    onStart();
    a.play().catch(() => mine === run && onEnd());
    return;
  }
  if (!speechSupported()) {
    onStart();
    setTimeout(() => mine === run && onEnd(), 2400);
    return;
  }
  ensureVoice();
  const u = new SpeechSynthesisUtterance(line);
  if (chosen) {
    u.voice = chosen;
    u.lang = chosen.lang;
  } else {
    u.lang = 'en-ZA';
  }
  u.pitch = za ? 1 : 0.95;
  u.onstart = () => mine === run && onStart();
  u.onend = () => mine === run && onEnd();
  u.onerror = () => mine === run && onEnd();
  window.speechSynthesis.speak(u);
}

/** Play lines one after another, recorded clip first, browser voice as the fallback. */
export function speakLines(lines: string[], onLine: (line: string) => void, onDone: () => void) {
  stopSpeaking();
  const mine = ++run;
  const queue = lines.filter((l) => l.trim());
  if (!queue.length) {
    onDone();
    return;
  }
  loadClips().then(() => {
    let i = 0;
    const next = () => {
      if (mine !== run) return;
      if (i >= queue.length) {
        onDone();
        return;
      }
      const line = queue[i++];
      // warm the next clip so there is no gap between lines
      const after = queue[i] && clipFor(queue[i]);
      if (after) fetch(after).catch(() => undefined);
      speakOne(line, mine, () => onLine(line), () => setTimeout(next, 260));
    };
    next();
  });
}

/** Call inside the click that turns narration on: some phones only allow speech that starts from a tap. */
export function unlockSpeech() {
  loadClips();
  try {
    // phones only let audio play from a tap, so start the shared player inside it
    const a = audio();
    a.muted = true;
    a.play()
      .catch(() => undefined)
      .finally(() => {
        a.pause();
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

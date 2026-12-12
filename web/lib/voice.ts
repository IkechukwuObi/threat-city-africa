/**
 * The live desk voice. Uses the browser's own speech engine (free, runs on the visitor's device,
 * nothing sent anywhere). It only ever starts after the visitor presses the narration button.
 */

let chosen: SpeechSynthesisVoice | null = null;
let run = 0;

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
}

/**
 * Speak lines one by one (short utterances keep some browsers from cutting off).
 * onLine gets each line as it starts, for captions. onDone fires only if nothing interrupted.
 */
export function speakLines(lines: string[], onLine: (line: string) => void, onDone: () => void) {
  if (!speechSupported() || !lines.length) {
    onDone();
    return;
  }
  stopSpeaking();
  ensureVoice();
  const mine = ++run;
  const synth = window.speechSynthesis;
  lines.forEach((line, i) => {
    const u = new SpeechSynthesisUtterance(line);
    if (chosen) {
      u.voice = chosen;
      u.lang = chosen.lang;
    } else {
      u.lang = 'en-ZA';
    }
    u.rate = 1;
    u.pitch = 0.95;
    u.onstart = () => mine === run && onLine(line);
    if (i === lines.length - 1) {
      u.onend = () => mine === run && onDone();
      u.onerror = () => mine === run && onDone();
    }
    synth.speak(u);
  });
}

/** Call inside the click that turns narration on: some phones only allow speech that starts from a tap. */
export function unlockSpeech() {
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

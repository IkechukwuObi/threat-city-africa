"use client";
// Narration for the explainer page: a "Hear this page" button reads every section in the tour guide's
// voice, one after another, and each section has its own Listen button. Lines are recorded ahead by
// the voice job (lib/guide.ts EXPLAINED_LINES), so they play straight away.
import { useEffect, useState } from "react";
import { EXPLAINED_LINES } from "@/lib/guide";
import { NARRATOR } from "@/lib/voices";
import { loadClips, speakLines, stopSpeaking, unlockSpeech } from "@/lib/voice";

let playing: string | null = null;
const subs = new Set<(id: string | null) => void>();
const set = (id: string | null) => { playing = id; subs.forEach((f) => f(id)); };

function play(ids: string[]) {
  unlockSpeech();
  const lines = ids.map((id) => EXPLAINED_LINES.find((l) => l.id === id)).filter(Boolean) as { id: string; text: string }[];
  let i = 0;
  set(ids.length > 1 ? "all" : ids[0]);
  speakLines(lines.map((l) => ({ text: l.text, ...NARRATOR })), (line) => {
    const hit = lines.findIndex((l, k) => k >= i && l.text.startsWith(line.slice(0, 20)));
    if (hit >= 0) { i = hit; document.getElementById(`ex-${lines[hit].id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }); }
  }, () => set(null));
}

function usePlaying() {
  const [p, setP] = useState<string | null>(playing);
  useEffect(() => { subs.add(setP); loadClips(); return () => { subs.delete(setP); }; }, []);
  return p;
}

export function HearPage() {
  const p = usePlaying();
  const on = p === "all";
  return (
    <button type="button" className="explain-listen big" aria-pressed={on}
      onClick={() => { if (p) { stopSpeaking(); set(null); } else play(EXPLAINED_LINES.map((l) => l.id)); }}>
      {on ? "Stop" : "Hear this page"}
    </button>
  );
}

export function Listen({ id }: { id: string }) {
  const p = usePlaying();
  const on = p === id;
  return (
    <button type="button" className="explain-listen" aria-pressed={on} aria-label={on ? "Stop" : "Listen to this section"}
      onClick={() => { if (on) { stopSpeaking(); set(null); } else play([id]); }}>
      {on ? "Stop" : "Listen"}
    </button>
  );
}

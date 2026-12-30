# Thandi's clip recorder (Kokoro 82M) with Mandla's listening check

voice-render on Supabase's schedule (every 15 minutes) lists every line the site can play that has no clip yet: case read-outs, the standup, today's top story and the City brief. It sends those file names to this recorder, which makes each one with Kokoro 82M (Apache 2.0), lets Mandla hear it with Whisper base.en (mandla.py), refuses any clip that says a name wrong, says "AI" as a word, holds a long silence or stops early, and hands the rest back. voice-render stores them in the Supabase clips bucket, where the site plays them from.

## Hosting it on a free Hugging Face Space

1. Create a Space: SDK Docker, hardware CPU basic (free), visibility public.
2. Add the two files in `space/`: `Dockerfile` and `README.md`. The Dockerfile pulls this folder from the project's public repo when the Space builds.
3. Once the Space shows Running, its address is `https://<owner>-<space-name>.hf.space/`. Opening it shows `{"ok": true, ...}`.
4. In Supabase, Edge Functions, Secrets: add `CLIP_RECORDER_URL` with that address.

The recorder only makes lines that are already on the desk's public list, and only for callers holding the desk key (checked by its hash), so it cannot be used to say anything else. A free Space sleeps after two days with no calls; the 15 minute schedule keeps it awake.

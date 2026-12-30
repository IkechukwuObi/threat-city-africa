"""Runs Thandi's clip recorder (recorder/clip.py) as a small web service, for a free Hugging Face
Space. voice-render on Supabase calls it every 15 minutes with the lines still missing a clip."""
import os
import sys
import threading
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import clip  # noqa: E402


def warm() -> None:
    # Load the voices and Mandla's ears at start, so the first call from the schedule is quick.
    try:
        clip.engine()
        if clip.CHECK:
            import mandla

            mandla.recognizer()
    except Exception as e:  # the first call will try again
        print("warm-up failed:", e, flush=True)


threading.Thread(target=warm, daemon=True).start()
ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "7860"))), clip.handler).serve_forever()

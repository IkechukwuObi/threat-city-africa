# Thandi's clip recorder (Kokoro 82M), parked

It ran on Vercel as web/api/clip.py until 28 Dec 2026. The site now runs on Cloudflare as static files, which cannot run Python, and Cloudflare's build stopped on this folder's Python packages, so it lives here, outside the site. To turn it back on, host clip.py somewhere that runs Python and set CLIP_RECORDER_URL on the voice-render function.

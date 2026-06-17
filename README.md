# adforge-render — HyperFrames render service

A tiny server that turns an AdForge ad (HTML + GSAP timeline) into a **frame-accurate MP4** using [HeyGen HyperFrames](https://github.com/heygen-com/hyperframes) (Node 22 + headless Chrome + FFmpeg). AdForge calls it; the in-browser recorder stays as the no-server fallback.

> Why a server? HyperFrames renders deterministically by seeking headless Chrome frame-by-frame and encoding with FFmpeg — that can't run in a static browser app, so it needs a host that runs a container. This is that host.

## What it does

`POST /render`
- Body `{ "html": "<!doctype html>…" }` — one self-contained composition (what AdForge sends), **or**
- Body `{ "files": [{ "path": "composition/index.html", "content": "<base64>" }, …] }` — HyperFrames' native multi-file shape.
- Optional `"opts": { "fps": 30, "quality": "high" }`.
- → streams back `video/mp4`. On failure → `500` with `{ error, stderr }`.

`GET /healthz` → `ok`.

## Deploy (Railway — recommended, click-only, ~$5/mo)

The **free tier of most hosts OOMs** on headless-Chrome video (needs ~0.7–1.5 GB peak). Railway Hobby is the cheapest reliable option and the easiest for a non-developer.

1. Create a **GitHub** account → new repo `adforge-render`.
2. Upload these four files (`Dockerfile`, `package.json`, `server.mjs`, `.dockerignore`) via GitHub's **Add file → Upload files** (no local tools needed).
3. Go to **[railway.app](https://railway.app)** → sign in with GitHub → **New Project → Deploy from GitHub repo** → pick `adforge-render`. It auto-detects the Dockerfile and builds (first build ~3–5 min — it downloads chrome-headless-shell).
4. Service → **Settings → Resources**: set memory to **2 GB**. → **Settings → Networking → Generate Domain**, copy the `https://…up.railway.app` URL.
5. In **AdForge → ⚙ Settings**, paste that URL into **HyperFrames render service** and Save.
6. In the Video panel pick **HyperFrames (server) — cinematic**, click **Build video ad**. After ~30–90 s the MP4 appears.
7. Sanity check: open `https://…up.railway.app/healthz` → should print `ok`.

### Alternatives
- **Render**: has a free tier but **512 MB / 0.1 CPU OOMs** for 1080p video, and its web tier cuts idle connections at ~55 s. Use **Standard (2 GB, $25/mo)** and/or a **Background Worker** if you choose Render.
- **Fly.io**: cheapest RAM control but CLI-driven (less beginner-friendly).
- Any host that builds an OCI image from a Dockerfile will work.

## Notes / limits
- **Sync**: the MP4 streams back in the POST response. Fine for one ad at a time (AdForge's use). For multi-user concurrency, switch to an async job + poll (the `/status` route is stubbed for that).
- **Memory**: provision **≥2 GB**. A 512 MB box is silently OOM-killed mid-render.
- **Cold start**: if the service scales to zero, the first render pays container wake + Chrome launch (a few seconds).
- Pinned to `hyperframes@0.6.109`. HyperFrames is pre-1.0 and moves fast — if a build breaks, check `npx hyperframes render --help` for changed flags.

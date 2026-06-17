# AdForge render service — HyperFrames (Node 22 + headless Chrome + FFmpeg).
# Modeled on HeyGen's own container pattern (gcp-cloud-run / cloudflare-template).
FROM node:22-bookworm-slim

# Shared libraries that chrome-headless-shell needs, fonts (for text rendering),
# and ffmpeg + ffprobe (HyperFrames shells out to them; not bundled by the package).
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl unzip wget xdg-utils fontconfig ffmpeg \
      fonts-liberation fonts-noto-color-emoji fonts-noto-cjk fonts-dejavu-core fonts-freefont-ttf \
      libasound2 libatk-bridge2.0-0 libatk1.0-0 libatspi2.0-0 libcairo2 libcups2 \
      libdbus-1-3 libdrm2 libgbm1 libglib2.0-0 libnspr4 libnss3 libpango-1.0-0 \
      libpangocairo-1.0-0 libx11-6 libxcb1 libxcomposite1 libxdamage1 libxext6 \
      libxfixes3 libxkbcommon0 libxrandr2 libxshmfence1 libgtk-3-0 \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install the HyperFrames CLI (pinned). FFmpeg comes from apt above.
COPY package.json ./
RUN npm install --omit=dev

# Pre-cache the chrome-headless-shell build that matches the installed Puppeteer,
# so the first render doesn't pay a slow/fragile download. Falls back to the
# Puppeteer browser installer if the CLI subcommand name differs.
RUN npx --no-install hyperframes browser ensure \
 || npx --yes @puppeteer/browsers install chrome-headless-shell

COPY server.mjs ./

# CONTAINER=true makes HyperFrames apply container-safe Chrome flags
# (--no-sandbox / --disable-dev-shm-usage), as in HeyGen's own image.
ENV NODE_ENV=production \
    CONTAINER=true \
    PORT=8080
EXPOSE 8080
CMD ["node", "server.mjs"]

# Production Dockerfile untuk Kivo Worker (FFmpeg + Edge Neural TTS + Remotion + BullMQ)
# Siap deploy 1-klik ke Railway, Render, Fly.io, atau VPS (Docker) dengan RAM >= 2-4 GB.
FROM node:22-bookworm-slim

# Instal FFmpeg, font dasar & dependensi Chromium yang dibutuhkan Remotion Renderer
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    ca-certificates \
    fonts-liberation \
    fonts-noto-core \
    libasound2 \
    libatk-bridge2.0-0 \
    libatk1.0-0 \
    libcups2 \
    libdbus-1-3 \
    libdrm2 \
    libgbm1 \
    libglib2.0-0 \
    libgtk-3-0 \
    libnspr4 \
    libnss3 \
    libpango-1.0-0 \
    libx11-6 \
    libx11-xcb1 \
    libxcb1 \
    libxcomposite1 \
    libxdamage1 \
    libxext6 \
    libxfixes3 \
    libxrandr2 \
    libxshmfence1 \
    xdg-utils \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Salin manifest workspace & lockfile terlebih dahulu untuk caching layer Docker
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/video-templates/package.json packages/video-templates/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/

# Gunakan --ignore-scripts agar preinstall msedge-tts ("npx only-allow pnpm") tidak menggagalkan build,
# sementara seluruh binary Linux x64 (sharp, esbuild, @remotion/compositor-linux-x64-gnu) tetap terpasang via optionalDependencies.
RUN npm ci --ignore-scripts

# Salin source code workspace yang dibutuhkan Worker
COPY packages/shared packages/shared
COPY packages/video-templates packages/video-templates
COPY apps/worker apps/worker

# Build shared package & worker TypeScript
RUN npm run build --workspace=@studio/shared && npm run build --workspace=@studio/worker

# Pre-bundle komposisi Remotion saat build image agar runtime container memakai 0 MB RAM untuk Webpack!
ENV REMOTION_BUNDLE_DIR=/app/remotion-bundle
RUN node apps/worker/dist/scripts/prebundle-remotion.js

# Pre-download Chrome Headless Shell dari working directory apps/worker agar cache langsung terbaca saat start (0 download ulang!)
RUN cd /app/apps/worker && node -e "import('@remotion/renderer').then((m) => m.ensureBrowser())"

ENV NODE_ENV=production
ENV TEMP_DIR=/app/temp
ENV PLAYWRIGHT_BROWSERS_PATH=/app/.playwright-browsers
ENV REMOTION_CONCURRENCY=1
ENV WORKER_CONCURRENCY=1
ENV NODE_OPTIONS="--max-old-space-size=640"

CMD ["npm", "run", "start", "--workspace=@studio/worker"]

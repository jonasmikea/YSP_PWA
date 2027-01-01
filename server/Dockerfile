FROM node:22-slim AS builder
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-slim
WORKDIR /app

# Install FFmpeg and native Python yt-dlp + curl-cffi (fast startup & low RAM on Render Free)
RUN apt-get update && \
    apt-get install -y --no-install-recommends ffmpeg python3 python3-pip ca-certificates && \
    pip3 install --no-cache-dir --break-system-packages yt-dlp curl-cffi && \
    apt-get clean && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV PORT=8787
ENV ALLOWED_ORIGINS=https://jonasmikea.github.io

COPY package.json package-lock.json* ./
RUN npm install --omit=dev
COPY --from=builder /app/dist ./dist
COPY src/ytdlp_worker.py ./dist/ytdlp_worker.py

EXPOSE 8787
CMD ["node", "dist/index.js"]

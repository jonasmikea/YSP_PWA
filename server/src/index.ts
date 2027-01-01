import cors from 'cors';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { JobManager } from './jobManager.js';
import { MediaEngine } from './mediaEngine.js';
import { SlidingWindowRateLimiter } from './rateLimit.js';
import { StreamRegistry } from './streamRegistry.js';
import { fastInspectMediaPreview } from './fastYoutube.js';
import type { InspectResponse } from './types.js';
import { assertHttpUrl } from './urlUtils.js';

const PORT = Number(process.env.PORT || 8787);
const ALLOWED_ORIGINS = (
  process.env.ALLOWED_ORIGINS ||
  'https://jonasmikea.github.io,http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173'
)
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '512kb' }));

app.use(
  cors({
    origin(origin, cb) {
      if (!origin) return cb(null, true);
      if (ALLOWED_ORIGINS.includes('*') || ALLOWED_ORIGINS.includes(origin)) {
        return cb(null, true);
      }
      return cb(new Error('Origem não permitida pelo CORS do YSP PWA.'));
    },
    methods: ['GET', 'POST', 'DELETE', 'OPTIONS']
  })
);

const engine = new MediaEngine();
engine.warmHealthCache();
const jobManager = new JobManager(engine);
const streamRegistry = new StreamRegistry();

const inspectLimiter = new SlidingWindowRateLimiter(
  Number(process.env.INSPECT_RPM || 20),
  60_000
);
const jobLimiter = new SlidingWindowRateLimiter(
  Number(process.env.JOBS_PER_10M || 8),
  10 * 60_000
);

function clientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function applyRateLimit(
  limiter: SlidingWindowRateLimiter,
  req: Request,
  res: Response
): boolean {
  const check = limiter.check(clientIp(req));
  if (!check.allowed) {
    res.setHeader('Retry-After', String(check.retryAfterSec));
    res.status(429).json({
      error: `Muitas solicitações. Aguarde ${check.retryAfterSec}s e tente novamente.`
    });
    return false;
  }
  return true;
}

function mimeForExtension(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  switch (ext) {
    case '.mp4':
      return 'video/mp4';
    case '.webm':
      return 'video/webm';
    case '.mp3':
      return 'audio/mpeg';
    case '.m4a':
      return 'audio/mp4';
    case '.opus':
      return 'audio/opus';
    case '.ogg':
      return 'audio/ogg';
    case '.wav':
      return 'audio/wav';
    case '.zip':
      return 'application/zip';
    default:
      return 'application/octet-stream';
  }
}

function streamFileWithRange(
  req: Request,
  res: Response,
  filePath: string,
  fileName: string,
  fileSizeBytes: number,
  asAttachment: boolean
): void {
  const mime = mimeForExtension(fileName);
  const encodedName = encodeURIComponent(fileName);
  const disposition = asAttachment ? 'attachment' : 'inline';
  res.setHeader('Content-Type', mime);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader(
    'Content-Disposition',
    `${disposition}; filename="${fileName.replace(/"/g, '')}"; filename*=UTF-8''${encodedName}`
  );

  const rangeHeader = req.headers.range;
  if (rangeHeader) {
    const match = rangeHeader.match(/bytes=(\d*)-(\d*)/i);
    const start = match?.[1] ? parseInt(match[1], 10) : 0;
    const end = match?.[2] ? Math.min(parseInt(match[2], 10), fileSizeBytes - 1) : fileSizeBytes - 1;
    if (start >= fileSizeBytes || end < start) {
      res.status(416).end();
      return;
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSizeBytes}`);
    res.setHeader('Content-Length', String(end - start + 1));
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.status(200);
  res.setHeader('Content-Length', String(fileSizeBytes));
  fs.createReadStream(filePath).pipe(res);
}

app.get('/healthz', (_req, res) => {
  res.status(200).json({ ok: true });
});

app.get('/api/health', (_req, res) => {
  const health = engine.getCachedHealthInfo();
  res.status(200).json({
    ok: health.ytDlpAvailable,
    version: '1.2.0',
    ...health,
    warmWorkersReady: engine.hasWarmWorkers(),
    cookiesConfigured: Boolean(engine.resolveCookiesFile()),
    limits: {
      maxConcurrentJobs: jobManager.maxConcurrentJobs,
      maxPlaylistItems: jobManager.maxPlaylistItems,
      jobTtlMinutes: Math.round(jobManager.jobTtlMs / 60_000)
    },
    queue: jobManager.getStats()
  });
});

app.get('/api/search', async (req, res) => {
  if (!applyRateLimit(inspectLimiter, req, res)) return;
  try {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const limit = Number(req.query.limit || 12);
    const items = await engine.searchYouTube(q, limit);
    res.json({ items });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Falha na busca.' });
  }
});

function attachStreamTokens(result: InspectResponse): InspectResponse {
  if (result.kind !== 'single') return result;
  const copy = { ...result };
  if (copy.directVideoStreamUrl) {
    copy.streamVideoToken = streamRegistry.register(
      copy.directVideoStreamUrl,
      'video/mp4',
      copy.title
    );
  }
  if (copy.directAudioStreamUrl) {
    copy.streamAudioToken = streamRegistry.register(
      copy.directAudioStreamUrl,
      'audio/mp4',
      copy.title
    );
  }
  return copy;
}

app.post('/api/inspect/fast', async (req, res) => {
  if (!applyRateLimit(inspectLimiter, req, res)) return;
  try {
    const rawUrl = assertHttpUrl(req.body?.url);
    const forceMode =
      req.body?.mode === 'single' || req.body?.mode === 'playlist' ? req.body.mode : undefined;
    const cached = engine.getCachedInspect(rawUrl, forceMode);
    if (cached) {
      res.json({ fast: true, full: true, data: attachStreamTokens(cached) });
      return;
    }
    const preview = await fastInspectMediaPreview(rawUrl);
    if (!preview) {
      res.json({ fast: false });
      return;
    }
    res.json({ fast: true, full: false, data: preview });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Falha ao analisar link.' });
  }
});

app.post('/api/inspect', async (req, res) => {
  if (!applyRateLimit(inspectLimiter, req, res)) return;
  try {
    const rawUrl = assertHttpUrl(req.body?.url);
    const forceMode =
      req.body?.mode === 'single' || req.body?.mode === 'playlist' ? req.body.mode : undefined;
    const result = await engine.inspect(rawUrl, forceMode);
    res.json(attachStreamTokens(result));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Falha ao analisar link.' });
  }
});

app.get('/api/stream/:token', async (req, res) => {
  const entry = streamRegistry.resolve(req.params.token);
  if (!entry) {
    res.status(404).json({ error: 'Link de streaming expirado. Analise a mídia novamente.' });
    return;
  }

  const controller = new AbortController();
  res.on('close', () => controller.abort());

  try {
    const headers: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    };
    if (typeof req.headers.range === 'string') {
      headers.Range = req.headers.range;
    }

    const upstream = await fetch(entry.upstreamUrl, {
      headers,
      redirect: 'follow',
      signal: controller.signal
    });

    if (!upstream.ok && upstream.status !== 206) {
      res.status(502).json({ error: `Falha ao abrir streaming (${upstream.status}).` });
      return;
    }

    res.status(upstream.status);
    res.setHeader('Content-Type', upstream.headers.get('content-type') || entry.mimeType);
    res.setHeader('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes');
    const contentLength = upstream.headers.get('content-length');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    const contentRange = upstream.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);
    res.setHeader('Cache-Control', 'no-store');

    if (!upstream.body) {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
    nodeStream.on('error', () => {
      if (!res.headersSent) res.status(502).end();
      else res.end();
    });
    nodeStream.pipe(res);
  } catch (err) {
    if (controller.signal.aborted) return;
    if (!res.headersSent) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Erro ao transmitir mídia.'
      });
    }
  }
});

app.post('/api/jobs', (req, res) => {
  if (!applyRateLimit(jobLimiter, req, res)) return;
  try {
    const mode = req.body?.mode === 'playlist' ? 'playlist' : 'single';
    const option = req.body?.option;
    if (!option || typeof option.formatSelector !== 'string') {
      res.status(400).json({ error: 'Formato selecionado inválido.' });
      return;
    }

    const job =
      mode === 'playlist'
        ? jobManager.createPlaylistJob({
            playlistTitle: String(req.body?.playlistTitle || 'Playlist YSP'),
            uploader: String(req.body?.uploader || 'Playlist'),
            thumbnailUrl: typeof req.body?.thumbnailUrl === 'string' ? req.body.thumbnailUrl : undefined,
            option,
            entries: Array.isArray(req.body?.entries) ? req.body.entries : []
          })
        : jobManager.createSingleJob({
            sourceUrl: assertHttpUrl(req.body?.sourceUrl),
            title: String(req.body?.title || 'Mídia YSP'),
            artist: String(req.body?.artist || 'YSP'),
            thumbnailUrl: typeof req.body?.thumbnailUrl === 'string' ? req.body.thumbnailUrl : undefined,
            durationSec: Number(req.body?.durationSec || 0),
            option
          });

    res.status(202).json(job);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Falha ao iniciar download.' });
  }
});

app.get('/api/jobs/:id', (req, res) => {
  const job = jobManager.getJob(req.params.id);
  if (!job) {
    res.status(404).json({ error: 'Download expirado ou não encontrado.' });
    return;
  }
  res.json(job);
});

app.get('/api/jobs/:id/file', (req, res) => {
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  const asAttachment = req.query.inline !== '1';
  const file = jobManager.resolveDownloadFile(req.params.id, token);
  if (!file) {
    res.status(404).json({ error: 'Arquivo expirado ou token inválido.' });
    return;
  }
  streamFileWithRange(req, res, file.filePath, file.fileName, file.fileSizeBytes, asAttachment);
});

app.get('/api/jobs/:id/tracks/:trackIndex/file', (req, res) => {
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  const idx = Number(req.params.trackIndex);
  const asAttachment = req.query.inline !== '1';
  if (!Number.isInteger(idx) || idx < 1) {
    res.status(400).json({ error: 'Índice de faixa inválido.' });
    return;
  }
  const file = jobManager.resolveDownloadFile(req.params.id, token, idx);
  if (!file) {
    res.status(404).json({ error: 'Faixa expirada ou não encontrada.' });
    return;
  }
  streamFileWithRange(req, res, file.filePath, file.fileName, file.fileSizeBytes, asAttachment);
});

app.delete('/api/jobs/:id', (req, res) => {
  const deleted = jobManager.deleteJob(req.params.id);
  res.json({ deleted });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[YSP PWA Server v1.2.0] Rodando em http://0.0.0.0:${PORT}`);
  console.log(`[YSP PWA Server] Origens CORS permitidas: ${ALLOWED_ORIGINS.join(', ')}`);
});

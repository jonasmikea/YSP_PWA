import archiver from 'archiver';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DownloadJobPublic, FormatOption, JobTrackStatus } from './types.js';
import { FormatUtils, assertHttpUrl } from './urlUtils.js';
import { MediaEngine } from './mediaEngine.js';

interface InternalTrack {
  index: number;
  title: string;
  artist: string;
  sourceUrl: string;
  durationSec: number;
  status: JobTrackStatus['status'];
  progress: number;
  statusLine: string;
  filePath?: string;
  fileName?: string;
  fileSizeBytes?: number;
  errorMessage?: string;
}

interface InternalJob {
  id: string;
  mode: 'single' | 'playlist';
  title: string;
  artist: string;
  thumbnailUrl?: string;
  option: FormatOption;
  status: DownloadJobPublic['status'];
  progress: number;
  statusLine: string;
  workRoot: string;
  outputFilePath?: string;
  fileName?: string;
  fileSizeBytes?: number;
  downloadToken: string;
  errorMessage?: string;
  tracks: InternalTrack[];
  createdAt: number;
  expiresAt: number;
}

export interface CreateSingleJobInput {
  sourceUrl: string;
  title: string;
  artist: string;
  thumbnailUrl?: string;
  durationSec?: number;
  option: FormatOption;
}

export interface CreatePlaylistJobInput {
  playlistTitle: string;
  uploader: string;
  thumbnailUrl?: string;
  option: FormatOption;
  entries: Array<{
    title: string;
    uploader: string;
    webpageUrl: string;
    durationSec?: number;
  }>;
}

export class JobManager {
  private readonly jobs = new Map<string, InternalJob>();
  private readonly pendingQueue: string[] = [];
  private activeCount = 0;
  private readonly cleanupTimer: NodeJS.Timeout;

  readonly maxConcurrentJobs: number;
  readonly maxPlaylistItems: number;
  readonly jobTtlMs: number;
  readonly tmpBaseDir: string;

  constructor(private readonly engine: MediaEngine) {
    this.maxConcurrentJobs = Math.max(1, Number(process.env.MAX_CONCURRENT_JOBS || 3));
    this.maxPlaylistItems = Math.max(1, Math.min(50, Number(process.env.MAX_PLAYLIST_ITEMS || 25)));
    this.jobTtlMs = Math.max(60_000, Number(process.env.JOB_TTL_MS || 15 * 60_000));
    this.tmpBaseDir = path.join(os.tmpdir(), 'ysp-pwa-jobs');
    fs.mkdirSync(this.tmpBaseDir, { recursive: true });

    this.cleanupTimer = setInterval(() => this.cleanupExpired(), 60_000);
    this.cleanupTimer.unref();
  }

  getStats(): { activeJobs: number; queuedJobs: number; storedJobs: number } {
    return {
      activeJobs: this.activeCount,
      queuedJobs: this.pendingQueue.length,
      storedJobs: this.jobs.size
    };
  }

  createSingleJob(input: CreateSingleJobInput): DownloadJobPublic {
    const safeUrl = assertHttpUrl(input.sourceUrl);
    const id = crypto.randomUUID();
    const now = Date.now();
    const workRoot = path.join(this.tmpBaseDir, id);
    const job: InternalJob = {
      id,
      mode: 'single',
      title: input.title || 'Mídia YSP',
      artist: input.artist || 'YSP',
      thumbnailUrl: input.thumbnailUrl,
      option: input.option,
      status: 'QUEUED',
      progress: 0,
      statusLine: 'Na fila do servidor...',
      workRoot,
      downloadToken: crypto.randomBytes(18).toString('hex'),
      tracks: [
        {
          index: 1,
          title: input.title || 'Mídia YSP',
          artist: input.artist || 'YSP',
          sourceUrl: safeUrl,
          durationSec: input.durationSec ?? 0,
          status: 'QUEUED',
          progress: 0,
          statusLine: 'Aguardando...'
        }
      ],
      createdAt: now,
      expiresAt: now + this.jobTtlMs
    };

    this.jobs.set(id, job);
    this.pendingQueue.push(id);
    this.pump();
    return this.toPublic(job);
  }

  createPlaylistJob(input: CreatePlaylistJobInput): DownloadJobPublic {
    if (!Array.isArray(input.entries) || input.entries.length === 0) {
      throw new Error('Selecione pelo menos uma faixa da playlist.');
    }
    const capped = input.entries.slice(0, this.maxPlaylistItems);
    const id = crypto.randomUUID();
    const now = Date.now();
    const workRoot = path.join(this.tmpBaseDir, id);

    const tracks: InternalTrack[] = capped.map((entry, idx) => ({
      index: idx + 1,
      title: entry.title || `Faixa ${idx + 1}`,
      artist: entry.uploader || input.uploader || 'YSP',
      sourceUrl: assertHttpUrl(entry.webpageUrl),
      durationSec: entry.durationSec ?? 0,
      status: 'QUEUED',
      progress: 0,
      statusLine: 'Na fila...'
    }));

    const job: InternalJob = {
      id,
      mode: 'playlist',
      title: input.playlistTitle || 'Playlist YSP',
      artist: input.uploader || 'Playlist',
      thumbnailUrl: input.thumbnailUrl,
      option: input.option,
      status: 'QUEUED',
      progress: 0,
      statusLine: `Preparando ${tracks.length} faixa(s)...`,
      workRoot,
      downloadToken: crypto.randomBytes(18).toString('hex'),
      tracks,
      createdAt: now,
      expiresAt: now + this.jobTtlMs
    };

    this.jobs.set(id, job);
    this.pendingQueue.push(id);
    this.pump();
    return this.toPublic(job);
  }

  getJob(id: string): DownloadJobPublic | null {
    const job = this.jobs.get(id);
    if (!job) return null;
    return this.toPublic(job);
  }

  resolveDownloadFile(
    id: string,
    token: string,
    trackIndex?: number
  ): { filePath: string; fileName: string; fileSizeBytes: number } | null {
    const job = this.jobs.get(id);
    if (!job || job.downloadToken !== token) return null;

    if (typeof trackIndex === 'number') {
      const track = job.tracks.find((t) => t.index === trackIndex);
      if (!track?.filePath || !track.fileName || !fs.existsSync(track.filePath)) return null;
      const safeResolved = path.resolve(track.filePath);
      if (!safeResolved.startsWith(path.resolve(job.workRoot))) return null;
      return {
        filePath: safeResolved,
        fileName: track.fileName,
        fileSizeBytes: track.fileSizeBytes ?? fs.statSync(safeResolved).size
      };
    }

    if (!job.outputFilePath || !job.fileName || !fs.existsSync(job.outputFilePath)) return null;
    const safeResolved = path.resolve(job.outputFilePath);
    if (!safeResolved.startsWith(path.resolve(job.workRoot))) return null;
    return {
      filePath: safeResolved,
      fileName: job.fileName,
      fileSizeBytes: job.fileSizeBytes ?? fs.statSync(safeResolved).size
    };
  }

  deleteJob(id: string): boolean {
    const job = this.jobs.get(id);
    if (!job) return false;
    this.jobs.delete(id);
    try {
      fs.rmSync(job.workRoot, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
    return true;
  }

  private pump(): void {
    while (this.activeCount < this.maxConcurrentJobs && this.pendingQueue.length > 0) {
      const nextId = this.pendingQueue.shift();
      if (!nextId) continue;
      const job = this.jobs.get(nextId);
      if (!job) continue;
      this.activeCount++;
      void this.runJob(job).finally(() => {
        this.activeCount--;
        this.pump();
      });
    }
  }

  private async runJob(job: InternalJob): Promise<void> {
    job.status = 'RUNNING';
    fs.mkdirSync(job.workRoot, { recursive: true });

    try {
      if (job.mode === 'single') {
        const track = job.tracks[0];
        track.status = 'RUNNING';
        const safeName = FormatUtils.sanitizeFilename(track.title, 75);
        const result = await this.engine.downloadSingleFile({
          sourceUrl: track.sourceUrl,
          titleHint: track.title,
          artistHint: track.artist,
          durationSecHint: track.durationSec,
          option: job.option,
          workDir: path.join(job.workRoot, 'track_1'),
          safeBaseName: safeName,
          onProgress: (p, statusLine) => {
            track.progress = p;
            track.statusLine = statusLine;
            job.progress = p;
            job.statusLine = statusLine;
          }
        });

        track.status = 'COMPLETED';
        track.progress = 1;
        track.statusLine = 'Pronto para salvar no iPhone';
        track.filePath = result.filePath;
        track.fileName = result.fileName;
        track.fileSizeBytes = result.fileSizeBytes;

        job.outputFilePath = result.filePath;
        job.fileName = result.fileName;
        job.fileSizeBytes = result.fileSizeBytes;
        job.progress = 1;
        job.status = 'READY';
        job.statusLine = 'Pronto para salvar no iPhone';
        job.expiresAt = Date.now() + this.jobTtlMs;
        return;
      }

      // Playlist batch processing (continues cleanly on server even if iPhone locks screen!)
      const total = job.tracks.length;
      let doneCount = 0;

      for (const track of job.tracks) {
        track.status = 'RUNNING';
        track.statusLine = 'Baixando...';
        job.statusLine = `Processando (${doneCount + 1}/${total}) · ${track.title}`;

        try {
          const prefix = String(track.index).padStart(2, '0');
          const safeName = `${prefix} - ${FormatUtils.sanitizeFilename(track.title, 65)}`;
          const result = await this.engine.downloadSingleFile({
            sourceUrl: track.sourceUrl,
            titleHint: track.title,
            artistHint: track.artist,
            durationSecHint: track.durationSec,
            option: job.option,
            workDir: path.join(job.workRoot, `track_${track.index}`),
            safeBaseName: safeName,
            onProgress: (p, line) => {
              track.progress = p;
              track.statusLine = line;
              job.progress = Math.min(0.95, (doneCount + p) / total);
              job.statusLine = `(${doneCount + 1}/${total}) ${track.title} · ${line}`;
            }
          });
          track.status = 'COMPLETED';
          track.progress = 1;
          track.statusLine = 'Pronta';
          track.filePath = result.filePath;
          track.fileName = result.fileName;
          track.fileSizeBytes = result.fileSizeBytes;
        } catch (err) {
          track.status = 'FAILED';
          track.progress = 0;
          track.errorMessage = err instanceof Error ? err.message : 'Erro ao baixar faixa.';
          track.statusLine = track.errorMessage;
        }
        doneCount++;
        job.progress = Math.min(0.95, doneCount / total);
      }

      const succeeded = job.tracks.filter((t) => t.status === 'COMPLETED' && t.filePath);
      if (succeeded.length === 0) {
        const firstErr = job.tracks.find((t) => t.errorMessage)?.errorMessage;
        throw new Error(firstErr || 'Nenhuma faixa da playlist pôde ser baixada.');
      }

      if (succeeded.length === 1) {
        const only = succeeded[0];
        job.outputFilePath = only.filePath;
        job.fileName = only.fileName;
        job.fileSizeBytes = only.fileSizeBytes;
      } else {
        job.status = 'PACKAGING';
        job.progress = 0.97;
        job.statusLine = `Empacotando ${succeeded.length} faixas em ZIP...`;
        const zipName = `${FormatUtils.sanitizeFilename(job.title, 60)}.zip`;
        const zipPath = path.join(job.workRoot, zipName);
        await this.createZipBundle(
          zipPath,
          succeeded.map((t) => ({ filePath: t.filePath!, name: t.fileName! }))
        );
        const stat = fs.statSync(zipPath);
        job.outputFilePath = zipPath;
        job.fileName = zipName;
        job.fileSizeBytes = stat.size;
      }

      const failedCount = total - succeeded.length;
      job.progress = 1;
      job.status = 'READY';
      job.statusLine =
        failedCount > 0
          ? `${succeeded.length}/${total} prontas (${failedCount} indisponível)`
          : `${succeeded.length} faixas prontas para salvar`;
      job.expiresAt = Date.now() + this.jobTtlMs;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao processar o download.';
      job.status = 'FAILED';
      job.errorMessage = msg;
      job.statusLine = msg;
      if (job.mode === 'single' && job.tracks[0]) {
        job.tracks[0].status = 'FAILED';
        job.tracks[0].errorMessage = msg;
        job.tracks[0].statusLine = msg;
      }
      job.expiresAt = Date.now() + 5 * 60_000;
    }
  }

  private createZipBundle(
    zipPath: string,
    files: Array<{ filePath: string; name: string }>
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const output = fs.createWriteStream(zipPath);
      const archive = archiver('zip', { zlib: { level: 1 } }); // Fast compression for already-compressed MP3/MP4
      output.on('close', () => resolve());
      archive.on('error', reject);
      archive.pipe(output);
      for (const f of files) {
        archive.file(f.filePath, { name: f.name });
      }
      void archive.finalize();
    });
  }

  private cleanupExpired(): void {
    const now = Date.now();
    for (const [id, job] of this.jobs.entries()) {
      if (job.status !== 'RUNNING' && job.status !== 'PACKAGING' && now > job.expiresAt) {
        this.deleteJob(id);
      }
    }
  }

  private toPublic(job: InternalJob): DownloadJobPublic {
    return {
      id: job.id,
      mode: job.mode,
      title: job.title,
      artist: job.artist,
      thumbnailUrl: job.thumbnailUrl,
      formatLabel: job.option.label,
      mediaType: job.option.mediaType,
      status: job.status,
      progress: job.progress,
      statusLine: job.statusLine,
      fileName: job.fileName,
      fileSizeBytes: job.fileSizeBytes,
      downloadToken: job.downloadToken,
      errorMessage: job.errorMessage,
      tracks: job.tracks.map((t) => ({
        index: t.index,
        title: t.title,
        artist: t.artist,
        status: t.status,
        progress: t.progress,
        statusLine: t.statusLine,
        fileName: t.fileName,
        fileSizeBytes: t.fileSizeBytes,
        errorMessage: t.errorMessage
      })),
      createdAt: job.createdAt,
      expiresAt: job.expiresAt
    };
  }
}

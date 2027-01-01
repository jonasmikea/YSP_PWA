import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  ExtractedMediaInfo,
  ExtractedPlaylistInfo,
  FormatOption,
  InspectResponse,
  PlaylistEntryItem,
  SearchResultItem
} from './types.js';
import {
  FormatMapper,
  UrlDetector,
  assertHttpUrl,
  extractCleanError,
  type RawFormatInfo
} from './urlUtils.js';
import { SpotifyResolver } from './spotifyResolver.js';
import { TtlCache } from './cache.js';
import { fastSearchYouTubeInnertube } from './fastYoutube.js';
import { YtDlpWorkerPool } from './ytdlpWorkerPool.js';

interface ExecResult {
  stdout: string;
  stderr: string;
  code: number;
}

const PROGRESS_REGEX =
  /\[download\]\s+(\d+(?:\.\d+)?)%(?:\s+of\s+\S+)?(?:\s+at\s+\S+)?(?:\s+ETA\s+(\S+))?/i;

export class MediaEngine {
  private cachedHealth: {
    ytDlpAvailable: boolean;
    ytDlpVersion: string;
    ffmpegAvailable: boolean;
  } | null = null;
  private healthPromise: Promise<{
    ytDlpAvailable: boolean;
    ytDlpVersion: string;
    ffmpegAvailable: boolean;
  }> | null = null;
  private resolvedCookiesFile: string | null | undefined = undefined;
  private readonly searchCache = new TtlCache<SearchResultItem[]>(10 * 60_000, 300);
  private readonly inspectCache = new TtlCache<InspectResponse>(10 * 60_000, 250);
  private readonly spotifyMatchCache = new TtlCache<string>(60 * 60_000, 500);
  private readonly workerPool: YtDlpWorkerPool | null;

  constructor() {
    this.workerPool = process.env.VITEST ? null : new YtDlpWorkerPool();
  }

  hasWarmWorkers(): boolean {
    return Boolean(this.workerPool?.hasReadyWorker());
  }

  getCachedInspect(rawUrl: string, forceMode?: 'single' | 'playlist'): InspectResponse | undefined {
    const key = `${forceMode || 'auto'}:${rawUrl.trim()}`;
    return this.inspectCache.get(key);
  }

  resolveCookiesFile(): string | null {
    if (this.resolvedCookiesFile !== undefined) return this.resolvedCookiesFile;

    const candidates = [
      process.env.YTDLP_COOKIES_FILE?.trim(),
      '/etc/secrets/cookies.txt',
      path.resolve(process.cwd(), 'cookies.txt')
    ].filter((p): p is string => Boolean(p));

    for (const candidate of candidates) {
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).size > 0) {
          this.resolvedCookiesFile = candidate;
          return candidate;
        }
      } catch {
        // ignore unreadable candidate
      }
    }

    const b64 = process.env.YTDLP_COOKIES_B64?.trim();
    if (b64) {
      try {
        const decoded = Buffer.from(b64, 'base64').toString('utf-8');
        if (decoded.trim().length > 0) {
          const tempPath = path.join(os.tmpdir(), 'ysp-pwa-cookies.txt');
          fs.writeFileSync(tempPath, decoded, { encoding: 'utf-8', mode: 0o600 });
          this.resolvedCookiesFile = tempPath;
          return tempPath;
        }
      } catch {
        // ignore invalid base64
      }
    }

    this.resolvedCookiesFile = null;
    return null;
  }

  private getCookiesArgs(): string[] {
    const file = this.resolveCookiesFile();
    return file ? ['--cookies', file] : [];
  }

  resolveBinary(kind: 'yt-dlp' | 'ffmpeg'): Promise<string | null> {
    const envVar = kind === 'yt-dlp' ? process.env.YTDLP_BIN : process.env.FFMPEG_BIN;
    if (envVar && fs.existsSync(envVar)) return Promise.resolve(envVar);

    const exeName = process.platform === 'win32' ? `${kind}.exe` : kind;
    const localCandidates = [
      path.resolve(process.cwd(), 'bin', exeName),
      path.resolve(process.cwd(), '..', 'server', 'bin', exeName),
      ...(process.platform === 'win32'
        ? [path.resolve('C:\\projetos\\ysp-2.0\\desktop\\bin', exeName)]
        : [])
    ];
    for (const cand of localCandidates) {
      if (fs.existsSync(cand)) return Promise.resolve(cand);
    }

    return new Promise((resolve) => {
      const cmd = process.platform === 'win32' ? 'where.exe' : 'which';
      execFile(cmd, [kind], { windowsHide: true }, (err, stdout) => {
        if (err || !stdout.trim()) return resolve(null);
        const first = stdout.trim().split(/\r?\n/)[0]?.trim();
        resolve(first || null);
      });
    });
  }

  warmHealthCache(): void {
    if (!this.healthPromise) {
      this.healthPromise = this.computeHealthInfo()
        .then((info) => {
          this.cachedHealth = info;
          return info;
        })
        .finally(() => {
          this.healthPromise = null;
        });
    }
  }

  getCachedHealthInfo(): {
    ytDlpAvailable: boolean;
    ytDlpVersion: string;
    ffmpegAvailable: boolean;
  } {
    if (!this.cachedHealth) {
      this.warmHealthCache();
      return {
        ytDlpAvailable: true,
        ytDlpVersion: 'Iniciando...',
        ffmpegAvailable: true
      };
    }
    return this.cachedHealth;
  }

  async getHealthInfo(): Promise<{
    ytDlpAvailable: boolean;
    ytDlpVersion: string;
    ffmpegAvailable: boolean;
  }> {
    if (this.cachedHealth) return this.cachedHealth;
    this.warmHealthCache();
    return this.healthPromise ?? this.computeHealthInfo();
  }

  private async computeHealthInfo(): Promise<{
    ytDlpAvailable: boolean;
    ytDlpVersion: string;
    ffmpegAvailable: boolean;
  }> {
    const [ytBin, ffBin] = await Promise.all([
      this.resolveBinary('yt-dlp'),
      this.resolveBinary('ffmpeg')
    ]);
    let ytVersion = 'Não encontrado';
    let ytOk = false;
    if (ytBin) {
      const res = await this.runCommand(ytBin, ['--version'], 15_000).catch(() => ({
        stdout: '',
        stderr: '',
        code: 1
      }));
      if (res.code === 0) {
        ytOk = true;
        ytVersion = res.stdout.trim().split(/\r?\n/)[0] || 'Disponível';
      }
    }
    let ffOk = false;
    if (ffBin) {
      const res = await this.runCommand(ffBin, ['-version'], 15_000).catch(() => ({
        stdout: '',
        stderr: '',
        code: 1
      }));
      ffOk = res.code === 0;
    }
    const info = { ytDlpAvailable: ytOk, ytDlpVersion: ytVersion, ffmpegAvailable: ffOk };
    this.cachedHealth = info;
    return info;
  }

  static shouldRetryWithImpersonate(url: string, errorText: string): boolean {
    const isStrictSite = /(?:tiktok\.com|instagram\.com|x\.com|twitter\.com)/i.test(url);
    const isWebpageOrAntiBot =
      /unexpected\s+response\s+from\s+webpage|impersonat|http\s+error\s+403|unable\s+to\s+extract\s+webpage/i.test(
        errorText
      );
    return isStrictSite && isWebpageOrAntiBot;
  }

  private runCommand(binary: string, args: string[], timeoutMs = 60_000): Promise<ExecResult> {
    return new Promise((resolve, reject) => {
      const child = spawn(binary, args, {
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
      });
      let stdout = '';
      let stderr = '';
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          child.kill('SIGTERM');
          reject(new Error('Tempo limite excedido ao consultar a mídia.'));
        }
      }, timeoutMs);

      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString('utf-8');
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString('utf-8');
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(err);
        }
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve({ stdout, stderr, code: code ?? -1 });
        }
      });
    });
  }

  async searchYouTube(query: string, limit = 12): Promise<SearchResultItem[]> {
    const cleanQuery = query.replace(/[\r\n\0]/g, ' ').trim();
    if (!cleanQuery) return [];
    const safeLimit = Math.max(1, Math.min(20, limit));
    const cacheKey = `${safeLimit}:${cleanQuery.toLowerCase()}`;

    return this.searchCache.getOrCompute(cacheKey, async () => {
      // Fast path: direct YouTube Innertube JSON (~0.3-0.9s, zero Python process spawn)
      const directItems = await fastSearchYouTubeInnertube(cleanQuery, safeLimit);
      if (directItems.length > 0) {
        return directItems;
      }

      // Fallback: yt-dlp ytsearch
      const binary = await this.requireYtDlp();
      const res = await this.runCommand(
        binary,
        [
          '--flat-playlist',
          '--dump-json',
          '--no-warnings',
          '--skip-download',
          ...this.getCookiesArgs(),
          '--',
          `ytsearch${safeLimit}:${cleanQuery}`
        ],
        45_000
      );
      if (res.code !== 0 && !res.stdout.trim()) {
        throw new Error(extractCleanError(res.stderr));
      }
      return this.parseSearchJsonLines(res.stdout);
    });
  }

  async inspect(rawUrl: string, forceMode?: 'single' | 'playlist'): Promise<InspectResponse> {
    let safeUrl = assertHttpUrl(rawUrl);
    const initialKey = `${forceMode || 'auto'}:${safeUrl}`;

    return this.inspectCache.getOrCompute(initialKey, async () => {
      if (SpotifyResolver.isShortSpotifyUrl(safeUrl)) {
        safeUrl = assertHttpUrl(await SpotifyResolver.resolveCanonicalUrl(safeUrl));
      }

      const kind = UrlDetector.classifyUrl(safeUrl);
      const shouldInspectPlaylist =
        forceMode === 'playlist' || (forceMode !== 'single' && kind === 'PURE_PLAYLIST');

      if (shouldInspectPlaylist) {
        return this.extractPlaylistInfo(safeUrl);
      }
      return this.extractMediaInfo(safeUrl);
    });
  }

  async resolveSpotifyTrackToYouTubeUrl(
    title: string,
    artist: string,
    durationSec: number
  ): Promise<string> {
    const cacheKey = `${artist.toLowerCase().trim()}|${title.toLowerCase().trim()}`;
    return this.spotifyMatchCache.getOrCompute(cacheKey, async () => {
      const topicQuery = SpotifyResolver.buildTopicSearchQuery(title, artist);
      const topicCandidates = await this.searchYouTube(topicQuery, 6).catch(() => []);
      const bestTopic = SpotifyResolver.pickBestYouTubeMatch(topicCandidates, title, artist, durationSec);
      const bestTopicScore = bestTopic
        ? SpotifyResolver.scoreYouTubeCandidate({
            candidateTitle: bestTopic.title,
            candidateChannel: bestTopic.uploader,
            candidateDurationSec: bestTopic.durationSec,
            spotifyTitle: title,
            spotifyArtist: artist,
            spotifyDurationSec: durationSec
          })
        : Number.NEGATIVE_INFINITY;

      if (bestTopic && bestTopicScore >= 40) {
        return bestTopic.webpageUrl;
      }

      const audioQuery = SpotifyResolver.buildAudioSearchQuery(title, artist);
      const audioCandidates = await this.searchYouTube(audioQuery, 6).catch(() => []);
      const seen = new Set<string>();
      const combined: SearchResultItem[] = [];
      for (const c of [...topicCandidates, ...audioCandidates]) {
        if (!seen.has(c.id)) {
          seen.add(c.id);
          combined.push(c);
        }
      }

      const bestOverall = SpotifyResolver.pickBestYouTubeMatch(combined, title, artist, durationSec);
      if (!bestOverall) {
        throw new Error(SpotifyResolver.unavailableTrackMessage(title, artist));
      }
      return bestOverall.webpageUrl;
    });
  }

  async extractMediaInfo(rawUrl: string): Promise<ExtractedMediaInfo> {
    const safeUrl = assertHttpUrl(rawUrl);
    if (SpotifyResolver.isSpotifyUrl(safeUrl)) {
      const track = await SpotifyResolver.fetchTrackMetadata(safeUrl);
      const matchedUrl = await this.resolveSpotifyTrackToYouTubeUrl(
        track.title,
        track.artist,
        track.durationSec
      );
      const ytInfo = await this.extractMediaInfoInternal(matchedUrl);
      return {
        ...ytInfo,
        sourceUrl: matchedUrl,
        title: track.title,
        uploader: track.artist,
        durationSec: track.durationSec > 0 ? track.durationSec : ytInfo.durationSec,
        thumbnailUrl: track.coverUrl || ytInfo.thumbnailUrl,
        extractor: 'Spotify → YouTube Music'
      };
    }
    return this.extractMediaInfoInternal(safeUrl);
  }

  private async extractMediaInfoInternal(url: string): Promise<ExtractedMediaInfo> {
    const safeUrl = assertHttpUrl(url);
    let info: Record<string, any> | null = null;

    // Fast path: warm persistent Python yt-dlp worker (skips Python startup + keeps HTTP warm)
    if (this.workerPool?.hasReadyWorker()) {
      try {
        info = await this.workerPool.extract({
          url: safeUrl,
          mode: 'single',
          cookiesFile: this.resolveCookiesFile(),
          timeoutMs: 60_000
        });
      } catch (workerErr) {
        const msg = workerErr instanceof Error ? workerErr.message : String(workerErr);
        if (MediaEngine.shouldRetryWithImpersonate(safeUrl, msg)) {
          try {
            info = await this.workerPool.extract({
              url: safeUrl,
              mode: 'single',
              cookiesFile: this.resolveCookiesFile(),
              impersonate: true,
              timeoutMs: 60_000
            });
          } catch {
            // Fall through to CLI fallback
          }
        }
        if (!info && /sign in to confirm you.?re not a bot/i.test(msg)) {
          throw new Error(extractCleanError(msg));
        }
      }
    }

    if (!info) {
      const binary = await this.requireYtDlp();
      const baseArgs = [
        '--no-playlist',
        '--dump-single-json',
        '--no-warnings',
        '--skip-download',
        '--extractor-args',
        'youtube:skip=hls,dash,translated_subs',
        ...this.getCookiesArgs()
      ];
      let res = await this.runCommand(binary, [...baseArgs, '--', safeUrl], 60_000);

      if (res.code !== 0 || !res.stdout.trim()) {
        const firstErr = res.stderr || res.stdout;
        if (MediaEngine.shouldRetryWithImpersonate(safeUrl, firstErr)) {
          const retryRes = await this.runCommand(
            binary,
            [...baseArgs, '--impersonate', 'chrome', '--', safeUrl],
            60_000
          );
          if (retryRes.code === 0 && retryRes.stdout.trim()) {
            res = retryRes;
          }
        }
      }

      if (res.code !== 0 || !res.stdout.trim()) {
        throw new Error(extractCleanError(res.stderr || res.stdout));
      }

      const jsonLine = res.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l.startsWith('{') && l.endsWith('}'));
      if (!jsonLine) throw new Error('Resposta JSON inválida do extrator.');
      info = JSON.parse(jsonLine) as Record<string, any>;
    }
    const rawFormats: RawFormatInfo[] = Array.isArray(info.formats)
      ? info.formats.map((f: any) => ({
          formatId: f.format_id,
          ext: f.ext,
          protocol: f.protocol,
          width: typeof f.width === 'number' ? f.width : undefined,
          height: typeof f.height === 'number' ? f.height : undefined,
          fps: typeof f.fps === 'number' ? f.fps : undefined,
          vcodec: f.vcodec,
          acodec: f.acodec,
          abr: typeof f.abr === 'number' ? f.abr : undefined,
          fileSizeBytes:
            typeof f.filesize === 'number' && f.filesize > 0
              ? f.filesize
              : typeof f.filesize_approx === 'number' && f.filesize_approx > 0
                ? f.filesize_approx
                : undefined,
          url: f.url
        }))
      : [];

    const durationSec = typeof info.duration === 'number' ? Math.max(0, Math.floor(info.duration)) : 0;
    const thumbnailUrl = this.pickThumbnail(info);
    const bestVideo = FormatMapper.pickBestDirectVideoStream(rawFormats, info.url);
    const bestAudioUrl = FormatMapper.pickBestDirectAudioStreamUrl(rawFormats, info.url);

    return {
      kind: 'single',
      sourceUrl: safeUrl,
      title: info.title || 'Mídia sem título',
      uploader: info.uploader || info.channel || info.extractor || 'Web',
      durationSec,
      thumbnailUrl,
      extractor: info.extractor || 'generic',
      directVideoStreamUrl: bestVideo.url,
      directVideoHasAudio: bestVideo.hasAudio,
      directAudioStreamUrl: bestAudioUrl,
      videoOptions: FormatMapper.buildVideoOptions(rawFormats),
      audioOptions: FormatMapper.buildAudioOptions(durationSec)
    };
  }

  async extractPlaylistInfo(rawUrl: string): Promise<ExtractedPlaylistInfo> {
    const safeUrl = assertHttpUrl(rawUrl);
    if (SpotifyResolver.isSpotifyUrl(safeUrl)) {
      const collection = await SpotifyResolver.fetchCollectionMetadata(safeUrl);
      return SpotifyResolver.toExtractedPlaylistInfo(collection);
    }

    const canonical = assertHttpUrl(UrlDetector.toCanonicalPlaylistUrl(safeUrl));
    let root: Record<string, any> | null = null;

    if (this.workerPool?.hasReadyWorker()) {
      try {
        root = await this.workerPool.extract({
          url: canonical,
          mode: 'playlist',
          cookiesFile: this.resolveCookiesFile(),
          timeoutMs: 90_000
        });
      } catch {
        // Fall through to CLI fallback
      }
    }

    if (!root) {
      const binary = await this.requireYtDlp();
      const res = await this.runCommand(
        binary,
        [
          '--flat-playlist',
          '--dump-single-json',
          '--no-warnings',
          '--skip-download',
          '--ignore-errors',
          ...this.getCookiesArgs(),
          '--',
          canonical
        ],
        90_000
      );
      if (res.code !== 0 && !res.stdout.trim()) {
        throw new Error(extractCleanError(res.stderr));
      }

      const jsonLine = res.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .reverse()
        .find((l) => l.startsWith('{') && l.endsWith('}'));
      if (!jsonLine) throw new Error('Não foi possível ler os itens desta playlist.');
      root = JSON.parse(jsonLine) as Record<string, any>;
    }
    const rawEntries: any[] = Array.isArray(root.entries) ? root.entries : [];
    const playlistTitle = root.title || 'Playlist';
    const playlistUploader = root.uploader || root.channel || 'YouTube';

    const entries: PlaylistEntryItem[] = [];
    for (let i = 0; i < rawEntries.length; i++) {
      const e = rawEntries[i];
      if (!e || !e.id || !e.title) continue;
      if (/^\[(deleted|private) video\]$/i.test(String(e.title).trim())) continue;
      const webpageUrl =
        (typeof e.webpage_url === 'string' && e.webpage_url.startsWith('http') && e.webpage_url) ||
        (typeof e.url === 'string' && e.url.startsWith('http') && e.url) ||
        `https://www.youtube.com/watch?v=${e.id}`;
      entries.push({
        id: String(e.id),
        index: entries.length + 1,
        title: String(e.title),
        uploader: String(e.channel || e.uploader || playlistUploader),
        durationSec: typeof e.duration === 'number' ? Math.max(0, Math.floor(e.duration)) : 0,
        thumbnailUrl: this.pickThumbnail(e, String(e.id)),
        webpageUrl
      });
    }

    if (entries.length === 0) {
      throw new Error('Esta playlist não possui itens públicos disponíveis.');
    }

    return {
      kind: 'playlist',
      sourceUrl: canonical,
      title: String(playlistTitle),
      uploader: String(playlistUploader),
      thumbnailUrl: this.pickThumbnail(root) || entries[0]?.thumbnailUrl,
      entries
    };
  }

  buildDownloadArgs(params: {
    sourceUrl: string;
    option: FormatOption;
    outputTemplate: string;
    includeThumbnail: boolean;
    ffmpegPath?: string | null;
  }): string[] {
    const safeUrl = assertHttpUrl(params.sourceUrl);
    const args: string[] = [
      '--no-playlist',
      '--no-warnings',
      '--no-mtime',
      '--no-part',
      '--newline',
      '--force-overwrites',
      '--concurrent-fragments',
      '4',
      '--extractor-args',
      'youtube:skip=hls,dash,translated_subs',
      '--retries',
      '3',
      '--fragment-retries',
      '3',
      '--extractor-retries',
      '3',
      '-f',
      params.option.formatSelector,
      '-o',
      params.outputTemplate
    ];

    if (params.ffmpegPath) {
      args.push('--ffmpeg-location', params.ffmpegPath);
    }

    args.push(...this.getCookiesArgs());

    if (params.option.mediaType === 'AUDIO') {
      args.push(
        '-x',
        '--audio-format',
        params.option.audioFormat || 'mp3',
        '--audio-quality',
        params.option.audioQuality || '192K',
        '--add-metadata'
      );
      if (params.includeThumbnail) {
        args.push('--embed-thumbnail', '--convert-thumbnails', 'jpg');
      }
    } else {
      args.push('--merge-output-format', params.option.container || 'mp4', '--add-metadata');
    }

    args.push('--', safeUrl);
    return args;
  }

  async downloadSingleFile(params: {
    sourceUrl: string;
    titleHint?: string;
    artistHint?: string;
    durationSecHint?: number;
    option: FormatOption;
    workDir: string;
    safeBaseName: string;
    onProgress: (progress: number, statusLine: string) => void;
  }): Promise<{ filePath: string; fileName: string; fileSizeBytes: number; extension: string }> {
    const binary = await this.requireYtDlp();
    const ffmpegPath = await this.resolveBinary('ffmpeg');
    fs.mkdirSync(params.workDir, { recursive: true });

    let effectiveUrl = assertHttpUrl(params.sourceUrl);
    if (SpotifyResolver.isSpotifyUrl(effectiveUrl)) {
      params.onProgress(0.03, 'Buscando áudio oficial (Spotify → YT Music)...');
      if (params.titleHint?.trim() && params.artistHint?.trim()) {
        effectiveUrl = await this.resolveSpotifyTrackToYouTubeUrl(
          params.titleHint.trim(),
          params.artistHint.trim(),
          params.durationSecHint ?? 0
        );
      } else {
        const meta = await SpotifyResolver.fetchTrackMetadata(effectiveUrl);
        effectiveUrl = await this.resolveSpotifyTrackToYouTubeUrl(
          meta.title,
          meta.artist,
          meta.durationSec
        );
      }
    }

    const runAttempt = (includeThumbnail: boolean): Promise<void> =>
      new Promise((resolve, reject) => {
        const outputTemplate = path.join(params.workDir, `${params.safeBaseName}.%(ext)s`);
        const args = this.buildDownloadArgs({
          sourceUrl: effectiveUrl,
          option: params.option,
          outputTemplate,
          includeThumbnail,
          ffmpegPath
        });

        const child = spawn(binary, args, {
          windowsHide: true,
          env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
        });

        let stderrBuf = '';
        let lastEmit = 0;

        const handleLine = (line: string) => {
          const trimmed = line.trim();
          if (!trimmed) return;
          if (/\[ExtractAudio\]|\[Merger\]|\[EmbedThumbnail\]|ffmpeg/i.test(trimmed)) {
            params.onProgress(0.94, 'Convertendo com FFmpeg...');
            return;
          }
          const match = trimmed.match(PROGRESS_REGEX);
          if (match) {
            const now = Date.now();
            const pct = Math.min(100, Math.max(0, parseFloat(match[1])));
            const eta = match[2] && match[2] !== 'Unknown' ? match[2] : '';
            if (now - lastEmit >= 250 || pct >= 99.5) {
              lastEmit = now;
              params.onProgress(
                pct / 100,
                eta ? `${Math.round(pct)}% · Restam ${eta}` : `${Math.round(pct)}% baixado`
              );
            }
          }
        };

        let pending = '';
        child.stdout.on('data', (chunk) => {
          pending += chunk.toString('utf-8');
          const lines = pending.split(/\r?\n/);
          pending = lines.pop() ?? '';
          lines.forEach(handleLine);
        });
        child.stderr.on('data', (chunk) => {
          const text = chunk.toString('utf-8');
          stderrBuf += text;
          text.split(/\r?\n/).forEach(handleLine);
        });
        child.on('error', reject);
        child.on('close', (code) => {
          if (pending) handleLine(pending);
          if (code === 0) resolve();
          else reject(new Error(extractCleanError(stderrBuf) || `yt-dlp encerrou com código ${code}`));
        });
      });

    try {
      await runAttempt(params.option.mediaType === 'AUDIO');
    } catch (firstErr) {
      const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
      if (params.option.mediaType === 'AUDIO' && /Postprocessing|thumbnail|mutagen|AtomicParsley/i.test(msg)) {
        params.onProgress(0.9, 'Finalizando sem capa embutida...');
        for (const f of fs.readdirSync(params.workDir)) {
          fs.rmSync(path.join(params.workDir, f), { recursive: true, force: true });
        }
        await runAttempt(false);
      } else {
        throw firstErr;
      }
    }

    const produced = fs
      .readdirSync(params.workDir)
      .map((name) => path.join(params.workDir, name))
      .filter((full) => fs.statSync(full).isFile())
      .filter((full) => !/\.(part|ytdl|jpg|jpeg|png|webp|info|json)$/i.test(full))
      .sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];

    if (!produced) {
      throw new Error('Arquivo final não encontrado após conversão.');
    }

    const stat = fs.statSync(produced);
    const ext = path.extname(produced).replace('.', '').toLowerCase() || params.option.container;
    return {
      filePath: produced,
      fileName: path.basename(produced),
      fileSizeBytes: stat.size,
      extension: ext
    };
  }

  private async requireYtDlp(): Promise<string> {
    const bin = await this.resolveBinary('yt-dlp');
    if (!bin) {
      throw new Error('yt-dlp não encontrado no servidor. Instale yt-dlp ou configure YTDLP_BIN.');
    }
    return bin;
  }

  private parseSearchJsonLines(raw: string): SearchResultItem[] {
    const items: SearchResultItem[] = [];
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) continue;
      try {
        const obj = JSON.parse(trimmed) as Record<string, any>;
        const id = obj.id;
        const title = obj.title;
        if (!id || !title) continue;
        const webpageUrl =
          (typeof obj.webpage_url === 'string' && obj.webpage_url.startsWith('http') && obj.webpage_url) ||
          (typeof obj.url === 'string' && obj.url.startsWith('http') && obj.url) ||
          `https://www.youtube.com/watch?v=${id}`;
        items.push({
          id: String(id),
          title: String(title),
          uploader: String(obj.channel || obj.uploader || 'YouTube'),
          durationSec: typeof obj.duration === 'number' ? Math.max(0, Math.floor(obj.duration)) : 0,
          thumbnailUrl: this.pickThumbnail(obj, String(id)),
          webpageUrl,
          viewCount: typeof obj.view_count === 'number' ? obj.view_count : undefined
        });
      } catch {
        // skip malformed line
      }
    }
    return items;
  }

  private pickThumbnail(obj: Record<string, any>, fallbackVideoId?: string): string | undefined {
    if (typeof obj.thumbnail === 'string' && obj.thumbnail.startsWith('http')) return obj.thumbnail;
    if (Array.isArray(obj.thumbnails) && obj.thumbnails.length > 0) {
      const last = obj.thumbnails[obj.thumbnails.length - 1];
      if (typeof last?.url === 'string' && last.url.startsWith('http')) return last.url;
    }
    return fallbackVideoId ? `https://i.ytimg.com/vi/${fallbackVideoId}/hqdefault.jpg` : undefined;
  }
}

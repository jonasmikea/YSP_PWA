import type { FormatOption, LinkKind } from './types.js';

export interface RawFormatInfo {
  formatId?: string;
  ext?: string;
  protocol?: string;
  width?: number;
  height?: number;
  fps?: number;
  vcodec?: string;
  acodec?: string;
  abr?: number;
  fileSizeBytes?: number;
  url?: string;
}

const URL_REGEX = /https?:\/\/[^\s<>"]+/i;
const LIST_PARAM_REGEX = /[?&]list=([A-Za-z0-9_-]+)/i;
const VIDEO_PARAM_REGEX = /[?&]v=([A-Za-z0-9_-]+)/i;

export function assertHttpUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string') {
    throw new Error('URL inválida: apenas protocolos HTTP e HTTPS são permitidos.');
  }
  const trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed) || /[\r\n\0]/.test(trimmed)) {
    throw new Error('URL inválida: apenas protocolos HTTP e HTTPS são permitidos.');
  }
  return trimmed;
}

export const UrlDetector = {
  extractFirstUrl(text?: string | null): string | null {
    if (!text || !text.trim()) return null;
    const match = text.trim().match(URL_REGEX);
    if (!match) return null;
    return match[0].replace(/[.,)\]"']+$/, '');
  },

  extractPlaylistId(url?: string | null): string | null {
    if (!url) return null;
    if (!/youtube\.com|youtu\.be/i.test(url)) return null;
    return url.match(LIST_PARAM_REGEX)?.[1] ?? null;
  },

  classifyUrl(url?: string | null): LinkKind {
    if (!url) return 'SINGLE_MEDIA';
    const spotifyMatch = url.match(
      /open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|album|playlist)\/[A-Za-z0-9]+/i
    );
    if (spotifyMatch) {
      const kind = spotifyMatch[1].toLowerCase();
      return kind === 'album' || kind === 'playlist' ? 'PURE_PLAYLIST' : 'SINGLE_MEDIA';
    }

    const listId = this.extractPlaylistId(url);
    if (!listId) return 'SINGLE_MEDIA';
    if (/\/playlist/i.test(url)) return 'PURE_PLAYLIST';

    const isDynamicMix = /^RD/i.test(listId);
    const hasVideo = VIDEO_PARAM_REGEX.test(url) || /youtu\.be\//i.test(url);
    if (hasVideo && !isDynamicMix) return 'VIDEO_IN_PLAYLIST';
    if (!hasVideo) return 'PURE_PLAYLIST';
    return 'SINGLE_MEDIA';
  },

  toCanonicalPlaylistUrl(url: string): string {
    const listId = this.extractPlaylistId(url);
    if (!listId) return url;
    return `https://www.youtube.com/playlist?list=${listId}`;
  }
};

function hasVideo(fmt: RawFormatInfo): boolean {
  return Boolean(fmt.vcodec && fmt.vcodec !== 'none');
}

function hasAudio(fmt: RawFormatInfo): boolean {
  return Boolean(fmt.acodec && fmt.acodec !== 'none');
}

function hasAudioOnly(fmt: RawFormatInfo): boolean {
  return hasAudio(fmt) && (!fmt.vcodec || fmt.vcodec === 'none');
}

function isDirectPlayableUrl(fmt: RawFormatInfo): boolean {
  const url = fmt.url || '';
  if (!/^https?:\/\//i.test(url)) return false;
  const proto = (fmt.protocol || '').toLowerCase();
  if (proto.includes('m3u8') || proto.includes('dash') || proto.includes('ism') || proto.includes('f4m')) {
    return false;
  }
  const cleanUrl = url.split('?')[0].toLowerCase();
  if (cleanUrl.endsWith('.m3u8') || cleanUrl.endsWith('.mpd') || cleanUrl.includes('/manifest/')) {
    return false;
  }
  return true;
}

export const FormatMapper = {
  buildVideoOptions(rawFormats: RawFormatInfo[]): FormatOption[] {
    const videoFormats = rawFormats.filter(hasVideo);
    const audioSizes = rawFormats
      .filter(hasAudioOnly)
      .map((f) => f.fileSizeBytes ?? 0)
      .filter((s) => s > 0);
    const bestAudioSize = audioSizes.length > 0 ? Math.max(...audioSizes) : 0;

    const buckets = [
      { height: 2160, label: '4K Ultra HD', sub: '2160p · MP4' },
      { height: 1440, label: '2K Quad HD', sub: '1440p · MP4' },
      { height: 1080, label: 'Full HD 1080p', sub: '1080p · MP4' },
      { height: 720, label: 'HD 720p', sub: '720p · MP4' },
      { height: 480, label: 'SD 480p', sub: '480p · MP4' },
      { height: 360, label: 'Rápido 360p', sub: '360p · MP4' }
    ];

    const availableHeights = new Set(
      videoFormats.map((f) => f.height ?? 0).filter((h) => h > 0)
    );

    const options: FormatOption[] = [];
    for (const bucket of buckets) {
      const matching = videoFormats.filter((f) => {
        const h = f.height ?? 0;
        return h > 0 && Math.abs(h - bucket.height) <= 90;
      });
      if (matching.length === 0 && availableHeights.size > 0) continue;

      const bestMatch = matching.sort((a, b) => (b.fileSizeBytes ?? 0) - (a.fileSizeBytes ?? 0))[0];
      const vSize = bestMatch?.fileSizeBytes;
      const estimatedSize =
        vSize && vSize > 0
          ? bestMatch && !hasAudio(bestMatch) && bestAudioSize > 0
            ? vSize + bestAudioSize
            : vSize
          : undefined;

      options.push({
        id: `video_${bucket.height}`,
        label: bucket.label,
        subLabel: bucket.sub,
        container: 'mp4',
        mediaType: 'VIDEO',
        formatSelector: `bestvideo[height<=${bucket.height}][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=${bucket.height}]+bestaudio/best[height<=${bucket.height}]/best`,
        height: bucket.height,
        estimatedSizeBytes: estimatedSize
      });
    }

    if (options.length === 0) {
      options.push({
        id: 'video_best',
        label: 'Melhor Qualidade',
        subLabel: 'Automático · MP4',
        container: 'mp4',
        mediaType: 'VIDEO',
        formatSelector: 'bestvideo+bestaudio/best'
      });
    }
    return options;
  },

  buildAudioOptions(durationSec: number): FormatOption[] {
    const estimate = (kbps: number): number | undefined =>
      durationSec > 0 ? Math.floor((kbps * 1000 / 8) * durationSec) : undefined;

    return [
      {
        id: 'audio_mp3_320',
        label: 'MP3 320 kbps',
        subLabel: 'Máxima qualidade · Compatível iOS',
        container: 'mp3',
        mediaType: 'AUDIO',
        formatSelector: 'bestaudio/best',
        audioFormat: 'mp3',
        audioQuality: '320K',
        estimatedSizeBytes: estimate(320)
      },
      {
        id: 'audio_mp3_192',
        label: 'MP3 192 kbps',
        subLabel: 'Balanceado · Recomendado',
        container: 'mp3',
        mediaType: 'AUDIO',
        formatSelector: 'bestaudio/best',
        audioFormat: 'mp3',
        audioQuality: '192K',
        estimatedSizeBytes: estimate(192)
      },
      {
        id: 'audio_m4a',
        label: 'M4A (AAC Nativo iOS)',
        subLabel: 'Ótimo no iPhone · Capa ID3',
        container: 'm4a',
        mediaType: 'AUDIO',
        formatSelector: 'bestaudio[ext=m4a]/bestaudio/best',
        audioFormat: 'm4a',
        audioQuality: '0',
        estimatedSizeBytes: estimate(160)
      },
      {
        id: 'audio_opus',
        label: 'OPUS Original',
        subLabel: 'Leve · Alta eficiência',
        container: 'opus',
        mediaType: 'AUDIO',
        formatSelector: 'bestaudio/best',
        audioFormat: 'opus',
        audioQuality: '0',
        estimatedSizeBytes: estimate(128)
      }
    ];
  },

  pickBestDirectVideoStream(
    rawFormats: RawFormatInfo[],
    fallbackUrl?: string
  ): { url?: string; hasAudio: boolean } {
    const direct = rawFormats.filter(isDirectPlayableUrl);
    const muxedMp4 = direct
      .filter((f) => hasVideo(f) && hasAudio(f) && (f.ext || '').toLowerCase() === 'mp4')
      .sort((a, b) => (b.height ?? 0) - (a.height ?? 0));
    if (muxedMp4[0]?.url) return { url: muxedMp4[0].url, hasAudio: true };

    const muxedAny = direct
      .filter((f) => hasVideo(f) && hasAudio(f))
      .sort((a, b) => (b.height ?? 0) - (a.height ?? 0));
    if (muxedAny[0]?.url) return { url: muxedAny[0].url, hasAudio: true };

    const safeFallback =
      fallbackUrl && isDirectPlayableUrl({ url: fallbackUrl }) ? fallbackUrl : undefined;
    return { url: safeFallback, hasAudio: Boolean(safeFallback) };
  },

  pickBestDirectAudioStreamUrl(rawFormats: RawFormatInfo[], fallbackUrl?: string): string | undefined {
    const direct = rawFormats.filter(isDirectPlayableUrl);
    const audioOnly = direct
      .filter(hasAudioOnly)
      .sort((a, b) => {
        const aIosFriendly = (a.ext || '').toLowerCase() === 'm4a' || (a.ext || '').toLowerCase() === 'mp3' ? 1 : 0;
        const bIosFriendly = (b.ext || '').toLowerCase() === 'm4a' || (b.ext || '').toLowerCase() === 'mp3' ? 1 : 0;
        if (bIosFriendly !== aIosFriendly) return bIosFriendly - aIosFriendly;
        return (b.abr ?? 0) - (a.abr ?? 0);
      });
    if (audioOnly[0]?.url) return audioOnly[0].url;
    return this.pickBestDirectVideoStream(rawFormats, fallbackUrl).url;
  }
};

export const FormatUtils = {
  sanitizeFilename(name: string, maxLength = 80): string {
    const cleaned = (name || 'ysp_media')
      .replace(/[\\/:*?"<>|]/g, ' ')
      .replace(/\.\.+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\.+|\.+$/g, '');
    return (cleaned || 'ysp_media').slice(0, maxLength).trim();
  }
};

export function extractCleanError(raw?: string | null): string {
  if (!raw || !raw.trim()) return 'Falha ao processar a mídia.';
  if (/sign in to confirm you.?re not a bot/i.test(raw)) {
    return 'O YouTube solicitou autenticação neste servidor de nuvem. Configure o arquivo cookies.txt (Secret File) no Render ou use o servidor no PC (INICIAR-SERVIDOR-PC.bat) com IP residencial.';
  }
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const errorLines = lines.filter((l) => /^ERROR:/i.test(l));
  if (errorLines.length > 0) return errorLines.join(' ').slice(0, 500);
  const nonWarnings = lines.filter(
    (l) => !/^WARNING:/i.test(l) && !/^See /i.test(l)
  );
  return (nonWarnings.length > 0 ? nonWarnings : lines).slice(-3).join(' ').slice(0, 500);
}

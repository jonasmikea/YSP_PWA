import type { ExtractedMediaInfo, SearchResultItem } from './types.js';
import { FormatMapper, UrlDetector } from './urlUtils.js';
import { SpotifyResolver } from './spotifyResolver.js';

const YT_ID_REGEX =
  /(?:youtube\.com\/(?:watch\?.*v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i;

export function extractYouTubeVideoId(url: string): string | null {
  const match = url.match(YT_ID_REGEX);
  return match?.[1] ?? null;
}

export function parseDurationLabelToSec(label?: string | null): number {
  if (!label) return 0;
  const parts = label
    .trim()
    .split(':')
    .map((p) => parseInt(p, 10));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 1) return parts[0];
  return 0;
}

function collectVideoRenderers(node: unknown, out: Record<string, any>[], maxCount: number): void {
  if (!node || typeof node !== 'object' || out.length >= maxCount) return;
  if (Array.isArray(node)) {
    for (const item of node) {
      collectVideoRenderers(item, out, maxCount);
      if (out.length >= maxCount) return;
    }
    return;
  }
  const obj = node as Record<string, any>;
  if (obj.videoRenderer && typeof obj.videoRenderer === 'object') {
    out.push(obj.videoRenderer);
    if (out.length >= maxCount) return;
  }
  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      collectVideoRenderers(val, out, maxCount);
      if (out.length >= maxCount) return;
    }
  }
}

function readTextRuns(field: any): string {
  if (!field) return '';
  if (typeof field.simpleText === 'string') return field.simpleText;
  if (Array.isArray(field.runs)) {
    return field.runs.map((r: any) => String(r?.text || '')).join('');
  }
  return '';
}

/**
 * Direct YouTube Innertube JSON search (~0.3–0.9s vs ~2.4s spawning yt-dlp).
 * Falls back cleanly to yt-dlp if Innertube fails or returns 0 items.
 */
export async function fastSearchYouTubeInnertube(
  query: string,
  limit = 12
): Promise<SearchResultItem[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6_000);
  try {
    const resp = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8'
      },
      body: JSON.stringify({
        query,
        context: {
          client: {
            clientName: 'WEB',
            clientVersion: '2.20250101.00.00',
            hl: 'pt',
            gl: 'BR'
          }
        }
      }),
      signal: controller.signal
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as Record<string, any>;
    const renderers: Record<string, any>[] = [];
    collectVideoRenderers(data?.contents, renderers, limit * 2);

    const seen = new Set<string>();
    const results: SearchResultItem[] = [];
    for (const r of renderers) {
      const id = typeof r.videoId === 'string' ? r.videoId : '';
      if (!id || seen.has(id)) continue;
      const title = readTextRuns(r.title).trim();
      if (!title) continue;
      seen.add(id);

      const uploader =
        readTextRuns(r.ownerText).trim() ||
        readTextRuns(r.longBylineText).trim() ||
        readTextRuns(r.shortBylineText).trim() ||
        'YouTube';
      const durationSec = parseDurationLabelToSec(readTextRuns(r.lengthText));
      const thumbs = Array.isArray(r.thumbnail?.thumbnails) ? r.thumbnail.thumbnails : [];
      const bestThumb = thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

      results.push({
        id,
        title,
        uploader,
        durationSec,
        thumbnailUrl: bestThumb,
        webpageUrl: `https://www.youtube.com/watch?v=${id}`
      });
      if (results.length >= limit) break;
    }
    return results;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export function buildStandardVideoOptions() {
  return FormatMapper.buildVideoOptions([
    { height: 1080, vcodec: 'avc1', acodec: 'none' },
    { height: 720, vcodec: 'avc1', acodec: 'none' },
    { height: 480, vcodec: 'avc1', acodec: 'none' },
    { height: 360, vcodec: 'avc1', acodec: 'none' }
  ]);
}

/**
 * Ultra-fast (~300–500ms) metadata preview for YouTube single videos and Spotify tracks,
 * allowing the UI to display title, artwork, and clickable download options immediately
 * while the full yt-dlp inspect hydrates exact resolutions, file sizes, and stream tokens.
 */
export async function fastInspectMediaPreview(rawUrl: string): Promise<ExtractedMediaInfo | null> {
  if (SpotifyResolver.isSpotifyUrl(rawUrl)) {
    const ref = SpotifyResolver.parseSpotifyUrl(rawUrl);
    if (ref?.type === 'track') {
      const track = await SpotifyResolver.fetchTrackMetadata(rawUrl).catch(() => null);
      if (!track) return null;
      return {
        kind: 'single',
        sourceUrl: rawUrl,
        title: track.title,
        uploader: track.artist,
        durationSec: track.durationSec,
        thumbnailUrl: track.coverUrl,
        extractor: 'Spotify → YouTube Music',
        videoOptions: buildStandardVideoOptions(),
        audioOptions: FormatMapper.buildAudioOptions(track.durationSec)
      };
    }
    return null;
  }

  const kind = UrlDetector.classifyUrl(rawUrl);
  if (kind === 'PURE_PLAYLIST') return null;

  const videoId = extractYouTubeVideoId(rawUrl);
  if (!videoId) return null;

  const canonical = `https://www.youtube.com/watch?v=${videoId}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3_500);
  try {
    const resp = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(canonical)}&format=json`,
      {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: controller.signal
      }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      title?: string;
      author_name?: string;
      thumbnail_url?: string;
    };
    if (!data.title) return null;
    return {
      kind: 'single',
      sourceUrl: canonical,
      title: data.title,
      uploader: data.author_name || 'YouTube',
      durationSec: 0,
      thumbnailUrl: data.thumbnail_url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      extractor: 'youtube',
      videoOptions: buildStandardVideoOptions(),
      audioOptions: FormatMapper.buildAudioOptions(0)
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

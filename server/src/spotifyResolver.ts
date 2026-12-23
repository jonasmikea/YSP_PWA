import type { ExtractedPlaylistInfo, PlaylistEntryItem, SearchResultItem } from './types.js';

export type SpotifyEntityType = 'track' | 'album' | 'playlist';

export interface SpotifyUrlInfo {
  type: SpotifyEntityType;
  id: string;
}

export interface SpotifyTrackMetadata {
  id: string;
  title: string;
  artist: string;
  durationSec: number;
  coverUrl?: string;
  canonicalUrl: string;
}

export interface SpotifyCollectionMetadata {
  id: string;
  type: SpotifyEntityType;
  title: string;
  uploader: string;
  coverUrl?: string;
  canonicalUrl: string;
  tracks: SpotifyTrackMetadata[];
}

const SPOTIFY_URL_REGEX =
  /https?:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|album|playlist)\/([A-Za-z0-9]+)/i;
const SPOTIFY_SHORT_REGEX = /https?:\/\/(?:spotify\.link|spoti\.fi)\/[^\s]+/i;
const NEXT_DATA_REGEX = /<script\s+id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i;
const SPOTIFY_TRACK_URI_REGEX = /spotify:track:([A-Za-z0-9]+)/i;

const UNWANTED_VERSION_TOKENS = [
  'live',
  'ao vivo',
  'remix',
  'cover',
  'karaoke',
  'instrumental',
  'slowed',
  'reverb',
  'nightcore',
  'sped up',
  '8d',
  'parody',
  'parodia',
  'reaction',
  'react',
  'tutorial',
  'piano version',
  'acoustic'
];

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';

function cleanText(input?: string | null): string {
  return (input || '').replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim();
}

function normalizeText(input: string): string {
  return cleanText(input)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function pickLargestImage(arr: unknown): string | undefined {
  if (!Array.isArray(arr) || arr.length === 0) return undefined;
  let bestUrl: string | undefined;
  let bestWidth = -1;
  for (const item of arr as Array<Record<string, unknown>>) {
    if (!item || typeof item.url !== 'string' || !item.url) continue;
    const width =
      typeof item.maxWidth === 'number'
        ? item.maxWidth
        : typeof item.width === 'number'
          ? item.width
          : 0;
    if (width >= bestWidth) {
      bestWidth = width;
      bestUrl = item.url;
    }
  }
  return bestUrl;
}

function extractEntityFromHtml(html: string): Record<string, any> | null {
  const match = html.match(NEXT_DATA_REGEX);
  if (!match?.[1]) return null;
  try {
    const parsed = JSON.parse(match[1]);
    return parsed?.props?.pageProps?.state?.data?.entity ?? null;
  } catch {
    return null;
  }
}

export const SpotifyResolver = {
  MIN_MATCH_SCORE: 25,

  isSpotifyUrl(url?: string | null): boolean {
    if (!url) return false;
    return SPOTIFY_URL_REGEX.test(url) || SPOTIFY_SHORT_REGEX.test(url);
  },

  isShortSpotifyUrl(url?: string | null): boolean {
    if (!url) return false;
    return SPOTIFY_SHORT_REGEX.test(url);
  },

  parseSpotifyUrl(url?: string | null): SpotifyUrlInfo | null {
    if (!url) return null;
    const match = url.match(SPOTIFY_URL_REGEX);
    if (!match) return null;
    return { type: match[1].toLowerCase() as SpotifyEntityType, id: match[2] };
  },

  canonicalUrl(info: SpotifyUrlInfo): string {
    return `https://open.spotify.com/${info.type}/${info.id}`;
  },

  embedUrl(info: SpotifyUrlInfo): string {
    return `https://open.spotify.com/embed/${info.type}/${info.id}`;
  },

  async resolveCanonicalUrl(url: string): Promise<string> {
    if (!this.isShortSpotifyUrl(url)) return url;
    try {
      const resp = await fetch(url, {
        redirect: 'follow',
        headers: { 'User-Agent': USER_AGENT }
      });
      return resp.url || url;
    } catch {
      return url;
    }
  },

  parseTrackFromEmbedHtml(trackId: string, html: string): SpotifyTrackMetadata | null {
    const entity = extractEntityFromHtml(html);
    if (!entity) return null;
    const name = cleanText(entity.name || entity.title);
    if (!name) return null;

    const artists = Array.isArray(entity.artists)
      ? entity.artists
          .map((a: any) => cleanText(a?.name))
          .filter(Boolean)
          .join(', ')
      : cleanText(entity.subtitle);

    const durationMs = typeof entity.duration === 'number' ? entity.duration : 0;
    const coverUrl =
      pickLargestImage(entity.visualIdentity?.image) ||
      pickLargestImage(entity.coverArt?.sources);

    return {
      id: trackId,
      title: name,
      artist: artists || 'Spotify',
      durationSec: Math.max(0, Math.floor(durationMs / 1000)),
      coverUrl,
      canonicalUrl: `https://open.spotify.com/track/${trackId}`
    };
  },

  parseCollectionFromEmbedHtml(
    info: SpotifyUrlInfo,
    html: string
  ): SpotifyCollectionMetadata | null {
    const entity = extractEntityFromHtml(html);
    if (!entity || !Array.isArray(entity.trackList)) return null;

    const title = cleanText(entity.name || entity.title) || 'Playlist do Spotify';
    const uploader = cleanText(entity.subtitle || entity.authors?.[0]?.name) || 'Spotify';
    const coverUrl =
      pickLargestImage(entity.visualIdentity?.image) ||
      pickLargestImage(entity.coverArt?.sources);

    const tracks: SpotifyTrackMetadata[] = [];
    for (let i = 0; i < entity.trackList.length; i++) {
      const t = entity.trackList[i];
      const trackTitle = cleanText(t?.title);
      if (!trackTitle) continue;
      const trackArtist = cleanText(t?.subtitle) || uploader;
      const durationMs = typeof t?.duration === 'number' ? t.duration : 0;
      const uriMatch = typeof t?.uri === 'string' ? t.uri.match(SPOTIFY_TRACK_URI_REGEX) : null;
      const id = uriMatch?.[1] || t?.uid || `${info.id}_${i}`;
      tracks.push({
        id,
        title: trackTitle,
        artist: trackArtist,
        durationSec: Math.max(0, Math.floor(durationMs / 1000)),
        coverUrl,
        canonicalUrl: `https://open.spotify.com/track/${id}`
      });
    }

    if (tracks.length === 0) return null;

    return {
      id: info.id,
      type: info.type,
      title,
      uploader,
      coverUrl,
      canonicalUrl: this.canonicalUrl(info),
      tracks
    };
  },

  async fetchTrackMetadata(url: string): Promise<SpotifyTrackMetadata> {
    const resolvedUrl = await this.resolveCanonicalUrl(url);
    const parsed = this.parseSpotifyUrl(resolvedUrl);
    if (!parsed) throw new Error('Link do Spotify inválido ou não suportado.');
    if (parsed.type !== 'track') {
      throw new Error('Este link do Spotify é uma playlist ou álbum, não uma música única.');
    }

    const resp = await fetch(this.embedUrl(parsed), {
      headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8' }
    });
    if (resp.ok) {
      const html = await resp.text();
      const track = this.parseTrackFromEmbedHtml(parsed.id, html);
      if (track) return track;
    }

    const oembedResp = await fetch(
      `https://open.spotify.com/oembed?url=${encodeURIComponent(this.canonicalUrl(parsed))}`,
      { headers: { 'User-Agent': USER_AGENT } }
    );
    if (oembedResp.ok) {
      const data = (await oembedResp.json()) as Record<string, any>;
      const title = cleanText(data.title);
      if (title) {
        return {
          id: parsed.id,
          title,
          artist: 'Spotify',
          durationSec: 0,
          coverUrl: typeof data.thumbnail_url === 'string' ? data.thumbnail_url : undefined,
          canonicalUrl: this.canonicalUrl(parsed)
        };
      }
    }

    throw new Error('Não foi possível ler os metadados desta música do Spotify.');
  },

  async fetchCollectionMetadata(url: string): Promise<SpotifyCollectionMetadata> {
    const resolvedUrl = await this.resolveCanonicalUrl(url);
    const parsed = this.parseSpotifyUrl(resolvedUrl);
    if (!parsed) throw new Error('Link do Spotify inválido ou não suportado.');
    if (parsed.type === 'track') {
      throw new Error('Este link do Spotify é uma música única.');
    }

    const resp = await fetch(this.embedUrl(parsed), {
      headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8' }
    });
    if (!resp.ok) {
      throw new Error(`Spotify retornou HTTP ${resp.status} ao abrir a playlist/álbum.`);
    }
    const html = await resp.text();
    const collection = this.parseCollectionFromEmbedHtml(parsed, html);
    if (!collection) {
      throw new Error(
        'Não foi possível ler as faixas desta playlist/álbum do Spotify (verifique se ela é pública).'
      );
    }
    return collection;
  },

  toExtractedPlaylistInfo(collection: SpotifyCollectionMetadata): ExtractedPlaylistInfo {
    const entries: PlaylistEntryItem[] = collection.tracks.map((track, idx) => ({
      id: `sp_${track.id}`,
      index: idx + 1,
      title: track.title,
      uploader: track.artist,
      durationSec: track.durationSec,
      thumbnailUrl: track.coverUrl || collection.coverUrl,
      webpageUrl: track.canonicalUrl
    }));

    return {
      kind: 'playlist',
      sourceUrl: collection.canonicalUrl,
      title: collection.title,
      uploader:
        collection.uploader.toLowerCase() === 'spotify'
          ? 'Spotify'
          : `${collection.uploader} · Spotify`,
      thumbnailUrl: collection.coverUrl,
      entries
    };
  },

  buildTopicSearchQuery(title: string, artist: string): string {
    const cleanArtist = artist.split(/,|&|\sfeat\.|\sft\./i)[0]?.trim() || '';
    return [cleanArtist, title.trim(), 'Topic'].filter(Boolean).join(' ');
  },

  buildAudioSearchQuery(title: string, artist: string): string {
    const cleanArtist = artist.split(/,|&|\sfeat\.|\sft\./i)[0]?.trim() || '';
    return [cleanArtist, title.trim(), 'official audio'].filter(Boolean).join(' ');
  },

  unavailableTrackMessage(title: string, artist?: string): string {
    const cleanArtist = artist?.trim();
    const label =
      cleanArtist && cleanArtist.toLowerCase() !== 'spotify'
        ? `"${title}" (${cleanArtist})`
        : `"${title}"`;
    return `Não consigo baixar a música ${label} em específico porque ela não foi encontrada no YouTube. Que tal me mandar o link dessa música de outra plataforma (como YouTube Music, SoundCloud ou Vimeo)?`;
  },

  hasTitleMatch(candidateTitle: string, spotifyTitle: string): boolean {
    const candNorm = normalizeText(candidateTitle);
    const spotCore = normalizeText(
      spotifyTitle.replace(/\s*\([^)]*\)/g, '').replace(/\s*\[[^\]]*]/g, '')
    );
    if (!spotCore) return false;
    if (candNorm.includes(spotCore)) return true;

    const rawWords = spotCore.split(' ').filter(Boolean);
    const significant = rawWords.filter((w) => w.length >= 3);
    const words = significant.length > 0 ? significant : rawWords;
    if (words.length === 0) return false;
    const matched = words.filter((w) => candNorm.includes(w)).length;
    return matched * 2 >= words.length;
  },

  scoreYouTubeCandidate(params: {
    candidateTitle: string;
    candidateChannel: string;
    candidateDurationSec: number;
    spotifyTitle: string;
    spotifyArtist: string;
    spotifyDurationSec: number;
  }): number {
    let score = 0;
    const candTitleNorm = normalizeText(params.candidateTitle);
    const candChannelNorm = normalizeText(params.candidateChannel);
    const spotTitleNorm = normalizeText(params.spotifyTitle);
    const spotCoreTitleNorm = normalizeText(
      params.spotifyTitle.replace(/\s*\([^)]*\)/g, '').replace(/\s*\[[^\]]*]/g, '')
    );
    const primaryArtistNorm = normalizeText(
      params.spotifyArtist.split(/,|&|\sfeat\.|\sft\./i)[0] || ''
    );

    if (candChannelNorm.endsWith(' topic') || /-\s*topic$/i.test(params.candidateChannel.trim())) {
      score += 45;
    } else if (candChannelNorm.includes('vevo') || candChannelNorm.includes('official')) {
      score += 12;
    }

    if (primaryArtistNorm.length >= 2) {
      if (candChannelNorm.includes(primaryArtistNorm)) score += 20;
      if (candTitleNorm.includes(primaryArtistNorm)) score += 10;
    }

    if (spotTitleNorm.length >= 2 && candTitleNorm.includes(spotTitleNorm)) {
      score += 24;
    } else if (spotCoreTitleNorm.length >= 2 && candTitleNorm.includes(spotCoreTitleNorm)) {
      score += 18;
    }

    if (params.spotifyDurationSec > 0 && params.candidateDurationSec > 0) {
      const diff = Math.abs(params.candidateDurationSec - params.spotifyDurationSec);
      if (diff <= 3) score += 45;
      else if (diff <= 8) score += 30;
      else if (diff <= 15) score += 12;
      else if (diff > 45) score -= 30;
    }

    if (candTitleNorm.includes('official audio') || candTitleNorm.includes('audio oficial')) {
      score += 10;
    }
    if (candTitleNorm.includes('official music video') || candTitleNorm.includes('clipe oficial')) {
      score -= 8;
    }

    for (const token of UNWANTED_VERSION_TOKENS) {
      if (candTitleNorm.includes(token) && !spotTitleNorm.includes(token)) {
        score -= 25;
      }
    }

    return score;
  },

  pickBestYouTubeMatch(
    candidates: SearchResultItem[],
    spotifyTitle: string,
    spotifyArtist: string,
    spotifyDurationSec: number
  ): SearchResultItem | null {
    const relevant = candidates.filter((c) => this.hasTitleMatch(c.title, spotifyTitle));
    if (relevant.length === 0) return null;
    let best: SearchResultItem | null = null;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (const cand of relevant) {
      const score = this.scoreYouTubeCandidate({
        candidateTitle: cand.title,
        candidateChannel: cand.uploader,
        candidateDurationSec: cand.durationSec,
        spotifyTitle,
        spotifyArtist,
        spotifyDurationSec
      });
      if (score > bestScore) {
        bestScore = score;
        best = cand;
      }
    }
    return bestScore >= this.MIN_MATCH_SCORE ? best : null;
  }
};

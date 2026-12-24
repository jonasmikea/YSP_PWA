import type {
  DownloadJobPublic,
  FormatOption,
  InspectResponse,
  PlaylistEntryItem,
  SearchResultItem,
  ServerHealth
} from './types';

export const APP_VERSION = '1.1.0';
const STORAGE_API_KEY = 'ysp_pwa_api_base_url';
const URL_REGEX = /https?:\/\/[^\s<>"]+/i;

export function normalizeApiBaseUrl(raw?: string | null): string {
  const cleaned = (raw || '').trim().replace(/\/+$/, '');
  if (!cleaned) return '';
  if (!/^https?:\/\//i.test(cleaned)) return `https://${cleaned}`;
  return cleaned;
}

export function getDefaultApiBaseUrl(): string {
  const fromEnv = normalizeApiBaseUrl(
    (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE_URL
  );
  if (fromEnv) return fromEnv;
  if (typeof window !== 'undefined') {
    const host = window.location.hostname;
    if (host === 'localhost' || host === '127.0.0.1') {
      return `http://${host}:8787`;
    }
  }
  return '';
}

export function getSavedApiBaseUrl(): string {
  const defaultUrl = getDefaultApiBaseUrl();
  if (typeof window === 'undefined') return defaultUrl;
  try {
    const saved = window.localStorage.getItem(STORAGE_API_KEY);
    if (saved && saved.trim()) {
      const normalized = normalizeApiBaseUrl(saved);
      if (normalized === 'https://ysp-pwa-api.onrender.com' && defaultUrl && defaultUrl !== normalized) {
        window.localStorage.removeItem(STORAGE_API_KEY);
        return defaultUrl;
      }
      return normalized;
    }
  } catch {
    // ignore storage errors
  }
  return defaultUrl;
}

export function saveApiBaseUrl(url: string): string {
  const normalized = normalizeApiBaseUrl(url);
  if (typeof window !== 'undefined') {
    try {
      if (normalized) window.localStorage.setItem(STORAGE_API_KEY, normalized);
      else window.localStorage.removeItem(STORAGE_API_KEY);
    } catch {
      // ignore storage errors
    }
  }
  return normalized || getDefaultApiBaseUrl();
}

export function extractFirstUrl(text?: string | null): string | null {
  if (!text || !text.trim()) return null;
  const match = text.trim().match(URL_REGEX);
  if (!match) return null;
  return match[0].replace(/[.,)\]"']+$/, '');
}

export function extractShortcutUrlParam(search: string): string | null {
  try {
    const params = new URLSearchParams(search);
    const raw = params.get('url') || params.get('text') || params.get('q');
    return extractFirstUrl(raw);
  } catch {
    return null;
  }
}

export function formatDuration(seconds: number): string {
  if (!seconds || seconds <= 0) return '--:--';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function isIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/i.test(ua);
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return Boolean(nav.standalone) || window.matchMedia('(display-mode: standalone)').matches;
}

async function apiFetch<T>(baseUrl: string, path: string, init?: RequestInit): Promise<T> {
  if (!baseUrl) {
    throw new Error(
      'Servidor YSP ainda não configurado. Abra a aba Ajustes e informe a URL HTTPS do seu servidor (Render/Railway ou Cloudflare Tunnel).'
    );
  }
  const resp = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {})
    }
  });
  const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!resp.ok) {
    throw new Error(
      typeof data.error === 'string' ? data.error : `Erro HTTP ${resp.status} no servidor YSP.`
    );
  }
  return data as T;
}

export const yspApi = {
  checkHealth(baseUrl: string): Promise<ServerHealth> {
    return apiFetch<ServerHealth>(baseUrl, '/api/health');
  },

  searchYouTube(baseUrl: string, query: string, limit = 12): Promise<{ items: SearchResultItem[] }> {
    return apiFetch<{ items: SearchResultItem[] }>(
      baseUrl,
      `/api/search?q=${encodeURIComponent(query)}&limit=${limit}`
    );
  },

  inspectUrl(baseUrl: string, url: string, mode?: 'single' | 'playlist'): Promise<InspectResponse> {
    return apiFetch<InspectResponse>(baseUrl, '/api/inspect', {
      method: 'POST',
      body: JSON.stringify({ url, mode })
    });
  },

  createSingleJob(
    baseUrl: string,
    payload: {
      sourceUrl: string;
      title: string;
      artist: string;
      thumbnailUrl?: string;
      durationSec?: number;
      option: FormatOption;
    }
  ): Promise<DownloadJobPublic> {
    return apiFetch<DownloadJobPublic>(baseUrl, '/api/jobs', {
      method: 'POST',
      body: JSON.stringify({ mode: 'single', ...payload })
    });
  },

  createPlaylistJob(
    baseUrl: string,
    payload: {
      playlistTitle: string;
      uploader: string;
      thumbnailUrl?: string;
      option: FormatOption;
      entries: PlaylistEntryItem[];
    }
  ): Promise<DownloadJobPublic> {
    return apiFetch<DownloadJobPublic>(baseUrl, '/api/jobs', {
      method: 'POST',
      body: JSON.stringify({ mode: 'playlist', ...payload })
    });
  },

  getJob(baseUrl: string, jobId: string): Promise<DownloadJobPublic> {
    return apiFetch<DownloadJobPublic>(baseUrl, `/api/jobs/${encodeURIComponent(jobId)}`);
  },

  buildJobFileUrl(
    baseUrl: string,
    jobId: string,
    token: string,
    trackIndex?: number,
    inline = false
  ): string {
    const suffix =
      typeof trackIndex === 'number'
        ? `/api/jobs/${encodeURIComponent(jobId)}/tracks/${trackIndex}/file`
        : `/api/jobs/${encodeURIComponent(jobId)}/file`;
    const inlineParam = inline ? '&inline=1' : '';
    return `${baseUrl}${suffix}?token=${encodeURIComponent(token)}${inlineParam}`;
  },

  buildStreamUrl(baseUrl: string, streamToken: string): string {
    return `${baseUrl}/api/stream/${encodeURIComponent(streamToken)}`;
  },

  async fetchJobFileBlob(
    baseUrl: string,
    jobId: string,
    token: string,
    trackIndex?: number
  ): Promise<Blob> {
    const url = this.buildJobFileUrl(baseUrl, jobId, token, trackIndex, true);
    const resp = await fetch(url);
    if (!resp.ok) {
      throw new Error(`Falha ao baixar mídia do servidor (HTTP ${resp.status}).`);
    }
    return resp.blob();
  }
};

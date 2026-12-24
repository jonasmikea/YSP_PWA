import type { LibraryMediaItem, LibraryPlaylist, MediaType } from '../types';

const DB_NAME = 'ysp_pwa_library_v1';
const DB_VERSION = 1;
const STORE_MEDIA = 'media';
const STORE_PLAYLISTS = 'playlists';
const RESUME_STORAGE_KEY = 'ysp_pwa_resume_positions_v1';

interface StoredMediaRecord extends LibraryMediaItem {
  blob: Blob;
}

function openLibraryDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB indisponível neste navegador.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_MEDIA)) {
        const mediaStore = db.createObjectStore(STORE_MEDIA, { keyPath: 'id' });
        mediaStore.createIndex('createdAt', 'createdAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_PLAYLISTS)) {
        const plStore = db.createObjectStore(STORE_PLAYLISTS, { keyPath: 'id' });
        plStore.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Erro ao abrir biblioteca offline.'));
  });
}

function stripBlob(rec: StoredMediaRecord): LibraryMediaItem {
  const { blob: _ignored, ...meta } = rec;
  return meta;
}

export function inferMimeTypeFromName(fileName: string, fallbackType: MediaType): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.mp4') || lower.endsWith('.m4v') || lower.endsWith('.mov')) return 'video/mp4';
  if (lower.endsWith('.webm')) return fallbackType === 'VIDEO' ? 'video/webm' : 'audio/webm';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.m4a') || lower.endsWith('.aac')) return 'audio/mp4';
  if (lower.endsWith('.opus')) return 'audio/opus';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  return fallbackType === 'VIDEO' ? 'video/mp4' : 'audio/mpeg';
}

export function createLibraryId(prefix = 'media'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export const libraryDb = {
  async listMedia(): Promise<LibraryMediaItem[]> {
    const db = await openLibraryDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_MEDIA, 'readonly');
      const store = tx.objectStore(STORE_MEDIA);
      const items: LibraryMediaItem[] = [];
      const cursorReq = store.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          items.push(stripBlob(cursor.value as StoredMediaRecord));
          cursor.continue();
        } else {
          items.sort((a, b) => b.createdAt - a.createdAt);
          resolve(items);
        }
      };
      cursorReq.onerror = () => reject(cursorReq.error);
    });
  },

  async saveMedia(item: LibraryMediaItem, blob: Blob): Promise<LibraryMediaItem> {
    const db = await openLibraryDb();
    const record: StoredMediaRecord = { ...item, blob };
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_MEDIA, 'readwrite');
      tx.objectStore(STORE_MEDIA).put(record);
      tx.oncomplete = () => resolve(item);
      tx.onerror = () => reject(tx.error || new Error('Não foi possível salvar na Biblioteca.'));
    });
  },

  async getMediaBlob(id: string): Promise<{ meta: LibraryMediaItem; blob: Blob } | null> {
    const db = await openLibraryDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_MEDIA, 'readonly');
      const req = tx.objectStore(STORE_MEDIA).get(id);
      req.onsuccess = () => {
        const rec = req.result as StoredMediaRecord | undefined;
        if (!rec || !rec.blob) {
          resolve(null);
          return;
        }
        resolve({ meta: stripBlob(rec), blob: rec.blob });
      };
      req.onerror = () => reject(req.error);
    });
  },

  async deleteMedia(id: string): Promise<void> {
    const db = await openLibraryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_MEDIA, STORE_PLAYLISTS], 'readwrite');
      tx.objectStore(STORE_MEDIA).delete(id);
      const plStore = tx.objectStore(STORE_PLAYLISTS);
      const cursorReq = plStore.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) return;
        const pl = cursor.value as LibraryPlaylist;
        if (pl.itemIds.includes(id)) {
          cursor.update({
            ...pl,
            itemIds: pl.itemIds.filter((itemId) => itemId !== id),
            updatedAt: Date.now()
          });
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },

  async listPlaylists(): Promise<LibraryPlaylist[]> {
    const db = await openLibraryDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PLAYLISTS, 'readonly');
      const req = tx.objectStore(STORE_PLAYLISTS).getAll();
      req.onsuccess = () => {
        const list = (req.result as LibraryPlaylist[]) || [];
        list.sort((a, b) => b.updatedAt - a.updatedAt);
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  },

  async savePlaylist(playlist: LibraryPlaylist): Promise<LibraryPlaylist> {
    const db = await openLibraryDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PLAYLISTS, 'readwrite');
      tx.objectStore(STORE_PLAYLISTS).put(playlist);
      tx.oncomplete = () => resolve(playlist);
      tx.onerror = () => reject(tx.error);
    });
  },

  async deletePlaylist(id: string): Promise<void> {
    const db = await openLibraryDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PLAYLISTS, 'readwrite');
      tx.objectStore(STORE_PLAYLISTS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
};

export function triggerDeviceBlobDownload(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
}

export async function exportBlobToSmartphone(
  blob: Blob,
  fileName: string,
  title: string,
  preferNativeShare = false
): Promise<'shared' | 'downloaded'> {
  if (preferNativeShare && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([blob], fileName, { type: blob.type || 'application/octet-stream' });
      const navWithCanShare = navigator as Navigator & {
        canShare?: (data: ShareData) => boolean;
      };
      if (!navWithCanShare.canShare || navWithCanShare.canShare({ files: [file] })) {
        await navigator.share({ title, files: [file] });
        return 'shared';
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'shared';
      }
      // Fall through to standard file download
    }
  }
  triggerDeviceBlobDownload(blob, fileName);
  return 'downloaded';
}

export function getResumePosition(trackId: string): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.localStorage.getItem(RESUME_STORAGE_KEY);
    if (!raw) return 0;
    const map = JSON.parse(raw) as Record<string, number>;
    const val = map[trackId];
    return typeof val === 'number' && Number.isFinite(val) && val > 3 ? val : 0;
  } catch {
    return 0;
  }
}

export function saveResumePosition(trackId: string, seconds: number, duration: number): void {
  if (typeof window === 'undefined' || !trackId) return;
  try {
    const raw = window.localStorage.getItem(RESUME_STORAGE_KEY);
    const map: Record<string, number> = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    if (duration > 0 && seconds >= duration - 4) {
      delete map[trackId];
    } else if (seconds >= 3) {
      map[trackId] = Math.floor(seconds);
    }
    const keys = Object.keys(map);
    if (keys.length > 200) {
      for (const oldKey of keys.slice(0, keys.length - 200)) {
        delete map[oldKey];
      }
    }
    window.localStorage.setItem(RESUME_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

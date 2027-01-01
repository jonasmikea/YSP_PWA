import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ClipboardPaste,
  Clock,
  Download,
  Home,
  Library,
  Link as LinkIcon,
  Loader2,
  Search,
  Settings,
  X
} from 'lucide-react';
import type {
  DownloadJobPublic,
  ExtractedMediaInfo,
  ExtractedPlaylistInfo,
  FormatOption,
  LibraryMediaItem,
  LibraryPlaylist,
  PlayableTrack,
  PlaylistEntryItem,
  RepeatMode,
  SearchResultItem,
  ServerHealth
} from './types';
import {
  APP_VERSION,
  buildInstantSearchPreview,
  extractFirstUrl,
  extractShortcutUrlParam,
  formatDuration,
  getSavedApiBaseUrl,
  isIosSafari,
  isStandalonePwa,
  saveApiBaseUrl,
  yspApi
} from './api';
import { InspectSheet, type InspectSheetState } from './components/InspectSheet';
import { DownloadsTab, type JobAutoSaveState } from './components/DownloadsTab';
import { LibraryTab, mediaItemToPlayable } from './components/LibraryTab';
import { PlayerOverlay } from './components/PlayerOverlay';
import { SettingsTab } from './components/SettingsTab';
import {
  createLibraryId,
  exportBlobToSmartphone,
  inferMimeTypeFromName,
  libraryDb,
  triggerDeviceBlobDownload
} from './storage/libraryDb';

type TabId = 'home' | 'downloads' | 'library' | 'settings';

const SUPPORTED_PLATFORMS = [
  { name: 'YouTube', color: '#FF0033' },
  { name: 'YT Music', color: '#FF3B5C' },
  { name: 'Spotify', color: '#1DB954' },
  { name: 'TikTok', color: '#25F4EE' },
  { name: 'Instagram', color: '#E1306C' },
  { name: 'SoundCloud', color: '#FF6600' }
];

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabId>('home');
  const [apiBaseUrl, setApiBaseUrl] = useState<string>(() => getSavedApiBaseUrl());
  const [health, setHealth] = useState<ServerHealth | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);

  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [results, setResults] = useState<SearchResultItem[]>([]);

  const [sheet, setSheet] = useState<InspectSheetState>({ kind: 'hidden' });
  const inspectSeqRef = useRef(0);
  const inspectCacheRef = useRef<Map<string, { data: import('./types').InspectResponse; expiresAt: number }>>(
    new Map()
  );
  const [jobs, setJobs] = useState<DownloadJobPublic[]>([]);
  const [autoSaveByJob, setAutoSaveByJob] = useState<Record<string, JobAutoSaveState>>({});
  const autoSaveStartedRef = useRef<Set<string>>(new Set());

  // Offline Library state
  const [libraryItems, setLibraryItems] = useState<LibraryMediaItem[]>([]);
  const [playlists, setPlaylists] = useState<LibraryPlaylist[]>([]);

  // Global Persistent Player state
  const [playerQueue, setPlayerQueue] = useState<PlayableTrack[]>([]);
  const [playerIndex, setPlayerIndex] = useState<number>(-1);
  const [playerShuffle, setPlayerShuffle] = useState(false);
  const [playerRepeat, setPlayerRepeat] = useState<RepeatMode>('off');
  const [playerExpanded, setPlayerExpanded] = useState(false);
  const [playerIsPlaying, setPlayerIsPlaying] = useState(false);

  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3600);
  }, []);

  const reloadLibrary = useCallback(async () => {
    try {
      const [media, pls] = await Promise.all([libraryDb.listMedia(), libraryDb.listPlaylists()]);
      setLibraryItems(media);
      setPlaylists(pls);
    } catch {
      // ignore IndexedDB unavailable in private browsing
    }
  }, []);

  useEffect(() => {
    void reloadLibrary();
  }, [reloadLibrary]);

  const refreshHealth = useCallback(
    async (targetUrl = apiBaseUrl) => {
      if (!targetUrl) {
        setHealth(null);
        return;
      }
      setCheckingHealth(true);
      try {
        const res = await yspApi.checkHealth(targetUrl);
        setHealth(res);
      } catch {
        setHealth(null);
      } finally {
        setCheckingHealth(false);
      }
    },
    [apiBaseUrl]
  );

  useEffect(() => {
    void refreshHealth(apiBaseUrl);
  }, [apiBaseUrl, refreshHealth]);

  const inspectUrl = useCallback(
    async (rawUrl: string, instantPreview?: ExtractedMediaInfo) => {
      const clean = extractFirstUrl(rawUrl) || rawUrl.trim();
      if (!clean) return;
      const seq = ++inspectSeqRef.current;

      // 1. Instant 0ms hit from local 5-minute client cache
      const cached = inspectCacheRef.current.get(clean);
      if (cached && cached.expiresAt > Date.now()) {
        setSheet({ kind: 'ready', data: cached.data, hydrating: false });
        return;
      }

      // 2. If called from a search result, open options sheet at 0ms immediately!
      if (instantPreview) {
        setSheet({ kind: 'ready', data: instantPreview, hydrating: true });
      } else {
        setSheet({ kind: 'loading', url: clean });
      }

      let fullResolved = false;

      // 3. For pasted URLs (YouTube / Spotify), race fast preview (~0.4s) in parallel
      if (!instantPreview) {
        void yspApi
          .inspectUrlFast(apiBaseUrl, clean)
          .then((fastRes) => {
            if (fullResolved || inspectSeqRef.current !== seq) return;
            if (fastRes.fast && fastRes.data) {
              if (fastRes.full) {
                fullResolved = true;
                inspectCacheRef.current.set(clean, {
                  data: fastRes.data,
                  expiresAt: Date.now() + 5 * 60_000
                });
                setSheet({ kind: 'ready', data: fastRes.data, hydrating: false });
              } else {
                setSheet({ kind: 'ready', data: fastRes.data, hydrating: true });
              }
            }
          })
          .catch(() => {
            // ignore fast preview errors — full inspect handles everything
          });
      }

      try {
        const data = await yspApi.inspectUrl(apiBaseUrl, clean);
        fullResolved = true;
        inspectCacheRef.current.set(clean, {
          data,
          expiresAt: Date.now() + 5 * 60_000
        });
        if (inspectSeqRef.current === seq) {
          setSheet((prev) => (prev.kind === 'hidden' ? prev : { kind: 'ready', data, hydrating: false }));
        }
      } catch (err) {
        fullResolved = true;
        if (inspectSeqRef.current === seq) {
          setSheet((prev) => {
            // Keep instant preview clickable for download if it's already open; only replace loading state with error
            if (prev.kind === 'ready') {
              return { ...prev, hydrating: false };
            }
            return {
              kind: 'error',
              url: clean,
              message: err instanceof Error ? err.message : 'Falha ao analisar o link.'
            };
          });
        }
      }
    },
    [apiBaseUrl]
  );

  // Auto-handle Apple Shortcut deep link (?url=https://...)
  useEffect(() => {
    const incoming = extractShortcutUrlParam(window.location.search);
    if (incoming) {
      setQuery(incoming);
      void inspectUrl(incoming);
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [inspectUrl]);

  // Poll active server jobs every 1.2s
  useEffect(() => {
    const activeIds = jobs
      .filter((j) => j.status === 'QUEUED' || j.status === 'RUNNING' || j.status === 'PACKAGING')
      .map((j) => j.id);
    if (activeIds.length === 0 || !apiBaseUrl) return;

    const timer = window.setInterval(() => {
      void Promise.all(
        activeIds.map(async (id) => {
          try {
            const updated = await yspApi.getJob(apiBaseUrl, id);
            setJobs((prev) => prev.map((j) => (j.id === id ? updated : j)));
          } catch {
            // keep last known state on temporary network blip
          }
        })
      );
    }, 1200);

    return () => window.clearInterval(timer);
  }, [jobs, apiBaseUrl]);

  // Dual Auto-Save: automatically save EVERY completed download into Offline Library (IndexedDB)
  // AND trigger local file download to the smartphone without prompting!
  useEffect(() => {
    if (!apiBaseUrl) return;

    for (const job of jobs) {
      if (job.mode === 'single' && job.status === 'READY') {
        const key = `single:${job.id}`;
        if (autoSaveStartedRef.current.has(key)) continue;
        autoSaveStartedRef.current.add(key);

        setAutoSaveByJob((prev) => ({
          ...prev,
          [job.id]: { status: 'saving' }
        }));

        void (async () => {
          try {
            const blob = await yspApi.fetchJobFileBlob(apiBaseUrl, job.id, job.downloadToken);
            const fileName =
              job.fileName || `${job.title}.${job.mediaType === 'VIDEO' ? 'mp4' : 'mp3'}`;
            const mimeType = blob.type || inferMimeTypeFromName(fileName, job.mediaType);
            const typedBlob = blob.type ? blob : new Blob([blob], { type: mimeType });
            const item: LibraryMediaItem = {
              id: createLibraryId('media'),
              title: job.title,
              artist: job.artist || 'YSP',
              mediaType: job.mediaType,
              fileName,
              mimeType,
              fileSizeBytes: typedBlob.size || job.fileSizeBytes || 0,
              durationSec: 0,
              thumbnailUrl: job.thumbnailUrl,
              formatLabel: job.formatLabel,
              sourceJobId: job.id,
              createdAt: Date.now()
            };

            await libraryDb.saveMedia(item, typedBlob);
            await reloadLibrary();

            setAutoSaveByJob((prev) => ({
              ...prev,
              [job.id]: { status: 'saved', libraryId: item.id }
            }));

            // Also trigger automatic local save to smartphone/device
            triggerDeviceBlobDownload(typedBlob, fileName);
            showToast(
              isIosSafari()
                ? `"${job.title}" salvo na Biblioteca Offline! Toque em "Salvar no celular" para gravar em Arquivos.`
                : `"${job.title}" salvo na Biblioteca Offline e no aparelho!`
            );
          } catch (err) {
            setAutoSaveByJob((prev) => ({
              ...prev,
              [job.id]: {
                status: 'error',
                error: err instanceof Error ? err.message : 'Erro ao salvar offline.'
              }
            }));
          }
        })();
      }

      if (job.mode === 'playlist' && job.status === 'READY') {
        const key = `playlist:${job.id}`;
        if (autoSaveStartedRef.current.has(key)) continue;
        autoSaveStartedRef.current.add(key);

        setAutoSaveByJob((prev) => ({
          ...prev,
          [job.id]: { status: 'saving', savedTrackIds: {} }
        }));

        void (async () => {
          const savedTrackIds: Record<number, string> = {};
          const savedOrderedIds: string[] = [];
          try {
            const completedTracks = job.tracks.filter((t) => t.status === 'COMPLETED');
            for (const tr of completedTracks) {
              try {
                const blob = await yspApi.fetchJobFileBlob(
                  apiBaseUrl,
                  job.id,
                  job.downloadToken,
                  tr.index
                );
                const fileName =
                  tr.fileName || `${tr.title}.${job.mediaType === 'VIDEO' ? 'mp4' : 'mp3'}`;
                const mimeType = blob.type || inferMimeTypeFromName(fileName, job.mediaType);
                const typedBlob = blob.type ? blob : new Blob([blob], { type: mimeType });
                const item: LibraryMediaItem = {
                  id: createLibraryId('media'),
                  title: tr.title,
                  artist: tr.artist || job.artist || 'Playlist',
                  mediaType: job.mediaType,
                  fileName,
                  mimeType,
                  fileSizeBytes: typedBlob.size || tr.fileSizeBytes || 0,
                  durationSec: 0,
                  thumbnailUrl: job.thumbnailUrl,
                  formatLabel: job.formatLabel,
                  sourceJobId: job.id,
                  createdAt: Date.now()
                };
                await libraryDb.saveMedia(item, typedBlob);
                savedTrackIds[tr.index] = item.id;
                savedOrderedIds.push(item.id);
              } catch {
                // continue saving remaining playlist tracks
              }
            }

            if (savedOrderedIds.length > 0) {
              const now = Date.now();
              await libraryDb.savePlaylist({
                id: createLibraryId('pl'),
                name: job.title,
                itemIds: savedOrderedIds,
                thumbnailUrl: job.thumbnailUrl,
                createdAt: now,
                updatedAt: now
              });
            }

            await reloadLibrary();
            setAutoSaveByJob((prev) => ({
              ...prev,
              [job.id]: { status: 'saved', savedTrackIds }
            }));

            // Also auto-trigger ZIP download to smartphone on desktop/Android
            if (!isIosSafari() && job.fileName) {
              const zipUrl = yspApi.buildJobFileUrl(apiBaseUrl, job.id, job.downloadToken);
              const anchor = document.createElement('a');
              anchor.href = zipUrl;
              anchor.download = job.fileName;
              document.body.appendChild(anchor);
              anchor.click();
              document.body.removeChild(anchor);
            }

            showToast(
              `Playlist "${job.title}" (${savedOrderedIds.length} faixas) salva na Biblioteca Offline!`
            );
          } catch (err) {
            setAutoSaveByJob((prev) => ({
              ...prev,
              [job.id]: {
                status: 'error',
                savedTrackIds,
                error: err instanceof Error ? err.message : 'Erro ao salvar playlist.'
              }
            }));
          }
        })();
      }
    }
  }, [jobs, apiBaseUrl, reloadLibrary, showToast]);

  const handlePlayTracks = useCallback(
    (tracks: PlayableTrack[], startIndex = 0, shuffle = false, expandNow = false) => {
      if (tracks.length === 0) return;
      const chosenIndex = shuffle
        ? Math.floor(Math.random() * tracks.length)
        : Math.max(0, Math.min(tracks.length - 1, startIndex));
      setPlayerQueue(tracks);
      setPlayerIndex(chosenIndex);
      setPlayerShuffle(shuffle);
      if (expandNow || tracks[chosenIndex]?.mediaType === 'VIDEO') {
        setPlayerExpanded(true);
      }
    },
    []
  );

  const handlePlayLibraryId = useCallback(
    (libraryId: string) => {
      const idx = libraryItems.findIndex((it) => it.id === libraryId);
      if (idx >= 0) {
        handlePlayTracks(libraryItems.map(mediaItemToPlayable), idx, false, true);
        return;
      }
      // Fallback: reload and play single item
      void libraryDb.listMedia().then((fresh) => {
        setLibraryItems(fresh);
        const freshIdx = fresh.findIndex((it) => it.id === libraryId);
        if (freshIdx >= 0) {
          handlePlayTracks(fresh.map(mediaItemToPlayable), freshIdx, false, true);
        }
      });
    },
    [libraryItems, handlePlayTracks]
  );

  const handleExportLibraryItem = useCallback(
    async (item: LibraryMediaItem, preferShare = false) => {
      try {
        const found = await libraryDb.getMediaBlob(item.id);
        if (!found) {
          showToast('Arquivo não encontrado na biblioteca.');
          return;
        }
        const outcome = await exportBlobToSmartphone(
          found.blob,
          found.meta.fileName,
          found.meta.title,
          preferShare
        );
        if (outcome === 'downloaded') {
          showToast(`"${found.meta.title}" enviado para os arquivos do celular!`);
        }
      } catch {
        showToast('Não foi possível exportar o arquivo.');
      }
    },
    [showToast]
  );

  const handleExportLibraryId = useCallback(
    (libraryId: string) => {
      const item = libraryItems.find((i) => i.id === libraryId);
      if (item) {
        void handleExportLibraryItem(item, false);
      } else {
        void libraryDb.getMediaBlob(libraryId).then((found) => {
          if (found) {
            void exportBlobToSmartphone(
              found.blob,
              found.meta.fileName,
              found.meta.title,
              false
            );
          }
        });
      }
    },
    [libraryItems, handleExportLibraryItem]
  );

  const handleDeleteLibraryItem = useCallback(
    async (itemId: string) => {
      await libraryDb.deleteMedia(itemId);
      await reloadLibrary();
      showToast('Arquivo removido da Biblioteca Offline.');
    },
    [reloadLibrary, showToast]
  );

  const handleImportFiles = useCallback(
    async (files: FileList) => {
      let importedCount = 0;
      for (const file of Array.from(files)) {
        const isVideo =
          file.type.startsWith('video/') || /\.(mp4|m4v|mov|webm)$/i.test(file.name);
        const mediaType = isVideo ? 'VIDEO' : 'AUDIO';
        const cleanTitle = file.name.replace(/\.[^.]+$/, '');
        const mimeType = file.type || inferMimeTypeFromName(file.name, mediaType);
        const item: LibraryMediaItem = {
          id: createLibraryId('local'),
          title: cleanTitle || file.name,
          artist: 'Importado do celular',
          mediaType,
          fileName: file.name,
          mimeType,
          fileSizeBytes: file.size,
          durationSec: 0,
          formatLabel: mediaType === 'VIDEO' ? 'Vídeo Local' : 'Áudio Local',
          createdAt: Date.now()
        };
        await libraryDb.saveMedia(item, file);
        importedCount += 1;
      }
      await reloadLibrary();
      if (importedCount > 0) {
        showToast(`${importedCount} arquivo(s) importado(s) para a Biblioteca Offline!`);
      }
    },
    [reloadLibrary, showToast]
  );

  const handleCreatePlaylist = useCallback(
    async (name: string) => {
      const now = Date.now();
      await libraryDb.savePlaylist({
        id: createLibraryId('pl'),
        name,
        itemIds: [],
        createdAt: now,
        updatedAt: now
      });
      await reloadLibrary();
      showToast(`Playlist "${name}" criada!`);
    },
    [reloadLibrary, showToast]
  );

  const handleDeletePlaylist = useCallback(
    async (playlistId: string) => {
      await libraryDb.deletePlaylist(playlistId);
      await reloadLibrary();
      showToast('Playlist removida.');
    },
    [reloadLibrary, showToast]
  );

  const handleToggleTrackInPlaylist = useCallback(
    async (playlistId: string, itemId: string) => {
      const target = playlists.find((p) => p.id === playlistId);
      if (!target) return;
      const exists = target.itemIds.includes(itemId);
      const nextIds = exists
        ? target.itemIds.filter((id) => id !== itemId)
        : [...target.itemIds, itemId];
      await libraryDb.savePlaylist({
        ...target,
        itemIds: nextIds,
        updatedAt: Date.now()
      });
      await reloadLibrary();
      showToast(exists ? `Removido de "${target.name}"` : `Adicionado a "${target.name}"`);
    },
    [playlists, reloadLibrary, showToast]
  );

  const handleStreamPreview = useCallback(
    (info: ExtractedMediaInfo, mode: 'audio' | 'video') => {
      const streamUrl =
        mode === 'video'
          ? info.streamVideoToken
            ? yspApi.buildStreamUrl(apiBaseUrl, info.streamVideoToken)
            : info.directVideoStreamUrl
          : info.streamAudioToken
            ? yspApi.buildStreamUrl(apiBaseUrl, info.streamAudioToken)
            : info.directAudioStreamUrl;

      if (!streamUrl) {
        showToast('Streaming indisponível para esta mídia. Baixe para ouvir offline.');
        return;
      }

      setSheet({ kind: 'hidden' });
      handlePlayTracks(
        [
          {
            id: `stream_${info.sourceUrl}_${mode}`,
            title: info.title,
            artist: info.uploader,
            mediaType: mode === 'video' ? 'VIDEO' : 'AUDIO',
            thumbnailUrl: info.thumbnailUrl,
            durationSec: info.durationSec,
            source: 'stream',
            streamUrl,
            formatLabel: mode === 'video' ? 'Streaming Vídeo' : 'Streaming Áudio'
          }
        ],
        0,
        false,
        true
      );
    },
    [apiBaseUrl, handlePlayTracks, showToast]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = query.trim();
    if (!raw) return;

    const url = extractFirstUrl(raw);
    if (url) {
      await inspectUrl(url);
      return;
    }

    setSearching(true);
    setSearchError(null);
    try {
      const res = await yspApi.searchYouTube(apiBaseUrl, raw, 12);
      setResults(res.items);
      if (res.items.length === 0) setSearchError('Nenhum resultado encontrado no YouTube.');
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Erro ao buscar no YouTube.');
    } finally {
      setSearching(false);
    }
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) return;
      setQuery(text.trim());
      const url = extractFirstUrl(text);
      if (url) {
        void inspectUrl(url);
      }
    } catch {
      showToast('Cole o link diretamente no campo acima.');
    }
  };

  const handleDownloadSingle = async (info: ExtractedMediaInfo, option: FormatOption) => {
    setSheet({ kind: 'hidden' });
    setActiveTab('downloads');
    try {
      const job = await yspApi.createSingleJob(apiBaseUrl, {
        sourceUrl: info.sourceUrl,
        title: info.title,
        artist: info.uploader,
        thumbnailUrl: info.thumbnailUrl,
        durationSec: info.durationSec,
        option
      });
      setJobs((prev) => [job, ...prev]);
      showToast(`Processando ${info.title}...`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Falha ao iniciar download.');
    }
  };

  const handleDownloadPlaylist = async (
    playlist: ExtractedPlaylistInfo,
    entries: PlaylistEntryItem[],
    option: FormatOption
  ) => {
    setSheet({ kind: 'hidden' });
    setActiveTab('downloads');
    try {
      const job = await yspApi.createPlaylistJob(apiBaseUrl, {
        playlistTitle: playlist.title,
        uploader: playlist.uploader,
        thumbnailUrl: playlist.thumbnailUrl,
        option,
        entries
      });
      setJobs((prev) => [job, ...prev]);
      showToast(`Playlist "${playlist.title}" enviada para a fila!`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Falha ao enfileirar playlist.');
    }
  };

  const activeJobsCount = jobs.filter(
    (j) => j.status === 'QUEUED' || j.status === 'RUNNING' || j.status === 'PACKAGING'
  ).length;
  const readyJobsCount = jobs.filter((j) => j.status === 'READY').length;
  const badgeCount = activeJobsCount + readyJobsCount;

  const isUrlInput = Boolean(extractFirstUrl(query));
  const showIosHint = isIosSafari() && !isStandalonePwa();
  const hasActiveTrack = playerIndex >= 0 && playerIndex < playerQueue.length;
  const currentTrackId = hasActiveTrack ? playerQueue[playerIndex]?.id : undefined;

  return (
    <div className={`app-shell ${hasActiveTrack ? 'has-mini-player' : ''}`}>
      <header className="topbar">
        <div className="brand">
          <img className="brand-logo" src="./icons/icon-192.png" alt="YSP" />
          <div>
            <div className="brand-name">YSP</div>
            <div className="brand-sub">iPhone / Web · v{APP_VERSION}</div>
          </div>
        </div>

        <button
          type="button"
          className="status-pill"
          onClick={() => setActiveTab('settings')}
          title="Configurar servidor YSP"
        >
          <span className={`status-dot ${health?.ok ? 'online' : 'offline'}`} />
          <span>
            {health?.ok
              ? 'Servidor OK'
              : checkingHealth && apiBaseUrl
                ? 'Conectando...'
                : 'Configurar API'}
          </span>
        </button>
      </header>

      <main className="main-area">
        {toast && (
          <div className="alert-banner" role="status">
            <span>{toast}</span>
          </div>
        )}

        {activeTab === 'home' && (
          <>
            <div>
              <h1 className="section-title">Explorar e Baixar</h1>
              <p className="section-sub">
                Cole um link do YouTube, Spotify, TikTok ou Instagram — ou busque uma música direto aqui.
              </p>
            </div>

            {!health?.ok && (
              <div className="alert-banner is-amber">
                <span>
                  {checkingHealth && apiBaseUrl
                    ? 'Conectando ao servidor de download separado...'
                    : apiBaseUrl
                      ? 'Servidor YSP iniciando ou offline. Como os servidores são separados, tente novamente em alguns segundos ou verifique em Ajustes.'
                      : 'Conecte o endereço do servidor YSP na aba Ajustes para começar.'}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setActiveTab('settings')}
                  style={{ flexShrink: 0 }}
                >
                  Ajustes
                </button>
              </div>
            )}

            <div className="alert-banner is-info" role="note">
              <Clock size={17} color="#FFB020" style={{ flexShrink: 0, marginTop: 2 }} />
              <span>
                <strong>Aviso (iPhone / Web):</strong> o download pode demorar alguns segundos para
                começar, pois o site e o servidor de conversão rodam em{' '}
                <strong>servidores separados</strong>. Todo arquivo baixado é salvo na{' '}
                <strong>Biblioteca Offline</strong> e disponibilizado no aparelho.
              </span>
            </div>

            <form onSubmit={(e) => void handleSubmit(e)}>
              <div className="search-box">
                {isUrlInput ? (
                  <LinkIcon size={18} color="#FF3B5C" style={{ flexShrink: 0 }} />
                ) : (
                  <Search size={18} color="#FF3B5C" style={{ flexShrink: 0 }} />
                )}
                <input
                  type="text"
                  className="search-input"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Colar link ou buscar música/vídeo..."
                  autoComplete="off"
                  autoCorrect="off"
                />
                {query && (
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 32, height: 32 }}
                    onClick={() => setQuery('')}
                    aria-label="Limpar"
                  >
                    <X size={15} />
                  </button>
                )}
                <button type="submit" className="btn btn-primary btn-sm">
                  {isUrlInput ? 'Analisar' : 'Buscar'}
                </button>
              </div>
            </form>

            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void handlePaste()}
              >
                <ClipboardPaste size={15} />
                Colar link
              </button>
              {showIosHint && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setActiveTab('settings')}
                >
                  Instalar no iPhone
                </button>
              )}
            </div>

            <div className="chips-row">
              {SUPPORTED_PLATFORMS.map((p) => (
                <span key={p.name} className="chip">
                  <span className="chip-dot" style={{ background: p.color }} />
                  {p.name}
                </span>
              ))}
            </div>

            {searching && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '16px 0' }}>
                <Loader2 size={20} className="spin" color="#FF3B5C" />
                <span className="section-sub">
                  Buscando no YouTube... (aguarde alguns segundos)
                </span>
              </div>
            )}

            {searchError && <div className="alert-banner is-error">{searchError}</div>}

            {results.length > 0 && (
              <div className="result-list">
                {results.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="result-row"
                      onClick={() => void inspectUrl(item.webpageUrl, buildInstantSearchPreview(item))}
                    >
                    <div className="thumb-wrap">
                      {item.thumbnailUrl && <img src={item.thumbnailUrl} alt={item.title} />}
                      <span className="duration-badge">{formatDuration(item.durationSec)}</span>
                    </div>
                    <div className="meta-col">
                      <p className="meta-title">{item.title}</p>
                      <p className="meta-sub">{item.uploader}</p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {activeTab === 'downloads' && (
          <DownloadsTab
            apiBaseUrl={apiBaseUrl}
            jobs={jobs}
            autoSaveByJob={autoSaveByJob}
            onRemoveJob={(id) => setJobs((prev) => prev.filter((j) => j.id !== id))}
            onPlayLibraryId={handlePlayLibraryId}
            onExportLibraryId={handleExportLibraryId}
          />
        )}

        {activeTab === 'library' && (
          <LibraryTab
            items={libraryItems}
            playlists={playlists}
            currentTrackId={currentTrackId}
            isPlaying={playerIsPlaying}
            onPlayTracks={(tracks, idx, shuffle) => handlePlayTracks(tracks, idx, shuffle, false)}
            onExportItem={(item, preferShare) => void handleExportLibraryItem(item, preferShare)}
            onDeleteItem={(id) => void handleDeleteLibraryItem(id)}
            onImportFiles={(files) => void handleImportFiles(files)}
            onCreatePlaylist={(name) => void handleCreatePlaylist(name)}
            onDeletePlaylist={(id) => void handleDeletePlaylist(id)}
            onToggleTrackInPlaylist={(plId, itemId) => void handleToggleTrackInPlaylist(plId, itemId)}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsTab
            apiBaseUrl={apiBaseUrl}
            health={health}
            checkingHealth={checkingHealth}
            onSaveApiBaseUrl={(url) => {
              const saved = saveApiBaseUrl(url);
              setApiBaseUrl(saved);
              showToast('Endereço do servidor atualizado!');
            }}
            onCheckHealth={() => void refreshHealth(apiBaseUrl)}
          />
        )}
      </main>

      <PlayerOverlay
        queue={playerQueue}
        currentIndex={playerIndex}
        shuffle={playerShuffle}
        repeat={playerRepeat}
        expanded={playerExpanded}
        onExpandChange={setPlayerExpanded}
        onIndexChange={setPlayerIndex}
        onShuffleChange={setPlayerShuffle}
        onRepeatChange={setPlayerRepeat}
        onPlayingStateChange={setPlayerIsPlaying}
        onRemoveFromQueue={(removeIdx) => {
          setPlayerQueue((prev) => prev.filter((_, i) => i !== removeIdx));
          setPlayerIndex((prevIdx) => {
            if (removeIdx < prevIdx) return prevIdx - 1;
            if (removeIdx === prevIdx) return Math.max(0, prevIdx - 1);
            return prevIdx;
          });
        }}
        onClosePlayer={() => {
          setPlayerQueue([]);
          setPlayerIndex(-1);
          setPlayerExpanded(false);
          setPlayerIsPlaying(false);
        }}
        onExportTrack={(track) => {
          if (track.libraryId) handleExportLibraryId(track.libraryId);
        }}
      />

      <nav className="bottom-nav" aria-label="Navegação principal">
        <div className="bottom-nav-inner">
          <button
            type="button"
            className={`nav-btn ${activeTab === 'home' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('home')}
          >
            <Home size={20} />
            <span>Início</span>
          </button>

          <button
            type="button"
            className={`nav-btn ${activeTab === 'downloads' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('downloads')}
          >
            <Download size={20} />
            <span>Downloads</span>
            {badgeCount > 0 && <span className="nav-count">{badgeCount}</span>}
          </button>

          <button
            type="button"
            className={`nav-btn ${activeTab === 'library' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('library')}
          >
            <Library size={20} />
            <span>Biblioteca</span>
            {libraryItems.length > 0 && <span className="nav-count">{libraryItems.length}</span>}
          </button>

          <button
            type="button"
            className={`nav-btn ${activeTab === 'settings' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('settings')}
          >
            <Settings size={20} />
            <span>Ajustes</span>
          </button>
        </div>
      </nav>

      <InspectSheet
        state={sheet}
        maxPlaylistItems={health?.limits.maxPlaylistItems ?? 25}
        onClose={() => {
          inspectSeqRef.current += 1;
          setSheet({ kind: 'hidden' });
        }}
        onRetry={(url) => void inspectUrl(url)}
        onStreamPreview={handleStreamPreview}
        onDownloadSingle={(info, opt) => void handleDownloadSingle(info, opt)}
        onDownloadPlaylist={(pl, entries, opt) => void handleDownloadPlaylist(pl, entries, opt)}
      />
    </div>
  );
};

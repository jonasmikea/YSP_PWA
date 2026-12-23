import React, { useCallback, useEffect, useState } from 'react';
import {
  ClipboardPaste,
  Clock,
  Download,
  Home,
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
  PlaylistEntryItem,
  SearchResultItem,
  ServerHealth
} from './types';
import {
  APP_VERSION,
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
import { DownloadsTab } from './components/DownloadsTab';
import { SettingsTab } from './components/SettingsTab';

type TabId = 'home' | 'downloads' | 'settings';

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
  const [jobs, setJobs] = useState<DownloadJobPublic[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  }, []);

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
    async (rawUrl: string) => {
      const clean = extractFirstUrl(rawUrl) || rawUrl.trim();
      if (!clean) return;
      setSheet({ kind: 'loading', url: clean });
      try {
        const data = await yspApi.inspectUrl(apiBaseUrl, clean);
        setSheet({ kind: 'ready', data });
      } catch (err) {
        setSheet({
          kind: 'error',
          url: clean,
          message: err instanceof Error ? err.message : 'Falha ao analisar o link.'
        });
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

  return (
    <div className="app-shell">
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
                ? 'Acordando...'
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
                    ? 'Acordando o servidor de download separado... isso pode levar até ~45 segundos na primeira vez.'
                    : apiBaseUrl
                      ? 'Servidor YSP iniciando ou offline. Como os servidores são separados, tente novamente em alguns segundos ou verifique em Ajustes.'
                      : 'Conecte o endereço do servidor YSP (Render grátis ou PC) na aba Ajustes para começar.'}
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
                <strong>Aviso (iPhone / Web):</strong> o download pode demorar um pouco para começar
                (até ~45s no primeiro pedido), pois o site e o servidor de conversão rodam em{' '}
                <strong>servidores separados</strong>.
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
                  Buscando no YouTube... (pode levar alguns segundos se o servidor separado estiver acordando)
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
                    onClick={() => void inspectUrl(item.webpageUrl)}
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
            onRemoveJob={(id) => setJobs((prev) => prev.filter((j) => j.id !== id))}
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
        onClose={() => setSheet({ kind: 'hidden' })}
        onRetry={(url) => void inspectUrl(url)}
        onDownloadSingle={(info, opt) => void handleDownloadSingle(info, opt)}
        onDownloadPlaylist={(pl, entries, opt) => void handleDownloadPlaylist(pl, entries, opt)}
      />
    </div>
  );
};

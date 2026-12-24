import React, { useMemo, useRef, useState } from 'react';
import {
  Download,
  Film,
  FolderPlus,
  Headphones,
  ListMusic,
  Music,
  Play,
  Plus,
  Search,
  Share2,
  Shuffle,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import type { LibraryMediaItem, LibraryPlaylist, PlayableTrack } from '../types';
import { formatBytes, formatDuration } from '../api';

type LibraryFilter = 'all' | 'audio' | 'video' | 'playlists';

interface LibraryTabProps {
  items: LibraryMediaItem[];
  playlists: LibraryPlaylist[];
  currentTrackId?: string;
  isPlaying: boolean;
  onPlayTracks: (tracks: PlayableTrack[], startIndex: number, shuffle?: boolean) => void;
  onExportItem: (item: LibraryMediaItem, preferShare?: boolean) => void;
  onDeleteItem: (itemId: string) => void;
  onImportFiles: (files: FileList) => void;
  onCreatePlaylist: (name: string) => void;
  onDeletePlaylist: (playlistId: string) => void;
  onToggleTrackInPlaylist: (playlistId: string, itemId: string) => void;
}

export function mediaItemToPlayable(item: LibraryMediaItem): PlayableTrack {
  return {
    id: item.id,
    title: item.title,
    artist: item.artist,
    mediaType: item.mediaType,
    thumbnailUrl: item.thumbnailUrl,
    durationSec: item.durationSec,
    source: 'offline',
    libraryId: item.id,
    fileName: item.fileName,
    formatLabel: item.formatLabel
  };
}

export const LibraryTab: React.FC<LibraryTabProps> = ({
  items,
  playlists,
  currentTrackId,
  isPlaying,
  onPlayTracks,
  onExportItem,
  onDeleteItem,
  onImportFiles,
  onCreatePlaylist,
  onDeletePlaylist,
  onToggleTrackInPlaylist
}) => {
  const [filter, setFilter] = useState<LibraryFilter>('all');
  const [search, setSearch] = useState('');
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [showCreatePlaylist, setShowCreatePlaylist] = useState(false);
  const [openPlaylistId, setOpenPlaylistId] = useState<string | null>(null);
  const [playlistPickerItemId, setPlaylistPickerItemId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const itemsById = useMemo(() => {
    const map = new Map<string, LibraryMediaItem>();
    for (const item of items) map.set(item.id, item);
    return map;
  }, [items]);

  const totalBytes = useMemo(
    () => items.reduce((acc, it) => acc + (it.fileSizeBytes || 0), 0),
    [items]
  );

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (filter === 'audio' && item.mediaType !== 'AUDIO') return false;
      if (filter === 'video' && item.mediaType !== 'VIDEO') return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.artist.toLowerCase().includes(q) ||
        item.fileName.toLowerCase().includes(q)
      );
    });
  }, [items, filter, search]);

  const audioCount = useMemo(() => items.filter((i) => i.mediaType === 'AUDIO').length, [items]);
  const videoCount = useMemo(() => items.filter((i) => i.mediaType === 'VIDEO').length, [items]);

  const openPlaylist = playlists.find((p) => p.id === openPlaylistId) || null;
  const openPlaylistItems = useMemo(() => {
    if (!openPlaylist) return [];
    return openPlaylist.itemIds
      .map((id) => itemsById.get(id))
      .filter((it): it is LibraryMediaItem => Boolean(it));
  }, [openPlaylist, itemsById]);

  const handleCreatePlaylistSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPlaylistName.trim();
    if (!trimmed) return;
    onCreatePlaylist(trimmed);
    setNewPlaylistName('');
    setShowCreatePlaylist(false);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
        <div>
          <h1 className="section-title">Biblioteca Offline</h1>
          <p className="section-sub">
            {items.length} {items.length === 1 ? 'arquivo salvo' : 'arquivos salvos'}
            {totalBytes > 0 ? ` · ${formatBytes(totalBytes)}` : ''} · toca sem internet
          </p>
        </div>

        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => fileInputRef.current?.click()}
          style={{ flexShrink: 0 }}
        >
          <Upload size={15} />
          Importar
        </button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="audio/*,video/*,.mp3,.m4a,.mp4,.opus,.wav,.webm"
          style={{ display: 'none' }}
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onImportFiles(e.target.files);
              e.target.value = '';
            }
          }}
        />
      </div>

      {/* Filter Pills */}
      <div className="lib-filter-row">
        <button
          type="button"
          className={`lib-pill ${filter === 'all' ? 'is-active' : ''}`}
          onClick={() => {
            setFilter('all');
            setOpenPlaylistId(null);
          }}
        >
          Todos ({items.length})
        </button>
        <button
          type="button"
          className={`lib-pill ${filter === 'audio' ? 'is-active' : ''}`}
          onClick={() => {
            setFilter('audio');
            setOpenPlaylistId(null);
          }}
        >
          <Headphones size={13} />
          Áudios ({audioCount})
        </button>
        <button
          type="button"
          className={`lib-pill ${filter === 'video' ? 'is-active' : ''}`}
          onClick={() => {
            setFilter('video');
            setOpenPlaylistId(null);
          }}
        >
          <Film size={13} />
          Vídeos ({videoCount})
        </button>
        <button
          type="button"
          className={`lib-pill ${filter === 'playlists' ? 'is-active' : ''}`}
          onClick={() => setFilter('playlists')}
        >
          <ListMusic size={13} />
          Playlists ({playlists.length})
        </button>
      </div>

      {/* Media List Mode */}
      {filter !== 'playlists' && (
        <>
          {items.length > 0 && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <div className="search-box" style={{ flex: 1, padding: '4px 10px' }}>
                <Search size={15} color="#9898A6" style={{ flexShrink: 0 }} />
                <input
                  type="text"
                  className="search-input"
                  style={{ height: 34, fontSize: '0.88rem' }}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filtrar na biblioteca..."
                />
                {search && (
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 26, height: 26 }}
                    onClick={() => setSearch('')}
                    aria-label="Limpar filtro"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
              {filteredItems.length > 0 && (
                <>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() =>
                      onPlayTracks(filteredItems.map(mediaItemToPlayable), 0, false)
                    }
                    title="Tocar tudo em sequência"
                  >
                    <Play size={14} />
                    Tocar
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() =>
                      onPlayTracks(filteredItems.map(mediaItemToPlayable), 0, true)
                    }
                    title="Tocar tudo no modo aleatório"
                    aria-label="Aleatório"
                  >
                    <Shuffle size={14} />
                  </button>
                </>
              )}
            </div>
          )}

          {filteredItems.length === 0 ? (
            <div className="card" style={{ textAlign: 'center', padding: '32px 18px' }}>
              <Music size={34} color="#9898A6" style={{ marginBottom: 8 }} />
              <h2 className="section-title" style={{ fontSize: '1.05rem' }}>
                {items.length === 0 ? 'Sua Biblioteca está vazia' : 'Nenhum arquivo encontrado'}
              </h2>
              <p className="section-sub">
                {items.length === 0
                  ? 'Tudo que você baixar no YSP é salvo automaticamente aqui para tocar offline — ou toque em Importar para adicionar músicas já salvas no celular.'
                  : 'Tente outro termo de busca ou mude o filtro acima.'}
              </p>
            </div>
          ) : (
            <div className="result-list">
              {filteredItems.map((item, idx) => {
                const isCurrent = currentTrackId === item.id;
                return (
                  <article
                    key={item.id}
                    className={`lib-row ${isCurrent ? 'is-playing' : ''}`}
                  >
                    <button
                      type="button"
                      className="lib-row-main"
                      onClick={() =>
                        onPlayTracks(filteredItems.map(mediaItemToPlayable), idx, false)
                      }
                    >
                      <div className="thumb-wrap" style={{ width: 58, height: 58 }}>
                        {item.thumbnailUrl ? (
                          <img src={item.thumbnailUrl} alt={item.title} />
                        ) : item.mediaType === 'VIDEO' ? (
                          <Film size={22} color="#FF3B5C" />
                        ) : (
                          <Headphones size={22} color="#FFB020" />
                        )}
                        <span
                          className="duration-badge"
                          style={{ background: isCurrent ? 'rgba(255,59,92,0.92)' : undefined }}
                        >
                          {isCurrent && isPlaying
                            ? 'TOCANDO'
                            : item.durationSec > 0
                              ? formatDuration(item.durationSec)
                              : item.mediaType === 'VIDEO'
                                ? 'MP4'
                                : 'ÁUDIO'}
                        </span>
                      </div>

                      <div className="meta-col">
                        <p className="meta-title" style={{ color: isCurrent ? '#FF6B84' : undefined }}>
                          {item.title}
                        </p>
                        <p className="meta-sub">
                          {item.artist} · {item.formatLabel}
                          {item.fileSizeBytes ? ` · ${formatBytes(item.fileSizeBytes)}` : ''}
                        </p>
                      </div>
                    </button>

                    <div className="lib-row-actions">
                      <button
                        type="button"
                        className="icon-btn"
                        style={{ width: 32, height: 32 }}
                        onClick={() => onExportItem(item, false)}
                        title="Salvar cópia no celular (Arquivos)"
                        aria-label="Salvar cópia no celular"
                      >
                        <Download size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        style={{ width: 32, height: 32 }}
                        onClick={() => onExportItem(item, true)}
                        title="Compartilhar arquivo"
                        aria-label="Compartilhar"
                      >
                        <Share2 size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        style={{ width: 32, height: 32 }}
                        onClick={() => setPlaylistPickerItemId(item.id)}
                        title="Adicionar à playlist"
                        aria-label="Adicionar à playlist"
                      >
                        <FolderPlus size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        style={{ width: 32, height: 32 }}
                        onClick={() => onDeleteItem(item.id)}
                        title="Remover da biblioteca offline"
                        aria-label="Excluir"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Playlists View */}
      {filter === 'playlists' && !openPlaylist && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="section-sub">Suas playlists offline</span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setShowCreatePlaylist((v) => !v)}
            >
              <Plus size={15} />
              Nova playlist
            </button>
          </div>

          {showCreatePlaylist && (
            <form onSubmit={handleCreatePlaylistSubmit} className="card" style={{ display: 'flex', gap: 8 }}>
              <input
                type="text"
                className="field-input"
                value={newPlaylistName}
                onChange={(e) => setNewPlaylistName(e.target.value)}
                placeholder="Nome da playlist (ex.: Treino, Favoritas)"
                autoFocus
              />
              <button type="submit" className="btn btn-primary btn-sm">
                Criar
              </button>
            </form>
          )}

          {playlists.length === 0 ? (
            <div className="card" style={{ textAlign: 'center', padding: '28px 18px' }}>
              <ListMusic size={32} color="#9898A6" style={{ marginBottom: 8 }} />
              <p className="section-sub">
                Playlists baixadas do YouTube/Spotify aparecem automaticamente aqui — ou crie suas próprias playlists acima.
              </p>
            </div>
          ) : (
            playlists.map((pl) => {
              const validTracks = pl.itemIds
                .map((id) => itemsById.get(id))
                .filter((it): it is LibraryMediaItem => Boolean(it));
              const thumb = pl.thumbnailUrl || validTracks[0]?.thumbnailUrl;
              return (
                <article key={pl.id} className="lib-row">
                  <button
                    type="button"
                    className="lib-row-main"
                    onClick={() => setOpenPlaylistId(pl.id)}
                  >
                    <div className="thumb-wrap" style={{ width: 58, height: 58 }}>
                      {thumb ? <img src={thumb} alt={pl.name} /> : <ListMusic size={22} color="#FF3B5C" />}
                    </div>
                    <div className="meta-col">
                      <p className="meta-title">{pl.name}</p>
                      <p className="meta-sub">
                        {validTracks.length} {validTracks.length === 1 ? 'faixa' : 'faixas'}
                      </p>
                    </div>
                  </button>
                  <div className="lib-row-actions">
                    {validTracks.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() =>
                          onPlayTracks(validTracks.map(mediaItemToPlayable), 0, false)
                        }
                      >
                        <Play size={14} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 32, height: 32 }}
                      onClick={() => onDeletePlaylist(pl.id)}
                      aria-label="Excluir playlist"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </article>
              );
            })
          )}
        </div>
      )}

      {/* Inside a specific playlist */}
      {filter === 'playlists' && openPlaylist && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setOpenPlaylistId(null)}
            >
              ← Voltar
            </button>
            <div style={{ display: 'flex', gap: 8 }}>
              {openPlaylistItems.length > 0 && (
                <>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() =>
                      onPlayTracks(openPlaylistItems.map(mediaItemToPlayable), 0, false)
                    }
                  >
                    <Play size={14} />
                    Tocar
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() =>
                      onPlayTracks(openPlaylistItems.map(mediaItemToPlayable), 0, true)
                    }
                  >
                    <Shuffle size={14} />
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="card">
            <strong style={{ fontSize: '1.05rem' }}>{openPlaylist.name}</strong>
            <p className="section-sub">{openPlaylistItems.length} faixa(s) offline</p>
          </div>

          {openPlaylistItems.length === 0 ? (
            <div className="card" style={{ textAlign: 'center', padding: '24px 16px' }}>
              <p className="section-sub">
                Playlist vazia. Na aba Todos/Áudios, toque no ícone de pasta para adicionar músicas aqui.
              </p>
            </div>
          ) : (
            openPlaylistItems.map((item, idx) => (
              <article key={item.id} className="lib-row">
                <button
                  type="button"
                  className="lib-row-main"
                  onClick={() =>
                    onPlayTracks(openPlaylistItems.map(mediaItemToPlayable), idx, false)
                  }
                >
                  <div className="thumb-wrap" style={{ width: 50, height: 50 }}>
                    {item.thumbnailUrl ? (
                      <img src={item.thumbnailUrl} alt={item.title} />
                    ) : (
                      <Headphones size={20} color="#FFB020" />
                    )}
                  </div>
                  <div className="meta-col">
                    <p className="meta-title">
                      {idx + 1}. {item.title}
                    </p>
                    <p className="meta-sub">{item.artist}</p>
                  </div>
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 32, height: 32 }}
                  onClick={() => onToggleTrackInPlaylist(openPlaylist.id, item.id)}
                  title="Remover desta playlist"
                >
                  <X size={14} />
                </button>
              </article>
            ))
          )}
        </div>
      )}

      {/* Add-to-Playlist Modal */}
      {playlistPickerItemId && (
        <div
          className="sheet-backdrop"
          onClick={() => setPlaylistPickerItemId(null)}
          role="dialog"
          aria-modal="true"
        >
          <div className="sheet-panel" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-header">
              <strong>Adicionar à Playlist</strong>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setPlaylistPickerItemId(null)}
              >
                <X size={18} />
              </button>
            </div>
            <div className="sheet-body">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const name = newPlaylistName.trim();
                  if (!name) return;
                  onCreatePlaylist(name);
                  setNewPlaylistName('');
                }}
                style={{ display: 'flex', gap: 8 }}
              >
                <input
                  type="text"
                  className="field-input"
                  value={newPlaylistName}
                  onChange={(e) => setNewPlaylistName(e.target.value)}
                  placeholder="Criar nova playlist..."
                />
                <button type="submit" className="btn btn-primary btn-sm">
                  Criar
                </button>
              </form>

              {playlists.length === 0 ? (
                <p className="section-sub">Crie uma playlist acima para organizar suas faixas.</p>
              ) : (
                playlists.map((pl) => {
                  const has = pl.itemIds.includes(playlistPickerItemId);
                  return (
                    <button
                      key={pl.id}
                      type="button"
                      className={`format-btn ${has ? 'is-selected' : ''}`}
                      onClick={() => onToggleTrackInPlaylist(pl.id, playlistPickerItemId)}
                    >
                      <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>
                        {has ? '✓ ' : '+ '}
                        {pl.name}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--ink-muted)' }}>
                        {pl.itemIds.length} faixa(s)
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

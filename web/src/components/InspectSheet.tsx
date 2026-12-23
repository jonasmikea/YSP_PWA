import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckSquare,
  Download,
  Headphones,
  Loader2,
  Play,
  Square,
  Video,
  X
} from 'lucide-react';
import type {
  ExtractedMediaInfo,
  ExtractedPlaylistInfo,
  FormatOption,
  InspectResponse,
  PlaylistEntryItem
} from '../types';
import { formatBytes, formatDuration } from '../api';

export type InspectSheetState =
  | { kind: 'hidden' }
  | { kind: 'loading'; url: string }
  | { kind: 'error'; url: string; message: string }
  | { kind: 'ready'; data: InspectResponse };

interface InspectSheetProps {
  state: InspectSheetState;
  maxPlaylistItems: number;
  onClose: () => void;
  onRetry: (url: string) => void;
  onDownloadSingle: (info: ExtractedMediaInfo, option: FormatOption) => void;
  onDownloadPlaylist: (
    playlist: ExtractedPlaylistInfo,
    entries: PlaylistEntryItem[],
    option: FormatOption
  ) => void;
}

const PLAYLIST_FORMATS: FormatOption[] = [
  {
    id: 'pl_mp3_192',
    label: 'MP3 192 kbps',
    subLabel: 'Recomendado iOS · Capa ID3',
    container: 'mp3',
    mediaType: 'AUDIO',
    formatSelector: 'bestaudio/best',
    audioFormat: 'mp3',
    audioQuality: '192K'
  },
  {
    id: 'pl_mp3_320',
    label: 'MP3 320 kbps',
    subLabel: 'Máxima qualidade',
    container: 'mp3',
    mediaType: 'AUDIO',
    formatSelector: 'bestaudio/best',
    audioFormat: 'mp3',
    audioQuality: '320K'
  },
  {
    id: 'pl_m4a',
    label: 'M4A (AAC iOS)',
    subLabel: 'Nativo Apple',
    container: 'm4a',
    mediaType: 'AUDIO',
    formatSelector: 'bestaudio[ext=m4a]/bestaudio/best',
    audioFormat: 'm4a',
    audioQuality: '0'
  },
  {
    id: 'pl_mp4_720',
    label: 'Vídeo HD 720p',
    subLabel: 'MP4 compatível',
    container: 'mp4',
    mediaType: 'VIDEO',
    formatSelector:
      'bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=720]+bestaudio/best[height<=720]/best',
    height: 720
  }
];

export const InspectSheet: React.FC<InspectSheetProps> = ({
  state,
  maxPlaylistItems,
  onClose,
  onRetry,
  onDownloadSingle,
  onDownloadPlaylist
}) => {
  const [selectedOptionId, setSelectedOptionId] = useState<string>('');
  const [streamMode, setStreamMode] = useState<'none' | 'video' | 'audio'>('none');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    setStreamMode('none');
    if (state.kind !== 'ready') return;
    if (state.data.kind === 'single') {
      const preferAudio = state.data.extractor.toLowerCase().includes('spotify');
      const initial = preferAudio
        ? state.data.audioOptions[1] || state.data.audioOptions[0]
        : state.data.videoOptions.find((o) => o.height === 720 || o.height === 1080) ||
          state.data.videoOptions[0] ||
          state.data.audioOptions[0];
      setSelectedOptionId(initial?.id || '');
    } else {
      setSelectedOptionId(PLAYLIST_FORMATS[0].id);
      setSelectedIds(
        new Set(state.data.entries.slice(0, maxPlaylistItems).map((entry) => entry.id))
      );
    }
  }, [state, maxPlaylistItems]);

  // Configure iOS Lock Screen Media Session metadata while streaming
  useEffect(() => {
    if (state.kind !== 'ready' || state.data.kind !== 'single' || streamMode === 'none') return;
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: state.data.title,
        artist: state.data.uploader,
        artwork: state.data.thumbnailUrl
          ? [{ src: state.data.thumbnailUrl, sizes: '512x512', type: 'image/jpeg' }]
          : []
      });
    } catch {
      // ignore MediaSession unsupported errors
    }
  }, [state, streamMode]);

  const selectedSingleOption = useMemo(() => {
    if (state.kind !== 'ready' || state.data.kind !== 'single') return null;
    const all = [...state.data.videoOptions, ...state.data.audioOptions];
    return all.find((o) => o.id === selectedOptionId) || all[0] || null;
  }, [state, selectedOptionId]);

  const selectedPlaylistOption = useMemo(
    () => PLAYLIST_FORMATS.find((o) => o.id === selectedOptionId) || PLAYLIST_FORMATS[0],
    [selectedOptionId]
  );

  if (state.kind === 'hidden') return null;

  return (
    <div className="sheet-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className="sheet-panel" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-header">
          <strong style={{ fontSize: '0.96rem' }}>
            {state.kind === 'ready' && state.data.kind === 'playlist'
              ? 'Playlist Detectada'
              : 'Opções de Mídia'}
          </strong>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        <div className="sheet-body">
          {state.kind === 'loading' && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 10,
                padding: '32px 12px',
                textAlign: 'center'
              }}
            >
              <Loader2 size={30} className="spin" color="#FF3B5C" />
              <strong>Analisando link...</strong>
              <span className="section-sub">
                Extraindo formatos e qualidade no servidor YSP.
              </span>
              <span className="section-sub" style={{ fontSize: '0.78rem', maxWidth: 320 }}>
                Como o app e o servidor de download são separados, o primeiro pedido pode levar até ~45 segundos para acordar o servidor.
              </span>
            </div>
          )}

          {state.kind === 'error' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '12px 0' }}>
              <div className="alert-banner is-error">
                <AlertCircle size={20} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>{state.message}</span>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-block"
                onClick={() => onRetry(state.url)}
              >
                Tentar novamente
              </button>
            </div>
          )}

          {state.kind === 'ready' && state.data.kind === 'single' && (
            <>
              <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                <div className="thumb-wrap" style={{ width: 92, height: 68 }}>
                  {state.data.thumbnailUrl ? (
                    <img src={state.data.thumbnailUrl} alt={state.data.title} />
                  ) : (
                    <Headphones size={22} color="#9898A6" />
                  )}
                  <span className="duration-badge">{formatDuration(state.data.durationSec)}</span>
                </div>
                <div className="meta-col">
                  <p className="meta-title">{state.data.title}</p>
                  <p className="meta-sub">
                    {state.data.uploader} · {state.data.extractor}
                  </p>
                </div>
              </div>

              {/* Inline Streaming Preview */}
              {(state.data.directVideoStreamUrl || state.data.directAudioStreamUrl) && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {state.data.directVideoStreamUrl && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        style={{ flex: 1 }}
                        onClick={() => setStreamMode(streamMode === 'video' ? 'none' : 'video')}
                      >
                        <Play size={15} />
                        {streamMode === 'video' ? 'Ocultar vídeo' : 'Prévia vídeo'}
                      </button>
                    )}
                    {state.data.directAudioStreamUrl && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        style={{ flex: 1 }}
                        onClick={() => setStreamMode(streamMode === 'audio' ? 'none' : 'audio')}
                      >
                        <Headphones size={15} />
                        {streamMode === 'audio' ? 'Parar áudio' : 'Ouvir prévia'}
                      </button>
                    )}
                  </div>

                  {streamMode === 'video' && state.data.directVideoStreamUrl && (
                    <video
                      className="stream-player"
                      src={state.data.directVideoStreamUrl}
                      poster={state.data.thumbnailUrl}
                      controls
                      playsInline
                      autoPlay
                    />
                  )}
                  {streamMode === 'audio' && state.data.directAudioStreamUrl && (
                    <audio
                      style={{ width: '100%' }}
                      src={state.data.directAudioStreamUrl}
                      controls
                      autoPlay
                    />
                  )}
                </div>
              )}

              {/* Audio Formats */}
              <div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    marginBottom: 8,
                    fontSize: '0.82rem',
                    fontWeight: 600,
                    color: '#FFB020'
                  }}
                >
                  <Headphones size={15} />
                  <span>Somente Áudio (Música)</span>
                </div>
                <div className="format-grid">
                  {state.data.audioOptions.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`format-btn is-audio ${selectedSingleOption?.id === opt.id ? 'is-selected' : ''}`}
                      onClick={() => setSelectedOptionId(opt.id)}
                    >
                      <div style={{ fontSize: '0.86rem', fontWeight: 600 }}>{opt.label}</div>
                      <div style={{ fontSize: '0.72rem', color: 'var(--ink-muted)', marginTop: 2 }}>
                        {formatBytes(opt.estimatedSizeBytes) || opt.subLabel}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Video Formats */}
              {state.data.videoOptions.length > 0 && (
                <div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      marginBottom: 8,
                      fontSize: '0.82rem',
                      fontWeight: 600,
                      color: '#FF6B84'
                    }}
                  >
                    <Video size={15} />
                    <span>Vídeo MP4</span>
                  </div>
                  <div className="format-grid">
                    {state.data.videoOptions.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`format-btn ${selectedSingleOption?.id === opt.id ? 'is-selected' : ''}`}
                        onClick={() => setSelectedOptionId(opt.id)}
                      >
                        <div style={{ fontSize: '0.86rem', fontWeight: 600 }}>{opt.label}</div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--ink-muted)', marginTop: 2 }}>
                          {formatBytes(opt.estimatedSizeBytes) || opt.subLabel}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {selectedSingleOption && (
                <>
                  <div className="alert-banner is-info" style={{ fontSize: '0.78rem', padding: '10px 12px' }}>
                    <span>
                      O download pode demorar alguns segundos para começar, pois os servidores são separados.
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary btn-block"
                    onClick={() => onDownloadSingle(state.data as ExtractedMediaInfo, selectedSingleOption)}
                  >
                    <Download size={18} />
                    Baixar {selectedSingleOption.label}
                  </button>
                </>
              )}
            </>
          )}

          {state.kind === 'ready' && state.data.kind === 'playlist' && (
            <>
              <div>
                <p className="meta-title" style={{ fontSize: '1rem' }}>
                  {state.data.title}
                </p>
                <p className="meta-sub">
                  {state.data.uploader} · {state.data.entries.length} faixas (lote máx. {maxPlaylistItems})
                </p>
              </div>

              <div className="format-grid">
                {PLAYLIST_FORMATS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`format-btn ${opt.mediaType === 'AUDIO' ? 'is-audio' : ''} ${
                      selectedPlaylistOption.id === opt.id ? 'is-selected' : ''
                    }`}
                    onClick={() => setSelectedOptionId(opt.id)}
                  >
                    <div style={{ fontSize: '0.84rem', fontWeight: 600 }}>{opt.label}</div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--ink-muted)' }}>{opt.subLabel}</div>
                  </button>
                ))}
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="section-sub" style={{ fontSize: '0.8rem' }}>
                  {selectedIds.size} selecionada(s)
                </span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() =>
                      setSelectedIds(
                        new Set(
                          (state.data as ExtractedPlaylistInfo).entries
                            .slice(0, maxPlaylistItems)
                            .map((e) => e.id)
                        )
                      )
                    }
                  >
                    Selecionar lote
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setSelectedIds(new Set())}
                  >
                    Limpar
                  </button>
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 230, overflowY: 'auto' }}>
                {state.data.entries.map((entry) => {
                  const checked = selectedIds.has(entry.id);
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      className="result-row"
                      style={{ padding: '8px 10px' }}
                      onClick={() => {
                        const next = new Set(selectedIds);
                        if (next.has(entry.id)) {
                          next.delete(entry.id);
                        } else if (next.size < maxPlaylistItems) {
                          next.add(entry.id);
                        }
                        setSelectedIds(next);
                      }}
                    >
                      {checked ? (
                        <CheckSquare size={18} color="#FF3B5C" style={{ flexShrink: 0 }} />
                      ) : (
                        <Square size={18} color="#9898A6" style={{ flexShrink: 0 }} />
                      )}
                      <div className="meta-col">
                        <p className="meta-title" style={{ fontSize: '0.84rem' }}>
                          {entry.index}. {entry.title}
                        </p>
                        <p className="meta-sub">
                          {entry.uploader} · {formatDuration(entry.durationSec)}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                className="btn btn-primary btn-block"
                disabled={selectedIds.size === 0}
                onClick={() => {
                  const pl = state.data as ExtractedPlaylistInfo;
                  const chosen = pl.entries.filter((e) => selectedIds.has(e.id));
                  onDownloadPlaylist(pl, chosen, selectedPlaylistOption);
                }}
              >
                <Download size={18} />
                Processar {selectedIds.size} faixa(s) ({selectedPlaylistOption.label})
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

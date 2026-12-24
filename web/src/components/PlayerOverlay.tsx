import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Download,
  Film,
  Gauge,
  Headphones,
  ListMusic,
  Loader2,
  Moon,
  Pause,
  PictureInPicture2,
  Play,
  Repeat,
  Repeat1,
  RotateCcw,
  RotateCw,
  Shuffle,
  SkipBack,
  SkipForward,
  X
} from 'lucide-react';
import type { PlayableTrack, RepeatMode } from '../types';
import { formatDuration } from '../api';
import { getResumePosition, libraryDb, saveResumePosition } from '../storage/libraryDb';
import { cycleRepeatMode, pickNextTrackIndex, pickPreviousTrackIndex } from '../player/playerUtils';

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
const SLEEP_OPTIONS = [0, 15, 30, 45, 60];

interface PlayerOverlayProps {
  queue: PlayableTrack[];
  currentIndex: number;
  shuffle: boolean;
  repeat: RepeatMode;
  expanded: boolean;
  onExpandChange: (expanded: boolean) => void;
  onIndexChange: (index: number) => void;
  onShuffleChange: (shuffle: boolean) => void;
  onRepeatChange: (repeat: RepeatMode) => void;
  onPlayingStateChange: (isPlaying: boolean) => void;
  onRemoveFromQueue: (index: number) => void;
  onClosePlayer: () => void;
  onExportTrack?: (track: PlayableTrack) => void;
}

export const PlayerOverlay: React.FC<PlayerOverlayProps> = ({
  queue,
  currentIndex,
  shuffle,
  repeat,
  expanded,
  onExpandChange,
  onIndexChange,
  onShuffleChange,
  onRepeatChange,
  onPlayingStateChange,
  onRemoveFromQueue,
  onClosePlayer,
  onExportTrack
}) => {
  const currentTrack = currentIndex >= 0 && currentIndex < queue.length ? queue[currentIndex] : null;
  const isVideo = currentTrack?.mediaType === 'VIDEO';

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);
  const lastSavedSecRef = useRef<number>(0);

  const [mediaSrc, setMediaSrc] = useState<string>('');
  const [loadingMedia, setLoadingMedia] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [showQueue, setShowQueue] = useState(false);
  const [sleepMinutes, setSleepMinutes] = useState(0);
  const [sleepEndsAt, setSleepEndsAt] = useState<number | null>(null);
  const [sleepRemainingSec, setSleepRemainingSec] = useState(0);

  const getActiveEl = useCallback((): HTMLMediaElement | null => {
    return isVideo ? videoRef.current : audioRef.current;
  }, [isVideo]);

  useEffect(() => {
    onPlayingStateChange(isPlaying);
  }, [isPlaying, onPlayingStateChange]);

  // Resolve current track source (offline IndexedDB Blob OR Debian stream URL)
  useEffect(() => {
    let cancelled = false;
    setLoadError(null);
    setCurrentTime(0);
    setDuration(currentTrack?.durationSec || 0);
    lastSavedSecRef.current = 0;

    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }

    if (!currentTrack) {
      setMediaSrc('');
      setIsPlaying(false);
      return;
    }

    const load = async () => {
      setLoadingMedia(true);
      try {
        if (currentTrack.source === 'offline' && currentTrack.libraryId) {
          const found = await libraryDb.getMediaBlob(currentTrack.libraryId);
          if (cancelled) return;
          if (!found) {
            setLoadError('Arquivo não encontrado na biblioteca offline.');
            setMediaSrc('');
            return;
          }
          const url = URL.createObjectURL(found.blob);
          blobUrlRef.current = url;
          setMediaSrc(url);
        } else if (currentTrack.streamUrl) {
          setMediaSrc(currentTrack.streamUrl);
        } else {
          setLoadError('Fonte de reprodução indisponível.');
          setMediaSrc('');
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Erro ao abrir mídia.');
          setMediaSrc('');
        }
      } finally {
        if (!cancelled) setLoadingMedia(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [currentTrack?.id, currentTrack?.libraryId, currentTrack?.streamUrl, currentTrack?.source]);

  // Cleanup blob URL on unmount
  useEffect(() => {
    return () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    };
  }, []);

  // Auto-play and restore resume position whenever mediaSrc changes
  useEffect(() => {
    const el = getActiveEl();
    if (!el || !mediaSrc || !currentTrack) return;

    // Pause the inactive element if switching between audio and video
    const other = isVideo ? audioRef.current : videoRef.current;
    if (other && !other.paused) {
      other.pause();
    }

    el.src = mediaSrc;
    el.playbackRate = playbackRate;
    const savedPos = getResumePosition(currentTrack.id);

    const onLoadedMeta = () => {
      const dur = Number.isFinite(el.duration) ? el.duration : currentTrack.durationSec || 0;
      setDuration(dur);
      if (savedPos > 3 && dur > 30 && savedPos < dur - 5) {
        try {
          el.currentTime = savedPos;
        } catch {
          // ignore seek error before buffer
        }
      }
      el.play().catch(() => {
        setIsPlaying(false);
      });
    };

    el.addEventListener('loadedmetadata', onLoadedMeta, { once: true });
    el.load();

    return () => {
      el.removeEventListener('loadedmetadata', onLoadedMeta);
    };
  }, [mediaSrc, isVideo, currentTrack?.id]);

  // Sync playback rate
  useEffect(() => {
    const el = getActiveEl();
    if (el) el.playbackRate = playbackRate;
  }, [playbackRate, getActiveEl]);

  const togglePlayPause = useCallback(() => {
    const el = getActiveEl();
    if (!el || !mediaSrc) return;
    if (el.paused) {
      el.play().catch(() => setIsPlaying(false));
    } else {
      el.pause();
    }
  }, [getActiveEl, mediaSrc]);

  const seekTo = useCallback(
    (sec: number) => {
      const el = getActiveEl();
      if (!el) return;
      const clamped = Math.max(0, Math.min(duration || el.duration || 0, sec));
      el.currentTime = clamped;
      setCurrentTime(clamped);
    },
    [getActiveEl, duration]
  );

  const handleNext = useCallback(
    (autoAdvance = false) => {
      if (!currentTrack) return;
      if (autoAdvance && repeat === 'one') {
        seekTo(0);
        getActiveEl()?.play().catch(() => {});
        return;
      }
      const nextIdx = pickNextTrackIndex({
        currentIndex,
        queueLength: queue.length,
        shuffle,
        repeat,
        autoAdvance
      });
      if (nextIdx === null) {
        setIsPlaying(false);
        return;
      }
      if (nextIdx === currentIndex) {
        seekTo(0);
        getActiveEl()?.play().catch(() => {});
      } else {
        onIndexChange(nextIdx);
      }
    },
    [currentTrack, currentIndex, queue.length, shuffle, repeat, onIndexChange, seekTo, getActiveEl]
  );

  const handlePrevious = useCallback(() => {
    const decision = pickPreviousTrackIndex({
      currentIndex,
      queueLength: queue.length,
      currentTimeSec: currentTime,
      repeat
    });
    if (decision.action === 'restart') {
      seekTo(0);
    } else if (decision.action === 'goto') {
      onIndexChange(decision.index);
    }
  }, [currentIndex, queue.length, currentTime, repeat, seekTo, onIndexChange]);

  // Sleep Timer tick
  useEffect(() => {
    if (!sleepEndsAt) {
      setSleepRemainingSec(0);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((sleepEndsAt - Date.now()) / 1000));
      setSleepRemainingSec(rem);
      if (rem <= 0) {
        getActiveEl()?.pause();
        setSleepEndsAt(null);
        setSleepMinutes(0);
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [sleepEndsAt, getActiveEl]);

  const cycleSleepTimer = () => {
    const idx = SLEEP_OPTIONS.indexOf(sleepMinutes);
    const next = SLEEP_OPTIONS[(idx + 1) % SLEEP_OPTIONS.length];
    setSleepMinutes(next);
    setSleepEndsAt(next > 0 ? Date.now() + next * 60_000 : null);
  };

  const cycleSpeed = () => {
    const idx = SPEEDS.indexOf(playbackRate);
    setPlaybackRate(SPEEDS[(idx + 1) % SPEEDS.length]);
  };

  const togglePictureInPicture = async () => {
    const vid = videoRef.current as
      | (HTMLVideoElement & {
          webkitSupportsPresentationMode?: (mode: string) => boolean;
          webkitSetPresentationMode?: (mode: string) => void;
          webkitPresentationMode?: string;
        })
      | null;
    if (!vid) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (typeof vid.requestPictureInPicture === 'function') {
        await vid.requestPictureInPicture();
      } else if (
        typeof vid.webkitSupportsPresentationMode === 'function' &&
        vid.webkitSupportsPresentationMode('picture-in-picture') &&
        typeof vid.webkitSetPresentationMode === 'function'
      ) {
        vid.webkitSetPresentationMode(
          vid.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture'
        );
      }
    } catch {
      // ignore PiP unsupported or blocked
    }
  };

  // iOS Lock Screen & Control Center Media Session API
  useEffect(() => {
    if (!currentTrack || typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return;
    }
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.title,
        artist: currentTrack.artist,
        album: currentTrack.source === 'offline' ? 'YSP Biblioteca Offline' : 'YSP Streaming',
        artwork: currentTrack.thumbnailUrl
          ? [{ src: currentTrack.thumbnailUrl, sizes: '512x512', type: 'image/jpeg' }]
          : [{ src: './icons/icon-512.png', sizes: '512x512', type: 'image/png' }]
      });
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
      navigator.mediaSession.setActionHandler('play', () => getActiveEl()?.play().catch(() => {}));
      navigator.mediaSession.setActionHandler('pause', () => getActiveEl()?.pause());
      navigator.mediaSession.setActionHandler('previoustrack', () => handlePrevious());
      navigator.mediaSession.setActionHandler('nexttrack', () => handleNext(false));
      navigator.mediaSession.setActionHandler('seekbackward', (details) =>
        seekTo(currentTime - (details.seekOffset || 10))
      );
      navigator.mediaSession.setActionHandler('seekforward', (details) =>
        seekTo(currentTime + (details.seekOffset || 10))
      );
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number') seekTo(details.seekTime);
      });
    } catch {
      // ignore unsupported Media Session handlers
    }
  }, [currentTrack, isPlaying, currentTime, getActiveEl, handleNext, handlePrevious, seekTo]);

  const handleTimeUpdate = (el: HTMLMediaElement) => {
    const now = el.currentTime || 0;
    const dur = Number.isFinite(el.duration) ? el.duration : duration;
    setCurrentTime(now);
    if (dur > 0 && dur !== duration) setDuration(dur);
    if (currentTrack && Math.abs(now - lastSavedSecRef.current) >= 4) {
      lastSavedSecRef.current = now;
      saveResumePosition(currentTrack.id, now, dur);
    }
    if (
      typeof navigator !== 'undefined' &&
      'mediaSession' in navigator &&
      typeof navigator.mediaSession.setPositionState === 'function' &&
      dur > 0
    ) {
      try {
        navigator.mediaSession.setPositionState({
          duration: dur,
          playbackRate: el.playbackRate || 1,
          position: Math.min(now, dur)
        });
      } catch {
        // ignore invalid state
      }
    }
  };

  if (!currentTrack) return null;

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <>
      {/* Persistent Audio Element (never unmounts when switching tabs — keeps iOS lock-screen audio alive!) */}
      <audio
        ref={audioRef}
        style={{ display: 'none' }}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onTimeUpdate={(e) => handleTimeUpdate(e.currentTarget)}
        onEnded={() => handleNext(true)}
        onError={() => setLoadError('Não foi possível reproduzir este áudio.')}
      />

      {/* Hidden Video Element when collapsed so video playback keeps running smoothly */}
      {isVideo && !expanded && (
        <video
          ref={videoRef}
          playsInline
          style={{ position: 'fixed', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onTimeUpdate={(e) => handleTimeUpdate(e.currentTarget)}
          onEnded={() => handleNext(true)}
          onError={() => setLoadError('Não foi possível reproduzir este vídeo.')}
        />
      )}

      {/* Persistent Mini-Player Bar */}
      {!expanded && (
        <div className="mini-player" role="region" aria-label="Reprodutor YSP">
          <div className="mini-progress-track">
            <div className="mini-progress-fill" style={{ width: `${progressPct}%` }} />
          </div>

          <div className="mini-player-inner">
            <button
              type="button"
              className="mini-track-btn"
              onClick={() => onExpandChange(true)}
            >
              <div className="thumb-wrap" style={{ width: 42, height: 42, borderRadius: 9 }}>
                {currentTrack.thumbnailUrl ? (
                  <img src={currentTrack.thumbnailUrl} alt={currentTrack.title} />
                ) : isVideo ? (
                  <Film size={18} color="#FF3B5C" />
                ) : (
                  <Headphones size={18} color="#FFB020" />
                )}
              </div>
              <div className="meta-col">
                <p className="meta-title" style={{ fontSize: '0.84rem' }}>
                  {currentTrack.title}
                </p>
                <p className="meta-sub" style={{ fontSize: '0.73rem' }}>
                  {currentTrack.artist} ·{' '}
                  {currentTrack.source === 'offline' ? 'Offline' : 'Streaming'}
                </p>
              </div>
            </button>

            <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
              <button
                type="button"
                className="icon-btn"
                style={{ width: 34, height: 34 }}
                onClick={togglePlayPause}
                aria-label={isPlaying ? 'Pausar' : 'Reproduzir'}
              >
                {loadingMedia ? (
                  <Loader2 size={16} className="spin" />
                ) : isPlaying ? (
                  <Pause size={16} />
                ) : (
                  <Play size={16} />
                )}
              </button>
              {queue.length > 1 && (
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 34, height: 34 }}
                  onClick={() => handleNext(false)}
                  aria-label="Próxima"
                >
                  <SkipForward size={16} />
                </button>
              )}
              <button
                type="button"
                className="icon-btn"
                style={{ width: 30, height: 30 }}
                onClick={onClosePlayer}
                aria-label="Fechar reprodutor"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Expanded Player */}
      {expanded && (
        <div className="full-player" role="dialog" aria-modal="true" aria-label="Player YSP">
          <div className="full-player-inner">
            <header className="full-player-head">
              <button
                type="button"
                className="icon-btn"
                onClick={() => onExpandChange(false)}
                aria-label="Minimizar player"
              >
                <ChevronDown size={20} />
              </button>

              <div style={{ textAlign: 'center', minWidth: 0 }}>
                <div style={{ fontSize: '0.72rem', color: 'var(--ink-muted)', letterSpacing: '0.04em' }}>
                  {currentTrack.source === 'offline' ? 'BIBLIOTECA OFFLINE' : 'STREAMING YSP'}
                </div>
                <div style={{ fontSize: '0.78rem', color: 'var(--ink-2)' }}>
                  Faixa {currentIndex + 1} de {queue.length}
                </div>
              </div>

              <button
                type="button"
                className="icon-btn"
                onClick={() => setShowQueue((v) => !v)}
                aria-label="Fila de reprodução"
                style={{
                  borderColor: showQueue ? 'var(--crimson)' : undefined,
                  color: showQueue ? '#FF6B84' : undefined
                }}
              >
                <ListMusic size={18} />
              </button>
            </header>

            {showQueue ? (
              <div className="full-player-queue">
                <strong style={{ fontSize: '0.92rem' }}>
                  Fila de Reprodução ({queue.length})
                </strong>
                <div className="result-list" style={{ overflowY: 'auto', flex: 1 }}>
                  {queue.map((tr, idx) => (
                    <div
                      key={`${tr.id}_${idx}`}
                      className={`lib-row ${idx === currentIndex ? 'is-playing' : ''}`}
                    >
                      <button
                        type="button"
                        className="lib-row-main"
                        onClick={() => {
                          onIndexChange(idx);
                          setShowQueue(false);
                        }}
                      >
                        <div className="meta-col">
                          <p
                            className="meta-title"
                            style={{ color: idx === currentIndex ? '#FF6B84' : undefined }}
                          >
                            {idx + 1}. {tr.title}
                          </p>
                          <p className="meta-sub">{tr.artist}</p>
                        </div>
                      </button>
                      {queue.length > 1 && (
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ width: 30, height: 30 }}
                          onClick={() => onRemoveFromQueue(idx)}
                          aria-label="Remover da fila"
                        >
                          <X size={14} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {/* Visual Stage: Video OR Album Artwork */}
                <div className="full-player-stage">
                  {isVideo ? (
                    <video
                      ref={videoRef}
                      className="full-video"
                      playsInline
                      controls={false}
                      poster={currentTrack.thumbnailUrl}
                      onClick={togglePlayPause}
                      onPlay={() => setIsPlaying(true)}
                      onPause={() => setIsPlaying(false)}
                      onTimeUpdate={(e) => handleTimeUpdate(e.currentTarget)}
                      onEnded={() => handleNext(true)}
                      onError={() => setLoadError('Não foi possível reproduzir este vídeo.')}
                    />
                  ) : (
                    <div className="full-artwork">
                      {currentTrack.thumbnailUrl ? (
                        <img src={currentTrack.thumbnailUrl} alt={currentTrack.title} />
                      ) : (
                        <Headphones size={64} color="#FF3B5C" />
                      )}
                    </div>
                  )}
                </div>

                {/* Title & Artist */}
                <div style={{ textAlign: 'center', padding: '0 6px' }}>
                  <h2
                    style={{
                      margin: 0,
                      fontSize: '1.18rem',
                      fontFamily: 'var(--font-display)',
                      lineHeight: 1.25
                    }}
                  >
                    {currentTrack.title}
                  </h2>
                  <p className="section-sub" style={{ marginTop: 4 }}>
                    {currentTrack.artist}
                    {currentTrack.formatLabel ? ` · ${currentTrack.formatLabel}` : ''}
                  </p>
                </div>

                {loadError && <div className="alert-banner is-error">{loadError}</div>}

                {/* Seekbar */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <input
                    type="range"
                    className="seek-slider"
                    min={0}
                    max={Math.max(duration, 1)}
                    step={0.5}
                    value={Math.min(currentTime, Math.max(duration, 1))}
                    onChange={(e) => seekTo(Number(e.target.value))}
                    aria-label="Progresso da reprodução"
                  />
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: '0.75rem',
                      fontFamily: 'var(--font-mono)',
                      color: 'var(--ink-muted)'
                    }}
                  >
                    <span>{formatDuration(currentTime)}</span>
                    <span>{formatDuration(duration)}</span>
                  </div>
                </div>

                {/* Main Transport Controls */}
                <div className="transport-row">
                  <button
                    type="button"
                    className={`icon-btn ${shuffle ? 'is-active-ctrl' : ''}`}
                    onClick={() => onShuffleChange(!shuffle)}
                    aria-label="Aleatório"
                    title="Aleatório"
                  >
                    <Shuffle size={18} />
                  </button>

                  <button
                    type="button"
                    className="icon-btn"
                    onClick={handlePrevious}
                    aria-label="Anterior"
                  >
                    <SkipBack size={20} />
                  </button>

                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => seekTo(currentTime - 10)}
                    aria-label="Voltar 10 segundos"
                  >
                    <RotateCcw size={18} />
                  </button>

                  <button
                    type="button"
                    className="play-big-btn"
                    onClick={togglePlayPause}
                    aria-label={isPlaying ? 'Pausar' : 'Reproduzir'}
                  >
                    {loadingMedia ? (
                      <Loader2 size={28} className="spin" />
                    ) : isPlaying ? (
                      <Pause size={28} />
                    ) : (
                      <Play size={28} style={{ marginLeft: 3 }} />
                    )}
                  </button>

                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => seekTo(currentTime + 10)}
                    aria-label="Avançar 10 segundos"
                  >
                    <RotateCw size={18} />
                  </button>

                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => handleNext(false)}
                    aria-label="Próxima"
                  >
                    <SkipForward size={20} />
                  </button>

                  <button
                    type="button"
                    className={`icon-btn ${repeat !== 'off' ? 'is-active-ctrl' : ''}`}
                    onClick={() => onRepeatChange(cycleRepeatMode(repeat))}
                    aria-label="Repetir"
                    title={`Repetir: ${repeat}`}
                  >
                    {repeat === 'one' ? <Repeat1 size={18} /> : <Repeat size={18} />}
                  </button>
                </div>

                {/* Extra Controls: Speed, Sleep Timer, PiP, Save to Smartphone */}
                <div className="player-extras">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={cycleSpeed}
                  >
                    <Gauge size={14} />
                    {playbackRate}x
                  </button>

                  <button
                    type="button"
                    className={`btn btn-secondary btn-sm ${sleepMinutes > 0 ? 'is-active-ctrl' : ''}`}
                    onClick={cycleSleepTimer}
                  >
                    <Moon size={14} />
                    {sleepRemainingSec > 0 ? formatDuration(sleepRemainingSec) : 'Timer'}
                  </button>

                  {isVideo && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => void togglePictureInPicture()}
                    >
                      <PictureInPicture2 size={14} />
                      PiP
                    </button>
                  )}

                  {currentTrack.source === 'offline' && onExportTrack && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onExportTrack(currentTrack)}
                    >
                      <Download size={14} />
                      Salvar no celular
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
};

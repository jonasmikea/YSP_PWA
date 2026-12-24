import { describe, expect, it } from 'vitest';
import {
  extractFirstUrl,
  extractShortcutUrlParam,
  formatBytes,
  formatDuration,
  normalizeApiBaseUrl
} from '../src/api';
import {
  cycleRepeatMode,
  pickNextTrackIndex,
  pickPreviousTrackIndex
} from '../src/player/playerUtils';

describe('YSP PWA web utilities', () => {
  it('normalizes user-provided API base URLs safely', () => {
    expect(normalizeApiBaseUrl('https://ysp-pwa-api.onrender.com/')).toBe(
      'https://ysp-pwa-api.onrender.com'
    );
    expect(normalizeApiBaseUrl('ysp-api.example.com///')).toBe('https://ysp-api.example.com');
    expect(normalizeApiBaseUrl('http://localhost:8787/')).toBe('http://localhost:8787');
    expect(normalizeApiBaseUrl('   ')).toBe('');
  });

  it('extracts URLs from shared text and Apple Shortcut query parameters', () => {
    expect(extractFirstUrl('Olha essa musica https://open.spotify.com/intl-pt/track/4cOdK2wGLETKBW3PvgPWqT!')).toBe(
      'https://open.spotify.com/intl-pt/track/4cOdK2wGLETKBW3PvgPWqT!'
    );
    expect(
      extractShortcutUrlParam('?url=https%3A%2F%2Fyoutu.be%2FdQw4w9WgXcQ')
    ).toBe('https://youtu.be/dQw4w9WgXcQ');
    expect(extractShortcutUrlParam('?foo=bar')).toBeNull();
  });

  it('formats durations and file sizes cleanly', () => {
    expect(formatDuration(213)).toBe('03:33');
    expect(formatDuration(3665)).toBe('1:01:05');
    expect(formatDuration(0)).toBe('--:--');
    expect(formatBytes(512_000)).toBe('500 KB');
    expect(formatBytes(5_242_880)).toBe('5.0 MB');
  });

  it('handles player queue navigation, shuffle and repeat modes cleanly', () => {
    expect(cycleRepeatMode('off')).toBe('all');
    expect(cycleRepeatMode('all')).toBe('one');
    expect(cycleRepeatMode('one')).toBe('off');

    expect(
      pickNextTrackIndex({
        currentIndex: 2,
        queueLength: 3,
        shuffle: false,
        repeat: 'off',
        autoAdvance: true
      })
    ).toBeNull();

    expect(
      pickNextTrackIndex({
        currentIndex: 2,
        queueLength: 3,
        shuffle: false,
        repeat: 'all',
        autoAdvance: true
      })
    ).toBe(0);

    expect(
      pickNextTrackIndex({
        currentIndex: 1,
        queueLength: 3,
        shuffle: false,
        repeat: 'one',
        autoAdvance: true
      })
    ).toBe(1);

    expect(
      pickPreviousTrackIndex({
        currentIndex: 1,
        queueLength: 3,
        currentTimeSec: 12,
        repeat: 'off'
      })
    ).toEqual({ action: 'restart' });

    expect(
      pickPreviousTrackIndex({
        currentIndex: 1,
        queueLength: 3,
        currentTimeSec: 1,
        repeat: 'off'
      })
    ).toEqual({ action: 'goto', index: 0 });
  });
});

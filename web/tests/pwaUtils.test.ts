import { describe, expect, it } from 'vitest';
import {
  extractFirstUrl,
  extractShortcutUrlParam,
  formatBytes,
  formatDuration,
  normalizeApiBaseUrl
} from '../src/api';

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
});

import { describe, expect, it } from 'vitest';
import { FormatMapper, FormatUtils, UrlDetector, assertHttpUrl } from '../src/urlUtils.js';
import { SpotifyResolver } from '../src/spotifyResolver.js';
import { SlidingWindowRateLimiter } from '../src/rateLimit.js';
import { MediaEngine } from '../src/mediaEngine.js';
import { StreamRegistry } from '../src/streamRegistry.js';
import { TtlCache } from '../src/cache.js';
import { extractYouTubeVideoId, parseDurationLabelToSec } from '../src/fastYoutube.js';

describe('YSP PWA Server — Security, Spotify & Format utilities', () => {
  it('blocks CWE-88 argument injection and appends -- before URLs', () => {
    expect(() => assertHttpUrl('--exec calc.exe')).toThrow();
    expect(() => assertHttpUrl('file:///etc/passwd')).toThrow();
    expect(() => assertHttpUrl('https://example.com\n--version')).toThrow();
    expect(assertHttpUrl('  https://youtu.be/dQw4w9WgXcQ  ')).toBe('https://youtu.be/dQw4w9WgXcQ');

    const engine = new MediaEngine();
    const audioOpt = FormatMapper.buildAudioOptions(210)[0];
    const args = engine.buildDownloadArgs({
      sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      option: audioOpt,
      outputTemplate: '/tmp/song.%(ext)s',
      includeThumbnail: true
    });
    expect(args[args.length - 2]).toBe('--');
    expect(args[args.length - 1]).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  });

  it('classifies YouTube and Spotify URLs and picks official Topic studio masters', () => {
    expect(UrlDetector.classifyUrl('https://open.spotify.com/intl-pt/track/4cOdK2wGLETKBW3PvgPWqT')).toBe(
      'SINGLE_MEDIA'
    );
    expect(UrlDetector.classifyUrl('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M')).toBe(
      'PURE_PLAYLIST'
    );
    expect(UrlDetector.classifyUrl('https://youtube.com/playlist?list=PL123')).toBe('PURE_PLAYLIST');

    const winner = SpotifyResolver.pickBestYouTubeMatch(
      [
        {
          id: 'slow',
          title: 'Never Gonna Give You Up (Slowed)',
          uploader: 'Edits',
          durationSec: 250,
          webpageUrl: 'https://www.youtube.com/watch?v=slow'
        },
        {
          id: 'topic',
          title: 'Never Gonna Give You Up',
          uploader: 'Rick Astley - Topic',
          durationSec: 213,
          webpageUrl: 'https://www.youtube.com/watch?v=topic'
        }
      ],
      'Never Gonna Give You Up',
      'Rick Astley',
      213
    );
    expect(winner?.id).toBe('topic');

    const missing = SpotifyResolver.pickBestYouTubeMatch(
      [
        {
          id: 'other',
          title: 'Outra Musica Diferente',
          uploader: 'Artista X - Topic',
          durationSec: 200,
          webpageUrl: 'https://www.youtube.com/watch?v=other'
        }
      ],
      'Faixa Exclusiva Sem Video',
      'Artista X',
      200
    );
    expect(missing).toBeNull();
    expect(SpotifyResolver.unavailableTrackMessage('Faixa Exclusiva', 'Artista X')).toContain(
      'outra plataforma'
    );
  });

  it('enforces sliding-window rate limits per IP and sanitizes filenames', () => {
    const limiter = new SlidingWindowRateLimiter(2, 10_000);
    expect(limiter.check('1.2.3.4', 1000).allowed).toBe(true);
    expect(limiter.check('1.2.3.4', 2000).allowed).toBe(true);
    const blocked = limiter.check('1.2.3.4', 3000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);
    expect(limiter.check('1.2.3.4', 12_000).allowed).toBe(true);

    expect(FormatUtils.sanitizeFilename('../../etc/passwd?.mp3')).toBe('etc passwd .mp3');
  });

  it('registers opaque stream tokens and expires stale streams without SSRF', () => {
    const registry = new StreamRegistry(5_000);
    const token = registry.register('https://cdn.example.com/audio.m4a', 'audio/mp4', 'Track', 1_000);
    expect(token.length).toBeGreaterThanOrEqual(16);
    expect(registry.resolve(token, 2_000)?.upstreamUrl).toBe('https://cdn.example.com/audio.m4a');
    expect(registry.resolve('unknown-token', 2_000)).toBeNull();
    expect(registry.resolve(token, 7_000)).toBeNull();
  });

  it('coalesces concurrent cache lookups and parses fast YouTube metadata helpers', async () => {
    const cache = new TtlCache<number>(5_000, 10);
    let calls = 0;
    const compute = () =>
      new Promise<number>((resolve) => {
        calls += 1;
        setTimeout(() => resolve(42), 15);
      });

    const [a, b] = await Promise.all([
      cache.getOrCompute('same-key', compute),
      cache.getOrCompute('same-key', compute)
    ]);
    expect(a).toBe(42);
    expect(b).toBe(42);
    expect(calls).toBe(1);

    expect(extractYouTubeVideoId('https://youtu.be/Af0YMJ6IBS4?si=abc')).toBe('Af0YMJ6IBS4');
    expect(extractYouTubeVideoId('https://www.youtube.com/shorts/shYSG-bWD_4')).toBe('shYSG-bWD_4');
    expect(parseDurationLabelToSec('4:35')).toBe(275);
    expect(parseDurationLabelToSec('1:02:03')).toBe(3723);
  });
});

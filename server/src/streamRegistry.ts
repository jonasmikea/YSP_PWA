import crypto from 'node:crypto';

export interface RegisteredStream {
  token: string;
  upstreamUrl: string;
  mimeType: string;
  title: string;
  createdAt: number;
  expiresAt: number;
}

const DEFAULT_STREAM_TTL_MS = 20 * 60_000;
const MAX_STREAMS = 200;

/**
 * In-memory registry of server-extracted media stream URLs.
 * Prevents SSRF (CWE-918): clients can only stream opaque random tokens
 * created by MediaEngine.inspect(), never arbitrary user-supplied URLs.
 */
export class StreamRegistry {
  private readonly entries = new Map<string, RegisteredStream>();
  private readonly ttlMs: number;

  constructor(ttlMs = DEFAULT_STREAM_TTL_MS) {
    this.ttlMs = ttlMs;
  }

  register(upstreamUrl: string, mimeType: string, title: string, now = Date.now()): string {
    this.pruneExpired(now);
    if (this.entries.size >= MAX_STREAMS) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey) this.entries.delete(oldestKey);
    }
    const token = crypto.randomBytes(18).toString('base64url');
    this.entries.set(token, {
      token,
      upstreamUrl,
      mimeType,
      title,
      createdAt: now,
      expiresAt: now + this.ttlMs
    });
    return token;
  }

  resolve(token: string, now = Date.now()): RegisteredStream | null {
    if (!token || typeof token !== 'string') return null;
    const item = this.entries.get(token);
    if (!item) return null;
    if (now > item.expiresAt) {
      this.entries.delete(token);
      return null;
    }
    return item;
  }

  pruneExpired(now = Date.now()): void {
    for (const [key, entry] of this.entries.entries()) {
      if (now > entry.expiresAt) {
        this.entries.delete(key);
      }
    }
  }
}

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

interface WorkerRequest {
  id: number;
  url: string;
  mode: 'single' | 'playlist';
  cookiesFile?: string | null;
  impersonate?: boolean;
  timeoutMs: number;
  resolve: (data: Record<string, any>) => void;
  reject: (err: Error) => void;
}

class PythonWorkerSlot {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private ready = false;
  private busy = false;
  private current: { req: WorkerRequest; timer: NodeJS.Timeout } | null = null;
  private readonly scriptPath: string;
  private readonly onIdle: () => void;

  constructor(scriptPath: string, onIdle: () => void) {
    this.scriptPath = scriptPath;
    this.onIdle = onIdle;
  }

  isAvailable(): boolean {
    return this.ready && !this.busy && this.proc !== null;
  }

  start(): void {
    if (this.proc) return;
    const pyBin = process.platform === 'win32' ? 'python' : 'python3';
    const child = spawn(pyBin, [this.scriptPath], {
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
    });
    this.proc = child;
    this.ready = false;
    this.busy = false;

    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const msg = JSON.parse(trimmed) as {
          ready?: boolean;
          id?: number;
          ok?: boolean;
          data?: Record<string, any>;
          error?: string;
        };
        if (msg.ready) {
          this.ready = true;
          this.onIdle();
          return;
        }
        if (this.current && msg.id === this.current.req.id) {
          const { req, timer } = this.current;
          clearTimeout(timer);
          this.current = null;
          this.busy = false;
          if (msg.ok && msg.data) {
            req.resolve(msg.data);
          } else {
            req.reject(new Error(msg.error || 'Falha no worker yt-dlp.'));
          }
          this.onIdle();
        }
      } catch {
        // ignore non-JSON debug output
      }
    });

    child.on('error', () => {
      this.handleDeath('Worker Python indisponível.');
    });

    child.on('exit', () => {
      this.handleDeath('Worker Python encerrado inesperadamente.');
    });
  }

  run(req: WorkerRequest): void {
    if (!this.proc || !this.ready || this.busy) {
      req.reject(new Error('Worker ocupado.'));
      return;
    }
    this.busy = true;
    const timer = setTimeout(() => {
      if (this.current?.req.id === req.id) {
        this.current = null;
        this.busy = false;
        this.proc?.kill('SIGTERM');
        this.proc = null;
        this.ready = false;
        req.reject(new Error('Tempo limite excedido ao consultar a mídia.'));
        this.start();
      }
    }, req.timeoutMs);

    this.current = { req, timer };
    const payload = JSON.stringify({
      id: req.id,
      url: req.url,
      mode: req.mode,
      cookiesFile: req.cookiesFile ?? null,
      impersonate: Boolean(req.impersonate)
    });
    this.proc.stdin.write(payload + '\n');
  }

  private handleDeath(reason: string): void {
    this.proc = null;
    this.ready = false;
    this.busy = false;
    if (this.current) {
      const { req, timer } = this.current;
      clearTimeout(timer);
      this.current = null;
      req.reject(new Error(reason));
    }
  }

  shutdown(): void {
    if (this.proc) {
      this.proc.kill('SIGTERM');
      this.proc = null;
    }
    this.ready = false;
    this.busy = false;
  }
}

export class YtDlpWorkerPool {
  private readonly slots: PythonWorkerSlot[] = [];
  private readonly queue: WorkerRequest[] = [];
  private nextId = 1;
  private enabled = false;

  constructor(poolSize = Number(process.env.YTDLP_WORKERS || 2)) {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const candidates = [
      path.join(dir, 'ytdlp_worker.py'),
      path.resolve(dir, '..', 'src', 'ytdlp_worker.py')
    ];
    const scriptPath = candidates.find((p) => fs.existsSync(p));
    if (!scriptPath) return;

    // On Linux / Docker where Python yt_dlp is installed natively, keep warm workers alive
    const safePoolSize = Math.max(1, Math.min(4, Number.isFinite(poolSize) ? poolSize : 2));
    this.enabled = true;
    for (let i = 0; i < safePoolSize; i++) {
      const slot = new PythonWorkerSlot(scriptPath, () => this.drain());
      this.slots.push(slot);
      slot.start();
    }
  }

  hasReadyWorker(): boolean {
    return this.enabled && this.slots.some((s) => s.isAvailable());
  }

  extract(params: {
    url: string;
    mode: 'single' | 'playlist';
    cookiesFile?: string | null;
    impersonate?: boolean;
    timeoutMs?: number;
  }): Promise<Record<string, any>> {
    if (!this.enabled) {
      return Promise.reject(new Error('Worker pool desabilitado.'));
    }
    return new Promise((resolve, reject) => {
      this.queue.push({
        id: this.nextId++,
        url: params.url,
        mode: params.mode,
        cookiesFile: params.cookiesFile,
        impersonate: params.impersonate,
        timeoutMs: params.timeoutMs ?? 60_000,
        resolve,
        reject
      });
      this.drain();
    });
  }

  private drain(): void {
    while (this.queue.length > 0) {
      const freeSlot = this.slots.find((s) => s.isAvailable());
      if (!freeSlot) return;
      const nextReq = this.queue.shift()!;
      freeSlot.run(nextReq);
    }
  }

  shutdown(): void {
    for (const slot of this.slots) slot.shutdown();
  }
}

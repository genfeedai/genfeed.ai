import fs from 'node:fs';
import path from 'node:path';

const GENFEED_KEY_IN_LOG_PATTERN =
  /(^|[^A-Za-z0-9._-])gf_[A-Za-z0-9._-]+(?=$|[^A-Za-z0-9._-])/g;
const BEARER_TOKEN_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const SECRET_LOG_FIELD_PATTERN =
  /("?(?:apiKey|cookieValue|token)"?\s*[:=]\s*")([^"\s]+)(")/gi;

const MAX_LOG_BYTES = 2 * 1024 * 1024;
export function redactDesktopLogLine(value: string): string {
  return value
    .replace(GENFEED_KEY_IN_LOG_PATTERN, '$1[REDACTED]')
    .replace(BEARER_TOKEN_PATTERN, 'Bearer [REDACTED]')
    .replace(SECRET_LOG_FIELD_PATTERN, '$1[REDACTED]$3');
}

export class DesktopLogService {
  private approxBytes = 0;
  private flushPromise: Promise<void> | null = null;
  private isInitialized = false;
  private pendingChunks: string[] = [];

  constructor(
    private readonly logPath: string,
    private readonly maxLogBytes = MAX_LOG_BYTES,
  ) {}

  getPath(): string {
    return this.logPath;
  }

  private async ensureInitialized(): Promise<void> {
    if (this.isInitialized) {
      return;
    }

    await fs.promises.mkdir(path.dirname(this.logPath), { recursive: true });
    try {
      const stat = await fs.promises.stat(this.logPath);
      this.approxBytes = stat.size;
      await fs.promises.chmod(this.logPath, 0o600);
    } catch {
      this.approxBytes = 0;
    }

    this.isInitialized = true;
  }

  private async rotateIfNeeded(): Promise<boolean> {
    if (this.approxBytes < this.maxLogBytes) {
      return false;
    }

    const rotatedPath = `${this.logPath}.1`;
    try {
      await fs.promises.rm(rotatedPath, { force: true });
      await fs.promises.rename(this.logPath, rotatedPath);
      this.approxBytes = 0;
      return true;
    } catch {
      this.approxBytes = 0;
      return false;
    }
  }

  private scheduleFlush(): void {
    if (this.flushPromise) {
      return;
    }

    this.flushPromise = this.drainQueue().finally(() => {
      this.flushPromise = null;
      if (this.pendingChunks.length > 0) {
        this.scheduleFlush();
      }
    });
  }

  private async drainQueue(): Promise<void> {
    try {
      await this.ensureInitialized();

      while (this.pendingChunks.length > 0) {
        const wasFreshFile = this.approxBytes === 0;
        const rotated = await this.rotateIfNeeded();
        const payload = this.pendingChunks.splice(0).join('');
        if (!payload) {
          continue;
        }

        await fs.promises.appendFile(this.logPath, payload, {
          encoding: 'utf8',
          mode: 0o600,
        });
        this.approxBytes += Buffer.byteLength(payload, 'utf8');

        if (wasFreshFile || rotated) {
          await fs.promises.chmod(this.logPath, 0o600);
        }
      }
    } catch {
      // Diagnostics must never become an application startup dependency.
      this.pendingChunks.length = 0;
    }
  }

  async flush(): Promise<void> {
    while (this.flushPromise || this.pendingChunks.length > 0) {
      if (!this.flushPromise) {
        this.scheduleFlush();
      }
      await this.flushPromise;
    }
  }

  write(level: 'error' | 'info', message: string): void {
    const line = `${new Date().toISOString()} ${level.toUpperCase()} ${redactDesktopLogLine(message).trim()}\n`;
    this.pendingChunks.push(line);
    this.scheduleFlush();
  }

  error(message: string): void {
    this.write('error', message);
  }

  info(message: string): void {
    this.write('info', message);
  }
}

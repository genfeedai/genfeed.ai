import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import type { Server } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  IDesktopEnvironment,
  IDesktopSession,
} from '@genfeedai/contracts/desktop';
import { DESKTOP_HTTP_HEADERS } from '@genfeedai/contracts/desktop';
import { app, type BrowserWindow } from 'electron';
import {
  resolveBundledAppUrl,
  resolveExternalDevAppUrl,
  resolveRemoteAppUrl,
} from './app-shell-origin.util';
import {
  createDesktopShellProxyServer,
  findFreeLoopbackPort,
} from './app-shell-proxy';
import { resolveDesktopAuthLandingUrl } from './auth-continuation.util';

const API_VERSION_SUFFIX_PATTERN = /\/v1\/?$/;
const STATIC_ASSET_EXTENSION_PATTERN =
  /\.(?:avif|css|eot|gif|ico|jpe?g|js|map|mjs|otf|png|svg|ttf|webp|woff2?)$/i;
const SKIPPED_SHELL_SEARCH_DIRS = new Set(['.next', 'node_modules']);
const WAIT_FOR_SERVER_INITIAL_DELAY_MS = 50;
const WAIT_FOR_SERVER_MAX_DELAY_MS = 250;
const STOP_PROCESS_GRACE_MS = 4_000;
const STOP_PROCESS_ABANDON_EXTRA_MS = 1_000;

const mainDir = path.dirname(fileURLToPath(import.meta.url));

export function shouldAttachDesktopAuthHeaders(rawUrl: string): boolean {
  let pathname: string;
  try {
    pathname = new URL(rawUrl).pathname;
  } catch {
    return true;
  }

  if (pathname.startsWith('/_next/static/')) {
    return false;
  }

  if (
    !pathname.startsWith('/v1/') &&
    !pathname.startsWith('/api/') &&
    STATIC_ASSET_EXTENSION_PATTERN.test(pathname)
  ) {
    return false;
  }

  return true;
}

export function findBundledDesktopServerPath(root: string): string {
  const monorepoServerPath = path.join(root, 'apps', 'web', 'server.js');
  if (fs.existsSync(monorepoServerPath)) {
    return monorepoServerPath;
  }

  const directServerPath = path.join(root, 'server.js');
  if (fs.existsSync(directServerPath)) {
    return directServerPath;
  }

  if (!fs.existsSync(root)) {
    return monorepoServerPath;
  }

  const queue = [root];
  let head = 0;

  while (head < queue.length) {
    const current = queue[head++];

    if (!current) {
      continue;
    }

    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIPPED_SHELL_SEARCH_DIRS.has(entry.name)) {
          queue.push(path.join(current, entry.name));
        }
        continue;
      }

      if (entry.isFile() && entry.name === 'server.js') {
        return path.join(current, entry.name);
      }
    }
  }

  return monorepoServerPath;
}

export function stopChildProcessWithGrace(
  activeProcess: Pick<
    ChildProcess,
    'exitCode' | 'kill' | 'once' | 'signalCode'
  >,
  graceTimeoutMs = STOP_PROCESS_GRACE_MS,
): Promise<void> {
  return new Promise<void>((resolve) => {
    if (activeProcess.exitCode !== null || activeProcess.signalCode !== null) {
      resolve();
      return;
    }

    let settled = false;
    const finish = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(forceKillTimer);
      clearTimeout(abandonTimer);
      resolve();
    };

    activeProcess.once('exit', finish);

    const forceKillTimer = setTimeout(() => {
      if (
        activeProcess.exitCode === null &&
        activeProcess.signalCode === null
      ) {
        try {
          activeProcess.kill('SIGKILL');
        } catch {
          finish();
        }
      }
    }, graceTimeoutMs);
    forceKillTimer.unref();

    const abandonTimer = setTimeout(
      finish,
      graceTimeoutMs + STOP_PROCESS_ABANDON_EXTRA_MS,
    );
    abandonTimer.unref();

    try {
      activeProcess.kill('SIGTERM');
    } catch {
      finish();
    }
  });
}

type DesktopAppShellLogWriter = (
  level: 'error' | 'info',
  message: string,
) => void;

export function writeDesktopAppShellError(
  message: string,
  writeLog?: DesktopAppShellLogWriter,
  writeStderr: (message: string) => void = (value) =>
    process.stderr.write(value),
): void {
  writeStderr(message);
  writeLog?.('error', message);
}

function stripApiVersionSuffix(value: string): string {
  return value.replace(API_VERSION_SUFFIX_PATTERN, '');
}

async function waitForServer(url: string, timeoutMs = 60_000): Promise<void> {
  const startedAt = Date.now();
  let delayMs = WAIT_FOR_SERVER_INITIAL_DELAY_MS;

  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(2_000),
      });

      if (response.status < 500) {
        return;
      }
    } catch {
      // Server not ready yet.
    }

    const remainingMs = timeoutMs - (Date.now() - startedAt);
    if (remainingMs <= 0) {
      break;
    }

    await new Promise((resolve) =>
      setTimeout(resolve, Math.min(delayMs, remainingMs)),
    );
    delayMs = Math.min(delayMs * 2, WAIT_FOR_SERVER_MAX_DELAY_MS);
  }

  throw new Error(`Timed out waiting for desktop app shell at ${url}`);
}

export class DesktopAppShellService {
  private appServerProcess: ChildProcess | null = null;
  private proxyServer: Server | null = null;
  private activeAppUrl: URL | null = null;
  private headersRegistered = false;
  private started = false;

  constructor(
    private readonly environment: IDesktopEnvironment,
    private readonly getSession: () => IDesktopSession | null,
    private readonly getDataDir: () => string,
    private readonly writeLog?: DesktopAppShellLogWriter,
  ) {}

  private writeError(message: string): void {
    writeDesktopAppShellError(message, this.writeLog);
  }

  get appOrigin(): string {
    if (!this.activeAppUrl) {
      throw new Error('Desktop app shell has not selected an active origin.');
    }

    return this.activeAppUrl.origin;
  }

  private isExternalDevServer(): boolean {
    return !app.isPackaged && Boolean(process.env.GENFEED_DESKTOP_APP_URL);
  }

  private get bundledAppUrl(): URL {
    return resolveBundledAppUrl(this.environment.appEndpoint);
  }

  private getBundledShellRoot(): string {
    return app.isPackaged
      ? path.join(
          process.resourcesPath,
          'app.asar.unpacked',
          'dist',
          'app-shell',
        )
      : path.join(mainDir, 'app-shell');
  }

  private getBundledServerPath(): string {
    return findBundledDesktopServerPath(this.getBundledShellRoot());
  }

  private buildServerEnvironment(internalPort: number): NodeJS.ProcessEnv {
    return {
      ...process.env,
      API_URL: stripApiVersionSuffix(this.environment.apiEndpoint),
      ELECTRON_RUN_AS_NODE: '1',
      GENFEED_DESKTOP_APP_PORT: String(this.environment.appPort),
      GENFEED_DESKTOP_DATA_DIR: this.getDataDir(),
      HOSTNAME: this.bundledAppUrl.hostname,
      NEXT_PUBLIC_API_ENDPOINT: `${this.bundledAppUrl.origin}/v1`,
      NEXT_PUBLIC_API_URL: '/v1',
      NEXT_PUBLIC_CDN_URL: this.environment.cdnUrl,
      NEXT_PUBLIC_DESKTOP_SHELL: '1',
      NEXT_PUBLIC_WS_ENDPOINT: this.environment.wsEndpoint,
      PORT: String(internalPort),
    };
  }

  private attachServerLogs(child: ChildProcess): void {
    child.stdout?.on('data', (chunk: Buffer | string) => {
      const message = `[desktop-app] ${chunk.toString()}`;
      process.stdout.write(message);
      this.writeLog?.('info', message);
    });

    child.stderr?.on('data', (chunk: Buffer | string) => {
      const message = `[desktop-app] ${chunk.toString()}`;
      this.writeError(message);
    });
  }

  private async startShellProxy(internalPort: number): Promise<void> {
    if (this.proxyServer) {
      return;
    }

    const proxyServer = createDesktopShellProxyServer(
      {
        apiEndpoint: this.environment.apiEndpoint,
        nextOrigin: `http://${this.bundledAppUrl.hostname}:${String(internalPort)}`,
      },
      (message) => this.writeError(message),
    );

    await new Promise<void>((resolve, reject) => {
      proxyServer.once('error', reject);
      proxyServer.listen(
        Number(this.bundledAppUrl.port || this.environment.appPort),
        this.bundledAppUrl.hostname,
        () => {
          proxyServer.off('error', reject);
          resolve();
        },
      );
    });

    this.proxyServer = proxyServer;
  }

  private async startBundledServer(): Promise<void> {
    if (this.appServerProcess || this.isExternalDevServer()) {
      return;
    }

    const serverPath = this.getBundledServerPath();

    if (!fs.existsSync(serverPath)) {
      throw new Error(`Bundled desktop app shell not found at ${serverPath}`);
    }

    const internalPort = await findFreeLoopbackPort();
    await this.startShellProxy(internalPort);

    this.appServerProcess = spawn(process.execPath, [serverPath], {
      cwd: path.dirname(serverPath),
      env: this.buildServerEnvironment(internalPort),
      stdio: 'pipe',
    });

    this.attachServerLogs(this.appServerProcess);

    this.appServerProcess.on('exit', (code, signal) => {
      this.appServerProcess = null;
      this.started = false;

      this.writeError(
        `[desktop-app] app shell exited (${code ?? 'null'} / ${signal ?? 'null'})\n`,
      );
    });
  }

  private getOriginPattern(): string {
    return `${this.appOrigin}/*`;
  }

  registerAuthHeaders(window: BrowserWindow): void {
    if (this.headersRegistered) {
      return;
    }

    this.headersRegistered = true;
    const appVersion = app.getVersion();

    window.webContents.session.webRequest.onBeforeSendHeaders(
      {
        urls: [this.getOriginPattern()],
      },
      (details, callback) => {
        if (!shouldAttachDesktopAuthHeaders(details.url)) {
          callback({ requestHeaders: details.requestHeaders });
          return;
        }

        const nextHeaders = {
          ...details.requestHeaders,
        };
        const session = this.getSession();

        delete nextHeaders[DESKTOP_HTTP_HEADERS.token];
        delete nextHeaders[DESKTOP_HTTP_HEADERS.userEmail];
        delete nextHeaders[DESKTOP_HTTP_HEADERS.userId];
        delete nextHeaders[DESKTOP_HTTP_HEADERS.userName];
        nextHeaders[DESKTOP_HTTP_HEADERS.version] = appVersion;

        if (session) {
          nextHeaders[DESKTOP_HTTP_HEADERS.token] = session.token;
          nextHeaders[DESKTOP_HTTP_HEADERS.userId] = session.userId;

          if (session.userEmail) {
            nextHeaders[DESKTOP_HTTP_HEADERS.userEmail] = session.userEmail;
          }

          if (session.userName) {
            nextHeaders[DESKTOP_HTTP_HEADERS.userName] = session.userName;
          }
        }

        callback({ requestHeaders: nextHeaders });
      },
    );
  }

  async start(): Promise<string> {
    if (this.started) {
      return this.appOrigin;
    }

    if (this.isExternalDevServer()) {
      this.activeAppUrl = resolveExternalDevAppUrl(
        process.env.GENFEED_DESKTOP_APP_URL || this.environment.appEndpoint,
      );
      await waitForServer(this.appOrigin);
      this.started = true;
      return this.appOrigin;
    }

    if (
      app.isPackaged &&
      this.environment.authEndpoint.startsWith('https://')
    ) {
      const remoteAppUrl = resolveRemoteAppUrl(this.environment.authEndpoint);

      try {
        await waitForServer(remoteAppUrl.origin, 5_000);
        this.activeAppUrl = remoteAppUrl;
        this.started = true;
        return this.appOrigin;
      } catch {
        this.writeError(
          `[desktop-app] remote shell unavailable at ${remoteAppUrl.origin}; starting bundled fallback.\n`,
        );
      }
    }

    this.activeAppUrl = this.bundledAppUrl;
    await this.startBundledServer();
    await waitForServer(this.appOrigin);
    this.started = true;

    return this.appOrigin;
  }

  async stop(): Promise<void> {
    const proxyServer = this.proxyServer;
    this.proxyServer = null;
    await new Promise<void>((resolve) => {
      if (!proxyServer) {
        resolve();
        return;
      }
      proxyServer.close(() => resolve());
      proxyServer.closeAllConnections();
    });

    if (!this.appServerProcess) {
      return;
    }

    const activeProcess = this.appServerProcess;
    this.appServerProcess = null;
    this.started = false;

    await stopChildProcessWithGrace(activeProcess);
  }

  buildInitialUrl(
    _session: IDesktopSession | null,
    continuation?: string | null,
  ): string {
    return resolveDesktopAuthLandingUrl(this.appOrigin, continuation);
  }
}

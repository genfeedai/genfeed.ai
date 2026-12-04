import { afterEach, describe, expect, it } from 'bun:test';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import './test-support/electron.mock';

const {
  findBundledDesktopServerPath,
  shouldAttachDesktopAuthHeaders,
  stopChildProcessWithGrace,
  writeDesktopAppShellError,
} = await import('./app-shell.service');

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { force: true, recursive: true });
  }
});

describe('desktop app shell diagnostics', () => {
  it('writes failures to stderr and the persistent diagnostic log', () => {
    const stderrMessages: string[] = [];
    const persistentMessages: Array<{ level: string; message: string }> = [];
    const message = '[desktop-app] bundled shell exited\n';

    writeDesktopAppShellError(
      message,
      (level, loggedMessage) => {
        persistentMessages.push({ level, message: loggedMessage });
      },
      (stderrMessage) => {
        stderrMessages.push(stderrMessage);
      },
    );

    expect(stderrMessages).toEqual([message]);
    expect(persistentMessages).toEqual([{ level: 'error', message }]);
  });
});

describe('shouldAttachDesktopAuthHeaders', () => {
  it('skips static Next chunks, fonts, and images outside API paths', () => {
    expect(
      shouldAttachDesktopAuthHeaders(
        'http://127.0.0.1:3230/_next/static/chunks/app.js',
      ),
    ).toBe(false);
    expect(
      shouldAttachDesktopAuthHeaders('http://127.0.0.1:3230/fonts/inter.woff2'),
    ).toBe(false);
    expect(
      shouldAttachDesktopAuthHeaders('http://127.0.0.1:3230/logo.svg'),
    ).toBe(false);
    expect(
      shouldAttachDesktopAuthHeaders('http://127.0.0.1:3230/icons/app.png'),
    ).toBe(false);
  });

  it('keeps auth headers on app documents and API routes, even with asset extensions', () => {
    expect(shouldAttachDesktopAuthHeaders('http://127.0.0.1:3230/home')).toBe(
      true,
    );
    expect(
      shouldAttachDesktopAuthHeaders('http://127.0.0.1:3230/v1/auth/whoami'),
    ).toBe(true);
    expect(
      shouldAttachDesktopAuthHeaders(
        'http://127.0.0.1:3230/v1/assets/private.png',
      ),
    ).toBe(true);
    expect(
      shouldAttachDesktopAuthHeaders('http://127.0.0.1:3230/api/preview.svg'),
    ).toBe(true);
  });
});

describe('findBundledDesktopServerPath', () => {
  it('resolves apps/web/server.js directly without picking up nested node_modules or .next files', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'genfeed-shell-path-'));
    tempDirs.push(root);

    const expected = path.join(root, 'apps', 'web', 'server.js');
    fs.mkdirSync(path.dirname(expected), { recursive: true });
    fs.writeFileSync(expected, '// web server');
    fs.mkdirSync(path.join(root, 'node_modules', 'pkg'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'node_modules', 'pkg', 'server.js'),
      '// wrong',
    );

    expect(findBundledDesktopServerPath(root)).toBe(expected);
  });

  it('skips node_modules and .next during fallback discovery', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'genfeed-shell-bfs-'));
    tempDirs.push(root);

    fs.mkdirSync(path.join(root, 'node_modules', 'dep'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'node_modules', 'dep', 'server.js'),
      '// dep',
    );
    fs.mkdirSync(path.join(root, '.next', 'standalone'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.next', 'standalone', 'server.js'),
      '// next',
    );
    const nested = path.join(root, 'custom', 'server.js');
    fs.mkdirSync(path.dirname(nested), { recursive: true });
    fs.writeFileSync(nested, '// nested');

    expect(findBundledDesktopServerPath(root)).toBe(nested);
  });
});

describe('stopChildProcessWithGrace', () => {
  it('escalates from SIGTERM to SIGKILL if the child does not exit in time', async () => {
    const signals: Array<NodeJS.Signals | number | undefined> = [];
    const child = Object.assign(new EventEmitter(), {
      exitCode: null as number | null,
      kill(signal?: NodeJS.Signals | number) {
        signals.push(signal);
        if (signal === 'SIGKILL') {
          this.signalCode = 'SIGKILL';
          this.emit('exit', null, 'SIGKILL');
        }
        return true;
      },
      signalCode: null as NodeJS.Signals | null,
    });

    await stopChildProcessWithGrace(child, 20);

    expect(signals).toEqual(['SIGTERM', 'SIGKILL']);
  });
});

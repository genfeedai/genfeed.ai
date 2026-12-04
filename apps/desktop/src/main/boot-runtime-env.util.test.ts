import { describe, expect, it } from 'bun:test';
import {
  createDesktopRuntimeEnvSyncResponder,
  resolveDesktopRuntimeEnv,
  runDesktopColdBootSequence,
} from './boot-runtime-env.util';

describe('desktop cold-boot sequence', () => {
  it('opens the boot window before runtime startup finishes and loads the shell once both complete', async () => {
    const timeline: string[] = [];
    let finishRuntime!: () => void;
    const runtimeDeferred = new Promise<void>((resolve) => {
      finishRuntime = resolve;
    });

    const bootPromise = runDesktopColdBootSequence({
      loadCanonicalShell: async () => {
        timeline.push('canonical-shell-loaded');
      },
      openBootWindow: async () => {
        timeline.push('boot-window-opened');
      },
      startRuntime: async () => {
        timeline.push('runtime-started');
        await runtimeDeferred;
        timeline.push('runtime-ready');
      },
    });

    await Promise.resolve();
    expect(timeline).toEqual(['boot-window-opened', 'runtime-started']);

    finishRuntime();
    await bootPromise;

    expect(timeline).toEqual([
      'boot-window-opened',
      'runtime-started',
      'runtime-ready',
      'canonical-shell-loaded',
    ]);
  });

  it('does not load the canonical shell if runtime startup rejects', async () => {
    let loadedCanonicalShell = false;

    await expect(
      runDesktopColdBootSequence({
        loadCanonicalShell: async () => {
          loadedCanonicalShell = true;
        },
        openBootWindow: async () => {},
        startRuntime: async () => {
          throw new Error('bundled app shell unavailable');
        },
      }),
    ).rejects.toThrow('bundled app shell unavailable');

    expect(loadedCanonicalShell).toBe(false);
  });
});

describe('desktop runtime env preload resolution', () => {
  it('serves trusted app origin and ws endpoint only to the main frame at the shell origin', () => {
    let activeOrigin: string | null = null;
    const responder = createDesktopRuntimeEnvSyncResponder({
      getAppOrigin: () => activeOrigin,
      getWsEndpoint: () => 'https://ws.genfeed.ai',
      isShellOrigin: (rawUrl) => {
        if (!activeOrigin) return false;
        try {
          return new URL(rawUrl).origin === activeOrigin;
        } catch {
          return false;
        }
      },
    });

    // While the splash data URL is showing before appShellService resolves, return null.
    const splashFrame = { url: 'data:text/html;charset=utf-8,boot' };
    const splashEvent = {
      returnValue: undefined as unknown,
      sender: { mainFrame: splashFrame },
      senderFrame: splashFrame,
    };
    responder(splashEvent);
    expect(splashEvent.returnValue).toBeNull();

    // Once the shell origin is active, main frame receives the runtime env.
    activeOrigin = 'https://app.genfeed.ai';
    const shellMainFrame = { url: 'https://app.genfeed.ai/home' };
    const shellEvent = {
      returnValue: undefined as unknown,
      sender: { mainFrame: shellMainFrame },
      senderFrame: shellMainFrame,
    };
    responder(shellEvent);
    expect(shellEvent.returnValue).toEqual({
      appOrigin: 'https://app.genfeed.ai',
      wsEndpoint: 'https://ws.genfeed.ai',
    });

    // Subframes and foreign origins are rejected.
    const iframeEvent = {
      returnValue: undefined as unknown,
      sender: { mainFrame: shellMainFrame },
      senderFrame: { url: 'https://app.genfeed.ai/embed' },
    };
    responder(iframeEvent);
    expect(iframeEvent.returnValue).toBeNull();

    const foreignFrame = { url: 'https://evil.example/phish' };
    const foreignEvent = {
      returnValue: undefined as unknown,
      sender: { mainFrame: foreignFrame },
      senderFrame: foreignFrame,
    };
    responder(foreignEvent);
    expect(foreignEvent.returnValue).toBeNull();
  });

  it('prefers valid sync IPC values, falls back to argv, and rejects untrusted origins', () => {
    expect(
      resolveDesktopRuntimeEnv({
        argv: [],
        readFromMain: () => ({
          appOrigin: 'https://app.genfeed.ai',
          wsEndpoint: 'https://ws.genfeed.ai/',
        }),
      }),
    ).toEqual({
      appOrigin: 'https://app.genfeed.ai',
      wsEndpoint: 'https://ws.genfeed.ai',
    });

    expect(
      resolveDesktopRuntimeEnv({
        argv: [
          '--genfeed-app-origin=http://127.0.0.1:4123',
          '--genfeed-ws-endpoint=http://127.0.0.1:3011/',
        ],
        readFromMain: () => null,
      }),
    ).toEqual({
      appOrigin: 'http://127.0.0.1:4123',
      wsEndpoint: 'http://127.0.0.1:3011',
    });

    expect(
      resolveDesktopRuntimeEnv({
        argv: ['--genfeed-app-origin=http://evil.example'],
        readFromMain: () => ({
          appOrigin: 'javascript:alert(1)',
          wsEndpoint: 'ftp://bad.example',
        }),
      }),
    ).toEqual({
      appOrigin: null,
      wsEndpoint: null,
    });
  });
});

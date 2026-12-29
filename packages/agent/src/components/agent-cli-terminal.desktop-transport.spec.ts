import { createDesktopTerminalTransport } from '@genfeedai/agent/components/agent-cli-terminal.desktop-transport';
import { createReadableTerminal } from '@genfeedai/agent/components/agent-cli-terminal.testing';
import type { TerminalSessionDto } from '@genfeedai/agent/stores/agent-chat.store';
import type {
  IDesktopTerminalDataEvent,
  IDesktopTerminalExitEvent,
  IGenfeedDesktopBridge,
} from '@genfeedai/contracts/desktop';
import { describe, expect, it } from 'vitest';

interface DesktopProcess {
  input: string;
  options: unknown;
  size?: [number, number];
}

/** The Desktop app: it runs the processes and streams what they print. */
function createDesktop() {
  const running = new Map<string, DesktopProcess>();
  const dataListeners = new Set<(event: IDesktopTerminalDataEvent) => void>();
  const exitListeners = new Set<(event: IDesktopTerminalExitEvent) => void>();
  const desktop = {
    bridge: {
      terminal: {
        create: async (options: { kind: string }) => {
          if (desktop.refusal) throw new Error(desktop.refusal);
          const id = `pty-${running.size + 1}`;
          running.set(id, { input: '', options });
          return {
            command: options.kind,
            createdAt: '2026-09-25T00:00:00.000Z',
            cwd: '/Users/me',
            id,
            kind: options.kind,
            pid: 42,
          };
        },
        kill: async (id: string) => {
          running.delete(id);
        },
        onData: (listener: (event: IDesktopTerminalDataEvent) => void) => {
          dataListeners.add(listener);
          return () => dataListeners.delete(listener);
        },
        onExit: (listener: (event: IDesktopTerminalExitEvent) => void) => {
          exitListeners.add(listener);
          return () => exitListeners.delete(listener);
        },
        resize: async (id: string, cols: number, rows: number) => {
          const process = running.get(id);
          if (process) process.size = [cols, rows];
        },
        write: async (id: string, data: string) => {
          const process = running.get(id);
          if (process) process.input += data;
        },
      },
    } as unknown as IGenfeedDesktopBridge,
    exit: (event: IDesktopTerminalExitEvent) => {
      for (const listener of exitListeners) listener(event);
    },
    print: (sessionId: string, data: string) => {
      for (const listener of dataListeners) listener({ data, sessionId });
    },
    refusal: null as string | null,
    running,
  };
  return desktop;
}

function setup() {
  const desktop = createDesktop();
  const { isFocused, readScreen, terminal } = createReadableTerminal();
  const sessionIdRef = { current: null as string | null };
  const view = {
    sessions: [] as TerminalSessionDto[],
    status: '',
  };
  const { dispose, transport } = createDesktopTerminalTransport({
    bridge: desktop.bridge,
    fitAndSyncSize: () => undefined,
    onSessionAttached: () => undefined,
    onSessionCreated: (session) => {
      view.sessions.push(session);
    },
    sessionIdRef,
    setStatus: (status) => {
      view.status = status;
    },
    terminal,
  });

  return {
    desktop,
    dispose,
    isFocused,
    readScreen,
    sessionIdRef,
    transport,
    view,
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('createDesktopTerminalTransport', () => {
  it('waits for the user to pick a program', () => {
    expect(setup().transport.autoStartsSessions).toBe(false);
  });

  it('starts the picked program on this computer and shows its session', async () => {
    const { desktop, isFocused, sessionIdRef, transport, view } = setup();

    transport.create({
      cols: 100,
      cwd: '~/work',
      kind: 'claude',
      rows: 30,
      threadId: 'thread-1',
    });
    await flush();

    expect(desktop.running.get('pty-1')?.options).toEqual({
      cols: 100,
      cwd: '~/work',
      kind: 'claude',
      rows: 30,
    });
    expect(view).toEqual({
      sessions: [
        {
          createdAt: '2026-09-25T00:00:00.000Z',
          cwd: '/Users/me',
          id: 'pty-1',
          kind: 'claude',
          threadId: 'thread-1',
        },
      ],
      status: 'claude - /Users/me',
    });
    expect(sessionIdRef.current).toBe('pty-1');
    expect(isFocused()).toBe(true);
  });

  it('shows only the output of the open session and sends it what the user types', async () => {
    const { desktop, readScreen, transport } = setup();
    transport.create({ kind: 'shell' });
    await flush();

    desktop.print('pty-other', 'ignored');
    desktop.print('pty-1', 'hello');
    transport.write({ data: 'ls\r', sessionId: 'pty-1' });
    transport.resize({ cols: 80, rows: 24, sessionId: 'pty-1' });

    expect(await readScreen()).toEqual(['hello']);
    expect(desktop.running.get('pty-1')).toMatchObject({
      input: 'ls\r',
      size: [80, 24],
    });
  });

  it('says when the program ended, and that its session is gone', async () => {
    const { desktop, readScreen, sessionIdRef, transport, view } = setup();
    transport.create({ kind: 'shell' });
    await flush();

    desktop.exit({ exitCode: 3, sessionId: 'pty-other' });
    expect(sessionIdRef.current).toBe('pty-1');

    desktop.exit({ exitCode: 0, sessionId: 'pty-1' });
    expect(view.status).toBe('exited with code 0');
    expect(sessionIdRef.current).toBeNull();
    expect(await readScreen()).toEqual(['[process exited: 0]']);

    transport.attach('pty-1');
    expect(view.status).toBe('session ended');
  });

  it('clears the screen when the user goes back to an earlier session', async () => {
    const { desktop, readScreen, sessionIdRef, transport, view } = setup();
    transport.create({ kind: 'shell' });
    await flush();
    transport.create({ kind: 'codex' });
    await flush();
    desktop.print('pty-2', 'codex output\r\n');
    await readScreen();

    transport.attach('pty-1');

    expect(sessionIdRef.current).toBe('pty-1');
    expect(view.status).toBe('shell - /Users/me');
    expect(await readScreen()).toEqual([
      '[reattached — earlier output is not replayed]',
    ]);
  });

  it('shows why a terminal could not start (e.g. the user declined)', async () => {
    const { desktop, readScreen, transport, view } = setup();
    desktop.refusal =
      "Error invoking remote method 'desktop:terminal:create': Error: Terminal access was not allowed.";

    transport.create({ kind: 'shell' });
    await flush();

    expect(view).toEqual({
      sessions: [],
      status: 'Terminal access was not allowed.',
    });
    expect(await readScreen()).toEqual(['Terminal access was not allowed.']);
  });

  it('leaves no program running and prints nothing once it is closed', async () => {
    const { desktop, dispose, readScreen, transport, view } = setup();
    transport.create({ kind: 'shell' });
    await flush();
    transport.create({ kind: 'codex' });
    await flush();

    dispose();
    desktop.print('pty-2', 'late output');
    desktop.exit({ exitCode: 1, sessionId: 'pty-2' });

    expect([...desktop.running.keys()]).toEqual([]);
    expect(await readScreen()).toEqual([]);
    expect(view.status).toBe('codex - /Users/me');
  });
});

import { EventEmitter } from 'node:events';
import { createReadableTerminal } from '@genfeedai/agent/components/agent-cli-terminal.testing';
import type { TerminalSessionDto } from '@genfeedai/agent/stores/agent-chat.store';
import type { Socket } from 'socket.io-client';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  attachTerminalSocketHandlers,
  persistTerminalCwd,
  readPersistedTerminalCwd,
  resolveTerminalEndpoint,
  resolveThreadKey,
  TERMINAL_CWD_STORAGE_KEY,
} from './agent-cli-terminal.helpers';

describe('terminal cwd persistence', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('persists and reads the terminal cwd', () => {
    persistTerminalCwd('/workspace/project');

    expect(window.localStorage.getItem(TERMINAL_CWD_STORAGE_KEY)).toBe(
      '/workspace/project',
    );
    expect(readPersistedTerminalCwd()).toBe('/workspace/project');
  });

  it('removes the stored cwd when persisting an empty value', () => {
    persistTerminalCwd('/workspace/project');
    persistTerminalCwd('');

    expect(window.localStorage.getItem(TERMINAL_CWD_STORAGE_KEY)).toBeNull();
    expect(readPersistedTerminalCwd()).toBe('');
  });

  it('resolveThreadKey falls back to global', () => {
    expect(resolveThreadKey('thread-1')).toBe('thread-1');
    expect(resolveThreadKey(null)).toBe('global');
  });

  it('resolveTerminalEndpoint strips a trailing slash', () => {
    expect(resolveTerminalEndpoint().endsWith('/')).toBe(false);
  });
});

function makeSession(id: string): TerminalSessionDto {
  return {
    createdAt: '2026-03-26T10:00:00.000Z',
    cwd: '/workspace',
    id,
    kind: 'shell',
  };
}

describe('attachTerminalSocketHandlers', () => {
  function setup() {
    /** What the terminal gateway sends arrives as events on the socket. */
    const gateway = new EventEmitter();
    const { isFocused, readScreen, terminal } = createReadableTerminal();
    const sessionIdRef: { current: string | null } = { current: null };
    const view = {
      attached: [] as string[],
      created: [] as string[],
      isFitted: false,
      listed: [] as string[],
      status: '',
    };

    const detach = attachTerminalSocketHandlers({
      fitAndSyncSize: () => {
        view.isFitted = true;
      },
      onSessionAttached: ({ id }) => {
        view.attached.push(id);
      },
      onSessionCreated: ({ id }) => {
        view.created.push(id);
      },
      onSessionsListed: (sessions) => {
        view.listed = sessions.map(({ id }) => id);
      },
      sessionIdRef,
      setStatus: (status) => {
        view.status = status;
      },
      socket: gateway as unknown as Socket,
      terminal,
    });

    return {
      detach,
      gateway,
      isFocused,
      readScreen,
      sessionIdRef,
      terminal,
      view,
    };
  }

  it('says that the gateway cannot be reached, and why', async () => {
    const { gateway, readScreen, view } = setup();

    gateway.emit('connect_error', new Error('gateway down'));

    expect(view.status).toBe('local terminal unavailable');
    expect(await readScreen()).toEqual([
      'Could not connect to the local terminal gateway: gateway down',
    ]);
  });

  it('opens a created session, sized and ready to type in', () => {
    const { gateway, isFocused, sessionIdRef, view } = setup();

    gateway.emit('terminal:created', makeSession('sess-1'));

    expect(sessionIdRef.current).toBe('sess-1');
    expect(view).toMatchObject({
      created: ['sess-1'],
      isFitted: true,
      status: 'shell - /workspace',
    });
    expect(isFocused()).toBe(true);
  });

  it('lists the sessions the gateway still runs', () => {
    const { gateway, view } = setup();

    gateway.emit('terminal:sessions', [
      makeSession('sess-1'),
      makeSession('sess-2'),
    ]);

    expect(view.listed).toEqual(['sess-1', 'sess-2']);
  });

  it('clears the screen when attaching to an existing session', async () => {
    const { gateway, isFocused, readScreen, sessionIdRef, terminal, view } =
      setup();
    terminal.write('output of the previous session\r\n');
    await readScreen();

    gateway.emit('terminal:attached', makeSession('sess-2'));

    expect(sessionIdRef.current).toBe('sess-2');
    expect(view).toMatchObject({
      attached: ['sess-2'],
      isFitted: true,
      status: 'shell - /workspace',
    });
    expect(isFocused()).toBe(true);
    expect(await readScreen()).toEqual([]);
  });

  it('shows the output of the active session only', async () => {
    const { gateway, readScreen } = setup();
    gateway.emit('terminal:created', makeSession('sess-1'));

    gateway.emit('terminal:data', { data: 'other', sessionId: 'sess-9' });
    gateway.emit('terminal:data', { data: 'hello', sessionId: 'sess-1' });

    expect(await readScreen()).toEqual(['hello']);
  });

  it.each([
    [{ message: 'No shell found.' }, 'No shell found.'],
    [{}, 'Local terminal error.'],
  ])('shows the terminal error %o', async (payload, message) => {
    const { gateway, readScreen, view } = setup();

    gateway.emit('terminal:error', payload);

    expect(view.status).toBe(message);
    expect(await readScreen()).toEqual([message]);
  });

  it('closes the active session when it exits, and no other', async () => {
    const { gateway, readScreen, sessionIdRef, view } = setup();
    gateway.emit('terminal:created', makeSession('sess-1'));

    gateway.emit('terminal:exit', { exitCode: 1, sessionId: 'sess-9' });
    expect(sessionIdRef.current).toBe('sess-1');
    expect(view.status).toBe('shell - /workspace');

    gateway.emit('terminal:exit', { exitCode: 130, sessionId: 'sess-1' });
    expect(sessionIdRef.current).toBeNull();
    expect(view.status).toBe('exited with code 130');
    expect(await readScreen()).toEqual(['[process exited: 130]']);
  });

  it('reads an exit without a code as a normal one', () => {
    const { gateway, view } = setup();
    gateway.emit('terminal:created', makeSession('sess-1'));

    gateway.emit('terminal:exit', { sessionId: 'sess-1' });

    expect(view.status).toBe('exited with code 0');
  });

  it('ignores the gateway once detached', () => {
    const { detach, gateway } = setup();
    expect(gateway.eventNames()).toHaveLength(7);

    detach();

    expect(gateway.eventNames()).toEqual([]);
  });
});

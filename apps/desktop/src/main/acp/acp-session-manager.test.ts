import { describe, expect, it } from 'bun:test';
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { AGENT_EXTERNAL_RUNTIME_KEYS } from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import { DESKTOP_CLI_AGENT_RUNTIMES } from '../cli-agent-runtime.constants';
import { AcpSessionManager } from './acp-session-manager';

function createMockAcpSpawner(): {
  spawnCount: () => number;
  spawnProcess: (
    command: string,
    args: string[],
    options: SpawnOptions,
  ) => ChildProcess;
  crashLastChild: () => void;
} {
  let count = 0;
  let lastChild: (ChildProcess & { emitter: EventEmitter }) | null = null;

  const spawnProcess = (): ChildProcess => {
    count += 1;
    const sessionNum = count;
    const emitter = new EventEmitter();
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();

    const child = Object.assign(emitter, {
      emitter,
      exitCode: null as number | null,
      kill: () => {
        if (
          (child as unknown as { exitCode: number | null }).exitCode === null
        ) {
          (child as unknown as { exitCode: number }).exitCode = 0;
          queueMicrotask(() => emitter.emit('close', 0, null));
        }
        return true;
      },
      pid: 7000 + count,
      signalCode: null as NodeJS.Signals | null,
      stderr,
      stdin,
      stdout,
    }) as unknown as ChildProcess & { emitter: EventEmitter };

    lastChild = child;

    let buf = '';
    stdin.setEncoding('utf8');
    stdin.on('data', (chunk: string) => {
      buf += chunk;
      let idx = buf.indexOf('\n');
      while (idx !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (line) {
          const msg = JSON.parse(line) as { id?: number; method?: string };
          if (msg.method === 'initialize') {
            stdout.write(
              `${JSON.stringify({
                id: msg.id,
                jsonrpc: '2.0',
                result: {
                  agentCapabilities: { loadSession: true },
                  protocolVersion: 1,
                },
              })}\n`,
            );
          } else if (msg.method === 'session/new') {
            stdout.write(
              `${JSON.stringify({
                id: msg.id,
                jsonrpc: '2.0',
                result: {
                  configOptions: [
                    {
                      currentValue: 'medium',
                      id: 'thought_level',
                      name: 'Thinking',
                      options: [
                        { name: 'Low', value: 'low' },
                        { name: 'High', value: 'high' },
                      ],
                    },
                  ],
                  models: {
                    availableModels: [
                      { modelId: 'gemini-3-pro', name: 'Gemini 3 Pro' },
                      { modelId: 'gemini-3-flash', name: 'Gemini 3 Flash' },
                    ],
                    currentModelId: 'gemini-3-pro',
                  },
                  sessionId: `warm-sess-${sessionNum}`,
                },
              })}\n`,
            );
          }
        }
        idx = buf.indexOf('\n');
      }
    });

    return child;
  };

  return {
    crashLastChild: () => {
      if (lastChild) {
        (lastChild as unknown as { exitCode: number }).exitCode = 1;
        lastChild.emitter.emit('close', 1, null);
      }
    },
    spawnCount: () => count,
    spawnProcess,
  };
}

describe('AcpSessionManager', () => {
  const runtime =
    DESKTOP_CLI_AGENT_RUNTIMES[AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI];

  it('reuses a warm session across turns in the same thread and caches live capabilities', async () => {
    const spawner = createMockAcpSpawner();
    const manager = new AcpSessionManager({ maxWarmSessions: 2 });

    const first = await manager.acquireSession({
      environment: {},
      killProcessTree: (c) => c.kill(),
      mcpServers: [],
      resumeSessionId: null,
      runtime,
      runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
      spawnProcess: spawner.spawnProcess,
      systemPrompt: 'sys',
      threadId: 'thread-1',
      workspaceDir: '/tmp/ws',
    });

    expect(first.isReused).toBe(false);
    expect(first.session.sessionId).toBe('warm-sess-1');
    expect(spawner.spawnCount()).toBe(1);

    // Capabilities were cached automatically from session/new
    const cachedCaps = manager.getCachedCapabilities(
      AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
    );
    expect(cachedCaps).toMatchObject({
      defaultModelId: 'gemini-3-pro',
      models: [
        { id: 'gemini-3-pro', label: 'Gemini 3 Pro' },
        { id: 'gemini-3-flash', label: 'Gemini 3 Flash' },
      ],
      runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
      transport: 'acp',
    });
    expect(cachedCaps?.configOptions).toEqual([
      {
        currentValue: 'medium',
        id: 'thought_level',
        label: 'Thinking',
        options: [
          { label: 'Low', value: 'low' },
          { label: 'High', value: 'high' },
        ],
      },
    ]);

    manager.releaseSession(first.session, true);

    const second = await manager.acquireSession({
      environment: {},
      killProcessTree: (c) => c.kill(),
      mcpServers: [],
      resumeSessionId: 'warm-sess-1',
      runtime,
      runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
      spawnProcess: spawner.spawnProcess,
      systemPrompt: 'sys',
      threadId: 'thread-1',
      workspaceDir: '/tmp/ws',
    });

    expect(second.isReused).toBe(true);
    expect(second.session.sessionId).toBe('warm-sess-1');
    expect(spawner.spawnCount()).toBe(1);

    manager.disposeAll();
    expect(manager.getWarmSessionCount()).toBe(0);
  });

  it('recovers automatically by spawning a fresh session when a warm process crashes', async () => {
    const spawner = createMockAcpSpawner();
    const manager = new AcpSessionManager();

    const first = await manager.acquireSession({
      environment: {},
      killProcessTree: (c) => c.kill(),
      mcpServers: [],
      resumeSessionId: null,
      runtime,
      runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
      spawnProcess: spawner.spawnProcess,
      systemPrompt: 'sys',
      threadId: 'thread-crash',
      workspaceDir: '/tmp/ws',
    });
    manager.releaseSession(first.session, true);

    spawner.crashLastChild();

    const recovered = await manager.acquireSession({
      environment: {},
      killProcessTree: (c) => c.kill(),
      mcpServers: [],
      resumeSessionId: null,
      runtime,
      runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
      spawnProcess: spawner.spawnProcess,
      systemPrompt: 'sys',
      threadId: 'thread-crash',
      workspaceDir: '/tmp/ws',
    });

    expect(recovered.isReused).toBe(false);
    expect(recovered.session.sessionId).toBe('warm-sess-2');
    expect(spawner.spawnCount()).toBe(2);

    manager.disposeAll();
  });

  it('evicts the oldest idle session when the warm pool hits capacity', async () => {
    let time = 1_000;
    const spawner = createMockAcpSpawner();
    const manager = new AcpSessionManager({
      maxWarmSessions: 2,
      now: () => {
        time += 100;
        return time;
      },
    });

    for (const threadId of ['t1', 't2', 't3']) {
      const acquired = await manager.acquireSession({
        environment: {},
        killProcessTree: (c) => c.kill(),
        mcpServers: [],
        resumeSessionId: null,
        runtime,
        runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
        spawnProcess: spawner.spawnProcess,
        systemPrompt: 'sys',
        threadId,
        workspaceDir: '/tmp/ws',
      });
      manager.releaseSession(acquired.session, true);
    }

    expect(manager.getWarmSessionCount()).toBe(2);
    manager.disposeAll();
  });
});

import { describe, expect, it } from 'bun:test';
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { AGENT_EXTERNAL_RUNTIME_KEYS } from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import { DESKTOP_CLI_AGENT_RUNTIMES } from '../cli-agent-runtime.constants';
import { AcpSessionManager } from './acp-session-manager';

function createMockAcpSpawner(options?: {
  loadResult?: Record<string, unknown>;
  newResult?: Record<string, unknown>;
  protocolVersion?: number;
}): {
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
  const protocolVersion = options?.protocolVersion ?? 1;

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
          const msg = JSON.parse(line) as {
            id?: number;
            method?: string;
            params?: { sessionId?: string };
          };
          if (msg.method === 'initialize') {
            stdout.write(
              `${JSON.stringify({
                id: msg.id,
                jsonrpc: '2.0',
                result: {
                  agentCapabilities: { loadSession: true },
                  protocolVersion,
                },
              })}\n`,
            );
          } else if (msg.method === 'session/load') {
            stdout.write(
              `${JSON.stringify({
                id: msg.id,
                jsonrpc: '2.0',
                result: options?.loadResult ?? {
                  sessionId: msg.params?.sessionId ?? `warm-sess-${sessionNum}`,
                },
              })}\n`,
            );
          } else if (msg.method === 'session/new') {
            stdout.write(
              `${JSON.stringify({
                id: msg.id,
                jsonrpc: '2.0',
                result: options?.newResult ?? {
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

  it('evicts a warm session instead of reusing stale MCP auth or turn headers', async () => {
    const spawner = createMockAcpSpawner();
    const manager = new AcpSessionManager();
    const killedPids: number[] = [];

    const first = await manager.acquireSession({
      environment: {},
      killProcessTree: (c) => {
        if (c.pid) killedPids.push(c.pid);
        c.kill();
      },
      mcpServers: [
        {
          headers: [
            { name: 'Authorization', value: 'Bearer token-1' },
            { name: 'X-Genfeed-Turn-Id', value: 'turn-1' },
          ],
          name: 'genfeed',
          type: 'http',
          url: 'https://api.genfeed.ai/mcp',
        },
      ],
      resumeSessionId: null,
      runtime,
      runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
      spawnProcess: spawner.spawnProcess,
      systemPrompt: 'sys',
      threadId: 'thread-headers',
      workspaceDir: '/tmp/ws',
    });
    manager.releaseSession(first.session, true);

    const second = await manager.acquireSession({
      environment: {},
      killProcessTree: (c) => {
        if (c.pid) killedPids.push(c.pid);
        c.kill();
      },
      mcpServers: [
        {
          headers: [
            { name: 'Authorization', value: 'Bearer token-2' },
            { name: 'X-Genfeed-Turn-Id', value: 'turn-2' },
          ],
          name: 'genfeed',
          type: 'http',
          url: 'https://api.genfeed.ai/mcp',
        },
      ],
      resumeSessionId: first.session.sessionId,
      runtime,
      runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
      spawnProcess: spawner.spawnProcess,
      systemPrompt: 'sys',
      threadId: 'thread-headers',
      workspaceDir: '/tmp/ws',
    });

    expect(second.isReused).toBe(false);
    expect(spawner.spawnCount()).toBe(2);
    expect(killedPids).toContain(first.session.child.pid as number);

    manager.disposeAll();
    expect(manager.getWarmSessionCount()).toBe(0);
  });

  it('kills superseded in-use sessions on release and removes crashed idle sessions automatically', async () => {
    const spawner = createMockAcpSpawner();
    const manager = new AcpSessionManager();
    const killedPids: number[] = [];
    const killProcessTree = (c: ChildProcess) => {
      if (c.pid) killedPids.push(c.pid);
      c.kill();
    };

    const first = await manager.acquireSession({
      environment: {},
      killProcessTree,
      mcpServers: [],
      resumeSessionId: null,
      runtime,
      runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
      spawnProcess: spawner.spawnProcess,
      systemPrompt: 'sys',
      threadId: 'thread-race',
      workspaceDir: '/tmp/ws',
    });

    // Second acquire while first is still inUse must not leak first's child process.
    const second = await manager.acquireSession({
      environment: {},
      killProcessTree,
      mcpServers: [],
      resumeSessionId: null,
      runtime,
      runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
      spawnProcess: spawner.spawnProcess,
      systemPrompt: 'sys',
      threadId: 'thread-race',
      workspaceDir: '/tmp/ws',
    });

    manager.releaseSession(first.session, true);
    expect(killedPids).toContain(first.session.child.pid as number);

    // Release second as warm, then simulate an idle crash -> automatically evicted.
    manager.releaseSession(second.session, true);
    expect(manager.getWarmSessionCount()).toBe(1);
    spawner.crashLastChild();
    expect(manager.getWarmSessionCount()).toBe(0);

    manager.disposeAll();
  });

  it('rejects unsupported protocol versions, trims idle bursts on release, and evicts on brand prompt change', async () => {
    const badSpawner = createMockAcpSpawner({ protocolVersion: 2 });
    const badManager = new AcpSessionManager();
    await expect(
      badManager.acquireSession({
        environment: {},
        killProcessTree: (c) => c.kill(),
        mcpServers: [],
        resumeSessionId: null,
        runtime,
        runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
        spawnProcess: badSpawner.spawnProcess,
        systemPrompt: 'brand-1',
        threadId: 'thread-bad-proto',
        workspaceDir: '/tmp/ws',
      }),
    ).rejects.toThrow(/unsupported protocol version 2/i);
    await expect(
      badManager.probeCapabilities({
        environment: {},
        killProcessTree: (c) => c.kill(),
        runtime,
        runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
        spawnProcess: badSpawner.spawnProcess,
        workspaceDir: '/tmp/ws',
      }),
    ).rejects.toThrow(/unsupported protocol version 2/i);

    // Burst of 3 concurrent turns with maxWarmSessions=2 must trim back to 2 idle sessions after release.
    let time = 1_000;
    const spawner = createMockAcpSpawner();
    const manager = new AcpSessionManager({
      maxWarmSessions: 2,
      now: () => {
        time += 100;
        return time;
      },
    });
    const concurrent = await Promise.all(
      ['burst-1', 'burst-2', 'burst-3'].map((threadId) =>
        manager.acquireSession({
          environment: {},
          killProcessTree: (c) => c.kill(),
          mcpServers: [],
          resumeSessionId: null,
          runtime,
          runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
          spawnProcess: spawner.spawnProcess,
          systemPrompt: 'brand-1',
          threadId,
          workspaceDir: '/tmp/ws',
        }),
      ),
    );
    expect(manager.getWarmSessionCount()).toBe(3);
    for (const acquired of concurrent) {
      manager.releaseSession(acquired.session, true);
    }
    expect(manager.getWarmSessionCount()).toBe(2);

    // Changing baseSystemPrompt (e.g., brand change) must evict the warm session and start fresh without resuming.
    const brandChanged = await manager.acquireSession({
      baseSystemPrompt: 'brand-2',
      environment: {},
      killProcessTree: (c) => c.kill(),
      mcpServers: [],
      resumeSessionId: concurrent[2].session.sessionId,
      runtime,
      runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
      spawnProcess: spawner.spawnProcess,
      systemPrompt: 'brand-2',
      threadId: 'burst-3',
      workspaceDir: '/tmp/ws',
    });
    expect(brandChanged.isReused).toBe(false);
    expect(brandChanged.session.wasResumed).toBe(false);
    manager.disposeAll();
  });

  const flatModels = [
    { name: 'Flash', value: 'flash' },
    { description: 'Slower, deeper', name: 'Pro', value: 'pro' },
  ];
  const flatEffort = [
    { name: 'Low', value: 'low' },
    { name: 'High', value: 'high' },
  ];
  const describeOptions = (isGrouped: boolean, model: string) => ({
    configOptions: [
      {
        category: 'model',
        currentValue: model,
        id: 'model-choice',
        name: 'Model',
        options: isGrouped
          ? [
              { group: 'fast', name: 'Fast', options: [flatModels[0]] },
              { group: 'deep', name: 'Deep', options: [flatModels[1]] },
            ]
          : flatModels,
      },
      {
        currentValue: 'high',
        id: 'effort',
        name: 'Effort',
        options: isGrouped
          ? [{ group: 'all', name: 'All', options: flatEffort }]
          : flatEffort,
      },
    ],
  });
  const expectedChoices = {
    configOptions: [
      {
        currentValue: 'high',
        id: 'effort',
        label: 'Effort',
        options: [
          { label: 'Low', value: 'low' },
          { label: 'High', value: 'high' },
        ],
      },
    ],
    models: [
      { id: 'flash', label: 'Flash' },
      { description: 'Slower, deeper', id: 'pro', label: 'Pro' },
    ],
  };
  const runtimeKey = AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI;

  it.each([
    ['flat', false],
    ['grouped', true],
  ] as const)(
    'exposes every %s choice of a new and a restored session',
    async (_shape, isGrouped) => {
      const spawner = createMockAcpSpawner({
        loadResult: describeOptions(isGrouped, 'pro'),
        newResult: {
          ...describeOptions(isGrouped, 'flash'),
          sessionId: 'sess-new',
        },
      });
      const target = {
        environment: {},
        killProcessTree: (child: ChildProcess) => {
          child.kill();
        },
        runtime: DESKTOP_CLI_AGENT_RUNTIMES[runtimeKey],
        runtimeKey,
        spawnProcess: spawner.spawnProcess,
        workspaceDir: '/tmp/genfeed-agent',
      };
      const restore = {
        ...target,
        mcpServers: [],
        resumeSessionId: 'sess-old',
        systemPrompt: 'Base prompt',
        threadId: 'thread-restored',
      };

      const freshManager = new AcpSessionManager();
      expect(await freshManager.probeCapabilities(target)).toMatchObject({
        ...expectedChoices,
        defaultModelId: 'flash',
      });
      const { session } = await freshManager.acquireSession(restore);
      expect(session).toMatchObject({
        defaultModelId: 'flash',
        modelConfigId: 'model-choice',
        modelId: 'pro',
        sessionId: 'sess-old',
        wasResumed: true,
      });
      // The override a restored session was left on is not the runtime default.
      expect(freshManager.getCachedCapabilities(runtimeKey)).toMatchObject({
        defaultModelId: 'flash',
      });
      freshManager.disposeAll();

      const restartedManager = new AcpSessionManager();
      await restartedManager.acquireSession(restore);
      const restored = restartedManager.getCachedCapabilities(runtimeKey);
      expect(restored).toMatchObject(expectedChoices);
      expect(restored).not.toHaveProperty('defaultModelId');
      restartedManager.disposeAll();
    },
  );
});

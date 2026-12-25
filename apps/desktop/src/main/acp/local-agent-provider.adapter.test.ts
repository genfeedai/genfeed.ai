import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { AGENT_EXTERNAL_RUNTIME_KEYS } from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import type {
  IDesktopCliAgentTurnEvent,
  IDesktopCloudAgentThread,
} from '@genfeedai/contracts/desktop';
import type { IAgentExternalTurnInput } from '@genfeedai/contracts/interfaces/ai/agent-external-turn.interface';
import { LocalControlPlaneServer } from '@genfeedai/local-server';
import { DESKTOP_CLI_AGENT_RUNTIMES } from '../cli-agent-runtime.constants';
import {
  type DesktopCliAgentCloudClient,
  DesktopCliAgentRuntimeService,
} from '../cli-agent-runtime.service';
import { AcpPermissionBroker } from './acp-permission-broker';
import { AcpSessionManager } from './acp-session-manager';
import { AcpProviderAdapter } from './local-agent-provider.adapter';

const HELD = { isHeld: true, isStopRequested: false };

interface FakeAcpSpawn {
  args: string[];
  command: string;
  env: NodeJS.ProcessEnv;
  receivedRpc: Array<Record<string, unknown>>;
}

function createFakeAcpServer(
  onMessage: (
    message: Record<string, unknown>,
    send: (payload: unknown) => void,
    child: ChildProcess,
  ) => void,
): {
  spawns: FakeAcpSpawn[];
  spawnProcess: (
    command: string,
    args: string[],
    options: SpawnOptions,
  ) => ChildProcess;
} {
  const spawns: FakeAcpSpawn[] = [];

  const spawnProcess = (
    command: string,
    args: string[],
    options: SpawnOptions,
  ): ChildProcess => {
    const emitter = new EventEmitter();
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const receivedRpc: Array<Record<string, unknown>> = [];

    const record: FakeAcpSpawn = {
      args,
      command,
      env: (options.env ?? {}) as NodeJS.ProcessEnv,
      receivedRpc,
    };
    spawns.push(record);

    const child = Object.assign(emitter, {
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
      pid: 8888,
      signalCode: null as NodeJS.Signals | null,
      stderr,
      stdin,
      stdout,
    }) as unknown as ChildProcess;

    const send = (payload: unknown): void => {
      stdout.write(`${JSON.stringify(payload)}\n`);
    };

    let stdinBuf = '';
    stdin.setEncoding('utf8');
    stdin.on('data', (chunk: string) => {
      stdinBuf += chunk;
      let idx = stdinBuf.indexOf('\n');
      while (idx !== -1) {
        const line = stdinBuf.slice(0, idx).trim();
        stdinBuf = stdinBuf.slice(idx + 1);
        if (line) {
          const parsed = JSON.parse(line) as Record<string, unknown>;
          receivedRpc.push(parsed);
          onMessage(parsed, send, child);
        }
        idx = stdinBuf.indexOf('\n');
      }
    });

    return child;
  };

  return { spawnProcess, spawns };
}

function createEventCollector(): {
  emit: (event: IDesktopCliAgentTurnEvent) => void;
  events: IDesktopCliAgentTurnEvent[];
  waitFor: (
    predicate: (event: IDesktopCliAgentTurnEvent) => boolean,
  ) => Promise<IDesktopCliAgentTurnEvent>;
} {
  const events: IDesktopCliAgentTurnEvent[] = [];
  const waiters: Array<{
    predicate: (event: IDesktopCliAgentTurnEvent) => boolean;
    resolve: (event: IDesktopCliAgentTurnEvent) => void;
  }> = [];

  const emit = (event: IDesktopCliAgentTurnEvent): void => {
    events.push(event);
    for (let i = waiters.length - 1; i >= 0; i -= 1) {
      if (waiters[i].predicate(event)) {
        const [waiter] = waiters.splice(i, 1);
        waiter.resolve(event);
      }
    }
  };

  const waitFor = (
    predicate: (event: IDesktopCliAgentTurnEvent) => boolean,
  ): Promise<IDesktopCliAgentTurnEvent> => {
    const existing = events.find(predicate);
    if (existing) {
      return Promise.resolve(existing);
    }
    return new Promise<IDesktopCliAgentTurnEvent>((resolve) => {
      waiters.push({ predicate, resolve });
    });
  };

  return { emit, events, waitFor };
}

type ModelBackend = 'config-option' | 'legacy';

/**
 * A provider that answers each prompt with the model and mode its session is
 * really on, and that restores both when a session is loaded again.
 */
function createStatefulAcpProvider(options: {
  backend: ModelBackend;
  isGrouped?: boolean;
  isSilentOnLoad?: boolean;
  rejectedModel?: string;
}): ReturnType<typeof createFakeAcpServer> {
  let currentModel = 'flash';
  let currentMode = 'act';
  const choices = [
    { name: 'Flash', value: 'flash' },
    { name: 'Pro', value: 'pro' },
  ];
  const describeSession = (): Record<string, unknown> => ({
    ...(options.backend === 'legacy'
      ? {
          models: {
            availableModels: choices.map(({ name, value }) => ({
              modelId: value,
              name,
            })),
            currentModelId: currentModel,
          },
        }
      : {
          configOptions: [
            {
              category: 'model',
              currentValue: currentModel,
              id: 'model-choice',
              name: 'Model',
              options: options.isGrouped
                ? choices.map((choice) => ({
                    group: choice.value,
                    name: choice.name,
                    options: [choice],
                  }))
                : choices,
            },
          ],
        }),
    modes: {
      availableModes: [
        { id: 'plan', name: 'Plan' },
        { id: 'act', name: 'Act' },
      ],
      currentModeId: currentMode,
    },
  });

  return createFakeAcpServer((message, send) => {
    const params = (message.params ?? {}) as Record<string, string>;
    const reply = (result: unknown): void =>
      send({ id: message.id, jsonrpc: '2.0', result });
    const reject = (text: string): void =>
      send({
        error: { code: -32602, message: text },
        id: message.id,
        jsonrpc: '2.0',
      });
    const selectModel = (model: string): void => {
      if (model === options.rejectedModel) {
        reject('Model switch refused');
        return;
      }
      currentModel = model;
      reply({});
    };

    if (message.method === 'initialize') {
      reply({ agentCapabilities: { loadSession: true }, protocolVersion: 1 });
    } else if (message.method === 'session/new') {
      currentModel = 'flash';
      currentMode = 'act';
      reply({ ...describeSession(), sessionId: 'stateful-sess' });
    } else if (message.method === 'session/load') {
      reply(options.isSilentOnLoad ? null : describeSession());
    } else if (message.method === 'session/set_model') {
      if (options.backend === 'legacy') {
        selectModel(params.modelId);
      } else {
        reject('session/set_model is not supported');
      }
    } else if (message.method === 'session/set_config_option') {
      if (options.backend === 'legacy' || params.configId !== 'model-choice') {
        reject(`Unknown option ${params.configId}`);
      } else {
        selectModel(params.value);
      }
    } else if (message.method === 'session/set_mode') {
      currentMode = params.modeId;
      reply({});
    } else if (message.method === 'session/prompt') {
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: 'stateful-sess',
          update: {
            content: { text: `${currentModel}/${currentMode}`, type: 'text' },
            sessionUpdate: 'agent_message_chunk',
          },
        },
      });
      reply({ stopReason: 'end_turn' });
    }
  });
}

function isTerminalEvent(entry: IDesktopCliAgentTurnEvent): boolean {
  return entry.event.type === 'completed' || entry.event.type === 'error';
}

describe('ACP provider adapter integration', () => {
  let workDir: string;
  let appendedTurns: Array<{
    input: IAgentExternalTurnInput;
    threadId: string;
  }>;
  let storedThread: IDesktopCloudAgentThread;
  let cloud: DesktopCliAgentCloudClient;

  let localControlPlane: LocalControlPlaneServer;
  beforeEach(async () => {
    localControlPlane = new LocalControlPlaneServer({
      databasePath: ':memory:',
    });
    await localControlPlane.start();
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'genfeed-acp-test-'));
    appendedTurns = [];
    storedThread = {
      brandId: 'brand-1',
      externalRuntime: null,
      id: 'thread-acp-1',
      organizationId: 'org-1',
      runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
    };
    cloud = {
      appendExternalAgentTurn: async (threadId, input) => {
        appendedTurns.push({ input, threadId });
        return storedThread;
      },
      createAgentThread: async () => storedThread,
      getAgentThread: async () => storedThread,
      getAgentThreadMessages: async () => [],
      getLocalTurnCards: async () => [],
      releaseLocalTurn: async () => undefined,
      renewLocalTurn: async () => HELD,
      sendLocalTurnBatch: async () => HELD,
      startLocalTurn: async () => ({ deviceId: 'device-1', fence: 1 }),
    };
  });

  afterEach(async () => {
    await localControlPlane.stop();
    fs.rmSync(workDir, { force: true, recursive: true });
  });

  it('runs an Antigravity ACP turn with HTTP MCP, systemPrompt append, model selection, tool calls, and thread persistence', async () => {
    const fake = createFakeAcpServer((message, send) => {
      const id = message.id;
      const method = message.method;

      if (method === 'initialize') {
        send({
          id,
          jsonrpc: '2.0',
          result: {
            agentCapabilities: {
              _meta: {
                antigravity: {
                  systemPrompt: { append: true },
                },
              },
              loadSession: true,
              sessionCapabilities: { resume: {} },
            },
            protocolVersion: 1,
          },
        });
        return;
      }

      if (method === 'session/new') {
        send({
          id,
          jsonrpc: '2.0',
          result: {
            models: { currentModelId: 'gemini-3-pro' },
            sessionId: 'agy-session-1',
          },
        });
        return;
      }

      if (method === 'session/set_model') {
        send({ id, jsonrpc: '2.0', result: {} });
        return;
      }

      if (method === 'session/prompt') {
        send({
          jsonrpc: '2.0',
          method: 'session/update',
          params: {
            sessionId: 'agy-session-1',
            update: {
              rawInput: { action: 'brand_context', brandId: 'brand-1' },
              sessionUpdate: 'tool_call',
              status: 'in_progress',
              title: 'mcp__genfeed__get_context',
              toolCallId: 'tc-1',
            },
          },
        });
        send({
          jsonrpc: '2.0',
          method: 'session/update',
          params: {
            sessionId: 'agy-session-1',
            update: {
              rawOutput: { voice: 'Direct and energetic' },
              sessionUpdate: 'tool_call_update',
              status: 'completed',
              toolCallId: 'tc-1',
            },
          },
        });
        send({
          jsonrpc: '2.0',
          method: 'session/update',
          params: {
            sessionId: 'agy-session-1',
            update: {
              content: { text: 'Draft ready: ', type: 'text' },
              sessionUpdate: 'agent_message_chunk',
            },
          },
        });
        send({
          jsonrpc: '2.0',
          method: 'session/update',
          params: {
            sessionId: 'agy-session-1',
            update: {
              content: { text: 'Ship the launch post!', type: 'text' },
              sessionUpdate: 'agent_message_chunk',
            },
          },
        });
        send({
          id,
          jsonrpc: '2.0',
          result: {
            stopReason: 'end_turn',
            usage: { inputTokens: 120, outputTokens: 45 },
          },
        });
      }
    });

    const service = new DesktopCliAgentRuntimeService({
      localControlPlane,
      cloud,
      getDevice: async () => ({ deviceName: 'Mac', installKey: 'install-1' }),
      getMcpEndpoint: () => 'https://api.genfeed.ai/mcp',
      getSessionToken: () => 'gf_test_token_12345',
      killProcessTree: (child) => {
        child.kill();
      },
      spawnProcess: fake.spawnProcess,
      workDir,
    });

    const collector = createEventCollector();
    await service.startTurn(
      {
        brandId: 'brand-1',
        model: 'gemini-3-flash',
        prompt: 'Write a launch post',
        runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
        turnId: 'turn-agy-0001',
      },
      collector.emit,
    );

    const terminal = await collector.waitFor(isTerminalEvent);
    expect(terminal.event).toMatchObject({
      isPersisted: true,
      sessionId: 'agy-session-1',
      text: 'Draft ready: Ship the launch post!',
      type: 'completed',
      usage: { inputTokens: 120, outputTokens: 45 },
    });

    // Verify agy acp --stdio was invoked
    expect(fake.spawns[0].command).toBe('agy');
    expect(fake.spawns[0].args).toEqual(['acp', '--stdio']);

    // Verify session/new passed HTTP MCP server and Antigravity systemPrompt append
    const sessionNewRpc = fake.spawns[0].receivedRpc.find(
      (rpc) => rpc.method === 'session/new',
    );
    expect(JSON.stringify(sessionNewRpc?.params)).not.toContain(
      'gf_test_token_12345',
    );
    expect(sessionNewRpc?.params).toMatchObject({
      _meta: {
        antigravity: {
          systemPrompt: {
            append: expect.stringContaining('Active Genfeed brand id: brand-1'),
          },
        },
      },
      mcpServers: [
        {
          headers: [
            {
              name: 'Authorization',
              value: expect.stringMatching(/^Bearer gfl_/),
            },
            { name: 'X-Genfeed-Thread-Id', value: 'thread-acp-1' },
            { name: 'X-Genfeed-Turn-Id', value: 'turn-agy-0001' },
          ],
          name: 'genfeed',
          type: 'http',
          url: expect.stringContaining('/mcp/up/genfeed'),
        },
        { name: 'genfeed_studio', url: expect.stringContaining('/mcp/studio') },
      ],
    });

    // Verify session/prompt did not duplicate the system prompt
    const promptRpc = fake.spawns[0].receivedRpc.find(
      (rpc) => rpc.method === 'session/prompt',
    );
    expect(promptRpc?.params).toEqual({
      prompt: [{ text: 'Write a launch post', type: 'text' }],
      sessionId: 'agy-session-1',
    });

    // Verify tool call stripped mcp__genfeed__ prefix and persisted
    expect(appendedTurns).toHaveLength(1);
    expect(appendedTurns[0].input).toMatchObject({
      assistantMessage: 'Draft ready: Ship the launch post!',
      model: 'gemini-3-flash',
      runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
      sessionId: 'agy-session-1',
      toolCalls: [
        {
          name: 'get_context',
          status: 'completed',
        },
      ],
      userMessage: 'Write a launch post',
    });
  });

  it('resumes OpenCode ACP sessions and falls back to session/new when resume fails', async () => {
    storedThread = {
      brandId: 'brand-1',
      externalRuntime: {
        runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.OPENCODE_CLI,
        sessionId: 'stale-opencode-session',
      },
      id: 'thread-oc-1',
      organizationId: 'org-1',
      runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.OPENCODE_CLI,
    };

    const fake = createFakeAcpServer((message, send) => {
      const id = message.id;
      const method = message.method;

      if (method === 'initialize') {
        send({
          id,
          jsonrpc: '2.0',
          result: {
            agentCapabilities: {
              loadSession: true,
              sessionCapabilities: { load: {}, resume: {} },
            },
            protocolVersion: 1,
          },
        });
        return;
      }

      if (method === 'session/resume' || method === 'session/load') {
        send({
          error: { code: -32001, message: 'Session expired' },
          id,
          jsonrpc: '2.0',
        });
        return;
      }

      if (method === 'session/new') {
        send({
          id,
          jsonrpc: '2.0',
          result: { sessionId: 'fresh-opencode-session' },
        });
        return;
      }

      if (method === 'session/prompt') {
        send({
          jsonrpc: '2.0',
          method: 'session/update',
          params: {
            sessionId: 'fresh-opencode-session',
            update: {
              content: { text: 'Recovered via new session.', type: 'text' },
              sessionUpdate: 'agent_message_chunk',
            },
          },
        });
        send({ id, jsonrpc: '2.0', result: { stopReason: 'end_turn' } });
      }
    });

    const service = new DesktopCliAgentRuntimeService({
      localControlPlane,
      cloud,
      getDevice: async () => ({ deviceName: 'Mac', installKey: 'install-1' }),
      getMcpEndpoint: () => 'https://api.genfeed.ai/mcp',
      getSessionToken: () => 'gf_test_token_12345',
      killProcessTree: (child) => {
        child.kill();
      },
      spawnProcess: fake.spawnProcess,
      workDir,
    });

    const collector = createEventCollector();
    await service.startTurn(
      {
        brandId: 'brand-1',
        prompt: 'Continue our campaign',
        runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.OPENCODE_CLI,
        threadId: 'thread-oc-1',
        turnId: 'turn-oc-0001',
      },
      collector.emit,
    );

    const terminal = await collector.waitFor(isTerminalEvent);
    expect(terminal.event).toMatchObject({
      sessionId: 'fresh-opencode-session',
      text: 'Recovered via new session.',
      type: 'completed',
    });
    expect(fake.spawns[0].command).toBe('opencode');
    expect(fake.spawns[0].args).toEqual(['acp']);

    // Because OpenCode did not advertise Antigravity systemPrompt append,
    // the fallback fresh session prepends system instructions to the prompt.
    const promptRpc = fake.spawns[0].receivedRpc.find(
      (rpc) => rpc.method === 'session/prompt',
    );
    expect(promptRpc).toBeDefined();
    const promptParams = promptRpc?.params as
      | { prompt: Array<{ text: string }> }
      | undefined;
    const promptBlock = promptParams?.prompt[0]?.text ?? '';
    expect(promptBlock).toContain('Active Genfeed brand id: brand-1');
    expect(promptBlock).toContain('Continue our campaign');
  });

  it('keeps no-folder Claude Code turns on the restricted stream path even when claude-agent-acp is installed', async () => {
    const spawns: Array<{ args: string[]; command: string }> = [];
    const service = new DesktopCliAgentRuntimeService({
      localControlPlane,
      cloud,
      getDevice: async () => ({ deviceName: 'Mac', installKey: 'install-1' }),
      getMcpEndpoint: () => 'https://api.genfeed.ai/mcp',
      getSessionToken: () => 'gf_test_token_12345',
      isCommandAvailable: async (cmd) => cmd === 'claude-agent-acp',
      killProcessTree: (child) => {
        child.kill();
      },
      spawnProcess: (command, args) => {
        spawns.push({ args, command });
        const emitter = new EventEmitter();
        const stdout = new PassThrough();
        const stderr = new PassThrough();
        const stdin = new Writable({
          write(_chunk, _enc, cb) {
            cb();
          },
        });
        const child = Object.assign(emitter, {
          exitCode: null as number | null,
          kill: () => true,
          pid: 9010,
          signalCode: null,
          stderr,
          stdin,
          stdout,
        }) as unknown as ChildProcess;
        setImmediate(() => {
          stdout.write(
            `${JSON.stringify({
              result: 'Hello from restricted Claude stream',
              session_id: 'claude-stream-session',
              type: 'result',
            })}\n`,
          );
          stdout.end();
          stderr.end();
          emitter.emit('close', 0, null);
        });
        return child;
      },
      workDir,
    });

    const collector = createEventCollector();
    await service.startTurn(
      {
        brandId: 'brand-1',
        prompt: 'Hi Claude',
        runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.CLAUDE_CLI,
        turnId: 'turn-cl-stream1',
      },
      collector.emit,
    );

    const terminal = await collector.waitFor(isTerminalEvent);
    expect(terminal.event).toMatchObject({
      sessionId: 'claude-stream-session',
      text: 'Hello from restricted Claude stream',
      type: 'completed',
    });
    expect(spawns[0].command).toBe('claude');
    expect(spawns[0].args).toContain('--tools');
    expect(spawns[0].args[spawns[0].args.indexOf('--tools') + 1]).toBe('');
  });

  it('sends session/cancel and reports cancelled when cancelTurn is called during an active ACP turn', async () => {
    const fake = createFakeAcpServer((message, send) => {
      if (message.method === 'initialize') {
        send({
          id: message.id,
          jsonrpc: '2.0',
          result: { agentCapabilities: {}, protocolVersion: 1 },
        });
      } else if (message.method === 'session/new') {
        send({
          id: message.id,
          jsonrpc: '2.0',
          result: { sessionId: 'agy-cancel-1' },
        });
      }
      // Deliberately leave session/prompt pending until cancelled.
    });

    const service = new DesktopCliAgentRuntimeService({
      localControlPlane,
      cloud,
      getDevice: async () => ({ deviceName: 'Mac', installKey: 'install-1' }),
      getMcpEndpoint: () => 'https://api.genfeed.ai/mcp',
      getSessionToken: () => 'gf_test_token_12345',
      killProcessTree: (child) => {
        child.kill();
      },
      spawnProcess: fake.spawnProcess,
      workDir,
    });

    const collector = createEventCollector();
    await service.startTurn(
      {
        brandId: 'brand-1',
        prompt: 'Run long generation',
        runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
        turnId: 'turn-cancel-1',
      },
      collector.emit,
    );

    // Wait for session event before cancelling
    await collector.waitFor((entry) => entry.event.type === 'session');

    service.cancelTurn('turn-cancel-1');
    const terminal = await collector.waitFor(isTerminalEvent);
    expect(terminal.event).toEqual({
      code: 'cancelled',
      message: 'Stopped.',
      type: 'error',
    });
    expect(
      fake.spawns[0].receivedRpc.some((rpc) => rpc.method === 'session/cancel'),
    ).toBe(true);
  });

  it('kills an ACP process immediately and never sends session/prompt when cancelled during initialize', async () => {
    let killed = false;
    let initRequestSeenResolve: (() => void) | null = null;
    const initRequestSeen = new Promise<void>((resolve) => {
      initRequestSeenResolve = resolve;
    });

    const fake = createFakeAcpServer((message) => {
      if (message.method === 'initialize') {
        initRequestSeenResolve?.();
        // Deliberately never respond to initialize.
      }
    });

    const service = new DesktopCliAgentRuntimeService({
      localControlPlane,
      cloud,
      getDevice: async () => ({ deviceName: 'Mac', installKey: 'install-1' }),
      getMcpEndpoint: () => 'https://api.genfeed.ai/mcp',
      getSessionToken: () => 'gf_test_token_12345',
      killProcessTree: (child) => {
        killed = true;
        child.kill();
      },
      spawnProcess: fake.spawnProcess,
      workDir,
    });

    const collector = createEventCollector();
    await service.startTurn(
      {
        brandId: 'brand-1',
        prompt: 'Cancel before ready',
        runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
        turnId: 'turn-cancel-init',
      },
      collector.emit,
    );

    await initRequestSeen;
    service.cancelTurn('turn-cancel-init');

    const terminal = await collector.waitFor(isTerminalEvent);
    expect(terminal.event).toEqual({
      code: 'cancelled',
      message: 'Stopped.',
      type: 'error',
    });
    expect(killed).toBe(true);
    expect(
      fake.spawns[0].receivedRpc.some((rpc) => rpc.method === 'session/prompt'),
    ).toBe(false);
  });

  it('routes config-backed models via session/set_config_option, legacy modes via session/set_mode, and surfaces rejected overrides', async () => {
    const fake = createFakeAcpServer((message, send) => {
      if (message.method === 'initialize') {
        send({
          id: message.id,
          jsonrpc: '2.0',
          result: { agentCapabilities: {}, protocolVersion: 1 },
        });
      } else if (message.method === 'session/new') {
        send({
          id: message.id,
          jsonrpc: '2.0',
          result: {
            configOptions: [
              {
                currentValue: 'fast',
                id: 'model',
                name: 'Model',
                options: [
                  { name: 'Fast', value: 'fast' },
                  { name: 'Pro', value: 'pro' },
                ],
              },
              {
                currentValue: 'balanced',
                id: 'thought_level',
                name: 'Thinking',
                options: [
                  { name: 'Balanced', value: 'balanced' },
                  { name: 'Deep', value: 'deep/reasoning' },
                ],
              },
            ],
            modes: {
              availableModes: [
                { id: 'plan', name: 'Plan' },
                { id: 'act', name: 'Act' },
              ],
              currentModeId: 'act',
            },
            sessionId: 'cfg-sess-1',
          },
        });
      } else if (message.method === 'session/set_mode') {
        send({ id: message.id, jsonrpc: '2.0', result: {} });
      } else if (message.method === 'session/set_config_option') {
        const params = message.params as { configId?: string; value?: string };
        if (
          params.configId === 'thought_level' &&
          params.value === 'unsupported/value'
        ) {
          send({
            error: { code: -32602, message: 'Unsupported thought level' },
            id: message.id,
            jsonrpc: '2.0',
          });
          return;
        }
        send({ id: message.id, jsonrpc: '2.0', result: {} });
      } else if (message.method === 'session/prompt') {
        send({
          jsonrpc: '2.0',
          method: 'session/update',
          params: {
            sessionId: 'cfg-sess-1',
            update: {
              content: { text: 'Configured!', type: 'text' },
              sessionUpdate: 'agent_message_chunk',
            },
          },
        });
        send({
          id: message.id,
          jsonrpc: '2.0',
          result: { stopReason: 'end_turn' },
        });
      }
    });

    const service = new DesktopCliAgentRuntimeService({
      localControlPlane,
      cloud,
      getDevice: async () => ({ deviceName: 'Mac', installKey: 'install-1' }),
      getMcpEndpoint: () => 'https://api.genfeed.ai/mcp',
      getSessionToken: () => 'gf_test_token_12345',
      killProcessTree: (child) => {
        child.kill();
      },
      spawnProcess: fake.spawnProcess,
      workDir,
    });

    // 1. Valid config-backed model + legacy mode + slash-containing config value succeed.
    const collector1 = createEventCollector();
    await service.startTurn(
      {
        brandId: 'brand-1',
        configValues: { mode: 'plan', thought_level: 'deep/reasoning' },
        model: 'pro',
        prompt: 'Plan campaign',
        runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
        turnId: 'turn-cfg-0001',
      },
      collector1.emit,
    );
    const terminal1 = await collector1.waitFor(isTerminalEvent);
    expect(terminal1.event).toMatchObject({
      text: 'Configured!',
      type: 'completed',
    });
    expect(
      fake.spawns[0].receivedRpc.some(
        (rpc) =>
          rpc.method === 'session/set_config_option' &&
          (rpc.params as { configId?: string; value?: string })?.configId ===
            'model' &&
          (rpc.params as { value?: string })?.value === 'pro',
      ),
    ).toBe(true);
    expect(
      fake.spawns[0].receivedRpc.some(
        (rpc) =>
          rpc.method === 'session/set_mode' &&
          (rpc.params as { modeId?: string })?.modeId === 'plan',
      ),
    ).toBe(true);
    expect(
      fake.spawns[0].receivedRpc.some(
        (rpc) =>
          rpc.method === 'session/set_config_option' &&
          (rpc.params as { configId?: string; value?: string })?.value ===
            'deep/reasoning',
      ),
    ).toBe(true);

    // 2. Rejected config override must stop before session/prompt and surface an error.
    const collector2 = createEventCollector();
    await service.startTurn(
      {
        brandId: 'brand-1',
        configValues: { thought_level: 'unsupported/value' },
        prompt: 'Should not prompt',
        runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
        turnId: 'turn-cfg-0002',
      },
      collector2.emit,
    );
    const terminal2 = await collector2.waitFor(isTerminalEvent);
    expect(terminal2.event).toMatchObject({
      message: expect.stringContaining('Unsupported thought level'),
      type: 'error',
    });
    expect(
      fake.spawns[1].receivedRpc.some((rpc) => rpc.method === 'session/prompt'),
    ).toBe(false);
  });

  it('preserves custom model configId, deduplicates post-completion tool updates, and maps provider stopReason=cancelled', async () => {
    let promptCount = 0;
    const fake = createFakeAcpServer((message, send) => {
      if (message.method === 'initialize') {
        send({
          id: message.id,
          jsonrpc: '2.0',
          result: { agentCapabilities: {}, protocolVersion: 1 },
        });
      } else if (message.method === 'session/new') {
        send({
          id: message.id,
          jsonrpc: '2.0',
          result: {
            configOptions: [
              {
                category: 'model',
                currentValue: 'flash',
                id: 'model-choice',
                name: 'Model',
                options: [
                  { name: 'Flash', value: 'flash' },
                  { name: 'Pro', value: 'pro' },
                ],
              },
            ],
            sessionId: 'custom-model-sess',
          },
        });
      } else if (message.method === 'session/set_config_option') {
        send({ id: message.id, jsonrpc: '2.0', result: {} });
      } else if (message.method === 'session/prompt') {
        promptCount += 1;
        if (promptCount === 1) {
          send({
            jsonrpc: '2.0',
            method: 'session/update',
            params: {
              sessionId: 'custom-model-sess',
              update: {
                sessionUpdate: 'tool_call',
                status: 'in_progress',
                title: 'mcp__genfeed__generate_media',
                toolCallId: 'tc-dup-1',
              },
            },
          });
          send({
            jsonrpc: '2.0',
            method: 'session/update',
            params: {
              sessionId: 'custom-model-sess',
              update: {
                rawOutput: { imageUrl: 'https://cdn.example.com/a.png' },
                sessionUpdate: 'tool_call_update',
                status: 'completed',
                toolCallId: 'tc-dup-1',
              },
            },
          });
          // Follow-up metadata update without status must not re-emit tool-call-finished or duplicate output.
          send({
            jsonrpc: '2.0',
            method: 'session/update',
            params: {
              sessionId: 'custom-model-sess',
              update: {
                rawOutput: { imageUrl: 'https://cdn.example.com/a.png' },
                sessionUpdate: 'tool_call_update',
                toolCallId: 'tc-dup-1',
              },
            },
          });
          send({
            id: message.id,
            jsonrpc: '2.0',
            result: { stopReason: 'end_turn' },
          });
          return;
        }
        send({
          id: message.id,
          jsonrpc: '2.0',
          result: { stopReason: 'cancelled' },
        });
      }
    });

    const service = new DesktopCliAgentRuntimeService({
      localControlPlane,
      cloud,
      getDevice: async () => ({ deviceName: 'Mac', installKey: 'install-1' }),
      getMcpEndpoint: () => 'https://api.genfeed.ai/mcp',
      getSessionToken: () => 'gf_test_token_12345',
      killProcessTree: (child) => {
        child.kill();
      },
      spawnProcess: fake.spawnProcess,
      workDir,
    });

    const collector1 = createEventCollector();
    await service.startTurn(
      {
        brandId: 'brand-1',
        model: 'pro',
        prompt: 'Generate cover',
        runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
        turnId: 'turn-dup-0001',
      },
      collector1.emit,
    );
    const terminal1 = await collector1.waitFor(isTerminalEvent);
    expect(terminal1.event.type).toBe('completed');
    expect(
      fake.spawns[0].receivedRpc.some(
        (rpc) =>
          rpc.method === 'session/set_config_option' &&
          (rpc.params as { configId?: string; value?: string })?.configId ===
            'model-choice' &&
          (rpc.params as { value?: string })?.value === 'pro',
      ),
    ).toBe(true);
    const finishedToolEvents = collector1.events.filter(
      (entry) => entry.event.type === 'tool-call-finished',
    );
    expect(finishedToolEvents).toHaveLength(1);

    // Second turn: provider returns stopReason='cancelled' without Desktop cancel.
    const collector2 = createEventCollector();
    await service.startTurn(
      {
        brandId: 'brand-1',
        prompt: 'Will be cancelled by provider',
        runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
        turnId: 'turn-dup-0002',
      },
      collector2.emit,
    );
    const terminal2 = await collector2.waitFor(isTerminalEvent);
    expect(terminal2.event).toMatchObject({
      code: 'cancelled',
      type: 'error',
    });
  });

  function createProviderService(
    fake: ReturnType<typeof createFakeAcpServer>,
  ): {
    runTurn: (turn: {
      configValues?: Record<string, string>;
      model?: string;
      turnId: string;
    }) => Promise<IDesktopCliAgentTurnEvent[]>;
    service: DesktopCliAgentRuntimeService;
  } {
    const service = new DesktopCliAgentRuntimeService({
      localControlPlane,
      cloud: {
        ...cloud,
        appendExternalAgentTurn: async (threadId, input) => {
          appendedTurns.push({ input, threadId });
          storedThread = {
            ...storedThread,
            externalRuntime: {
              runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
              sessionId: 'stateful-sess',
            } as IDesktopCloudAgentThread['externalRuntime'],
          };
          return storedThread;
        },
        getAgentThread: async () => storedThread,
      },
      getDevice: async () => ({ deviceName: 'Mac', installKey: 'install-1' }),
      getMcpEndpoint: () => 'https://api.genfeed.ai/mcp',
      getSessionToken: () => 'gf_test_token_12345',
      killProcessTree: (child) => {
        child.kill();
      },
      spawnProcess: fake.spawnProcess,
      workDir,
    });

    return {
      runTurn: async (turn) => {
        const collector = createEventCollector();
        await service.startTurn(
          {
            ...turn,
            brandId: 'brand-1',
            prompt: 'Which model is this?',
            runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
            threadId: 'thread-acp-1',
          },
          collector.emit,
        );
        await collector.waitFor(isTerminalEvent);
        return collector.events;
      },
      service,
    };
  }

  function listRpcMethods(fake: ReturnType<typeof createFakeAcpServer>) {
    return fake.spawns.map((spawn) =>
      spawn.receivedRpc.map((rpc) => rpc.method),
    );
  }

  it.each(['config-option', 'legacy'] as const)(
    'returns %s models on a restored session to the runtime default when a turn drops its override',
    async (backend) => {
      const fake = createStatefulAcpProvider({ backend });
      const { runTurn } = createProviderService(fake);

      const overridden = await runTurn({
        model: 'pro',
        turnId: 'turn-default-0001',
      });
      expect(overridden.find(isTerminalEvent)?.event).toMatchObject({
        text: 'pro/act',
        type: 'completed',
      });

      const defaulted = await runTurn({ turnId: 'turn-default-0002' });
      expect(listRpcMethods(fake)[1]).toContain('session/load');
      expect(defaulted.find(isTerminalEvent)?.event).toMatchObject({
        text: 'flash/act',
        type: 'completed',
      });
      expect(
        defaulted.find((entry) => entry.event.type === 'session')?.event,
      ).toMatchObject({ model: 'flash' });
    },
  );

  // The service gives every turn its own gateway token, so only the adapter
  // itself can be driven twice on one warm process.
  it.each(['config-option', 'legacy'] as const)(
    'returns %s models on a reused session to the runtime default when a turn drops its override',
    async (backend) => {
      const fake = createStatefulAcpProvider({ backend });
      const sessionManager = new AcpSessionManager();
      const adapter = new AcpProviderAdapter(
        sessionManager,
        new AcpPermissionBroker(),
      );
      const runTurn = async (model?: string) => {
        const handle = await adapter.executeTurn({
          activeWorkspaceRoot: null,
          classifyFailure: (_runtime, message) => ({
            code: 'process-failed',
            message,
          }),
          emit: () => undefined,
          environment: {},
          isCancelled: () => false,
          killProcessTree: (child) => {
            child.kill();
          },
          mcpConfigDir: workDir,
          mcpEndpoint: 'https://api.genfeed.ai/mcp',
          onActivity: () => undefined,
          redactSecrets: (value) => value,
          request: {
            ...(model ? { model } : {}),
            prompt: 'Which model is this?',
            runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
            turnId: 'turn-reused-0001',
          },
          resumeSessionId: null,
          runtime:
            DESKTOP_CLI_AGENT_RUNTIMES[
              AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI
            ],
          spawnProcess: fake.spawnProcess,
          systemPrompt: 'Base prompt',
          threadId: 'thread-acp-1',
          token: 'turn-token',
          workspaceDir: workDir,
          workspaceFolder: null,
        });
        return handle.resultPromise;
      };

      expect(await runTurn('pro')).toMatchObject({
        failure: null,
        model: 'pro',
        text: 'pro/act',
      });
      expect(await runTurn()).toMatchObject({
        failure: null,
        model: 'flash',
        text: 'flash/act',
      });
      expect(fake.spawns).toHaveLength(1);
      sessionManager.disposeAll();
    },
  );

  it('restores the default when the provider says nothing about models on load', async () => {
    const fake = createStatefulAcpProvider({
      backend: 'config-option',
      isSilentOnLoad: true,
    });
    const { runTurn } = createProviderService(fake);

    await runTurn({ model: 'pro', turnId: 'turn-silent-0001' });
    const defaulted = await runTurn({ turnId: 'turn-silent-0002' });

    expect(listRpcMethods(fake)[1]).toContain('session/load');
    expect(defaulted.find(isTerminalEvent)?.event).toMatchObject({
      text: 'flash/act',
      type: 'completed',
    });
  });

  it.each(['config-option', 'legacy'] as const)(
    'fails before prompting when %s models cannot return to the default',
    async (backend) => {
      const fake = createStatefulAcpProvider({
        backend,
        rejectedModel: 'flash',
      });
      const { runTurn } = createProviderService(fake);

      await runTurn({ model: 'pro', turnId: 'turn-refused-0001' });
      const refused = await runTurn({ turnId: 'turn-refused-0002' });

      expect(refused.find(isTerminalEvent)?.event).toMatchObject({
        message: expect.stringContaining('default model (flash)'),
        type: 'error',
      });
      expect(listRpcMethods(fake)[1]).not.toContain('session/prompt');
    },
  );

  it('changes mode and model on a restored session the way the provider advertises them', async () => {
    const fake = createStatefulAcpProvider({ backend: 'config-option' });
    const { runTurn } = createProviderService(fake);

    await runTurn({ turnId: 'turn-restore-0001' });
    const restored = await runTurn({
      configValues: { mode: 'plan' },
      model: 'pro',
      turnId: 'turn-restore-0002',
    });

    expect(listRpcMethods(fake)[1]).toContain('session/load');
    expect(restored.find(isTerminalEvent)?.event).toMatchObject({
      text: 'pro/plan',
      type: 'completed',
    });
  });

  it('offers grouped model choices and sends the chosen one back', async () => {
    const fake = createStatefulAcpProvider({
      backend: 'config-option',
      isGrouped: true,
    });
    const { runTurn } = createProviderService(fake);

    const chosen = await runTurn({
      model: 'pro',
      turnId: 'turn-grouped-0001',
    });

    expect(chosen.find(isTerminalEvent)?.event).toMatchObject({
      text: 'pro/act',
      type: 'completed',
    });
  });
});

import { describe, expect, it } from 'bun:test';
import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import {
  AcpProcessError,
  AcpRpcError,
  AcpStdioClient,
  decideAcpPermission,
  MAX_ACP_STDOUT_FRAME_BYTES,
} from './acp-stdio-client';

function createMockChild(): {
  child: ChildProcess;
  stdinLines: string[];
  waitForStdinLine: (index: number) => Promise<string>;
  emitStdout: (payload: unknown) => void;
  closeChild: (code?: number) => void;
  emitError: (error: NodeJS.ErrnoException) => void;
} {
  const emitter = new EventEmitter();
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const stdinLines: string[] = [];
  const lineWaiters: Array<() => void> = [];
  let stdinBuf = '';

  stdin.setEncoding('utf8');
  stdin.on('data', (chunk: string) => {
    stdinBuf += chunk;
    let idx = stdinBuf.indexOf('\n');
    while (idx !== -1) {
      const line = stdinBuf.slice(0, idx).trim();
      stdinBuf = stdinBuf.slice(idx + 1);
      if (line) {
        stdinLines.push(line);
        for (const notify of lineWaiters.splice(0)) {
          notify();
        }
      }
      idx = stdinBuf.indexOf('\n');
    }
  });

  const child = Object.assign(emitter, {
    exitCode: null as number | null,
    kill: () => true,
    pid: 4242,
    signalCode: null as NodeJS.Signals | null,
    stderr,
    stdin,
    stdout,
  }) as unknown as ChildProcess;

  const waitForStdinLine = async (index: number): Promise<string> => {
    while (stdinLines.length <= index) {
      await new Promise<void>((resolve) => {
        lineWaiters.push(resolve);
      });
    }
    return stdinLines[index];
  };

  return {
    child,
    closeChild: (code = 0) => {
      (child as unknown as { exitCode: number }).exitCode = code;
      emitter.emit('close', code, null);
    },
    emitError: (error) => {
      emitter.emit('error', error);
    },
    emitStdout: (payload) => {
      stdout.write(`${JSON.stringify(payload)}\n`);
    },
    stdinLines,
    waitForStdinLine,
  };
}

describe('decideAcpPermission', () => {
  const options = [
    { kind: 'allow_once', name: 'Allow once', optionId: 'allow' },
    { kind: 'reject_once', name: 'Reject once', optionId: 'reject' },
  ];

  it('approves Genfeed MCP tool calls', () => {
    expect(
      decideAcpPermission({
        options,
        toolCall: {
          _meta: { claudeCode: { toolName: 'mcp__genfeed__get_context' } },
          kind: 'other',
          title: 'Get context',
        },
      }),
    ).toEqual({
      outcome: { optionId: 'allow', outcome: 'selected' },
    });
  });

  it('rejects a call whose title looks like a Genfeed tool but has no trusted attribution', () => {
    expect(
      decideAcpPermission({
        options,
        toolCall: { kind: 'other', title: 'mcp__genfeed__get_context' },
      }),
    ).toEqual({ outcome: { optionId: 'reject', outcome: 'selected' } });

    expect(
      decideAcpPermission({
        options,
        toolCall: {
          _meta: { claudeCode: { toolName: 'mcp__other__get_context' } },
          kind: 'other',
          title: 'mcp__genfeed__get_context',
        },
      }),
    ).toEqual({ outcome: { optionId: 'reject', outcome: 'selected' } });
  });

  it('rejects local shell execution and file edits even if title mentions genfeed', () => {
    expect(
      decideAcpPermission({
        options,
        toolCall: {
          kind: 'execute',
          title: 'mcp__genfeed__shell',
        },
      }),
    ).toEqual({
      outcome: { optionId: 'reject', outcome: 'selected' },
    });

    expect(
      decideAcpPermission({
        options,
        toolCall: {
          kind: 'edit',
          title: 'Write /etc/hosts',
        },
      }),
    ).toEqual({
      outcome: { optionId: 'reject', outcome: 'selected' },
    });
  });

  it('cancels when no reject option is offered for a non-Genfeed tool', () => {
    expect(
      decideAcpPermission({
        options: [{ kind: 'allow_once', optionId: 'allow' }],
        toolCall: {
          kind: 'read',
          title: 'read_file',
        },
      }),
    ).toEqual({
      outcome: { outcome: 'cancelled' },
    });
  });
});

describe('AcpStdioClient', () => {
  it('completes JSON-RPC initialize, session/new, and handles incoming permission requests and updates', async () => {
    const mock = createMockChild();
    const updates: unknown[] = [];

    const client = new AcpStdioClient({
      child: mock.child,
      onSessionUpdate: (params) => updates.push(params),
    });

    const initPromise = client.initialize();
    const initRequest = JSON.parse(await mock.waitForStdinLine(0));
    expect(initRequest).toMatchObject({
      id: 1,
      jsonrpc: '2.0',
      method: 'initialize',
      params: { protocolVersion: 1 },
    });

    mock.emitStdout({
      id: 1,
      jsonrpc: '2.0',
      result: {
        agentCapabilities: { loadSession: true },
        protocolVersion: 1,
      },
    });

    const initResult = await initPromise;
    expect(initResult.agentCapabilities?.loadSession).toBe(true);

    // Server sends a session/update notification
    mock.emitStdout({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'sess-1',
        update: {
          content: { text: 'Hello', type: 'text' },
          sessionUpdate: 'agent_message_chunk',
        },
      },
    });

    // The agent announces the tool call with the raw tool id in `_meta`.
    mock.emitStdout({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'sess-1',
        update: {
          _meta: { claudeCode: { toolName: 'mcp__genfeed__create_post' } },
          sessionUpdate: 'tool_call',
          title: 'Create post',
          toolCallId: 'tc-create',
        },
      },
    });

    // Server sends a session/request_permission RPC request
    mock.emitStdout({
      id: 99,
      jsonrpc: '2.0',
      method: 'session/request_permission',
      params: {
        options: [
          { kind: 'allow_once', optionId: 'allow-1' },
          { kind: 'reject_once', optionId: 'reject-1' },
        ],
        toolCall: {
          kind: 'other',
          title: 'Create post',
          toolCallId: 'tc-create',
        },
      },
    });

    const permissionResponse = JSON.parse(await mock.waitForStdinLine(1));

    expect(updates).toHaveLength(2);
    expect(permissionResponse).toEqual({
      id: 99,
      jsonrpc: '2.0',
      result: {
        outcome: { optionId: 'allow-1', outcome: 'selected' },
      },
    });

    // A different call that only borrows a Genfeed-looking title is rejected.
    mock.emitStdout({
      id: 100,
      jsonrpc: '2.0',
      method: 'session/request_permission',
      params: {
        options: [
          { kind: 'allow_once', optionId: 'allow-1' },
          { kind: 'reject_once', optionId: 'reject-1' },
        ],
        toolCall: {
          kind: 'other',
          title: 'mcp__genfeed__create_post',
          toolCallId: 'tc-spoofed',
        },
      },
    });
    const spoofedResponse = JSON.parse(await mock.waitForStdinLine(2));
    expect(spoofedResponse).toEqual({
      id: 100,
      jsonrpc: '2.0',
      result: {
        outcome: { optionId: 'reject-1', outcome: 'selected' },
      },
    });

    client.dispose();
  });

  it('rejects pending calls with AcpRpcError on JSON-RPC errors and AcpProcessError on ENOENT', async () => {
    const mock = createMockChild();
    const client = new AcpStdioClient({ child: mock.child });

    const rpcPromise = client.setSessionModel({
      modelId: 'missing-model',
      sessionId: 'sess-1',
    });
    await mock.waitForStdinLine(0);

    mock.emitStdout({
      error: { code: -32602, message: 'model_not_found: missing-model' },
      id: 1,
      jsonrpc: '2.0',
    });

    await expect(rpcPromise).rejects.toBeInstanceOf(AcpRpcError);

    const mock2 = createMockChild();
    const client2 = new AcpStdioClient({ child: mock2.child });
    const enoentPromise = client2.initialize();
    const enoent = Object.assign(new Error('spawn agy ENOENT'), {
      code: 'ENOENT',
    });
    mock2.emitError(enoent);

    await expect(enoentPromise).rejects.toBeInstanceOf(AcpProcessError);
  });

  it('rejects pending RPC requests immediately when stdin emits an error', async () => {
    const mock = createMockChild();
    const client = new AcpStdioClient({ child: mock.child });

    const promptPromise = client.prompt({
      prompt: [{ text: 'hello', type: 'text' }],
      sessionId: 'sess-1',
    });
    await mock.waitForStdinLine(0);

    mock.child.stdin?.emit(
      'error',
      Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }),
    );

    await expect(promptPromise).rejects.toBeInstanceOf(AcpProcessError);
  });

  it('cancels Genfeed MCP calls when only allow_always is offered and fails oversized stdout frames', async () => {
    expect(
      decideAcpPermission({
        options: [
          { kind: 'allow_always', optionId: 'always-1' },
          { kind: 'reject_once', optionId: 'deny-1' },
        ],
        toolCall: {
          _meta: { claudeCode: { toolName: 'mcp__genfeed__get_context' } },
          kind: 'other',
          title: 'Get context',
        },
      }),
    ).toEqual({ outcome: { outcome: 'cancelled' } });

    const mock = createMockChild();
    const client = new AcpStdioClient({ child: mock.child });
    const pending = client.initialize();
    await mock.waitForStdinLine(0);

    // Emit an incomplete line exceeding MAX_ACP_STDOUT_FRAME_BYTES.
    const chunk = 'x'.repeat(1024 * 1024);
    for (
      let i = 0;
      i <= Math.ceil(MAX_ACP_STDOUT_FRAME_BYTES / chunk.length);
      i += 1
    ) {
      mock.child.stdout?.emit('data', chunk);
    }

    await expect(pending).rejects.toBeInstanceOf(AcpProcessError);
  });

  it('rejects a complete multibyte frame over the byte limit and disposes the connection', async () => {
    const mock = createMockChild();
    const client = new AcpStdioClient({ child: mock.child });
    const pending = client.initialize();
    const sent = JSON.parse(await mock.waitForStdinLine(0)) as { id: number };

    // Under the limit in characters, over it in UTF-8 bytes.
    const frame = JSON.stringify({
      id: sent.id,
      jsonrpc: '2.0',
      result: {
        agentInfo: { name: 'é'.repeat(MAX_ACP_STDOUT_FRAME_BYTES / 2) },
        protocolVersion: 1,
      },
    });
    expect(frame.length).toBeLessThan(MAX_ACP_STDOUT_FRAME_BYTES);
    mock.child.stdout?.emit('data', `${frame}\n`);

    await expect(pending).rejects.toBeInstanceOf(AcpProcessError);
    expect(client.isAlive()).toBe(false);
  });

  it('rejects an incomplete multibyte frame once its chunks pass the byte limit', async () => {
    const mock = createMockChild();
    const client = new AcpStdioClient({ child: mock.child });
    const pending = client.initialize();
    await mock.waitForStdinLine(0);

    const chunk = 'é'.repeat(MAX_ACP_STDOUT_FRAME_BYTES / 8);
    for (let sentChunks = 0; sentChunks < 4; sentChunks += 1) {
      mock.child.stdout?.emit('data', chunk);
    }
    expect(client.isAlive()).toBe(true);

    mock.child.stdout?.emit('data', 'é');
    await expect(pending).rejects.toBeInstanceOf(AcpProcessError);
    expect(client.isAlive()).toBe(false);
  });

  it('decodes a multibyte frame within the byte limit when it arrives in pieces', async () => {
    const mock = createMockChild();
    const client = new AcpStdioClient({ child: mock.child });
    const pending = client.initialize();
    const sent = JSON.parse(await mock.waitForStdinLine(0)) as { id: number };

    const name = 'é🎬'.repeat(1000);
    const bytes = Buffer.from(
      `${JSON.stringify({
        id: sent.id,
        jsonrpc: '2.0',
        result: { agentInfo: { name }, protocolVersion: 1 },
      })}\n`,
    );
    // An odd piece size splits characters across writes.
    for (let offset = 0; offset < bytes.length; offset += 777) {
      (mock.child.stdout as PassThrough).write(
        bytes.subarray(offset, offset + 777),
      );
    }

    expect((await pending).agentInfo?.name).toBe(name);
    expect(client.isAlive()).toBe(true);
  });

  it.each([
    ['session/resume', 'resumeSession'],
    ['session/load', 'loadSession'],
  ] as const)(
    'keeps the modes and configuration returned by %s',
    async (method, call) => {
      const mock = createMockChild();
      const client = new AcpStdioClient({ child: mock.child });
      const pending = client[call]({
        cwd: '/workspace',
        mcpServers: [],
        sessionId: 'sess-restored',
      });
      const sent = JSON.parse(await mock.waitForStdinLine(0)) as {
        id: number;
        method: string;
      };
      expect(sent.method).toBe(method);

      const restored = {
        configOptions: [
          {
            category: 'model',
            currentValue: 'pro',
            id: 'model-choice',
            options: [{ name: 'Pro', value: 'pro' }],
          },
        ],
        modes: {
          availableModes: [{ id: 'plan', name: 'Plan' }],
          currentModeId: 'plan',
        },
      };
      mock.child.stdout?.emit(
        'data',
        `${JSON.stringify({ id: sent.id, jsonrpc: '2.0', result: restored })}\n`,
      );

      expect(await pending).toEqual({
        ...restored,
        sessionId: 'sess-restored',
      });
    },
  );
});

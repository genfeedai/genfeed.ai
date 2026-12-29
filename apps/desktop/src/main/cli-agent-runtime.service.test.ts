import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import type {
  IDesktopCliAgentTurnEvent,
  IDesktopCloudAgentThread,
} from '@genfeedai/contracts/desktop';
import type { IAgentExternalTurnInput } from '@genfeedai/contracts/interfaces/ai/agent-external-turn.interface';
import { LocalControlPlaneServer } from '@genfeedai/local-server';
import type { AcpPermissionBroker } from './acp/acp-permission-broker';
import type { LocalAgentProviderAdapter } from './acp/local-agent-provider.adapter';
import { DESKTOP_CLI_AGENT_RUNTIMES } from './cli-agent-runtime.constants';
import {
  classifyDesktopCliAgentFailure,
  type DesktopCliAgentCloudClient,
  DesktopCliAgentRuntimeService,
  parseDesktopCliAgentTurnRequest,
} from './cli-agent-runtime.service';
import { DesktopCloudResponseError } from './cloud.service';

const HELD = { isHeld: true, isStopRequested: false };

const TOKEN = 'gf_live_desktop_secret_key';

class FakeChild extends EventEmitter {
  exitCode: number | null = null;
  killedWith: string[] = [];
  pid = 4242;
  signalCode: NodeJS.Signals | null = null;
  stderr = new PassThrough();
  stdinText = '';
  stdout = new PassThrough();
  stdin = new Writable({
    write: (chunk: Buffer, _encoding, callback) => {
      this.stdinText += chunk.toString();
      callback();
    },
  });

  emitLines(lines: object[]): void {
    for (const line of lines) {
      this.stdout.write(`${JSON.stringify(line)}\n`);
    }
  }

  close(code: number): void {
    this.exitCode = code;
    this.stdout.end();
    this.stderr.end();
    setImmediate(() => this.emit('close', code, null));
  }
}

interface SpawnCall {
  args: string[];
  command: string;
  options: SpawnOptions;
}

const thread = (
  overrides: Partial<IDesktopCloudAgentThread> = {},
): IDesktopCloudAgentThread => ({
  brandId: 'brand-1',
  externalRuntime: null,
  id: 'thread-1',
  organizationId: 'org-1',
  runtimeKey: 'local/claude-cli',
  ...overrides,
});

async function waitFor(predicate: () => boolean): Promise<void> {
  const startedAt = Date.now();
  while (!predicate()) {
    if (Date.now() - startedAt > 2_000) {
      throw new Error('Timed out waiting for condition');
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
}

describe('DesktopCliAgentRuntimeService', () => {
  let appended: Array<{ input: IAgentExternalTurnInput; threadId: string }>;
  let child: FakeChild;
  let cloud: DesktopCliAgentCloudClient & { created: object[] };
  let events: IDesktopCliAgentTurnEvent[];
  let logs: string[];
  let spawnCalls: SpawnCall[];
  let mcpFileDuringRun: string | null;
  let workDir: string;
  let session: string | null;

  const turnError = () => {
    const event = events.find((item) => item.event.type === 'error')?.event;
    return event?.type === 'error' ? event : undefined;
  };
  const waitForTerminalEvent = () =>
    waitFor(() =>
      events.some(
        ({ event }) => event.type === 'error' || event.type === 'completed',
      ),
    );

  const createService = (
    overrides: Partial<
      ConstructorParameters<typeof DesktopCliAgentRuntimeService>[0]
    > = {},
  ) =>
    new DesktopCliAgentRuntimeService({
      localControlPlane,
      cloud,
      getDevice: async () => ({ deviceName: 'Mac', installKey: 'install-1' }),
      getMcpEndpoint: () => 'https://mcp.genfeed.ai/mcp',
      getSessionToken: () => session,
      killProcessTree: (target) => {
        (target as unknown as FakeChild).killedWith.push('tree');
        (target as unknown as FakeChild).close(143);
      },
      log: (_level, message) => logs.push(message),
      spawnProcess: (command, args, options) => {
        spawnCalls.push({ args, command, options });
        const configIndex = args.indexOf('--mcp-config');
        mcpFileDuringRun =
          configIndex === -1
            ? null
            : fs.readFileSync(args[configIndex + 1] as string, 'utf8');
        return child as unknown as ChildProcess;
      },
      workDir,
      ...overrides,
    });

  let localControlPlane: LocalControlPlaneServer;
  beforeEach(async () => {
    localControlPlane = new LocalControlPlaneServer({
      databasePath: ':memory:',
    });
    await localControlPlane.start();
    appended = [];
    child = new FakeChild();
    events = [];
    logs = [];
    spawnCalls = [];
    mcpFileDuringRun = null;
    session = TOKEN;
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'genfeed-cli-agent-'));
    cloud = {
      appendExternalAgentTurn: async (threadId, input) => {
        appended.push({ input, threadId });
        return thread();
      },
      createAgentThread: async (input) => {
        cloud.created.push(input);
        return thread({ id: 'thread-new' });
      },
      created: [],
      getAgentThread: async (threadId) => thread({ id: threadId }),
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

  it('drops a reply when the account changes during the final card read', async () => {
    const service = createService();
    const read = Promise.withResolvers<never[]>();
    const started = Promise.withResolvers<void>();
    cloud.getLocalTurnCards = () => {
      started.resolve();
      return read.promise;
    };
    await service.startTurn(
      {
        prompt: 'Draft',
        threadId: 'thread-a',
        turnId: 'turn-account',
        runtimeKey: 'local/claude-cli',
      },
      (event) => events.push(event),
    );
    child.emitLines([
      { type: 'result', result: 'Private reply', session_id: 'sess-a' },
    ]);
    child.close(0);
    await started.promise;
    session = 'gf_other';
    service.dispose();
    read.resolve([]);
    await new Promise((resolve) => setImmediate(resolve));
    expect(appended).toEqual([]);
    expect(events.some((item) => item.event.type === 'completed')).toBe(false);
  });

  it('never starts a capability probe when disposed during adapter detection', async () => {
    const adapter = Promise.withResolvers<LocalAgentProviderAdapter>();
    const detecting = Promise.withResolvers<void>();
    const service = createService({
      resolveAdapter: () => {
        detecting.resolve();
        return adapter.promise;
      },
    });
    const discovery = service.listCapabilities('local/opencode-cli');
    const outcome = discovery.then(
      () => 'listed',
      (error: Error) => error.message,
    );
    await detecting.promise;

    service.dispose();
    adapter.resolve({ transport: 'acp' } as LocalAgentProviderAdapter);

    expect(await outcome).toBe('Session changed.');
    expect(spawnCalls).toEqual([]);
  });

  it('stops the running probe and starts no further one when disposed', async () => {
    for (const command of ['opencode', 'claude', 'codex'] as const) {
      const probes: Array<{ child: FakeChild; command: string }> = [];
      const service = createService({
        spawnProcess: (spawnedCommand) => {
          const probe = new FakeChild();
          probes.push({ child: probe, command: spawnedCommand });
          if (spawnedCommand !== command) {
            probe.close(1);
          }
          return probe as unknown as ChildProcess;
        },
      });
      const outcome = service.listCapabilities().then(
        () => 'listed',
        (error: Error) => error.message,
      );
      await waitFor(() => probes.at(-1)?.command === command);
      const startedBeforeDispose = probes.length;

      service.dispose();

      expect(await outcome).toBe('Session changed.');
      expect(probes.at(-1)?.child.killedWith).toEqual(['tree']);
      expect(probes).toHaveLength(startedBeforeDispose);
    }
  });

  it('discovers capabilities again after a dispose', async () => {
    const probes: FakeChild[] = [];
    const service = createService({
      spawnProcess: () => {
        const probe = new FakeChild();
        probes.push(probe);
        return probe as unknown as ChildProcess;
      },
    });
    const stopped = service
      .listCapabilities('local/codex-cli')
      .catch(() => null);
    await waitFor(() => probes.length === 1);
    service.dispose();

    const listed = service.listCapabilities('local/codex-cli');
    await waitFor(() => probes.length === 2);
    probes[1]?.emitLines([
      {
        models: [
          { display_name: 'Astra', slug: 'gpt-6.3-astra', visibility: 'list' },
        ],
      },
    ]);
    probes[1]?.close(0);

    expect((await listed)[0]?.models).toEqual([
      { id: 'gpt-6.3-astra', label: 'Astra' },
    ]);
    expect(await stopped).toBeNull();
  });

  it('runs a Claude turn, streams events, and saves it to the Genfeed thread', async () => {
    const service = createService();

    const handle = await service.startTurn(
      {
        prompt: 'Write a launch post',
        runtimeKey: 'local/claude-cli',
        threadId: 'thread-1',
        turnId: 'turn-12345678',
      },
      (event) => events.push(event),
    );

    expect(handle).toEqual({ threadId: 'thread-1', turnId: 'turn-12345678' });
    expect(spawnCalls[0]?.command).toBe('claude');
    expect(spawnCalls[0]?.options.cwd).toBe(path.join(workDir, 'workspace'));
    expect(spawnCalls[0]?.args.join(' ')).not.toContain(TOKEN);
    expect(spawnCalls[0]?.options.env?.GENFEED_API_KEY).toBeUndefined();
    expect(mcpFileDuringRun).not.toContain(TOKEN);
    expect(mcpFileDuringRun).toContain('/mcp/up/genfeed');
    expect(mcpFileDuringRun).toContain('Bearer gfl_');
    expect(mcpFileDuringRun).toContain('"X-Genfeed-Thread-Id":"thread-1"');
    expect(mcpFileDuringRun).toContain('"X-Genfeed-Turn-Id":"turn-12345678"');
    const systemPrompt =
      spawnCalls[0]?.args[
        (spawnCalls[0]?.args.indexOf('--append-system-prompt') ?? 0) + 1
      ];
    expect(systemPrompt).toContain('get_context');
    expect(systemPrompt).toContain('brand-1');

    child.emitLines([
      {
        type: 'system',
        subtype: 'init',
        session_id: 'sess-1',
        model: 'sonnet',
      },
      {
        type: 'assistant',
        message: {
          id: 'm1',
          content: [
            {
              type: 'tool_use',
              id: 't1',
              name: 'mcp__genfeed__get_brand_context',
              input: { brandId: 'brand-1' },
            },
          ],
        },
      },
      {
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 't1',
              content: `read /Users/ada/notes.md with ${TOKEN}`,
            },
          ],
        },
      },
      {
        type: 'assistant',
        message: { id: 'm2', content: [{ type: 'text', text: 'Done.' }] },
      },
      {
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'Done.',
        session_id: 'sess-1',
        usage: { input_tokens: 10, output_tokens: 2 },
      },
    ]);
    child.close(0);

    await waitFor(() => events.some((item) => item.event.type === 'completed'));

    expect(
      localControlPlane
        .getEphemeralOutput('turn-12345678')
        .map((chunk) => chunk.text),
    ).toContain('read /Users/ada/notes.md with [redacted]');
    expect(child.stdinText).toBe('Write a launch post');
    expect(events.every((item) => item.turnId === 'turn-12345678')).toBe(true);
    expect(events.map((item) => item.event.type)).toEqual([
      'startup-phase',
      'startup-phase',
      'session',
      'tool-call-started',
      'tool-call-finished',
      'text-delta',
      'message',
      'usage',
      'completed',
    ]);
    expect(appended).toEqual([
      {
        input: expect.objectContaining({
          assistantMessage: 'Done.',
          turnId: 'turn-12345678',
          model: 'sonnet',
          runtimeKey: 'local/claude-cli',
          sessionId: 'sess-1',
          toolCalls: [
            {
              argsSummary: '{"brandId":"brand-1"}',
              name: 'get_brand_context',
              resultSummary: 'read ~/notes.md with [redacted]',
              status: 'completed',
            },
          ],
          usage: { inputTokens: 10, outputTokens: 2 },
          userMessage: 'Write a launch post',
        }),
        threadId: 'thread-1',
      },
    ]);
    expect(events.at(-1)?.event).toMatchObject({
      isPersisted: true,
      sessionId: 'sess-1',
      text: 'Done.',
      type: 'completed',
    });
    expect(fs.readdirSync(path.join(workDir, 'mcp'))).toEqual([]);
    expect(logs.join('\n')).not.toContain(TOKEN);
    expect(service.hasActiveTurns()).toBe(false);
  });

  it('shows the cards the server kept as the tools finish and reads them once more before saving', async () => {
    const card = { id: 'card-1', title: 'Image', type: 'ingredient_card' };
    const secondCard = { id: 'card-2', title: 'Post', type: 'post_card' };
    const reads: Array<[string, string]> = [];
    const kept = [[card], [card, secondCard]];
    let read = 0;
    cloud.getLocalTurnCards = async (threadId, turnId) => {
      reads.push([threadId, turnId]);
      return (kept[Math.min(read++, kept.length - 1)] ?? []) as never;
    };
    const service = createService();

    await service.startTurn(
      {
        prompt: 'Make an image',
        runtimeKey: 'local/claude-cli',
        threadId: 'thread-1',
        turnId: 'turn-cards-0001',
      },
      (event) => events.push(event),
    );
    child.emitLines([
      {
        type: 'assistant',
        message: {
          id: 'm1',
          content: [
            {
              type: 'tool_use',
              id: 't1',
              name: 'mcp__genfeed__generate_media',
              input: {},
            },
          ],
        },
      },
      {
        type: 'user',
        message: {
          content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }],
        },
      },
    ]);
    await waitFor(() => events.some((item) => item.event.type === 'cards'));
    child.emitLines([
      {
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'Done.',
        session_id: 'sess-1',
      },
    ]);
    child.close(0);
    await waitFor(() => events.some((item) => item.event.type === 'completed'));

    const cardEvents = events.flatMap((item) =>
      item.event.type === 'cards' ? [item.event.uiActions] : [],
    );
    expect(cardEvents).toEqual([[card], [card, secondCard]]);
    expect(reads).toEqual([
      ['thread-1', 'turn-cards-0001'],
      ['thread-1', 'turn-cards-0001'],
    ]);
    const types = events.map((item) => item.event.type);
    expect(types.lastIndexOf('cards')).toBeLessThan(types.indexOf('completed'));
  });

  it('still saves the reply when the cards cannot be read', async () => {
    cloud.getLocalTurnCards = async () => {
      throw new Error('Desktop cloud request failed: 503');
    };
    const service = createService();

    await service.startTurn(
      {
        prompt: 'Make an image',
        runtimeKey: 'local/claude-cli',
        threadId: 'thread-1',
        turnId: 'turn-cards-0002',
      },
      (event) => events.push(event),
    );
    child.emitLines([
      {
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'Done.',
        session_id: 'sess-1',
      },
    ]);
    child.close(0);
    await waitFor(() => events.some((item) => item.event.type === 'completed'));

    expect(events.some((item) => item.event.type === 'cards')).toBe(false);
    expect(appended).toHaveLength(1);
    expect(logs.join('\n')).toContain('cards could not be read');
  });

  const finishedTool = (id: string) => [
    {
      type: 'assistant',
      message: {
        id: `m-${id}`,
        content: [
          {
            type: 'tool_use',
            id,
            name: 'mcp__genfeed__get_posts',
            input: {},
          },
        ],
      },
    },
    {
      type: 'user',
      message: {
        content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }],
      },
    },
  ];

  const success = {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'Done.',
    session_id: 'sess-1',
  };

  it('reads the cards once for a burst of finished tools, not once for each', async () => {
    let reads = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    cloud.getLocalTurnCards = async () => {
      reads += 1;
      await gate;
      return [];
    };
    const service = createService();

    await service.startTurn(
      {
        prompt: 'Many tools',
        runtimeKey: 'local/claude-cli',
        threadId: 'thread-1',
        turnId: 'turn-cards-0003',
      },
      (event) => events.push(event),
    );
    for (let index = 0; index < 10; index += 1) {
      child.emitLines(finishedTool(`t${index}`));
    }
    await waitFor(() => reads === 1);
    release();
    child.emitLines([success]);
    child.close(0);
    await waitFor(() => events.some((item) => item.event.type === 'completed'));

    // One read running, one waiting behind it that saw all ten, and the last one.
    expect(reads).toBeLessThanOrEqual(3);
    expect(appended).toHaveLength(1);
  });

  it('does not hold the reply back when the cards endpoint stalls', async () => {
    cloud.getLocalTurnCards = () => new Promise(() => undefined);
    const service = createService({ cardsFinalReadBudgetMs: 30 });

    await service.startTurn(
      {
        prompt: 'Stalled cards',
        runtimeKey: 'local/claude-cli',
        threadId: 'thread-1',
        turnId: 'turn-cards-0004',
      },
      (event) => events.push(event),
    );
    child.emitLines(finishedTool('t1'));
    child.emitLines([success]);
    child.close(0);
    await waitFor(() => events.some((item) => item.event.type === 'completed'));

    expect(appended).toHaveLength(1);
    expect(logs.join('\n')).toContain('may be missing from the live view');
  });

  it('tries the last read of the cards once more when it fails', async () => {
    const card = { id: 'card-1', title: 'Image', type: 'ingredient_card' };
    let reads = 0;
    cloud.getLocalTurnCards = async () => {
      reads += 1;
      if (reads === 1) {
        throw new Error('Desktop cloud request failed: 503');
      }
      return [card] as never;
    };
    const service = createService();

    await service.startTurn(
      {
        prompt: 'Retry cards',
        runtimeKey: 'local/claude-cli',
        threadId: 'thread-1',
        turnId: 'turn-cards-0005',
      },
      (event) => events.push(event),
    );
    child.emitLines([success]);
    child.close(0);
    await waitFor(() => events.some((item) => item.event.type === 'completed'));

    expect(reads).toBe(2);
    expect(
      events.flatMap((item) =>
        item.event.type === 'cards' ? [item.event.uiActions] : [],
      ),
    ).toEqual([[card]]);
  });

  it('tells Claude which creative app and project is open, without saving it as the message', async () => {
    const service = createService();

    await service.startTurn(
      {
        pageContext: {
          creativeApp: {
            app: 'turbo',
            openProjectId: 'proj-1',
            projects: [{ id: 'proj-1', title: 'Launch teaser' }],
          },
          route: '/turbo/proj-1',
        },
        prompt: 'Make it 9:16',
        runtimeKey: 'local/claude-cli',
        threadId: 'thread-1',
        turnId: 'turn-page-0001',
      },
      (event) => events.push(event),
    );

    const systemPrompt =
      spawnCalls[0]?.args[
        (spawnCalls[0]?.args.indexOf('--append-system-prompt') ?? 0) + 1
      ];
    expect(systemPrompt).toContain('project proj-1 open');
    expect(systemPrompt).toContain('"Launch teaser"');
    expect(systemPrompt).toContain('- Route: /turbo/proj-1');
    expect(child.stdinText).toBe('Make it 9:16');
    child.emitLines([
      {
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'Done.',
        session_id: 'sess-1',
      },
    ]);
    child.close(0);
    await waitFor(() => events.some((item) => item.event.type === 'completed'));
    expect(appended[0]?.input.userMessage).toBe('Make it 9:16');
  });

  it('puts the page ahead of every Codex message, including a resumed one', async () => {
    cloud.getAgentThread = async () =>
      thread({
        externalRuntime: {
          runtimeKey: 'local/codex-cli',
          sessionId: 'codex-thread-1',
          updatedAt: '2026-09-25T00:00:00.000Z',
        },
      });
    const service = createService();

    await service.startTurn(
      {
        pageContext: { route: '/library', selectedText: 'Spring sale' },
        prompt: 'Shorten this',
        runtimeKey: 'local/codex-cli',
        threadId: 'thread-1',
        turnId: 'turn-page-0002',
      },
      () => {},
    );

    expect(child.stdinText).toContain('- Selected text: Spring sale');
    expect(child.stdinText).not.toContain('You are the Genfeed agent');
    expect(child.stdinText.endsWith('---\n\nShorten this')).toBe(true);
    child.close(0);
  });

  it('creates a thread for the runtime and resumes only matching sessions', async () => {
    const service = createService();

    const handle = await service.startTurn(
      {
        brandId: 'brand-7',
        prompt: 'Plan my week',
        runtimeKey: 'local/codex-cli',
        turnId: 'turn-abcdefgh',
      },
      (event) => events.push(event),
    );

    expect(handle.threadId).toBe('thread-new');
    expect(cloud.created).toEqual([
      {
        brandId: 'brand-7',
        runtimeKey: 'local/codex-cli',
        source: 'desktop-cli',
        title: 'Plan my week',
      },
    ]);
    expect(spawnCalls[0]?.command).toBe('codex');
    expect(spawnCalls[0]?.args).not.toContain('resume');
    expect(spawnCalls[0]?.options.env?.GENFEED_API_KEY).toMatch(/^gfl_/);
    expect(spawnCalls[0]?.args.join(' ')).toContain('/mcp/up/genfeed');
    expect(spawnCalls[0]?.args.join(' ')).toContain('/mcp/studio');
    expect(spawnCalls[0]?.args.join(' ')).not.toContain(TOKEN);
    expect(child.stdinText).toContain('You are the Genfeed agent');
    expect(child.stdinText.endsWith('Plan my week')).toBe(true);
    child.close(0);
    await waitForTerminalEvent();

    cloud.getAgentThread = async () =>
      thread({
        externalRuntime: {
          runtimeKey: 'local/codex-cli',
          sessionId: 'codex-thread-1',
          updatedAt: '2026-09-25T00:00:00.000Z',
        },
      });
    child = new FakeChild();
    await service.startTurn(
      {
        prompt: 'Continue',
        runtimeKey: 'local/codex-cli',
        threadId: 'thread-1',
        turnId: 'turn-second1',
      },
      () => {},
    );
    expect(spawnCalls[1]?.args.slice(-3)).toEqual([
      'resume',
      'codex-thread-1',
      '-',
    ]);
    expect(child.stdinText).toBe('Continue');
    child.close(0);

    child = new FakeChild();
    await service.startTurn(
      {
        prompt: 'Switch CLIs',
        runtimeKey: 'local/claude-cli',
        threadId: 'thread-1',
        turnId: 'turn-third12',
      },
      () => {},
    );
    expect(spawnCalls[2]?.args).not.toContain('--resume');
    child.close(0);
  });

  it('runs a turn on the requested model', async () => {
    const service = createService();

    await service.startTurn(
      {
        model: 'sonnet',
        prompt: 'Hi',
        runtimeKey: 'local/claude-cli',
        threadId: 'thread-1',
        turnId: 'turn-model123',
      },
      (event) => events.push(event),
    );

    const args = spawnCalls[0]?.args ?? [];
    expect(args[args.indexOf('--model') + 1]).toBe('sonnet');
    child.close(0);
    await waitForTerminalEvent();
  });

  it('persists the requested model when Codex does not emit one on the stream', async () => {
    const service = createService();

    await service.startTurn(
      {
        model: 'gpt-5.4',
        prompt: 'Summarize recent campaign performance',
        runtimeKey: 'local/codex-cli',
        threadId: 'thread-1',
        turnId: 'turn-codexmodel1',
      },
      (event) => events.push(event),
    );
    child.emitLines([
      { thread_id: 'codex-thread-9', type: 'thread.started' },
      {
        item: { id: 'msg-1', text: 'Summary ready.', type: 'agent_message' },
        type: 'item.completed',
      },
      {
        type: 'turn.completed',
        usage: { input_tokens: 12, output_tokens: 4 },
      },
    ]);
    child.close(0);

    await waitFor(() => events.some((item) => item.event.type === 'completed'));
    expect(appended[0]?.input).toMatchObject({
      model: 'gpt-5.4',
      runtimeKey: 'local/codex-cli',
      sessionId: 'codex-thread-9',
    });
  });

  it('fails a turn on a model the CLI does not have, without falling back', async () => {
    const service = createService();

    await service.startTurn(
      {
        model: 'opus-9',
        prompt: 'Hi',
        runtimeKey: 'local/claude-cli',
        threadId: 'thread-1',
        turnId: 'turn-badmodel',
      },
      (event) => events.push(event),
    );
    child.emitLines([
      {
        is_error: true,
        result:
          "There's an issue with the selected model (opus-9). It may not exist or you may not have access to it.",
        session_id: 'sess-1',
        type: 'result',
      },
    ]);
    child.close(1);

    await waitForTerminalEvent();
    expect(turnError()).toMatchObject({
      code: 'model-unavailable',
      type: 'error',
    });
    expect(turnError().message).toContain('opus-9');
    expect(appended).toEqual([]);
  });

  it('reports a missing CLI with install and login instructions', async () => {
    const service = createService();
    await service.startTurn(
      {
        prompt: 'Hi',
        runtimeKey: 'local/claude-cli',
        threadId: 'thread-1',
        turnId: 'turn-missing1',
      },
      (event) => events.push(event),
    );

    child.emit(
      'error',
      Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' }),
    );

    await waitForTerminalEvent();
    expect(turnError()).toMatchObject({
      code: 'binary-not-found',
      type: 'error',
    });
    expect(turnError().message).toContain('claude auth login');
    expect(appended).toEqual([]);
    expect(fs.readdirSync(path.join(workDir, 'mcp'))).toEqual([]);
  });

  it('turns an unauthenticated CLI into an actionable login message', async () => {
    const service = createService();
    await service.startTurn(
      {
        prompt: 'Hi',
        runtimeKey: 'local/codex-cli',
        threadId: 'thread-1',
        turnId: 'turn-noauth12',
      },
      (event) => events.push(event),
    );

    child.stderr.write('Error: Not logged in. Please run codex login\n');
    child.close(1);

    await waitForTerminalEvent();
    expect(turnError()).toMatchObject({
      code: 'not-authenticated',
      type: 'error',
    });
    expect(turnError().message).toContain('`codex login`');
  });

  it('cancels a running turn by killing the process tree', async () => {
    const service = createService();
    await service.startTurn(
      {
        prompt: 'Long task',
        runtimeKey: 'local/claude-cli',
        threadId: 'thread-1',
        turnId: 'turn-cancel12',
      },
      (event) => events.push(event),
    );
    child.emitLines([
      {
        message: { content: [{ text: 'First half', type: 'text' }] },
        session_id: 'sess-1',
        type: 'assistant',
      },
    ]);
    await waitFor(() =>
      events.some(({ event }) => event.type === 'text-delta'),
    );

    service.cancelTurn('turn-cancel12');

    await waitForTerminalEvent();
    expect(child.killedWith).toEqual(['tree']);
    expect(turnError()).toEqual({
      code: 'cancelled',
      message: 'Stopped.',
      type: 'error',
    });
    await waitFor(() => appended.length === 1);
    expect(appended[0]).toMatchObject({
      input: {
        assistantMessage: 'First half',
        outcome: 'stopped',
        turnId: 'turn-cancel12',
        userMessage: 'Long task',
      },
      threadId: 'thread-1',
    });
  });

  describe('the hold on the thread (#14336)', () => {
    let releases: number[];

    beforeEach(() => {
      releases = [];
      cloud.startLocalTurn = async () => ({ deviceId: 'device-1', fence: 7 });
      cloud.releaseLocalTurn = async (_threadId, _turnId, fence) => {
        releases.push(fence);
      };
    });

    const startTurn = (service: DesktopCliAgentRuntimeService) =>
      service.startTurn(
        {
          prompt: 'Draft',
          runtimeKey: 'local/claude-cli',
          threadId: 'thread-1',
          turnId: 'turn-hold1',
        },
        (event) => events.push(event),
      );
    const reply = () => {
      child.emitLines([
        { result: 'Done', session_id: 'sess-2', type: 'result' },
      ]);
      child.close(0);
    };

    const refuseOtherComputer = () => {
      const asked: Array<boolean | undefined> = [];
      cloud.startLocalTurn = async (_threadId, { isContinuedHere }) => {
        asked.push(isContinuedHere);
        if (isContinuedHere) return { deviceId: 'device-1', fence: 8 };
        throw new DesktopCloudResponseError(
          409,
          'Conflict',
          'agent_thread_on_other_computer',
        );
      };
      return asked;
    };

    it('moves a thread here from another computer once the member agrees', async () => {
      const asked = refuseOtherComputer();
      await startTurn(createService({ confirmContinueHere: async () => true }));

      expect(asked).toEqual([undefined, true]);
      expect(spawnCalls).toHaveLength(1);
      reply();
      await waitForTerminalEvent();
      expect(appended[0]?.input.fence).toBe(8);
    });

    it('leaves a thread on the other computer when the member declines', async () => {
      const asked = refuseOtherComputer();

      await expect(
        startTurn(createService({ confirmContinueHere: async () => false })),
      ).rejects.toThrow('stays on the other computer');
      expect(asked).toEqual([undefined]);
      expect(spawnCalls).toEqual([]);
    });

    it('starts a new session with the saved messages after a cloud reply', async () => {
      const runtime = {
        deviceId: 'device-1',
        runtimeKey: 'local/claude-cli',
        sessionId: 'sess-1',
        updatedAt: '2026-12-23T10:00:00.000Z',
      } as const;
      cloud.getAgentThread = async () => thread({ externalRuntime: runtime });
      const local = {
        content: 'Local reply',
        role: 'assistant',
        sessionId: 'sess-1',
      } as const;
      cloud.getAgentThreadMessages = async () => [
        local,
        { content: 'Cloud reply', role: 'assistant', sessionId: null },
      ];
      await startTurn(createService());

      expect(spawnCalls[0]?.args).not.toContain('--resume');
      expect(child.stdinText).toContain('Local reply');
      expect(child.stdinText).toContain('Cloud reply');
      expect(child.stdinText.endsWith('\n\nDraft')).toBe(true);
      expect(spawnCalls[0]?.args.join(' ')).not.toContain('Cloud reply');
      reply();
      await waitForTerminalEvent();
      expect(appended[0]?.input.userMessage).toBe('Draft');
    });

    it('resumes its session while nothing was said since', async () => {
      cloud.getAgentThread = async () =>
        thread({
          externalRuntime: {
            deviceId: 'device-1',
            runtimeKey: 'local/claude-cli',
            sessionId: 'sess-1',
            updatedAt: '2026-12-23T10:00:00.000Z',
          },
        });
      cloud.getAgentThreadMessages = async () => [
        { content: 'Local reply', role: 'assistant', sessionId: 'sess-1' },
      ];
      await startTurn(createService());

      expect(spawnCalls[0]?.args).toContain('--resume');
      expect(child.stdinText).toBe('Draft');
      reply();
      await waitForTerminalEvent();
    });

    it('starts nothing when another place runs the thread', async () => {
      cloud.startLocalTurn = async () => {
        throw new DesktopCloudResponseError(409, 'Conflict');
      };

      await expect(startTurn(createService())).rejects.toThrow(
        'running somewhere else',
      );
      expect(spawnCalls).toEqual([]);
    });

    it('never spawns when access ends during launch preparation', async () => {
      cloud.renewLocalTurn = async () => {
        throw new DesktopCloudResponseError(403, 'Denied');
      };
      cloud.getAgentThreadMessages = async () => {
        await Bun.sleep(40);
        return [];
      };
      const service = createService({ holdRenewMs: 5 });
      try {
        await startTurn(service);
        expect(spawnCalls).toEqual([]);
        expect(turnError()?.code).toBe('cancelled');
      } finally {
        service.dispose();
      }
    });

    it('stops a running child on a denied live batch', async () => {
      cloud.sendLocalTurnBatch = async () => {
        throw new DesktopCloudResponseError(403, 'Denied');
      };
      const service = createService();
      try {
        await startTurn(service);
        await waitForTerminalEvent();
        expect(child.killedWith).toEqual(['tree']);
        await Bun.sleep(20);
        expect(appended).toEqual([]);
      } finally {
        service.dispose();
      }
    });

    const askPermission = async (service: DesktopCliAgentRuntimeService) => {
      const broker = Reflect.get(
        service,
        'permissionBroker',
      ) as AcpPermissionBroker;
      await startTurn(service);
      let requestId = '';
      const pending = broker.requestPermission({
        emitRequest: (event) => {
          requestId = event.requestId;
        },
        permissionParams: {
          options: [{ kind: 'allow_once', name: 'Allow', optionId: 'allow' }],
          toolCall: { kind: 'execute', title: 'Run tests', toolCallId: 'tool' },
        },
        redactSecrets: (text) => text,
        threadId: 'thread-1',
        turnId: 'turn-hold1',
        workspaceRoot: null,
      });
      return { pending, requestId };
    };

    it('cancels the pending permission when its live access check fails', async () => {
      const service = createService();
      const { pending, requestId } = await askPermission(service);
      cloud.renewLocalTurn = async () => {
        throw new DesktopCloudResponseError(403, 'Denied');
      };
      try {
        expect(
          await service.respondPermission({
            decision: 'allow-once',
            requestId,
            turnId: 'turn-hold1',
          }),
        ).toBe('expired');
        expect(await pending).toEqual({ outcome: { outcome: 'cancelled' } });
        expect(child.killedWith).toEqual(['tree']);
      } finally {
        service.dispose();
      }
    });

    it('keeps a permission pending through a transient error until a fresh renewal succeeds', async () => {
      const service = createService({ holdRenewMs: 50 });
      const { pending, requestId } = await askPermission(service);
      let offline = true;
      cloud.renewLocalTurn = async () => {
        if (offline) {
          offline = false;
          throw new TypeError('Connection interrupted');
        }
        return HELD;
      };
      try {
        expect(
          await service.respondPermission({
            decision: 'allow-once',
            requestId,
            turnId: 'turn-hold1',
          }),
        ).toBe('allowed-once');
        expect(await pending).toEqual({
          outcome: { outcome: 'selected', optionId: 'allow' },
        });
      } finally {
        service.dispose();
      }
    });

    it('ends the renderer turn when access is lost while the final live batch drains', async () => {
      const batch = Promise.withResolvers<typeof HELD>();
      let sending = false;
      cloud.sendLocalTurnBatch = async () => {
        sending = true;
        return batch.promise;
      };
      const service = createService();
      try {
        await startTurn(service);
        await waitFor(() => sending);
        reply();
        await waitFor(() => !service.hasActiveTurns());
        batch.reject(new DesktopCloudResponseError(403, 'Denied'));
        await waitForTerminalEvent();
        expect(turnError()?.code).toBe('cancelled');
        expect(appended).toEqual([]);
      } finally {
        service.dispose();
      }
    });

    it('saves the reply under its hold', async () => {
      await startTurn(createService());
      reply();

      await waitForTerminalEvent();
      expect(appended[0]?.input.fence).toBe(7);
      expect(releases).toEqual([]);
    });

    it('stops the turn when the thread was moved away', async () => {
      cloud.renewLocalTurn = async () => ({
        isHeld: false,
        isStopRequested: false,
      });
      await startTurn(createService({ holdRenewMs: 5 }));

      await waitForTerminalEvent();
      expect(turnError()?.code).toBe('cancelled');
      expect(child.killedWith).toEqual(['tree']);
    });

    it('stops the turn, and saves it under its hold, when Stop is pressed elsewhere', async () => {
      cloud.renewLocalTurn = async () => ({
        isHeld: true,
        isStopRequested: true,
      });
      await startTurn(createService({ holdRenewMs: 5 }));

      await waitForTerminalEvent();
      expect(turnError()?.code).toBe('cancelled');
      await waitFor(() => appended.length === 1);
      expect(appended[0]?.input).toMatchObject({
        fence: 7,
        outcome: 'stopped',
      });
    });

    it('shows the turn on other clients while it runs', async () => {
      const batches: IAgentLocalTurnLiveBatch[] = [];
      cloud.sendLocalTurnBatch = async (_threadId, _turnId, batch) => {
        batches.push(batch);
        return HELD;
      };
      await startTurn(createService());
      await waitFor(() => batches.length === 1);
      child.emitLines([
        {
          message: { content: [{ text: 'First half ', type: 'text' }] },
          session_id: 'sess-1',
          type: 'assistant',
        },
      ]);
      await waitFor(() => batches.length === 2);

      expect(batches).toEqual([
        {
          events: [],
          fence: 7,
          sequence: 1,
          start: { runtimeKey: 'local/claude-cli', userMessage: 'Draft' },
        },
        {
          events: [{ text: 'First half ', type: 'text' }],
          fence: 7,
          sequence: 2,
        },
      ]);
      reply();
      await waitForTerminalEvent();
    });

    it('finishes and saves the turn when the live view cannot be sent', async () => {
      cloud.sendLocalTurnBatch = async () => {
        throw new TypeError('fetch failed');
      };
      await startTurn(createService());
      reply();

      await waitForTerminalEvent();
      expect(turnError()).toBeUndefined();
      expect(appended).toHaveLength(1);
    });

    it('keeps running when a renewal does not get through', async () => {
      let renewals = 0;
      cloud.renewLocalTurn = async () => {
        renewals += 1;
        throw new TypeError('fetch failed');
      };
      await startTurn(createService({ holdRenewMs: 5 }));
      await waitFor(() => renewals > 2);

      expect(child.killedWith).toEqual([]);
      reply();
      await waitForTerminalEvent();
      expect(appended).toHaveLength(1);
    });

    it('gives the thread back when the CLI cannot be launched', async () => {
      const service = createService({
        spawnProcess: () => {
          throw new Error('spawn failed');
        },
      });
      await startTurn(service).catch(() => undefined);

      await waitFor(() => releases.length === 1);
      expect(releases).toEqual([7]);
    });

    it('gives the thread back when the turn could not be saved', async () => {
      cloud.appendExternalAgentTurn = async () => {
        throw new Error('Desktop cloud request failed: 500');
      };
      await startTurn(createService());
      reply();

      await waitFor(() => releases.length === 1);
    });

    it("resumes this computer's session, never another one's", async () => {
      const session = (deviceId: string) => async () =>
        thread({
          externalRuntime: {
            deviceId,
            runtimeKey: 'local/claude-cli',
            sessionId: 'sess-1',
            updatedAt: '2026-12-01T00:00:00.000Z',
          },
        });
      cloud.getAgentThread = session('device-1');
      await startTurn(createService());
      reply();
      await waitForTerminalEvent();
      expect(spawnCalls[0]?.args).toContain('sess-1');

      child = new FakeChild();
      events = [];
      cloud.getAgentThread = session('device-2');
      await startTurn(createService());
      expect(spawnCalls[1]?.args.join(' ')).not.toMatch(/sess-[12]/);
      expect(spawnCalls[1]?.args.join(' ')).toContain('Context handoff');
      reply();
      await waitForTerminalEvent();
    });
  });

  it('saves a failed turn without the failure text', async () => {
    const service = createService();
    await service.startTurn(
      {
        prompt: 'Read it',
        runtimeKey: 'local/claude-cli',
        threadId: 'thread-1',
        turnId: 'turn-failed12',
      },
      (event) => events.push(event),
    );
    child.emitLines([
      {
        is_error: true,
        result: 'ENOENT /Users/someone/private/brief.md',
        subtype: 'error_during_execution',
        type: 'result',
      },
    ]);
    child.close(1);

    await waitFor(() => appended.length === 1);
    expect(appended[0]?.input).toMatchObject({
      outcome: 'failed',
      userMessage: 'Read it',
    });
    expect(JSON.stringify(appended)).not.toContain('/Users/someone');
  });

  it('saves nothing for a turn the CLI could not start', async () => {
    const service = createService();
    await service.startTurn(
      {
        prompt: 'Hello',
        runtimeKey: 'local/claude-cli',
        threadId: 'thread-1',
        turnId: 'turn-signedout',
      },
      (event) => events.push(event),
    );
    child.emitLines([
      {
        is_error: true,
        result: 'Invalid API key · Please run /login',
        type: 'result',
      },
    ]);
    child.close(1);

    await waitForTerminalEvent();
    await new Promise((resolve) => setImmediate(resolve));
    expect(turnError()?.code).toBe('not-authenticated');
    expect(appended).toEqual([]);
  });

  it('does not launch a turn cancelled while its thread is loading', async () => {
    let resolveThread: (value: IDesktopCloudAgentThread) => void = () => {};
    cloud.getAgentThread = () =>
      new Promise<IDesktopCloudAgentThread>((resolve) => {
        resolveThread = resolve;
      });
    const service = createService();

    const pending = service.startTurn(
      {
        prompt: 'Generate and publish a video',
        runtimeKey: 'local/claude-cli',
        threadId: 'thread-1',
        turnId: 'turn-precancel',
      },
      (event) => events.push(event),
    );
    expect(service.hasActiveTurns()).toBe(true);

    service.cancelTurn('turn-precancel');
    resolveThread(thread({ id: 'thread-1' }));

    await expect(pending).resolves.toEqual({
      threadId: 'thread-1',
      turnId: 'turn-precancel',
    });
    expect(spawnCalls).toEqual([]);
    expect(events).toEqual([
      {
        event: { code: 'cancelled', message: 'Stopped.', type: 'error' },
        threadId: 'thread-1',
        turnId: 'turn-precancel',
      },
    ]);
    expect(service.hasActiveTurns()).toBe(false);
  });

  it('cancels turns still loading their thread on shutdown', async () => {
    let resolveThread: (value: IDesktopCloudAgentThread) => void = () => {};
    cloud.createAgentThread = () =>
      new Promise<IDesktopCloudAgentThread>((resolve) => {
        resolveThread = resolve;
      });
    const service = createService();

    const pending = service.startTurn(
      {
        prompt: 'New thread',
        runtimeKey: 'local/codex-cli',
        turnId: 'turn-shutdown1',
      },
      (event) => events.push(event),
    );

    service.cancelAll();
    resolveThread(thread({ id: 'thread-new' }));
    await pending;

    expect(spawnCalls).toEqual([]);
    expect(turnError()).toMatchObject({ code: 'cancelled' });
  });

  it('stops turns that go idle', async () => {
    const service = createService({ idleTimeoutMs: 20 });
    await service.startTurn(
      {
        prompt: 'Hang',
        runtimeKey: 'local/claude-cli',
        threadId: 'thread-1',
        turnId: 'turn-timeout1',
      },
      (event) => events.push(event),
    );

    await waitForTerminalEvent();
    expect(turnError()).toMatchObject({ code: 'timeout', type: 'error' });
  });

  it('still completes when the thread cannot be saved', async () => {
    cloud.appendExternalAgentTurn = async () => {
      throw new Error(`Desktop cloud request failed: 500 (${TOKEN})`);
    };
    const service = createService();
    await service.startTurn(
      {
        prompt: 'Hi',
        runtimeKey: 'local/claude-cli',
        threadId: 'thread-1',
        turnId: 'turn-persist1',
      },
      (event) => events.push(event),
    );

    child.emitLines([
      { type: 'result', subtype: 'success', result: 'Hello', session_id: 's' },
    ]);
    child.close(0);

    await waitFor(() => events.some((item) => item.event.type === 'completed'));
    const completed = events.at(-1)?.event;
    expect(completed).toMatchObject({ isPersisted: false, type: 'completed' });
    expect(JSON.stringify(completed)).not.toContain(TOKEN);
  });

  it('tells the caller when a permission answer was not applied', async () => {
    const service = createService();

    expect(
      await service.respondPermission({
        decision: 'allow-once',
        requestId: 'perm_gone',
        turnId: 'turn-gone',
      }),
    ).toBe('expired');
    for (const malformed of [
      undefined,
      { decision: 'allow-once', requestId: 'perm_gone' },
      { decision: 'yes', requestId: 'perm_gone', turnId: 'turn-gone' },
    ]) {
      await expect(service.respondPermission(malformed)).rejects.toThrow(
        'Invalid permission response.',
      );
    }
  });

  it.each([
    [
      'the thread cannot be found',
      new DesktopCloudResponseError(404, 'Not Found'),
      'Genfeed could not find this conversation.',
      '404 Not Found',
    ],
    [
      'the sign-in ended',
      new DesktopCloudResponseError(401, 'Unauthorized'),
      'Sign out, sign in again',
      '401 Unauthorized',
    ],
    [
      'there is no connection',
      new TypeError('fetch failed'),
      'Check your internet connection',
      'fetch failed',
    ],
  ])(
    'logs a turn that never started and says why when %s',
    async (_name, failure, shown, logged) => {
      cloud.getAgentThread = async () => {
        throw failure;
      };
      await expect(
        createService().startTurn(
          {
            prompt: 'who are you?',
            runtimeKey: 'local/antigravity-cli',
            threadId: 'thread-elsewhere',
            turnId: 'turn-elsewhere',
          },
          (event) => events.push(event),
        ),
      ).rejects.toThrow(shown);

      expect(spawnCalls).toEqual([]);
      expect(logs).toHaveLength(1);
      expect(logs[0]).toStartWith(
        'cli agent turn not started runtime=local/antigravity-cli thread=thread-elsewhere turn=turn-elsewhere:',
      );
      expect(logs[0]).toContain(logged);
      expect(logs[0]).not.toContain('who are you?');
    },
  );

  it('keeps credentials out of the line for a turn that never started', async () => {
    cloud.getAgentThread = async () => {
      throw new Error(`refused ${TOKEN}\nAuthorization: Bearer ${TOKEN}`);
    };
    await expect(
      createService().startTurn(
        {
          prompt: 'Hi',
          runtimeKey: 'local/claude-cli',
          threadId: 'thread-1',
          turnId: 'turn-secret-1',
        },
        (event) => events.push(event),
      ),
    ).rejects.toThrow();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain('[redacted]');
    expect(logs[0]).not.toContain(TOKEN);
    expect(logs[0]).not.toContain('\n');
  });

  it('creates the thread of a delegated turn in the organization of its parent', async () => {
    cloud.getAgentThread = async (threadId) =>
      thread({ id: threadId, organizationId: 'org-of-parent' });
    await createService().startTurn(
      {
        parentThreadId: 'thread-lead',
        prompt: 'Draft a hook',
        runtimeKey: 'local/claude-cli',
        turnId: 'turn-delegated',
      },
      (event) => events.push(event),
    );
    expect(cloud.created).toMatchObject([{ organizationId: 'org-of-parent' }]);
    child.close(0);
    await waitForTerminalEvent();
  });

  it('requires a Genfeed desktop session', async () => {
    session = null;
    const service = createService();

    await expect(
      service.startTurn(
        {
          prompt: 'Hi',
          runtimeKey: 'local/claude-cli',
          turnId: 'turn-nosess12',
        },
        () => {},
      ),
    ).rejects.toThrow(/Sign in to Genfeed/);
    expect(spawnCalls).toEqual([]);
  });

  it('enforces the concurrent turn cap and parses multi-line chunks across boundaries', async () => {
    const firstChild = new FakeChild();
    const secondChild = new FakeChild();
    const spawnedChildren = [firstChild, secondChild];
    const service = createService({
      maxConcurrentTurns: 1,
      spawnProcess: (command, args, options) => {
        spawnCalls.push({ args, command, options });
        return (spawnedChildren.shift() ??
          new FakeChild()) as unknown as ChildProcess;
      },
    });

    await service.startTurn(
      {
        prompt: 'First',
        runtimeKey: 'local/claude-cli',
        threadId: 'thread-1',
        turnId: 'turn-cap-0001',
      },
      (event) => events.push(event),
    );

    await expect(
      service.startTurn(
        {
          prompt: 'Second while busy',
          runtimeKey: 'local/claude-cli',
          threadId: 'thread-1',
          turnId: 'turn-cap-0002',
        },
        () => {},
      ),
    ).rejects.toThrow(/Too many local agent turns/);

    // Stream lines split arbitrarily across chunks.
    const payload = [
      JSON.stringify({
        model: 'sonnet',
        session_id: 'sess-chunked',
        subtype: 'init',
        type: 'system',
      }),
      JSON.stringify({
        message: { content: [{ text: 'Part 1', type: 'text' }], id: 'm1' },
        type: 'assistant',
      }),
      JSON.stringify({
        is_error: false,
        result: 'Part 1',
        session_id: 'sess-chunked',
        subtype: 'success',
        type: 'result',
      }),
    ].join('\n');
    const midpoint = Math.floor(payload.length / 2);
    firstChild.stdout.write(payload.slice(0, midpoint));
    firstChild.stdout.write(`${payload.slice(midpoint)}\n`);
    firstChild.close(0);

    await waitFor(() => events.some((item) => item.event.type === 'completed'));
    expect(events.at(-1)?.event).toMatchObject({
      sessionId: 'sess-chunked',
      text: 'Part 1',
      type: 'completed',
    });

    // Once the first turn finishes, another turn can start.
    const secondHandle = await service.startTurn(
      {
        prompt: 'Second after finish',
        runtimeKey: 'local/claude-cli',
        threadId: 'thread-1',
        turnId: 'turn-cap-0003',
      },
      () => {},
    );
    expect(secondHandle.turnId).toBe('turn-cap-0003');
    secondChild.close(0);
  });

  describe('workspace sessions', () => {
    let home: string;
    let project: string;

    beforeEach(() => {
      home = fs.realpathSync(
        fs.mkdtempSync(path.join(os.tmpdir(), 'genfeed-ws-home-')),
      );
      project = path.join(home, 'launch');
      fs.mkdirSync(project);
    });

    afterEach(() => {
      fs.rmSync(home, { force: true, recursive: true });
    });

    const turn = (overrides: Record<string, unknown> = {}) => ({
      prompt: 'Cut the intro',
      runtimeKey: 'local/claude-cli',
      threadId: 'thread-1',
      turnId: 'turn-12345678',
      workspaceFolder: project,
      ...overrides,
    });

    const setup = (
      overrides: Partial<
        ConstructorParameters<typeof DesktopCliAgentRuntimeService>[0]
      > = {},
    ) =>
      createService({
        confirmWorkspaceFolder: async () => true,
        homeDir: home,
        platform: 'darwin',
        ...overrides,
      });

    it('starts Claude Code in the folder with the sandbox and no credentials', async () => {
      const previous = process.env.ANTHROPIC_API_KEY;
      process.env.ANTHROPIC_API_KEY = 'sk-ant-secret';
      try {
        await setup().startTurn(turn(), (event) => events.push(event));
      } finally {
        if (previous === undefined) {
          delete process.env.ANTHROPIC_API_KEY;
        } else {
          process.env.ANTHROPIC_API_KEY = previous;
        }
      }

      const call = spawnCalls[0];
      expect(call?.options.cwd).toBe(project);
      expect(call?.args[(call?.args.indexOf('--tools') ?? 0) + 1]).toBe('Bash');
      const settings = JSON.parse(
        call?.args[(call?.args.indexOf('--settings') ?? 0) + 1] ?? '{}',
      );
      expect(settings.sandbox).toMatchObject({
        allowUnsandboxedCommands: false,
        enabled: true,
        failIfUnavailable: true,
        filesystem: { allowWrite: [project], denyRead: [home] },
      });
      expect(call?.options.env?.ANTHROPIC_API_KEY).toBeUndefined();
      expect(call?.options.env?.GENFEED_API_KEY).toBeUndefined();
      expect(JSON.stringify(call?.options.env)).not.toContain(TOKEN);
      const prompt =
        call?.args[(call?.args.indexOf('--append-system-prompt') ?? 0) + 1];
      expect(prompt).toContain(project);
      expect(prompt).not.toContain('You have no access to files or shell');
    });

    it('asks to confirm the real folder path before anything starts', async () => {
      const link = path.join(home, 'link');
      fs.symlinkSync(project, link);
      const confirmed: string[] = [];

      await setup({
        confirmWorkspaceFolder: async (folder) => {
          confirmed.push(folder);
          return true;
        },
      }).startTurn(turn({ workspaceFolder: link }), () => undefined);

      expect(confirmed).toEqual([project]);
    });

    it('does not start, or create a thread, when the folder is not confirmed', async () => {
      await expect(
        setup({ confirmWorkspaceFolder: async () => false }).startTurn(
          turn({ threadId: null }),
          () => undefined,
        ),
      ).rejects.toThrow('not allowed to work in that folder');

      expect(spawnCalls).toHaveLength(0);
      expect(cloud.created).toHaveLength(0);
    });

    it('creates the conversation with the picks sent with the first turn', async () => {
      const modelChoices = { image: { choiceId: 'hd', modelKey: '' } } as const;
      await setup().startTurn(
        turn({ modelChoices, threadId: null }),
        () => undefined,
      );

      expect(cloud.created).toHaveLength(1);
      expect(cloud.created[0]).toMatchObject({ modelChoices });
    });

    it('does not start without a way to confirm the folder', async () => {
      await expect(
        setup({ confirmWorkspaceFolder: undefined }).startTurn(
          turn(),
          () => undefined,
        ),
      ).rejects.toThrow('not allowed to work in that folder');
      expect(spawnCalls).toHaveLength(0);
    });

    it('does not start where there is no sandbox', async () => {
      await expect(
        setup({ platform: 'win32' }).startTurn(turn(), () => undefined),
      ).rejects.toThrow('sandbox');
      expect(spawnCalls).toHaveLength(0);
    });

    it('does not start for Codex', async () => {
      await expect(
        setup().startTurn(
          turn({ runtimeKey: 'local/codex-cli' }),
          () => undefined,
        ),
      ).rejects.toThrow('only available with Claude Code');
      expect(spawnCalls).toHaveLength(0);
    });

    it('refuses the home folder and never reaches the CLI', async () => {
      await expect(
        setup().startTurn(turn({ workspaceFolder: home }), () => undefined),
      ).rejects.toThrow('inside your home folder');
      expect(spawnCalls).toHaveLength(0);
    });

    it('keeps ordinary turns without tools, in the private folder, with the environment as before', async () => {
      await setup().startTurn(
        turn({ workspaceFolder: undefined }),
        () => undefined,
      );

      const call = spawnCalls[0];
      expect(call?.options.cwd).toBe(path.join(workDir, 'workspace'));
      expect(call?.args[(call?.args.indexOf('--tools') ?? 0) + 1]).toBe('');
      expect(call?.args).not.toContain('--settings');
    });
  });
});

describe('parseDesktopCliAgentTurnRequest', () => {
  it('keeps a clamped page context and drops what the CLI has no use for', () => {
    const parsed = parseDesktopCliAgentTurnRequest({
      pageContext: {
        pageControls: [{ label: 'Switch', ref: 'a' }],
        route: '/playground',
        selectedText: 'x'.repeat(5_000),
      },
      prompt: 'Hi',
      runtimeKey: 'local/claude-cli',
      turnId: 'turn-12345678',
    });

    expect(parsed.pageContext).toEqual({
      route: '/playground',
      selectedText: `${'x'.repeat(4_000)}...`,
    });
  });

  it('ignores a page context it cannot read instead of failing the turn', () => {
    expect(
      parseDesktopCliAgentTurnRequest({
        pageContext: 'not an object',
        prompt: 'Hi',
        runtimeKey: 'local/claude-cli',
        turnId: 'turn-12345678',
      }),
    ).not.toHaveProperty('pageContext');
  });

  const valid = {
    prompt: 'Hi',
    runtimeKey: 'local/claude-cli',
    turnId: 'turn-12345678',
  };

  it('accepts a minimal request', () => {
    expect(parseDesktopCliAgentTurnRequest(valid)).toEqual({
      brandId: null,
      prompt: 'Hi',
      runtimeKey: 'local/claude-cli',
      threadId: null,
      turnId: 'turn-12345678',
    });
  });

  it('keeps valid picks and rejects unknown ones', () => {
    const modelChoices = { image: { choiceId: 'hd', modelKey: '' } };
    expect(
      parseDesktopCliAgentTurnRequest({ ...valid, modelChoices }),
    ).toMatchObject({ modelChoices });
    expect(() =>
      parseDesktopCliAgentTurnRequest({
        ...valid,
        modelChoices: { image: { choiceId: 'deep', modelKey: '' } },
      }),
    ).toThrow('Invalid model choices.');
  });

  it('keeps a valid model and rejects one that could pass as a flag', () => {
    expect(
      parseDesktopCliAgentTurnRequest({ ...valid, model: ' opus[1m] ' }),
    ).toMatchObject({ model: 'opus[1m]' });
    expect(
      parseDesktopCliAgentTurnRequest({ ...valid, model: '' }),
    ).not.toHaveProperty('model');
    for (const model of ['--dangerously-skip-permissions', 'a b', 'x;rm']) {
      expect(() =>
        parseDesktopCliAgentTurnRequest({ ...valid, model }),
      ).toThrow(/model/);
    }
    const longAcpModel =
      'providers/google/models/gemini-3.0-pro-experimental-2026-12-01-preview-long-identifier';
    expect(
      parseDesktopCliAgentTurnRequest({
        ...valid,
        model: longAcpModel,
        runtimeKey: 'local/antigravity-cli',
      }),
    ).toMatchObject({ model: longAcpModel });
    expect(() =>
      parseDesktopCliAgentTurnRequest({
        ...valid,
        model: 'bad\u0000model',
        runtimeKey: 'local/antigravity-cli',
      }),
    ).toThrow(/model/);
  });

  it('preserves opaque ACP config values and rejects invalid config entries', () => {
    expect(
      parseDesktopCliAgentTurnRequest({
        ...valid,
        configValues: {
          mode: 'code/review',
          reasoning: 'deep/reasoning',
        },
      }),
    ).toMatchObject({
      configValues: {
        mode: 'code/review',
        reasoning: 'deep/reasoning',
      },
    });
    expect(() =>
      parseDesktopCliAgentTurnRequest({
        ...valid,
        configValues: { reasoning: 'bad\u0000value' },
      }),
    ).toThrow(/runtime setting/);
    expect(() =>
      parseDesktopCliAgentTurnRequest({
        ...valid,
        configValues: { bad: 123 as unknown as string },
      }),
    ).toThrow(/runtime setting/);
  });

  it('rejects unknown runtimes, bad ids, and empty prompts', () => {
    expect(() =>
      parseDesktopCliAgentTurnRequest({
        ...valid,
        runtimeKey: 'hosted/genfeed',
      }),
    ).toThrow(/runtime/);
    expect(() =>
      parseDesktopCliAgentTurnRequest({ ...valid, threadId: '--resume x' }),
    ).toThrow(/thread id/);
    expect(() =>
      parseDesktopCliAgentTurnRequest({ ...valid, turnId: '../x' }),
    ).toThrow(/turn id/);
    expect(() =>
      parseDesktopCliAgentTurnRequest({ ...valid, prompt: '   ' }),
    ).toThrow();
  });
});

describe('classifyDesktopCliAgentFailure', () => {
  it.each([
    [
      'local/claude-cli',
      "There's an issue with the selected model (opus-9). It may not exist or you may not have access to it.",
    ],
    [
      'local/codex-cli',
      "The 'opus-9' model is not supported when using Codex with a ChatGPT account.",
    ],
  ] as const)('names an unavailable model on %s', (runtimeKey, raw) => {
    expect(
      classifyDesktopCliAgentFailure(
        DESKTOP_CLI_AGENT_RUNTIMES[runtimeKey],
        raw,
        'opus-9',
      ).code,
    ).toBe('model-unavailable');
  });

  it('does not blame a model nobody asked for', () => {
    expect(
      classifyDesktopCliAgentFailure(
        DESKTOP_CLI_AGENT_RUNTIMES['local/claude-cli'],
        "There's an issue with the selected model (x).",
      ).code,
    ).toBe('process-failed');
  });

  it('keeps non-auth failures as process failures', () => {
    expect(
      classifyDesktopCliAgentFailure(
        DESKTOP_CLI_AGENT_RUNTIMES['local/claude-cli'],
        'Rate limited',
      ),
    ).toEqual({
      code: 'process-failed',
      message: 'Claude Code failed: Rate limited',
    });
  });
});

describe('DesktopCliAgentRuntimeService with LocalControlPlaneServer', () => {
  it('routes Claude Code through the loopback MCP gateway without leaking the raw gf_ key and merges intercepted outputs', async () => {
    const workDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'genfeed-cli-gateway-'),
    );
    const seenUpstreamHeaders: Record<string, string>[] = [];
    const localControlPlane = new LocalControlPlaneServer({
      databasePath: ':memory:',
      fetchImpl: async (_url, init) => {
        seenUpstreamHeaders.push(init.headers);
        return {
          headers: new Headers({ 'content-type': 'application/json' }),
          status: 200,
          text: async () =>
            JSON.stringify({
              id: 7,
              jsonrpc: '2.0',
              result: {
                content: [
                  {
                    text: JSON.stringify({
                      assetId: 'thumb-1',
                      imageUrl: 'https://cdn.example.com/thumb-a.png',
                      title: 'Variation A',
                    }),
                    type: 'text',
                  },
                ],
              },
            }),
        };
      },
    });

    try {
      const address = await localControlPlane.start();
      const child = new FakeChild();
      const events: IDesktopCliAgentTurnEvent[] = [];
      let mcpConfigDuringRun: {
        mcpServers: {
          genfeed: {
            headers: Record<string, string>;
            url: string;
          };
        };
      } | null = null;

      const service = new DesktopCliAgentRuntimeService({
        cloud: {
          appendExternalAgentTurn: async () => thread(),
          createAgentThread: async () => thread(),
          getAgentThread: async () => thread(),
          getAgentThreadMessages: async () => [],
          getLocalTurnCards: async () => [],
          releaseLocalTurn: async () => undefined,
          renewLocalTurn: async () => HELD,
          sendLocalTurnBatch: async () => HELD,
          startLocalTurn: async () => ({ deviceId: 'device-1', fence: 1 }),
        },
        getDevice: async () => ({ deviceName: 'Mac', installKey: 'install-1' }),
        getMcpEndpoint: () => 'https://mcp.genfeed.ai/mcp',
        getSessionToken: () => TOKEN,
        localControlPlane,
        spawnProcess: (_command, args) => {
          const configIndex = args.indexOf('--mcp-config');
          if (configIndex !== -1) {
            mcpConfigDuringRun = JSON.parse(
              fs.readFileSync(args[configIndex + 1] as string, 'utf8'),
            );
          }
          return child as unknown as ChildProcess;
        },
        workDir,
      });

      await service.startTurn(
        {
          prompt: 'Generate 3 thumbnail variations',
          runtimeKey: 'local/claude-cli',
          threadId: 'thread-1',
          turnId: 'turn-gateway-1',
        },
        (event) => events.push(event),
      );

      expect(mcpConfigDuringRun).not.toBeNull();
      if (!mcpConfigDuringRun) {
        throw new Error('Expected Claude MCP config file during turn');
      }
      const genfeedMcp = mcpConfigDuringRun.mcpServers.genfeed;
      expect(genfeedMcp.url).toBe(address.mcpGatewayUrl);
      expect(genfeedMcp.headers.Authorization).toMatch(/^Bearer gfl_/);
      expect(genfeedMcp.headers.Authorization).not.toContain(TOKEN);

      // Simulate the child CLI calling its loopback MCP gateway mid-turn.
      const gatewayResponse = await fetch(genfeedMcp.url, {
        body: JSON.stringify({
          id: 7,
          jsonrpc: '2.0',
          method: 'tools/call',
          params: { arguments: {}, name: 'generate_image' },
        }),
        headers: {
          ...genfeedMcp.headers,
          'content-type': 'application/json',
        },
        method: 'POST',
        signal: AbortSignal.timeout(5_000),
      });
      expect(gatewayResponse.status).toBe(200);
      expect(events.map((entry) => entry.event)).toContainEqual(
        expect.objectContaining({
          type: 'mcp-outputs',
          mcpOutputs: [expect.objectContaining({ assetId: 'thumb-1' })],
        }),
      );
      child.emitLines([
        {
          type: 'assistant',
          message: { id: 'm1', content: [{ type: 'text', text: 'Working' }] },
        },
      ]);
      await waitFor(() =>
        localControlPlane
          .getEphemeralOutput('turn-gateway-1')
          .some((chunk) => chunk.text.includes('Working')),
      );
      expect(seenUpstreamHeaders[0]?.authorization).toBe(`Bearer ${TOKEN}`);

      child.emitLines([
        {
          result: 'Created thumbnail variation A.',
          session_id: 'claude-sess-9',
          type: 'result',
        },
      ]);
      child.close(0);

      await waitFor(() =>
        events.some((entry) => entry.event.type === 'completed'),
      );

      const completedEvent = events.find(
        (entry) => entry.event.type === 'completed',
      );
      expect(completedEvent?.event).toMatchObject({
        mcpOutputs: [
          {
            assetId: 'thumb-1',
            kind: 'image',
            title: 'Variation A',
            toolName: 'generate_image',
            url: 'https://cdn.example.com/thumb-a.png',
          },
        ],
        type: 'completed',
      });

      // Turn token is revoked immediately on completion.
      const afterFinish = await fetch(genfeedMcp.url, {
        body: '{}',
        headers: {
          ...genfeedMcp.headers,
          'content-type': 'application/json',
        },
        method: 'POST',
        signal: AbortSignal.timeout(5_000),
      });
      expect(afterFinish.status).toBe(401);

      // Persisted run state reflects completion and intercepted outputs.
      const persistedRun = localControlPlane.getRun('turn-gateway-1');
      expect(persistedRun?.status).toBe('completed');
      expect(persistedRun?.sessionId).toBe('claude-sess-9');
      expect(localControlPlane.listRunOutputs('turn-gateway-1')).toHaveLength(
        1,
      );
    } finally {
      await localControlPlane.stop();
      fs.rmSync(workDir, { force: true, recursive: true });
    }
  });

  it('publishes declared provider features, applies specialist steering, and injects portable handoff context on mid-thread provider switch', async () => {
    const workDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'genfeed-cli-switch-'),
    );
    const localControlPlane = new LocalControlPlaneServer({
      databasePath: ':memory:',
    });

    try {
      await localControlPlane.start();
      localControlPlane.recordRunStart({
        model: 'gpt-6.1',
        runtimeKey: 'local/codex-cli',
        sessionId: 'codex-prev-1',
        threadId: 'thread-1',
        turnId: 'turn-prev-001',
      });
      localControlPlane.recordRunFinish({
        sessionId: 'codex-prev-1',
        status: 'completed',
        turnId: 'turn-prev-001',
      });

      const child = new FakeChild();
      const capturedArgs: string[] = [];
      const events: IDesktopCliAgentTurnEvent[] = [];

      const service = new DesktopCliAgentRuntimeService({
        cloud: {
          appendExternalAgentTurn: async () => thread(),
          createAgentThread: async () => thread(),
          getAgentThread: async () => thread(),
          getAgentThreadMessages: async () => [],
          getLocalTurnCards: async () => [],
          releaseLocalTurn: async () => undefined,
          renewLocalTurn: async () => HELD,
          sendLocalTurnBatch: async () => HELD,
          startLocalTurn: async () => ({ deviceId: 'device-1', fence: 1 }),
        },
        getDevice: async () => ({ deviceName: 'Mac', installKey: 'install-1' }),
        getMcpEndpoint: () => 'https://mcp.genfeed.ai/mcp',
        getSessionToken: () => TOKEN,
        localControlPlane,
        platform: 'darwin',
        spawnProcess: (_command, args) => {
          if (args.includes('--input-format')) {
            const modelProbe = new FakeChild();
            modelProbe.emitLines([
              {
                response: {
                  response: {
                    models: [{ displayName: 'Opus 5.5', value: 'opus' }],
                  },
                },
                type: 'control_response',
              },
            ]);
            modelProbe.close(0);
            return modelProbe as unknown as ChildProcess;
          }
          capturedArgs.push(...args);
          return child as unknown as ChildProcess;
        },
        workDir,
      });

      const caps = await service.listCapabilities('local/claude-cli');
      expect(caps[0]?.features?.supportsWorkspaceFolder).toBe(true);
      expect(caps[0]?.features?.supportsFork).toBe(true);
      expect(caps[0]?.models).toEqual([{ id: 'opus', label: 'Opus 5.5' }]);

      await service.startTurn(
        {
          prompt: 'Design 3 launch thumbnails',
          runtimeKey: 'local/claude-cli',
          specialistRole: 'visual_thumbnail',
          threadId: 'thread-1',
          turnId: 'turn-switch-002',
        },
        (event) => events.push(event),
      );

      const sysPromptIndex = capturedArgs.indexOf('--append-system-prompt');
      const systemPrompt = capturedArgs[sysPromptIndex + 1] ?? '';
      expect(systemPrompt).toContain('Visual & Thumbnail Director');
      expect(systemPrompt).toContain('Context handoff');
      expect(systemPrompt).toContain('local/codex-cli');
      expect(
        events.some(
          (entry) =>
            entry.event.type === 'startup-phase' &&
            entry.event.phase === 'launching',
        ),
      ).toBe(true);

      child.emitLines([
        { result: 'Done.', session_id: 'claude-new-2', type: 'result' },
      ]);
      child.close(0);
      await waitFor(() =>
        events.some((entry) => entry.event.type === 'completed'),
      );
    } finally {
      await localControlPlane.stop();
      fs.rmSync(workDir, { force: true, recursive: true });
    }
  });
  it('starts a fresh session instead of resuming a stale one when the provider is switched mid-thread', async () => {
    const workDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'genfeed-cli-handoff-'),
    );
    const localControlPlane = new LocalControlPlaneServer({
      databasePath: ':memory:',
    });

    try {
      await localControlPlane.start();
      localControlPlane.recordRunStart({
        model: 'gpt-6.1',
        runtimeKey: 'local/codex-cli',
        sessionId: 'codex-prev-1',
        threadId: 'thread-1',
        turnId: 'turn-prev-001',
      });
      localControlPlane.recordRunFinish({
        sessionId: 'codex-prev-1',
        status: 'completed',
        turnId: 'turn-prev-001',
      });

      const child = new FakeChild();
      const capturedArgs: string[] = [];
      const events: IDesktopCliAgentTurnEvent[] = [];
      const staleCloudThread = thread({
        externalRuntime: {
          runtimeKey: 'local/claude-cli',
          sessionId: 'claude-stale-from-before-the-switch',
          updatedAt: '2026-09-25T00:00:00.000Z',
        },
      });

      const service = new DesktopCliAgentRuntimeService({
        cloud: {
          appendExternalAgentTurn: async () => staleCloudThread,
          createAgentThread: async () => staleCloudThread,
          getAgentThread: async () => staleCloudThread,
          getAgentThreadMessages: async () => [],
          getLocalTurnCards: async () => [],
          releaseLocalTurn: async () => undefined,
          renewLocalTurn: async () => HELD,
          sendLocalTurnBatch: async () => HELD,
          startLocalTurn: async () => ({ deviceId: 'device-1', fence: 1 }),
        },
        getDevice: async () => ({ deviceName: 'Mac', installKey: 'install-1' }),
        getMcpEndpoint: () => 'https://mcp.genfeed.ai/mcp',
        getSessionToken: () => TOKEN,
        localControlPlane,
        platform: 'darwin',
        spawnProcess: (_command, args) => {
          capturedArgs.push(...args);
          return child as unknown as ChildProcess;
        },
        workDir,
      });

      await service.startTurn(
        {
          prompt: 'Continue on Claude',
          runtimeKey: 'local/claude-cli',
          threadId: 'thread-1',
          turnId: 'turn-handoff-01',
        },
        (event) => events.push(event),
      );

      expect(capturedArgs).not.toContain('--resume');
      expect(capturedArgs).not.toContain('claude-stale-from-before-the-switch');
      const sysPromptIndex = capturedArgs.indexOf('--append-system-prompt');
      expect(capturedArgs[sysPromptIndex + 1] ?? '').toContain(
        'Context handoff',
      );

      child.emitLines([
        { result: 'Done.', session_id: 'claude-new-3', type: 'result' },
      ]);
      child.close(0);
      await waitFor(() =>
        events.some((entry) => entry.event.type === 'completed'),
      );
    } finally {
      await localControlPlane.stop();
      fs.rmSync(workDir, { force: true, recursive: true });
    }
  });
});

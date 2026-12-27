import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IDesktopCliAgentPermissionRequestEvent } from '@genfeedai/contracts/desktop';
import {
  AcpPermissionBroker,
  isPathInsideWorkspace,
} from './acp-permission-broker';

function genfeedMeta(toolId: string) {
  return { claudeCode: { toolName: toolId } };
}

const STD_OPTIONS = [
  { kind: 'allow_once', name: 'Allow once', optionId: 'allow' },
  { kind: 'reject_once', name: 'Deny', optionId: 'deny' },
];

describe('AcpPermissionBroker', () => {
  let workspaceDir: string;
  let outsideDir: string;

  beforeEach(() => {
    workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'genfeed-ws-'));
    outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'genfeed-outside-'));
    fs.writeFileSync(path.join(workspaceDir, 'demo.mp4'), 'video');
    fs.writeFileSync(path.join(outsideDir, 'secret.txt'), 'secret');
    fs.symlinkSync(
      path.join(outsideDir, 'secret.txt'),
      path.join(workspaceDir, 'escape-link.txt'),
    );
  });

  afterEach(() => {
    fs.rmSync(workspaceDir, { force: true, recursive: true });
    fs.rmSync(outsideDir, { force: true, recursive: true });
  });

  it('auto-allows Genfeed MCP tools and files strictly inside the workspace, while blocking symlink escapes', async () => {
    const broker = new AcpPermissionBroker();
    const emitted: IDesktopCliAgentPermissionRequestEvent[] = [];

    expect(
      isPathInsideWorkspace(workspaceDir, path.join(workspaceDir, 'demo.mp4')),
    ).toBe(true);
    expect(
      isPathInsideWorkspace(
        workspaceDir,
        path.join(workspaceDir, 'new/out.png'),
      ),
    ).toBe(true);
    expect(
      isPathInsideWorkspace(
        workspaceDir,
        path.join(workspaceDir, 'escape-link.txt'),
      ),
    ).toBe(false);
    expect(
      isPathInsideWorkspace(workspaceDir, path.join(outsideDir, 'secret.txt')),
    ).toBe(false);

    // 1. Genfeed MCP call auto-approved
    const mcpResult = await broker.requestPermission({
      emitRequest: (e) => emitted.push(e),
      permissionParams: {
        options: STD_OPTIONS,
        toolCall: {
          _meta: genfeedMeta('mcp__genfeed__generate_image'),
          kind: 'other',
          title: 'Generate image',
        },
      },
      redactSecrets: (v) => v,
      threadId: 'thread-1',
      turnId: 'turn-1',
      workspaceRoot: workspaceDir,
    });
    expect(mcpResult).toEqual({
      outcome: { optionId: 'allow', outcome: 'selected' },
    });

    // 2. Workspace read/write auto-approved
    const wsResult = await broker.requestPermission({
      emitRequest: (e) => emitted.push(e),
      permissionParams: {
        options: STD_OPTIONS,
        toolCall: {
          kind: 'edit',
          rawInput: { filePath: path.join(workspaceDir, 'drafts/post.md') },
          title: 'Write draft',
        },
      },
      redactSecrets: (v) => v,
      threadId: 'thread-1',
      turnId: 'turn-1',
      workspaceRoot: workspaceDir,
    });
    expect(wsResult).toEqual({
      outcome: { optionId: 'allow', outcome: 'selected' },
    });
    expect(emitted).toHaveLength(0);

    // 3. Symlink escape is NOT auto-approved — prompts user
    const escapePromise = broker.requestPermission({
      emitRequest: (e) => emitted.push(e),
      permissionParams: {
        options: STD_OPTIONS,
        toolCall: {
          kind: 'read',
          rawInput: { filePath: path.join(workspaceDir, 'escape-link.txt') },
          title: 'Read file',
        },
      },
      redactSecrets: (v) => v,
      threadId: 'thread-1',
      turnId: 'turn-1',
      workspaceRoot: workspaceDir,
    });
    expect(emitted).toHaveLength(1);
    broker.respond({
      decision: 'deny',
      requestId: emitted[0].requestId,
      turnId: 'turn-1',
    });
    expect(await escapePromise).toEqual({
      outcome: { optionId: 'deny', outcome: 'selected' },
    });
  });

  it('prompts for shell commands and honors allow-always-workspace for subsequent calls', async () => {
    const broker = new AcpPermissionBroker();
    const emitted: IDesktopCliAgentPermissionRequestEvent[] = [];

    const firstPromise = broker.requestPermission({
      emitRequest: (e) => emitted.push(e),
      permissionParams: {
        options: STD_OPTIONS,
        toolCall: {
          kind: 'execute',
          rawInput: { command: 'ffmpeg -i demo.mp4 out.mp4' },
          title: 'Run ffmpeg',
        },
      },
      redactSecrets: (v) => v,
      threadId: 'thread-1',
      turnId: 'turn-2',
      workspaceRoot: workspaceDir,
    });

    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({
      commandPreview: 'ffmpeg -i demo.mp4 out.mp4',
      kind: 'execute',
      title: 'Run ffmpeg',
      type: 'permission-request',
    });

    expect(
      broker.respond({
        decision: 'allow-always-workspace',
        requestId: emitted[0].requestId,
        turnId: 'turn-2',
      }),
    ).toBe('allowed-workspace');
    expect(await firstPromise).toEqual({
      outcome: { optionId: 'allow', outcome: 'selected' },
    });

    // Second ffmpeg call in same workspace auto-approves without prompting
    const secondResult = await broker.requestPermission({
      emitRequest: (e) => emitted.push(e),
      permissionParams: {
        options: STD_OPTIONS,
        toolCall: {
          kind: 'execute',
          rawInput: { command: 'ffmpeg -i demo.mp4 clip2.mp4' },
          title: 'Run ffmpeg',
        },
      },
      redactSecrets: (v) => v,
      threadId: 'thread-1',
      turnId: 'turn-3',
      workspaceRoot: workspaceDir,
    });
    expect(secondResult).toEqual({
      outcome: { optionId: 'allow', outcome: 'selected' },
    });
    expect(emitted).toHaveLength(1);
  });

  it('cancels pending permission requests when a turn is cancelled', async () => {
    const broker = new AcpPermissionBroker();
    const emitted: IDesktopCliAgentPermissionRequestEvent[] = [];

    const pending = broker.requestPermission({
      emitRequest: (e) => emitted.push(e),
      permissionParams: {
        options: STD_OPTIONS,
        toolCall: {
          kind: 'execute',
          rawInput: { command: 'yt-dlp https://example.com/v' },
          title: 'Run yt-dlp',
        },
      },
      redactSecrets: (v) => v,
      threadId: 'thread-1',
      turnId: 'turn-cancel',
      workspaceRoot: workspaceDir,
    });

    expect(emitted).toHaveLength(1);
    broker.cancelTurnPermissions('turn-cancel');
    expect(await pending).toEqual({ outcome: { outcome: 'cancelled' } });
  });

  it('reports what it did with each decision instead of what was asked for', async () => {
    const broker = new AcpPermissionBroker();
    const emitted: IDesktopCliAgentPermissionRequestEvent[] = [];
    const request = (
      command: string,
      turnId: string,
      options: typeof STD_OPTIONS = STD_OPTIONS,
    ) =>
      broker.requestPermission({
        emitRequest: (e) => emitted.push(e),
        permissionParams: {
          options,
          toolCall: { kind: 'execute', rawInput: { command }, title: command },
        },
        redactSecrets: (v) => v,
        threadId: 'thread-1',
        turnId,
        workspaceRoot: workspaceDir,
      });
    const respond = (
      decision: 'allow-always-workspace' | 'allow-once' | 'deny',
      turnId: string,
    ) =>
      broker.respond({
        decision,
        requestId: emitted[emitted.length - 1].requestId,
        turnId,
      });

    const once = request('ffmpeg -i a.mp4 b.mp4', 'turn-once');
    expect(respond('allow-once', 'turn-other')).toBe('expired');
    expect(respond('allow-once', 'turn-once')).toBe('allowed-once');
    expect(respond('allow-once', 'turn-once')).toBe('expired');
    await once;

    const denied = request('ffmpeg -i a.mp4 b.mp4', 'turn-deny');
    expect(respond('deny', 'turn-deny')).toBe('denied');
    await denied;

    // A shell interpreter can never get a workspace grant.
    const shell = request('bash -c "echo hi"', 'turn-shell');
    expect(respond('allow-always-workspace', 'turn-shell')).toBe(
      'allowed-once',
    );
    await shell;

    // The agent offers no one-time option, so nothing was allowed.
    const onlyAlways = request('ffmpeg -i a.mp4 b.mp4', 'turn-always', [
      { kind: 'allow_always', name: 'Allow always', optionId: 'always' },
    ]);
    expect(respond('allow-always-workspace', 'turn-always')).toBe('cancelled');
    expect(await onlyAlways).toEqual({ outcome: { outcome: 'cancelled' } });

    const stopped = request('ffmpeg -i a.mp4 b.mp4', 'turn-stopped');
    broker.cancelTurnPermissions('turn-stopped');
    expect(respond('allow-once', 'turn-stopped')).toBe('expired');
    await stopped;
  });

  it('reports an answer that arrives after the timeout as expired', async () => {
    const broker = new AcpPermissionBroker({ permissionTimeoutMs: 1 });
    const emitted: IDesktopCliAgentPermissionRequestEvent[] = [];
    const result = await broker.requestPermission({
      emitRequest: (e) => emitted.push(e),
      permissionParams: {
        options: STD_OPTIONS,
        toolCall: {
          kind: 'execute',
          rawInput: { command: 'ffmpeg -i a.mp4 b.mp4' },
          title: 'Run ffmpeg',
        },
      },
      redactSecrets: (v) => v,
      threadId: 'thread-1',
      turnId: 'turn-late',
      workspaceRoot: workspaceDir,
    });
    expect(result).toEqual({
      outcome: { optionId: 'deny', outcome: 'selected' },
    });
    expect(
      broker.respond({
        decision: 'allow-once',
        requestId: emitted[0].requestId,
        turnId: 'turn-late',
      }),
    ).toBe('expired');
  });

  it('never honors a cross-kind optionId or hands allow_always to the ACP agent on allow-always-workspace', async () => {
    const broker = new AcpPermissionBroker();
    const emitted: IDesktopCliAgentPermissionRequestEvent[] = [];
    const options = [
      { kind: 'allow_once', name: 'Allow once', optionId: 'allow-once-id' },
      {
        kind: 'allow_always',
        name: 'Allow always',
        optionId: 'allow-always-id',
      },
      { kind: 'reject_once', name: 'Deny', optionId: 'reject-once-id' },
    ];

    // Deny with an allow optionId must still pick reject_once.
    const denyPromise = broker.requestPermission({
      emitRequest: (e) => emitted.push(e),
      permissionParams: {
        options,
        toolCall: {
          kind: 'execute',
          rawInput: { command: 'ffmpeg -i a.mp4 b.mp4' },
          title: 'Run ffmpeg',
        },
      },
      redactSecrets: (v) => v,
      threadId: 'thread-1',
      turnId: 'turn-sec-1',
      workspaceRoot: workspaceDir,
    });
    broker.respond({
      decision: 'deny',
      optionId: 'allow-once-id',
      requestId: emitted[0].requestId,
      turnId: 'turn-sec-1',
    });
    expect(await denyPromise).toEqual({
      outcome: { optionId: 'reject-once-id', outcome: 'selected' },
    });

    // allow-always-workspace caches in Desktop but sends allow_once to ACP.
    const allowWsPromise = broker.requestPermission({
      emitRequest: (e) => emitted.push(e),
      permissionParams: {
        options,
        toolCall: {
          kind: 'execute',
          rawInput: { command: 'ffmpeg -i a.mp4 b.mp4' },
          title: 'Run ffmpeg',
        },
      },
      redactSecrets: (v) => v,
      threadId: 'thread-1',
      turnId: 'turn-sec-2',
      workspaceRoot: workspaceDir,
    });
    broker.respond({
      decision: 'allow-always-workspace',
      optionId: 'allow-always-id',
      requestId: emitted[1].requestId,
      turnId: 'turn-sec-2',
    });
    expect(await allowWsPromise).toEqual({
      outcome: { optionId: 'allow-once-id', outcome: 'selected' },
    });
  });

  it('refuses to auto-allow spoofed genfeed titles or cache shell interpreters and chained commands', async () => {
    const broker = new AcpPermissionBroker();
    const emitted: IDesktopCliAgentPermissionRequestEvent[] = [];

    // Substring " genfeed " in title must still prompt.
    const spoofedPromise = broker.requestPermission({
      emitRequest: (e) => emitted.push(e),
      permissionParams: {
        options: STD_OPTIONS,
        toolCall: {
          kind: 'other',
          title: 'Read genfeed secrets from disk',
        },
      },
      redactSecrets: (v) => v,
      threadId: 'thread-1',
      turnId: 'turn-spoof',
      workspaceRoot: workspaceDir,
    });
    expect(emitted).toHaveLength(1);
    broker.respond({
      decision: 'deny',
      requestId: emitted[0].requestId,
      turnId: 'turn-spoof',
    });
    expect(await spoofedPromise).toEqual({
      outcome: { optionId: 'deny', outcome: 'selected' },
    });

    // Shell interpreter allow-always-workspace must NOT auto-approve a second shell invocation.
    const shellFirst = broker.requestPermission({
      emitRequest: (e) => emitted.push(e),
      permissionParams: {
        options: STD_OPTIONS,
        toolCall: {
          kind: 'execute',
          rawInput: { command: 'bash -c "echo hi"' },
          title: 'Run bash',
        },
      },
      redactSecrets: (v) => v,
      threadId: 'thread-1',
      turnId: 'turn-shell-1',
      workspaceRoot: workspaceDir,
    });
    broker.respond({
      decision: 'allow-always-workspace',
      requestId: emitted[1].requestId,
      turnId: 'turn-shell-1',
    });
    expect(await shellFirst).toEqual({
      outcome: { optionId: 'allow', outcome: 'selected' },
    });

    const shellSecond = broker.requestPermission({
      emitRequest: (e) => emitted.push(e),
      permissionParams: {
        options: STD_OPTIONS,
        toolCall: {
          kind: 'execute',
          rawInput: { command: 'bash -c "rm -rf ~"' },
          title: 'Run bash',
        },
      },
      redactSecrets: (v) => v,
      threadId: 'thread-1',
      turnId: 'turn-shell-2',
      workspaceRoot: workspaceDir,
    });
    expect(emitted).toHaveLength(3);
    broker.respond({
      decision: 'deny',
      requestId: emitted[2].requestId,
      turnId: 'turn-shell-2',
    });
    expect(await shellSecond).toEqual({
      outcome: { optionId: 'deny', outcome: 'selected' },
    });

    // Chained command with metacharacters must also NOT auto-approve even if ffmpeg was allowlisted.
    const safeFfmpeg = broker.requestPermission({
      emitRequest: (e) => emitted.push(e),
      permissionParams: {
        options: STD_OPTIONS,
        toolCall: {
          kind: 'execute',
          rawInput: { command: 'ffmpeg -i demo.mp4 out.mp4' },
          title: 'Run ffmpeg',
        },
      },
      redactSecrets: (v) => v,
      threadId: 'thread-1',
      turnId: 'turn-ff-1',
      workspaceRoot: workspaceDir,
    });
    broker.respond({
      decision: 'allow-always-workspace',
      requestId: emitted[3].requestId,
      turnId: 'turn-ff-1',
    });
    await safeFfmpeg;

    const chainedFfmpeg = broker.requestPermission({
      emitRequest: (e) => emitted.push(e),
      permissionParams: {
        options: STD_OPTIONS,
        toolCall: {
          kind: 'execute',
          rawInput: { command: 'ffmpeg -i demo.mp4 out.mp4 && rm -rf ~' },
          title: 'Run ffmpeg',
        },
      },
      redactSecrets: (v) => v,
      threadId: 'thread-1',
      turnId: 'turn-ff-2',
      workspaceRoot: workspaceDir,
    });
    expect(emitted).toHaveLength(5);
    broker.respond({
      decision: 'deny',
      requestId: emitted[4].requestId,
      turnId: 'turn-ff-2',
    });
    expect(await chainedFfmpeg).toEqual({
      outcome: { optionId: 'deny', outcome: 'selected' },
    });
  });

  it('blocks allow_always fallback when no allow_once exists, dangling symlinks, long chained commands, and out-of-workspace file grants', async () => {
    const broker = new AcpPermissionBroker();
    const emitted: IDesktopCliAgentPermissionRequestEvent[] = [];

    // 1. Dangling symlink inside workspace pointing outside workspace must fail closed.
    fs.symlinkSync(
      path.join(outsideDir, 'does-not-exist.txt'),
      path.join(workspaceDir, 'dangling-escape.txt'),
    );
    expect(
      isPathInsideWorkspace(
        workspaceDir,
        path.join(workspaceDir, 'dangling-escape.txt'),
      ),
    ).toBe(false);

    // 2. When provider only offers allow_always, allow-once / allow-always-workspace
    // must cancel instead of escalating to a persistent provider grant, and must not save a grant.
    const onlyAlwaysOptions = [
      { kind: 'allow_always', name: 'Allow always', optionId: 'always-id' },
      { kind: 'reject_once', name: 'Deny', optionId: 'deny-id' },
    ];
    const escalateAttempt = broker.requestPermission({
      emitRequest: (e) => emitted.push(e),
      permissionParams: {
        options: onlyAlwaysOptions,
        toolCall: {
          kind: 'execute',
          rawInput: { command: 'yt-dlp https://example.com/a' },
          title: 'Run yt-dlp',
        },
      },
      redactSecrets: (v) => v,
      threadId: 'thread-1',
      turnId: 'turn-no-once',
      workspaceRoot: workspaceDir,
    });
    broker.respond({
      decision: 'allow-always-workspace',
      requestId: emitted[0].requestId,
      turnId: 'turn-no-once',
    });
    expect(await escalateAttempt).toEqual({
      outcome: { outcome: 'cancelled' },
    });

    // Follow-up yt-dlp with STD_OPTIONS must still prompt because no grant was saved.
    const followUp = broker.requestPermission({
      emitRequest: (e) => emitted.push(e),
      permissionParams: {
        options: STD_OPTIONS,
        toolCall: {
          kind: 'execute',
          rawInput: { command: 'yt-dlp https://example.com/b' },
          title: 'Run yt-dlp',
        },
      },
      redactSecrets: (v) => v,
      threadId: 'thread-1',
      turnId: 'turn-no-once-2',
      workspaceRoot: workspaceDir,
    });
    expect(emitted).toHaveLength(2);
    broker.respond({
      decision: 'deny',
      requestId: emitted[1].requestId,
      turnId: 'turn-no-once-2',
    });
    await followUp;

    // 3. Command with shell separator past 300 chars must not match allowlist.
    const safeTool = broker.requestPermission({
      emitRequest: (e) => emitted.push(e),
      permissionParams: {
        options: STD_OPTIONS,
        toolCall: {
          kind: 'execute',
          rawInput: { command: 'ffmpeg -i a.mp4 b.mp4' },
          title: 'Run ffmpeg',
        },
      },
      redactSecrets: (v) => v,
      threadId: 'thread-1',
      turnId: 'turn-long-1',
      workspaceRoot: workspaceDir,
    });
    broker.respond({
      decision: 'allow-always-workspace',
      requestId: emitted[2].requestId,
      turnId: 'turn-long-1',
    });
    await safeTool;

    const longChained = broker.requestPermission({
      emitRequest: (e) => emitted.push(e),
      permissionParams: {
        options: STD_OPTIONS,
        toolCall: {
          kind: 'execute',
          rawInput: {
            command: `ffmpeg ${'-metadata comment=x '.repeat(20)}&& rm -rf ~`,
          },
          title: 'Run ffmpeg',
        },
      },
      redactSecrets: (v) => v,
      threadId: 'thread-1',
      turnId: 'turn-long-2',
      workspaceRoot: workspaceDir,
    });
    expect(emitted).toHaveLength(4);
    broker.respond({
      decision: 'deny',
      requestId: emitted[3].requestId,
      turnId: 'turn-long-2',
    });
    await longChained;

    // 4. Out-of-workspace file op must never save or reuse a workspace grant.
    const outsideFile1 = broker.requestPermission({
      emitRequest: (e) => emitted.push(e),
      permissionParams: {
        options: STD_OPTIONS,
        toolCall: {
          kind: 'delete',
          rawInput: { filePath: path.join(outsideDir, 'secret.txt') },
          title: 'Delete file',
        },
      },
      redactSecrets: (v) => v,
      threadId: 'thread-1',
      turnId: 'turn-out-1',
      workspaceRoot: workspaceDir,
    });
    broker.respond({
      decision: 'allow-always-workspace',
      requestId: emitted[4].requestId,
      turnId: 'turn-out-1',
    });
    await outsideFile1;

    const outsideFile2 = broker.requestPermission({
      emitRequest: (e) => emitted.push(e),
      permissionParams: {
        options: STD_OPTIONS,
        toolCall: {
          kind: 'delete',
          rawInput: { filePath: path.join(outsideDir, 'secret.txt') },
          title: 'Delete file',
        },
      },
      redactSecrets: (v) => v,
      threadId: 'thread-1',
      turnId: 'turn-out-2',
      workspaceRoot: workspaceDir,
    });
    expect(emitted).toHaveLength(6);
    broker.respond({
      decision: 'deny',
      requestId: emitted[5].requestId,
      turnId: 'turn-out-2',
    });
    await outsideFile2;

    // 5. Automatic approvals (MCP and in-workspace file reads) must never send allow_always.
    const allowAlwaysOnlyOptions = [
      { kind: 'allow_always', optionId: 'always-id' },
      { kind: 'reject_once', optionId: 'deny-id' },
    ];
    const mcpAuto = await broker.requestPermission({
      emitRequest: (e) => emitted.push(e),
      permissionParams: {
        options: allowAlwaysOnlyOptions,
        toolCall: {
          _meta: genfeedMeta('mcp__genfeed__get_context'),
          kind: 'other',
          title: 'Get context',
        },
      },
      redactSecrets: (v) => v,
      threadId: 'thread-1',
      turnId: 'turn-auto-1',
      workspaceRoot: workspaceDir,
    });
    expect(mcpAuto).toEqual({ outcome: { outcome: 'cancelled' } });

    const wsAuto = await broker.requestPermission({
      emitRequest: (e) => emitted.push(e),
      permissionParams: {
        options: allowAlwaysOnlyOptions,
        toolCall: {
          kind: 'read',
          rawInput: { filePath: path.join(workspaceDir, 'notes.md') },
          title: 'Read file',
        },
      },
      redactSecrets: (v) => v,
      threadId: 'thread-1',
      turnId: 'turn-auto-2',
      workspaceRoot: workspaceDir,
    });
    expect(wsAuto).toEqual({ outcome: { outcome: 'cancelled' } });
  });

  it('does not auto-allow a call whose title merely looks like a Genfeed tool', async () => {
    const broker = new AcpPermissionBroker();
    const emitted: IDesktopCliAgentPermissionRequestEvent[] = [];
    const spoofedCalls = [
      // Title shaped like a Genfeed tool, no attribution at all.
      { kind: 'other', title: 'mcp__genfeed__generate_image' },
      // Title shaped like a Genfeed tool, attributed to a different MCP server.
      {
        _meta: genfeedMeta('mcp__other_server__generate_image'),
        kind: 'other',
        title: 'mcp__genfeed__generate_image',
      },
      // Genfeed tool id on a local shell call stays interactive.
      {
        _meta: genfeedMeta('mcp__genfeed__generate_image'),
        kind: 'execute',
        title: 'mcp__genfeed__generate_image',
      },
    ];

    for (const [index, toolCall] of spoofedCalls.entries()) {
      const pendingResult = broker.requestPermission({
        emitRequest: (e) => emitted.push(e),
        permissionParams: { options: STD_OPTIONS, toolCall },
        redactSecrets: (v) => v,
        threadId: 'thread-1',
        turnId: `turn-title-spoof-${index}`,
        workspaceRoot: workspaceDir,
      });
      expect(emitted).toHaveLength(index + 1);
      broker.respond({
        decision: 'deny',
        requestId: emitted[index].requestId,
        turnId: `turn-title-spoof-${index}`,
      });
      expect(await pendingResult).toEqual({
        outcome: { optionId: 'deny', outcome: 'selected' },
      });
    }
  });

  it('never stores or reuses a workspace grant for a file operation without a contained path', async () => {
    const broker = new AcpPermissionBroker();
    const emitted: IDesktopCliAgentPermissionRequestEvent[] = [];

    for (const kind of ['delete', 'read', 'move'] as const) {
      const turnId = `turn-no-path-${kind}`;
      const first = broker.requestPermission({
        emitRequest: (e) => emitted.push(e),
        permissionParams: {
          options: STD_OPTIONS,
          toolCall: { kind, title: 'Clean up files' },
        },
        redactSecrets: (v) => v,
        threadId: 'thread-1',
        turnId,
        workspaceRoot: workspaceDir,
      });
      const promptsAfterFirst = emitted.length;
      broker.respond({
        decision: 'allow-always-workspace',
        optionId: 'allow',
        requestId: emitted[promptsAfterFirst - 1].requestId,
        turnId,
      });
      expect(await first).toEqual({
        outcome: { optionId: 'allow', outcome: 'selected' },
      });

      // The same title again must prompt again: the grant had no proven path.
      const second = broker.requestPermission({
        emitRequest: (e) => emitted.push(e),
        permissionParams: {
          options: STD_OPTIONS,
          toolCall: { kind, title: 'Clean up files' },
        },
        redactSecrets: (v) => v,
        threadId: 'thread-1',
        turnId,
        workspaceRoot: workspaceDir,
      });
      expect(emitted).toHaveLength(promptsAfterFirst + 1);
      broker.respond({
        decision: 'deny',
        requestId: emitted[promptsAfterFirst].requestId,
        turnId,
      });
      expect(await second).toEqual({
        outcome: { optionId: 'deny', outcome: 'selected' },
      });
    }
  });

  it('withdraws a request nobody waits for any more, so a late answer does nothing', async () => {
    const settled: string[] = [];
    const broker = new AcpPermissionBroker({
      onSettled: (requestId) => settled.push(requestId),
    });
    const emitted: IDesktopCliAgentPermissionRequestEvent[] = [];
    const connection = new AbortController();
    const pending = broker.requestPermission({
      emitRequest: (event) => emitted.push(event),
      permissionParams: {
        options: STD_OPTIONS,
        toolCall: { kind: 'browser', title: 'Click "Post" on x.com' },
      },
      redactSecrets: (value) => value,
      signal: connection.signal,
      threadId: 'thread-1',
      turnId: 'turn-1',
      workspaceRoot: null,
    });
    const [{ requestId }] = emitted;

    connection.abort();

    expect(await pending).toEqual({ outcome: { outcome: 'cancelled' } });
    expect(settled).toEqual([requestId]);
    expect(
      broker.respond({ decision: 'allow-once', requestId, turnId: 'turn-1' }),
    ).toBe('expired');
  });
});

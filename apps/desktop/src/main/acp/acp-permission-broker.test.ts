import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IDesktopCliAgentPermissionRequestEvent } from '@genfeedai/contracts/desktop';
import {
  AcpPermissionBroker,
  isPathInsideWorkspace,
} from './acp-permission-broker';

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
        toolCall: { kind: 'other', title: 'mcp__genfeed__generate_image' },
      },
      redactSecrets: (v) => v,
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
    ).toBe(true);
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
      turnId: 'turn-cancel',
      workspaceRoot: workspaceDir,
    });

    expect(emitted).toHaveLength(1);
    broker.cancelTurnPermissions('turn-cancel');
    expect(await pending).toEqual({ outcome: { outcome: 'cancelled' } });
  });
});

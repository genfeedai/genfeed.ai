import { afterEach, describe, expect, it } from 'bun:test';
import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { LocalControlPlaneServer } from '@genfeedai/local-server';
import {
  type DesktopCliAgentCloudClient,
  DesktopCliAgentRuntimeService,
} from './cli-agent-runtime.service';
import { StudioDelegationRunnerService } from './studio-delegation-runner.service';

const HELD = { isHeld: true, isStopRequested: false };

interface FakeSpawnRecord {
  args: string[];
  child: ChildProcess;
  mcpConfigJson: Record<string, unknown> | null;
}

function createFakeProcess(onFinish?: () => void): {
  child: ChildProcess;
  emitStdout: (line: string) => void;
  exit: (code?: number) => void;
} {
  const emitter = new EventEmitter();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const stdin = new PassThrough();
  const child = Object.assign(emitter, {
    exitCode: null as number | null,
    kill: () => {
      child.signalCode = 'SIGTERM';
      stdout.end();
      stderr.end();
      emitter.emit('close', null, 'SIGTERM');
      onFinish?.();
      return true;
    },
    pid: 4242,
    signalCode: null as NodeJS.Signals | null,
    stderr,
    stdin,
    stdout,
  }) as unknown as ChildProcess;

  return {
    child,
    emitStdout: (line) => {
      stdout.write(`${line}\n`);
    },
    exit: (code = 0) => {
      child.exitCode = code;
      stdout.end();
      stderr.end();
      setImmediate(() => {
        emitter.emit('close', code, null);
        onFinish?.();
      });
    },
  };
}

/** The organization each new thread was asked to be created in. */
const threadOrganizations: Array<string | null> = [];

function createFakeCloud(): DesktopCliAgentCloudClient {
  let seq = 0;
  return {
    appendExternalAgentTurn: async (threadId) => ({
      brandId: null,
      externalRuntime: null,
      id: threadId,
      organizationId: null,
      runtimeKey: 'local/claude-cli',
    }),
    createAgentThread: async ({ brandId, organizationId, runtimeKey }) => {
      seq += 1;
      threadOrganizations.push(organizationId ?? null);
      return {
        brandId,
        externalRuntime: null,
        id: `thread_cloud_${seq}`,
        organizationId: null,
        runtimeKey,
      };
    },
    getAgentThread: async (threadId) => ({
      brandId: null,
      externalRuntime: null,
      id: threadId,
      organizationId: `org-of-${threadId}`,
      runtimeKey: 'local/claude-cli',
    }),
    getAgentThreadMessages: async () => [],
    getLocalTurnCards: async () => [],
    releaseLocalTurn: async () => undefined,
    renewLocalTurn: async () => HELD,
    sendLocalTurnBatch: async () => HELD,
    startLocalTurn: async () => ({ deviceId: 'device-1', fence: 1 }),
  };
}

describe('StudioDelegationRunnerService end-to-end', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      await fn?.();
    }
  });

  it('wires /mcp/studio into Claude MCP config, executes delegated specialist turns, streams output, and handles live cancel', async () => {
    const workDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'genfeed-studio-e2e-'),
    );
    cleanups.push(() => fs.rmSync(workDir, { force: true, recursive: true }));

    const controlPlane = new LocalControlPlaneServer({
      databasePath: path.join(workDir, 'studio.sqlite'),
      port: 0,
    });
    const addr = await controlPlane.start();
    cleanups.push(() => controlPlane.stop());

    const spawned: FakeSpawnRecord[] = [];
    const processes: Array<ReturnType<typeof createFakeProcess>> = [];
    const spawnWaiters = new Set<() => void>();
    const waitForSpawnCount = (expected: number): Promise<void> => {
      if (spawned.length >= expected) {
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        const check = (): void => {
          if (spawned.length >= expected) {
            spawnWaiters.delete(check);
            resolve();
          }
        };
        spawnWaiters.add(check);
      });
    };
    const waitForDelegationStatus = (
      id: string,
      status: string,
    ): Promise<void> => {
      if (controlPlane.getDelegation(id)?.status === status) {
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        const unsubscribe = controlPlane.onStateChanged(() => {
          if (controlPlane.getDelegation(id)?.status === status) {
            unsubscribe();
            resolve();
          }
        });
      });
    };

    const runtimeService = new DesktopCliAgentRuntimeService({
      cloud: createFakeCloud(),
      getDevice: async () => ({ deviceName: 'Mac', installKey: 'install-1' }),
      getMcpEndpoint: () => 'https://mcp.genfeed.ai/mcp',
      getSessionToken: () => 'gf_raw_secret_must_never_leak',
      isCommandAvailable: async () => true,
      killProcessTree: (child) => {
        child.kill('SIGTERM');
      },
      localControlPlane: controlPlane,
      spawnProcess: (_cmd, args) => {
        const proc = createFakeProcess();
        processes.push(proc);
        const mcpIndex = args.indexOf('--mcp-config');
        let mcpConfigJson: Record<string, unknown> | null = null;
        if (mcpIndex !== -1 && args[mcpIndex + 1]) {
          try {
            mcpConfigJson = JSON.parse(
              fs.readFileSync(args[mcpIndex + 1], 'utf8'),
            ) as Record<string, unknown>;
          } catch {
            mcpConfigJson = null;
          }
        }
        spawned.push({ args, child: proc.child, mcpConfigJson });
        for (const notify of spawnWaiters) {
          notify();
        }
        return proc.child;
      },
      workDir,
    });
    cleanups.push(() => runtimeService.dispose());

    const runner = new StudioDelegationRunnerService({
      cliAgentRuntime: runtimeService,
      localControlPlane: controlPlane,
    });
    cleanups.push(() => runner.dispose());

    // 1. Start a lead turn and verify both `genfeed` and `genfeed_studio` MCP servers are configured.
    await runtimeService.startTurn(
      {
        brandId: 'brand-owner',
        prompt: 'Plan YouTube thumbnails',
        runtimeKey: 'local/claude-cli',
        turnId: 'turn_lead_1234',
      },
      () => undefined,
    );

    expect(spawned).toHaveLength(1);
    const mcpServers = (
      spawned[0].mcpConfigJson as {
        mcpServers: Record<
          string,
          { headers: Record<string, string>; url: string }
        >;
      }
    ).mcpServers;
    expect(mcpServers.genfeed.url).toBe(addr.mcpGatewayUrl);
    expect(mcpServers.genfeed_studio.url).toBe(addr.studioMcpUrl);
    expect(mcpServers.genfeed_studio.headers.Authorization).toMatch(
      /^Bearer gfl_/,
    );
    expect(JSON.stringify(spawned[0].mcpConfigJson)).not.toContain(
      'gf_raw_secret_must_never_leak',
    );
    expect(spawned[0].args.join(' ')).toContain('mcp__genfeed_studio');

    // 2. Simulate the lead agent calling `delegate_content_task` on `/mcp/studio`.
    const turnBearer = mcpServers.genfeed_studio.headers.Authorization;
    const delegateRes = await fetch(addr.studioMcpUrl, {
      body: JSON.stringify({
        id: 1,
        jsonrpc: '2.0',
        method: 'tools/call',
        params: {
          arguments: {
            brief: 'Produce 3 bold thumbnail concepts.',
            role: 'visual_thumbnail',
            title: 'YouTube Thumbnails',
          },
          name: 'delegate_content_task',
        },
      }),
      headers: {
        authorization: turnBearer,
        'content-type': 'application/json',
      },
      method: 'POST',
    });
    expect(delegateRes.status).toBe(200);

    // Wait for the runner to spawn the specialist child process.
    await waitForSpawnCount(2);
    expect(spawned).toHaveLength(2);
    expect(spawned[1].args.join(' ')).toContain('Thumbnail');

    const delegations = controlPlane.listDelegations();
    expect(delegations).toHaveLength(1);
    const taskId = delegations[0].taskId;
    expect(delegations[0].status).toBe('working');
    expect(delegations[0].brandId).toBe('brand-owner');

    // The specialist works in the organization of the thread that asked.
    expect(threadOrganizations.slice(0, 2)).toEqual([
      null,
      'org-of-thread_cloud_1',
    ]);

    // Emit streaming text + completion from the specialist child process.
    const specialistProc = processes[1];
    const completedPromise = waitForDelegationStatus(taskId, 'completed');
    specialistProc.emitStdout(
      JSON.stringify({
        event: {
          delta: { text: '3 thumbnail concepts ready.', type: 'text_delta' },
          type: 'content_block_delta',
        },
        type: 'stream_event',
      }),
    );
    specialistProc.emitStdout(
      JSON.stringify({
        is_error: false,
        result: '3 thumbnail concepts ready.',
        session_id: 'sess-spec-1',
        subtype: 'success',
        type: 'result',
      }),
    );
    specialistProc.exit(0);

    await completedPromise;
    expect(controlPlane.getDelegation(taskId)?.childThreadId).toBe(
      'thread_cloud_2',
    );
    expect(controlPlane.getThreadLineage('thread_cloud_2').parentThreadId).toBe(
      'thread_cloud_1',
    );
    expect(controlPlane.getDelegation(taskId)?.status).toBe('completed');
    expect(controlPlane.getDelegation(taskId)?.summary).toContain(
      '3 thumbnail concepts ready.',
    );

    // 3. Verify cancelling a running delegation cancels its active child process.
    const thirdSpawned = waitForSpawnCount(3);
    const second = controlPlane.delegateTask({
      brief: 'Draft 5 X hooks',
      parentThreadId: 'thread_cloud_1',
      role: 'social_copywriter',
      runtimeKey: 'local/claude-cli',
      title: 'Launch Hooks',
    });
    await thirdSpawned;
    expect(spawned).toHaveLength(3);

    controlPlane.cancelDelegation(second.taskId);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(controlPlane.getDelegation(second.taskId)?.status).toBe('cancelled');
    expect(processes[2].child.signalCode).toBe('SIGTERM');

    // 4. Verify local_video_finisher fails fast when workspaceFolder is missing.
    const missingFolder = controlPlane.delegateTask({
      brandId: 'brand-1',
      brief: 'Cut 5 vertical Shorts from episode.mp4',
      parentThreadId: 'thread_cloud_1',
      role: 'local_video_finisher',
      runtimeKey: 'local/claude-cli',
      title: 'Episode Shorts',
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(controlPlane.getDelegation(missingFolder.taskId)?.status).toBe(
      'failed',
    );
    expect(controlPlane.getDelegation(missingFolder.taskId)?.summary).toContain(
      'requires an approved workspaceFolder',
    );

    // Cleanly close lead process.
    processes[0].exit(0);
  });
});

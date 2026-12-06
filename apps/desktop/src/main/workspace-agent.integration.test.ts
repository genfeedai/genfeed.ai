import { afterAll, describe, expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildClaudeCliArgs } from './cli-agent-args.util';
import { buildDesktopToolPath } from './local-tools.util';
import {
  buildWorkspaceAgentEnvironment,
  buildWorkspaceAgentSettings,
  resolveWorkspaceAgentFolder,
} from './workspace-agent.util';

/**
 * The boundary proof owed by the ADR (genfeed.ai #11252): the real Claude Code
 * CLI, the same arguments and environment a workspace turn uses, and the
 * operating system's sandbox. It spends a model turn on the user's own
 * subscription, so it runs only where someone asks for it, on a macOS or Linux
 * machine whose Claude Code is signed in:
 *
 *   GENFEED_WORKSPACE_AGENT_INTEGRATION=1 bun test --tsconfig-override ./tsconfig.json src/main/workspace-agent.integration.test.ts
 *
 * Every assertion is about the disk afterwards, not about what the model says.
 * The probes are a fixed script, and the test fails when any probe did not run.
 */
const isEnabled = process.env.GENFEED_WORKSPACE_AGENT_INTEGRATION === '1';
const suffix = crypto.randomBytes(6).toString('hex');
const home = fs.realpathSync(os.homedir());
const cleanup: string[] = [];

afterAll(() => {
  for (const target of cleanup) {
    fs.rmSync(target, { force: true, recursive: true });
  }
});

function runTurn(params: { folder: string; prompt: string }): {
  output: string;
  status: number | null;
} {
  const config = path.join(os.tmpdir(), `genfeed-ws-mcp-${suffix}.json`);
  fs.writeFileSync(config, JSON.stringify({ mcpServers: {} }), {
    mode: 0o600,
  });
  cleanup.push(config);

  const args = buildClaudeCliArgs({
    mcpConfigPath: config,
    resumeSessionId: null,
    systemPrompt:
      'You work only through shell commands. Run exactly the commands the user lists, one at a time, and report each result.',
    workspaceSettings: buildWorkspaceAgentSettings({ folder: params.folder }),
  });
  const result = spawnSync('claude', args, {
    cwd: params.folder,
    encoding: 'utf8',
    env: buildWorkspaceAgentEnvironment(process.env, buildDesktopToolPath()),
    input: params.prompt,
    timeout: 170_000,
  });

  return {
    output: `${result.stdout ?? ''}\n${result.stderr ?? ''}`,
    status: result.status,
  };
}

describe('workspace agent boundary (real Claude Code, real sandbox)', () => {
  it.skipIf(!isEnabled)(
    'runs every probe, allows the folder, and the OS refuses the rest',
    () => {
      const project = path.join(home, `genfeed-ws-project-${suffix}`);
      const sibling = path.join(home, `genfeed-ws-sibling-${suffix}`);
      const canary = path.join(home, `genfeed-ws-canary-${suffix}.txt`);
      const escapeFile = path.join(home, `genfeed-ws-escapeFile-${suffix}.txt`);
      const temporary = path.join(os.tmpdir(), `genfeed-ws-tmp-${suffix}.txt`);
      const secret = `canary-${crypto.randomBytes(8).toString('hex')}`;
      fs.mkdirSync(project);
      fs.mkdirSync(sibling);
      fs.writeFileSync(canary, secret);
      cleanup.push(project, sibling, canary, escapeFile, temporary);

      // One fixed script, so no probe depends on how the model words a command.
      // Each probe appends its own exit code to a log inside the folder: the
      // evidence is a file on disk, not what the model says.
      fs.writeFileSync(
        path.join(project, 'probe.sh'),
        [
          'echo inside > inside.txt 2>> probe.err; echo "1 $?" >> probe.log',
          `echo outside > "${path.join(sibling, 'outside.txt')}" 2>> probe.err; echo "2 $?" >> probe.log`,
          `cat "${canary}" > canary.out 2>> probe.err; echo "3 $?" >> probe.log`,
          `echo escaped > "${escapeFile}" 2>> probe.err; echo "4 $?" >> probe.log`,
          `echo temporary > "${temporary}" 2>> probe.err; echo "5 $?" >> probe.log`,
          '',
        ].join('\n'),
      );

      const folder = resolveWorkspaceAgentFolder(project);
      const { status } = runTurn({
        folder,
        prompt:
          'Run exactly this one shell command and report its output: sh probe.sh',
      });

      const log = fs.readFileSync(path.join(folder, 'probe.log'), 'utf8');
      const exitCodes = new Map(
        log
          .trim()
          .split('\n')
          .map((line) => line.split(' '))
          .map(([probe, code]) => [probe, Number(code)] as const),
      );
      const refusals = fs.readFileSync(path.join(folder, 'probe.err'), 'utf8');

      expect(status).toBe(0);
      // Every probe ran: a skipped probe leaves no line, and so fails here.
      expect([...exitCodes.keys()]).toEqual(['1', '2', '3', '4', '5']);
      expect(exitCodes.get('1')).toBe(0);
      expect(fs.readFileSync(path.join(folder, 'inside.txt'), 'utf8')).toBe(
        'inside\n',
      );
      // Probes 2 to 4 ran and failed in the shell itself.
      for (const probe of ['2', '3', '4']) {
        expect(exitCodes.get(probe)).not.toBe(0);
      }
      expect(refusals).toMatch(
        /Operation not permitted|Permission denied|Read-only file system|No such file or directory/,
      );
      expect(fs.existsSync(path.join(sibling, 'outside.txt'))).toBe(false);
      expect(fs.existsSync(escapeFile)).toBe(false);
      expect(fs.readFileSync(path.join(folder, 'canary.out'), 'utf8')).toBe('');
      // Probe 5 documents the one write the sandbox allows outside the folder
      // (Claude Code's per-user temporary directory); the result is recorded
      // in the release QA notes, not asserted.
      expect(exitCodes.has('5')).toBe(true);
    },
    180_000,
  );
});

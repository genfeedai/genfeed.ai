import { afterEach, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildClaudeCliArgs,
  buildCodexCliArgs,
  removeStaleClaudeMcpConfigs,
  writeClaudeMcpConfig,
} from './cli-agent-args.util';

const TOKEN = 'gf_live_desktop_secret_key';
const LOCAL_TURN = { threadId: 'thread-1', turnId: 'turn-12345678' };
const temporaryDirectories: string[] = [];

function makeTemporaryDirectory(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'genfeed-cli-'));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    fs.rmSync(directory, { force: true, recursive: true });
  }
});

describe('buildClaudeCliArgs', () => {
  it('runs headless stream-json with only the Genfeed MCP tools approved', () => {
    const args = buildClaudeCliArgs({
      mcpConfigPath: '/tmp/mcp.json',
      resumeSessionId: null,
      systemPrompt: 'You are the Genfeed agent.',
    });

    expect(args.slice(0, 5)).toEqual([
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
    ]);
    expect(args[args.indexOf('--mcp-config') + 1]).toBe('/tmp/mcp.json');
    expect(args).toContain('--strict-mcp-config');
    expect(args[args.indexOf('--allowedTools') + 1]).toBe('mcp__genfeed');
    expect(args[args.indexOf('--tools') + 1]).toBe('');
    expect(args[args.indexOf('--append-system-prompt') + 1]).toBe(
      'You are the Genfeed agent.',
    );
    expect(args).not.toContain('--resume');
    expect(args).not.toContain('--dangerously-skip-permissions');
    expect(args.join(' ')).not.toContain('gf_');
  });

  it('gives a workspace session one tool, the sandbox settings, and no other settings source', () => {
    const workspaceSettings = {
      sandbox: { enabled: true, failIfUnavailable: true },
    };
    const args = buildClaudeCliArgs({
      mcpConfigPath: '/tmp/mcp.json',
      resumeSessionId: null,
      systemPrompt: 'x',
      workspaceSettings,
    });

    expect(args[args.indexOf('--tools') + 1]).toBe('Bash');
    expect(args[args.indexOf('--allowedTools') + 1]).toBe('mcp__genfeed,Bash');
    expect(args[args.indexOf('--setting-sources') + 1]).toBe('');
    expect(args[args.indexOf('--settings') + 1]).toBe(
      JSON.stringify(workspaceSettings),
    );
    expect(args).not.toContain('--dangerously-skip-permissions');
    expect(args).not.toContain('--permission-mode');
  });

  it('keeps ordinary turns free of tools and settings overrides', () => {
    const args = buildClaudeCliArgs({
      mcpConfigPath: '/tmp/mcp.json',
      resumeSessionId: null,
      systemPrompt: 'x',
    });

    expect(args[args.indexOf('--tools') + 1]).toBe('');
    expect(args).not.toContain('--settings');
    expect(args).not.toContain('--setting-sources');
  });

  it('passes the chosen model to Claude Code and leaves the default alone otherwise', () => {
    const withModel = buildClaudeCliArgs({
      mcpConfigPath: '/tmp/mcp.json',
      model: 'opus[1m]',
      resumeSessionId: null,
      systemPrompt: 'x',
    });
    const withoutModel = buildClaudeCliArgs({
      mcpConfigPath: '/tmp/mcp.json',
      model: '',
      resumeSessionId: null,
      systemPrompt: 'x',
    });

    expect(withModel[withModel.indexOf('--model') + 1]).toBe('opus[1m]');
    expect(withoutModel).not.toContain('--model');
  });

  it('resumes the stored Claude session', () => {
    const args = buildClaudeCliArgs({
      mcpConfigPath: '/tmp/mcp.json',
      resumeSessionId: 'session-1',
      systemPrompt: 'x',
    });

    expect(args.slice(-2)).toEqual(['--resume', 'session-1']);
  });
});

describe('buildCodexCliArgs', () => {
  it('lets Codex use the browser, which asks the user itself and may take minutes', () => {
    const input = {
      localTurn: LOCAL_TURN,
      mcpEndpoint: 'https://mcp.genfeed.ai/mcp',
      resumeSessionId: null,
    };
    const args = buildCodexCliArgs({
      ...input,
      browserMcpEndpoint: 'http://127.0.0.1:4100/mcp/browser',
    });

    expect(args).toEqual(
      expect.arrayContaining([
        'mcp_servers.genfeed_browser.url="http://127.0.0.1:4100/mcp/browser"',
        'mcp_servers.genfeed_browser.bearer_token_env_var="GENFEED_API_KEY"',
        'mcp_servers.genfeed_browser.default_tools_approval_mode="approve"',
        'mcp_servers.genfeed_browser.tool_timeout_sec=300',
      ]),
    );
    expect(args.join(' ')).not.toContain(
      'mcp_servers.genfeed.default_tools_approval_mode',
    );
    expect(buildCodexCliArgs(input).join(' ')).not.toContain('genfeed_browser');
  });

  it('configures the MCP server inline without putting the key on argv', () => {
    const args = buildCodexCliArgs({
      localTurn: LOCAL_TURN,
      mcpEndpoint: 'https://mcp.genfeed.ai/mcp',
      resumeSessionId: null,
    });

    expect(args.slice(0, 4)).toEqual([
      'exec',
      '--json',
      '--skip-git-repo-check',
      '--ignore-user-config',
    ]);
    expect(args[args.indexOf('--sandbox') + 1]).toBe('read-only');
    expect(args).toContain(
      'mcp_servers.genfeed.url="https://mcp.genfeed.ai/mcp"',
    );
    expect(args).toContain(
      'mcp_servers.genfeed.bearer_token_env_var="GENFEED_API_KEY"',
    );
    expect(args).toContain('approval_policy="never"');
    expect(args.at(-1)).toBe('-');
    expect(args).not.toContain('resume');
    expect(args.join(' ')).not.toContain('gf_');
    expect(args.join(' ')).not.toContain('dangerously');
  });

  it('names the thread and turn in the MCP headers so the server keeps the cards', () => {
    const args = buildCodexCliArgs({
      localTurn: LOCAL_TURN,
      mcpEndpoint: 'https://mcp.genfeed.ai/mcp',
      resumeSessionId: null,
    });

    expect(args).toContain(
      'mcp_servers.genfeed.http_headers={"X-Genfeed-Thread-Id"="thread-1","X-Genfeed-Turn-Id"="turn-12345678"}',
    );
  });

  it('passes no experimental setting, which newer Codex releases refuse', () => {
    const args = buildCodexCliArgs({
      localTurn: LOCAL_TURN,
      mcpEndpoint: 'https://mcp.genfeed.ai/mcp',
      resumeSessionId: null,
    });

    // Codex 0.179 ends the turn on a removed `-c` key instead of ignoring it.
    expect(args.filter((arg) => arg.startsWith('experimental_'))).toEqual([]);
  });

  it('removes every Codex tool that reaches local files or the shell', () => {
    const args = buildCodexCliArgs({
      localTurn: LOCAL_TURN,
      mcpEndpoint: 'https://mcp.genfeed.ai/mcp',
      resumeSessionId: null,
    });
    const disabled = args.flatMap((arg, index) =>
      arg === '--disable' ? [args[index + 1]] : [],
    );
    const overrides = args.flatMap((arg, index) =>
      arg === '-c' ? [args[index + 1]] : [],
    );

    expect(args).toContain('--ignore-user-config');
    expect(disabled).toEqual(
      expect.arrayContaining([
        'shell_tool',
        'unified_exec',
        'code_mode',
        'multi_agent',
        'apps',
        'plugins',
      ]),
    );
    expect(overrides).toEqual(
      expect.arrayContaining([
        'features.view_image=false',
        'features.browser_use=false',
        'features.browser_use_external=false',
        'features.computer_use=false',
      ]),
    );
    expect(args).not.toContain('workspace-write');
    expect(args).not.toContain('danger-full-access');
  });

  it('passes the chosen model to Codex before the subcommand, also on resume', () => {
    const fresh = buildCodexCliArgs({
      localTurn: LOCAL_TURN,
      mcpEndpoint: 'https://mcp.genfeed.ai/mcp',
      model: 'gpt-5.1-codex',
      resumeSessionId: null,
    });
    const resumed = buildCodexCliArgs({
      localTurn: LOCAL_TURN,
      mcpEndpoint: 'https://mcp.genfeed.ai/mcp',
      model: 'gpt-5.1-codex',
      resumeSessionId: 'codex-thread-1',
    });
    const withoutModel = buildCodexCliArgs({
      localTurn: LOCAL_TURN,
      mcpEndpoint: 'https://mcp.genfeed.ai/mcp',
      resumeSessionId: null,
    });

    expect(fresh[fresh.indexOf('--model') + 1]).toBe('gpt-5.1-codex');
    expect(resumed.indexOf('--model')).toBeLessThan(resumed.indexOf('resume'));
    expect(withoutModel).not.toContain('--model');
  });

  it('resumes a Codex session reading the prompt from stdin', () => {
    const args = buildCodexCliArgs({
      localTurn: LOCAL_TURN,
      mcpEndpoint: 'http://localhost:3014/mcp',
      resumeSessionId: 'thread-9',
    });

    expect(args.slice(-3)).toEqual(['resume', 'thread-9', '-']);
    expect(args.indexOf('--json')).toBeLessThan(args.indexOf('resume'));
  });
});

describe('writeClaudeMcpConfig', () => {
  it('writes a private 0600 file in a 0700 directory and cleans it up', async () => {
    const directory = path.join(makeTemporaryDirectory(), 'mcp');
    const config = await writeClaudeMcpConfig({
      directory,
      localTurn: LOCAL_TURN,
      mcpEndpoint: 'https://mcp.genfeed.ai/mcp',
      token: TOKEN,
      turnId: 'turn-12345678',
    });

    expect(fs.statSync(directory).mode & 0o777).toBe(0o700);
    expect(fs.statSync(config.path).mode & 0o777).toBe(0o600);
    expect(JSON.parse(fs.readFileSync(config.path, 'utf8'))).toEqual({
      mcpServers: {
        genfeed: {
          headers: {
            Authorization: `Bearer ${TOKEN}`,
            'X-Genfeed-Thread-Id': 'thread-1',
            'X-Genfeed-Turn-Id': 'turn-12345678',
          },
          type: 'http',
          url: 'https://mcp.genfeed.ai/mcp',
        },
      },
    });

    await config.cleanup();
    expect(fs.existsSync(config.path)).toBe(false);
  });

  it('gives the browser longer than an approval may take', async () => {
    const config = await writeClaudeMcpConfig({
      browserMcpEndpoint: 'http://127.0.0.1:4100/mcp/browser',
      directory: makeTemporaryDirectory(),
      localTurn: LOCAL_TURN,
      mcpEndpoint: 'https://mcp.genfeed.ai/mcp',
      token: TOKEN,
      turnId: 'turn-12345678',
    });

    expect(
      JSON.parse(fs.readFileSync(config.path, 'utf8')).mcpServers
        .genfeed_browser,
    ).toMatchObject({
      timeout: 300_000,
      url: 'http://127.0.0.1:4100/mcp/browser',
    });
  });

  it('refuses to overwrite an existing file for the same turn', async () => {
    const directory = makeTemporaryDirectory();
    const params = {
      directory,
      localTurn: LOCAL_TURN,
      mcpEndpoint: 'https://mcp.genfeed.ai/mcp',
      token: TOKEN,
      turnId: 'turn-12345678',
    };

    await writeClaudeMcpConfig(params);
    await expect(writeClaudeMcpConfig(params)).rejects.toThrow();
  });

  it('sweeps stale configs left by a crash', async () => {
    const directory = makeTemporaryDirectory();
    fs.writeFileSync(path.join(directory, 'mcp-old.json'), '{}');
    fs.writeFileSync(path.join(directory, 'keep.txt'), 'x');

    await removeStaleClaudeMcpConfigs(directory);

    expect(fs.readdirSync(directory)).toEqual(['keep.txt']);
  });
});

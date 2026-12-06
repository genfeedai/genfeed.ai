import { beforeEach, describe, expect, it } from 'bun:test';
import {
  buildDesktopToolPath,
  CODEX_UPGRADE_MESSAGE,
  clearDesktopLocalToolsCache,
  type DesktopLocalToolRunner,
  detectDesktopLocalTools,
  isDesktopCodexAgentRuntimeSupported,
  LOCAL_TOOL_PROBE_TIMEOUT_MS,
} from './local-tools.util';

function fakeRunner(result: { ok: boolean; stdout?: string }): {
  calls: Array<{ args: readonly string[]; command: string; timeout: number }>;
  runner: DesktopLocalToolRunner;
} {
  const calls: Array<{
    args: readonly string[];
    command: string;
    timeout: number;
  }> = [];
  const runner: DesktopLocalToolRunner = async (command, args, options) => {
    calls.push({ args, command, timeout: options.timeout });
    return { ok: result.ok, stdout: result.stdout ?? '' };
  };
  return { calls, runner };
}

describe('detectDesktopLocalTools', () => {
  beforeEach(() => {
    clearDesktopLocalToolsCache();
  });

  it('reports Claude, Codex, and Grok when those CLIs are on PATH', async () => {
    const readiness = await detectDesktopLocalTools({
      isCodexAgentRuntimeSupported: async () => true,
      isCommandAvailable: async (command) =>
        ['claude', 'codex', 'grok'].includes(command),
    });

    expect(readiness).toEqual({
      antigravity: false,
      anyDetected: true,
      claude: true,
      codex: true,
      detected: ['claude', 'codex', 'grok'],
      grok: true,
      opencode: false,
      runtimes: [
        {
          installed: false,
          runtimeKey: 'local/antigravity-cli',
          transport: 'acp',
        },
        {
          installed: true,
          runtimeKey: 'local/claude-cli',
          transport: 'cli-stream',
        },
        {
          installed: true,
          runtimeKey: 'local/codex-cli',
          transport: 'cli-stream',
        },
        {
          installed: false,
          runtimeKey: 'local/opencode-cli',
          transport: 'acp',
        },
      ],
      upgradesRequired: [],
    });
  });

  it('detects Antigravity, OpenCode, and native ACP transports for Claude and Codex', async () => {
    const readiness = await detectDesktopLocalTools({
      isCodexAgentRuntimeSupported: async () => false,
      isCommandAvailable: async (command) =>
        ['agy', 'opencode', 'claude-agent-acp', 'codex-acp'].includes(command),
    });

    expect(readiness).toEqual({
      antigravity: true,
      anyDetected: true,
      claude: true,
      codex: true,
      detected: ['antigravity', 'claude', 'codex', 'opencode'],
      grok: false,
      opencode: true,
      runtimes: [
        {
          installed: true,
          runtimeKey: 'local/antigravity-cli',
          transport: 'acp',
        },
        {
          installed: true,
          runtimeKey: 'local/claude-cli',
          transport: 'acp',
        },
        {
          installed: true,
          runtimeKey: 'local/codex-cli',
          transport: 'acp',
        },
        {
          installed: true,
          runtimeKey: 'local/opencode-cli',
          transport: 'acp',
        },
      ],
      upgradesRequired: [],
    });
  });

  it('reports an empty local-tool set when no CLI is installed', async () => {
    let isCodexProbed = false;
    const readiness = await detectDesktopLocalTools({
      isCodexAgentRuntimeSupported: async () => {
        isCodexProbed = true;
        return true;
      },
      isCommandAvailable: async () => false,
    });

    expect(readiness).toEqual({
      antigravity: false,
      anyDetected: false,
      claude: false,
      codex: false,
      detected: [],
      grok: false,
      opencode: false,
      runtimes: [
        {
          installed: false,
          runtimeKey: 'local/antigravity-cli',
          transport: 'acp',
        },
        {
          installed: false,
          runtimeKey: 'local/claude-cli',
          transport: 'cli-stream',
        },
        {
          installed: false,
          runtimeKey: 'local/codex-cli',
          transport: 'cli-stream',
        },
        {
          installed: false,
          runtimeKey: 'local/opencode-cli',
          transport: 'acp',
        },
      ],
      upgradesRequired: [],
    });
    expect(isCodexProbed).toBe(false);
  });

  it('keeps a Codex CLI without the isolation flags not ready, with an upgrade step', async () => {
    const readiness = await detectDesktopLocalTools({
      isCodexAgentRuntimeSupported: async () => false,
      isCommandAvailable: async (command) => command === 'codex',
    });

    expect(readiness).toEqual({
      antigravity: false,
      anyDetected: false,
      claude: false,
      codex: false,
      detected: [],
      grok: false,
      opencode: false,
      runtimes: [
        {
          installed: false,
          runtimeKey: 'local/antigravity-cli',
          transport: 'acp',
        },
        {
          installed: false,
          runtimeKey: 'local/claude-cli',
          transport: 'cli-stream',
        },
        {
          installed: false,
          runtimeKey: 'local/codex-cli',
          transport: 'cli-stream',
        },
        {
          installed: false,
          runtimeKey: 'local/opencode-cli',
          transport: 'acp',
        },
      ],
      upgradesRequired: [{ key: 'codex', message: CODEX_UPGRADE_MESSAGE }],
    });
    expect(CODEX_UPGRADE_MESSAGE).toContain(
      'npm install -g @openai/codex@latest',
    );
  });

  it('caches probe results within TTL and refreshes on expiry or forceRefresh', async () => {
    let currentTime = 1_000;
    let available = new Set<string>(['claude']);

    const first = await detectDesktopLocalTools({
      isCodexAgentRuntimeSupported: async () => true,
      isCommandAvailable: async (command) => available.has(command),
      now: () => currentTime,
      ttlMs: 5_000,
    });
    expect(first.detected).toEqual(['claude']);

    available = new Set<string>(['claude', 'grok']);
    const cached = await detectDesktopLocalTools({
      isCodexAgentRuntimeSupported: async () => true,
      isCommandAvailable: async (command) => available.has(command),
      now: () => currentTime,
      ttlMs: 5_000,
    });
    expect(cached.detected).toEqual(['claude']);

    const forced = await detectDesktopLocalTools({
      forceRefresh: true,
      isCodexAgentRuntimeSupported: async () => true,
      isCommandAvailable: async (command) => available.has(command),
      now: () => currentTime,
      ttlMs: 5_000,
    });
    expect(forced.detected).toEqual(['claude', 'grok']);

    available = new Set<string>([]);
    currentTime += 6_000;
    const afterExpiry = await detectDesktopLocalTools({
      isCodexAgentRuntimeSupported: async () => true,
      isCommandAvailable: async (command) => available.has(command),
      now: () => currentTime,
      ttlMs: 5_000,
    });
    expect(afterExpiry.detected).toEqual([]);
  });
});

describe('isDesktopCodexAgentRuntimeSupported', () => {
  it('accepts a Codex CLI whose exec help lists --ignore-user-config with a 4s timeout', async () => {
    const { calls, runner } = fakeRunner({
      ok: true,
      stdout:
        '      --ignore-user-config\n          Do not load `$CODEX_HOME/config.toml`',
    });

    expect(await isDesktopCodexAgentRuntimeSupported(runner)).toBe(true);
    expect(calls).toEqual([
      {
        args: ['exec', '--help'],
        command: 'codex',
        timeout: LOCAL_TOOL_PROBE_TIMEOUT_MS,
      },
    ]);
  });

  it('rejects an older Codex CLI (0.114.0) that lacks the flag', async () => {
    const { runner } = fakeRunner({
      ok: true,
      stdout:
        'Run Codex non-interactively\n      --skip-git-repo-check\n      --json\n',
    });

    expect(await isDesktopCodexAgentRuntimeSupported(runner)).toBe(false);
  });

  it('rejects a Codex CLI whose help fails to run', async () => {
    expect(
      await isDesktopCodexAgentRuntimeSupported(
        fakeRunner({ ok: false }).runner,
      ),
    ).toBe(false);
  });
});

describe('buildDesktopToolPath', () => {
  it('places user-installed CLI bin dirs and Homebrew ahead of macOS GUI system PATH', () => {
    const result = buildDesktopToolPath('/usr/bin:/bin:/usr/sbin:/sbin', {
      homeDir: '/Users/creator',
      platform: 'darwin',
    });
    const entries = result.split(':');

    expect(entries).toContain('/Users/creator/.local/bin');
    expect(entries).toContain('/Users/creator/.bun/bin');
    expect(entries).toContain('/opt/homebrew/bin');
    expect(entries.indexOf('/Users/creator/.local/bin')).toBeLessThan(
      entries.indexOf('/usr/bin'),
    );
    expect(entries.indexOf('/opt/homebrew/bin')).toBeLessThan(
      entries.indexOf('/usr/bin'),
    );
    expect(new Set(entries).size).toBe(entries.length);
  });

  it('preserves custom existing PATH entries ahead of fallback dirs without duplicates', () => {
    const result = buildDesktopToolPath(
      '/Users/creator/.nvm/versions/node/v22/bin:/opt/homebrew/bin:/usr/bin',
      {
        homeDir: '/Users/creator',
        platform: 'darwin',
      },
    );
    const entries = result.split(':');

    expect(entries[0]).toBe('/Users/creator/.nvm/versions/node/v22/bin');
    expect(
      entries.filter((entry) => entry === '/opt/homebrew/bin'),
    ).toHaveLength(1);
  });

  it('uses semicolons on Windows and does not inject POSIX prefixes', () => {
    const result = buildDesktopToolPath(
      'C:\\Users\\creator\\AppData\\Roaming\\npm;C:\\Windows\\System32;C:\\Windows\\System32',
      {
        homeDir: 'C:\\Users\\creator',
        platform: 'win32',
      },
    );

    expect(result).toBe(
      'C:\\Users\\creator\\AppData\\Roaming\\npm;C:\\Windows\\System32',
    );
  });
});

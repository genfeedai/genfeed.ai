import { beforeEach, describe, expect, it } from 'bun:test';
import {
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
      anyDetected: true,
      claude: true,
      codex: true,
      detected: ['claude', 'codex', 'grok'],
      grok: true,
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
      anyDetected: false,
      claude: false,
      codex: false,
      detected: [],
      grok: false,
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
      anyDetected: false,
      claude: false,
      codex: false,
      detected: [],
      grok: false,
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

import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { AGENT_EXTERNAL_RUNTIME_KEYS } from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import type {
  IDesktopLocalRuntimeStatus,
  IDesktopLocalToolUpgrade,
} from '@genfeedai/contracts/desktop';
import {
  CODEX_IGNORE_USER_CONFIG_FLAG,
  CODEX_UPGRADE_COMMAND,
} from './cli-agent-runtime.constants';

export interface DesktopLocalToolReadiness {
  antigravity: boolean;
  anyDetected: boolean;
  claude: boolean;
  codex: boolean;
  detected: string[];
  grok: boolean;
  opencode: boolean;
  runtimes: IDesktopLocalRuntimeStatus[];
  upgradesRequired: IDesktopLocalToolUpgrade[];
}

interface DesktopLocalToolCommandResult {
  ok: boolean;
  stdout: string;
}

export type DesktopLocalToolRunner = (
  command: string,
  args: readonly string[],
  options: { env: NodeJS.ProcessEnv; timeout: number },
) => Promise<DesktopLocalToolCommandResult>;

interface DetectDesktopLocalToolsOptions {
  forceRefresh?: boolean;
  isCodexAgentRuntimeSupported?: () => Promise<boolean>;
  isCommandAvailable?: (command: string) => Promise<boolean>;
  now?: () => number;
  ttlMs?: number;
}

export const LOCAL_TOOL_PROBE_TIMEOUT_MS = 4_000;
const LOCAL_TOOLS_CACHE_TTL_MS = 30_000;

export const CODEX_UPGRADE_MESSAGE = `This Codex CLI is too old to run Genfeed agent turns. Update it with \`${CODEX_UPGRADE_COMMAND}\`, then restart Genfeed Desktop.`;

const DESKTOP_LOCAL_TOOL_COMMANDS = [
  { command: 'agy', key: 'antigravity' },
  { command: 'claude', key: 'claude' },
  { command: 'codex', key: 'codex' },
  { command: 'opencode', key: 'opencode' },
  { command: 'grok', key: 'grok' },
] as const;

const POSIX_BREW_AND_LOCAL_PATHS = ['/opt/homebrew/bin', '/usr/local/bin'];
const POSIX_SYSTEM_PATHS = ['/usr/bin', '/bin', '/usr/sbin', '/sbin'];
const POSIX_SYSTEM_PATH_SET = new Set(POSIX_SYSTEM_PATHS);

const POSIX_USER_BIN_SEGMENTS = [
  ['.local', 'bin'],
  ['.bun', 'bin'],
  ['.volta', 'bin'],
  ['.npm-global', 'bin'],
  ['.opencode', 'bin'],
  ['.cargo', 'bin'],
] as const;

export interface BuildDesktopToolPathOptions {
  homeDir?: string;
  platform?: NodeJS.Platform;
}

/**
 * GUI-launched apps on macOS inherit a minimal PATH (`/usr/bin:/bin:...`), so
 * user-installed CLIs (`~/.local/bin` for Claude Code, Homebrew, Bun/Volta/npm
 * globals) are placed ahead of system directories while preserving any custom
 * entries already in `existingPath`.
 */
export function buildDesktopToolPath(
  existingPath: string | undefined = process.env.PATH,
  options: BuildDesktopToolPathOptions = {},
): string {
  const platform = options.platform ?? process.platform;
  const delimiter = platform === 'win32' ? ';' : ':';
  const existingEntries = (existingPath ?? '').split(delimiter).filter(Boolean);

  if (platform === 'win32') {
    return [...new Set(existingEntries)].join(delimiter);
  }

  const homeDir = options.homeDir ?? os.homedir();
  const userBinPaths = homeDir
    ? POSIX_USER_BIN_SEGMENTS.map((segments) =>
        path.posix.join(homeDir, ...segments),
      )
    : [];
  const customExistingEntries = existingEntries.filter(
    (entry) => !POSIX_SYSTEM_PATH_SET.has(entry),
  );

  return [
    ...new Set([
      ...customExistingEntries,
      ...userBinPaths,
      ...POSIX_BREW_AND_LOCAL_PATHS,
      ...POSIX_SYSTEM_PATHS,
    ]),
  ].join(delimiter);
}

function runDesktopLocalToolCommand(
  command: string,
  args: readonly string[],
  options: { env: NodeJS.ProcessEnv; timeout: number },
): Promise<DesktopLocalToolCommandResult> {
  return new Promise((resolve) => {
    execFile(
      command,
      [...args],
      {
        encoding: 'utf8',
        env: options.env,
        timeout: options.timeout,
      },
      (error, stdout) => {
        if (error) {
          resolve({ ok: false, stdout: '' });
          return;
        }

        resolve({
          ok: true,
          stdout: typeof stdout === 'string' ? stdout : String(stdout ?? ''),
        });
      },
    );
  });
}

export async function isDesktopLocalToolCommandAvailable(
  command: string,
  runCommand: DesktopLocalToolRunner = runDesktopLocalToolCommand,
): Promise<boolean> {
  const result = await runCommand(command, ['--version'], {
    env: {
      ...process.env,
      PATH: buildDesktopToolPath(),
    },
    timeout: LOCAL_TOOL_PROBE_TIMEOUT_MS,
  });

  return result.ok;
}

/**
 * Genfeed agent turns run `codex exec` with flags that isolate it from the
 * user's own Codex config. Older CLIs reject them during argument parsing, so
 * the installed CLI must advertise them before Codex counts as ready.
 */
export async function isDesktopCodexAgentRuntimeSupported(
  runCommand: DesktopLocalToolRunner = runDesktopLocalToolCommand,
): Promise<boolean> {
  const result = await runCommand('codex', ['exec', '--help'], {
    env: {
      ...process.env,
      PATH: buildDesktopToolPath(),
    },
    timeout: LOCAL_TOOL_PROBE_TIMEOUT_MS,
  });

  if (!result.ok) {
    return false;
  }

  return result.stdout.includes(CODEX_IGNORE_USER_CONFIG_FLAG);
}

let cachedLocalTools: {
  expiresAt: number;
  value: DesktopLocalToolReadiness;
} | null = null;
let inFlightLocalTools: Promise<DesktopLocalToolReadiness> | null = null;

export function clearDesktopLocalToolsCache(): void {
  cachedLocalTools = null;
  inFlightLocalTools = null;
}

async function probeDesktopLocalTools(
  isCommandAvailable: (command: string) => Promise<boolean>,
  isCodexAgentRuntimeSupportedFn: () => Promise<boolean>,
): Promise<DesktopLocalToolReadiness> {
  const [
    antigravity,
    isClaudeInstalled,
    hasClaudeAcp,
    isCodexInstalled,
    hasCodexAcp,
    opencode,
    grok,
  ] = await Promise.all([
    isCommandAvailable('agy'),
    isCommandAvailable('claude'),
    isCommandAvailable('claude-agent-acp'),
    isCommandAvailable('codex'),
    isCommandAvailable('codex-acp'),
    isCommandAvailable('opencode'),
    isCommandAvailable('grok'),
  ]);
  const claude = hasClaudeAcp || isClaudeInstalled;
  const codex =
    hasCodexAcp ||
    (isCodexInstalled && (await isCodexAgentRuntimeSupportedFn()));
  const detected = DESKTOP_LOCAL_TOOL_COMMANDS.flatMap(({ key }) => {
    if (key === 'antigravity' && antigravity) return [key];
    if (key === 'claude' && claude) return [key];
    if (key === 'codex' && codex) return [key];
    if (key === 'opencode' && opencode) return [key];
    if (key === 'grok' && grok) return [key];
    return [];
  });

  const runtimes: IDesktopLocalRuntimeStatus[] = [
    {
      installed: antigravity,
      runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
      transport: 'acp',
    },
    {
      installed: claude,
      runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.CLAUDE_CLI,
      transport: hasClaudeAcp ? 'acp' : 'cli-stream',
    },
    {
      installed: codex,
      runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.CODEX_CLI,
      transport: hasCodexAcp ? 'acp' : 'cli-stream',
    },
    {
      installed: opencode,
      runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.OPENCODE_CLI,
      transport: 'acp',
    },
  ];

  return {
    antigravity,
    anyDetected: detected.length > 0,
    claude,
    codex,
    detected,
    grok,
    opencode,
    runtimes,
    upgradesRequired:
      isCodexInstalled && !codex
        ? [{ key: 'codex', message: CODEX_UPGRADE_MESSAGE }]
        : [],
  };
}

export async function detectDesktopLocalTools(
  options: DetectDesktopLocalToolsOptions = {},
): Promise<DesktopLocalToolReadiness> {
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? LOCAL_TOOLS_CACHE_TTL_MS;
  const isCommandAvailable =
    options.isCommandAvailable ?? isDesktopLocalToolCommandAvailable;
  const isCodexSupported =
    options.isCodexAgentRuntimeSupported ?? isDesktopCodexAgentRuntimeSupported;

  if (!options.forceRefresh) {
    if (cachedLocalTools && now() < cachedLocalTools.expiresAt) {
      return cachedLocalTools.value;
    }

    if (inFlightLocalTools) {
      return inFlightLocalTools;
    }
  }

  const probePromise = probeDesktopLocalTools(
    isCommandAvailable,
    isCodexSupported,
  ).then((result) => {
    cachedLocalTools = {
      expiresAt: now() + ttlMs,
      value: result,
    };
    return result;
  });

  inFlightLocalTools = probePromise;

  try {
    return await probePromise;
  } finally {
    if (inFlightLocalTools === probePromise) {
      inFlightLocalTools = null;
    }
  }
}

import { execFile } from 'node:child_process';
import type { IDesktopLocalToolUpgrade } from '@genfeedai/contracts/desktop';
import {
  CODEX_IGNORE_USER_CONFIG_FLAG,
  CODEX_UPGRADE_COMMAND,
} from './cli-agent-runtime.constants';

export interface DesktopLocalToolReadiness {
  anyDetected: boolean;
  claude: boolean;
  codex: boolean;
  detected: string[];
  grok: boolean;
  upgradesRequired: IDesktopLocalToolUpgrade[];
}

export interface DesktopLocalToolCommandResult {
  ok: boolean;
  stdout: string;
}

export type DesktopLocalToolRunner = (
  command: string,
  args: readonly string[],
  options: { env: NodeJS.ProcessEnv; timeout: number },
) => Promise<DesktopLocalToolCommandResult>;

export interface DetectDesktopLocalToolsOptions {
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
  { command: 'claude', key: 'claude' },
  { command: 'codex', key: 'codex' },
  { command: 'grok', key: 'grok' },
] as const;

const COMMAND_PATH_PREFIXES = [
  '/opt/homebrew/bin',
  '/usr/local/bin',
  '/usr/bin',
  '/bin',
];

/**
 * GUI-launched apps on macOS inherit a minimal PATH, so user-installed CLIs
 * (Homebrew, npm globals) are prepended the same way for detection and runs.
 */
export function buildDesktopToolPath(
  existingPath: string | undefined = process.env.PATH,
): string {
  return [
    ...COMMAND_PATH_PREFIXES,
    ...(existingPath ?? '').split(':').filter(Boolean),
  ].join(':');
}

export function runDesktopLocalToolCommand(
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

async function isDesktopLocalToolCommandAvailable(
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
  const [claude, isCodexInstalled, grok] = await Promise.all([
    isCommandAvailable('claude'),
    isCommandAvailable('codex'),
    isCommandAvailable('grok'),
  ]);
  const codex = isCodexInstalled && (await isCodexAgentRuntimeSupportedFn());
  const detected = DESKTOP_LOCAL_TOOL_COMMANDS.flatMap(({ key }) => {
    if (key === 'claude' && claude) return [key];
    if (key === 'codex' && codex) return [key];
    if (key === 'grok' && grok) return [key];
    return [];
  });

  return {
    anyDetected: detected.length > 0,
    claude,
    codex,
    detected,
    grok,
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

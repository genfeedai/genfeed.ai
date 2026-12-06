import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GENFEED_MCP_SERVER_NAME } from './cli-agent-runtime.constants';

/**
 * A workspace agent session lets the user's own Claude Code run shell commands
 * in one project folder. The folder is enforced by the operating system
 * (Claude Code's Seatbelt / bubblewrap sandbox), never by a prompt or by a
 * permission rule the model could talk its way around. The session does not
 * start when the sandbox cannot be enforced.
 */
export class WorkspaceAgentError extends Error {}

/** Claude Code's command sandbox exists on macOS and Linux (including WSL2). */
const SUPPORTED_PLATFORMS: readonly NodeJS.Platform[] = ['darwin', 'linux'];

/** Folders inside the home directory that hold credentials or app state. */
const HOME_RESERVED_NAMES = new Set(['Library', 'AppData', 'Applications']);

/** Genfeed's own CLI install (`~/.genfeedai/cli`): binaries only, no credentials. */
const WORKSPACE_AGENT_CLI_PREFIX_SEGMENTS = ['.genfeedai', 'cli'];

/** Variables that carry no credential and that a shell tool needs to work. */
const ENV_ALLOWLIST = new Set([
  'HOME',
  'LANG',
  'LOGNAME',
  'SHELL',
  'TERM',
  'TMPDIR',
  'TZ',
  'USER',
  '__CF_USER_TEXT_ENCODING',
]);
const ENV_ALLOWLIST_PREFIXES = ['LC_'];
/** Proxy and CA settings keep a corporate network working. */
const ENV_NETWORK_ALLOWLIST = new Set([
  'HTTPS_PROXY',
  'HTTP_PROXY',
  'NODE_EXTRA_CA_CERTS',
  'NO_PROXY',
  'SSL_CERT_FILE',
  'https_proxy',
  'http_proxy',
  'no_proxy',
]);
/** Credentials in a proxy value, with or without a scheme (`user:pw@host`). */
const URL_USERINFO_PATTERN = /^(?:[A-Za-z][A-Za-z0-9+.-]*:\/\/)?[^/?#]*@/;

/** Claude Code reads these in a sandbox path as a glob, which widens the folder. */
const GLOB_CHARACTERS = /[*?[\]]/;

/** Desktop's own project folders live here; each one inside it is a project. */
const DESKTOP_PROJECTS_SEGMENTS = ['.genfeedai', 'projects'];

export function isWorkspaceAgentPlatformSupported(
  platform: NodeJS.Platform = process.platform,
): boolean {
  return SUPPORTED_PLATFORMS.includes(platform);
}

export interface ResolveWorkspaceFolderOptions {
  homeDir?: string;
  /** Extra directories a workspace may never be (or contain), e.g. userData. */
  protectedDirs?: readonly string[];
}

function isSameOrInside(candidate: string, root: string): boolean {
  const relative = path.relative(root, candidate);
  const isParentTraversal =
    relative === '..' || relative.startsWith(`..${path.sep}`);
  return relative === '' || (!isParentTraversal && !path.isAbsolute(relative));
}

/**
 * Returns the real path of a folder that is safe to hand to an agent, or
 * throws. The folder must exist, be a directory, and must not be the file
 * system root, the home directory, a parent of it, a credential or app-state
 * directory inside it, or anything Genfeed protects.
 */
export function resolveWorkspaceAgentFolder(
  value: unknown,
  options: ResolveWorkspaceFolderOptions = {},
): string {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
    throw new WorkspaceAgentError('Choose a project folder first.');
  }
  if (!path.isAbsolute(value)) {
    throw new WorkspaceAgentError(
      'The project folder must be an absolute path.',
    );
  }

  let folder: string;
  try {
    folder = fs.realpathSync(value);
    if (!fs.statSync(folder).isDirectory()) {
      throw new Error('not a directory');
    }
  } catch {
    throw new WorkspaceAgentError(
      'The project folder does not exist or is not a folder.',
    );
  }

  if (GLOB_CHARACTERS.test(folder)) {
    throw new WorkspaceAgentError(
      'The project folder path contains *, ?, [ or ]. Rename the folder or pick another one.',
    );
  }

  const homeDir = fs.realpathSync(options.homeDir ?? os.homedir());

  if (isSameOrInside(homeDir, folder)) {
    throw new WorkspaceAgentError(
      'Pick a project folder inside your home folder, not your home folder or a folder that contains it.',
    );
  }
  // The sandbox hides the home folder, so only folders inside it are confined.
  if (!isSameOrInside(folder, homeDir)) {
    throw new WorkspaceAgentError(
      'Pick a project folder inside your home folder.',
    );
  }

  const [first = ''] = path.relative(homeDir, folder).split(path.sep);
  const projectsHome = path.join(homeDir, ...DESKTOP_PROJECTS_SEGMENTS);
  const isDesktopProject =
    folder !== projectsHome && isSameOrInside(folder, projectsHome);
  if (
    !isDesktopProject &&
    (first.startsWith('.') || HOME_RESERVED_NAMES.has(first))
  ) {
    throw new WorkspaceAgentError(
      'That folder holds settings or credentials. Pick a regular project folder.',
    );
  }

  for (const protectedDir of options.protectedDirs ?? []) {
    let realProtected: string;
    try {
      realProtected = fs.realpathSync(protectedDir);
    } catch {
      continue;
    }
    if (
      isSameOrInside(folder, realProtected) ||
      isSameOrInside(realProtected, folder)
    ) {
      throw new WorkspaceAgentError(
        'That folder is used by Genfeed Desktop itself. Pick a project folder.',
      );
    }
  }

  return folder;
}

/**
 * A file a workspace turn made, as a real path inside one of the approved
 * folders. Refused for anything else, including a link that leads out.
 */
export function resolveWorkspaceAgentPath(
  value: unknown,
  approvedFolders: readonly string[],
): string {
  if (
    typeof value !== 'string' ||
    !path.isAbsolute(value) ||
    value.includes('\0')
  ) {
    throw new WorkspaceAgentError('That is not a path in a project folder.');
  }

  let real: string;
  try {
    real = fs.realpathSync(value);
  } catch {
    throw new WorkspaceAgentError('That file no longer exists.');
  }

  if (!approvedFolders.some((folder) => isSameOrInside(real, folder))) {
    throw new WorkspaceAgentError('That is not in an approved project folder.');
  }

  return real;
}

/**
 * Claude Code settings for a workspace session. They are passed on the
 * command line with every other settings source switched off, so a project
 * folder cannot bring its own hooks or permission rules, and a user setting
 * cannot add commands that run outside the sandbox.
 *
 * - `failIfUnavailable`: no sandbox, no session.
 * - `allowUnsandboxedCommands: false`: the model cannot ask to leave it.
 * - writes are limited to the folder (plus the per-user temporary directory
 *   that Claude Code's sandbox always allows); the home directory is
 *   unreadable except for the folder and Genfeed's own CLI install. Reads
 *   outside the home directory are not blocked.
 */
export function buildWorkspaceAgentSettings(params: {
  folder: string;
  homeDir?: string;
}): Record<string, unknown> {
  const homeDir = fs.realpathSync(params.homeDir ?? os.homedir());

  return {
    sandbox: {
      allowUnsandboxedCommands: false,
      enabled: true,
      failIfUnavailable: true,
      filesystem: {
        allowRead: [
          params.folder,
          path.join(homeDir, ...WORKSPACE_AGENT_CLI_PREFIX_SEGMENTS),
        ],
        allowWrite: [params.folder],
        denyRead: [homeDir],
      },
    },
  };
}

/**
 * The environment of a workspace session. Shell tools inherit it, so it holds
 * no API key, token, or cloud credential: only what a command needs to run.
 * Claude Code finds its own sign-in in its config directory or the keychain.
 */
export function buildWorkspaceAgentEnvironment(
  source: NodeJS.ProcessEnv,
  pathValue: string,
): Record<string, string> {
  const environment: Record<string, string> = { PATH: pathValue };

  for (const [key, value] of Object.entries(source)) {
    if (typeof value !== 'string' || key === 'PATH') {
      continue;
    }
    const isAllowed =
      ENV_ALLOWLIST.has(key) ||
      ENV_ALLOWLIST_PREFIXES.some((prefix) => key.startsWith(prefix));
    const isNetwork =
      ENV_NETWORK_ALLOWLIST.has(key) && !URL_USERINFO_PATTERN.test(value);
    if (isAllowed || isNetwork) {
      environment[key] = value;
    }
  }

  return environment;
}

export interface WorkspaceAgentPromptContext {
  folder: string;
}

/** Replaces the "no files or shell" rule of ordinary turns. */
export function buildWorkspaceAgentPromptRule(
  context: WorkspaceAgentPromptContext,
): string {
  return [
    `You can run shell commands in one project folder on this computer: ${context.folder}.`,
    'Work only inside it, and use it for files you read, edit, or create. Writes outside it fail (apart from temporary files), and reads of the home folder outside it fail. Do not try to get around these limits, and tell the user plainly when a task needs something outside the folder.',
    'Give every shell command a short description of what it does, in plain words. When you finish a file the user will want, such as an exported video, name its full path in your reply.',
    `Use the \`${GENFEED_MCP_SERVER_NAME}\` MCP tools for Genfeed itself; do not look for Genfeed keys or settings on this computer.`,
  ].join(' ');
}

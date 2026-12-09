import fs from 'node:fs';
import path from 'node:path';
import {
  AGENT_LOCAL_TURN_THREAD_HEADER,
  AGENT_LOCAL_TURN_TURN_HEADER,
} from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import {
  CODEX_IGNORE_USER_CONFIG_FLAG,
  GENFEED_MCP_SERVER_NAME,
  GENFEED_MCP_TOKEN_ENV_VAR,
  GENFEED_STUDIO_MCP_SERVER_NAME,
} from './cli-agent-runtime.constants';

/** The only built-in Claude Code tool a workspace session gets. */
const CLAUDE_WORKSPACE_TOOL = 'Bash';

export interface ClaudeCliArgsInput {
  /** Include the loopback `genfeed_studio` MCP server in pre-approved tools. */
  hasStudioMcp?: boolean;
  mcpConfigPath: string;
  /** A model the user's Claude Code can run; omitted, the CLI decides. */
  model?: string | null;
  resumeSessionId: string | null;
  systemPrompt: string;
  /**
   * A workspace session: settings JSON that sandboxes the shell to one
   * folder. Omitted, the turn has no built-in tools at all.
   */
  workspaceSettings?: Record<string, unknown>;
}

/**
 * `claude -p` reading the prompt from stdin. Built-in tools are removed
 * (`--tools ""`), only the Genfeed MCP server is loaded, and only its tools
 * are pre-approved. Nothing here bypasses permissions.
 *
 * A workspace session keeps exactly one built-in tool, `Bash`, and runs it
 * under the sandbox described by `workspaceSettings`. File reads and edits go
 * through that shell rather than Claude Code's file tools, because the file
 * tools are limited by permission rules while the shell is limited by the
 * operating system. Every other settings source is off so neither the folder
 * nor the user's own settings can widen the sandbox.
 */
export function buildClaudeCliArgs(input: ClaudeCliArgsInput): string[] {
  const workspace = input.workspaceSettings;
  const allowedTools = [
    `mcp__${GENFEED_MCP_SERVER_NAME}`,
    ...(input.hasStudioMcp ? [`mcp__${GENFEED_STUDIO_MCP_SERVER_NAME}`] : []),
    ...(workspace ? [CLAUDE_WORKSPACE_TOOL] : []),
  ].join(',');

  return [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--mcp-config',
    input.mcpConfigPath,
    '--strict-mcp-config',
    '--allowedTools',
    allowedTools,
    '--tools',
    workspace ? CLAUDE_WORKSPACE_TOOL : '',
    ...(workspace
      ? ['--setting-sources', '', '--settings', JSON.stringify(workspace)]
      : []),
    '--append-system-prompt',
    input.systemPrompt,
    ...(input.model ? ['--model', input.model] : []),
    ...(input.resumeSessionId ? ['--resume', input.resumeSessionId] : []),
  ];
}

/** The thread and turn the Genfeed MCP calls of one local turn belong to. */
export interface LocalTurnIds {
  threadId: string;
  turnId: string;
}

function localTurnHeaders(localTurn: LocalTurnIds): Record<string, string> {
  return {
    [AGENT_LOCAL_TURN_THREAD_HEADER]: localTurn.threadId,
    [AGENT_LOCAL_TURN_TURN_HEADER]: localTurn.turnId,
  };
}

export interface CodexCliArgsInput {
  localTurn: LocalTurnIds;
  mcpEndpoint: string;
  /** A model the user's Codex can run; omitted, the CLI decides. */
  model?: string | null;
  resumeSessionId: string | null;
  /** Optional loopback `/mcp/studio` endpoint for specialist delegation tools. */
  studioMcpEndpoint?: string | null;
}

/** TOML basic string; JSON string escaping is a valid subset for URLs. */
function toTomlString(value: string): string {
  return JSON.stringify(value);
}

/**
 * Codex features that reach this computer. `--disable` fails closed on an
 * unknown name, so it carries the features every supported release has.
 */
const CODEX_DISABLED_FEATURES = [
  'shell_tool',
  'unified_exec',
  'code_mode',
  'multi_agent',
  'apps',
  'plugins',
] as const;

/**
 * Newer local-access features. `-c` overrides tolerate releases that predate
 * them, so these stay off wherever they exist without breaking older CLIs.
 */
const CODEX_DISABLED_FEATURE_OVERRIDES = [
  'features.view_image=false',
  'features.browser_use=false',
  'features.browser_use_external=false',
  'features.computer_use=false',
] as const;

/**
 * `codex exec --json` reading the prompt from stdin (`-`). Codex only reaches
 * Genfeed: `--ignore-user-config` drops the user's own MCP servers, plugins,
 * and hooks, and the shell, code, image, browser, and computer tools are
 * disabled, so a prompt cannot read local files into the model context. The
 * Genfeed MCP server is configured inline with `-c` and authenticates through
 * an env var holding the `gf_` key, so no credential is written to disk. The
 * sandbox stays read-only and approvals never escalate, which also rejects
 * `apply_patch` writes.
 */
export function buildCodexCliArgs(input: CodexCliArgsInput): string[] {
  const server = `mcp_servers.${GENFEED_MCP_SERVER_NAME}`;
  const headersToml = `{${Object.entries(localTurnHeaders(input.localTurn))
    .map(([name, value]) => `${toTomlString(name)}=${toTomlString(value)}`)
    .join(',')}}`;
  const studioServer = `mcp_servers.${GENFEED_STUDIO_MCP_SERVER_NAME}`;
  const options = [
    'exec',
    '--json',
    '--skip-git-repo-check',
    CODEX_IGNORE_USER_CONFIG_FLAG,
    ...(input.model ? ['--model', input.model] : []),
    '--sandbox',
    'read-only',
    ...CODEX_DISABLED_FEATURES.flatMap((feature) => ['--disable', feature]),
    ...CODEX_DISABLED_FEATURE_OVERRIDES.flatMap((override) => ['-c', override]),
    '-c',
    'approval_policy="never"',
    '-c',
    `${server}.url=${toTomlString(input.mcpEndpoint)}`,
    '-c',
    `${server}.bearer_token_env_var=${toTomlString(GENFEED_MCP_TOKEN_ENV_VAR)}`,
    // The server keeps the cards of each tool call for this thread and turn.
    '-c',
    `${server}.http_headers=${headersToml}`,
    ...(input.studioMcpEndpoint
      ? [
          '-c',
          `${studioServer}.url=${toTomlString(input.studioMcpEndpoint)}`,
          '-c',
          `${studioServer}.bearer_token_env_var=${toTomlString(GENFEED_MCP_TOKEN_ENV_VAR)}`,
          '-c',
          `${studioServer}.http_headers=${headersToml}`,
        ]
      : []),
    // Codex releases before native Streamable HTTP support need the rmcp client.
    '-c',
    'experimental_use_rmcp_client=true',
  ];

  return input.resumeSessionId
    ? [...options, 'resume', input.resumeSessionId, '-']
    : [...options, '-'];
}

export interface ClaudeMcpConfigFile {
  cleanup: () => Promise<void>;
  path: string;
}

/**
 * Claude Code reads MCP headers from a config file. The file holds the `gf_`
 * key, so it lives in a private (0700) directory, is written 0600, and is
 * removed as soon as the turn ends.
 */
export async function writeClaudeMcpConfig(params: {
  directory: string;
  localTurn: LocalTurnIds;
  mcpEndpoint: string;
  studioMcpEndpoint?: string | null;
  token: string;
  turnId: string;
}): Promise<ClaudeMcpConfigFile> {
  await fs.promises.mkdir(params.directory, { mode: 0o700, recursive: true });
  await fs.promises.chmod(params.directory, 0o700);

  const filePath = path.join(params.directory, `mcp-${params.turnId}.json`);
  const headers = {
    Authorization: `Bearer ${params.token}`,
    ...localTurnHeaders(params.localTurn),
  };
  const config = {
    mcpServers: {
      [GENFEED_MCP_SERVER_NAME]: {
        headers,
        type: 'http',
        url: params.mcpEndpoint,
      },
      ...(params.studioMcpEndpoint
        ? {
            [GENFEED_STUDIO_MCP_SERVER_NAME]: {
              headers,
              type: 'http',
              url: params.studioMcpEndpoint,
            },
          }
        : {}),
    },
  };

  await fs.promises.writeFile(filePath, JSON.stringify(config), {
    encoding: 'utf8',
    flag: 'wx',
    mode: 0o600,
  });
  await fs.promises.chmod(filePath, 0o600);

  return {
    cleanup: () => fs.promises.rm(filePath, { force: true }),
    path: filePath,
  };
}

/** Removes MCP config files left behind by a crash of a previous run. */
export async function removeStaleClaudeMcpConfigs(
  directory: string,
): Promise<void> {
  let entries: string[];
  try {
    entries = await fs.promises.readdir(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return;
    }
    throw error;
  }

  await Promise.all(
    entries
      .filter((entry) => entry.startsWith('mcp-') && entry.endsWith('.json'))
      .map((entry) =>
        fs.promises.rm(path.join(directory, entry), { force: true }),
      ),
  );
}

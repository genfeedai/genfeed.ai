import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import {
  isRecord,
  readNonEmptyStringOrNull,
} from '@genfeedai/contracts/constants/type-guards.constant';
import type { IDesktopCliAgentModelOption } from '@genfeedai/contracts/desktop';
import {
  DESKTOP_CLI_AGENT_MODEL_PATTERN,
  type DesktopCliStreamProvider,
} from './cli-agent-runtime.constants';

const MODEL_LIST_CACHE_TTL_MS = 5 * 60_000;
const MODEL_LIST_TIMEOUT_MS = 15_000;
const MODEL_LIST_MAX_OUTPUT_LENGTH = 8 * 1024 * 1024;
/** Claude Code's own "let the CLI decide" row; the picker already has one. */
const CLAUDE_DEFAULT_MODEL_ID = 'default';

interface CliModelListCommand {
  args: readonly string[];
  command: string;
  parse: (output: string) => IDesktopCliAgentModelOption[];
  stdin: string;
}

function toModelOption(
  id: unknown,
  label: unknown,
  description: unknown,
): IDesktopCliAgentModelOption | null {
  // A name a turn would refuse must not be offered.
  if (typeof id !== 'string' || !DESKTOP_CLI_AGENT_MODEL_PATTERN.test(id)) {
    return null;
  }
  const details = readNonEmptyStringOrNull(description);
  return {
    ...(details ? { description: details } : {}),
    id,
    label: readNonEmptyStringOrNull(label) ?? id,
  };
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

/**
 * Reads the models from Claude Code's `initialize` reply. The same reply
 * describes the signed-in account, which is dropped here.
 */
function parseClaudeModelList(output: string): IDesktopCliAgentModelOption[] {
  for (const line of output.split('\n')) {
    const record = parseJson(line);
    if (!isRecord(record) || record.type !== 'control_response') {
      continue;
    }
    const envelope = isRecord(record.response) ? record.response : null;
    const reply = isRecord(envelope?.response) ? envelope.response : null;
    const models = Array.isArray(reply?.models) ? reply.models : [];
    return models
      .filter(isRecord)
      .filter((model) => model.value !== CLAUDE_DEFAULT_MODEL_ID)
      .flatMap(
        (model) =>
          toModelOption(model.value, model.displayName, model.description) ??
          [],
      );
  }
  return [];
}

/** Reads `codex debug models`, without the models Codex keeps internal. */
function parseCodexModelList(output: string): IDesktopCliAgentModelOption[] {
  const catalog = parseJson(output);
  const models =
    isRecord(catalog) && Array.isArray(catalog.models) ? catalog.models : [];
  return models
    .filter(isRecord)
    .filter((model) => model.visibility === 'list')
    .flatMap(
      (model) =>
        toModelOption(model.slug, model.display_name, model.description) ?? [],
    );
}

/** Neither command sends a message to a model, so listing costs nothing. */
const MODEL_LIST_COMMANDS: Record<
  DesktopCliStreamProvider,
  CliModelListCommand
> = {
  claude: {
    args: [
      '-p',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--verbose',
      '--strict-mcp-config',
      '--tools',
      '',
      '--setting-sources',
      '',
      '--no-session-persistence',
    ],
    command: 'claude',
    parse: parseClaudeModelList,
    stdin: `${JSON.stringify({
      request: { subtype: 'initialize' },
      request_id: 'genfeed-models',
      type: 'control_request',
    })}\n`,
  },
  codex: {
    args: ['debug', 'models'],
    command: 'codex',
    parse: parseCodexModelList,
    stdin: '',
  },
};

export interface CliAgentModelCatalogOptions {
  killProcessTree: (child: ChildProcess) => void;
  now?: () => number;
  spawnProcess: (
    command: string,
    args: string[],
    options: SpawnOptions,
  ) => ChildProcess;
  timeoutMs?: number;
  workspaceDir: string;
}

/**
 * The models the installed Claude Code and Codex say they can run. A CLI that
 * is missing, too old or slow reports none, which leaves its own default.
 */
export class CliAgentModelCatalog {
  private readonly cache = new Map<
    DesktopCliStreamProvider,
    { expiresAt: number; models: Promise<IDesktopCliAgentModelOption[]> }
  >();
  private readonly now: () => number;
  private readonly runningAborts = new Set<() => void>();

  constructor(private readonly options: CliAgentModelCatalogOptions) {
    this.now = options.now ?? Date.now;
  }

  async list(
    provider: DesktopCliStreamProvider,
    environment: NodeJS.ProcessEnv,
    forceRefresh = false,
  ): Promise<IDesktopCliAgentModelOption[]> {
    const cached = this.cache.get(provider);
    if (cached && !forceRefresh && cached.expiresAt > this.now()) {
      return cached.models;
    }

    const { args, command, parse, stdin } = MODEL_LIST_COMMANDS[provider];
    const entry = {
      expiresAt: this.now() + MODEL_LIST_CACHE_TTL_MS,
      models: this.run(command, args, stdin, environment).then(parse),
    };
    this.cache.set(provider, entry);
    const models = await entry.models;
    // An empty list is a failure (signed out, offline): ask again next time.
    if (models.length === 0 && this.cache.get(provider) === entry) {
      this.cache.delete(provider);
    }
    return models;
  }

  /** Stops the listings still running; each settles with no models. */
  disposeAll(): void {
    for (const abort of [...this.runningAborts]) {
      abort();
    }
    // A later request must not join a listing that was just stopped.
    this.cache.clear();
  }

  /** Resolves with stdout, or with nothing when the CLI did not succeed. */
  private run(
    command: string,
    args: readonly string[],
    stdin: string,
    environment: NodeJS.ProcessEnv,
  ): Promise<string> {
    return new Promise((resolve) => {
      let child: ChildProcess;
      try {
        child = this.options.spawnProcess(command, [...args], {
          cwd: this.options.workspaceDir,
          detached: process.platform !== 'win32',
          env: environment,
          stdio: ['pipe', 'pipe', 'ignore'],
          windowsHide: true,
        });
      } catch {
        resolve('');
        return;
      }

      const decoder = new StringDecoder('utf8');
      let output = '';
      const settle = (result: string): void => {
        clearTimeout(timer);
        this.runningAborts.delete(abort);
        resolve(result);
      };
      const abort = (): void => {
        settle('');
        this.options.killProcessTree(child);
      };
      const timer = setTimeout(
        abort,
        this.options.timeoutMs ?? MODEL_LIST_TIMEOUT_MS,
      );
      this.runningAborts.add(abort);

      child.stdout?.on('data', (chunk: Buffer) => {
        output += decoder.write(chunk);
        if (output.length > MODEL_LIST_MAX_OUTPUT_LENGTH) {
          output = '';
          abort();
        }
      });
      child.once('error', () => settle(''));
      child.once('close', (code) => settle(code === 0 ? output : ''));
      // A CLI that exits before reading its input closes the pipe.
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(stdin);
    });
  }
}

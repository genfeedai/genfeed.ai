import { type SpawnSyncReturns, spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';

/** Keep child processes below the 300s Vitest timeout on each contract. */
export const CONTRACT_CHILD_TIMEOUT_MS = 270_000;
const KILL_GRACE_MS = 5_000;

type ContractProcessResult = Pick<
  SpawnSyncReturns<string>,
  'error' | 'signal' | 'status' | 'stderr' | 'stdout'
>;

export type ExecutableContractDiagnostic = {
  schemaVersion: 1;
  kind: 'executable_contract_diagnostic';
  contract: string;
  command: string[];
  wallMs: number;
  disposition:
    | 'passed'
    | 'timed_out'
    | 'startup_error'
    | 'signaled'
    | 'nonzero_exit'
    | 'unknown_termination'
    | 'invocation_error';
  exitCode: number | null;
  signal: SpawnSyncReturns<string>['signal'];
  platform: NodeJS.Platform;
  childMaxRssKiB: null;
  childMaxRssUnavailableReason:
    | 'node_spawn_sync_does_not_expose_child_usage'
    | 'unsupported_platform';
};

function classifyContractResult(
  result: ContractProcessResult | null,
): ExecutableContractDiagnostic['disposition'] {
  if (result === null) return 'invocation_error';
  if (result.error) {
    return 'code' in result.error && result.error.code === 'ETIMEDOUT'
      ? 'timed_out'
      : 'startup_error';
  }
  if (result.status === null) {
    return result.signal !== null ? 'signaled' : 'unknown_termination';
  }
  return result.status !== 0 ? 'nonzero_exit' : 'passed';
}

export function buildContractDiagnostic(
  command: readonly string[],
  result: ContractProcessResult | null,
  wallMs: number,
  platform: NodeJS.Platform,
  contractName?: string,
): ExecutableContractDiagnostic {
  if (!Number.isFinite(wallMs) || wallMs < 0) {
    throw new RangeError('Contract wall time must be finite and nonnegative');
  }
  return {
    childMaxRssKiB: null,
    childMaxRssUnavailableReason:
      platform === 'linux'
        ? 'node_spawn_sync_does_not_expose_child_usage'
        : 'unsupported_platform',
    command: [...command],
    contract: contractName ?? command.join(' '),
    disposition: classifyContractResult(result),
    exitCode: result?.status ?? null,
    kind: 'executable_contract_diagnostic',
    platform,
    schemaVersion: 1,
    signal: result?.signal ?? null,
    wallMs,
  };
}

function readContractClock(): number | undefined {
  try {
    return performance.now();
  } catch {
    return undefined;
  }
}

function emitContractDiagnostic(
  command: readonly string[],
  result: ContractProcessResult | null,
  startedAt: number | undefined,
  completedAt: number | undefined,
  contractName?: string,
): void {
  try {
    if (startedAt === undefined || completedAt === undefined) return;
    const diagnostic = buildContractDiagnostic(
      command,
      result,
      completedAt - startedAt,
      process.platform,
      contractName,
    );
    console.log(`[ExecutableContractDiagnostic] ${JSON.stringify(diagnostic)}`);
  } catch {
    // Diagnostics must never replace the original subprocess gate outcome.
  }
}

export function formatContractFailure(
  command: readonly string[],
  result: Pick<
    SpawnSyncReturns<string>,
    'error' | 'signal' | 'status' | 'stderr' | 'stdout'
  >,
): string {
  const commandLabel = command.join(' ');

  if (
    result.error &&
    'code' in result.error &&
    result.error.code === 'ETIMEDOUT'
  ) {
    return `${commandLabel} timed out (${result.signal ?? 'no signal'}) after ${String(CONTRACT_CHILD_TIMEOUT_MS)}ms\n${result.stdout ?? ''}${result.stderr ?? ''}`;
  }

  if (result.error) {
    return `${commandLabel} failed to start: ${result.error.message}`;
  }

  if (result.status === null) {
    return `${commandLabel} timed out or was signaled (${result.signal ?? 'no signal'}) after ${String(CONTRACT_CHILD_TIMEOUT_MS)}ms\n${result.stdout ?? ''}${result.stderr ?? ''}`;
  }

  return `${commandLabel} exited ${String(result.status)}\n${result.stdout ?? ''}${result.stderr ?? ''}`;
}

export function assertContractResult(
  command: readonly string[],
  result: Pick<
    SpawnSyncReturns<string>,
    'error' | 'signal' | 'status' | 'stderr' | 'stdout'
  >,
): void {
  if (result.error || result.status !== 0) {
    throw new Error(formatContractFailure(command, result));
  }
}

function executeContractProcess(
  command: readonly string[],
  repositoryRoot: string,
  timeoutMs: number,
): Promise<ContractProcessResult> {
  const [bin, ...args] = command;
  const child = spawn(bin, args, {
    cwd: repositoryRoot,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  return new Promise<ContractProcessResult>((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = (result: ContractProcessResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      if (killTimer !== undefined) clearTimeout(killTimer);
      resolve(result);
    };

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr?.on('data', (chunk: string) => {
      stderr += chunk;
    });

    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      killTimer = setTimeout(() => {
        child.kill('SIGKILL');
      }, KILL_GRACE_MS);
      killTimer.unref?.();
    }, timeoutMs);

    child.once('error', (error) => {
      finish({ error, signal: null, status: null, stderr, stdout });
    });

    child.once('close', (status, signal) => {
      if (timedOut) {
        const timeoutError = Object.assign(
          new Error(`spawn ${bin} ETIMEDOUT`),
          { code: 'ETIMEDOUT' },
        );
        finish({
          error: timeoutError,
          signal: signal ?? 'SIGTERM',
          status,
          stderr,
          stdout,
        });
        return;
      }
      finish({ error: undefined, signal, status, stderr, stdout });
    });
  });
}

export async function runContract(
  command: readonly string[],
  repositoryRoot: string,
  contractName?: string,
  timeoutMs = CONTRACT_CHILD_TIMEOUT_MS,
): Promise<void> {
  let result: ContractProcessResult;
  const startedAt = readContractClock();
  try {
    result = await executeContractProcess(command, repositoryRoot, timeoutMs);
  } catch (error) {
    const completedAt = readContractClock();
    emitContractDiagnostic(command, null, startedAt, completedAt, contractName);
    throw error;
  }
  const completedAt = readContractClock();
  emitContractDiagnostic(command, result, startedAt, completedAt, contractName);
  assertContractResult(command, result);
}

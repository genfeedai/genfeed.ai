import { type ChildProcess, spawn } from 'node:child_process';
import { isAgentExternalRuntimeKey } from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import { isModelChoices } from '@genfeedai/contracts/constants/generation-choices.constant';
import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import type {
  DesktopCliAgentErrorCode,
  IDesktopCliAgentPermissionResponse,
  IDesktopCliAgentToolCall,
  IDesktopCliAgentTurnRequest,
} from '@genfeedai/contracts/desktop';
import type { IAgentExternalTurnToolCall } from '@genfeedai/contracts/interfaces/ai/agent-external-turn.interface';
import { isContentSpecialistRole } from '@genfeedai/local-server';
import { parseDesktopCliAgentPageContext } from './cli-agent-page-context.util';
import {
  DESKTOP_CLI_AGENT_KILL_GRACE_MS,
  DESKTOP_CLI_AGENT_MAX_PROMPT_LENGTH,
  DESKTOP_CLI_AGENT_MODEL_PATTERN,
  DESKTOP_CLI_AGENT_RUNTIMES,
  type DesktopCliAgentRuntimeDefinition,
} from './cli-agent-runtime.constants';

const TURN_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const ENTITY_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_CONFIG_ENTRIES = 16;
const MAX_CONFIG_KEY_LENGTH = 64;
const MAX_CONFIG_VALUE_LENGTH = 256;
// biome-ignore lint/suspicious/noControlCharactersInRegex: rejects ASCII control characters in opaque ACP config IDs and values
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;

/**
 * What local CLIs print when the requested model is not one the signed-in plan
 * can run (unknown name, or no access to it).
 */
const MODEL_FAILURE_PATTERN =
  /(issue with the selected model|model_not_found|unknown model|invalid model|model[^\n]{0,120}(?:not supported|not found|does not exist|may not exist|not available|no access|not have access))/i;

const AUTH_FAILURE_PATTERN =
  /(not logged in|please run \/login|log ?in|authenticat|unauthori[sz]ed|invalid api key|api key|oauth token|\b401\b|credentials)/i;

export class DesktopCliAgentRequestError extends Error {}

function readOptionalEntityId(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === '') {
    return null;
  }

  if (typeof value !== 'string' || !ENTITY_ID_PATTERN.test(value)) {
    throw new DesktopCliAgentRequestError(`Invalid ${field}.`);
  }

  return value;
}

export function parseDesktopCliAgentPermissionResponse(
  rawResponse: unknown,
): IDesktopCliAgentPermissionResponse {
  if (!isRecord(rawResponse)) {
    throw new Error('Invalid permission response.');
  }

  const requestId =
    typeof rawResponse.requestId === 'string' ? rawResponse.requestId : '';
  const turnId =
    typeof rawResponse.turnId === 'string' ? rawResponse.turnId : '';
  const decision = rawResponse.decision;
  if (
    !requestId ||
    !turnId ||
    (decision !== 'allow-once' &&
      decision !== 'allow-always-workspace' &&
      decision !== 'deny')
  ) {
    throw new Error('Invalid permission response.');
  }

  return {
    decision,
    ...(typeof rawResponse.optionId === 'string'
      ? { optionId: rawResponse.optionId }
      : {}),
    requestId,
    turnId,
  };
}

/** Validates renderer input; the renderer is never trusted with CLI args. */
export function parseDesktopCliAgentTurnRequest(
  value: unknown,
): IDesktopCliAgentTurnRequest {
  if (!isRecord(value)) {
    throw new DesktopCliAgentRequestError('Invalid agent turn request.');
  }

  if (!isAgentExternalRuntimeKey(value.runtimeKey)) {
    throw new DesktopCliAgentRequestError('Unsupported local agent runtime.');
  }

  if (typeof value.turnId !== 'string' || !TURN_ID_PATTERN.test(value.turnId)) {
    throw new DesktopCliAgentRequestError('Invalid agent turn id.');
  }

  const prompt = typeof value.prompt === 'string' ? value.prompt.trim() : '';
  if (!prompt) {
    throw new DesktopCliAgentRequestError('Type a message first.');
  }

  if (prompt.length > DESKTOP_CLI_AGENT_MAX_PROMPT_LENGTH) {
    throw new DesktopCliAgentRequestError('That message is too long.');
  }

  const runtime = DESKTOP_CLI_AGENT_RUNTIMES[value.runtimeKey];
  const model = typeof value.model === 'string' ? value.model.trim() : '';
  const isValidModel =
    !model ||
    (runtime.defaultTransport === 'acp'
      ? model.length <= MAX_CONFIG_VALUE_LENGTH &&
        !CONTROL_CHAR_PATTERN.test(model)
      : DESKTOP_CLI_AGENT_MODEL_PATTERN.test(model));
  if (!isValidModel) {
    throw new DesktopCliAgentRequestError('Invalid model name.');
  }

  const pageContext = parseDesktopCliAgentPageContext(value.pageContext);

  let configValues: Record<string, string> | undefined;
  if (isRecord(value.configValues)) {
    const entries = Object.entries(value.configValues);
    if (entries.length > MAX_CONFIG_ENTRIES) {
      throw new DesktopCliAgentRequestError('Too many agent runtime settings.');
    }
    const parsed: Record<string, string> = {};
    for (const [rawKey, entry] of entries) {
      if (entry === undefined || entry === null) {
        continue;
      }
      if (typeof entry !== 'string') {
        throw new DesktopCliAgentRequestError('Invalid agent runtime setting.');
      }
      const key = rawKey.trim();
      const val = entry.trim();
      if (!val) {
        continue;
      }
      if (
        !key ||
        key.length > MAX_CONFIG_KEY_LENGTH ||
        val.length > MAX_CONFIG_VALUE_LENGTH ||
        CONTROL_CHAR_PATTERN.test(key) ||
        CONTROL_CHAR_PATTERN.test(val)
      ) {
        throw new DesktopCliAgentRequestError('Invalid agent runtime setting.');
      }
      parsed[key] = val;
    }
    if (Object.keys(parsed).length > 0) {
      configValues = parsed;
    }
  }

  const specialistRole =
    value.specialistRole === undefined ||
    value.specialistRole === null ||
    value.specialistRole === ''
      ? null
      : isContentSpecialistRole(value.specialistRole)
        ? value.specialistRole
        : (() => {
            throw new DesktopCliAgentRequestError(
              'Unsupported content specialist role.',
            );
          })();

  const parentThreadId = readOptionalEntityId(
    value.parentThreadId,
    'parent thread id',
  );

  if (value.modelChoices !== undefined && !isModelChoices(value.modelChoices)) {
    throw new DesktopCliAgentRequestError('Invalid model choices.');
  }

  return {
    brandId: readOptionalEntityId(value.brandId, 'brand id'),
    ...(configValues ? { configValues } : {}),
    ...(model ? { model } : {}),
    ...(value.modelChoices ? { modelChoices: value.modelChoices } : {}),
    ...(pageContext ? { pageContext } : {}),
    ...(parentThreadId ? { parentThreadId } : {}),
    prompt,
    runtimeKey: value.runtimeKey,
    ...(specialistRole ? { specialistRole } : {}),
    threadId: readOptionalEntityId(value.threadId, 'thread id'),
    turnId: value.turnId,
    ...(typeof value.workspaceFolder === 'string' &&
    value.workspaceFolder.trim()
      ? { workspaceFolder: value.workspaceFolder }
      : {}),
  };
}

/** Maps a raw CLI or ACP failure to an actionable message. */
export function classifyDesktopCliAgentFailure(
  runtime: DesktopCliAgentRuntimeDefinition,
  rawMessage: string,
  requestedModel?: string | null,
): { code: DesktopCliAgentErrorCode; message: string } {
  const message = rawMessage.trim();

  if (requestedModel && MODEL_FAILURE_PATTERN.test(message)) {
    return {
      code: 'model-unavailable',
      message: `${runtime.label} cannot run the model \`${requestedModel}\` on this computer. Pick another model for this thread, or choose the ${runtime.label} default. Genfeed does not switch to a hosted model on its own.`,
    };
  }

  if (AUTH_FAILURE_PATTERN.test(message)) {
    return {
      code: 'not-authenticated',
      message: `${runtime.label} is not signed in. Run \`${runtime.loginCommand}\` in a terminal (Genfeed Desktop has a ${runtime.label} terminal in the agent panel), then send your message again.`,
    };
  }

  return {
    code: 'process-failed',
    message: message
      ? `${runtime.label} failed: ${message.slice(0, 600)}`
      : `${runtime.label} stopped unexpectedly.`,
  };
}

export function killDesktopCliProcessTree(child: ChildProcess): void {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) {
    return;
  }

  const pid = child.pid;

  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    return;
  }

  const signalTree = (signal: NodeJS.Signals): void => {
    try {
      // The CLI runs detached as its own process group leader.
      process.kill(-pid, signal);
    } catch {
      child.kill(signal);
    }
  };

  signalTree('SIGTERM');
  const forceKill = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) {
      signalTree('SIGKILL');
    }
  }, DESKTOP_CLI_AGENT_KILL_GRACE_MS);
  forceKill.unref();
}

/** The part of a tool call that leaves the computer, with its texts cleaned. */
export function toPersistedToolCall(
  toolCall: IDesktopCliAgentToolCall,
  cleanText: (value: string) => string,
): IAgentExternalTurnToolCall {
  const isFailed = toolCall.status !== 'completed';

  return {
    ...(toolCall.argsSummary
      ? { argsSummary: cleanText(toolCall.argsSummary) }
      : {}),
    ...(isFailed
      ? { error: cleanText(toolCall.error ?? 'The tool call did not finish.') }
      : {}),
    name: toolCall.name,
    ...(toolCall.resultSummary
      ? { resultSummary: cleanText(toolCall.resultSummary) }
      : {}),
    status: isFailed ? 'failed' : 'completed',
  };
}

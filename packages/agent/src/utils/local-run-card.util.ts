import type { AgentToolCall } from '@genfeedai/agent/models/agent-chat.model';
import type {
  AgentLocalRunCardAction,
  AgentLocalRunStep,
} from '@genfeedai/contracts/interfaces';

/** The shell tool of a workspace turn (Claude Code's `Bash`). */
export const LOCAL_RUN_TOOL_NAME = 'Bash';

const MAX_LABEL_LENGTH = 90;
const HOUSEKEEPING_PROGRAMS = new Set(['cd', 'echo', 'mkdir', 'ls', 'pwd']);
const COMMAND_SEPARATOR_PATTERN = /&&|\|\||;|\|/;
const DESCRIPTION_PATTERN = /"description":"((?:[^"\\]|\\.)*)/;
const COMMAND_PATTERN = /"command":"((?:[^"\\]|\\.)*)/;
const WHITESPACE_PATTERN = /\s+/;
const OUTPUT_PATH_PATTERN =
  /(?:\/[^\s`'"<>()[\]{}|\\]+)+\.(?:mp4|mov|m4v|webm|mp3|wav|m4a|png|jpe?g|gif|webp)\b/gi;

interface ShellArguments {
  command?: string;
  description?: string;
}

function readShellArguments(toolCall: AgentToolCall): ShellArguments {
  const raw =
    typeof toolCall.arguments?.summary === 'string'
      ? toolCall.arguments.summary
      : (toolCall.detail ?? '');

  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>;
      return {
        ...(typeof record.command === 'string'
          ? { command: record.command }
          : {}),
        ...(typeof record.description === 'string'
          ? { description: record.description }
          : {}),
      };
    }
  } catch {
    // The summary is cut to a fixed length; read what survived.
  }

  const description = DESCRIPTION_PATTERN.exec(raw)?.[1];
  const command = COMMAND_PATTERN.exec(raw)?.[1];
  return {
    ...(command ? { command } : {}),
    ...(description ? { description } : {}),
  };
}

function readProgram(command: string | undefined): string {
  for (const segment of (command ?? '').split(COMMAND_SEPARATOR_PATTERN)) {
    const tokens = segment
      .trim()
      .split(WHITESPACE_PATTERN)
      .filter((token) => token && !token.includes('='));
    const program = tokens[0]?.split('/').pop() ?? '';
    if (program && !HOUSEKEEPING_PROGRAMS.has(program)) {
      return program;
    }
  }

  return 'shell';
}

function truncate(value: string): string {
  return value.length > MAX_LABEL_LENGTH
    ? `${value.slice(0, MAX_LABEL_LENGTH - 1)}…`
    : value;
}

function toStep(toolCall: AgentToolCall): AgentLocalRunStep {
  const { command, description } = readShellArguments(toolCall);
  const program = readProgram(command);

  return {
    id: toolCall.id,
    label: truncate((description || command || program).trim()),
    status:
      toolCall.status === 'failed'
        ? 'failed'
        : toolCall.status === 'completed'
          ? 'completed'
          : 'running',
    tool: program,
  };
}

/** The last media file path the reply names, which is the turn's output. */
export function findLocalRunOutputPath(text: string): string | undefined {
  const matches = text.match(OUTPUT_PATH_PATTERN);
  return matches?.[matches.length - 1];
}

/**
 * One card for the shell work a workspace turn did: each command as a step,
 * and the file the reply names as the output. Null when the turn ran no shell
 * command, which is every ordinary turn.
 */
export function buildLocalRunCard(params: {
  messageId: string;
  text: string;
  title: string;
  toolCalls: AgentToolCall[] | undefined;
}): AgentLocalRunCardAction | null {
  const steps = (params.toolCalls ?? [])
    .filter((toolCall) => toolCall.name === LOCAL_RUN_TOOL_NAME)
    .map(toStep);
  if (steps.length === 0) {
    return null;
  }

  const outputPath = findLocalRunOutputPath(params.text);

  return {
    id: `local-run:${params.messageId}`,
    ...(outputPath ? { outputPath } : {}),
    steps,
    title: params.title,
    type: 'local_run_card',
  };
}

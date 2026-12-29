import { isRecord } from '@genfeedai/utils/data/extract.util';
import type { LoggerService } from '@libs/logger/logger.service';

/** Links the log lines of one upstream failure. */
export interface McpFailureReport {
  causeCode?: string;
  invocationId: string;
}

const CAUSE_CODE_PATTERN = /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/;
const ERROR_NAME_PATTERN = /^[A-Za-z_$][\w$]{0,63}$/;
const STACK_FRAME_PATTERN =
  /^\s+at .*(?::\d+:\d+\)?|<anonymous>\)?|native\)?)$/;
const DEPENDENCY_FRAME_PATTERN = /node_modules|\bnode:/;
const FRAME_ORIGIN_PATTERN =
  /^\s+at (?:(?:async )?(.+?) \()?(?:.*[\\/])?([^\\/]+?):\d+:\d+\)?$/;
const WITHHELD_MESSAGE = 'message withheld';

/**
 * The API's own error code for a failure (`INSUFFICIENT_CREDITS`,
 * `VALIDATION_FAILED`), kept as evidence. Only a short code-shaped token
 * passes, so no message, id or user text travels with it.
 */
export function readCauseCode(error: unknown): string | undefined {
  if (!isRecord(error)) return undefined;
  const data = isRecord(error.response) ? error.response.data : undefined;
  const first =
    isRecord(data) && Array.isArray(data.errors) ? data.errors[0] : undefined;
  const candidate = [
    isRecord(data) ? data.code : undefined,
    isRecord(first) ? first.code : undefined,
    error.code,
  ].find((code) => typeof code === 'string');
  return typeof candidate === 'string' && CAUSE_CODE_PATTERN.test(candidate)
    ? candidate
    : undefined;
}

function readStatus(error: unknown): number | undefined {
  if (!isRecord(error)) return undefined;
  const status =
    typeof error.getStatus === 'function'
      ? error.getStatus()
      : ((isRecord(error.response) ? error.response.status : undefined) ??
        error.status);
  return typeof status === 'number' ? status : undefined;
}

/**
 * The call frames of a stack, without the message printed above them. A message
 * can span lines and imitate a frame, so it is cut off first, and only the
 * closing run of frames counts.
 */
function readFrames(error: unknown): string[] {
  if (!(error instanceof Error) || !error.stack) return [];
  const messageStart = error.message ? error.stack.indexOf(error.message) : -1;
  const lines = (
    messageStart < 0
      ? error.stack
      : error.stack.slice(messageStart + error.message.length)
  )
    .trimEnd()
    .split('\n');
  let first = lines.length;
  while (first > 0 && STACK_FRAME_PATTERN.test(lines[first - 1])) first -= 1;
  return lines.slice(first);
}

/** The function and file that failed, so two faults of one tool stay apart. */
function readOrigin(frames: readonly string[]): string | undefined {
  const own =
    frames.find((frame) => !DEPENDENCY_FRAME_PATTERN.test(frame)) ?? frames[0];
  const match = own?.match(FRAME_ORIGIN_PATTERN);
  return match ? [match[1], match[2]].filter(Boolean).join(' in ') : undefined;
}

function readName(error: unknown): string {
  if (!(error instanceof Error)) return 'UnknownError';
  return ERROR_NAME_PATTERN.test(error.name) ? error.name : 'Error';
}

/**
 * Logs a failure without its message, response body or nested causes: any of
 * them can repeat a prompt, a title or an id the person sent (#14864). The
 * class, status, error code and call frames stay, for the log and for Sentry.
 *
 * `error` is a fault, reported to Sentry; the failing function is part of the
 * line, which is what Sentry groups on. A 4xx is a refusal the caller is told
 * about, so it is a warning at either level.
 */
export function logMcpFailure(
  logger: Pick<LoggerService, 'warn'>,
  level: 'warn',
  message: string,
  error: unknown,
  report?: McpFailureReport,
): void;
export function logMcpFailure(
  logger: Pick<LoggerService, 'error' | 'warn'>,
  level: 'error',
  message: string,
  error: unknown,
  report?: McpFailureReport,
): void;
export function logMcpFailure(
  logger: Pick<LoggerService, 'warn'> & Partial<Pick<LoggerService, 'error'>>,
  level: 'error' | 'warn',
  message: string,
  error: unknown,
  report?: McpFailureReport,
): void {
  const name = readName(error);
  const status = readStatus(error);
  const frames = readFrames(error);
  const causeCode = report?.causeCode ?? readCauseCode(error);
  const details = {
    ...(causeCode ? { causeCode } : {}),
    ...(report ? { invocationId: report.invocationId } : {}),
    ...(status === undefined ? {} : { status }),
  };
  const isRefusal = status !== undefined && status >= 400 && status < 500;
  if (level === 'warn' || isRefusal) {
    logger.warn(message, { ...details, errorName: name, frames });
    return;
  }
  const origin = readOrigin(frames);
  const fault = new Error(WITHHELD_MESSAGE);
  fault.name = name;
  fault.stack = [`${name}: ${WITHHELD_MESSAGE}`, ...frames].join('\n');
  logger.error?.(
    `${message}: ${name}${origin ? ` at ${origin}` : ''}`,
    fault,
    details,
  );
}

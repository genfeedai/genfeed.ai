import { isRecord } from '@genfeedai/utils/data/extract.util';

const IDENTIFIER_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

function readIdentifier(value: unknown): string | undefined {
  return typeof value === 'string' && IDENTIFIER_PATTERN.test(value)
    ? value
    : undefined;
}

/**
 * What stopped a request to the notifications service, for the error report: a
 * timeout, a refused connection and an unreadable answer have different fixes.
 * Only the error's class name and system code are kept, because its message can
 * hold an address or part of the request.
 */
export function describeDeliveryFailureCause(error: unknown): {
  causeCode?: string;
  causeName?: string;
} {
  if (!isRecord(error)) return {};
  const causeCode = readIdentifier(error.code);
  const causeName = readIdentifier(error.name);
  return {
    ...(causeCode ? { causeCode } : {}),
    ...(causeName ? { causeName } : {}),
  };
}

import { SetMetadata } from '@nestjs/common';

export const REQUEST_TIMEOUT_MS = 'requestTimeoutMs';

/** Override the 30-second request limit only for bounded, long-running handlers. */
export type RequestTimeoutPolicy =
  | number
  | ((params: Record<string, string>) => number | undefined);

export const RequestTimeout = (policy: RequestTimeoutPolicy) =>
  SetMetadata(REQUEST_TIMEOUT_MS, policy);

export function resolveRequestTimeoutMs(
  policy: RequestTimeoutPolicy | undefined,
  params: Record<string, string> = {},
): number {
  const ms = typeof policy === 'function' ? policy(params) : policy;
  return typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? ms : 30_000;
}

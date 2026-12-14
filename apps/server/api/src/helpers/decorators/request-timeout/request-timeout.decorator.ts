import { SetMetadata } from '@nestjs/common';

export const REQUEST_TIMEOUT_MS = 'requestTimeoutMs';

/** Override the 30-second request limit only for bounded, long-running handlers. */
export type RequestTimeoutPolicy =
  | number
  | ((params: Record<string, string>) => number | undefined);

export const RequestTimeout = (milliseconds: RequestTimeoutPolicy) =>
  SetMetadata(REQUEST_TIMEOUT_MS, milliseconds);

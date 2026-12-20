import { HttpException } from '@nestjs/common';

const FALLBACK_REASON = 'Genfeed could not do this. Please try again.';

/**
 * Why Genfeed refused, in the words the app would show, or null when the
 * failure is not a refusal and trying again can help.
 */
export function readRefusalReason(error: unknown): string | null {
  if (!(error instanceof HttpException) || error.getStatus() >= 500) {
    return null;
  }
  const response = error.getResponse();
  if (typeof response === 'string') return response;
  const { detail, message } = response as {
    detail?: unknown;
    message?: unknown;
  };
  if (typeof detail === 'string' && detail) return detail;
  if (typeof message === 'string' && message) return message;
  return FALLBACK_REASON;
}

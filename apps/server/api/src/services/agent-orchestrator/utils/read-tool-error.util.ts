import { HttpException } from '@nestjs/common';

/** The sentence a tool gives the agent when it fails. */
export function readToolError(error: unknown, fallback: string): string {
  if (error instanceof HttpException) {
    const body = error.getResponse();
    if (typeof body === 'string' && body.length > 0) return body;
    if (body && typeof body === 'object') {
      const record = body as Record<string, unknown>;
      if (typeof record.detail === 'string' && record.detail.length > 0)
        return record.detail;
      if (typeof record.message === 'string' && record.message.length > 0)
        return record.message;
    }
  }
  if (error instanceof Error && error.message.length > 0) return error.message;
  return fallback;
}

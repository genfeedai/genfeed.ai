import type { Request } from 'express';

const WEBHOOK_PATH = /^\/(?:v\d+\/)?webhooks\//;
const ADMIN_PATH = /^\/(?:v\d+\/)?admin(?:\/|$)/;

/**
 * Narrows the status-derived `security_event` for API paths where the route
 * says what was refused: a webhook that fails its caller check is a bad
 * signature or secret, an admin route that answers 403 is an admin refusal.
 * Returns undefined to keep the status-derived name.
 */
export function classifyApiSecurityEvent(
  request: Request,
  statusCode: number,
): string | undefined {
  if (statusCode !== 401 && statusCode !== 403) return undefined;

  const path = request.path;
  if (WEBHOOK_PATH.test(path)) return 'webhook_signature_invalid';
  if (statusCode === 403 && ADMIN_PATH.test(path)) {
    return 'admin_access_refused';
  }
  return undefined;
}

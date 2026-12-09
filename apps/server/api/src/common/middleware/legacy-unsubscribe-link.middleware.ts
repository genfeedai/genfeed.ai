import type { NextFunction, Request, Response } from 'express';

const LEGACY_UNSUBSCRIBE_PATH = '/lifecycle-emails/unsubscribe';

/**
 * Lifecycle emails already sent link to
 * `${apiUrl}/lifecycle-emails/unsubscribe?token=...`, without the global
 * prefix the route is mounted under. Route that GET to the prefixed
 * controller so those links unsubscribe the reader instead of returning 404.
 */
export function createLegacyUnsubscribeLinkRewrite(globalPrefix: string) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (req.method === 'GET' && req.path === LEGACY_UNSUBSCRIBE_PATH) {
      req.url = `/${globalPrefix}${req.url}`;
    }
    next();
  };
}

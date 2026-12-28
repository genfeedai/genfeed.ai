import type { NextFunction, Request, Response } from 'express';

const LEGACY_EMAIL_LINK_PATHS = new Set([
  '/accept-invitation',
  '/lifecycle-emails/unsubscribe',
]);

/**
 * Emails already sent link to these routes without the global prefix they are
 * mounted under. Route those GETs to the prefixed controller so the links
 * keep working instead of returning 404.
 */
export function createLegacyUnsubscribeLinkRewrite(globalPrefix: string) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (req.method === 'GET' && LEGACY_EMAIL_LINK_PATHS.has(req.path)) {
      req.url = `/${globalPrefix}${req.url}`;
    }
    next();
  };
}

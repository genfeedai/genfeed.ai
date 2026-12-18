import { DEFAULT_SHORT_LINK_BASE_URL } from '@api/collections/tracked-links/utils/short-link-base-url.util';
import type { NextFunction, Request, Response } from 'express';

/**
 * Serve short links from the root of their own host. A GET or HEAD to
 * `https://<short host>/<code>` is routed to the API's redirect controller at
 * `/<prefix>/l/<code>`; every other host and path is left alone.
 */
export function createShortLinkHostRewrite(
  shortLinkBaseUrl: string | undefined,
  globalPrefix: string,
) {
  const shortHost = new URL(shortLinkBaseUrl || DEFAULT_SHORT_LINK_BASE_URL)
    .hostname;

  return (req: Request, _res: Response, next: NextFunction): void => {
    const isRead = req.method === 'GET' || req.method === 'HEAD';
    if (isRead && req.hostname === shortHost) {
      req.url = `/${globalPrefix}/l${req.url}`;
    }
    next();
  };
}

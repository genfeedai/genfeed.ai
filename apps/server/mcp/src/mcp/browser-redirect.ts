import type { IncomingHttpHeaders } from 'node:http';
import type { NextFunction, Request, Response } from 'express';

/**
 * The MCP endpoints answer 401 to anything without a token, so a person who
 * follows a link to `mcp.genfeed.ai/mcp` lands on a JSON error, and a crawler
 * records a dead page for every backlink pointing there. A browser navigation
 * goes to the page on the website that explains the same connection instead.
 * `/mcp/admin` is not listed: it is never linked from outside.
 */
const TRAILING_SLASHES_PATTERN = /\/+$/;

const BROWSER_REDIRECTS: Readonly<Record<string, string>> = {
  '/mcp': '/mcp',
  '/mcp/chatgpt': '/mcp',
  '/mcp/claude': '/claude',
};

interface BrowserRedirectRequest {
  headers: IncomingHttpHeaders;
  path: string;
}

/**
 * The website URL a plain browser GET of an MCP endpoint belongs on, or null
 * when the request is an MCP client's: it carries a credential or a session,
 * or does not ask for a page (`Accept` without `text/html`, or an event
 * stream). An MCP client keeps its 401 challenge.
 */
export function resolveBrowserRedirect(
  req: BrowserRedirectRequest,
  websiteUrl: string,
): string | null {
  const target =
    BROWSER_REDIRECTS[req.path.replace(TRAILING_SLASHES_PATTERN, '') || '/'];
  if (!target) {
    return null;
  }
  if (req.headers.authorization || req.headers['mcp-session-id']) {
    return null;
  }
  const accept = req.headers.accept ?? '';
  if (!accept.includes('text/html') || accept.includes('text/event-stream')) {
    return null;
  }
  return `${websiteUrl.replace(TRAILING_SLASHES_PATTERN, '')}${target}`;
}

/**
 * The same URL answers a redirect or the MCP challenge depending on these
 * request headers, so a cache must key on them, and never store either answer.
 */
const BROWSER_REDIRECT_VARY = ['Accept', 'Authorization', 'Mcp-Session-Id'];

/**
 * Express middleware for GET of the MCP endpoints. A `302` is used rather than
 * a `308` because a permanent redirect is cacheable by default and a cache
 * could replay it to an MCP client.
 */
export function createBrowserRedirectMiddleware(getWebsiteUrl: () => string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    res.setHeader('Cache-Control', 'no-store');
    res.vary(BROWSER_REDIRECT_VARY.join(', '));
    const destination = resolveBrowserRedirect(req, getWebsiteUrl());
    if (destination) {
      res.redirect(302, destination);
      return;
    }
    next();
  };
}

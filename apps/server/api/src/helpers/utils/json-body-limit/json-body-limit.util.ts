import express, { type RequestHandler } from 'express';

/** Body size for every route that does not name its own. */
const DEFAULT_JSON_BODY_LIMIT = '1mb';

interface IJsonBodyLimitRoute {
  /** Matched against the request path with the API prefix removed. */
  pattern: RegExp;
  limit: string;
}

/**
 * Routes that take a document or a package in the request body. Everything
 * else is held to the default, so a larger limit is a decision made here.
 */
const JSON_BODY_LIMIT_ROUTES: readonly IJsonBodyLimitRoute[] = [
  // Base64 archive, up to 1 MB of bytes before encoding.
  { limit: '2mb', pattern: /^\/skills\/import\/?$/ },
  // Node graphs and timelines saved as one document.
  { limit: '5mb', pattern: /^\/workflows(\/|$)/ },
  { limit: '5mb', pattern: /^\/editor-projects(\/|$)/ },
  // Long-form text bodies.
  { limit: '5mb', pattern: /^\/articles(\/|$)/ },
  { limit: '5mb', pattern: /^\/newsletters(\/|$)/ },
];

export function resolveJsonBodyLimit(path: string, apiPrefix: string): string {
  const prefix = `/${apiPrefix}`.toLowerCase();
  const lowered = path.toLowerCase();
  const relative = lowered.startsWith(prefix)
    ? lowered.slice(prefix.length)
    : lowered;
  const route = JSON_BODY_LIMIT_ROUTES.find(({ pattern }) =>
    pattern.test(relative),
  );
  return route?.limit ?? DEFAULT_JSON_BODY_LIMIT;
}

/**
 * JSON body parser that answers 413 above the default limit unless the route
 * is listed in JSON_BODY_LIMIT_ROUTES.
 */
export function createApiJsonBodyParser(apiPrefix: string): RequestHandler {
  const parsers = new Map<string, RequestHandler>();

  return (request, response, next) => {
    const limit = resolveJsonBodyLimit(request.path, apiPrefix);
    let parser = parsers.get(limit);
    if (!parser) {
      parser = express.json({ limit });
      parsers.set(limit, parser);
    }
    parser(request, response, next);
  };
}

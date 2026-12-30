const REPEATED_SLASHES_PATTERN = /\/{2,}/g;
const BACKSLASHES_PATTERN = /\\/g;

const LEGACY_NEST_AUTH_ROUTES: Readonly<Record<string, ReadonlySet<string>>> = {
  GET: new Set(['/bootstrap', '/bootstrap/overview', '/devices', '/whoami']),
  HEAD: new Set(['/bootstrap', '/bootstrap/overview', '/whoami']),
  POST: new Set([
    '/desktop/authorize',
    '/desktop/exchange',
    '/desktop/sign-out',
    '/desktop/status',
    '/devices/sign-out',
    '/devices/sign-out-others',
    '/phone/codes',
    '/phone/codes/cancel',
    '/phone/codes/confirm',
    '/phone/codes/status',
    '/phone/scan',
    '/phone/session',
  ]),
};

function normalizeMountedPath(path: string): string {
  const [pathWithoutQuery = ''] = path.split('?', 1);
  const normalizedPath = pathWithoutQuery.startsWith('/')
    ? pathWithoutQuery
    : `/${pathWithoutQuery}`;

  if (normalizedPath.length > 1 && normalizedPath.endsWith('/')) {
    return normalizedPath.slice(0, -1);
  }

  return normalizedPath;
}

export function shouldBypassBetterAuthHandler(
  method: string,
  mountedPath: string,
): boolean {
  const allowedPaths = LEGACY_NEST_AUTH_ROUTES[method.toUpperCase()];
  if (!allowedPaths) {
    return false;
  }

  return allowedPaths.has(normalizeMountedPath(mountedPath));
}

const MAX_DECODE_PASSES = 3;

/**
 * Every form of the path the router could end up reading: the raw text and
 * each percent-decoded pass. A path that cannot be decoded is returned as
 * undefined.
 */
function pathForms(path: string): string[] | undefined {
  const forms = [path];
  let current = path;
  for (let pass = 0; pass < MAX_DECODE_PASSES; pass += 1) {
    let next: string;
    try {
      next = decodeURIComponent(current);
    } catch {
      return undefined;
    }
    if (next === current) {
      return forms;
    }
    forms.push(next);
    current = next;
  }
  return forms;
}

function resolveDotSegments(path: string): string {
  const segments: string[] = [];
  for (const segment of path.split('/')) {
    if (segment === '..') {
      segments.pop();
    } else if (segment !== '.' && segment !== '') {
      segments.push(segment);
    }
  }
  return `/${segments.join('/')}`;
}

function isAdminShape(path: string): boolean {
  const resolved = resolveDotSegments(
    path
      .replace(BACKSLASHES_PATTERN, '/')
      .replace(REPEATED_SLASHES_PATTERN, '/'),
  ).toLowerCase();
  return resolved === '/admin' || resolved.startsWith('/admin/');
}

/**
 * Better Auth's admin plugin (impersonation, role and ban management) is
 * served outside the Nest guard chain, so `main.ts` applies the admin IP
 * allowlist to these paths before the handler runs. The router resolves dot
 * segments on the raw URL and only then decodes, so the raw path and every
 * decoded form are each checked with their dot segments resolved, and the
 * path counts as admin if any of them is. One that cannot be decoded counts
 * as an admin path.
 */
export function isBetterAuthAdminPath(mountedPath: string): boolean {
  const forms = pathForms(normalizeMountedPath(mountedPath));
  if (forms === undefined) {
    return true;
  }

  return forms.some(isAdminShape);
}

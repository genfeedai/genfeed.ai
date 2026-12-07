const REPEATED_SLASHES_PATTERN = /\/{2,}/g;
const BACKSLASHES_PATTERN = /\\/g;

const LEGACY_NEST_AUTH_ROUTES: Readonly<Record<string, ReadonlySet<string>>> = {
  GET: new Set(['/bootstrap', '/bootstrap/overview', '/whoami']),
  HEAD: new Set(['/bootstrap', '/bootstrap/overview', '/whoami']),
  POST: new Set(['/desktop/authorize', '/desktop/exchange']),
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
 * Percent-decodes until the path stops changing, so `%61dmin` and `%2e%2e`
 * are seen as the characters the router will treat them as. A path that cannot
 * be decoded is returned as undefined.
 */
function decodePath(path: string): string | undefined {
  let current = path;
  for (let pass = 0; pass < MAX_DECODE_PASSES; pass += 1) {
    let next: string;
    try {
      next = decodeURIComponent(current);
    } catch {
      return undefined;
    }
    if (next === current) {
      return current;
    }
    current = next;
  }
  return current;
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

/**
 * Better Auth's admin plugin (impersonation, role and ban management) is
 * served outside the Nest guard chain, so `main.ts` applies the admin IP
 * allowlist to these paths before the handler runs. The path is decoded and
 * its dot segments resolved first, and one that cannot be decoded counts as an
 * admin path.
 */
export function isBetterAuthAdminPath(mountedPath: string): boolean {
  const decoded = decodePath(normalizeMountedPath(mountedPath));
  if (decoded === undefined) {
    return true;
  }

  const path = resolveDotSegments(
    decoded
      .replace(BACKSLASHES_PATTERN, '/')
      .replace(REPEATED_SLASHES_PATTERN, '/'),
  ).toLowerCase();

  return path === '/admin' || path.startsWith('/admin/');
}

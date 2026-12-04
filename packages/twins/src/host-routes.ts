import type { Twin } from './twin.js';

export interface HostRoute {
  /** Regular expression over the request hostname. */
  pattern: RegExp;
  twin: Twin;
}

export function hostPattern(host: string): string {
  return host.startsWith('*.')
    ? `(?:[a-z0-9-]+\\.)+${host.slice(2).replaceAll('.', '\\.')}`
    : host.replaceAll('.', '\\.');
}

export function buildHostRoutes(twins: readonly Twin[]): HostRoute[] {
  const claimed = new Map<string, string>();
  const names = new Set<string>();
  const routes: HostRoute[] = [];
  for (const twin of twins) {
    if (names.has(twin.name)) {
      throw new Error(`Two twins are named "${twin.name}".`);
    }
    names.add(twin.name);
    for (const host of twin.hosts) {
      const owner = claimed.get(host);
      if (owner !== undefined) {
        throw new Error(
          `Host "${host}" is served by both "${owner}" and "${twin.name}".`,
        );
      }
      claimed.set(host, twin.name);
      routes.push({
        pattern: new RegExp(`^${hostPattern(host)}$`, 'u'),
        twin,
      });
    }
  }
  return routes;
}

/** Exact hosts win over wildcards, so `s3.example.com` beats `*.example.com`. */
export function resolveTwin(
  routes: readonly HostRoute[],
  hostname: string,
): Twin | undefined {
  const host = hostname.toLowerCase();
  const exact = routes.find(
    (route) => route.twin.hosts.includes(host) && route.pattern.test(host),
  );
  return exact?.twin ?? routes.find((route) => route.pattern.test(host))?.twin;
}

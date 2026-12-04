import { readFileSync } from 'node:fs';
import path from 'node:path';
import { globSync } from 'glob';
import {
  buildHostRoutes,
  resolveTwin,
} from '../../packages/twins/src/host-routes';
import { fakeStripeWebhookSecret } from '../../packages/utils/test-secrets/fake-secrets';

/**
 * Every outbound host the server code names must have a provider twin (#12039)
 * or an entry in `provider-hosts.baseline.json` that says why it has none, so a
 * new integration cannot ship without a way to prove it end to end.
 *
 * - A host in source with no twin and no baseline entry fails, naming the file.
 * - A baselined host that a twin now serves fails: remove its entry.
 * - A baselined host that no longer appears in source fails: remove its entry.
 *   The baseline can only shrink.
 */

export interface ProviderHostBaseline {
  hosts: Record<string, string>;
}

export interface ProviderHostViolation {
  host: string;
  file?: string;
  kind: 'stale-baseline' | 'twinned-baseline' | 'unlisted-host' | 'weak-reason';
  message: string;
}

export interface ProviderHostOptions {
  baseline?: ProviderHostBaseline;
  /** Hostnames a twin serves; `*.example.com` matches any subdomain. */
  twinHosts?: readonly string[];
  rootDir?: string;
  includeGlobs?: string[];
}

const DEFAULT_INCLUDE_GLOBS = ['apps/server/**/*.ts', 'packages/**/*.ts'];

/** Test code, seed data, generated code, and packages that only ship to a browser. */
const DEFAULT_IGNORE_GLOBS = [
  '**/*.spec.ts',
  '**/*.test.ts',
  '**/*.d.ts',
  '**/*.stories.ts',
  '**/__mocks__/**',
  '**/__snapshots__/**',
  '**/.next/**',
  '**/coverage/**',
  '**/dist/**',
  '**/e2e/**',
  '**/fixtures/**',
  '**/generated/**',
  '**/mocks/**',
  '**/node_modules/**',
  '**/seeds/**',
  '**/test/**',
  'packages/{create,desktop-core,fonts,hooks,next-config,props,styles,tsconfig,twins,ui}/**',
];

/**
 * Hosts that are not a provider the app calls: Genfeed's own, reserved test
 * names, and identifiers that only appear as a namespace or a placeholder.
 */
const NOT_A_PROVIDER = [
  /(?:^|\.)genfeed\.(?:ai|internal|invalid|localhost)$/u,
  /(?:^|\.)example(?:\.(?:com|net|org))?$/u,
  /\.(?:invalid|localhost|test)$/u,
  /^(?:acme\.com|myblog\.com|jsonapi\.org|schema\.org|www\.w3\.org|xyflow\.com)$/u,
  /^(?:cdn\.loadtest)$/u,
];

const URL_HOST = /\b(?:https?|wss?):\/\/([a-z0-9][a-z0-9.-]*\.[a-z]{2,})/giu;
const TRAILING_DOT = /\.$/u;
const MINIMUM_REASON_LENGTH = 12;

export const PROVIDER_HOSTS_BASELINE_PATH =
  'scripts/architecture/provider-hosts.baseline.json';

function normalizePath(file: string): string {
  return file.replaceAll('\\', '/');
}

export function extractHosts(source: string): string[] {
  const hosts = new Set<string>();
  for (const match of source.matchAll(URL_HOST)) {
    hosts.add(match[1].toLowerCase().replace(TRAILING_DOT, ''));
  }
  return [...hosts];
}

function loadBaseline(rootDir: string): ProviderHostBaseline {
  return JSON.parse(
    readFileSync(path.join(rootDir, PROVIDER_HOSTS_BASELINE_PATH), 'utf8'),
  ) as ProviderHostBaseline;
}

async function registryHosts(): Promise<string[]> {
  const { createProviderTwins } = await import(
    '../../packages/twins/src/registry'
  );
  return createProviderTwins({
    apiOrigin: 'http://127.0.0.1:3010',
    stripeWebhookSecret: fakeStripeWebhookSecret(),
  }).flatMap((twin) => [...twin.hosts]);
}

function twinNamed(
  hosts: readonly string[],
): (host: string) => string | undefined {
  const routes = buildHostRoutes([
    { hosts, name: 'registry', start: () => Promise.reject() },
  ]);
  return (host) => resolveTwin(routes, host)?.name;
}

export async function runCheckProviderHosts(
  options: ProviderHostOptions = {},
): Promise<{
  fileCount: number;
  hostCount: number;
  violations: ProviderHostViolation[];
}> {
  const rootDir = options.rootDir ?? process.cwd();
  const baseline = options.baseline ?? loadBaseline(rootDir);
  const isTwinned = twinNamed(options.twinHosts ?? (await registryHosts()));
  const files = globSync(options.includeGlobs ?? DEFAULT_INCLUDE_GLOBS, {
    absolute: true,
    cwd: rootDir,
    ignore: DEFAULT_IGNORE_GLOBS,
    nodir: true,
  }).sort();

  const filesByHost = new Map<string, string[]>();
  for (const filePath of files) {
    const file = normalizePath(path.relative(rootDir, filePath));
    for (const host of extractHosts(readFileSync(filePath, 'utf8'))) {
      if (NOT_A_PROVIDER.some((pattern) => pattern.test(host))) {
        continue;
      }
      filesByHost.set(host, [...(filesByHost.get(host) ?? []), file]);
    }
  }

  const violations: ProviderHostViolation[] = [];
  for (const [host, hostFiles] of filesByHost) {
    if (isTwinned(host) === undefined && baseline.hosts[host] === undefined) {
      violations.push({
        file: hostFiles[0],
        host,
        kind: 'unlisted-host',
        message: `${hostFiles[0]} names "${host}", which has no twin and no entry in ${PROVIDER_HOSTS_BASELINE_PATH}. Add a twin, or list the host there with the reason it has none.`,
      });
    }
  }
  for (const [host, reason] of Object.entries(baseline.hosts)) {
    const twin = isTwinned(host);
    if (twin !== undefined) {
      violations.push({
        host,
        kind: 'twinned-baseline',
        message: `"${host}" is now served by a twin: remove its entry from ${PROVIDER_HOSTS_BASELINE_PATH}.`,
      });
    } else if (!filesByHost.has(host)) {
      violations.push({
        host,
        kind: 'stale-baseline',
        message: `"${host}" no longer appears in source: remove its entry from ${PROVIDER_HOSTS_BASELINE_PATH}.`,
      });
    }
    if (reason.trim().length < MINIMUM_REASON_LENGTH) {
      violations.push({
        host,
        kind: 'weak-reason',
        message: `The baseline entry for "${host}" needs a reason of at least ${MINIMUM_REASON_LENGTH} characters.`,
      });
    }
  }
  return { fileCount: files.length, hostCount: filesByHost.size, violations };
}

function isMainModule(): boolean {
  const entryPoint = process.argv[1];
  return Boolean(entryPoint) && path.resolve(entryPoint) === __filename;
}

if (isMainModule()) {
  runCheckProviderHosts()
    .then((result) => {
      if (result.violations.length > 0) {
        console.error('Provider host violations (#12042):');
        for (const violation of result.violations) {
          console.error(`- ${violation.message}`);
        }
        process.exit(1);
      }
      console.log(
        `Provider host guard passed: ${result.hostCount} host(s) across ${result.fileCount} file(s) each have a twin or a baseline reason.`,
      );
    })
    .catch((error: unknown) => {
      console.error(error);
      process.exit(1);
    });
}

#!/usr/bin/env node

/**
 * Lists the Playwright files that reference what a pull request changed.
 *
 * `e2e-spec-impact.mjs` fails a PR that removes copy a spec still asserts. It
 * does not see a changed route, a changed test id or a changed API endpoint, so
 * #11778 and #11783 each broke a spec they never touched. This check reads the
 * diff, names each route, test id and endpoint the PR changed, and lists every
 * spec, page object or fixture under `playwright/` that mentions one. It never
 * fails: it tells the author and the reviewer which specs to read before the
 * nightly Playwright run does.
 *
 *   node scripts/ci/e2e-spec-references.mjs --base <sha> [--head <ref>]
 */

import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPOSITORY_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const COMMAND_MAX_BUFFER = 100 * 1024 * 1024;
const E2E_ROOT = 'playwright/';
const E2E_FILE_PATTERN = /^playwright\/.+\.(?:tsx?|mjs|json)$/;
const ROUTE_FILE_PATTERN =
  /^apps\/web\/app\/(.+)\/(?:page|layout|route)\.(?:tsx?|jsx?)$/;
const SHIPPED_SOURCE_PATTERN = /^(?:apps\/web|packages)\/.+\.(?:tsx?|jsx?)$/;
const NON_SHIPPED_PATTERN =
  /(?:\.(?:spec|test|stories)\.[cm]?[jt]sx?$|(?:^|\/)(?:__tests__|__mocks__|__fixtures__|fixtures|tests?|node_modules|dist|\.next)\/|\.d\.ts$)/;
const ENDPOINT_FILE_PATTERN =
  /^(?:packages\/services|apps\/web\/src)\/.+\.(?:tsx?|jsx?)$/;
const TEST_ID_PATTERN =
  /\b(?:data-testid|data-test-id|testId)\s*=\s*\{?\s*(['"`])([A-Za-z][\w:.-]*)\1/g;
const ENDPOINT_LITERAL_PATTERN =
  /(['"`])(\/[a-z][a-z0-9-]*(?:\/[a-z0-9_-]+|\/\$\{[^}]+\})*)\1/g;
const MIN_TEST_ID_LENGTH = 5;
const MIN_ENDPOINT_LENGTH = 6;
const MIN_ROUTE_LENGTH = 4;
const MAX_LISTED_SPECS = 40;
const ROUTE_GROUP_PATTERN = /^\(.*\)$/;
const DYNAMIC_SEGMENT_PATTERN = /^\[.*\]$|^@/;
const TRAILING_SLASH_PATTERN = /\/$/;
const LEADING_SLASH_PATTERN = /^\//;
const DIFF_OLD_PREFIX_PATTERN = /^a\//;
const DIFF_NEW_PREFIX_PATTERN = /^b\//;
const REGEX_ESCAPE_PATTERN = /[.*+?^${}()|[\]\\]/g;

/** `apps/web/app/(app)/[org]/[brand]/discovery/ads/page.tsx` -> `discovery/ads`. */
export function routeTail(routeDirectory) {
  const segments = routeDirectory
    .split('/')
    .filter((segment) => segment && !ROUTE_GROUP_PATTERN.test(segment))
    .map((segment) => (DYNAMIC_SEGMENT_PATTERN.test(segment) ? null : segment));
  const lastDynamic = segments.lastIndexOf(null);
  const tail = segments.slice(lastDynamic + 1).filter(Boolean);
  return tail.join('/');
}

/** Static route tails of every changed `page`, `layout` or `route` file. */
export function changedRoutes(changedFiles) {
  const routes = new Set();
  for (const file of changedFiles) {
    const match = ROUTE_FILE_PATTERN.exec(file);
    if (!match) continue;
    const tail = routeTail(match[1]);
    if (tail.length >= MIN_ROUTE_LENGTH) routes.add(tail);
  }
  return [...routes];
}

/** Test ids on changed (added or removed) lines of shipped sources. */
export function changedTestIds(diffText) {
  const ids = new Set();
  for (const line of changedLines(diffText, (file) => isShipped(file))) {
    for (const match of line.matchAll(TEST_ID_PATTERN)) {
      if (match[2].length >= MIN_TEST_ID_LENGTH && !match[2].includes('$')) {
        ids.add(match[2]);
      }
    }
  }
  return [...ids];
}

/** API paths on changed lines of the files that call the API. */
export function changedEndpoints(diffText) {
  const endpoints = new Set();
  for (const line of changedLines(diffText, (file) =>
    ENDPOINT_FILE_PATTERN.test(file),
  )) {
    for (const match of line.matchAll(ENDPOINT_LITERAL_PATTERN)) {
      const staticPart = match[2]
        .split('/${')[0]
        .replace(TRAILING_SLASH_PATTERN, '');
      if (staticPart.length >= MIN_ENDPOINT_LENGTH) {
        endpoints.add(staticPart.replace(LEADING_SLASH_PATTERN, ''));
      }
    }
  }
  return [...endpoints];
}

function isShipped(file) {
  return SHIPPED_SOURCE_PATTERN.test(file) && !NON_SHIPPED_PATTERN.test(file);
}

function* changedLines(diffText, isWanted) {
  let current = null;
  let isHeader = false;
  for (const line of diffText.split('\n')) {
    if (line.startsWith('diff --git ')) {
      isHeader = true;
      current = null;
    } else if (line.startsWith('@@')) {
      isHeader = false;
    } else if (isHeader) {
      if (line.startsWith('--- ')) {
        current = line.slice(4).replace(DIFF_OLD_PREFIX_PATTERN, '');
      } else if (line.startsWith('+++ ') && line !== '+++ /dev/null') {
        current = line.slice(4).replace(DIFF_NEW_PREFIX_PATTERN, '');
      }
    } else if (
      current &&
      isWanted(current) &&
      !NON_SHIPPED_PATTERN.test(current) &&
      (line.startsWith('+') || line.startsWith('-'))
    ) {
      yield line.slice(1);
    }
  }
}

function boundaryPattern(text) {
  const escaped = text.replace(REGEX_ESCAPE_PATTERN, '\\$&');
  return new RegExp(`(?:^|[^A-Za-z0-9_-])${escaped}(?:$|[^A-Za-z0-9_-])`);
}

/**
 * Playwright files that mention a changed route, test id or endpoint.
 * `specs` carry the text as it stands after the PR.
 */
export function findReferences({ endpoints, routes, specs, testIds }) {
  const kinds = [
    ['route', routes],
    ['test id', testIds],
    ['endpoint', endpoints],
  ];
  const results = [];
  for (const spec of specs) {
    const hits = [];
    for (const [kind, values] of kinds) {
      for (const value of values) {
        if (boundaryPattern(value).test(spec.content)) {
          hits.push({ kind, value });
        }
      }
    }
    if (hits.length > 0) results.push({ file: spec.file, hits });
  }
  return results.sort((a, b) => b.hits.length - a.hits.length);
}

export function describeReferences(references, touchedFiles) {
  const touched = new Set(touchedFiles);
  const lines = [
    '### Playwright files that reference what this PR changed',
    '',
    'Read these before the nightly run does. A file this PR did not touch can still be the one that breaks.',
    '',
  ];
  for (const { file, hits } of references.slice(0, MAX_LISTED_SPECS)) {
    const note = touched.has(file) ? 'touched by this PR' : 'not touched';
    const detail = hits
      .slice(0, 6)
      .map(({ kind, value }) => `${kind} \`${value}\``)
      .join(', ');
    lines.push(`- \`${file}\` (${note}): ${detail}`);
  }
  if (references.length > MAX_LISTED_SPECS) {
    lines.push(`- ... and ${references.length - MAX_LISTED_SPECS} more`);
  }
  return lines.join('\n');
}

function git(args) {
  return execFileSync('git', args, {
    cwd: REPOSITORY_ROOT,
    encoding: 'utf8',
    maxBuffer: COMMAND_MAX_BUFFER,
  });
}

function loadSpecs() {
  return git(['ls-files', '-z', '--', E2E_ROOT])
    .split('\0')
    .filter((file) => E2E_FILE_PATTERN.test(file))
    .map((file) => ({
      content: readFileSync(path.join(REPOSITORY_ROOT, file), 'utf8'),
      file,
    }));
}

function parseArgs(argv) {
  const args = { base: process.env.CI_BASE_SHA ?? '', head: 'HEAD' };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--base') args.base = argv[++index];
    else if (argv[index] === '--head') args.head = argv[++index];
  }
  return args;
}

function run() {
  const { base, head } = parseArgs(process.argv.slice(2));
  if (!base) {
    console.log('No base SHA (not a pull request); skipping spec references.');
    return 0;
  }
  const changedFiles = git([
    'diff',
    '--no-renames',
    '--name-only',
    '-z',
    base,
    head,
  ])
    .split('\0')
    .filter(Boolean);
  const diff = git([
    'diff',
    '--no-renames',
    '-U0',
    '--no-color',
    base,
    head,
    '--',
    'apps/web',
    'packages',
  ]);
  const references = findReferences({
    endpoints: changedEndpoints(diff),
    routes: changedRoutes(changedFiles),
    specs: loadSpecs(),
    testIds: changedTestIds(diff),
  });
  if (references.length === 0) {
    console.log(
      'No Playwright file references a changed route, test id or endpoint.',
    );
    return 0;
  }
  const report = describeReferences(references, changedFiles);
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exit(run());
}

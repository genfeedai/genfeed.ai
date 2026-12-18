/**
 * Guard: app routes come from the central `APP_ROUTES` constant tree (and the
 * `createBrandAppRoute` / `createOrganizationAppRoute` builders), never from
 * string literals.
 *
 * The canonical route constants live in
 * `packages/contracts/src/constants/routes.constant.ts`. Restating a route as a
 * literal means a later rename updates the constant but leaves a dead link behind.
 *
 * WHAT THIS FLAGS:
 *   - Any string or template literal in app source that starts with a known route
 *     root: links, config objects, path comparisons, defaults. The roots are
 *     derived from `APP_ROUTES`, so a new route is covered as soon as it exists.
 *   - Any other literal path given to a navigation sink (`href`/`to`, `push()`,
 *     `redirect()`, `useOrgUrl()` helpers). It names no known route, so it is
 *     most likely a link to a page that was removed.
 *   - Playwright `.goto()` calls and shared route-render helpers whose route is
 *     inside a known app-route family, including dynamic descendants.
 *
 * WHAT THIS DELIBERATELY IGNORES:
 *   - API endpoint paths, which can share a first segment with a page
 *     (`/settings`, `/agent/threads`). The files that own them are excluded.
 *   - Unit tests, story fixtures, and `routes.constant.ts` itself.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { globSync } from 'glob';
import ts from 'typescript';
import {
  APP_ROUTE_PREFIXES,
  APP_ROUTES,
} from '../packages/contracts/src/constants/routes.constant';

const QUERY_OR_HASH_PATTERN = /[?#]/;
const ROUTE_ROOT_PATTERN = /^\/([a-z][\w-]*)(?=[/?#]|$)/i;

const logger = {
  error: (message: string) =>
    console.error(`[CheckHardcodedAppRoutes] ${message}`),
  log: (message: string) => console.log(`[CheckHardcodedAppRoutes] ${message}`),
};

const INCLUDE_GLOBS = [
  'apps/web/**/*.{ts,tsx}',
  'packages/{agent,contexts,helpers,hooks,ui,utils}/**/*.{ts,tsx}',
];

const PLAYWRIGHT_INCLUDE_GLOBS = ['playwright/e2e/**/*.{ts,tsx}'];

const EXCLUDE_GLOBS = [
  '**/*.test.*',
  '**/*.spec.*',
  '**/*.mdx',
  '**/*.md',
  '**/node_modules/**',
  '**/dist/**',
  '**/.next/**',
  '**/routes.constant.ts',
  // Marketplace surface — its nav (/free, /prompts, /images, /library, ...) are
  // marketplace-app routes, NOT the studio APP_ROUTES tree. Out of scope here.
  '**/topbars/MarketplaceTopbar.tsx',
  // Public marketing surface — its nav (/studio, /library, /research, ...) are
  // public website landing pages, NOT the studio APP_ROUTES tree (whose roots
  // differ, e.g. LIBRARY.ROOT = /library). Out of scope here.
  '**/topbars/WebsiteTopbar.tsx',
  // API endpoints and websocket channels, not pages.
  'apps/web/src/lib/api/**',
  'packages/agent/src/services/agent-api/**',
  'packages/utils/network/websocket.util.ts',
];

function collectRouteValues(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value];
  }
  if (!value || typeof value !== 'object') {
    return [];
  }
  return Object.values(value).flatMap(collectRouteValues);
}

const CANONICAL_NON_ROOT_ROUTE_VALUES = [
  ...new Set([
    ...collectRouteValues(APP_ROUTES),
    ...collectRouteValues(APP_ROUTE_PREFIXES),
  ]),
].filter((route) => route !== APP_ROUTES.ROOT);

const ROUTE_ROOTS = new Set(
  CANONICAL_NON_ROOT_ROUTE_VALUES.map(getRouteRoot).filter(
    (root): root is string => root !== undefined,
  ),
);

const ROUTE_LITERAL = `(['"\`])(\\/(?:${[...ROUTE_ROOTS].join('|')})(?:[/?#][^'"\`$]*)?)\\1`;

/** First segment of an absolute path, or undefined for anything else. */
function getRouteRoot(value: string): string | undefined {
  return ROUTE_ROOT_PATTERN.exec(value)?.[1];
}

const NAVIGATION_ATTRIBUTES = new Set(['href', 'to']);
const NAVIGATION_CALLS = new Set([
  'activeHref',
  'href',
  'orgHref',
  'permanentRedirect',
  'push',
  'redirect',
]);

const PLAYWRIGHT_GOTO_PATTERN = new RegExp(
  `\\.goto\\(\\s*${ROUTE_LITERAL}`,
  'g',
);

const PLAYWRIGHT_ROUTE_HELPER_PATTERN = new RegExp(
  `\\b(?:assertHealthy|assertRouteRenders|goToSettings|navigateTo)\\(\\s*[^,]+,\\s*${ROUTE_LITERAL}`,
  'g',
);

export type Violation = {
  file: string;
  line: number;
  path: string;
};

const ADMIN_SOURCE_PREFIX = 'apps/web/app/(protected)/admin/';
const ADMIN_ESCAPE_LITERAL = `(['"\`])(\\/(?!admin(?:[/?#]|$))[^'"\`\\n]*)\\1`;
const ADMIN_ESCAPE_PATTERNS = [
  new RegExp(`\\b(?:href|to)=\\{?\\s*${ADMIN_ESCAPE_LITERAL}`, 'g'),
  new RegExp(
    `(?:push|replace|redirect|assign)\\(\\s*${ADMIN_ESCAPE_LITERAL}`,
    'g',
  ),
  new RegExp(`\\b(?:href|to):\\s*${ADMIN_ESCAPE_LITERAL}`, 'g'),
  new RegExp(`\\bbasePath\\s*=\\s*${ADMIN_ESCAPE_LITERAL}`, 'g'),
  new RegExp(`\\bpathname\\s*(?:===|!==)\\s*${ADMIN_ESCAPE_LITERAL}`, 'g'),
];

function collect(
  content: string,
  pattern: RegExp,
  filePath: string,
  rootDir: string,
  violations: Violation[],
  shouldFlag: (routePath: string) => boolean,
): void {
  for (const match of content.matchAll(pattern)) {
    const routePath = match[2];
    if (!routePath || !shouldFlag(routePath)) {
      continue;
    }
    const index = match.index ?? 0;
    const line = content.slice(0, index).split('\n').length;
    violations.push({
      file: path.relative(rootDir, filePath),
      line,
      path: routePath,
    });
  }
}

function shouldFlagPlaywrightRoute(routePath: string): boolean {
  const pathname = routePath.split(QUERY_OR_HASH_PATTERN, 1)[0] ?? routePath;
  return CANONICAL_NON_ROOT_ROUTE_VALUES.some(
    (canonicalRoute) =>
      pathname === canonicalRoute || pathname.startsWith(`${canonicalRoute}/`),
  );
}

/** Text of a literal up to its first interpolation, or undefined. */
function getLiteralText(node: ts.Node): string | undefined {
  return ts.isStringLiteralLike(node) || ts.isTemplateHead(node)
    ? node.text
    : undefined;
}

function getCalleeName(call: ts.CallExpression): string | undefined {
  if (ts.isIdentifier(call.expression)) {
    return call.expression.text;
  }
  return ts.isPropertyAccessExpression(call.expression)
    ? call.expression.name.text
    : undefined;
}

/** Whether a literal's value is what a link or navigation call receives. */
function isNavigationTarget(literal: ts.Node): boolean {
  let node = ts.isTemplateHead(literal) ? literal.parent : literal;
  while (
    ts.isParenthesizedExpression(node.parent) ||
    ts.isBinaryExpression(node.parent) ||
    ts.isJsxExpression(node.parent) ||
    (ts.isConditionalExpression(node.parent) && node.parent.condition !== node)
  ) {
    node = node.parent;
  }

  const { parent } = node;
  if (ts.isJsxAttribute(parent) || ts.isPropertyAssignment(parent)) {
    return NAVIGATION_ATTRIBUTES.has(parent.name.getText());
  }
  return (
    ts.isCallExpression(parent) &&
    parent.arguments[0] === node &&
    NAVIGATION_CALLS.has(getCalleeName(parent) ?? '')
  );
}

export function findHardcodedAppRoutes(
  content: string,
  file: string,
): Violation[] {
  const sourceFile = ts.createSourceFile(
    file,
    content,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const violations: Violation[] = [];

  const visit = (node: ts.Node): void => {
    const routePath = getLiteralText(node);
    const root = routePath === undefined ? undefined : getRouteRoot(routePath);
    if (
      routePath !== undefined &&
      root !== undefined &&
      (ROUTE_ROOTS.has(root) || isNavigationTarget(node))
    ) {
      const { line } = sourceFile.getLineAndCharacterOfPosition(
        node.getStart(sourceFile),
      );
      violations.push({ file, line: line + 1, path: routePath });
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);

  return violations;
}

function findViolations(filePath: string, rootDir: string): Violation[] {
  const content = readFileSync(filePath, 'utf8');
  const relativeFilePath = path
    .relative(rootDir, filePath)
    .replaceAll('\\', '/');
  const violations = findHardcodedAppRoutes(content, relativeFilePath);
  if (relativeFilePath.startsWith(ADMIN_SOURCE_PREFIX)) {
    violations.push(
      ...findAdminRouteContainmentViolations(content, relativeFilePath),
    );
  }

  return violations;
}

export function findAdminRouteContainmentViolations(
  content: string,
  file: string,
): Violation[] {
  const violations: Violation[] = [];

  for (const pattern of ADMIN_ESCAPE_PATTERNS) {
    for (const match of content.matchAll(pattern)) {
      const routePath = match[2];
      if (!routePath) {
        continue;
      }

      const index = match.index ?? 0;
      violations.push({
        file,
        line: content.slice(0, index).split('\n').length,
        path: routePath,
      });
    }
  }

  return violations.sort(
    (left, right) =>
      left.line - right.line || left.path.localeCompare(right.path),
  );
}

function findPlaywrightViolations(
  filePath: string,
  rootDir: string,
): Violation[] {
  const content = readFileSync(filePath, 'utf8');
  const violations: Violation[] = [];
  collect(
    content,
    PLAYWRIGHT_GOTO_PATTERN,
    filePath,
    rootDir,
    violations,
    shouldFlagPlaywrightRoute,
  );
  collect(
    content,
    PLAYWRIGHT_ROUTE_HELPER_PATTERN,
    filePath,
    rootDir,
    violations,
    shouldFlagPlaywrightRoute,
  );
  return violations;
}

export function runCheckHardcodedAppRoutes(): { violations: Violation[] } {
  const rootDir = process.cwd();
  const files = globSync(INCLUDE_GLOBS, {
    absolute: true,
    ignore: EXCLUDE_GLOBS,
    nodir: true,
  });
  const playwrightFiles = globSync(PLAYWRIGHT_INCLUDE_GLOBS, {
    absolute: true,
    ignore: ['**/node_modules/**', '**/dist/**'],
    nodir: true,
  });

  const allViolations: Violation[] = [];
  for (const filePath of files) {
    allViolations.push(...findViolations(filePath, rootDir));
  }
  for (const filePath of playwrightFiles) {
    allViolations.push(...findPlaywrightViolations(filePath, rootDir));
  }

  return { violations: allViolations };
}

function isMainModule(): boolean {
  const entryPoint = process.argv[1];
  return Boolean(entryPoint) && path.resolve(entryPoint) === __filename;
}

if (isMainModule()) {
  const { violations } = runCheckHardcodedAppRoutes();

  if (violations.length > 0) {
    logger.error(
      'Hardcoded app routes found. Use APP_ROUTES.*' +
        ' constants, or createBrandAppRoute / createOrganizationAppRoute for' +
        ' org/brand-scoped links (both from @genfeedai/contracts/constants). Playwright' +
        ' navigation calls must use the same route contract.',
    );
    for (const violation of violations) {
      logger.error(
        `- ${violation.file}:${violation.line} → '${violation.path}'`,
      );
    }
    process.exit(1);
  }

  logger.log('No hardcoded app routes found.');
}

/**
 * Ratchet: an API route that names no API-key scope (#9129, #9200).
 *
 * `ApiKeyAuthGuard` holds a route without `@RequiredScopes` to a baseline: any
 * one resource write scope is enough to call it. A key limited to
 * `images:create` therefore reaches every undecorated POST, PUT, PATCH and
 * DELETE. A new mutating handler must say which scope it needs
 * (`@RequiredScopes(...)`, on the handler or the class) or that it changes no
 * tenant data (`@ApiKeyReadAccess()`).
 *
 * A handler marked `@Public()` (on the method or the class) is skipped: the
 * global auth guard returns before any key is read, so no key scope applies.
 * It is not skipped when it also names `@UseGuards(ApiKeyAuthGuard)`.
 *
 * Existing handlers are baselined by file, class and method. New ones fail,
 * stale entries fail, and `check:ratchet-growth` stops a PR appending to the
 * list.
 *
 * A route that reads (GET, HEAD, SSE) is held to the same rule without a list:
 * `check:ratchet-growth` compares this branch with its base commit through
 * `findNewUnscopedReadRoutes` and fails when a read handler names no scope that
 * the base did not already have. It also fails when one loses its scope.
 *
 *   bun run check:api-key-route-scopes
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { globSync } from 'glob';
import ts from 'typescript';
import { API_KEY_ROUTE_SCOPE_BASELINE } from './api-key-route-scopes.baseline';
import { parseSourceFile } from './parse-source-file';

const DEFAULT_INCLUDE_GLOBS = ['apps/server/api/src/**/*.controller.ts'];

const DEFAULT_IGNORE_GLOBS = [
  '**/*.spec.ts',
  '**/*.test.ts',
  '**/dist/**',
  '**/node_modules/**',
];

const MUTATING_METHOD_DECORATORS: ReadonlySet<string> = new Set([
  'Delete',
  'Patch',
  'Post',
  'Put',
]);

const READ_METHOD_DECORATORS: ReadonlySet<string> = new Set([
  'All',
  'Get',
  'Head',
  'Options',
  'Sse',
]);

const PUBLIC_DECORATOR = 'Public';
const API_KEY_GUARD = 'ApiKeyAuthGuard';

const SCOPE_DECORATORS: ReadonlySet<string> = new Set([
  'ApiKeyReadAccess',
  'BrandReadScopes',
  'LibraryReadScopes',
  'RequiredScopes',
]);

export type UnscopedRoute = {
  file: string;
  /** `<file>::<Class>.<method>`, the baseline key. */
  key: string;
  line: number;
};

export type ApiKeyRouteScopeViolation =
  | { kind: 'new-unscoped-route'; message: string; route: UnscopedRoute }
  | { entry: string; kind: 'stale-baseline-entry'; message: string };

export type ApiKeyRouteScopeCheckOptions = {
  baseline?: readonly string[];
  ignoreGlobs?: string[];
  includeGlobs?: string[];
  rootDir?: string;
};

export type ApiKeyRouteScopeCheckResult = {
  mutatingRouteCount: number;
  readRouteCount: number;
  scannedFileCount: number;
  unscopedReadRoutes: UnscopedRoute[];
  unscopedRoutes: UnscopedRoute[];
  violations: ApiKeyRouteScopeViolation[];
};

function compareText(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

function decoratorName(decorator: ts.Decorator): string | undefined {
  const expression = ts.isCallExpression(decorator.expression)
    ? decorator.expression.expression
    : decorator.expression;

  return ts.isIdentifier(expression) ? expression.text : undefined;
}

function decoratorNames(node: ts.HasDecorators): string[] {
  return (ts.getDecorators(node) ?? []).flatMap((decorator) => {
    const name = decoratorName(decorator);
    return name ? [name] : [];
  });
}

/** `@UseGuards(ApiKeyAuthGuard)` runs the key check even on a `@Public()` route. */
function usesApiKeyGuard(node: ts.HasDecorators): boolean {
  return (ts.getDecorators(node) ?? []).some(
    (decorator) =>
      ts.isCallExpression(decorator.expression) &&
      decoratorName(decorator) === 'UseGuards' &&
      decorator.expression.arguments.some(
        (argument) =>
          ts.isIdentifier(argument) && argument.text === API_KEY_GUARD,
      ),
  );
}

type CollectedRoutes = { total: number; unscoped: UnscopedRoute[] };

function collectRoutes(
  file: string,
  content: string,
  methodDecorators: ReadonlySet<string>,
): CollectedRoutes {
  const sourceFile = parseSourceFile(file, content, true);
  const unscoped: UnscopedRoute[] = [];
  let total = 0;

  sourceFile.forEachChild((node) => {
    if (!ts.isClassDeclaration(node) || !node.name) {
      return;
    }
    const classDecorators = decoratorNames(node);
    if (!classDecorators.includes('Controller')) {
      return;
    }
    const isClassScoped = classDecorators.some((name) =>
      SCOPE_DECORATORS.has(name),
    );
    const isClassPublic =
      classDecorators.includes(PUBLIC_DECORATOR) && !usesApiKeyGuard(node);

    for (const member of node.members) {
      if (!ts.isMethodDeclaration(member) || !ts.isIdentifier(member.name)) {
        continue;
      }
      const names = decoratorNames(member);
      if (!names.some((name) => methodDecorators.has(name))) {
        continue;
      }
      total += 1;
      if (
        isClassScoped ||
        isClassPublic ||
        (names.includes(PUBLIC_DECORATOR) && !usesApiKeyGuard(member)) ||
        names.some((name) => SCOPE_DECORATORS.has(name))
      ) {
        continue;
      }
      unscoped.push({
        file,
        key: `${file}::${node.name.text}.${member.name.text}`,
        line:
          sourceFile.getLineAndCharacterOfPosition(member.getStart(sourceFile))
            .line + 1,
      });
    }
  });

  return { total, unscoped };
}

/** Read handlers in one controller's source that name no API-key scope. */
export function collectUnscopedReadRoutes(
  file: string,
  content: string,
): UnscopedRoute[] {
  return collectRoutes(file, content, READ_METHOD_DECORATORS).unscoped;
}

/**
 * Read handlers that name no scope on this branch and did not already on the
 * base. `readBase` returns a controller's source at the base, or null when the
 * base has no such file; `renames` maps an old path to its new one.
 */
export function findNewUnscopedReadRoutes(options: {
  readBase: (file: string) => string | null;
  renames?: ReadonlyMap<string, string>;
  rootDir?: string;
}): UnscopedRoute[] {
  const oldPaths = new Map(
    [...(options.renames ?? [])].map(([from, to]) => [to, from]),
  );
  const byFile = Map.groupBy(
    runApiKeyRouteScopeCheck({ rootDir: options.rootDir }).unscopedReadRoutes,
    (route) => route.file,
  );

  return [...byFile].flatMap(([file, routes]) => {
    const base = options.readBase(oldPaths.get(file) ?? file);
    const known = new Set(
      base === null
        ? []
        : collectUnscopedReadRoutes(file, base).map((route) => route.key),
    );
    return routes.filter((route) => !known.has(route.key));
  });
}

export function runApiKeyRouteScopeCheck(
  options: ApiKeyRouteScopeCheckOptions = {},
): ApiKeyRouteScopeCheckResult {
  const rootDir = path.resolve(options.rootDir ?? process.cwd());
  const baseline = options.baseline ?? API_KEY_ROUTE_SCOPE_BASELINE;
  const files = globSync(options.includeGlobs ?? DEFAULT_INCLUDE_GLOBS, {
    absolute: true,
    cwd: rootDir,
    ignore: options.ignoreGlobs ?? DEFAULT_IGNORE_GLOBS,
    nodir: true,
  }).sort(compareText);

  let mutatingRouteCount = 0;
  let readRouteCount = 0;
  const unscopedRoutes: UnscopedRoute[] = [];
  const unscopedReadRoutes: UnscopedRoute[] = [];
  for (const filePath of files) {
    const file = path.relative(rootDir, filePath).replaceAll('\\', '/');
    const content = readFileSync(filePath, 'utf8');
    const mutating = collectRoutes(file, content, MUTATING_METHOD_DECORATORS);
    const reads = collectRoutes(file, content, READ_METHOD_DECORATORS);
    mutatingRouteCount += mutating.total;
    readRouteCount += reads.total;
    unscopedRoutes.push(...mutating.unscoped);
    unscopedReadRoutes.push(...reads.unscoped);
  }
  unscopedRoutes.sort((left, right) => compareText(left.key, right.key));

  const baselined = new Set(baseline);
  const found = new Set(unscopedRoutes.map((route) => route.key));
  const violations: ApiKeyRouteScopeViolation[] = [];

  for (const route of unscopedRoutes) {
    if (!baselined.has(route.key)) {
      violations.push({
        kind: 'new-unscoped-route',
        message:
          'mutating route names no API-key scope. Add @RequiredScopes(...) for the resource it changes, or @ApiKeyReadAccess() when it changes no tenant data. Do not add it to the baseline.',
        route,
      });
    }
  }
  for (const entry of baseline) {
    if (!found.has(entry)) {
      violations.push({
        entry,
        kind: 'stale-baseline-entry',
        message:
          'Baseline entry no longer matches an unscoped mutating route. Remove it from scripts/architecture/api-key-route-scopes.baseline.ts so the ratchet only shrinks.',
      });
    }
  }

  return {
    mutatingRouteCount,
    readRouteCount,
    scannedFileCount: files.length,
    unscopedReadRoutes,
    unscopedRoutes,
    violations,
  };
}

function main(): void {
  const result = runApiKeyRouteScopeCheck();

  if (result.violations.length > 0) {
    console.error('check:api-key-route-scopes failed (#9129):');
    for (const violation of result.violations) {
      const location =
        violation.kind === 'new-unscoped-route'
          ? `${violation.route.file}:${violation.route.line} ${violation.route.key.split('::')[1]}`
          : violation.entry;
      console.error(`- ${location} ${violation.message}`);
    }
    process.exit(1);
  }

  console.log(
    `check:api-key-route-scopes — ${result.scannedFileCount} controllers scanned; ` +
      `${result.unscopedRoutes.length} of ${result.mutatingRouteCount} mutating routes baselined without a scope, no new ones; ` +
      `${result.unscopedReadRoutes.length} of ${result.readRouteCount} read routes name no scope yet.`,
  );
}

if (import.meta.main) {
  try {
    main();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`check:api-key-route-scopes — ${message}`);
    process.exit(1);
  }
}

/**
 * Every API route declares how API keys may use it (#9129, #9200).
 *
 * `ApiKeyAuthGuard` refuses API keys on a route that declares nothing. A route
 * must name the scope it needs (`@RequiredScopes(...)` or a set built on it, on
 * the handler or the class), say that any key that can read may call it because
 * it changes no tenant data (`@ApiKeyReadAccess()`), or be `@Public()`.
 *
 * `@Public()` does not count when the route or its class also names
 * `@UseGuards(ApiKeyAuthGuard)`, which reads the key anyway. An empty
 * `@RequiredScopes()` names no scope and does not count either.
 *
 * This reads one file at a time. Routes inherited from a base controller are
 * covered by `api-key-route-declarations.spec.ts`, which reads the classes.
 *
 *   bun run check:api-key-route-scopes
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { globSync } from 'glob';
import ts from 'typescript';
import { parseSourceFile } from './parse-source-file';

const DEFAULT_INCLUDE_GLOBS = ['apps/server/api/src/**/*.controller.ts'];

const DEFAULT_IGNORE_GLOBS = [
  '**/*.spec.ts',
  '**/*.test.ts',
  '**/dist/**',
  '**/node_modules/**',
];

const ROUTE_DECORATORS: ReadonlySet<string> = new Set([
  'All',
  'Delete',
  'Get',
  'Head',
  'Options',
  'Patch',
  'Post',
  'Put',
  'Sse',
]);

const PUBLIC_DECORATOR = 'Public';
const API_KEY_GUARD = 'ApiKeyAuthGuard';

const REQUIRED_SCOPES = 'RequiredScopes';

/** Decorators that declare the access without taking arguments. */
const ACCESS_DECORATORS: ReadonlySet<string> = new Set([
  'ApiKeyReadAccess',
  'BrandReadScopes',
  'LibraryReadScopes',
]);

export type UndeclaredRoute = {
  file: string;
  line: number;
  /** `<Class>.<method>` */
  name: string;
};

export type ApiKeyRouteScopeCheckOptions = {
  ignoreGlobs?: string[];
  includeGlobs?: string[];
  rootDir?: string;
};

export type ApiKeyRouteScopeCheckResult = {
  routeCount: number;
  scannedFileCount: number;
  undeclaredRoutes: UndeclaredRoute[];
};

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

function declaresAccess(node: ts.HasDecorators): boolean {
  return (ts.getDecorators(node) ?? []).some((decorator) => {
    const name = decoratorName(decorator);
    if (name === REQUIRED_SCOPES) {
      return (
        ts.isCallExpression(decorator.expression) &&
        decorator.expression.arguments.length > 0
      );
    }
    return name !== undefined && ACCESS_DECORATORS.has(name);
  });
}

type CollectedRoutes = { total: number; undeclared: UndeclaredRoute[] };

function collectRoutes(file: string, content: string): CollectedRoutes {
  const sourceFile = parseSourceFile(file, content, true);
  const undeclared: UndeclaredRoute[] = [];
  let total = 0;

  sourceFile.forEachChild((node) => {
    if (!ts.isClassDeclaration(node) || !node.name) {
      return;
    }
    const classNames = decoratorNames(node);
    if (!classNames.includes('Controller')) {
      return;
    }

    for (const member of node.members) {
      if (!ts.isMethodDeclaration(member) || !ts.isIdentifier(member.name)) {
        continue;
      }
      const names = decoratorNames(member);
      if (!names.some((name) => ROUTE_DECORATORS.has(name))) {
        continue;
      }
      total += 1;
      const isPublic = [...classNames, ...names].includes(PUBLIC_DECORATOR);
      const readsKey = usesApiKeyGuard(node) || usesApiKeyGuard(member);
      if (
        (isPublic && !readsKey) ||
        declaresAccess(node) ||
        declaresAccess(member)
      ) {
        continue;
      }
      undeclared.push({
        file,
        line:
          sourceFile.getLineAndCharacterOfPosition(member.getStart(sourceFile))
            .line + 1,
        name: `${node.name.text}.${member.name.text}`,
      });
    }
  });

  return { total, undeclared };
}

export function runApiKeyRouteScopeCheck(
  options: ApiKeyRouteScopeCheckOptions = {},
): ApiKeyRouteScopeCheckResult {
  const rootDir = path.resolve(options.rootDir ?? process.cwd());
  const files = globSync(options.includeGlobs ?? DEFAULT_INCLUDE_GLOBS, {
    absolute: true,
    cwd: rootDir,
    ignore: options.ignoreGlobs ?? DEFAULT_IGNORE_GLOBS,
    nodir: true,
  }).sort();

  const collected = files.map((filePath) =>
    collectRoutes(
      path.relative(rootDir, filePath).replaceAll('\\', '/'),
      readFileSync(filePath, 'utf8'),
    ),
  );

  return {
    routeCount: collected.reduce((sum, routes) => sum + routes.total, 0),
    scannedFileCount: files.length,
    undeclaredRoutes: collected.flatMap((routes) => routes.undeclared),
  };
}

function main(): void {
  const result = runApiKeyRouteScopeCheck();

  if (result.undeclaredRoutes.length > 0) {
    console.error('check:api-key-route-scopes failed (#9200):');
    for (const route of result.undeclaredRoutes) {
      console.error(
        `- ${route.file}:${route.line} ${route.name} declares no API-key access. Add @RequiredScopes(...) for the resource it reads or changes, or @ApiKeyReadAccess() when it changes no tenant data and any key that can read may call it.`,
      );
    }
    process.exit(1);
  }

  console.log(
    `check:api-key-route-scopes — ${result.scannedFileCount} controllers scanned; all ${result.routeCount} routes declare their API-key access.`,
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

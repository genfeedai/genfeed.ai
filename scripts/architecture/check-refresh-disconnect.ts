/**
 * Guardrail: token-refresh disconnects must go through the shared helper
 * (`disconnectBrandAccountUnlessRefreshedByPeer` / `disconnectUnlessRefreshedByPeer`)
 * in `apps/server/api/src/collections/credentials/utils/credential-refresh-disconnect.util.ts`.
 *
 * Why: a provider that rotates refresh tokens rejects the loser of a concurrent
 * refresh race with the spent token. Writing `isConnected: false` directly on
 * refresh failure disconnects a healthy channel that a peer already refreshed
 * (#12075, #12368).
 *
 * Manual user disconnects, OAuth pending rows, and cleanup scripts are not
 * token-refresh paths and stay outside this rule.
 *
 *   bun run check:refresh-disconnect
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { globSync } from 'glob';
import * as ts from 'typescript';
import { parseSourceFile, scriptKindFor } from './parse-source-file';

export type RefreshDisconnectViolation = {
  file: string;
  line: number;
  scope: string;
};

const ROOT = path.resolve(import.meta.dirname, '../..');
const ALLOWED_WRITER_FILE =
  'apps/server/api/src/collections/credentials/utils/credential-refresh-disconnect.util.ts';

const INCLUDE_GLOBS = ['apps/server/**/*.ts'];
const IGNORE_GLOBS = [
  '**/node_modules/**',
  '**/dist/**',
  '**/generated/**',
  '**/*.d.ts',
  '**/*.spec.ts',
  '**/*.test.ts',
  '**/__tests__/**',
  '**/tests/**',
  '**/__fixtures__/**',
  '**/fixtures/**',
];

const REFRESH_FILE_PATTERN = /(?:token-refresh|refresh-disconnect)/i;
const REFRESH_NAME_PATTERN = /refresh/i;

function toPosix(filePath: string): string {
  return filePath.split(path.sep).join('/');
}

function relativeToRoot(absolutePath: string): string {
  return toPosix(path.relative(ROOT, absolutePath));
}

function propertyNameText(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) {
    return name.text;
  }
  return null;
}

function isDisconnectedFlagAssignment(node: ts.Node): boolean {
  return (
    ts.isPropertyAssignment(node) &&
    propertyNameText(node.name) === 'isConnected' &&
    node.initializer.kind === ts.SyntaxKind.FalseKeyword
  );
}

/** Collects `this.<method>()` names called anywhere inside `root`. */
function collectThisMethodCalls(root: ts.Node): Set<string> {
  const called = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.expression.kind === ts.SyntaxKind.ThisKeyword
    ) {
      called.add(node.expression.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return called;
}

/**
 * Inside a class, returns the set of method names reachable from any method
 * whose name mentions `refresh` (e.g., `refreshToken` -> `markDisconnected`).
 */
function findRefreshReachableMethods(
  cls: ts.ClassLikeDeclaration,
): Set<string> {
  const methods = new Map<string, ts.MethodDeclaration>();
  const edges = new Map<string, Set<string>>();

  for (const member of cls.members) {
    if (!ts.isMethodDeclaration(member) || !member.name) {
      continue;
    }
    const name = propertyNameText(member.name);
    if (!name) {
      continue;
    }
    methods.set(name, member);
    edges.set(name, collectThisMethodCalls(member));
  }

  const reachable = new Set<string>();
  const queue: string[] = [];
  for (const name of methods.keys()) {
    if (REFRESH_NAME_PATTERN.test(name)) {
      reachable.add(name);
      queue.push(name);
    }
  }

  while (queue.length > 0) {
    const current = queue.shift() as string;
    for (const target of edges.get(current) ?? []) {
      if (methods.has(target) && !reachable.has(target)) {
        reachable.add(target);
        queue.push(target);
      }
    }
  }

  return reachable;
}

export function scanRefreshDisconnectContent(
  file: string,
  content: string,
): RefreshDisconnectViolation[] {
  const normalizedFile = toPosix(file);
  if (normalizedFile === ALLOWED_WRITER_FILE) {
    return [];
  }

  const sourceFile = parseSourceFile(
    normalizedFile,
    content,
    scriptKindFor(normalizedFile),
  );
  const isRefreshFile = REFRESH_FILE_PATTERN.test(normalizedFile);
  const violations: RefreshDisconnectViolation[] = [];

  const checkSubtree = (node: ts.Node, scope: string): void => {
    const visit = (current: ts.Node): void => {
      if (isDisconnectedFlagAssignment(current)) {
        const { line } = sourceFile.getLineAndCharacterOfPosition(
          current.getStart(sourceFile),
        );
        violations.push({
          file: normalizedFile,
          line: line + 1,
          scope,
        });
      }
      ts.forEachChild(current, visit);
    };
    visit(node);
  };

  const walk = (node: ts.Node): void => {
    if (ts.isClassLike(node)) {
      const refreshMethods = findRefreshReachableMethods(node);
      for (const member of node.members) {
        if (ts.isMethodDeclaration(member) && member.name) {
          const methodName = propertyNameText(member.name) ?? '<anonymous>';
          if (isRefreshFile || refreshMethods.has(methodName)) {
            checkSubtree(member, methodName);
            continue;
          }
        }
        if (isRefreshFile) {
          checkSubtree(member, path.basename(normalizedFile));
        }
      }
      return;
    }

    if (ts.isFunctionDeclaration(node) && node.name) {
      if (isRefreshFile || REFRESH_NAME_PATTERN.test(node.name.text)) {
        checkSubtree(node, node.name.text);
        return;
      }
    }

    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      (ts.isArrowFunction(node.initializer) ||
        ts.isFunctionExpression(node.initializer) ||
        ts.isCallExpression(node.initializer))
    ) {
      if (isRefreshFile || REFRESH_NAME_PATTERN.test(node.name.text)) {
        checkSubtree(node.initializer, node.name.text);
        return;
      }
    }

    if (isRefreshFile && isDisconnectedFlagAssignment(node)) {
      const { line } = sourceFile.getLineAndCharacterOfPosition(
        node.getStart(sourceFile),
      );
      violations.push({
        file: normalizedFile,
        line: line + 1,
        scope: path.basename(normalizedFile),
      });
      return;
    }

    ts.forEachChild(node, walk);
  };

  walk(sourceFile);
  return violations;
}

export function scanRefreshDisconnectFiles(
  includeGlobs = INCLUDE_GLOBS,
  ignoreGlobs = IGNORE_GLOBS,
): RefreshDisconnectViolation[] {
  const files = globSync(includeGlobs, {
    absolute: true,
    cwd: ROOT,
    ignore: ignoreGlobs,
    nodir: true,
  });

  const violations: RefreshDisconnectViolation[] = [];
  for (const absolutePath of files) {
    const file = relativeToRoot(absolutePath);
    let content: string;
    try {
      content = readFileSync(absolutePath, 'utf8');
    } catch {
      continue;
    }
    violations.push(...scanRefreshDisconnectContent(file, content));
  }

  return violations.sort((a, b) =>
    a.file === b.file ? a.line - b.line : a.file.localeCompare(b.file),
  );
}

export function formatRefreshDisconnectReport(
  violations: readonly RefreshDisconnectViolation[],
): string {
  if (violations.length === 0) {
    return 'check:refresh-disconnect: OK — all token-refresh disconnects route through the shared helper.\n';
  }

  const lines = [
    'check:refresh-disconnect: direct `isConnected: false` write in a token-refresh path is forbidden.',
    'Only `disconnectBrandAccountUnlessRefreshedByPeer` / `disconnectUnlessRefreshedByPeer` in `credential-refresh-disconnect.util.ts` may write `isConnected: false` on refresh failure:',
    ...violations.map(
      (v) =>
        `  - ${v.file}:${v.line} (${v.scope}): route this disconnect through disconnectBrandAccountUnlessRefreshedByPeer / disconnectUnlessRefreshedByPeer instead of writing \`isConnected: false\` directly.`,
    ),
  ];

  return `${lines.join('\n')}\n`;
}

function main(): void {
  const violations = scanRefreshDisconnectFiles();
  const report = formatRefreshDisconnectReport(violations);
  if (violations.length > 0) {
    process.stderr.write(report);
    process.exit(1);
  }
  process.stdout.write(report);
}

const isMain =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename);

if (isMain) {
  main();
}

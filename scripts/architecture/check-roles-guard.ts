/**
 * Two role checks on API controllers.
 *
 * 1. A role requirement that nothing enforces (below).
 * 2. Write routes must state who may call them. `ReadOnlyRoleGuard` is global
 *    and closes every write route to analytics and support members unless the
 *    route declares roles, `@SkipRoles()`, `@ApiKeyReadAccess()` or
 *    `@AnyMemberWrite()`. A route that declares none gets that default, so new
 *    ones must not add to the per-file baseline in
 *    `write-role-declarations.baseline.json`; they declare their roles or the
 *    any-member marker instead.
 *
 * Guard against a role requirement that nothing enforces.
 *
 * `@RolesDecorator(...)` only stores metadata. `RolesGuard` reads it, and the
 * guard is not global, so a route that declares a role without
 * `@UseGuards(RolesGuard)` (on the class or on that method) is open to every
 * signed-in user. This check fails on that combination.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { globSync } from 'glob';
import ts from 'typescript';

export type RolesGuardSource = {
  file: string;
  source: string;
};

export type RolesGuardViolation = {
  file: string;
  line: number;
  message: string;
};

const DEFAULT_SOURCE_GLOBS = ['apps/server/api/src/**/*.controller.ts'];
const DEFAULT_IGNORE_GLOBS = [
  '**/node_modules/**',
  '**/dist/**',
  '**/*.{spec,test}.ts',
];

const ROLES_DECORATOR = 'RolesDecorator';
const USE_GUARDS = 'UseGuards';
const ROLES_GUARD = 'RolesGuard';

function decoratorsOf(node: ts.Node): readonly ts.Decorator[] {
  return ts.canHaveDecorators(node) ? (ts.getDecorators(node) ?? []) : [];
}

function callName(decorator: ts.Decorator): string | undefined {
  const { expression } = decorator;
  if (
    ts.isCallExpression(expression) &&
    ts.isIdentifier(expression.expression)
  ) {
    return expression.expression.text;
  }
  return undefined;
}

function hasRolesDecorator(node: ts.Node): boolean {
  return decoratorsOf(node).some(
    (decorator) => callName(decorator) === ROLES_DECORATOR,
  );
}

function hasRolesGuard(node: ts.Node): boolean {
  return decoratorsOf(node).some((decorator) => {
    if (callName(decorator) !== USE_GUARDS) {
      return false;
    }
    const call = decorator.expression as ts.CallExpression;
    return call.arguments.some(
      (argument) => ts.isIdentifier(argument) && argument.text === ROLES_GUARD,
    );
  });
}

export function findRolesGuardViolations(
  sources: readonly RolesGuardSource[],
): RolesGuardViolation[] {
  const violations: RolesGuardViolation[] = [];

  for (const { file, source } of sources) {
    const sourceFile = ts.createSourceFile(
      file,
      source,
      ts.ScriptTarget.Latest,
      true,
    );

    const report = (node: ts.Node, subject: string) => {
      const { line } = sourceFile.getLineAndCharacterOfPosition(
        node.getStart(sourceFile),
      );
      violations.push({
        file,
        line: line + 1,
        message: `${subject} uses @${ROLES_DECORATOR} without @${USE_GUARDS}(${ROLES_GUARD}); the role is never checked`,
      });
    };

    const visit = (node: ts.Node) => {
      if (ts.isClassDeclaration(node)) {
        const classGuarded = hasRolesGuard(node);
        if (!classGuarded && hasRolesDecorator(node)) {
          report(node, `class ${node.name?.text ?? '(anonymous)'}`);
        }
        for (const member of node.members) {
          if (
            ts.isMethodDeclaration(member) &&
            !classGuarded &&
            hasRolesDecorator(member) &&
            !hasRolesGuard(member)
          ) {
            report(member, `method ${member.name.getText(sourceFile)}`);
          }
        }
      }
      ts.forEachChild(node, visit);
    };

    visit(sourceFile);
  }

  return violations;
}

const WRITE_VERBS = new Set(['Post', 'Put', 'Patch', 'Delete']);
const WRITE_DECLARATIONS = new Set([
  ROLES_DECORATOR,
  'SkipRoles',
  'AnyMemberWrite',
  'ApiKeyReadAccess',
]);
const READ_ONLY_GUARD = 'ReadOnlyRoleGuard';
const APP_MODULE = 'apps/server/api/src/app.module.ts';
export const WRITE_BASELINE_FILE =
  'scripts/architecture/write-role-declarations.baseline.json';

export type WriteRoleBaseline = Record<string, number>;

function declaredNames(node: ts.Node): Set<string> {
  return new Set(
    decoratorsOf(node)
      .map((decorator) => callName(decorator))
      .filter((name): name is string => name !== undefined),
  );
}

/** Write handlers per file that declare no roles and no any-member marker. */
export function countUndeclaredWriteHandlers(
  sources: readonly RolesGuardSource[],
): WriteRoleBaseline {
  const counts: WriteRoleBaseline = {};

  for (const { file, source } of sources) {
    const sourceFile = ts.createSourceFile(
      file,
      source,
      ts.ScriptTarget.Latest,
      true,
    );

    for (const node of sourceFile.statements) {
      if (!ts.isClassDeclaration(node)) {
        continue;
      }
      const classNames = declaredNames(node);
      if (classNames.has('AnyMemberWrite')) {
        continue;
      }
      for (const member of node.members) {
        if (!ts.isMethodDeclaration(member)) {
          continue;
        }
        const names = declaredNames(member);
        const isWrite = [...names].some((name) => WRITE_VERBS.has(name));
        const isDeclared = [...names].some((name) =>
          WRITE_DECLARATIONS.has(name),
        );
        if (isWrite && !isDeclared) {
          counts[file] = (counts[file] ?? 0) + 1;
        }
      }
    }
  }

  return counts;
}

export function findWriteRoleViolations(
  sources: readonly RolesGuardSource[],
  baseline: WriteRoleBaseline,
  appModuleSource: string,
): RolesGuardViolation[] {
  const violations: RolesGuardViolation[] = [];

  if (
    !new RegExp(
      `provide:\\s*APP_GUARD,\\s*useExisting:\\s*${READ_ONLY_GUARD}\\b`,
    ).test(appModuleSource)
  ) {
    violations.push({
      file: APP_MODULE,
      line: 1,
      message: `${READ_ONLY_GUARD} must be registered as a global APP_GUARD; analytics and support members would otherwise write freely`,
    });
  }

  const counts = countUndeclaredWriteHandlers(sources);
  for (const [file, count] of Object.entries(counts)) {
    const allowed = baseline[file] ?? 0;
    if (count > allowed) {
      violations.push({
        file,
        line: 1,
        message: `${count - allowed} new write handler(s) declare no roles; add @RolesDecorator (with @UseGuards(RolesGuard)), @AnyMemberWrite() for a member's own state, or @ApiKeyReadAccess() for a POST that changes nothing`,
      });
    }
  }

  return violations;
}

export function runRolesGuardCheck(
  options: { rootDir?: string; writeBaseline?: boolean } = {},
): {
  scannedFileCount: number;
  violations: RolesGuardViolation[];
} {
  const rootDir = options.rootDir ?? process.cwd();
  const files = globSync(DEFAULT_SOURCE_GLOBS, {
    cwd: rootDir,
    ignore: DEFAULT_IGNORE_GLOBS,
    nodir: true,
  })
    .map((file) => file.replaceAll('\\', '/'))
    .sort((left, right) => left.localeCompare(right));

  const sources = files.map((file) => ({
    file,
    source: readFileSync(path.join(rootDir, file), 'utf8'),
  }));
  const baselinePath = path.join(rootDir, WRITE_BASELINE_FILE);
  const baseline: WriteRoleBaseline = existsSync(baselinePath)
    ? (JSON.parse(readFileSync(baselinePath, 'utf8')) as WriteRoleBaseline)
    : {};
  const appModulePath = path.join(rootDir, APP_MODULE);

  if (options.writeBaseline) {
    writeFileSync(
      baselinePath,
      `${JSON.stringify(countUndeclaredWriteHandlers(sources), null, 2)}\n`,
    );
  }

  return {
    scannedFileCount: files.length,
    violations: [
      ...findRolesGuardViolations(sources),
      ...findWriteRoleViolations(
        sources,
        options.writeBaseline
          ? countUndeclaredWriteHandlers(sources)
          : baseline,
        existsSync(appModulePath) ? readFileSync(appModulePath, 'utf8') : '',
      ),
    ],
  };
}

if (import.meta.main) {
  const result = runRolesGuardCheck({
    writeBaseline: process.argv.includes('--write-baseline'),
  });

  if (result.violations.length > 0) {
    console.error('Role requirements that nothing enforces:');
    for (const violation of result.violations) {
      console.error(
        `- ${violation.file}:${violation.line} ${violation.message}`,
      );
    }
    process.exit(1);
  }

  console.log(
    `Roles guard check passed across ${result.scannedFileCount} controller file(s).`,
  );
}

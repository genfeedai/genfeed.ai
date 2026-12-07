/**
 * Guard against a role requirement that nothing enforces.
 *
 * `@RolesDecorator(...)` only stores metadata. `RolesGuard` reads it, and the
 * guard is not global, so a route that declares a role without
 * `@UseGuards(RolesGuard)` (on the class or on that method) is open to every
 * signed-in user. This check fails on that combination.
 */

import { readFileSync } from 'node:fs';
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

export function runRolesGuardCheck(options: { rootDir?: string } = {}): {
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

  return {
    scannedFileCount: files.length,
    violations: findRolesGuardViolations(
      files.map((file) => ({
        file,
        source: readFileSync(path.join(rootDir, file), 'utf8'),
      })),
    ),
  };
}

if (import.meta.main) {
  const result = runRolesGuardCheck();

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

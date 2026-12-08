/**
 * Guardrail: credit holds bound to generation outputs must have a failure
 * settlement path (`GenerationBillingService.releaseOutput`), and quote-group
 * reconciliation must settle abandoned pre-provider-id failures
 * (`persistAbandonedQuoteGroupFailures`, #12349, #12371).
 *
 * Why: ledger property tests (#11695) verify the ledger balances once a
 * settlement reaches it, but paths that bind a hold and then fail without
 * calling `generationBilling.releaseOutput`, or reconcile quote-group holds
 * without recording outputs that timed out before a provider id existed, strand
 * reserved credits until expiry.
 *
 *   bun run check:credit-hold-settlement
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { globSync } from 'glob';
import * as ts from 'typescript';
import { parseSourceFile, scriptKindFor } from './parse-source-file';

export type CreditHoldSettlementViolation = {
  file: string;
  message: string;
  rule: 'abandoned_quote_group' | 'missing_failure_release';
};

const ROOT = path.resolve(import.meta.dirname, '../..');
const API_SRC = 'apps/server/api/src';
const QUOTE_GROUP_SERVICE_FILE =
  'apps/server/api/src/collections/credits/services/generation-quote-group.service.ts';

const INCLUDE_GLOBS = [
  `${API_SRC}/collections/**/*.ts`,
  `${API_SRC}/endpoints/**/*.ts`,
];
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

const BIND_OUTPUT_PATTERN = /\bgenerationBilling\.bindOutput\(/;
const RELEASE_OUTPUT_PATTERN = /\bgenerationBilling\.releaseOutput\(/;
const FEATURE_SCOPE_PATTERN =
  /^apps\/server\/api\/src\/(collections|endpoints)\/([^/]+)\//;
const V1_ENDPOINT_SCOPE_PATTERN =
  /^apps\/server\/api\/src\/endpoints\/v1\/([^/]+)\//;

function toPosix(filePath: string): string {
  return filePath.split(path.sep).join('/');
}

function featureScopeOf(file: string): string | null {
  const match = file.match(FEATURE_SCOPE_PATTERN);
  if (!match) {
    return null;
  }
  const [, rootKind, name] = match;
  if (rootKind === 'collections' && name === 'credits') {
    return null;
  }
  if (rootKind === 'endpoints' && name === 'v1') {
    const v1Match = file.match(V1_ENDPOINT_SCOPE_PATTERN);
    return v1Match ? `endpoints/v1/${v1Match[1]}` : null;
  }
  return `${rootKind}/${name}`;
}

function propertyNameText(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) {
    return name.text;
  }
  return null;
}

function collectCalledIdentifiers(root: ts.Node): Set<string> {
  const names = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      if (ts.isIdentifier(node.expression)) {
        names.add(node.expression.text);
      } else if (ts.isPropertyAccessExpression(node.expression)) {
        names.add(node.expression.name.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return names;
}

/**
 * Verifies that every feature scope (`collections/<x>` or `endpoints/<x>`)
 * containing `generationBilling.bindOutput(` also settles failure holds via
 * `generationBilling.releaseOutput(`.
 */
export function checkBindReleaseSymmetry(
  files: ReadonlyArray<{ content: string; file: string }>,
): CreditHoldSettlementViolation[] {
  const binders = new Map<string, string[]>();
  const releasers = new Set<string>();

  for (const { content, file } of files) {
    const normalized = toPosix(file);
    const scope = featureScopeOf(normalized);
    if (!scope) {
      continue;
    }
    if (BIND_OUTPUT_PATTERN.test(content)) {
      const list = binders.get(scope) ?? [];
      list.push(normalized);
      binders.set(scope, list);
    }
    if (RELEASE_OUTPUT_PATTERN.test(content)) {
      releasers.add(scope);
    }
  }

  const violations: CreditHoldSettlementViolation[] = [];
  for (const [scope, bindingFiles] of [...binders.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    if (releasers.has(scope)) {
      continue;
    }
    for (const file of bindingFiles.sort()) {
      violations.push({
        file,
        message: `${scope} binds generation credit holds (\`generationBilling.bindOutput\`) in ${file} without any \`generationBilling.releaseOutput\` failure settlement path. Route caught generation failures through \`GenerationBillingService.releaseOutput\`.`,
        rule: 'missing_failure_release',
      });
    }
  }

  return violations;
}

/**
 * Verifies that `GenerationQuoteGroupService.reconcile` records abandoned
 * pre-provider-id failures (`persistAbandonedQuoteGroupFailures`) before
 * settling quote-group holds (#12349, e120c087f8).
 */
export function checkQuoteGroupAbandonedSettlement(
  file: string,
  content: string,
): CreditHoldSettlementViolation[] {
  const normalized = toPosix(file);
  const sourceFile = parseSourceFile(
    normalized,
    content,
    scriptKindFor(normalized),
  );

  const methodCalls = new Map<string, Set<string>>();
  let hasReconcile = false;

  const visit = (node: ts.Node): void => {
    if (ts.isClassLike(node)) {
      for (const member of node.members) {
        if (!ts.isMethodDeclaration(member) || !member.name) {
          continue;
        }
        const name = propertyNameText(member.name);
        if (!name) {
          continue;
        }
        if (name === 'reconcile') {
          hasReconcile = true;
        }
        methodCalls.set(name, collectCalledIdentifiers(member));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);

  if (!hasReconcile) {
    return [
      {
        file: normalized,
        message:
          'GenerationQuoteGroupService.reconcile is missing; quote-group hold reconciliation must call `persistAbandonedQuoteGroupFailures` before settling holds.',
        rule: 'abandoned_quote_group',
      },
    ];
  }

  // BFS from `reconcile` over same-class helper methods to verify
  // `persistAbandonedQuoteGroupFailures` is invoked during reconciliation.
  const visited = new Set<string>(['reconcile']);
  const queue = ['reconcile'];
  let callsPersistAbandoned = false;

  while (queue.length > 0) {
    const current = queue.shift() as string;
    const called = methodCalls.get(current);
    if (!called) {
      continue;
    }
    if (called.has('persistAbandonedQuoteGroupFailures')) {
      callsPersistAbandoned = true;
      break;
    }
    for (const next of called) {
      if (methodCalls.has(next) && !visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }

  if (!callsPersistAbandoned) {
    return [
      {
        file: normalized,
        message:
          'GenerationQuoteGroupService.reconcile does not invoke `persistAbandonedQuoteGroupFailures` before settling holds. Outputs failed by the timeout cron before any provider id existed would keep their quote-group hold reserved (#12349, #12371).',
        rule: 'abandoned_quote_group',
      },
    ];
  }

  return [];
}

export function runCreditHoldSettlementCheck(
  rootDir = ROOT,
): CreditHoldSettlementViolation[] {
  const matched = globSync(INCLUDE_GLOBS, {
    absolute: true,
    cwd: rootDir,
    ignore: IGNORE_GLOBS,
    nodir: true,
  });

  const files = matched.map((absolutePath) => ({
    content: readFileSync(absolutePath, 'utf8'),
    file: toPosix(path.relative(rootDir, absolutePath)),
  }));

  const violations = checkBindReleaseSymmetry(files);

  const quoteGroupPath = path.join(rootDir, QUOTE_GROUP_SERVICE_FILE);
  const quoteGroupContent = readFileSync(quoteGroupPath, 'utf8');
  violations.push(
    ...checkQuoteGroupAbandonedSettlement(
      QUOTE_GROUP_SERVICE_FILE,
      quoteGroupContent,
    ),
  );

  return violations;
}

export function formatCreditHoldSettlementReport(
  violations: readonly CreditHoldSettlementViolation[],
): string {
  if (violations.length === 0) {
    return 'check:credit-hold-settlement: OK — every bound credit hold path has failure settlement and abandoned quote-group reconciliation.\n';
  }

  return [
    'check:credit-hold-settlement: uncovered credit hold settlement path detected (#12371):',
    ...violations.map((v) => `  - [${v.rule}] ${v.file}: ${v.message}`),
  ]
    .join('\n')
    .concat('\n');
}

function main(): void {
  const violations = runCreditHoldSettlementCheck();
  const report = formatCreditHoldSettlementReport(violations);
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

/**
 * Guard against request bodies that are never validated.
 *
 * The API runs Nest's `ValidationPipe`, which validates a `@Body()` against the
 * class named in its type. An interface, a type alias, an object literal type,
 * `unknown` or `Record<...>` is erased at runtime, so the pipe has nothing to
 * check and the handler reads whatever the caller sent.
 *
 * A `@Body()` parameter in an API controller must be typed with a DTO class
 * (or parse the body with a zod schema inside the handler and take `unknown`
 * only after marking the line `body-validation-audit: ignore`). Controllers
 * that still take an unvalidated body are listed in `BODY_VALIDATION_ALLOWANCES`
 * with their count; a count that grows or shrinks fails, so the list only gets
 * shorter.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { globSync } from 'glob';
import ts from 'typescript';

export type BodyValidationSource = {
  file: string;
  source: string;
};

export type BodyValidationViolation = {
  file: string;
  line: number;
  message: string;
};

export type BodyValidationAllowance = {
  count: number;
  file: string;
};

export type BodyValidationOptions = {
  allowances?: readonly BodyValidationAllowance[];
  ignoreGlobs?: string[];
  rootDir?: string;
  sourceGlobs?: string[];
};

const DEFAULT_SOURCE_GLOBS = ['apps/server/api/src/**/*.controller.ts'];

const DEFAULT_IGNORE_GLOBS = [
  '**/node_modules/**',
  '**/dist/**',
  '**/*.{spec,test}.ts',
];

const IGNORE_MARKER = 'body-validation-audit: ignore';

/** Names that are interfaces by convention. */
const INTERFACE_NAME = /^I[A-Z]/u;

const BODY_MENTION = /@Body\(/u;

/** Controllers that still take an unvalidated body. Tracked in #12466. */
export const BODY_VALIDATION_ALLOWANCES: readonly BodyValidationAllowance[] = [
  {
    count: 1,
    file: 'apps/server/api/src/collections/agent-memories/controllers/agent-memories.controller.ts',
  },
  {
    count: 2,
    file: 'apps/server/api/src/collections/agent-threads/controllers/agent-threads.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/collections/api-keys/controllers/api-keys.controller.ts',
  },
  {
    count: 2,
    file: 'apps/server/api/src/collections/articles/controllers/transformations/articles-transformations.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/collections/branded-generation-receipts/controllers/branded-generation-feedback.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/collections/images/controllers/transformations/images-resize.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/collections/ingredients/controllers/ingredient-exports.controller.ts',
  },
  {
    count: 2,
    file: 'apps/server/api/src/collections/organizations/controllers/organizations-settings.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/collections/outliers/controllers/outliers.controller.ts',
  },
  {
    count: 2,
    file: 'apps/server/api/src/collections/outreach-campaigns/controllers/outreach-campaign-targets.controller.ts',
  },
  {
    count: 2,
    file: 'apps/server/api/src/collections/personas/controllers/personas-content.controller.ts',
  },
  {
    count: 8,
    file: 'apps/server/api/src/collections/post-groups/controllers/post-groups.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/collections/publish-approvals/controllers/publish-approvals.controller.ts',
  },
  {
    count: 2,
    file: 'apps/server/api/src/collections/reply-bot-configs/controllers/reply-bot-configs.controller.ts',
  },
  {
    count: 2,
    file: 'apps/server/api/src/collections/videos/controllers/transformations/edits/videos-edits.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/collections/videos/controllers/transformations/resize/videos-resize.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/collections/workflows/controllers/webhooks.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/endpoints/admin/credit-holds/credit-holds.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/endpoints/admin/customer-instances/admin-customer-instances.controller.ts',
  },
  {
    count: 2,
    file: 'apps/server/api/src/endpoints/admin/model-pricing/model-detail.controller.ts',
  },
  {
    count: 3,
    file: 'apps/server/api/src/endpoints/admin/model-pricing/model-pricing.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/endpoints/admin/operator-keys/operator-keys.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/endpoints/admin/organization-api-keys/organization-api-keys.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/endpoints/admin/organization-brands/organization-brand-os.controller.ts',
  },
  {
    count: 3,
    file: 'apps/server/api/src/endpoints/admin/organization-brands/organization-brands.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/endpoints/admin/organization-credits/organization-credits.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/endpoints/admin/organization-members/organization-members.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/endpoints/admin/outlier-library/outlier-library.controller.ts',
  },
  {
    count: 3,
    file: 'apps/server/api/src/endpoints/admin/system-notifications/system-notifications.controller.ts',
  },
  {
    count: 3,
    file: 'apps/server/api/src/endpoints/ads-research/ads-research.controller.ts',
  },
  { count: 1, file: 'apps/server/api/src/endpoints/dev/dev.controller.ts' },
  {
    count: 4,
    file: 'apps/server/api/src/services/ads-gateway/ads-gateway-write.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/agent-threading/controllers/agent-thread-runtime.controller.ts',
  },
  {
    count: 3,
    file: 'apps/server/api/src/services/bot-gateway/bot-gateway.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/beehiiv/controllers/beehiiv.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/devto/controllers/devto.controller.ts',
  },
  {
    count: 2,
    file: 'apps/server/api/src/services/integrations/facebook/controllers/facebook.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/instagram/controllers/instagram.controller.ts',
  },
  {
    count: 2,
    file: 'apps/server/api/src/services/integrations/meta-ads/controllers/meta-ads-bulk.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/meta-ads/controllers/meta-ads-optimization.controller.ts',
  },
  {
    count: 5,
    file: 'apps/server/api/src/services/integrations/meta-ads/controllers/meta-ads.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/openai-llm/controllers/openai-oauth.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/opuspro/controllers/opuspro.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/pinterest/controllers/pinterest.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/shopify/controllers/shopify.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/telegram/controllers/telegram-group-connect.controller.ts',
  },
  {
    count: 2,
    file: 'apps/server/api/src/services/integrations/threads/controllers/threads-callback.controller.ts',
  },
  {
    count: 2,
    file: 'apps/server/api/src/services/integrations/whatsapp/controllers/whatsapp.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/wordpress/controllers/wordpress.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/telegram-bot/telegram-bot.controller.ts',
  },
];

function hasBodyDecorator(parameter: ts.ParameterDeclaration): boolean {
  return (ts.getDecorators(parameter) ?? []).some((decorator) => {
    const expression = decorator.expression;
    return (
      ts.isCallExpression(expression) &&
      ts.isIdentifier(expression.expression) &&
      expression.expression.text === 'Body'
    );
  });
}

function describeUnvalidatedType(
  type: ts.TypeNode | undefined,
  declaredShapes: ReadonlySet<string>,
): string | undefined {
  if (type === undefined) return 'no type';
  if (type.kind === ts.SyntaxKind.UnknownKeyword) return '`unknown`';
  if (type.kind === ts.SyntaxKind.AnyKeyword) return '`any`';
  if (ts.isTypeLiteralNode(type)) return 'an object literal type';
  if (ts.isIntersectionTypeNode(type) || ts.isUnionTypeNode(type)) {
    return 'a union or intersection type';
  }
  if (ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName)) {
    const name = type.typeName.text;
    if (name === 'Record') return '`Record`';
    if (declaredShapes.has(name)) return `\`${name}\` (an interface or alias)`;
    if (INTERFACE_NAME.test(name)) return `\`${name}\` (an interface)`;
  }
  return undefined;
}

function collectDeclaredShapes(sourceFile: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (
      ts.isInterfaceDeclaration(statement) ||
      ts.isTypeAliasDeclaration(statement)
    ) {
      names.add(statement.name.text);
    }
  }
  return names;
}

export function findBodyValidationViolations(
  sources: readonly BodyValidationSource[],
): BodyValidationViolation[] {
  const violations: BodyValidationViolation[] = [];

  for (const { file, source } of sources) {
    if (!BODY_MENTION.test(source)) continue;
    const sourceFile = ts.createSourceFile(
      file,
      source,
      ts.ScriptTarget.Latest,
      true,
    );
    const declaredShapes = collectDeclaredShapes(sourceFile);
    const lines = source.split('\n');

    const visit = (node: ts.Node): void => {
      if (ts.isParameter(node) && hasBodyDecorator(node)) {
        const kind = describeUnvalidatedType(node.type, declaredShapes);
        if (kind !== undefined) {
          const { line } = sourceFile.getLineAndCharacterOfPosition(
            node.getStart(),
          );
          const audited = [lines[line - 1], lines[line]].some((text) =>
            (text ?? '').includes(IGNORE_MARKER),
          );
          if (!audited) {
            violations.push({
              file,
              line: line + 1,
              message: `\`@Body()\` is typed ${kind}, which is erased at runtime so nothing validates it. Type it with a DTO class that has class-validator decorators.`,
            });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }

  return violations.sort(
    (left, right) =>
      left.file.localeCompare(right.file) || left.line - right.line,
  );
}

/** Violations the allowances do not cover, and allowances that no longer match. */
export function applyAllowances(
  violations: readonly BodyValidationViolation[],
  allowances: readonly BodyValidationAllowance[],
): BodyValidationViolation[] {
  const byFile = new Map<string, BodyValidationViolation[]>();
  for (const violation of violations) {
    byFile.set(violation.file, [
      ...(byFile.get(violation.file) ?? []),
      violation,
    ]);
  }
  const allowed = new Map(allowances.map((a) => [a.file, a]));

  const remaining: BodyValidationViolation[] = [];
  for (const [file, found] of byFile) {
    const allowance = allowed.get(file);
    if (!allowance || found.length > allowance.count) remaining.push(...found);
  }
  for (const allowance of allowances) {
    const found = byFile.get(allowance.file)?.length ?? 0;
    if (found < allowance.count) {
      remaining.push({
        file: allowance.file,
        line: 1,
        message: `BODY_VALIDATION_ALLOWANCES lists ${allowance.count} body parameter(s) here but the file has ${found}. Lower the count or delete the entry.`,
      });
    }
  }
  return remaining.sort(
    (left, right) =>
      left.file.localeCompare(right.file) || left.line - right.line,
  );
}

export function listBodyValidationViolations(
  options: Pick<
    BodyValidationOptions,
    'ignoreGlobs' | 'rootDir' | 'sourceGlobs'
  > = {},
): { files: string[]; violations: BodyValidationViolation[] } {
  const rootDir = options.rootDir ?? process.cwd();
  const files = globSync(options.sourceGlobs ?? DEFAULT_SOURCE_GLOBS, {
    cwd: rootDir,
    ignore: options.ignoreGlobs ?? DEFAULT_IGNORE_GLOBS,
    nodir: true,
  })
    .map((file) => file.replaceAll('\\', '/'))
    .sort((left, right) => left.localeCompare(right));

  return {
    files,
    violations: findBodyValidationViolations(
      files.map((file) => ({
        file,
        source: readFileSync(path.join(rootDir, file), 'utf8'),
      })),
    ),
  };
}

export function runBodyValidationCheck(options: BodyValidationOptions = {}): {
  scannedFileCount: number;
  violations: BodyValidationViolation[];
} {
  const { files, violations } = listBodyValidationViolations(options);
  return {
    scannedFileCount: files.length,
    violations: applyAllowances(
      violations,
      options.allowances ?? BODY_VALIDATION_ALLOWANCES,
    ),
  };
}

if (import.meta.main) {
  const rootFlag = process.argv.indexOf('--root');
  const rootDir =
    rootFlag === -1 ? process.cwd() : path.resolve(process.argv[rootFlag + 1]);

  if (process.argv.includes('--list-allowances')) {
    const counts = new Map<string, number>();
    for (const violation of listBodyValidationViolations({ rootDir })
      .violations) {
      counts.set(violation.file, (counts.get(violation.file) ?? 0) + 1);
    }
    for (const [file, count] of counts) {
      console.log(`  { count: ${count}, file: '${file}' },`);
    }
    process.exit(0);
  }

  const result = runBodyValidationCheck({ rootDir });

  if (result.violations.length > 0) {
    console.error('Request bodies that nothing validates:');
    for (const violation of result.violations) {
      console.error(
        `- ${violation.file}:${violation.line} ${violation.message}`,
      );
    }
    process.exit(1);
  }

  console.log(
    `Body validation guard passed across ${result.scannedFileCount} controller file(s).`,
  );
}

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

/** What an imported name is: a class (validated) or a shape erased at runtime. */
export type ImportedKind = 'class' | 'shape' | undefined;

export type ImportResolver = (
  fromFile: string,
  specifier: string,
  name: string,
) => ImportedKind;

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

const BODY_MENTION = /\bBody\b/u;

const DEFAULT_TSCONFIG = 'apps/server/api/tsconfig.json';

/**
 * Generic wrappers that TypeScript erases at runtime: the compiler emits
 * `Object` for the parameter, so the pipe has no class to validate against.
 */
const ERASED_WRAPPERS: ReadonlySet<string> = new Set([
  'Partial',
  'Pick',
  'Omit',
  'Required',
  'Readonly',
  'NonNullable',
  'Exclude',
  'Extract',
]);

const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*)/u;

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
    count: 1,
    file: 'apps/server/api/src/collections/schedules/controllers/schedules.controller.ts',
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
    count: 1,
    file: 'apps/server/api/src/endpoints/webhooks/argil/webhooks.argil.controller.ts',
  },
  {
    count: 4,
    file: 'apps/server/api/src/services/ads-gateway/ads-gateway-write.controller.ts',
  },
  {
    count: 3,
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
    file: 'apps/server/api/src/services/integrations/bluesky/controllers/bluesky.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/devto/controllers/devto.controller.ts',
  },
  {
    count: 3,
    file: 'apps/server/api/src/services/integrations/facebook/controllers/facebook.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/fanvue/controllers/fanvue.controller.ts',
  },
  {
    count: 2,
    file: 'apps/server/api/src/services/integrations/ghost/controllers/ghost.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/google-ads/controllers/google-ads.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/google-business/controllers/google-business.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/google-search-console/controllers/google-search-console.controller.ts',
  },
  {
    count: 2,
    file: 'apps/server/api/src/services/integrations/instagram/controllers/instagram.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/linkedin/controllers/linkedin.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/mastodon/controllers/mastodon.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/medium/controllers/medium.controller.ts',
  },
  {
    count: 2,
    file: 'apps/server/api/src/services/integrations/meta-ads/controllers/meta-ads-bulk.controller.ts',
  },
  {
    count: 2,
    file: 'apps/server/api/src/services/integrations/meta-ads/controllers/meta-ads-optimization.controller.ts',
  },
  {
    count: 7,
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
    count: 2,
    file: 'apps/server/api/src/services/integrations/pinterest/controllers/pinterest.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/reddit/controllers/reddit.controller.ts',
  },
  {
    count: 2,
    file: 'apps/server/api/src/services/integrations/shopify/controllers/shopify.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/snapchat/controllers/snapchat.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/telegram/controllers/telegram-group-connect.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/telegram/controllers/telegram.controller.ts',
  },
  {
    count: 2,
    file: 'apps/server/api/src/services/integrations/threads/controllers/threads-callback.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/threads/controllers/threads.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/tiktok/controllers/tiktok.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/twitter/controllers/twitter.controller.ts',
  },
  {
    count: 2,
    file: 'apps/server/api/src/services/integrations/whatsapp/controllers/whatsapp.controller.ts',
  },
  {
    count: 2,
    file: 'apps/server/api/src/services/integrations/wordpress/controllers/wordpress.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/x-ads/controllers/x-ads.controller.ts',
  },
  {
    count: 1,
    file: 'apps/server/api/src/services/integrations/youtube/controllers/youtube.controller.ts',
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

type FileShapes = {
  declared: ReadonlySet<string>;
  imports: ReadonlyMap<string, { name: string; specifier: string }>;
};

function describeUnvalidatedType(
  type: ts.TypeNode | undefined,
  shapes: FileShapes,
  resolve: (specifier: string, name: string) => ImportedKind,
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
    if (ERASED_WRAPPERS.has(name)) {
      return `\`${name}<...>\` (a utility type)`;
    }
    if (shapes.declared.has(name)) {
      return `\`${name}\` (an interface or alias)`;
    }
    const imported = shapes.imports.get(name);
    if (imported && resolve(imported.specifier, imported.name) === 'shape') {
      return `\`${name}\` (an imported interface or alias)`;
    }
    if (INTERFACE_NAME.test(name)) return `\`${name}\` (an interface)`;
  }
  return undefined;
}

function collectShapes(sourceFile: ts.SourceFile): FileShapes {
  const declared = new Set<string>();
  const imports = new Map<string, { name: string; specifier: string }>();
  for (const statement of sourceFile.statements) {
    if (
      ts.isInterfaceDeclaration(statement) ||
      ts.isTypeAliasDeclaration(statement)
    ) {
      declared.add(statement.name.text);
    } else if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      const bindings = statement.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          imports.set(element.name.text, {
            name: (element.propertyName ?? element.name).text,
            specifier: statement.moduleSpecifier.text,
          });
        }
      }
    }
  }
  return { declared, imports };
}

/** A marker on the parameter's own lines, or on a comment line right above it. */
function isAudited(
  lines: readonly string[],
  startLine: number,
  endLine: number,
): boolean {
  for (let index = startLine; index <= endLine; index += 1) {
    if ((lines[index] ?? '').includes(IGNORE_MARKER)) return true;
  }
  const above = lines[startLine - 1] ?? '';
  return COMMENT_LINE.test(above) && above.includes(IGNORE_MARKER);
}

const MAX_RESOLVE_DEPTH = 5;

/**
 * Resolves an imported name to the declaration it comes from, following
 * `export * from` and `export { a as b } from` re-exports.
 */
export function createImportResolver(rootDir: string): ImportResolver {
  const configPath = path.join(rootDir, DEFAULT_TSCONFIG);
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  const options = ts.parseJsonConfigFileContent(
    config.config ?? {},
    ts.sys,
    path.dirname(configPath),
  ).options;
  const parsed = new Map<string, ts.SourceFile | undefined>();

  const load = (file: string): ts.SourceFile | undefined => {
    if (!parsed.has(file)) {
      const text = ts.sys.readFile(file);
      parsed.set(
        file,
        text === undefined
          ? undefined
          : ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true),
      );
    }
    return parsed.get(file);
  };

  const find = (
    file: string,
    name: string,
    depth: number,
    seen: Set<string>,
  ): ImportedKind => {
    const key = `${file}#${name}`;
    const sourceFile = load(file);
    if (!sourceFile || depth > MAX_RESOLVE_DEPTH || seen.has(key)) {
      return undefined;
    }
    seen.add(key);

    const follow = (specifier: string, target: string): ImportedKind => {
      const resolved = ts.resolveModuleName(specifier, file, options, ts.sys)
        .resolvedModule?.resolvedFileName;
      return resolved ? find(resolved, target, depth + 1, seen) : undefined;
    };

    for (const statement of sourceFile.statements) {
      if (ts.isClassDeclaration(statement) && statement.name?.text === name) {
        return 'class';
      }
      if (
        (ts.isInterfaceDeclaration(statement) ||
          ts.isTypeAliasDeclaration(statement)) &&
        statement.name.text === name
      ) {
        return 'shape';
      }
      if (
        ts.isExportDeclaration(statement) &&
        statement.moduleSpecifier &&
        ts.isStringLiteral(statement.moduleSpecifier)
      ) {
        const specifier = statement.moduleSpecifier.text;
        const clause = statement.exportClause;
        if (clause === undefined) {
          const kind = follow(specifier, name);
          if (kind) return kind;
        } else if (ts.isNamedExports(clause)) {
          const match = clause.elements.find((el) => el.name.text === name);
          if (match) {
            return follow(specifier, (match.propertyName ?? match.name).text);
          }
        }
      }
    }
    return undefined;
  };

  return (fromFile, specifier, name) => {
    const absolute = path.resolve(rootDir, fromFile);
    const resolved = ts.resolveModuleName(specifier, absolute, options, ts.sys)
      .resolvedModule?.resolvedFileName;
    return resolved ? find(resolved, name, 0, new Set()) : undefined;
  };
}

export function findBodyValidationViolations(
  sources: readonly BodyValidationSource[],
  resolveImport: ImportResolver = () => undefined,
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
    const shapes = collectShapes(sourceFile);
    const lines = source.split('\n');

    const visit = (node: ts.Node): void => {
      if (ts.isParameter(node) && hasBodyDecorator(node)) {
        const kind = describeUnvalidatedType(node.type, shapes, (spec, name) =>
          resolveImport(file, spec, name),
        );
        if (kind !== undefined) {
          const { line } = sourceFile.getLineAndCharacterOfPosition(
            node.getStart(),
          );
          const { line: endLine } = sourceFile.getLineAndCharacterOfPosition(
            node.getEnd(),
          );
          if (!isAudited(lines, line, endLine)) {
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
      createImportResolver(rootDir),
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

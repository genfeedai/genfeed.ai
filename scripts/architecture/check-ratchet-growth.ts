/**
 * Guardrail: a pull request may not grow a ratchet baseline (#7137).
 *
 * `check-cross-org-unsafe` and `check-tenant-scope` fail on any call site
 * missing from their baselines, but the baseline sits in the same diff as the
 * code, so a PR can go green by appending its own violation. This guard
 * compares the baselines on this branch with the ones on the base commit and
 * fails when an entry appears that the base did not already carry. Shrinking
 * and relocating (a line number moving inside the same file, or a file git
 * sees as renamed taking its own entries along) stay green.
 *
 *   bun run check:ratchet-growth [--base <ref>]
 *
 * The base defaults to `origin/master`. CI passes the Plan job's base SHA.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { findNewUnscopedReadRoutes } from './check-api-key-route-scopes';
import { useEffectBaselineEntryKeys } from './check-use-effect';

const MISSING_AT_REF_ERROR_PATTERN =
  /exists on disk, but not in|does not exist in/;

export type RatchetSource = {
  /** Key for every baseline entry. Equal keys are the same exception. */
  entryKeys: (content: string) => string[];
  file: string;
  /** Names the call to use instead of appending to the baseline. */
  instead: string;
  name: string;
};

export type RatchetGrowth = {
  added: number;
  key: string;
  source: RatchetSource;
};

type TenantScopeBaselineFile = {
  entries: Array<{
    delegate: string;
    file: string;
    method: string;
    model: string;
    reason: string;
  }>;
};

/** String-literal properties of every object literal in a baseline module. */
function objectLiteralStrings(content: string): Array<Map<string, string>> {
  const sourceFile = ts.createSourceFile(
    'baseline.ts',
    content,
    ts.ScriptTarget.Latest,
    true,
  );
  const literals: Array<Map<string, string>> = [];

  const visit = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node)) {
      const strings = new Map<string, string>();

      for (const property of node.properties) {
        if (
          ts.isPropertyAssignment(property) &&
          ts.isIdentifier(property.name) &&
          ts.isStringLiteralLike(property.initializer)
        ) {
          strings.set(property.name.text, property.initializer.text);
        }
      }

      literals.push(strings);
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return literals;
}

/**
 * The cross-org baseline is a TypeScript module of `{ file, line }` entries.
 * The line moves whenever the file is edited, so the file alone is the key.
 * Read from the syntax tree, so a `file: '...'` inside a comment is not an entry.
 */
export function crossOrgEntryKeys(content: string): string[] {
  return objectLiteralStrings(content).flatMap((strings) => {
    const file = strings.get('file');

    return file === undefined ? [] : [file];
  });
}

/**
 * The tenant-scope baseline is JSON. The fingerprint changes with the query
 * text, so it is left out of the key: editing a baselined query is not growth.
 */
export function tenantScopeEntryKeys(content: string): string[] {
  const parsed = JSON.parse(content) as TenantScopeBaselineFile;

  return parsed.entries.map((entry) =>
    [entry.file, entry.model, entry.delegate, entry.method, entry.reason].join(
      '|',
    ),
  );
}

/**
 * The SQL risk baseline is JSON with one entry per category, file and target
 * carrying a `count`. A key repeats once per counted finding, so a PR that
 * raises a count is growth; a call moving between lines is not.
 */
export function sqlRiskEntryKeys(content: string): string[] {
  const parsed = JSON.parse(content) as {
    entries: Array<{
      category: string;
      count: number;
      file: string;
      target: string;
    }>;
  };

  return parsed.entries.flatMap((entry) =>
    Array.from(
      { length: entry.count },
      () => `${entry.category}|${entry.file}|${entry.target}`,
    ),
  );
}

/** One entry per baselined DTO property, in either property order. */
export function authorityFieldEntryKeys(content: string): string[] {
  return objectLiteralStrings(content).flatMap((strings) => {
    const file = strings.get('file');
    const property = strings.get('property');

    return file === undefined || property === undefined
      ? []
      : [`${file}|${property}`];
  });
}

/**
 * The dead-code baseline is JSON. Every unused file and dependency is one
 * entry, and each unused export in a file is one entry, so a file whose count
 * rises counts as growth.
 */
export function deadCodeEntryKeys(content: string): string[] {
  const parsed = JSON.parse(content) as {
    unusedDependencies?: string[];
    unusedExports?: Record<string, number>;
    unusedFiles?: string[];
  };

  return [
    ...(parsed.unusedFiles ?? []).map((file) => `file|${file}`),
    ...(parsed.unusedDependencies ?? []).map((entry) => `dependency|${entry}`),
    ...Object.entries(parsed.unusedExports ?? {}).flatMap(([file, count]) =>
      Array.from({ length: count }, () => `exports|${file}`),
    ),
  ];
}

/** Files only a spec imports (`dead-code-test-only.baseline.json`): one entry each. */
export function testOnlyFileEntryKeys(content: string): string[] {
  const parsed = JSON.parse(content) as { testOnlyFiles?: string[] };

  return (parsed.testOnlyFiles ?? []).map((file) => `test-only|${file}`);
}

/**
 * String-keyed numeric maps in a baseline module (`'path/file.ts': 3`), one key
 * per counted finding, so a PR that raises a count is growth. Read from the
 * syntax tree, so a path inside a comment is not an entry.
 */
export function countMapEntryKeys(content: string): string[] {
  const sourceFile = ts.createSourceFile(
    'baseline.ts',
    content,
    ts.ScriptTarget.Latest,
    true,
  );
  const keys: string[] = [];

  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertyAssignment(node) &&
      ts.isStringLiteralLike(node.name) &&
      ts.isNumericLiteral(node.initializer)
    ) {
      keys.push(
        ...Array.from(
          { length: Number(node.initializer.text) },
          () => (node.name as ts.StringLiteralLike).text,
        ),
      );
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return keys;
}

/** One entry per key of the unused message key baseline (`{ "keys": [...] }`). */
export function unusedMessageKeyEntryKeys(content: string): string[] {
  const parsed = JSON.parse(content) as { keys?: string[] };

  return parsed.keys ?? [];
}

/** Every string element of an array literal in a baseline module (a list of spec paths). */
export function stringListEntryKeys(content: string): string[] {
  const sourceFile = ts.createSourceFile(
    'baseline.ts',
    content,
    ts.ScriptTarget.Latest,
    true,
  );
  const keys: string[] = [];

  const visit = (node: ts.Node): void => {
    if (ts.isArrayLiteralExpression(node)) {
      for (const element of node.elements) {
        if (ts.isStringLiteralLike(element)) {
          keys.push(element.text);
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return keys;
}

function countedKeys(
  prefix: string,
  counts: Readonly<Record<string, number>> | undefined,
): string[] {
  return Object.entries(counts ?? {}).flatMap(([file, count]) =>
    Array.from({ length: count }, () => `${prefix}${file}`),
  );
}

/** The package-layering baseline is a flat JSON map of file to upward-import count. */
export function packageLayeringEntryKeys(content: string): string[] {
  return countedKeys('', JSON.parse(content) as Record<string, number>);
}

/** The untranslated-strings baseline is JSON with a `files` map of file to string count. */
export function untranslatedStringEntryKeys(content: string): string[] {
  const parsed = JSON.parse(content) as { files?: Record<string, number> };

  return countedKeys('', parsed.files);
}

/** The type-assertion baseline is JSON with one file-to-count map per assertion kind. */
export function typeAssertionEntryKeys(content: string): string[] {
  const parsed = JSON.parse(content) as Record<string, Record<string, number>>;

  return Object.entries(parsed).flatMap(([kind, counts]) =>
    countedKeys(`${kind}|`, counts),
  );
}

/**
 * The runtime-complexity baseline is a JSON list of ceilings. Each ceiling
 * counts once per unit of size, so raising one, or adding a new one, is growth;
 * lowering or dropping one is not.
 */
export function runtimeComplexityEntryKeys(content: string): string[] {
  const parsed = JSON.parse(content) as Array<{
    actual: number;
    file: string;
    metric: string;
    symbol: string;
  }>;

  return parsed.flatMap((entry) =>
    Array.from(
      { length: entry.actual },
      () => `${entry.file}|${entry.metric}|${entry.symbol}`,
    ),
  );
}

/**
 * The boot heap budget is JSON with one number, in megabytes. Each megabyte is
 * one entry, so raising the budget is growth and lowering it is not.
 */
export function bootHeapEntryKeys(content: string): string[] {
  const parsed = JSON.parse(content) as { budgetMb: number };

  return Array.from({ length: parsed.budgetMb }, () => 'boot-heap-mb');
}

/** One key per provider host that has no twin yet (#12042). */
export function providerHostEntryKeys(content: string): string[] {
  const parsed = JSON.parse(content) as { hosts?: Record<string, string> };
  return Object.keys(parsed.hosts ?? {}).map((host) => `host|${host}`);
}

export const RATCHET_SOURCES: readonly RatchetSource[] = [
  {
    entryKeys: crossOrgEntryKeys,
    file: 'scripts/architecture/cross-org-unsafe.baseline.ts',
    instead:
      'scope the query with organizationId and isDeleted: false instead of adding a crossOrgUnsafe() call site',
    name: 'crossOrgUnsafe call sites',
  },
  {
    entryKeys: authorityFieldEntryKeys,
    file: 'scripts/architecture/authority-field-optional.baseline.ts',
    instead:
      "use @IsOmittable() from '@api/helpers/validation/is-omittable.validator' instead of @IsOptional() on the field",
    name: '@IsOptional() authority fields',
  },
  {
    entryKeys: tenantScopeEntryKeys,
    file: 'scripts/architecture/tenant-scope-baseline.json',
    instead:
      'add organizationId and isDeleted: false to the query instead of baselining it',
    name: 'tenant-scope findings',
  },
  {
    entryKeys: deadCodeEntryKeys,
    file: 'scripts/architecture/dead-code.baseline.json',
    instead:
      'delete the unused file, export or dependency instead of baselining it',
    name: 'dead code (knip)',
  },
  {
    entryKeys: sqlRiskEntryKeys,
    file: 'scripts/api-audit/sql-risk-baseline.json',
    instead:
      'bound the read (take/cursor or an id: { in } lookup) or justify it with a sql-risk-audit: ignore comment instead of baselining it',
    name: 'SQL risk findings',
  },
  {
    entryKeys: useEffectBaselineEntryKeys,
    file: 'scripts/architecture/use-effect.baseline.json',
    instead:
      'derive the value during render, run it in the event handler, or use a data hook instead of a new useEffect; give async effects an AbortController',
    name: 'useEffect calls',
  },
  {
    entryKeys: useEffectBaselineEntryKeys,
    file: 'scripts/architecture/use-effect-ignored.baseline.json',
    instead:
      'derive the value during render or run it in the event handler instead of another useEffect under `use-effect-audit: ignore`',
    name: 'useEffect calls under an audit ignore',
  },
  {
    entryKeys: runtimeComplexityEntryKeys,
    file: 'scripts/architecture/runtime-complexity.baseline.json',
    instead:
      'split the file, method or constructor instead of raising its ceiling or baselining a new one',
    name: 'runtime complexity ceilings',
  },
  {
    entryKeys: countMapEntryKeys,
    file: 'scripts/architecture/traced-definitions.baseline.ts',
    instead:
      "define the exported async function through traced('name', fn) instead of baselining it",
    name: 'untraced async definitions',
  },
  {
    entryKeys: stringListEntryKeys,
    file: 'scripts/architecture/mock-interaction-specs.baseline.ts',
    instead:
      'assert returned or persisted results instead of mock interactions; never add a spec to the baseline',
    name: 'mock-interaction specs',
  },
  {
    entryKeys: untranslatedStringEntryKeys,
    file: 'scripts/architecture/untranslated-strings.baseline.json',
    instead:
      'add a key to apps/web/messages/en/<namespace>.json and resolve it with next-intl instead of baselining the string',
    name: 'untranslated strings',
  },
  {
    entryKeys: typeAssertionEntryKeys,
    file: 'scripts/architecture/type-assertions.baseline.json',
    instead:
      'fix the type at the source instead of adding an as never cast to the baseline',
    name: 'type assertions',
  },
  {
    entryKeys: typeAssertionEntryKeys,
    file: 'scripts/architecture/ts-expect-error.baseline.json',
    instead:
      'remove the @ts-expect-error directive or give the value a real type instead of adding a baseline entry',
    name: 'production @ts-expect-error directives',
  },
  {
    entryKeys: packageLayeringEntryKeys,
    file: 'scripts/architecture/package-layering.baseline.json',
    instead:
      'remove the upward import, or move the shared code down a layer, instead of baselining it',
    name: 'package layering imports',
  },
  {
    entryKeys: packageLayeringEntryKeys,
    file: 'scripts/architecture/write-role-declarations.baseline.json',
    instead:
      'declare the roles with @RolesDecorator, or mark a member-own route with @AnyMemberWrite(), instead of baselining it',
    name: 'write routes without a role declaration',
  },
  {
    entryKeys: countMapEntryKeys,
    file: 'scripts/architecture/local-type-guards.baseline.ts',
    instead: 'import the shared type guard instead of copying it locally',
    name: 'local type guards',
  },
  {
    entryKeys: countMapEntryKeys,
    file: 'scripts/architecture/relation-alias-reads.baseline.ts',
    instead:
      'read the canonical relation field instead of a relation alias (docs/identity-resolution.md)',
    name: 'relation-alias reads',
  },
  {
    entryKeys: crossOrgEntryKeys,
    file: 'scripts/architecture/billing-account-scope-registration.baseline.ts',
    instead:
      'go through resolveBillingAccountAccess instead of importing registerBillingAccountScope',
    name: 'billing account scope registrations',
  },
  {
    entryKeys: bootHeapEntryKeys,
    file: 'scripts/architecture/boot-heap.baseline.json',
    instead:
      'load the heavy dependency on demand (a dynamic import() at its one call site) instead of raising the boot heap budget',
    name: 'boot heap budget (MB)',
  },
  {
    entryKeys: stringListEntryKeys,
    file: 'scripts/architecture/api-key-route-scopes.baseline.ts',
    instead:
      'add @RequiredScopes(...) for the resource the route changes, or @ApiKeyReadAccess() when it changes no tenant data, instead of baselining the route',
    name: 'API-key routes without a scope',
  },
  {
    entryKeys: stringListEntryKeys,
    file: 'scripts/architecture/composite-tenant-relations.baseline.ts',
    instead:
      'join on (id, organizationId) with fields: [xId, organizationId], references: [id, organizationId] instead of baselining an id-only relation',
    name: 'id-only relations between organization-scoped models',
  },
  {
    entryKeys: stringListEntryKeys,
    file: 'apps/server/api/src/helpers/validation/foreign-id-fields/foreign-id-fields.baseline.testing.ts',
    instead:
      'cover the id field with an ownership test and list it in foreign-id-fields.covered.testing.ts instead of baselining it',
    name: 'write DTO id fields without an ownership test',
  },
  {
    entryKeys: stringListEntryKeys,
    file: 'apps/server/api/src/helpers/validation/foreign-id-fields/string-id-fields.baseline.testing.ts',
    instead:
      'declare a field that names one of our rows as @IsEntityId() and cover it with an ownership test, or add a reasoned rule to foreign-id-fields.provider.testing.ts for an id of another system, instead of baselining a plain @IsString() id',
    name: 'write DTO id fields typed as a plain string',
  },
  {
    entryKeys: testOnlyFileEntryKeys,
    file: 'scripts/architecture/dead-code-test-only.baseline.json',
    instead:
      'delete the file and its spec, or name a test helper *.testing.ts, instead of baselining it',
    name: 'files only a spec imports (knip --production)',
  },
  {
    entryKeys: countMapEntryKeys,
    file: 'scripts/architecture/post-execution-state-writes.baseline.ts',
    instead:
      'move the write behind PostLifecycleService.transition instead of allowing another direct write of a publisher-owned state',
    name: 'direct publisher-owned post state writes',
  },
  {
    entryKeys: unusedMessageKeyEntryKeys,
    file: 'scripts/architecture/unused-message-keys.baseline.json',
    instead:
      'delete the unused message key from apps/web/messages instead of baselining it',
    name: 'unused message keys',
  },
  {
    entryKeys: providerHostEntryKeys,
    file: 'scripts/architecture/provider-hosts.baseline.json',
    instead:
      'write the provider twin in packages/twins (#12039) instead of baselining the host',
    name: 'provider hosts without a twin',
  },
  {
    entryKeys: typeAssertionEntryKeys,
    file: 'scripts/architecture/ast-grep.baseline.json',
    instead:
      'fix the hit the ast-grep rule names (rules/ast-grep) instead of baselining it',
    name: 'ast-grep rule hits',
  },
  {
    entryKeys: typeAssertionEntryKeys,
    file: 'scripts/architecture/promise-lint.baseline.json',
    instead:
      'await, return or catch the promise instead of baselining it (check:promise-lint)',
    name: 'misused promise hits',
  },
];

function countKeys(keys: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();

  for (const key of keys) {
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return counts;
}

/**
 * A base key as it reads after the renames: each `|`-separated part that is a
 * renamed file takes the new path, so a moved file keeps exactly the entries
 * it already had.
 */
function renamedKey(key: string, renames: ReadonlyMap<string, string>): string {
  return key
    .split('|')
    .map((part) => renames.get(part) ?? part)
    .join('|');
}

/**
 * Entries present more often in `head` than in `base`; none when the base has
 * no such baseline yet. `renames` maps an old file path to the path git sees
 * it renamed to.
 */
export function findRatchetGrowth(
  source: RatchetSource,
  baseContent: string | null,
  headContent: string,
  renames: ReadonlyMap<string, string> = new Map(),
): RatchetGrowth[] {
  // A ratchet the base never had cannot have grown: it is being introduced.
  if (baseContent === null) {
    return [];
  }

  const baseCounts = countKeys(
    source.entryKeys(baseContent).map((key) => renamedKey(key, renames)),
  );
  const headCounts = countKeys(source.entryKeys(headContent));
  const growth: RatchetGrowth[] = [];

  for (const [key, headCount] of headCounts) {
    const added = headCount - (baseCounts.get(key) ?? 0);

    if (added > 0) {
      growth.push({ added, key, source });
    }
  }

  return growth.sort((left, right) => left.key.localeCompare(right.key));
}

/** The file's content at `ref`, or null when the base did not have it yet. */
export function readFileAtRef(
  rootDir: string,
  ref: string,
  file: string,
): string | null {
  try {
    return execFileSync('git', ['show', `${ref}:${file}`], {
      cwd: rootDir,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    const stderr = String((error as { stderr?: unknown }).stderr ?? '');

    if (MISSING_AT_REF_ERROR_PATTERN.test(stderr)) {
      return null;
    }

    throw new Error(
      `Could not read ${file} at ${ref}. Fetch the base commit first (git fetch origin master).\n${stderr.trim()}`,
      { cause: error },
    );
  }
}

/**
 * Files git sees as renamed between `ref` and the working tree, old path to
 * new path. A move git does not pair (the content changed too much) is left
 * out, so its entries still count as new.
 */
export function readRenamesSinceRef(
  rootDir: string,
  ref: string,
): Map<string, string> {
  const output = execFileSync(
    'git',
    ['diff', '--name-status', '-M', '--diff-filter=R', '-z', ref],
    {
      cwd: rootDir,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  // -z prints `R<score>\0<old>\0<new>\0` for each rename.
  const fields = output.split('\0');
  const renames = new Map<string, string>();

  for (let index = 0; index + 2 < fields.length; index += 3) {
    renames.set(fields[index + 1], fields[index + 2]);
  }

  return renames;
}

export type RatchetGrowthOptions = {
  base: string;
  rootDir?: string;
  sources?: readonly RatchetSource[];
};

export function runRatchetGrowthCheck(
  options: RatchetGrowthOptions,
): RatchetGrowth[] {
  const rootDir = path.resolve(options.rootDir ?? process.cwd());
  const sources = options.sources ?? RATCHET_SOURCES;
  const baseContents = sources.map((source) =>
    readFileAtRef(rootDir, options.base, source.file),
  );
  const renames = readRenamesSinceRef(rootDir, options.base);

  return sources.flatMap((source, index) =>
    findRatchetGrowth(
      source,
      baseContents[index],
      readFileSync(path.join(rootDir, source.file), 'utf8'),
      renames,
    ),
  );
}

/**
 * GET routes without an API-key scope have no baseline file: the base commit
 * itself is the list, so there is nothing to append to (#9200).
 */
export function findUnscopedReadRouteGrowth(
  options: Pick<RatchetGrowthOptions, 'base' | 'rootDir'>,
): string[] {
  const rootDir = path.resolve(options.rootDir ?? process.cwd());

  return findNewUnscopedReadRoutes({
    readBase: (file) => readFileAtRef(rootDir, options.base, file),
    renames: readRenamesSinceRef(rootDir, options.base),
    rootDir,
  }).map((route) => `${route.file}:${route.line} ${route.key.split('::')[1]}`);
}

function parseBase(argv: readonly string[]): string {
  const index = argv.indexOf('--base');

  if (index === -1) {
    return 'origin/master';
  }

  const value = argv[index + 1];

  if (!value) {
    throw new Error('--base needs a ref or commit SHA.');
  }

  return value;
}

if (import.meta.main) {
  try {
    const base = parseBase(process.argv.slice(2));
    const growth = runRatchetGrowthCheck({ base });

    if (growth.length > 0) {
      console.error(
        `check:ratchet-growth: a baseline grew against ${base}. Baselines may only shrink (#7137):`,
      );
      for (const item of growth) {
        console.error(
          `- ${item.source.file} (${item.source.name}): +${item.added} ${item.key}. To fix: ${item.source.instead}. If this is a reviewed platform exception, a maintainer merges it past this check.`,
        );
      }
      process.exit(1);
    }

    const unscopedReads = findUnscopedReadRouteGrowth({ base });

    if (unscopedReads.length > 0) {
      console.error(
        `check:ratchet-growth: read routes without an API-key scope were added against ${base} (#9200):`,
      );
      for (const route of unscopedReads) {
        console.error(
          `- ${route}. To fix: add @RequiredScopes(...) for the resource the route reads, or @ApiKeyReadAccess() when any key that can read may call it.`,
        );
      }
      process.exit(1);
    }

    console.log(
      `check:ratchet-growth: no baseline grew against ${base} (${RATCHET_SOURCES.length} checked).`,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`check:ratchet-growth: ${message}`);
    process.exit(1);
  }
}

/**
 * Production `as any` and `@ts-ignore` are banned (floor is 0).
 * Production `as never` and `@ts-expect-error` are shrinking ratchets — new
 * production directives are forbidden, and counts may only go down toward 0.
 *
 * These casts and suppressions hide real type holes (domain enum vs Prisma
 * enum was the TurboRunStatus crash class; bare `TS2345` suppressions masked
 * untyped webhook failure payloads). When a ratcheted file hits zero, drop its
 * baseline entry in the same PR. Do not add new baseline entries — remove the
 * cast or directive, or give the value a real type.
 *
 * Tests and stories are out of scope for this floor — clean them separately.
 *
 *   bun run check:type-assertions
 *   bun run check:type-assertions --update-baseline  # shrink-only ratchets
 */

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { globSync } from 'glob';

const LINE_BREAK_PATTERN = /\r?\n/;

export const BANNED_ASSERTION_KINDS = ['as_any', 'ts_ignore'] as const;
export const RATCHETED_ASSERTION_KINDS = [
  'as_never',
  'ts_expect_error',
] as const;

export type BannedAssertionKind = (typeof BANNED_ASSERTION_KINDS)[number];
export type RatchetedAssertionKind = (typeof RATCHETED_ASSERTION_KINDS)[number];
export type AssertionKind = BannedAssertionKind | RatchetedAssertionKind;

export type TypeAssertionOccurrence = {
  file: string;
  kind: AssertionKind;
  line: number;
  text: string;
};

/** Per-kind file counts from a production scan. */
export type TypeAssertionScan = Record<AssertionKind, Record<string, number>>;

/** On-disk ratchets. Banned kinds are not stored — they must stay at zero. */
export type TypeAssertionBaseline = {
  as_never: Record<string, number>;
  ts_expect_error: Record<string, number>;
};

const ROOT = path.resolve(import.meta.dirname, '../..');
const BASELINE_PATH = path.join(
  ROOT,
  'scripts/architecture/type-assertions.baseline.json',
);
const TS_EXPECT_ERROR_BASELINE_PATH = path.join(
  ROOT,
  'scripts/architecture/ts-expect-error.baseline.json',
);

const INCLUDE_GLOBS = ['apps/**/*.{ts,tsx}', 'packages/**/*.{ts,tsx}'];

const IGNORE_GLOBS = [
  '**/node_modules/**',
  '**/dist/**',
  '**/generated/**',
  '**/.next/**',
  '**/.turbo/**',
  '**/coverage/**',
  '**/*.spec.ts',
  '**/*.spec.tsx',
  '**/*.test.ts',
  '**/*.test.tsx',
  '**/__tests__/**',
  '**/tests/**',
  '**/__fixtures__/**',
  '**/fixtures/**',
];

const KIND_PATTERNS: Record<AssertionKind, RegExp> = {
  as_any: /\bas any\b/g,
  as_never: /\bas never\b/g,
  ts_expect_error: /(?:\/\/|\/\*)\s*@ts-expect-error\b/g,
  ts_ignore: /@ts-ignore\b/g,
};

const COMMENT_DIRECTIVE_KINDS: ReadonlySet<AssertionKind> = new Set([
  'ts_expect_error',
  'ts_ignore',
]);

/**
 * `as any` / `as never` are code constructs, so prose and string data that
 * merely spell them are not violations — a doc comment reading "never `as
 * never`" used to count as one and fail the ratchet on a clean file.
 *
 * The ts-ignore directive is the opposite: it only ever *is* a comment, so it is
 * matched against the raw line and never goes through here.
 *
 * Comments, string bodies, and template text are blanked rather than deleted so
 * column positions still line up with the source. Template interpolations stay
 * intact because they are executable code. A `//` comment is the one case that
 * truncates, since nothing after it is code. Returning the block-comment and
 * template-stack state lets the caller carry both across lines.
 */
type TemplateLiteralFrame = {
  /** Zero in template text; positive while inside a `${...}` interpolation. */
  interpolationDepth: number;
};

export function stripCommentsAndStrings(
  line: string,
  inBlockComment: boolean,
  templateStack: readonly TemplateLiteralFrame[] = [],
): {
  inBlockComment: boolean;
  code: string;
  templateStack: TemplateLiteralFrame[];
} {
  let code = '';
  let block = inBlockComment;
  let quote: string | null = null;
  const templates = templateStack.map((frame) => ({ ...frame }));

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i] as string;
    const next = line[i + 1];

    if (block) {
      if (char === '*' && next === '/') {
        block = false;
        code += '  ';
        i += 1;
        continue;
      }
      code += ' ';
      continue;
    }

    const template = templates.at(-1);
    if (template?.interpolationDepth === 0) {
      if (char === '\\') {
        code += next === undefined ? ' ' : '  ';
        if (next !== undefined) {
          i += 1;
        }
        continue;
      }
      if (char === '`') {
        templates.pop();
        code += ' ';
        continue;
      }
      if (char === '$' && next === '{') {
        template.interpolationDepth = 1;
        code += '  ';
        i += 1;
        continue;
      }
      code += ' ';
      continue;
    }

    if (quote) {
      // Skip the escaped character wholesale so `'\\'` ends the string here.
      if (char === '\\') {
        code += next === undefined ? ' ' : '  ';
        if (next !== undefined) {
          i += 1;
        }
        continue;
      }
      if (char === quote) {
        quote = null;
      }
      code += ' ';
      continue;
    }

    if (char === '/' && next === '*') {
      block = true;
      code += '  ';
      i += 1;
      continue;
    }
    if (char === '/' && next === '/') {
      break;
    }
    if (char === "'" || char === '"') {
      quote = char;
      code += ' ';
      continue;
    }
    if (char === '`') {
      templates.push({ interpolationDepth: 0 });
      code += ' ';
      continue;
    }

    if (template && char === '{') {
      template.interpolationDepth += 1;
    } else if (template && char === '}') {
      template.interpolationDepth -= 1;
      if (template.interpolationDepth === 0) {
        code += ' ';
        continue;
      }
    }

    code += char;
  }

  return { code, inBlockComment: block, templateStack: templates };
}

function toPosix(filePath: string): string {
  return filePath.split(path.sep).join('/');
}

function relativeToRoot(absolutePath: string): string {
  return toPosix(path.relative(ROOT, absolutePath));
}

export function scanTypeAssertions(
  includeGlobs = INCLUDE_GLOBS,
  ignoreGlobs = IGNORE_GLOBS,
): TypeAssertionOccurrence[] {
  const files = globSync(includeGlobs, {
    absolute: true,
    cwd: ROOT,
    ignore: ignoreGlobs,
    nodir: true,
  });

  const occurrences: TypeAssertionOccurrence[] = [];

  for (const absolutePath of files) {
    const file = relativeToRoot(absolutePath);
    let text: string;
    try {
      text = readFileSync(absolutePath, 'utf8');
    } catch {
      continue;
    }

    const lines = text.split(LINE_BREAK_PATTERN);
    let inBlockComment = false;
    let templateStack: TemplateLiteralFrame[] = [];
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index] ?? '';
      const stripped = stripCommentsAndStrings(
        line,
        inBlockComment,
        templateStack,
      );
      inBlockComment = stripped.inBlockComment;
      templateStack = stripped.templateStack;

      for (const [kind, pattern] of Object.entries(KIND_PATTERNS) as Array<
        [AssertionKind, RegExp]
      >) {
        // Comment directives live in comments by definition; casts do not.
        const haystack = COMMENT_DIRECTIVE_KINDS.has(kind)
          ? line
          : stripped.code;
        pattern.lastIndex = 0;
        if (!pattern.test(haystack)) {
          continue;
        }
        // Reset after test(); count matches on a fresh regex.
        const matches = haystack.match(new RegExp(pattern.source, 'g')) ?? [];
        for (const match of matches) {
          occurrences.push({
            file,
            kind,
            line: index + 1,
            text: match,
          });
        }
      }
    }
  }

  return occurrences;
}

export function groupCounts(
  occurrences: TypeAssertionOccurrence[],
  kind: AssertionKind,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const occurrence of occurrences) {
    if (occurrence.kind !== kind) {
      continue;
    }
    counts[occurrence.file] = (counts[occurrence.file] ?? 0) + 1;
  }
  return Object.fromEntries(
    Object.entries(counts).sort(([left], [right]) => left.localeCompare(right)),
  );
}

export function scanToCounts(
  occurrences: TypeAssertionOccurrence[],
): TypeAssertionScan {
  return {
    as_any: groupCounts(occurrences, 'as_any'),
    as_never: groupCounts(occurrences, 'as_never'),
    ts_expect_error: groupCounts(occurrences, 'ts_expect_error'),
    ts_ignore: groupCounts(occurrences, 'ts_ignore'),
  };
}

export function ratchetBaselineFromScan(
  actual: TypeAssertionScan,
): TypeAssertionBaseline {
  return {
    as_never: actual.as_never,
    ts_expect_error: actual.ts_expect_error,
  };
}

function total(counts: Record<string, number>): number {
  return Object.values(counts).reduce((sum, value) => sum + value, 0);
}

type LegacyBaselineJson = {
  as_any?: Record<string, number>;
  as_never?: Record<string, number>;
  ts_expect_error?: Record<string, number>;
  ts_ignore?: Record<string, number>;
};

export function readBaselineShape(
  raw: unknown,
  rawTsExpectError?: unknown,
): TypeAssertionBaseline {
  const parsed = (raw ?? {}) as LegacyBaselineJson;
  const parsedExpectError = (rawTsExpectError ?? {}) as LegacyBaselineJson;
  return {
    as_never: parsed.as_never ?? {},
    ts_expect_error:
      parsedExpectError.ts_expect_error ?? parsed.ts_expect_error ?? {},
  };
}

function readBaseline(): TypeAssertionBaseline {
  const raw = readFileSync(BASELINE_PATH, 'utf8');
  const rawTsExpectError = readFileSync(TS_EXPECT_ERROR_BASELINE_PATH, 'utf8');
  return readBaselineShape(
    JSON.parse(raw) as unknown,
    JSON.parse(rawTsExpectError) as unknown,
  );
}

function writeBaseline(baseline: TypeAssertionBaseline): void {
  writeFileSync(
    BASELINE_PATH,
    `${JSON.stringify({ as_never: baseline.as_never }, null, 2)}\n`,
    'utf8',
  );
  writeFileSync(
    TS_EXPECT_ERROR_BASELINE_PATH,
    `${JSON.stringify({ ts_expect_error: baseline.ts_expect_error }, null, 2)}\n`,
    'utf8',
  );
}

export type TypeAssertionViolation =
  | {
      kind: BannedAssertionKind;
      type: 'banned';
      file: string;
      actual: number;
    }
  | {
      kind: RatchetedAssertionKind;
      type: 'growth';
      file: string;
      baseline: number;
      actual: number;
    }
  | {
      kind: RatchetedAssertionKind;
      type: 'new_file';
      file: string;
      actual: number;
    }
  | {
      kind: RatchetedAssertionKind;
      type: 'stale_baseline';
      file: string;
      baseline: number;
      actual: number;
    };

export function evaluateTypeAssertions(
  baseline: TypeAssertionBaseline,
  actual: TypeAssertionScan,
): TypeAssertionViolation[] {
  const violations: TypeAssertionViolation[] = [];

  for (const kind of BANNED_ASSERTION_KINDS) {
    const files = Object.keys(actual[kind]).sort((left, right) =>
      left.localeCompare(right),
    );
    for (const file of files) {
      const actualCount = actual[kind][file] ?? 0;
      if (actualCount > 0) {
        violations.push({
          actual: actualCount,
          file,
          kind,
          type: 'banned',
        });
      }
    }
  }

  for (const kind of RATCHETED_ASSERTION_KINDS) {
    const baseMap = baseline[kind] ?? {};
    const actualMap = actual[kind];
    const files = [
      ...new Set([...Object.keys(baseMap), ...Object.keys(actualMap)]),
    ].sort((left, right) => left.localeCompare(right));

    for (const file of files) {
      const baseCount = baseMap[file] ?? 0;
      const actualCount = actualMap[file] ?? 0;

      if (actualCount > baseCount) {
        if (baseCount === 0) {
          violations.push({
            actual: actualCount,
            file,
            kind,
            type: 'new_file',
          });
        } else {
          violations.push({
            actual: actualCount,
            baseline: baseCount,
            file,
            kind,
            type: 'growth',
          });
        }
      } else if (actualCount < baseCount) {
        violations.push({
          actual: actualCount,
          baseline: baseCount,
          file,
          kind,
          type: 'stale_baseline',
        });
      }
    }
  }

  return violations;
}

function formatLinesFor(
  occurrences: readonly TypeAssertionOccurrence[] | undefined,
  kind: AssertionKind,
  file: string,
): string {
  if (!occurrences) {
    return '';
  }
  const lines = occurrences
    .filter((item) => item.kind === kind && item.file === file)
    .map((item) => item.line);
  if (lines.length === 0) {
    return '';
  }
  return `:${lines.join(',')}`;
}

export function formatTypeAssertionSummary(
  actual: TypeAssertionScan,
  violations: TypeAssertionViolation[],
  occurrences?: readonly TypeAssertionOccurrence[],
): string {
  let output = 'Type assertions (production sources)\n';
  output += `  as any:           ${total(actual.as_any)} (banned — must stay 0)\n`;
  output += `  @ts-ignore:       ${total(actual.ts_ignore)} (banned — must stay 0)\n`;
  output += `  as never:         ${total(actual.as_never)} across ${Object.keys(actual.as_never).length} files (ratchet)\n`;
  output += `  @ts-expect-error: ${total(actual.ts_expect_error)} across ${Object.keys(actual.ts_expect_error).length} files (ratchet — new production directives forbidden)\n`;

  if (violations.length === 0) {
    return `${output}  OK — banned kinds empty, ratcheted kinds at or below baseline.\n`;
  }

  output += '\nViolations:\n';
  for (const violation of violations) {
    const lineSuffix = formatLinesFor(
      occurrences,
      violation.kind,
      violation.file,
    );
    if (violation.type === 'banned') {
      const syntax = violation.kind === 'as_any' ? '`as any`' : '`@ts-ignore`';
      const remedy =
        violation.kind === 'as_any'
          ? 'Remove the cast'
          : 'Fix the type error at the source';
      output += `  [BAN ${violation.kind}] ${violation.file}${lineSuffix}: ${violation.actual} — production ${syntax} is forbidden. ${remedy}; do not add a baseline entry.\n`;
    } else if (violation.type === 'new_file') {
      if (violation.kind === 'ts_expect_error') {
        output += `  [NEW ${violation.kind}] ${violation.file}${lineSuffix}: ${violation.actual} (was 0) — a new production \`@ts-expect-error\` directive is forbidden. Remove the directive or give the value a real type; do not add a new baseline entry.\n`;
      } else {
        output += `  [NEW ${violation.kind}] ${violation.file}${lineSuffix}: ${violation.actual} (was 0)\n`;
      }
    } else if (violation.type === 'growth') {
      if (violation.kind === 'ts_expect_error') {
        output += `  [GROW ${violation.kind}] ${violation.file}${lineSuffix}: ${violation.actual} > baseline ${violation.baseline} — a new production \`@ts-expect-error\` directive is forbidden. Remove the directive or give the value a real type; do not add a new baseline entry.\n`;
      } else {
        output += `  [GROW ${violation.kind}] ${violation.file}${lineSuffix}: ${violation.actual} > baseline ${violation.baseline}\n`;
      }
    } else {
      output += `  [STALE ${violation.kind}] ${violation.file}: baseline ${violation.baseline} but only ${violation.actual} remain — prune baseline\n`;
    }
  }

  const hasRatchetDrift = violations.some(
    (violation) => violation.type !== 'banned',
  );
  const hasBanned = violations.some((violation) => violation.type === 'banned');
  if (hasBanned) {
    output +=
      '\nBanned kinds have no --update-baseline escape hatch. Remove the cast or suppression.\n';
  }
  if (hasRatchetDrift) {
    output +=
      '\nFor shrink-only ratchet cleanups: bun run check:type-assertions --update-baseline\n';
  }

  return output;
}

function main(): void {
  const updateBaseline = process.argv.includes('--update-baseline');
  const occurrences = scanTypeAssertions();
  const actual = scanToCounts(occurrences);
  const violations = evaluateTypeAssertions(readBaseline(), actual);

  if (updateBaseline) {
    const banned = violations.filter(
      (violation) => violation.type === 'banned',
    );
    if (banned.length > 0) {
      process.stdout.write(
        formatTypeAssertionSummary(actual, banned, occurrences),
      );
      process.exit(1);
    }
    writeBaseline(ratchetBaselineFromScan(actual));
    process.stdout.write(
      `Updated ratchet baselines (as never: ${total(actual.as_never)} across ${Object.keys(actual.as_never).length} files; @ts-expect-error: ${total(actual.ts_expect_error)} across ${Object.keys(actual.ts_expect_error).length} files).\n`,
    );
    process.exit(0);
  }

  process.stdout.write(
    formatTypeAssertionSummary(actual, violations, occurrences),
  );

  if (violations.length > 0) {
    process.exit(1);
  }
}

const isMain =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename);

if (isMain) {
  main();
}

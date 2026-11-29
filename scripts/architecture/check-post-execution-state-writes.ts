/**
 * Guard against a new writer of a post's publisher-owned state (#11692).
 *
 * `publishing`, `published` and `failed` are set by the publisher once a post
 * is sent. A writer that sets one anywhere else marks content that was never
 * sent as published, pays out the first-post reward and hides a post that
 * still has to go out. `PATCH /v1/posts/:id` did exactly that until #11692.
 *
 * The one table of legal moves is `POST_EXECUTION_TRANSITIONS`
 * (`@genfeedai/contracts`, scheduler.contract.ts). `PostsService.patch` checks
 * it on every state change, so a writer that goes through `patch` is covered.
 * This check lists the files that set one of the three states directly, in a
 * `data` object or an assignment, and fails when a file sets more of them
 * than `POST_EXECUTION_STATE_WRITE_ALLOWANCES` records, or is not listed.
 * Reads in a `where`, `AND`, `OR` or `NOT` filter are not writes. The list only
 * gets shorter: lower a count when you remove a write.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { globSync } from 'glob';
import ts from 'typescript';

export type PostStateWriteSource = {
  file: string;
  source: string;
};

export type PostStateWriteViolation = {
  file: string;
  line: number;
  message: string;
};

export type PostStateWriteAllowance = {
  count: number;
  file: string;
};

export type PostStateWriteOptions = {
  allowances?: readonly PostStateWriteAllowance[];
  ignoreGlobs?: string[];
  rootDir?: string;
  sourceGlobs?: string[];
};

/** Writers that set a publisher-owned state directly. Never raise a count. */
export const POST_EXECUTION_STATE_WRITE_ALLOWANCES: readonly PostStateWriteAllowance[] =
  [
    {
      count: 1,
      file: 'apps/server/api/src/collections/content-performance/services/variation-group-scoring.service.ts',
    },
    {
      count: 1,
      file: 'apps/server/api/src/collections/posts/controllers/operations/posts-generation.controller.ts',
    },
    {
      count: 2,
      file: 'apps/server/api/src/collections/posts/services/post-account-generation-runner.service.ts',
    },
    {
      count: 5,
      file: 'apps/server/api/src/collections/posts/services/post-account-generation.service.ts',
    },
    {
      count: 1,
      file: 'apps/server/api/src/collections/posts/services/post-publication-capture.write.ts',
    },
    {
      count: 1,
      file: 'apps/server/api/src/collections/posts/services/post-publication-credential-link.write.ts',
    },
    {
      count: 1,
      file: 'apps/server/api/src/collections/posts/services/post-publication-insights.read.ts',
    },
    {
      count: 1,
      file: 'apps/server/api/src/collections/posts/services/post-thread-generation.service.ts',
    },
    {
      count: 2,
      file: 'apps/server/api/src/collections/posts/services/post-youtube-upload.util.ts',
    },
    {
      count: 1,
      file: 'apps/server/api/src/services/agent-orchestrator/tools/agent-onboarding-tool-handler.service.ts',
    },
    {
      count: 1,
      file: 'apps/server/api/src/services/integrations/facebook/services/facebook-live-post.service.ts',
    },
    {
      count: 4,
      file: 'apps/server/api/src/services/integrations/publishers/base-publisher.service.ts',
    },
    {
      count: 2,
      file: 'apps/server/api/src/services/integrations/publishers/bluesky-publisher.service.ts',
    },
    {
      count: 3,
      file: 'apps/server/api/src/services/integrations/publishers/mastodon-publisher.service.ts',
    },
    {
      count: 3,
      file: 'apps/server/api/src/services/integrations/publishers/threads-publisher.service.ts',
    },
    {
      count: 3,
      file: 'apps/server/api/src/services/integrations/publishers/twitter-publisher.service.ts',
    },
    {
      count: 1,
      file: 'apps/server/workers/src/crons/posts/cron.manual-post-reminders.service.ts',
    },
    {
      count: 1,
      file: 'apps/server/workers/src/services/thread-comment-delivery.service.ts',
    },
  ];

const DEFAULT_SOURCE_GLOBS = ['apps/server/*/src/**/*.ts'];

const DEFAULT_IGNORE_GLOBS = [
  '**/node_modules/**',
  '**/dist/**',
  '**/test/**',
  '**/*.{spec,test}.ts',
  '**/*.model.ts',
  '**/*.d.ts',
];

const PUBLISHER_OWNED = new Set([
  'FAILED',
  'PUBLISHED',
  'PUBLISHING',
  'failed',
  'published',
  'publishing',
]);

/** A property of these names holds a read filter, not data to write. */
const FILTER_KEYS = new Set([
  '$match',
  'AND',
  'NOT',
  'OR',
  'every',
  'filter',
  'having',
  'none',
  'some',
  'where',
]);

const STATE_FIELD = 'targetExecutionState';

export function postStateWriteFix(): string {
  return 'Move the post through `PostsService.patch`, which checks `POST_EXECUTION_TRANSITIONS` (scheduler.contract.ts), or let the publisher set the state.';
}

function isPublisherOwnedValue(node: ts.Expression): boolean {
  if (ts.isStringLiteralLike(node)) {
    return PUBLISHER_OWNED.has(node.text);
  }
  return (
    ts.isPropertyAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'TargetExecutionState' &&
    PUBLISHER_OWNED.has(node.name.text)
  );
}

function propertyName(name: ts.PropertyName): string | undefined {
  return ts.isIdentifier(name) || ts.isStringLiteralLike(name)
    ? name.text
    : undefined;
}

/** True when the node sits inside a read filter such as `where: { ... }`. */
function isInsideFilter(node: ts.Node): boolean {
  for (
    let current: ts.Node | undefined = node.parent;
    current;
    current = current.parent
  ) {
    if (ts.isFunctionLike(current)) {
      return false;
    }
    if (ts.isPropertyAssignment(current)) {
      const name = propertyName(current.name);
      if (name && FILTER_KEYS.has(name)) {
        return true;
      }
    }
  }
  return false;
}

export function findPostStateWrites(
  sources: readonly PostStateWriteSource[],
): PostStateWriteViolation[] {
  const writes: PostStateWriteViolation[] = [];

  for (const { file, source } of sources) {
    if (!source.includes(STATE_FIELD)) continue;
    const sourceFile = ts.createSourceFile(
      file,
      source,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );

    const report = (node: ts.Node): void => {
      const { line } = sourceFile.getLineAndCharacterOfPosition(
        node.getStart(),
      );
      writes.push({
        file,
        line: line + 1,
        message: `Sets a publisher-owned post state directly (#11692). ${postStateWriteFix()}`,
      });
    };

    const visit = (node: ts.Node): void => {
      if (
        ts.isPropertyAssignment(node) &&
        propertyName(node.name) === STATE_FIELD &&
        isPublisherOwnedValue(node.initializer) &&
        !isInsideFilter(node)
      ) {
        report(node);
      } else if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isPropertyAccessExpression(node.left) &&
        node.left.name.text === STATE_FIELD &&
        isPublisherOwnedValue(node.right)
      ) {
        report(node);
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }

  return writes;
}

/** Drop the writes the allowances record; report any file that exceeds them. */
export function applyAllowances(
  writes: readonly PostStateWriteViolation[],
  allowances: readonly PostStateWriteAllowance[],
): PostStateWriteViolation[] {
  const allowed = new Map(
    allowances.map((allowance) => [allowance.file, allowance.count]),
  );
  const byFile = new Map<string, PostStateWriteViolation[]>();
  for (const write of writes) {
    byFile.set(write.file, [...(byFile.get(write.file) ?? []), write]);
  }

  const remaining: PostStateWriteViolation[] = [];
  for (const [file, fileWrites] of byFile) {
    const limit = allowed.get(file) ?? 0;
    if (fileWrites.length > limit) {
      remaining.push(...fileWrites.slice(limit));
    }
  }
  return remaining.sort(
    (left, right) =>
      left.file.localeCompare(right.file) || left.line - right.line,
  );
}

export function runPostStateWriteCheck(options: PostStateWriteOptions = {}): {
  scannedFileCount: number;
  violations: PostStateWriteViolation[];
  writes: PostStateWriteViolation[];
} {
  const rootDir = options.rootDir ?? process.cwd();
  const files = globSync(options.sourceGlobs ?? DEFAULT_SOURCE_GLOBS, {
    cwd: rootDir,
    ignore: options.ignoreGlobs ?? DEFAULT_IGNORE_GLOBS,
    nodir: true,
  })
    .map((file) => file.replaceAll('\\', '/'))
    .sort((left, right) => left.localeCompare(right));

  const writes = findPostStateWrites(
    files.map((file) => ({
      file,
      source: readFileSync(path.join(rootDir, file), 'utf8'),
    })),
  );
  return {
    scannedFileCount: files.length,
    violations: applyAllowances(
      writes,
      options.allowances ?? POST_EXECUTION_STATE_WRITE_ALLOWANCES,
    ),
    writes,
  };
}

if (import.meta.main) {
  const rootFlag = process.argv.indexOf('--root');
  const rootDir =
    rootFlag === -1 ? process.cwd() : path.resolve(process.argv[rootFlag + 1]);
  const result = runPostStateWriteCheck({ rootDir });

  if (process.argv.includes('--list')) {
    const counts = new Map<string, number>();
    for (const write of result.writes) {
      counts.set(write.file, (counts.get(write.file) ?? 0) + 1);
    }
    for (const [file, count] of counts) {
      console.log(`  { count: ${count}, file: '${file}' },`);
    }
    process.exit(0);
  }

  if (result.violations.length > 0) {
    console.error(
      'Publisher-owned post state written outside the table (#11692):',
    );
    for (const violation of result.violations) {
      console.error(
        `- ${violation.file}:${violation.line} ${violation.message}`,
      );
    }
    process.exit(1);
  }

  console.log(
    `Post execution state write guard passed across ${result.scannedFileCount} file(s).`,
  );
}

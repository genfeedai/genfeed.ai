import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * A data hook that holds its read with `enabled` must not hand back React
 * Query's raw `isLoading`: it is `false` while the read is held, so the page
 * paints its empty state before the scope resolves. Hooks use
 * `resolveQueryLoading` (a read that waits for scope or identity) or are
 * listed here with the reason the read is deliberately off, not waiting.
 *
 * The list only shrinks: a hook that stops matching must be removed from it.
 */

const REPO_ROOT = join(import.meta.dirname, '../../../..');
const SCANNED_ROOTS = ['apps/web/src', 'apps/web/app', 'packages/hooks'];

const HOLDS_A_READ = /\benabled\b\s*[:,]/;
const READS_WITH_QUERY = /\buse(?:Authed)?Query\b/;
const RETURNS_RAW_LOADING =
  /^\s*is\w*Loading,?\s*$|\bis\w*Loading:\s*(?:query\.)?isLoading\b/m;
const HANDLES_HELD_READ =
  /resolveQueryLoading|isPending|!isEnabled\s*\|\||\bisEnabled\s*&&\s*\w*isLoading/;

/** These authed reads use enabled only for caller intent. useAuthedQuery
 * already holds them for identity when they are requested. */
const OFF_WITHOUT_AN_INPUT = new Set([
  // No selected asset, selected assets, or open review thread.
  'apps/web/src/features/library/review/use-ingredient-review.ts',
  'apps/web/src/features/library/review/use-review-thread.ts',
  // No date range to rank.
  'apps/web/src/hooks/data/analytics/use-leaderboards/use-leaderboards.ts',
  'apps/web/src/hooks/data/analytics/use-top-posts/use-top-posts.ts',
  // The onboarding surface explicitly disabled the readiness check.
  'apps/web/src/hooks/data/onboarding/use-install-readiness/use-install-readiness.ts',
]);

function listHookFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.next') {
      continue;
    }
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      files.push(...listHookFiles(path));
    } else if (/(^|\/)use-[\w-]+\.tsx?$/.test(path) && !/\.test\./.test(path)) {
      files.push(path);
    }
  }
  return files;
}

function findOffenders(): string[] {
  return SCANNED_ROOTS.flatMap((root) => listHookFiles(join(REPO_ROOT, root)))
    .filter((file) => {
      const source = readFileSync(file, 'utf8');
      // An authed query with an explicit readiness gate returns scoped loading.
      // Keep checking modules that also import React Query's raw useQuery.
      const usesAuthedReadGate =
        /\buseAuthedQuery\b/.test(source) &&
        /\bisReady\s*:/.test(source) &&
        !/\buseQuery\b/.test(source);
      return (
        !usesAuthedReadGate &&
        READS_WITH_QUERY.test(source) &&
        HOLDS_A_READ.test(source) &&
        RETURNS_RAW_LOADING.test(source) &&
        !HANDLES_HELD_READ.test(source)
      );
    })
    .map((file) => relative(REPO_ROOT, file))
    .sort();
}

describe('held query loading', () => {
  const offenders = findOffenders();

  it('has no new hook that returns a raw isLoading next to enabled', () => {
    expect(offenders.filter((file) => !OFF_WITHOUT_AN_INPUT.has(file))).toEqual(
      [],
    );
  });

  it('drops a hook from the list once it handles the held read', () => {
    expect(
      [...OFF_WITHOUT_AN_INPUT].filter((file) => !offenders.includes(file)),
    ).toEqual([]);
  });
});

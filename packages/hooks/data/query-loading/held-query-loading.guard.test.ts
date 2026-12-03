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

/** Deliberately off when an optional input is absent: nothing is arriving. */
const OFF_WITHOUT_AN_INPUT = [
  'apps/web/src/features/library/review/use-ingredient-review.ts',
  'apps/web/src/features/posts/hooks/use-engagement-rules/use-engagement-rules.ts',
  'apps/web/src/features/brands/hooks/use-social-warmup-enrollment/use-social-warmup-enrollment.ts',
  'apps/web/src/hooks/data/analytics/use-leaderboards/use-leaderboards.ts',
  'apps/web/src/hooks/data/analytics/use-top-posts/use-top-posts.ts',
  'apps/web/src/hooks/data/analytics/use-analytics/use-analytics.ts',
  'apps/web/src/hooks/data/analytics/use-insights/use-insights.ts',
  'packages/hooks/data/generation/use-generation-harness-settings.ts',
];

/**
 * Wait for a brand, org or identity, or not yet classified: each is moved to
 * the helper, or to the list above with its reason, in a follow-up (#12068).
 */
const TO_MOVE_TO_THE_HELPER = [
  'apps/web/app/(protected)/[orgSlug]/[brandSlug]/automation/agents/[agentId]/use-agent-detail-posts.ts',
  'apps/web/app/(protected)/[orgSlug]/[brandSlug]/workspace/overview/use-workspace-dashboard-data.ts',
  'apps/web/app/(protected)/admin/content/tags/use-tags-list.ts',
  'apps/web/app/(protected)/admin/customers/organizations/hooks/use-organization-settings.ts',
  'apps/web/app/(protected)/home/use-connect-genfeed-status.ts',
  'apps/web/src/components/tags/library-tag-picker/use-library-tags.ts',
  'apps/web/src/components/workspace-shell/use-agent-thread-members.ts',
  'apps/web/src/features/library/review/use-review-thread.ts',
  'apps/web/src/features/analytics/top-videos/use-brand-top-videos.ts',
  'apps/web/src/features/ingredients/hooks/use-mood-board/use-mood-board.ts',
  'apps/web/src/features/scheduled-batches/hooks/use-scheduled-release-batch-review.ts',
  'apps/web/src/features/settings/hooks/use-billing-account/use-billing-account.ts',
  'apps/web/src/features/trends/desk/use-discovery-desk-items.ts',
  'apps/web/src/features/workspace/hooks/use-dashboard-layout/use-dashboard-layout.ts',
  'apps/web/src/hooks/data/activities/use-activities/use-activities.ts',
  'apps/web/src/hooks/data/analytics/use-admin-stats/use-admin-stats.ts',
  'apps/web/src/hooks/data/content-plans/use-content-plans.ts',
  'apps/web/src/hooks/data/content/use-rss-sources/use-rss-sources.ts',
  'apps/web/src/hooks/data/ingredients/use-avatar-images/use-avatar-images.ts',
  'apps/web/src/hooks/data/integrations/use-heygen-catalog.ts',
  'apps/web/src/hooks/data/onboarding/use-install-readiness/use-install-readiness.ts',
  'apps/web/src/hooks/data/streaks/use-streak/use-streak.ts',
  'apps/web/src/hooks/data/subscription/use-subscription/use-subscription.ts',
];

const BASELINE = new Set([...OFF_WITHOUT_AN_INPUT, ...TO_MOVE_TO_THE_HELPER]);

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
      return (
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
    expect(offenders.filter((file) => !BASELINE.has(file))).toEqual([]);
  });

  it('drops a hook from the list once it handles the held read', () => {
    expect([...BASELINE].filter((file) => !offenders.includes(file))).toEqual(
      [],
    );
  });
});

/**
 * The closed list of everything in the API that steps around the brand limit of
 * an API key (#14151): raw statements that hold themselves to it, and lookups
 * that have to see every brand. Each entry says why. A new one fails this spec
 * until somebody decides.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const SOURCE_ROOT = join(__dirname, '../../..');

type Mark =
  | 'across-brands'
  | 'brand-filtered'
  | 'checked-records'
  | 'organization-wide';

const BYPASSES: Record<string, Partial<Record<Mark, number>>> = {
  // Filter on the brands in their own SQL (`brandLimitSql`).
  'collections/agent-strategies/services/agent-strategy-opportunities.service.ts':
    { 'brand-filtered': 1 },
  'collections/content-performance/services/performance-summary.service.ts': {
    'brand-filtered': 3,
  },
  'collections/posts/services/analytics-aggregation.service.ts': {
    'brand-filtered': 5,
  },
  'collections/posts/services/post-publication-insights.read.ts': {
    'brand-filtered': 1,
  },
  'collections/tasks/services/workspace-inbox-read.service.ts': {
    'brand-filtered': 2,
  },
  'collections/tracked-links/services/link-results.service.ts': {
    'brand-filtered': 1,
  },
  'collections/trends/services/trend-reference-corpus.service.ts': {
    'brand-filtered': 2,
  },
  'collections/source-posts/services/collected-replies/collected-reply.read.ts':
    { 'brand-filtered': 3 },
  'collections/outliers/services/winner-classification.service.ts': {
    'brand-filtered': 1,
  },
  'endpoints/analytics/account-analytics.service.ts': { 'brand-filtered': 4 },
  // One brand its callers checked: the totals of that brand.
  'collections/brands/services/brand-reach.service.ts': {
    'checked-records': 1,
  },
  'endpoints/analytics/analytics.service.ts': { 'brand-filtered': 11 },
  'endpoints/analytics/entity-leaderboard.service.ts': { 'brand-filtered': 4 },
  'endpoints/cost-reporting/cost-reporting.service.ts': { 'brand-filtered': 2 },
  // Plan caps cover every brand; only whether something fits is answered.
  'collections/newsletter-sends/services/newsletter-usage.service.ts': {
    'across-brands': 2,
  },
  // Also hides other people's internal runs that have no brand.
  'endpoints/cost-reporting/cost-report-workflow-runs.query.ts': {
    'brand-filtered': 1,
  },
  // Asks which brands the person behind a paused run still has.
  'collections/workflows/services/workflow-resume-actor.util.ts': {
    'across-brands': 1,
  },
  // Evaluations have no brand column: these follow the content they are about.
  'collections/evaluations/services/evaluation-brand-limit.query.ts': {
    'brand-filtered': 2,
  },
  // One statement each way: a similarity search and a memory read filter on
  // the brands; the counters follow rows that were read first.
  'collections/contexts/services/context-embedding-write.service.ts': {
    'brand-filtered': 1,
    'checked-records': 1,
  },
  'collections/contexts/services/contexts.service.ts': {
    'brand-filtered': 1,
    'checked-records': 2,
  },
  'collections/agent-threads/utils/agent-thread-list-reads.util.ts': {
    'brand-filtered': 2,
    'checked-records': 2,
  },
  // Send ids come from a limited read; growth and clicks filter themselves.
  'collections/newsletter-analytics/services/newsletter-analytics.service.ts': {
    'brand-filtered': 2,
    'checked-records': 2,
  },
  // The release list filters itself; its counters take posts already listed.
  'collections/post-groups/services/post-group-persistence.service.ts': {
    'brand-filtered': 2,
    'checked-records': 1,
  },
  // An agent's and a run's credit totals: the agents and the run were read
  // through the limit first, and only sums come back.
  'collections/agent-strategies/services/agent-strategy-daily-spend.util.ts': {
    'checked-records': 2,
  },
  // Name only records a limited read returned, or that are read again through
  // one before anything reaches the caller.
  'collections/clipper-projects/services/clipper-continuity-workflow.service.ts':
    { 'checked-records': 1 },
  'collections/credentials/services/account-health.service.ts': {
    'checked-records': 1,
  },
  'collections/credentials/services/credentials.service.ts': {
    'checked-records': 1,
  },
  'collections/evaluations/services/content-evaluation-projection.service.ts': {
    'checked-records': 1,
  },
  'collections/outliers/services/breakout-baseline-receipt.util.ts': {
    'checked-records': 1,
  },
  'collections/outliers/services/outlier-inputs.service.ts': {
    'checked-records': 1,
  },
  'collections/posts/services/posts.service.ts': { 'checked-records': 1 },
  'collections/agent-threads/utils/reconcile-thread-workflow-snapshot.ts': {
    'checked-records': 2,
  },
  'collections/contexts/utils/knowledge-chunk.util.ts': {
    'checked-records': 1,
  },
  'collections/brands/services/brand-kit-assets.service.ts': {
    'brand-filtered': 1,
  },
  'collections/contexts/services/knowledge-embedding-completion.service.ts': {
    'checked-records': 2,
  },
  'collections/workflows/services/workflow-poll-state.ts': {
    'checked-records': 1,
  },
  'collections/review-inbox/services/review-inbox.service.ts': {
    'checked-records': 1,
  },
  'collections/tracked-links/services/tracked-links.service.ts': {
    'checked-records': 2,
  },
  'collections/trends/services/modules/trend-cover.service.ts': {
    'checked-records': 1,
  },
  'collections/trends/services/modules/trend-playback.service.ts': {
    'checked-records': 1,
  },
  'collections/workflows/services/workflow-webhook.service.ts': {
    'checked-records': 1,
  },
  // Queues work that is not the caller's: clean-up after a run, and mail about
  // the person's account.
  'collections/workflows/services/workflow-artifact-lifecycle.service.ts': {
    'across-brands': 1,
  },
  'services/lifecycle-emails/lifecycle-email-workflow.service.ts': {
    'across-brands': 1,
  },
  // Looks for a personal skill of the same name, which has no brand.
  'collections/skills/services/skill-package-import.ts': {
    'brand-filtered': 1,
  },
  // Sums the charges of the runs whose workflow is inside the limit.
  'collections/workflow-executions/services/workflow-execution-charges.util.ts':
    { 'brand-filtered': 1 },
  // What decides a run's own limit: the saved version, schedule, strategy and
  // key, the execution's stored brands, and those its starter still has. Only
  // brand ids come back.
  'collections/workflow-executions/services/run-brand-limit.util.ts': {
    'across-brands': 3,
  },
  'collections/workflow-executions/services/review-gate-claim.util.ts': {
    'checked-records': 3,
  },
  'collections/workflow-executions/services/workflow-executions.service.ts': {
    'checked-records': 2,
  },
  'services/brand-publish-policy/brand-publish-policy.service.ts': {
    'checked-records': 2,
  },
  // Totals that belong to the organization as a whole and return no record:
  // its storage use and how its models have performed.
  'collections/ingredients/utils/uploaded-storage-quota.util.ts': {
    'organization-wide': 1,
  },
  'services/router/model-outcome-feedback.service.ts': {
    'organization-wide': 1,
  },
  // Caps that one brand's rows cannot answer: affiliate codes per owner,
  // drafts of an unclaimed workspace, and mentions per account per day.
  'collections/referrals/services/referrals.service.ts': { 'across-brands': 1 },
  'collections/posts/handlers/post-create.handler.ts': { 'across-brands': 1 },
  'services/x-mention-agent/x-mention-agent.service.ts': { 'across-brands': 1 },
  // The staff limit covers every brand; the caller learns only that it is reached.
  'collections/brands/services/brand-admission.ts': { 'across-brands': 1 },
  // Whether any live post still uses a media file or a release before either is
  // deleted. Only the yes or no comes back.
  'collections/posts/services/post-removal.service.ts': { 'across-brands': 2 },
  // Characters shared between brands, for a member only: whether a handle is
  // free, whose picture a file is, and which characters to keep in step with a
  // file. The first two answer yes, no or a refusal that names nothing.
  'collections/personas/services/personas.service.ts': { 'across-brands': 2 },
  'collections/personas/services/persona-references.service.ts': {
    'across-brands': 1,
  },
  // Which character a merged duplicate stands for now, so its old id and handle
  // still work in a brand it was shared with. The kept one is read under the limit.
  'collections/personas/utils/persona-merge.util.ts': { 'across-brands': 1 },
  // Whether a brand the member cannot open uses a character as well, so the
  // usage says so and a merge is left to an owner. Only the yes or no comes back.
  'collections/personas/utils/character-other-brands.util.ts': {
    'across-brands': 1,
  },
  // What a request names from a brand the caller does not have. Only the kind of
  // record comes back, for a refusal.
  'collections/api-keys/utils/find-record-outside-brands.util.ts': {
    'across-brands': 1,
  },
  // Whether another brand's connected account of the organization wrote a
  // comment, so that no automation answers it. Only the yes or no comes back.
  'collections/credentials/utils/organization-account.util.ts': {
    'across-brands': 1,
  },
  // A Library move. Its targets are held to the caller's own access in each
  // organization, which a limit naming brands of this one cannot express. What
  // uses or tags an asset the caller already reached decides the move, and the
  // write and its read back are pinned to that asset and the checked target.
  'collections/ingredients/services/ingredient-brand-move.service.ts': {
    'across-brands': 5,
  },
};

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(path);
    }
    return entry.name.endsWith('.ts') && !/\.(spec|test)\.ts$/.test(entry.name)
      ? [path]
      : [];
  });

function marksIn(source: string): Partial<Record<Mark, number>> {
  const marks: Partial<Record<Mark, number>> = {};
  const count = (mark: Mark) => {
    marks[mark] = (marks[mark] ?? 0) + 1;
  };
  for (const [, mark] of source.matchAll(/runHandledRawSql\(\s*'([a-z-]+)'/g)) {
    count(mark as Mark);
  }
  for (const _ of source.matchAll(
    /(?:runAcrossBrands|runSharedCharacterCheck)\(/g,
  )) {
    count('across-brands');
  }
  return marks;
}

describe('brand limit bypass inventory', () => {
  it('matches every step around the limit in the API', () => {
    const found = Object.fromEntries(
      sourceFiles(SOURCE_ROOT)
        .map(
          (path) =>
            [
              relative(SOURCE_ROOT, path),
              marksIn(readFileSync(path, 'utf8')),
            ] as const,
        )
        .filter(([, marks]) => Object.keys(marks).length > 0),
    );

    expect(found).toEqual(BYPASSES);
  });
});

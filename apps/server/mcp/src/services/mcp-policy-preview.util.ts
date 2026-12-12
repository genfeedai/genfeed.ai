import { isRecord } from '@genfeedai/utils/data/extract.util';
import type { SchedulerClient } from '@mcp/services/client/scheduler.client';
import {
  releaseReviewPolicy,
  snapshotReleaseReview,
} from '@mcp/services/mcp-release-review.util';
import type {
  McpReleaseReviewReplay,
  ReleaseReviewReplayTarget,
} from '@mcp/shared/interfaces/mcp-app.interface';
import {
  confirmationRequiredToolResult,
  type McpPolicyPreview,
} from '@mcp/tools/mcp-tool-error';
import { RELEASE_REVIEW_META_KEY } from '@mcp/ui/card-release-review';
import { buildReleaseReviewView } from '@mcp/ui/card-release-review-view';

const CONTROL_TOOL_NAME = 'control_scheduled_release';
const RELEASE_TOOL_NAME = 'create_scheduled_release';

type PreviewClient = {
  scheduler: Pick<
    SchedulerClient,
    'previewReleasePolicyHolds' | 'previewScheduledReleaseBatch'
  >;
};

type PreviewLogger = { warn(message: string, error?: unknown): void };

function readTitle(release: unknown): string | null {
  return isRecord(release) && typeof release.title === 'string'
    ? release.title
    : null;
}

/**
 * What the brand Policy would do to a publishing call, read before the person
 * is asked to confirm it. Only a release that schedules or a publish-now,
 * resume or dated reopen of one can be held, so any other call is not
 * previewed (undefined). A preview that fails is reported as unavailable, never
 * as "no hold": the person is told the check did not run.
 */
export async function previewPolicyHolds(
  client: PreviewClient,
  name: string,
  args: Record<string, unknown> | undefined,
  logger: PreviewLogger,
): Promise<McpPolicyPreview | undefined> {
  try {
    if (name === RELEASE_TOOL_NAME) {
      const releases = Array.isArray(args?.releases)
        ? args.releases
        : args?.release === undefined
          ? []
          : [args.release];
      if (releases.length === 0) return undefined;
      return {
        holds: await client.scheduler.previewReleasePolicyHolds({ releases }),
        kind: 'checked',
        titles: releases.map(readTitle),
      };
    }
    const action = args?.action;
    if (
      name === CONTROL_TOOL_NAME &&
      typeof args?.releaseId === 'string' &&
      (action === 'publish-now' || action === 'resume' || action === 'reopen')
    ) {
      return {
        holds: await client.scheduler.previewReleasePolicyHolds({
          action,
          releaseId: args.releaseId,
          ...(typeof args.scheduledDate === 'string'
            ? { scheduledDate: args.scheduledDate }
            : {}),
        }),
        kind: 'checked',
      };
    }
    return undefined;
  } catch (error: unknown) {
    logger.warn('Could not preview the brand Policy holds', error);
    return { kind: 'unavailable' };
  }
}

/**
 * The answer to a publishing call that is not confirmed yet. The person's yes
 * clears a review-type Policy hold, so it names the holds up front instead of
 * releasing them unseen. A new release also gets its review card (#13003):
 * every post as it goes out, to approve, send back or reject in place.
 */
export async function unconfirmedResult(
  context: { client: PreviewClient; logger: PreviewLogger },
  name: string,
  args: Record<string, unknown> | undefined,
  invalid: Parameters<typeof confirmationRequiredToolResult>[1],
  review?: { replay: ReleaseReviewReplayTarget; isStale?: boolean },
) {
  if (name !== RELEASE_TOOL_NAME || !review) {
    return confirmationRequiredToolResult(
      name,
      invalid,
      await previewPolicyHolds(context.client, name, args, context.logger),
    );
  }
  const snapshot = await snapshotReleaseReview(
    context.client,
    args,
    context.logger,
  );
  const result = confirmationRequiredToolResult(
    name,
    invalid,
    releaseReviewPolicy(snapshot),
    { hasCard: true, isStale: review.isStale },
  );
  const view = buildReleaseReviewView(snapshot, {
    invalid,
    isBatch: Array.isArray(args?.releases),
    isStale: review.isStale,
  });
  const { confirmed: _confirmed, ...input } = args ?? {};
  return {
    ...result,
    ...(snapshot.digests
      ? {
          _meta: {
            [RELEASE_REVIEW_META_KEY]: {
              ...review.replay,
              digests: snapshot.digests,
              input,
            } satisfies McpReleaseReviewReplay,
          },
        }
      : {}),
    structuredContent: { ...result.structuredContent, genfeedCards: view },
  };
}

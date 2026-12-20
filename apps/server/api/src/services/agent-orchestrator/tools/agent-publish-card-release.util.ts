import { createHash } from 'node:crypto';
import type { PostGroupsService } from '@api/collections/post-groups/services/post-groups.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { ReleaseStatus } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type {
  AgentPublishCardRequest,
  AgentPublishIdempotencyInput,
  AgentToolResult,
  IReleaseGroup,
} from '@genfeedai/contracts/interfaces';
import { traced } from '@libs/tracing/traced';

const PUBLISH_KEY_PREFIX = 'agent-publish:';

/**
 * A release in one of these states already delivers the card's post. A draft,
 * failed or cancelled one does not, so the card can be used again.
 */
const LIVE_RELEASE_STATUSES: readonly string[] = [
  ReleaseStatus.SCHEDULED,
  ReleaseStatus.PUBLISHING,
  ReleaseStatus.PUBLISHED,
  ReleaseStatus.PARTIALLY_PUBLISHED,
  ReleaseStatus.PAUSED,
];

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/**
 * The release key of one publish request. A card's key starts with the card
 * id, so every release made from that card can be found again.
 */
export function buildAgentPublishIdempotencyKey(
  ctx: Pick<
    ToolExecutionContext,
    'confirmationOrigin' | 'organizationId' | 'threadId' | 'userId'
  >,
  input: Omit<
    AgentPublishIdempotencyInput,
    'organizationId' | 'threadId' | 'userId'
  >,
): string {
  const request: AgentPublishIdempotencyInput = {
    baseContent: input.baseContent,
    contentId: input.contentId,
    organizationId: ctx.organizationId,
    platforms: [...input.platforms].sort(),
    scheduledAt: input.scheduledAt,
    sourceActionId: input.sourceActionId,
    targets: input.targets,
    threadId: ctx.threadId,
    userId: ctx.userId,
    visibility: input.visibility,
  };
  const contentDigest = digest(request);
  return ctx.confirmationOrigin === 'thread-ui-action'
    ? `${PUBLISH_KEY_PREFIX}${input.sourceActionId}:${contentDigest}`
    : `${PUBLISH_KEY_PREFIX}${contentDigest}`;
}

/**
 * The id of the publish card for one request. Asking again for the same asset
 * in the same thread gives the same card until that card has made a post.
 */
export const resolveAgentPublishCardId = traced(
  'resolveAgentPublishCardId',
  async (
    postGroupsService: Pick<PostGroupsService, 'countByIdempotencyKeyPrefix'>,
    request: AgentPublishCardRequest,
  ): Promise<string> => {
    const cardBase = `publish-post-${digest([
      request.organizationId,
      request.threadId ?? request.userId,
      request.contentId,
      [...request.platforms].sort(),
      request.scheduledAt ?? null,
    ]).slice(0, 32)}-`;
    const usedCount = await postGroupsService.countByIdempotencyKeyPrefix(
      request.organizationId,
      `${PUBLISH_KEY_PREFIX}${cardBase}`,
    );
    return `${cardBase}${usedCount}`;
  },
);

function describeExistingRelease(release: IReleaseGroup): string {
  switch (release.status) {
    case ReleaseStatus.PUBLISHED:
    case ReleaseStatus.PARTIALLY_PUBLISHED:
      return 'already published';
    case ReleaseStatus.PUBLISHING:
      return 'already publishing';
    case ReleaseStatus.PAUSED:
      return 'already scheduled and paused';
    default:
      return 'already scheduled';
  }
}

/**
 * The post a card already made, as a success result, or `undefined` when the
 * card has none. One card makes one post: a second tap, with or without
 * edits, gets the first post back.
 */
export const findAgentCardRelease = traced(
  'findAgentCardRelease',
  async (
    postGroupsService: Pick<PostGroupsService, 'listByIdempotencyKeyPrefix'>,
    input: {
      contentId: string;
      organizationId: string;
      sourceActionId: string;
    },
  ): Promise<AgentToolResult | undefined> => {
    const releases = await postGroupsService.listByIdempotencyKeyPrefix(
      input.organizationId,
      `${PUBLISH_KEY_PREFIX}${input.sourceActionId}:`,
    );
    const release = releases.find((item) =>
      LIVE_RELEASE_STATUSES.includes(item.status),
    );
    if (!release) {
      return undefined;
    }

    const targets = release.targets ?? [];
    const createdPlatforms = Array.from(
      new Set(targets.map((target) => String(target.platform))),
    );
    const postIds = targets.map((target) => String(target.id));
    const summary = `This post is ${describeExistingRelease(release)}${
      createdPlatforms.length > 0 ? ` on ${createdPlatforms.join(', ')}` : ''
    }. Open it to change it.`;

    return {
      creditsUsed: 0,
      data: {
        contentId: input.contentId,
        createdPlatforms,
        existingReleaseSummary: summary,
        postIds,
        ...(release.scheduledAt ? { scheduledAt: release.scheduledAt } : {}),
        totalCreated: postIds.length,
      },
      nextActions: [
        {
          ctas: [{ href: APP_ROUTES.PUBLISHING.POSTS, label: 'Open posts' }],
          description: summary,
          id: `published-posts-${release.id}`,
          title: 'Post already created',
          type: 'content_preview_card',
        },
      ],
      success: true,
    };
  },
);

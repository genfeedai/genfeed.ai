import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import {
  createPostIngredientLinks,
  orderedPostIngredientLinks,
  postIngredientIds,
} from '@api/collections/posts/services/post-ingredient-links.util';
import type { PublishApprovalsService } from '@api/collections/publish-approvals/services/publish-approvals.service';
import { scopedWhere } from '@api/index';
import type { PostLifecycleService } from '@api/post-lifecycle/post-lifecycle.service';
import type { TurboRunItemFull } from '@api/services/turbo-run/turbo-run.types';
import {
  fromPrismaCredentialPlatform,
  PersistedReviewDecision,
  TargetExecutionState,
  TurboRunItemStatus,
} from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';
import { BadRequestException } from '@nestjs/common';

/** An account the reviewer picked, with the network it belongs to. */
export type ReviewAccount = { credentialId: string; platform: string };

/** Destination posts in these states are closed: sent, or skipped by hand. */
const DELIVERED_STATES: readonly string[] = [
  TargetExecutionState.SKIPPED,
  TargetExecutionState.PUBLISHED,
  TargetExecutionState.PUBLISHING,
];

const REPLACED_REASON = 'Review item approved for other accounts';

async function resolveReviewAccounts(input: {
  brandId: string;
  credentialIds: readonly string[];
  organizationId: string;
  transaction: Prisma.TransactionClient;
}): Promise<ReviewAccount[]> {
  const credentials = await input.transaction.credential.findMany({
    select: { id: true, platform: true },
    where: scopedWhere(input.organizationId, {
      brandId: input.brandId,
      id: { in: [...input.credentialIds] },
      isConnected: true,
    }),
  });
  return input.credentialIds.map((credentialId) => {
    const credential = credentials.find(({ id }) => id === credentialId);
    const platform = credential
      ? fromPrismaCredentialPlatform(credential.platform)
      : undefined;
    if (!credential || !platform) {
      throw new BadRequestException(
        'One or more accounts are not connected to this brand',
      );
    }
    assertPlatformAvailable(credential.platform);
    return { credentialId, platform };
  });
}

/**
 * Clears the item's undelivered posts of an earlier approval, so the new pick
 * decides alone, and names the accounts that already received this item.
 */
async function replaceDestinationDrafts(input: {
  actorUserId: string;
  item: TurboRunItemFull;
  organizationId: string;
  postLifecycleService: Pick<PostLifecycleService, 'transition'>;
  transaction: Prisma.TransactionClient;
}): Promise<Set<string>> {
  const { item, organizationId, transaction } = input;
  const posts = await transaction.post.findMany({
    select: { credentialId: true, id: true, targetExecutionState: true },
    where: scopedWhere(organizationId, {
      id: {
        in: (item.destinationPostIds ?? []).filter((id) => id !== item.postId),
      },
    }),
  });
  const delivered = posts.filter((post) =>
    DELIVERED_STATES.includes(post.targetExecutionState),
  );
  for (const post of posts) {
    if (delivered.includes(post)) continue;
    await input.postLifecycleService.transition(
      {
        actorId: input.actorUserId,
        mutation: { isDeleted: true },
        nextState: TargetExecutionState.CANCELLED,
        organizationId,
        postId: post.id,
        reason: REPLACED_REASON,
      },
      transaction,
    );
  }
  item.destinationPostIds = delivered.map((post) => post.id);
  return new Set(
    delivered.flatMap((post) => (post.credentialId ? [post.credentialId] : [])),
  );
}

/**
 * Sends each selected draft to the accounts the reviewer picked: the draft
 * itself takes one of them, and the others are returned for
 * {@link scheduleReviewCopies}, by post id. Without a pick, each draft keeps
 * its own account.
 */
export const assignReviewAccounts = traced(
  'assignReviewAccounts',
  async (input: {
    actorUserId: string;
    credentialIds?: readonly string[];
    itemIdSet: ReadonlySet<string>;
    organizationId: string;
    postLifecycleService: Pick<PostLifecycleService, 'transition'>;
    selectedPostIds: readonly string[];
    transaction: Prisma.TransactionClient;
    turboRunItems: TurboRunItemFull[];
  }): Promise<Map<string, ReviewAccount[]>> => {
    const { credentialIds, organizationId, transaction } = input;
    const copiesByPostId = new Map<string, ReviewAccount[]>();
    if (!credentialIds) return copiesByPostId;
    for (const item of input.turboRunItems) {
      const { postId } = item;
      if (
        !postId ||
        !input.itemIdSet.has(item.id) ||
        item.status !== TurboRunItemStatus.COMPLETED ||
        !input.selectedPostIds.includes(postId)
      ) {
        continue;
      }
      const post = await transaction.post.findFirst({
        select: { brandId: true, credentialId: true, platform: true },
        where: scopedWhere(organizationId, { id: postId }),
      });
      if (!post) {
        throw new BadRequestException('Only a current draft can be approved');
      }
      const accounts = await resolveReviewAccounts({
        brandId: post.brandId,
        credentialIds,
        organizationId,
        transaction,
      });
      const delivered = await replaceDestinationDrafts({ ...input, item });
      const open = accounts.filter(
        ({ credentialId }) => !delivered.has(credentialId),
      );
      const own =
        open.find(({ credentialId }) => credentialId === post.credentialId) ??
        open[0];
      if (!own) {
        throw new BadRequestException(
          'This draft was already published to the chosen accounts',
        );
      }
      if (own.credentialId !== post.credentialId) {
        await transaction.post.updateMany({
          data: {
            credentialId: own.credentialId,
            platform: own.platform,
            // Settings belong to the network they were chosen for.
            ...(own.platform === post.platform ? {} : { targetSettings: {} }),
          },
          where: scopedWhere(organizationId, {
            id: postId,
            targetExecutionState: TargetExecutionState.DRAFT,
          }),
        });
      }
      item.platform = own.platform as TurboRunItemFull['platform'];
      copiesByPostId.set(
        postId,
        open.filter((account) => account !== own),
      );
    }
    return copiesByPostId;
  },
);

/** The editorial part of a post: what it says, never where it went. */
const COPIED_FIELDS = {
  agentContextSource: true,
  agentContextVersion: true,
  agentStrategyId: true,
  agentThreadId: true,
  brandId: true,
  category: true,
  contentRunId: true,
  description: true,
  format: true,
  isLinkTrackingEnabled: true,
  isShareToFeedSelected: true,
  label: true,
  language: true,
  order: true,
  organizationId: true,
  personaId: true,
  promptUsed: true,
  source: true,
  threadDelayMinutes: true,
  timezone: true,
  userId: true,
  visibility: true,
  workflowExecutionId: true,
} as const satisfies Prisma.PostSelect;

/**
 * Creates and schedules the draft's copy for every further account. Runs after
 * the draft itself is approved, in the same transaction: one account that
 * cannot take the post undoes the whole approval.
 */
export const scheduleReviewCopies = traced(
  'scheduleReviewCopies',
  async (input: {
    accounts: readonly ReviewAccount[];
    actorUserId: string;
    item: TurboRunItemFull;
    organizationId: string;
    postId: string;
    postLifecycleService: Pick<PostLifecycleService, 'transition'>;
    publishApprovalsService: Pick<
      PublishApprovalsService,
      'createForCurrentPost'
    >;
    reviewedAt: string;
    transaction: Prisma.TransactionClient;
    turboRunId: string;
  }): Promise<void> => {
    const { accounts, item, organizationId, postId, transaction } = input;
    if (accounts.length === 0) return;
    const links = orderedPostIngredientLinks({ select: { id: true } });
    const source = await transaction.post.findFirst({
      select: {
        ...COPIED_FIELDS,
        campaignId: true,
        ingredientLinks: links,
        platform: true,
        quoteTweetId: true,
        scheduledDate: true,
        targetSettings: true,
      },
      where: scopedWhere(organizationId, { id: postId }),
    });
    if (!source) {
      throw new BadRequestException('Only a current draft can be approved');
    }
    // sql-risk-audit: ignore unbounded-read -- The replies of one thread; a cut-off read would publish an incomplete copy.
    const replies = await transaction.post.findMany({
      orderBy: { order: 'asc' },
      select: { ...COPIED_FIELDS, ingredientLinks: links },
      where: scopedWhere(organizationId, { parentId: postId }),
    });
    const {
      ingredientLinks,
      platform: sourcePlatform,
      quoteTweetId,
      targetSettings,
      ...content
    } = source;

    for (const account of accounts) {
      const isSameNetwork = account.platform === sourcePlatform;
      const copy = await transaction.post.create({
        data: {
          ...content,
          ...account,
          ingredientLinks: createPostIngredientLinks(
            postIngredientIds({ ingredientLinks }),
          ),
          ...(isSameNetwork
            ? {
                quoteTweetId,
                targetSettings: targetSettings as Prisma.InputJsonValue,
              }
            : {}),
          targetExecutionState: TargetExecutionState.DRAFT,
        },
        select: { id: true },
      });
      for (const { ingredientLinks: media, ...reply } of replies) {
        await transaction.post.create({
          data: {
            ...reply,
            ...account,
            ingredientLinks: createPostIngredientLinks(
              postIngredientIds({ ingredientLinks: media }),
            ),
            parentId: copy.id,
            targetExecutionState: TargetExecutionState.DRAFT,
          },
          select: { id: true },
        });
      }
      item.destinationPostIds = [...(item.destinationPostIds ?? []), copy.id];
      const approval = await input.publishApprovalsService.createForCurrentPost(
        {
          actorUserId: input.actorUserId,
          isReviewDecision: true,
          mode: 'scheduled',
          organizationId,
          postId: copy.id,
          provenance: {
            reviewItemId: item.id,
            surface: 'review-queue',
            turboRunId: input.turboRunId,
          },
          transaction,
        },
      );
      await input.postLifecycleService.transition(
        {
          actorId: input.actorUserId,
          mutation: {
            reviewDecision: PersistedReviewDecision.APPROVED,
            reviewVersionPinId: approval.artifactVersionPinId,
            reviewedAt: new Date(input.reviewedAt),
          },
          nextState: TargetExecutionState.SCHEDULED,
          organizationId,
          postId: copy.id,
          reason: 'Review item approved for scheduling',
        },
        transaction,
      );
    }
  },
);

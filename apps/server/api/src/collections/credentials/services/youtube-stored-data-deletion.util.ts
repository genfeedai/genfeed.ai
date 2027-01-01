import {
  emptyListeningEvidenceRow,
  emptySourcePostRow,
} from '@api/collections/source-posts/utils/youtube-collected-data-deletion.util';
import {
  CredentialPlatform,
  SocialMessageDirection,
  SocialMessageOrigin,
} from '@genfeedai/contracts';
import {
  Prisma,
  CredentialPlatform as PrismaPlatform,
} from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

const BATCH_SIZE = 500;

/**
 * Deletes what Genfeed stored from YouTube for one channel of one brand.
 * Runs in the caller's transaction, so a failure deletes nothing.
 *
 * What members sent from Genfeed stays as it is: posts and replies keep their
 * text and their YouTube link, and lose only the numbers read from YouTube.
 * Comments, imported posts, exposure readings and what was calculated from them
 * keep an emptied row where other records require it to exist.
 */
export const deleteStoredYoutubeData = traced(
  'deleteStoredYoutubeData',
  async (
    tx: Prisma.TransactionClient,
    organizationId: string,
    credentialIds: string[],
  ): Promise<void> => {
    const owned = { organizationId, credentialId: { in: credentialIds } };

    // tenant-scope-ignore: organizationId-bound erasure that must include soft-deleted rows
    const sources = await tx.socialSource.findMany({
      select: { id: true },
      take: BATCH_SIZE,
      where: owned,
    });
    const sourceIds = sources.map(({ id }) => id);
    await emptyImportedPosts(tx, organizationId, sourceIds);
    await emptyComments(tx, organizationId, credentialIds, sourceIds);
    await emptyExposureReadings(tx, organizationId, credentialIds);
    await deleteDerivedRows(tx, organizationId, credentialIds, sourceIds);

    // sql-risk-audit: ignore bulk-write-tenant-review -- Erasure bound to the organizationId in the where clause; must include soft-deleted rows.
    // tenant-scope-ignore: organizationId-bound erasure that must include soft-deleted rows
    await tx.postAnalytics.deleteMany({
      where: {
        organizationId,
        platform: PrismaPlatform.YOUTUBE,
        OR: [
          { credentialId: { in: credentialIds } },
          { post: { credentialId: { in: credentialIds } } },
        ],
      },
    });
    // sql-risk-audit: ignore bulk-write-tenant-review -- Erasure bound to the organizationId in the where clause; must include soft-deleted rows.
    // tenant-scope-ignore: organizationId-bound erasure that must include soft-deleted rows
    await tx.accountAnalyticsSnapshot.deleteMany({ where: owned });
    // sql-risk-audit: ignore bulk-write-tenant-review -- Erasure bound to the organizationId in the where clause; must include soft-deleted rows.
    // tenant-scope-ignore: organizationId-bound erasure that must include soft-deleted rows
    await tx.contentPerformance.deleteMany({
      where: { organizationId, post: { credentialId: { in: credentialIds } } },
    });
    // sql-risk-audit: ignore bulk-write-tenant-review -- Erasure bound to the organizationId in the where clause; must include soft-deleted rows.
    // tenant-scope-ignore: organizationId-bound erasure that must include soft-deleted rows
    await tx.post.updateMany({
      data: {
        analyticsCollectedAt: null,
        analyticsCollectionAttemptKey: null,
        analyticsCollectionError: Prisma.DbNull,
        analyticsCollectionRequestedAt: null,
        analyticsCollectionState: 'unavailable',
        // The video id stays, so this is what stops the next collection.
        isAnalyticsEnabled: false,
      },
      where: {
        organizationId,
        credentialId: { in: credentialIds },
        platform: CredentialPlatform.YOUTUBE,
      },
    });
    // sql-risk-audit: ignore bulk-write-tenant-review -- Erasure bound to the organizationId in the where clause; must include soft-deleted rows.
    // tenant-scope-ignore: organizationId-bound erasure that must include soft-deleted rows
    await tx.socialSource.updateMany({
      data: {
        avatarUrl: null,
        bio: null,
        commentSync: Prisma.DbNull,
        displayName: null,
        externalId: null,
        followersCount: null,
        handle: '',
        isActive: false,
        isDeleted: true,
        lastPostExternalId: null,
        metadata: {},
        profileUrl: null,
      },
      where: owned,
    });
    // sql-risk-audit: ignore bulk-write-tenant-review -- Erasure bound to the organizationId in the where clause; must include soft-deleted rows.
    // tenant-scope-ignore: organizationId-bound erasure that must include soft-deleted rows
    await tx.credential.updateMany({
      data: {
        accessToken: null,
        accessTokenExpiry: null,
        dataDeletionDueAt: null,
        externalAvatar: null,
        externalHandle: null,
        externalId: null,
        externalName: null,
        grantedScopes: [],
        grantedScopesCapturedAt: null,
        isConnected: false,
        isDeleted: true,
        refreshToken: null,
        refreshTokenExpiry: null,
        username: null,
        warmupSignals: {},
      },
      where: { organizationId, id: { in: credentialIds } },
    });
  },
);

/** Baselines, scores, breakouts and learning evidence made from the channel. */
async function deleteDerivedRows(
  tx: Prisma.TransactionClient,
  organizationId: string,
  credentialIds: string[],
  sourceIds: string[],
): Promise<void> {
  const accounts = {
    accountId: { in: [...credentialIds, ...sourceIds] },
    organizationId,
  };
  const owned = { credentialId: { in: credentialIds }, organizationId };
  // sql-risk-audit: ignore bulk-write-tenant-review -- Erasure bound to the organizationId in the where clause; must include soft-deleted rows.
  // tenant-scope-ignore: organizationId-bound erasure that must include soft-deleted rows
  await tx.outlierPostPerformance.deleteMany({ where: accounts });
  // sql-risk-audit: ignore bulk-write-tenant-review -- Erasure bound to the organizationId in the where clause; must include soft-deleted rows.
  // tenant-scope-ignore: organizationId-bound erasure that must include soft-deleted rows
  await tx.outlierBaselineSnapshot.deleteMany({ where: accounts });
  // sql-risk-audit: ignore bulk-write-tenant-review -- Erasure bound to the organizationId in the where clause; must include soft-deleted rows.
  // tenant-scope-ignore: organizationId-bound erasure that must include soft-deleted rows
  await tx.breakoutBaselineReceipt.updateMany({
    data: { evaluation: {}, isDeleted: true },
    where: owned,
  });
  // sql-risk-audit: ignore bulk-write-tenant-review -- Erasure bound to the organizationId in the where clause; must include soft-deleted rows.
  // tenant-scope-ignore: organizationId-bound erasure that must include soft-deleted rows
  await tx.contentLearningCheckpoint.updateMany({
    data: { isDeleted: true, measurement: {} },
    where: owned,
  });
  // sql-risk-audit: ignore bulk-write-tenant-review -- Erasure bound to the organizationId in the where clause; must include soft-deleted rows.
  // tenant-scope-ignore: organizationId-bound erasure that must include soft-deleted rows
  await tx.contentLearningBaseline.updateMany({
    data: { count: 0, isDeleted: true, medianExposure: 0, samples: [] },
    where: owned,
  });
  // sql-risk-audit: ignore bulk-write-tenant-review -- Erasure bound to the organizationId in the where clause; must include soft-deleted rows.
  // tenant-scope-ignore: organizationId-bound erasure that must include soft-deleted rows
  await tx.contentLearningReward.updateMany({
    data: {
      boundedComponents: {},
      composite: null,
      confidence: {},
      isDeleted: true,
      rawComponents: {},
    },
    where: owned,
  });
  await emptyListeningEvidence(tx, organizationId, sourceIds);
  let afterId: string | undefined;
  for (;;) {
    // tenant-scope-ignore: organizationId-bound erasure that must include soft-deleted rows
    const responses = await tx.breakoutResponse.findMany({
      orderBy: { id: 'asc' },
      select: { id: true },
      take: BATCH_SIZE,
      where: { ...owned, ...(afterId ? { id: { gt: afterId } } : {}) },
    });
    for (const { id } of responses) {
      // tenant-scope-ignore: organizationId-bound erasure that must include soft-deleted rows
      await tx.breakoutResponse.update({
        data: { externalId: `deleted:${id}`, isDeleted: true },
        where: { id, organizationId },
      });
    }
    afterId = responses.at(-1)?.id;
    if (responses.length < BATCH_SIZE) return;
  }
}

async function emptyListeningEvidence(
  tx: Prisma.TransactionClient,
  organizationId: string,
  sourceIds: string[],
): Promise<void> {
  let afterId: string | undefined;
  for (;;) {
    // tenant-scope-ignore: organizationId-bound erasure that must include soft-deleted rows
    const evidence = await tx.listeningEvidence.findMany({
      orderBy: { id: 'asc' },
      select: { id: true },
      take: BATCH_SIZE,
      where: {
        organizationId,
        sourcePost: { sourceId: { in: sourceIds } },
        ...(afterId ? { id: { gt: afterId } } : {}),
      },
    });
    for (const { id } of evidence) {
      // tenant-scope-ignore: organizationId-bound erasure that must include soft-deleted rows
      await tx.listeningEvidence.update({
        data: emptyListeningEvidenceRow(id),
        where: { id, organizationId },
      });
    }
    afterId = evidence.at(-1)?.id;
    if (evidence.length < BATCH_SIZE) return;
  }
}

async function emptyImportedPosts(
  tx: Prisma.TransactionClient,
  organizationId: string,
  sourceIds: string[],
): Promise<void> {
  let afterId: string | undefined;
  for (;;) {
    // tenant-scope-ignore: organizationId-bound erasure that must include soft-deleted rows
    const posts = await tx.sourcePost.findMany({
      orderBy: { id: 'asc' },
      select: { id: true },
      take: BATCH_SIZE,
      where: {
        organizationId,
        sourceId: { in: sourceIds },
        ...(afterId ? { id: { gt: afterId } } : {}),
      },
    });
    for (const { id } of posts) {
      // tenant-scope-ignore: organizationId-bound erasure that must include soft-deleted rows
      await tx.sourcePost.update({
        data: emptySourcePostRow(id),
        where: { id, organizationId },
      });
    }
    afterId = posts.at(-1)?.id;
    if (posts.length < BATCH_SIZE) return;
  }
}

/** Sent from Genfeed or its extension, not read from YouTube by a sync. */
const SENT_REPLY = {
  direction: SocialMessageDirection.OUTBOUND,
  OR: [
    { origin: null },
    {
      origin: { notIn: [SocialMessageOrigin.NATIVE, SocialMessageOrigin.SYNC] },
    },
  ],
} satisfies Prisma.SocialMessageWhereInput;

/**
 * Empties the comments read from YouTube and the threads they are in. The rows
 * stay for the likes and replies members sent, which are not changed.
 */
async function emptyComments(
  tx: Prisma.TransactionClient,
  organizationId: string,
  credentialIds: string[],
  sourceIds: string[],
): Promise<void> {
  const fromChannel: Array<{
    credentialId?: { in: string[] };
    sourcePost?: { sourceId: { in: string[] } };
  }> = [
    { credentialId: { in: credentialIds } },
    { sourcePost: { sourceId: { in: sourceIds } } },
  ];
  const comments = {
    organizationId,
    OR: [...fromChannel, { conversation: { is: { OR: fromChannel } } }],
  } satisfies Prisma.SocialMessageWhereInput;
  const threads = {
    organizationId,
    OR: fromChannel,
  } satisfies Prisma.SocialConversationWhereInput;
  // sql-risk-audit: ignore bulk-write-tenant-review -- Erasure bound to the organizationId in the where clause; must include soft-deleted rows.
  // tenant-scope-ignore: organizationId-bound erasure that must include soft-deleted rows
  await tx.socialMessageAnalytics.deleteMany({
    where: {
      organizationId,
      OR: [
        { credentialId: { in: credentialIds } },
        { socialMessage: { is: comments } },
      ],
    },
  });
  // sql-risk-audit: ignore bulk-write-tenant-review -- Erasure bound to the organizationId in the where clause; must include soft-deleted rows.
  // tenant-scope-ignore: organizationId-bound erasure that must include soft-deleted rows
  await tx.socialMessage.updateMany({
    data: {
      actionProvenance: {},
      authorRole: null,
      body: '',
      externalMessageId: null,
      externalParentMessageId: null,
      isDeleted: true,
      metadata: {},
      publishedAt: null,
      senderAvatarUrl: null,
      senderExternalId: null,
      senderHandle: null,
      senderName: null,
      sourceUrl: null,
    },
    where: { ...comments, NOT: SENT_REPLY },
  });
  // sql-risk-audit: ignore bulk-write-tenant-review -- Erasure bound to the organizationId in the where clause; must include soft-deleted rows.
  // tenant-scope-ignore: organizationId-bound erasure that must include soft-deleted rows
  await tx.socialConversation.updateMany({
    data: {
      accountExternalId: null,
      accountHandle: null,
      accountName: null,
      availability: {},
      externalConversationId: null,
      externalParentId: null,
      externalThreadId: null,
      latestMessageText: null,
      metadata: {},
      needsReview: false,
      participantAvatarUrl: null,
      participantExternalId: null,
      participantHandle: null,
      participantName: null,
      sourceContentId: null,
      sourceContentTitle: null,
      sourceContentUrl: null,
      unreadCount: 0,
    },
    where: threads,
  });
  // sql-risk-audit: ignore bulk-write-tenant-review -- Erasure bound to the organizationId in the where clause; must include soft-deleted rows.
  // tenant-scope-ignore: organizationId-bound erasure that must include soft-deleted rows
  await tx.socialConversation.updateMany({
    data: { isDeleted: true },
    where: { ...threads, messages: { none: SENT_REPLY } },
  });
}

async function emptyExposureReadings(
  tx: Prisma.TransactionClient,
  organizationId: string,
  credentialIds: string[],
): Promise<void> {
  let afterId: string | undefined;
  for (;;) {
    // tenant-scope-ignore: organizationId-bound erasure that must include soft-deleted rows
    const readings = await tx.postExposureObservation.findMany({
      orderBy: { id: 'asc' },
      select: { id: true },
      take: BATCH_SIZE,
      where: {
        organizationId,
        credentialId: { in: credentialIds },
        ...(afterId ? { id: { gt: afterId } } : {}),
      },
    });
    for (const { id } of readings) {
      // tenant-scope-ignore: organizationId-bound erasure that must include soft-deleted rows
      await tx.postExposureObservation.update({
        data: { exposures: [], externalId: `deleted:${id}`, isDeleted: true },
        where: { id, organizationId },
      });
    }
    afterId = readings.at(-1)?.id;
    if (readings.length < BATCH_SIZE) return;
  }
}

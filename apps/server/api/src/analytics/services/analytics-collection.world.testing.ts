import type { AnalyticsCollectionAuthorization } from '@api/analytics/analytics-collection-action.types';
import { PostAnalyticsCollectionStateService } from '@api/analytics/services/post-analytics-collection-state.service';
import type { LearningCheckpointService } from '@api/collections/content-learning/services/learning-checkpoint.service';
import { learningHash } from '@api/collections/content-learning/services/learning-operation.service';
import {
  learningPublicationFinalizationVersionV1,
  learningPublicationPostVersionV1,
} from '@api/collections/content-learning/services/learning-publication-source.helper';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import type { OutliersService } from '@api/collections/outliers/services/outliers.service';
import { PostAnalyticsService } from '@api/collections/posts/services/post-analytics.service';
import type { PostsService } from '@api/collections/posts/services/posts.service';
import type { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { AccountAnalyticsSnapshotService } from '@api/endpoints/analytics/account-analytics-snapshot.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import type { Platform } from '@genfeedai/contracts';
import type { LearningPublicationSourceV1 } from '@genfeedai/contracts/interfaces/analytics/outlier-persistence.interface';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

/**
 * The stored side of an analytics collection: posts, connected accounts, daily
 * metrics and account snapshots, written by the real services.
 */
export function createAnalyticsCollectionWorld() {
  const tables = createInMemoryTables({
    // The content-learning and exposure lookups read a post with these.
    relations: {
      post: {
        children: { from: 'id', isMany: true, table: 'post', to: 'parentId' },
        ingredientLinks: {
          from: 'id',
          isMany: true,
          table: 'postIngredientLink',
          to: 'postId',
        },
      },
    },
    unique: {
      accountAnalyticsSnapshot: ['credentialId', 'date'],
      postAnalytics: ['postId', 'platform', 'date'],
    },
  });
  const prisma = asPrismaService(createInMemoryPrisma(tables) as object);
  const logger = createMockLogger();
  /** What was handed to the content learning checkpoints. */
  const observations: Row[] = [];
  // Connecting and removing accounts need these; reading them does not.
  type Collaborators = ConstructorParameters<typeof CredentialsService>;
  const credentials = new CredentialsService(
    prisma,
    logger,
    {} as unknown as Collaborators[2],
    {} as unknown as Collaborators[3],
    {} as unknown as Collaborators[4],
    {} as unknown as Collaborators[5],
    {} as unknown as Collaborators[6],
  );
  const postAnalytics = new PostAnalyticsService(
    prisma,
    logger,
    {
      findOne: async (query: Row) =>
        tables
          .table('post')
          .find((row) =>
            Object.entries(query).every(([key, value]) => row[key] === value),
          ) ?? null,
    } as unknown as PostsService,
    { authorize: async () => undefined } as unknown as OutliersService,
    {
      capture: async (observation: Row) => {
        observations.push(observation);
        return null;
      },
    } as unknown as LearningCheckpointService,
    {} as unknown as WorkflowExecutionQueueService,
  );

  const addPost = (id: string, values: Row = {}) =>
    tables.insert('post', {
      analyticsCollectionAttemptKey: 'attempt-1',
      analyticsCollectionError: null,
      analyticsCollectionState: 'pending',
      analyticsFailureCount: 0,
      analyticsNextCollectAt: null,
      brandId: 'brand-1',
      credentialId: 'cred-1',
      id,
      missingFromPlatformSince: null,
      organizationId: 'org-1',
      publishedAt: new Date('2026-09-28T12:00:00.000Z'),
      removedFromPlatformAt: null,
      userId: 'user-1',
      ...values,
    });
  const addAccount = (id: string, platform: string, values: Row = {}) =>
    tables.insert('credential', {
      brandId: 'brand-1',
      id,
      isConnected: true,
      organizationId: 'org-1',
      platform,
      ...values,
    });

  return {
    addAccount,
    addPost,
    collectionState: new PostAnalyticsCollectionStateService(prisma),
    credentials,
    logger,
    metrics: () => tables.table('postAnalytics'),
    observations,
    post: (id = 'post-1') => tables.table('post').find((row) => row.id === id),
    postAnalytics,
    snapshots: () => tables.table('accountAnalyticsSnapshot'),
    accountSnapshots: new AccountAnalyticsSnapshotService(prisma),
  };
}

/** An actor whose access can be taken away while a collection is running. */
export function createRevocableAuthorization() {
  let revoked: { brandOnly: boolean; error: Error } | null = null;
  const authorization: AnalyticsCollectionAuthorization = {
    initiatingActor: {
      isApiKey: false,
      organizationId: 'org-1',
      scopes: [],
      userId: 'user-1',
    },
    admit: async (brandId) => {
      if (revoked && (!revoked.brandOnly || brandId)) throw revoked.error;
    },
  };
  return {
    authorization,
    revoke: (error: Error, { brandOnly = false } = {}) => {
      revoked = { brandOnly, error };
    },
  };
}

/** A canonical publication record for a post, as content learning expects it. */
export function createPublicationSource(
  platform: Platform,
  externalId: string,
): LearningPublicationSourceV1 {
  const scope = {
    brandId: 'brand-1',
    credentialId: 'cred-1',
    externalId,
    organizationId: 'org-1',
    platform,
    postId: 'post-1',
    publishedAt: '2026-09-28T12:00:00.000Z',
  };
  const association = {
    ...scope,
    approvalId: 'approval',
    approvalOperationId: 'operation',
    contentDigest: `sha256:v1:${'a'.repeat(64)}`,
    postSourceVersion: learningPublicationPostVersionV1({
      ...scope,
      description: 'text',
    }),
    version: 1 as const,
    versionPinId: 'pin',
  };
  return {
    ...association,
    approvalVersion: learningHash(['approval']),
    finalizationId: 'finalization',
    finalizationVersion: learningPublicationFinalizationVersionV1(association),
  };
}

import {
  buildArtifactContentDigest,
  projectPostArtifactMaterial,
  readArtifactRecord,
} from '@api/agent-artifacts/agent-artifact-material.util';
import type { LearningAccountService } from '@api/collections/content-learning/services/learning-account.service';
import { selectLearningBaseline } from '@api/collections/content-learning/services/learning-baseline-selection';
import {
  LearningCheckpointService,
  learningCheckpointCollection,
  learningCheckpointProfiles,
  parseLearningMeasurement,
} from '@api/collections/content-learning/services/learning-checkpoint.service';
import { LearningDependencyService } from '@api/collections/content-learning/services/learning-dependency.service';
import {
  learningHash,
  learningScopeKey,
} from '@api/collections/content-learning/services/learning-operation.service';
import {
  learningPublicationDependencyRefsV1,
  learningPublicationFinalizationVersionV1,
  learningPublicationPostVersionV1,
} from '@api/collections/content-learning/services/learning-publication-source.helper';
import type {
  LearningPublicationApprovalRow,
  LearningPublicationAssociationV1,
  LearningPublicationFinalizationRow,
  LearningPublicationPinRow,
  LearningPublicationPostRow,
  LearningPublicationSourceV1,
} from '@api/collections/content-learning/services/learning-publication-source.types';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  Platform,
  PostCategory,
  PostFormat,
  PostVisibility,
  PublishApprovalStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import {
  captureLearningMetrics,
  type LearningDependencyRefV1,
} from '@genfeedai/contracts/interfaces/analytics/content-learning.interface';
import {
  type LearningMeasurement,
  learningDescriptorTuple,
  learningRegisteredProfiles,
} from '@genfeedai/harness';
import type {
  ContentLearningBaseline,
  ContentLearningCheckpoint,
  ContentLearningDependency,
  Post,
  Prisma,
} from '@genfeedai/prisma';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@api/shared/modules/prisma/prisma.service', () => ({
  PrismaService: class {},
}));
function checkpoint(
  overrides: Partial<ContentLearningCheckpoint> = {},
): ContentLearningCheckpoint {
  return {
    id: 'checkpoint',
    organizationId: 'org',
    brandId: 'brand',
    credentialId: 'credential',
    postId: 'post',
    createdAt: new Date('2026-09-30T12:00:01Z'),
    updatedAt: new Date('2026-09-30T12:00:01Z'),
    isDeleted: false,
    publishedAt: new Date('2026-09-28T12:00:00Z'),
    dueAt: new Date('2026-09-30T12:00:00Z'),
    requestStartedAt: new Date('2026-09-30T12:00:00Z'),
    receivedAt: new Date('2026-09-30T12:00:01Z'),
    sourceAttemptId: 'actual-provider-attempt',
    providerAsOf: null,
    sourceAnalyticsId: null,
    windowId: '48h-v1',
    revision: 0,
    format: 'text',
    organicProvenance: {},
    sourceFingerprint: 'fingerprint',
    supersedesId: null,
    attestation: null,
    validity: 'unknown_organic',
    measurement: {
      collection: { version: 1, outcome: 'observed', reasonCode: null },
      metricAvailability: {},
    },
    ...overrides,
  };
}
function capturePublication() {
  const index = 0,
    postId = 'post';
  const published = checkpoint().publishedAt,
    cutoff = checkpoint().receivedAt;
  const cell = learningRegisteredProfiles('twitter', 'text', 'awareness')[0]
    ?.descriptor;
  if (!cell) throw new Error('Missing capture descriptor');
  const post: LearningPublicationPostRow &
    Pick<Post, 'learningDecisionId' | 'updatedAt'> = {
    id: postId,
    organizationId: 'org',
    brandId: 'brand',
    credentialId: 'credential',
    isDeleted: false,
    category: PostCategory.TEXT,
    description: `content-${index}`,
    entityArticleId: null,
    entityIngredientId: null,
    entityModel: null,
    groupId: null,
    isRepeat: false,
    isShareToFeedSelected: true,
    label: null,
    maxRepeats: null,
    nextScheduledDate: null,
    order: 0,
    originalPostId: null,
    parentId: null,
    platform: Platform.TWITTER,
    publishIntent: null,
    quoteTweetId: null,
    repeatDaysOfWeek: [],
    repeatEndDate: null,
    repeatFrequency: null,
    repeatInterval: null,
    scheduleSlot: null,
    scheduledDate: null,
    targetAttachments: [],
    targetSettings: {},
    timezone: 'UTC',
    variantId: null,
    format: PostFormat.STANDARD,
    visibility: PostVisibility.PUBLIC,
    entityNewsletterId: null,
    threadDelayMinutes: 0,
    targetExecutionState: TargetExecutionState.PUBLISHED,
    externalId: `external-${index}`,
    publishedAt: published,
    publishApprovalId: `approval-${index}`,
    reviewVersionPinId: `pin-${index}`,
    _count: { ingredientLinks: 0, children: 0 },
    learningDecisionId: null,
    updatedAt: cutoff,
  };
  const pin: LearningPublicationPinRow = {
    id: `pin-${index}`,
    organizationId: 'org',
    brandId: 'brand',
    recordKind: 'post',
    recordId: postId,
    contentDigest: buildArtifactContentDigest({
      ...projectPostArtifactMaterial(
        readArtifactRecord({ ...post, ingredients: [] }),
      ),
      children: [],
    }),
  };
  const approval: LearningPublicationApprovalRow = {
    id: `approval-${index}`,
    organizationId: 'org',
    brandId: 'brand',
    postId,
    artifactVersionPinId: pin.id,
    operationId: `operation-${index}`,
    status: PublishApprovalStatus.PUBLISHED,
    invalidatedAt: null,
    scopeDigest: `scope-${index}`,
  };
  const association: LearningPublicationAssociationV1 = {
    version: 1,
    organizationId: 'org',
    brandId: 'brand',
    credentialId: 'credential',
    postId,
    approvalId: approval.id,
    approvalOperationId: approval.operationId,
    versionPinId: pin.id,
    platform: Platform.TWITTER,
    externalId: `external-${index}`,
    publishedAt: published.toISOString(),
    contentDigest: pin.contentDigest,
    postSourceVersion: learningPublicationPostVersionV1({
      organizationId: 'org',
      brandId: 'brand',
      credentialId: 'credential',
      postId,
      platform: Platform.TWITTER,
      externalId: `external-${index}`,
      publishedAt: published.toISOString(),
      description: post.description,
    }),
  };
  const finalization: LearningPublicationFinalizationRow = {
    id: `finalization-${index}`,
    organizationId: 'org',
    postId,
    result: {
      success: true,
      isProviderDraft: false,
      executionState: 'published',
      platform: 'twitter',
      externalId: `external-${index}`,
      learningPublication: { ...association },
    },
  };
  const physical: ContentLearningCheckpoint = {
    id: `checkpoint-${String(index).padStart(3, '0')}`,
    isDeleted: false,
    createdAt: cutoff,
    updatedAt: cutoff,
    organizationId: 'org',
    brandId: 'brand',
    credentialId: 'credential',
    postId,
    windowId: '48h-v1',
    revision: 1,
    sourceAttemptId: `attempt-${index}`,
    dueAt: cutoff,
    requestStartedAt: cutoff,
    receivedAt: cutoff,
    providerAsOf: null,
    sourceAnalyticsId: `analytics-${index}`,
    measurement: {
      collection: { version: 1, outcome: 'observed', reasonCode: null },
      measurement: { exposure: 1000 + index, weightedActions: index },
      profiles: [
        {
          profileId: learningHash(learningDescriptorTuple(cell)),
          descriptor: { ...structuredClone(cell) },
          measurement: { exposure: 1000 + index, weightedActions: index },
        },
      ],
    },
    format: 'text',
    publishedAt: published,
    organicProvenance: { isPaid: false, isPinned: false, source: 'provider' },
    sourceFingerprint: `fingerprint-${index}`,
    supersedesId: null,
    validity: 'valid',
    attestation: null,
  };
  const source: LearningPublicationSourceV1 = {
    ...association,
    finalizationId: finalization.id,
    finalizationVersion: learningPublicationFinalizationVersionV1(association),
    approvalVersion: learningHash([
      'learning-publication-approval-v1',
      'org',
      'brand',
      postId,
      approval.id,
      approval.operationId,
      pin.id,
      pin.contentDigest,
      approval.scopeDigest,
    ]),
  };
  const refs = learningPublicationDependencyRefsV1(source);
  const edges = refs.map(
    (ref, i): ContentLearningDependency => ({
      id: `source-${index}-${i}`,
      isDeleted: false,
      createdAt: cutoff,
      updatedAt: cutoff,
      sourceKind: ref.kind,
      sourceId: ref.id,
      sourceOrganizationId: ref.organizationId,
      sourceVersion: ref.version,
      derivedKind: 'checkpoint',
      derivedId: physical.id,
      derivedOrganizationId: 'org',
      valid: true,
      invalidatedAt: null,
    }),
  );
  return {
    post,
    pin,
    approval,
    finalization,
    checkpoint: physical,
    edges,
    source,
  };
}

function fixture(
  rows: ContentLearningCheckpoint[],
  providedDependencies?: (
    tx: Prisma.TransactionClient,
  ) => LearningDependencyService,
) {
  const row = checkpoint(),
    publication = capturePublication();
  const stored = [...rows];
  const edges: ContentLearningDependency[] = rows.flatMap((row) =>
    learningPublicationDependencyRefsV1(publication.source).map(
      (ref, i): ContentLearningDependency => ({
        id: `receipt-${row.id}-${i}`,
        createdAt: row.receivedAt,
        updatedAt: row.receivedAt,
        isDeleted: false,
        sourceKind: ref.kind,
        sourceId: ref.id,
        sourceOrganizationId: ref.organizationId,
        sourceVersion: ref.version,
        derivedKind: 'checkpoint',
        derivedId: row.id,
        derivedOrganizationId: row.organizationId,
        valid: true,
        invalidatedAt: null,
      }),
    ),
  );
  const prisma = {
    $queryRaw: vi.fn().mockImplementation((parts: TemplateStringsArray) => {
      const sql = parts.join('');
      if (sql.includes('pg_advisory_xact_lock')) return [];
      if (sql.includes('FROM content_learning_accounts'))
        return [{ id: 'account' }];
      if (sql.includes('FROM posts')) return [{ id: 'post' }];
      throw new Error(`Unexpected capture SQL: ${sql}`);
    }),
    $transaction: vi.fn(),
    post: {
      findFirst: vi
        .fn()
        .mockImplementation(async () => structuredClone(publication.post)),
    },
    contentLearningAccount: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'account',
        organizationId: 'org',
        brandId: 'brand',
        credentialId: 'credential',
        mode: 'shadow',
        epoch: 0,
        evidenceRevision: 3,
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    organization: {
      findFirst: vi.fn().mockResolvedValue({ id: 'org', isDeleted: false }),
    },
    brand: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'brand',
        organizationId: 'org',
        isDeleted: false,
        isActive: true,
      }),
    },
    credential: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'credential',
        organizationId: 'org',
        brandId: 'brand',
        platform: 'TWITTER',
        isDeleted: false,
        isConnected: true,
      }),
    },
    publishApproval: {
      findFirst: vi
        .fn()
        .mockImplementation(async () => structuredClone(publication.approval)),
    },
    contentVersionPin: {
      findFirst: vi
        .fn()
        .mockImplementation(async () => structuredClone(publication.pin)),
    },
    postPublishFinalization: {
      findFirst: vi
        .fn()
        .mockImplementation(async () =>
          structuredClone(publication.finalization),
        ),
    },
    contentLearningDependency: {
      findMany: vi
        .fn()
        .mockImplementation(
          async (args: Prisma.ContentLearningDependencyFindManyArgs) =>
            edges.filter(
              (edge) =>
                edge.derivedKind === args.where?.derivedKind &&
                edge.derivedId === args.where?.derivedId,
            ),
        ),
      createMany: vi
        .fn()
        .mockImplementation(
          async ({ data }: Prisma.ContentLearningDependencyCreateManyArgs) => {
            const created = (Array.isArray(data) ? data : [data]).map(
              (edge): ContentLearningDependency => ({
                id: `edge-${edges.length}`,
                createdAt: row.receivedAt,
                updatedAt: row.receivedAt,
                isDeleted: false,
                sourceKind: edge.sourceKind,
                sourceId: edge.sourceId,
                sourceOrganizationId: edge.sourceOrganizationId ?? null,
                sourceVersion: edge.sourceVersion,
                derivedKind: edge.derivedKind,
                derivedId: edge.derivedId,
                derivedOrganizationId: edge.derivedOrganizationId ?? null,
                valid: true,
                invalidatedAt: null,
              }),
            );
            edges.push(...created);
            return { count: created.length };
          },
        ),
    },
    contentLearningCheckpoint: {
      findMany: vi.fn().mockResolvedValue(rows),
      findFirst: vi
        .fn()
        .mockImplementation(
          async (args: Prisma.ContentLearningCheckpointFindFirstArgs) => {
            if (typeof args.where?.id === 'string')
              return stored.find((row) => row.id === args.where?.id) ?? null;
            if (typeof args.where?.sourceFingerprint === 'string')
              return (
                stored.find(
                  (row) =>
                    row.sourceFingerprint === args.where?.sourceFingerprint,
                ) ?? null
              );
            return stored.at(-1) ?? null;
          },
        ),
      create: vi
        .fn()
        .mockImplementation(
          ({ data }: { data: Partial<ContentLearningCheckpoint> }) => {
            const row = checkpoint(data);
            stored.push(row);
            return row;
          },
        ),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const tx = {
    ...prisma,
    $transaction: vi.fn(() => {
      throw new Error('Nested capture transaction');
    }),
  };
  prisma.$transaction.mockImplementation(async (callback) => {
    const before = structuredClone(stored),
      oldEdges = structuredClone(edges);
    try {
      return await callback(tx);
    } catch (error) {
      stored.splice(0, stored.length, ...before);
      edges.splice(0, edges.length, ...oldEdges);
      throw error;
    }
  });
  const accounts = {
    credential: vi
      .fn()
      .mockResolvedValue({ brandId: 'brand', platform: 'TWITTER' }),
    ensure: vi.fn().mockResolvedValue({
      id: 'account',
      mode: 'shadow',
      epoch: 0,
      evidenceRevision: 3,
    }),
  };
  const dependencies = {
    invalidate: vi.fn().mockResolvedValue(1),
    resolve: vi.fn().mockImplementation(
      async (
        kind: LearningDependencyRefV1['kind'],
        id: string,
        organizationId: string | null,
      ): Promise<LearningDependencyRefV1> => ({
        kind,
        id,
        organizationId,
        version: String(stored.find((item) => item.id === id)?.revision),
      }),
    ),
  };
  return {
    prisma,
    tx,
    publication,
    stored,
    edges,
    accounts,
    dependencies,
    service: new LearningCheckpointService(
      prisma as unknown as PrismaService,
      accounts as unknown as LearningAccountService,
      providedDependencies
        ? providedDependencies(tx as unknown as Prisma.TransactionClient)
        : (dependencies as unknown as LearningDependencyService),
    ),
  };
}
describe('fixed physical provider observation fulfillment', () => {
  it('recognizes timely explicit observation despite unknown organic status or unavailable metrics', () => {
    expect(learningCheckpointCollection(checkpoint())).toMatchObject({
      outcome: 'observed',
    });
    expect(
      learningCheckpointCollection(checkpoint({ validity: 'superseded' })),
    ).toMatchObject({ outcome: 'observed' });
  });
  it('keeps failed, delayed and ambiguous legacy rows retryable instead of guessing success', () => {
    expect(
      learningCheckpointCollection(
        checkpoint({ receivedAt: new Date('2026-09-30T12:03:00Z') }),
      ),
    ).toBeNull();
    expect(
      learningCheckpointCollection(
        checkpoint({
          measurement: {
            metricAvailability: {
              views: { value: 0, availability: 'unavailable' },
            },
          },
        }),
      ),
    ).toBeNull();
    expect(
      learningCheckpointCollection(
        checkpoint({
          measurement: {
            metricAvailability: {
              views: { value: 0, availability: 'observed' },
            },
          },
        }),
      ),
    ).toMatchObject({ outcome: 'observed' });
  });
  it('finds original observed receipt before later retry failures in exact publication scope', async () => {
    const first = checkpoint(),
      f = fixture([
        first,
        checkpoint({
          id: 'later',
          revision: 1,
          measurement: {
            collection: {
              version: 1,
              outcome: 'retryable_failure',
              reasonCode: 'provider_fetch_failed',
            },
          },
        }),
      ]);
    expect(
      await f.service.fulfilledWindow(
        'org',
        'post',
        'credential',
        first.publishedAt,
      ),
    ).toBe(first);
    expect(f.prisma.contentLearningCheckpoint.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId: 'org',
          postId: 'post',
          credentialId: 'credential',
          publishedAt: first.publishedAt,
          windowId: '48h-v1',
          isDeleted: false,
        },
      }),
    );
  });
  it('does not fulfill retryable failure but suppresses permanent unavailable receipt', async () => {
    const first = checkpoint({
      measurement: {
        collection: {
          version: 1,
          outcome: 'retryable_failure',
          reasonCode: 'rate_limited',
        },
      },
    });
    const f = fixture([first]);
    expect(
      await f.service.fulfilledWindow(
        'org',
        'post',
        'credential',
        first.publishedAt,
      ),
    ).toBeNull();
    f.prisma.contentLearningCheckpoint.findMany.mockResolvedValue([
      checkpoint({
        measurement: {
          collection: {
            version: 1,
            outcome: 'terminal_unavailable',
            reasonCode: 'unauthorized',
          },
        },
      }),
    ]);
    expect(
      await f.service.fulfilledWindow(
        'org',
        'post',
        'credential',
        first.publishedAt,
      ),
    ).not.toBeNull();
  });
  it('returns the first physical observation under the post lock rather than sampling a fresh score', async () => {
    const original = checkpoint({
        validity: 'valid',
        organicProvenance: {
          isPaid: false,
          isPinned: false,
          source: 'provider',
        },
      }),
      f = fixture([original]);
    const result = await f.service.capture({
      publicationSource: capturePublication().source,
      organizationId: 'org',
      postId: 'post',
      credentialId: 'credential',
      format: 'text',
      objective: 'awareness',
      publishedAt: original.publishedAt,
      requestStartedAt: new Date('2026-09-30T12:15:00Z'),
      receivedAt: new Date('2026-09-30T12:15:01Z'),
      sourceAttemptId: 'racing-provider-attempt',
      learningMetrics: captureLearningMetrics(
        { views: 999 },
        { views: 'views' },
      ),
    });
    expect(result).toBe(original);
    expect(f.prisma.$queryRaw).toHaveBeenCalledTimes(4);
    expect(f.prisma.contentLearningCheckpoint.create).not.toHaveBeenCalled();
  });
  it.each([
    'deleted',
    'retargeted',
    'publication_changed',
    'disabled',
    'credential_deleted',
    'lock_missing',
  ])(
    'rechecks %s under the fence before writing a receipt',
    async (mutation) => {
      const original = checkpoint(),
        f = fixture([]);
      if (['deleted', 'retargeted', 'publication_changed'].includes(mutation))
        f.prisma.post.findFirst
          .mockResolvedValueOnce({
            id: 'post',
            publishedAt: original.publishedAt,
          })
          .mockResolvedValueOnce(null);
      if (mutation === 'disabled')
        f.prisma.contentLearningAccount.findFirst.mockResolvedValue({
          mode: 'disabled',
        });
      if (mutation === 'credential_deleted')
        f.prisma.credential.findFirst.mockResolvedValue(null);
      if (mutation === 'lock_missing')
        f.prisma.$queryRaw
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([]);
      expect(
        await f.service.capture({
          publicationSource: capturePublication().source,
          organizationId: 'org',
          postId: 'post',
          credentialId: 'credential',
          format: 'text',
          objective: 'awareness',
          publishedAt: original.publishedAt,
          requestStartedAt: original.requestStartedAt,
          receivedAt: original.receivedAt,
          sourceAttemptId: 'attempt',
          learningMetrics: captureLearningMetrics(
            { views: 10 },
            { views: 'views' },
          ),
        }),
      ).toBeNull();
      expect(f.prisma.contentLearningCheckpoint.create).not.toHaveBeenCalled();
    },
  );
});

describe('immutable physical observation profile projections', () => {
  it('derives all registered projections once and keeps missing saves distinct from observed zero', () => {
    const metrics = captureLearningMetrics(
      { impressions: 1000, views: 1200, likes: 10, comments: 5, shares: 2 },
      {
        impressions: 'impressions',
        views: 'views',
        likes: 'likes',
        comments: 'comments',
        shares: 'shares',
        saves: 'saves',
      },
    );
    const missing = learningCheckpointProfiles(
      'twitter',
      'text',
      metrics,
    ).filter((profile) => profile.descriptor.objective === 'engagement');
    expect(missing).toHaveLength(2);
    expect(missing[0].measurement).toBeNull();
    expect(missing[1].measurement).toMatchObject({
      exposure: 1000,
      weightedActions: 28,
    });
    const observedZero = learningCheckpointProfiles('twitter', 'text', {
      ...metrics,
      metrics: {
        ...metrics.metrics,
        saves: { availability: 'observed', value: 0, source: 'bookmark_count' },
      },
    }).filter((profile) => profile.descriptor.objective === 'engagement');
    expect(observedZero[0].profileId).toBe(missing[0].profileId);
    expect(observedZero[0].measurement).toMatchObject({
      exposure: 1000,
      weightedActions: 28,
    });
    expect(observedZero[0].profileId).not.toBe(observedZero[1].profileId);
  });
  it('does not invent missing exposure or substitute an unsupported pin-click metric', () => {
    const metrics = captureLearningMetrics(
      { impressions: 1000, pinClicks: 99 },
      { impressions: 'impressions', clicks: 'outbound_clicks' },
    );
    const profiles = learningCheckpointProfiles('pinterest', 'image', metrics);
    expect(
      profiles.find(
        (profile) => profile.descriptor.objective === 'conversion-click',
      )?.measurement,
    ).toBeNull();
    expect(learningCheckpointProfiles('unknown', 'text', metrics)).toEqual([]);
  });
});

describe('exact descriptor frozen baseline', () => {
  const descriptor = learningRegisteredProfiles(
    'twitter',
    'text',
    'engagement',
  )[0].descriptor;
  const profileId = learningHash(learningDescriptorTuple(descriptor));
  const scope = {
    organizationId: 'org',
    brandId: 'brand',
    credentialId: 'credential',
    platform: 'twitter',
    format: 'text' as const,
    objective: 'engagement' as const,
    rewardProfileId: profileId,
  };
  function frozenFixture(rows: ContentLearningCheckpoint[]) {
    const f = fixture(rows);
    const baseline = {
      upsert: vi
        .fn()
        .mockImplementation(({ create }) => ({ id: 'baseline', ...create })),
    };
    const prisma = { ...f.prisma, contentLearningBaseline: baseline };
    prisma.$transaction.mockImplementation((callback) => callback(prisma));
    prisma.contentLearningCheckpoint.findFirst.mockImplementation(
      ({ where }) => rows.find((row) => row.id === where.id) ?? null,
    );
    const dependencies = {
      valid: vi.fn().mockResolvedValue(true),
      resolve: vi.fn().mockImplementation((kind, id) => ({
        kind,
        id,
        version: '0',
        organizationId: 'org',
      })),
      link: vi.fn(),
    };
    const service = new LearningCheckpointService(
      prisma as unknown as PrismaService,
      {} as LearningAccountService,
      dependencies as unknown as LearningDependencyService,
    );
    return { prisma, baseline, dependencies, service };
  }
  function sample(
    index: number,
    measurement: LearningMeasurement = { exposure: 1000, weightedActions: 0 },
  ) {
    return checkpoint({
      id: `checkpoint-${index}`,
      postId: `post-${index}`,
      validity: 'valid',
      measurement: {
        profile: 'engagement',
        measurement: { exposure: 9999, weightedActions: 999 },
        profiles: [
          {
            profileId,
            descriptor: { ...descriptor },
            measurement: { ...measurement },
          },
        ],
      },
    });
  }
  it.each([
    { exposure: -1, weightedActions: 0 },
    { exposure: 100, weightedActions: -1 },
    { exposure: 100, weightedActions: 0, averageWatchTimeSeconds: -1 },
    { exposure: 100, weightedActions: 0, averageWatchTimeSeconds: Infinity },
  ])('rejects invalid measurements %j', (value) => {
    expect(parseLearningMeasurement(value)).toBeNull();
  });
  it('counts exactly twenty matching profiles and preserves known zero, descriptor and same transaction lineage', async () => {
    const rows = Array.from({ length: 20 }, (_, index) => sample(index));
    const f = frozenFixture(rows);
    const result = await f.service.freeze(
      scope,
      new Date('2026-10-01'),
      descriptor,
    );
    expect(result).toMatchObject({
      count: 20,
      validity: 'valid',
      medianExposure: 1000,
      descriptorHash: profileId,
      cellDescriptor: descriptor,
      contributorCheckpointIds: rows.map((row) => row.id),
    });
    expect(result.samples).toHaveLength(20);
    expect(f.dependencies.valid).toHaveBeenCalledWith(
      'checkpoint',
      rows[0].id,
      f.prisma,
      'org',
    );
    expect(f.prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      f.prisma.contentLearningCheckpoint.findMany.mock.invocationCallOrder[0],
    );
  });
  it('excludes mixed masks and malformed newest rows before consuming distinct posts', async () => {
    const bad = sample(0, { exposure: -1, weightedActions: 0 });
    bad.id = 'malformed-newest';
    const other = sample(2);
    other.measurement = {
      profiles: [
        {
          profileId: 'other',
          descriptor: { ...descriptor },
          measurement: { exposure: 1000, weightedActions: 1 },
        },
      ],
    };
    const rows = [bad, sample(0), sample(1), other];
    const f = frozenFixture(rows);
    const result = await f.service.freeze(
      scope,
      new Date('2026-10-01'),
      descriptor,
    );
    expect(result.count).toBe(2);
    expect(result.contributorCheckpointIds).toEqual([
      sample(0).id,
      sample(1).id,
    ]);
    expect(result.validity).toBe('insufficient_baseline');
  });
  it('pages beyond five hundred unmatched candidates and caps fifty matching distinct posts', async () => {
    const rows = Array.from({ length: 550 }, (_, index) =>
      checkpoint({ id: `unmatched-${index}`, postId: `unmatched-${index}` }),
    ).concat(Array.from({ length: 55 }, (_, index) => sample(index)));
    const f = frozenFixture(rows);
    let page = 0;
    f.prisma.contentLearningCheckpoint.findMany.mockImplementation(() =>
      rows.slice(page++ * 100, page * 100),
    );
    const result = await f.service.freeze(
      scope,
      new Date('2026-10-01'),
      descriptor,
    );
    expect(result.count).toBe(50);
    expect(f.prisma.contentLearningCheckpoint.findMany).toHaveBeenCalledTimes(
      6,
    );
    expect(f.prisma.contentLearningCheckpoint.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        take: 100,
        where: expect.objectContaining({
          OR: expect.any(Array),
          receivedAt: {
            lte: new Date('2026-10-01'),
            gte: new Date(new Date('2026-10-01').getTime() - 90 * 86400000),
          },
        }),
      }),
    );
  });
  it('keeps nineteen valid contributors insufficient and reuses a supplied transaction without another fence', async () => {
    const f = frozenFixture(
      Array.from({ length: 19 }, (_, index) => sample(index)),
    );
    const result = await f.service.freeze(
      scope,
      new Date('2026-10-01'),
      descriptor,
      f.prisma as unknown as Prisma.TransactionClient,
    );
    expect(result.count).toBe(19);
    expect(result.validity).toBe('insufficient_baseline');
    expect(f.prisma.$transaction).not.toHaveBeenCalled();
    expect(f.prisma.$queryRaw).not.toHaveBeenCalled();
  });
  it('requires finite watch time for a retention descriptor', async () => {
    const watchDescriptor = learningRegisteredProfiles(
      'tiktok',
      'video',
      'retention-watch',
    )[0].descriptor;
    const watchHash = learningHash(learningDescriptorTuple(watchDescriptor));
    const row = checkpoint({
      validity: 'valid',
      format: 'video',
      measurement: {
        profiles: [
          {
            profileId: watchHash,
            descriptor: { ...watchDescriptor },
            measurement: { exposure: 1000, weightedActions: 0 },
          },
        ],
      },
    });
    const f = frozenFixture([row]);
    const result = await f.service.freeze(
      {
        ...scope,
        platform: 'tiktok',
        format: 'video',
        objective: 'retention-watch',
        rewardProfileId: watchHash,
      },
      new Date('2026-10-01'),
      watchDescriptor,
    );
    expect(result.count).toBe(0);
  });
  it.each([0, 19, 20, 50])(
    'keeps selector/freeze immutable parity at %s samples without selector writes',
    async (count) => {
      const rows = Array.from({ length: count }, (_, index) => sample(index)),
        f = frozenFixture(rows),
        cutoff = new Date('2026-10-01');
      const selected = await selectLearningBaseline(
        f.prisma as unknown as Prisma.TransactionClient,
        scope,
        cutoff,
        descriptor,
        f.dependencies,
      );
      expect(selected.selected.map((row) => row.id)).toEqual(
        rows.map((row) => row.id),
      );
      expect(selected.samples).toHaveLength(count);
      expect(selected.samples.every((row) => row.weightedActions === 0)).toBe(
        true,
      );
      expect(f.baseline.upsert).not.toHaveBeenCalled();
      expect(f.dependencies.resolve).not.toHaveBeenCalled();
      expect(f.dependencies.link).not.toHaveBeenCalled();
      expect(f.prisma.$transaction).not.toHaveBeenCalled();
      expect(f.prisma.$queryRaw).not.toHaveBeenCalled();
      const frozen = await f.service.freeze(
        scope,
        cutoff,
        descriptor,
        f.prisma as unknown as Prisma.TransactionClient,
      );
      expect(frozen).toMatchObject({
        fingerprint: learningHash([
          learningScopeKey(scope),
          profileId,
          cutoff.toISOString(),
          rows.map((row) => [row.id, row.revision]),
        ]),
        count,
        contributorCheckpointIds: rows.map((row) => row.id),
        contributorRevisions: rows.map((row) => row.revision),
        samples: selected.samples,
        validity: count >= 20 ? 'valid' : 'insufficient_baseline',
        medianExposure: count ? 1000 : 0,
      });
    },
  );
  it('retains exact tied keyset page-two ordering and rejects wrong objective/profile evidence', async () => {
    const rows = Array.from({ length: 100 }, (_, index) =>
        checkpoint({ id: `unmatched-${String(index).padStart(3, '0')}` }),
      ),
      matching = Array.from({ length: 20 }, (_, index) => sample(index)),
      f = frozenFixture([...rows, ...matching]);
    f.prisma.contentLearningCheckpoint.findMany
      .mockResolvedValueOnce(rows)
      .mockResolvedValueOnce(matching);
    const result = await selectLearningBaseline(
      f.prisma as unknown as Prisma.TransactionClient,
      scope,
      new Date('2026-10-01'),
      descriptor,
      f.dependencies,
    );
    expect(result.selected).toEqual(matching);
    expect(f.prisma.contentLearningCheckpoint.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            { receivedAt: { lt: rows[99].receivedAt } },
            { receivedAt: rows[99].receivedAt, id: { gt: rows[99].id } },
          ],
        }),
        orderBy: [{ receivedAt: 'desc' }, { id: 'asc' }],
        take: 100,
      }),
    );
    const wrongDescriptor = learningRegisteredProfiles(
      'twitter',
      'text',
      'awareness',
    )[0].descriptor;
    const wrong = sample(0);
    wrong.measurement = {
      profiles: [
        {
          profileId,
          descriptor: { ...wrongDescriptor },
          measurement: { exposure: 1000, weightedActions: 0 },
        },
      ],
    };
    f.prisma.contentLearningCheckpoint.findMany.mockResolvedValue([wrong]);
    expect(
      (
        await selectLearningBaseline(
          f.prisma as unknown as Prisma.TransactionClient,
          scope,
          new Date('2026-10-01'),
          descriptor,
          f.dependencies,
        )
      ).samples,
    ).toEqual([]);
  });
  it('never counts source-invalid rows or hides a deleted/revised contributor at final recheck', async () => {
    const f = frozenFixture([sample(0)]);
    f.dependencies.valid.mockResolvedValue(false);
    expect(
      (
        await selectLearningBaseline(
          f.prisma as unknown as Prisma.TransactionClient,
          scope,
          new Date('2026-10-01'),
          descriptor,
          f.dependencies,
        )
      ).samples,
    ).toEqual([]);
    f.dependencies.valid.mockResolvedValue(true);
    f.prisma.contentLearningCheckpoint.findFirst.mockResolvedValue(null);
    await expect(
      selectLearningBaseline(
        f.prisma as unknown as Prisma.TransactionClient,
        scope,
        new Date('2026-10-01'),
        descriptor,
        f.dependencies,
      ),
    ).rejects.toThrow('Baseline contributor changed');
    expect(f.baseline.upsert).not.toHaveBeenCalled();
  });
  it('rejects a contributor superseded before final lineage validation', async () => {
    const f = frozenFixture([sample(0)]);
    f.dependencies.valid
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    await expect(
      f.service.freeze(scope, new Date('2026-10-01'), descriptor),
    ).rejects.toThrow();
  });
});

function captureInput() {
  const row = checkpoint();
  return {
    publicationSource: capturePublication().source,
    organizationId: 'org',
    postId: 'post',
    credentialId: 'credential',
    format: 'text',
    objective: 'awareness' as const,
    publishedAt: row.publishedAt,
    requestStartedAt: row.requestStartedAt,
    receivedAt: row.receivedAt,
    sourceAttemptId: 'attempt',
    learningMetrics: captureLearningMetrics(
      { views: 1000 },
      { views: 'views' },
    ),
  };
}
describe('capture account-before-publication locking', () => {
  it('takes shared fence, exact account lock/reread, then publication lock/rereads before the first write', async () => {
    const f = fixture([]),
      input = captureInput();
    const result = await f.service.capture(input);
    expect(result).toMatchObject({
      sourceAttemptId: 'attempt',
      revision: 0,
      windowId: '48h-v1',
    });
    const calls = f.prisma.$queryRaw.mock.calls;
    expect(calls).toHaveLength(4);
    expect(calls[0][0].join('')).toContain('pg_advisory_xact_lock_shared');
    expect(calls[1][0].join('?')).toBe(
      'SELECT pg_advisory_xact_lock_shared(?::int, hashtext(?))::text',
    );
    expect(calls[1].slice(1)).toEqual([5729, 'org']);
    expect(calls[2][0].join('')).toContain('FROM content_learning_accounts');
    expect(calls[2][0].join('')).toContain('ORDER BY id FOR UPDATE');
    expect(calls[2].slice(1)).toEqual([
      'account',
      'org',
      'brand',
      'credential',
    ]);
    expect(calls[3][0].join('')).toContain('FROM posts');
    expect(calls[3].slice(1)).toEqual(['post', 'org']);
    const orders = f.prisma.$queryRaw.mock.invocationCallOrder;
    expect(orders[0]).toBeLessThan(orders[1]);
    expect(orders[1]).toBeLessThan(orders[2]);
    expect(orders[2]).toBeLessThan(
      f.prisma.contentLearningAccount.findFirst.mock.invocationCallOrder[0],
    );
    expect(
      f.prisma.contentLearningAccount.findFirst.mock.invocationCallOrder[0],
    ).toBeLessThan(orders[3]);
    expect(orders[3]).toBeLessThan(
      f.prisma.post.findFirst.mock.invocationCallOrder[1],
    );
    expect(f.prisma.post.findFirst.mock.invocationCallOrder[1]).toBeLessThan(
      f.prisma.contentLearningCheckpoint.create.mock.invocationCallOrder[0],
    );
    expect(
      f.prisma.credential.findFirst.mock.invocationCallOrder[0],
    ).toBeLessThan(
      f.prisma.contentLearningCheckpoint.create.mock.invocationCallOrder[0],
    );
    expect(f.prisma.contentLearningAccount.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'account',
        organizationId: 'org',
        brandId: 'brand',
        credentialId: 'credential',
        isDeleted: false,
      },
    });
    expect(f.prisma.post.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'post',
        organizationId: 'org',
        brandId: 'brand',
        credentialId: 'credential',
        publishedAt: input.publishedAt,
        isDeleted: false,
      },
      select: { id: true },
    });
    expect(f.prisma.credential.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'credential',
        organizationId: 'org',
        brandId: 'brand',
        isDeleted: false,
      },
      select: { id: true },
    });
    expect(
      f.prisma.contentLearningAccount.updateMany,
    ).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'account', organizationId: 'org', isDeleted: false },
      data: { evidenceRevision: { increment: 1 } },
    });
    expect(f.prisma.$transaction).toHaveBeenCalledTimes(1);
  });
  it.each(['account-lock', 'current-account', 'disabled', 'post-lock'])(
    'returns null without receipt/counter writes for missing %s',
    async (kind) => {
      const f = fixture([]);
      if (kind === 'account-lock')
        f.prisma.$queryRaw
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([]);
      if (kind === 'current-account')
        f.prisma.contentLearningAccount.findFirst.mockResolvedValue(null);
      if (kind === 'disabled')
        f.prisma.contentLearningAccount.findFirst.mockResolvedValue({
          id: 'account',
          mode: 'disabled',
        });
      if (kind === 'post-lock')
        f.prisma.$queryRaw
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([{ id: 'account' }])
          .mockResolvedValueOnce([]);
      expect(await f.service.capture(captureInput())).toBeNull();
      expect(f.prisma.$queryRaw).toHaveBeenCalledTimes(
        kind === 'post-lock' ? 4 : 3,
      );
      expect(f.prisma.contentLearningCheckpoint.create).not.toHaveBeenCalled();
      expect(f.prisma.contentLearningAccount.updateMany).not.toHaveBeenCalled();
      expect(f.dependencies.invalidate).not.toHaveBeenCalled();
      if (kind !== 'post-lock')
        expect(f.prisma.post.findFirst).toHaveBeenCalledTimes(1);
    },
  );
  it.each(['shadow', 'paused', 'live'])(
    'retains a physical observation after current epoch/evidence drift in %s mode',
    async (mode) => {
      const f = fixture([]);
      const current = {
        id: 'account',
        organizationId: 'org',
        brandId: 'brand',
        credentialId: 'credential',
        mode,
        epoch: 9,
        evidenceRevision: 83,
      };
      f.prisma.contentLearningAccount.findFirst.mockResolvedValue(current);
      expect(await f.service.capture(captureInput())).not.toBeNull();
      expect(
        f.prisma.contentLearningAccount.updateMany,
      ).toHaveBeenCalledExactlyOnceWith({
        where: { id: current.id, organizationId: 'org', isDeleted: false },
        data: { evidenceRevision: { increment: 1 } },
      });
      expect(current.evidenceRevision).toBe(83);
      expect(current.epoch).toBe(9);
    },
  );
  it('returns fingerprint retry without creating or incrementing after account/Post locks', async () => {
    const row = checkpoint({
        validity: 'valid',
        organicProvenance: {
          isPaid: false,
          isPinned: false,
          source: 'provider',
        },
      }),
      f = fixture([]);
    f.stored.push(row);
    f.edges.push(
      ...learningPublicationDependencyRefsV1(f.publication.source).map(
        (ref, i): ContentLearningDependency => ({
          id: `retry-${i}`,
          createdAt: row.receivedAt,
          updatedAt: row.receivedAt,
          isDeleted: false,
          sourceKind: ref.kind,
          sourceId: ref.id,
          sourceOrganizationId: ref.organizationId,
          sourceVersion: ref.version,
          derivedKind: 'checkpoint',
          derivedId: row.id,
          derivedOrganizationId: row.organizationId,
          valid: true,
          invalidatedAt: null,
        }),
      ),
    );
    row.sourceFingerprint = learningHash([
      captureInput().postId,
      captureInput().credentialId,
      '48h-v1',
      captureInput().requestStartedAt.toISOString(),
      captureInput().learningMetrics,
    ]);
    expect(await f.service.capture(captureInput())).toBe(row);
    expect(f.prisma.$queryRaw).toHaveBeenCalledTimes(4);
    expect(f.prisma.contentLearningCheckpoint.create).not.toHaveBeenCalled();
    expect(f.prisma.contentLearningAccount.updateMany).not.toHaveBeenCalled();
    expect(f.dependencies.invalidate).not.toHaveBeenCalled();
  });
  it('preserves the first fulfilled physical observation ahead of fingerprint retry', async () => {
    const row = checkpoint({
        validity: 'valid',
        organicProvenance: {
          isPaid: false,
          isPinned: false,
          source: 'provider',
        },
      }),
      f = fixture([row]);
    expect(await f.service.capture(captureInput())).toBe(row);
    expect(f.prisma.contentLearningCheckpoint.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: row.id,
          organizationId: row.organizationId,
        }),
      }),
    );
    expect(f.prisma.contentLearningCheckpoint.create).not.toHaveBeenCalled();
    expect(f.prisma.contentLearningAccount.updateMany).not.toHaveBeenCalled();
    expect(f.dependencies.invalidate).not.toHaveBeenCalled();
  });
  it('corrects the same immutable window under exclusive fence, supersedes/invalidate then increments exactly once', async () => {
    const original = checkpoint({ revision: 2 }),
      f = fixture([]),
      input = { ...captureInput(), supersedesId: original.id };
    f.prisma.contentLearningCheckpoint.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(original)
      .mockResolvedValueOnce(original);
    const result = await f.service.capture(input);
    expect(f.prisma.$queryRaw.mock.calls[0][0].join('')).toContain(
      'pg_advisory_xact_lock(',
    );
    expect(f.prisma.$queryRaw.mock.calls[0][0].join('')).not.toContain(
      'lock_shared',
    );
    expect(result).toMatchObject({
      revision: 3,
      supersedesId: original.id,
      requestStartedAt: original.requestStartedAt,
      windowId: original.windowId,
    });
    expect(result?.sourceFingerprint).toBe(
      learningHash([
        input.postId,
        input.credentialId,
        '48h-v1',
        input.requestStartedAt.toISOString(),
        input.learningMetrics,
      ]),
    );
    expect(result?.measurement).toMatchObject({
      metricAvailability: input.learningMetrics.metrics,
      profile: input.objective,
      timeBasis: 'collection_time',
    });
    expect(
      f.prisma.contentLearningCheckpoint.updateMany,
    ).toHaveBeenCalledExactlyOnceWith({
      where: { id: original.id, organizationId: 'org', isDeleted: false },
      data: { validity: 'superseded' },
    });
    expect(f.dependencies.invalidate).toHaveBeenCalledExactlyOnceWith(
      'checkpoint',
      original.id,
      f.tx,
      input.organizationId,
    );
    expect(f.tx).not.toBe(f.prisma);
    expect(f.tx.$transaction).not.toHaveBeenCalled();
    expect(
      f.prisma.contentLearningCheckpoint.create.mock.invocationCallOrder[0],
    ).toBeLessThan(
      f.prisma.contentLearningCheckpoint.updateMany.mock.invocationCallOrder[0],
    );
    expect(f.dependencies.invalidate.mock.invocationCallOrder[0]).toBeLessThan(
      f.prisma.contentLearningAccount.updateMany.mock.invocationCallOrder[0],
    );
    expect(f.prisma.contentLearningAccount.updateMany).toHaveBeenCalledTimes(1);
  });
  it.each(['missing', 'window', 'request-time'])(
    'keeps the existing wrong-window correction error for %s without writes',
    async (kind) => {
      const f = fixture([]),
        original = checkpoint();
      if (kind === 'window') original.windowId = 'wrong-window';
      if (kind === 'request-time')
        original.requestStartedAt = new Date('2026-09-30T12:01:00Z');
      f.prisma.contentLearningCheckpoint.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(kind === 'missing' ? null : original);
      await expect(
        f.service.capture({
          ...captureInput(),
          supersedesId: original.id,
        }),
      ).rejects.toThrow('Correction must identify the same observation window');
      expect(f.prisma.contentLearningCheckpoint.create).not.toHaveBeenCalled();
      expect(f.prisma.contentLearningAccount.updateMany).not.toHaveBeenCalled();
      expect(f.dependencies.invalidate).not.toHaveBeenCalled();
    },
  );
  it.each(['write', 'invalidation'])(
    'propagates %s failure without counter increment or nested transaction',
    async (kind) => {
      const f = fixture([]),
        original = checkpoint(),
        failure = new Error('capture failed');
      if (kind === 'write')
        f.prisma.contentLearningCheckpoint.create.mockRejectedValue(failure);
      else {
        f.prisma.contentLearningCheckpoint.findFirst
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(original)
          .mockResolvedValueOnce(original);
        f.dependencies.invalidate.mockRejectedValue(failure);
      }
      await expect(
        f.service.capture({
          ...captureInput(),
          ...(kind === 'invalidation' ? { supersedesId: original.id } : {}),
        }),
      ).rejects.toBe(failure);
      expect(f.prisma.contentLearningAccount.updateMany).not.toHaveBeenCalled();
      if (kind === 'invalidation')
        expect(f.dependencies.invalidate).toHaveBeenCalledTimes(1);
      else expect(f.dependencies.invalidate).not.toHaveBeenCalled();
      expect(f.prisma.$transaction).toHaveBeenCalledTimes(1);
    },
  );
});

describe('correction composes tenant-scoped dependency invalidation', () => {
  it.each(['org', 'foreign', null])(
    'stamps only the authorized initial source tenant %s without changing its immutable baseline',
    async (sourceOrganizationId) => {
      const original = checkpoint({ revision: 2 }),
        descriptor = learningRegisteredProfiles(
          'twitter',
          'text',
          'awareness',
        )[0].descriptor,
        descriptorHash = learningHash(learningDescriptorTuple(descriptor)),
        row: ContentLearningBaseline = {
          id: 'baseline',
          organizationId: 'org',
          brandId: 'brand',
          credentialId: 'credential',
          isDeleted: false,
          createdAt: original.createdAt,
          updatedAt: original.updatedAt,
          fingerprint: 'immutable-fingerprint',
          scopeKey: 'immutable-scope',
          cellDescriptor: { ...descriptor },
          descriptorHash,
          cutoff: original.receivedAt,
          snapshotEvidenceRevision: null,
          snapshotEpoch: null,
          expiresAt: null,
          configVersion: descriptor.configVersion,
          contributorCheckpointIds: [original.id],
          contributorRevisions: [original.revision],
          count: 1,
          medianExposure: 1000,
          samples: [{ exposure: 1000, weightedActions: 0 }],
          validity: 'insufficient_baseline',
        },
        before = structuredClone(row),
        edge: ContentLearningDependency = {
          id: 'checkpoint-baseline-edge',
          isDeleted: false,
          createdAt: original.createdAt,
          updatedAt: original.updatedAt,
          sourceKind: 'checkpoint',
          sourceId: original.id,
          sourceVersion: String(original.revision),
          sourceOrganizationId,
          derivedKind: 'baseline',
          derivedId: row.id,
          derivedOrganizationId: row.organizationId,
          valid: true,
          invalidatedAt: null,
        },
        linked: ContentLearningDependency[] = [],
        findMany = vi
          .fn()
          .mockImplementation(
            ({
              where,
            }: {
              where: Prisma.ContentLearningDependencyWhereInput;
            }) =>
              where.OR
                ? linked
                : where.sourceKind === edge.sourceKind &&
                    where.sourceId === edge.sourceId &&
                    where.sourceOrganizationId === edge.sourceOrganizationId
                  ? [edge]
                  : [],
          ),
        updateEdge = vi.fn().mockResolvedValue({ count: 1 }),
        updateBaseline = vi
          .fn()
          .mockImplementation(
            ({ where, data }: Prisma.ContentLearningBaselineUpdateManyArgs) => {
              if (
                where?.id === row.id &&
                where.organizationId === row.organizationId &&
                where.isDeleted === false
              ) {
                Object.assign(row, data);
                return { count: 1 };
              }
              return { count: 0 };
            },
          );
      const f = fixture([], (tx) => {
        Object.assign(tx, {
          contentLearningDependency: {
            findMany,
            updateMany: updateEdge,
            createMany: vi
              .fn()
              .mockImplementation(
                async ({
                  data,
                }: Prisma.ContentLearningDependencyCreateManyArgs) => {
                  const rows = Array.isArray(data) ? data : [data];
                  linked.push(
                    ...rows.map((created, index) => ({
                      id: `created-edge-${index}`,
                      createdAt: original.receivedAt,
                      updatedAt: original.receivedAt,
                      isDeleted: false,
                      sourceKind: created.sourceKind,
                      sourceId: created.sourceId,
                      sourceVersion: created.sourceVersion,
                      sourceOrganizationId:
                        created.sourceOrganizationId ?? null,
                      derivedKind: created.derivedKind,
                      derivedId: created.derivedId,
                      derivedOrganizationId:
                        created.derivedOrganizationId ?? null,
                      valid: true,
                      invalidatedAt: null,
                    })),
                  );
                  return { count: rows.length };
                },
              ),
          },
          contentLearningBaseline: { updateMany: updateBaseline },
        });
        return new LearningDependencyService(tx as unknown as PrismaService);
      });
      f.prisma.contentLearningCheckpoint.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(original)
        .mockResolvedValueOnce(original);
      const input = { ...captureInput(), supersedesId: original.id };
      expect(await f.service.capture(input)).toMatchObject({
        supersedesId: original.id,
        revision: 3,
      });
      expect(findMany).toHaveBeenCalledWith({
        where: {
          sourceKind: 'checkpoint',
          sourceId: original.id,
          sourceOrganizationId: input.organizationId,
          isDeleted: false,
        },
        orderBy: { id: 'asc' },
      });
      if (sourceOrganizationId === 'org') {
        expect(updateBaseline).toHaveBeenCalledTimes(1);
        expect(updateBaseline).toHaveBeenCalledWith({
          where: { id: row.id, organizationId: 'org', isDeleted: false },
          data: { validity: 'invalid_source' },
        });
        expect(row).toEqual({ ...before, validity: 'invalid_source' });
        expect(findMany).toHaveBeenLastCalledWith({
          where: {
            sourceKind: 'baseline',
            sourceId: row.id,
            sourceOrganizationId: 'org',
            isDeleted: false,
          },
          orderBy: { id: 'asc' },
        });
        expect(updateBaseline.mock.invocationCallOrder[0]).toBeLessThan(
          f.prisma.contentLearningAccount.updateMany.mock
            .invocationCallOrder[0],
        );
      } else {
        expect(updateBaseline).not.toHaveBeenCalled();
        expect(updateEdge).not.toHaveBeenCalled();
        expect(row).toEqual(before);
      }
      expect(f.prisma.contentLearningAccount.updateMany).toHaveBeenCalledTimes(
        1,
      );
      expect(f.prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(f.dependencies.invalidate).not.toHaveBeenCalled();
    },
  );
});

describe('C2 canonical capture source and atomic ancestry', () => {
  it.each([undefined, null, {}, { version: 1 }])(
    'rejects malformed pre-provider proof without account or DB access',
    async (publicationSource) => {
      const f = fixture([]);
      expect(
        await Reflect.apply(f.service.capture, f.service, [
          { ...captureInput(), publicationSource },
        ]),
      ).toBeNull();
      expect(f.accounts.ensure).not.toHaveBeenCalled();
      expect(f.accounts.credential).not.toHaveBeenCalled();
      expect(f.prisma.$transaction).not.toHaveBeenCalled();
      expect(f.prisma.post.findFirst).not.toHaveBeenCalled();
    },
  );
  it('suppresses a source changed during provider collection before checkpoint or edge writes', async () => {
    const f = fixture([]),
      input = captureInput();
    f.publication.post.description += ' edited during provider request';
    expect(await f.service.capture(input)).toBeNull();
    expect(f.stored).toEqual([]);
    expect(f.edges).toEqual([]);
    expect(f.prisma.contentLearningAccount.updateMany).not.toHaveBeenCalled();
  });
  it('persists exactly eight canonical source edges before one evidence increment', async () => {
    const f = fixture([]),
      input = captureInput();
    const row = await f.service.capture(input);
    expect(row).not.toBeNull();
    expect(
      f.prisma.contentLearningDependency.createMany,
    ).toHaveBeenCalledOnce();
    expect(f.edges.map((edge) => [edge.sourceKind, edge.sourceId])).toEqual(
      learningPublicationDependencyRefsV1(input.publicationSource).map(
        (source) => [source.kind, source.id],
      ),
    );
    expect(f.tx).not.toBe(f.prisma);
    expect(f.edges).toHaveLength(8);
    expect(
      f.edges.every(
        (edge) =>
          edge.derivedId === row?.id &&
          edge.derivedOrganizationId === 'org' &&
          edge.valid,
      ),
    ).toBe(true);
    expect(f.prisma.contentLearningAccount.updateMany).toHaveBeenCalledOnce();
    expect(
      f.prisma.contentLearningDependency.createMany.mock.invocationCallOrder[0],
    ).toBeLessThan(
      f.prisma.contentLearningAccount.updateMany.mock.invocationCallOrder[0],
    );
  });
  it('rolls back the checkpoint and every edge when the edge write fails', async () => {
    const f = fixture([]),
      failure = new Error('link failure');
    f.prisma.contentLearningDependency.createMany.mockRejectedValue(failure);
    await expect(f.service.capture(captureInput())).rejects.toBe(failure);
    expect(f.stored).toEqual([]);
    expect(f.edges).toEqual([]);
    expect(f.prisma.contentLearningAccount.updateMany).not.toHaveBeenCalled();
  });
  it.each(['missing', 'raw-id', 'invalid', 'ninth'])(
    'refuses %s observed replay without repairing ancestry',
    async (mutation) => {
      const row = checkpoint({
          validity: 'valid',
          organicProvenance: {
            isPaid: false,
            isPinned: false,
            source: 'provider',
          },
        }),
        f = fixture([row]);
      if (mutation === 'missing') f.edges.pop();
      if (mutation === 'raw-id') {
        const edge = f.edges.find((item) => item.sourceKind === 'post');
        if (!edge) throw new Error('Missing edge');
        edge.sourceVersion = 'post';
      }
      if (mutation === 'invalid') f.edges[0].valid = false;
      if (mutation === 'ninth') f.edges.push({ ...f.edges[0], id: 'extra' });
      const before = structuredClone(f.edges);
      expect(await f.service.capture(captureInput())).toBeNull();
      expect(f.edges).toEqual(before);
      expect(
        f.prisma.contentLearningDependency.createMany,
      ).not.toHaveBeenCalled();
      expect(f.prisma.contentLearningCheckpoint.create).not.toHaveBeenCalled();
      expect(f.prisma.contentLearningAccount.updateMany).not.toHaveBeenCalled();
    },
  );
});

describe('C2 diagnostic and replaced-publication capture semantics', () => {
  it('keeps terminal diagnostic retry immutable without positive ancestry repair', async () => {
    const row = checkpoint({
        measurement: {
          collection: {
            version: 1,
            outcome: 'terminal_unavailable',
            reasonCode: 'unauthorized',
          },
        },
        validity: 'unauthorized',
      }),
      f = fixture([row]);
    expect(await f.service.capture(captureInput())).toBe(row);
    expect(
      f.prisma.contentLearningDependency.createMany,
    ).not.toHaveBeenCalled();
    expect(f.prisma.contentLearningAccount.updateMany).not.toHaveBeenCalled();
  });
  it('rejects correction across a replaced physical publication with the existing same-window error', async () => {
    const f = fixture([]),
      original = checkpoint({ publishedAt: new Date('2026-09-27T12:00:00Z') });
    f.prisma.contentLearningCheckpoint.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(original);
    await expect(
      f.service.capture({ ...captureInput(), supersedesId: original.id }),
    ).rejects.toThrow('Correction must identify the same observation window');
    expect(f.prisma.contentLearningCheckpoint.create).not.toHaveBeenCalled();
    expect(
      f.prisma.contentLearningDependency.createMany,
    ).not.toHaveBeenCalled();
    expect(f.prisma.contentLearningAccount.updateMany).not.toHaveBeenCalled();
  });
});

describe('C2 exact edge receipt validation', () => {
  it('rolls back a returned edge with incorrect tenant proof', async () => {
    const f = fixture([]),
      original =
        f.prisma.contentLearningDependency.createMany.getMockImplementation();
    if (!original) throw new Error('Missing createMany implementation');
    f.prisma.contentLearningDependency.createMany.mockImplementation(
      async (args) => {
        const result = await original(args);
        for (const edge of f.edges) edge.derivedOrganizationId = 'foreign';
        return result;
      },
    );
    await expect(f.service.capture(captureInput())).rejects.toThrow(
      'Dependency scope conflict',
    );
    expect(f.stored).toEqual([]);
    expect(f.edges).toEqual([]);
    expect(f.prisma.contentLearningAccount.updateMany).not.toHaveBeenCalled();
  });
});

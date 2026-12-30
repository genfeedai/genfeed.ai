import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  isVersionRelation,
  orderVersionHistory,
  resolveActiveVersionId,
  type VersionHistoryRow,
} from '@api/collections/ingredients/utils/ingredient-version-history.util';
import type { MetadataService } from '@api/collections/metadata/services/metadata.service';
import type { AvatarVideoBillingService } from '@api/collections/videos/services/avatar-video-billing.service';
import { VideoTranslationService } from '@api/collections/videos/services/video-translation.service';
import type { VideosService } from '@api/collections/videos/services/videos.service';
import type { VideoGenerationPollSchedulerService } from '@api/queues/video-provider-poll/video-generation-poll-scheduler.service';
import type { CacheService } from '@api/services/cache/cache.service';
import { HeyGenSubmissionRejectedError } from '@api/services/integrations/heygen/errors/heygen-submission-rejected.error';
import type { HeyGenService } from '@api/services/integrations/heygen/services/heygen.service';
import type { HeyGenVideoToolsService } from '@api/services/integrations/heygen/services/heygen-video-tools.service';
import type { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { findMediaWithoutKey } from '@api/services/media-urls/stored-media.testing';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import type { FailedGenerationService } from '@api/shared/services/failed-generation/failed-generation.service';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import type { SharedService } from '@api/shared/services/shared/shared.service';
import { IngredientStatus } from '@genfeedai/contracts';
import type { ContentLanguage } from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { BadRequestException, HttpStatus } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const user = {
  brandId: 'brand-1',
  id: 'auth-1',
  organizationId: 'org-1',
  userId: 'user-1',
} as User;

/** Tracks what each output and each hold ends as, across the mocked services. */
function setup(
  options: {
    bindingKind?: 'byok' | 'platform';
    generationKinds?: ReturnType<typeof generationKindsWithOff>;
  } = {},
) {
  const holds = new Map<string, 'bound' | 'refunded'>();
  const failed: string[] = [];
  const cached = new Map<string, unknown>();
  const locks = new Set<string>();
  const releasedPools: string[] = [];
  const scheduled: Array<{ externalId: string; isByok: boolean }> = [];
  let fundedCount = 0;
  let createdCount = 0;

  const submit = vi.fn(
    async ({ language }: { language: ContentLanguage; videoUrl: string }) =>
      `heygen-translation:${language}`,
  );
  const fund = vi.fn(async (_input: { useCustomerKey: boolean }) => {
    fundedCount += 1;
    return {
      funding: { billingMode: 'platform', credits: 10, modelKey: 'm' },
      request: { creditsConfig: { reservationId: `pool-${fundedCount}` } },
    };
  });
  const savedIds: string[] = [];
  const patch = vi.fn(
    async (_id: string, { externalId }: { externalId: string }) => {
      savedIds.push(externalId);
    },
  );
  const findOne = vi.fn(
    async (
      _where: object,
    ): Promise<{
      brandId: string;
      category?: string;
      id: string;
      status: string;
    } | null> => ({
      brandId: 'brand-2',
      id: 'video-1',
      status: IngredientStatus.GENERATED,
    }),
  );
  const createMediaDocuments = vi.fn(async (_user: User, input: object) => {
    createdCount += 1;
    return {
      ingredientData: { ...input, id: `output-${createdCount}` },
      metadataData: { id: `metadata-${createdCount}` },
    };
  });

  const service = new VideoTranslationService(
    options.generationKinds ?? generationKindsWithOff(),
    {
      findStoredMedia: findMediaWithoutKey,
    } as unknown as AuthorizedMediaUrlService,
    {
      bindRender: async (_request: object, _funding: object, id: string) => {
        holds.set(id, 'bound');
      },
      fundVideoTranslation: fund,
      recordSubmissionRejection: async () => undefined,
      releaseGenerationHold: async (id: string) => {
        holds.set(id, 'refunded');
      },
      releasePool: async (request: {
        creditsConfig: { reservationId: string };
      }) => {
        releasedPools.push(request.creditsConfig.reservationId);
      },
    } as unknown as AvatarVideoBillingService,
    {
      acquireLock: async (key: string) =>
        locks.has(key) ? false : Boolean(locks.add(key)),
      get: async (key: string) => cached.get(key) ?? null,
      releaseLock: async (key: string) => locks.delete(key),
      set: async (key: string, value: unknown) => {
        cached.set(key, value);
        return true;
      },
    } as unknown as CacheService,
    asConfigService({ ingredientsEndpoint: 'https://media.test' }),
    {
      handleFailedVideoGeneration: async (_service: object, id: string) => {
        failed.push(id);
      },
    } as unknown as FailedGenerationService,
    {
      resolveOrganizationConnection: async () => ({
        apiKey: 'key',
        binding: { kind: options.bindingKind ?? 'platform' },
      }),
    } as unknown as HeyGenService,
    { submitVideoTranslation: submit } as unknown as HeyGenVideoToolsService,
    createMockLogger(),
    { patch } as unknown as MetadataService,
    {
      schedule: async (
        { externalId }: { externalId: string },
        { isByok }: { isByok: boolean },
      ) => {
        scheduled.push({ externalId, isByok });
      },
    } as unknown as VideoGenerationPollSchedulerService,
    { createMediaDocuments } as unknown as SharedService,
    { findOne } as unknown as VideosService,
    {
      publishVideoProgress: async () => undefined,
    } as unknown as NotificationsPublisherService,
  );
  return {
    createMediaDocuments,
    failed,
    findOne,
    fund,
    holds,
    patch,
    releasedPools,
    savedIds,
    scheduled,
    service,
    submit,
  };
}

describe('VideoTranslationService', () => {
  let context: ReturnType<typeof setup>;
  beforeEach(() => {
    context = setup();
  });

  it('starts one linked child video per language and follows each job', async () => {
    const started = await context.service.translateVideo(user, 'video-1', {
      languages: ['es', 'fr'],
    });

    expect(started.unconfirmedIds).toEqual([]);
    expect(started.videos).toMatchObject([
      { brandId: 'brand-2', language: 'es', parentId: 'video-1' },
      { brandId: 'brand-2', language: 'fr', parentId: 'video-1' },
    ]);
    expect(context.scheduled).toEqual([
      { externalId: 'heygen-translation:es', isByok: false },
      { externalId: 'heygen-translation:fr', isByok: false },
    ]);
    expect(context.failed).toEqual([]);
  });

  it('leaves the original as the active version of its history', async () => {
    const { videos } = await context.service.translateVideo(user, 'video-1', {
      languages: ['es'],
    });

    const original: VersionHistoryRow = {
      activeVersionId: null,
      createdAt: new Date('2026-12-28T10:00:00Z'),
      id: 'video-1',
      parentId: null,
      relationKind: null,
      version: 1,
    };
    const history = [
      original,
      ...videos
        .filter(({ relationKind }) => isVersionRelation(relationKind))
        .map(({ id, parentId, relationKind }) => ({
          ...original,
          createdAt: new Date('2026-12-29T10:00:00Z'),
          id,
          parentId,
          relationKind,
        })),
    ];
    expect(videos).toHaveLength(1);
    expect(
      resolveActiveVersionId(
        orderVersionHistory(history),
        original.activeVersionId,
      ),
    ).toBe('video-1');
  });

  it('refuses before funding any language when video generation is off', async () => {
    context = setup({ generationKinds: generationKindsWithOff('video') });

    await expect(
      context.service.translateVideo(user, 'video-1', {
        languages: ['es', 'fr'],
      }),
    ).rejects.toMatchObject({ kind: 'video', status: 403 });

    expect(context.holds.size).toBe(0);
    expect(context.releasedPools).toEqual([]);
    expect(context.scheduled).toEqual([]);
  });

  it('refunds and fails only the language HeyGen refused', async () => {
    context.submit.mockRejectedValueOnce(new HeyGenSubmissionRejectedError());

    const started = await context.service.translateVideo(user, 'video-1', {
      languages: ['es', 'fr'],
    });

    expect(started.videos.map(({ id }) => id)).toEqual(['output-2']);
    expect(context.failed).toEqual(['output-1']);
    expect(Object.fromEntries(context.holds)).toEqual({
      'output-1': 'refunded',
      'output-2': 'bound',
    });
  });

  it('reports the refusal when no language started', async () => {
    const refusal = new BadRequestException('HeyGen refused the request');
    context.submit.mockRejectedValue(refusal);

    await expect(
      context.service.translateVideo(user, 'video-1', { languages: ['es'] }),
    ).rejects.toBe(refusal);
    expect(context.holds.get('output-1')).toBe('refunded');
  });

  it('keeps the hold and the processing output when a submission times out', async () => {
    context.submit.mockRejectedValue(new Error('timeout of 30000ms exceeded'));

    const started = await context.service.translateVideo(user, 'video-1', {
      languages: ['es'],
    });

    expect(started.videos.map(({ id }) => id)).toEqual(['output-1']);
    expect(started.unconfirmedIds).toEqual(['output-1']);
    expect(context.failed).toEqual([]);
    expect(context.holds.get('output-1')).toBe('bound');
    expect(context.scheduled).toEqual([
      { externalId: 'heygen-translation-request:output-1', isByok: false },
    ]);
  });

  it('creates nothing and returns the first hold when the second cannot be funded', async () => {
    const refusal = new BadRequestException('Not enough credits');
    const first = await context.fund({ useCustomerKey: false });
    context.fund.mockResolvedValueOnce(first).mockRejectedValueOnce(refusal);

    await expect(
      context.service.translateVideo(user, 'video-1', {
        languages: ['es', 'fr'],
      }),
    ).rejects.toBe(refusal);
    expect(context.createMediaDocuments).not.toHaveBeenCalled();
    expect(context.releasedPools).toEqual(['pool-1']);
  });

  it('still follows an accepted job whose id could not be saved', async () => {
    context.patch
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('database unavailable'));

    await context.service.translateVideo(user, 'video-1', {
      languages: ['es'],
    });

    // The poll must ask for the id that is stored.
    expect(context.scheduled).toEqual([
      { externalId: 'heygen-translation-request:output-1', isByok: false },
    ]);
    expect(context.holds.get('output-1')).toBe('bound');
  });

  it('marks the job as own-key when the organization connected HeyGen', async () => {
    context = setup({ bindingKind: 'byok' });

    await context.service.translateVideo(user, 'video-1', {
      languages: ['es'],
    });

    expect(context.fund.mock.calls[0]?.[0].useCustomerKey).toBe(true);
    expect(context.scheduled[0]?.isByok).toBe(true);
  });

  it('refuses a missing or unfinished source before funding', async () => {
    context.findOne.mockResolvedValueOnce(null);
    await expect(
      context.service.translateVideo(user, 'video-1', { languages: ['es'] }),
    ).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });

    context.findOne.mockResolvedValueOnce({
      brandId: 'brand-2',
      id: 'video-1',
      status: IngredientStatus.PROCESSING,
    });
    await expect(
      context.service.translateVideo(user, 'video-1', { languages: ['es'] }),
    ).rejects.toThrow('Only completed videos can be translated');
    expect(context.fund).not.toHaveBeenCalled();
  });

  it('stores how to find the job before asking HeyGen for it', async () => {
    let savedBeforeSubmission: string[] = [];
    context.submit.mockImplementationOnce(async () => {
      savedBeforeSubmission = [...context.savedIds];
      return 'heygen-translation:es';
    });

    await context.service.translateVideo(user, 'video-1', {
      languages: ['es'],
    });

    expect(savedBeforeSubmission).toEqual([
      'heygen-translation-request:output-1',
    ]);
    expect(context.savedIds.at(-1)).toBe('heygen-translation:es');
  });

  it('submits nothing and refunds when the request reference cannot be saved', async () => {
    const failure = new Error('database unavailable');
    context.patch.mockRejectedValueOnce(failure);

    await expect(
      context.service.translateVideo(user, 'video-1', { languages: ['es'] }),
    ).rejects.toBe(failure);
    expect(context.submit).not.toHaveBeenCalled();
    expect(context.failed).toEqual(['output-1']);
    expect(context.holds.get('output-1')).toBe('refunded');
  });

  it.each([
    IngredientStatus.GENERATED,
    IngredientStatus.UPLOADED,
    IngredientStatus.VALIDATED,
  ])('translates a %s video', async (status) => {
    context.findOne.mockResolvedValueOnce({
      brandId: 'brand-2',
      id: 'video-1',
      status,
    });

    const { videos } = await context.service.translateVideo(user, 'video-1', {
      languages: ['es'],
    });

    expect(videos).toHaveLength(1);
  });

  it('translates an avatar video from the avatars folder', async () => {
    context.findOne.mockResolvedValueOnce({
      brandId: 'brand-2',
      category: 'AVATAR',
      id: 'video-1',
      status: IngredientStatus.GENERATED,
    });

    await context.service.translateVideo(user, 'video-1', {
      languages: ['es'],
    });

    expect(context.findOne.mock.calls[0]?.[0]).toMatchObject({
      category: { in: ['VIDEO', 'AVATAR'] },
    });
    expect(context.submit.mock.calls[0]?.[0].videoUrl).toBe(
      'https://media.test/avatars/video-1',
    );
  });

  it('looks only in the brands a restricted key may use', async () => {
    await context.service.translateVideo(
      { ...user, allowedBrandIds: ['brand-2'] } as User,
      'video-1',
      { languages: ['es'] },
    );

    expect(context.findOne.mock.calls[0]?.[0]).toMatchObject({
      brandId: { in: ['brand-2'] },
      organizationId: 'org-1',
    });
  });

  it('answers a repeated request with the first result instead of paying twice', async () => {
    const first = await context.service.translateVideo(user, 'video-1', {
      idempotencyKey: 'attempt-1',
      languages: ['es', 'fr'],
    });
    const repeated = await context.service.translateVideo(user, 'video-1', {
      idempotencyKey: 'attempt-1',
      languages: ['fr', 'es'],
    });

    expect(repeated).toEqual(first);
    expect(context.holds.size).toBe(2);
    expect(context.scheduled).toHaveLength(2);
  });

  it('lets a refused request run again with the same key', async () => {
    const request = {
      idempotencyKey: 'attempt-1',
      languages: ['es'] as ContentLanguage[],
    };
    context.submit.mockRejectedValueOnce(new HeyGenSubmissionRejectedError());
    await expect(
      context.service.translateVideo(user, 'video-1', request),
    ).rejects.toThrow();

    const { videos } = await context.service.translateVideo(
      user,
      'video-1',
      request,
    );

    expect(videos.map(({ id }) => id)).toEqual(['output-2']);
  });
});

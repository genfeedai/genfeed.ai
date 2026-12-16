import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { MetadataService } from '@api/collections/metadata/services/metadata.service';
import type { AvatarVideoBillingService } from '@api/collections/videos/services/avatar-video-billing.service';
import { VideoTranslationService } from '@api/collections/videos/services/video-translation.service';
import type { VideosService } from '@api/collections/videos/services/videos.service';
import type { VideoGenerationPollSchedulerService } from '@api/queues/video-provider-poll/video-generation-poll-scheduler.service';
import { HeyGenSubmissionRejectedError } from '@api/services/integrations/heygen/errors/heygen-submission-rejected.error';
import type { HeyGenService } from '@api/services/integrations/heygen/services/heygen.service';
import type { HeyGenVideoToolsService } from '@api/services/integrations/heygen/services/heygen-video-tools.service';
import type { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import type { FailedGenerationService } from '@api/shared/services/failed-generation/failed-generation.service';
import type { SharedService } from '@api/shared/services/shared/shared.service';
import { IngredientStatus } from '@genfeedai/contracts';
import type { ContentLanguage } from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import type { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { BadRequestException, HttpStatus } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@api/services/media-urls/processing-media-url.util', () => ({
  resolveIngredientProcessingUrl: async () => 'https://cdn.test/source.mp4',
}));

const user = {
  brandId: 'brand-1',
  id: 'auth-1',
  organizationId: 'org-1',
  userId: 'user-1',
} as User;

/** Tracks what each output and each hold ends as, across the mocked services. */
function setup(options: { bindingKind?: 'byok' | 'platform' } = {}) {
  const holds = new Map<string, 'bound' | 'refunded'>();
  const failed: string[] = [];
  const remembered: string[] = [];
  const releasedPools: string[] = [];
  const scheduled: Array<{ externalId: string; isByok: boolean }> = [];
  let fundedCount = 0;
  let createdCount = 0;

  const submit = vi.fn(
    async ({ language }: { language: ContentLanguage }) =>
      `heygen-translation:${language}`,
  );
  const fund = vi.fn(async (_input: { useCustomerKey: boolean }) => {
    fundedCount += 1;
    return {
      funding: { billingMode: 'platform', credits: 10, modelKey: 'm' },
      request: { creditsConfig: { reservationId: `pool-${fundedCount}` } },
    };
  });
  const patch = vi.fn(async () => undefined);
  const findOne = vi.fn(
    async (): Promise<{
      brandId: string;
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
    {} as AuthorizedMediaUrlService,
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
      rememberAcceptedOutput: async (input: { externalId: string }) => {
        remembered.push(input.externalId);
      },
    } as unknown as AvatarVideoBillingService,
    {} as ConfigService,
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
    remembered,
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
    const started = await context.service.translateVideo(user, 'video-1', [
      'es',
      'fr',
    ]);

    expect(started).toMatchObject([
      { brandId: 'brand-2', language: 'es', parentId: 'video-1' },
      { brandId: 'brand-2', language: 'fr', parentId: 'video-1' },
    ]);
    expect(context.scheduled).toEqual([
      { externalId: 'heygen-translation:es', isByok: false },
      { externalId: 'heygen-translation:fr', isByok: false },
    ]);
    expect(context.failed).toEqual([]);
  });

  it('refunds and fails only the language HeyGen refused', async () => {
    context.submit.mockRejectedValueOnce(new HeyGenSubmissionRejectedError());

    const started = await context.service.translateVideo(user, 'video-1', [
      'es',
      'fr',
    ]);

    expect(started.map(({ id }) => id)).toEqual(['output-2']);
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
      context.service.translateVideo(user, 'video-1', ['es']),
    ).rejects.toBe(refusal);
    expect(context.holds.get('output-1')).toBe('refunded');
  });

  it('keeps the hold and the processing output when a submission times out', async () => {
    context.submit.mockRejectedValue(new Error('timeout of 30000ms exceeded'));

    const started = await context.service.translateVideo(user, 'video-1', [
      'es',
    ]);

    expect(started.map(({ id }) => id)).toEqual(['output-1']);
    expect(context.failed).toEqual([]);
    expect(context.holds.get('output-1')).toBe('bound');
  });

  it('creates nothing and returns the first hold when the second cannot be funded', async () => {
    const refusal = new BadRequestException('Not enough credits');
    const first = await context.fund({ useCustomerKey: false });
    context.fund.mockResolvedValueOnce(first).mockRejectedValueOnce(refusal);

    await expect(
      context.service.translateVideo(user, 'video-1', ['es', 'fr']),
    ).rejects.toBe(refusal);
    expect(context.createMediaDocuments).not.toHaveBeenCalled();
    expect(context.releasedPools).toEqual(['pool-1']);
  });

  it('still follows an accepted job whose id could not be saved', async () => {
    context.patch.mockRejectedValue(new Error('database unavailable'));

    await context.service.translateVideo(user, 'video-1', ['es']);

    expect(context.remembered).toEqual(['heygen-translation:es']);
    expect(context.scheduled).toHaveLength(1);
    expect(context.holds.get('output-1')).toBe('bound');
  });

  it('marks the job as own-key when the organization connected HeyGen', async () => {
    context = setup({ bindingKind: 'byok' });

    await context.service.translateVideo(user, 'video-1', ['es']);

    expect(context.fund.mock.calls[0]?.[0].useCustomerKey).toBe(true);
    expect(context.scheduled[0]?.isByok).toBe(true);
  });

  it('refuses a missing or unfinished source before funding', async () => {
    context.findOne.mockResolvedValueOnce(null);
    await expect(
      context.service.translateVideo(user, 'video-1', ['es']),
    ).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });

    context.findOne.mockResolvedValueOnce({
      brandId: 'brand-2',
      id: 'video-1',
      status: IngredientStatus.PROCESSING,
    });
    await expect(
      context.service.translateVideo(user, 'video-1', ['es']),
    ).rejects.toThrow('Only completed videos can be translated');
    expect(context.fund).not.toHaveBeenCalled();
  });
});

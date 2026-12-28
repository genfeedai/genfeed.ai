import { FakeBullQueue } from '@api/queues/fake-bullmq-queue';
import { ReplicatePollQueueService } from '@api/queues/replicate-poll/replicate-poll-queue.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ActivitySource, IngredientCategory } from '@genfeedai/contracts';
import {
  REPLICATE_POLL_QUEUE,
  VIDEO_PROVIDER_POLL_QUEUE,
} from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';
import { VideoProviderPollQueueService } from './video-provider-poll-queue.service';

const base = {
  ingredientId: 'ingredient-1',
  organizationId: 'org-1',
  externalId: 'accepted-request',
};
const byokReceipt = {
  kind: 'byok',
  amount: 270,
  description: 'video',
  expiresAt: '2026-12-20T00:00:00.000Z',
  source: ActivitySource.SCRIPT,
  state: 'pending',
  userId: 'actor',
};
async function harness(
  provider: 'fal' | 'heygen' | 'replicate',
  billing: unknown,
) {
  const queue = new FakeBullQueue();
  const module = await Test.createTestingModule({
    providers: [
      VideoProviderPollQueueService,
      ReplicatePollQueueService,
      ...[VIDEO_PROVIDER_POLL_QUEUE, REPLICATE_POLL_QUEUE].map((name) => ({
        provide: getQueueToken(name),
        useValue: queue,
      })),
      { provide: LoggerService, useValue: { log: vi.fn(), warn: vi.fn() } },
      {
        provide: PrismaService,
        useValue: {
          ingredient: {
            findFirst: async ({
              where,
            }: {
              where: {
                id: string;
                organizationId: string;
                metadata: {
                  is: { externalId: string; externalProvider: string };
                };
              };
            }) =>
              where.id === base.ingredientId &&
              where.organizationId === base.organizationId &&
              where.metadata.is.externalId === base.externalId &&
              where.metadata.is.externalProvider === provider
                ? { generationBilling: billing }
                : null,
          },
          creditReservation: { findFirst: async () => null },
          workflowNodeContinuation: { findFirst: async () => null },
        },
      },
    ],
  }).compile();
  return {
    queue,
    module,
    schedule: (isByok: boolean) =>
      provider === 'replicate'
        ? module
            .get(ReplicatePollQueueService)
            .schedule({ ...base, category: IngredientCategory.VIDEO, isByok })
        : module
            .get(VideoProviderPollQueueService)
            .schedule({ ...base, provider, isByok }),
    recover: (overrides: Partial<typeof base> = {}) =>
      provider === 'replicate'
        ? module.get(ReplicatePollQueueService).recover({
            ...base,
            ...overrides,
            category: IngredientCategory.VIDEO,
            attempt: 62,
          })
        : module
            .get(VideoProviderPollQueueService)
            .recover({ ...base, ...overrides, provider, attempt: 62 }),
  };
}

describe.each(['fal', 'heygen', 'replicate'] as const)(
  '%s durable credential recovery',
  (provider) => {
    it.each([true, false])(
      'recovers after losing Redis and the API process (BYOK=%s)',
      async (isByok) => {
        const billing = isByok
          ? byokReceipt
          : { kind: 'quote-group', reservationId: 'hold-1', outputIndex: 0 };
        const first = await harness(provider, billing);
        vi.spyOn(first.queue, 'add').mockRejectedValueOnce(
          new Error('Redis unavailable'),
        );
        await expect(first.schedule(isByok)).rejects.toThrow(
          'Redis unavailable',
        );
        await first.module.close();
        // New API/Redis state; only the previously admitted PostgreSQL receipt remains.
        const recovered = await harness(provider, billing);
        await recovered.recover();
        const prefix =
          provider === 'replicate' ? 'replicate-poll' : 'video-provider-poll';
        expect(
          (await recovered.queue.getJob(`${prefix}-ingredient-1-62`))?.data,
        ).toMatchObject({ ...base, isByok, attempt: 62 });
        await recovered.module.close();
      },
    );
    it('refuses another tenant or request and an unknown funding source', async () => {
      const h = await harness(provider, byokReceipt);
      expect(await h.recover({ organizationId: 'other-org' })).toBeUndefined();
      expect(await h.recover({ externalId: 'other-request' })).toBeUndefined();
      expect(h.queue.liveJobIds()).toHaveLength(0);
      await h.module.close();
      const unknown = await harness(provider, null);
      expect(await unknown.recover()).toBeUndefined();
      await unknown.module.close();
    });
  },
);

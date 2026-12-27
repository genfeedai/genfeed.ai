import { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import { CreditReservationService } from '@api/collections/credits/services/credit-reservation.service';
import { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import {
  type GenerationBillingRequest,
  GenerationBillingService,
} from '@api/collections/credits/services/generation-billing.service';
import { avatarEngineSnapshot } from '@api/helpers/utils/credits/avatar-duration-quote.fixture';
import { billableProfile } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import { TransactionUtil } from '@api/helpers/utils/transaction/transaction.util';
import type { CreditDeductionQueueService } from '@api/queues/credit-deduction/credit-deduction-queue.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ActivitySource,
  CreditHoldRecoveryAction,
  CreditReservationStatus,
  CreditTransactionCategory,
  IngredientStatus,
} from '@genfeedai/contracts';
import type { ICreditReservation } from '@genfeedai/contracts/interfaces/billing';
import { quoteModelBillablePricing } from '@genfeedai/pricing';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { asPrismaService } from '@libs/prisma/prisma.mock';

import { Test } from '@nestjs/testing';

const configMock = vi.hoisted(() => ({ organizationBilling: true }));

vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config')>()),
  usesMeteredCredits: () => configMock.organizationBilling,
}));

const NOW = new Date('2026-09-29T12:00:00Z');

function hold(overrides: Partial<ICreditReservation> = {}): ICreditReservation {
  return {
    actorUserId: 'user_1',
    amount: 4,
    billingAccountId: 'ba_1',
    createdAt: '2026-09-29T10:00:00.000Z',
    description: 'Avatar video generation',
    expiresAt: '2026-09-29T12:00:00.000Z',
    id: 'hold_1',
    idempotencyKey: 'media-generation:ing_1',
    isDeleted: false,
    metadata: { assetId: 'ing_1', marginMultiplier: 3.33 },
    organizationId: 'org_1',
    settledAmount: null,
    source: ActivitySource.VIDEO_GENERATION,
    status: CreditReservationStatus.RESERVED,
    updatedAt: '2026-09-29T10:00:00.000Z',
    workloadId: 'ing_1',
    workloadType: 'media-generation',
    ...overrides,
  };
}

function job0(queue: { queueDeduction: { mock: { calls: unknown[][] } } }) {
  return queue.queueDeduction.mock.calls[0][0] as object;
}

describe('GenerationBillingService', () => {
  const credits = {
    bindReservationOutput: vi.fn(),
    findReservationForWorkload: vi.fn(),
    releaseReservation: vi.fn(),
    reserveCredits: vi.fn(),
  };
  const queue = { queueDeduction: vi.fn(), queueByokUsage: vi.fn() };
  const prisma = {
    crunGenerationTask: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
    },
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    creditReservation: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
    },
    ingredient: { findMany: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
    creditTransaction: { findFirst: vi.fn(), findMany: vi.fn() },
  };
  const logger = createMockLogger();
  const quoteGroups = {
    recordProviderCompletion: vi.fn(),
    reconcileOutput: vi.fn(),
    reconcile: vi.fn(),
    closeDispatch: vi.fn(),
    bindOutput: vi.fn(),
  };
  const holdRecovery = { recoverAtCeiling: vi.fn() };
  const service = new GenerationBillingService(
    credits as unknown as CreditsUtilsService,
    queue as unknown as CreditDeductionQueueService,
    asPrismaService(prisma),
    logger,
    quoteGroups as never,
    holdRecovery as never,
  );

  const request = (
    overrides: Partial<
      NonNullable<GenerationBillingRequest['creditsConfig']>
    > = {},
  ): GenerationBillingRequest => ({
    creditsConfig: {
      amount: 8,
      description: 'Avatar video generation',
      reservationId: 'pool_1',
      settlement: 'completion',
      ...overrides,
    },
    user: {
      brandId: 'brand_1',
      id: 'user_1',
      organizationId: 'org_1',
      userId: 'user_1',
    },
  });

  beforeEach(() => {
    configMock.organizationBilling = true;
    prisma.crunGenerationTask.findFirst.mockReset().mockResolvedValue(null);
    prisma.crunGenerationTask.findMany.mockReset().mockResolvedValue([]);
    vi.resetAllMocks();
    holdRecovery.recoverAtCeiling.mockResolvedValue(
      CreditHoldRecoveryAction.RELEASE,
    );
    prisma.$transaction.mockImplementation(async (operation) =>
      operation(prisma),
    );
    prisma.crunGenerationTask.findFirst.mockResolvedValue(null);
    prisma.crunGenerationTask.findMany.mockResolvedValue([]);
    quoteGroups.reconcile.mockResolvedValue(0);
    quoteGroups.reconcileOutput.mockResolvedValue(false);
    credits.bindReservationOutput.mockResolvedValue(hold());
    credits.releaseReservation.mockResolvedValue(undefined);
    queue.queueDeduction.mockResolvedValue(undefined);
    queue.queueByokUsage.mockResolvedValue(undefined);
    prisma.ingredient.updateMany.mockResolvedValue({ count: 1 });
    prisma.ingredient.findMany.mockResolvedValue([]);
    prisma.ingredient.findFirst.mockResolvedValue(null);
    prisma.creditTransaction.findFirst.mockResolvedValue(null);
  });

  it('recovers accepted identity without queuing an acceptance charge', async () => {
    await service.rememberAcceptedOutput({
      ingredientId: 'asset',
      externalId: 'provider-job',
      organizationId: 'org_1',
      userId: 'user_1',
    });
    expect(queue.queueDeduction).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 0,
        acceptedGeneration: {
          ingredientId: 'asset',
          externalId: 'provider-job',
        },
        idempotencyKey: 'media-generation-attach:asset',
      }),
    );
  });

  it('delegates trusted provider quantities to the existing quote ledger without charging at receipt', async () => {
    const input = {
      ingredientId: 'asset',
      organizationId: 'org_1',
      externalId: 'provider-result',
      provider: 'fal' as const,
      modelKey: 'test/model',
      quantities: { width: 1280, height: 720, duration: 3 },
    };
    await service.recordProviderCompletion(input);
    expect(
      quoteGroups.recordProviderCompletion,
    ).toHaveBeenCalledExactlyOnceWith(input);
    expect(queue.queueDeduction).not.toHaveBeenCalled();
    expect(credits.releaseReservation).not.toHaveBeenCalled();
  });

  describe('hasPool', () => {
    it('is true only for a funded, completion-settled request hold', () => {
      expect(service.hasPool(request())).toBe(true);
      expect(service.hasPool(request({ settlement: undefined }))).toBe(false);
      expect(service.hasPool(request({ isByokBypass: true }))).toBe(false);
      expect(service.hasPool(request({ amount: 0 }))).toBe(false);
      expect(service.hasPool(request({ reservationId: undefined }))).toBe(
        false,
      );
    });
  });

  describe('bindOutput', () => {
    it('binds the accepted output to its share and counts it', async () => {
      const billing = request();

      await service.bindOutput(billing, { credits: 4, ingredientId: 'ing_1' });

      expect(credits.bindReservationOutput).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: 4,
          metadata: { assetId: 'ing_1' },
          organizationId: 'org_1',
          reservationId: 'pool_1',
          workloadId: 'ing_1',
        }),
      );
      expect(billing.creditsConfig?.boundOutputCount).toBe(1);
    });

    it('stores caller metadata on the bound hold without letting it replace the asset id', async () => {
      await service.bindOutput(request(), {
        credits: 4,
        ingredientId: 'ing_1',
        metadata: { assetId: 'spoofed', avatarDurationQuote: { seconds: 3 } },
      });

      expect(credits.bindReservationOutput).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: {
            assetId: 'ing_1',
            avatarDurationQuote: { seconds: 3 },
          },
        }),
      );
    });

    it('leaves a self-settled hold whole instead of binding it to a quote group', async () => {
      const billing = request({
        modelQuote: { modelKey: 'm' } as never,
        settlement: undefined,
      });

      await service.bindOutput(billing, { credits: 4, ingredientId: 'ing_1' });

      expect(quoteGroups.bindOutput).not.toHaveBeenCalled();
      expect(credits.bindReservationOutput).not.toHaveBeenCalled();
      expect(billing.creditsConfig?.boundOutputCount).toBeUndefined();
    });

    it('binds a completion-settled quote to its quote group', async () => {
      const billing = request({ modelQuote: { modelKey: 'm' } as never });

      await service.bindOutput(billing, { credits: 4, ingredientId: 'ing_1' });

      expect(quoteGroups.bindOutput).toHaveBeenCalledWith(billing, 'ing_1');
      expect(billing.creditsConfig?.boundOutputCount).toBe(1);
    });

    it('skips the quote group on a self-hosted install whose hold is an unpersisted stub', async () => {
      configMock.organizationBilling = false;
      const billing = request({ modelQuote: { modelKey: 'm' } as never });

      await service.bindOutput(billing, { credits: 4, ingredientId: 'ing_1' });

      expect(quoteGroups.bindOutput).not.toHaveBeenCalled();
      expect(credits.bindReservationOutput).not.toHaveBeenCalled();
    });

    it('links BYOK usage without reserving platform credits', async () => {
      await service.bindOutput(request({ isByokBypass: true }), {
        credits: 4,
        ingredientId: 'ing_1',
      });

      expect(credits.bindReservationOutput).not.toHaveBeenCalled();
      expect(prisma.ingredient.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            generationBilling: expect.objectContaining({
              kind: 'byok',
              amount: 4,
              state: 'pending',
            }),
          }),
          where: expect.objectContaining({
            id: 'ing_1',
            organizationId: 'org_1',
            isDeleted: false,
          }),
        }),
      );
    });
  });

  describe('holdForService', () => {
    it('opens a pool that binds like a request hold', async () => {
      credits.reserveCredits.mockResolvedValue(hold({ id: 'pool_9' }));

      const billing = await service.holdForService({
        credits: 4,
        description: 'Avatar video generation',
        organizationId: 'org_1',
        source: ActivitySource.VIDEO_GENERATION,
        userId: 'user_1',
      });

      expect(credits.reserveCredits).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: 4,
          organizationId: 'org_1',
          workloadType: 'generation',
        }),
      );
      expect(billing.creditsConfig?.reservationId).toBe('pool_9');
      expect(service.hasPool(billing)).toBe(true);
    });

    it('attributes the pool and its identity to the caller brand', async () => {
      credits.reserveCredits.mockResolvedValue(hold({ id: 'pool_9' }));

      const billing = await service.holdForService({
        brandId: 'brand_7',
        credits: 4,
        description: 'Avatar video generation',
        organizationId: 'org_1',
        source: ActivitySource.VIDEO_GENERATION,
        userId: 'user_1',
      });

      expect(credits.reserveCredits).toHaveBeenCalledWith(
        expect.objectContaining({ brandId: 'brand_7' }),
      );
      expect(billing.user?.brandId).toBe('brand_7');
    });
  });

  describe('settleOutput', () => {
    it('queues one reserved settlement at the held amount', async () => {
      credits.findReservationForWorkload.mockResolvedValue(hold());

      const outcome = await service.settleOutput('ing_1', 'org_1');

      expect(outcome).toBe('queued');
      expect(queue.queueDeduction).toHaveBeenCalledWith({
        amount: 4,
        description: 'Avatar video generation',
        idempotencyKey: 'media-generation-settle:hold_1',
        metadata: { assetId: 'ing_1', marginMultiplier: 3.33 },
        organizationId: 'org_1',
        reservationId: 'hold_1',
        source: ActivitySource.VIDEO_GENERATION,
        type: 'deduct-credits',
        userId: 'user_1',
      });
    });

    describe('per-second avatar holds', () => {
      const avatarHold = () =>
        hold({
          amount: 129,
          metadata: {
            assetId: 'ing_1',
            avatarDurationQuote: {
              estimatedSeconds: 10,
              snapshot: avatarEngineSnapshot(
                'heygen/avatar-iv',
                'photo_avatar',
                10,
              ),
            },
          },
        });

      it('settles below the hold and refunds the rest for a shorter clip', async () => {
        credits.findReservationForWorkload.mockResolvedValue(avatarHold());

        await service.settleOutput('ing_1', 'org_1', { durationSeconds: 5 });

        expect(queue.queueDeduction).toHaveBeenCalledTimes(1);
        expect(job0(queue)).toEqual(
          expect.objectContaining({
            amount: 65,
            idempotencyKey: 'media-generation-settle:hold_1',
            metadata: {
              assetId: 'ing_1',
              durationSettlement: {
                actualCredits: 65,
                actualSeconds: 5,
                estimatedSeconds: 10,
                heldCredits: 129,
              },
            },
            reservationId: 'hold_1',
          }),
        );
      });

      it('settles the hold and tops up the overrun for a longer clip', async () => {
        credits.findReservationForWorkload.mockResolvedValue(avatarHold());

        await service.settleOutput('ing_1', 'org_1', { durationSeconds: 20 });

        expect(queue.queueDeduction).toHaveBeenCalledTimes(2);
        expect(job0(queue)).toEqual(
          expect.objectContaining({ amount: 129, reservationId: 'hold_1' }),
        );
        const topUp = queue.queueDeduction.mock.calls[1][0];
        expect(topUp).toEqual(
          expect.objectContaining({
            amount: 128,
            idempotencyKey: 'media-generation-duration-topup:hold_1',
            metadata: {
              assetId: 'ing_1',
              durationTopUpOfReservationId: 'hold_1',
            },
            userId: 'user_1',
          }),
        );
        expect(topUp).not.toHaveProperty('reservationId');
      });

      it('falls back to the stored output duration when the provider reports none', async () => {
        credits.findReservationForWorkload.mockResolvedValue(avatarHold());
        prisma.ingredient.findFirst.mockResolvedValue({
          metadata: { duration: 5 },
        });

        await service.settleOutput('ing_1', 'org_1');

        expect(prisma.ingredient.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: 'ing_1', isDeleted: false, organizationId: 'org_1' },
          }),
        );
        expect(job0(queue)).toEqual(expect.objectContaining({ amount: 65 }));
      });

      it('caps the overrun per render and flags the excess for an operator', async () => {
        credits.findReservationForWorkload.mockResolvedValue(avatarHold());

        await service.settleOutput('ing_1', 'org_1', { durationSeconds: 60 });

        expect(queue.queueDeduction).toHaveBeenCalledTimes(2);
        expect(job0(queue)).toEqual(
          expect.objectContaining({
            amount: 129,
            metadata: expect.objectContaining({
              durationSettlement: expect.objectContaining({
                actualCredits: 770,
                forgoneCredits: 512,
              }),
            }),
          }),
        );
        // At most twice the hold in total: the top-up is the hold again.
        expect(queue.queueDeduction.mock.calls[1][0]).toEqual(
          expect.objectContaining({
            amount: 129,
            idempotencyKey: 'media-generation-duration-topup:hold_1',
          }),
        );
        expect(logger.error).toHaveBeenCalledWith(
          expect.stringContaining('per-render charge cap'),
          expect.objectContaining({
            forgoneCredits: 512,
            maxChargeCredits: 258,
            reservationId: 'hold_1',
          }),
        );
      });

      describe('after the hold ended', () => {
        const endedAvatarHold = () => ({
          ...avatarHold(),
          status: CreditReservationStatus.EXPIRED,
        });

        it('does not enqueue the terminal late charge when the overrun enqueue fails', async () => {
          credits.findReservationForWorkload.mockResolvedValue(
            endedAvatarHold(),
          );
          prisma.ingredient.findFirst.mockResolvedValue({
            status: IngredientStatus.GENERATED,
            userId: 'user_1',
          });
          queue.queueDeduction.mockImplementation(async (job) => {
            if (job.idempotencyKey === 'media-generation-duration-topup:hold_1')
              throw new Error('Redis unavailable');
          });

          await expect(
            service.settleOutput('ing_1', 'org_1', { durationSeconds: 60 }),
          ).rejects.toThrow('Redis unavailable');

          expect(queue.queueDeduction).toHaveBeenCalledTimes(1);
          expect(job0(queue)).toEqual(
            expect.objectContaining({
              idempotencyKey: 'media-generation-duration-topup:hold_1',
            }),
          );
        });

        it('re-prices a late completion at the clip length instead of the hold', async () => {
          credits.findReservationForWorkload.mockResolvedValue(
            endedAvatarHold(),
          );
          prisma.ingredient.findFirst.mockResolvedValue({
            metadata: { duration: 5 },
            status: IngredientStatus.GENERATED,
            userId: 'user_1',
          });

          expect(await service.settleOutput('ing_1', 'org_1')).toBe(
            'late-queued',
          );

          expect(queue.queueDeduction).toHaveBeenCalledTimes(1);
          expect(job0(queue)).toEqual(
            expect.objectContaining({
              amount: 65,
              idempotencyKey: 'media-generation-late-settle:hold_1',
              metadata: expect.objectContaining({
                durationSettlement: expect.objectContaining({
                  actualSeconds: 5,
                  heldCredits: 129,
                }),
                lateSettlementOfReservationId: 'hold_1',
              }),
            }),
          );
        });

        it('tops up a late overrun with the same capped, shared top-up', async () => {
          credits.findReservationForWorkload.mockResolvedValue(
            endedAvatarHold(),
          );
          prisma.ingredient.findFirst.mockResolvedValue({
            status: IngredientStatus.GENERATED,
            userId: 'user_1',
          });

          await service.settleOutput('ing_1', 'org_1', { durationSeconds: 60 });

          expect(queue.queueDeduction).toHaveBeenCalledTimes(2);
          expect(job0(queue)).toEqual(
            expect.objectContaining({
              amount: 129,
              idempotencyKey: 'media-generation-duration-topup:hold_1',
            }),
          );
          expect(queue.queueDeduction.mock.calls[1][0]).toEqual(
            expect.objectContaining({
              amount: 129,
              idempotencyKey: 'media-generation-late-settle:hold_1',
            }),
          );
        });

        it('re-prices a late charge the reconcile sweep finds', async () => {
          prisma.creditReservation.findMany.mockImplementation(
            async ({ where }: { where: { status: unknown } }) =>
              typeof where.status === 'object'
                ? [
                    {
                      id: 'hold_1',
                      organizationId: 'org_1',
                      workloadId: 'ing_1',
                    },
                  ]
                : [],
          );
          prisma.ingredient.findMany.mockResolvedValue([
            {
              id: 'ing_1',
              organizationId: 'org_1',
              status: IngredientStatus.GENERATED,
            },
          ]);
          prisma.creditTransaction.findMany.mockResolvedValue([]);
          credits.findReservationForWorkload.mockResolvedValue(
            endedAvatarHold(),
          );
          prisma.ingredient.findFirst.mockResolvedValue({
            metadata: { duration: 5 },
            status: IngredientStatus.GENERATED,
            userId: 'user_1',
          });

          expect(await service.reconcileLateCompletions(NOW)).toBe(1);
          expect(job0(queue)).toEqual(
            expect.objectContaining({
              amount: 65,
              idempotencyKey: 'media-generation-late-settle:hold_1',
            }),
          );
        });
      });

      it('settles at the estimate and warns when no duration is known', async () => {
        credits.findReservationForWorkload.mockResolvedValue(avatarHold());

        await service.settleOutput('ing_1', 'org_1');

        expect(queue.queueDeduction).toHaveBeenCalledTimes(1);
        expect(job0(queue)).toEqual(expect.objectContaining({ amount: 129 }));
        expect(logger.warn).toHaveBeenCalledWith(
          'Per-second generation settled at its admission estimate',
          expect.objectContaining({ reservationId: 'hold_1' }),
        );
      });
    });

    it('carries the hold brand onto the queued settlement', async () => {
      credits.findReservationForWorkload.mockResolvedValue(
        hold({ brandId: 'brand_7' }),
      );

      await service.settleOutput('ing_1', 'org_1');

      expect(queue.queueDeduction).toHaveBeenCalledWith(
        expect.objectContaining({
          brandId: 'brand_7',
          reservationId: 'hold_1',
        }),
      );
    });

    it('keys a redelivered completion identically so the queue collapses it', async () => {
      credits.findReservationForWorkload.mockResolvedValue(hold());

      await service.settleOutput('ing_1', 'org_1');
      await service.settleOutput('ing_1', 'org_1');

      const keys = queue.queueDeduction.mock.calls.map(
        ([job]) => job.idempotencyKey,
      );
      expect(new Set(keys)).toEqual(
        new Set(['media-generation-settle:hold_1']),
      );
    });

    it('does not queue again once the hold is settled', async () => {
      credits.findReservationForWorkload.mockResolvedValue(
        hold({ settledAmount: 4, status: CreditReservationStatus.SETTLED }),
      );

      expect(await service.settleOutput('ing_1', 'org_1')).toBe(
        'already-settled',
      );
      expect(queue.queueDeduction).not.toHaveBeenCalled();
    });

    it.each([
      CreditReservationStatus.RELEASED,
      CreditReservationStatus.EXPIRED,
    ])(
      'charges a completion that arrives after its hold was %s, once per hold',
      async (status) => {
        credits.findReservationForWorkload.mockResolvedValue(hold({ status }));
        prisma.ingredient.findFirst.mockResolvedValue({
          status: IngredientStatus.GENERATED,
          userId: 'user_2',
        });

        expect(await service.settleOutput('ing_1', 'org_1')).toBe(
          'late-queued',
        );
        expect(await service.settleOutput('ing_1', 'org_1')).toBe(
          'late-queued',
        );

        expect(queue.queueDeduction).toHaveBeenCalledTimes(2);
        for (const [job] of queue.queueDeduction.mock.calls)
          expect(job).toEqual(
            expect.objectContaining({
              amount: 4,
              idempotencyKey: 'media-generation-late-settle:hold_1',
              maxOverdraftCredits: 1_000_000,
              organizationId: 'org_1',
              type: 'deduct-credits',
              userId: 'user_1',
            }),
          );
        expect(job0(queue)).not.toHaveProperty('reservationId');
        expect(logger.error).toHaveBeenCalledWith(
          expect.stringContaining('charged late'),
          expect.objectContaining({ ingredientId: 'ing_1' }),
        );
      },
    );

    it('does not charge a hold that ended without a usable output', async () => {
      credits.findReservationForWorkload.mockResolvedValue(
        hold({ status: CreditReservationStatus.RELEASED }),
      );
      prisma.ingredient.findFirst.mockResolvedValue({
        status: IngredientStatus.FAILED,
        userId: 'user_1',
      });

      expect(await service.settleOutput('ing_1', 'org_1')).toBe('hold-ended');
      expect(queue.queueDeduction).not.toHaveBeenCalled();
    });

    it('ignores an output that never had a hold (BYOK, external billing)', async () => {
      credits.findReservationForWorkload.mockResolvedValue(null);

      expect(await service.settleOutput('ing_1', 'org_1')).toBe('no-hold');
      expect(queue.queueDeduction).not.toHaveBeenCalled();
    });
  });

  describe('BYOK completion receipts', () => {
    const receipt = {
      kind: 'byok',
      amount: 4,
      description: 'Image generation',
      source: ActivitySource.IMAGE_GENERATION,
      state: 'pending',
      userId: 'user_1',
      expiresAt: '2026-09-29T12:00:00.000Z',
    };
    it('records completed usage with the same output key on duplicate delivery', async () => {
      credits.findReservationForWorkload.mockResolvedValue(null);
      prisma.ingredient.findFirst.mockResolvedValue({
        id: 'ing_1',
        status: IngredientStatus.GENERATED,
        generationBilling: receipt,
      });
      await service.settleOutput('ing_1', 'org_1');
      await service.settleOutput('ing_1', 'org_1');
      expect(queue.queueByokUsage).toHaveBeenCalledTimes(2);
      expect(queue.queueByokUsage.mock.calls[0][0]).toMatchObject({
        amount: 4,
        idempotencyKey: 'media-generation-usage:ing_1',
        organizationId: 'org_1',
        type: 'record-byok-usage',
      });
      expect(queue.queueDeduction).not.toHaveBeenCalled();
      expect(credits.reserveCredits).not.toHaveBeenCalled();
    });
    it("files completed usage under the output's own brand", async () => {
      credits.findReservationForWorkload.mockResolvedValue(null);
      prisma.ingredient.findFirst.mockResolvedValue({
        brandId: 'brand_media',
        id: 'ing_1',
        status: IngredientStatus.GENERATED,
        generationBilling: receipt,
      });
      await service.settleOutput('ing_1', 'org_1');
      expect(queue.queueByokUsage.mock.calls[0][0]).toMatchObject({
        brandId: 'brand_media',
      });
    });
    it('marks confirmed BYOK usage recorded without enqueueing again or changing wallet funding', async () => {
      credits.findReservationForWorkload.mockResolvedValue(null);
      prisma.ingredient.findFirst.mockResolvedValue({
        id: 'ing_1',
        status: IngredientStatus.GENERATED,
        generationBilling: receipt,
      });
      prisma.creditTransaction.findFirst.mockResolvedValue({ id: 'usage_1' });
      expect(await service.settleOutput('ing_1', 'org_1')).toBe(
        'already-settled',
      );
      expect(prisma.creditTransaction.findFirst).toHaveBeenCalledWith({
        select: { id: true },
        where: {
          organizationId: 'org_1',
          isDeleted: false,
          idempotencyKey: 'byok:org_1:media-generation-usage:ing_1',
        },
      });
      expect(prisma.ingredient.updateMany).toHaveBeenCalledWith({
        data: { generationBilling: { ...receipt, state: 'recorded' } },
        where: {
          id: 'ing_1',
          organizationId: 'org_1',
          isDeleted: false,
          status: {
            in: [IngredientStatus.GENERATED, IngredientStatus.VALIDATED],
          },
        },
      });
      prisma.ingredient.findFirst.mockResolvedValue({
        id: 'ing_1',
        status: IngredientStatus.GENERATED,
        generationBilling: { ...receipt, state: 'recorded' },
      });
      expect(await service.settleOutput('ing_1', 'org_1')).toBe(
        'already-settled',
      );
      expect(queue.queueByokUsage).not.toHaveBeenCalled();
      expect(queue.queueDeduction).not.toHaveBeenCalled();
      expect(credits.reserveCredits).not.toHaveBeenCalled();
      expect(credits.releaseReservation).not.toHaveBeenCalled();
    });
    it('retains failed-generation evidence without recording usage', async () => {
      credits.findReservationForWorkload.mockResolvedValue(null);
      prisma.ingredient.findFirst.mockResolvedValue({
        id: 'ing_1',
        status: IngredientStatus.FAILED,
        generationBilling: receipt,
      });
      await service.releaseOutput('ing_1', 'org_1');
      expect(queue.queueByokUsage).not.toHaveBeenCalled();
      expect(prisma.ingredient.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            generationBilling: expect.objectContaining({ state: 'failed' }),
          }),
        }),
      );
    });
    it('keeps a completion receipt retryable if enqueue fails', async () => {
      credits.findReservationForWorkload.mockResolvedValue(null);
      prisma.ingredient.findFirst.mockResolvedValue({
        id: 'ing_1',
        status: IngredientStatus.GENERATED,
        generationBilling: receipt,
      });
      queue.queueByokUsage.mockRejectedValue(new Error('redis down'));
      await expect(service.settleOutput('ing_1', 'org_1')).rejects.toThrow(
        'redis down',
      );
      expect(prisma.ingredient.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('releaseOutput', () => {
    it('releases an open hold without charging', async () => {
      credits.findReservationForWorkload.mockResolvedValue(hold());

      await service.releaseOutput('ing_1', 'org_1');

      expect(credits.releaseReservation).toHaveBeenCalledWith({
        organizationId: 'org_1',
        reason: 'release',
        reservationId: 'hold_1',
      });
      expect(queue.queueDeduction).not.toHaveBeenCalled();
    });

    it('leaves a settled hold alone', async () => {
      credits.findReservationForWorkload.mockResolvedValue(
        hold({ status: CreditReservationStatus.SETTLED }),
      );

      await service.releaseOutput('ing_1', 'org_1');

      expect(credits.releaseReservation).not.toHaveBeenCalled();
    });
  });

  describe('media generation receipts', () => {
    function withReceipts(syncTerminal: ReturnType<typeof vi.fn>) {
      return new GenerationBillingService(
        credits as unknown as CreditsUtilsService,
        queue as unknown as CreditDeductionQueueService,
        asPrismaService(prisma),
        logger,
        quoteGroups as never,
        holdRecovery as never,
        { syncTerminal } as never,
      );
    }

    it('settles the output receipt from the completion contract without waiting on it', async () => {
      // A receipt write that never settles cannot hold the credit settlement.
      const syncTerminal = vi.fn(() => new Promise<void>(() => undefined));
      credits.findReservationForWorkload.mockResolvedValue(hold());

      const outcome = await withReceipts(syncTerminal).settleOutput(
        'ing_1',
        'org_1',
      );

      expect(outcome).toBe('queued');
      expect(syncTerminal).toHaveBeenCalledWith('org_1', 'ing_1', 'settled');
      expect(queue.queueDeduction).toHaveBeenCalledTimes(1);
    });

    it('settles the output receipt as released when its hold is given back', async () => {
      const syncTerminal = vi.fn(() => new Promise<void>(() => undefined));
      credits.findReservationForWorkload.mockResolvedValue(hold());

      await withReceipts(syncTerminal).releaseOutput('ing_1', 'org_1');

      expect(syncTerminal).toHaveBeenCalledWith('org_1', 'ing_1', 'released');
      expect(credits.releaseReservation).toHaveBeenCalledWith({
        organizationId: 'org_1',
        reason: 'release',
        reservationId: 'hold_1',
      });
    });
  });

  describe('reconcile', () => {
    const row = (
      id: string,
      expiresAt = new Date(NOW.getTime() + 3_600_000),
    ) => ({
      createdAt: new Date('2026-09-29T10:00:00Z'),
      expiresAt,
      id: `hold_${id}`,
      organizationId: 'org_1',
      workloadId: id,
    });
    const ingredient = (id: string, status: IngredientStatus) => ({
      id,
      isDeleted: false,
      organizationId: 'org_1',
      status,
    });

    beforeEach(() => {
      credits.findReservationForWorkload.mockImplementation(
        async ({ workloadId }: { workloadId: string }) =>
          hold({ id: `hold_${workloadId}`, workloadId }),
      );
    });

    it.each(['expired', 'deleted', 'failed', 'missing'])(
      'retains a durable submission intent despite an unresolved %s library projection',
      async (state) => {
        prisma.creditReservation.findMany.mockResolvedValue([
          {
            ...row('intent', new Date(NOW.getTime() - 1)),
            metadata: {
              assetId: 'intent',
              submissionIntent: { version: 1, provider: 'heygen' },
            },
          },
        ]);
        prisma.ingredient.findMany.mockResolvedValue(
          state === 'missing'
            ? []
            : [
                {
                  ...ingredient(
                    'intent',
                    state === 'failed'
                      ? IngredientStatus.FAILED
                      : IngredientStatus.PROCESSING,
                  ),
                  isDeleted: state === 'deleted',
                },
              ],
        );
        expect(await service.reconcile(NOW)).toBe(0);
        expect(credits.releaseReservation).not.toHaveBeenCalled();
        expect(prisma.ingredient.updateMany).not.toHaveBeenCalled();
        expect(queue.queueDeduction).not.toHaveBeenCalled();
      },
    );

    it.each(['submission-rejected', 'provider-terminal'])(
      'recovers %s proof after its first release fails',
      async (kind) => {
        let metadata: Record<string, unknown> = {
          assetId: 'intent',
          submissionIntent: { version: 1, provider: 'heygen' },
        };
        prisma.$transaction.mockImplementation(async (operation) =>
          operation(prisma),
        );
        prisma.creditReservation.findFirst.mockImplementation(async () => ({
          id: 'hold_intent',
          status: CreditReservationStatus.RESERVED,
          metadata,
        }));
        prisma.creditReservation.updateMany.mockImplementation(
          async ({ data }) => {
            metadata = data.metadata;
            return { count: 1 };
          },
        );
        if (kind === 'submission-rejected')
          await service.recordSubmissionRejection('intent', 'org_1');
        else await service.recordProviderFailure('intent', 'org_1');
        expect(metadata).toMatchObject({
          confirmedFailure: {
            ingredientId: 'intent',
            provider: 'heygen',
            kind,
          },
        });
        credits.findReservationForWorkload.mockResolvedValue(
          hold({ id: 'hold_intent', workloadId: 'intent', metadata }),
        );
        credits.releaseReservation
          .mockRejectedValueOnce(new Error('Ledger unavailable'))
          .mockResolvedValue(undefined);
        await expect(service.releaseOutput('intent', 'org_1')).rejects.toThrow(
          'Ledger unavailable',
        );
        prisma.creditReservation.findMany.mockResolvedValue([
          { ...row('intent'), metadata },
        ]);
        prisma.ingredient.findMany.mockResolvedValue([
          ingredient('intent', IngredientStatus.FAILED),
        ]);
        expect(await service.reconcile(NOW)).toBe(1);
        expect(credits.releaseReservation).toHaveBeenLastCalledWith({
          organizationId: 'org_1',
          reservationId: 'hold_intent',
          expectedReservationMetadata: metadata,
        });
      },
    );

    describe('intent-bound holds past the ceiling', () => {
      const intentRow = (provider: string, expiredMsAgo: number) => ({
        ...row('intent', new Date(NOW.getTime() - expiredMsAgo)),
        metadata: {
          assetId: 'intent',
          submissionIntent: { version: 1, provider },
        },
      });
      const DAY_MS = 24 * 60 * 60 * 1000;

      beforeEach(() => {
        prisma.ingredient.findMany.mockResolvedValue([
          ingredient('intent', IngredientStatus.PROCESSING),
        ]);
      });

      it('checks provider recovery before ending an intent hold', async () => {
        const stale = intentRow('heygen', DAY_MS + 1);
        prisma.creditReservation.findMany.mockResolvedValue([stale]);

        expect(await service.reconcile(NOW)).toBe(1);

        expect(holdRecovery.recoverAtCeiling).toHaveBeenCalledWith(
          'org_1',
          'hold_intent',
        );
        expect(credits.releaseReservation).not.toHaveBeenCalled();
        expect(prisma.ingredient.updateMany).not.toHaveBeenCalled();
        expect(logger.log).toHaveBeenCalledWith(
          'Generation hold reconciliation completed',
          expect.objectContaining({ expiredIntentHolds: 1 }),
        );
      });

      it('bounds provider recovery to five calls across a sweep', async () => {
        const holds = Array.from({ length: 7 }, (_, i) => ({
          ...intentRow('heygen', DAY_MS + 1),
          id: `hold_${i}`,
          workloadId: `asset_${i}`,
          metadata: {
            assetId: `asset_${i}`,
            submissionIntent: { version: 1, provider: 'heygen' },
          },
        }));
        prisma.creditReservation.findMany.mockResolvedValue(holds);
        prisma.ingredient.findMany.mockResolvedValue(
          holds.map((hold) =>
            ingredient(hold.workloadId, IngredientStatus.PROCESSING),
          ),
        );
        expect(await service.reconcile(NOW)).toBe(5);
        expect(holdRecovery.recoverAtCeiling).toHaveBeenCalledTimes(5);
        expect(credits.releaseReservation).not.toHaveBeenCalled();
      });

      it('polls a recoverable hold within two sweeps despite six unknown-status holds (#6168)', async () => {
        const state = new Map<
          string,
          { recoveryAttempts: number; recoveryNextAttemptAt: Date | null }
        >();
        const holds = Array.from({ length: 7 }, (_, i) => {
          state.set(`hold_${i}`, {
            recoveryAttempts: 0,
            recoveryNextAttemptAt: null,
          });
          return {
            ...intentRow('heygen', DAY_MS + 1),
            id: `hold_${i}`,
            metadata: {
              assetId: `asset_${i}`,
              submissionIntent: { version: 1, provider: 'heygen' },
            },
            workloadId: `asset_${i}`,
          };
        });
        prisma.creditReservation.findMany.mockImplementation(async () =>
          holds.map((hold) => ({ ...hold, ...state.get(hold.id) })),
        );
        prisma.creditReservation.updateMany.mockImplementation(
          async ({
            data,
            where,
          }: {
            data: {
              recoveryAttempts: number;
              recoveryNextAttemptAt: Date;
            };
            where: { id: string };
          }) => {
            state.set(where.id, data);
            return { count: 1 };
          },
        );
        prisma.ingredient.findMany.mockResolvedValue(
          holds.map((hold) =>
            ingredient(hold.workloadId, IngredientStatus.PROCESSING),
          ),
        );
        holdRecovery.recoverAtCeiling.mockImplementation(
          async (_organizationId: string, reservationId: string) =>
            reservationId === 'hold_6'
              ? CreditHoldRecoveryAction.RELEASE
              : undefined,
        );

        await service.reconcile(NOW);
        await service.reconcile(new Date(NOW.getTime() + 60_000));

        expect(holdRecovery.recoverAtCeiling).toHaveBeenCalledWith(
          'org_1',
          'hold_6',
        );
        // Each unknown hold was polled once, not re-polled ahead of hold_6.
        expect(holdRecovery.recoverAtCeiling).toHaveBeenCalledTimes(7);
      });

      it('backs off an unknown-status hold with doubling delay capped at six hours', async () => {
        prisma.creditReservation.findMany.mockResolvedValue([
          {
            ...intentRow('heygen', DAY_MS + 1),
            recoveryAttempts: 9,
            recoveryNextAttemptAt: new Date(NOW.getTime() - 1),
          },
        ]);
        prisma.creditReservation.updateMany.mockResolvedValue({ count: 1 });
        holdRecovery.recoverAtCeiling.mockResolvedValue(undefined);

        await service.reconcile(NOW);

        expect(prisma.creditReservation.updateMany).toHaveBeenCalledWith({
          data: {
            recoveryAttempts: 10,
            recoveryNextAttemptAt: new Date(NOW.getTime() + 6 * 3_600_000),
          },
          where: {
            id: 'hold_intent',
            isDeleted: false,
            organizationId: 'org_1',
            status: 'RESERVED',
          },
        });
      });

      it('counts a hold still inside the ceiling as awaiting proof', async () => {
        prisma.creditReservation.findMany.mockResolvedValue([
          intentRow('heygen', DAY_MS - 1),
        ]);

        expect(await service.reconcile(NOW)).toBe(0);

        expect(credits.releaseReservation).not.toHaveBeenCalled();
        expect(logger.log).toHaveBeenCalledWith(
          'Generation hold reconciliation completed',
          expect.objectContaining({
            awaitingIntentProof: 1,
            expiredIntentHolds: 0,
          }),
        );
      });

      it('leaves Crun intent to its own task receipts', async () => {
        prisma.creditReservation.findMany.mockResolvedValue([
          intentRow('crun', 10 * DAY_MS),
        ]);

        expect(await service.reconcile(NOW)).toBe(0);
        expect(credits.releaseReservation).not.toHaveBeenCalled();
      });

      describe('a generation given up on', () => {
        const abandoned = (generationError?: string) => ({
          ...ingredient('intent', IngredientStatus.FAILED),
          generationError,
        });

        it.each([
          ['cancelled by the user', 'Cancelled by user', 'release'],
          [
            'failed by the processing timeout',
            'Processing timed out',
            'expiry',
          ],
        ])(
          'releases the hold of a generation %s before the ceiling',
          async (_name, generationError, reason) => {
            prisma.creditReservation.findMany.mockResolvedValue([
              intentRow('replicate', -3_600_000),
            ]);
            prisma.ingredient.findMany.mockResolvedValue([
              abandoned(generationError),
            ]);

            expect(await service.reconcile(NOW)).toBe(1);

            expect(credits.releaseReservation).toHaveBeenCalledWith({
              organizationId: 'org_1',
              reason,
              reservationId: 'hold_intent',
            });
            expect(holdRecovery.recoverAtCeiling).not.toHaveBeenCalled();
          },
        );

        it.each([
          ['Cancelled by user', 'release', CreditReservationStatus.RELEASED],
          ['Processing timed out', 'expiry', CreditReservationStatus.EXPIRED],
        ] as const)(
          'returns the 8 GEN hold once for %s across reconciliation and generation retries',
          async (generationError, reason, terminalStatus) => {
            let reservationStatus: CreditReservationStatus =
              CreditReservationStatus.RESERVED;
            const reservation = () => ({
              ...hold({ amount: 8, id: 'hold_intent', workloadId: 'intent' }),
              status: reservationStatus,
              createdAt: new Date('2026-09-29T10:00:00Z'),
              expiresAt: new Date('2026-09-29T13:00:00Z'),
              updatedAt: new Date('2026-09-29T10:00:00Z'),
              metadata: intentRow('replicate', -3_600_000).metadata,
            });
            const wallet = {
              id: 'wallet_1',
              organizationId: 'org_1',
              billingAccountId: 'ba_1',
              settled: 1442,
              held: 8,
              available: 1434,
              version: 1,
            };
            const ledger = {
              crunGenerationTask: { findMany: vi.fn().mockResolvedValue([]) },
              creditReservation: {
                findFirst: vi.fn(async () => reservation()),
                updateMany: vi.fn(async () => {
                  if (reservationStatus !== CreditReservationStatus.RESERVED)
                    return { count: 0 };
                  reservationStatus = terminalStatus;
                  return { count: 1 };
                }),
              },
            };
            const balance = {
              applyDelta: vi.fn(
                async (
                  _organizationId: string,
                  delta: Parameters<CreditBalanceService['applyDelta']>[1],
                ) => {
                  wallet.held += delta.heldDelta ?? 0;
                  wallet.available = wallet.settled - wallet.held;
                  wallet.version += 1;
                  return { ...wallet };
                },
              ),
              getOrCreateBalance: vi.fn(async () => ({ ...wallet })),
              toSnapshot: vi.fn(() => ({ ...wallet })),
            };
            const transactions = { createTransactionEntry: vi.fn() };
            const publisher = { emit: vi.fn().mockResolvedValue(undefined) };
            const module = await Test.createTestingModule({
              providers: [
                CreditReservationService,
                CreditsUtilsService,
                { provide: PrismaService, useValue: ledger },
                { provide: LoggerService, useValue: logger },
                { provide: CreditBalanceService, useValue: balance },
                { provide: CreditTransactionsService, useValue: transactions },
                { provide: NotificationsPublisherService, useValue: publisher },
                {
                  provide: TransactionUtil,
                  useValue: {
                    runInTransaction: async (
                      run: (tx: typeof ledger) => Promise<unknown>,
                    ) => run(ledger),
                  },
                },
              ],
            })
              .useMocker(() => ({}))
              .compile();
            try {
              const realCredits = module.get(CreditsUtilsService);
              credits.findReservationForWorkload.mockImplementation((input) =>
                realCredits.findReservationForWorkload(input),
              );
              credits.releaseReservation.mockImplementation((input) =>
                realCredits.releaseReservation(input),
              );
              prisma.creditReservation.findMany.mockImplementation(async () =>
                reservationStatus === CreditReservationStatus.RESERVED
                  ? [intentRow('replicate', -3_600_000)]
                  : [],
              );
              prisma.ingredient.findMany.mockResolvedValue([
                abandoned(generationError),
              ]);

              await service.reconcile(NOW);
              await service.reconcile(NOW);
              await expect(
                service.releaseOutput('intent', 'org_1', reason),
              ).resolves.toBe('released');
              expect(
                credits.releaseReservation,
              ).toHaveBeenCalledExactlyOnceWith({
                organizationId: 'org_1',
                reservationId: 'hold_intent',
                reason,
              });
              expect(publisher.emit).toHaveBeenCalledExactlyOnceWith(
                '/credits/org_1',
                { balance: 1442 },
                { brandId: null, organizationId: 'org_1' },
              );

              // A direct wallet replay republishes an absolute balance snapshot.
              await realCredits.releaseReservation({
                organizationId: 'org_1',
                reservationId: 'hold_intent',
                reason,
              });

              expect(reservationStatus).toBe(terminalStatus);
              expect(wallet).toMatchObject({
                settled: 1442,
                held: 0,
                available: 1442,
              });
              expect(balance.applyDelta).toHaveBeenCalledExactlyOnceWith(
                'org_1',
                { billingAccountId: 'ba_1', heldDelta: -8 },
                ledger,
                'hold_intent',
              );
              expect(publisher.emit.mock.calls).toEqual([
                [
                  '/credits/org_1',
                  { balance: 1442 },
                  { brandId: null, organizationId: 'org_1' },
                ],
                [
                  '/credits/org_1',
                  { balance: 1442 },
                  { brandId: null, organizationId: 'org_1' },
                ],
              ]);
              expect(
                transactions.createTransactionEntry,
              ).not.toHaveBeenCalled();
              expect(queue.queueDeduction).not.toHaveBeenCalled();
            } finally {
              await module.close();
            }
          },
        );

        it('keeps the hold of a generation that failed for another reason', async () => {
          prisma.creditReservation.findMany.mockResolvedValue([
            intentRow('replicate', -3_600_000),
          ]);
          prisma.ingredient.findMany.mockResolvedValue([
            abandoned('Provider rejected the prompt'),
          ]);

          expect(await service.reconcile(NOW)).toBe(0);
          expect(credits.releaseReservation).not.toHaveBeenCalled();
        });

        it('leaves a cancelled Crun generation to its own task receipts', async () => {
          prisma.creditReservation.findMany.mockResolvedValue([
            intentRow('crun', -3_600_000),
          ]);
          prisma.ingredient.findMany.mockResolvedValue([
            abandoned('Cancelled by user'),
          ]);

          expect(await service.reconcile(NOW)).toBe(0);
          expect(credits.releaseReservation).not.toHaveBeenCalled();
        });
      });
    });

    describe('late completions after hold expiry', () => {
      const expired = {
        id: 'hold_late',
        organizationId: 'org_1',
        workloadId: 'late',
      };

      beforeEach(() => {
        prisma.creditReservation.findMany.mockImplementation(
          async ({ where }: { where: { status: unknown } }) =>
            typeof where.status === 'object' ? [expired] : [],
        );
        prisma.ingredient.findMany.mockResolvedValue([
          ingredient('late', IngredientStatus.GENERATED),
        ]);
        credits.findReservationForWorkload.mockResolvedValue(
          hold({
            id: 'hold_late',
            status: CreditReservationStatus.EXPIRED,
            workloadId: 'late',
          }),
        );
        prisma.ingredient.findFirst.mockResolvedValue({
          status: IngredientStatus.GENERATED,
          userId: 'user_1',
        });
        prisma.creditTransaction.findMany.mockResolvedValue([]);
      });

      it('charges a completed output whose completion hook never ran', async () => {
        expect(await service.reconcileLateCompletions(NOW)).toBe(1);

        expect(queue.queueDeduction).toHaveBeenCalledTimes(1);
        expect(queue.queueDeduction).toHaveBeenCalledWith(
          expect.objectContaining({
            idempotencyKey: 'media-generation-late-settle:hold_late',
          }),
        );
      });

      it('skips an output whose late charge is already in the ledger', async () => {
        prisma.creditTransaction.findMany.mockResolvedValue([
          {
            idempotencyKey: 'media-generation-late-settle:hold_late',
            organizationId: 'org_1',
          },
        ]);

        expect(await service.reconcileLateCompletions(NOW)).toBe(0);
        expect(queue.queueDeduction).not.toHaveBeenCalled();
      });
    });

    it('settles finished output, releases failed output, and fails one that outlived its hold', async () => {
      prisma.creditReservation.findMany.mockResolvedValue([
        row('done'),
        row('failed'),
        row('gone'),
        row('stuck', new Date(NOW.getTime() - 1)),
        row('waiting'),
      ]);
      prisma.ingredient.findMany.mockResolvedValue([
        ingredient('done', IngredientStatus.GENERATED),
        ingredient('failed', IngredientStatus.FAILED),
        ingredient('stuck', IngredientStatus.PROCESSING),
        ingredient('waiting', IngredientStatus.PROCESSING),
      ]);

      const acted = await service.reconcile(NOW);

      expect(acted).toBe(4);
      expect(queue.queueDeduction).toHaveBeenCalledTimes(1);
      expect(queue.queueDeduction).toHaveBeenCalledWith(
        expect.objectContaining({ reservationId: 'hold_done' }),
      );
      expect(
        credits.releaseReservation.mock.calls.map(([input]) => input),
      ).toEqual([
        {
          organizationId: 'org_1',
          reason: 'release',
          reservationId: 'hold_failed',
        },
        {
          organizationId: 'org_1',
          reason: 'release',
          reservationId: 'hold_gone',
        },
        {
          organizationId: 'org_1',
          reason: 'expiry',
          reservationId: 'hold_stuck',
        },
      ]);
      expect(prisma.ingredient.updateMany).toHaveBeenCalledWith({
        data: { status: IngredientStatus.FAILED },
        where: {
          id: 'stuck',
          isDeleted: false,
          organizationId: 'org_1',
          status: IngredientStatus.PROCESSING,
        },
      });
    });

    it('settles a completion that wins the expiry status race rather than releasing its hold', async () => {
      prisma.creditReservation.findMany.mockResolvedValue([
        row('done', new Date(NOW.getTime() - 1)),
      ]);
      prisma.ingredient.findMany.mockResolvedValue([
        ingredient('done', IngredientStatus.PROCESSING),
      ]);
      prisma.ingredient.updateMany.mockResolvedValue({ count: 0 });
      prisma.ingredient.findFirst.mockResolvedValue(
        ingredient('done', IngredientStatus.GENERATED),
      );
      await service.reconcile(NOW);
      expect(queue.queueDeduction).toHaveBeenCalledWith(
        expect.objectContaining({ reservationId: 'hold_done' }),
      );
      expect(credits.releaseReservation).not.toHaveBeenCalled();
    });

    it('scans past a full page of processing holds to reach a completed output', async () => {
      prisma.creditReservation.findMany
        .mockResolvedValueOnce(
          Array.from({ length: 200 }, (_, i) => row(`waiting-${i}`)),
        )
        .mockResolvedValueOnce([row('done')]);
      prisma.ingredient.findMany
        .mockResolvedValueOnce(
          Array.from({ length: 200 }, (_, i) =>
            ingredient(`waiting-${i}`, IngredientStatus.PROCESSING),
          ),
        )
        .mockResolvedValueOnce([
          ingredient('done', IngredientStatus.GENERATED),
        ]);
      expect(await service.reconcile(NOW)).toBe(1);
      expect(queue.queueDeduction).toHaveBeenCalledWith(
        expect.objectContaining({ reservationId: 'hold_done' }),
      );
      expect(prisma.creditReservation.findMany).toHaveBeenCalledTimes(2);
    });

    it('keeps sweeping after one hold fails', async () => {
      prisma.creditReservation.findMany.mockResolvedValue([row('a'), row('b')]);
      prisma.ingredient.findMany.mockResolvedValue([
        ingredient('a', IngredientStatus.GENERATED),
        ingredient('b', IngredientStatus.GENERATED),
      ]);
      queue.queueDeduction.mockRejectedValueOnce(new Error('redis down'));

      const acted = await service.reconcile(NOW);

      expect(acted).toBe(1);
      expect(queue.queueDeduction).toHaveBeenCalledTimes(2);
      expect(logger.error).toHaveBeenCalled();
    });
  });
  it.each(['submitting', 'pending', 'running', 'recovery-required'])(
    'keeps unresolved Crun %s funding despite local failure/TTL',
    async (state) => {
      prisma.crunGenerationTask.findFirst.mockResolvedValue({
        state,
        terminalReceipt: null,
        vendorCostRecordedAt: null,
        mediaPersistedAt: null,
        quoteSnapshot: {},
      });
      expect(await service.releaseOutput('ing_1', 'org_1')).toBe('held');
      expect(await service.settleOutput('ing_1', 'org_1')).toBe('held');
      await service.recordProviderFailure('ing_1', 'org_1');
      expect(credits.releaseReservation).not.toHaveBeenCalled();
      expect(queue.queueDeduction).not.toHaveBeenCalled();
      expect(prisma.ingredient.updateMany).not.toHaveBeenCalled();
    },
  );
  it('rechecks Crun release proof inside Serializable status mutation and retries only a rolled-back conflict', async () => {
    prisma.crunGenerationTask.findFirst.mockResolvedValue({
      state: 'prepared',
      terminalReceipt: null,
    });
    prisma.ingredient.findFirst.mockResolvedValue({
      id: 'ing_1',
      status: IngredientStatus.PROCESSING,
      generationBilling: null,
    });
    prisma.$transaction.mockRejectedValueOnce({ code: 'P2034' });
    await service.recordProviderFailure('ing_1', 'org_1');
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(prisma.$transaction).toHaveBeenLastCalledWith(expect.any(Function), {
      isolationLevel: 'Serializable',
    });
    expect(prisma.ingredient.updateMany).toHaveBeenCalledTimes(1);
    expect(queue.queueDeduction).not.toHaveBeenCalled();
  });
  it('a submitting task cannot acquire negative proof from a local failure projection', async () => {
    prisma.crunGenerationTask.findFirst.mockResolvedValue({
      state: 'submitting',
      terminalReceipt: null,
    });
    await service.recordSubmissionRejection('ing_1', 'org_1');
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'Serializable',
    });
    expect(prisma.ingredient.updateMany).not.toHaveBeenCalled();
    expect(credits.releaseReservation).not.toHaveBeenCalled();
  });
  it('queues the server-only Crun marker and acknowledges only canonical usage category', async () => {
    const usage = {
      kind: 'byok',
      state: 'pending',
      amount: 4,
      description: 'Image generation',
      source: ActivitySource.IMAGE_GENERATION,
      userId: 'user_1',
      expiresAt: '2099-01-01T00:00:00.000Z',
      submissionIntentProvider: 'crun',
    };
    const { kind: _kind, state: _state, ...immutable } = usage;
    const priced = quoteModelBillablePricing(
      billableProfile({
        key: 'crun/google/nano-banana-pro',
        provider: 'crun',
        cost: 4,
      }),
      {
        modelKey: 'crun/google/nano-banana-pro',
        provider: 'crun',
        outputs: 1,
        requests: 1,
      },
      1,
      NOW.toISOString(),
    );
    if (priced.status !== 'priced') throw new Error('Invalid fixture quote');
    const task = {
      credentialSource: 'byok',
      fundingBinding: { kind: 'byok', receipt: immutable },
      state: 'provider-success',
      terminalReceipt: { status: 'success', credits: '8' },
      vendorCostRecordedAt: new Date(),
      mediaPersistedAt: new Date(),
      quoteSnapshot: {
        ...priced.snapshot,
        providerQuote: {
          provider: 'crun',
          estimated: false,
          providerCreditsPerTask: '8',
          quoteHash: 'a'.repeat(64),
          inputHash: 'b'.repeat(64),
          contractVersion: 'v1',
          creditsPerUsd: null,
          acquisitionRateVersion: null,
          credentialSource: 'byok',
          credentialId: null,
          credentialFingerprint: 'c'.repeat(64),
        },
      },
    };
    prisma.crunGenerationTask.findFirst.mockResolvedValue(task);
    prisma.ingredient.findFirst.mockResolvedValue({
      id: 'ing_1',
      status: IngredientStatus.GENERATED,
      generationBilling: usage,
    });
    credits.findReservationForWorkload.mockResolvedValue(null);
    await service.settleOutput('ing_1', 'org_1');
    expect(queue.queueByokUsage).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: { assetId: 'ing_1', submissionIntentProvider: 'crun' },
      }),
    );
    prisma.creditTransaction.findFirst.mockResolvedValue({ id: 'usage' });
    await service.settleOutput('ing_1', 'org_1');
    expect(prisma.creditTransaction.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          category: CreditTransactionCategory.BYOK_USAGE,
          actorUserId: 'user_1',
          amount: 4,
          metadata: { path: ['assetId'], equals: 'ing_1' },
        }),
      }),
    );
    expect(prisma.ingredient.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          generationBilling: expect.objectContaining({ state: 'recorded' }),
        },
      }),
    );
  });
});

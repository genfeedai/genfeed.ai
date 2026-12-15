import type { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import type { ModelsService } from '@api/collections/models/services/models.service';
import { baseModelKey } from '@api/collections/models/utils/model-key.util';
import {
  CreditsGuard,
  type CreditsGuardRequest,
} from '@api/helpers/guards/credits/credits.guard';
import { testModelCreditQuote } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import type { ByokService } from '@api/services/byok/byok.service';
import { testTextTaskModel } from '@api/services/text-task-model/text-task-model.fixture';
import { TurboRewriteCreditsGuard } from '@api/services/turbo-run/turbo-rewrite-credits.guard';
import { runtimeSettingsMock } from '@api-test/helpers/runtime-settings.mock';
import { ActivitySource, CreditReservationStatus } from '@genfeedai/contracts';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';

const SAVED_MODEL = 'openai/saved';

describe('TurboRewriteCreditsGuard admission', () => {
  it.each([false, true])(
    'prices every distinct item and checks the balance without holding credits (JSON:API: %s)',
    async (isJsonApi) => {
      const credits = {
        checkOrganizationCreditsAvailable: vi.fn().mockResolvedValue(true),
        reserveCredits: vi
          .fn()
          .mockImplementation(async ({ amount }: { amount: number }) => ({
            id: 'rewrite-reservation',
            amount,
            status: CreditReservationStatus.RESERVED,
          })),
      };
      const models = {
        findOne: vi.fn().mockResolvedValue({
          key: baseModelKey(SAVED_MODEL),
          pricingType: 'per-token',
          minCost: 1,
        }),
      };
      const creditsGuard = new CreditsGuard(
        runtimeSettingsMock(asConfigService({ get: vi.fn() })),
        new Reflector(),
        credits as unknown as CreditsUtilsService,
        models as unknown as ModelsService,
        {
          isByokActiveForProvider: vi.fn().mockResolvedValue(false),
        } as unknown as ByokService,
        createMockLogger(),
        testModelCreditQuote(models as never),
      );
      const attributes = {
        itemIds: ['item-1', 'item-2', 'item-1'],
        model: 'untrusted-model',
        outputs: 99,
      };
      const request = {
        body: isJsonApi ? { data: { attributes } } : attributes,
        params: { id: 'run-1' },
        user: { id: 'user-1', userId: 'user-1', organizationId: 'org-1' },
      } as unknown as CreditsGuardRequest;
      const context = {
        switchToHttp: () => ({ getRequest: () => request }),
      } as unknown as ExecutionContext;
      const prisma = {
        turboRun: {
          findFirst: vi.fn().mockResolvedValue({ brandId: 'brand-1' }),
        },
      };
      const textTaskModel = testTextTaskModel({ rewriting: SAVED_MODEL });
      await expect(
        new TurboRewriteCreditsGuard(
          creditsGuard,
          prisma as never,
          textTaskModel,
        ).canActivate(context),
      ).resolves.toBe(true);
      expect(models.findOne).toHaveBeenCalledWith({
        key: baseModelKey(SAVED_MODEL),
      });
      expect(textTaskModel.resolve).toHaveBeenCalledWith('rewriting', {
        brandId: 'brand-1',
        organizationId: 'org-1',
        userId: 'user-1',
      });
      expect(prisma.turboRun.findFirst.mock.calls[0]?.[0].where).toMatchObject({
        id: 'run-1',
        organizationId: 'org-1',
      });
      expect(credits.checkOrganizationCreditsAvailable).toHaveBeenCalledWith(
        'org-1',
        2,
      );
      // The background job reserves and settles each item itself.
      expect(credits.reserveCredits).not.toHaveBeenCalled();
      expect(request.creditsConfig).toMatchObject({
        amount: 2,
        isReservationDeferred: true,
        modelKey: SAVED_MODEL,
        source: ActivitySource.POST_ENHANCEMENT,
      });
      expect(request.creditsConfig?.reservationId).toBeUndefined();
      expect(request.body).toEqual(
        isJsonApi ? { data: { attributes } } : attributes,
      );
    },
  );

  it.each([
    [[]],
    [Array.from({ length: 101 }, (_, index) => `item-${index}`)],
    [[1]],
  ])(
    'rejects an out-of-range selection before pricing it (%#)',
    async (itemIds) => {
      const admit = vi.fn();
      const request = {
        body: { itemIds },
        user: { id: 'user-1', userId: 'user-1', organizationId: 'org-1' },
      } as unknown as CreditsGuardRequest;
      const context = {
        switchToHttp: () => ({ getRequest: () => request }),
      } as unknown as ExecutionContext;

      await expect(
        new TurboRewriteCreditsGuard(
          {
            admit,
          } as unknown as CreditsGuard,
          {} as never,
          testTextTaskModel(),
        ).canActivate(context),
      ).rejects.toThrow('Select between 1 and 100 Turbo run items');
      expect(admit).not.toHaveBeenCalled();
    },
  );
});

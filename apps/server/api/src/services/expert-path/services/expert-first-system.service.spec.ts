import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { OUTSIDE_CALLERS } from '@api/action-origin/youtube-app-only.testing';
import type { BrandMemoryService } from '@api/collections/brand-memory/services/brand-memory.service';
import type { ContentPlanItemsService } from '@api/collections/content-plan-items/services/content-plan-items.service';
import type { ContentPlansService } from '@api/collections/content-plans/services/content-plans.service';
import type { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import type { HarnessProfilesService } from '@api/collections/harness-profiles/services/harness-profiles.service';
import {
  MEMBER,
  ORG,
} from '@api/collections/post-groups/services/post-groups.world.testing';
import {
  BusinessLogicException,
  InsufficientCreditsException,
} from '@api/exceptions/business-logic.exception';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  BRAND,
  caller,
  createContentEngineWorld,
  OTHER_BRAND,
  REQUEST,
  writing,
} from '@api/services/content-engine/content-engine.world.testing';
import type { ContentPlannerService } from '@api/services/content-engine/content-planner.service';
import type { ExpertCorpusService } from '@api/services/expert-path/services/expert-corpus.service';
import { ExpertFirstSystemService } from '@api/services/expert-path/services/expert-first-system.service';
import { formatHarnessBrief } from '@api/services/harness/harness-brief.util';
import type { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import { ContentPlanItemStatus } from '@genfeedai/contracts';
import type { IContentPlanProvenance } from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { BadRequestException } from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const BRIEF = {
  evaluationCriteria: [],
  guardrails: [],
  metadata: { contentType: 'post', objective: 'engagement' },
  packs: [],
  providerHints: [],
  receipts: {
    harnessProfileId: 'profile-1',
  },
  sources: [],
  styleDirectives: ['Voice tone: Confident.'],
  systemDirectives: ['Big Domino — every piece ladders to this belief: X'],
};

describe('ExpertFirstSystemService', () => {
  let service: ExpertFirstSystemService;
  let credentialDelegate: { findMany: ReturnType<typeof vi.fn> };
  let brandDelegate: { findFirst: ReturnType<typeof vi.fn> };
  let brandMemoryService: {
    listTypedEntries: ReturnType<typeof vi.fn>;
    upsertTypedEntry: ReturnType<typeof vi.fn>;
  };
  let contentPlanItemsService: {
    getByIdOrFail: ReturnType<typeof vi.fn>;
    listByPlan: ReturnType<typeof vi.fn>;
    updateContent: ReturnType<typeof vi.fn>;
    updateStatus: ReturnType<typeof vi.fn>;
  };
  let contentPlannerService: { generatePlan: ReturnType<typeof vi.fn> };
  let contentPlansService: {
    getByIdOrFail: ReturnType<typeof vi.fn>;
    recordProvenance: ReturnType<typeof vi.fn>;
  };
  let creditsUtilsService: {
    checkOrganizationCreditsAvailable: ReturnType<typeof vi.fn>;
    deductCreditsFromOrganization: ReturnType<typeof vi.fn>;
    getOrganizationCreditsBalance: ReturnType<typeof vi.fn>;
    releaseReservation: ReturnType<typeof vi.fn>;
    reserveCredits: ReturnType<typeof vi.fn>;
    settleReservation: ReturnType<typeof vi.fn>;
  };
  let expertCorpusService: { summarize: ReturnType<typeof vi.fn> };
  let harnessGenerationService: { resolveTextBrief: ReturnType<typeof vi.fn> };
  let harnessProfilesService: { getActiveForBrand: ReturnType<typeof vi.fn> };
  let moduleRef: ModuleRef;
  let logger: LoggerService;

  beforeEach(() => {
    credentialDelegate = { findMany: vi.fn().mockResolvedValue([]) };
    brandDelegate = {
      findFirst: vi.fn().mockResolvedValue({
        agentConfig: { strategy: { platforms: ['linkedin'] } },
      }),
    };
    brandMemoryService = {
      listTypedEntries: vi.fn().mockResolvedValue([]),
      upsertTypedEntry: vi.fn().mockResolvedValue({ id: 'memory-1' }),
    };
    contentPlanItemsService = {
      getByIdOrFail: vi.fn(),
      listByPlan: vi.fn().mockResolvedValue([]),
      updateContent: vi.fn(),
      updateStatus: vi.fn(),
    };
    contentPlannerService = {
      generatePlan: vi.fn().mockResolvedValue({
        items: [{ id: 'item-1' }],
        plan: { id: 'plan-1' },
      }),
    };
    contentPlansService = {
      getByIdOrFail: vi.fn(),
      recordProvenance: vi
        .fn()
        .mockImplementation((_orgId, planId, provenance) =>
          Promise.resolve({ id: planId, provenance }),
        ),
    };
    creditsUtilsService = {
      checkOrganizationCreditsAvailable: vi.fn().mockResolvedValue(true),
      deductCreditsFromOrganization: vi.fn().mockResolvedValue(undefined),
      getOrganizationCreditsBalance: vi.fn().mockResolvedValue(0),
      releaseReservation: vi.fn().mockResolvedValue(undefined),
      reserveCredits: vi.fn().mockResolvedValue({ amount: 10, id: 'hold-1' }),
      settleReservation: vi.fn().mockResolvedValue(undefined),
    };
    expertCorpusService = {
      summarize: vi
        .fn()
        .mockResolvedValue({ readySourceIds: ['source-1'], sourceCount: 1 }),
    };
    harnessGenerationService = {
      resolveTextBrief: vi.fn().mockResolvedValue(BRIEF),
    };
    harnessProfilesService = {
      getActiveForBrand: vi.fn().mockResolvedValue({
        id: 'profile-1',
        label: 'Acme expert voice',
        positioning: { totalScore: 80 },
        thesis: { bigDomino: ['Process beats talent'] },
      }),
    };
    moduleRef = {} as unknown as ModuleRef;
    logger = createMockLogger();

    service = new ExpertFirstSystemService(
      asPrismaService({
        brand: brandDelegate,
        credential: credentialDelegate,
      }),
      brandMemoryService as unknown as BrandMemoryService,
      contentPlanItemsService as unknown as ContentPlanItemsService,
      contentPlannerService as unknown as ContentPlannerService,
      contentPlansService as unknown as ContentPlansService,
      creditsUtilsService as unknown as CreditsUtilsService,
      expertCorpusService as unknown as ExpertCorpusService,
      harnessGenerationService as unknown as HarnessGenerationService,
      harnessProfilesService as unknown as HarnessProfilesService,
      logger,
      moduleRef,
    );
  });

  describe('getReadiness', () => {
    it('reports missing positioning and corpus when neither is ready', async () => {
      harnessProfilesService.getActiveForBrand.mockResolvedValue(null);
      expertCorpusService.summarize.mockResolvedValue({
        readySourceIds: [],
        sourceCount: 0,
      });

      const readiness = await service.getReadiness('org-1', 'brand-1');

      expect(readiness.isReady).toBe(false);
      expect(readiness.missing).toEqual(['positioning', 'corpus']);
    });

    it('reports ready with no missing items when positioning and corpus are both present', async () => {
      const readiness = await service.getReadiness('org-1', 'brand-1');

      expect(readiness.isReady).toBe(true);
      expect(readiness.missing).toEqual([]);
      expect(readiness.creditCost).toBe(10);
    });

    it.each(OUTSIDE_CALLERS)(
      'leaves a connected YouTube channel out for %s',
      async (_, caller) => {
        credentialDelegate.findMany.mockResolvedValue([
          { platform: 'YOUTUBE' },
          { platform: 'TWITTER' },
        ]);
        const readiness = await runWithActionOrigin(caller, () =>
          service.getReadiness('org-1', 'brand-1'),
        );
        expect(readiness.platforms).toEqual(['twitter']);
      },
    );

    it('uses connected credential platforms and marks isUsingInterviewPlatforms false', async () => {
      credentialDelegate.findMany.mockResolvedValue([
        { platform: 'LINKEDIN' },
        { platform: 'TIKTOK' },
        { platform: 'LINKEDIN' },
      ]);

      const readiness = await service.getReadiness('org-1', 'brand-1');

      expect(readiness.isUsingInterviewPlatforms).toBe(false);
      expect(readiness.platforms.sort()).toEqual(['linkedin', 'tiktok']);
      expect(credentialDelegate.findMany).toHaveBeenCalledWith({
        select: { platform: true },
        where: {
          brandId: 'brand-1',
          isConnected: true,
          isDeleted: false,
          organizationId: 'org-1',
          platform: { not: 'GENFEED' },
        },
      });
    });

    it('falls back to the interview platforms and marks isUsingInterviewPlatforms true when nothing is connected', async () => {
      credentialDelegate.findMany.mockResolvedValue([]);
      brandDelegate.findFirst.mockResolvedValue({
        agentConfig: { strategy: { platforms: ['youtube', 'instagram'] } },
      });

      const readiness = await service.getReadiness('org-1', 'brand-1');

      expect(readiness.isUsingInterviewPlatforms).toBe(true);
      expect(readiness.platforms).toEqual(['youtube', 'instagram']);
    });
  });

  describe('generate', () => {
    it('returns the existing plan without charging again after a timed-out success', async () => {
      brandMemoryService.listTypedEntries.mockResolvedValue([
        {
          content: 'generated',
          metadata: { planId: 'plan-1', status: 'generated' },
          type: 'expert-path.first-system',
        },
      ]);
      contentPlansService.getByIdOrFail.mockResolvedValue({
        id: 'plan-1',
        provenance: {
          connectToSchedulePlatforms: ['linkedin'],
          corpusSourceIds: ['source-1'],
          harnessProfileId: 'profile-1',
          knowledgeReceipts: [],
          source: 'expert-first-system',
        },
      });
      contentPlanItemsService.listByPlan.mockResolvedValue([{ id: 'item-1' }]);

      const result = await service.generate({
        brandId: 'brand-1',
        organizationId: 'org-1',
        userId: 'user-1',
      });

      expect(String(result.plan.id)).toBe('plan-1');
      expect(result.provenance.harnessProfileId).toBe('profile-1');
      expect(contentPlannerService.generatePlan).not.toHaveBeenCalled();
      expect(creditsUtilsService.reserveCredits).not.toHaveBeenCalled();
    });

    it('rejects with BadRequestException when the first system is not ready', async () => {
      harnessProfilesService.getActiveForBrand.mockResolvedValue(null);

      await expect(
        service.generate({
          brandId: 'brand-1',
          organizationId: 'org-1',
          userId: 'user-1',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(contentPlannerService.generatePlan).not.toHaveBeenCalled();
      expect(creditsUtilsService.reserveCredits).not.toHaveBeenCalled();
    });

    it('rejects with InsufficientCreditsException without calling the planner when the hold is refused', async () => {
      creditsUtilsService.reserveCredits.mockRejectedValue(
        new BusinessLogicException(
          'Insufficient organization credits',
          {},
          'INSUFFICIENT_CREDITS',
        ),
      );
      creditsUtilsService.getOrganizationCreditsBalance.mockResolvedValue(2);

      await expect(
        service.generate({
          brandId: 'brand-1',
          organizationId: 'org-1',
          userId: 'user-1',
        }),
      ).rejects.toBeInstanceOf(InsufficientCreditsException);

      expect(contentPlannerService.generatePlan).not.toHaveBeenCalled();
      expect(creditsUtilsService.settleReservation).not.toHaveBeenCalled();
    });

    it('builds the brief with BRAND_TRUTH knowledge, plans 7 items, deducts credits after the plan exists, and records success', async () => {
      const result = await service.generate({
        brandId: 'brand-1',
        organizationId: 'org-1',
        userId: 'user-1',
      });

      expect(harnessGenerationService.resolveTextBrief).toHaveBeenCalledWith(
        expect.objectContaining({
          brandId: 'brand-1',
          knowledgeSelection: { purposes: ['BRAND_TRUTH'] },
          organizationId: 'org-1',
        }),
      );

      expect(contentPlannerService.generatePlan).toHaveBeenCalledWith(
        'org-1',
        'brand-1',
        'user-1',
        expect.objectContaining({
          itemCount: 7,
          platforms: ['linkedin'],
        }),
      );
      const plannerCall = contentPlannerService.generatePlan.mock.calls[0][3];
      expect(plannerCall.additionalInstructions).toContain(
        formatHarnessBrief(BRIEF as never),
      );

      expect(contentPlansService.recordProvenance).toHaveBeenCalledWith(
        'org-1',
        'plan-1',
        expect.objectContaining({
          // Nothing is connected in this fixture, so the plan is built for the
          // interview platforms and marked "connect to schedule".
          connectToSchedulePlatforms: ['linkedin'],
          corpusSourceIds: ['source-1'],
          harnessProfileId: 'profile-1',
          source: 'expert-first-system',
        }),
      );

      // The plan's price is held first and settled only once the plan exists.
      expect(
        creditsUtilsService.reserveCredits.mock.invocationCallOrder[0],
      ).toBeLessThan(
        contentPlannerService.generatePlan.mock.invocationCallOrder[0],
      );
      expect(
        creditsUtilsService.settleReservation.mock.invocationCallOrder[0],
      ).toBeGreaterThan(
        contentPlannerService.generatePlan.mock.invocationCallOrder[0],
      );
      expect(creditsUtilsService.settleReservation).toHaveBeenCalledWith(
        expect.objectContaining({
          actualAmount: 10,
          organizationId: 'org-1',
          reservationId: 'hold-1',
        }),
      );

      expect(brandMemoryService.upsertTypedEntry).toHaveBeenCalledWith(
        'org-1',
        'brand-1',
        expect.objectContaining({
          content: 'generated',
          metadata: expect.objectContaining({
            planId: 'plan-1',
            status: 'generated',
          }),
          type: 'expert-path.first-system',
        }),
      );

      expect(result.plan).toEqual({
        id: 'plan-1',
        provenance: expect.anything(),
      });
    });

    it('names the default packs in the result and the provenance when the brand rules could not be read', async () => {
      harnessGenerationService.resolveTextBrief.mockResolvedValueOnce({
        ...BRIEF,
        receipts: { brandOs: 'none', fallback: 'default_packs' },
      });

      const result = await service.generate({
        brandId: 'brand-1',
        organizationId: 'org-1',
        userId: 'user-1',
      });

      expect(result.notice).toContain("Genfeed's default style");
      expect(contentPlansService.recordProvenance).toHaveBeenCalledWith(
        'org-1',
        'plan-1',
        expect.objectContaining({ briefFallback: 'default_packs' }),
      );
    });

    it('leaves the result and provenance unmarked when the brand rules applied', async () => {
      const result = await service.generate({
        brandId: 'brand-1',
        organizationId: 'org-1',
        userId: 'user-1',
      });

      expect(result.notice).toBeUndefined();
      expect(contentPlansService.recordProvenance).toHaveBeenCalledWith(
        'org-1',
        'plan-1',
        expect.not.objectContaining({ briefFallback: expect.anything() }),
      );
    });

    it('records connectToSchedulePlatforms only when using interview platforms', async () => {
      credentialDelegate.findMany.mockResolvedValue([]);
      brandDelegate.findFirst.mockResolvedValue({
        agentConfig: { strategy: { platforms: ['youtube'] } },
      });

      await service.generate({
        brandId: 'brand-1',
        organizationId: 'org-1',
        userId: 'user-1',
      });

      expect(contentPlansService.recordProvenance).toHaveBeenCalledWith(
        'org-1',
        'plan-1',
        expect.objectContaining({
          connectToSchedulePlatforms: ['youtube'],
        }),
      );
    });

    it('writes a failed record with the error and does not deduct credits when plan building throws', async () => {
      contentPlannerService.generatePlan.mockRejectedValue(
        new Error('planner unavailable'),
      );

      await expect(
        service.generate({
          brandId: 'brand-1',
          organizationId: 'org-1',
          userId: 'user-1',
        }),
      ).rejects.toThrow('planner unavailable');

      expect(creditsUtilsService.settleReservation).not.toHaveBeenCalled();
      expect(creditsUtilsService.releaseReservation).toHaveBeenCalledWith({
        organizationId: 'org-1',
        reservationId: 'hold-1',
      });
      expect(brandMemoryService.upsertTypedEntry).toHaveBeenCalledWith(
        'org-1',
        'brand-1',
        expect.objectContaining({
          content: 'failed',
          metadata: expect.objectContaining({
            error: 'planner unavailable',
            status: 'failed',
          }),
          type: 'expert-path.first-system',
        }),
      );
    });
  });

  describe('applyItemAction', () => {
    /** A saved plan of the Expert Path with two waiting items. */
    async function openPlan(source = 'expert-first-system') {
      const world = createContentEngineWorld();
      world.providers.plan = [writing('cash flow'), writing('hiring')];
      await world.controller.generatePlan(REQUEST, caller(), BRAND, {
        periodEnd: '2026-07-13T00:00:00.000Z',
        periodStart: '2026-07-06T00:00:00.000Z',
      });
      const planId = String(world.rows('contentPlan').at(-1)?.id);
      await world.plans.recordProvenance(ORG, planId, {
        source,
      } as IContentPlanProvenance);
      const [item] = await world.items.listByPlan(ORG, planId);
      const reviews = new ExpertFirstSystemService(
        world.prisma,
        brandMemoryService as unknown as BrandMemoryService,
        world.items,
        world.planner,
        world.plans,
        creditsUtilsService as unknown as CreditsUtilsService,
        expertCorpusService as unknown as ExpertCorpusService,
        harnessGenerationService as unknown as HarnessGenerationService,
        harnessProfilesService as unknown as HarnessProfilesService,
        logger,
        { get: () => world.runner } as unknown as ModuleRef,
      );
      const review = (
        params: Partial<Parameters<typeof reviews.applyItemAction>[0]>,
      ) =>
        reviews.applyItemAction({
          action: 'approve',
          brandId: BRAND,
          itemId: String(item.id),
          organizationId: ORG,
          planId,
          userId: MEMBER,
          ...params,
        });
      const statuses = async () =>
        (await world.items.listByPlan(ORG, planId)).map(({ status }) => status);
      return { item, planId, review, statuses, world };
    }
    const { COMPLETED, PENDING, SKIPPED } = ContentPlanItemStatus;

    it('writes the post of an approved item and leaves the rest waiting', async () => {
      const { item, planId, review, statuses, world } = await openPlan();

      expect((await review({})).item).toMatchObject({
        id: item.id,
        status: COMPLETED,
      });

      expect(await statuses()).toEqual([COMPLETED, PENDING]);
      expect(world.rows('post')).toMatchObject([
        { description: 'Post about cash flow' },
      ]);
      expect((await world.plans.getByIdOrFail(ORG, planId)).executedCount).toBe(
        1,
      );
    });

    it('saves an edit without running the item', async () => {
      const { review, statuses, world } = await openPlan();

      expect(
        (
          await review({
            action: 'edit',
            prompt: 'New prompt',
            topic: 'New topic',
          })
        ).item,
      ).toMatchObject({ prompt: 'New prompt', topic: 'New topic' });

      expect(await statuses()).toEqual([PENDING, PENDING]);
      expect(world.written).toEqual([]);
    });

    it('skips a rejected item', async () => {
      const { review, statuses, world } = await openPlan();

      await review({ action: 'reject' });

      expect(await statuses()).toEqual([SKIPPED, PENDING]);
      expect(world.written).toEqual([]);
      await expect(review({})).rejects.toBeInstanceOf(BadRequestException);
    });

    it('needs a topic or a prompt to edit', async () => {
      const { review } = await openPlan();

      await expect(review({ action: 'edit' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('refuses plans the Expert Path did not make', async () => {
      const { review, statuses } = await openPlan('some-other-source');

      await expect(review({})).rejects.toBeInstanceOf(BadRequestException);
      expect(await statuses()).toEqual([PENDING, PENDING]);
    });

    it.each(['another plan', 'another brand'])(
      'does not find an item of %s',
      async (what) => {
        const { review, world } = await openPlan();
        const foreign =
          what === 'another brand'
            ? { brandId: OTHER_BRAND }
            : {
                itemId: String(
                  world.seed('contentPlanItem', {
                    organizationId: ORG,
                    planId: 'plan-other',
                  }).id,
                ),
              };

        await expect(review(foreign)).rejects.toBeInstanceOf(NotFoundException);
        expect(world.written).toEqual([]);
      },
    );
  });

  describe('getCurrentPlan', () => {
    it('returns null when there is no recorded plan', async () => {
      brandMemoryService.listTypedEntries.mockResolvedValue([]);

      await expect(
        service.getCurrentPlan('org-1', 'brand-1'),
      ).resolves.toBeNull();
      expect(contentPlansService.getByIdOrFail).not.toHaveBeenCalled();
    });

    it('returns null when the recorded plan was deleted', async () => {
      brandMemoryService.listTypedEntries.mockResolvedValue([
        {
          content: 'generated',
          metadata: { planId: 'plan-1', status: 'generated' },
          type: 'expert-path.first-system',
        },
      ]);
      contentPlansService.getByIdOrFail.mockRejectedValue(
        new NotFoundException('ContentPlan', 'plan-1'),
      );

      await expect(
        service.getCurrentPlan('org-1', 'brand-1'),
      ).resolves.toBeNull();
    });

    it('returns the plan and items when the recorded plan still exists', async () => {
      brandMemoryService.listTypedEntries.mockResolvedValue([
        {
          content: 'generated',
          metadata: { planId: 'plan-1', status: 'generated' },
          type: 'expert-path.first-system',
        },
      ]);
      contentPlansService.getByIdOrFail.mockResolvedValue({ id: 'plan-1' });
      contentPlanItemsService.listByPlan.mockResolvedValue([{ id: 'item-1' }]);

      await expect(service.getCurrentPlan('org-1', 'brand-1')).resolves.toEqual(
        {
          items: [{ id: 'item-1' }],
          plan: { id: 'plan-1' },
        },
      );
    });
  });
});

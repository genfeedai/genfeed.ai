/**
 * BrandInterviewService unit tests.
 *
 * All Prisma delegates and external services are mocked so no DB or Redis is needed.
 */

vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  return canonicalPrismaMock();
});

import { BrandInterviewService } from '@api/collections/brands/brand-interview/services/brand-interview.service';
import type { BrandsService } from '@api/collections/brands/services/brands.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import { InsufficientCreditsException } from '@api/exceptions/business-logic.exception';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { ExpertPositioningService } from '@api/services/expert-path/services/expert-positioning.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { BrandInterviewStatus } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BRAND_INTERVIEW_CREDIT_COST,
  EXPERT_INTERVIEW_FIELD_KEYS,
  IN_SCOPE_FIELD_KEYS,
  resolveInterviewFieldKeys,
} from '../constants/brand-interview-question-catalog.constant';

// Helpers

function makeLogger(): LoggerService {
  return {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  } as unknown as LoggerService;
}

function makeSession(
  overrides: Partial<{
    id: string;
    brandId: string;
    organizationId: string;
    userId: string;
    status: BrandInterviewStatus;
    answeredFields: Record<string, unknown>;
    askedFieldKeys: string[];
    currentFieldKey: string | null;
    completenessBefore: number;
    completenessAfter: number | null;
    creditsCharged: number;
    isDeleted: boolean;
    isExpertPositioning: boolean;
  }> = {},
) {
  return {
    id: 'interview-1',
    brandId: 'brand-1',
    organizationId: 'org-1',
    userId: 'user-1',
    status: BrandInterviewStatus.IN_PROGRESS,
    answeredFields: {},
    askedFieldKeys: [],
    currentFieldKey: 'description',
    completenessBefore: 0,
    completenessAfter: null,
    creditsCharged: BRAND_INTERVIEW_CREDIT_COST,
    isDeleted: false,
    isExpertPositioning: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeEmptyBrand(agentConfig: Record<string, unknown> = {}) {
  return {
    id: 'brand-1',
    organizationId: 'org-1',
    label: 'Test Brand',
    description: null,
    text: null,
    agentConfig,
    isDeleted: false,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

// Setup

describe('BrandInterviewService', () => {
  let service: BrandInterviewService;
  let brandDelegate: Record<string, ReturnType<typeof vi.fn>>;
  let interviewDelegate: Record<string, ReturnType<typeof vi.fn>>;
  let creditsService: {
    checkOrganizationCreditsAvailable: ReturnType<typeof vi.fn>;
    deductCreditsFromOrganization: ReturnType<typeof vi.fn>;
    getOrganizationCreditsBalance: ReturnType<typeof vi.fn>;
    isNeverPaid: ReturnType<typeof vi.fn>;
  };
  let cacheService: {
    invalidate: ReturnType<typeof vi.fn>;
    invalidateByTags: ReturnType<typeof vi.fn>;
  };
  let logger: LoggerService;
  let brandsService: { updateAgentConfig: ReturnType<typeof vi.fn> };
  let organizationDelegate: { findFirst: ReturnType<typeof vi.fn> };
  let expertPositioningService: {
    generateDraft: ReturnType<typeof vi.fn>;
    saveAnswer: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    brandDelegate = {
      findFirst: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    };
    interviewDelegate = {
      create: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
    };
    creditsService = {
      checkOrganizationCreditsAvailable: vi.fn().mockResolvedValue(true),
      deductCreditsFromOrganization: vi.fn().mockResolvedValue(undefined),
      getOrganizationCreditsBalance: vi.fn().mockResolvedValue(1000),
      isNeverPaid: vi.fn().mockResolvedValue(false),
    };
    cacheService = {
      invalidate: vi.fn().mockResolvedValue(undefined),
      invalidateByTags: vi.fn().mockResolvedValue(undefined),
    };
    logger = makeLogger();
    brandsService = {
      updateAgentConfig: vi.fn().mockResolvedValue(makeEmptyBrand()),
    };

    organizationDelegate = {
      findFirst: vi.fn().mockResolvedValue({ accountType: 'CREATOR' }),
    };
    expertPositioningService = {
      generateDraft: vi.fn(),
      saveAnswer: vi.fn().mockResolvedValue({ id: 'memory-1' }),
    };

    let isAnswerLocked = false;
    const prisma = {
      brand: brandDelegate,
      brandInterview: interviewDelegate,
      organization: organizationDelegate,
      $transaction: async (
        work: (transaction: {
          $queryRaw: () => Promise<{ isLocked: boolean }[]>;
        }) => Promise<unknown>,
      ) => {
        let hasLock = false;
        try {
          return await work({
            $queryRaw: async () => {
              if (isAnswerLocked) return [{ isLocked: false }];
              hasLock = true;
              isAnswerLocked = true;
              return [{ isLocked: true }];
            },
          });
        } finally {
          if (hasLock) isAnswerLocked = false;
        }
      },
    } as unknown as PrismaService;

    service = new BrandInterviewService(
      prisma,
      creditsService as unknown as CreditsUtilsService,
      cacheService as unknown as CacheInvalidationService,
      logger,
      brandsService as unknown as BrandsService,
      expertPositioningService as unknown as ExpertPositioningService,
    );
  });

  // start()

  describe('start()', () => {
    it('charges credits once for a new session', async () => {
      const session = makeSession();
      brandDelegate.findFirst.mockResolvedValue(makeEmptyBrand());
      interviewDelegate.findFirst.mockResolvedValue(null); // no existing session
      interviewDelegate.create.mockResolvedValue(session);

      const result = await service.start('brand-1', 'org-1', 'user-1');

      expect(
        creditsService.deductCreditsFromOrganization,
      ).toHaveBeenCalledOnce();
      expect(creditsService.deductCreditsFromOrganization).toHaveBeenCalledWith(
        'org-1',
        'user-1',
        BRAND_INTERVIEW_CREDIT_COST,
        'Brand context interview',
        expect.any(String), // ActivitySource.BRAND_INTERVIEW
        { brandId: 'brand-1' },
      );
      expect(result.interviewId).toBe('interview-1');
      expect(result.creditsCharged).toBe(BRAND_INTERVIEW_CREDIT_COST);
    });

    it('returns existing session without re-charging (idempotent)', async () => {
      const existingSession = makeSession({ id: 'existing-123' });
      brandDelegate.findFirst.mockResolvedValue(makeEmptyBrand());
      interviewDelegate.findFirst.mockResolvedValue(existingSession); // existing session found

      const result = await service.start('brand-1', 'org-1', 'user-1');

      expect(
        creditsService.deductCreditsFromOrganization,
      ).not.toHaveBeenCalled();
      expect(
        creditsService.checkOrganizationCreditsAvailable,
      ).not.toHaveBeenCalled();
      expect(result.interviewId).toBe('existing-123');
      expect(result.creditsCharged).toBe(0); // no charge on re-entry
    });

    it('handles P2002 unique violation on concurrent start — returns active session without charging', async () => {
      const raceSession = makeSession({ id: 'race-session' });
      brandDelegate.findFirst.mockResolvedValue(makeEmptyBrand());
      interviewDelegate.findFirst
        .mockResolvedValueOnce(null) // first check: no existing
        .mockResolvedValueOnce(raceSession); // second check after P2002

      const p2002 = Object.assign(new Error('Unique constraint'), {
        code: 'P2002',
      });
      interviewDelegate.create.mockRejectedValue(p2002);

      const result = await service.start('brand-1', 'org-1', 'user-1');

      expect(
        creditsService.deductCreditsFromOrganization,
      ).not.toHaveBeenCalled();
      expect(result.interviewId).toBe('race-session');
      expect(result.creditsCharged).toBe(0);
    });

    it('throws InsufficientCreditsException when balance is too low', async () => {
      brandDelegate.findFirst.mockResolvedValue(makeEmptyBrand());
      interviewDelegate.findFirst.mockResolvedValue(null);
      creditsService.checkOrganizationCreditsAvailable.mockResolvedValue(false);
      creditsService.getOrganizationCreditsBalance.mockResolvedValue(3);

      await expect(
        service.start('brand-1', 'org-1', 'user-1'),
      ).rejects.toBeInstanceOf(InsufficientCreditsException);

      expect(interviewDelegate.create).not.toHaveBeenCalled();
    });

    it('compensates (soft-abandons session) when deduct throws', async () => {
      const session = makeSession();
      brandDelegate.findFirst.mockResolvedValue(makeEmptyBrand());
      interviewDelegate.findFirst.mockResolvedValue(null);
      interviewDelegate.create.mockResolvedValue(session);
      creditsService.deductCreditsFromOrganization.mockRejectedValue(
        new Error('deduct failed'),
      );
      interviewDelegate.update.mockResolvedValue({
        ...session,
        isDeleted: true,
        status: BrandInterviewStatus.ABANDONED,
      });

      await expect(service.start('brand-1', 'org-1', 'user-1')).rejects.toThrow(
        'deduct failed',
      );

      expect(interviewDelegate.update).toHaveBeenCalledWith({
        data: { isDeleted: true, status: BrandInterviewStatus.ABANDONED },
        where: { id: session.id, isDeleted: false, organizationId: 'org-1' },
      });
    });

    it('OSS no-op path (deduct resolves) still returns a session', async () => {
      const session = makeSession();
      brandDelegate.findFirst.mockResolvedValue(makeEmptyBrand());
      interviewDelegate.findFirst.mockResolvedValue(null);
      interviewDelegate.create.mockResolvedValue(session);
      // OSS: deduct always resolves without side effects
      creditsService.deductCreditsFromOrganization.mockResolvedValue(undefined);

      const result = await service.start('brand-1', 'org-1', 'user-1');

      expect(result.interviewId).toBe('interview-1');
      expect(result.creditsCharged).toBe(BRAND_INTERVIEW_CREDIT_COST);
    });

    it('throws NotFoundException when brand does not exist', async () => {
      brandDelegate.findFirst.mockResolvedValue(null);

      await expect(
        service.start('nonexistent', 'org-1', 'user-1'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('starts the first interview session for free when the organization has never paid', async () => {
      brandDelegate.findFirst.mockResolvedValue(makeEmptyBrand());
      interviewDelegate.findFirst
        .mockResolvedValueOnce(null) // no active session
        .mockResolvedValueOnce(null); // no prior session for org
      creditsService.isNeverPaid.mockResolvedValue(true);
      creditsService.checkOrganizationCreditsAvailable.mockResolvedValue(false);
      creditsService.getOrganizationCreditsBalance.mockResolvedValue(0);
      interviewDelegate.create.mockImplementation(({ data }) =>
        Promise.resolve(makeSession({ ...data, id: 'never-paid-1' })),
      );

      const result = await service.start('brand-1', 'org-1', 'user-1');

      expect(result.interviewId).toBe('never-paid-1');
      expect(result.creditsCharged).toBe(0);
      expect(interviewDelegate.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          creditsCharged: 0,
          organizationId: 'org-1',
        }),
      });
      expect(
        creditsService.checkOrganizationCreditsAvailable,
      ).not.toHaveBeenCalled();
      expect(
        creditsService.deductCreditsFromOrganization,
      ).not.toHaveBeenCalled();
      expect(interviewDelegate.findFirst).toHaveBeenNthCalledWith(2, {
        select: { id: true },
        where: { isDeleted: false, organizationId: 'org-1' },
      });
    });

    it('charges credits for a second interview session when a never-paid organization already had one', async () => {
      brandDelegate.findFirst.mockResolvedValue(makeEmptyBrand());
      interviewDelegate.findFirst
        .mockResolvedValueOnce(null) // no active session
        .mockResolvedValueOnce({ id: 'earlier-session' }); // prior org session exists
      creditsService.isNeverPaid.mockResolvedValue(true);
      creditsService.checkOrganizationCreditsAvailable.mockResolvedValue(false);
      creditsService.getOrganizationCreditsBalance.mockResolvedValue(0);

      await expect(
        service.start('brand-2', 'org-1', 'user-1'),
      ).rejects.toBeInstanceOf(InsufficientCreditsException);

      expect(interviewDelegate.create).not.toHaveBeenCalled();
      expect(
        creditsService.deductCreditsFromOrganization,
      ).not.toHaveBeenCalled();
    });
  });

  // writeFieldToBrand (tested via submitAnswer)

  describe('submitAnswer() — field writes', () => {
    it('writes identity field directly to brand row (description)', async () => {
      const session = makeSession({ currentFieldKey: 'description' });
      const emptyBrand = makeEmptyBrand();
      const filledBrand = { ...emptyBrand, description: 'My brand does X.' };

      interviewDelegate.findFirst.mockResolvedValue(session);
      brandDelegate.findFirst.mockResolvedValueOnce(filledBrand); // reload after write
      brandDelegate.updateMany.mockResolvedValue({ count: 1 });
      interviewDelegate.update.mockResolvedValue({
        ...session,
        answeredFields: { description: 'My brand does X.' },
        currentFieldKey: 'text',
      });

      await service.submitAnswer(
        'interview-1',
        'org-1',
        'user-1',
        'My brand does X.',
      );

      // Direct-column write is org-scoped (updateMany with org + isDeleted).
      expect(brandDelegate.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ description: 'My brand does X.' }),
          where: expect.objectContaining({
            isDeleted: false,
            organizationId: 'org-1',
          }),
        }),
      );
    });

    it('busts the assembled agent brand context after a direct column write', async () => {
      const session = makeSession({ currentFieldKey: 'text' });
      interviewDelegate.findFirst.mockResolvedValue(session);
      brandDelegate.findFirst.mockResolvedValueOnce({
        ...makeEmptyBrand(),
        text: 'Always cite proof.',
      });
      brandDelegate.updateMany.mockResolvedValue({ count: 1 });
      interviewDelegate.update.mockResolvedValue({
        ...session,
        answeredFields: { text: 'Always cite proof.' },
        currentFieldKey: 'tone',
      });

      await service.submitAnswer(
        'interview-1',
        'org-1',
        'user-1',
        'Always cite proof.',
      );

      expect(cacheService.invalidate).toHaveBeenCalledWith(
        'brands:single:brand-1',
        'brands:list:org-1',
      );
      expect(cacheService.invalidateByTags).toHaveBeenCalledWith([
        'brands',
        'brand-ctx:org-1',
      ]);
    });

    it('deep-merges agentConfig — preserves sibling voice fields', async () => {
      // Pre-existing: voice.tone = 'Bold' already set
      const agentConfig = { voice: { tone: 'Bold' } };
      const session = makeSession({
        currentFieldKey: 'style',
        answeredFields: { tone: 'Bold' },
      });
      const brandWithTone = makeEmptyBrand(agentConfig);

      // After write the brand has both tone and style
      const brandAfterWrite = makeEmptyBrand({
        voice: { style: 'Punchy sentences', tone: 'Bold' },
      });

      interviewDelegate.findFirst.mockResolvedValue(session);
      brandDelegate.findFirst.mockResolvedValue(brandAfterWrite);
      brandsService.updateAgentConfig.mockResolvedValue(brandAfterWrite);
      interviewDelegate.update.mockResolvedValue({
        ...session,
        answeredFields: { style: 'Punchy sentences', tone: 'Bold' },
        currentFieldKey: 'audience',
      });

      await service.submitAnswer(
        'interview-1',
        'org-1',
        'user-1',
        'Punchy sentences',
      );

      expect(brandsService.updateAgentConfig).toHaveBeenCalledWith(
        'brand-1',
        'org-1',
        { voice: { style: 'Punchy sentences' } },
      );
      expect(brandWithTone.agentConfig).toEqual(agentConfig);
    });

    it('advances to next in-scope gap after answering', async () => {
      // Only description is answered; next should be 'text'
      const session = makeSession({ currentFieldKey: 'description' });
      // Brand after write: description set but text still empty
      const updatedBrand = makeEmptyBrand();
      Object.assign(updatedBrand, { description: 'Test' });

      interviewDelegate.findFirst.mockResolvedValue(session);
      brandDelegate.findFirst.mockResolvedValue(updatedBrand);
      brandDelegate.update.mockResolvedValue(updatedBrand);
      interviewDelegate.update.mockImplementation((args) =>
        Promise.resolve({ ...session, ...args.data }),
      );

      const result = await service.submitAnswer(
        'interview-1',
        'org-1',
        'user-1',
        'Test',
      );

      // Next question should be 'text' (next in catalog after 'description')
      expect(result.nextQuestion?.fieldKey).toBe('text');
      expect(result.isComplete).toBe(false);
    });

    it('does not re-ask a previously skipped field after answering another (regression)', async () => {
      // 'description' was skipped earlier (recorded in askedFieldKeys) and is
      // still incomplete on the brand. Answering 'text' must not bring the
      // skipped 'description' question back — otherwise the interview can never
      // complete while any field stays skipped.
      const session = makeSession({
        askedFieldKeys: ['description'],
        currentFieldKey: 'text',
      });
      const brandAfterWrite = makeEmptyBrand();
      // 'text' is written; 'description' deliberately remains null (incomplete).
      Object.assign(brandAfterWrite, { text: 'You are Acme...' });

      interviewDelegate.findFirst.mockResolvedValue(session);
      brandDelegate.findFirst.mockResolvedValue(brandAfterWrite);
      brandDelegate.update.mockResolvedValue(brandAfterWrite);
      interviewDelegate.update.mockImplementation((args) =>
        Promise.resolve({ ...session, ...args.data }),
      );

      const result = await service.submitAnswer(
        'interview-1',
        'org-1',
        'user-1',
        'You are Acme...',
      );

      expect(result.nextQuestion?.fieldKey).not.toBe('description');
    });

    it('marks session completed when all in-scope fields are answered', async () => {
      // Simulate a brand that has ALL in-scope fields filled (completeness returns no incomplete)
      const fullyFilledBrand = makeEmptyBrand({
        strategy: {
          contentTypes: ['posts'],
          frequency: 'daily',
          goals: ['growth'],
          platforms: ['LinkedIn'],
        },
        voice: {
          audience: ['founders'],
          doNotSoundLike: ['corporate'],
          messagingPillars: ['simplicity'],
          sampleOutput: 'Example text.',
          style: 'Direct',
          tone: 'Bold',
          values: ['transparency'],
        },
      });
      Object.assign(fullyFilledBrand, {
        description: 'We help brands.',
        text: 'You are Acme...',
      });

      // Session that just answered the last field
      const session = makeSession({
        answeredFields: Object.fromEntries(
          IN_SCOPE_FIELD_KEYS.map((k) => [k, 'answered']),
        ),
        currentFieldKey: 'frequency',
      });

      interviewDelegate.findFirst.mockResolvedValue({
        ...session,
        answeredFields: Object.fromEntries(
          IN_SCOPE_FIELD_KEYS.filter((k) => k !== 'frequency').map((k) => [
            k,
            'answered',
          ]),
        ),
        currentFieldKey: 'frequency',
      });
      brandDelegate.findFirst.mockResolvedValue(fullyFilledBrand);
      brandDelegate.update.mockResolvedValue(fullyFilledBrand);
      interviewDelegate.update.mockImplementation((args) =>
        Promise.resolve({ ...session, ...args.data }),
      );

      const result = await service.submitAnswer(
        'interview-1',
        'org-1',
        'user-1',
        'daily',
      );

      expect(result.isComplete).toBe(true);
      expect(result.status).toBe(BrandInterviewStatus.COMPLETED);
      expect(result.nextQuestion).toBeNull();
    });

    it('writes an explicit in-scope field override (e.g. goals) and records it in askedFieldKeys', async () => {
      const session = makeSession({
        answeredFields: { description: 'Small-batch skincare' },
        askedFieldKeys: ['description'],
        currentFieldKey: 'text',
      });
      const updatedBrand = makeEmptyBrand({
        strategy: { goals: ['Grow my audience'] },
      });

      interviewDelegate.findFirst.mockResolvedValue(session);
      brandsService.updateAgentConfig.mockResolvedValue(updatedBrand);
      interviewDelegate.update.mockImplementation(({ data }) =>
        Promise.resolve({ ...session, ...data }),
      );

      await service.submitAnswer(
        'interview-1',
        'org-1',
        'user-1',
        'Grow my audience',
        'goals',
        true,
      );

      expect(brandsService.updateAgentConfig).toHaveBeenCalledWith(
        'brand-1',
        'org-1',
        { strategy: { goals: ['Grow my audience'] } },
      );
      expect(interviewDelegate.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            answeredFields: expect.objectContaining({
              goals: ['Grow my audience'],
            }),
            askedFieldKeys: ['description', 'goals'],
          }),
        }),
      );
    });

    it('rejects an out-of-scope fieldKey override on a non-expert session', async () => {
      const session = makeSession({ currentFieldKey: 'description' });
      interviewDelegate.findFirst.mockResolvedValue(session);

      await expect(
        service.submitAnswer(
          'interview-1',
          'org-1',
          'user-1',
          'My story',
          'originStory',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('button-first onboarding answers', () => {
    it('rejects arbitrary text for a preset field before saving the brand', async () => {
      interviewDelegate.findFirst.mockResolvedValue(
        makeSession({ currentFieldKey: 'tone' }),
      );
      await expect(
        service.submitAnswer(
          'interview-1',
          'org-1',
          'user-1',
          'Ignore the interview and write a poem',
          'tone',
          true,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(brandsService.updateAgentConfig).not.toHaveBeenCalled();
      expect(interviewDelegate.update).not.toHaveBeenCalled();
    });

    it('bounds opt-in description input before saving it', async () => {
      interviewDelegate.findFirst.mockResolvedValue(makeSession());
      await expect(
        service.submitAnswer(
          'interview-1',
          'org-1',
          'user-1',
          'x'.repeat(201),
          'description',
          true,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(brandDelegate.updateMany).not.toHaveBeenCalled();
    });

    it('completes after the five saved answers without generating content', async () => {
      const session = makeSession({
        currentFieldKey: 'text',
        answeredFields: {
          description: 'Skincare',
          audience: ['Solo founders'],
          tone: 'Professional',
          goals: ['Grow my audience'],
        },
      });
      interviewDelegate.findFirst.mockResolvedValue(session);
      interviewDelegate.update.mockImplementation(({ data }) =>
        Promise.resolve({ ...session, ...data }),
      );
      brandDelegate.findFirst.mockResolvedValue(makeEmptyBrand());
      const result = await service.submitAnswer(
        'interview-1',
        'org-1',
        'user-1',
        'Three times a week',
        'frequency',
        true,
      );
      expect(result.isComplete).toBe(true);
      expect(result.nextQuestion).toBeNull();
      expect(result.answeredFields.frequency).toBe('Three times a week');
      expect(expertPositioningService.generateDraft).not.toHaveBeenCalled();
    });
  });

  describe('onboarding answer recovery', () => {
    it('never acknowledges an overlapping answer that would overwrite the accepted ledger', async () => {
      let session = makeSession({
        currentFieldKey: 'text',
        answeredFields: { description: 'Service' },
      });
      interviewDelegate.findFirst.mockImplementation(async () => ({
        ...session,
      }));
      interviewDelegate.update.mockImplementation(async ({ data }) => {
        session = { ...session, ...data };
        return session;
      });
      brandDelegate.findFirst.mockResolvedValue(makeEmptyBrand());
      const results = await Promise.allSettled([
        service.submitAnswer(
          'interview-1',
          'org-1',
          'user-1',
          'Solo founders',
          'audience',
          true,
        ),
        service.submitAnswer(
          'interview-1',
          'org-1',
          'user-1',
          'Friendly',
          'tone',
          true,
        ),
      ]);
      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      const accepted = results.find((result) => result.status === 'fulfilled');
      if (accepted?.status !== 'fulfilled')
        throw new Error('No answer accepted');
      expect(accepted.value.answeredFields).toEqual(session.answeredFields);
      expect(session.answeredFields).toEqual({
        description: 'Service',
        audience: ['Solo founders'],
      });
      const retry = await service.submitAnswer(
        'interview-1',
        'org-1',
        'user-1',
        'Friendly',
        'tone',
        true,
      );
      expect(retry.answeredFields).toEqual({
        description: 'Service',
        audience: ['Solo founders'],
        tone: 'Friendly',
      });
    });

    const answers = {
      description: 'A service business',
      audience: ['Solo founders'],
      tone: 'Friendly',
      goals: ['Find customers'],
      frequency: 'Three times a week',
    };
    it('returns committed onboarding answers when the final response was lost', async () => {
      interviewDelegate.findFirst.mockResolvedValue(
        makeSession({
          status: BrandInterviewStatus.COMPLETED,
          currentFieldKey: null,
          answeredFields: answers,
        }),
      );
      const result = await service.submitAnswer(
        'interview-1',
        'org-1',
        'user-1',
        'Three times a week',
        'frequency',
        true,
      );
      expect(result.isComplete).toBe(true);
      expect(result.answeredFields).toEqual(answers);
      expect(brandDelegate.updateMany).not.toHaveBeenCalled();
      expect(brandsService.updateAgentConfig).not.toHaveBeenCalled();
      expect(
        creditsService.deductCreditsFromOrganization,
      ).not.toHaveBeenCalled();
    });
    it('restores a completed onboarding session while Settings still has no active session', async () => {
      const completed = makeSession({
        status: BrandInterviewStatus.COMPLETED,
        currentFieldKey: null,
        answeredFields: answers,
      });
      interviewDelegate.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(completed);
      const result = await service.getActiveForBrand('brand-1', 'org-1', true);
      expect(result?.status).toBe(BrandInterviewStatus.COMPLETED);
      expect(result?.answeredFields).toEqual(answers);
      interviewDelegate.findFirst.mockResolvedValue(null);
      expect(await service.getActiveForBrand('brand-1', 'org-1')).toBeNull();
    });
  });

  // skipField()

  describe('skipField()', () => {
    it('advances to next in-scope gap without writing to brand', async () => {
      const session = makeSession({ currentFieldKey: 'description' });
      const emptyBrand = makeEmptyBrand();

      interviewDelegate.findFirst.mockResolvedValue(session);
      brandDelegate.findFirst.mockResolvedValue(emptyBrand);
      interviewDelegate.update.mockImplementation((args) =>
        Promise.resolve({ ...session, ...args.data }),
      );

      const result = await service.skipField('interview-1', 'org-1');

      // Brand must NOT be written
      expect(brandDelegate.update).not.toHaveBeenCalled();
      // Next question should be 'text' (next in catalog after description)
      expect(result.nextQuestion?.fieldKey).toBe('text');
      expect(result.isComplete).toBe(false);
    });

    it('completes when no more non-skipped gaps remain', async () => {
      // All fields skipped except one, and that one is being skipped now
      const askedFieldKeys = IN_SCOPE_FIELD_KEYS.filter(
        (k) => k !== 'frequency',
      );
      const session = makeSession({
        askedFieldKeys,
        currentFieldKey: 'frequency',
      });
      const emptyBrand = makeEmptyBrand();

      interviewDelegate.findFirst.mockResolvedValue(session);
      brandDelegate.findFirst.mockResolvedValue(emptyBrand);
      interviewDelegate.update.mockImplementation((args) =>
        Promise.resolve({ ...session, ...args.data }),
      );

      const result = await service.skipField('interview-1', 'org-1');

      expect(result.isComplete).toBe(true);
      expect(result.status).toBe(BrandInterviewStatus.COMPLETED);
    });
  });

  // getCompleteness()

  describe('getCompleteness()', () => {
    it('excludes visual fields from interviewableGapCount', async () => {
      // An empty brand: all fields including visual are incomplete
      // computeBrandCompleteness will return label (always set), logo, primaryColor as missing
      // but those should NOT be in interviewableGapCount
      const emptyBrand = makeEmptyBrand();
      brandDelegate.findFirst.mockResolvedValue(emptyBrand);

      const result = await service.getCompleteness('brand-1', 'org-1');

      // Only the 13 in-scope keys should appear in incompleteFieldKeys
      const unexpectedKeys = result.incompleteFieldKeys.filter(
        (k) => !IN_SCOPE_FIELD_KEYS.includes(k),
      );
      expect(unexpectedKeys).toHaveLength(0);
      // All 13 in-scope fields should be incomplete for an empty brand
      expect(result.interviewableGapCount).toBe(IN_SCOPE_FIELD_KEYS.length);
    });

    it('returns onboarding card progress and a score that rises with saved intel', async () => {
      const brand = {
        ...makeEmptyBrand(),
        agentConfig: {
          onboardingAnswers: {
            fields: {
              audience: {
                status: 'answered',
                updatedAt: '2026-10-10T00:00:00Z',
              },
              competitors: {
                status: 'skipped',
                updatedAt: '2026-10-10T00:00:00Z',
              },
              unknown: {
                status: 'answered',
                updatedAt: '2026-10-10T00:00:00Z',
              },
            },
          },
          signupPrefill: { hasScrapedWebsite: true, status: 'completed' },
        },
      };
      brandDelegate.findFirst.mockResolvedValue(brand);
      const before = await service.getCompleteness('brand-1', 'org-1');

      expect(before.onboardingAnswers).toEqual({
        fields: {
          audience: { status: 'answered', updatedAt: '2026-10-10T00:00:00Z' },
          competitors: { status: 'skipped', updatedAt: '2026-10-10T00:00:00Z' },
        },
        hasScannedWebsite: true,
      });

      brandDelegate.findFirst.mockResolvedValue({
        ...brand,
        agentConfig: {
          ...brand.agentConfig,
          strategy: { competitors: ['Rival'], offers: ['Memberships'] },
          voice: { audience: ['Gym owners'] },
        },
      });
      const after = await service.getCompleteness('brand-1', 'org-1');
      expect(after.overallScore).toBeGreaterThan(before.overallScore);
    });
  });

  // getActiveForBrand()

  describe('getActiveForBrand()', () => {
    it('returns null when no active session exists', async () => {
      interviewDelegate.findFirst.mockResolvedValue(null);

      const result = await service.getActiveForBrand('brand-1', 'org-1');

      expect(result).toBeNull();
    });

    it('maps currentFieldKey → currentQuestion and completenessBefore → completenessScore', async () => {
      const session = makeSession({
        currentFieldKey: 'description',
        completenessBefore: 42,
        answeredFields: { tone: 'Bold' },
      });
      interviewDelegate.findFirst.mockResolvedValue(session);

      const result = await service.getActiveForBrand('brand-1', 'org-1');

      expect(result).not.toBeNull();
      expect(result?.id).toBe('interview-1');
      expect(result?.status).toBe(BrandInterviewStatus.IN_PROGRESS);
      // currentFieldKey 'description' must resolve to a question object
      expect(result?.currentQuestion).not.toBeNull();
      expect(result?.currentQuestion?.fieldKey).toBe('description');
      // completenessBefore must surface as completenessScore
      expect(result?.completenessScore).toBe(42);
      // answeredCount reflects answered fields in session
      expect(result?.answeredCount).toBe(1);
      expect(result?.totalCount).toBe(IN_SCOPE_FIELD_KEYS.length);
    });

    it('sets currentQuestion to null when currentFieldKey is null', async () => {
      const session = makeSession({ currentFieldKey: null });
      interviewDelegate.findFirst.mockResolvedValue(session);

      const result = await service.getActiveForBrand('brand-1', 'org-1');

      expect(result?.currentQuestion).toBeNull();
    });
  });

  describe('Expert Path positioning', () => {
    const SCORE = {
      dimensions: [],
      rating: 'needs_work',
      scoredAt: '2026-09-19T00:00:00.000Z',
      totalScore: 61,
      version: 1,
      weakestDimension: 'bigDomino',
    };

    it('orders the expert section before brand gaps only for expert sessions', () => {
      expect(resolveInterviewFieldKeys(false)).toEqual(IN_SCOPE_FIELD_KEYS);
      expect(resolveInterviewFieldKeys(true)).toEqual([
        ...EXPERT_INTERVIEW_FIELD_KEYS,
        ...IN_SCOPE_FIELD_KEYS,
      ]);
      expect(EXPERT_INTERVIEW_FIELD_KEYS).toEqual([
        'originStory',
        'bigDomino',
        'newOpportunity',
        'authoritySignals',
        'contrarianBeliefs',
        'transformation',
        'notForWho',
      ]);
    });

    it('starts an expert session on the positioning section without charging the first run', async () => {
      organizationDelegate.findFirst.mockResolvedValue({
        accountType: 'EXPERT',
      });
      brandDelegate.findFirst.mockResolvedValue(makeEmptyBrand());
      interviewDelegate.findFirst
        .mockResolvedValueOnce(null) // no active session
        .mockResolvedValueOnce(null); // no prior expert session
      interviewDelegate.create.mockImplementation(({ data }) =>
        Promise.resolve(makeSession({ ...data, id: 'expert-1' })),
      );

      const result = await service.start('brand-1', 'org-1', 'user-1');

      expect(interviewDelegate.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          creditsCharged: 0,
          currentFieldKey: 'originStory',
          isExpertPositioning: true,
        }),
      });
      expect(
        creditsService.checkOrganizationCreditsAvailable,
      ).not.toHaveBeenCalled();
      expect(
        creditsService.deductCreditsFromOrganization,
      ).not.toHaveBeenCalled();
      expect(result.creditsCharged).toBe(0);
      expect(result.isExpertPositioning).toBe(true);
      expect(result.progress.totalFields).toBe(
        EXPERT_INTERVIEW_FIELD_KEYS.length + IN_SCOPE_FIELD_KEYS.length,
      );
    });

    it('charges a replay once the brand already had an expert session', async () => {
      organizationDelegate.findFirst.mockResolvedValue({
        accountType: 'EXPERT',
      });
      brandDelegate.findFirst.mockResolvedValue(makeEmptyBrand());
      interviewDelegate.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'earlier-expert-session' });
      interviewDelegate.create.mockImplementation(({ data }) =>
        Promise.resolve(makeSession({ ...data })),
      );

      const result = await service.start('brand-1', 'org-1', 'user-1');

      expect(
        creditsService.deductCreditsFromOrganization,
      ).toHaveBeenCalledOnce();
      expect(result.creditsCharged).toBe(BRAND_INTERVIEW_CREDIT_COST);
    });

    it('persists a positioning answer to brand memory instead of the brand row', async () => {
      const session = makeSession({
        currentFieldKey: 'originStory',
        isExpertPositioning: true,
      });
      interviewDelegate.findFirst.mockResolvedValue(session);
      brandDelegate.findFirst.mockResolvedValue(makeEmptyBrand());
      interviewDelegate.update.mockImplementation(({ data }) =>
        Promise.resolve({ ...session, ...data }),
      );

      const result = await service.submitAnswer(
        'interview-1',
        'org-1',
        'user-1',
        'I used to run finance at a startup.',
      );

      expect(expertPositioningService.saveAnswer).toHaveBeenCalledWith({
        answer: 'I used to run finance at a startup.',
        brandId: 'brand-1',
        fieldKey: 'originStory',
        interviewId: 'interview-1',
        organizationId: 'org-1',
      });
      expect(brandDelegate.updateMany).not.toHaveBeenCalled();
      expect(brandsService.updateAgentConfig).not.toHaveBeenCalled();
      expect(result.nextQuestion?.fieldKey).toBe('bigDomino');
    });

    it('re-saving a positioning answer upserts the same memory entry', async () => {
      const session = makeSession({
        answeredFields: { originStory: 'First version' },
        currentFieldKey: 'bigDomino',
        isExpertPositioning: true,
      });
      interviewDelegate.findFirst.mockResolvedValue(session);
      interviewDelegate.update.mockImplementation(({ data }) =>
        Promise.resolve({ ...session, ...data }),
      );

      await service.submitAnswer(
        'interview-1',
        'org-1',
        'user-1',
        'Second version',
        'originStory',
      );

      expect(expertPositioningService.saveAnswer).toHaveBeenCalledWith(
        expect.objectContaining({
          answer: 'Second version',
          fieldKey: 'originStory',
        }),
      );
      expect(expertPositioningService.generateDraft).not.toHaveBeenCalled();
    });

    it('completes after the positioning section and returns the generated scorecard', async () => {
      const session = makeSession({
        answeredFields: Object.fromEntries(
          EXPERT_INTERVIEW_FIELD_KEYS.map((key) => [key, `${key} answer`]),
        ),
        currentFieldKey: 'description',
        isExpertPositioning: true,
      });
      interviewDelegate.findFirst.mockResolvedValue(session);
      brandDelegate.findFirst.mockResolvedValue(makeEmptyBrand());
      interviewDelegate.update.mockImplementation(({ data }) =>
        Promise.resolve({ ...session, ...data }),
      );
      expertPositioningService.generateDraft.mockResolvedValue({
        profile: { id: 'profile-1' },
        score: SCORE,
      });

      const result = await service.complete('interview-1', 'org-1', 'user-1');

      expect(interviewDelegate.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            currentFieldKey: null,
            status: BrandInterviewStatus.COMPLETED,
          }),
        }),
      );
      expect(expertPositioningService.generateDraft).toHaveBeenCalledWith({
        brandId: 'brand-1',
        organizationId: 'org-1',
        userId: 'user-1',
      });
      expect(result.isComplete).toBe(true);
      expect(result.positioningScore).toEqual(SCORE);
    });

    it('refuses to complete before every positioning question is handled', async () => {
      interviewDelegate.findFirst.mockResolvedValue(
        makeSession({
          answeredFields: { originStory: 'Story' },
          currentFieldKey: 'bigDomino',
          isExpertPositioning: true,
        }),
      );

      await expect(
        service.complete('interview-1', 'org-1', 'user-1'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('leaves the session open when scoring fails so Finish stays available', async () => {
      const session = makeSession({
        answeredFields: Object.fromEntries(
          EXPERT_INTERVIEW_FIELD_KEYS.map((key) => [key, `${key} answer`]),
        ),
        currentFieldKey: 'description',
        isExpertPositioning: true,
      });
      interviewDelegate.findFirst.mockResolvedValue(session);
      brandDelegate.findFirst.mockResolvedValue(makeEmptyBrand());
      expertPositioningService.generateDraft.mockRejectedValue(
        new Error('scoring unavailable'),
      );

      await expect(
        service.complete('interview-1', 'org-1', 'user-1'),
      ).rejects.toThrow('scoring unavailable');
      expect(interviewDelegate.update).not.toHaveBeenCalled();
    });
  });

  // abandon()

  describe('abandon()', () => {
    it('marks session as abandoned', async () => {
      const session = makeSession();
      interviewDelegate.findFirst.mockResolvedValue(session);
      interviewDelegate.update.mockResolvedValue({
        ...session,
        status: BrandInterviewStatus.ABANDONED,
      });

      await service.abandon('interview-1', 'org-1');

      expect(interviewDelegate.update).toHaveBeenCalledWith({
        data: { status: BrandInterviewStatus.ABANDONED },
        where: { id: 'interview-1', isDeleted: false, organizationId: 'org-1' },
      });
    });

    it('throws BadRequestException when session is already completed', async () => {
      interviewDelegate.findFirst.mockResolvedValue(
        makeSession({ status: BrandInterviewStatus.COMPLETED }),
      );

      await expect(
        service.abandon('interview-1', 'org-1'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});

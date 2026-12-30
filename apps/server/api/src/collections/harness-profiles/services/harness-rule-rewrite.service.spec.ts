import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  return canonicalPrismaMock();
});

import { BrandsService } from '@api/collections/brands/services/brands.service';
import { HarnessProfilesService } from '@api/collections/harness-profiles/services/harness-profiles.service';
import { HarnessRuleRewriteService } from '@api/collections/harness-profiles/services/harness-rule-rewrite.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { HarnessReviewFeedbackService } from '@api/services/harness/harness-review-feedback.service';
import type { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import { createHarnessProfileStore } from '@api/shared/testing/harness-profile-store';
import { ReviewDecision, ReviewRejectionReason } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { ConflictException } from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';

const ORG = 'org-1';
const BRAND = 'brand-1';
const OLD_RULE = 'Sound friendly.';
const NEW_RULE = 'Write short, plain sentences and name the product.';

describe('HarnessRuleRewriteService', () => {
  const logger = createMockLogger();
  let store: ReturnType<typeof createHarnessProfileStore>;
  let profiles: HarnessProfilesService;
  let rewrites: HarnessRuleRewriteService;
  let feedback: HarnessReviewFeedbackService;
  let answer: () => Promise<{ replacesRule: string | null; rule: string }>;
  let invalidated: string[];
  let refusalCount: number;

  beforeEach(() => {
    vi.clearAllMocks();
    store = createHarnessProfileStore({ [BRAND]: ORG, 'brand-2': 'org-2' });
    profiles = new HarnessProfilesService(store.prisma, logger);
    answer = async () => ({ replacesRule: OLD_RULE, rule: NEW_RULE });
    invalidated = [];
    refusalCount = 0;
    const brands = {
      invalidateBrandContextCaches: async (brandId: string) => {
        invalidated.push(brandId);
      },
    };
    const moduleRef = {
      get: (token: unknown) => {
        if (token === BrandsService) return brands;
        if (token === HarnessRuleRewriteService) return rewrites;
        return undefined;
      },
    } as unknown as ModuleRef;
    rewrites = new HarnessRuleRewriteService(
      store.prisma,
      profiles,
      {
        completeStructured: () => answer(),
      } as unknown as LlmDispatcherService,
      moduleRef,
      logger,
    );
    feedback = new HarnessReviewFeedbackService(logger, profiles, moduleRef);
  });

  const saveRule = () =>
    profiles.saveAcceptedRules({
      brandId: BRAND,
      organizationId: ORG,
      rules: [OLD_RULE],
    });

  /** Model calls run after the refusal returns; let them finish. */
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  const refuse = async (times = 1) => {
    for (let index = 0; index < times; index += 1) {
      refusalCount += 1;
      await feedback.recordReviewDecision({
        brandId: BRAND,
        content: `Draft ${refusalCount}`,
        decision: ReviewDecision.REJECTED,
        organizationId: ORG,
        rejectionReason: ReviewRejectionReason.OFF_VOICE,
        sourceId: `item-${refusalCount}`,
        sourceType: 'turbo_run_item',
      });
      await settle();
    }
  };

  const open = () => rewrites.findOpen(ORG, BRAND);
  const activeProfile = async () => {
    const profile = await profiles.getActiveForBrand(ORG, BRAND);
    if (!profile) throw new Error('no profile');
    return profile;
  };
  const openOrFail = async () => {
    const suggestion = await open();
    if (!suggestion) throw new Error('no suggestion');
    return suggestion;
  };
  const decision = (proposalId: string) => ({
    brandId: BRAND,
    organizationId: ORG,
    proposalId,
    userId: 'user-1',
  });

  it('suggests a rule on the third refusal and changes no rule', async () => {
    await saveRule();
    await refuse(2);
    await expect(open()).resolves.toBeNull();

    await refuse();

    await expect(open()).resolves.toMatchObject({
      refusalCount: 3,
      rejectionReason: 'off_voice',
      replacesRule: OLD_RULE,
      rule: NEW_RULE,
    });
    expect((await activeProfile()).guardrails).toEqual([OLD_RULE]);
  });

  it('keeps one open suggestion', async () => {
    await saveRule();
    await refuse(3);
    const first = await openOrFail();
    answer = async () => ({ replacesRule: null, rule: 'Another rule.' });

    await refuse(3);

    await expect(open()).resolves.toEqual(first);
  });

  it('records the refusal when the model fails, and tries again on the next one', async () => {
    await saveRule();
    answer = async () => {
      throw new Error('model down');
    };

    await expect(refuse(3)).resolves.toBeUndefined();

    expect((await activeProfile()).avoidFeedback).toHaveLength(3);
    await expect(open()).resolves.toBeNull();
    answer = async () => ({ replacesRule: null, rule: NEW_RULE });
    await refuse();
    await expect(open()).resolves.toMatchObject({ refusalCount: 4 });
  });

  it('does not hold the refusal while the model writes', async () => {
    await saveRule();
    await refuse(2);
    let finish = () => {};
    answer = () =>
      new Promise((resolve) => {
        finish = () => resolve({ replacesRule: null, rule: NEW_RULE });
      });

    await refuse();
    await expect(open()).resolves.toBeNull();

    finish();
    await settle();
    await expect(open()).resolves.toMatchObject({ rule: NEW_RULE });
  });

  it.each([
    ['replaces a rule the brand does not have', 'Be funny.', NEW_RULE],
    ['repeats a saved rule', null, 'sound friendly'],
  ])('rejects a model answer that %s', async (_case, replacesRule, rule) => {
    await saveRule();
    answer = async () => ({ replacesRule, rule });

    await refuse(3);

    expect((await activeProfile()).ruleRewrite?.proposal).toBeNull();
  });

  it('replaces the content rule as a revision that can be rolled back', async () => {
    await saveRule();
    await refuse(3);

    await rewrites.accept(decision((await openOrFail()).id));

    const profile = await activeProfile();
    expect(profile.guardrails).toEqual([NEW_RULE]);
    expect(store.revisions.at(-1)).toMatchObject({
      actorUserId: 'user-1',
      source: 'RULE_PROPOSAL',
    });
    expect(invalidated).toEqual([BRAND]);
    await expect(open()).resolves.toBeNull();

    // Rolling back restores the rule without bringing the suggestion back.
    await profiles.rollback(profile.id, (profile.currentVersion ?? 0) - 1, ORG);
    expect((await activeProfile()).guardrails).toEqual([OLD_RULE]);
    await expect(open()).resolves.toBeNull();
  });

  it('replaces a brand voice writing rule where it lives', async () => {
    store.brandConfigs[BRAND] = {
      persona: 'founder',
      voice: { tone: 'warm', writingRules: ['No emoji.', OLD_RULE] },
    };
    await refuse(3);

    await rewrites.accept(decision((await openOrFail()).id));

    expect(store.brandConfigs[BRAND]).toEqual({
      persona: 'founder',
      voice: { tone: 'warm', writingRules: ['No emoji.', NEW_RULE] },
    });
    expect((await activeProfile()).guardrails).toEqual([]);
    expect(invalidated).toEqual([BRAND]);
    await expect(open()).resolves.toBeNull();
  });

  it.each([
    'systemDirectives',
    'styleDirectives',
    'evaluationCriteria',
  ] as const)('replaces a rule in the profile %s', async (list) => {
    await saveRule();
    await profiles.update(
      (await activeProfile()).id,
      { rules: { [list]: ['Open with a question.', 'No slang.'] } },
      ORG,
    );
    answer = async () => ({
      replacesRule: 'Open with a question.',
      rule: NEW_RULE,
    });
    await refuse(3);

    await rewrites.accept(decision((await openOrFail()).id));

    const profile = await activeProfile();
    expect(profile.rules?.[list]).toEqual([NEW_RULE, 'No slang.']);
    expect(profile.guardrails).toEqual([OLD_RULE]);
  });

  it('adds a content rule when nothing is replaced', async () => {
    await saveRule();
    answer = async () => ({ replacesRule: null, rule: NEW_RULE });
    await refuse(3);

    await rewrites.accept(decision((await openOrFail()).id));

    expect((await activeProfile()).guardrails).toEqual([OLD_RULE, NEW_RULE]);
  });

  it('refuses to replace a rule that changed meanwhile, and drops the suggestion', async () => {
    await saveRule();
    await refuse(3);
    const { id } = await openOrFail();
    await profiles.update(
      (await activeProfile()).id,
      { guardrails: ['Sound calm.'] },
      ORG,
    );

    await expect(rewrites.accept(decision(id))).rejects.toThrow(
      ConflictException,
    );

    expect((await activeProfile()).guardrails).toEqual(['Sound calm.']);
    expect((await activeProfile()).ruleRewrite?.proposal).toBeNull();
  });

  it('keeps the old rule on dismiss and does not ask about those refusals again', async () => {
    await saveRule();
    await refuse(3);

    await rewrites.dismiss(decision((await openOrFail()).id));

    expect((await activeProfile()).guardrails).toEqual([OLD_RULE]);
    await refuse(2);
    await expect(open()).resolves.toBeNull();
    await refuse();
    await expect(open()).resolves.toMatchObject({ refusalCount: 3 });
  });

  it("never shows or decides another organization's suggestion", async () => {
    await saveRule();
    await refuse(3);
    const { id } = await openOrFail();
    const intruder = { ...decision(id), organizationId: 'org-2' };

    await expect(rewrites.findOpen('org-2', BRAND)).rejects.toThrow(
      NotFoundException,
    );
    await expect(rewrites.accept(intruder)).rejects.toThrow(NotFoundException);
    await expect(rewrites.dismiss(intruder)).rejects.toThrow(NotFoundException);
    await expect(
      rewrites.accept({ ...intruder, brandId: 'brand-2' }),
    ).rejects.toThrow(NotFoundException);
    expect((await activeProfile()).guardrails).toEqual([OLD_RULE]);
    await expect(open()).resolves.toMatchObject({ id });
  });

  it('cannot be written through a profile update from a client', async () => {
    await saveRule();

    await profiles.update(
      (await activeProfile()).id,
      {
        ruleRewrite: {
          handledSources: [],
          proposal: {
            id: 'forged',
            rejectionReason: 'off_voice',
            rule: 'Forged rule.',
          },
        },
      } as never,
      ORG,
    );

    await expect(open()).resolves.toBeNull();
  });
});

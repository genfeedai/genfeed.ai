import { BRAND_POLICY_TEXT_TOO_LONG_DETAIL } from '@api/services/brand-publish-policy/brand-policy-check.constants';
import type {
  BrandPolicyDraftFacts,
  BrandPostCapScope,
  BrandPublishPolicyService,
} from '@api/services/brand-publish-policy/brand-publish-policy.service';
import {
  BrandedPublishHoldException,
  BrandedPublishHoldService,
} from '@api/services/branded-text-generation/branded-publish-hold.service';
import {
  type BrandPolicyEvaluationInput,
  createDefaultBrandPublishPolicy,
} from '@genfeedai/contracts/api-types/contracts/brand-publish-policy.contract';
import type { IBrandPolicyViolation } from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { describe, expect, it, vi } from 'vitest';

const FACTS: BrandPolicyDraftFacts = {
  brandId: 'brand-1',
  format: 'text',
  organizationId: 'org-1',
  platform: 'twitter',
  postId: 'post-1',
  publishAt: new Date('2026-10-20T10:00:00.000Z'),
  text: 'Launch post',
};

/** A stub of the brand Policy reader: an approved default Policy, plus judge findings. */
function makePolicy(input: {
  format?: BrandPolicyDraftFacts['format'];
  /** Whether the brand has caps, so the lock is taken. */
  isLocked?: boolean;
  isMemberApprovalRequired?: boolean;
  judgeViolations?: IBrandPolicyViolation[];
}) {
  const withPostCapLock = vi.fn(
    async (
      _scope: BrandPostCapScope,
      work: (isLocked: boolean) => Promise<unknown>,
    ) => work(input.isLocked ?? false),
  );
  return {
    clearMemberApprovalViolation: vi.fn().mockResolvedValue(undefined),
    buildEvaluation: vi.fn(
      async (
        facts: BrandPolicyDraftFacts,
      ): Promise<BrandPolicyEvaluationInput> => ({
        draft: {
          format: input.format ?? facts.format,
          platform: facts.platform,
          publishAt: facts.publishAt.toISOString(),
          qualityScore: null,
          text: facts.text,
        },
        judgeViolations: input.judgeViolations ?? [],
        passedChecks: [],
        policy: {
          ...createDefaultBrandPublishPolicy(),
          ...(input.isMemberApprovalRequired
            ? { isMemberApprovalRequired: true }
            : {}),
        },
        usage: { postsInDay: 0, postsInWeek: 0 },
      }),
    ),
    describePost: vi.fn().mockResolvedValue(FACTS),
    findMemberApprovalBrandId: vi
      .fn()
      .mockResolvedValue(input.isMemberApprovalRequired ? 'brand-1' : null),
    recordViolations: vi.fn().mockResolvedValue(undefined),
    withPostCapLock: withPostCapLock as typeof withPostCapLock &
      BrandPublishPolicyService['withPostCapLock'],
  };
}

function makeService(input: {
  policy?: ReturnType<typeof makePolicy>;
  hasApprovedKit?: boolean;
  post?: { brandId: string } | null;
  receipt?: { id: string; mode: string; state: string } | null;
  receipts?: { id: string; mode: string; state: string }[];
}) {
  const prisma = {
    brandOsRevision: {
      findFirst: vi
        .fn()
        .mockResolvedValue(input.hasApprovedKit ? { id: 'rev-1' } : null),
    },
    brandedGenerationReceipt: {
      findMany: vi
        .fn()
        .mockResolvedValue(
          input.receipts ?? (input.receipt ? [input.receipt] : []),
        ),
    },
    post: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          input.post === undefined ? { brandId: 'brand-1' } : input.post,
        ),
    },
  };
  const policy = input.policy ?? makePolicy({});
  return {
    policy,
    prisma,
    service: new BrandedPublishHoldService(prisma as never, policy),
  };
}

const scope = { organizationId: 'org-1', postId: 'post-1' };

describe('BrandedPublishHoldService', () => {
  it('distinguishes an unavailable Policy check from a proven violation', () => {
    const error = new BrandedPublishHoldException({
      brandId: 'brand-1',
      reason: 'policy_violation',
      violations: [
        {
          rule: 'policy_judge_unavailable',
          detail: 'Provider payload: private text',
        },
      ],
    });

    expect(error.getResponse()).toMatchObject({
      code: 'brand_policy_check_unavailable',
      title: 'Policy check unavailable',
      detail: expect.stringContaining('Resume the existing release'),
    });
    expect(JSON.stringify(error.getResponse())).not.toContain('private text');
  });

  it('says a draft is too long for the check instead of asking to try again', () => {
    const error = new BrandedPublishHoldException({
      brandId: 'brand-1',
      reason: 'policy_violation',
      violations: [
        {
          detail: BRAND_POLICY_TEXT_TOO_LONG_DETAIL,
          rule: 'policy_judge_unavailable',
        },
      ],
    });

    expect(error.message).toContain('too long for the brand Policy check');
  });

  it.each([
    ['policy_judge_unavailable', 'the brand Policy check is unavailable'],
    ['member_approval_required', 'a person to approve every post'],
    ['video_always_reviewed', 'it breaks the brand Policy'],
  ] as const)(
    'carries the reason in its message, where a failed run reads it: %s',
    (rule, reason) => {
      const error = new BrandedPublishHoldException({
        brandId: 'brand-1',
        reason: 'policy_violation',
        violations: [{ detail: 'Rule detail', rule }],
      });

      expect(error.message).toContain(reason);
      expect(error.getResponse()).toMatchObject({ detail: error.message });
    },
  );

  it('preserves a proven Policy violation when another check is unavailable', () => {
    const error = new BrandedPublishHoldException({
      brandId: 'brand-1',
      reason: 'policy_violation',
      violations: [
        { rule: 'policy_judge_unavailable', detail: 'Check unavailable' },
        { rule: 'video_always_reviewed', detail: 'Video requires review' },
      ],
    });

    expect(error.getResponse()).toMatchObject({ code: 'brand_policy_held' });
  });

  it('scopes the receipt lookup to the tenant, the brand and the bound post', async () => {
    const { prisma, service } = makeService({
      receipt: { id: 'r-1', mode: 'approved_brand', state: 'ready' },
    });

    await service.findHold('org-1', 'post-1');

    expect(prisma.post.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'post-1',
          isDeleted: false,
          organizationId: 'org-1',
        }),
      }),
    );
    expect(prisma.brandedGenerationReceipt.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          brandId: 'brand-1',
          isDeleted: false,
          mode: { not: 'raw' },
          organizationId: 'org-1',
          projection: { equals: 'post-1', path: ['artifact', 'id'] },
          state: { not: 'ready' },
        },
      }),
    );
  });

  it('does not hold a post without a receipt or a missing post', async () => {
    expect(
      await makeService({}).service.findHold('org-1', 'post-1'),
    ).toBeNull();
    expect(
      await makeService({ post: null }).service.findHold('org-1', 'post-1'),
    ).toBeNull();
  });

  it('does not hold a cleared receipt or a raw post a member chose', async () => {
    expect(
      await makeService({
        receipt: { id: 'r-1', mode: 'approved_brand', state: 'ready' },
      }).service.findHold('org-1', 'post-1'),
    ).toBeNull();
    expect(
      await makeService({
        receipt: { id: 'r-2', mode: 'raw', state: 'needs_review' },
      }).service.findHold('org-1', 'post-1'),
    ).toBeNull();
  });

  it('holds an approved-brand receipt that needs review', async () => {
    const { service } = makeService({
      receipt: { id: 'r-1', mode: 'approved_brand', state: 'needs_review' },
    });

    expect(await service.findHold('org-1', 'post-1')).toEqual({
      brandId: 'brand-1',
      reason: 'needs_review',
      receiptId: 'r-1',
    });
  });

  it('holds a provisional receipt until the brand has an approved kit', async () => {
    const receipt = {
      id: 'r-1',
      mode: 'provisional_brand',
      state: 'needs_review',
    };

    expect(
      await makeService({ receipt }).service.findHold('org-1', 'post-1'),
    ).toEqual({
      brandId: 'brand-1',
      reason: 'provisional_brand',
      receiptId: 'r-1',
    });
    const { prisma, service } = makeService({ hasApprovedKit: true, receipt });
    expect(await service.findHold('org-1', 'post-1')).toBeNull();
    expect(prisma.brandOsRevision.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          brandId: 'brand-1',
          isDeleted: false,
          organizationId: 'org-1',
          status: 'APPROVED',
        }),
      }),
    );
  });

  it('looks up copied text by the hash of its exact bytes within the tenant and brand', async () => {
    const { prisma, service } = makeService({});

    await service.findHoldForText('org-1', 'brand-1', 'Hello');

    expect(prisma.brandedGenerationReceipt.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          brandId: 'brand-1',
          isDeleted: false,
          organizationId: 'org-1',
          projection: {
            equals: expect.stringMatching(/^sha256:/),
            path: ['artifact', 'version'],
          },
        },
      }),
    );
  });

  it('does not hold text that any receipt cleared', async () => {
    const { service } = makeService({
      receipts: [
        { id: 'r-2', mode: 'provisional_brand', state: 'needs_review' },
        { id: 'r-1', mode: 'approved_brand', state: 'ready' },
      ],
    });

    expect(
      await service.findHoldForText('org-1', 'brand-1', 'Hello'),
    ).toBeNull();
  });

  it('holds text only an uncleared receipt produced, citing the newest receipt', async () => {
    const { service } = makeService({
      receipts: [
        { id: 'r-2', mode: 'approved_brand', state: 'needs_review' },
        { id: 'r-1', mode: 'provisional_brand', state: 'needs_review' },
      ],
    });

    expect(await service.findHoldForText('org-1', 'brand-1', 'Hello')).toEqual({
      brandId: 'brand-1',
      reason: 'needs_review',
      receiptId: 'r-2',
    });
  });

  it('vetoes an unattended approval with a visible reason and the receipt id', async () => {
    const { policy, service } = makeService({
      receipt: { id: 'r-1', mode: 'provisional_brand', state: 'needs_review' },
    });

    const error = await service
      .assertPostPublishable({
        ...scope,
        isHumanApproval: false,
        isPolicyBound: true,
      })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(BrandedPublishHoldException);
    expect(error).toMatchObject({
      reason: 'provisional_brand',
      receiptId: 'r-1',
    });
    expect(
      JSON.stringify((error as BrandedPublishHoldException).getResponse()),
    ).toContain('branded_receipt_held');
    expect(String((error as BrandedPublishHoldException).message)).toBeTruthy();
    // The post carries the reason, so its page can show it to the reviewer.
    expect(policy.recordViolations).toHaveBeenCalledWith(
      'org-1',
      'post-1',
      [expect.objectContaining({ rule: 'generation_review' })],
      undefined,
    );
  });

  it('lets a human approval through without reading the receipt', async () => {
    const { prisma, service } = makeService({
      receipt: { id: 'r-1', mode: 'provisional_brand', state: 'needs_review' },
    });

    await expect(
      service.assertPostPublishable({
        ...scope,
        isHumanApproval: true,
        isPolicyBound: true,
      }),
    ).resolves.toBeUndefined();
    expect(prisma.post.findFirst).not.toHaveBeenCalled();
  });

  describe('brand Policy (#7339)', () => {
    it('holds a policy-bound publish that breaks the Policy and records why', async () => {
      const policy = makePolicy({ format: 'video' });
      const { service } = makeService({ policy });

      const error = await service
        .assertPostPublishable({
          ...scope,
          isHumanApproval: false,
          isPolicyBound: true,
        })
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(BrandedPublishHoldException);
      expect(
        (error as BrandedPublishHoldException).getResponse(),
      ).toMatchObject({
        code: 'brand_policy_held',
        holdReason: 'policy_violation',
        violations: [
          expect.objectContaining({ rule: 'video_always_reviewed' }),
        ],
      });
      expect(policy.buildEvaluation).toHaveBeenCalledWith(
        FACTS,
        { isConversationConfirmed: false, isJudgeEnabled: true },
        undefined,
      );
      expect(policy.recordViolations).toHaveBeenCalledWith(
        'org-1',
        'post-1',
        [expect.objectContaining({ rule: 'video_always_reviewed' })],
        undefined,
      );
    });

    it('clears recorded violations once a policy-bound publish passes', async () => {
      const policy = makePolicy({});
      const { service } = makeService({ policy });

      await expect(
        service.assertPostPublishable({
          ...scope,
          isHumanApproval: false,
          isPolicyBound: true,
        }),
      ).resolves.toBeUndefined();
      expect(policy.recordViolations).toHaveBeenCalledWith(
        'org-1',
        'post-1',
        [],
        undefined,
      );
    });

    it('evaluates the Policy caps in the transaction the approval is written in (#7458)', async () => {
      const policy = makePolicy({});
      const { service } = makeService({ policy });
      const transaction = {} as Prisma.TransactionClient;

      await service.assertPostPublishable({
        ...scope,
        isHumanApproval: false,
        isPolicyBound: true,
        transaction,
      });

      // The count takes the brand lock in this transaction, so it stays held
      // until the approval's SCHEDULED post commits with it.
      expect(policy.describePost).toHaveBeenCalledWith(
        'org-1',
        'post-1',
        transaction,
      );
      expect(policy.buildEvaluation).toHaveBeenCalledWith(
        FACTS,
        { isConversationConfirmed: false, isJudgeEnabled: true },
        transaction,
      );
      expect(policy.recordViolations).toHaveBeenCalledWith(
        'org-1',
        'post-1',
        [],
        transaction,
      );
    });

    it('counts the caps again behind a publish still writing under the brand lock (#7458)', async () => {
      const policy = makePolicy({ isLocked: true });
      const violating = await makePolicy({ format: 'video' }).buildEvaluation(
        FACTS,
      );
      const clean = await policy.buildEvaluation(FACTS);
      policy.buildEvaluation
        .mockResolvedValueOnce(clean)
        .mockResolvedValueOnce(violating);
      const { service } = makeService({ policy });

      const error = await service
        .assertPostPublishable({
          ...scope,
          isHumanApproval: false,
          isPolicyBound: true,
        })
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(BrandedPublishHoldException);
      expect(policy.withPostCapLock).toHaveBeenCalledWith(
        { brandId: 'brand-1', organizationId: 'org-1' },
        expect.any(Function),
      );
      expect(policy.buildEvaluation).toHaveBeenCalledTimes(3);
      expect(policy.recordViolations).toHaveBeenCalledWith(
        'org-1',
        'post-1',
        [expect.objectContaining({ rule: 'video_always_reviewed' })],
        undefined,
      );
    });

    it('does not take the lock when the first evaluation already holds the post, or a transaction holds it', async () => {
      const held = makePolicy({ format: 'video', isLocked: true });
      await makeService({ policy: held })
        .service.assertPostPublishable({
          ...scope,
          isHumanApproval: false,
          isPolicyBound: true,
        })
        .catch(() => undefined);
      const transactional = makePolicy({ isLocked: true });
      await makeService({
        policy: transactional,
      }).service.assertPostPublishable({
        ...scope,
        isHumanApproval: false,
        isPolicyBound: true,
        transaction: {} as Prisma.TransactionClient,
      });

      expect(held.withPostCapLock).not.toHaveBeenCalled();
      expect(transactional.withPostCapLock).not.toHaveBeenCalled();
    });

    it('lets a video through once the person confirmed the MCP publish in the conversation', async () => {
      const policy = makePolicy({ format: 'video' });
      const { service } = makeService({ policy });

      await expect(
        service.assertPostPublishable({
          ...scope,
          isConfirmedInConversation: true,
          isHumanApproval: false,
          isPolicyBound: true,
        }),
      ).resolves.toBeUndefined();
      expect(policy.recordViolations).toHaveBeenCalledWith(
        'org-1',
        'post-1',
        [],
        undefined,
      );
    });

    it('asks the Policy to judge a confirmed video, so the checks are not skipped', async () => {
      const policy = makePolicy({ format: 'video' });
      const { service } = makeService({ policy });

      await service.assertPostPublishable({
        ...scope,
        isConfirmedInConversation: true,
        isHumanApproval: false,
        isPolicyBound: true,
      });

      expect(policy.buildEvaluation).toHaveBeenCalledWith(
        FACTS,
        { isConversationConfirmed: true, isJudgeEnabled: true },
        undefined,
      );
    });

    it('keeps the guardrail note on a confirmed video once the review hold clears', async () => {
      const guardrail = {
        detail: 'Do not sound like: generic AI SaaS landing page copy.',
        rule: 'guardrail' as const,
      };
      const policy = makePolicy({
        format: 'video',
        judgeViolations: [guardrail],
      });
      const { service } = makeService({ policy });

      await expect(
        service.assertPostPublishable({
          ...scope,
          isConfirmedInConversation: true,
          isHumanApproval: false,
          isPolicyBound: true,
        }),
      ).resolves.toBeUndefined();
      expect(policy.recordViolations).toHaveBeenCalledWith(
        'org-1',
        'post-1',
        [expect.objectContaining(guardrail)],
        undefined,
      );
    });

    it.each([
      { isConfirmedInConversation: true },
      { isConfirmedInConversation: true, isMemberApproved: true },
    ])(
      'says the check is unavailable when that alone still holds a confirmed video: %o',
      async (confirmation) => {
        const policy = makePolicy({
          format: 'video',
          judgeViolations: [
            { detail: 'Not checked.', rule: 'policy_judge_unavailable' },
          ],
        });
        const { service } = makeService({ policy });

        const error = await service
          .assertPostPublishable({
            ...scope,
            ...confirmation,
            isHumanApproval: false,
            isPolicyBound: true,
          })
          .catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(BrandedPublishHoldException);
        expect(
          (error as BrandedPublishHoldException).getResponse(),
        ).toMatchObject({ code: 'brand_policy_check_unavailable' });
        expect((error as Error).message).not.toContain('breaks the brand');
      },
    );

    it('records a tone guardrail finding on the post without holding it (#12523)', async () => {
      const guardrail = {
        detail: 'Do not sound like: generic AI SaaS landing page copy.',
        rule: 'guardrail' as const,
      };
      const policy = makePolicy({ judgeViolations: [guardrail] });
      const { service } = makeService({ policy });

      await expect(
        service.assertPostPublishable({
          ...scope,
          isHumanApproval: false,
          isPolicyBound: true,
        }),
      ).resolves.toBeUndefined();
      expect(policy.recordViolations).toHaveBeenCalledWith(
        'org-1',
        'post-1',
        [expect.objectContaining(guardrail)],
        undefined,
      );
    });

    it('holds a video with a guardrail note until it is confirmed, and keeps both reasons', async () => {
      const guardrail = {
        detail: 'Do not sound like: generic AI SaaS landing page copy.',
        rule: 'guardrail' as const,
      };
      const policy = makePolicy({
        format: 'video',
        judgeViolations: [guardrail],
      });
      const { service } = makeService({ policy });

      const error = await service
        .assertPostPublishable({
          ...scope,
          isHumanApproval: false,
          isPolicyBound: true,
        })
        .catch((caught: unknown) => caught);
      expect(
        (error as BrandedPublishHoldException).violations.map(
          (violation) => violation.rule,
        ),
      ).toEqual(['video_always_reviewed', 'guardrail']);

      await expect(
        service.assertPostPublishable({
          ...scope,
          isConfirmedInConversation: true,
          isHumanApproval: false,
          isPolicyBound: true,
        }),
      ).resolves.toBeUndefined();
    });

    it('still holds a hard rule the person confirmed past, and keeps every violation', async () => {
      const policy = makePolicy({
        format: 'video',
        judgeViolations: [
          { detail: 'Mentions a banned topic.', rule: 'banned_topic' },
        ],
      });
      const { service } = makeService({ policy });

      const error = await service
        .assertPostPublishable({
          ...scope,
          isConfirmedInConversation: true,
          isHumanApproval: false,
          isPolicyBound: true,
        })
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(BrandedPublishHoldException);
      expect(
        (error as BrandedPublishHoldException).violations.map(
          (violation) => violation.rule,
        ),
      ).toEqual(['video_always_reviewed', 'banned_topic']);
    });

    it('holds the same video when nobody confirmed it', async () => {
      const policy = makePolicy({ format: 'video' });
      const { service } = makeService({ policy });

      await expect(
        service.assertPostPublishable({
          ...scope,
          isConfirmedInConversation: false,
          isHumanApproval: false,
          isPolicyBound: true,
        }),
      ).rejects.toBeInstanceOf(BrandedPublishHoldException);
    });

    it('does not read the Policy for a human approval or an unbound origin', async () => {
      const policy = makePolicy({ format: 'video' });
      const { service } = makeService({ policy });

      await service.assertPostPublishable({
        ...scope,
        isHumanApproval: true,
        isPolicyBound: true,
      });
      await service.assertPostPublishable({
        ...scope,
        isHumanApproval: false,
        isPolicyBound: false,
      });

      expect(policy.describePost).not.toHaveBeenCalled();
    });

    it('holds new text on every platform when any one breaks the Policy', async () => {
      const policy = makePolicy({
        judgeViolations: [
          {
            detail: 'Touches the banned topic "politics".',
            rule: 'banned_topic',
          },
        ],
      });
      const { service } = makeService({ policy });
      const { platform: _platform, postId: _postId, ...text } = FACTS;

      await expect(
        service.findPolicyHoldForText(text, ['twitter', 'linkedin']),
      ).resolves.toEqual({
        brandId: 'brand-1',
        reason: 'policy_violation',
        violations: [
          {
            detail: 'Touches the banned topic "politics".',
            rule: 'banned_topic',
          },
        ],
      });
      expect(policy.buildEvaluation).toHaveBeenCalledTimes(2);
    });

    describe('preview before a conversation confirmation', () => {
      it('lists the rules a saved post would break and writes nothing', async () => {
        const policy = makePolicy({ format: 'video' });
        const { service } = makeService({ policy });

        await expect(
          service.previewViolationsForPost('org-1', 'post-1'),
        ).resolves.toEqual([
          expect.objectContaining({ rule: 'video_always_reviewed' }),
        ]);
        expect(policy.recordViolations).not.toHaveBeenCalled();
        expect(policy.withPostCapLock).not.toHaveBeenCalled();
      });

      it('judges a saved post at the time the action would move it to', async () => {
        const policy = makePolicy({});
        const { service } = makeService({ policy });
        const now = new Date('2026-12-07T09:00:00.000Z');

        await service.previewViolationsForPost('org-1', 'post-1', now);

        expect(policy.buildEvaluation).toHaveBeenCalledWith(
          { ...FACTS, publishAt: now },
          { isJudgeEnabled: true },
          undefined,
        );
      });

      it('puts a receipt that is not cleared first, as the rule a hold records', async () => {
        const policy = makePolicy({ format: 'video' });
        const { service } = makeService({
          policy,
          receipt: { id: 'receipt-1', mode: 'approved_brand', state: 'review' },
        });

        const violations = await service.previewViolationsForPost(
          'org-1',
          'post-1',
        );

        expect(violations.map((violation) => violation.rule)).toEqual([
          'generation_review',
          'video_always_reviewed',
        ]);
        expect(violations[0]?.detail).toContain('generation receipt');
      });

      it('lists the rules new text would break, and none for a post that is not saved', async () => {
        const policy = makePolicy({ format: 'video' });
        const { service } = makeService({ policy });
        const { postId: _postId, ...draft } = FACTS;

        await expect(service.previewViolationsForText(draft)).resolves.toEqual([
          expect.objectContaining({ rule: 'video_always_reviewed' }),
        ]);

        policy.describePost.mockResolvedValue(null);
        await expect(
          service.previewViolationsForPost('org-1', 'missing'),
        ).resolves.toEqual([]);
      });

      it('leaves a tone guardrail out, since it is recorded and never holds', async () => {
        const policy = makePolicy({
          judgeViolations: [
            { detail: 'Sounds like a press release.', rule: 'guardrail' },
          ],
        });
        const { service } = makeService({ policy });

        await expect(
          service.previewViolationsForPost('org-1', 'post-1'),
        ).resolves.toEqual([]);
      });

      it('finds nothing to say when the Policy and the receipt allow the post', async () => {
        const { service } = makeService({});

        await expect(
          service.previewViolationsForPost('org-1', 'post-1'),
        ).resolves.toEqual([]);
      });
    });
  });

  describe('a brand that requires a person to approve every post', () => {
    type Request = Parameters<
      BrandedPublishHoldService['assertPostPublishable']
    >[0];

    async function holdOf(
      request: Partial<Request>,
      judgeViolations: IBrandPolicyViolation[] = [],
      format: BrandPolicyDraftFacts['format'] = 'text',
    ) {
      const { service } = makeService({
        policy: makePolicy({
          format,
          isMemberApprovalRequired: true,
          judgeViolations,
        }),
      });
      const error = await service
        .assertPostPublishable({
          ...scope,
          isHumanApproval: false,
          isPolicyBound: false,
          ...request,
        })
        .catch((caught: unknown) => caught);
      return error instanceof BrandedPublishHoldException
        ? error.getResponse()
        : error;
    }

    it.each<[string, Partial<Request>]>([
      ['an API key, the CLI or an agent', {}],
      ['a workflow', { isPolicyBound: true }],
      [
        'a yes the agent only reported',
        { isConfirmedInConversation: true, isPolicyBound: true },
      ],
    ])('holds %s', async (_name, request) => {
      await expect(holdOf(request)).resolves.toMatchObject({
        code: 'member_approval_required',
        title: 'A person must approve this post',
      });
    });

    it.each<[string, Partial<Request>]>([
      ['in the app', { isHumanApproval: true, isMemberApproved: true }],
      ['on a card', { isMemberApproved: true, isPolicyBound: true }],
      ['in the Genfeed agent thread', { isMemberApproved: true }],
    ])('publishes what the person approved %s', async (_name, request) => {
      await expect(holdOf(request, [], 'video')).resolves.toBeUndefined();
    });

    it.each<[string, Partial<Request>, boolean]>([
      [
        'a person approves it in the app',
        { isHumanApproval: true, isMemberApproved: true },
        true,
      ],
      ['a person approves it on a card', { isMemberApproved: true }, true],
      ['the brand drops the rule', {}, false],
    ])(
      'takes the stale reason off the post once %s',
      async (_name, request, isMemberApprovalRequired) => {
        const policy = makePolicy({ isMemberApprovalRequired });
        let reasons = ['member_approval_required', 'format_review'];
        policy.clearMemberApprovalViolation.mockImplementation(async () => {
          reasons = reasons.filter(
            (rule) => rule !== 'member_approval_required',
          );
        });
        const { service } = makeService({ policy });

        await service.assertPostPublishable({
          ...scope,
          isHumanApproval: false,
          isPolicyBound: false,
          ...request,
        });

        expect(reasons).toEqual(['format_review']);
      },
    );

    it('still holds a banned topic the person approved on a card', async () => {
      await expect(
        holdOf({ isMemberApproved: true, isPolicyBound: true }, [
          { detail: 'Mentions a banned topic.', rule: 'banned_topic' },
        ]),
      ).resolves.toMatchObject({ code: 'brand_policy_held' });
    });

    it('does not promise that a card releases a post another rule keeps held', async () => {
      await expect(
        holdOf({ isPolicyBound: true }, [
          { detail: 'Mentions a banned topic.', rule: 'banned_topic' },
        ]),
      ).resolves.toMatchObject({ code: 'brand_policy_held' });
    });
  });
});

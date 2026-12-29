import type { IPublishApprovalHold } from '@api/publish-approvals/publish-approval-hold';
import {
  BRAND_POLICY_CHECK_UNAVAILABLE_MESSAGE,
  BRAND_POLICY_TEXT_TOO_LONG_DETAIL,
  BRAND_POLICY_TEXT_TOO_LONG_MESSAGE,
} from '@api/services/brand-publish-policy/brand-policy-check.constants';
import type {
  BrandPolicyDraftFacts,
  BrandPolicyEvaluationOptions,
  BrandPublishPolicyService,
} from '@api/services/brand-publish-policy/brand-publish-policy.service';
import { hashBrandedGenerationTextV1 } from '@api/services/branded-generation-receipts/branded-generation-hash.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { AgentAutonomyMode, AgentPublishDecision } from '@genfeedai/contracts';
import { evaluateAgentPublishPolicy } from '@genfeedai/contracts/api-types/contracts/agent-publish-policy.contract';
import {
  MEMBER_APPROVAL_VIOLATION,
  withoutConversationClearedViolations,
} from '@genfeedai/contracts/api-types/contracts/brand-publish-policy.contract';
import type { IBrandPolicyViolation } from '@genfeedai/contracts/interfaces';
import {
  BrandOsRevisionStatus,
  type Prisma,
  type PrismaClient,
} from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { ConflictException } from '@nestjs/common';

const TEXT_LOOKUP_LIMIT = 20;

type HoldPrisma = Pick<
  PrismaClient,
  'brandedGenerationReceipt' | 'brandOsRevision' | 'post'
>;

type HoldPolicy = Pick<
  BrandPublishPolicyService,
  | 'buildEvaluation'
  | 'clearMemberApprovalViolation'
  | 'describePost'
  | 'findMemberApprovalBrandId'
  | 'recordViolations'
  | 'withPostCapLock'
>;

/** Who said yes to this publish; nobody, when empty. */
type PolicyConfirmation = Omit<BrandPolicyEvaluationOptions, 'isJudgeEnabled'>;

export type BrandedPublishHoldReason =
  | 'needs_review'
  | 'provisional_brand'
  | 'policy_violation';

export type BrandedPublishHold =
  | {
      brandId: string;
      receiptId: string;
      reason: Exclude<BrandedPublishHoldReason, 'policy_violation'>;
    }
  | {
      brandId: string;
      reason: 'policy_violation';
      /** The brand Policy rules the post broke (#7339). */
      violations: IBrandPolicyViolation[];
    };

const HOLD_MESSAGES: Record<BrandedPublishHoldReason, string> = {
  needs_review:
    'This post is held: its generation receipt is not cleared (validation is unavailable or unconfirmed). An owner, admin or creator must approve it in the app before it can publish.',
  policy_violation:
    'This post is held: it breaks the brand Policy. An owner, admin or creator must approve it in the app before it can publish.',
  provisional_brand:
    'This post is held: it was generated from a provisional brand kit that nobody has approved. An owner, admin or creator must approve it in the app, or the brand needs an approved kit, before it can publish.',
};

/** A cleared receipt, or a raw one a member chose to generate without the brand. */
function isCleared(receipt: { mode: string; state: string }): boolean {
  return receipt.state === 'ready' || receipt.mode === 'raw';
}

/** Raised when a receipt-bound post may not be published unattended. */
export class BrandedPublishHoldException extends ConflictException {
  public readonly receiptId?: string;
  public readonly reason: BrandedPublishHoldReason;
  public readonly violations: IBrandPolicyViolation[];

  constructor(hold: BrandedPublishHold) {
    const isPolicy = hold.reason === 'policy_violation';
    const isCheckUnavailable =
      isPolicy &&
      hold.violations.length > 0 &&
      hold.violations.every(
        (violation) => violation.rule === 'policy_judge_unavailable',
      );
    // Only the person's own approval is missing: one on a card releases it.
    const isMemberApprovalMissing =
      isPolicy &&
      hold.violations.some(({ rule }) => rule === 'member_approval_required') &&
      withoutConversationClearedViolations(
        blockingViolations(hold.violations),
        true,
      ).length === 0;
    const isTextTooLong =
      isCheckUnavailable &&
      hold.violations.some(
        ({ detail }) => detail === BRAND_POLICY_TEXT_TOO_LONG_DETAIL,
      );
    const detail = isCheckUnavailable
      ? isTextTooLong
        ? BRAND_POLICY_TEXT_TOO_LONG_MESSAGE
        : BRAND_POLICY_CHECK_UNAVAILABLE_MESSAGE
      : isMemberApprovalMissing
        ? MEMBER_APPROVAL_VIOLATION.detail
        : HOLD_MESSAGES[hold.reason];
    super({
      ...(isPolicy
        ? {
            code: isCheckUnavailable
              ? 'brand_policy_check_unavailable'
              : isMemberApprovalMissing
                ? 'member_approval_required'
                : 'brand_policy_held',
            violations: isCheckUnavailable
              ? [
                  {
                    rule: 'policy_judge_unavailable',
                    detail: 'The Policy check is unavailable.',
                  },
                ]
              : hold.violations,
          }
        : {
            brandedGenerationReceiptId: hold.receiptId,
            code: 'branded_receipt_held',
          }),
      detail,
      holdReason: hold.reason,
      title: isCheckUnavailable
        ? 'Policy check unavailable'
        : isMemberApprovalMissing
          ? 'A person must approve this post'
          : 'Post held for review',
    });
    // Nest names an exception with an object body after its class; a failed
    // workflow run keeps only the message, so the reason has to be there too.
    this.message = detail;
    this.receiptId = isPolicy ? undefined : hold.receiptId;
    this.reason = hold.reason;
    this.violations = isPolicy ? hold.violations : [];
  }
}

/**
 * The rules the brand Policy says a draft breaks, judged through the single
 * publish gate for a publish a workflow or MCP asked for. Those requests chose
 * to publish, so autonomy, brand and channel are theirs; the Policy is what
 * binds them. Null when the gate permits the publish.
 */
async function judgePolicy(
  policy: HoldPolicy,
  facts: BrandPolicyDraftFacts,
  transaction?: Prisma.TransactionClient,
  confirmation: PolicyConfirmation = {},
): Promise<IBrandPolicyViolation[] | null> {
  const brandPolicy = await policy.buildEvaluation(
    facts,
    { ...confirmation, isJudgeEnabled: true },
    transaction,
  );
  const result = evaluateAgentPublishPolicy({
    autonomyMode: AgentAutonomyMode.AUTO_PUBLISH,
    brandAllowsAutoPublish: true,
    brandPolicy,
    channelAllowsAutoPublish: true,
  });
  return result.decision === AgentPublishDecision.DENIED
    ? (result.policyViolations ?? [])
    : null;
}

/** A tone guardrail is the judge's opinion of style: recorded, never a hold by itself (#12523). */
function blockingViolations(
  violations: readonly IBrandPolicyViolation[],
): IBrandPolicyViolation[] {
  return violations.filter((violation) => violation.rule !== 'guardrail');
}

interface PolicyEvaluation {
  hold: BrandedPublishHold | null;
  /** What to record on the post: the broken rules, or the guardrail notes of a post that passes. */
  recorded: IBrandPolicyViolation[];
}

async function evaluatePolicyHold(
  policy: HoldPolicy,
  facts: BrandPolicyDraftFacts,
  transaction?: Prisma.TransactionClient,
  confirmation: PolicyConfirmation = {},
): Promise<PolicyEvaluation> {
  const violations = await judgePolicy(
    policy,
    facts,
    transaction,
    confirmation,
  );
  if (!violations) return { hold: null, recorded: [] };
  // A tone guardrail ("do not sound like") is the judge's opinion of style, and
  // it answers differently on near-identical copy (#12523). It is recorded on
  // the post for its reviewer and never holds the publish by itself.
  const blocking = blockingViolations(violations);
  if (blocking.length === 0 && violations.length > 0)
    return { hold: null, recorded: violations };
  // The person confirmed this publish in the conversation, or approved it
  // themselves: that is the review the soft rules ask for. Any hard rule among the violations still holds it.
  // The guardrail notes are the judge's opinion for the reviewer and outlive
  // the review hold, so they stay recorded on the post.
  if (
    (confirmation.isConversationConfirmed || confirmation.isMemberApproved) &&
    blocking.length > 0
  ) {
    const outstanding = withoutConversationClearedViolations(
      blocking,
      confirmation.isMemberApproved,
    );
    if (outstanding.length === 0)
      return {
        hold: null,
        recorded: violations.filter(
          (violation) => violation.rule === 'guardrail',
        ),
      };
    // Only the check that could not run still blocks. With the rules the person
    // already cleared in the hold, it read as a broken Policy.
    if (outstanding.every(({ rule }) => rule === 'policy_judge_unavailable'))
      return {
        hold: {
          brandId: facts.brandId,
          reason: 'policy_violation',
          violations: outstanding,
        },
        recorded: violations,
      };
  }
  return {
    hold: { brandId: facts.brandId, reason: 'policy_violation', violations },
    recorded: violations,
  };
}

/** The receipt hold as the rule recorded on a post, so a preview and a hold read alike. */
function receiptViolations(
  hold: BrandedPublishHold | null,
): IBrandPolicyViolation[] {
  return hold && hold.reason !== 'policy_violation'
    ? [{ detail: HOLD_MESSAGES[hold.reason], rule: 'generation_review' }]
    : [];
}

/**
 * Keeps unattended publishing from sending out text its brand receipt did not
 * clear (#5786). The receipt, not the post, is the authority: a post bound to
 * an approved or provisional receipt that is not `ready` is held until a member
 * approves it in the app, or, for a provisional receipt, until the brand has an
 * approved kit. Posts with no receipt, and raw posts a member chose to
 * generate without the brand, are not held.
 *
 * A workflow or MCP publish is also held while it breaks the brand Policy
 * (#7339), and the broken rules are recorded on the post for its reviewer.
 */
export class BrandedPublishHoldService implements IPublishApprovalHold {
  constructor(
    private readonly prisma: HoldPrisma,
    private readonly policy: HoldPolicy,
  ) {}

  @Traced()
  async findHold(
    organizationId: string,
    postId: string,
  ): Promise<BrandedPublishHold | null> {
    const post = await this.prisma.post.findFirst({
      select: { brandId: true },
      where: scopedWhere(organizationId, { id: postId }),
    });
    if (!post) return null;
    const receipts = await this.prisma.brandedGenerationReceipt.findMany({
      orderBy: { updatedAt: 'desc' },
      select: { id: true, mode: true, state: true },
      take: 1,
      // Cleared and raw receipts never hold, so only the rest need the JSON
      // path comparison.
      where: scopedWhere(organizationId, {
        brandId: post.brandId,
        mode: { not: 'raw' },
        projection: { equals: postId, path: ['artifact', 'id'] },
        state: { not: 'ready' },
      }),
    });
    return this.holdFor(organizationId, post.brandId, receipts);
  }

  /**
   * The hold on text that is about to be copied into a new post (the workflow
   * publish node saves a fresh post from a caption). Identical text that any
   * receipt cleared is not held; text only uncleared receipts produced is.
   */
  @Traced()
  async findHoldForText(
    organizationId: string,
    brandId: string,
    text: string,
  ): Promise<BrandedPublishHold | null> {
    const receipts = await this.prisma.brandedGenerationReceipt.findMany({
      orderBy: { updatedAt: 'desc' },
      select: { id: true, mode: true, state: true },
      take: TEXT_LOOKUP_LIMIT,
      where: scopedWhere(organizationId, {
        brandId,
        projection: {
          equals: hashBrandedGenerationTextV1(text),
          path: ['artifact', 'version'],
        },
      }),
    });
    return this.holdFor(organizationId, brandId, receipts);
  }

  @Traced()
  private async holdFor(
    organizationId: string,
    brandId: string,
    receipts: readonly { id: string; mode: string; state: string }[],
  ): Promise<BrandedPublishHold | null> {
    if (receipts.length === 0 || receipts.some(isCleared)) return null;
    const receipt = receipts[0];
    if (receipt?.mode === 'provisional_brand') {
      const approved = await this.prisma.brandOsRevision.findFirst({
        select: { id: true },
        where: scopedWhere(organizationId, {
          brandId,
          status: BrandOsRevisionStatus.APPROVED,
        }),
      });
      return approved
        ? null
        : { brandId, reason: 'provisional_brand', receiptId: receipt.id };
    }
    return receipt?.mode === 'approved_brand'
      ? { brandId, reason: 'needs_review', receiptId: receipt.id }
      : null;
  }

  /** The brand Policy hold on a saved post, with its violations recorded on it. */
  @Traced()
  async findPolicyHold(
    organizationId: string,
    postId: string,
    transaction?: Prisma.TransactionClient,
    confirmation: PolicyConfirmation = {},
  ): Promise<BrandedPublishHold | null> {
    const facts = await this.policy.describePost(
      organizationId,
      postId,
      transaction,
    );
    if (!facts) return null;
    let evaluation = await evaluatePolicyHold(
      this.policy,
      facts,
      transaction,
      confirmation,
    );
    // Outside a transaction the post is already scheduled, so the caps are
    // counted again behind any publish that is still writing its own post
    // under the brand lock (#7458). A transaction takes the lock itself.
    if (!evaluation.hold && !transaction)
      evaluation =
        (await this.policy.withPostCapLock(
          { brandId: facts.brandId, organizationId },
          async (isLocked) =>
            isLocked
              ? evaluatePolicyHold(this.policy, facts, undefined, confirmation)
              : null,
        )) ?? evaluation;
    await this.policy.recordViolations(
      organizationId,
      postId,
      evaluation.recorded,
      transaction,
    );
    return evaluation.hold;
  }

  /**
   * The hold on text a workflow is about to publish as new posts, one per
   * destination platform: any platform the Policy holds holds them all.
   */
  @Traced()
  async findPolicyHoldForText(
    facts: Omit<BrandPolicyDraftFacts, 'platform' | 'postId'>,
    platforms: readonly string[],
  ): Promise<BrandedPublishHold | null> {
    const violations: IBrandPolicyViolation[] = [];
    for (const platform of platforms.length > 0 ? platforms : ['']) {
      const { hold } = await evaluatePolicyHold(this.policy, {
        ...facts,
        platform,
      });
      if (hold?.reason === 'policy_violation')
        for (const violation of hold.violations)
          if (
            !violations.some(
              (seen) =>
                seen.rule === violation.rule &&
                seen.detail === violation.detail,
            )
          )
            violations.push(violation);
    }
    return violations.length > 0
      ? { brandId: facts.brandId, reason: 'policy_violation', violations }
      : null;
  }

  /**
   * Every rule a post about to publish would hold it for, for a preview: the
   * generation receipt that is not cleared, then the brand Policy (a tone
   * guardrail is only recorded, so it is not listed). Nothing is written, so
   * the post keeps what its last real publish recorded. `publishAt` stands in
   * for the post's own time when the action moves it.
   */
  @Traced()
  async previewViolationsForPost(
    organizationId: string,
    postId: string,
    publishAt?: Date,
  ): Promise<IBrandPolicyViolation[]> {
    const facts = await this.policy.describePost(organizationId, postId);
    if (!facts) return [];
    const receiptHold = await this.findHold(organizationId, postId);
    return [
      ...receiptViolations(receiptHold),
      ...blockingViolations(
        (await judgePolicy(
          this.policy,
          publishAt ? { ...facts, publishAt } : facts,
        )) ?? [],
      ),
    ];
  }

  /** {@link previewViolationsForPost} for text that is not a saved post yet. */
  @Traced()
  async previewViolationsForText(
    facts: BrandPolicyDraftFacts,
  ): Promise<IBrandPolicyViolation[]> {
    const receiptHold = await this.findHoldForText(
      facts.organizationId,
      facts.brandId,
      facts.text,
    );
    return [
      ...receiptViolations(receiptHold),
      ...blockingViolations((await judgePolicy(this.policy, facts)) ?? []),
    ];
  }

  /**
   * The one rule that binds every publish, not only workflows and MCP: a brand
   * that requires a person's approval also holds an API key, CLI or agent.
   */
  @Traced()
  private async findMemberApprovalHold(
    organizationId: string,
    postId: string,
    transaction?: Prisma.TransactionClient,
  ): Promise<BrandedPublishHold | null> {
    const brandId = await this.policy.findMemberApprovalBrandId(
      organizationId,
      postId,
      transaction,
    );
    if (!brandId) return null;
    const violations = [MEMBER_APPROVAL_VIOLATION];
    await this.policy.recordViolations(
      organizationId,
      postId,
      violations,
      transaction,
    );
    return { brandId, reason: 'policy_violation', violations };
  }

  @Traced()
  async assertPostPublishable(input: {
    organizationId: string;
    postId: string;
    isHumanApproval: boolean;
    isPolicyBound: boolean;
    isConfirmedInConversation?: boolean;
    isMemberApproved?: boolean;
    transaction?: Prisma.TransactionClient;
  }): Promise<void> {
    if (input.isHumanApproval) {
      await this.policy.clearMemberApprovalViolation(
        input.organizationId,
        input.postId,
        input.transaction,
      );
      return;
    }
    const receiptHold = await this.findHold(input.organizationId, input.postId);
    // A receipt hold has no Policy rule behind it, so the reason is recorded
    // on the post like one: the post page shows it to the reviewer.
    if (receiptHold) {
      await this.policy.recordViolations(
        input.organizationId,
        input.postId,
        receiptViolations(receiptHold),
        input.transaction,
      );
      throw new BrandedPublishHoldException(receiptHold);
    }
    const hold = input.isPolicyBound
      ? await this.findPolicyHold(
          input.organizationId,
          input.postId,
          input.transaction,
          {
            isConversationConfirmed: input.isConfirmedInConversation === true,
            isMemberApproved: input.isMemberApproved,
          },
        )
      : input.isMemberApproved
        ? null
        : await this.findMemberApprovalHold(
            input.organizationId,
            input.postId,
            input.transaction,
          );
    if (hold) throw new BrandedPublishHoldException(hold);
    await this.policy.clearMemberApprovalViolation(
      input.organizationId,
      input.postId,
      input.transaction,
    );
  }
}

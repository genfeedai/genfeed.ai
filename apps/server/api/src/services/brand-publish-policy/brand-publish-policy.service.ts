import { AsyncLocalStorage } from 'node:async_hooks';
import {
  harnessProfileBrandFilter,
  pickActiveHarnessProfile,
} from '@api/collections/harness-profiles/services/harness-profiles.service';
import {
  readPlatformRules,
  selectPlatformRules,
} from '@api/collections/harness-profiles/utils/harness-profile-readers.util';
import { BrandPolicyJudgeService } from '@api/services/brand-publish-policy/brand-policy-judge.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { createConcurrencyLimit } from '@api/shared/utils/create-concurrency-limit.util';
import { readRecordOrEmpty as readRecord } from '@api/shared/utils/object/read-record-or-empty.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { PostCategory, TargetExecutionState } from '@genfeedai/contracts';
import {
  BRAND_PUBLISH_POLICY_LIMITS,
  type BrandPolicyEvaluationInput,
  createDefaultBrandPublishPolicy,
  evaluateBrandPublishPolicyRules,
  findBannedPhrases,
  MEMBER_APPROVAL_VIOLATION,
  needsBrandPolicyJudge,
  parseBrandPublishPolicy,
  resolveBrandPolicyWindows,
  withoutConversationClearedViolations,
} from '@genfeedai/contracts/api-types/contracts/brand-publish-policy.contract';
import type {
  BrandPublishDraftFormat,
  BrandPublishRequiredCheck,
  IBrandPolicyViolation,
  IBrandPublishPolicy,
} from '@genfeedai/contracts/interfaces';
import { sleep } from '@genfeedai/helpers/async/sleep';
import {
  BrandOsRevisionStatus,
  IngredientCategory,
  type Prisma,
} from '@genfeedai/prisma';
import { runHandledRawSql } from '@libs/prisma/brand-limit.context';
import { Traced } from '@libs/tracing/traced';
import {
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';

type PolicyDb = Pick<
  Prisma.TransactionClient,
  | '$executeRaw'
  | '$queryRaw'
  | 'brand'
  | 'brandOsRevision'
  | 'harnessProfile'
  | 'ingredient'
  | 'post'
>;

const MAX_GUARDRAILS = 50;
const VIDEO_POST_CATEGORIES = new Set<string>([
  PostCategory.VIDEO,
  PostCategory.REEL,
]);
const VIDEO_INGREDIENT_CATEGORIES = new Set<string>([
  IngredientCategory.VIDEO,
  IngredientCategory.VIDEO_EDIT,
  IngredientCategory.AVATAR,
]);
const COUNTED_STATES = [
  TargetExecutionState.SCHEDULED,
  TargetExecutionState.PUBLISHING,
  TargetExecutionState.PUBLISHED,
];

const POST_CAP_LOCK_TRANSACTION = {
  isolationLevel: 'ReadCommitted',
  maxWait: 5000,
  timeout: 30000,
} as const;
const POST_CAP_LOCK_RETRY_MS = 100;
const POST_CAP_LOCK_WAIT_MS = 20000;
/**
 * A lock holder keeps one connection for the lock while its write takes
 * another, so holders are capped well below any pool size.
 */
const postCapLockHolders = createConcurrencyLimit(2);

/** The cap locks the current async flow holds, so a nested check never waits on its own flow. */
const heldPostCapLocks = new AsyncLocalStorage<ReadonlySet<string>>();

function postCapLockKey(organizationId: string, brandId: string): string {
  return `brand-publish-cap:v1:${organizationId}:${brandId}`;
}

/** The brand whose post caps an unattended publish consumes. */
export interface BrandPostCapScope {
  brandId: string;
  organizationId: string;
}

/** The draft facts the brand Policy is checked against. */
export interface BrandPolicyDraftFacts {
  brandId: string;
  format: BrandPublishDraftFormat;
  organizationId: string;
  /** Receipt-settled checks the draft passed. */
  passedChecks?: readonly BrandPublishRequiredCheck[];
  platform: string;
  /** Excluded from the caps, so a draft never counts against itself. */
  postId?: string;
  publishAt: Date;
  qualityScore?: number | null;
  text: string;
}

export interface BrandPolicyEvaluationOptions {
  /** The judge runs only when nothing else already holds the draft. */
  isJudgeEnabled: boolean;
  /**
   * The person confirmed this publish in the conversation, which clears the
   * rules that only ask for a review. Those no longer count as "something
   * else already holds the draft", so the judge still checks the text.
   */
  isConversationConfirmed?: boolean;
  /** The person approved it themselves, which also clears a required approval. */
  isMemberApproved?: boolean;
}

interface EffectiveBrandPolicy {
  guardrails: string[];
  policy: IBrandPublishPolicy;
}

function readStrings(value: unknown): string[] {
  return Array.isArray(value)
    ? value
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter(
          (item) =>
            item.length > 0 &&
            item.length <= BRAND_PUBLISH_POLICY_LIMITS.entryLength,
        )
    : [];
}

function unique(values: readonly string[], limit: number): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const key = value.toLocaleLowerCase('en-US');
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(value);
    if (result.length === limit) break;
  }
  return result;
}

/** A draft's format at the gate: any video makes it a video. */
export function resolveBrandPolicyDraftFormat(
  postCategory: string | null | undefined,
  ingredientCategories: readonly string[],
): BrandPublishDraftFormat {
  if (
    (postCategory && VIDEO_POST_CATEGORIES.has(postCategory)) ||
    ingredientCategories.some((category) =>
      VIDEO_INGREDIENT_CATEGORIES.has(category),
    )
  )
    return 'video';
  return ingredientCategories.length > 0 || postCategory === PostCategory.IMAGE
    ? 'image'
    : 'text';
}

/**
 * Reads a brand's active Policy (#7339) and turns a draft into the brand
 * Policy input of the single publish gate, `evaluateAgentPublishPolicy`.
 *
 * The active Policy is the Policy section of the approved Brand OS revision.
 * The prompt-only rules that shaped the draft are folded in, so the same rules
 * are checked after generation: brand and harness banned phrases join the
 * Policy's literal list, and harness guardrails and the approved voice's
 * "avoid sounding like" go to the judge. Rules limited to some platforms count
 * only for a draft on one of them. Deterministic rules run first; the
 * judge runs only when they all pass and the caller says it can matter.
 */
@Traced()
@Injectable()
export class BrandPublishPolicyService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly judge?: BrandPolicyJudgeService,
  ) {}

  async buildEvaluation(
    draftFacts: BrandPolicyDraftFacts,
    options: BrandPolicyEvaluationOptions,
    db: PolicyDb = this.prisma,
  ): Promise<BrandPolicyEvaluationInput> {
    // An unreadable schedule is judged as a publish now.
    const facts = Number.isNaN(draftFacts.publishAt.getTime())
      ? { ...draftFacts, publishAt: new Date() }
      : draftFacts;
    const isInTransaction = db !== this.prisma;
    const { guardrails, policy } = await this.loadEffectivePolicy(
      db,
      facts.organizationId,
      facts.brandId,
      facts.platform,
    );
    const input: BrandPolicyEvaluationInput = {
      draft: {
        format: facts.format,
        platform: facts.platform,
        publishAt: facts.publishAt.toISOString(),
        qualityScore:
          typeof facts.qualityScore === 'number' &&
          Number.isFinite(facts.qualityScore)
            ? Math.min(100, Math.max(0, facts.qualityScore))
            : null,
        text: facts.text,
      },
      judgeViolations: [],
      passedChecks: [...(facts.passedChecks ?? [])],
      policy,
      usage: await this.countUsage(db, facts, policy, isInTransaction),
    };
    const ruleViolations = evaluateBrandPublishPolicyRules(input);
    if (
      !options.isJudgeEnabled ||
      (!needsBrandPolicyJudge(policy) && guardrails.length === 0) ||
      (options.isConversationConfirmed || options.isMemberApproved
        ? withoutConversationClearedViolations(
            ruleViolations,
            options.isMemberApproved,
          )
        : ruleViolations
      ).length > 0
    )
      return input;
    const request = {
      bannedClaims: policy.bannedClaims,
      bannedTopics: policy.bannedTopics,
      brandId: facts.brandId,
      guardrails,
      isModerationRequired: policy.requiredChecks.includes('moderation'),
      organizationId: facts.organizationId,
      text: facts.text,
    };
    // Inside a transaction the judge only reads its cache: a model call would
    // hold the transaction's locks past its timeout. Callers judge first.
    const judged = !this.judge
      ? undefined
      : isInTransaction
        ? this.judge.peek(request)
        : await this.judge.judge(request);
    input.judgeViolations = judged ?? [
      {
        detail: this.judge
          ? 'The Policy judge had not checked this draft before the publish step, so banned topics, claims and moderation were not checked.'
          : 'The Policy judge is not available here, so banned topics, claims and moderation were not checked.',
        rule: 'policy_judge_unavailable',
      },
    ];
    return input;
  }

  /**
   * The brand's banned words and phrases that `text` contains, on one channel.
   * A literal match only: no judge and no model call.
   */
  async findBannedPhrasesIn(
    draft: Pick<
      BrandPolicyDraftFacts,
      'brandId' | 'organizationId' | 'platform' | 'text'
    >,
  ): Promise<string[]> {
    const { policy } = await this.loadEffectivePolicy(
      this.prisma,
      draft.organizationId,
      draft.brandId,
      draft.platform,
    );
    return findBannedPhrases(draft.text, policy.bannedPhrases);
  }

  /**
   * The post's brand when its approved Policy requires a person to approve
   * every post, else null.
   */
  async findMemberApprovalBrandId(
    organizationId: string,
    postId: string,
    db: PolicyDb = this.prisma,
  ): Promise<string | null> {
    const post = await db.post.findFirst({
      select: { brandId: true },
      where: scopedWhere(organizationId, { id: postId }),
    });
    if (!post) return null;
    const content = await this.readApprovedContent(
      db,
      organizationId,
      post.brandId,
    );
    return parseBrandPublishPolicy(content.policy)?.isMemberApprovalRequired
      ? post.brandId
      : null;
  }

  /**
   * Records the rules a draft broke on its review item. A raw write, so the
   * post's `updatedAt`, which review and approval versions bind to, does not
   * move; an unchanged list is not written.
   */
  async recordViolations(
    organizationId: string,
    postId: string,
    violations: readonly IBrandPolicyViolation[],
    db: PolicyDb = this.prisma,
  ): Promise<void> {
    const json = JSON.stringify(violations);
    await runHandledRawSql(
      'checked-records',
      () =>
        db.$executeRaw`UPDATE "posts" SET "policyViolations" = ${json}::jsonb WHERE "id" = ${postId} AND "organizationId" = ${organizationId} AND "isDeleted" = false AND "policyViolations" IS DISTINCT FROM ${json}::jsonb`,
    );
  }

  /**
   * Drops the required-approval reason once it no longer holds the post; any
   * other recorded rule stays. A raw write, like {@link recordViolations}.
   */
  async clearMemberApprovalViolation(
    organizationId: string,
    postId: string,
    db: PolicyDb = this.prisma,
  ): Promise<void> {
    const { rule } = MEMBER_APPROVAL_VIOLATION;
    const held = JSON.stringify([{ rule }]);
    await runHandledRawSql(
      'checked-records',
      () =>
        db.$executeRaw`UPDATE "posts" SET "policyViolations" = (SELECT COALESCE(jsonb_agg(violation ORDER BY position), '[]'::jsonb) FROM jsonb_array_elements("policyViolations") WITH ORDINALITY AS recorded(violation, position) WHERE violation->>'rule' IS DISTINCT FROM ${rule}) WHERE "id" = ${postId} AND "organizationId" = ${organizationId} AND "isDeleted" = false AND "policyViolations" @> ${held}::jsonb`,
    );
  }

  /** The categories of the attached media, for the draft format. */
  async readIngredientCategories(
    organizationId: string,
    ingredientIds: readonly string[],
    db: PolicyDb = this.prisma,
  ): Promise<string[]> {
    if (ingredientIds.length === 0) return [];
    const rows = await db.ingredient.findMany({
      select: { category: true },
      where: scopedWhere(organizationId, { id: { in: [...ingredientIds] } }),
    });
    return rows.map((row) => row.category);
  }

  /** The facts of a saved post, for a gate that only knows the post. */
  async describePost(
    organizationId: string,
    postId: string,
    db: PolicyDb = this.prisma,
  ): Promise<BrandPolicyDraftFacts | null> {
    const post = await db.post.findFirst({
      select: {
        brandId: true,
        brandedReceiptState: true,
        category: true,
        description: true,
        ingredientLinks: {
          select: { ingredient: { select: { category: true } } },
          where: { ingredient: { organizationId } },
        },
        platform: true,
        scheduledDate: true,
      },
      where: scopedWhere(organizationId, { id: postId }),
    });
    if (!post) return null;
    return {
      brandId: post.brandId,
      format: resolveBrandPolicyDraftFormat(
        post.category,
        post.ingredientLinks.map((link) => link.ingredient.category),
      ),
      organizationId,
      passedChecks:
        post.brandedReceiptState === 'ready'
          ? ['brand_validation', 'fact_check']
          : [],
      platform: post.platform ?? '',
      postId,
      publishAt: post.scheduledDate ?? new Date(),
      text: post.description,
    };
  }

  /**
   * Runs an unattended publish's SCHEDULED write under the brand's post-cap
   * lock, for services that write through their own connections. The lock is
   * held by a transaction that only locks, so `work` evaluates and writes as
   * it always did, and every publish that held the lock before has committed
   * its post by the time the next one counts. `isLocked` tells `work` to
   * evaluate again: its first evaluation, and the judge, ran before the lock.
   * A brand without caps takes no lock.
   */
  async withPostCapLock<T>(
    scope: BrandPostCapScope,
    work: (isLocked: boolean) => Promise<T>,
  ): Promise<T> {
    const key = postCapLockKey(scope.organizationId, scope.brandId);
    const held = heldPostCapLocks.getStore();
    if (held?.has(key)) return work(true);
    if (!scope.brandId) return work(false);
    const content = await this.readApprovedContent(
      this.prisma,
      scope.organizationId,
      scope.brandId,
    );
    const policy =
      parseBrandPublishPolicy(content.policy) ??
      createDefaultBrandPublishPolicy();
    if (policy.maxPostsPerDay === null && policy.maxPostsPerWeek === null)
      return work(false);
    // A waiter polls for the lock rather than blocking on it, so it holds no
    // pool connection while the holder's write needs one.
    const deadline = Date.now() + POST_CAP_LOCK_WAIT_MS;
    for (;;) {
      const attempt = () =>
        this.prisma.$transaction(async (tx) => {
          const [row] = await tx.$queryRaw<
            { isLocked: boolean }[]
          >`SELECT pg_try_advisory_xact_lock(hashtextextended(${key}, 0)) AS "isLocked"`;
          if (!row?.isLocked) return null;
          return {
            value: await heldPostCapLocks.run(
              new Set([...(held ?? []), key]),
              () => work(true),
            ),
          };
        }, POST_CAP_LOCK_TRANSACTION);
      // A flow that already holds a cap lock takes no second holder slot.
      const outcome = held?.size
        ? await attempt()
        : await postCapLockHolders(attempt);
      if (outcome) return outcome.value;
      if (Date.now() >= deadline)
        throw new ServiceUnavailableException(
          'Another publish for this brand is still taking its post slot. Try again shortly.',
        );
      await sleep(POST_CAP_LOCK_RETRY_MS);
    }
  }

  private async lockPostCaps(
    db: Pick<PolicyDb, '$queryRaw'>,
    organizationId: string,
    brandId: string,
  ): Promise<void> {
    const key = postCapLockKey(organizationId, brandId);
    if (heldPostCapLocks.getStore()?.has(key)) return;
    await db.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
  }

  private async readApprovedContent(
    db: PolicyDb,
    organizationId: string,
    brandId: string,
  ): Promise<Record<string, unknown>> {
    const revision = brandId
      ? await db.brandOsRevision.findFirst({
          select: { content: true },
          where: scopedWhere(organizationId, {
            brandId,
            status: BrandOsRevisionStatus.APPROVED,
          }),
        })
      : null;
    return readRecord(revision?.content);
  }

  private async loadEffectivePolicy(
    db: PolicyDb,
    organizationId: string,
    brandId: string,
    platform: string,
  ): Promise<EffectiveBrandPolicy> {
    const content = await this.readApprovedContent(db, organizationId, brandId);
    // A brand that has not approved a Policy runs under the default one.
    const policy =
      parseBrandPublishPolicy(content.policy) ??
      createDefaultBrandPublishPolicy();

    const brand = await db.brand.findFirst({
      select: { agentConfig: true },
      where: scopedWhere(organizationId, { id: brandId }),
    });
    const profiles = await db.harnessProfile.findMany({
      orderBy: { updatedAt: 'desc' },
      select: { content: true, isDefault: true, status: true },
      where: scopedWhere(organizationId, harnessProfileBrandFilter(brandId)),
    });
    const profile = pickActiveHarnessProfile(
      profiles.map((row) => ({
        data: readRecord(row.content),
        isDefault: row.isDefault,
        status:
          row.status === 'draft' ? ('draft' as const) : ('active' as const),
      })),
    )?.data;
    const platformRules = readPlatformRules(profile?.platformRules);
    const doNotSoundLike = readStrings(
      readRecord(readRecord(content.fields).voiceDoNotSoundLike).currentValue,
    );
    return {
      guardrails: unique(
        [
          ...readStrings(profile?.guardrails),
          ...readStrings(
            selectPlatformRules(platformRules.guardrails, platform),
          ),
          ...doNotSoundLike.map((value) => `Do not sound like: ${value}`),
        ],
        MAX_GUARDRAILS,
      ),
      policy: {
        ...policy,
        bannedPhrases: unique(
          [
            ...policy.bannedPhrases,
            ...readStrings(
              readRecord(readRecord(brand?.agentConfig).voice).bannedPhrases,
            ),
            ...readStrings(readRecord(profile?.voice).bannedPhrases),
            ...readStrings(
              selectPlatformRules(platformRules.bannedPhrases, platform),
            ),
          ],
          BRAND_PUBLISH_POLICY_LIMITS.bannedPhrases,
        ),
      },
    };
  }

  private async countUsage(
    db: PolicyDb,
    facts: BrandPolicyDraftFacts,
    policy: IBrandPublishPolicy,
    isInTransaction: boolean,
  ): Promise<BrandPolicyEvaluationInput['usage']> {
    if (policy.maxPostsPerDay === null && policy.maxPostsPerWeek === null)
      return { postsInDay: 0, postsInWeek: 0 };
    // The slot this count admits is only taken when the caller's transaction
    // writes SCHEDULED, so the lock stays held to its commit.
    if (isInTransaction)
      await this.lockPostCaps(db, facts.organizationId, facts.brandId);
    const windows = resolveBrandPolicyWindows(facts.publishAt, policy.timezone);
    const count = (start: Date, end: Date) =>
      db.post.count({
        where: scopedWhere(facts.organizationId, {
          brandId: facts.brandId,
          parentId: null,
          targetExecutionState: { in: COUNTED_STATES },
          ...(facts.postId ? { id: { not: facts.postId } } : {}),
          OR: [
            { scheduledDate: { gte: start, lt: end } },
            { publishedAt: { gte: start, lt: end }, scheduledDate: null },
          ],
        }),
      });
    return {
      postsInDay:
        policy.maxPostsPerDay === null
          ? 0
          : await count(windows.dayStart, windows.dayEnd),
      postsInWeek:
        policy.maxPostsPerWeek === null
          ? 0
          : await count(windows.weekStart, windows.weekEnd),
    };
  }
}

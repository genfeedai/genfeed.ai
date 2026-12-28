import { readArtifactRecord } from '@api/agent-artifacts/agent-artifact-material.util';
import {
  cadencePublicationDate,
  getCadenceWeek,
  resolveCadencePolicy,
} from '@api/collections/agent-strategies/services/agent-strategy-cadence.util';
import { readStrategySpend } from '@api/collections/agent-strategies/services/agent-strategy-daily-spend.util';
import {
  readBreakoutCreditUsage,
  readBreakoutMonthlyUsage,
} from '@api/collections/outliers/services/breakout-monthly-usage.util';
import { readAgentPostRoom } from '@api/collections/posts/services/agent-post-limit.util';
import { currentWorkflowAccountingScope } from '@api/collections/workflow-executions/services/workflow-accounting.context';
import { resolveBillingAccountAccess } from '@api/tenancy/billing-account-scope';
import {
  billingAccountScopedWhere,
  scopedWhere,
} from '@api/tenancy/scoped-where';
import {
  Platform,
  TargetExecutionState,
  toPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import {
  getDaysInUtcMonth,
  resolveMonthlyCreditBudget,
  resolveWeeklyCreditBudget,
} from '@genfeedai/contracts/constants';
import type {
  BreakoutLiveCapacityInput,
  BreakoutLiveCapacitySnapshot,
} from '@genfeedai/contracts/interfaces';
import type { LearningFormat } from '@genfeedai/contracts/interfaces/analytics/content-learning.interface';
import type { Prisma } from '@genfeedai/prisma';
import { z } from 'zod';

const credits = z.number().finite().nonnegative().max(Number.MAX_SAFE_INTEGER);
const capList = z
  .array(z.object({ key: z.string().min(1), creditBudget: credits }))
  .max(200)
  .refine((rows) => new Set(rows.map((row) => row.key)).size === rows.length);
const policySchema = z.object({
  dailyCreditBudget: credits.default(0),
  weeklyCreditBudget: credits.optional(),
  postsPerWeek: z.number().int().optional(),
  publishingCeilingPerWeek: z.number().int().optional(),
  readyDraftReserve: z.number().int().optional(),
  videosPerDay: z.number().int().optional(),
  timezone: z.string().default('UTC'),
});
const budgetSchema = z.object({
  monthlyCreditBudget: credits.optional(),
  perPlatformCaps: capList.default([]),
  perFormatCaps: capList.default([]),
});
const formats: LearningFormat[] = [
  'text',
  'image',
  'carousel',
  'video',
  'short',
  'thread',
];

/** Read-only advisory capacity; billing scope is resolved by the existing account authority. */
export async function readBreakoutLiveCapacity(
  tx: Prisma.TransactionClient,
  input: Readonly<BreakoutLiveCapacityInput>,
  /** Native publication caller supplies the canonical current root/group, never client input. */
  currentPublication?: Readonly<{ postId: string; groupId: string | null }>,
): Promise<BreakoutLiveCapacitySnapshot> {
  if (
    !Number.isSafeInteger(input.nowMs) ||
    !Number.isFinite(new Date(input.nowMs).getTime())
  )
    throw new RangeError('A valid capacity snapshot time is required');
  const { organizationId, brandId, credentialId, platform, strategyId } = input;
  const strategy = await tx.agentStrategy.findFirst({
    where: {
      id: strategyId,
      organizationId,
      brandId,
      isDeleted: false,
      isActive: true,
    },
    select: { config: true, policies: true, platforms: true },
  });
  if (!strategy) return { status: 'held', reason: 'missing_strategy' };
  const prismaPlatform = toPrismaCredentialPlatform(platform);
  if (!prismaPlatform) return { status: 'held', reason: 'account_unavailable' };
  const credential = await tx.credential.findFirst({
    where: {
      id: credentialId,
      organizationId,
      brandId,
      platform: prismaPlatform,
      isDeleted: false,
      isConnected: true,
    },
    select: { id: true },
  });
  const brand = await tx.brand.findFirst({
    where: { id: brandId, organizationId, isDeleted: false, isActive: true },
    select: { id: true },
  });
  if (!credential || !brand || !strategy.platforms.includes(platform))
    return { status: 'held', reason: 'account_unavailable' };
  const config = policySchema.safeParse(readArtifactRecord(strategy.config));
  const policies = readArtifactRecord(strategy.policies);
  const budgets = budgetSchema.safeParse(policies.budgetPolicy ?? {});
  if (!config.success || !budgets.success)
    return { status: 'held', reason: 'policy_unreadable' };
  const c = config.data;
  const b = budgets.data;
  if (
    b.perPlatformCaps.some(
      (row) => !Object.values(Platform).some((value) => value === row.key),
    ) ||
    b.perFormatCaps.some((row) => !formats.some((value) => value === row.key))
  )
    return { status: 'held', reason: 'policy_unreadable' };
  // A funded response's own components are exempt from pacing: its plan was admitted by it.
  const ownGenerationKeys = input.responseId
    ? (
        await tx.breakoutResponseOutput.findMany({
          where: scopedWhere(organizationId, {
            responseId: input.responseId,
            brandId,
            credentialId,
            isDeleted: false,
          }),
          select: { generationKey: true },
          take: 6,
        })
      ).map((row) => row.generationKey)
    : [];
  const now = new Date(input.nowMs);
  const spend = await readStrategySpend(
    tx,
    { id: strategyId, timezone: c.timezone },
    {
      organizationId,
      now,
      excludeRunId: currentWorkflowAccountingScope()?.workflowExecutionId,
    },
  );
  const usage = await readBreakoutMonthlyUsage(tx, {
    ...input,
    ownGenerationKeys,
    storedMonthlyUsed: spend.month.spentCredits,
  });
  if (usage.status === 'held') return usage;
  const monthlyCreditBudget = resolveMonthlyCreditBudget(
    c.dailyCreditBudget,
    b.monthlyCreditBudget,
    now,
  );
  const monthly = Math.max(
    0,
    monthlyCreditBudget -
      Math.max(usage.usedCredits, spend.month.committedCredits),
  );
  const scope = await resolveBillingAccountAccess(organizationId, tx);
  const wallet = await tx.creditBalance.findFirst({
    where: billingAccountScopedWhere(scope),
    orderBy: { createdAt: 'asc' },
    select: { balance: true, heldAmount: true, version: true },
  });
  if (
    !wallet ||
    !credits.safeParse(wallet.balance).success ||
    !credits.safeParse(wallet.heldAmount).success
  )
    return { status: 'held', reason: 'wallet_unavailable' };
  const dailyUsage = await readBreakoutCreditUsage(tx, {
    ...input,
    periodStartMs: spend.day.start.getTime(),
    periodEndMs: spend.day.end.getTime(),
    storedUsed: spend.day.spentCredits,
  });
  if (dailyUsage.status === 'held') return dailyUsage;
  const weeklyUsage = await readBreakoutCreditUsage(tx, {
    ...input,
    periodStartMs: spend.week.start.getTime(),
    periodEndMs: spend.week.end.getTime(),
    storedUsed: spend.week.spentCredits,
  });
  if (weeklyUsage.status === 'held') return weeklyUsage;
  const expectedSpend = Number(
    ((monthlyCreditBudget / getDaysInUtcMonth(now)) * now.getUTCDate()).toFixed(
      2,
    ),
  );
  const formatCaps: Partial<Record<LearningFormat, number | null>> = {};
  for (const format of formats) {
    const cap = b.perFormatCaps.find((row) => row.key === format);
    if (cap)
      formatCaps[format] = usage.dimensionUsage
        ? Math.min(
            monthly,
            Math.max(
              0,
              cap.creditBudget - (usage.dimensionUsage.formats[format] ?? 0),
            ),
          )
        : null;
  }
  const platformCap = b.perPlatformCaps.find((row) => row.key === platform);
  const policy = resolveCadencePolicy(c);
  const { start, end } = getCadenceWeek(c.timezone, now);
  const posts = await tx.post.findMany({
    where: scopedWhere(organizationId, {
      brandId,
      agentStrategyId: strategyId,
      ...(currentPublication
        ? {
            AND: [
              { id: { not: currentPublication.postId } },
              ...(currentPublication.groupId === null
                ? []
                : [
                    {
                      OR: [
                        { groupId: null },
                        { groupId: { not: currentPublication.groupId } },
                      ],
                    },
                  ]),
            ],
          }
        : {}),
      parentId: null,
      targetExecutionState: {
        in: [
          TargetExecutionState.SCHEDULED,
          TargetExecutionState.PUBLISHING,
          TargetExecutionState.PUBLISHED,
        ],
      },
      OR: [
        { publishedAt: { gte: start, lt: end } },
        { scheduledDate: { gte: start, lt: end } },
        { targetExecutionState: TargetExecutionState.PUBLISHING },
      ],
    }),
    select: {
      id: true,
      groupId: true,
      publishedAt: true,
      scheduledDate: true,
      targetExecutionState: true,
    },
    take: 1001,
  });
  const groups = new Set(
    posts
      .filter((post) => {
        const at = cadencePublicationDate(post, now);
        return at && at >= start && at < end;
      })
      .map((post) => post.groupId || post.id),
  );
  const truncated = posts.length >= 1001;
  // A new response is one more post of the agent. At publication it exists
  // already and was counted when it was written.
  const room = currentPublication
    ? null
    : await readAgentPostRoom(tx, { organizationId, strategyId }, now);
  return {
    status: 'available',
    capturedAt: now.toISOString(),
    strategyId,
    walletVersion: wallet.version,
    capUsageBasis: usage.dimensionUsage
      ? 'monthly_ledger_and_reservations'
      : 'configured_cap_usage_unavailable',
    cadenceTruncated: truncated,
    remainingPublicationSlots: truncated
      ? null
      : Math.min(
          Math.max(0, policy.ceiling - groups.size),
          room?.remainingThisWeek ?? Number.POSITIVE_INFINITY,
        ),
    budget: {
      remainingDailyCredits: Math.max(
        0,
        c.dailyCreditBudget -
          Math.max(dailyUsage.usedCredits, spend.day.committedCredits),
      ),
      remainingWeeklyCredits: Math.max(
        0,
        resolveWeeklyCreditBudget(c.dailyCreditBudget, c.weeklyCreditBudget) -
          Math.max(weeklyUsage.usedCredits, spend.week.committedCredits),
      ),
      remainingMonthlyCredits: monthly,
      availableOrganizationCredits: Math.max(
        0,
        wallet.balance - wallet.heldAmount,
      ),
      remainingPlatformCredits: platformCap
        ? usage.dimensionUsage
          ? Math.min(
              monthly,
              Math.max(
                0,
                platformCap.creditBudget -
                  (usage.dimensionUsage.platforms[platform] ?? 0),
              ),
            )
          : null
        : monthly,
      remainingPacingCredits:
        expectedSpend > 0 &&
        Math.max(0, usage.usedCredits - usage.ownCredits) > expectedSpend
          ? 0
          : monthly,
      remainingFormatCredits: formatCaps,
    },
  };
}

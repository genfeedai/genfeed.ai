import type { ApprovedGenerationQuoteConstraint } from '@api/helpers/utils/credits/generation-credit-cost.util';
import { modelBillableQuoteSnapshotSchema } from '@api/helpers/utils/credits/model-billable-quote.schema';
import { quoteSnapshotHash } from '@api/helpers/utils/credits/quote-snapshot.util';
import { replicateUsageBounds } from '@api/helpers/utils/credits/replicate-usage.util';
import type { AgentGenerationQuote } from '@genfeedai/contracts/interfaces';
import { z } from 'zod';

export const mcpApprovalPricingSchema = z
  .object({
    version: z.literal(1),
    credits: z.number().int().nonnegative(),
    billingMode: z.enum(['credits', 'byok']),
    pricingHash: z.string().regex(/^[a-f0-9]{64}$/),
    snapshot: modelBillableQuoteSnapshotSchema,
  })
  .strict()
  .superRefine((value, context) => {
    const { quotedAt: _quotedAt, ...identity } = value.snapshot;
    if (
      value.credits !==
        (value.billingMode === 'byok' ? 0 : value.snapshot.credits) ||
      value.pricingHash !== quoteSnapshotHash(identity)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Approval quote evidence is inconsistent',
      });
    }
  });

export type McpApprovalPricingEvidence = z.infer<
  typeof mcpApprovalPricingSchema
>;

export function readMcpApprovalPricing(
  value: unknown,
): McpApprovalPricingEvidence | null {
  const parsed = mcpApprovalPricingSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

// Duration estimates are display evidence only. They must never become a
// maximum-credit constraint on the rendered clip.
const avatarEstimateSchema = z
  .object({
    version: z.literal(2),
    kind: z.literal('avatar'),
    billingMode: z.enum(['byok', 'platform']),
    modelKey: z.string().min(1),
    estimatedSeconds: z.number().int().positive().nullable(),
    scriptCredits: z.number().int().nonnegative(),
    credits: z.number().int().nonnegative(),
    pricingHash: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict()
  .refine(
    ({ pricingHash, ...estimate }) =>
      pricingHash === quoteSnapshotHash(estimate) &&
      (estimate.billingMode === 'byok'
        ? estimate.credits === estimate.scriptCredits
        : estimate.estimatedSeconds !== null &&
          estimate.credits > estimate.scriptCredits),
  );

export type AvatarApprovalEstimate = z.infer<typeof avatarEstimateSchema>;

export function hasApprovalPricing(type: unknown, value: unknown): boolean {
  return type === 'avatar'
    ? avatarEstimateSchema.safeParse(value).success
    : readMcpApprovalPricing(value) !== null;
}

function describeAvatarEstimate(estimate: AvatarApprovalEstimate): string {
  const { credits, estimatedSeconds, scriptCredits } = estimate;
  const rate =
    estimatedSeconds && estimate.billingMode === 'platform'
      ? `About ${estimatedSeconds} ${estimatedSeconds === 1 ? 'second' : 'seconds'} at roughly ${Number(((credits - scriptCredits) / estimatedSeconds).toFixed(2))} credits per second of avatar video. Final cost depends on rendered duration.`
      : 'BYOK uses 0 Genfeed credits per second of avatar video.';
  return scriptCredits
    ? `${rate} The total includes ${scriptCredits} credits for the script.`
    : rate;
}

export function approvalGenerationQuote(
  value: unknown,
): (AgentGenerationQuote & { pricingSummary?: string }) | null {
  const avatar = avatarEstimateSchema.safeParse(value);
  if (avatar.success)
    return {
      credits: avatar.data.credits,
      modelKey: avatar.data.modelKey,
      isAvailable: true,
      pricingSummary: describeAvatarEstimate(avatar.data),
    };
  const pricing = readMcpApprovalPricing(value);
  if (!pricing) return null;
  const bounds =
    pricing.billingMode === 'credits'
      ? replicateUsageBounds(pricing.snapshot)
      : undefined;
  return {
    credits: pricing.credits,
    isAvailable: true,
    modelKey: pricing.snapshot.modelKey,
    ...(bounds
      ? {
          ...bounds,
          pricingSummary: `Estimated ${bounds.estimatedCredits} credits. Maximum ${bounds.maximumCredits} credits. Unused credits are returned.`,
        }
      : {}),
  };
}

export function approvalGenerationConstraint(
  value: unknown,
): ApprovedGenerationQuoteConstraint | null {
  const pricing = readMcpApprovalPricing(value);
  return pricing
    ? {
        model: pricing.snapshot.modelKey,
        unitCredits: pricing.snapshot.credits,
        billingMode: pricing.billingMode,
        pricingHash: pricing.pricingHash,
        provider: pricing.snapshot.provider,
        maximumCredits: pricing.credits,
        quantities: pricing.snapshot.quantities,
      }
    : null;
}

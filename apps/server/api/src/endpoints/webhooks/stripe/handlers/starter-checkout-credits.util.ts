import { readIsNeverPaid } from '@api/collections/credits/services/free-trial-state.util';
import type { StripeWebhookSupportService } from '@api/endpoints/webhooks/stripe/handlers/stripe-webhook-support.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ONBOARDING_STARTER_OFFER } from '@genfeedai/pricing';
import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';

type CheckoutSession = Parameters<
  StripeWebhookSupportService['resolvePaidCheckoutCredits']
>[0];

export interface StarterCheckoutCreditsDeps {
  logger: Pick<LoggerService, 'warn'>;
  prisma: PrismaService;
  support: Pick<StripeWebhookSupportService, 'resolvePaidCheckoutCredits'>;
}

/**
 * Credits an organization's PAYG checkout grants. The $5 start carries a
 * bonus for a first payment only: checkout refuses it once the organization
 * paid, and if two starter sessions were opened before the first was paid,
 * the later one grants only what was paid for.
 */
export const resolveOrganizationCheckoutCredits = traced(
  'resolveOrganizationCheckoutCredits',
  async (
    { logger, prisma, support }: StarterCheckoutCreditsDeps,
    session: CheckoutSession,
    organizationId: string,
  ): Promise<number> => {
    const credits = support.resolvePaidCheckoutCredits(session);
    if (session.metadata?.offer !== ONBOARDING_STARTER_OFFER) return credits;
    if (await readIsNeverPaid(prisma, organizationId)) return credits;
    const paidOnly = support.resolvePaidCheckoutCredits({
      ...session,
      metadata: { ...session.metadata, credits: '' },
    });
    logger.warn('Stripe starter offer after a first payment: bonus withheld', {
      credits: paidOnly,
      organizationId,
      sessionId: session.id,
    });
    return paidOnly;
  },
);

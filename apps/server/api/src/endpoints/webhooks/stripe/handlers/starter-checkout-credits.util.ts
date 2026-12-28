import { readIsNeverPaid } from '@api/collections/credits/services/never-paid-state.util';
import type { StripeWebhookSupportService } from '@api/endpoints/webhooks/stripe/handlers/stripe-webhook-support.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ActivitySource } from '@genfeedai/contracts';
import { ONBOARDING_STARTER_OFFER } from '@genfeedai/pricing';
import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';

type CheckoutSession = Parameters<
  StripeWebhookSupportService['resolvePaidCheckoutCredits']
>[0];

export interface StarterCheckoutCreditsDeps {
  logger: Pick<LoggerService, 'warn'>;
  prisma: PrismaService;
  support: Pick<
    StripeWebhookSupportService,
    | 'addPurchasedCredits'
    | 'buildCheckoutSessionCreditReference'
    | 'resolvePaidCheckoutCredits'
    | 'withCheckoutClaim'
  >;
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

/**
 * Grants an organization's PAYG checkout once. Two $5 sessions of one
 * organization can be paid at the same moment: only one at a time may look for
 * an earlier payment and grant, or both would find none and carry the bonus.
 */
export const grantOrganizationCheckoutCredits = traced(
  'grantOrganizationCheckoutCredits',
  async (
    deps: StarterCheckoutCreditsDeps,
    session: CheckoutSession,
    organizationId: string,
  ): Promise<{ credits: number; isGranted: boolean }> => {
    const { support } = deps;
    const grant = async () => {
      const credits = await resolveOrganizationCheckoutCredits(
        deps,
        session,
        organizationId,
      );
      const isGranted = await support.addPurchasedCredits(
        organizationId,
        credits,
        ActivitySource.PAY_AS_YOU_GO,
        `Credit pack purchase (${credits} credits)`,
        support.buildCheckoutSessionCreditReference(
          'organization-payment',
          session.id,
          session.metadata?.userId,
        ),
      );
      return { credits, isGranted };
    };
    return session.metadata?.offer === ONBOARDING_STARTER_OFFER
      ? await support.withCheckoutClaim(
          `stripe-starter-offer:lock:${organizationId}`,
          grant,
        )
      : await grant();
  },
);

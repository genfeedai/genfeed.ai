import { HOUR_MS, MINUTE_MS } from '@api/agent-auth/agent-signup.constants';
import {
  agentSignupClaimUrl,
  agentSignupRedirectUrls,
} from '@api/agent-auth/utils/agent-signup-claim-url.util';
import { isAgentSignupOpen } from '@api/agent-auth/utils/agent-signup-switch.util';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { CheckoutCustomerService } from '@api/services/integrations/stripe/services/checkout-customer.service';
import { StripeService } from '@api/services/integrations/stripe/services/stripe.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { AGENT_SIGNUP_OFFER } from '@genfeedai/pricing';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

/** Stripe takes 30 minutes to 24 hours; both ends leave room for clock drift. */
const MIN_CHECKOUT_MS = 31 * MINUTE_MS;
const MAX_CHECKOUT_MS = 23 * HOUR_MS;

type CheckoutSession = Awaited<
  ReturnType<StripeService['createPaymentSession']>
>;

type AgentSignupPayment =
  | { claim_url?: string; payment_status: 'paid' }
  | { payment_status: 'processing' }
  | {
      checkout_expires: string;
      checkout_url: string;
      payment_status: 'unpaid';
    };

/**
 * The payment link an agent hands to its person (#6760). A workspace nobody
 * has claimed has one open link at a time and is paid for once, so asking
 * again returns the same link, or says the payment is in.
 */
@Traced()
@Injectable()
export class AgentSignupPaymentService {
  constructor(
    private readonly checkoutCustomerService: CheckoutCustomerService,
    private readonly configService: ConfigService,
    private readonly platformSettingsService: PlatformSettingsService,
    private readonly prisma: PrismaService,
    private readonly stripeService: StripeService,
  ) {}

  async getPayment(user: AuthenticatedUser): Promise<AgentSignupPayment> {
    try {
      return await this.preparePayment(user);
    } catch (error) {
      // Whatever Stripe refused (our own expired key, an outage), the agent
      // can only wait: Stripe's status and message stay in the logs.
      const { default: Stripe } = await import('stripe');
      if (error instanceof Stripe.errors.StripeError) {
        throw new ServiceUnavailableException(
          'Payments are not available right now. Try again later.',
          { cause: error },
        );
      }
      throw error;
    }
  }

  private async preparePayment(
    user: AuthenticatedUser,
  ): Promise<AgentSignupPayment> {
    const signup = await this.findSignup(user);
    if (signup.paidAt) {
      return this.describePaid(signup.checkoutSessionId);
    }

    const current = await this.readSession(signup.checkoutSessionId);
    if (current && current.status !== 'expired') {
      return this.describe(current);
    }

    const created = await this.createSession(user, signup.expiresAt);
    // sql-risk-audit: ignore bulk-write-tenant-review -- claims this key's own signup, scoped to its organization, only while its link is unchanged
    const { count } = await this.prisma.agentSignup.updateMany({
      data: { checkoutSessionId: created.id },
      where: {
        checkoutSessionId: signup.checkoutSessionId,
        id: signup.id,
        organizationId: user.organizationId,
        paidAt: null,
      },
    });
    if (count === 1) {
      return this.describe(created);
    }

    // A simultaneous request saved its link first. This one was never shown
    // to anybody; close it so the workspace cannot be paid for twice.
    await this.stripeService.stripe.checkout.sessions.expire(created.id);
    const winner = await this.findSignup(user);
    const session = await this.readSession(winner.checkoutSessionId);
    if (winner.paidAt) {
      return this.describePaid(winner.checkoutSessionId);
    }
    return session ? this.describe(session) : { payment_status: 'processing' };
  }

  private async findSignup(user: AuthenticatedUser) {
    const signup = user.isUnclaimedAgent
      ? await this.prisma.agentSignup.findFirst({
          select: {
            checkoutSessionId: true,
            expiresAt: true,
            id: true,
            paidAt: true,
          },
          where: { organizationId: user.organizationId, userId: user.id },
        })
      : null;
    if (!signup) {
      throw new BadRequestException({
        error: 'invalid_request',
        error_description:
          'This key does not belong to a workspace an agent registered.',
      });
    }
    return signup;
  }

  private async readSession(
    sessionId: string | null,
  ): Promise<CheckoutSession | null> {
    return sessionId
      ? this.stripeService.stripe.checkout.sessions.retrieve(sessionId)
      : null;
  }

  private async createSession(
    user: AuthenticatedUser,
    signupExpiresAt: Date,
  ): Promise<CheckoutSession> {
    if (!(await isAgentSignupOpen(this.platformSettingsService))) {
      throw new ServiceUnavailableException(
        'New payment links are not available right now. Try again later.',
      );
    }
    const appUrl = this.configService.get('GENFEEDAI_APP_URL');
    const stripePriceId = this.configService.get('STRIPE_PRICE_PAYG');
    if (!appUrl || !stripePriceId) {
      throw new ServiceUnavailableException('Payments are not configured');
    }
    if (signupExpiresAt.getTime() - Date.now() < MIN_CHECKOUT_MS) {
      throw new BadRequestException({
        error: 'expired_token',
        error_description:
          'This workspace is about to expire. Register again to get a new payment link.',
      });
    }

    const { canManageBilling, stripeCustomerId } =
      await this.checkoutCustomerService.resolveCustomer({
        organizationId: user.organizationId,
        userId: user.id,
      });
    return this.stripeService.createPaymentSession(
      stripeCustomerId,
      stripePriceId,
      appUrl,
      undefined,
      agentSignupRedirectUrls(appUrl),
      { canManageBilling, organizationId: user.organizationId },
      AGENT_SIGNUP_OFFER,
      new Date(
        Math.min(signupExpiresAt.getTime(), Date.now() + MAX_CHECKOUT_MS),
      ),
    );
  }

  /** Once paid, the agent hands its person the page that claims the workspace. */
  private describePaid(sessionId: string | null): AgentSignupPayment {
    const appUrl = this.configService.get('GENFEEDAI_APP_URL');
    return {
      ...(appUrl && sessionId
        ? { claim_url: agentSignupClaimUrl(appUrl, sessionId) }
        : {}),
      payment_status: 'paid',
    };
  }

  /** A completed session is `processing` until Stripe's webhook records it. */
  private describe(session: CheckoutSession): AgentSignupPayment {
    if (session.status !== 'open' || !session.url) {
      return { payment_status: 'processing' };
    }
    return {
      checkout_expires: new Date(session.expires_at * 1000).toISOString(),
      checkout_url: session.url,
      payment_status: 'unpaid',
    };
  }
}

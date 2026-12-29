import { randomUUID } from 'node:crypto';
import { findEventBuyerCustomerId } from '@api/events/event-buyer-customer.util';
import { normalizeEventEmail } from '@api/events/event-email.util';
import { CacheService } from '@api/services/cache/cache.service';
import { StripeService } from '@api/services/integrations/stripe/services/stripe.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { EventCurrency, EventSlug } from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import type StripeConstructor from 'stripe';

type PromotionCode = StripeConstructor.PromotionCode;

/** Stripe refuses a Checkout Session that ends sooner than 30 minutes out. */
const MIN_SESSION_SECONDS = 31 * 60;
const MAX_SESSION_SECONDS = 24 * 60 * 60;
/** How long one checkout may hold a limited code while its session is made. */
const CLAIM_TTL_SECONDS = 60;
/** A delayed payment can leave a checkout unsettled for days. */
const UNSETTLED_WINDOW_MS = 30 * 24 * 60 * 60_000;

export interface FilmDiscount {
  promotionCodeId: string;
  /** Set when the session cannot take the code itself, which is tied to a customer it does not have. */
  couponId?: string;
  /** Unix seconds after which the session must no longer be payable. */
  sessionExpiresAt?: number;
  /** Redemptions allowed, however the discount was applied. */
  maxRedemptions?: number;
}

export interface FilmDiscountBuyer {
  email: string;
  slug: EventSlug;
}

/**
 * Film discounts are promotion codes restricted to one customer, with the event
 * slug in `metadata.filmEvent`. A signed-in buyer's session is that customer's,
 * so it takes the code. Anyone else pays as a guest and gets the code's coupon,
 * which Stripe does not count against the code, so the code's limits are kept
 * here. A lookup that fails leaves the film at full price.
 */
@Traced()
@Injectable()
export class EventFilmDiscountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stripeService: StripeService,
    private readonly cacheService: CacheService,
    private readonly loggerService: LoggerService,
  ) {}

  /** The discount this address can use on this quote. Creates and changes nothing. */
  async find(
    input: FilmDiscountBuyer & {
      amountCents: number;
      currency: EventCurrency;
      /** The customer the session is opened for, when the buyer is signed in. */
      sessionCustomerId: string | undefined;
    },
  ): Promise<FilmDiscount | undefined> {
    try {
      for (const customerId of await this.customerIds(input)) {
        const codes = await this.stripeService.stripe.promotionCodes.list({
          active: true,
          customer: customerId,
          expand: [
            'data.promotion.coupon',
            'data.restrictions.currency_options',
          ],
          limit: 100,
        });
        for (const code of codes.data) {
          if (code.metadata?.filmEvent !== input.slug) continue;
          const discount = await this.eligible(code, customerId, input);
          if (discount) return discount;
        }
      }
    } catch (error: unknown) {
      this.warn('Event film promotion lookup failed', error);
    }
    return undefined;
  }

  /**
   * Opens a session with the discount. A code with a redemption limit is held
   * while that happens: any other unpaid session carrying it is closed first, so
   * only one can ever be paid. When that cannot be guaranteed, or Stripe refuses
   * the discount, the session opens at full price.
   */
  async redeem<T>(
    discount: FilmDiscount | undefined,
    buyer: FilmDiscountBuyer,
    open: (applied: FilmDiscount | undefined) => Promise<T>,
  ): Promise<T> {
    const openDiscounted = async () => {
      try {
        return await open(discount);
      } catch (error: unknown) {
        // Only a refusal of what was asked; an outage is not a reason to
        // charge full price.
        if (
          (error as { type?: unknown }).type !== 'StripeInvalidRequestError'
        ) {
          throw error;
        }
        this.warn('Event film discount was refused', error);
        return open(undefined);
      }
    };
    if (!discount) return open(undefined);
    if (discount.maxRedemptions === undefined) return openDiscounted();

    const key = `event-film-discount:${discount.promotionCodeId}`;
    const token = randomUUID();
    const claim = await this.cacheService.acquireOwnedClaim(
      key,
      token,
      CLAIM_TTL_SECONDS,
    );
    if (claim !== 'claimed') return open(undefined);
    try {
      return (await this.closeOtherSessions(discount, buyer))
        ? await openDiscounted()
        : await open(undefined);
    } finally {
      await this.cacheService.releaseOwnedClaim(key, token);
    }
  }

  /**
   * The customers a discount for this address can sit on: the one the session is
   * opened for, the verified account's, and the event-buyer one. Lookup only.
   */
  private async customerIds(input: {
    email: string;
    sessionCustomerId: string | undefined;
  }): Promise<string[]> {
    // tenant-scope-ignore: users belong to no organization; only the discounts of this address are read from the account.
    const users = await this.prisma.user.findMany({
      select: { email: true, stripeCustomerId: true },
      take: 10,
      where: {
        email: { equals: input.email, mode: 'insensitive' },
        emailVerified: true,
        isDeleted: false,
        stripeCustomerId: { not: null },
      },
    });
    // Case-insensitive matching reads `_` and `%` as wildcards.
    const user = users.find(
      ({ email }) => email && normalizeEventEmail(email) === input.email,
    );
    const ids = [
      input.sessionCustomerId,
      user?.stripeCustomerId,
      await findEventBuyerCustomerId(
        this.stripeService.stripe.customers,
        input.email,
      ),
    ];
    return [...new Set(ids.filter((id): id is string => Boolean(id)))];
  }

  private async eligible(
    code: PromotionCode,
    customerId: string,
    input: FilmDiscountBuyer & {
      amountCents: number;
      currency: EventCurrency;
      sessionCustomerId: string | undefined;
    },
  ): Promise<FilmDiscount | undefined> {
    const { coupon } = code.promotion;
    if (!coupon || typeof coupon === 'string' || !coupon.valid) return;

    const { restrictions } = code;
    if (restrictions.minimum_amount !== null) {
      const minimum =
        restrictions.currency_options?.[input.currency]?.minimum_amount ??
        (restrictions.minimum_amount_currency === input.currency
          ? restrictions.minimum_amount
          : undefined);
      // A minimum with no figure for this currency cannot be checked.
      if (minimum === undefined || input.amountCents < minimum) return;
    }

    const limits = [code.max_redemptions, coupon.max_redemptions].filter(
      (limit): limit is number => limit !== null,
    );
    const discount: FilmDiscount = {
      maxRedemptions: limits.length ? Math.min(...limits) : undefined,
      promotionCodeId: code.id,
    };
    if (discount.maxRedemptions !== undefined) {
      const { completed } = await this.sessionsCarrying(code.id, input);
      if (code.times_redeemed + completed >= discount.maxRedemptions) return;
    }
    // Stripe checks the rest itself when the session takes the code.
    if (customerId === input.sessionCustomerId) return discount;

    const now = Math.floor(Date.now() / 1000);
    const ends = [code.expires_at, coupon.redeem_by].filter(
      (end): end is number => end !== null,
    );
    const endsAt = ends.length ? Math.min(...ends) : undefined;
    if (endsAt !== undefined && endsAt < now + MIN_SESSION_SECONDS) return;
    if (
      restrictions.first_time_transaction &&
      (await this.hasPaidBefore(customerId, input.email))
    ) {
      return;
    }
    return {
      ...discount,
      couponId: coupon.id,
      sessionExpiresAt:
        endsAt !== undefined && endsAt < now + MAX_SESSION_SECONDS
          ? endsAt
          : undefined,
    };
  }

  private async hasPaidBefore(
    customerId: string,
    email: string,
  ): Promise<boolean> {
    // tenant-scope-ignore: event orders belong to no organization; they are counted by buyer address.
    const orders = await this.prisma.eventOrderCheckout.count({
      where: { order: { is: { email } }, status: 'paid' },
    });
    if (orders) return true;
    const { invoices, paymentIntents } = this.stripeService.stripe;
    const [payments, bills] = await Promise.all([
      paymentIntents.list({ customer: customerId, limit: 100 }),
      invoices.list({ customer: customerId, limit: 1, status: 'paid' }),
    ]);
    return (
      bills.data.length > 0 ||
      payments.data.some((payment) => payment.status === 'succeeded')
    );
  }

  /**
   * The film checkouts of this address that carry this code: those already
   * redeemed outside Stripe's count for it, and those still open.
   */
  private async sessionsCarrying(
    promotionCodeId: string,
    buyer: FilmDiscountBuyer,
  ): Promise<{ completed: number; open: string[] }> {
    // tenant-scope-ignore: event orders belong to no organization; checkouts are read by buyer address.
    const checkouts = await this.prisma.eventOrderCheckout.findMany({
      orderBy: { createdAt: 'desc' },
      select: { stripeSessionId: true },
      take: 100,
      where: {
        filmTier: { not: null },
        order: { is: { email: buyer.email, slug: buyer.slug } },
        OR: [
          { status: 'paid' },
          {
            createdAt: { gte: new Date(Date.now() - UNSETTLED_WINDOW_MS) },
            status: 'open',
          },
        ],
        stripeSessionId: { not: null },
      },
    });
    const sessions = await Promise.all(
      checkouts.map(({ stripeSessionId }) =>
        this.stripeService.stripe.checkout.sessions.retrieve(
          stripeSessionId as string,
        ),
      ),
    );
    const carrying = sessions.filter(
      (session) => session.metadata?.filmPromotion === promotionCodeId,
    );
    return {
      // Stripe counts a paid session that took the code, but not one that took
      // the coupon, and not yet one whose payment is still pending.
      completed: carrying.filter(
        (session) =>
          session.status === 'complete' &&
          (session.metadata?.filmDiscount === 'coupon' ||
            session.payment_status === 'unpaid'),
      ).length,
      open: carrying
        .filter((session) => session.status === 'open')
        .map((session) => session.id),
    };
  }

  /** Whether the code is still unused once every other unpaid session carrying it is closed. */
  private async closeOtherSessions(
    discount: FilmDiscount,
    buyer: FilmDiscountBuyer,
  ): Promise<boolean> {
    try {
      const { completed, open } = await this.sessionsCarrying(
        discount.promotionCodeId,
        buyer,
      );
      const { checkout, promotionCodes } = this.stripeService.stripe;
      // Expiring a session that was paid a moment ago throws.
      for (const sessionId of open) {
        await checkout.sessions.expire(sessionId);
      }
      const code = await promotionCodes.retrieve(discount.promotionCodeId);
      return (
        code.active &&
        code.times_redeemed + completed < (discount.maxRedemptions ?? 0)
      );
    } catch (error: unknown) {
      this.warn('Event film promotion could not be held', error);
      return false;
    }
  }

  private warn(message: string, error: unknown): void {
    this.loggerService.warn(message, {
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

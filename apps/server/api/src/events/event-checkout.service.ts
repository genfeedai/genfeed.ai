import { createHash, randomUUID } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { BetterAuthService } from '@api/auth/better-auth/better-auth.service';
import type { AddEventLooksDto } from '@api/events/dto/add-event-looks.dto';
import type { CreateEventCheckoutDto } from '@api/events/dto/create-event-checkout.dto';
import type { FilmCheckoutDto } from '@api/events/dto/event-film.dto';
import {
  EVENT_BUYER_CUSTOMER_TYPE,
  findEventBuyerCustomerId,
} from '@api/events/event-buyer-customer.util';
import { normalizeEventEmail } from '@api/events/event-email.util';
import {
  EventFilmDiscountService,
  type FilmDiscount,
} from '@api/events/event-film-discount.service';
import { filmExtras } from '@api/events/event-film-pets';
import { filmQuote } from '@api/events/event-film-pricing';
import {
  DEFAULT_EVENT_LOCALE,
  type EventLocale,
  toEventLocale,
} from '@api/events/event-locale.util';
import { findEventLookGeneration } from '@api/events/event-look-generation';
import type { EventMetaConsent } from '@api/events/event-meta-consent';
import { EventOrderLinkService } from '@api/events/event-order-link.service';
import { EventUploadsService } from '@api/events/event-uploads.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { StripeService } from '@api/services/integrations/stripe/services/stripe.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  EVENT_PAGES,
  type EventCurrency,
  type EventPack,
  type EventPageConfig,
  type EventSlug,
  type FilmAddon,
  type FilmTier,
  filmAddonPrice,
  findEventPack,
  getEventCurrency,
  getEventPackMaxLooks,
  isEventSlug,
} from '@genfeedai/contracts/constants';
import { toPrismaJson } from '@genfeedai/prisma';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

function eventProductId(slug: EventSlug): string {
  return `event-${slug}-photos`;
}

const STRIPE_SECRET_KEY_PATTERN = /^[sr]k_(live|test)_/;

export function resolveEventConfig(slug: string): EventPageConfig {
  if (!isEventSlug(slug)) {
    throw new NotFoundException('Event');
  }
  return EVENT_PAGES[slug];
}

/** The looks asked for, without repeats, every one of which the event offers. */
function resolveEventLookKeys(
  config: EventPageConfig,
  requested: readonly string[],
): string[] {
  const offered = new Set(config.looks.map((look) => look.key));
  const keys = [...new Set(requested)];
  for (const key of keys) {
    if (!offered.has(key) || !findEventLookGeneration(config.slug, key)) {
      throw new BadRequestException(`Look "${key}" is not available.`);
    }
  }
  return keys;
}

/** The pack with this many photos, and the looks it may cover, or a refusal. */
function resolveEventPack(
  config: EventPageConfig,
  photos: number,
  lookKeys: readonly string[],
  currency: EventCurrency,
): EventPack {
  const pack = findEventPack(config, photos, currency);
  if (!pack) {
    throw new BadRequestException('That pack is not available.');
  }
  if (lookKeys.length > getEventPackMaxLooks(config, pack)) {
    throw new BadRequestException(
      `A pack of ${pack.photos} covers at most ${getEventPackMaxLooks(config, pack)} looks.`,
    );
  }
  return pack;
}

/** One-time Stripe Checkout for an event order, with no account behind it. */
@Traced()
@Injectable()
export class EventCheckoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stripeService: StripeService,
    private readonly configService: ConfigService,
    private readonly links: EventOrderLinkService,
    private readonly uploads: EventUploadsService,
    private readonly loggerService: LoggerService,
    private readonly betterAuth: BetterAuthService,
    private readonly discounts: EventFilmDiscountService,
  ) {}

  async createCheckout(
    slug: string,
    dto: CreateEventCheckoutDto,
    consent?: EventMetaConsent,
    headers: IncomingHttpHeaders = {},
  ): Promise<{ url: string }> {
    const config = resolveEventConfig(slug);
    this.assertStripeConfigured();
    const lookKeys = resolveEventLookKeys(config, dto.lookKeys);
    const upload = await this.uploads.findUsable(dto.uploadId);
    if (!upload) {
      throw new BadRequestException('Upload your photo again to continue.');
    }

    const email = normalizeEventEmail(dto.email);
    const orderId = randomUUID();
    // Pages in French, German and Spanish sell in euros, the rest in dollars.
    const currency = getEventCurrency(dto.locale ?? DEFAULT_EVENT_LOCALE);
    const pack = resolveEventPack(config, dto.photos, lookKeys, currency);
    const amountCents = pack.cents;
    const now = Date.now();

    // tenant-scope-ignore: event orders belong to no organization; the order is addressed by its own id.
    const order = await this.prisma.eventOrder.create({
      data: {
        attribution: toPrismaJson({ ...dto.attribution }),
        checkouts: {
          create: {
            amountCents,
            lookKeys,
            photos: pack.photos,
            metaConsent: consent && toPrismaJson(consent),
          },
        },
        currency,
        email,
        expiresAt: new Date(now + config.linkTtlDays * 24 * 60 * 60_000),
        id: orderId,
        locale: dto.locale ?? DEFAULT_EVENT_LOCALE,
        slug: config.slug,
        sourceKey: upload.storageKey,
        tokenHash: this.links.tokenHashFor(orderId),
      },
      include: { checkouts: true },
    });
    const checkout = order.checkouts[0];

    const locale = dto.locale ?? DEFAULT_EVENT_LOCALE;
    const url = await this.createSession({
      amountCents,
      // A buyer who backs out returns to the photo offer, not the film page.
      cancelUrl: this.links.pageUrl(config.slug, locale, '/photos'),
      checkoutId: checkout.id,
      config,
      currency,
      customerId: await this.resolveCustomerId(email, headers),
      email,
      locale,
      orderId,
      photos: pack.photos,
      successUrl: this.links.pageUrl(
        config.slug,
        locale,
        '/thanks?session_id={CHECKOUT_SESSION_ID}',
      ),
      utm: dto.attribution,
    });
    return { url };
  }

  /** More looks for a paid order, bought from its private page. */
  async addLooks(
    token: string,
    dto: AddEventLooksDto,
    headers: IncomingHttpHeaders = {},
  ): Promise<{ url: string }> {
    this.assertStripeConfigured();
    // tenant-scope-ignore: event orders belong to no organization; the order is found by its private token hash.
    const order = await this.prisma.eventOrder.findFirst({
      where: {
        expiresAt: { gt: new Date() },
        isDeleted: false,
        film: null,
        status: { in: ['generating', 'ready', 'failed'] },
        tokenHash: this.links.hashToken(token),
      },
    });
    if (!order) {
      throw new NotFoundException('Order');
    }

    const config = resolveEventConfig(order.slug);
    const lookKeys = resolveEventLookKeys(config, dto.lookKeys);
    // A further pack is sold in the currency the order was first paid in.
    const currency = order.currency === 'eur' ? 'eur' : 'usd';
    const pack = resolveEventPack(config, dto.photos, lookKeys, currency);
    const amountCents = pack.cents;
    // tenant-scope-ignore: the checkout belongs to an event order, which belongs to no organization.
    const checkout = await this.prisma.eventOrderCheckout.create({
      data: { amountCents, lookKeys, orderId: order.id, photos: pack.photos },
    });

    const locale = dto.locale ?? toEventLocale(order.locale);
    const photosUrl = this.links.pageUrl(
      config.slug,
      locale,
      `/photos/${token}`,
    );
    const url = await this.createSession({
      amountCents,
      cancelUrl: photosUrl,
      checkoutId: checkout.id,
      config,
      currency,
      customerId: await this.resolveCustomerId(order.email, headers),
      email: order.email,
      locale,
      orderId: order.id,
      photos: pack.photos,
      successUrl: `${photosUrl}?added=1`,
    });
    return { url };
  }

  /** A film has a separate private order, including when started from a paid photo. */
  async filmCheckout(
    token: string,
    dto: FilmCheckoutDto,
    consent?: EventMetaConsent,
    headers: IncomingHttpHeaders = {},
  ) {
    this.assertStripeConfigured();
    const now = new Date();
    // tenant-scope-ignore: an anonymous film is addressed only by its private token.
    const order = await this.prisma.eventOrder.findFirst({
      where: {
        tokenHash: this.links.hashToken(token),
        isDeleted: false,
        expiresAt: { gt: now },
      },
      include: {
        film: true,
        checkouts: {
          where: { status: 'open' },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });
    if (!order?.film) throw new NotFoundException('Film');
    const { film } = order;
    const currency = order.currency === 'eur' ? 'eur' : 'usd';
    const config = resolveEventConfig(order.slug);
    const { addons, amountCents } = filmQuote(
      config.film,
      film,
      dto,
      currency,
      Boolean(order.paidAt),
    );
    const orderId = order.id;
    const url = this.links.filmUrl(order.slug, orderId, order.locale);
    // One active Stripe session per order. A delayed payment must settle before another purchase.
    // sql-risk-audit: ignore bulk-write-tenant-review -- Claim one private order for checkout.
    const lock = await this.prisma.eventFilm.updateMany({
      where: {
        orderId,
        phase: {
          in: order.paidAt
            ? ['script', 'scenes', 'review', 'ready']
            : ['preview'],
        },
        OR: [
          { checkoutLock: null },
          { checkoutLock: { lt: new Date(now.getTime() - 120_000) } },
        ],
      },
      data: { checkoutLock: now },
    });
    if (!lock.count) throw new ConflictException('Film checkout unavailable');
    try {
      const customerId = await this.resolveCustomerId(order.email, headers);
      const buyer = { email: order.email, slug: config.slug };
      const discount = await this.discounts.find({
        ...buyer,
        amountCents,
        currency,
        sessionCustomerId: customerId,
      });
      const previous = order.checkouts[0];
      if (previous?.stripeSessionId) {
        const sessions = this.stripeService.stripe.checkout.sessions;
        const existing = await sessions.retrieve(previous.stripeSessionId);
        if (existing.status === 'complete')
          throw new ConflictException('Payment pending');
        if (existing.status === 'open') {
          // A session stays with the buyer it was made for: a customer's page
          // is never handed to a request that does not resolve that customer.
          if (
            existing.url &&
            (existing.customer ?? undefined) === customerId &&
            existing.metadata?.filmPromotion === discount?.promotionCodeId &&
            previous.filmTier === dto.tier &&
            previous.amountCents === amountCents &&
            previous.filmAddons.join() === addons.join()
          ) {
            // A buyer can change their choice before resuming the same Stripe session.
            await this.prisma.eventOrderCheckout.update({
              where: { id: previous.id, status: 'open' },
              data: { metaConsent: toPrismaJson(consent ?? {}) },
            });
            return { url: existing.url };
          }
          await sessions.expire(previous.stripeSessionId);
        }
        await this.prisma.eventOrderCheckout.update({
          where: { id: previous.id, status: 'open' },
          data: { status: 'expired' },
        });
      }
      const checkout = await this.prisma.eventOrderCheckout.create({
        data: {
          orderId,
          amountCents,
          filmTier: dto.tier,
          filmAddons: addons,
          metaConsent: consent && toPrismaJson(consent),
        },
      });
      return {
        url: await this.discounts.redeem(discount, buyer, (applied) =>
          this.createSession({
            config,
            currency,
            orderId,
            checkoutId: checkout.id,
            amountCents,
            customerId,
            discount: applied,
            email: order.email,
            locale: toEventLocale(order.locale),
            photos: 0,
            film: {
              tier: dto.tier,
              addons,
              extras: filmExtras(film),
              isAddition: Boolean(order.paidAt),
            },
            cancelUrl: url,
            successUrl: `${url}?session_id={CHECKOUT_SESSION_ID}`,
          }),
        ),
      };
    } finally {
      // sql-risk-audit: ignore bulk-write-tenant-review -- Release only this checkout lease.
      await this.prisma.eventFilm.updateMany({
        where: { orderId, checkoutLock: now },
        data: { checkoutLock: null },
      });
    }
  }

  private async createSession(input: {
    amountCents: number;
    cancelUrl: string;
    checkoutId: string;
    config: EventPageConfig;
    currency: EventCurrency;
    /** Set only for a signed-in buyer; see `resolveCustomerId`. */
    customerId: string | undefined;
    discount?: FilmDiscount;
    email: string;
    /** The order's language, so Stripe's page reads like the page before it. */
    locale: EventLocale;
    orderId: string;
    photos: number;
    successUrl: string;
    film?: {
      tier: FilmTier;
      addons: FilmAddon[];
      extras: number;
      isAddition: boolean;
    };
    utm?: CreateEventCheckoutDto['attribution'];
  }): Promise<string> {
    const { config, customerId, discount, film } = input;
    const products = film
      ? [
          ...(film.isAddition
            ? []
            : [
                {
                  sku: film.tier,
                  cents: config.film.tiers[film.tier].prices[input.currency],
                  quantity: 1,
                },
              ]),
          ...film.addons.map((key) => ({
            sku: key,
            cents: filmAddonPrice(config.film, input.currency, film.tier, key),
            quantity: key === 'extraPerson' ? film.extras : 1,
          })),
        ]
      : [{ sku: 'photos', cents: input.amountCents, quantity: 1 }];
    const session = await this.stripeService.stripe.checkout.sessions.create({
      // Stripe rejects a session that sets both fields. Film checkout has no
      // code box, so public codes never reach it.
      ...(discount
        ? {
            discounts: [
              discount.couponId
                ? { coupon: discount.couponId }
                : { promotion_code: discount.promotionCodeId },
            ],
          }
        : { allow_promotion_codes: !film }),
      ...(discount?.sessionExpiresAt
        ? { expires_at: discount.sessionExpiresAt }
        : {}),
      cancel_url: input.cancelUrl,
      // A signed-in buyer's purchases sit on one customer. Everyone else pays
      // as a guest with the address they gave.
      ...(customerId
        ? { customer: customerId }
        : { customer_email: input.email }),
      line_items: await Promise.all(
        products.map(async (product) => ({
          price_data: {
            currency: input.currency,
            product: await this.ensureProductId(config, product.sku),
            unit_amount: product.cents,
          },
          quantity: product.quantity,
        })),
      ),
      locale: input.locale,
      payment_intent_data: {
        ...(film
          ? {
              metadata: {
                type: 'event-film',
                orderId: input.orderId,
                checkoutId: input.checkoutId,
              },
            }
          : {}),
        description: film
          ? `${config.label} story film · ${film.tier}`
          : `${config.label} photos: ${input.photos} ${input.photos === 1 ? 'photo' : 'photos'}`,
      },
      metadata: {
        checkoutId: input.checkoutId,
        orderId: input.orderId,
        slug: config.slug as EventSlug,
        type: 'event-pack',
        ...(film
          ? { product: 'film', tier: film.tier, addons: film.addons.join(',') }
          : {}),
        ...(discount
          ? {
              filmDiscount: discount.couponId ? 'coupon' : 'promotion_code',
              filmPromotion: discount.promotionCodeId,
            }
          : {}),
        ...(input.utm?.utmSource ? { utmSource: input.utm.utmSource } : {}),
        ...(input.utm?.utmCampaign
          ? { utmCampaign: input.utm.utmCampaign }
          : {}),
        ...(input.utm?.ref ? { ref: input.utm.ref } : {}),
      },
      mode: 'payment',
      success_url: input.successUrl,
    });

    if (!session.url) {
      throw new ServiceUnavailableException('Checkout could not be started.');
    }
    // tenant-scope-ignore: the checkout belongs to an event order, which belongs to no organization.
    await this.prisma.eventOrderCheckout.update({
      data: { stripeSessionId: session.id },
      where: { id: input.checkoutId },
    });
    this.loggerService.log('Event checkout session created', {
      orderId: input.orderId,
      sessionId: session.id,
    });
    return session.url;
  }

  /**
   * The Stripe customer of a signed-in buyer paying with their own verified
   * address: the account's customer, else the event-buyer customer for the
   * address, made once. A typed address is not proof of who is paying, and a
   * customer carries saved details and private discounts, so anyone else gets
   * none. A lookup or create that fails never blocks checkout; Stripe then
   * falls back to a guest customer.
   */
  private async resolveCustomerId(
    email: string,
    headers: IncomingHttpHeaders,
  ): Promise<string | undefined> {
    try {
      const userId = await this.betterAuth.readSessionUserId(headers);
      if (!userId) {
        return undefined;
      }
      // tenant-scope-ignore: users belong to no organization; the account is the signed-in one.
      const user = await this.prisma.user.findFirst({
        select: { email: true, stripeCustomerId: true },
        where: { emailVerified: true, id: userId, isDeleted: false },
      });
      if (
        !user?.email ||
        normalizeEventEmail(user.email) !== normalizeEventEmail(email)
      ) {
        return undefined;
      }
      const { customers } = this.stripeService.stripe;
      if (user.stripeCustomerId) {
        const existing = await customers
          .retrieve(user.stripeCustomerId)
          .catch(() => null);
        if (existing && !existing.deleted) {
          return user.stripeCustomerId;
        }
      }

      const found = await findEventBuyerCustomerId(customers, email);
      if (found) {
        return found;
      }
      const created = await customers.create(
        { email, metadata: { type: EVENT_BUYER_CUSTOMER_TYPE } },
        {
          // Two checkouts started together must not make two customers.
          idempotencyKey: `event-buyer-${createHash('sha256').update(email).digest('hex')}`,
        },
      );
      return created.id;
    } catch (error: unknown) {
      this.loggerService.warn('Event buyer customer lookup failed', {
        message: error instanceof Error ? error.message : String(error),
      });
      return undefined;
    }
  }

  /** One named catalog product per event, made on first use, so a checkout never mints a product of its own. */
  private async ensureProductId(
    config: EventPageConfig,
    sku: string,
  ): Promise<string> {
    const id =
      sku === 'photos'
        ? eventProductId(config.slug)
        : `event-${config.slug}-film-${sku}`;
    const { products } = this.stripeService.stripe;
    try {
      await products.retrieve(id);
    } catch {
      try {
        await products.create({
          id,
          metadata: { eventSlug: config.slug, type: 'event-pack' },
          name:
            sku === 'photos'
              ? `${config.label} photos`
              : `${config.label} story film · ${sku}`,
        });
      } catch (error: unknown) {
        // A second checkout may have made it a moment ago; anything else shows when the session is created.
        this.loggerService.warn('Event product create failed', {
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return id;
  }

  private assertStripeConfigured(): void {
    const secretKey = this.configService.get('STRIPE_SECRET_KEY')?.trim();
    if (
      !this.stripeService.stripe ||
      !secretKey ||
      !STRIPE_SECRET_KEY_PATTERN.test(secretKey)
    ) {
      throw new ServiceUnavailableException(
        'Checkout is not configured. Stripe secret key is missing or invalid.',
      );
    }
  }
}

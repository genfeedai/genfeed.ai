import { randomUUID } from 'node:crypto';
import type { AddEventLooksDto } from '@api/events/dto/add-event-looks.dto';
import type { CreateEventCheckoutDto } from '@api/events/dto/create-event-checkout.dto';
import { normalizeEventEmail } from '@api/events/event-email.util';
import { DEFAULT_EVENT_LOCALE } from '@api/events/event-locale.util';
import { findEventLookGeneration } from '@api/events/event-look-generation';
import { EventOrderLinkService } from '@api/events/event-order-link.service';
import { EventUploadsService } from '@api/events/event-uploads.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { StripeService } from '@api/services/integrations/stripe/services/stripe.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  EVENT_PAGES,
  type EventPageConfig,
  type EventSlug,
  getEventOrderAmountCents,
  isEventSlug,
} from '@genfeedai/contracts/constants';
import { toPrismaJson } from '@genfeedai/prisma';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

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
  ) {}

  async createCheckout(
    slug: string,
    dto: CreateEventCheckoutDto,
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
    const amountCents = getEventOrderAmountCents(config, lookKeys.length);
    const now = Date.now();

    // tenant-scope-ignore: event orders belong to no organization; the order is addressed by its own id.
    const order = await this.prisma.eventOrder.create({
      data: {
        attribution: toPrismaJson({ ...dto.attribution }),
        checkouts: { create: { amountCents, lookKeys } },
        currency: config.pricing.currency,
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
      cancelUrl: this.links.pageUrl(config.slug, locale),
      checkoutId: checkout.id,
      config,
      email,
      lookCount: lookKeys.length,
      orderId,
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
  ): Promise<{ url: string }> {
    this.assertStripeConfigured();
    // tenant-scope-ignore: event orders belong to no organization; the order is found by its private token hash.
    const order = await this.prisma.eventOrder.findFirst({
      where: {
        expiresAt: { gt: new Date() },
        isDeleted: false,
        status: { in: ['generating', 'ready', 'failed'] },
        tokenHash: this.links.hashToken(token),
      },
    });
    if (!order) {
      throw new NotFoundException('Order');
    }

    const config = resolveEventConfig(order.slug);
    const lookKeys = resolveEventLookKeys(config, dto.lookKeys).filter(
      (key) => !order.lookKeys.includes(key),
    );
    if (lookKeys.length === 0) {
      throw new BadRequestException('Those looks are already in your order.');
    }

    const amountCents = lookKeys.length * config.pricing.extraLookCents;
    // tenant-scope-ignore: the checkout belongs to an event order, which belongs to no organization.
    const checkout = await this.prisma.eventOrderCheckout.create({
      data: { amountCents, lookKeys, orderId: order.id },
    });

    const photosUrl = this.links.pageUrl(
      config.slug,
      dto.locale ?? order.locale,
      `/photos/${token}`,
    );
    const url = await this.createSession({
      amountCents,
      cancelUrl: photosUrl,
      checkoutId: checkout.id,
      config,
      email: order.email,
      lookCount: lookKeys.length,
      orderId: order.id,
      successUrl: `${photosUrl}?added=1`,
    });
    return { url };
  }

  private async createSession(input: {
    amountCents: number;
    cancelUrl: string;
    checkoutId: string;
    config: EventPageConfig;
    email: string;
    lookCount: number;
    orderId: string;
    successUrl: string;
    utm?: CreateEventCheckoutDto['attribution'];
  }): Promise<string> {
    const { config } = input;
    const session = await this.stripeService.stripe.checkout.sessions.create({
      allow_promotion_codes: true,
      cancel_url: input.cancelUrl,
      customer_email: input.email,
      line_items: [
        {
          price_data: {
            currency: config.pricing.currency,
            product_data: {
              name: `${config.label} photos: ${input.lookCount} ${input.lookCount === 1 ? 'look' : 'looks'}`,
            },
            unit_amount: input.amountCents,
          },
          quantity: 1,
        },
      ],
      metadata: {
        checkoutId: input.checkoutId,
        orderId: input.orderId,
        slug: config.slug as EventSlug,
        type: 'event-pack',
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

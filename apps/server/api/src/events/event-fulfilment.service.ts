import { EventDeliveryEmailService } from '@api/events/event-delivery-email.service';
import { classifyEventFailure } from '@api/events/event-failure-kind.util';
import {
  EVENT_IMAGE_COST_CENTS,
  EventImageGeneratorService,
} from '@api/events/event-image-generator.service';
import { EventLibraryImportService } from '@api/events/event-library-import.service';
import { findEventLookGeneration } from '@api/events/event-look-generation';
import { readMetaConsent } from '@api/events/event-meta-consent';
import { EventPurchaseQueueService } from '@api/events/event-purchase-queue.service';
import {
  EVENT_READY_EMAIL_MAX_PHOTOS,
  type EventReadyEmailPhoto,
} from '@api/events/event-ready-email.template';
import { ServerFunnelCaptureService } from '@api/services/analytics/server-funnel-capture.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { ReplicateProviderError } from '@api/services/integrations/replicate/errors/replicate-provider.error';
import type {
  StripeCharge,
  StripeCheckoutSession,
} from '@api/services/integrations/stripe/services/stripe.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { FileInputType } from '@genfeedai/contracts';
import {
  EVENT_PAGES,
  EVENT_PAID_EVENT,
  isEventSlug,
  splitEventPhotos,
} from '@genfeedai/contracts/constants';
import type { EventOrderImage } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const MAX_ATTEMPTS = 2;
const STALE_RUNNING_MS = 8 * 60_000;
const CONCURRENCY = 3;
const DAY_MS = 24 * 60 * 60_000;
/**
 * Replicate answers 429 to an account with a low balance after one request
 * (see `replicate-provider.error.ts`), so photos of one order throttle each
 * other. A throttled photo waits and goes again; the waits do not count as
 * attempts, up to this many.
 */
const MAX_THROTTLE_WAITS = 10;
const EMAIL_PHOTO_TTL_SECONDS = 6 * 24 * 60 * 60;

function isThrottled(error: unknown): boolean {
  return error instanceof ReplicateProviderError && error.isRetryable;
}

/**
 * Turns a paid event checkout into photos. State lives in the database
 * (order and image rows), so any request can pick the work up again after a
 * restart: the paid webhook starts it, and the order and checkout-session
 * reads restart it when photos are still missing.
 */
@Traced()
@Injectable()
export class EventFulfilmentService {
  /** Seconds-long in production; a spec shortens it. */
  static throttleWaitMs = 15_000;

  private readonly generationInFlight = new Set<string>();
  private readonly readyEmailsInFlight = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly filesClient: FilesClientService,
    private readonly generator: EventImageGeneratorService,
    private readonly deliveryEmail: EventDeliveryEmailService,
    private readonly library: EventLibraryImportService,
    private readonly funnel: ServerFunnelCaptureService,
    private readonly loggerService: LoggerService,
    private readonly purchases: EventPurchaseQueueService,
  ) {}

  /** `checkout.session.completed` with `metadata.type = 'event-pack'`. */
  async handleCheckoutCompleted(session: StripeCheckoutSession): Promise<void> {
    const orderId = session.metadata?.orderId;
    const checkoutId = session.metadata?.checkoutId;
    if (!orderId || !checkoutId) {
      this.loggerService.warn('Event checkout is missing its order ids', {
        sessionId: session.id,
      });
      return;
    }
    if (session.payment_status !== 'paid') {
      this.loggerService.warn('Event checkout completed without payment', {
        sessionId: session.id,
        status: session.payment_status,
      });
      return;
    }

    const paid = await this.markPaid(session, orderId, checkoutId);
    if (!paid) return;
    if (!paid.checkout.filmTier) this.advanceInBackground(orderId);
    void this.captureFirstPayment(orderId);
    if (!paid.firstPayment) return;
    if (
      paid.slug === 'christmas' &&
      readMetaConsent(paid.checkout.metaConsent)
    ) {
      try {
        await this.purchases.enqueue({
          orderId,
          checkoutId,
          amountCents: session.amount_total ?? paid.checkout.amountCents,
        });
      } catch {
        this.loggerService.warn('Event purchase enqueue failed', { orderId });
      }
    }
  }

  /**
   * `event_paid` once per order, for the funnel from the ad to Genfeed. The
   * buyer has no account, so the order id is the distinct id; the email is
   * never sent.
   */
  private async captureFirstPayment(orderId: string): Promise<void> {
    try {
      // tenant-scope-ignore: event orders belong to no organization; the order is addressed by its own id.
      const order = await this.prisma.eventOrder.findUniqueOrThrow({
        include: { film: true },
        where: { id: orderId },
      });
      const attribution =
        typeof order.attribution === 'object' && order.attribution !== null
          ? order.attribution
          : {};
      await this.funnel.capture({
        distinctId: `event-order:${orderId}`,
        event: EVENT_PAID_EVENT,
        properties: {
          ...attribution,
          amountCents: order.amountCents,
          currency: order.currency,
          event: order.slug,
          locale: order.locale,
          looks: order.lookKeys.length,
          ...(order.film
            ? {
                product: 'film',
                tier: order.film.tier,
                addons: order.film.addons,
              }
            : {}),
        },
      });
    } catch (error: unknown) {
      this.loggerService.error('Event paid capture failed', error);
    }
  }

  /** Starts generation without waiting for it; one run per order per process. */
  advanceInBackground(orderId: string): void {
    if (this.generationInFlight.has(orderId)) {
      return;
    }
    this.generationInFlight.add(orderId);
    void this.advance(orderId)
      .catch((error: unknown) => {
        this.loggerService.error('Event order generation failed', error);
      })
      .finally(() => this.generationInFlight.delete(orderId));
  }

  /**
   * Sends the ready email again when the first try failed. The page read
   * calls this for a ready order whose email never went out; the idempotency
   * key keeps a duplicate send from reaching the buyer twice.
   */
  retryReadyEmailInBackground(orderId: string): void {
    void this.sendReadyEmail(orderId, 'retry').catch((error: unknown) => {
      this.loggerService.error('Event ready email retry failed', error);
    });
  }

  async revokeFilm(charge: StripeCharge) {
    const paymentIntentId =
      typeof charge.payment_intent === 'string'
        ? charge.payment_intent
        : charge.payment_intent?.id;
    if (!paymentIntentId || !charge.refunded) return;
    const checkout = await this.prisma.eventOrderCheckout.findUnique({
      where: { paymentIntentId },
    });
    if (!checkout?.filmTier) return;
    // tenant-scope-ignore: one anonymous order identified by the refunded Stripe payment.
    await this.prisma.eventOrder.update({
      where: { id: checkout.orderId },
      data: {
        isDeleted: true,
        status: 'refunded',
        film: {
          update: { phase: 'refunded', nextRunAt: null, reminderAt: null },
        },
      },
    });
  }

  async advance(orderId: string): Promise<void> {
    // tenant-scope-ignore: event orders belong to no organization; the order is addressed by its own id.
    const order = await this.prisma.eventOrder.findFirst({
      where: {
        id: orderId,
        isDeleted: false,
        status: { in: ['paid', 'generating'] },
        film: null,
      },
    });
    if (!order) {
      return;
    }

    await this.failExhaustedImages(orderId);
    const claimed = await this.claimImages(orderId);
    for (let start = 0; start < claimed.length; start += CONCURRENCY) {
      await Promise.all(
        claimed
          .slice(start, start + CONCURRENCY)
          .map((image) => this.generateImage(order, image)),
      );
    }
    await this.finalize(orderId);
  }

  /**
   * Marks the checkout paid and adds its looks to the order in one
   * transaction, so a redelivered webhook changes nothing. Returns whether
   * this call was the one that recorded the payment.
   */
  private async markPaid(
    session: StripeCheckoutSession,
    orderId: string,
    checkoutId: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      // tenant-scope-ignore: event orders belong to no organization; the checkout is addressed by its own id and Stripe session id.
      // sql-risk-audit: ignore bulk-write-tenant-review -- Atomic claim of one checkout row by its own id and `open` status; event orders have no organization.
      const claimed = await tx.eventOrderCheckout.updateMany({
        data: { paidAt: now, status: 'paid' },
        where: {
          id: checkoutId,
          orderId,
          status: 'open',
          stripeSessionId: session.id,
        },
      });
      if (claimed.count === 0) {
        return false;
      }

      const checkout = await tx.eventOrderCheckout.findUniqueOrThrow({
        where: { id: checkoutId },
      });
      // Different checkouts (such as film add-ons) can share an order.
      // tenant-scope-ignore: anonymous event order identified by the claimed checkout.
      // sql-risk-audit: ignore bulk-write-tenant-review -- Atomically claim the first payment on one anonymous order.
      const first = await tx.eventOrder.updateMany({
        where: { id: orderId, paidAt: null },
        data: { paidAt: now },
      });
      const firstPayment = first.count === 1;
      // tenant-scope-ignore: event orders belong to no organization; the order is addressed by its own id.
      const order = await tx.eventOrder.findUniqueOrThrow({
        where: { id: orderId },
      });
      const config = isEventSlug(order.slug) ? EVENT_PAGES[order.slug] : null;
      if (!config) {
        throw new Error(`Event order ${orderId} has an unknown event`);
      }

      const paidCents = session.amount_total ?? checkout.amountCents;
      if (checkout.filmTier) {
        // The quote is the price before any discount Stripe applied.
        const quotedCents =
          paidCents + (session.total_details?.amount_discount ?? 0);
        if (
          order.isDeleted ||
          session.amount_total === null ||
          quotedCents !== checkout.amountCents ||
          session.currency !== order.currency
        )
          throw new Error('Film payment mismatch');
        const intent =
          typeof session.payment_intent === 'string'
            ? session.payment_intent
            : session.payment_intent?.id;
        if (!intent) throw new Error('Missing film payment intent');
        await tx.eventOrderCheckout.update({
          where: { id: checkout.id },
          data: { amountCents: paidCents, paymentIntentId: intent },
        });
        // tenant-scope-ignore: a paid event order belongs to no organization.
        await tx.eventOrder.update({
          where: { id: orderId, isDeleted: false },
          data: {
            amountCents: { increment: paidCents },
            status: 'generating',
            expiresAt: new Date(now.getTime() + config.linkTtlDays * DAY_MS),
            deliveryEmailSentAt: null,
            film: {
              update: {
                tier: checkout.filmTier,
                addons: { push: checkout.filmAddons },
                reminderAt: null,
                ...(firstPayment ? { phase: 'script', nextRunAt: now } : {}),
              },
            },
          },
        });
        if (!firstPayment) {
          // An asynchronous payment can settle after review or even delivery.
          // sql-risk-audit: ignore bulk-write-tenant-review -- Restart only this previously approved guest order.
          await tx.eventFilm.updateMany({
            where: { orderId, approvedAt: { not: null } },
            data: { phase: 'render', nextRunAt: now, attempts: 0 },
          });
        }
        return { checkout, firstPayment, slug: order.slug };
      }
      const added = checkout.lookKeys.filter(
        (key) => !order.lookKeys.includes(key),
      );
      await tx.eventOrder.update({
        data: {
          amountCents: { increment: paidCents },
          // A new payment owes the buyer a new ready email.
          deliveryEmailSentAt: null,
          expiresAt: new Date(now.getTime() + config.linkTtlDays * DAY_MS),
          lookKeys: [...order.lookKeys, ...added],
          status: 'generating',
        },
        where: { id: orderId },
      });
      // A pack's photos are split across its looks. A look bought again
      // continues after the photos it already has.
      const have = await tx.eventOrderImage.groupBy({
        _count: { _all: true },
        by: ['lookKey'],
        where: { orderId },
      });
      const taken = new Map(have.map((row) => [row.lookKey, row._count._all]));
      // A checkout made before packs existed (photos = 0) bought 3 per look.
      const split =
        checkout.photos > 0
          ? splitEventPhotos(checkout.lookKeys, checkout.photos)
          : checkout.lookKeys.map((lookKey) => ({ count: 3, lookKey }));
      await tx.eventOrderImage.createMany({
        data: split.flatMap(({ count, lookKey }) =>
          Array.from({ length: count }, (_, index) => ({
            lookKey,
            orderId,
            position: (taken.get(lookKey) ?? 0) + index,
          })),
        ),
        skipDuplicates: true,
      });
      return { checkout, firstPayment, slug: order.slug };
    });
  }

  /** A photo that ran out of attempts, or timed out on its last one, is failed. */
  private async failExhaustedImages(orderId: string): Promise<void> {
    const cutoff = new Date(Date.now() - STALE_RUNNING_MS);
    // sql-risk-audit: ignore bulk-write-tenant-review -- Fails this order's own stale `running` images by order id; event orders have no organization.
    await this.prisma.eventOrderImage.updateMany({
      data: {
        error: 'Generation timed out',
        failureKind: 'unknown',
        status: 'failed',
      },
      where: {
        attempts: { gte: MAX_ATTEMPTS },
        orderId,
        startedAt: { lt: cutoff },
        status: 'running',
      },
    });
  }

  /**
   * Takes ownership of every photo that still needs generating. The status
   * flip is the lock: only one caller moves a given row out of `pending`
   * (or out of a `running` that went stale).
   */
  private async claimImages(orderId: string): Promise<EventOrderImage[]> {
    const cutoff = new Date(Date.now() - STALE_RUNNING_MS);
    // sql-risk-audit: ignore unbounded-read -- Bounded by one order's images: a few looks times three photos.
    const open = await this.prisma.eventOrderImage.findMany({
      orderBy: [{ lookKey: 'asc' }, { position: 'asc' }],
      where: {
        OR: [
          { status: 'pending' },
          { startedAt: { lt: cutoff }, status: 'running' },
        ],
        orderId,
      },
    });

    const claimed: EventOrderImage[] = [];
    for (const image of open) {
      // sql-risk-audit: ignore bulk-write-tenant-review -- Atomic claim of one image row by its own id and `pending` status; event orders have no organization.
      const result = await this.prisma.eventOrderImage.updateMany({
        data: {
          attempts: { increment: 1 },
          startedAt: new Date(),
          status: 'running',
        },
        where: {
          OR: [
            { status: 'pending' },
            { startedAt: { lt: cutoff }, status: 'running' },
          ],
          id: image.id,
        },
      });
      if (result.count === 1) {
        claimed.push({ ...image, attempts: image.attempts + 1 });
      }
    }
    return claimed;
  }

  private async generateImage(
    order: { id: string; slug: string; sourceKey: string },
    image: EventOrderImage,
  ): Promise<void> {
    let attempts = image.attempts;
    let resumePredictionId = image.predictionId;
    let throttleWaits = 0;

    while (true) {
      try {
        await this.generateOnce(order, image, resumePredictionId);
        return;
      } catch (error: unknown) {
        if (isThrottled(error) && throttleWaits < MAX_THROTTLE_WAITS) {
          throttleWaits += 1;
          await new Promise((resolve) =>
            setTimeout(resolve, EventFulfilmentService.throttleWaitMs),
          );
          continue;
        }
        const message = error instanceof Error ? error.message : String(error);
        this.loggerService.warn('Event photo attempt failed', {
          attempts,
          imageId: image.id,
          message,
        });
        if (attempts >= MAX_ATTEMPTS) {
          await this.prisma.eventOrderImage.update({
            data: {
              error: message.slice(0, 500),
              failureKind: classifyEventFailure(message),
              status: 'failed',
            },
            where: { id: image.id },
          });
          return;
        }
        attempts += 1;
        // A failed prediction is not resumed; the retry starts a new one.
        resumePredictionId = null;
        await this.prisma.eventOrderImage.update({
          data: { attempts, predictionId: null, startedAt: new Date() },
          where: { id: image.id },
        });
      }
    }
  }

  private async generateOnce(
    order: { id: string; slug: string; sourceKey: string },
    image: EventOrderImage,
    resumePredictionId: string | null,
  ): Promise<void> {
    if (!isEventSlug(order.slug)) {
      throw new Error(`Unknown event ${order.slug}`);
    }
    const generation = findEventLookGeneration(order.slug, image.lookKey);
    if (!generation) {
      throw new Error(`Unknown look ${image.lookKey}`);
    }

    const sourceUrl =
      await this.filesClient.getPresignedDownloadUrlForObjectKey(
        order.sourceKey,
      );
    const result = await this.generator.generate({
      model: generation.model,
      negativePrompt: generation.negativePrompt,
      onSubmitted: async (predictionId) => {
        await this.prisma.eventOrderImage.update({
          data: { predictionId },
          where: { id: image.id },
        });
      },
      prompt: generation.prompt,
      resumePredictionId,
      sourceUrl,
    });

    const fileName = `event-${order.id}-${image.lookKey}-${image.position}.${result.extension}`;
    const stored = await this.filesClient.uploadToS3(fileName, 'images', {
      contentType: 'image/jpeg',
      data: result.data,
      type: FileInputType.BUFFER,
    });

    await this.prisma.$transaction([
      this.prisma.eventOrderImage.update({
        data: {
          costCents: EVENT_IMAGE_COST_CENTS,
          error: null,
          height: typeof stored.height === 'number' ? stored.height : null,
          status: 'ready',
          storageKey: stored.s3Key ?? `ingredients/images/${fileName}`,
          width: typeof stored.width === 'number' ? stored.width : null,
        },
        where: { id: image.id },
      }),
      // tenant-scope-ignore: event orders belong to no organization; the order is addressed by its own id.
      this.prisma.eventOrder.update({
        data: { costCents: { increment: EVENT_IMAGE_COST_CENTS } },
        where: { id: order.id },
      }),
    ]);
  }

  /**
   * When no photo is pending or running, the order is ready (or failed when
   * nothing came out). Only the call that flips the status sends the email.
   */
  private async finalize(orderId: string): Promise<void> {
    const open = await this.prisma.eventOrderImage.count({
      where: { orderId, status: { in: ['pending', 'running'] } },
    });
    if (open > 0) {
      return;
    }
    const ready = await this.prisma.eventOrderImage.count({
      where: { orderId, status: 'ready' },
    });
    const status = ready > 0 ? 'ready' : 'failed';

    // tenant-scope-ignore: event orders belong to no organization; the order is addressed by its own id.
    // sql-risk-audit: ignore bulk-write-tenant-review -- Atomic status flip of one order by its own id from `generating`; event orders have no organization.
    const flipped = await this.prisma.eventOrder.updateMany({
      data: { readyAt: new Date(), status },
      where: {
        id: orderId,
        status: { in: ['paid', 'generating'] },
      },
    });
    if (flipped.count === 0) {
      return;
    }

    if (status === 'failed') {
      this.loggerService.error('Event order produced no photos', { orderId });
      return;
    }
    const failed = await this.prisma.eventOrderImage.count({
      where: { orderId, status: 'failed' },
    });
    if (failed > 0) {
      // The buyer paid for every photo: this needs a retry or a refund.
      this.loggerService.error('Event order is ready with failed photos', {
        failed,
        orderId,
        ready,
      });
    }
    await this.sendReadyEmail(orderId, 'initial');
    await this.attachToExistingAccount(orderId);
  }

  /** A buyer whose address already has a Genfeed account finds the photos in its Library. */
  private async attachToExistingAccount(orderId: string): Promise<void> {
    try {
      await this.library.attachReadyOrder(orderId);
    } catch (error: unknown) {
      // The private link keeps working; the next sign-in tries again.
      this.loggerService.error('Event photo attach failed', error);
    }
  }

  /**
   * The first photos for the ready email, one per look before a second of any
   * look. Their links last 6 days, so the pictures show for as long as the
   * email is fresh; the private page always works.
   */
  private async emailPhotos(order: {
    id: string;
    lookKeys: string[];
    slug: string;
  }): Promise<EventReadyEmailPhoto[]> {
    try {
      // sql-risk-audit: ignore unbounded-read -- Bounded by one order's images.
      const ready = await this.prisma.eventOrderImage.findMany({
        where: {
          orderId: order.id,
          status: 'ready',
          storageKey: { not: null },
        },
      });
      const labels = isEventSlug(order.slug)
        ? new Map(
            EVENT_PAGES[order.slug].looks.map((look) => [look.key, look.label]),
          )
        : new Map<string, string>();
      const picked = [...ready]
        .sort(
          (a, b) =>
            a.position - b.position ||
            order.lookKeys.indexOf(a.lookKey) -
              order.lookKeys.indexOf(b.lookKey),
        )
        .slice(0, EVENT_READY_EMAIL_MAX_PHOTOS);
      return await Promise.all(
        picked.map(async (image) => ({
          alt: labels.get(image.lookKey) ?? image.lookKey,
          url: await this.filesClient.getPresignedDownloadUrlForObjectKey(
            image.storageKey as string,
            EMAIL_PHOTO_TTL_SECONDS,
          ),
        })),
      );
    } catch (error: unknown) {
      // The email still goes out, with the button and no pictures.
      this.loggerService.warn('Event email photos unavailable', {
        message: error instanceof Error ? error.message : String(error),
        orderId: order.id,
      });
      return [];
    }
  }

  private async sendReadyEmail(
    orderId: string,
    attempt: 'initial' | 'retry',
  ): Promise<void> {
    // Library attachment can outlive a failed send. Only an active send blocks a retry.
    if (this.readyEmailsInFlight.has(orderId)) {
      return;
    }
    this.readyEmailsInFlight.add(orderId);
    try {
      await this.deliverReadyEmail(orderId, attempt);
    } finally {
      this.readyEmailsInFlight.delete(orderId);
    }
  }

  private async deliverReadyEmail(
    orderId: string,
    attempt: 'initial' | 'retry',
  ): Promise<void> {
    // tenant-scope-ignore: event orders belong to no organization; the order is addressed by its own id.
    const order = await this.prisma.eventOrder.findUniqueOrThrow({
      where: { id: orderId },
    });
    if (
      order.status !== 'ready' ||
      (attempt === 'retry' && order.deliveryEmailSentAt !== null)
    ) {
      return;
    }
    const paidCheckouts = await this.prisma.eventOrderCheckout.count({
      where: { orderId, status: 'paid' },
    });
    const failedPhotos = await this.prisma.eventOrderImage.count({
      where: { orderId, status: 'failed' },
    });
    try {
      await this.deliveryEmail.send(
        'ready',
        order,
        `events/ready/${orderId}/${paidCheckouts}`,
        await this.emailPhotos(order),
        failedPhotos > 0,
      );
      // tenant-scope-ignore: event orders belong to no organization; the order is addressed by its own id.
      await this.prisma.eventOrder.update({
        data: { deliveryEmailSentAt: new Date() },
        where: { id: orderId },
      });
    } catch (error: unknown) {
      // The photos stay available; the buyer can ask for the link again.
      this.loggerService.error('Event delivery email failed', error);
    }
  }
}

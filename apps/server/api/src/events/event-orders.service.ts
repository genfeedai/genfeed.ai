import type { ResendEventOrderDto } from '@api/events/dto/resend-event-order.dto';
import { EventDeliveryEmailService } from '@api/events/event-delivery-email.service';
import {
  maskEventEmail,
  normalizeEventEmail,
} from '@api/events/event-email.util';
import {
  EVENT_MAX_REGENERATIONS,
  type EventFailureKind,
} from '@api/events/event-failure-kind.util';
import { EventFulfilmentService } from '@api/events/event-fulfilment.service';
import { EventOrderLinkService } from '@api/events/event-order-link.service';
import { isEventOrderTokenShape } from '@api/events/event-order-token.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { EVENT_PAGES, isEventSlug } from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { ConflictException, Injectable } from '@nestjs/common';

const RESEND_COOLDOWN_MS = 5 * 60_000;

function toPhotoStatus(status: string): EventCheckoutPhoto['status'] {
  if (status === 'ready' || status === 'running' || status === 'failed') {
    return status;
  }
  return 'pending';
}

interface EventOrderViewImage {
  height: number | null;
  url: string;
  width: number | null;
}

/** A photo that did not come out: `canRegenerate` says whether a free retry is open for it. */
interface EventOrderViewFailedImage {
  canRegenerate: boolean;
  id: string;
  kind: EventFailureKind;
}

interface EventOrderViewLook {
  failed: EventOrderViewFailedImage[];
  images: EventOrderViewImage[];
  key: string;
  label: string;
  status: 'failed' | 'queued' | 'ready' | 'running';
}

export interface EventOrderView {
  claimed: boolean;
  emailMasked: string;
  expiresAt: string;
  looks: EventOrderViewLook[];
  photoCount: number;
  slug: string;
  status: string;
}

/** One photo of a checkout, for the live "making your photos" page. */
interface EventCheckoutPhoto {
  height: number | null;
  lookKey: string;
  position: number;
  status: 'failed' | 'pending' | 'ready' | 'running';
  url?: string;
  width: number | null;
}

export interface EventCheckoutSessionView {
  emailMasked: string;
  photos: EventCheckoutPhoto[];
  status: string;
}

/** Reads of an order by its private token, by checkout session, and by email. */
/** The photo page can stay open while the buyer chooses, so photo links last an hour. */
const PHOTO_URL_SECONDS = 3600;

@Traced()
@Injectable()
export class EventOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly filesClient: FilesClientService,
    private readonly links: EventOrderLinkService,
    private readonly fulfilment: EventFulfilmentService,
    private readonly deliveryEmail: EventDeliveryEmailService,
    private readonly loggerService: LoggerService,
  ) {}

  /** The order a private token opens: paid, not deleted, not expired. */
  async findByToken(token: string) {
    if (!isEventOrderTokenShape(token)) {
      throw new NotFoundException('Order');
    }
    // tenant-scope-ignore: event orders belong to no organization; the order is found by its private token hash.
    const order = await this.prisma.eventOrder.findFirst({
      include: {
        images: { orderBy: [{ lookKey: 'asc' }, { position: 'asc' }] },
      },
      where: {
        expiresAt: { gt: new Date() },
        isDeleted: false,
        status: { not: 'pending' },
        film: null,
        tokenHash: this.links.hashToken(token),
      },
    });
    if (!order) {
      throw new NotFoundException('Order');
    }
    return order;
  }

  async view(token: string): Promise<EventOrderView> {
    const order = await this.findByToken(token);
    const config = isEventSlug(order.slug) ? EVENT_PAGES[order.slug] : null;
    if (!config) {
      throw new NotFoundException('Order');
    }

    // Photos still missing after a restart start again when the page is read.
    if (order.status === 'paid' || order.status === 'generating') {
      this.fulfilment.advanceInBackground(order.id);
    }

    // A ready email that failed to send goes out again when the page is read.
    if (order.status === 'ready' && order.deliveryEmailSentAt === null) {
      this.fulfilment.retryReadyEmailInBackground(order.id);
    }

    const looks: EventOrderViewLook[] = [];
    for (const key of order.lookKeys) {
      const look = config.looks.find((candidate) => candidate.key === key);
      const rows = order.images.filter((image) => image.lookKey === key);
      const ready = rows.filter((row) => row.status === 'ready');
      const images = await Promise.all(
        ready.map(async (row) => ({
          height: row.height,
          url: await this.filesClient.getPresignedDownloadUrlForObjectKey(
            row.storageKey ?? '',
            PHOTO_URL_SECONDS,
          ),
          width: row.width,
        })),
      );
      const failed = rows
        .filter((row) => row.status === 'failed')
        .map((row) => {
          const kind: EventFailureKind =
            row.failureKind === 'photo' ? 'photo' : 'unknown';
          return {
            canRegenerate:
              kind !== 'photo' && row.regenerations < EVENT_MAX_REGENERATIONS,
            id: row.id,
            kind,
          };
        });
      looks.push({
        failed,
        images,
        key,
        label: look?.label ?? key,
        status: summarizeLookStatus(rows.map((row) => row.status)),
      });
    }

    return {
      claimed: order.claimedUserId !== null,
      emailMasked: maskEventEmail(order.email),
      expiresAt: order.expiresAt.toISOString(),
      looks,
      photoCount: looks.reduce((total, look) => total + look.images.length, 0),
      slug: order.slug,
      status: order.status,
    };
  }

  /**
   * A free retry of one failed photo. Only a failed photo of this order, whose
   * failure was not a refusal of the buyer's picture, and only
   * `EVENT_MAX_REGENERATIONS` times. The order goes back to generating; the
   * photo is made again from the same source photo and look.
   */
  async regenerate(token: string, imageId: string): Promise<void> {
    const order = await this.findByToken(token);
    const image = order.images.find((row) => row.id === imageId);
    if (!image) {
      throw new NotFoundException('Photo');
    }
    if (
      image.status !== 'failed' ||
      image.failureKind === 'photo' ||
      image.regenerations >= EVENT_MAX_REGENERATIONS
    ) {
      throw new ConflictException('This photo cannot be retried.');
    }
    // sql-risk-audit: ignore bulk-write-tenant-review -- Atomic reset of one failed image row by its own id and status; event orders have no organization.
    const reset = await this.prisma.eventOrderImage.updateMany({
      data: {
        attempts: 0,
        error: null,
        failureKind: null,
        predictionId: null,
        regenerations: { increment: 1 },
        startedAt: null,
        status: 'pending',
      },
      where: {
        id: image.id,
        orderId: order.id,
        regenerations: { lt: EVENT_MAX_REGENERATIONS },
        status: 'failed',
      },
    });
    if (reset.count === 0) {
      throw new ConflictException('This photo cannot be retried.');
    }
    // tenant-scope-ignore: event orders belong to no organization; the order is addressed by its own id.
    // sql-risk-audit: ignore bulk-write-tenant-review -- Reopens one order by its own id so generation picks the photo up; event orders have no organization.
    await this.prisma.eventOrder.updateMany({
      data: { readyAt: null, status: 'generating' },
      where: { id: order.id, status: { in: ['ready', 'failed'] } },
    });
    this.fulfilment.advanceInBackground(order.id);
  }

  /**
   * Where a checkout stands, for the page the buyer lands on after paying. It
   * carries the photos of this checkout as they finish, so the page can show
   * them appearing. The Stripe session id is the buyer's own secret, so it
   * opens only the photos of the checkout it paid for, never the private link.
   */
  async checkoutSessionStatus(
    sessionId: string,
  ): Promise<EventCheckoutSessionView> {
    // tenant-scope-ignore: the checkout belongs to an event order, which belongs to no organization.
    const checkout = await this.prisma.eventOrderCheckout.findUnique({
      include: {
        order: {
          include: {
            film: true,
            images: { orderBy: [{ lookKey: 'asc' }, { position: 'asc' }] },
          },
        },
      },
      where: { stripeSessionId: sessionId },
    });
    if (!checkout || checkout.order.isDeleted || checkout.order.film) {
      throw new NotFoundException('Checkout');
    }
    const { order } = checkout;
    if (order.status === 'paid' || order.status === 'generating') {
      this.fulfilment.advanceInBackground(order.id);
    }
    // The thanks page polls this; a ready email that failed goes out again.
    if (order.status === 'ready' && order.deliveryEmailSentAt === null) {
      this.fulfilment.retryReadyEmailInBackground(order.id);
    }
    const isOpen = checkout.status === 'open';
    const photos: EventCheckoutPhoto[] = isOpen
      ? []
      : await Promise.all(
          order.images
            .filter((image) => checkout.lookKeys.includes(image.lookKey))
            .map(async (image) => ({
              height: image.height,
              lookKey: image.lookKey,
              position: image.position,
              status: toPhotoStatus(image.status),
              url:
                image.status === 'ready' && image.storageKey
                  ? await this.filesClient.getPresignedDownloadUrlForObjectKey(
                      image.storageKey,
                      PHOTO_URL_SECONDS,
                    )
                  : undefined,
              width: image.width,
            })),
        );
    return {
      emailMasked: maskEventEmail(order.email),
      photos,
      status: isOpen ? 'pending' : order.status,
    };
  }

  /**
   * Emails the private link again for the buyer's paid orders. Answers the
   * same whether or not an order exists, so it cannot be used to find out who
   * bought; one email per order per cooldown keeps it from being used to
   * flood an inbox.
   */
  async resend(dto: ResendEventOrderDto): Promise<void> {
    const email = normalizeEventEmail(dto.email);
    // tenant-scope-ignore: event orders belong to no organization; they are found by the buyer's email.
    const orders = await this.prisma.eventOrder.findMany({
      take: 3,
      orderBy: { createdAt: 'desc' },
      where: {
        email,
        expiresAt: { gt: new Date() },
        isDeleted: false,
        slug: dto.slug,
        film: null,
        status: { in: ['generating', 'ready', 'failed'] },
      },
    });

    for (const order of orders) {
      const cooledDown =
        !order.lastLinkEmailAt ||
        Date.now() - order.lastLinkEmailAt.getTime() > RESEND_COOLDOWN_MS;
      if (!cooledDown) {
        continue;
      }
      try {
        // tenant-scope-ignore: event orders belong to no organization; the order is addressed by its own id.
        await this.prisma.eventOrder.update({
          data: { lastLinkEmailAt: new Date() },
          where: { id: order.id },
        });
        await this.deliveryEmail.send(
          'link',
          { ...order, locale: dto.locale ?? order.locale },
          `events/link/${order.id}/${Date.now()}`,
        );
      } catch (error: unknown) {
        this.loggerService.error('Event link email failed', error);
      }
    }
  }
}

function summarizeLookStatus(
  statuses: readonly string[],
): EventOrderViewLook['status'] {
  if (statuses.length > 0 && statuses.every((status) => status === 'failed')) {
    return 'failed';
  }
  if (statuses.some((status) => status === 'running')) {
    return 'running';
  }
  if (statuses.some((status) => status === 'pending')) {
    return 'queued';
  }
  return 'ready';
}

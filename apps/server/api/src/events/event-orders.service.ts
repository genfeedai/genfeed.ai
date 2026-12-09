import type { ResendEventOrderDto } from '@api/events/dto/resend-event-order.dto';
import { EventDeliveryEmailService } from '@api/events/event-delivery-email.service';
import {
  maskEventEmail,
  normalizeEventEmail,
} from '@api/events/event-email.util';
import { EventFulfilmentService } from '@api/events/event-fulfilment.service';
import { EventOrderLinkService } from '@api/events/event-order-link.service';
import { isEventOrderTokenShape } from '@api/events/event-order-token.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { EVENT_PAGES, isEventSlug } from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const RESEND_COOLDOWN_MS = 5 * 60_000;

interface EventOrderViewImage {
  height: number | null;
  url: string;
  width: number | null;
}

interface EventOrderViewLook {
  images: EventOrderViewImage[];
  key: string;
  label: string;
  status: 'failed' | 'queued' | 'ready' | 'running';
}

export interface EventOrderView {
  availableLookKeys: string[];
  claimed: boolean;
  emailMasked: string;
  expiresAt: string;
  looks: EventOrderViewLook[];
  photoCount: number;
  slug: string;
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
      looks.push({
        images,
        key,
        label: look?.label ?? key,
        status: summarizeLookStatus(rows.map((row) => row.status)),
      });
    }

    return {
      availableLookKeys: config.looks
        .map((look) => look.key)
        .filter((key) => !order.lookKeys.includes(key)),
      claimed: order.claimedUserId !== null,
      emailMasked: maskEventEmail(order.email),
      expiresAt: order.expiresAt.toISOString(),
      looks,
      photoCount: looks.reduce((total, look) => total + look.images.length, 0),
      slug: order.slug,
      status: order.status,
    };
  }

  /** Where a checkout stands, for the page the buyer lands on after paying. */
  async checkoutSessionStatus(
    sessionId: string,
  ): Promise<{ emailMasked: string; status: string }> {
    // tenant-scope-ignore: the checkout belongs to an event order, which belongs to no organization.
    const checkout = await this.prisma.eventOrderCheckout.findUnique({
      include: { order: true },
      where: { stripeSessionId: sessionId },
    });
    if (!checkout || checkout.order.isDeleted) {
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
    return {
      emailMasked: maskEventEmail(order.email),
      status: checkout.status === 'open' ? 'pending' : order.status,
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
        status: { in: ['generating', 'ready'] },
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

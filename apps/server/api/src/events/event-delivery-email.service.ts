import { EventOrderLinkService } from '@api/events/event-order-link.service';
import { NotificationsService } from '@api/services/notifications/notifications.service';
import {
  buildSystemEmailHtml,
  buildSystemEmailParagraph,
} from '@helpers/email/system-email.helper';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export interface EventDeliveryEmailOrder {
  email: string;
  id: string;
  locale: string;
  slug: string;
}

type EventEmailKind = 'ready' | 'link';

const COPY: Record<
  EventEmailKind,
  { action: string; lines: string[]; preheader: string; subject: string }
> = {
  link: {
    action: 'See your photos',
    lines: ['Here is your private link.', 'Your photos are waiting inside.'],
    preheader: 'Your private photo link is inside.',
    subject: 'Your private photo link',
  },
  ready: {
    action: 'See your photos',
    lines: [
      'Your photos are ready.',
      'Open your private link to see them and download.',
    ],
    preheader: 'Your photos are ready.',
    subject: 'Your photos are ready',
  },
};

/** The two emails an event order sends: photos ready, and the link again. */
@Traced()
@Injectable()
export class EventDeliveryEmailService {
  constructor(
    private readonly links: EventOrderLinkService,
    private readonly notifications: NotificationsService,
    private readonly loggerService: LoggerService,
  ) {}

  /**
   * `idempotencyKey` makes a retried send harmless: the same key never
   * delivers twice.
   */
  async send(
    kind: EventEmailKind,
    order: EventDeliveryEmailOrder,
    idempotencyKey: string,
  ): Promise<void> {
    const copy = COPY[kind];
    const url = this.links.photosUrl(order.slug, order.id, order.locale);

    await this.notifications.deliverEmail({
      html: buildSystemEmailHtml({
        action: { label: copy.action, url },
        bodyHtml: copy.lines.map(buildSystemEmailParagraph).join(''),
        fallbackUrl: url,
        footerNote: 'This link is private. Keep it to yourself.',
        preheader: copy.preheader,
        title: copy.subject,
      }),
      idempotencyKey,
      subject: copy.subject,
      text: [...copy.lines, '', url].join('\n'),
      to: order.email,
    });

    this.loggerService.log('Event order email sent', {
      kind,
      orderId: order.id,
    });
  }
}

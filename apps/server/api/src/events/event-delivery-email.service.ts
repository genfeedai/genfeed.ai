import {
  EVENT_LINK_EMAIL_COPY,
  EVENT_READY_EMAIL_COPY,
  eventEmailLocale,
} from '@api/events/event-email.copy';
import { EventOrderLinkService } from '@api/events/event-order-link.service';
import {
  buildEventReadyEmailHtml,
  EVENT_READY_EMAIL_MAX_PHOTOS,
  type EventReadyEmailPhoto,
} from '@api/events/event-ready-email.template';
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
   * delivers twice. The ready email shows up to three of the first photos
   * inline; the link email is plain.
   */
  async send(
    kind: 'link' | 'ready',
    order: EventDeliveryEmailOrder,
    idempotencyKey: string,
    photos: readonly EventReadyEmailPhoto[] = [],
    hasFailedPhotos = false,
  ): Promise<void> {
    const locale = eventEmailLocale(order.locale);
    const url = this.links.photosUrl(order.slug, order.id, order.locale);

    if (kind === 'ready') {
      const copy = EVENT_READY_EMAIL_COPY[locale];
      await this.notifications.deliverEmail({
        html: buildEventReadyEmailHtml({
          copy,
          hasFailedPhotos,
          photos: photos.slice(0, EVENT_READY_EMAIL_MAX_PHOTOS),
          url,
        }),
        idempotencyKey,
        subject: copy.subject,
        text: [
          copy.title,
          '',
          copy.body,
          ...(hasFailedPhotos ? ['', copy.retryNote] : []),
          '',
          url,
          '',
          copy.footerNote,
        ].join('\n'),
        to: order.email,
      });
    } else {
      const copy = EVENT_LINK_EMAIL_COPY[locale];
      await this.notifications.deliverEmail({
        html: buildSystemEmailHtml({
          action: { label: copy.action, url },
          bodyHtml: copy.lines.map(buildSystemEmailParagraph).join(''),
          fallbackUrl: url,
          footerNote: EVENT_READY_EMAIL_COPY[locale].footerNote,
          preheader: copy.preheader,
          title: copy.subject,
        }),
        idempotencyKey,
        subject: copy.subject,
        text: [...copy.lines, '', url].join('\n'),
        to: order.email,
      });
    }

    this.loggerService.log('Event order email sent', {
      kind,
      orderId: order.id,
    });
  }
}

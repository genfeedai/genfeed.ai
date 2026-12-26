import {
  EVENT_READY_EMAIL_COPY,
  eventEmailLocale,
} from '@api/events/event-email.copy';
import { buildEventEmailHtml } from '@api/events/event-email.template';
import {
  type FilmEmailPhase,
  filmEmailCopy,
} from '@api/events/event-film-email.copy';
import { filmEmailPoster } from '@api/events/event-film-email-poster';
import type { FilmOrder } from '@api/events/event-film-media.service';
import { EventOrderLinkService } from '@api/events/event-order-link.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { NotificationsService } from '@api/services/notifications/notifications.service';
import { isEventSlug } from '@genfeedai/contracts/constants';
import type { IEmailDeliveryRequest } from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

@Traced()
@Injectable()
export class EventFilmEmailService {
  constructor(
    private readonly links: EventOrderLinkService,
    private readonly notifications: NotificationsService,
    private readonly files: FilesClientService,
  ) {}
  async send(order: FilmOrder, phase: FilmEmailPhase, slot = 0) {
    const { slug } = order;
    if (!isEventSlug(slug)) throw new Error('Unknown film event');
    const locale = eventEmailLocale(order.locale);
    const copy = filmEmailCopy(
      slug,
      locale,
      phase,
      order.film.names.join(' & '),
    );
    const { title, body, action, guarantee, unsubscribe } = copy;
    const url = this.links.filmUrl(slug, order.id, locale);
    const footerNote = EVENT_READY_EMAIL_COPY[locale].footerNote;
    const key = phase === 'reminder' ? `reminder-${slot}` : phase;
    const render = (poster?: string): IEmailDeliveryRequest => ({
      to: order.email,
      idempotencyKey: `events/film/${order.id}/${key}`,
      subject: copy.subject,
      text: [
        title,
        body,
        action,
        url,
        footerNote,
        guarantee,
        ...(unsubscribe ? [unsubscribe, `${url}#unsubscribe`] : []),
      ]
        .filter(Boolean)
        .join('\n\n'),
      html: buildEventEmailHtml({
        slug,
        locale,
        ...copy,
        url,
        footerNote,
        images: poster
          ? [
              {
                url: 'cid:film-poster',
                alt: copy.alt,
              },
            ]
          : [],
      }),
      ...(poster
        ? {
            attachments: [
              {
                content: poster,
                contentId: 'film-poster',
                contentType: 'image/jpeg',
                filename: 'poster.jpg',
              },
            ],
          }
        : {}),
    });
    // Artwork is optional. A media outage must never hide the private page.
    const poster =
      phase === 'failed'
        ? undefined
        : await filmEmailPoster(this.files, order, phase === 'ready').catch(
            () => undefined,
          );
    const message = render(poster);
    await this.notifications.deliverEmail(
      poster && Buffer.byteLength(JSON.stringify(message)) >= 100 * 1024
        ? render()
        : message,
    );
  }
}

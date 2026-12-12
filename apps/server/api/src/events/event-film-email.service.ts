import {
  EVENT_READY_EMAIL_COPY,
  eventEmailLocale,
} from '@api/events/event-email.copy';
import { EventOrderLinkService } from '@api/events/event-order-link.service';
import { NotificationsService } from '@api/services/notifications/notifications.service';
import type { EventOrder } from '@genfeedai/prisma';
import {
  buildSystemEmailHtml,
  buildSystemEmailParagraph,
} from '@helpers/email/system-email.helper';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const COPY = {
  en: {
    preview: 'Your Christmas film poster is ready',
    review:
      'Your Christmas story is ready to review. Make any changes within 12 hours before filming begins.',
    ready: 'Your Christmas film is ready to watch and download',
    action: 'Open your story',
    failed: 'We couldn’t complete your film. Open your private page for help.',
  },
  de: {
    preview: 'Dein Weihnachtsfilmplakat ist fertig',
    review:
      'Deine Geschichte ist fertig. Du hast 12 Stunden für Änderungen, bevor wir den Film erstellen.',
    ready: 'Dein Weihnachtsfilm ist fertig zum Anschauen und Herunterladen',
    action: 'Deine Geschichte öffnen',
    failed:
      'Dein Film konnte nicht erstellt werden. Hilfe findest du auf deiner privaten Seite.',
  },
  fr: {
    preview: 'Votre affiche de Noël est prête',
    review:
      'Votre histoire est prête. Vous avez 12 heures pour la modifier avant la création du film.',
    ready: 'Votre film de Noël est prêt à regarder et à télécharger',
    action: 'Ouvrir mon histoire',
    failed:
      'Nous n’avons pas pu terminer votre film. Consultez votre page privée pour obtenir de l’aide.',
  },
  es: {
    preview: 'Tu cartel de Navidad está listo',
    review:
      'Tu historia está lista. Tienes 12 horas para hacer cambios antes de que creemos la película.',
    ready: 'Ya puedes ver y descargar tu película de Navidad',
    action: 'Abrir mi historia',
    failed:
      'No pudimos terminar tu película. Visita tu página privada para recibir ayuda.',
  },
};
@Traced()
@Injectable()
export class EventFilmEmailService {
  constructor(
    private readonly links: EventOrderLinkService,
    private readonly notifications: NotificationsService,
  ) {}
  async send(
    order: EventOrder,
    phase: 'preview' | 'review' | 'ready' | 'failed',
  ) {
    const locale = eventEmailLocale(order.locale);
    const copy = COPY[locale];
    const url = this.links.filmUrl(order.id, locale);
    const title = copy[phase];
    await this.notifications.deliverEmail({
      to: order.email,
      idempotencyKey: `events/film/${order.id}/${phase}`,
      subject: title,
      text: [title, url].join('\n\n'),
      html: buildSystemEmailHtml({
        action: { label: copy.action, url },
        bodyHtml: buildSystemEmailParagraph(title),
        fallbackUrl: url,
        footerNote: EVENT_READY_EMAIL_COPY[locale].footerNote,
        preheader: title,
        title: copy.action,
      }),
    });
  }
}

import {
  EVENT_READY_EMAIL_COPY,
  type EventEmailLocale,
} from '@api/events/event-email.copy';
import {
  buildEventEmailHtml,
  type EventEmailImage,
} from '@api/events/event-email.template';
import { sanitizeSystemEmailUrl } from '@helpers/email/system-email.helper';

export const EVENT_READY_EMAIL_MAX_PHOTOS = 3;

export function buildEventReadyEmail(
  slug: string,
  locale: EventEmailLocale,
  photos: readonly EventEmailImage[],
  url: string,
) {
  const { action, body, footerNote, christmasTitle, title } =
    EVENT_READY_EMAIL_COPY[locale];
  const subject = slug === 'christmas' ? christmasTitle : title;
  const images = photos
    .slice(0, EVENT_READY_EMAIL_MAX_PHOTOS)
    .filter((photo) => sanitizeSystemEmailUrl(photo.url));
  return {
    subject,
    html: buildEventEmailHtml({
      slug,
      locale,
      action,
      body,
      footerNote,
      title: subject,
      images,
      url,
    }),
    text: [subject, body, url, footerNote].join('\n\n'),
  };
}

/** What the two event emails say, in the languages the event pages are sold in. */
export type EventEmailLocale = 'de' | 'en' | 'es' | 'fr';

export interface EventReadyEmailCopy {
  action: string;
  body: string;
  footerNote: string;
  christmasTitle: string;
  title: string;
}

export interface EventLinkEmailCopy {
  action: string;
  lines: string[];
  preheader: string;
  subject: string;
}

export const EVENT_READY_EMAIL_COPY: Record<
  EventEmailLocale,
  EventReadyEmailCopy
> = {
  de: {
    action: 'Alle Fotos ansehen',
    body: 'Öffne deinen privaten Link, um alle Fotos zu sehen, herunterzuladen und zu teilen.',
    footerNote: 'Dieser Link ist privat. Behalte ihn für dich.',
    christmasTitle: 'Deine Weihnachtsfotos sind fertig',
    title: 'Deine Fotos sind fertig',
  },
  en: {
    action: 'See all my photos',
    body: 'Open your private link to see every photo, download and share.',
    footerNote: 'This link is private. Keep it to yourself.',
    christmasTitle: 'Your Christmas photos are ready',
    title: 'Your photos are ready',
  },
  es: {
    action: 'Ver todas mis fotos',
    body: 'Abre tu enlace privado para ver todas las fotos, descargarlas y compartirlas.',
    footerNote: 'Este enlace es privado. Guárdalo para ti.',
    christmasTitle: 'Tus fotos de Navidad están listas',
    title: 'Tus fotos están listas',
  },
  fr: {
    action: 'Voir toutes mes photos',
    body: 'Ouvrez votre lien privé pour voir toutes vos photos, les télécharger et les partager.',
    footerNote: 'Ce lien est privé. Gardez-le pour vous.',
    christmasTitle: 'Vos photos de Noël sont prêtes',
    title: 'Vos photos sont prêtes',
  },
};

export const EVENT_LINK_EMAIL_COPY: Record<
  EventEmailLocale,
  EventLinkEmailCopy
> = {
  de: {
    action: 'Meine Fotos ansehen',
    lines: ['Hier ist dein privater Link.', 'Deine Fotos warten darin.'],
    preheader: 'Dein privater Foto-Link ist drin.',
    subject: 'Dein privater Foto-Link',
  },
  en: {
    action: 'See your photos',
    lines: ['Here is your private link.', 'Your photos are waiting inside.'],
    preheader: 'Your private photo link is inside.',
    subject: 'Your private photo link',
  },
  es: {
    action: 'Ver mis fotos',
    lines: ['Aquí está tu enlace privado.', 'Tus fotos te esperan dentro.'],
    preheader: 'Dentro está tu enlace privado de fotos.',
    subject: 'Tu enlace privado de fotos',
  },
  fr: {
    action: 'Voir mes photos',
    lines: ['Voici votre lien privé.', 'Vos photos vous y attendent.'],
    preheader: 'Votre lien photo privé est à l’intérieur.',
    subject: 'Votre lien photo privé',
  },
};

export function eventEmailLocale(locale: string): EventEmailLocale {
  return locale === 'de' || locale === 'es' || locale === 'fr' ? locale : 'en';
}

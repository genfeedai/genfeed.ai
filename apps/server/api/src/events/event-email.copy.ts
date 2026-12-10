/** What the two event emails say, in the languages the event pages are sold in. */
export type EventEmailLocale = 'de' | 'en' | 'es' | 'fr';

export interface EventReadyEmailCopy {
  action: string;
  body: string;
  footerNote: string;
  kicker: string;
  preheader: string;
  retryNote: string;
  subject: string;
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
    body: 'Hier ein erster Blick. Öffne deinen privaten Link, um alle Fotos zu sehen, herunterzuladen und zu teilen.',
    footerNote: 'Dieser Link ist privat. Behalte ihn für dich.',
    kicker: 'Frohe Weihnachten',
    preheader: 'Deine Weihnachtsfotos sind fertig.',
    retryNote:
      'Bei einem Foto hat es nicht geklappt. Öffne deinen Link und tippe auf „Nochmal versuchen“, das ist kostenlos.',
    subject: 'Deine Weihnachtsfotos sind fertig',
    title: 'Deine Weihnachtsfotos sind fertig',
  },
  en: {
    action: 'See all my photos',
    body: 'Here is a first look. Open your private link to see every photo, download and share.',
    footerNote: 'This link is private. Keep it to yourself.',
    kicker: 'Merry Christmas',
    preheader: 'Your Christmas photos are ready.',
    retryNote:
      'One photo did not come out. Open your link and tap Try again. It is free.',
    subject: 'Your Christmas photos are ready',
    title: 'Your Christmas photos are ready',
  },
  es: {
    action: 'Ver todas mis fotos',
    body: 'Aquí tienes un adelanto. Abre tu enlace privado para ver todas las fotos, descargarlas y compartirlas.',
    footerNote: 'Este enlace es privado. Guárdalo para ti.',
    kicker: 'Feliz Navidad',
    preheader: 'Tus fotos de Navidad están listas.',
    retryNote:
      'Una foto no salió bien. Abre tu enlace y toca Intentar de nuevo. Es gratis.',
    subject: 'Tus fotos de Navidad están listas',
    title: 'Tus fotos de Navidad están listas',
  },
  fr: {
    action: 'Voir toutes mes photos',
    body: 'Voici un aperçu. Ouvrez votre lien privé pour voir toutes vos photos, les télécharger et les partager.',
    footerNote: 'Ce lien est privé. Gardez-le pour vous.',
    kicker: 'Joyeux Noël',
    preheader: 'Vos photos de Noël sont prêtes.',
    retryNote:
      "Une photo n'a pas fonctionné. Ouvrez votre lien et touchez Réessayer, c'est gratuit.",
    subject: 'Vos photos de Noël sont prêtes',
    title: 'Vos photos de Noël sont prêtes',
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

import type { EventEmailLocale } from '@api/events/event-email.copy';
import type { EventSlug } from '@genfeedai/contracts/constants';

export type FilmEmailPhase =
  | 'preview'
  | 'review'
  | 'ready'
  | 'failed'
  | 'deadline'
  | 'reminder';

const FILM_EMAIL_COPY = {
  en: {
    guarantee:
      'Not quite right? Reply or write to support@genfeed.ai within 14 days and we remake your film once, free. Still not happy? Full refund.',
    ready: (names: string) =>
      names ? `${names}’s film is ready` : 'Your film is ready',
    download: 'You can download a copy from the film page.',
    poster: 'Film poster',
    preview:
      'Have a look at your free poster. You can decide whether to order the film afterwards.',
    review: 'A look before filming',
    reminder: 'A film to give',
    deadline: 'Time to order',
    failed: 'We couldn’t finish your film',
    help: 'Visit your private page for help with your order.',
    actions: {
      ready: 'Watch your film',
      preview: 'See your poster',
      reminder: 'See your poster',
      deadline: 'View your options',
      review: 'Review your story',
      failed: 'Get help',
    },
  },
  de: {
    guarantee:
      'Nicht ganz richtig? Schreib innerhalb von 14 Tagen an support@genfeed.ai, dann erstellen wir deinen Film einmal kostenlos neu. Immer noch nicht zufrieden? Volle Erstattung.',
    ready: (names: string) =>
      names ? `Der Film für ${names} ist fertig` : 'Dein Film ist fertig',
    download: 'Auf der Filmseite kannst du ihn auch herunterladen.',
    poster: 'Filmplakat',
    preview:
      'Sieh dir dein kostenloses Plakat an. Danach kannst du entscheiden, ob du den Film bestellen möchtest.',
    review: 'Ein Blick vor dem Dreh',
    reminder: 'Ein Film zum Verschenken',
    deadline: 'Noch Zeit zum Bestellen',
    failed: 'Wir konnten deinen Film nicht fertigstellen',
    help: 'Auf deiner privaten Seite findest du Hilfe zu deiner Bestellung.',
    actions: {
      ready: 'Film ansehen',
      preview: 'Plakat ansehen',
      reminder: 'Plakat ansehen',
      deadline: 'Optionen ansehen',
      review: 'Geschichte prüfen',
      failed: 'Hilfe erhalten',
    },
  },
  fr: {
    guarantee:
      'Pas tout à fait ça ? Écrivez à support@genfeed.ai dans les 14 jours et nous refaisons votre film une fois, gratuitement. Toujours pas convaincu ? Remboursement intégral.',
    ready: (names: string) =>
      names ? `Le film pour ${names} est prêt` : 'Votre film est prêt',
    download: 'Vous pouvez aussi le télécharger depuis la page du film.',
    poster: 'Affiche du film',
    preview:
      'Découvrez votre affiche gratuite avant de décider si vous souhaitez commander le film.',
    review: 'Avant le tournage',
    reminder: 'Un film à offrir',
    deadline: 'Il est encore temps de commander',
    failed: 'Nous n’avons pas pu terminer votre film',
    help: 'Consultez votre page privée pour obtenir de l’aide avec votre commande.',
    actions: {
      ready: 'Voir le film',
      preview: 'Voir l’affiche',
      reminder: 'Voir l’affiche',
      deadline: 'Voir les options',
      review: 'Relire l’histoire',
      failed: 'Obtenir de l’aide',
    },
  },
  es: {
    guarantee:
      '¿No es lo que esperabas? Escribe a support@genfeed.ai en 14 días y rehacemos tu película una vez, gratis. ¿Sigues sin estar contento? Reembolso completo.',
    ready: (names: string) =>
      names ? `La película para ${names} está lista` : 'Tu película está lista',
    download: 'También puedes descargarla desde la página de la película.',
    poster: 'Cartel de la película',
    preview:
      'Mira tu cartel gratuito y decide después si quieres encargar la película.',
    review: 'Antes del rodaje',
    reminder: 'Una película para regalar',
    deadline: 'Aún estás a tiempo de hacer tu pedido',
    failed: 'No pudimos terminar tu película',
    help: 'En tu página privada encontrarás ayuda con tu pedido.',
    actions: {
      ready: 'Ver la película',
      preview: 'Ver el cartel',
      reminder: 'Ver el cartel',
      deadline: 'Ver las opciones',
      review: 'Revisar tu historia',
      failed: 'Obtener ayuda',
    },
  },
};

type EventFilmCopy = Record<
  'reminder' | 'deadline' | 'unsubscribe' | 'preview' | 'review' | 'ready',
  string
> & {
  /** Replaces the 14 days in `FILM_EMAIL_COPY` for an event with its own window. */
  guarantee?: string;
};
type LocalizedFilmCopy = Record<EventEmailLocale, EventFilmCopy>;

/** Every event without copy of its own: no date to order by, and no season named. */
const OCCASION_COPY: LocalizedFilmCopy = {
  en: {
    reminder:
      'Your poster is waiting. Give someone you love a film of their own.',
    deadline: 'Your film poster is still waiting for you',
    unsubscribe: 'Stop reminders about this film',
    preview: 'Your film poster is ready',
    review:
      'Your story is ready to review. Make any changes within 12 hours before filming begins.',
    ready: 'Your film is ready to watch and download',
  },
  de: {
    reminder:
      'Dein Plakat wartet auf dich. Verschenke einen ganz persönlichen Film.',
    deadline: 'Dein Filmplakat wartet noch auf dich',
    unsubscribe: 'Erinnerungen zu diesem Film abbestellen',
    preview: 'Dein Filmplakat ist fertig',
    review:
      'Deine Geschichte ist fertig. Du hast 12 Stunden für Änderungen, bevor wir den Film erstellen.',
    ready: 'Dein Film ist fertig zum Anschauen und Herunterladen',
  },
  fr: {
    reminder:
      'Votre affiche vous attend. Offrez à un être cher son propre film.',
    deadline: 'Votre affiche de film vous attend toujours',
    unsubscribe: 'Ne plus recevoir de rappels pour ce film',
    preview: 'Votre affiche de film est prête',
    review:
      'Votre histoire est prête. Vous avez 12 heures pour la modifier avant la création du film.',
    ready: 'Votre film est prêt à regarder et à télécharger',
  },
  es: {
    reminder: 'Tu cartel te espera. Regala una película hecha a su medida.',
    deadline: 'Tu cartel de película te sigue esperando',
    unsubscribe: 'Dejar de recibir recordatorios de esta película',
    preview: 'El cartel de tu película está listo',
    review:
      'Tu historia está lista. Tienes 12 horas para hacer cambios antes de que creemos la película.',
    ready: 'Ya puedes ver y descargar tu película',
  },
};

const EVENT_COPY: Partial<Record<EventSlug, LocalizedFilmCopy>> = {
  christmas: {
    en: {
      reminder:
        'Your poster is waiting. Give someone you love the leading role this Christmas.',
      deadline:
        'Order by 24 December, 10:00 CET, for a film to share on Christmas Eve',
      unsubscribe: 'Stop Christmas film reminders',
      preview: 'Your Christmas film poster is ready',
      review:
        'Your Christmas story is ready to review. Make any changes within 12 hours before filming begins; late orders get a shorter edit window.',
      ready: 'Your Christmas film is ready to watch and download',
      guarantee:
        'Not quite right? Reply or write to support@genfeed.ai within 48 hours, or by 27 December if that is later, and we remake your film once, free. Still not happy? Full refund.',
    },
    de: {
      reminder:
        'Dein Plakat wartet auf dich. Verschenke die Hauptrolle zu Weihnachten.',
      deadline:
        'Bestelle bis zum 24. Dezember, 10:00 Uhr MEZ, für einen Film an Heiligabend',
      unsubscribe: 'Erinnerungen zum Weihnachtsfilm abbestellen',
      preview: 'Dein Weihnachtsfilmplakat ist fertig',
      review:
        'Deine Geschichte ist fertig. Du hast 12 Stunden für Änderungen, bevor wir den Film erstellen; bei späten Bestellungen ist die Frist kürzer.',
      ready: 'Dein Weihnachtsfilm ist fertig zum Anschauen und Herunterladen',
      guarantee:
        'Nicht ganz richtig? Schreib innerhalb von 48 Stunden an support@genfeed.ai, oder bis zum 27. Dezember, falls das später ist. Dann erstellen wir deinen Film einmal kostenlos neu. Immer noch nicht zufrieden? Volle Erstattung.',
    },
    fr: {
      reminder:
        'Votre affiche vous attend. Offrez le premier rôle à un être cher pour Noël.',
      deadline:
        'Commandez avant le 24 décembre à 10 h (CET) pour offrir le film au réveillon',
      unsubscribe: 'Se désabonner des rappels de Noël',
      preview: 'Votre affiche de Noël est prête',
      review:
        'Votre histoire est prête. Vous avez 12 heures pour la modifier avant la création du film ; les commandes tardives ont un délai plus court.',
      ready: 'Votre film de Noël est prêt à regarder et à télécharger',
      guarantee:
        'Pas tout à fait ça ? Écrivez à support@genfeed.ai dans les 48 heures, ou jusqu’au 27 décembre si cette date est plus tardive, et nous refaisons votre film une fois, gratuitement. Toujours pas convaincu ? Remboursement intégral.',
    },
    es: {
      reminder:
        'Tu cartel te espera. Regala el papel protagonista esta Navidad.',
      deadline:
        'Pide tu película antes del 24 de diciembre a las 10:00 (CET) para verla en Nochebuena',
      unsubscribe: 'Dejar de recibir recordatorios de Navidad',
      preview: 'Tu cartel de Navidad está listo',
      review:
        'Tu historia está lista. Tienes 12 horas para hacer cambios antes de que creemos la película; los pedidos de última hora tienen un plazo más corto.',
      ready: 'Ya puedes ver y descargar tu película de Navidad',
      guarantee:
        '¿No es lo que esperabas? Escribe a support@genfeed.ai en 48 horas, o hasta el 27 de diciembre si esa fecha es posterior, y rehacemos tu película una vez, gratis. ¿Sigues sin estar contento? Reembolso completo.',
    },
  },
  'valentines-day': {
    en: {
      reminder:
        'Your poster is waiting. Give someone you love the leading role this Valentine’s Day.',
      deadline:
        'Order by 13 February, 12:00 CET, for a film to watch together on Valentine’s evening',
      unsubscribe: 'Stop Valentine’s film reminders',
      preview: 'Your Valentine’s film poster is ready',
      review:
        'Your Valentine’s story is ready to review. Make any changes within 12 hours before filming begins; late orders get a shorter edit window.',
      ready: 'Your Valentine’s film is ready to watch and download',
    },
    de: {
      reminder:
        'Dein Plakat wartet auf dich. Verschenke die Hauptrolle zum Valentinstag.',
      deadline:
        'Bestelle bis zum 13. Februar, 12:00 Uhr MEZ, für einen Film am Valentinsabend',
      unsubscribe: 'Erinnerungen zum Valentinsfilm abbestellen',
      preview: 'Dein Valentinsfilmplakat ist fertig',
      review:
        'Deine Geschichte ist fertig. Du hast 12 Stunden für Änderungen, bevor wir den Film erstellen; bei späten Bestellungen ist die Frist kürzer.',
      ready: 'Dein Valentinsfilm ist fertig zum Anschauen und Herunterladen',
    },
    fr: {
      reminder:
        'Votre affiche vous attend. Offrez le premier rôle à un être cher pour la Saint-Valentin.',
      deadline:
        'Commandez avant le 13 février à 12 h (CET) pour regarder le film ensemble le soir de la Saint-Valentin',
      unsubscribe: 'Se désabonner des rappels de la Saint-Valentin',
      preview: 'Votre affiche de la Saint-Valentin est prête',
      review:
        'Votre histoire est prête. Vous avez 12 heures pour la modifier avant la création du film ; les commandes tardives ont un délai plus court.',
      ready:
        'Votre film de la Saint-Valentin est prêt à regarder et à télécharger',
    },
    es: {
      reminder:
        'Tu cartel te espera. Regala el papel protagonista este San Valentín.',
      deadline:
        'Pide tu película antes del 13 de febrero a las 12:00 (CET) para verla juntos la noche de San Valentín',
      unsubscribe: 'Dejar de recibir recordatorios de San Valentín',
      preview: 'Tu cartel de San Valentín está listo',
      review:
        'Tu historia está lista. Tienes 12 horas para hacer cambios antes de que creemos la película; los pedidos de última hora tienen un plazo más corto.',
      ready: 'Ya puedes ver y descargar tu película de San Valentín',
    },
  },
};

export function filmEmailCopy(
  slug: EventSlug,
  locale: EventEmailLocale,
  phase: FilmEmailPhase,
  names: string,
) {
  const event = (EVENT_COPY[slug] ?? OCCASION_COPY)[locale];
  const words = FILM_EMAIL_COPY[locale];
  const action = words.actions[phase];
  const alt = [words.poster, names, action].filter(Boolean).join(' — ');
  const subject = phase === 'failed' ? words.failed : event[phase];
  const unsubscribe = ['preview', 'deadline', 'reminder'].includes(phase)
    ? event.unsubscribe
    : undefined;
  const guarantee =
    phase === 'ready' ? (event.guarantee ?? words.guarantee) : undefined;
  const common = { subject, action, alt, unsubscribe, guarantee };
  switch (phase) {
    case 'ready':
      return { ...common, title: words.ready(names), body: words.download };
    case 'preview':
      return { ...common, title: event.preview, body: words.preview };
    case 'failed':
      return { ...common, title: words.failed, body: words.help };
    default:
      return { ...common, title: words[phase], body: event[phase] };
  }
}

import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { type LocalWords, local } from './film-flow-copy';

/** What a paid film goes through, in order. */
export const FILM_STEPS = [
  'paid',
  'script',
  'scenes',
  'review',
  'render',
  'ready',
] as const;

/** The words of the page a buyer waits on after paying, for every occasion. */
const PHRASES = {
  paid: [
    'Payment received',
    'Zahlung erhalten',
    'Paiement reçu',
    'Pago recibido',
  ],
  confirm: [
    'Confirming payment',
    'Zahlung wird bestätigt',
    'Confirmation du paiement',
    'Confirmando el pago',
  ],
  script: [
    'Writing your story',
    'Deine Geschichte schreiben',
    'Écriture de votre histoire',
    'Escribir tu historia',
  ],
  scenes: [
    'Drawing your scenes',
    'Deine Szenen zeichnen',
    'Dessin de vos scènes',
    'Dibujar tus escenas',
  ],
  review: [
    'You check the story',
    'Du prüfst die Geschichte',
    'Vous relisez l’histoire',
    'Revisas la historia',
  ],
  render: [
    'Making your film',
    'Deinen Film erstellen',
    'Création de votre film',
    'Crear tu película',
  ],
  ready: [
    'Ready to watch',
    'Bereit zum Ansehen',
    'Prêt à regarder',
    'Lista para ver',
  ],
  confirmTitle: [
    'Confirming your payment',
    'Wir bestätigen deine Zahlung',
    'Nous confirmons votre paiement',
    'Estamos confirmando tu pago',
  ],
  confirmBody: [
    'This usually takes a few seconds. Please don’t pay again.',
    'Das dauert meist nur ein paar Sekunden. Bitte bezahle nicht noch einmal.',
    'Cela prend en général quelques secondes. Merci de ne pas payer une seconde fois.',
    'Suele tardar unos segundos. No vuelvas a pagar, por favor.',
  ],
  scriptTitle: [
    'Thank you! Your film has started',
    'Danke! Dein Film ist gestartet',
    'Merci ! Votre film a commencé',
    '¡Gracias! Tu película ya está en marcha',
  ],
  scenesTitle: [
    'Your story is written',
    'Deine Geschichte ist geschrieben',
    'Votre histoire est écrite',
    'Tu historia ya está escrita',
  ],
  renderTitle: [
    'We’re making your film',
    'Wir erstellen deinen Film',
    'Nous créons votre film',
    'Estamos haciendo tu película',
  ],
  close: [
    'You can close this page. Your film carries on without it.',
    'Du kannst diese Seite schließen. Dein Film entsteht trotzdem weiter.',
    'Vous pouvez fermer cette page. La création de votre film continue.',
    'Puedes cerrar esta página. Tu película sigue adelante.',
  ],
  stoppedTitle: [
    'Your film has stopped',
    'Dein Film wurde angehalten',
    'Votre film s’est arrêté',
    'Tu película se ha detenido',
  ],
  stoppedBody: [
    'Something went wrong on our side. Your order is saved. Write to support@genfeed.ai with your order email, and we’ll finish your film or refund you.',
    'Bei uns ist etwas schiefgelaufen. Deine Bestellung ist gespeichert. Schreib mit der E-Mail-Adresse deiner Bestellung an support@genfeed.ai. Wir stellen deinen Film fertig oder erstatten dir den Betrag.',
    'Un problème est survenu de notre côté. Votre commande est enregistrée. Écrivez à support@genfeed.ai depuis l’adresse de votre commande : nous terminerons votre film ou vous rembourserons.',
    'Algo ha fallado por nuestra parte. Tu pedido está guardado. Escribe a support@genfeed.ai desde el correo de tu pedido y terminaremos tu película o te devolveremos el dinero.',
  ],
  offline: [
    'We can’t load your order right now. We’ll keep trying.',
    'Deine Bestellung lässt sich gerade nicht laden. Wir versuchen es weiter.',
    'Impossible d’afficher votre commande pour le moment. Nous réessayons.',
    'No podemos cargar tu pedido ahora mismo. Seguimos intentándolo.',
  ],
} as const satisfies Record<string, LocalWords>;

export function progressCopy(locale: MarketingLocale) {
  return (key: keyof typeof PHRASES): string => local(PHRASES[key], locale);
}

import type { MarketingLocale } from '../locale-codes';
import type { ConsentCopy } from './chrome-types';

/**
 * The consent banner sits in the root layout, above any language provider, so
 * its words for every language ship with the page. They are kept apart from
 * the rest of the chrome copy, which only translated pages load.
 */
export const CONSENT_COPY: Readonly<Record<MarketingLocale, ConsentCopy>> = {
  de: {
    acceptLabel: 'Akzeptieren',
    declineLabel: 'Ablehnen',
    description:
      'Wir verwenden Google-Tags, um unsere Werbung zu messen. Wenn Sie akzeptieren, darf Google Werbe-Cookies speichern. Wenn Sie ablehnen, werden keine gesetzt, und die Website funktioniert genauso.',
    privacyLabel: 'Datenschutz',
    title: 'Ihre Datenschutzentscheidung',
  },
  en: {
    acceptLabel: 'Accept',
    declineLabel: 'Decline',
    description:
      'We use Google tags to measure our ads. Accept lets Google store ad cookies. Decline sets none, and the site works the same.',
    privacyLabel: 'Privacy',
    title: 'Your privacy choice',
  },
  es: {
    acceptLabel: 'Aceptar',
    declineLabel: 'Rechazar',
    description:
      'Usamos etiquetas de Google para medir nuestros anuncios. Si aceptas, Google puede guardar cookies publicitarias. Si rechazas, no se instala ninguna y el sitio funciona igual.',
    privacyLabel: 'Privacidad',
    title: 'Tu elección de privacidad',
  },
  fr: {
    acceptLabel: 'Accepter',
    declineLabel: 'Refuser',
    description:
      'Nous utilisons des balises Google pour mesurer nos publicités. En acceptant, vous autorisez Google à enregistrer des cookies publicitaires. En refusant, aucun n’est déposé et le site fonctionne de la même façon.',
    privacyLabel: 'Confidentialité',
    title: 'Votre choix en matière de confidentialité',
  },
};

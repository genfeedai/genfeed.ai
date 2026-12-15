import type { ChristmasRecipient } from '@genfeedai/contracts/constants';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { type LocalWords, local } from './film-flow-copy';

/** Each ad leads to a recipient's page, so its headline names the film first. */
const HEADLINES: Record<ChristmasRecipient, LocalWords> = {
  partner: [
    'A Christmas film of your love story',
    'Ein Weihnachtsfilm über eure Liebe',
    'Un film de Noël sur votre histoire d’amour',
    'Una película de Navidad sobre vuestra historia de amor',
  ],
  kids: [
    'A Christmas film starring your child',
    'Ein Weihnachtsfilm mit deinem Kind in der Hauptrolle',
    'Un film de Noël dont votre enfant est le héros',
    'Una película de Navidad protagonizada por tu peque',
  ],
  mum: [
    'A Christmas film starring your mum',
    'Ein Weihnachtsfilm mit deiner Mama in der Hauptrolle',
    'Un film de Noël dont votre maman est l’héroïne',
    'Una película de Navidad protagonizada por tu madre',
  ],
  parents: [
    'A Christmas film starring your parents',
    'Ein Weihnachtsfilm mit deinen Eltern in den Hauptrollen',
    'Un film de Noël dont vos parents sont les héros',
    'Una película de Navidad protagonizada por tus padres',
  ],
  grandparents: [
    'A Christmas film starring your grandparents',
    'Ein Weihnachtsfilm mit deinen Großeltern in den Hauptrollen',
    'Un film de Noël dont vos grands-parents sont les héros',
    'Una película de Navidad protagonizada por tus abuelos',
  ],
  everything: [
    'A Christmas film for the one who has everything',
    'Ein Weihnachtsfilm für Menschen, die schon alles haben',
    'Un film de Noël pour qui a déjà tout',
    'Una película de Navidad para quien ya lo tiene todo',
  ],
};

const PHRASES = {
  /** Under the buttons: what the questionnaire asks of a visitor. */
  quick: [
    'Mostly taps, and a photo is optional',
    'Meist reicht Antippen, ein Foto ist optional',
    'Répondez en quelques touches, photo facultative',
    'Casi todo con un toque y la foto es opcional',
  ],
  /** The sample speaks English; every film speaks the buyer's language. */
  sample: [
    'From an example film',
    'Beispielfilm auf Englisch. Euer Film wird auf Deutsch erzählt.',
    'Film d’exemple en anglais. Le vôtre sera raconté en français.',
    'Película de ejemplo en inglés. La tuya se narrará en español.',
  ],
} as const satisfies Record<string, LocalWords>;

export function filmLandingCopy(locale: MarketingLocale) {
  return {
    headline: (recipient: ChristmasRecipient) =>
      local(HEADLINES[recipient], locale),
    t: (key: keyof typeof PHRASES) => local(PHRASES[key], locale),
  };
}

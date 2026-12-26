import type { EventEmailLocale } from '@api/events/event-email.copy';
import { type EventSlug, isEventSlug } from '@genfeedai/contracts/constants';

function theme(
  background: string,
  accent: string,
  motif: string,
  en: string,
  de = en,
  fr = en,
  es = en,
) {
  return { background, accent, motif, labels: { en, de, fr, es } };
}

// Dark grounds with the corresponding landing page's button colours.
const occasions = {
  christmas: theme(
    '#0a2823',
    '#ffda87',
    '❄︎',
    'Christmas',
    'Weihnachten',
    'Noël',
    'Navidad',
  ),
  'valentines-day': theme(
    '#260c19',
    '#ff9fab',
    '♥',
    'Valentine’s Day',
    'Valentinstag',
    'Saint-Valentin',
    'San Valentín',
  ),
  birthday: theme(
    '#20112e',
    '#ffc46b',
    '✦',
    'Birthday',
    'Geburtstag',
    'Anniversaire',
    'Cumpleaños',
  ),
  anniversary: theme(
    '#291946',
    '#ddb8f2',
    '♥',
    'Anniversary',
    'Jahrestag',
    'Anniversaire de couple',
    'Aniversario',
  ),
  wedding: theme(
    '#12354c',
    '#a9dcef',
    '∞',
    'Wedding',
    'Hochzeit',
    'Mariage',
    'Boda',
  ),
  'new-baby': theme(
    '#2b315c',
    '#bcc8ff',
    '☾',
    'New baby',
    'Zur Geburt',
    'Naissance',
    'Nacimiento',
  ),
  'pet-memorial': theme(
    '#243446',
    '#cfdae4',
    '♡',
    'In memory',
    'In Erinnerung',
    'En souvenir',
    'En recuerdo',
  ),
  retirement: theme(
    '#133944',
    '#87dbc0',
    '☀︎',
    'Retirement',
    'Ruhestand',
    'Retraite',
    'Jubilación',
  ),
  'mothers-day': theme(
    '#552030',
    '#ffb3ba',
    '✿',
    'Mother’s Day',
    'Muttertag',
    'Fête des Mères',
    'Día de la Madre',
  ),
  'fathers-day': theme(
    '#122744',
    '#9cc8f5',
    '★',
    'Father’s Day',
    'Vatertag',
    'Fête des Pères',
    'Día del Padre',
  ),
  easter: theme(
    '#263c37',
    '#c4e5a0',
    '✿',
    'Easter',
    'Ostern',
    'Pâques',
    'Pascua',
  ),
  hanukkah: theme(
    '#10224e',
    '#b0c8ff',
    '✡︎',
    'Hanukkah',
    'Chanukka',
    'Hanoucca',
    'Janucá',
  ),
  diwali: theme('#3a103c', '#ffb45e', '✴︎', 'Diwali'),
  'eid-al-fitr': theme(
    '#063537',
    '#92e0c3',
    '☾',
    'Eid al-Fitr',
    'Zuckerfest',
    'Aïd el-Fitr',
    'Eid al-Fitr',
  ),
  'eid-al-adha': theme(
    '#1b284c',
    '#f0cf8a',
    '☾',
    'Eid al-Adha',
    'Opferfest',
    'Aïd el-Kébir',
    'Eid al-Adha',
  ),
  thanksgiving: theme(
    '#422122',
    '#ffbd80',
    '❧',
    'Thanksgiving',
    'Thanksgiving',
    'Action de grâce',
    'Acción de Gracias',
  ),
  'thanksgiving-ca': theme(
    '#571e23',
    '#ffad74',
    '❧',
    'Canadian Thanksgiving',
    'Thanksgiving in Kanada',
    'Action de grâce au Canada',
    'Acción de Gracias en Canadá',
  ),
} satisfies Record<EventSlug, ReturnType<typeof theme>>;

const neutral = theme(
  '#181720',
  '#f4e8cf',
  '✦',
  'Private screening',
  'Privatvorstellung',
  'Séance privée',
  'Proyección privada',
);

export function eventEmailTheme(slug: string, locale: EventEmailLocale) {
  const { background, accent, motif, labels } = isEventSlug(slug)
    ? occasions[slug]
    : neutral;
  return { background, accent, motif, label: labels[locale] };
}

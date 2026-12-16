import {
  CHRISTMAS_RECIPIENTS,
  EVENT_PAGES,
} from '@genfeedai/contracts/constants';
import type { GiftPreview } from '@web-components/og/gift-og';
import { getChristmasCopy } from '@website-src/i18n/copy/christmas';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import {
  LOCALIZED_MARKETING_LOCALES,
  localizedPath,
} from '@website-src/i18n/marketing-locales';
import { christmasMedia, type Scene } from './christmas-media';
import { CHRISTMAS_PATH, CHRISTMAS_PHOTOS_PATH } from './christmas-page-data';
import { filmCopy } from './film-copy';

const EVENT: Record<MarketingLocale, string> = {
  en: 'Christmas',
  de: 'Weihnachten',
  fr: 'Noël',
  es: 'Navidad',
};
const scene = (name: Scene) =>
  `/assets/events/christmas/film/scenes/${name}.webp`;

// The look that shows the most of the season around the face.
const photosPicture = EVENT_PAGES.christmas.looks.find(
  (look) => look.key === 'christmas-winter-walk',
)?.coverUrl;

function localeCards(locale: MarketingLocale): [string, GiftPreview][] {
  const { t, gift } = filmCopy(locale);
  const card = (path: string, subtitle: string, image?: string) =>
    [
      localizedPath(path, locale),
      { title: EVENT[locale], subtitle, locale, image },
    ] satisfies [string, GiftPreview];
  return [
    card(CHRISTMAS_PATH, t('title'), scene('hero-tv')),
    card(
      CHRISTMAS_PHOTOS_PATH,
      getChristmasCopy(locale).hero.title,
      photosPicture,
    ),
    ...CHRISTMAS_RECIPIENTS.map((recipient) =>
      card(
        `${CHRISTMAS_PATH}/${recipient}`,
        gift(recipient),
        scene(christmasMedia.recipientScenes[recipient]),
      ),
    ),
  ];
}

const cards = new Map(
  (['en', ...LOCALIZED_MARKETING_LOCALES] as const).flatMap(localeCards),
);

/** The social card of one Christmas page, by its public path. */
export function resolveChristmasCard(path: string): GiftPreview | null {
  return cards.get(path) ?? null;
}

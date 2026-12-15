import {
  EVENT_PAGES,
  type EventSlug,
  type FilmType,
} from '@genfeedai/contracts/constants';
import {
  SEASONAL_FILM_PRESET_DATA,
  STORY_FILM_PRESET_DATA,
} from '@genfeedai/contracts/constants/preset-catalog.generated';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';

type LocalText = Record<MarketingLocale, string>;
export interface FilmQuestion {
  key: string;
  type: 'people' | 'pets' | 'choice' | 'text' | 'descriptions' | 'photos';
  required: boolean;
  label: LocalText;
  maxLength?: number;
  options?: readonly { value: string; label: LocalText }[];
  when?: { key: string; equals: string };
}
export function questions(type: FilmType): readonly FilmQuestion[] {
  const preset = STORY_FILM_PRESET_DATA.find(
    (p) => p.key === `story-film-questions-${type}`,
  );
  if (!preset || !('questions' in preset.values))
    throw new Error('Missing questionnaire');
  return preset.values.questions;
}
/** The voices a buyer can pick for this language; the first is the default. */
export function narrators(locale: MarketingLocale) {
  const preset = STORY_FILM_PRESET_DATA.find(
    (p) => p.key === `story-film-narrator-${locale}`,
  );
  if (!preset || !('voices' in preset.values))
    throw new Error('Missing narrators');
  return preset.values.voices;
}
export function sample(
  slug: EventSlug,
  type: FilmType,
  locale: MarketingLocale,
  names: string[],
) {
  const item = SEASONAL_FILM_PRESET_DATA.find(
    (p) =>
      p.values.filmType === type &&
      p.key.startsWith(`${EVENT_PAGES[slug].film?.presetPrefix}-`),
  );
  return item?.values.sample[locale].replace('{{names}}', () =>
    names.join(' & '),
  );
}

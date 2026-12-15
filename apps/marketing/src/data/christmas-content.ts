import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fallbackMedia } from '../components/christmas/christmas-media';
import { fallbackFilmText } from '../components/christmas/film-copy';
import { getChristmasCopy } from '../i18n/copy/christmas';
import {
  MARKETING_OG_LOCALES,
  type MarketingLocale,
} from '../i18n/locale-codes';
import { christmasDirectory } from '../i18n/locale-pages';

function localized<T>(pick: (locale: MarketingLocale) => T) {
  return { en: pick('en'), de: pick('de'), fr: pick('fr'), es: pick('es') };
}

// During cutover the installed app is the schema and the approved baseline.
// Any change, including new deadline phrases, requires a synchronized export.
export function christmasBaseline(sampleUrl: string | null) {
  return {
    version: 1,
    slug: 'christmas',
    locales: localized((locale) => ({
      ...fallbackFilmText(locale),
      photos: getChristmasCopy(locale),
      ogLocale: MARKETING_OG_LOCALES[locale],
    })),
    directoryTitles: christmasDirectory,
    media: { ...fallbackMedia, sampleUrl },
  };
}

export function parseChristmasContent(raw: string, sampleUrl: string | null) {
  try {
    if (Buffer.byteLength(raw) <= 1024 * 1024 && sampleUrl) {
      const parsed: unknown = JSON.parse(raw);
      if (isDeepStrictEqual(parsed, christmasBaseline(sampleUrl))) {
        return parsed as ReturnType<typeof christmasBaseline>;
      }
    }
  } catch {
    // Never log source fragments or parser diagnostics.
  }
  throw new Error('Christmas display content does not match this build');
}

// Compile only the relevant section into each consumer. No runtime file or
// content endpoint, and the site directory never imports order-page copy.
export function christmasDefines(directory: string, sampleUrl: string | null) {
  const file = join(directory, 'content', 'christmas.json');
  if (!existsSync(file)) return undefined;
  const { locales, media, directoryTitles } = parseChristmasContent(
    readFileSync(file, 'utf8'),
    sampleUrl,
  );
  return {
    __CHRISTMAS_FILM_TEXT__: JSON.stringify(
      localized((key) => {
        const { film, recipients } = locales[key];
        return { film, recipients };
      }),
    ),
    __CHRISTMAS_PHOTOS__: JSON.stringify(
      localized((key) => locales[key].photos),
    ),
    __CHRISTMAS_MEDIA__: JSON.stringify(media),
    __CHRISTMAS_OG_LOCALES__: JSON.stringify(
      localized((key) => locales[key].ogLocale),
    ),
    __CHRISTMAS_DIRECTORY__: JSON.stringify(directoryTitles),
  };
}

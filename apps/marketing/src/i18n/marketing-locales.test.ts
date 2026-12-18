import { describe, expect, it } from 'vitest';
import {
  isLocalizedMarketingLocale,
  isPageLocalized,
  languageAlternates,
  languageVersions,
  localeAlternates,
  localesForPath,
  localizedPath,
  localizedUrl,
  splitLocalePath,
  withLanguageVersions,
} from './marketing-locales';

const PAGES = {
  '/': { locales: ['fr'], title: 'Home' },
  '/faq': { locales: ['fr', 'de'], title: 'FAQ' },
} as const;

describe('LOCALIZED_PAGES', () => {
  it('lists the FAQ in every language', () => {
    expect(localesForPath('/faq')).toEqual(['fr', 'de', 'es']);
  });
});

describe('localizedPath', () => {
  it.each([
    ['/faq', 'en', '/faq'],
    ['/faq', 'fr', '/fr/faq'],
    ['faq', 'de', '/de/faq'],
    ['/', 'en', '/'],
    ['/', 'es', '/es'],
  ] as const)('maps %s in %s to %s', (path, locale, expected) => {
    expect(localizedPath(path, locale)).toBe(expected);
  });
});

describe('localizedUrl', () => {
  it('is absolute and has no trailing slash on a root', () => {
    expect(localizedUrl('/', 'en')).toBe('https://genfeed.ai');
    expect(localizedUrl('/', 'fr')).toBe('https://genfeed.ai/fr');
    expect(localizedUrl('/faq', 'de')).toBe('https://genfeed.ai/de/faq');
  });
});

describe('isLocalizedMarketingLocale', () => {
  it('accepts a translated language only', () => {
    expect(isLocalizedMarketingLocale('fr')).toBe(true);
    expect(isLocalizedMarketingLocale('en')).toBe(false);
    expect(isLocalizedMarketingLocale('it')).toBe(false);
    expect(isLocalizedMarketingLocale(undefined)).toBe(false);
  });
});

describe('isPageLocalized', () => {
  it('is true only for a listed page and language', () => {
    expect(isPageLocalized('/faq', 'de', PAGES)).toBe(true);
    expect(isPageLocalized('/faq', 'es', PAGES)).toBe(false);
    expect(isPageLocalized('/pricing', 'fr', PAGES)).toBe(false);
  });

  it('serves no page in any language until one is listed', () => {
    expect(isPageLocalized('/faq', 'fr', {})).toBe(false);
  });
});

describe('languageAlternates', () => {
  it('lists every version, itself included, with x-default on English', () => {
    expect(languageAlternates('/faq', PAGES)).toEqual({
      de: 'https://genfeed.ai/de/faq',
      en: 'https://genfeed.ai/faq',
      fr: 'https://genfeed.ai/fr/faq',
      'x-default': 'https://genfeed.ai/faq',
    });
  });

  it('is absent for a page with one version', () => {
    expect(languageAlternates('/pricing', PAGES)).toBeUndefined();
  });
});

describe('localeAlternates', () => {
  it('points a translation at itself, never at the English page', () => {
    expect(localeAlternates('/faq', 'fr', PAGES).canonical).toBe(
      'https://genfeed.ai/fr/faq',
    );
  });

  it('gives every version the same language set', () => {
    expect(localeAlternates('/faq', 'en', PAGES).languages).toEqual(
      localeAlternates('/faq', 'de', PAGES).languages,
    );
  });

  it('omits languages for an untranslated page', () => {
    expect(localeAlternates('/pricing', 'en', PAGES)).toEqual({
      canonical: 'https://genfeed.ai/pricing',
    });
  });
});

describe('withLanguageVersions', () => {
  it('adds the language set and one entry per translation', () => {
    const result = withLanguageVersions(
      [
        { priority: 0.7, url: 'https://genfeed.ai/faq' },
        { priority: 0.9, url: 'https://genfeed.ai/pricing' },
      ],
      PAGES,
    );
    const languages = {
      de: 'https://genfeed.ai/de/faq',
      en: 'https://genfeed.ai/faq',
      fr: 'https://genfeed.ai/fr/faq',
      'x-default': 'https://genfeed.ai/faq',
    };

    expect(result).toEqual([
      {
        alternates: { languages },
        priority: 0.7,
        url: 'https://genfeed.ai/faq',
      },
      { priority: 0.9, url: 'https://genfeed.ai/pricing' },
      {
        alternates: { languages },
        priority: 0.7,
        url: 'https://genfeed.ai/fr/faq',
      },
      {
        alternates: { languages },
        priority: 0.7,
        url: 'https://genfeed.ai/de/faq',
      },
    ]);
  });

  it('matches the home page, whose URL has no path', () => {
    const result = withLanguageVersions([{ url: 'https://genfeed.ai' }], PAGES);

    expect(result.map((entry) => entry.url)).toEqual([
      'https://genfeed.ai',
      'https://genfeed.ai/fr',
    ]);
  });

  it('leaves a sitemap unchanged while no page is translated', () => {
    const entries = [{ url: 'https://genfeed.ai/faq' }];

    expect(withLanguageVersions(entries, {})).toEqual(entries);
  });
});

describe('splitLocalePath', () => {
  it.each([
    ['/pricing', 'en', '/pricing'],
    ['/fr/pricing', 'fr', '/pricing'],
    ['/de', 'de', '/'],
    ['/', 'en', '/'],
    ['/es/use-cases/creators', 'es', '/use-cases/creators'],
    ['/frequently', 'en', '/frequently'],
    // What `usePathname()` returns while a translated page is prerendered.
    ['/locales/de', 'de', '/'],
    ['/locales/fr/pricing', 'fr', '/pricing'],
    ['/locales/unknown', 'en', '/locales/unknown'],
    [null, 'en', '/'],
  ] as const)('reads %s as %s %s', (pathname, locale, path) => {
    expect(splitLocalePath(pathname)).toEqual({ locale, path });
  });
});

describe('languageVersions', () => {
  it('lists English first, then each translation, with where it lives', () => {
    expect(languageVersions('/pricing')).toEqual([
      { href: '/pricing', label: 'English', locale: 'en' },
      { href: '/fr/pricing', label: 'Français', locale: 'fr' },
      { href: '/de/pricing', label: 'Deutsch', locale: 'de' },
      { href: '/es/pricing', label: 'Español', locale: 'es' },
    ]);
  });

  it('lists only English for a page with no translation', () => {
    expect(languageVersions('/blog')).toEqual([
      { href: '/blog', label: 'English', locale: 'en' },
    ]);
  });

  it('puts the root at the language root', () => {
    expect(languageVersions('/').map((version) => version.href)).toEqual([
      '/',
      '/fr',
      '/de',
      '/es',
    ]);
  });
});

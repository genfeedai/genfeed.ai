import type { GiftManifest } from './gift-manifest';
import { GIFT_LANGUAGES, type GiftLocale, giftPath } from './gift-paths';

const hubTitles = {
  en: 'Gifts',
  fr: 'Cadeaux',
  de: 'Geschenke',
  es: 'Regalos',
  he: 'מתנות',
  ar: 'هدايا',
  hi: 'उपहार',
  ta: 'பரிசுகள்',
};
export interface GiftPage {
  kind: 'hub' | 'occasion' | 'recipient';
  path: string;
  locale: GiftLocale;
  title: string;
  subtitle: string;
  example?: string;
  ogImage?: string;
  dates: string[];
  links: { path: string; title: string; description: string }[];
  languages: Record<string, string>;
  parent?: { path: string; title: string };
}

export function giftPages({ occasions }: GiftManifest) {
  const pages = new Map<string, GiftPage>();
  const variants = new Map<string, Record<string, string>>();
  function add(key: string, page: Omit<GiftPage, 'languages'>) {
    const languages = variants.get(key) ?? {};
    const url = `https://genfeed.ai${page.path}`;
    languages[page.locale] = url;
    if (page.locale === 'en') languages['x-default'] = url;
    variants.set(key, languages);
    pages.set(page.path, { ...page, languages });
  }
  for (const locale of GIFT_LANGUAGES) {
    const hub = { path: giftPath(locale, 'gifts'), title: hubTitles[locale] };
    const links: GiftPage['links'] = [];
    for (const { slug, dates, locales } of occasions) {
      const copy = locales[locale];
      if (!copy) continue;
      const path = giftPath(locale, slug);
      const children = Object.entries(copy.recipients).map(([key, r]) => {
        const child = giftPath(locale, slug, key);
        add(`${slug}/${key}`, {
          kind: 'recipient',
          path: child,
          title: r.title,
          subtitle: r.prompt,
          example: copy.example,
          locale,
          dates,
          ogImage: r.ogImage,
          links: [],
          parent: { path, title: copy.title },
        });
        return { path: child, title: r.title, description: r.prompt };
      });
      add(slug, {
        kind: 'occasion',
        path,
        title: copy.title,
        subtitle: copy.description,
        example: copy.example,
        ogImage: copy.ogImage,
        locale,
        dates,
        links: children,
        parent: hub,
      });
      links.push({ path, title: copy.title, description: copy.description });
    }
    if (links.length)
      add('gifts', {
        kind: 'hub',
        ...hub,
        locale,
        dates: [],
        links,
        subtitle: links
          .map((link) => link.title)
          .join(' · ')
          .slice(0, 250),
      });
  }
  return pages;
}
export function giftPreview(page: GiftPage) {
  const { title, subtitle, locale } = page;
  return page.kind === 'recipient' && page.parent
    ? { title: page.parent.title, subtitle: title, locale }
    : { title, subtitle, locale };
}

export function giftSitemap(pages: Map<string, GiftPage>) {
  return Array.from(pages.values(), (page) => ({
    url: `https://genfeed.ai${page.path}`,
    alternates: { languages: page.languages },
  }));
}

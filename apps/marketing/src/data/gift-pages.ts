import { EVENT_PAGES } from '@genfeedai/contracts/constants';
import type { GiftManifest, GiftSections } from './gift-manifest';
import type { GiftSlug } from './gift-palette';
import {
  GIFT_LANGUAGES,
  type GiftLocale,
  type GiftOrder,
  giftOrder,
  giftPath,
} from './gift-paths';

/** Remembrance has no season, deadline or countdown. */
const NEVER_DATED: readonly GiftSlug[] = ['pet-memorial'];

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
export interface GiftLink {
  path: string;
  title: string;
  description: string;
  slug: GiftSlug;
  /** The recipient's key, for its own illustration. */
  subject?: string;
  dates: string[];
  image?: string;
}

export interface GiftPage {
  kind: 'hub' | 'occasion' | 'recipient';
  path: string;
  slug: GiftSlug;
  subject?: string;
  locale: GiftLocale;
  title: string;
  subtitle: string;
  example?: string;
  exampleImage?: string;
  ogImage?: string;
  image?: string;
  dates: string[];
  /** When the event's offer closes, and the words over the countdown. */
  deadline?: { at: string; label: string };
  sections: GiftSections;
  /** Set when the page's film can be ordered in its language. */
  order?: GiftOrder;
  /** The home page's own headline and introduction. */
  intro?: { title: string; description: string };
  links: GiftLink[];
  languages: Record<string, string>;
  parent?: { path: string; title: string };
}

type LocalizedGift = NonNullable<
  GiftManifest['occasions'][number]['locales'][GiftLocale]
>;

/** The gift copy names no add-on keys; its picture says which one an item is. */
const SONG_PICTURE = /\/addons\/song[-.]/;

/** The add-ons on sale: the end-credits song is not, whatever the copy lists. */
function soldAddOns(addOns: LocalizedGift['addOns']): LocalizedGift['addOns'] {
  const items = addOns?.items.filter(
    ({ image }) => !image || !SONG_PICTURE.test(image),
  );
  return addOns && items?.length ? { ...addOns, items } : undefined;
}

function pageSections(copy: LocalizedGift, isOrderable: boolean): GiftSections {
  const { hero, gallery, clips, cast, steps, recipientsHeading } = copy;
  const { tiers, addOns, photoPack, faq, guarantee } = copy;
  return {
    hero,
    gallery,
    clips,
    cast,
    steps,
    recipientsHeading,
    faq,
    guarantee,
    ...(isOrderable && { tiers, addOns: soldAddOns(addOns), photoPack }),
  };
}

/** A recipient's page sells the same film, opening on that recipient's own picture. */
function recipientSections(
  sections: GiftSections,
  image: string | undefined,
): GiftSections {
  const { hero } = sections;
  if (!image) return sections;
  return {
    ...sections,
    hero: { ...hero, image, video: undefined, caption: undefined },
  };
}

export function giftHub(locale: GiftLocale) {
  return { path: giftPath(locale, 'gifts'), title: hubTitles[locale] };
}

export function giftPages({ occasions, home }: GiftManifest) {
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
    const hub = giftHub(locale);
    const links: GiftLink[] = [];
    for (const { slug, dates: known, deadline, locales } of occasions) {
      const copy = locales[locale];
      if (!copy) continue;
      const path = giftPath(locale, slug);
      const order = giftOrder(locale, slug);
      const dates = NEVER_DATED.includes(slug) ? [] : known;
      const sections = pageSections(copy, !!order);
      const offer =
        deadline && copy.deadlineLabel && dates.length
          ? { at: deadline, label: copy.deadlineLabel }
          : undefined;
      const children = Object.entries(copy.recipients).map(([key, r]) => ({
        path: giftPath(locale, slug, key),
        slug,
        subject: key,
        title: r.title,
        dates,
        image: r.image,
        description: r.prompt,
      }));
      for (const { description, ...link } of children) {
        const { ogImage } = copy.recipients[link.subject];
        add(`${slug}/${link.subject}`, {
          ...link,
          kind: 'recipient',
          subtitle: description,
          example: copy.example,
          exampleImage: copy.exampleImage,
          locale,
          ogImage,
          deadline: offer,
          sections: recipientSections(sections, link.image ?? ogImage),
          order: order && {
            ...order,
            recipient: EVENT_PAGES[order.slug].film.recipients.find(
              (recipient) => recipient === link.subject,
            ),
          },
          links: children.filter(({ path }) => path !== link.path),
          parent: { path, title: copy.title },
        });
      }
      add(slug, {
        kind: 'occasion',
        path,
        slug,
        title: copy.title,
        subtitle: copy.description,
        example: copy.example,
        exampleImage: copy.exampleImage,
        ogImage: copy.ogImage,
        locale,
        dates,
        deadline: offer,
        sections,
        order,
        links: children,
        parent: hub,
      });
      links.push({
        path,
        slug,
        title: copy.title,
        description: copy.description,
        dates,
        image: copy.hero?.image,
      });
    }
    if (links.length)
      add('gifts', {
        kind: 'hub',
        ...hub,
        slug: 'gifts',
        locale,
        dates: [],
        sections: {},
        intro: home?.[locale],
        links,
        subtitle: links
          .map((link) => link.title)
          .join(' · ')
          .slice(0, 250),
      });
  }
  return pages;
}
/** What a page's social card shows: its event, its headline and its picture. */
export function giftPreview(
  page: GiftPage,
  pages: ReadonlyMap<string, GiftPage>,
) {
  const { title, subtitle, locale, sections } = page;
  if (page.kind === 'recipient' && page.parent) {
    const event = pages.get(page.parent.path);
    return {
      title: page.parent.title,
      subtitle: title,
      locale,
      image: page.image ?? event?.sections.hero?.image,
    };
  }
  if (page.kind === 'hub') {
    const event = page.links.find((link) => link.image);
    const offer = event && pages.get(event.path)?.sections.hero?.title;
    return {
      title,
      subtitle: page.intro?.title ?? offer ?? subtitle,
      locale,
      image: event?.image,
    };
  }
  return {
    title,
    subtitle: sections.hero?.title ?? subtitle,
    locale,
    image: sections.hero?.image,
  };
}

export function giftSitemap(pages: Map<string, GiftPage>) {
  return Array.from(pages.values(), (page) => ({
    url: `https://genfeed.ai${page.path}`,
    alternates: { languages: page.languages },
  }));
}

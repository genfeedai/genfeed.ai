import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hasPrivatePath } from '@genfeedai/helpers/security/private-path.helper';
import { GiftDisplay } from '@web-components/gifts/gift-display';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { importGiftContent } from '../../scripts/import-gift-content';
import { readGiftContent } from './gift-content';
import { parseGiftManifest } from './gift-manifest';
import { giftPages, giftPreview, giftSitemap } from './gift-pages';
import { giftOrder } from './gift-paths';
import { giftRoutes } from './gift-routes';

const recipient = { title: 'Recipient title', prompt: 'Question' };
const en = {
  title: 'Example heading',
  description: 'Description',
  example: 'Example text',
  recipients: { partner: recipient },
};
const item = {
  slug: 'valentines-day',
  dates: ['2027-02-14'],
  locales: {
    en,
    fr: { ...en, title: 'Titre' },
    ar: { ...en, title: 'عنوان', recipients: {} },
  },
};
const raw = JSON.stringify({ version: 1, occasions: [item] });
const now = Date.parse('2027-01-10T12:00:00Z');
const parse = (input: unknown) =>
  parseGiftManifest(JSON.stringify({ version: 1, occasions: [input] }));

describe('optional display content', () => {
  it('adds no routes without an export', () => {
    const empty = readGiftContent(join(import.meta.dirname, 'missing'));
    expect(giftRoutes(empty)).toEqual({
      headers: [],
      rewrites: [],
      redirects: [],
    });
    expect(giftSitemap(giftPages(empty))).toEqual([]);
  });
  it.each([
    { ...item, locales: { en: { ...en, example: 'a'.repeat(500000) } } },
    { ...item, slug: 'christmas' },
    { ...item, slug: '../api' },
    { ...item, dates: ['2027-02-29'] },
    { ...item, internal: 'not public' },
    { ...item, locales: { fr: en } },
    {
      ...item,
      locales: { en: { ...en, example: 'https://example.org/private' } },
    },
    { ...item, locales: { en: { ...en, recipients: { start: recipient } } } },
    {
      ...item,
      locales: {
        en: { ...en, recipients: { partner: { ...recipient, cost: 10 } } },
      },
    },
    {
      ...item,
      locales: {
        en: { ...en, ogImage: 'https://cdn.genfeed.ai/assets/../x.png' },
      },
    },
    { ...item, locales: { en: { ...en, ogImage: '/assets/x.png?key=abc' } } },
    {
      ...item,
      locales: { en: { ...en, ogImage: 'https://example.org/assets/x.jpg' } },
    },
  ])('rejects invalid input without echoing content', (input) => {
    expect(() => parse(input)).toThrow(/^Invalid gift display manifest$/);
  });
  it('does not rewrite another event or advertise any private path', () => {
    const routes = giftRoutes(parse(item));
    expect(routes.rewrites).toHaveLength(2);
    expect(
      routes.rewrites.every(
        (rule) =>
          rule.source.includes('gifts|valentines-day') &&
          !rule.source.includes('christmas'),
      ),
    ).toBe(true);
    expect(routes.headers[0].headers).toContainEqual({
      key: 'X-Robots-Tag',
      value: 'noindex, nofollow, noarchive',
    });
    expect(routes.headers[0].headers).toContainEqual({
      key: 'Cache-Control',
      value: 'private, no-store, max-age=0',
    });
  });
  it('keeps only self-hosted images and unique routes', () => {
    const record = {
      ...item,
      locales: {
        en: {
          ...en,
          ogImage: 'https://cdn.genfeed.ai/assets/cards/a.png',
          recipients: { partner: { ...recipient, ogImage: '/assets/a.jpg' } },
        },
      },
    };
    expect(
      giftPages(parse(record)).get('/valentines-day/partner')?.ogImage,
    ).toBe('/assets/a.jpg');
    expect(() =>
      parseGiftManifest(
        JSON.stringify({ version: 1, occasions: [item, item] }),
      ),
    ).toThrow();
  });
  it('lists only translated destinations, with reciprocal language links and no tokens', () => {
    const pages = giftPages(parse(item));
    const alternate = {
      'x-default': 'https://genfeed.ai/valentines-day/partner',
      en: 'https://genfeed.ai/valentines-day/partner',
      fr: 'https://genfeed.ai/fr/valentines-day/partner',
    };
    expect(pages.get('/fr/valentines-day/partner')?.languages).toEqual(
      alternate,
    );
    expect(pages.get('/valentines-day/partner')?.languages).toEqual(alternate);
    expect(pages.has('/ar/valentines-day/partner')).toBe(false);
    expect(giftSitemap(pages)).toHaveLength(8);
    for (const page of pages.values()) {
      // An event that takes orders is measured; the list of gifts is not.
      const isPrivate = page.kind === 'hub';
      expect(hasPrivatePath(page.path)).toBe(isPrivate);
      expect(hasPrivatePath(encodeURIComponent(page.path))).toBe(isPrivate);
      for (const link of page.links) expect(pages.has(link.path)).toBe(true);
    }
    expect(pages.has('/valentines-day/film/key')).toBe(false);
  });
  it('shows the add-ons on sale and never the end-credits song', () => {
    const letter = {
      name: 'Your letter',
      price: '$9.99',
      image: '/assets/gifts/addons/letter-v2.webp',
    };
    const song = {
      name: 'Your song',
      price: '$23.99',
      image: '/assets/gifts/addons/song-v2.webp',
    };
    const sections = (items: unknown[]) => {
      const copy = { ...en, addOns: { title: 'Make it yours', items } };
      const pages = giftPages(
        parse({ ...item, locales: { en: copy, fr: copy } }),
      );
      return [
        '/valentines-day',
        '/valentines-day/partner',
        '/fr/valentines-day',
      ].map((path) => pages.get(path)?.sections.addOns);
    };
    for (const addOns of sections([letter, song]))
      expect(addOns).toEqual({ title: 'Make it yours', items: [letter] });
    // An empty section would leave its title over nothing.
    for (const addOns of sections([song])) expect(addOns).toBeUndefined();
  });
  it('renders RTL with a localized date and no inferred narrator or purchase', () => {
    const pages = giftPages(parse(item));
    const page = pages.get('/ar/valentines-day');
    if (!page) throw new Error('Missing translation');
    const html = renderToStaticMarkup(<GiftDisplay now={now} page={page} />);
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('عنوان');
    expect(html).not.toContain('<textarea');
    expect(giftPreview(page, pages)).toEqual({
      title: 'عنوان',
      subtitle: en.description,
      locale: 'ar',
    });
    const child = pages.get('/valentines-day/partner');
    if (!child) throw new Error('Missing recipient');
    expect(giftPreview(child, pages)).toEqual({
      title: en.title,
      subtitle: recipient.title,
      locale: 'en',
    });
    const order = renderToStaticMarkup(<GiftDisplay now={now} page={child} />);
    expect(order).toContain('href="/valentines-day/start?recipient=partner"');
    expect(order).not.toContain('<textarea');
    expect(html).toContain('2027-02-14');
    expect(html).not.toMatch(/checkout|<audio|@example|christmas/i);
  });
  it("puts each page's own hero picture on its social card", () => {
    const hero = '/assets/events/valentines-day/hero.webp';
    const portrait = '/assets/events/valentines-day/partner.webp';
    const withHero = {
      ...en,
      hero: { title: 'Your story as a film', image: hero },
      recipients: {
        partner: { ...recipient, image: portrait },
        mum: recipient,
      },
    };
    const pages = giftPages(parse({ ...item, locales: { en: withHero } }));
    const preview = (path: string) => {
      const page = pages.get(path);
      if (!page) throw new Error(`Missing ${path}`);
      return giftPreview(page, pages);
    };
    const event = { title: en.title, locale: 'en' };
    expect(preview('/valentines-day')).toEqual({
      ...event,
      subtitle: 'Your story as a film',
      image: hero,
    });
    expect(preview('/valentines-day/partner')).toEqual({
      ...event,
      subtitle: recipient.title,
      image: portrait,
    });
    expect(preview('/valentines-day/mum').image).toBe(hero);
    expect(preview('/gifts')).toMatchObject({
      subtitle: 'Your story as a film',
      image: hero,
    });
  });
  it('takes orders for every gift event, only in a language the order flow speaks', () => {
    expect(giftOrder('fr', 'valentines-day')).toEqual({
      locale: 'fr',
      slug: 'valentines-day',
    });
    expect(giftOrder('en', 'wedding')).toEqual({
      locale: 'en',
      slug: 'wedding',
    });
    for (const [language, occasion] of [
      ['ar', 'valentines-day'],
      ['en', 'christmas'],
      ['en', 'gifts'],
    ])
      expect(giftOrder(language, occasion)).toBeUndefined();
  });
  it('verifies a scoped fetch before writing and never overwrites an input', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'gift-import-'));
    const source = {
      repository: 'example',
      commit: 'a'.repeat(40),
      digest: createHash('sha256').update(raw).digest('hex'),
      token: 'sample',
    };
    const request = vi.fn(async () => new Response(raw));
    try {
      await expect(
        importGiftContent(
          directory,
          { ...source, digest: 'b'.repeat(64) },
          request,
        ),
      ).rejects.toThrow('digest mismatch');
      expect(readGiftContent(directory).occasions).toHaveLength(0);
      for (const text of ['Bearer sample', 'apiKey=sample']) {
        const unsafe = raw.replace(en.example, text);
        await expect(
          importGiftContent(
            directory,
            {
              ...source,
              digest: createHash('sha256').update(unsafe).digest('hex'),
            },
            async () => new Response(unsafe),
          ),
        ).rejects.toThrow('Invalid display content');
      }
      expect(readGiftContent(directory).occasions).toHaveLength(0);
      await importGiftContent(directory, source, request);
      expect(request).toHaveBeenCalledWith(
        `https://api.github.com/repos/genfeedai/example/contents/dist/gifts.json?ref=${source.commit}`,
        expect.objectContaining({ redirect: 'error' }),
      );
      expect(readGiftContent(directory)).toEqual(parse(item));
      await expect(
        importGiftContent(directory, source, request),
      ).rejects.toThrow();
      expect(readdirSync(join(directory, 'content'))).toEqual(['gifts.json']);
      expect(readGiftContent(directory)).toEqual(parse(item));
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

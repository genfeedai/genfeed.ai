import type { GiftPage } from '@data/gift-pages';
import { EVENT_PAGES, EVENT_SLUGS } from '@genfeedai/contracts/constants';
import { render, screen } from '@testing-library/react';
import { GiftShell } from '@web-components/gifts/gift-shell';
import WebsiteTopbar from '@web-components/shell/topbars/WebsiteTopbar';
import { getChristmasCopy } from '@website-src/i18n/copy/christmas';
import { getChromeCopy } from '@website-src/i18n/copy/chrome';
import { eventHomeHref } from '@website-src/i18n/event-home';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { MarketingLocaleProvider } from '@website-src/i18n/locale-context';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import EnglishFilmPage from '../../../app/(landing)/christmas/film/[token]/page';
import TranslatedFilmPage from '../../../app/locales/[locale]/christmas/film/[token]/page';
import ChristmasLanding from './christmas-landing';
import ChristmasPageFrame from './christmas-page-frame';
import ChristmasPageShell from './christmas-page-shell';
import ChristmasPhotoLanding from './christmas-photo-landing';

const { pathname } = vi.hoisted(() => ({ pathname: { current: '/' } }));
vi.mock('next/navigation', () => ({ usePathname: () => pathname.current }));
vi.mock(
  '@web-hooks/auth/use-deferred-is-signed-in/use-deferred-is-signed-in',
  () => ({ useDeferredIsSignedIn: () => false }),
);
vi.mock('@ui/topbars/logo/TopbarLogo', () => ({
  default: ({ logoHref }: { logoHref: string }) => (
    <a data-testid="logo" href={logoHref}>
      logo
    </a>
  ),
}));
vi.mock('@ui/shell/PublicShell', () => ({
  default: ({
    children,
    topbar,
  }: {
    children: ReactNode;
    topbar: ReactNode;
  }) => (
    <>
      {topbar}
      {children}
    </>
  ),
}));

vi.mock('./film-order', () => ({ FilmOrderPage: () => null }));

const LOCALES = ['en', 'fr', 'de', 'es'] as const;
const prefix = (locale: string) => (locale === 'en' ? '' : `/${locale}`);
const logos = () =>
  screen.getAllByTestId('logo').map((logo) => logo.getAttribute('href'));

describe('event logo', () => {
  it.each(EVENT_SLUGS)('keeps every %s route on its landing page', (slug) => {
    for (const locale of LOCALES) {
      const home = `${prefix(locale)}/${slug}`;
      for (const route of [
        '',
        '/grandparents',
        '/start',
        '/thanks',
        '/photos',
        '/photos/abc/film',
        '/film/abc',
      ]) {
        expect(eventHomeHref(`${home}${route}`)).toBe(home);
      }
      if (locale !== 'en') {
        expect(eventHomeHref(`/locales/${locale}/${slug}/start`)).toBe(home);
      }
    }
  });

  it('leaves other pages alone', () => {
    for (const path of ['/', '/fr', '/pricing', '/fr/pricing', '/gifts']) {
      expect(eventHomeHref(path)).toBeNull();
    }
  });

  it.each(LOCALES)('stays on Christmas in the %s page shell', (locale) => {
    render(
      <ChristmasPageShell
        filmEntry
        isStandalone
        locale={locale}
        primaryAction={null}
      >
        page
      </ChristmasPageShell>,
    );
    expect(logos()).toEqual([`${prefix(locale)}/christmas`]);
  });

  it.each(LOCALES)('stays on Christmas on the %s landing pages', (locale) => {
    const copy = getChristmasCopy(locale);
    // The translated photo landing has no bar of its own: the site bar, tested
    // below, carries its logo.
    const landings =
      locale === 'en'
        ? [ChristmasLanding, ChristmasPhotoLanding]
        : [ChristmasLanding];
    for (const Landing of landings) {
      const view = render(
        <Landing
          config={EVENT_PAGES.christmas}
          copy={copy}
          isStandalone={locale === 'en'}
          locale={locale}
        />,
      );
      expect(logos()).toEqual([`${prefix(locale)}/christmas`]);
      view.unmount();
    }
  });

  it.each([
    ['en', EnglishFilmPage],
    ['fr', TranslatedFilmPage],
  ] as const)(
    'stays on Christmas on the %s film page',
    async (locale, Page) => {
      render(await Page({ params: Promise.resolve({ locale, token: 'abc' }) }));
      expect(logos()).toEqual([`${prefix(locale)}/christmas`]);
    },
  );

  it('stays on Christmas around the thank-you and photos pages', () => {
    render(
      <ChristmasPageFrame
        discoverLabel="Discover"
        isStandalone
        surface="thanks"
      >
        page
      </ChristmasPageFrame>,
    );
    expect(logos()).toEqual(['/christmas']);
  });

  it.each(LOCALES.filter((locale) => locale !== 'en'))(
    'keeps the %s site bar on Christmas',
    (locale) => {
      pathname.current = `/${locale}/christmas/photos/abc`;
      render(
        <MarketingLocaleProvider
          chrome={getChromeCopy(locale)}
          locale={locale as MarketingLocale}
        >
          <WebsiteTopbar />
        </MarketingLocaleProvider>,
      );
      expect(logos().length).toBeGreaterThan(0);
      expect(new Set(logos())).toEqual(new Set([`/${locale}/christmas`]));
    },
  );

  it.each(EVENT_SLUGS.filter((slug) => slug !== 'christmas'))(
    'keeps the %s gift pages on the event',
    (slug) => {
      for (const locale of LOCALES) {
        const path = `${prefix(locale)}/${slug}`;
        const page = {
          kind: 'occasion',
          languages: {},
          locale,
          path,
          slug,
          title: 'Event',
        } as unknown as GiftPage;
        const recipient = {
          ...page,
          kind: 'recipient',
          parent: { path, title: 'Event' },
          path: `${path}/partner`,
          title: 'Partner',
        } as GiftPage;
        for (const [shown, isOrder] of [
          [page, false],
          [page, true],
          [recipient, false],
        ] as const) {
          const view = render(
            <GiftShell isOrder={isOrder} page={shown}>
              page
            </GiftShell>,
          );
          const marks = screen.getAllByRole('link', { name: 'Genfeed' });
          expect(marks).toHaveLength(isOrder ? 1 : 2);
          for (const mark of marks) {
            expect(mark).toHaveAttribute('href', path);
          }
          view.unmount();
        }
      }
    },
  );
});

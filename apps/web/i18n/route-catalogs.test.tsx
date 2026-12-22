import { DEFAULT_LOCALE } from '@genfeedai/contracts/constants';
import type { LayoutProps } from '@props/layout/layout.props';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider, useTranslations } from 'next-intl';
import type { ComponentType } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PublicOAuthLayout from '../app/(public)/oauth/layout';
import PlatformOAuthLayout from '../app/oauth/layout';
import AppPageIntlProvider from './AppPageIntlProvider';
import { loadClientMessages } from './client-messages';
import analyticsMessages from './page-scopes/analytics';
import discoveryMessages from './page-scopes/discovery';

const SHELL = loadClientMessages(DEFAULT_LOCALE);

function DiscoveryScope({ children }: LayoutProps) {
  return (
    <AppPageIntlProvider pages={discoveryMessages}>
      {children}
    </AppPageIntlProvider>
  );
}

function AnalyticsScope({ children }: LayoutProps) {
  return (
    <AppPageIntlProvider pages={analyticsMessages}>
      {children}
    </AppPageIntlProvider>
  );
}

function Copy({ id }: { id: string }) {
  const t = useTranslations('pages');
  return <span>{t(id)}</span>;
}

const ROUTES: Array<{
  route: string;
  Layout: ComponentType<LayoutProps>;
  copy: Array<[string, string]>;
}> = [
  {
    route: 'public OAuth pages',
    Layout: PublicOAuthLayout,
    copy: [
      ['oauth.chat.title', 'Connect chat account'],
      ['oauth.cli.actions.openMobile', 'Open Genfeed'],
      ['oauth.consent.brand.allBrands', 'All brands'],
    ],
  },
  {
    route: 'social platform callback',
    Layout: PlatformOAuthLayout,
    copy: [['oauth.platformCallback.actions.restart', 'Restart authorization']],
  },
  {
    route: 'discovery',
    Layout: DiscoveryScope,
    copy: [
      ['discoveryTrends.desk.filters.origin', 'Paid / Organic'],
      ['discoveryTrends.card.actions.copyPrompt', 'Copy prompt'],
      ['discoveryTrends.outliers.empty', 'No outliers match these filters'],
      ['discoveryTrends.hookRemix.create', 'Create Remix'],
    ],
  },
  {
    route: 'analytics outliers',
    Layout: AnalyticsScope,
    copy: [['discoveryTrends.hookRemix.create', 'Create Remix']],
  },
];

describe('route catalogs', () => {
  afterEach(cleanup);

  it('keeps route-only copy out of the shell catalogs sent to every page', () => {
    expect(SHELL.common).not.toHaveProperty('oauth');
    expect(SHELL.common).not.toHaveProperty('trends');
  });

  it.each(ROUTES)(
    'resolves the copy used on $route from its own boundary',
    ({ Layout, copy }) => {
      const onError = vi.fn();

      render(
        <NextIntlClientProvider
          locale={DEFAULT_LOCALE}
          messages={SHELL}
          onError={onError}
        >
          <Layout>
            {copy.map(([id]) => (
              <Copy key={id} id={id} />
            ))}
          </Layout>
        </NextIntlClientProvider>,
      );

      for (const [, text] of copy) {
        expect(screen.getByText(text)).toBeTruthy();
      }
      expect(onError).not.toHaveBeenCalled();
    },
  );
});

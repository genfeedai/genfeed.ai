import { DEFAULT_LOCALE } from '@genfeedai/contracts/constants';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider, useTranslations } from 'next-intl';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PublicOAuthLayout from '../app/(public)/oauth/layout';
import PlatformOAuthLayout from '../app/oauth/layout';
import AppPageIntlProvider from './AppPageIntlProvider';
import { loadClientMessages } from './client-messages';
import analyticsMessages from './page-scopes/analytics';
import appsMessages from './page-scopes/apps';
import automationMessages from './page-scopes/automation';
import brandSettingsMessages from './page-scopes/brand-settings';
import connectMessages from './page-scopes/connect';
import discoveryMessages from './page-scopes/discovery';
import messagesMessages from './page-scopes/messages';
import organizationSettingsMessages from './page-scopes/organization-settings';
import personalSettingsMessages from './page-scopes/personal-settings';
import workspaceMessages from './page-scopes/workspace';

const SHELL = loadClientMessages(DEFAULT_LOCALE);

type Boundary = (children: ReactNode) => ReactNode;

function scope(
  pages: ComponentProps<typeof AppPageIntlProvider>['pages'],
): Boundary {
  return (children) => (
    <AppPageIntlProvider pages={pages}>{children}</AppPageIntlProvider>
  );
}

function Copy({ id }: { id: string }) {
  const t = useTranslations('pages');
  return <span>{t(id)}</span>;
}

const ROUTES: Array<{
  route: string;
  wrap: Boundary;
  copy: Array<[string, string]>;
}> = [
  {
    route: 'public OAuth pages',
    wrap: (children) => <PublicOAuthLayout>{children}</PublicOAuthLayout>,
    copy: [
      ['oauth.chat.title', 'Connect chat account'],
      ['oauth.cli.actions.openMobile', 'Open Genfeed'],
      ['oauth.consent.brand.allBrands', 'All brands'],
    ],
  },
  {
    route: 'social platform callback',
    wrap: (children) => <PlatformOAuthLayout>{children}</PlatformOAuthLayout>,
    copy: [['oauth.platformCallback.actions.restart', 'Restart authorization']],
  },
  {
    route: 'discovery',
    wrap: scope(discoveryMessages),
    copy: [
      ['discoveryTrends.desk.filters.origin', 'Paid / Organic'],
      ['discoveryTrends.card.actions.copyPrompt', 'Copy prompt'],
      ['discoveryTrends.outliers.empty', 'No outliers match these filters'],
      ['discoveryTrends.hookRemix.create', 'Create Remix'],
    ],
  },
  {
    route: 'analytics outliers',
    wrap: scope(analyticsMessages),
    copy: [['discoveryTrends.hookRemix.create', 'Create Remix']],
  },
  {
    route: 'apps',
    wrap: scope(appsMessages),
    copy: [['appCatalog.ads.description', 'Manage ad campaigns.']],
  },
  {
    route: 'automation',
    wrap: scope(automationMessages),
    copy: [['automation.scheduled.search', 'Search schedules']],
  },
  {
    route: 'messages',
    wrap: scope(messagesMessages),
    copy: [['automation.replies.actions.send', 'Send reply']],
  },
  {
    route: 'workspace',
    wrap: scope(workspaceMessages),
    copy: [['automation.workflowExecutions.columnDuration', 'Duration']],
  },
  {
    route: 'personal settings',
    wrap: scope(personalSettingsMessages),
    copy: [['settings.profile.fields.email', 'Email']],
  },
  {
    route: 'brand settings',
    wrap: scope(brandSettingsMessages),
    copy: [['settings.skills.versions.load', 'Load versions']],
  },
  {
    route: 'organization settings',
    wrap: scope(organizationSettingsMessages),
    copy: [['settings.memory.actions.archive', 'Archive']],
  },
  {
    route: 'connect',
    wrap: scope(connectMessages),
    copy: [['settings.apiKeys.actions.cleanUp', 'Clean up']],
  },
];

describe('route catalogs', () => {
  afterEach(cleanup);

  it('keeps route-only copy out of the shell catalogs sent to every page', () => {
    expect(SHELL.common).not.toHaveProperty('oauth');
    expect(SHELL.common).not.toHaveProperty('trends');
    expect(SHELL.common).not.toHaveProperty('automation');
    expect(SHELL.common).not.toHaveProperty('apps.catalog');
    for (const section of ['apiKeys', 'memory', 'profile', 'skills']) {
      expect(SHELL.common).not.toHaveProperty(`settings.${section}`);
    }
  });

  it.each(ROUTES)(
    'resolves the copy used on $route from its own boundary',
    ({ wrap, copy }) => {
      const onError = vi.fn();

      render(
        <NextIntlClientProvider
          locale={DEFAULT_LOCALE}
          messages={SHELL}
          onError={onError}
        >
          {wrap(copy.map(([id]) => <Copy key={id} id={id} />))}
        </NextIntlClientProvider>,
      );

      for (const [, text] of copy) {
        expect(screen.getByText(text)).toBeTruthy();
      }
      expect(onError).not.toHaveBeenCalled();
    },
  );
});

import {
  type AppLocale,
  DEFAULT_LOCALE,
  PSEUDO_LOCALE,
} from '@genfeedai/contracts/constants';
import { act, cleanup, render, screen } from '@testing-library/react';
import {
  NextIntlClientProvider,
  useLocale,
  useMessages,
  useTimeZone,
  useTranslations,
} from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import pages from '../messages/en/pages';
import AppIntlProvider from './AppIntlProvider';
import AppPageIntlProvider from './AppPageIntlProvider';
import { useAppLocale } from './app-locale';
import * as localePacks from './locale-packs';
import { resetLocaleStore } from './locale-store';
import { loadMessages } from './messages';
import adminMessages from './page-scopes/admin';
import workspaceMessages from './page-scopes/workspace';
import { pseudoLocalizeMessage } from './pseudo';

interface ProbeProps {
  onMessages: (messages: ReturnType<typeof useMessages>) => void;
}

interface ParentProviderProps {
  children: ReactNode;
  locale?: AppLocale;
  onError?: (error: Error) => void;
}

const LIBRARY_MESSAGES = { library: pages.library };
const TIME_ZONE = 'America/New_York';
const ENGLISH = loadMessages(DEFAULT_LOCALE);
const PSEUDO = loadMessages(PSEUDO_LOCALE);
const PARENT_MESSAGES = {
  [DEFAULT_LOCALE]: {
    common: ENGLISH.common,
    pages: {
      analytics: {
        metricDefinitionLabel: ENGLISH.pages.analytics.metricDefinitionLabel,
        metricLabels: ENGLISH.pages.analytics.metricLabels,
      },
      help: ENGLISH.pages.help,
    },
  },
  [PSEUDO_LOCALE]: {
    common: PSEUDO.common,
    pages: {
      analytics: {
        metricDefinitionLabel: PSEUDO.pages.analytics.metricDefinitionLabel,
        metricLabels: PSEUDO.pages.analytics.metricLabels,
      },
      help: PSEUDO.pages.help,
    },
  },
};

function ParentProvider({
  children,
  locale = DEFAULT_LOCALE,
  onError,
}: ParentProviderProps) {
  return (
    <NextIntlClientProvider
      locale={locale}
      timeZone={TIME_ZONE}
      messages={PARENT_MESSAGES[locale]}
      onError={onError}
    >
      {children}
    </NextIntlClientProvider>
  );
}

function LibraryProbe({ onMessages }: ProbeProps) {
  onMessages(useMessages());
  const common = useTranslations('common.actions');
  const help = useTranslations('pages.help');
  const library = useTranslations('pages.library');
  const locale = useLocale();
  const timeZone = useTimeZone();

  return (
    <>
      <span>{common('save')}</span>
      <span>{help('workspaceOverview.title')}</span>
      <span>{library('emptyOpenPlayground')}</span>
      <span>{locale}</span>
      <span>{timeZone}</span>
    </>
  );
}

function MetricProbe({ onMessages }: ProbeProps) {
  onMessages(useMessages());
  const analytics = useTranslations('pages.analytics');
  return <span>{analytics('metricDefinitionLabel')}</span>;
}

function CampaignProbe() {
  const quota = useTranslations('pages.agentCampaigns.contentQuota');
  return (
    <>
      <span>{quota('posts')}</span>
      <span>{quota('images')}</span>
    </>
  );
}

function LocaleSwitcher({ locale }: { locale: AppLocale }) {
  const { setLocale } = useAppLocale();
  return (
    <button onClick={() => setLocale(locale)} type="button">
      Switch to {locale}
    </button>
  );
}

function RootSaveProbe({ onMessages }: ProbeProps) {
  onMessages(useMessages());
  const actions = useTranslations('common.actions');
  return <span>{actions('save')}</span>;
}

function RouteQuotaProbe({ onMessages }: ProbeProps) {
  onMessages(useMessages());
  const t = useTranslations('pages.agentCampaigns.contentQuota');
  return <span>{t('contentQuota')}</span>;
}

function AdminFlagsProbe() {
  const t = useTranslations('pages.adminFlags');
  return <span>{t('title')}</span>;
}

describe('AppPageIntlProvider', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
    resetLocaleStore();
    window.localStorage.clear();
    document.documentElement.lang = '';
  });

  it('keeps the translated pack over the English page scope and falls back per key', () => {
    render(
      <NextIntlClientProvider
        locale="fr"
        messages={{
          pages: {
            agentCampaigns: { contentQuota: { posts: 'Publications' } },
          },
        }}
      >
        <AppPageIntlProvider
          pages={{
            agentCampaigns: {
              contentQuota: { posts: 'Posts', images: 'Images' },
            },
          }}
        >
          <CampaignProbe />
        </AppPageIntlProvider>
      </NextIntlClientProvider>,
    );

    expect(screen.getByText('Publications')).toBeTruthy();
    expect(screen.getByText('Images')).toBeTruthy();
  });

  it('adds only the selected pages and inherits the shell, locale and time zone', () => {
    const onMessages = vi.fn();
    const onError = vi.fn();
    render(
      <ParentProvider onError={onError}>
        <AppPageIntlProvider pages={LIBRARY_MESSAGES}>
          <LibraryProbe onMessages={onMessages} />
        </AppPageIntlProvider>
      </ParentProvider>,
    );

    expect(screen.getByText('Save')).toBeTruthy();
    expect(screen.getByText(pages.help.workspaceOverview.title)).toBeTruthy();
    expect(screen.getByText(pages.library.emptyOpenPlayground)).toBeTruthy();
    expect(screen.getByText(DEFAULT_LOCALE)).toBeTruthy();
    expect(screen.getByText(TIME_ZONE)).toBeTruthy();
    const messages = onMessages.mock.calls.at(-1)?.[0];
    expect(Object.keys(messages.pages).sort()).toEqual([
      'analytics',
      'help',
      'library',
    ]);
    expect(messages.pages).not.toHaveProperty('adminFlags');
    expect(messages.pages).not.toHaveProperty('workflows');
    expect(onError).not.toHaveBeenCalled();
  });

  it('merges a partial namespace without dropping inherited nested keys', () => {
    const onMessages = vi.fn();
    const onError = vi.fn();
    render(
      <ParentProvider onError={onError}>
        <AppPageIntlProvider
          pages={{ analytics: { metricDefinitionLabel: 'Selected metric' } }}
        >
          <MetricProbe onMessages={onMessages} />
        </AppPageIntlProvider>
      </ParentProvider>,
    );

    expect(screen.getByText('Selected metric')).toBeTruthy();
    expect(
      onMessages.mock.calls.at(-1)?.[0].pages.analytics.metricLabels,
    ).toEqual(pages.analytics.metricLabels);
    expect(ENGLISH.pages.analytics.metricDefinitionLabel).toBe(
      pages.analytics.metricDefinitionLabel,
    );
    expect(PARENT_MESSAGES.en.pages.analytics.metricDefinitionLabel).toBe(
      pages.analytics.metricDefinitionLabel,
    );
    expect(onError).not.toHaveBeenCalled();
  });

  it('pseudo-localizes the new slice once while preserving the inherited pseudo catalog', () => {
    const onMessages = vi.fn();
    const onError = vi.fn();
    render(
      <ParentProvider locale={PSEUDO_LOCALE} onError={onError}>
        <AppPageIntlProvider pages={LIBRARY_MESSAGES}>
          <LibraryProbe onMessages={onMessages} />
        </AppPageIntlProvider>
      </ParentProvider>,
    );

    expect(screen.getByText(pseudoLocalizeMessage('Save'))).toBeTruthy();
    expect(
      screen.getByText(
        pseudoLocalizeMessage(pages.help.workspaceOverview.title),
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        pseudoLocalizeMessage(pages.library.emptyOpenPlayground),
      ),
    ).toBeTruthy();
    expect(onMessages.mock.calls.at(-1)?.[0].pages.library).toEqual(
      PSEUDO.pages.library,
    );
    expect(pages.library.emptyOpenPlayground).toBe(
      ENGLISH.pages.library.emptyOpenPlayground,
    );
    expect(onError).not.toHaveBeenCalled();
  });

  it('keeps messages stable on rerender and refreshes the slice on a locale change', () => {
    const onMessages = vi.fn();
    const onError = vi.fn();
    const tree = (locale: AppLocale) => (
      <ParentProvider locale={locale} onError={onError}>
        <AppPageIntlProvider pages={LIBRARY_MESSAGES}>
          <LibraryProbe onMessages={onMessages} />
        </AppPageIntlProvider>
      </ParentProvider>
    );
    const view = render(tree(DEFAULT_LOCALE));
    const firstMessages = onMessages.mock.calls.at(-1)?.[0];

    view.rerender(tree(DEFAULT_LOCALE));
    expect(onMessages.mock.calls.at(-1)?.[0]).toBe(firstMessages);

    view.rerender(tree(PSEUDO_LOCALE));
    expect(onMessages.mock.calls.at(-1)?.[0]).not.toBe(firstMessages);
    expect(
      screen.getByText(
        pseudoLocalizeMessage(pages.library.emptyOpenPlayground),
      ),
    ).toBeTruthy();
    expect(onError).not.toHaveBeenCalled();
  });

  it('detects a missing product slice in the real next-intl harness', () => {
    const onError = vi.fn();
    render(
      <ParentProvider onError={onError}>
        <LibraryProbe onMessages={vi.fn()} />
      </ParentProvider>,
    );

    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'MISSING_MESSAGE' }),
    );
  });

  it.each([
    { locale: 'fr' as const, save: 'Enregistrer', quota: 'Quota de contenu' },
    { locale: 'de' as const, save: 'Speichern', quota: 'Content-Kontingent' },
    { locale: 'es' as const, save: 'Guardar', quota: 'Cuota de contenido' },
  ])(
    'lazily loads only the active route page catalog when switching to $locale',
    async ({ locale, save, quota }) => {
      const loadPageSpy = vi.spyOn(localePacks, 'loadLocalePage');
      const rootMessages = vi.fn();
      const pageMessages = vi.fn();

      render(
        <AppIntlProvider locale={DEFAULT_LOCALE}>
          <RootSaveProbe onMessages={rootMessages} />
          <LocaleSwitcher locale={locale} />
          <AppPageIntlProvider pages={{ agentCampaigns: pages.agentCampaigns }}>
            <RouteQuotaProbe onMessages={pageMessages} />
          </AppPageIntlProvider>
        </AppIntlProvider>,
      );

      expect(screen.getByText('Save')).toBeTruthy();
      expect(loadPageSpy).not.toHaveBeenCalled();

      await act(async () => {
        screen.getByRole('button', { name: `Switch to ${locale}` }).click();
      });

      expect(await screen.findByText(save)).toBeTruthy();
      expect(await screen.findByText(quota)).toBeTruthy();

      // Base provider carries only shared namespaces — never the full pages barrel.
      expect(
        Object.keys(rootMessages.mock.calls.at(-1)?.[0] ?? {}).sort(),
      ).toEqual(['agent', 'common', 'ui']);
      // Only the active route's page catalog was requested and merged.
      expect(loadPageSpy.mock.calls).toEqual([[locale, 'agentCampaigns']]);
      const mergedPages = pageMessages.mock.calls.at(-1)?.[0].pages ?? {};
      expect(Object.keys(mergedPages)).toEqual(['agentCampaigns']);
      expect(mergedPages).not.toHaveProperty('library');
      expect(mergedPages).not.toHaveProperty('workflows');
    },
  );

  it('keeps English-only admin page slices readable under a non-English locale', async () => {
    const onError = vi.fn();

    render(
      <NextIntlClientProvider locale="fr" messages={{}} onError={onError}>
        <AppPageIntlProvider pages={{ adminFlags: pages.adminFlags }}>
          <AdminFlagsProbe />
        </AppPageIntlProvider>
      </NextIntlClientProvider>,
    );

    expect(screen.getByText(pages.adminFlags.title)).toBeTruthy();
    expect(onError).not.toHaveBeenCalled();
  });
});

function ReportingProbe() {
  const reporting = useTranslations('pages.analytics.reporting');
  return (
    <span>
      {reporting('filters')} · {reporting('accountDetail')}
    </span>
  );
}

it.each([
  { surface: 'organization workspace', messages: workspaceMessages },
  { surface: 'admin customer pages', messages: adminMessages },
])('provides reporting selection copy on $surface', ({ messages }) => {
  const onError = vi.fn();
  render(
    <ParentProvider onError={onError}>
      <AppPageIntlProvider pages={messages}>
        <ReportingProbe />
      </AppPageIntlProvider>
    </ParentProvider>,
  );
  expect(
    screen.getByText('Reporting filters · Account details and evaluation'),
  ).toBeInTheDocument();
  expect(onError).not.toHaveBeenCalled();
});

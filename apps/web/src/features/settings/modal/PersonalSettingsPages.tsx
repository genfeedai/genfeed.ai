'use client';

import AppPageIntlProvider from '@app-i18n/AppPageIntlProvider';
import personalMessages from '@app-i18n/page-scopes/personal-settings';
import dynamic from 'next/dynamic';
import type { ReactElement } from 'react';

const LOADING = () => null;

const AboutPage = dynamic(
  () => import('@app/(protected)/settings/about/content'),
  {
    loading: LOADING,
  },
);
const DesktopPage = dynamic(
  () => import('@app/(protected)/settings/desktop/content'),
  {
    loading: LOADING,
  },
);
const HelpPage = dynamic(
  () => import('@app/(protected)/settings/help/content'),
  {
    loading: LOADING,
  },
);
const NotificationsPage = dynamic(
  () =>
    import(
      '@app/(protected)/settings/notifications/settings-notifications-page'
    ),
  {
    loading: LOADING,
  },
);
const PersonalPage = dynamic(
  () => import('@app/(protected)/settings/personal/settings-profile-page'),
  {
    loading: LOADING,
  },
);
const ProgressPage = dynamic(
  () => import('@app/(protected)/settings/personal/settings-progress-page'),
  {
    loading: LOADING,
  },
);

const TopicChannelPreferences = dynamic(
  () =>
    import('@app/(protected)/settings/notifications/topic-channel-preferences'),
  { loading: LOADING },
);

/**
 * The personal pages the Settings modal shows, inside the catalogs they read.
 */
export default function PersonalSettingsPages({
  page,
}: {
  page: string;
}): ReactElement | null {
  return (
    <AppPageIntlProvider pages={personalMessages}>
      {renderPage(page)}
    </AppPageIntlProvider>
  );
}

function renderPage(page: string): ReactElement | null {
  switch (page) {
    case 'about':
      return <AboutPage />;
    case 'desktop':
      return <DesktopPage />;
    case 'help':
      return <HelpPage />;
    case 'notifications':
      return (
        <div className="flex flex-col gap-6">
          <TopicChannelPreferences />
          <NotificationsPage />
        </div>
      );
    case 'personal':
      return <PersonalPage />;
    case 'progress':
      return <ProgressPage />;
    default:
      return null;
  }
}

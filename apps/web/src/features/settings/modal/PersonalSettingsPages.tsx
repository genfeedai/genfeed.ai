'use client';

import AppPageIntlProvider from '@app-i18n/AppPageIntlProvider';
import personalMessages from '@app-i18n/page-scopes/personal-settings';
import dynamic from 'next/dynamic';
import type { ReactElement } from 'react';

const LOADING = () => null;

const AboutPage = dynamic(
  () => import('@app/(protected)/settings/about/page'),
  {
    loading: LOADING,
  },
);
const DesktopPage = dynamic(
  () => import('@app/(protected)/settings/desktop/page'),
  {
    loading: LOADING,
  },
);
const HelpPage = dynamic(() => import('@app/(protected)/settings/help/page'), {
  loading: LOADING,
});
const NotificationsPage = dynamic(
  () => import('@app/(protected)/settings/notifications/page'),
  {
    loading: LOADING,
  },
);
const PersonalPage = dynamic(
  () => import('@app/(protected)/settings/personal/page'),
  {
    loading: LOADING,
  },
);
const ProgressPage = dynamic(
  () => import('@app/(protected)/settings/progress/page'),
  {
    loading: LOADING,
  },
);

/**
 * The personal pages the Settings modal shows, each the component its route
 * renders, inside the catalogs that route's layout gives it.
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
      return <NotificationsPage />;
    case 'personal':
      return <PersonalPage />;
    case 'progress':
      return <ProgressPage />;
    default:
      return null;
  }
}

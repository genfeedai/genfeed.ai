'use client';

import AppPageIntlProvider from '@app-i18n/AppPageIntlProvider';
import organizationMessages from '@app-i18n/page-scopes/organization-settings';
import ElementsProvider from '@providers/elements/elements.provider';
import PromptBarProvider from '@providers/promptbar/promptbar.provider';
import dynamic from 'next/dynamic';
import type { ReactElement } from 'react';

const LOADING = () => null;

const AgentsPage = dynamic(
  () =>
    import(
      '@app/(protected)/[orgSlug]/~/settings/(pages)/organization/policy/content'
    ),
  {
    loading: LOADING,
  },
);
const BrandsPage = dynamic(
  () => import('@app/(protected)/[orgSlug]/~/settings/brands/brands-list'),
  {
    loading: LOADING,
  },
);
const CreditsPage = dynamic(
  () =>
    import(
      '@app/(protected)/[orgSlug]/~/settings/(pages)/organization/credits/content'
    ),
  {
    loading: LOADING,
  },
);
const EarningsPage = dynamic(
  () =>
    import(
      '@app/(protected)/[orgSlug]/~/settings/(pages)/organization/earnings/content'
    ),
  {
    loading: LOADING,
  },
);
const GeneralPage = dynamic(
  () =>
    import(
      '@app/(protected)/[orgSlug]/~/settings/(pages)/organization/content'
    ),
  {
    loading: LOADING,
  },
);
const MembersPage = dynamic(
  () =>
    import(
      '@app/(protected)/[orgSlug]/~/settings/(pages)/organization/members/members-list'
    ),
  {
    loading: LOADING,
  },
);
const MemoryPage = dynamic(
  () =>
    import(
      '@app/(protected)/[orgSlug]/~/settings/(pages)/organization/memory/content'
    ),
  {
    loading: LOADING,
  },
);
const ModelsPage = dynamic(
  () =>
    import('@app/(protected)/[orgSlug]/~/settings/models/models-settings-page'),
  {
    loading: LOADING,
  },
);
const ModulesPage = dynamic(
  () =>
    import(
      '@app/(protected)/[orgSlug]/~/settings/(pages)/organization/organization-modules-card'
    ),
  {
    loading: LOADING,
  },
);
const ReferralsPage = dynamic(
  () =>
    import(
      '@app/(protected)/[orgSlug]/~/settings/(pages)/organization/referrals/content'
    ),
  {
    loading: LOADING,
  },
);
const SubscriptionPage = dynamic(
  () =>
    import(
      '@app/(protected)/[orgSlug]/~/settings/(pages)/organization/subscription/content'
    ),
  {
    loading: LOADING,
  },
);
const UsagePage = dynamic(
  () =>
    import(
      '@app/(protected)/[orgSlug]/~/settings/(pages)/organization/usage/content'
    ),
  {
    loading: LOADING,
  },
);

/**
 * The organization pages the Settings modal shows, inside the catalogs they read.
 */
export default function OrganizationSettingsPages({
  page,
  subpage,
}: {
  page: string;
  subpage?: string;
}): ReactElement | null {
  return (
    <AppPageIntlProvider pages={organizationMessages}>
      {renderPage(page, subpage)}
    </AppPageIntlProvider>
  );
}

function renderPage(page: string, subpage?: string): ReactElement | null {
  switch (page) {
    case 'agents':
      return <AgentsPage />;
    case 'brands':
      return <BrandsPage />;
    case 'credits':
      return <CreditsPage />;
    case 'earnings':
      return <EarningsPage />;
    case 'general':
      return (
        <ElementsProvider enabled>
          <PromptBarProvider enabled>
            <GeneralPage />
          </PromptBarProvider>
        </ElementsProvider>
      );
    case 'members':
      return <MembersPage />;
    case 'memory':
      return <MemoryPage />;
    case 'models':
      return <ModelsPage view={subpage} />;
    case 'modules':
      return <ModulesPage />;
    case 'referrals':
      return <ReferralsPage />;
    case 'subscription':
      return <SubscriptionPage />;
    case 'usage':
      return <UsagePage />;
    default:
      return null;
  }
}

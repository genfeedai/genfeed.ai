'use client';

import AppPageIntlProvider from '@app-i18n/AppPageIntlProvider';
import organizationMessages from '@app-i18n/page-scopes/organization-settings';
import ElementsProvider from '@providers/elements/elements.provider';
import PromptBarProvider from '@providers/promptbar/promptbar.provider';
import dynamic from 'next/dynamic';
import type { ReactElement } from 'react';
import type { SettingsOrganizationSubscriptionRouteProps } from '@/features/settings/props/subscription-page.props';

const LOADING = () => null;

const AgentsPage = dynamic(
  () =>
    import('@app/(protected)/[orgSlug]/~/settings/(organization)/agents/page'),
  {
    loading: LOADING,
  },
);
const BrandsPage = dynamic(
  () => import('@app/(protected)/[orgSlug]/~/settings/brands/page'),
  {
    loading: LOADING,
  },
);
const CreditsPage = dynamic(
  () =>
    import('@app/(protected)/[orgSlug]/~/settings/(organization)/credits/page'),
  {
    loading: LOADING,
  },
);
const EarningsPage = dynamic(
  () =>
    import(
      '@app/(protected)/[orgSlug]/~/settings/(organization)/earnings/page'
    ),
  {
    loading: LOADING,
  },
);
const GeneralPage = dynamic(
  () =>
    import('@app/(protected)/[orgSlug]/~/settings/(organization)/general/page'),
  {
    loading: LOADING,
  },
);
const MembersPage = dynamic(
  () =>
    import('@app/(protected)/[orgSlug]/~/settings/(organization)/members/page'),
  {
    loading: LOADING,
  },
);
const MemoryPage = dynamic(
  () =>
    import('@app/(protected)/[orgSlug]/~/settings/(organization)/memory/page'),
  {
    loading: LOADING,
  },
);
const ModulesCard = dynamic(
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
      '@app/(protected)/[orgSlug]/~/settings/(organization)/referrals/page'
    ),
  {
    loading: LOADING,
  },
);
const SubscriptionPage = dynamic(
  () =>
    import(
      '@app/(protected)/[orgSlug]/~/settings/(organization)/subscription/page'
    ),
  {
    loading: LOADING,
  },
);
const UsagePage = dynamic(
  () =>
    import('@app/(protected)/[orgSlug]/~/settings/(organization)/usage/page'),
  {
    loading: LOADING,
  },
);

/**
 * The organization pages the Settings modal shows, each the component its route
 * renders, inside the catalogs that route's layout gives it.
 */
export default function OrganizationSettingsPages({
  page,
  params,
}: {
  page: string;
  params: SettingsOrganizationSubscriptionRouteProps['params'];
}): ReactElement | null {
  return (
    <AppPageIntlProvider pages={organizationMessages}>
      {renderPage(page, params)}
    </AppPageIntlProvider>
  );
}

function renderPage(
  page: string,
  params: SettingsOrganizationSubscriptionRouteProps['params'],
): ReactElement | null {
  switch (page) {
    case 'agents':
      return <AgentsPage />;
    case 'brands':
      return <BrandsPage />;
    case 'credits':
      return <CreditsPage />;
    case 'earnings':
      return <EarningsPage params={params} />;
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
    case 'modules':
      return <ModulesCard />;
    case 'referrals':
      return <ReferralsPage params={params} />;
    case 'subscription':
      return <SubscriptionPage params={params} />;
    case 'usage':
      return <UsagePage />;
    default:
      return null;
  }
}

'use client';

import AppPageIntlProvider from '@app-i18n/AppPageIntlProvider';
import organizationMessages from '@app-i18n/page-scopes/organization-settings';
import { getSettingsModalPageId } from '@genfeedai/contracts/constants';
import ElementsProvider from '@providers/elements/elements.provider';
import PromptBarProvider from '@providers/promptbar/promptbar.provider';
import Loading from '@ui/loading/default/Loading';
import dynamic from 'next/dynamic';
import type { ReactElement } from 'react';
import NoAssignedBrandState from '@/components/states/NoAssignedBrandState';
import SettingsPageRefusedState from '@/features/settings/access/SettingsPageRefusedState';
import { useSettingsPageAccess } from '@/features/settings/access/use-settings-page-access';
import {
  useCanReadBrandData,
  useHasNoAssignedBrand,
} from '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand';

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
const UsagePages = dynamic(
  () => import('@/features/settings/cost-usage/UsagePages'),
  {
    loading: LOADING,
  },
);

/** Pages that hold nothing but what the brands made, spent or earned. */
const BRAND_DATA_PAGES: readonly string[] = ['earnings', 'usage'];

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
  const hasNoAssignedBrand = useHasNoAssignedBrand();
  const canReadBrandData = useCanReadBrandData();
  const { isManager, pages } = useSettingsPageAccess();
  const access = pages[getSettingsModalPageId('organization', page)];

  // Decided before the page mounts, so a read the API refuses is never sent.
  if (access === 'pending') {
    return <Loading isFullSize={false} />;
  }
  if (access === 'refused') {
    return <SettingsPageRefusedState isManager={isManager} />;
  }

  if (hasNoAssignedBrand && BRAND_DATA_PAGES.includes(page)) {
    return <NoAssignedBrandState />;
  }

  return (
    <AppPageIntlProvider pages={organizationMessages}>
      {renderPage(page, canReadBrandData, subpage)}
    </AppPageIntlProvider>
  );
}

function renderPage(
  page: string,
  canReadBrandData: boolean,
  subpage?: string,
): ReactElement | null {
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
          <PromptBarProvider enabled={canReadBrandData}>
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
      return <ModulesCard />;
    case 'referrals':
      return <ReferralsPage />;
    case 'subscription':
      return <SubscriptionPage />;
    case 'usage':
      return <UsagePages subpage={subpage} />;
    default:
      return null;
  }
}

'use client';

import { useRoutedOrganization } from '@genfeedai/contexts/user/organization-context/organization-context';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import AdminPageShell from '@ui/layout/admin-page-shell/AdminPageShell';
import { Puzzle } from 'lucide-react';
import { redirect } from 'next/navigation';
import { useTranslations } from 'next-intl';
import OrganizationModulesCard from '../../settings/(pages)/organization/organization-modules-card';
import { useAppsTabs } from '../use-apps-tabs';

/**
 * Apps → Organization: which apps the organization offers its members. A
 * member who is not an owner or admin lands on My apps. The server decides who
 * may write; this only chooses what to show.
 */
export default function OrganizationAvailabilityPage() {
  const translate = useTranslations('common.apps');
  const { orgHref, orgSlug } = useOrgUrl();
  const { confirmedOrganizationId, organizations } = useRoutedOrganization();
  const { canManage, isRolePending, tabs } = useAppsTabs();
  const organizationName =
    organizations.find(
      (organization) => organization.id === confirmedOrganizationId,
    )?.label || orgSlug;

  if (isRolePending) {
    return null;
  }

  if (!canManage) {
    redirect(orgHref(APP_ROUTES.APPS.ROOT));
  }

  return (
    <AdminPageShell title={translate('title')} icon={Puzzle} tabs={tabs}>
      <p className="mb-4 text-sm text-muted-foreground">
        {translate('organizationHint', { organization: organizationName })}
      </p>
      <OrganizationModulesCard />
    </AdminPageShell>
  );
}

'use client';

import { useOrgUrl } from '@genfeedai/hooks/navigation/use-org-url';
import type { ReactElement } from 'react';
import OrganizationSwitcher from '@/components/menus/organization-switcher/OrganizationSwitcher';
import AppProtectedBrandSwitcher from '@/components/shell/AppProtectedBrandSwitcher';
import { useOptionalModalOrganizationScope } from '@/components/shell/modal-organization-scope.context';

/**
 * The organization and brand dropdowns at the left of a modal's search row, so
 * the scope a page applies to can change without closing the modal. They are
 * the topbar's own switchers and keep the open modal across a switch; when the
 * person belongs to more than one organization, the organization dropdown also
 * offers "All organizations" (#12762).
 */
export default function ModalScopeSwitchers(): ReactElement {
  const { brandSlug, orgSlug } = useOrgUrl();
  const modalScope = useOptionalModalOrganizationScope();
  const isAllOrganizations = Boolean(modalScope?.isAllOrganizations);

  return (
    <div
      className="flex shrink-0 items-center gap-1"
      data-testid="modal-scope-switchers"
    >
      <OrganizationSwitcher allowAllScope />
      {isAllOrganizations ? null : (
        <AppProtectedBrandSwitcher brandSlug={brandSlug} orgSlug={orgSlug} />
      )}
    </div>
  );
}

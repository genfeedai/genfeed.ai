'use client';

import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { usePathname } from 'next/navigation';
import { isPersonalSettingsPage } from '@/components/layouts/protected/app-protected-layout.settings-scope';
import OrganizationSwitcher from '@/components/menus/organization-switcher/OrganizationSwitcher';
import AppProtectedBrandSwitcher from '@/components/shell/AppProtectedBrandSwitcher';

type ShellScopeSwitchersProps = {
  brandSlug?: string;
  /** Admin has no organization or brand to switch. */
  isAdminChrome?: boolean;
  orgSlug?: string;
};

/**
 * The organization and brand switchers, side by side. They sit at the top of
 * the open menu, and in the top bar on phones and while the menu is closed.
 * Long names shorten rather than push past their row.
 */
export default function ShellScopeSwitchers({
  brandSlug,
  isAdminChrome = false,
  orgSlug,
}: ShellScopeSwitchersProps) {
  const pathname = usePathname();
  const { settings } = useBrand();

  return (
    <div className="flex min-w-0 items-center gap-1 md:gap-1.5">
      {isAdminChrome || isPersonalSettingsPage(pathname) ? null : (
        // Where both names cannot fit, the organization's shortens first. The
        // factor is this large because losing part of a pixel already cuts the
        // brand's name.
        <div className="w-max min-w-0 max-w-52 shrink-[9999] md:min-w-24">
          <OrganizationSwitcher
            compactOnMobile
            subscriptionTier={settings?.subscriptionTier}
          />
        </div>
      )}

      <div className="w-max min-w-0 max-w-52">
        <AppProtectedBrandSwitcher
          brandSlug={brandSlug}
          isAdminChrome={isAdminChrome}
          orgSlug={orgSlug}
        />
      </div>
    </div>
  );
}

'use client';

import { usePathname } from 'next/navigation';
import { Suspense } from 'react';
import { isPersonalSettingsPage } from '@/components/layouts/protected/app-protected-layout.settings-scope';
import ShellScopeSwitchers from '@/components/shell/ShellScopeSwitchers';

type SidebarScopeSwitchersProps = {
  brandSlug?: string;
  orgSlug?: string;
};

/**
 * The switchers as the open menu's first row. Your own settings belong to no
 * organization or brand, so the row goes away there.
 */
export default function SidebarScopeSwitchers({
  brandSlug,
  orgSlug,
}: SidebarScopeSwitchersProps) {
  const pathname = usePathname();
  if (isPersonalSettingsPage(pathname)) {
    return null;
  }

  return (
    <div
      className="flex h-10 shrink-0 items-center px-2"
      data-testid="sidebar-scope-switchers"
    >
      <Suspense fallback={null}>
        <ShellScopeSwitchers brandSlug={brandSlug} orgSlug={orgSlug} />
      </Suspense>
    </div>
  );
}

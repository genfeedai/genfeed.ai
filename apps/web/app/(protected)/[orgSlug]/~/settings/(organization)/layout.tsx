'use client';

import { SettingsSurface } from '@genfeedai/contracts';
import type { LayoutProps } from '@props/layout/layout.props';
import Container from '@ui/layout/container/Container';
import { useSelectedLayoutSegment } from 'next/navigation';
import { useSettingsPageTitle } from '@/features/settings/hooks/use-settings-page-title/use-settings-page-title';
import OrganizationSettingsLayout from '../(pages)/organization/layout';

export default function OrganizationSettingsContainerLayout({
  children,
}: LayoutProps) {
  const segment = useSelectedLayoutSegment();
  const title = useSettingsPageTitle(SettingsSurface.ORGANIZATION);
  // These pages own their full-width chrome and body inset.
  if (segment === 'usage' || segment === 'members') {
    return <OrganizationSettingsLayout>{children}</OrganizationSettingsLayout>;
  }

  return (
    <Container label={title} isTitleInBreadcrumb={segment === 'credits'}>
      <OrganizationSettingsLayout>{children}</OrganizationSettingsLayout>
    </Container>
  );
}

'use client';

import type { LayoutProps } from '@props/layout/layout.props';
import Container from '@ui/layout/container/Container';
import { useSettingsPageTitle } from '@/features/settings/hooks/use-settings-page-title/use-settings-page-title';

export default function SettingsLayout({ children }: LayoutProps) {
  const title = useSettingsPageTitle('personal');

  return <Container label={title}>{children}</Container>;
}

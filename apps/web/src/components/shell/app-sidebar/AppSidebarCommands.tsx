'use client';

import { useTranslations } from 'next-intl';
import { useAppRailNavigation } from '@/components/shell/app-rail/use-app-rail-navigation';
import { useIsDesktopClient } from '@/hooks/ui/use-is-desktop-client/use-is-desktop-client';
import type { AppSidebarCommandsProps } from '@/props/ui/app-sidebar.props';

/**
 * Puts the sidebar's pages in Search as "Go to …" and on the keyboard. Draws
 * nothing. The sidebar is mounted twice, as column and as phone drawer; only
 * the one that fits the window registers.
 */
export default function AppSidebarCommands(props: AppSidebarCommandsProps) {
  const translate = useTranslations('common.appRail');
  const isDesktop = useIsDesktopClient();
  useAppRailNavigation({
    ...props,
    commandLabel: (label) => translate('goTo', { app: label }),
    isDesktop,
  });
  return null;
}

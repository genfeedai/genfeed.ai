'use client';

import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useSelectedLayoutSegment } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { translateMenuLabel } from '@/config/menu-labels';
import {
  buildSettingsMenuItems,
  type SettingsScope,
} from '@/config/settings-menu-items.config';

/**
 * The open settings page's name, as the settings menu shows it. Undefined on
 * the index pages, which only redirect.
 */
export function useSettingsPageTitle(scope: SettingsScope): string | undefined {
  const segment = useSelectedLayoutSegment();
  const translateMenu = useTranslations('common.menu');
  const item = buildSettingsMenuItems({
    isDesktop: true,
    isEnterprise: true,
    scope,
  }).find(({ href }) => href === `${APP_ROUTES.SETTINGS.ROOT}/${segment}`);

  return item ? translateMenuLabel(item.label, translateMenu) : undefined;
}

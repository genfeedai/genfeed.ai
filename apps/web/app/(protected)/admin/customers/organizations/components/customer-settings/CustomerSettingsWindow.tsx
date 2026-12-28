'use client';

import { ContextSidebarProvider } from '@contexts/ui/context-sidebar-context';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  CUSTOMER_SETTINGS_PAGES,
  type CustomerSettingsPage,
  getCustomerSettingsPageId,
  isReleaseItemId,
  parseCustomerSettingsPage,
} from '@genfeedai/contracts/constants';
import OrganizationAppAccess from '@protected/customers/organizations/components/organization-app-access';
import { useOrganizationSettings } from '@protected/customers/organizations/hooks/use-organization-settings';
import Loading from '@ui/loading/default/Loading';
import { Alert, AlertActions, AlertDescription } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { DialogInlineProvider } from '@ui/primitives/dialog';
import {
  Cpu,
  Grip,
  type LucideIcon,
  SlidersHorizontal,
  Webhook,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactElement, useState } from 'react';
import type { CustomerSettingsWindowProps } from '@/features/admin/props/customer-settings.props';
import SettingsModalFrame, {
  ModalPageCrumb,
  ModalPageToolbar,
  useModalHeaderSlot,
} from '@/features/settings/modal/SettingsModalFrame';
import SettingsModalMenu from '@/features/settings/modal/SettingsModalMenu';
import SettingsModalSidebar from '@/features/settings/modal/SettingsModalSidebar';
import SettingsScopeSwitcher from '@/features/settings/modal/SettingsScopeSwitcher';
import { useSettingsModal } from '@/features/settings/modal/use-settings-modal';
import CustomerFeaturesPage from './CustomerFeaturesPage';
import CustomerModelsPage from './CustomerModelsPage';
import CustomerWebhooksPage from './CustomerWebhooksPage';

const PAGES: Record<
  CustomerSettingsPage,
  { group: 'access' | 'ai' | 'connections'; icon: LucideIcon }
> = {
  apps: { group: 'access', icon: Grip },
  features: { group: 'access', icon: SlidersHorizontal },
  models: { group: 'ai', icon: Cpu },
  webhooks: { group: 'connections', icon: Webhook },
};

function StoredSettingsPage({
  organizationId,
  page,
}: {
  organizationId: string;
  page: Exclude<CustomerSettingsPage, 'models'>;
}): ReactElement {
  const translate = useTranslations('pages.adminOrganizationReleases');
  const { error, isFetching, refetch, saveSettings, settings } =
    useOrganizationSettings(organizationId);

  if (!settings) {
    return error ? (
      <Alert variant="destructive">
        <AlertDescription>{translate('loadError')}</AlertDescription>
        <AlertActions>
          <Button
            isLoading={isFetching}
            label={translate('retry')}
            onClick={() => void refetch()}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
          />
        </AlertActions>
      </Alert>
    ) : (
      <Loading isFullSize={false} />
    );
  }

  switch (page) {
    case 'apps':
      return (
        <OrganizationAppAccess
          hasOrganizationBilling={settings.hasOrganizationBilling !== false}
          isReleasePreviewEnabled={settings.isReleasePreviewEnabled === true}
          moduleOverrides={settings.moduleOverrides ?? {}}
          onChange={saveSettings}
          releasedItemIds={(settings.releasedItemIds ?? []).filter(
            isReleaseItemId,
          )}
        />
      );
    case 'features':
      return (
        <CustomerFeaturesPage onChange={saveSettings} settings={settings} />
      );
    case 'webhooks':
      return (
        <CustomerWebhooksPage onChange={saveSettings} settings={settings} />
      );
  }
}

/**
 * A customer's settings, for staff: the Settings window everyone knows, about
 * the organization on screen. Its name leads the menu, so staff never take it
 * for their own. Every change saves in place.
 */
export default function CustomerSettingsWindow({
  organizationId,
  organizationLogoUrl,
  organizationName,
}: CustomerSettingsWindowProps): ReactElement | null {
  const translate = useTranslations('pages.adminOrganizationReleases');
  const translateRail = useTranslations('common.appRail');
  const { close, pageId, select } = useSettingsModal();
  const { refs, slot } = useModalHeaderSlot();
  const [query, setQuery] = useState('');
  const page = parseCustomerSettingsPage(pageId);

  if (!page) {
    return null;
  }

  return (
    <ContextSidebarProvider>
      <SettingsModalFrame
        aside={<SettingsModalSidebar />}
        context={
          <SettingsScopeSwitcher
            caption={translate('windowCaption')}
            imageUrl={organizationLogoUrl}
            isSwitching={false}
            label={organizationName}
          />
        }
        headerContent={
          <ModalPageCrumb label={translate(`menu.${page}`)} refs={refs} />
        }
        menu={
          <SettingsModalMenu
            activeId={getCustomerSettingsPageId(page)}
            items={CUSTOMER_SETTINGS_PAGES.map((entry) => ({
              group: translate(`menu.${PAGES[entry].group}`),
              icon: PAGES[entry].icon,
              id: getCustomerSettingsPageId(entry),
              label: translate(`menu.${entry}`),
            }))}
            onSelect={select}
            query={query}
          />
        }
        onClose={close}
        onQueryChange={setQuery}
        query={query}
        slot={slot}
        title={translateRail('settings')}
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="mx-auto w-full max-w-[1280px]">
            <ModalPageToolbar refs={refs} />
            <DialogInlineProvider>
              {page === 'models' ? (
                <CustomerModelsPage organizationId={organizationId} />
              ) : (
                <div className="p-5 sm:p-6">
                  <StoredSettingsPage
                    organizationId={organizationId}
                    page={page}
                  />
                </div>
              )}
            </DialogInlineProvider>
          </div>
        </div>
      </SettingsModalFrame>
    </ContextSidebarProvider>
  );
}

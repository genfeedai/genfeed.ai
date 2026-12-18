'use client';

import { ContextSidebarProvider } from '@contexts/ui/context-sidebar-context';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { isDesktopClient } from '@genfeedai/config/deployment';
import { hasOrganizationBillingHint } from '@genfeedai/config/license';
import { useRoutedOrganization } from '@genfeedai/contexts/user/organization-context/organization-context';
import { CardEmptySize, SettingsSurface } from '@genfeedai/contracts';
import {
  getSettingsModalPageId,
  MULTI_ORG_SETTINGS_PAGE_IDS,
  parseSettingsModalPageId,
  type SettingsModalScope,
} from '@genfeedai/contracts/constants';
import { useAuthUser } from '@genfeedai/hooks/auth/use-auth-user/use-auth-user';
import { useOrgUrl } from '@genfeedai/hooks/navigation/use-org-url';
import { DialogInlineProvider } from '@ui/primitives/dialog';
import { EmptyState } from '@ui/primitives/empty-state';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import {
  Fragment,
  type ReactElement,
  Suspense,
  useMemo,
  useState,
} from 'react';
import MenuItem from '@/components/menus/item/MenuItem';
import {
  ModalOrganizationScopeProvider,
  MultiOrgScopeBanner,
  useModalOrganizationScope,
} from '@/components/shell/modal-organization-scope.context';
import { useHasAppsBeyondDashboard } from '@/components/shell/use-available-rail-apps';
import { translateMenuLabel } from '@/config/menu-labels';
import { buildSettingsMenuItems } from '@/config/settings-menu-items.config';
import SettingsModalFrame, {
  ModalPageHeading,
  ModalPageTools,
  useModalHeaderSlot,
} from './SettingsModalFrame';
import { SETTINGS_MODAL_PAGE_IDS } from './settings-modal-page-ids';
import { useSettingsModal } from './use-settings-modal';

const BrandSettingsPages = dynamic(() => import('./BrandSettingsPages'), {
  loading: () => null,
});
const OrganizationSettingsPages = dynamic(
  () => import('./OrganizationSettingsPages'),
  { loading: () => null },
);
const PersonalSettingsPages = dynamic(() => import('./PersonalSettingsPages'), {
  loading: () => null,
});

const SETTINGS_PATH_PREFIX = /^\/settings\//;

const SURFACE_BY_SCOPE: Record<SettingsModalScope, SettingsSurface> = {
  brand: SettingsSurface.BRAND,
  organization: SettingsSurface.ORGANIZATION,
  personal: SettingsSurface.PERSONAL,
};

type MenuIcon = NonNullable<
  ReturnType<typeof buildSettingsMenuItems>[number]['outline']
>;

/**
 * The pages of one scope, in menu order. A page with no component in the modal
 * (Models) stays on its own route.
 */
function buildItems({
  isAllOrganizations,
  hasModules,
  scope,
}: {
  hasModules: boolean;
  isAllOrganizations: boolean;
  scope: SettingsModalScope;
}): Array<{
  group: string;
  id: string;
  label: string;
  outline: MenuIcon;
  scope: SettingsModalScope;
}> {
  return buildSettingsMenuItems({
    isDesktop: isDesktopClient(),
    isEnterprise: hasOrganizationBillingHint(),
    scope: SURFACE_BY_SCOPE[scope],
  })
    .filter((item) => Boolean(item.href))
    .map((item) => ({
      group:
        scope === 'brand' && item.group === 'Usage'
          ? 'Brand'
          : (item.group ?? ''),
      label: item.label,
      outline: item.outline,
      page: (item.href ?? '').replace(SETTINGS_PATH_PREFIX, ''),
      scope,
    }))
    .filter(
      (item) =>
        SETTINGS_MODAL_PAGE_IDS[scope].includes(item.page) &&
        (!isAllOrganizations ||
          scope !== 'organization' ||
          MULTI_ORG_SETTINGS_PAGE_IDS.includes(item.page)) &&
        (hasModules || !(scope === 'organization' && item.page === 'modules')),
    )
    .map(({ page, ...item }) => ({
      ...item,
      id: getSettingsModalPageId(scope, page),
      outline: item.outline as MenuIcon,
    }));
}

function ScopePage({
  id,
  orgSlug,
  scope,
}: {
  id: string;
  orgSlug: string;
  scope: SettingsModalScope;
}): ReactElement | null {
  // One promise per organization: a page that reads it with `use` suspends on
  // a new one every render.
  const params = useMemo(() => Promise.resolve({ orgSlug }), [orgSlug]);
  const parsed = parseSettingsModalPageId(id);
  if (!parsed) {
    return null;
  }
  if (!SETTINGS_MODAL_PAGE_IDS[scope].includes(parsed.page)) {
    return null;
  }

  switch (scope) {
    case 'brand':
      return <BrandSettingsPages page={parsed.page} />;
    case 'organization': {
      const content = (
        <OrganizationSettingsPages page={parsed.page} params={params} />
      );
      // Bare pages have no Container to inset their content.
      if (parsed.page === 'modules' || parsed.page === 'subscription') {
        return <div className="p-5 sm:p-6">{content}</div>;
      }
      return parsed.page === 'general' ? (
        <div className="mx-auto max-w-4xl p-5 sm:p-6">{content}</div>
      ) : (
        content
      );
    }
    case 'personal':
      return <PersonalSettingsPages page={parsed.page} />;
  }
}

/**
 * Settings over whatever page the person is on. Each gear opens one scope: an
 * organization's gear its organization pages, a brand's gear its brand pages,
 * the avatar menu the account pages. The modal never switches scope and never
 * changes the app behind it; pick another organization or brand with its own
 * gear. Each page is the component its route renders, with its actions in the window header.
 */
export default function SettingsModal(): ReactElement | null {
  const { close, pageId, select } = useSettingsModal();

  if (!pageId) {
    return null;
  }

  return (
    <ModalOrganizationScopeProvider>
      <SettingsModalDialog close={close} pageId={pageId} select={select} />
    </ModalOrganizationScopeProvider>
  );
}

function SettingsModalDialog({
  close,
  pageId,
  select,
}: {
  close: () => void;
  pageId: string;
  select: (pageId: string) => void;
}): ReactElement | null {
  const translate = useTranslations('common.appRail');
  const translateMenu = useTranslations('common.menu');
  const { brandSlug, orgSlug } = useOrgUrl();
  const { isAllOrganizations } = useModalOrganizationScope();
  const hasModules = useHasAppsBeyondDashboard();
  const { refs, slot } = useModalHeaderSlot();
  const [query, setQuery] = useState('');
  const { selectedBrand } = useBrand();
  const { user } = useAuthUser();
  const { confirmedOrganizationId, organizations, pendingOrganizationId } =
    useRoutedOrganization();

  // The scope the link asked for; one this workspace has no page for (a brand
  // page with no brand in scope) opens on the organization, or the account.
  const requestedScope = parseSettingsModalPageId(pageId)?.scope;
  const scope: SettingsModalScope =
    requestedScope === 'brand' && brandSlug
      ? 'brand'
      : requestedScope === 'personal' || !orgSlug
        ? 'personal'
        : 'organization';

  const items = useMemo(
    () => buildItems({ hasModules, isAllOrganizations, scope }),
    [hasModules, isAllOrganizations, scope],
  );

  const activeItem = items.find((item) => item.id === pageId) ?? items[0];
  if (!activeItem) {
    return null;
  }
  // The brand or organization the page edits. It is part of the page's key, so
  // a draft typed for one brand never carries over to the next.
  const scopeEntity =
    scope === 'brand' ? brandSlug : scope === 'organization' ? orgSlug : '';

  const needle = query.trim().toLowerCase();
  const visibleItems = needle
    ? items.filter((item) =>
        translateMenuLabel(item.label, translateMenu)
          .toLowerCase()
          .includes(needle),
      )
    : items;
  const hasSeveralGroups = new Set(items.map((item) => item.group)).size > 1;

  const activeOrganization = organizations.find(
    (organization) =>
      organization.id === (pendingOrganizationId ?? confirmedOrganizationId),
  );
  const context =
    scope === 'brand'
      ? {
          caption: translate('brandSettings'),
          imageUrl: selectedBrand?.logoUrl,
          label: selectedBrand?.label ?? translate('brandSettings'),
        }
      : scope === 'organization'
        ? {
            caption: translate('organizationSettings'),
            imageUrl: activeOrganization?.logoUrl,
            label:
              activeOrganization?.label ?? translate('organizationSettings'),
            offersAllOrganizations: true,
          }
        : {
            caption: translate('accountSettings'),
            imageUrl: user?.imageUrl,
            label: user?.fullName?.trim() || translate('account'),
          };

  return (
    <SettingsModalFrame
      context={context}
      headerContent={
        <>
          <span aria-hidden="true" className="text-sm text-muted-foreground">
            /
          </span>
          <ModalPageHeading
            label={translateMenuLabel(activeItem.label, translateMenu)}
            refs={refs}
            testId="settings-modal"
          />
        </>
      }
      menu={
        visibleItems.length === 0 ? (
          <EmptyState
            size={CardEmptySize.SM}
            title={translate('noSettingsMatch', { query })}
          />
        ) : (
          <ul className="flex flex-col gap-px">
            {visibleItems.map((item, index) => {
              const startsGroup =
                hasSeveralGroups &&
                !needle &&
                (index === 0 || visibleItems[index - 1]?.group !== item.group);

              return (
                <Fragment key={item.id}>
                  {startsGroup ? (
                    <li
                      aria-hidden="true"
                      className="px-2 pb-1 pt-3 text-xs font-medium text-muted-foreground first:pt-1"
                    >
                      {translateMenuLabel(item.group, translateMenu)}
                    </li>
                  ) : null}
                  <MenuItem
                    isActive={item.id === activeItem.id}
                    label={translateMenuLabel(item.label, translateMenu)}
                    onClick={() => select(item.id)}
                    outline={item.outline}
                    solid={item.outline}
                    variant="icon"
                  />
                </Fragment>
              );
            })}
          </ul>
        )
      }
      onClose={close}
      onQueryChange={setQuery}
      query={query}
      slot={slot}
      testId="settings-modal"
      title={translate('settings')}
    >
      <ContextSidebarProvider>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="mx-auto w-full max-w-[1280px]">
            <div className="flex flex-col gap-3 px-5 sm:px-6 has-[>div>*]:pt-5">
              <ModalPageTools refs={refs} />
            </div>
            <MultiOrgScopeBanner />
            <DialogInlineProvider>
              <Suspense fallback={null}>
                <ScopePage
                  id={activeItem.id}
                  key={`${activeItem.id}@${scopeEntity ?? ''}`}
                  orgSlug={orgSlug ?? ''}
                  scope={activeItem.scope}
                />
              </Suspense>
            </DialogInlineProvider>
          </div>
        </div>
      </ContextSidebarProvider>
    </SettingsModalFrame>
  );
}

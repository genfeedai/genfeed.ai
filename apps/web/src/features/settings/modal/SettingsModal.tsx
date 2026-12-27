'use client';

import {
  ContextSidebarProvider,
  useContextSidebar,
} from '@contexts/ui/context-sidebar-context';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { isDesktopClient } from '@genfeedai/config/deployment';
import {
  hasOrganizationBillingHint,
  shouldShowCreditsNav,
} from '@genfeedai/config/license';
import { useRoutedOrganization } from '@genfeedai/contexts/user/organization-context/organization-context';
import { CardEmptySize, SettingsSurface } from '@genfeedai/contracts';
import {
  getSettingsModalPageId,
  getSettingsModalSubpages,
  MULTI_ORG_SETTINGS_PAGE_IDS,
  parseSettingsModalPageId,
  type SettingsModalScope,
} from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useAuthUser } from '@genfeedai/hooks/auth/use-auth-user/use-auth-user';
import { useOrgUrl } from '@genfeedai/hooks/navigation/use-org-url';
import { getDesktopCreditsVisibility } from '@genfeedai/services/core/desktop-runtime.service';
import { Breadcrumb, BreadcrumbList } from '@ui/primitives/breadcrumb';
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
import { WorkspaceContextSidebarRail } from '@/components/workspace-shell/WorkspaceContextSidebar';
import { translateMenuLabel } from '@/config/menu-labels';
import {
  ALL_ORGANIZATIONS_APPS_MENU_ITEM,
  buildSettingsMenuItems,
  type SettingsMenuItem,
} from '@/config/settings-menu-items.config';
import { UsageFiltersProvider } from '@/features/settings/cost-usage/usage-filters.context';
import { useDesktopRuntimeContext } from '@/hooks/ui/use-desktop-runtime-context/use-desktop-runtime-context';
import SettingsModalFrame, {
  ModalPageCrumb,
  ModalPageToolbar,
  useModalHeaderSlot,
} from './SettingsModalFrame';
import { SettingsModalTrailProvider } from './settings-modal-trail.context';
import { useSettingsModal } from './use-settings-modal';

const BrandSettingsPages = dynamic(() => import('./BrandSettingsPages'), {
  loading: () => null,
});
const ConnectionSettingsPages = dynamic(
  () => import('./ConnectionSettingsPages'),
  { loading: () => null },
);
const OrganizationSettingsPages = dynamic(
  () => import('./OrganizationSettingsPages'),
  { loading: () => null },
);
const PersonalSettingsPages = dynamic(() => import('./PersonalSettingsPages'), {
  loading: () => null,
});

const SURFACE_BY_SCOPE: Record<SettingsModalScope, SettingsSurface> = {
  brand: SettingsSurface.BRAND,
  organization: SettingsSurface.ORGANIZATION,
  personal: SettingsSurface.PERSONAL,
};

/** What the organization connects. */
const CONNECTION_PAGES: readonly string[] = [
  'agent-connections',
  'api-keys',
  'integrations',
  'webhooks',
];

const ORGANIZATION_PAGES_WITH_CONTAINER: readonly string[] = [
  'brands',
  'members',
  'models',
  'usage',
];

const PAGE_INSET_CLASS = 'p-5 sm:p-6';

/** The pages of one scope, in menu order. */
function buildItems({
  isAllOrganizations,
  isSubscriptionAvailable,
  scope,
  showCredits,
}: {
  isAllOrganizations: boolean;
  isSubscriptionAvailable: boolean;
  scope: SettingsModalScope;
  showCredits: boolean;
}): SettingsMenuItem[] {
  const isAllOrganizationsMenu = scope === 'organization' && isAllOrganizations;
  const items = buildSettingsMenuItems({
    isDesktop: isDesktopClient(),
    isEnterprise: hasOrganizationBillingHint(),
    scope: SURFACE_BY_SCOPE[scope],
    showCredits,
  }).filter(
    ({ pageId }) =>
      (isSubscriptionAvailable || pageId !== 'organization/subscription') &&
      (!isAllOrganizationsMenu ||
        MULTI_ORG_SETTINGS_PAGE_IDS.includes(
          parseSettingsModalPageId(pageId)?.page ?? '',
        )),
  );

  // One organization manages its apps on the Apps page. Changing several at
  // once only exists here, so the modal lists them for "All organizations".
  if (isAllOrganizationsMenu) {
    items.splice(1, 0, ALL_ORGANIZATIONS_APPS_MENU_ITEM);
  }

  return items;
}

function ScopePage({
  id,
  scope,
  subpage,
}: {
  id: string;
  scope: SettingsModalScope;
  subpage?: string;
}): ReactElement | null {
  const parsed = parseSettingsModalPageId(id);
  if (!parsed) {
    return null;
  }

  switch (scope) {
    case 'brand':
      return <BrandSettingsPages page={parsed.page} subpage={subpage} />;
    case 'organization': {
      if (CONNECTION_PAGES.includes(parsed.page)) {
        return <ConnectionSettingsPages page={parsed.page} />;
      }
      const content = (
        <OrganizationSettingsPages page={parsed.page} subpage={subpage} />
      );
      // These pages bring their own Container. The rest are inset here.
      return ORGANIZATION_PAGES_WITH_CONTAINER.includes(parsed.page) ? (
        content
      ) : (
        <div
          className={cn(
            PAGE_INSET_CLASS,
            parsed.page === 'general' && 'mx-auto max-w-4xl',
          )}
        >
          {content}
        </div>
      );
    }
    case 'personal':
      // No personal page brings its own Container.
      return (
        <div className={PAGE_INSET_CLASS}>
          <PersonalSettingsPages page={parsed.page} />
        </div>
      );
  }
}

/**
 * The detail panel of a selected row (a skill, a source, a key). The app's own
 * panel sits behind the dialog, so the modal carries its own, to the right of
 * the page area. It stays mounted so a row can portal into it. Once a row is
 * selected it shows beside the page from `md` up, and over the whole window on
 * a phone, where its header closes it again.
 */
function SettingsModalSidebar(): ReactElement | null {
  const contextSidebar = useContextSidebar();

  if (!contextSidebar) {
    return null;
  }

  return (
    <aside
      className={cn(
        'hidden w-80 shrink-0 flex-col overflow-hidden border-l border-border',
        contextSidebar.isOpen && 'md:flex',
        contextSidebar.isMobileOpen &&
          'max-md:absolute max-md:inset-0 max-md:z-10 max-md:flex max-md:w-full max-md:border-l-0 max-md:bg-muted',
      )}
      data-testid="settings-modal-sidebar"
    >
      <WorkspaceContextSidebarRail contextSidebar={contextSidebar} />
    </aside>
  );
}

/**
 * Settings over whatever page the person is on. Each gear opens one scope: an
 * organization's gear its organization pages, a brand's gear its brand pages,
 * the avatar menu the account pages. The modal never switches scope and never
 * changes the app behind it; pick another organization or brand with its own
 * gear. A page's actions sit in a toolbar at its top.
 */
export default function SettingsModal(): ReactElement | null {
  const { close, pageId, select } = useSettingsModal();

  if (!pageId) {
    return null;
  }

  return (
    <ModalOrganizationScopeProvider>
      <UsageFiltersProvider>
        <SettingsModalDialog close={close} pageId={pageId} select={select} />
      </UsageFiltersProvider>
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
  const runtime = useDesktopRuntimeContext();
  const isSubscriptionAvailable =
    runtime.status === 'web' || runtime.status === 'ready';
  const showCredits = shouldShowCreditsNav(
    getDesktopCreditsVisibility(runtime),
  );
  const { refs, slot } = useModalHeaderSlot();
  const [query, setQuery] = useState('');
  const [trailElement, setTrailElement] = useState<HTMLElement | null>(null);
  const { selectedBrand } = useBrand();
  const { user } = useAuthUser();
  const { confirmedOrganizationId, organizations, pendingOrganizationId } =
    useRoutedOrganization();

  // The scope the link asked for; one this workspace has no page for (a brand
  // page with no brand in scope) opens on the organization, or the account.
  const requested = parseSettingsModalPageId(pageId);
  const requestedScope = requested?.scope;
  const scope: SettingsModalScope =
    requestedScope === 'brand' && brandSlug
      ? 'brand'
      : requestedScope === 'personal' || !orgSlug
        ? 'personal'
        : 'organization';

  const items = useMemo(
    () =>
      buildItems({
        isAllOrganizations,
        isSubscriptionAvailable,
        scope,
        showCredits,
      }),
    [isAllOrganizations, isSubscriptionAvailable, scope, showCredits],
  );

  // A page inside a page lights its own entry, or its parent's when it has none.
  const requestedItem = requested
    ? (items.find((item) => item.pageId === pageId) ??
      items.find(
        (item) =>
          item.pageId ===
          getSettingsModalPageId(requested.scope, requested.page),
      ))
    : undefined;
  const activeItem = requestedItem ?? items[0];
  if (!activeItem) {
    return null;
  }
  // An unknown page inside a page opens its parent.
  const subpage =
    requestedItem &&
    requested?.subpage &&
    getSettingsModalSubpages(scope, requested.page).includes(requested.subpage)
      ? requested.subpage
      : undefined;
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

  const pageLabel = translateMenuLabel(activeItem.label, translateMenu);

  return (
    <ContextSidebarProvider>
      <SettingsModalTrailProvider
        element={trailElement}
        sectionLabel={pageLabel}
      >
        <SettingsModalFrame
          aside={<SettingsModalSidebar />}
          context={context}
          headerContent={
            <ModalPageCrumb
              label={pageLabel}
              refs={refs}
              trail={
                <Breadcrumb className="min-w-0 flex-1 has-[>ol:empty]:hidden">
                  <BreadcrumbList
                    className="flex-nowrap gap-3 empty:hidden sm:gap-3"
                    data-modal-trail=""
                    data-testid="settings-modal-trail"
                    ref={setTrailElement}
                  />
                </Breadcrumb>
              }
            />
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
                    (index === 0 ||
                      visibleItems[index - 1]?.group !== item.group);

                  return (
                    <Fragment key={item.pageId}>
                      {startsGroup ? (
                        <li
                          aria-hidden="true"
                          className="px-2 pb-1 pt-3 text-xs font-medium text-muted-foreground first:pt-1"
                        >
                          {translateMenuLabel(item.group, translateMenu)}
                        </li>
                      ) : null}
                      <MenuItem
                        isActive={item.pageId === activeItem.pageId}
                        label={translateMenuLabel(item.label, translateMenu)}
                        onClick={() => select(item.pageId)}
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
          title={translate('settings')}
        >
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            <div className="mx-auto w-full max-w-[1280px]">
              <ModalPageToolbar refs={refs} />
              <MultiOrgScopeBanner />
              <DialogInlineProvider>
                <Suspense fallback={null}>
                  <ScopePage
                    id={activeItem.pageId}
                    key={`${activeItem.pageId}@${scopeEntity ?? ''}`}
                    scope={scope}
                    subpage={subpage}
                  />
                </Suspense>
              </DialogInlineProvider>
            </div>
          </div>
        </SettingsModalFrame>
      </SettingsModalTrailProvider>
    </ContextSidebarProvider>
  );
}

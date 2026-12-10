'use client';

import { ContextSidebarProvider } from '@contexts/ui/context-sidebar-context';
import { isDesktopClient } from '@genfeedai/config/deployment';
import { hasOrganizationBillingHint } from '@genfeedai/config/license';
import { SettingsSurface } from '@genfeedai/contracts';
import {
  getSettingsModalPageId,
  MULTI_ORG_SETTINGS_PAGE_IDS,
  parseSettingsModalPageId,
  type SettingsModalScope,
} from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@genfeedai/hooks/navigation/use-org-url';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@ui/primitives/breadcrumb';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogInlineProvider,
  DialogTitle,
} from '@ui/primitives/dialog';
import {
  PageHeaderSlotContext,
  type PageHeaderSlotValue,
} from '@ui/primitives/page-header-slot.context';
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
import ModalScopeSwitchers from '@/components/shell/ModalScopeSwitchers';
import {
  ModalOrganizationScopeProvider,
  MultiOrgScopeBanner,
  useModalOrganizationScope,
} from '@/components/shell/modal-organization-scope.context';
import { useHasAppsBeyondDashboard } from '@/components/shell/use-available-rail-apps';
import { translateMenuLabel } from '@/config/menu-labels';
import { buildSettingsMenuItems } from '@/config/settings-menu-items.config';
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

const EMPTY_SLOT: PageHeaderSlotValue = {
  controlsElement: null,
  iconActionsElement: null,
  primaryElement: null,
  secondaryElement: null,
  titleElement: null,
  toolsElement: null,
};

const SURFACE_BY_SCOPE: Record<SettingsModalScope, SettingsSurface> = {
  brand: SettingsSurface.BRAND,
  organization: SettingsSurface.ORGANIZATION,
  personal: SettingsSurface.PERSONAL,
};

type MenuIcon = NonNullable<
  ReturnType<typeof buildSettingsMenuItems>[number]['outline']
>;

/**
 * Every page the modal shows, in menu order: the organization, its billing,
 * the brand, then the account. A page with no component in the modal (Models)
 * stays on its own route.
 */
function buildItems({
  hasBrand,
  hasModules,
  hasOrganization,
  isAllOrganizations,
}: {
  hasBrand: boolean;
  hasModules: boolean;
  hasOrganization: boolean;
  isAllOrganizations: boolean;
}): Array<{
  group: string;
  id: string;
  label: string;
  outline: MenuIcon;
  scope: SettingsModalScope;
}> {
  const scopes: SettingsModalScope[] = [
    ...(hasOrganization ? (['organization'] as const) : []),
    ...(!isAllOrganizations && hasBrand ? (['brand'] as const) : []),
    'personal',
  ];

  return scopes.flatMap((scope) =>
    buildSettingsMenuItems({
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
        outline: item.outline,
        page: (item.href ?? '').replace(SETTINGS_PATH_PREFIX, ''),
        label: item.label,
        scope,
      }))
      .filter(
        (item) =>
          SETTINGS_MODAL_PAGE_IDS[scope].includes(item.page) &&
          (!isAllOrganizations ||
            scope !== 'organization' ||
            MULTI_ORG_SETTINGS_PAGE_IDS.includes(item.page)) &&
          (hasModules ||
            !(scope === 'organization' && item.page === 'modules')),
      )
      .map(({ page, ...item }) => ({
        ...item,
        id: getSettingsModalPageId(scope, page),
        outline: item.outline as MenuIcon,
      })),
  );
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
    case 'organization':
      return <OrganizationSettingsPages page={parsed.page} params={params} />;
    case 'personal':
      return <PersonalSettingsPages page={parsed.page} />;
  }
}

/**
 * Settings over whatever page the person is on, the way Connectors opens: a
 * menu column with the organization, billing, brand and account pages, and a
 * page area. Each page is the component its route renders, and its header
 * fills a slot inside the dialog instead of the shell's.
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
  const [slot, setSlot] = useState<PageHeaderSlotValue>(EMPTY_SLOT);

  // Stable ref callbacks: a new one on every render clears and sets the slot in a loop.
  const slotRefs = useMemo(() => {
    const setElement =
      (key: keyof PageHeaderSlotValue) => (element: HTMLElement | null) =>
        setSlot((current) =>
          current[key] === element ? current : { ...current, [key]: element },
        );

    return {
      controlsElement: setElement('controlsElement'),
      iconActionsElement: setElement('iconActionsElement'),
      primaryElement: setElement('primaryElement'),
      secondaryElement: setElement('secondaryElement'),
      titleElement: setElement('titleElement'),
      toolsElement: setElement('toolsElement'),
    };
  }, []);

  const items = useMemo(
    () =>
      buildItems({
        hasBrand: Boolean(brandSlug),
        hasModules,
        hasOrganization: Boolean(orgSlug),
        isAllOrganizations,
      }),
    [brandSlug, hasModules, isAllOrganizations, orgSlug],
  );

  // A link to a page this workspace has no scope for opens on the first one.
  const activeItem = items.find((item) => item.id === pageId) ?? items[0];
  if (!activeItem) {
    return null;
  }
  const hasSeveralGroups = new Set(items.map((item) => item.group)).size > 1;

  return (
    <Dialog
      onOpenChange={(isOpen) => {
        if (!isOpen) {
          close();
        }
      }}
      open
    >
      <DialogContent
        aria-describedby={undefined}
        className="gap-0 overflow-hidden border border-border bg-background p-0 shadow-ambient-lg"
        data-testid="settings-modal"
        size="full"
      >
        <DialogBody className="flex overflow-hidden" scrollable={false}>
          <nav
            aria-label={translate('settings')}
            className="w-60 shrink-0 overflow-y-auto border-r border-border bg-menu p-2"
            data-testid="settings-modal-menu"
          >
            <ul className="flex flex-col gap-px">
              {items.map((item, index) => {
                const startsGroup =
                  hasSeveralGroups &&
                  (index === 0 || items[index - 1]?.group !== item.group);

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
          </nav>
          <ContextSidebarProvider>
            <PageHeaderSlotContext.Provider value={slot}>
              <div
                className="flex min-w-0 flex-1 flex-col overflow-hidden"
                data-testid="settings-modal-page"
              >
                <header
                  className="flex h-12 shrink-0 items-center gap-3 border-b border-border pl-5 pr-14"
                  data-testid="settings-modal-header"
                >
                  <DialogTitle className="sr-only">
                    {translate('settings')}
                  </DialogTitle>
                  <Breadcrumb className="flex items-center gap-1.5">
                    <BreadcrumbList>
                      <BreadcrumbItem>
                        <span aria-hidden="true">{translate('settings')}</span>
                      </BreadcrumbItem>
                      <BreadcrumbSeparator />
                      <BreadcrumbItem>
                        <BreadcrumbPage>
                          {translateMenuLabel(activeItem.label, translateMenu)}
                        </BreadcrumbPage>
                      </BreadcrumbItem>
                    </BreadcrumbList>
                  </Breadcrumb>
                  <div
                    className="ml-auto flex items-center gap-1 empty:hidden"
                    data-testid="settings-modal-icon-actions"
                    ref={slotRefs.iconActionsElement}
                  />
                </header>
                <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
                  <div className="mx-auto flex w-full max-w-3xl flex-col">
                    <div
                      className="flex items-center gap-2 px-6 pt-6"
                      data-testid="settings-modal-controls"
                    >
                      <div className="sr-only" ref={slotRefs.titleElement} />
                      <ModalScopeSwitchers />
                      <div
                        className="flex min-w-0 flex-1 items-center gap-2 empty:hidden [&>*]:min-w-0 [&>*]:flex-1"
                        ref={slotRefs.toolsElement}
                      />
                      <div
                        className="flex items-center gap-2 empty:hidden"
                        ref={slotRefs.controlsElement}
                      />
                      <div
                        className="ml-auto flex items-center gap-2 empty:hidden"
                        ref={slotRefs.secondaryElement}
                      />
                      <div
                        className="flex items-center gap-2 empty:hidden"
                        ref={slotRefs.primaryElement}
                      />
                    </div>
                    <MultiOrgScopeBanner />
                    <DialogInlineProvider>
                      <Suspense fallback={null}>
                        <ScopePage
                          id={activeItem.id}
                          key={activeItem.id}
                          orgSlug={orgSlug ?? ''}
                          scope={activeItem.scope}
                        />
                      </Suspense>
                    </DialogInlineProvider>
                  </div>
                </div>
              </div>
            </PageHeaderSlotContext.Provider>
          </ContextSidebarProvider>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

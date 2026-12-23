'use client';

import ConnectorsShell from '@app/(protected)/[orgSlug]/~/connectors/connectors-shell';
import AppPageIntlProvider from '@app-i18n/AppPageIntlProvider';
import messages from '@app-i18n/page-scopes/connect';
import {
  ContextSidebarProvider,
  useContextSidebar,
} from '@contexts/ui/context-sidebar-context';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { useRoutedOrganization } from '@genfeedai/contexts/user/organization-context/organization-context';
import { CardEmptySize } from '@genfeedai/contracts';
import type { ConnectorsModalSection } from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useOrgUrl } from '@genfeedai/hooks/navigation/use-org-url';
import { Breadcrumb, BreadcrumbList } from '@ui/primitives/breadcrumb';
import { DialogInlineProvider } from '@ui/primitives/dialog';
import { EmptyState } from '@ui/primitives/empty-state';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { type ReactElement, Suspense, useMemo, useState } from 'react';
import MenuItem from '@/components/menus/item/MenuItem';
import {
  ModalOrganizationScopeProvider,
  MultiOrgScopeBanner,
  useModalOrganizationScope,
} from '@/components/shell/modal-organization-scope.context';
import { WorkspaceContextSidebarRail } from '@/components/workspace-shell/WorkspaceContextSidebar';
import { CONNECTORS_MENU_ITEMS } from '@/config/connectors-menu-items.config';
import { translateMenuLabel } from '@/config/menu-labels';
import SettingsModalFrame, {
  ModalPageCrumb,
  ModalPageToolbar,
  useModalHeaderSlot,
} from '@/features/settings/modal/SettingsModalFrame';
import { ConnectorsModalTrailProvider } from './connectors-modal-trail.context';
import { useConnectorsModal } from './use-connectors-modal';

const SECTION_FALLBACK_LOADING = () => null;

const SocialsSection = dynamic(
  () =>
    import(
      '@app/(protected)/[orgSlug]/[brandSlug]/connectors/socials/brand-socials'
    ),
  { loading: SECTION_FALLBACK_LOADING },
);
const AgentsSection = dynamic(() => import('./sections/AgentsSection'), {
  loading: SECTION_FALLBACK_LOADING,
});
const ProvidersSection = dynamic(() => import('./sections/ProvidersSection'), {
  loading: SECTION_FALLBACK_LOADING,
});
const ApiKeysSection = dynamic(() => import('./sections/ApiKeysSection'), {
  loading: SECTION_FALLBACK_LOADING,
});
const WebhooksSection = dynamic(() => import('./sections/WebhooksSection'), {
  loading: SECTION_FALLBACK_LOADING,
});

function SectionContent({
  section,
}: {
  section: ConnectorsModalSection;
}): ReactElement {
  switch (section) {
    case 'socials':
      return <SocialsSection />;
    case 'agents':
      return <AgentsSection />;
    case 'providers':
      return <ProvidersSection />;
    case 'api-keys':
      return <ApiKeysSection />;
    case 'webhooks':
      return <WebhooksSection />;
  }
}

/**
 * The detail panel of a selected row (an account, a key). The app's own panel
 * sits behind the dialog, so the modal carries its own, to the right of the
 * page area. It stays mounted so a row can portal into it, and shows from
 * `md` up once a row is selected.
 */
function ConnectorsModalSidebar(): ReactElement | null {
  const contextSidebar = useContextSidebar();

  if (!contextSidebar) {
    return null;
  }

  return (
    <aside
      className={cn(
        'hidden w-80 shrink-0 flex-col overflow-hidden border-l border-border',
        contextSidebar.isOpen && 'md:flex',
      )}
      data-testid="connectors-modal-sidebar"
    >
      <WorkspaceContextSidebarRail contextSidebar={contextSidebar} />
    </aside>
  );
}

/**
 * Connectors over whatever page the person is on, so they never leave the
 * agent conversation to connect an account, an agent or a key. It is the
 * shared full-size dialog with a menu column and a page area; the header is the
 * breadcrumb ("Connectors / Socials") and each section is the same component its
 * page renders, with its actions in a toolbar at the top of the page.
 */
export default function ConnectorsModal(): ReactElement | null {
  const { close, section: requestedSection, select } = useConnectorsModal();

  if (!requestedSection) {
    return null;
  }

  return (
    <ModalOrganizationScopeProvider>
      <ConnectorsModalDialog
        close={close}
        requestedSection={requestedSection}
        select={select}
      />
    </ModalOrganizationScopeProvider>
  );
}

function ConnectorsModalDialog({
  close,
  requestedSection,
  select,
}: {
  close: () => void;
  requestedSection: ConnectorsModalSection;
  select: (section: ConnectorsModalSection) => void;
}): ReactElement {
  const translate = useTranslations('common.appRail');
  const translateMenu = useTranslations('common.menu');
  const { brandSlug } = useOrgUrl();
  const { isAllOrganizations } = useModalOrganizationScope();
  const { refs, slot } = useModalHeaderSlot();
  const [query, setQuery] = useState('');
  const [trailElement, setTrailElement] = useState<HTMLElement | null>(null);
  const { selectedBrand } = useBrand();
  const { confirmedOrganizationId, organizations, pendingOrganizationId } =
    useRoutedOrganization();

  // Socials are a brand's own accounts: the row exists only with a brand in scope.
  // In "All organizations" mode only organization-settings and org-agnostic sections show.
  const items = useMemo(
    () =>
      CONNECTORS_MENU_ITEMS.filter((item) => {
        if (isAllOrganizations) {
          return item.hrefScope !== 'brand' && item.section !== 'api-keys';
        }
        return item.hrefScope !== 'brand' || Boolean(brandSlug);
      }),
    [brandSlug, isAllOrganizations],
  );

  // A link to Socials with no brand in scope opens on Agents; in "All organizations"
  // mode, brand-only or single-org-only sections fall back to Providers.
  const section: ConnectorsModalSection = isAllOrganizations
    ? items.some((item) => item.section === requestedSection)
      ? requestedSection
      : 'providers'
    : requestedSection === 'socials' && !brandSlug
      ? 'agents'
      : requestedSection;
  const activeItem = items.find((item) => item.section === section);
  const sectionLabel = activeItem
    ? translateMenuLabel(activeItem.label, translateMenu)
    : '';

  const needle = query.trim().toLowerCase();
  const visibleItems = needle
    ? items.filter((item) =>
        translateMenuLabel(item.label, translateMenu)
          .toLowerCase()
          .includes(needle),
      )
    : items;
  const activeOrganization = organizations.find(
    (organization) =>
      organization.id === (pendingOrganizationId ?? confirmedOrganizationId),
  );

  return (
    <ContextSidebarProvider>
      <ConnectorsModalTrailProvider
        element={trailElement}
        sectionLabel={sectionLabel}
      >
        <SettingsModalFrame
          aside={<ConnectorsModalSidebar />}
          context={{
            caption: brandSlug
              ? (selectedBrand?.label ?? '')
              : (activeOrganization?.label ?? ''),
            imageUrl: brandSlug
              ? selectedBrand?.logoUrl
              : activeOrganization?.logoUrl,
            label: translate('connectors'),
            offersAllOrganizations: true,
          }}
          headerContent={
            <ModalPageCrumb
              label={sectionLabel}
              refs={refs}
              testId="connectors-modal"
              trail={
                <Breadcrumb className="min-w-0 flex-1 has-[>ol:empty]:hidden">
                  <BreadcrumbList
                    className="flex-nowrap gap-3 empty:hidden sm:gap-3"
                    data-modal-trail=""
                    data-testid="connectors-modal-trail"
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
                {visibleItems.map((item) => (
                  <MenuItem
                    isActive={item.section === section}
                    key={item.section}
                    label={translateMenuLabel(item.label, translateMenu)}
                    onClick={() => select(item.section)}
                    outline={item.outline}
                    solid={item.solid}
                    variant="icon"
                  />
                ))}
              </ul>
            )
          }
          onClose={close}
          onQueryChange={setQuery}
          query={query}
          slot={slot}
          testId="connectors-modal"
          title={translate('connectors')}
        >
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            <ModalPageToolbar refs={refs} testId="connectors-modal" />
            <MultiOrgScopeBanner />
            <AppPageIntlProvider pages={messages}>
              <DialogInlineProvider>
                <ConnectorsShell>
                  <Suspense fallback={null}>
                    <SectionContent key={section} section={section} />
                  </Suspense>
                </ConnectorsShell>
              </DialogInlineProvider>
            </AppPageIntlProvider>
          </div>
        </SettingsModalFrame>
      </ConnectorsModalTrailProvider>
    </ContextSidebarProvider>
  );
}

'use client';

import ConnectorsShell from '@app/(protected)/[orgSlug]/~/connectors/connectors-shell';
import AppPageIntlProvider from '@app-i18n/AppPageIntlProvider';
import messages from '@app-i18n/page-scopes/connect';
import {
  ContextSidebarProvider,
  useContextSidebar,
} from '@contexts/ui/context-sidebar-context';
import type { ConnectorsModalSection } from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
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
import { type ReactElement, Suspense, useMemo, useState } from 'react';
import MenuItem from '@/components/menus/item/MenuItem';
import ModalScopeSwitchers from '@/components/shell/ModalScopeSwitchers';
import {
  ModalOrganizationScopeProvider,
  MultiOrgScopeBanner,
  useModalOrganizationScope,
} from '@/components/shell/modal-organization-scope.context';
import { WorkspaceContextSidebarRail } from '@/components/workspace-shell/WorkspaceContextSidebar';
import { CONNECTORS_MENU_ITEMS } from '@/config/connectors-menu-items.config';
import { translateMenuLabel } from '@/config/menu-labels';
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
        'hidden w-80 shrink-0 flex-col overflow-hidden border-l border-border bg-background',
        contextSidebar.isOpen && 'md:flex',
      )}
      data-testid="connectors-modal-sidebar"
    >
      <WorkspaceContextSidebarRail contextSidebar={contextSidebar} />
    </aside>
  );
}

/**
 * The modal's header: where the person is ("Connectors > Socials > Connect
 * account") and the section's icon buttons (Refresh). Nothing else: a
 * section's main button lives in its page, never up here.
 */
function ConnectorsModalHeader({
  onIconActionsElement,
  onTrailElement,
  sectionLabel,
}: {
  onIconActionsElement: (element: HTMLElement | null) => void;
  onTrailElement: (element: HTMLElement | null) => void;
  sectionLabel: string;
}): ReactElement {
  const translate = useTranslations('common.appRail');

  return (
    <header
      className="flex h-12 shrink-0 items-center gap-3 border-b border-border pl-5 pr-14"
      data-testid="connectors-modal-header"
    >
      <DialogTitle className="sr-only">{translate('connectors')}</DialogTitle>
      {/* A section's page fills the trail list with its own crumbs, which
          take the place of the plain section crumb. */}
      <Breadcrumb className="flex items-center gap-1.5 [&:has([data-connectors-trail]>*)_[data-connectors-section-crumb]]:hidden">
        <BreadcrumbList>
          <BreadcrumbItem>
            <span aria-hidden="true">{translate('connectors')}</span>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem data-connectors-section-crumb="">
            <BreadcrumbPage>{sectionLabel}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
        <BreadcrumbList
          className="empty:hidden"
          data-connectors-trail=""
          data-testid="connectors-modal-trail"
          ref={onTrailElement}
        />
      </Breadcrumb>
      <div
        className="ml-auto flex items-center gap-1 empty:hidden"
        data-testid="connectors-modal-icon-actions"
        ref={onIconActionsElement}
      />
    </header>
  );
}

/**
 * A section's controls, at the top of its page: the scope dropdowns and the
 * search with its Filters on the left, the section's main button on the
 * right. One row, so the page starts right under it.
 */
function ConnectorsModalControls({
  slotRefs,
}: {
  slotRefs: Record<
    keyof PageHeaderSlotValue,
    (element: HTMLElement | null) => void
  >;
}): ReactElement {
  return (
    <div
      className="flex items-center gap-2 px-6 pt-6"
      data-connectors-controls=""
      data-testid="connectors-modal-controls"
    >
      <div className="sr-only" ref={slotRefs.titleElement} />
      <ModalScopeSwitchers />
      <div
        className="flex min-w-0 flex-1 items-center gap-2 empty:hidden [&>*]:min-w-0 [&>*]:flex-1"
        data-testid="page-header-tools"
        ref={slotRefs.toolsElement}
      />
      <div
        className="flex items-center gap-2 empty:hidden"
        data-testid="page-header-controls"
        ref={slotRefs.controlsElement}
      />
      <div className="ml-auto flex items-center gap-2">
        <div
          className="flex items-center gap-2 empty:hidden"
          data-testid="page-header-secondary"
          ref={slotRefs.secondaryElement}
        />
        <div
          className="flex items-center gap-2 empty:hidden"
          data-testid="page-header-primary"
          ref={slotRefs.primaryElement}
        />
      </div>
    </div>
  );
}

const EMPTY_SLOT: PageHeaderSlotValue = {
  controlsElement: null,
  iconActionsElement: null,
  primaryElement: null,
  secondaryElement: null,
  titleElement: null,
  toolsElement: null,
};

/**
 * Connectors over whatever page the person is on, so they never leave the
 * agent conversation to connect an account, an agent or a key. It is the
 * shared full-size dialog with a menu column and a page area; each section is
 * the same component its page renders, and the page header fills a slot inside
 * the dialog instead of the shell's.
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
  const [slot, setSlot] = useState<PageHeaderSlotValue>(EMPTY_SLOT);
  const [trailElement, setTrailElement] = useState<HTMLElement | null>(null);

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
        data-testid="connectors-modal"
        size="full"
      >
        <DialogBody className="flex overflow-hidden" scrollable={false}>
          <nav
            aria-label={translate('connectors')}
            className="w-60 shrink-0 overflow-y-auto border-r border-border bg-menu p-2"
            data-testid="connectors-modal-menu"
          >
            <ul className="flex flex-col gap-px">
              {items.map((item) => (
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
          </nav>
          <ConnectorsModalTrailProvider
            element={trailElement}
            sectionLabel={sectionLabel}
          >
            <ContextSidebarProvider>
              <PageHeaderSlotContext.Provider value={slot}>
                {/* While a section shows one of its pages (its crumbs fill the
                    trail), its search and main button step aside. */}
                <div
                  className="flex min-w-0 flex-1 flex-col overflow-hidden [&:has([data-connectors-trail]>*)_[data-connectors-controls]]:hidden"
                  data-testid="connectors-modal-page"
                >
                  <ConnectorsModalHeader
                    onIconActionsElement={slotRefs.iconActionsElement}
                    onTrailElement={setTrailElement}
                    sectionLabel={sectionLabel}
                  />
                  <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
                    <div className="mx-auto flex w-full max-w-3xl flex-col">
                      <ConnectorsModalControls slotRefs={slotRefs} />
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
                  </div>
                </div>
              </PageHeaderSlotContext.Provider>
              <ConnectorsModalSidebar />
            </ContextSidebarProvider>
          </ConnectorsModalTrailProvider>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

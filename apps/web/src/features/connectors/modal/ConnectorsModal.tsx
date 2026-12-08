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
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import {
  PageHeaderSlotContext,
  type PageHeaderSlotValue,
} from '@ui/primitives/page-header-slot.context';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { type ReactElement, Suspense, useMemo, useState } from 'react';
import PageHeader from '@/components/layouts/app/PageHeader';
import MenuItem from '@/components/menus/item/MenuItem';
import { WorkspaceContextSidebarRail } from '@/components/workspace-shell/WorkspaceContextSidebar';
import { CONNECTORS_MENU_ITEMS } from '@/config/connectors-menu-items.config';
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
  const translate = useTranslations('common.appRail');
  const { brandSlug } = useOrgUrl();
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

  // Socials are a brand's own accounts: the row exists only with a brand in scope.
  const items = useMemo(
    () =>
      CONNECTORS_MENU_ITEMS.filter(
        (item) => item.hrefScope !== 'brand' || Boolean(brandSlug),
      ),
    [brandSlug],
  );

  if (!requestedSection) {
    return null;
  }

  // A link to Socials with no brand in scope opens on Agents: Socials is a
  // brand's own accounts and has nothing to show without one.
  const section: ConnectorsModalSection =
    requestedSection === 'socials' && !brandSlug ? 'agents' : requestedSection;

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
        <DialogHeader className="flex h-12 shrink-0 flex-row items-center border-b border-border px-5">
          <DialogTitle>{translate('connectors')}</DialogTitle>
        </DialogHeader>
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
                  label={item.label}
                  onClick={() => select(item.section)}
                  outline={item.outline}
                  solid={item.solid}
                  variant="icon"
                />
              ))}
            </ul>
          </nav>
          <ContextSidebarProvider>
            <PageHeaderSlotContext.Provider value={slot}>
              <div
                className="flex min-w-0 flex-1 flex-col overflow-y-auto"
                data-testid="connectors-modal-page"
              >
                <PageHeader
                  onControlsElement={slotRefs.controlsElement}
                  onIconActionsElement={slotRefs.iconActionsElement}
                  onPrimaryElement={slotRefs.primaryElement}
                  onSecondaryElement={slotRefs.secondaryElement}
                  onTitleElement={slotRefs.titleElement}
                  onToolsElement={slotRefs.toolsElement}
                />
                <AppPageIntlProvider pages={messages}>
                  <ConnectorsShell>
                    <Suspense fallback={null}>
                      <SectionContent key={section} section={section} />
                    </Suspense>
                  </ConnectorsShell>
                </AppPageIntlProvider>
              </div>
            </PageHeaderSlotContext.Provider>
            <ConnectorsModalSidebar />
          </ContextSidebarProvider>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

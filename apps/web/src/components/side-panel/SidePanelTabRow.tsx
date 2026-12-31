'use client';

import { useContextSidebar } from '@contexts/ui/context-sidebar-context';
import type {
  ContextSidebarSelectionKind,
  ContextSidebarViews,
} from '@genfeedai/props/ui/context-sidebar.props';
import type { SidePanelTab } from '@genfeedai/props/ui/side-panel.props';
import { ClosableTabs } from '@ui/primitives/closable-tabs';
import type { ClosableTabItem } from '@ui/primitives/closable-tabs.types';
import { GalleryVerticalEnd, Info, UserRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { useSidePanel } from './side-panel.context';

export const SIDE_PANEL_ID_PREFIX = 'side-panel';

const PERSON_KINDS: ReadonlySet<ContextSidebarSelectionKind> = new Set([
  'account',
  'character',
  'user',
]);

const VIEW_TAB_PREFIX = 'details:';

/** The Details tab, or the tab of the selected record's view on screen. */
export function getDetailsTabId(views: ContextSidebarViews | null): string {
  return views ? `${VIEW_TAB_PREFIX}${views.activeView}` : 'details';
}

/**
 * The panel's top row: what is open, and the button that opens more. A record
 * with several views has a tab for each, in place of the one Details tab.
 */
export default function SidePanelTabRow() {
  const translate = useTranslations('common.sidePanel');
  const panel = useSidePanel();
  const contextSidebar = useContextSidebar();
  const kind = contextSidebar?.selection?.kind;
  const views = panel?.tool ? null : (contextSidebar?.views ?? null);
  const isPageOutput = Boolean(panel?.tool && !panel.tool.onClose);
  const DetailsIcon = isPageOutput
    ? GalleryVerticalEnd
    : kind && PERSON_KINDS.has(kind) && !panel?.tool
      ? UserRound
      : Info;

  const items = useMemo(
    () =>
      (panel?.tabs ?? []).flatMap((id): ClosableTabItem[] | ClosableTabItem => {
        if (id === 'details' && views) {
          return views.views.map(
            ({ icon: ViewIcon, id: viewId, label }, index) => ({
              closeName: panel?.detailsLabel ?? undefined,
              hasDividerAfter: index === views.views.length - 1,
              icon: <ViewIcon />,
              id: `${VIEW_TAB_PREFIX}${viewId}`,
              label,
            }),
          );
        }
        const Icon =
          panel?.entries.find((entry) => entry.id === id)?.icon ?? DetailsIcon;
        return {
          icon: <Icon aria-hidden="true" />,
          id,
          isClosable: !(id === 'details' && isPageOutput),
          label:
            id === 'details'
              ? panel?.detailsLabel || translate('details')
              : translate(`tabs.${id}`),
        };
      }),
    [
      DetailsIcon,
      isPageOutput,
      panel?.detailsLabel,
      panel?.entries,
      panel?.tabs,
      translate,
      views,
    ],
  );

  if (!panel) {
    return null;
  }

  const toPanelTab = (id: string) =>
    (id.startsWith(VIEW_TAB_PREFIX) ? 'details' : id) as SidePanelTab;

  return (
    <ClosableTabs
      activeId={
        panel.activeTab === 'details' ? getDetailsTabId(views) : panel.activeTab
      }
      addLabel={translate('openTab')}
      ariaLabel={translate('tabList')}
      className="flex-1"
      closeLabel={(name) => translate('closeTab', { name })}
      idPrefix={SIDE_PANEL_ID_PREFIX}
      items={items}
      onAdd={panel.entries.length > 0 ? panel.showList : undefined}
      onClose={(id) => panel.closeTab(toPanelTab(id))}
      onSelect={(id) => {
        if (id.startsWith(VIEW_TAB_PREFIX)) {
          views?.onViewChange(id.slice(VIEW_TAB_PREFIX.length));
        }
        panel.openTab(toPanelTab(id));
      }}
    />
  );
}

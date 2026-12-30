'use client';

import { useContextSidebar } from '@contexts/ui/context-sidebar-context';
import type { ContextSidebarSelectionKind } from '@genfeedai/props/ui/context-sidebar.props';
import type { SidePanelTab } from '@genfeedai/props/ui/side-panel.props';
import { ClosableTabs } from '@ui/primitives/closable-tabs';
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

/** The panel's top row: what is open, and the button that opens more. */
export default function SidePanelTabRow() {
  const translate = useTranslations('common.sidePanel');
  const panel = useSidePanel();
  const kind = useContextSidebar()?.selection?.kind;
  const isPageOutput = Boolean(panel?.tool && !panel.tool.onClose);
  const DetailsIcon = isPageOutput
    ? GalleryVerticalEnd
    : kind && PERSON_KINDS.has(kind) && !panel?.tool
      ? UserRound
      : Info;

  const items = useMemo(
    () =>
      (panel?.tabs ?? []).map((id) => {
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
    ],
  );

  if (!panel) {
    return null;
  }

  return (
    <ClosableTabs
      activeId={panel.activeTab}
      addLabel={translate('openTab')}
      ariaLabel={translate('tabList')}
      className="flex-1"
      closeLabel={(name) => translate('closeTab', { name })}
      idPrefix={SIDE_PANEL_ID_PREFIX}
      items={items}
      onAdd={panel.entries.length > 0 ? panel.showList : undefined}
      onClose={(id) => panel.closeTab(id as SidePanelTab)}
      onSelect={(id) => panel.openTab(id as SidePanelTab)}
    />
  );
}

'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type {
  RecordInspectorHeaderProps,
  RecordInspectorProps,
  RecordInspectorTabsProps,
} from '@genfeedai/props/ui/record-detail/record-inspector.props';
import { OverflowItem } from '@ui/collection/CollectionItemActions';
import { Button } from '@ui/primitives/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@ui/primitives/dropdown-menu';
import { PanelTabs } from '@ui/primitives/panel-tabs';
import { ChevronDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Fragment, useState } from 'react';

/**
 * The context-sidebar layout for one record that has actions: a
 * `RecordInspectorHeader` over `RecordInspectorTabs`. A record with only facts
 * uses `TableRowSummary`.
 */
export function RecordInspector({ children, testId }: RecordInspectorProps) {
  return (
    <div
      className="scroll-fade-y flex min-h-0 flex-1 flex-col overflow-y-auto"
      data-testid={testId}
    >
      {children}
    </div>
  );
}

/** Badges, title, then one primary action with a menu for the rest. */
export function RecordInspectorHeader({
  badges,
  description,
  isBusy = false,
  menuGroups = [],
  primaryAction,
  title,
}: RecordInspectorHeaderProps) {
  const translate = useTranslations('ui.collection');
  const groups = menuGroups.filter((group) => group.length > 0);

  return (
    <div className="flex flex-col gap-4 px-4 pt-4">
      <div className="flex min-w-0 flex-col space-y-3 text-left">
        {badges ? (
          <div className="flex flex-wrap items-center gap-2">{badges}</div>
        ) : null}
        <h2 className="text-2xl tracking-tight text-foreground">{title}</h2>
        {description ? (
          <p className="text-sm leading-6 text-foreground/60">{description}</p>
        ) : null}
      </div>

      {primaryAction || groups.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          {primaryAction}
          {groups.length > 0 ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  size={ButtonSize.SM}
                  variant={ButtonVariant.SECONDARY}
                  disabled={isBusy}
                  withWrapper={false}
                >
                  {translate('moreActions')}
                  <ChevronDown aria-hidden="true" className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {groups.map((group, index) => (
                  <Fragment key={group[0].id}>
                    {index > 0 ? <DropdownMenuSeparator /> : null}
                    {group.map((action) => (
                      <OverflowItem action={action} key={action.id} />
                    ))}
                  </Fragment>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function RecordInspectorTabs({
  ariaLabel,
  items,
  testId,
}: RecordInspectorTabsProps) {
  const [selectedTab, setSelectedTab] = useState<string | null>(null);
  // A tab that closes while it is selected hands over to the first open one.
  const openItems = items.filter((item) => item.isOpen);
  const activeTab =
    openItems.find((item) => item.id === selectedTab)?.id ??
    openItems[0]?.id ??
    null;

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      data-testid={`${testId}-body`}
    >
      <PanelTabs
        activeTab={activeTab}
        ariaLabel={ariaLabel}
        className="flex-1"
        items={items}
        onTabChange={setSelectedTab}
        testId={`${testId}-tabs`}
      />
    </div>
  );
}

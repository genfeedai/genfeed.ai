'use client';

import type {
  RouteTabItem,
  TabItem,
  TabsItem,
  TabsProps,
} from '@genfeedai/contracts/interfaces';
import { cn } from '@genfeedai/helpers';
import {
  SegmentedControl,
  type SegmentedControlLinkOption,
  type SegmentedControlOption,
} from '@ui/primitives/segmented-control';

function isRouteTab(tab: TabItem | RouteTabItem): tab is RouteTabItem {
  return 'href' in tab;
}

function normalize(item: TabsItem): TabItem | RouteTabItem {
  return typeof item === 'string' ? { id: item, label: item } : item;
}

function tabValue(tab: TabItem | RouteTabItem): string {
  return (isRouteTab(tab) ? tab.id || tab.href : tab.id) as string;
}

function iconOf(tab: TabItem | RouteTabItem) {
  const Icon = tab.icon;
  return Icon ? <Icon /> : undefined;
}

/**
 * The page header's navigation, drawn by the shared segmented control: links
 * to pages when the items have an `href`, a view switcher when they do not.
 */
export default function HeaderTabs({
  activeTab,
  ariaLabel,
  className,
  items,
  listClassName,
  onTabChange,
  tabs,
  testId,
}: TabsProps) {
  const entries = (items ?? tabs ?? []).map(normalize);
  const label = ariaLabel ?? 'Sections';

  if (entries.length > 0 && entries.every(isRouteTab)) {
    const options: SegmentedControlLinkOption[] = entries.map((tab) => ({
      badge: tab.badge,
      href: tab.href,
      icon: iconOf(tab),
      isDisabled: tab.isDisabled,
      label: tab.label,
      matchMode: tab.matchMode,
      matchPaths: tab.matchPaths,
      scroll: tab.scroll,
      value: tabValue(tab),
    }));
    const chosen = options.find(
      (option) =>
        !option.isDisabled &&
        (option.value === activeTab || option.href === activeTab),
    );
    const shared = {
      ariaLabel: label,
      className: cn(listClassName, className),
      options,
      testId,
    };
    return chosen ? (
      <SegmentedControl {...shared} type="link" value={chosen.value} />
    ) : (
      <SegmentedControl {...shared} type="route" />
    );
  }

  const options: SegmentedControlOption[] = entries.map((tab) => ({
    badge: tab.badge,
    icon: iconOf(tab),
    isDisabled: tab.isDisabled,
    label: tab.label,
    testId: 'testId' in tab ? tab.testId : undefined,
    value: tabValue(tab),
  }));
  const firstEnabled = options.find((option) => !option.isDisabled);
  const selected = options.find(
    (option) => !option.isDisabled && option.value === activeTab,
  );
  return (
    <SegmentedControl
      ariaLabel={label}
      className={cn(listClassName, className)}
      onValueChange={(value) => onTabChange?.(value)}
      options={options}
      testId={testId}
      value={(selected ?? firstEnabled)?.value}
    />
  );
}

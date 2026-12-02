'use client';

import type { MultiSelectDropdownTab } from '@genfeedai/props/ui/forms/button.props';
import { DropdownMenuSeparator } from '@ui/primitives/dropdown-menu';
import { SegmentedControl } from '@ui/primitives/segmented-control';

type MultiSelectTabBarProps = {
  tabs: MultiSelectDropdownTab[];
  activeTabOrDefault: string | undefined;
  setActiveTab: (tabId: string) => void;
};

export default function MultiSelectTabBar({
  tabs,
  activeTabOrDefault,
  setActiveTab,
}: MultiSelectTabBarProps) {
  return (
    <>
      <div className="flex items-center gap-2 px-3 py-2">
        <SegmentedControl
          ariaLabel="Option category"
          onValueChange={setActiveTab}
          options={tabs.map((tab) => ({
            label: tab.label,
            value: tab.id,
          }))}
          value={activeTabOrDefault}
        />
      </div>
      <DropdownMenuSeparator />
    </>
  );
}

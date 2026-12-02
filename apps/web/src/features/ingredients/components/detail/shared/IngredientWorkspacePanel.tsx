'use client';

import type { TabItem } from '@genfeedai/contracts/interfaces';
import { capitalize } from '@genfeedai/helpers/formatting/format/format.helper';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import type { ReactNode } from 'react';

interface IngredientWorkspacePanelProps {
  title: string;
  tabs: TabItem[];
  activeTab: string;
  onTabChange: (tabId: string) => void;
  children: ReactNode;
}

export default function IngredientWorkspacePanel({
  title,
  tabs,
  activeTab,
  onTabChange,
  children,
}: IngredientWorkspacePanelProps) {
  return (
    <section className="min-w-0">
      <div className="space-y-5">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">
            {title}
          </h2>
        </div>

        <SegmentedControl
          ariaLabel={title}
          onValueChange={onTabChange}
          options={tabs.map((tab) => {
            const Icon = tab.icon;
            return {
              badge: tab.badge,
              icon: Icon ? <Icon /> : undefined,
              isDisabled: tab.isDisabled,
              label: capitalize(tab.label),
              testId: tab.testId,
              value: tab.id,
            };
          })}
          value={activeTab}
        />
        <div className="space-y-5">{children}</div>
      </div>
    </section>
  );
}

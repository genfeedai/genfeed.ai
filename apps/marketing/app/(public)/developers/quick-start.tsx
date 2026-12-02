'use client';

import { QUICK_START_TABS } from '@data/developers.data';
import CommandBlock from '@public/agent-clients/agent-client-command-block';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import { Text } from '@ui/typography/text';
import { useState } from 'react';

export default function QuickStart(): React.ReactElement {
  const [activeId, setActiveId] = useState(QUICK_START_TABS[0].id);
  const tab =
    QUICK_START_TABS.find((candidate) => candidate.id === activeId) ??
    QUICK_START_TABS[0];

  return (
    <div className="overflow-hidden rounded-lg bg-card shadow-border-strong">
      <div className="border-b border-foreground/5 bg-background/90 p-2">
        <SegmentedControl
          ariaLabel="Quick start"
          isFullWidth
          onValueChange={setActiveId}
          options={QUICK_START_TABS.map((candidate) => ({
            label: candidate.label,
            value: candidate.id,
          }))}
          value={tab.id}
        />
      </div>
      <div className="flex flex-col gap-3 p-4">
        {tab.blocks.map((block) => (
          <CommandBlock
            key={block.label}
            label={block.label}
            value={block.value}
          />
        ))}
        {tab.response ? (
          <CommandBlock label={tab.response.label} value={tab.response.value} />
        ) : null}
        <Text as="p" className="text-sm text-foreground/70">
          <span className="font-semibold text-foreground">Returns. </span>
          {tab.returns}
        </Text>
      </div>
    </div>
  );
}

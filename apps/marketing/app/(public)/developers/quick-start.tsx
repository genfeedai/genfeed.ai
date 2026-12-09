'use client';

import { QUICK_START_TABS } from '@data/developers.data';
import { CardGap, CardPadding } from '@genfeedai/contracts';
import CommandBlock from '@public/agent-clients/agent-client-command-block';
import Card from '@ui/card/Card';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import { Text } from '@ui/typography/text';
import { useState } from 'react';

export default function QuickStart(): React.ReactElement {
  const [activeId, setActiveId] = useState(QUICK_START_TABS[0].id);
  const tab =
    QUICK_START_TABS.find((candidate) => candidate.id === activeId) ??
    QUICK_START_TABS[0];

  return (
    <Card
      className="overflow-hidden"
      gap={CardGap.NONE}
      padding={CardPadding.NONE}
    >
      <div className="border-b border-border bg-gray-100 p-2">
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
        <Text as="p" size="sm" color="muted">
          <span className="font-semibold text-foreground">Returns. </span>
          {tab.returns}
        </Text>
      </div>
    </Card>
  );
}

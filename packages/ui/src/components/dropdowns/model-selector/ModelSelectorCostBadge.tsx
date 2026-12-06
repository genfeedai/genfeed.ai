'use client';

import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { ModelSelectorCostBadgeProps } from '@genfeedai/props/ui/model-selector/model-selector.props';
import { getCostTierDisplay } from '@ui/dropdowns/model-selector/model-selector.utils';
import { memo } from 'react';

const ModelSelectorCostBadge = memo(function ModelSelectorCostBadge({
  costTier,
  costLabel,
}: ModelSelectorCostBadgeProps) {
  const display = getCostTierDisplay(costTier);
  if (!display) {
    return null;
  }

  const badgeClassName = cn(
    'shrink-0 rounded-full px-1.5 py-0.5 text-2xs font-semibold leading-none tabular-nums',
    display.colorClass,
  );

  if (costLabel) {
    return (
      <span
        aria-label={costLabel}
        className={badgeClassName}
        role="img"
        title={costLabel}
      >
        {display.symbol}
      </span>
    );
  }

  return <span className={badgeClassName}>{display.symbol}</span>;
});

export default ModelSelectorCostBadge;

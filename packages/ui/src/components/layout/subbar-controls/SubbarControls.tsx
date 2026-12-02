'use client';

import type { SubbarControlsProps } from '@props/layout/subbar-controls.props';
import PrimaryAction from '@ui/layout/primary-action/PrimaryAction';

/**
 * The controls cluster of a subbar. `AdminPageShell`, `ListPageLayout` and
 * the pages that render `Container` or `SectionTopbar` directly all put their
 * controls through this, so the order is owned in one place and a page cannot
 * reorder it: secondary actions, Filters, views, date range, primary action.
 * In the page header the primary action sits right of the title.
 */
export default function SubbarControls({
  secondaryActions,
  filters,
  views,
  dateRange,
  primaryAction,
}: SubbarControlsProps) {
  return (
    <>
      {secondaryActions}
      {filters}
      {views}
      {dateRange}
      {primaryAction ? <PrimaryAction>{primaryAction}</PrimaryAction> : null}
    </>
  );
}

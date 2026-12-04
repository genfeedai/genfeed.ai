'use client';

import type { SubbarControlsProps } from '@props/layout/subbar-controls.props';
import PrimaryAction from '@ui/layout/primary-action/PrimaryAction';
import SecondaryAction from '@ui/layout/secondary-action/SecondaryAction';

/**
 * The controls cluster of a subbar. `AdminPageShell`, `ListPageLayout` and
 * the pages that render `Container` or `SectionTopbar` directly all put their
 * controls through this, so the order is owned in one place and a page cannot
 * reorder it: secondary actions, Filters, views, date range, primary action.
 * In the page header the buttons (secondary actions, then the primary action)
 * sit right of the title, and Filters, views and the date range stay in the
 * full-width row under it.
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
      {secondaryActions ? (
        <SecondaryAction>{secondaryActions}</SecondaryAction>
      ) : null}
      {filters}
      {views}
      {dateRange}
      {primaryAction ? <PrimaryAction>{primaryAction}</PrimaryAction> : null}
    </>
  );
}

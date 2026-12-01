/** A rail item is a 32px square (`size-8`) and the rail stacks them with a 4px gap (`gap-1`). */
export const RAIL_ITEM_SIZE_PX = 32;
export const RAIL_ITEM_GAP_PX = 4;

/** Rail items that fit in `availableHeight` pixels. */
export function getRailSlotCount(availableHeight: number): number {
  return Math.max(
    0,
    Math.floor(
      (availableHeight + RAIL_ITEM_GAP_PX) /
        (RAIL_ITEM_SIZE_PX + RAIL_ITEM_GAP_PX),
    ),
  );
}

interface RailVisibleCountInput {
  /** Height of the rail's app area, minus anything above the items. Null until measured. */
  availableHeight: number | null;
  /** The More button is shown whatever the height: some apps already wait in it. */
  hasMoreItems: boolean;
  /** Apps with a slot on the rail. */
  total: number;
}

/**
 * How many rail apps to draw. When they all fit they all show; otherwise the
 * More button takes the last slot and the apps that do not fit wait in it, so
 * the rail never needs a scrollbar. Unmeasured (first render, or no layout)
 * shows everything.
 */
export function getRailVisibleCount({
  availableHeight,
  hasMoreItems,
  total,
}: RailVisibleCountInput): number {
  if (availableHeight === null || availableHeight <= 0) {
    return total;
  }
  const slots = getRailSlotCount(availableHeight);
  if (total <= slots && !hasMoreItems) {
    return total;
  }
  return Math.min(total, Math.max(0, slots - 1));
}

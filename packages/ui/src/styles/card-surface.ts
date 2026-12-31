import { CardVariant } from '@genfeedai/contracts';

/**
 * The chosen row or tile in a set: the selected fill and a mid-grey edge that
 * keeps 3:1 against the card in both themes. `primary` is the call to action
 * and reads as a white box in Dark, so it never marks a selection.
 */
export const SELECTED_SURFACE_CLASS = 'border-gray-700 bg-gray-300';

/**
 * Card chrome shared by `Card` (components) and primitives that paint a card
 * surface themselves (`EmptyState surface="card"`). Primitives build to dist
 * on their own and cannot import `Card`, so the classes live here once.
 */
export const CARD_SURFACE_BASE_CLASS = 'relative rounded-card';

export const CARD_SURFACE_VARIANT_CLASSES: Record<CardVariant, string> = {
  [CardVariant.DEFAULT]: 'shadow-border bg-card text-card-foreground',
  [CardVariant.BORDERED]: 'border border-border bg-card text-card-foreground',
  [CardVariant.INSET]: 'bg-tertiary text-card-foreground',
  [CardVariant.RAISED]:
    'border border-border bg-popover text-popover-foreground shadow-sm',
};

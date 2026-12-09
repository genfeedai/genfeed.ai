import { cva } from 'class-variance-authority';

/**
 * A column, not a block. Grid children already stretch to the row's height, so
 * a card whose body is shorter than its neighbour's used to leave the gap
 * *under* its last element — which is why three pricing columns with different
 * feature counts put their CTAs at three different heights. Laying the item out
 * as a flex column lets `mb-auto` on the body push a trailing CTA to the floor
 * of the card, where the eye expects to find it in every column.
 */
export const neuralGridItemVariants = cva('group flex flex-col', {
  defaultVariants: {
    align: 'left',
    padding: 'md',
  },
  variants: {
    align: {
      center: 'text-center',
      left: 'text-left',
    },
    // 48px of padding on each side of a 360px phone leaves a 216px column
    // for the copy; cards keep their desktop padding from `sm` up.
    padding: {
      lg: 'p-6 sm:p-12',
      md: 'p-6 sm:p-10',
      sm: 'p-6',
    },
  },
});

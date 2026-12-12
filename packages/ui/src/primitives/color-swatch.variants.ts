import { cva } from 'class-variance-authority';

export const colorSwatchVariants = cva('inline-block shrink-0', {
  defaultVariants: {
    isBordered: false,
    isRinged: false,
    shape: 'full',
    size: 'sm',
  },
  variants: {
    isBordered: {
      false: '',
      true: 'border border-border',
    },
    isRinged: {
      false: '',
      true: 'ring-2 ring-background',
    },
    shape: {
      full: 'rounded-full',
      rounded: 'rounded-sm',
    },
    // 8, 10, 12, 16, 20 and 24px.
    size: {
      '2xs': 'size-2',
      xs: 'size-2.5',
      sm: 'size-3',
      md: 'size-4',
      lg: 'size-5',
      xl: 'size-6',
    },
  },
});

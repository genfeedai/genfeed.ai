import { ComponentSize } from '@genfeedai/contracts';
import { cva } from 'class-variance-authority';

/**
 * CVA spinner variants; the rotating ring fills the box. `tone` maps to theme
 * tokens only; `current` (default) follows the surrounding text colour, so a
 * spinner inside a button matches its label.
 */
export const spinnerVariants = cva(
  'genfeed-spinner inline-flex shrink-0 items-center justify-center',
  {
    defaultVariants: {
      size: ComponentSize.MD,
      tone: 'current',
    },
    variants: {
      size: {
        '2xl': 'size-12',
        '3xl': 'size-16',
        [ComponentSize.LG]: 'size-6',
        [ComponentSize.MD]: 'size-5',
        [ComponentSize.SM]: 'size-4',
        [ComponentSize.XL]: 'size-8',
        [ComponentSize.XS]: 'size-3',
      },
      tone: {
        current: '',
        foreground: 'text-foreground',
        muted: 'text-muted-foreground',
        primary: 'text-primary',
      },
    },
  },
);

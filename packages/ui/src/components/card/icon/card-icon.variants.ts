import { cva } from 'class-variance-authority';

/**
 * The tinted tile around an icon or a short initial. `tone` paints the surface
 * and the content colour, `size` sets the box, its radius and the text size.
 */
export const cardIconVariants = cva(
  'flex shrink-0 items-center justify-center font-semibold',
  {
    compoundVariants: [
      { class: 'border-warning/20', isBordered: true, tone: 'warning' },
    ],
    defaultVariants: {
      isBordered: false,
      shape: 'rounded',
      size: 'lg',
      tone: 'neutral',
    },
    variants: {
      isBordered: {
        false: '',
        true: 'border border-border',
      },
      shape: {
        full: '',
        rounded: '',
      },
      size: {
        xs: 'size-6 text-2xs',
        sm: 'size-8 text-xs',
        md: 'size-9 text-xs',
        lg: 'size-10 text-sm',
        xl: 'size-12 text-sm',
        '2xl': 'size-16 text-base',
      },
      tone: {
        destructive: 'bg-destructive/10 text-destructive',
        info: 'bg-info/10 text-info',
        /** The high-contrast tile of a selected or current step. */
        inverse: 'bg-foreground text-background',
        muted: 'bg-muted text-muted-foreground',
        neutral: 'bg-tertiary text-foreground',
        primary: 'bg-primary/10 text-primary',
        /** A faint wash that sits on any surface. */
        subtle: 'bg-foreground/5 text-foreground/70',
        success: 'bg-success/10 text-success',
        warning: 'bg-warning/10 text-warning',
      },
    },
  },
);

/** Radius follows the box size; `full` overrides it. */
export const CARD_ICON_RADIUS = {
  xs: 'rounded-md',
  sm: 'rounded-md',
  md: 'rounded-md',
  lg: 'rounded-md',
  xl: 'rounded-xl',
  '2xl': 'rounded-md',
} as const;

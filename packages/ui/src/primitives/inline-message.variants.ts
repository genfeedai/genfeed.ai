import { cva } from 'class-variance-authority';

/**
 * Colour and type size of a one-line inline message. Call sites pick a `tone`
 * and `size`; they never colour or size the line with `className`.
 */
export const inlineMessageVariants = cva('', {
  defaultVariants: {
    size: 'sm',
    tone: 'default',
  },
  variants: {
    size: {
      sm: 'text-sm',
      xs: 'text-xs',
    },
    tone: {
      default: 'text-foreground',
      error: 'text-destructive',
      muted: 'text-muted-foreground',
      success: 'text-success',
      warning: 'text-warning',
    },
  },
});

import { cva } from 'class-variance-authority';

export const headingVariants = cva('font-semibold text-foreground', {
  defaultVariants: {
    size: 'lg',
  },
  variants: {
    size: {
      '2xl': 'text-2xl font-semibold',
      '3xl': 'text-3xl font-semibold',
      // Marketing hero headline: 36 / 60 / 72px. Leading carries the size
      // through every breakpoint, so the stock text-* line height never wins.
      display:
        'text-4xl leading-[1.02] tracking-tight text-balance sm:text-6xl lg:text-7xl',
      lg: 'text-lg',
      md: 'text-base',
      // Marketing section headline: 30 / 36 / 48px.
      section:
        'text-3xl leading-[1.08] tracking-tight text-balance sm:text-4xl lg:text-5xl',
      sm: 'text-sm',
      xl: 'text-xl',
    },
  },
});

import { cva } from 'class-variance-authority';

export const textVariants = cva('', {
  defaultVariants: {
    color: 'default',
    size: 'base',
    weight: 'normal',
  },
  variants: {
    color: {
      default: 'text-foreground',
      destructive: 'text-destructive',
      'gray-800': 'text-gray-800',
      inherit: 'text-inherit',
      muted: 'text-muted-foreground',
      primary: 'text-primary',
      'subtle-50': 'text-foreground/50',
      'subtle-60': 'text-foreground/60',
      'subtle-70': 'text-foreground/70',
      success: 'text-success',
      warning: 'text-warning',
    },
    size: {
      '2xs': 'text-2xs',
      base: 'text-base',
      lg: 'text-lg',
      md: 'text-md',
      sm: 'text-sm',
      xl: 'text-xl',
      xs: 'text-xs',
    },
    /**
     * Text roles. A role carries its own size, colour and weight, so `Text`
     * drops the color/size/weight defaults when one is set; an explicit
     * `color`, `size` or `weight` prop still overrides the role.
     */
    variant: {
      body: '',
      eyebrow:
        'text-2xs font-medium uppercase tracking-label text-muted-foreground',
      lede: 'text-base leading-7 text-muted-foreground text-pretty md:text-lg',
      meta: 'text-xs leading-4 text-gray-800',
    },
    weight: {
      medium: 'font-medium',
      normal: 'font-normal',
      semibold: 'font-semibold',
    },
  },
});

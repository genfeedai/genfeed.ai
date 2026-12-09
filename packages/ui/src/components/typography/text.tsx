import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { VariantProps } from 'class-variance-authority';
import type { ElementType, HTMLAttributes, Ref } from 'react';
import { textVariants } from './text.variants';

type TextVariant = NonNullable<VariantProps<typeof textVariants>['variant']>;

const textElementMap: Partial<Record<TextVariant, ElementType>> = {
  lede: 'p',
};

export interface TextProps
  extends Omit<HTMLAttributes<HTMLElement>, 'color'>,
    VariantProps<typeof textVariants> {
  /** HTML element to render. Defaults to `p` for `lede`, otherwise `span`. */
  as?: ElementType;
  ref?: Ref<HTMLElement>;
}

function Text({
  ref,
  as,
  className,
  color,
  size,
  variant,
  weight,
  ...props
}: TextProps) {
  const isRole = variant != null && variant !== 'body';
  const Component =
    as ?? (variant ? textElementMap[variant] : undefined) ?? 'span';

  // A role replaces the color/size/weight defaults; explicit props come after
  // it so they still win.
  const variantClassName = isRole
    ? cn(
        textVariants({ color: null, size: null, variant, weight: null }),
        textVariants({
          color: color ?? null,
          size: size ?? null,
          weight: weight ?? null,
        }),
      )
    : textVariants({ color, size, weight });

  return (
    <Component
      className={cn(variantClassName, className)}
      ref={ref}
      {...props}
    />
  );
}
Text.displayName = 'Text';

export { Text };

import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { VariantProps } from 'class-variance-authority';
import type { ComponentPropsWithRef } from 'react';
import { colorSwatchVariants } from './color-swatch.variants';

type ColorSwatchVariantProps = VariantProps<typeof colorSwatchVariants>;

export type ColorSwatchSize = NonNullable<ColorSwatchVariantProps['size']>;
export type ColorSwatchShape = NonNullable<ColorSwatchVariantProps['shape']>;

export interface ColorSwatchProps
  extends Omit<ComponentPropsWithRef<'span'>, 'color'> {
  /** Any CSS colour. */
  color: string;
  isBordered?: boolean;
  /** Rings the swatch in the surface colour, to lift a chart marker off its line. */
  isRinged?: boolean;
  shape?: ColorSwatchShape;
  size?: ColorSwatchSize;
}

/**
 * A dot or chip filled with a colour the data carries: a legend key, a brand
 * colour. It is decorative unless it is given an `aria-label`.
 */
function ColorSwatch({
  className,
  color,
  isBordered,
  isRinged,
  shape,
  size,
  style,
  ...props
}: ColorSwatchProps) {
  const isNamed = Boolean(props['aria-label']);

  return (
    <span
      aria-hidden={isNamed ? undefined : true}
      role={isNamed ? 'img' : undefined}
      className={cn(
        colorSwatchVariants({ isBordered, isRinged, shape, size }),
        className,
      )}
      style={{ ...style, backgroundColor: color }}
      {...props}
    />
  );
}

ColorSwatch.displayName = 'ColorSwatch';

export { ColorSwatch };

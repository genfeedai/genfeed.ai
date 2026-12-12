'use client';

import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { focusRingClassName } from '@ui/primitives/focus-ring';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { Radio, RadioGroup } from '@ui-sdk/react/radio';
import type { ColorSwatchShape, ColorSwatchSize } from './color-swatch';
import { colorSwatchVariants } from './color-swatch.variants';

export interface SwatchOption {
  /** Accessible name; defaults to the colour itself. */
  label?: string;
  tooltip?: string;
  value: string;
}

export interface SwatchPickerProps {
  'aria-label': string;
  className?: string;
  colors: readonly (string | SwatchOption)[];
  isDisabled?: boolean;
  onChange: (value: string) => void;
  shape?: ColorSwatchShape;
  size?: Extract<ColorSwatchSize, 'lg' | 'xl'>;
  /** Matched against `colors` without regard to case. */
  value?: string | null;
}

function toOption(color: string | SwatchOption): SwatchOption {
  return typeof color === 'string' ? { value: color } : color;
}

/** A row of colours that keeps one value, with the semantics of radios. */
function SwatchPicker({
  'aria-label': ariaLabel,
  className,
  colors,
  isDisabled,
  onChange,
  shape = 'full',
  size = 'lg',
  value,
}: SwatchPickerProps) {
  const options = colors.map(toOption);
  const current = value?.toLowerCase();
  const selected =
    options.find((option) => option.value.toLowerCase() === current)?.value ??
    '';

  return (
    <RadioGroup
      aria-label={ariaLabel}
      className={cn('flex flex-wrap items-center gap-1.5', className)}
      disabled={isDisabled}
      onValueChange={(next) => {
        if (next) {
          onChange(next);
        }
      }}
      value={selected}
    >
      {options.map((option) => (
        <SimpleTooltip key={option.value} label={option.tooltip}>
          <Radio
            aria-label={option.label ?? option.value}
            className={cn(
              colorSwatchVariants({ shape, size }),
              'cursor-pointer p-0 ring-offset-1 ring-offset-background transition-shadow',
              shape === 'rounded' && 'border border-border-strong',
              option.value === selected
                ? 'ring-2 ring-foreground'
                : 'ring-foreground/40 hover:ring-2',
              'data-disabled:cursor-not-allowed data-disabled:opacity-50',
              focusRingClassName,
            )}
            style={{ backgroundColor: option.value }}
            value={option.value}
          />
        </SimpleTooltip>
      ))}
    </RadioGroup>
  );
}

SwatchPicker.displayName = 'SwatchPicker';

export { SwatchPicker };

import { cn } from '@genfeedai/helpers';
import type { ChangeEvent, ReactElement } from 'react';
import { Slider } from './slider';

export interface RangeFieldProps {
  name?: string;
  label?: string;
  min?: number;
  max?: number;
  step?: number;
  value?: number;
  className?: string;
  isDisabled?: boolean;
  isRequired?: boolean;
  showValue?: boolean;
  showLabels?: boolean;
  minLabel?: string;
  maxLabel?: string;
  onChange?: (event: ChangeEvent<HTMLInputElement>) => void;
}

export default function RangeField({
  name = '',
  label,
  value = 0,
  min = 0,
  max = 100,
  step = 1,
  className = '',
  isDisabled = false,
  isRequired = false,
  showValue = true,
  showLabels = false,
  minLabel,
  maxLabel,
  onChange = () => {},
}: RangeFieldProps): ReactElement {
  const handleValueChange = (values: number[]) => {
    const newValue = values[0];

    onChange({
      currentTarget: { name, value: String(newValue) },
      target: { name, value: String(newValue) },
    } as unknown as ChangeEvent<HTMLInputElement>);
  };

  return (
    <div className="w-full">
      {label && (
        <label className="mb-1 flex items-center justify-between text-sm font-medium">
          <span>
            {label}
            {isRequired && <span className="text-destructive ml-1">*</span>}
          </span>
          {showValue && <span className="text-foreground/70">{value}</span>}
        </label>
      )}

      <div className="relative">
        <Slider
          value={[value]}
          min={min}
          max={max}
          step={step}
          disabled={isDisabled}
          onValueChange={handleValueChange}
          className={cn('w-full', className)}
        />

        {showLabels && (
          <div className="mt-1 flex justify-between text-xs">
            <span className="text-foreground/60">{minLabel || min}</span>
            <span className="text-foreground/60">{maxLabel || max}</span>
          </div>
        )}
      </div>
    </div>
  );
}

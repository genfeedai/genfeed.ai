import { cn } from '@genfeedai/helpers';
import { focusRingClassName } from '@ui/primitives/focus-ring';
import {
  Checkbox as CheckboxControl,
  CheckboxIndicator,
  type CheckedState,
} from '@ui-sdk/react/checkbox';
import { Check, Minus } from 'lucide-react';
import type {
  ChangeEvent,
  ComponentPropsWithoutRef,
  ReactElement,
  ReactNode,
  Ref,
} from 'react';
import { assignRef } from './assign-ref';

type CheckboxBaseProps = Omit<
  ComponentPropsWithoutRef<typeof CheckboxControl>,
  'disabled' | 'name' | 'onChange' | 'onCheckedChange' | 'required'
>;

export interface CheckboxProps extends CheckboxBaseProps {
  disabled?: boolean;
  isChecked?: boolean;
  isDisabled?: boolean;
  isRequired?: boolean;
  label?: ReactNode;
  name?: string;
  onChange?: (event: ChangeEvent<HTMLInputElement>) => void;
  onCheckedChange?: (checked: CheckedState) => void;
  ref?: Ref<HTMLButtonElement>;
  required?: boolean;
}

function Checkbox({
  checked,
  className,
  isChecked,
  isDisabled,
  isRequired,
  label,
  name,
  onBlur,
  onChange,
  onCheckedChange,
  disabled,
  ref,
  required,
  ...props
}: CheckboxProps): ReactElement {
  const resolvedChecked = checked ?? isChecked;

  const checkbox = (
    <CheckboxControl
      {...props}
      ref={(element) => assignRef(ref, element)}
      checked={resolvedChecked}
      className={cn(
        'peer inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm border border-border bg-transparent text-primary-foreground shadow-sm transition-colors',
        'data-checked:border-primary data-checked:bg-primary data-indeterminate:border-primary data-indeterminate:bg-primary',
        'not-data-checked:not-data-indeterminate:hover:bg-hover data-disabled:cursor-not-allowed data-disabled:opacity-50',
        focusRingClassName,
        className,
      )}
      disabled={isDisabled ?? disabled}
      name={name}
      onBlur={onBlur}
      onCheckedChange={(nextChecked) => {
        const isCheckedValue = nextChecked === true;
        onCheckedChange?.(nextChecked);

        if (onChange) {
          onChange({
            target: { checked: isCheckedValue, name },
          } as ChangeEvent<HTMLInputElement>);
        }
      }}
      required={isRequired ?? required}
    >
      <CheckboxIndicator className="flex items-center justify-center text-current">
        {(state) =>
          state.indeterminate ? (
            <Minus aria-hidden="true" size={12} strokeWidth={3} />
          ) : (
            <Check aria-hidden="true" size={12} strokeWidth={3} />
          )
        }
      </CheckboxIndicator>
    </CheckboxControl>
  );

  if (!label) {
    return checkbox;
  }

  return (
    <label className="flex cursor-pointer items-center gap-2">
      {checkbox}
      <span className={cn(isDisabled && 'opacity-50')}>{label}</span>
    </label>
  );
}

Checkbox.displayName = 'Checkbox';

export { Checkbox };

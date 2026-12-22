import type { ReactElement } from 'react';
import {
  type Control,
  type FieldValues,
  type Path,
  useController,
} from 'react-hook-form';
import { assignRef } from './assign-ref';
import { Checkbox, type CheckboxProps } from './checkbox';

export type FormCheckboxProps<T extends FieldValues = FieldValues> = Omit<
  CheckboxProps,
  'checked' | 'name'
> & {
  control: Control<T>;
  name: Path<T>;
};

/** A `Checkbox` bound to a boolean react-hook-form field. */
export function FormCheckbox<T extends FieldValues = FieldValues>({
  control,
  name,
  onBlur,
  onCheckedChange,
  ref,
  ...props
}: FormCheckboxProps<T>): ReactElement {
  const { field } = useController({ control, name });

  return (
    <Checkbox
      {...props}
      checked={field.value === true}
      name={name}
      onBlur={(event) => {
        field.onBlur();
        onBlur?.(event);
      }}
      onCheckedChange={(nextChecked) => {
        field.onChange(nextChecked === true);
        onCheckedChange?.(nextChecked);
      }}
      ref={(element) => {
        assignRef(ref, element);
        field.ref(element);
      }}
    />
  );
}

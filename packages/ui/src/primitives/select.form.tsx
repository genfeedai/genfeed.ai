import type { ReactElement } from 'react';
import {
  type Control,
  type FieldValues,
  type Path,
  useController,
} from 'react-hook-form';
import { SelectField, type SelectFieldProps } from './select';

export type FormSelectFieldProps<T extends FieldValues = FieldValues> = Omit<
  SelectFieldProps,
  'inputRef' | 'name' | 'onBlur' | 'value'
> & {
  control: Control<T>;
  /** A select may also hold a field that the schema of the form does not list. */
  name: Path<T> | string;
};

/** A `SelectField` bound to a react-hook-form field. */
export function FormSelectField<T extends FieldValues = FieldValues>({
  control,
  name,
  onChange,
  ...props
}: FormSelectFieldProps<T>): ReactElement {
  const { field } = useController({ control, name: name as Path<T> });

  return (
    <SelectField
      {...props}
      inputRef={field.ref}
      name={field.name}
      onBlur={field.onBlur}
      onChange={(event) => {
        field.onChange(event.target.value);
        onChange?.(event);
      }}
      value={field.value != null ? String(field.value) : undefined}
    />
  );
}

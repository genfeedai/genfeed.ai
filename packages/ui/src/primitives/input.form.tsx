import type { ReactElement } from 'react';
import {
  type Control,
  type FieldValues,
  type Path,
  useController,
} from 'react-hook-form';
import { Input, type InputProps } from './input';

export type FormInputProps<T extends FieldValues = FieldValues> = Omit<
  InputProps,
  'name'
> & {
  control: Control<T>;
  name: Path<T>;
};

/** Turns a react-hook-form field into the value, blur and change of an input. */
export function useFormInputProps<T extends FieldValues = FieldValues>({
  control,
  isChecked,
  name,
  onBlur,
  onChange,
  type,
  value,
  ...props
}: FormInputProps<T>): InputProps {
  const { field } = useController({ control, name });
  const isCheckable = type === 'checkbox' || type === 'radio';

  return {
    ...props,
    isChecked: isCheckable ? (isChecked ?? Boolean(field.value)) : undefined,
    name: field.name,
    onBlur: (event) => {
      field.onBlur();
      onBlur?.(event);
    },
    onChange: (event) => {
      field.onChange(event);
      onChange?.(event);
    },
    type,
    value: isCheckable ? value : (field.value ?? value ?? ''),
  };
}

/** An `Input` bound to a react-hook-form field. */
export function FormInput<T extends FieldValues = FieldValues>(
  props: FormInputProps<T>,
): ReactElement {
  const inputProps = useFormInputProps(props);

  return <Input {...inputProps} />;
}

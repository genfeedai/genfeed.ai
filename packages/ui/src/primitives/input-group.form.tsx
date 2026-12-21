import type { ReactElement } from 'react';
import type { FieldValues } from 'react-hook-form';
import { type FormInputProps, useFormInputProps } from './input.form';
import { InputGroupInput } from './input-group';

/** The text segment of an `InputGroup`, bound to a react-hook-form field. */
export function FormInputGroupInput<T extends FieldValues = FieldValues>(
  props: FormInputProps<T>,
): ReactElement {
  const inputProps = useFormInputProps(props);

  return <InputGroupInput {...inputProps} />;
}

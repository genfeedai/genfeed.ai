import {
  hasFormErrors,
  parseFormErrors,
} from '@genfeedai/helpers/ui/form-error/form-error.helper';
import { Alert } from '@ui/primitives/alert';
import type { FieldErrors, FieldValues } from 'react-hook-form';

export interface ModalFormErrorsProps<TFieldValues extends FieldValues> {
  errors: FieldErrors<TFieldValues>;
}

/**
 * The validation summary above a modal form: one destructive alert listing
 * every field error as `field: message`. Renders nothing while the form is
 * valid.
 */
export default function ModalFormErrors<TFieldValues extends FieldValues>({
  errors,
}: ModalFormErrorsProps<TFieldValues>) {
  if (!hasFormErrors(errors)) {
    return null;
  }

  return (
    <Alert variant="destructive">
      <ul className="space-y-1">
        {parseFormErrors(errors).map((error) => (
          <li key={error}>{error}</li>
        ))}
      </ul>
    </Alert>
  );
}

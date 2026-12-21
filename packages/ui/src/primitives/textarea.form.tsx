import { type ReactElement, useMemo, useRef } from 'react';
import {
  type Control,
  type FieldValues,
  type Path,
  useController,
} from 'react-hook-form';
import { assignRef } from './assign-ref';
import {
  type TextareaProps,
  TextareaView,
  useKeptCursor,
  useTextareaSizing,
} from './textarea';

export type FormTextareaProps<T extends FieldValues = FieldValues> = Omit<
  TextareaProps,
  'defaultValue' | 'name' | 'value'
> & {
  control: Control<T>;
  name: Path<T>;
};

/**
 * A `Textarea` bound to a react-hook-form field. A value set from outside (an
 * AI rewrite, a form reset) keeps the cursor where it was.
 */
export function FormTextarea<T extends FieldValues = FieldValues>({
  control,
  maxHeight = 256,
  name,
  onBlur,
  onChange,
  ref,
  textareaRef,
  ...props
}: FormTextareaProps<T>): ReactElement {
  const { field } = useController({ control, name });
  const currentValue = typeof field.value === 'string' ? field.value : '';

  const fallbackRef = useRef<HTMLTextAreaElement | null>(null);
  const stableTextareaRef = useMemo(
    () => textareaRef || fallbackRef,
    [textareaRef],
  );
  const adjustHeight = useTextareaSizing(stableTextareaRef, maxHeight);
  const markTyped = useKeptCursor(
    stableTextareaRef,
    currentValue,
    adjustHeight,
  );

  return (
    <TextareaView
      {...props}
      elementRef={(element) => {
        assignRef(ref, element);
        assignRef(stableTextareaRef, element);
        field.ref(element);
      }}
      name={field.name}
      onBlur={(event) => {
        field.onBlur();
        onBlur?.(event);
      }}
      onChange={(event) => {
        markTyped();
        field.onChange(event);
        onChange?.(event);
        adjustHeight();
      }}
      value={currentValue}
    />
  );
}

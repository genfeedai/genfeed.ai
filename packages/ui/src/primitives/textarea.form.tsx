import { type ReactElement, useEffect, useMemo, useRef } from 'react';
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
  const isUserInputRef = useRef(false);
  const previousValueRef = useRef(currentValue);
  const adjustHeight = useTextareaSizing(stableTextareaRef, maxHeight);

  // use-effect-audit: ignore drives a DOM element or browser API
  useEffect(() => {
    const previousValue = previousValueRef.current;
    const textarea = stableTextareaRef.current;

    if (
      !textarea ||
      currentValue === previousValue ||
      isUserInputRef.current ||
      previousValue === ''
    ) {
      previousValueRef.current = currentValue;
      return;
    }

    const cursorPosition = textarea.selectionStart;
    const selectionEnd = textarea.selectionEnd;

    if (textarea.value !== currentValue) {
      const savedCursorPos = cursorPosition;
      const savedSelectionEnd = selectionEnd;

      requestAnimationFrame(() => {
        const element = stableTextareaRef.current;

        if (!element) {
          return;
        }

        if (element.value !== currentValue) {
          element.value = currentValue;
          adjustHeight();
        }

        const maxPos = currentValue.length;
        element.setSelectionRange(
          Math.min(savedCursorPos, maxPos),
          Math.min(savedSelectionEnd, maxPos),
        );
      });
    }

    previousValueRef.current = currentValue;
  }, [adjustHeight, currentValue, stableTextareaRef]);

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
        isUserInputRef.current = true;
        field.onChange(event);
        onChange?.(event);
        adjustHeight();
        setTimeout(() => {
          isUserInputRef.current = false;
        }, 0);
      }}
      value={currentValue}
    />
  );
}

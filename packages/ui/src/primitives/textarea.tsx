import { cn } from '@genfeedai/helpers';
import { Textarea as TextareaControl } from '@ui-sdk/react/textarea';
import {
  type ChangeEvent,
  type FocusEvent,
  type KeyboardEvent,
  type ReactElement,
  type Ref,
  type RefObject,
  type TextareaHTMLAttributes,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import { assignRef } from './assign-ref';
import {
  type FieldControlSize,
  fieldControlBareClassName,
  fieldControlSizeClassNames,
  fieldFocusClassName,
} from './field-control';

export interface TextareaProps
  extends Omit<
    TextareaHTMLAttributes<HTMLTextAreaElement>,
    | 'defaultValue'
    | 'disabled'
    | 'name'
    | 'onBlur'
    | 'onChange'
    | 'onSubmit'
    | 'readOnly'
    | 'required'
    | 'rows'
    | 'value'
  > {
  defaultValue?: string | number | readonly string[];
  disabled?: boolean;
  hasError?: boolean;
  isDisabled?: boolean;
  isReadOnly?: boolean;
  isRequired?: boolean;
  maxHeight?: number;
  name?: string;
  onBlur?: (event: FocusEvent<HTMLTextAreaElement>) => void;
  onChange?: (event: ChangeEvent<HTMLTextAreaElement>) => void;
  onFocus?: (event: FocusEvent<HTMLTextAreaElement>) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  ref?: Ref<HTMLTextAreaElement>;
  required?: boolean;
  rows?: number;
  size?: Exclude<FieldControlSize, 'lg' | 'touch'>;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  value?: string | number | readonly string[];
  /** `bare` drops the chrome for a field inside a shell that draws it. */
  variant?: 'default' | 'bare';
}

interface TextareaViewProps
  extends Omit<
    TextareaProps,
    'defaultValue' | 'maxHeight' | 'ref' | 'textareaRef' | 'value'
  > {
  defaultValue?: string;
  elementRef: (element: HTMLTextAreaElement | null) => void;
  value: string;
}

/** ui-sdk keeps the text as a string; a number or a list reads as its text. */
function toText(
  value: string | number | readonly string[] | undefined,
): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  return typeof value === 'object' ? value.join(',') : String(value);
}

const textareaClassName = `flex min-h-[80px] w-full rounded-md border border-border bg-tertiary px-3 py-2 text-base md:text-sm text-foreground placeholder:text-gray-800 ${fieldFocusClassName} disabled:cursor-not-allowed disabled:opacity-50 font-[inherit] min-h-textarea h-auto resize-y`;

export function useTextareaSizing(
  textareaRef: RefObject<HTMLTextAreaElement | null>,
  maxHeight: number,
) {
  return useCallback(() => {
    const ref = textareaRef.current;

    if (!ref) {
      return;
    }

    Object.assign(ref.style, { height: 'auto' });

    if (maxHeight > 0 && ref.scrollHeight > maxHeight) {
      Object.assign(ref.style, {
        height: `${maxHeight}px`,
        overflowY: 'auto',
      });
      return;
    }

    Object.assign(ref.style, {
      height: `${ref.scrollHeight}px`,
      overflowY: 'hidden',
    });
  }, [maxHeight, textareaRef]);
}

/**
 * Keeps the cursor where it was when the text is set from outside (an AI
 * rewrite, a form reset). Call the returned function for each typed change.
 */
export function useKeptCursor(
  textareaRef: RefObject<HTMLTextAreaElement | null>,
  currentValue: string,
  adjustHeight: () => void,
): () => void {
  const isUserInputRef = useRef(false);
  const previousValueRef = useRef(currentValue);

  // use-effect-audit: ignore drives a DOM element or browser API
  useEffect(() => {
    const previousValue = previousValueRef.current;
    const textarea = textareaRef.current;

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
      requestAnimationFrame(() => {
        const element = textareaRef.current;

        if (!element) {
          return;
        }

        if (element.value !== currentValue) {
          element.value = currentValue;
          adjustHeight();
        }

        const maxPos = currentValue.length;
        element.setSelectionRange(
          Math.min(cursorPosition, maxPos),
          Math.min(selectionEnd, maxPos),
        );
      });
    }

    previousValueRef.current = currentValue;
  }, [adjustHeight, currentValue, textareaRef]);

  return useCallback(() => {
    isUserInputRef.current = true;
    setTimeout(() => {
      isUserInputRef.current = false;
    }, 0);
  }, []);
}

/** The field itself; `Textarea` and `FormTextarea` own its ref and value. */
export function TextareaView({
  className,
  disabled,
  elementRef,
  hasError = false,
  isDisabled,
  isReadOnly,
  isRequired,
  required,
  rows = 1,
  size = 'md',
  variant = 'default',
  ...props
}: TextareaViewProps): ReactElement {
  return (
    <TextareaControl
      {...props}
      className={cn(
        textareaClassName,
        fieldControlSizeClassNames[size],
        variant === 'bare' && fieldControlBareClassName,
        hasError && 'border-destructive focus-visible:border-destructive',
        className,
      )}
      disabled={isDisabled ?? disabled}
      readOnly={isReadOnly}
      ref={elementRef}
      required={isRequired ?? required}
      rows={rows}
    />
  );
}

function Textarea({
  defaultValue,
  maxHeight = 256,
  onChange,
  ref,
  textareaRef,
  value,
  ...props
}: TextareaProps): ReactElement {
  const fallbackRef = useRef<HTMLTextAreaElement | null>(null);
  const stableTextareaRef = useMemo(
    () => textareaRef || fallbackRef,
    [textareaRef],
  );
  const adjustHeight = useTextareaSizing(stableTextareaRef, maxHeight);

  // use-effect-audit: ignore drives a DOM element or browser API
  useEffect(() => {
    adjustHeight();
  }, [adjustHeight]);

  return (
    <TextareaView
      {...props}
      defaultValue={toText(defaultValue)}
      elementRef={(element) => {
        assignRef(ref, element);
        assignRef(stableTextareaRef, element);
      }}
      onChange={(event) => {
        onChange?.(event);
        adjustHeight();
      }}
      value={toText(value) ?? ''}
    />
  );
}

Textarea.displayName = 'Textarea';

export { Textarea };

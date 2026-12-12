import { cn } from '@genfeedai/helpers';
import {
  cloneElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
  useId,
} from 'react';
import { InlineMessage } from './inline-message';
import { Label } from './label';

export interface FieldElementProps {
  id: string;
  'aria-invalid'?: string;
  'aria-describedby'?: string;
  hasError?: boolean;
}

export interface FieldProps {
  children?: ReactNode;
  className?: string;
  description?: string;
  error?: string;
  helpText?: string;
  htmlFor?: string;
  isRequired?: boolean;
  label?: ReactNode;
}

export default function Field({
  children,
  className = '',
  description,
  error,
  helpText,
  htmlFor,
  isRequired = false,
  label,
}: FieldProps) {
  const generatedId = useId();
  const id = htmlFor || generatedId;
  const helpTextId = helpText ? `${id}-help` : undefined;
  const descriptionId = description ? `${id}-description` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [helpTextId, descriptionId, errorId]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={cn('flex w-full flex-col gap-1.5', className)}>
      {label ? (
        <Label htmlFor={id}>
          {label}
          {isRequired ? <span className="ml-1 text-destructive">*</span> : null}
        </Label>
      ) : null}

      {isValidElement(children)
        ? cloneElement(children as ReactElement<FieldElementProps>, {
            'aria-describedby': describedBy || undefined,
            'aria-invalid': error ? 'true' : 'false',
            id,
            ...(typeof (children as ReactElement).type !== 'string' && {
              hasError: !!error,
            }),
          })
        : children}

      {helpText ? (
        <InlineMessage id={helpTextId} tone="muted" role="none">
          {helpText}
        </InlineMessage>
      ) : null}

      {description ? (
        <InlineMessage id={descriptionId} tone="muted" role="none">
          {description}
        </InlineMessage>
      ) : null}

      {error ? (
        <InlineMessage id={errorId} tone="error">
          {error}
        </InlineMessage>
      ) : null}
    </div>
  );
}

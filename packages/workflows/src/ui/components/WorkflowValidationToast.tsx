'use client';

import { toast } from '@genfeedai/ui/primitives/toaster';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef } from 'react';
import { useExecutionStore } from '../stores/execution';

const VALIDATION_TOAST_ID = 'workflow-validation-errors';
const MAX_VISIBLE_VALIDATION_ERRORS = 5;

function ValidationErrorList({ messages }: { messages: string[] }) {
  const translate = useTranslations('pages.workflows.canvasControls');
  return (
    <ul className="space-y-1">
      {messages.slice(0, MAX_VISIBLE_VALIDATION_ERRORS).map((message) => (
        <li key={message}>{message}</li>
      ))}
      {messages.length > MAX_VISIBLE_VALIDATION_ERRORS && (
        <li>
          {translate('moreErrors', {
            count: messages.length - MAX_VISIBLE_VALIDATION_ERRORS,
          })}
        </li>
      )}
    </ul>
  );
}

/**
 * Surfaces workflow validation failures through the shared toaster. The toast
 * stays until dismissed; dismissing it clears the validation errors. Sonner also
 * calls `onDismiss` for programmatic dismissal, so unmounting the editor must
 * not clear the errors: the guard ref skips `onClear` once the hook is gone.
 */
function useValidationErrorToast(
  title: string,
  messages: string[],
  onClear: () => void,
): void {
  const isMountedRef = useRef(true);

  // use-effect-audit: ignore tracks mount state and dismisses the toast on unmount
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      toast.dismiss(VALIDATION_TOAST_ID);
    };
  }, []);

  // use-effect-audit: ignore shows and dismisses a toast in the toast service
  useEffect(() => {
    if (messages.length === 0) {
      toast.dismiss(VALIDATION_TOAST_ID);
      return;
    }

    toast.error(title, {
      description: <ValidationErrorList messages={messages} />,
      duration: Number.POSITIVE_INFINITY,
      id: VALIDATION_TOAST_ID,
      onDismiss: () => {
        if (isMountedRef.current) {
          onClear();
        }
      },
    });
  }, [messages, onClear, title]);
}

/** Names what stops the open workflow from running. Renders nothing itself. */
export function WorkflowValidationToast() {
  const translate = useTranslations('pages.workflows.canvasControls');
  const validationErrors = useExecutionStore((state) => state.validationErrors);
  const clearValidationErrors = useExecutionStore(
    (state) => state.clearValidationErrors,
  );
  const messages = useMemo(
    () => [
      ...new Set(validationErrors?.errors.map((error) => error.message) ?? []),
    ],
    [validationErrors],
  );

  useValidationErrorToast(
    translate('cannotRun'),
    messages,
    clearValidationErrors,
  );

  return null;
}

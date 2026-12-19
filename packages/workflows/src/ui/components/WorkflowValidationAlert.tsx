'use client';

import {
  Alert,
  AlertDescription,
  AlertTitle,
} from '@genfeedai/ui/primitives/alert';
import { useTranslations } from 'next-intl';
import { useExecutionStore } from '../stores/execution';

const MAX_VISIBLE_VALIDATION_ERRORS = 5;

/** Names what stops the open workflow from running, until it is dismissed. */
export function WorkflowValidationAlert() {
  const translate = useTranslations('pages.workflows.canvasControls');
  const validationErrors = useExecutionStore((state) => state.validationErrors);
  const clearValidationErrors = useExecutionStore(
    (state) => state.clearValidationErrors,
  );
  const messages = [
    ...new Set(validationErrors?.errors.map((error) => error.message) ?? []),
  ];

  if (messages.length === 0) {
    return null;
  }

  return (
    <Alert
      className="shrink-0"
      closeLabel={translate('dismissErrors')}
      onClose={clearValidationErrors}
      size="sm"
      variant="destructive"
    >
      <AlertTitle>{translate('cannotRun')}</AlertTitle>
      <AlertDescription>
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
      </AlertDescription>
    </Alert>
  );
}

import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import { useTranslations } from 'next-intl';
import type { ExecutionFailureNoticeProps } from '@/features/workflows/props/execution-detail.props';

/** Says where the run stopped and what to do about it. */
export default function ExecutionFailureNotice({
  completedSteps,
  isResumable,
  message,
  stepName,
}: ExecutionFailureNoticeProps) {
  const translate = useTranslations('common.automation.workflows.runDetail');
  // Resumable without a failed step: the steps are done, so a resume only
  // checks what they saved.
  const resumableKey = stepName ? 'stepsFinishedResumable' : 'stepsVerifiable';

  return (
    <Alert variant="destructive">
      <AlertTitle>
        {stepName
          ? translate('stoppedAt', { step: stepName })
          : translate('failed')}
      </AlertTitle>
      <AlertDescription className="space-y-2">
        <p>{message}</p>
        {completedSteps > 0 ? (
          <p>
            {translate(isResumable ? resumableKey : 'stepsFinished', {
              count: completedSteps,
            })}
          </p>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

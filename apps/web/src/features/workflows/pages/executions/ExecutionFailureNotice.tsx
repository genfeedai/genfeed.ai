import { Pre } from '@genfeedai/ui';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@ui/primitives/collapsible';
import { useTranslations } from 'next-intl';
import type { ExecutionFailureNoticeProps } from '@/features/workflows/props/execution-detail.props';

const INLINE_ERROR_MAX_LENGTH = 200;

/** Says where the run stopped first; raw engine errors stay one click away. */
export default function ExecutionFailureNotice({
  completedSteps,
  error,
  isResumable,
  stepName,
}: ExecutionFailureNoticeProps) {
  const translate = useTranslations('common.automation.workflows.runDetail');
  const message = error?.trim();
  const isInline =
    message !== undefined &&
    message.length <= INLINE_ERROR_MAX_LENGTH &&
    !message.includes('\n');

  return (
    <Alert variant="destructive">
      <AlertTitle>
        {stepName
          ? translate('stoppedAt', { step: stepName })
          : translate('failed')}
      </AlertTitle>
      <AlertDescription className="space-y-2">
        {message && isInline ? <p>{message}</p> : null}
        {completedSteps > 0 ? (
          <p>
            {translate(
              isResumable ? 'stepsFinishedResumable' : 'stepsFinished',
              { count: completedSteps },
            )}
          </p>
        ) : null}
        {message && !isInline ? (
          <Collapsible>
            <CollapsibleTrigger className="w-fit py-0 text-xs font-medium text-muted-foreground hover:text-foreground">
              {translate('errorDetails')}
            </CollapsibleTrigger>
            <CollapsibleContent>
              <Pre className="mt-2" size="md">
                {message}
              </Pre>
            </CollapsibleContent>
          </Collapsible>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

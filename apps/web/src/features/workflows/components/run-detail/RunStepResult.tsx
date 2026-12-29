'use client';

import {
  formatEnumLabel,
  isTerminalWorkflowExecutionStatus,
  WorkflowExecutionStatus,
} from '@genfeedai/contracts';
import { createLibraryAssetRoute } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import type { RunStepResultProps } from '@/features/workflows/props/run-detail.props';
import {
  getStepText,
  isFinishedAfterRun,
} from '@/features/workflows/utils/run-content';
import { getPendingApproval } from '@/features/workflows/utils/workflow-run';

/** What the step is doing, or why it has nothing to show. */
function getStepNoteKey({
  execution,
  step,
}: Pick<RunStepResultProps, 'execution' | 'step'>): string | null {
  const hasRunEnded = isTerminalWorkflowExecutionStatus(execution.status);
  switch (step.status) {
    case WorkflowExecutionStatus.PENDING:
      return hasRunEnded ? 'stepNotStarted' : 'stepWaiting';
    case WorkflowExecutionStatus.RUNNING:
      if (hasRunEnded) return 'stepInterrupted';
      return getPendingApproval(execution)?.nodeId === step.nodeId
        ? 'stepAwaitingApproval'
        : 'stepRunning';
    case WorkflowExecutionStatus.FAILED:
      return 'stepFailed';
    case WorkflowExecutionStatus.CANCELLED:
      return 'stepInterrupted';
    default:
      return isFinishedAfterRun(step, execution) ? 'stepFinishedLate' : null;
  }
}

/** The step's own result, visible without opening anything. */
export default function RunStepResult({
  execution,
  ingredients,
  outputs,
  step,
}: RunStepResultProps) {
  const translate = useTranslations('pages.automation.workflows.runDetail');
  const { href } = useOrgUrl();
  const made = outputs.filter((output) => output.nodeIds.includes(step.nodeId));
  const text = getStepText(step);
  const noteKey = getStepNoteKey({ execution, step });

  if (made.length === 0 && !text && !noteKey) {
    return null;
  }

  return (
    <div className="flex flex-col gap-2">
      {noteKey ? (
        <p className="text-sm text-muted-foreground">{translate(noteKey)}</p>
      ) : null}
      {made.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {made.map((output) => {
            const ingredient = ingredients.get(output.id);
            const name =
              ingredient?.metadataLabel ||
              formatEnumLabel(output.category) ||
              output.category;
            return (
              <li key={output.id}>
                {output.isDeleted ? (
                  <p className="flex size-24 items-center justify-center rounded-md bg-muted p-2 text-center text-xs text-muted-foreground">
                    {translate('deleted')}
                  </p>
                ) : (
                  <Link
                    aria-label={name}
                    className="relative block size-24 overflow-hidden rounded-md bg-muted focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                    href={href(
                      createLibraryAssetRoute(
                        ingredient?.category ?? output.category,
                        output.id,
                      ),
                    )}
                  >
                    <IngredientThumbnail
                      alt=""
                      className="object-cover"
                      ingredient={ingredient}
                      sizes="6rem"
                    />
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      {text ? (
        <p className="line-clamp-3 max-w-prose whitespace-pre-wrap break-words text-sm text-foreground">
          {text}
        </p>
      ) : null}
    </div>
  );
}

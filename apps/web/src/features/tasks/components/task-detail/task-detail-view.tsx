'use client';

import { getTaskContinuityQa } from '@app/(protected)/[orgSlug]/[brandSlug]/workspace/workspace-task.helpers';
import { WorkspaceTaskContinuityQaCard } from '@app/(protected)/[orgSlug]/[brandSlug]/workspace/workspace-task-continuity-qa-card';
import { groupWorkspaceLinkedOutputs } from '@app/(protected)/[orgSlug]/[brandSlug]/workspace/workspace-task-inspector-helpers';
import { useWorkspaceTaskLinkedOutputs } from '@app/(protected)/[orgSlug]/[brandSlug]/workspace/workspace-task-inspector-hooks';
import { WorkspaceTaskOutputsCard } from '@app/(protected)/[orgSlug]/[brandSlug]/workspace/workspace-task-outputs-card';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@ui/primitives/dropdown-menu';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Text } from '@ui/typography/text';
import { CheckCheck, ChevronDown, MessageSquarePlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactNode, useMemo } from 'react';
import { useIsAppAvailable } from '@/components/shell/use-available-rail-apps';
import LazyTaskCommentComposer from '@/features/tasks/components/lazy-task-comment-composer';
import type { TaskDetailViewProps } from '@/features/tasks/props/task-detail.props';
import TaskActivity from './task-activity';
import TaskCompleteCircle from './task-complete-circle';
import TaskDescriptionField from './task-description-field';
import TaskProperties from './task-properties';
import TaskSubTasks from './task-sub-tasks';

function Section({ children, title }: { children: ReactNode; title: string }) {
  return (
    <section className="space-y-2">
      <Text as="h3" variant="eyebrow" size="xs">
        {title}
      </Text>
      {children}
    </section>
  );
}

/**
 * One task, the same in the modal and on its own page: the circle and title,
 * the description edited in place, sub-tasks, what the task made, the
 * conversation, and the properties: a column beside the task, or below it on
 * phones. `layout` only sets where it sits.
 */
export default function TaskDetailView({ layout, model }: TaskDetailViewProps) {
  const translate = useTranslations('pages.tasks.detail');
  const translateActions = useTranslations('pages.workspaceOverview.actions');
  const isAgentAvailable = useIsAppAvailable('agent');
  const { task } = model;
  const linkedOutputSummary = useWorkspaceTaskLinkedOutputs(task);
  const linkedOutputGroups = useMemo(
    () => groupWorkspaceLinkedOutputs(linkedOutputSummary.outputs),
    [linkedOutputSummary.outputs],
  );

  if (!task) {
    return null;
  }

  const isDone = task.status === 'done';
  const continuityQa = getTaskContinuityQa(task);
  const isPendingApproval = task.reviewState === 'pending_approval';
  const hasOutputs = (task.linkedOutputIds?.length ?? 0) > 0;
  const isModal = layout === 'modal';

  const main = (
    <div
      className={cn(
        'min-w-0 flex-1 space-y-6',
        isModal ? 'px-6 py-5 md:overflow-y-auto' : 'py-2',
      )}
      data-testid="task-detail-main"
    >
      <div className="space-y-2">
        <div className="flex items-start gap-3">
          <TaskCompleteCircle
            ariaLabel={isDone ? translate('reopen') : translate('markDone')}
            isChecked={isDone}
            onToggle={() =>
              void model.updateTask(task.id, {
                status: isDone ? 'todo' : 'done',
              })
            }
            priority={task.priority}
          />
          <div className="min-w-0 flex-1">
            {isModal ? (
              <h2 className="text-xl font-semibold leading-snug tracking-tight text-foreground">
                {task.title}
              </h2>
            ) : (
              // The page header already shows the task's title.
              <span className="block font-mono text-xs text-muted-foreground">
                {task.identifier}
              </span>
            )}
          </div>
        </div>
        <div className="pl-8">
          <TaskDescriptionField
            description={task.description ?? ''}
            onSave={(description) => model.updateTask(task.id, { description })}
            taskId={task.id}
          />
        </div>
        {isPendingApproval ? (
          <div className="flex flex-wrap items-center gap-2 pl-8 pt-1">
            <Button
              icon={<CheckCheck aria-hidden="true" className="size-4" />}
              isDisabled={model.isReviewing}
              label={translateActions('approve')}
              onClick={() => void model.review('approve')}
              size={ButtonSize.SM}
              variant={ButtonVariant.DEFAULT}
            />
            <Button
              icon={<MessageSquarePlus aria-hidden="true" className="size-4" />}
              isDisabled={model.isReviewing}
              label={translateActions('requestChanges')}
              onClick={() => void model.review('request-changes')}
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
            />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  isDisabled={model.isReviewing}
                  size={ButtonSize.SM}
                  variant={ButtonVariant.GHOST}
                  withWrapper={false}
                >
                  {translate('moreActions')}
                  <ChevronDown aria-hidden="true" className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {isAgentAvailable ? (
                  <DropdownMenuItem onSelect={() => void model.planNextSteps()}>
                    {translateActions('planNextSteps')}
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem onSelect={() => void model.review('dismiss')}>
                  {translateActions('dismiss')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ) : null}
      </div>

      <TaskSubTasks
        onAdd={model.addSubTask}
        onToggle={(child) =>
          void model.updateTask(child.id, {
            status: child.status === 'done' ? 'todo' : 'done',
          })
        }
        subTasks={model.children}
      />

      {task.resultPreview ? (
        <Section title={translate('result')}>
          <p className="whitespace-pre-wrap text-sm text-foreground/80">
            {task.resultPreview}
          </p>
        </Section>
      ) : null}
      {task.failureReason ? (
        <Section title={translate('failure')}>
          <InlineMessage role="none" tone="error">
            {task.failureReason}
          </InlineMessage>
        </Section>
      ) : null}
      {task.requestedChangesReason ? (
        <Section title={translate('needsChanges')}>
          <InlineMessage role="none" tone="warning">
            {task.requestedChangesReason}
          </InlineMessage>
        </Section>
      ) : null}
      {continuityQa ? (
        <WorkspaceTaskContinuityQaCard continuityQa={continuityQa} />
      ) : null}
      {hasOutputs ? (
        <WorkspaceTaskOutputsCard
          approvedOutputIds={task.approvedOutputIds ?? []}
          isBusy={model.isReviewing}
          linkedOutputGroups={linkedOutputGroups}
          linkedOutputSummary={linkedOutputSummary}
          onKeepOutput={(_taskId, outputId) =>
            model.changeOutput('keep', outputId)
          }
          onTrashOutput={(_taskId, outputId) =>
            model.changeOutput('trash', outputId)
          }
          onUnkeepOutput={(_taskId, outputId) =>
            model.changeOutput('unkeep', outputId)
          }
          outputType={task.outputType}
          taskId={task.id}
        />
      ) : null}

      <TaskActivity comments={model.comments} events={task.eventStream ?? []} />
      <div className="-mx-2">
        <LazyTaskCommentComposer
          isSubmitting={model.isSubmittingComment}
          onSubmit={model.addComment}
        />
      </div>
    </div>
  );

  const rail = (
    <aside
      className={cn(
        'shrink-0',
        isModal
          ? 'border-t border-border bg-card px-6 py-2 md:w-64 md:overflow-y-auto md:border-l md:border-t-0 md:px-5'
          : 'md:sticky md:top-4 md:w-72 md:self-start',
      )}
      data-testid="task-detail-rail"
    >
      <TaskProperties
        onChange={(input) => void model.updateTask(task.id, input)}
        task={task}
      />
    </aside>
  );

  return (
    <div
      className={cn(
        'flex min-h-0 flex-col md:flex-row',
        isModal
          ? 'min-w-0 flex-1 overflow-y-auto md:overflow-hidden'
          : 'gap-6 md:gap-10',
      )}
      data-testid="task-detail"
    >
      {main}
      {rail}
    </div>
  );
}

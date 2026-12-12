import { AgentInputRequestOverlay } from '@genfeedai/agent/components/AgentInputRequestOverlay';
import { getAgentToolLabel } from '@genfeedai/agent/components/agent-tool-call-display.helpers';
import type {
  AgentInputRequest,
  AgentProposedPlan,
  AgentWorkEvent,
} from '@genfeedai/agent/models/agent-chat.model';
import { AgentWorkEventStatus } from '@genfeedai/agent/models/agent-chat.model';
import type { AgentSocketConnectionState } from '@genfeedai/agent/stores/agent-chat.store';
import { isGenericRunLifecycleEvent } from '@genfeedai/agent/utils/derive-timeline';
import { formatAgentError } from '@genfeedai/agent/utils/format-agent-error.util';
import type { PendingInputDraftAnswer } from '@genfeedai/agent/utils/pending-input-request.util';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { readAgentTaskList } from '@genfeedai/contracts/constants';
import { ClipboardService } from '@genfeedai/services/core/clipboard.service';
import { cn } from '@helpers/formatting/cn/cn.util';
import {
  Alert,
  AlertActions,
  AlertDescription,
  AlertTitle,
} from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { Progress } from '@ui/primitives/progress';
import { MetaLine } from '@ui/typography/meta-line';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Circle,
  Copy,
  ListChecks,
  SignalZero,
  TriangleAlert,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  type ReactElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { buildAgentRunFailureCopyText } from './AgentRunFailureCard';

const TASK_LABEL_SEPARATOR_PATTERN = /[_-]/;
const SEPARATOR_RUNS_PATTERN = /[_-]+/g;

interface AgentComposerStatusStackProps {
  activeWorkEvent: AgentWorkEvent | null;
  error: string | null;
  hasExternalInputSubmit?: boolean;
  inputDraftAnswers?: Readonly<Record<string, PendingInputDraftAnswer>>;
  inputQuestionIndex?: number;
  inputSubmissionError?: string | null;
  isRunActive: boolean;
  isSubmittingInputRequest: boolean;
  /** The active turn went quiet; show the keep-waiting / stop-and-retry notice. */
  isTurnStalled?: boolean;
  latestProposedPlan: AgentProposedPlan | null;
  onAdvanceInputQuestion?: () => void;
  onClearError: () => void;
  onDismissInputRequest?: (inputRequestId: string) => void;
  onKeepWaiting?: () => void;
  onSubmitInputRequest: (
    answer: string,
    optionIds?: string[],
  ) => void | Promise<void>;
  onToggleInputOption?: (questionId: string, optionId: string) => boolean;
  onStopAndRetry?: () => void | Promise<void>;
  pendingInputRequest: AgentInputRequest | null;
  socketConnectionState: AgentSocketConnectionState;
  workEvents: readonly AgentWorkEvent[];
}

type ComposerTaskStatus =
  | 'active'
  | 'cancelled'
  | 'completed'
  | 'failed'
  | 'pending';

interface ComposerTask {
  assetType?: 'audio' | 'image' | 'video';
  detail?: string;
  id: string;
  label: string;
  progress?: number;
  status: ComposerTaskStatus;
}

const GENERIC_TOOL_LABELS = new Set([
  'tool completed',
  'tool started',
  'tool running',
]);

const TASK_LIST_TOOL_NAME = 'update_task_list';

const GENERATION_TOOL_NAMES = new Set([
  'generate',
  'generate_content',
  'generate_turbo_content',
  'ingest_source_media',
  'prepare_generation',
  'suggest_ingredient_alternatives',
  'transform_media',
]);

function getAssetType(event: AgentWorkEvent): ComposerTask['assetType'] {
  const generationType = event.parameters?.generationType;
  if (
    generationType === 'image' ||
    generationType === 'video' ||
    generationType === 'audio'
  ) {
    return generationType;
  }
  return undefined;
}

function isGenerationWorkEvent(event: AgentWorkEvent): boolean {
  if (getAssetType(event)) {
    return true;
  }
  return Boolean(event.toolName && GENERATION_TOOL_NAMES.has(event.toolName));
}

function getWorkTaskLabel(event: AgentWorkEvent): string | null {
  if (event.toolName === 'prepare_generation') {
    const assetType = getAssetType(event);
    return assetType
      ? `Preparing ${assetType} generation`
      : 'Preparing generation';
  }

  if (event.toolName === 'suggest_ingredient_alternatives') {
    return 'Finding stronger alternatives';
  }

  if (event.toolName) {
    return getAgentToolLabel(event.toolName);
  }

  const label = event.label.trim();
  if (!label || GENERIC_TOOL_LABELS.has(label.toLowerCase())) {
    return null;
  }

  if (TASK_LABEL_SEPARATOR_PATTERN.test(label)) {
    const words = label.replace(SEPARATOR_RUNS_PATTERN, ' ').toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1);
  }

  return label;
}

function splitComposerError(error: string): {
  detail: string | null;
  recovery: string | null;
  summary: string;
  title: string;
} {
  const formatted = formatAgentError(error);
  return {
    detail: formatted.detail,
    recovery: formatted.recovery,
    summary: formatted.summary,
    title: formatted.title,
  };
}

function getDeterminateProgress(event: AgentWorkEvent): number | null {
  if (
    typeof event.progress !== 'number' ||
    !Number.isFinite(event.progress) ||
    event.progress < 0 ||
    event.progress > 100
  ) {
    return null;
  }

  return event.progress;
}

function normalizeTaskStatus(status: unknown): ComposerTaskStatus {
  if (typeof status !== 'string') {
    return 'pending';
  }

  switch (status.toLowerCase()) {
    case 'active':
    case 'in_progress':
    case 'running':
      return 'active';
    case 'complete':
    case 'completed':
    case 'done':
    case 'succeeded':
      return 'completed';
    case 'cancelled':
    case 'canceled':
      return 'cancelled';
    case 'failed':
    case 'error':
      return 'failed';
    default:
      return 'pending';
  }
}

function getWorkTaskStatus(event: AgentWorkEvent): ComposerTaskStatus {
  switch (event.status) {
    case AgentWorkEventStatus.RUNNING:
      return 'active';
    case AgentWorkEventStatus.COMPLETED:
      return 'completed';
    case AgentWorkEventStatus.FAILED:
      return 'failed';
    case AgentWorkEventStatus.CANCELLED:
      return 'cancelled';
    default:
      return 'pending';
  }
}

function buildPlanTasks(
  plan: AgentProposedPlan | null,
  isRunActive: boolean,
): ComposerTask[] {
  if (!isRunActive || !plan || plan.status === 'superseded') {
    return [];
  }

  const tasks = (plan.steps ?? []).flatMap((step, index) => {
    const label = typeof step.step === 'string' ? step.step.trim() : '';
    if (!label) {
      return [];
    }

    return [
      {
        id: `${plan.id}:step:${index}`,
        label,
        status: normalizeTaskStatus(step.status),
      } satisfies ComposerTask,
    ];
  });

  // Approved plans may arrive with every step still marked pending. While the
  // run is active, identify the next pending step as current without claiming
  // that any unreported step has completed. A plan still awaiting approval is
  // not executing, so every step stays pending until the user approves it.
  if (
    plan.status === 'approved' &&
    !tasks.some((task) => task.status === 'active')
  ) {
    const nextPending = tasks.find((task) => task.status === 'pending');
    if (nextPending) {
      nextPending.status = 'active';
    }
  }

  return tasks;
}

// The agent reports its own named phases through `update_task_list`; each call
// sends the whole list, so the latest usable call is the current state. A call
// that failed validation reported nothing the person should see.
function buildAgentTaskListTasks(
  workEvents: readonly AgentWorkEvent[],
): ComposerTask[] {
  for (let index = workEvents.length - 1; index >= 0; index -= 1) {
    const event = workEvents[index];
    if (
      event.toolName !== TASK_LIST_TOOL_NAME ||
      event.status === AgentWorkEventStatus.FAILED
    ) {
      continue;
    }
    const tasks = readAgentTaskList(event.parameters?.tasks);
    if (tasks) {
      return tasks.map((task) => ({
        detail: task.detail,
        id: `task-list:${task.id}`,
        label: task.label,
        status: task.status,
      }));
    }
  }
  return [];
}

function buildWorkTasks(workEvents: readonly AgentWorkEvent[]): ComposerTask[] {
  const tasks = new Map<string, ComposerTask>();

  for (const event of workEvents) {
    if (event.toolName === TASK_LIST_TOOL_NAME) {
      continue;
    }
    const label = getWorkTaskLabel(event);
    if (isGenericRunLifecycleEvent(event) || !label) {
      continue;
    }

    // The composer communicates product stages, not provider call volume.
    // Repeated calls to the same tool remain one semantic step while the full
    // transcript retains every call for debugging and history.
    const id = event.toolName ?? event.toolCallId ?? label;
    tasks.set(id, {
      assetType: getAssetType(event),
      detail: event.detail,
      id,
      label,
      progress: getDeterminateProgress(event) ?? undefined,
      status: getWorkTaskStatus(event),
    });
  }

  return [...tasks.values()];
}

function compactGenericWorkTasks(tasks: ComposerTask[]): ComposerTask[] {
  const active = tasks.filter((task) => task.status === 'active');
  if (active.length > 0) {
    return active;
  }
  return tasks.filter((task) => task.status === 'failed');
}

function buildComposerTasks(
  workEvents: readonly AgentWorkEvent[],
  plan: AgentProposedPlan | null,
  isRunActive: boolean,
): ComposerTask[] {
  const agentTasks = buildAgentTaskListTasks(workEvents);
  if (agentTasks.length > 0) {
    return agentTasks;
  }

  const generationTasks = buildWorkTasks(
    workEvents.filter(isGenerationWorkEvent),
  );
  if (generationTasks.length > 0) {
    return generationTasks;
  }

  const planTasks = buildPlanTasks(plan, isRunActive);
  if (planTasks.length > 0) {
    return planTasks;
  }

  return compactGenericWorkTasks(buildWorkTasks(workEvents));
}

export function hasRenderableComposerTasks({
  isRunActive,
  latestProposedPlan,
  workEvents,
}: {
  isRunActive: boolean;
  latestProposedPlan: AgentProposedPlan | null;
  workEvents: readonly AgentWorkEvent[];
}): boolean {
  if (!isRunActive) {
    return false;
  }

  const tasks = buildComposerTasks(workEvents, latestProposedPlan, true);

  return tasks.some(
    (task) => task.status !== 'completed' && task.status !== 'cancelled',
  );
}

function TaskStatusIcon({ status }: { status: ComposerTaskStatus }) {
  if (status === 'completed') {
    return <Check aria-hidden className="size-3.5 text-success" />;
  }
  if (status === 'failed') {
    return <TriangleAlert aria-hidden className="size-3.5 text-destructive" />;
  }
  if (status === 'active') {
    return (
      <span
        aria-hidden
        className="inline-flex size-3.5 items-center justify-center"
      >
        <span className="size-1.5 rounded-full bg-primary" />
      </span>
    );
  }
  return (
    <Circle
      aria-hidden
      className={cn(
        'size-3.5',
        status === 'cancelled' ? 'text-foreground/20' : 'text-muted-foreground',
      )}
    />
  );
}

export function AgentComposerStatusStack({
  activeWorkEvent,
  error,
  hasExternalInputSubmit = false,
  inputDraftAnswers,
  inputQuestionIndex,
  inputSubmissionError,
  isRunActive,
  isSubmittingInputRequest,
  isTurnStalled = false,
  latestProposedPlan,
  onAdvanceInputQuestion,
  onClearError,
  onDismissInputRequest,
  onKeepWaiting,
  onStopAndRetry,
  onSubmitInputRequest,
  onToggleInputOption,
  pendingInputRequest,
  socketConnectionState,
  workEvents,
}: AgentComposerStatusStackProps): ReactElement | null {
  const translate = useTranslations('agent.workObjects');
  const translateStalled = useTranslations('agent.stalledTurn');
  const hasStalledNotice =
    isTurnStalled && isRunActive && Boolean(onKeepWaiting && onStopAndRetry);
  const composerError = error ? splitComposerError(error) : null;
  const isApprovalExpired = composerError?.title === 'Approval expired';
  const [isErrorCopied, setIsErrorCopied] = useState(false);
  const [isProgressExpanded, setIsProgressExpanded] = useState(true);
  const handleCopyError = useCallback(async () => {
    if (!error) {
      return;
    }
    try {
      await ClipboardService.getInstance().copyToClipboard(
        buildAgentRunFailureCopyText(error),
      );
      setIsErrorCopied(true);
      window.setTimeout(() => setIsErrorCopied(false), 1500);
    } catch {
      setIsErrorCopied(false);
    }
  }, [error]);
  // Lifecycle bookends ("Agent started") are not useful sticky status — only
  // real tool/progress work belongs above the composer.
  const meaningfulWorkEvent =
    activeWorkEvent && !isGenericRunLifecycleEvent(activeWorkEvent)
      ? activeWorkEvent
      : null;
  const determinateProgress = meaningfulWorkEvent
    ? getDeterminateProgress(meaningfulWorkEvent)
    : null;
  const progressEventLabel = meaningfulWorkEvent
    ? getWorkTaskLabel(meaningfulWorkEvent)
    : null;
  const tasks = useMemo(
    () => buildComposerTasks(workEvents, latestProposedPlan, isRunActive),
    [isRunActive, latestProposedPlan, workEvents],
  );
  const previousTaskIds = useRef<string[]>([]);
  const addedTasks =
    previousTaskIds.current.length > 0
      ? tasks.filter((task) => !previousTaskIds.current.includes(task.id))
      : [];
  // use-effect-audit: ignore keeps a ref to the latest task ids
  useEffect(() => {
    previousTaskIds.current = isRunActive ? tasks.map((task) => task.id) : [];
  }, [isRunActive, tasks]);
  const hasUnfinishedTask = tasks.some(
    (task) => task.status !== 'completed' && task.status !== 'cancelled',
  );
  const visibleTasks = isRunActive && hasUnfinishedTask ? tasks : [];
  const completedTaskCount = visibleTasks.filter(
    (task) => task.status === 'completed',
  ).length;
  const assetType = visibleTasks.find((task) => task.assetType)?.assetType;
  const progressTitle = assetType ? `Creating ${assetType}` : 'Working';
  const hasConnectionWarning = socketConnectionState !== 'connected';

  if (
    visibleTasks.length === 0 &&
    !error &&
    !hasConnectionWarning &&
    !hasStalledNotice &&
    !pendingInputRequest
  ) {
    return null;
  }

  const hasOtherNotices =
    visibleTasks.length > 0 ||
    Boolean(composerError) ||
    hasConnectionWarning ||
    hasStalledNotice;

  return (
    <div
      aria-label="Conversation status and pending input"
      // When a question drawer is tucked directly into the composer below,
      // avoid outer overflow-y clipping so the seam overlap sits behind the
      // composer cleanly while the drawer body scrolls internally.
      className={cn(
        !pendingInputRequest &&
          'max-h-[min(40dvh,20rem)] overflow-x-hidden overflow-y-auto overscroll-contain',
        'space-y-2',
        // Terminal errors are notices, not part of the composer chrome. Keep
        // them visibly separate from the prompt instead of fusing both cards.
        composerError && 'pb-2',
      )}
      role="region"
    >
      {hasOtherNotices ? (
        <div
          className={cn(
            'space-y-2',
            pendingInputRequest &&
              'max-h-[min(24dvh,12rem)] overflow-x-hidden overflow-y-auto overscroll-contain',
          )}
        >
          {composerError ? (
            <Alert
              className="mx-auto max-w-2xl"
              closeLabel="Dismiss composer error"
              icon={<TriangleAlert aria-hidden className="size-4" />}
              onClose={onClearError}
              size="sm"
              variant={isApprovalExpired ? 'warning' : 'destructive'}
            >
              <AlertTitle>{composerError.title}</AlertTitle>
              <AlertDescription>{composerError.summary}</AlertDescription>
              {composerError.detail ? (
                <p className="mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap break-words font-mono text-2xs leading-5 text-muted-foreground">
                  {composerError.detail}
                </p>
              ) : null}
              {composerError.recovery ? (
                <p className="mt-1 text-2xs leading-5 text-muted-foreground">
                  {composerError.recovery}
                </p>
              ) : null}
              <AlertActions>
                <Button
                  ariaLabel={isErrorCopied ? 'Error copied' : 'Copy error'}
                  tooltip={isErrorCopied ? 'Copied' : 'Copy error for agent'}
                  icon={
                    isErrorCopied ? (
                      <Check className="size-3.5" />
                    ) : (
                      <Copy className="size-3.5" />
                    )
                  }
                  onClick={() => {
                    void handleCopyError();
                  }}
                  size={ButtonSize.ICON}
                  variant={ButtonVariant.GHOST}
                  withWrapper={false}
                />
              </AlertActions>
            </Alert>
          ) : null}

          {hasStalledNotice ? (
            <Alert
              size="sm"
              variant="warning"
              icon={<TriangleAlert aria-hidden className="size-4" />}
            >
              <AlertTitle>{translateStalled('title')}</AlertTitle>
              <AlertDescription>
                {translateStalled('description')}
              </AlertDescription>
              <AlertActions>
                <Button
                  label={translateStalled('keepWaiting')}
                  onClick={onKeepWaiting}
                  size={ButtonSize.SM}
                  variant={ButtonVariant.SECONDARY}
                  withWrapper={false}
                />
                <Button
                  label={translateStalled('stopAndRetry')}
                  onClick={() => {
                    void onStopAndRetry?.();
                  }}
                  size={ButtonSize.SM}
                  variant={ButtonVariant.DEFAULT}
                  withWrapper={false}
                />
              </AlertActions>
            </Alert>
          ) : null}

          {hasConnectionWarning ? (
            <Alert
              icon={<SignalZero aria-hidden className="size-4" />}
              role="status"
              size="sm"
              variant="warning"
            >
              {socketConnectionState === 'offline'
                ? 'Offline. Your draft is safe; sending is paused.'
                : socketConnectionState === 'connecting'
                  ? 'Connecting. Your draft is safe; sending starts when connected.'
                  : 'Reconnecting. Your draft is safe; sending resumes when connected.'}
            </Alert>
          ) : null}

          {visibleTasks.length > 0 ? (
            <div
              aria-live="polite"
              aria-label={`${progressTitle} progress, ${completedTaskCount} of ${visibleTasks.length} steps`}
              className="overflow-hidden rounded-t-lg rounded-b-none border border-border bg-accent"
              data-testid="agent-composer-tasks"
              role="region"
            >
              {addedTasks.length ? (
                <p role="status" className="sr-only">
                  {translate('addedStage', {
                    stages: addedTasks.map((task) => task.label).join(', '),
                  })}
                </p>
              ) : null}
              <div className="flex min-h-8 items-center gap-2 px-2.5 py-1">
                <ListChecks
                  aria-hidden
                  className="size-3.5 text-foreground/60"
                />
                <span className="text-xs font-medium text-foreground/90">
                  {progressTitle}
                </span>
                <span className="text-2xs tabular-nums text-muted-foreground">
                  {completedTaskCount}/{visibleTasks.length}
                </span>
                <div className="ml-auto flex items-center gap-0.5" aria-hidden>
                  {visibleTasks.slice(0, 8).map((task) => (
                    <span
                      className={cn(
                        'h-0.5 w-2 rounded-full',
                        task.status === 'completed' && 'bg-success',
                        task.status === 'active' && 'bg-primary',
                        task.status === 'failed' && 'bg-destructive',
                        (task.status === 'pending' ||
                          task.status === 'cancelled') &&
                          'bg-foreground/20',
                      )}
                      key={task.id}
                    />
                  ))}
                </div>
                <Button
                  ariaLabel={
                    isProgressExpanded ? 'Collapse progress' : 'Expand progress'
                  }
                  className="size-6 shrink-0 p-0"
                  icon={
                    isProgressExpanded ? (
                      <ChevronUp className="size-3.5" />
                    ) : (
                      <ChevronDown className="size-3.5" />
                    )
                  }
                  onClick={() => setIsProgressExpanded((current) => !current)}
                  size={ButtonSize.ICON}
                  tooltip={
                    isProgressExpanded ? 'Collapse progress' : 'Expand progress'
                  }
                  variant={ButtonVariant.GHOST}
                  withWrapper={false}
                />
              </div>
              {isProgressExpanded ? (
                <ol className="max-h-36 overflow-y-auto border-border/60 border-t px-2.5 py-1.5">
                  {visibleTasks.map((task) => (
                    <li
                      className="flex min-w-0 items-center gap-2 py-0.5"
                      data-task-status={task.status}
                      key={task.id}
                    >
                      <TaskStatusIcon status={task.status} />
                      <span
                        className={cn(
                          'min-w-0 flex-1 truncate text-xs leading-5',
                          task.status === 'active' && 'animate-text-shimmer',
                          task.status === 'completed' ||
                            task.status === 'cancelled'
                            ? 'text-muted-foreground'
                            : 'text-foreground/80',
                        )}
                      >
                        <MetaLine
                          isInline
                          items={[
                            task.label,
                            task.status === 'active' && task.detail
                              ? task.detail
                              : null,
                          ]}
                        />
                      </span>
                      {task.status === 'active' &&
                      task.progress !== undefined ? (
                        <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
                          {Math.round(task.progress)}%
                        </span>
                      ) : null}
                    </li>
                  ))}
                  {progressEventLabel && determinateProgress !== null ? (
                    <li className="pb-0.5 pt-1">
                      <Progress
                        aria-label={`${progressEventLabel} progress`}
                        aria-valuetext={`${Math.round(determinateProgress)} percent`}
                        size="xs"
                        value={determinateProgress}
                      />
                    </li>
                  ) : null}
                </ol>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {pendingInputRequest ? (
        <AgentInputRequestOverlay
          key={pendingInputRequest.inputRequestId}
          answers={inputDraftAnswers}
          hasExternalSubmit={hasExternalInputSubmit}
          isSubmitting={isSubmittingInputRequest}
          onAdvance={onAdvanceInputQuestion}
          onDismiss={onDismissInputRequest}
          onSubmit={onSubmitInputRequest}
          onToggleOption={onToggleInputOption}
          questionIndex={inputQuestionIndex}
          request={pendingInputRequest}
          submissionError={inputSubmissionError}
          variant="composer"
        />
      ) : null}
    </div>
  );
}

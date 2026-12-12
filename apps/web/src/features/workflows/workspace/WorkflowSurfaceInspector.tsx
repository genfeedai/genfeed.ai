'use client';

import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  CardVariant,
  ComponentSize,
  formatEnumLabel,
  WorkflowExecutionStatus,
} from '@genfeedai/contracts';
import { getWorkflowExecutionLabel } from '@genfeedai/helpers/automation/workflow-execution.helper';
import { formatShortDate } from '@genfeedai/helpers/formatting/date/short-date.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import {
  getJsonApiErrorMember,
  getJsonApiErrorMessage,
} from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import Card from '@ui/card/Card';
import {
  Alert,
  AlertActions,
  AlertDescription,
  AlertTitle,
} from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Progress } from '@ui/primitives/progress';
import Spinner from '@ui/primitives/spinner';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import {
  Check,
  Clock,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  describeCadence,
  formatNextRunAt,
} from '@/features/workflows/components/schedule/schedule-cadence';
import {
  type CloudWorkflowData,
  createWorkflowApiService,
  type ExecutionResult,
  type WorkflowInputVariable,
} from '@/features/workflows/services/workflow-api';
import {
  appendWorkflowThread,
  resolveWorkflowSurfaceRoute,
} from './workflow-surface-routing';

const ACTIVE_RUN_POLL_MS = 2500;
const TERMINAL_RUN_STATUSES = new Set(['cancelled', 'completed', 'failed']);

interface WorkflowAgentScopeMetadata {
  readonly brandId?: string;
  readonly contextVersion?: number;
  readonly source?: string;
  readonly threadId?: string;
}

interface WorkflowPendingApproval {
  readonly nodeId?: string;
  readonly requestedAt?: string;
  readonly timeoutHours?: number;
}

interface WorkflowLastApproval {
  readonly approved?: boolean;
  readonly approvedAt?: string;
  readonly approvedBy?: string;
  readonly nodeId?: string;
}

interface WorkflowInspectorMetadata extends Record<string, unknown> {
  readonly agentScope?: WorkflowAgentScopeMetadata;
  readonly lastApproval?: WorkflowLastApproval;
  readonly pendingApproval?: WorkflowPendingApproval | null;
  readonly source?: string;
}

interface WorkflowSurfaceInspectorProps {
  readonly contextVersion?: number;
  readonly pathname: string;
  readonly searchParams: URLSearchParams;
  readonly threadId: string | null;
}

function getWorkflowId(execution: ExecutionResult): string {
  return execution.workflowId;
}

function hasInputValue(value: unknown): boolean {
  return !(
    value === undefined ||
    value === null ||
    (typeof value === 'string' && value.trim().length === 0)
  );
}

function describeRequiredInput(
  variable: WorkflowInputVariable,
  execution: ExecutionResult | null,
): string {
  const value = execution?.inputValues?.[variable.key];
  if (hasInputValue(value)) {
    return 'Provided for this run';
  }
  if (hasInputValue(variable.defaultValue)) {
    return 'Using saved default';
  }
  return variable.required ? 'Required before run' : 'Optional';
}

function formatTimestamp(value?: string): string | null {
  if (!value) {
    return null;
  }

  return formatShortDate(value) || null;
}

export function WorkflowSurfaceInspector({
  contextVersion,
  pathname,
  searchParams,
  threadId,
}: WorkflowSurfaceInspectorProps) {
  const translate = useTranslations('pages.workflows.surfaceInspector');
  const selection = useMemo(
    () => resolveWorkflowSurfaceRoute(pathname, searchParams),
    [pathname, searchParams],
  );
  const [workflow, setWorkflow] = useState<CloudWorkflowData | null>(null);
  const [execution, setExecution] = useState<ExecutionResult | null>(null);
  const [isLoading, setIsLoading] = useState(() =>
    Boolean(selection.executionId || selection.workflowId),
  );
  const [isResuming, setIsResuming] = useState(false);
  const [isSubmittingApproval, setIsSubmittingApproval] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const getService = useAuthedService(createWorkflowApiService);
  const { push } = useRouter();

  // use-effect-audit: ignore abortable request
  useEffect(() => {
    void reloadKey;
    const controller = new AbortController();
    let pollTimer: ReturnType<typeof setTimeout> | null = null;

    const load = async (): Promise<void> => {
      let isLoadingExecution = false;
      setIsLoading(true);
      setError(null);

      try {
        const service = await getService();
        if (controller.signal.aborted) {
          return;
        }

        isLoadingExecution = Boolean(selection.executionId);
        const nextExecution = selection.executionId
          ? await service.getExecution(selection.executionId)
          : null;
        isLoadingExecution = false;
        if (controller.signal.aborted) {
          return;
        }

        const nextWorkflowId =
          selection.workflowId ??
          (nextExecution ? getWorkflowId(nextExecution) : null);
        const nextWorkflow =
          nextWorkflowId && nextExecution?.metadata?.isSystemAction !== true
            ? await service.get(nextWorkflowId)
            : null;
        if (controller.signal.aborted) {
          return;
        }

        setExecution(nextExecution);
        setWorkflow(nextWorkflow);

        if (nextExecution && !TERMINAL_RUN_STATUSES.has(nextExecution.status)) {
          pollTimer = setTimeout(() => {
            setReloadKey((current) => current + 1);
          }, ACTIVE_RUN_POLL_MS);
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          if (
            isLoadingExecution &&
            getJsonApiErrorMember(cause)?.status === 404
          ) {
            setExecution(null);
            setWorkflow(null);
            return;
          }
          logger.error('Failed to load workflow inspector', {
            cause,
            executionId: selection.executionId,
            workflowId: selection.workflowId,
          });
          setError(
            getJsonApiErrorMessage(cause, 'Failed to load workflow context'),
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    };

    void load();
    return () => {
      controller.abort();
      if (pollTimer) {
        clearTimeout(pollTimer);
      }
    };
  }, [getService, reloadKey, selection.executionId, selection.workflowId]);

  const metadata = (execution?.metadata ?? {}) as WorkflowInspectorMetadata;
  const isSystemExecution = metadata.isSystemAction === true;
  const pendingApproval = metadata.pendingApproval ?? null;
  const requiredInputs =
    workflow?.inputVariables?.filter((variable) => variable.required) ?? [];
  const workflowId =
    workflow?.id ??
    (execution ? getWorkflowId(execution) : selection.workflowId);
  const workflowHref =
    selection.workflowBaseHref && workflowId && !isSystemExecution
      ? appendWorkflowThread(
          `${selection.workflowBaseHref}/${encodeURIComponent(workflowId)}${
            execution ? `?execution=${encodeURIComponent(execution.id)}` : ''
          }`,
          threadId,
        )
      : null;
  const executionHref =
    selection.runsBaseHref && execution
      ? appendWorkflowThread(
          `${selection.runsBaseHref}/${encodeURIComponent(execution.id)}`,
          threadId,
        )
      : null;

  const submitApproval = useCallback(
    async (approved: boolean): Promise<void> => {
      if (!workflowId || !execution || !pendingApproval?.nodeId) {
        return;
      }

      setIsSubmittingApproval(true);
      setError(null);
      try {
        const service = await getService();
        await service.submitApproval(
          workflowId,
          execution.id,
          pendingApproval.nodeId,
          approved,
          approved ? undefined : 'Rejected from workflow run inspector',
          threadId && contextVersion !== undefined
            ? { expectedContextVersion: contextVersion, threadId }
            : undefined,
        );
        setReloadKey((current) => current + 1);
      } catch (cause) {
        logger.error('Failed to submit workflow inspector approval', {
          approved,
          cause,
          executionId: execution.id,
          workflowId,
        });
        setError(
          cause instanceof Error
            ? cause.message
            : 'Failed to submit workflow approval',
        );
      } finally {
        setIsSubmittingApproval(false);
      }
    },
    [
      contextVersion,
      execution,
      getService,
      pendingApproval?.nodeId,
      threadId,
      workflowId,
    ],
  );

  const resumeExecution = useCallback(async (): Promise<void> => {
    if (!workflowId || !execution || !selection.runsBaseHref) {
      return;
    }

    setIsResuming(true);
    setError(null);
    try {
      const service = await getService();
      const resumed = await service.resumeExecution(
        workflowId,
        execution.id,
        threadId && contextVersion !== undefined
          ? { expectedContextVersion: contextVersion, threadId }
          : undefined,
      );
      push(
        appendWorkflowThread(
          `${selection.runsBaseHref}/${encodeURIComponent(resumed.runId)}`,
          threadId,
        ),
      );
    } catch (cause) {
      logger.error('Failed to resume workflow inspector execution', {
        cause,
        executionId: execution.id,
        workflowId,
      });
      setError(
        cause instanceof Error
          ? cause.message
          : 'Failed to resume workflow execution',
      );
    } finally {
      setIsResuming(false);
    }
  }, [
    contextVersion,
    execution,
    getService,
    push,
    selection.runsBaseHref,
    threadId,
    workflowId,
  ]);

  if (!selection.workflowBaseHref) {
    return null;
  }

  if (!selection.workflowId && !selection.executionId) {
    return (
      <div className="gen-shell-empty-state p-4">
        <p className="text-sm font-medium text-foreground">Workflow library</p>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          Select an authorized workflow to inspect its inputs, schedule, runs,
          provenance, and approvals.
        </p>
      </div>
    );
  }

  if (isLoading && !workflow && !execution) {
    return (
      <div
        aria-live="polite"
        className="flex items-center gap-2 p-4 text-sm text-muted-foreground"
      >
        <Spinner aria-hidden="true" size={ComponentSize.SM} />
        Loading workflow context…
      </div>
    );
  }

  if (!isLoading && !error && selection.executionId && !execution) {
    return (
      <div className="gen-shell-empty-state p-4">
        <p className="text-sm font-medium text-foreground">
          {translate('executionNotFound')}
        </p>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          {translate('executionNotFoundDescription')}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error ? (
        <Alert size="sm" variant="destructive">
          <AlertDescription>{error}</AlertDescription>
          <AlertActions>
            <Button
              icon={<RefreshCw className="size-4" />}
              onClick={() => setReloadKey((current) => current + 1)}
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
            >
              Retry
            </Button>
          </AlertActions>
        </Alert>
      ) : null}

      <Card
        variant={CardVariant.INSET}
        padding={CardPadding.SM}
        gap={CardGap.NONE}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-foreground">
              {getWorkflowExecutionLabel(
                execution
                  ? { ...execution, workflow: execution.workflow ?? workflow }
                  : { workflow },
                'Workflow run',
              )}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Deterministic workflow engine
            </p>
          </div>
          {execution ? (
            <Badge variant="secondary">
              {formatEnumLabel(execution.status)}
            </Badge>
          ) : null}
        </div>

        {execution ? (
          <div className="mt-3 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted-foreground">Progress</span>
              <span className="font-medium text-foreground">
                {execution.progress}%
              </span>
            </div>
            <Progress
              size="sm"
              value={Math.max(0, Math.min(100, execution.progress))}
            />
          </div>
        ) : null}
      </Card>

      <Card
        variant={CardVariant.INSET}
        padding={CardPadding.SM}
        gap={CardGap.NONE}
      >
        <Text as="p" variant="eyebrow" size="xs">
          Required input
        </Text>
        {requiredInputs.length === 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">
            No required inputs.
          </p>
        ) : (
          <ul className="mt-2 space-y-2">
            {requiredInputs.map((variable) => (
              <li className="text-xs" key={variable.key}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground">
                    {variable.label}
                  </span>
                  <span className="text-right text-muted-foreground">
                    {describeRequiredInput(variable, execution)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card
        variant={CardVariant.INSET}
        padding={CardPadding.SM}
        gap={CardGap.NONE}
      >
        <Text as="p" variant="eyebrow" size="xs">
          Provenance
        </Text>
        <dl className="mt-2 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground">Trigger</dt>
            <dd className="capitalize text-foreground">
              {execution?.trigger ?? 'Not running'}
            </dd>
          </div>
          {metadata.source ? (
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground">Source</dt>
              <dd className="text-right text-foreground">{metadata.source}</dd>
            </div>
          ) : null}
          {metadata.agentScope?.threadId ? (
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground">Thread context</dt>
              <dd className="text-right text-foreground">
                <MetaLine
                  isInline
                  items={[
                    <>v{metadata.agentScope.contextVersion ?? '—'}</>,
                    metadata.agentScope.source ?? 'validated',
                  ]}
                />
              </dd>
            </div>
          ) : null}
        </dl>
      </Card>

      <Card
        variant={CardVariant.INSET}
        padding={CardPadding.SM}
        gap={CardGap.NONE}
      >
        <div className="flex items-center gap-2">
          <ShieldCheck className="size-4 text-muted-foreground" />
          <Text as="p" variant="eyebrow" size="xs">
            Approvals
          </Text>
        </div>
        {pendingApproval?.nodeId ? (
          <div className="mt-3 space-y-3">
            <Alert size="sm" variant="warning">
              <AlertTitle>Review required</AlertTitle>
              <AlertDescription>
                <MetaLine
                  isInline
                  items={[
                    <>
                      {'Node '}
                      {pendingApproval.nodeId}
                    </>,
                    formatTimestamp(pendingApproval.requestedAt)
                      ? formatTimestamp(pendingApproval.requestedAt)
                      : null,
                  ]}
                />
              </AlertDescription>
            </Alert>
            <div className="grid grid-cols-2 gap-2">
              <Button
                disabled={isSubmittingApproval}
                icon={<Check className="size-4" />}
                onClick={() => void submitApproval(true)}
                size={ButtonSize.SM}
                variant={ButtonVariant.DEFAULT}
                withWrapper={false}
              >
                Approve
              </Button>
              <Button
                disabled={isSubmittingApproval}
                icon={<X className="size-4" />}
                onClick={() => void submitApproval(false)}
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
                withWrapper={false}
              >
                Reject
              </Button>
            </div>
          </div>
        ) : metadata.lastApproval ? (
          <MetaLine
            as="p"
            className="mt-2"
            items={[
              <>
                Last decision:{' '}
                {metadata.lastApproval.approved ? 'approved' : 'rejected'}
              </>,
              formatTimestamp(metadata.lastApproval.approvedAt)
                ? formatTimestamp(metadata.lastApproval.approvedAt)
                : null,
            ]}
          />
        ) : (
          <p className="mt-2 text-xs text-muted-foreground">
            No approval is currently required.
          </p>
        )}
      </Card>

      {workflow?.schedule ? (
        <Card
          variant={CardVariant.INSET}
          padding={CardPadding.SM}
          gap={CardGap.NONE}
        >
          <div className="flex items-center gap-2">
            <Clock className="size-4 text-muted-foreground" />
            <Text as="p" variant="eyebrow" size="xs">
              Schedule
            </Text>
          </div>
          <MetaLine
            as="p"
            className="mt-2"
            color="default"
            items={[
              workflow.isScheduleEnabled ? 'Enabled' : 'Disabled',
              describeCadence(workflow.schedule) ?? workflow.schedule,
              workflow.timezone ?? 'UTC',
              workflow.isScheduleEnabled &&
              formatNextRunAt(workflow.nextRunAt, workflow.timezone)
                ? `Next run ${formatNextRunAt(workflow.nextRunAt, workflow.timezone)}`
                : null,
            ]}
          />
        </Card>
      ) : null}

      <div className="space-y-2">
        {execution?.status === WorkflowExecutionStatus.FAILED &&
        !isSystemExecution ? (
          <Button
            disabled={isResuming}
            icon={<RefreshCw className="size-4" />}
            onClick={() => void resumeExecution()}
            variant={ButtonVariant.DEFAULT}
            withWrapper={false}
          >
            Resume failed run
          </Button>
        ) : null}
        {workflowHref ? (
          <Button asChild variant={ButtonVariant.SECONDARY} withWrapper={false}>
            <Link href={workflowHref}>
              <ExternalLink className="size-4" />
              Open workflow editor
            </Link>
          </Button>
        ) : null}
        {executionHref ? (
          <Button asChild variant={ButtonVariant.GHOST} withWrapper={false}>
            <Link href={executionHref}>Inspect canonical run</Link>
          </Button>
        ) : null}
      </div>
    </div>
  );
}

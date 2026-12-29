'use client';

import { ContextSidebarPanel } from '@contexts/ui/context-sidebar-context';
import {
  ButtonVariant,
  isTerminalWorkflowExecutionStatus,
  WorkflowExecutionStatus,
} from '@genfeedai/contracts';
import {
  selectNodes,
  selectUpdateNodeData,
  useUIStore,
  useWorkflowStore,
} from '@genfeedai/workflows/ui/stores';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { EnvironmentService } from '@services/core/environment.service';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { CopyButton } from '@ui/buttons/CopyButton';
import { ListRow } from '@ui/lists/list-row/ListRow';
import Loading from '@ui/loading/default/Loading';
import { Alert, AlertDescription } from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Progress } from '@ui/primitives/progress';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ExecutionPanelProps } from '@/features/workflows/props/workflow-editor-context-panel.props';
import {
  createWorkflowApiService,
  type ExecutionNodeResult,
  type ExecutionResult,
} from '@/features/workflows/services/workflow-api';
import { getExecutionEtaDisplayState } from '@/features/workflows/utils/eta-display';
import { buildExecutionNodePatches } from '@/features/workflows/utils/execution-node-sync';
import { humanizeIdentifier } from '@/features/workflows/utils/execution-steps';
import { resolveWorkflowStep } from '@/features/workflows/utils/workflow-step';

interface ExecutionLoadState {
  isLoading: boolean;
  runId: string | null;
}

const POLL_INTERVAL_MS = 2500;

/**
 * ExecutionPanel - Context sidebar panel showing real-time execution status and logs
 */
export function ExecutionPanel({
  workflowId,
  runId,
  onClose,
  onTerminalExecution,
}: ExecutionPanelProps) {
  const translate = useTranslations('common.contextSidebar');
  const selectNode = useUIStore((state) => state.selectNode);
  const nodes = useWorkflowStore(selectNodes);
  const nodesById = useMemo(
    () => new Map(nodes.map((node) => [node.id, node])),
    [nodes],
  );
  const currentRunId = runId ?? null;
  const [execution, setExecution] = useState<ExecutionResult | null>(null);
  const [loadState, setLoadState] = useState<ExecutionLoadState>({
    isLoading: Boolean(runId),
    runId: currentRunId,
  });
  const [error, setError] = useState<string | null>(null);
  const updateNodeData = useWorkflowStore(selectUpdateNodeData);
  const isLoading =
    loadState.runId === currentRunId ? loadState.isLoading : Boolean(runId);

  const getService = useAuthedService(
    createWorkflowApiService,
    EnvironmentService.JWT_LABEL,
  );
  const reportedTerminalExecutionIdRef = useRef<string | null>(null);
  const etaDisplay = getExecutionEtaDisplayState({
    durationMs: execution?.durationMs,
    eta: execution?.metadata?.eta,
    status: execution?.status ?? WorkflowExecutionStatus.PENDING,
  });

  const fetchExecution = useCallback(
    async (signal: AbortSignal) => {
      if (!runId) {
        setLoadState({ isLoading: false, runId: currentRunId });
        return;
      }

      try {
        const service = await getService();
        if (signal.aborted) {
          return;
        }

        const data = await service.getExecution(runId);
        if (signal.aborted) {
          return;
        }

        setExecution(data);
        if (
          isTerminalWorkflowExecutionStatus(data.status) &&
          reportedTerminalExecutionIdRef.current !== data.id
        ) {
          reportedTerminalExecutionIdRef.current = data.id;
          onTerminalExecution?.({ id: data.id, status: data.status });
        }
        for (const patch of buildExecutionNodePatches(data)) {
          updateNodeData(patch.nodeId, patch.patch);
        }
        setError(null);

        return data;
      } catch (err) {
        if (signal.aborted) {
          return;
        }
        const message = getJsonApiErrorMessage(err, 'Failed to load execution');
        logger.error('Failed to fetch execution', {
          error: err,
          executionId: runId,
        });
        setError(message);
        return null;
      } finally {
        if (!signal.aborted) {
          setLoadState({ isLoading: false, runId: currentRunId });
        }
      }
    },
    [currentRunId, runId, getService, onTerminalExecution, updateNodeData],
  );

  // use-effect-audit: ignore abortable request
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const poll = async () => {
      const data = await fetchExecution(signal);
      if (signal.aborted) {
        return;
      }

      if (data && !isTerminalWorkflowExecutionStatus(data.status)) {
        schedulePoll();
      }
    };

    // Nobody is watching a hidden tab: wait for it to come back before reading.
    const schedulePoll = () => {
      timerId = setTimeout(() => {
        if (document.visibilityState === 'hidden') {
          schedulePoll();
          return;
        }
        void poll();
      }, POLL_INTERVAL_MS);
    };

    poll();

    return () => {
      controller.abort();
      if (timerId) {
        clearTimeout(timerId);
        timerId = null;
      }
    };
  }, [fetchExecution]);

  return (
    <ContextSidebarPanel
      onClose={onClose}
      selection={{
        id: runId ?? workflowId,
        kind: 'run',
        origin: 'user',
        title: translate('workflowRun'),
      }}
    >
      <div className="p-4">
        {isLoading ? (
          <Loading
            className="justify-center py-8"
            layout="inline"
            message="Loading…"
          />
        ) : error ? (
          <div className="space-y-3">
            <InlineMessage tone="error">{error}</InlineMessage>
            <Button
              variant={ButtonVariant.SECONDARY}
              onClick={() => {
                const controller = new AbortController();
                setLoadState({ isLoading: true, runId: currentRunId });
                fetchExecution(controller.signal);
              }}
              className="w-full"
            >
              Retry
            </Button>
          </div>
        ) : execution ? (
          <div className="space-y-4">
            <div className="border border-border p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm text-muted-foreground">Status</span>
                <Badge status={execution.status} />
              </div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm text-muted-foreground">Progress</span>
                <span className="font-medium tabular-nums">
                  {execution.progress}%
                </span>
              </div>
              <Progress
                aria-label={`Progress ${execution.progress}%`}
                value={execution.progress}
              />
              {etaDisplay.phaseLabel && (
                <p className="mt-2 text-xs text-muted-foreground">
                  {etaDisplay.phaseLabel}
                </p>
              )}
            </div>

            <div className="border border-border p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm text-muted-foreground">Trigger</span>
                <span className="text-sm capitalize">{execution.trigger}</span>
              </div>
              {etaDisplay.etaLabel && (
                <div className="flex items-center justify-between">
                  <span className="text-sm text-muted-foreground">ETA</span>
                  <span className="text-sm">{etaDisplay.etaLabel}</span>
                </div>
              )}
              {etaDisplay.elapsedLabel &&
                execution.status !== WorkflowExecutionStatus.COMPLETED && (
                  <div className="mt-2 flex items-center justify-between">
                    <span className="text-sm text-muted-foreground">
                      Elapsed
                    </span>
                    <span className="text-sm">{etaDisplay.elapsedLabel}</span>
                  </div>
                )}
              {etaDisplay.actualDurationLabel && (
                <div className="mt-2 flex items-center justify-between">
                  <span className="text-sm text-muted-foreground">
                    Actual duration
                  </span>
                  <span className="text-sm">
                    {etaDisplay.actualDurationLabel}
                  </span>
                </div>
              )}
              {etaDisplay.reassuranceLabel && (
                <p className="mt-3 text-xs text-muted-foreground">
                  {etaDisplay.reassuranceLabel}
                </p>
              )}
            </div>

            <div>
              <h3 className="mb-2 text-sm font-medium">Node Results</h3>
              {execution.nodeResults.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No nodes executed yet
                </p>
              ) : (
                <div className="space-y-2">
                  {execution.nodeResults.map(
                    (result: ExecutionNodeResult, index) => {
                      const node = nodesById.get(result.nodeId);
                      const label =
                        (node &&
                          resolveWorkflowStep(node.data, node.type).label) ||
                        (result.nodeType
                          ? humanizeIdentifier(result.nodeType)
                          : null) ||
                        translate('stepNumber', { number: index + 1 });
                      return (
                        <ListRow
                          key={result.nodeId}
                          density="compact"
                          title={
                            node ? (
                              <Button
                                variant={ButtonVariant.UNSTYLED}
                                withWrapper={false}
                                className="max-w-full truncate text-left underline underline-offset-4"
                                onClick={() => {
                                  onClose();
                                  selectNode(node.id);
                                }}
                              >
                                {label}
                              </Button>
                            ) : (
                              label
                            )
                          }
                          trailing={
                            <div className="flex items-center gap-1">
                              <Badge status={result.status} />
                              <CopyButton
                                label={translate('copyStepId', { name: label })}
                                value={result.nodeId}
                              />
                            </div>
                          }
                          meta={
                            <>
                              {!node && (
                                <InlineMessage tone="muted">
                                  {translate('removedStep')}
                                </InlineMessage>
                              )}
                              {result.error && (
                                <InlineMessage role="none" tone="error">
                                  {result.error}
                                </InlineMessage>
                              )}
                              {result.progress != null &&
                                result.progress < 100 && (
                                  <Progress
                                    aria-label={`${result.progress}%`}
                                    className="mt-1"
                                    size="sm"
                                    value={result.progress}
                                  />
                                )}
                            </>
                          }
                        />
                      );
                    },
                  )}
                </div>
              )}
            </div>

            {execution.error && (
              <Alert variant="destructive">
                <AlertDescription className="text-destructive">
                  {execution.error}
                </AlertDescription>
              </Alert>
            )}

            {execution.status === WorkflowExecutionStatus.FAILED && (
              <Button variant={ButtonVariant.DEFAULT} className="w-full">
                Resume from Failed Node
              </Button>
            )}
          </div>
        ) : (
          <p className="text-center text-muted-foreground">No execution data</p>
        )}
      </div>
    </ContextSidebarPanel>
  );
}

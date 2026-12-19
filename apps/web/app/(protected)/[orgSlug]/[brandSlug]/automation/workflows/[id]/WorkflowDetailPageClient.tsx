'use client';

import { useAgentChatStore } from '@genfeedai/agent';
import type { WorkflowExecutionStatus } from '@genfeedai/contracts';
import {
  GeometryNodeInspector,
  useGeometryRunGuard,
} from '@genfeedai/workflows/ui';
import {
  type WorkflowUIConfig,
  WorkflowUIProvider,
} from '@genfeedai/workflows/ui/provider';
import { useWorkflowStore } from '@genfeedai/workflows/ui/stores';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { EnvironmentService } from '@services/core/environment.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { Alert } from '@ui/primitives/alert';
import { ReactFlowProvider } from '@xyflow/react';
import dynamic from 'next/dynamic';
import { useCallback, useMemo, useState } from 'react';
import type { WorkflowDetailPageClientProps } from '@/features/automation/props/workflow-detail-page-client.props';
import '@xyflow/react/dist/style.css';
import '@genfeedai/workflows/ui/styles';
import '@/features/workflows/styles/workflow-scope.css';

import { useTranslations } from 'next-intl';
import { ExecutionPanel } from '@/features/workflows/components/ExecutionPanel';
import { AddNodeMenu } from '@/features/workflows/components/editor/AddNodeMenu';
import { CloudActionNodeInspector } from '@/features/workflows/components/editor/CloudActionNodeInspector';
import { CloudCreditsIndicator } from '@/features/workflows/components/editor/CloudCreditsIndicator';
import { CloudWorkflowToolbar } from '@/features/workflows/components/editor/CloudWorkflowToolbar';
import { WorkflowAgentLayout } from '@/features/workflows/components/editor/WorkflowAgentLayout';
import { WorkflowEditorSectionTopbar } from '@/features/workflows/components/editor/WorkflowEditorSectionTopbar';
import { WorkflowScheduleDialog } from '@/features/workflows/components/schedule/WorkflowScheduleDialog';
import { WorkflowRunPanel } from '@/features/workflows/components/WorkflowRunPanel';
import { useCloudWorkflow } from '@/features/workflows/hooks/useCloudWorkflow';
import { useWorkflowActionDefaults } from '@/features/workflows/hooks/useWorkflowActionDefaults';
import { cloudNodeTypes } from '@/features/workflows/nodes/merged-node-types';
import type { WorkflowDetailTopbarProps } from '@/features/workflows/props/workflow-page-topbar.props';
import { createWorkflowApiService } from '@/features/workflows/services/workflow-api';
import { useCloudWorkflowStore } from '@/features/workflows/stores/cloud-workflow-store';
import { requestMissingWorkflowInputs } from '@/features/workflows/utils/request-missing-inputs';
import {
  formatWorkflowEstimateLabel,
  selectWorkflowEstimateTopologyKey,
} from '@/features/workflows/utils/workflow-estimate';
import { createEditorWorkflowRunTracker } from '@/lib/analytics';
import { workflowsApi } from '@/lib/api';
import { getExecutionProviderHeaders } from '@/lib/api/execution-headers';
import { postWorkflowExecution } from '@/lib/api/execution-http-client';
import { createSettingsSyncService } from '@/lib/api/settings-sync';
import { applyEditOperations } from '@/lib/chat/editOperations';

const LazyWorkflowEditorShell = dynamic(
  () =>
    import('@genfeedai/workflows/ui').then((mod) => ({
      default: mod.WorkflowEditorShell,
    })),
  { ssr: false },
);

/**
 * Leaf subscriber for topology-only estimate and empty-state checks so dragging
 * nodes at 60fps never re-renders the workflow page root or editor shell.
 */
function WorkflowDetailTopbar({
  currentWorkflowId,
  graphChrome,
  isRunning,
  lifecycle,
  onArchive,
  onPublish,
  onRun,
  onSchedule,
  title,
}: WorkflowDetailTopbarProps) {
  // A saved workflow always has a workflowId once loaded, so this only ever
  // trips for a workflow whose save has not landed yet (#4664).
  const isUnsavedEmpty = useWorkflowStore(
    ({ nodes }) => !currentWorkflowId && nodes.length === 0,
  );
  const topologyKey = useWorkflowStore(selectWorkflowEstimateTopologyKey);
  const workflowEstimateLabel = useMemo(() => {
    void topologyKey;
    return formatWorkflowEstimateLabel(useWorkflowStore.getState());
  }, [topologyKey]);

  return (
    <WorkflowEditorSectionTopbar
      estimateLabel={workflowEstimateLabel}
      graphChrome={graphChrome}
      isRunning={isRunning}
      isUnsavedEmpty={isUnsavedEmpty}
      lifecycle={lifecycle}
      onArchive={onArchive}
      onPublish={onPublish}
      onRun={onRun}
      onSchedule={onSchedule}
      title={title}
    />
  );
}

/**
 * Workflow detail page - inlines the editor composition directly.
 * Wraps ReactFlowProvider + WorkflowUIProvider and composes:
 * - WorkflowEditorShell (shared canvas from workflow-ui)
 * - Cloud-specific toolbar, nodes, execution panel
 * - useCloudWorkflow for API integration (load, auto-save, lifecycle)
 */
export default function WorkflowDetailPageClient({
  workflowId,
  initialExecutionId,
}: WorkflowDetailPageClientProps) {
  const translate = useTranslations('common.automation.workflows');
  const [activeExecutionId, setActiveExecutionId] = useState<string | null>(
    null,
  );
  const [isRunning, setIsRunning] = useState(false);
  const [showExecutionPanel, setShowExecutionPanel] = useState(false);
  const [showRunPanel, setShowRunPanel] = useState(false);
  const [isScheduleDialogOpen, setIsScheduleDialogOpen] = useState(false);
  const [closedInitialExecutionId, setClosedInitialExecutionId] = useState<
    string | null
  >(null);
  const [workflowRunTracker] = useState(createEditorWorkflowRunTracker);
  const getWorkflowService = useAuthedService(createWorkflowApiService);
  const actionParameterDefaults = useWorkflowActionDefaults();
  const activeThreadId = useAgentChatStore((state) => state.activeThreadId);
  const activeThread = useAgentChatStore((state) =>
    state.threads.find((thread) => thread.id === state.activeThreadId),
  );

  const {
    isLoading,
    isSaving,
    error: cloudError,
    inputVariables,
    lifecycle,
    save,
    saveInputDefaults,
    publish,
    archive,
  } = useCloudWorkflow({ autoSave: true, workflowId });
  const currentWorkflowId = useWorkflowStore((state) => state.workflowId);
  const workflowName = useWorkflowStore((state) => state.workflowName);
  const hasRunInputs = inputVariables.length > 0;
  const checkGeometry = useGeometryRunGuard();

  const initialExecutionPanelOpen =
    !isLoading &&
    Boolean(initialExecutionId) &&
    closedInitialExecutionId !== initialExecutionId;
  const visibleExecutionPanelId = showExecutionPanel
    ? activeExecutionId
    : initialExecutionPanelOpen
      ? initialExecutionId
      : null;

  const handleCloseExecutionPanel = useCallback(() => {
    if (initialExecutionId) {
      setClosedInitialExecutionId(initialExecutionId);
    }
    setShowExecutionPanel(false);
  }, [initialExecutionId]);

  const workflowUiConfig = useMemo<WorkflowUIConfig>(
    () => ({
      actionParameterDefaults,
      applyEditOperations,
      executionApiBaseUrl: EnvironmentService.apiEndpoint,
      executionHeaders: getExecutionProviderHeaders,
      executionHttpClient: {
        post: postWorkflowExecution,
      },
      logger,
      settingsSync: createSettingsSyncService(),
      workflowPersistence: {
        create: workflowsApi.create,
        delete: workflowsApi.delete,
        duplicate: workflowsApi.duplicate,
        getAll: workflowsApi.getAll,
        getById: workflowsApi.getById,
        update: workflowsApi.update,
      },
      workflowReferences: {
        fetchReferencableWorkflows: (excludeId, signal) =>
          workflowsApi.getReferencable(excludeId ?? undefined, signal),
        fetchWorkflowInterface: workflowsApi.getInterface,
        validateReference: async (parentWorkflowId, childWorkflowId) => {
          await workflowsApi.validateReference(
            parentWorkflowId,
            childWorkflowId,
          );
        },
      },
      workflowsApi: {
        setThumbnail: async (selectedWorkflowId, thumbnailUrl, nodeId) => {
          const service = await getWorkflowService();
          await service.setThumbnail(selectedWorkflowId, thumbnailUrl, nodeId);
        },
      },
    }),
    [actionParameterDefaults, getWorkflowService],
  );

  const handlePublish = useCallback(async () => {
    await publish();
  }, [publish]);

  const handleArchive = useCallback(async () => {
    await archive();
  }, [archive]);

  const handleRename = useCallback(async () => {
    await save();
  }, [save]);

  const handleTerminalExecution = useCallback(
    (execution: { id: string; status: WorkflowExecutionStatus }) => {
      workflowRunTracker.trackTerminalExecution(execution);
    },
    [workflowRunTracker],
  );

  const handleRun = useCallback(
    async (
      inputValues: Record<string, unknown> = {},
      options: { saveDefaults: boolean } = { saveDefaults: false },
    ): Promise<void> => {
      // Invalid annotation or trajectory geometry blocks the run, with the problem named.
      if (!checkGeometry()) {
        return;
      }
      let runStarted = false;

      try {
        setIsRunning(true);
        const service = await getWorkflowService();
        await useCloudWorkflowStore.getState().saveToCloud(service);

        const runnableWorkflowId =
          useWorkflowStore.getState().workflowId ?? workflowId;
        if (!runnableWorkflowId) {
          throw new Error('Workflow must be saved before it can run');
        }

        if (options.saveDefaults) {
          await saveInputDefaults(inputValues);
        }

        workflowRunTracker.trackStarted();
        runStarted = true;

        const execution = await service.execute(runnableWorkflowId, {
          expectedContextVersion: activeThread?.contextVersion,
          inputValues,
          metadata: { source: 'workflow-editor-run-panel' },
          threadId: activeThreadId ?? undefined,
        });
        workflowRunTracker.trackLaunchAccepted(execution.id);
        setActiveExecutionId(execution.id);
        setShowRunPanel(false);
        setShowExecutionPanel(true);
      } catch (error) {
        if (runStarted) {
          workflowRunTracker.trackLaunchFailed();
        }
        const askedForInputs = requestMissingWorkflowInputs(
          error,
          inputValues,
          (values) => handleRun(values, { saveDefaults: false }),
        );
        if (askedForInputs) {
          return;
        }
        NotificationsService.getInstance().error(
          error instanceof Error
            ? error.message
            : 'Could not start workflow. Check Runs before trying again.',
        );
        logger.error('Failed to run workflow', {
          error,
          workflowId: workflowId ?? currentWorkflowId ?? 'new',
        });
      } finally {
        setIsRunning(false);
      }
    },
    [
      activeThread?.contextVersion,
      activeThreadId,
      checkGeometry,
      currentWorkflowId,
      getWorkflowService,
      saveInputDefaults,
      workflowId,
      workflowRunTracker,
    ],
  );

  const handleRunButtonClick = useCallback(() => {
    if (hasRunInputs) {
      setShowExecutionPanel(false);
      setShowRunPanel(true);
      return;
    }

    void handleRun();
  }, [handleRun, hasRunInputs]);

  const handleOpenScheduleDialog = useCallback(() => {
    setIsScheduleDialogOpen(true);
  }, []);

  return (
    <WorkflowUIProvider config={workflowUiConfig}>
      <ReactFlowProvider>
        <div className="workflow-scope workflow-editor-shell flex h-full min-h-0 flex-col overflow-hidden bg-background text-foreground">
          <WorkflowDetailTopbar
            currentWorkflowId={currentWorkflowId}
            graphChrome={
              <CloudWorkflowToolbar
                isSaving={isSaving}
                middleContent={
                  <>
                    <AddNodeMenu />
                    <CloudCreditsIndicator />
                  </>
                }
                onRename={handleRename}
              />
            }
            isRunning={isRunning}
            lifecycle={lifecycle}
            onArchive={handleArchive}
            onPublish={handlePublish}
            onRun={handleRunButtonClick}
            onSchedule={handleOpenScheduleDialog}
            title={workflowName || 'Workflow editor'}
          />

          <WorkflowAgentLayout>
            {cloudError && (
              <Alert
                className="shrink-0"
                data-testid="workflow-cloud-error"
                size="sm"
                variant="destructive"
              >
                {cloudError}
              </Alert>
            )}

            {isLoading ? (
              <section
                aria-label={translate('detail.loadingEditor')}
                className="min-h-0 flex-1 bg-background"
                data-testid="workflow-editor-loading-shell"
              />
            ) : (
              <LazyWorkflowEditorShell
                nodeTypes={cloudNodeTypes}
                rightPanel={
                  showRunPanel ? (
                    <WorkflowRunPanel
                      key={workflowId}
                      inputVariables={inputVariables}
                      isRunning={isRunning}
                      onClose={() => setShowRunPanel(false)}
                      onRun={handleRun}
                    />
                  ) : visibleExecutionPanelId ? (
                    <ExecutionPanel
                      workflowId={currentWorkflowId ?? workflowId ?? 'new'}
                      onClose={handleCloseExecutionPanel}
                      onTerminalExecution={handleTerminalExecution}
                      runId={visibleExecutionPanelId}
                    />
                  ) : (
                    <>
                      <GeometryNodeInspector />
                      <CloudActionNodeInspector />
                    </>
                  )
                }
              />
            )}
          </WorkflowAgentLayout>

          {isScheduleDialogOpen ? (
            <WorkflowScheduleDialog
              isOpen
              onOpenChange={setIsScheduleDialogOpen}
              workflowId={currentWorkflowId ?? workflowId}
            />
          ) : null}
        </div>
      </ReactFlowProvider>
    </WorkflowUIProvider>
  );
}

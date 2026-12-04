'use client';

import type { WorkflowExecutionStatus } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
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
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { EnvironmentService } from '@services/core/environment.service';
import { logger } from '@services/core/logger.service';
import { Alert } from '@ui/primitives/alert';
import { ReactFlowProvider } from '@xyflow/react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { WorkflowSeed } from '@/features/automation/props/workflow-new-page.props';
import '@xyflow/react/dist/style.css';
import '@genfeedai/workflows/ui/styles';
import '@/features/workflows/styles/workflow-scope.css';

import { ExecutionPanel } from '@/features/workflows/components/ExecutionPanel';
import { AddNodeMenu } from '@/features/workflows/components/editor/AddNodeMenu';
import { CloudActionNodeInspector } from '@/features/workflows/components/editor/CloudActionNodeInspector';
import { CloudCreditsIndicator } from '@/features/workflows/components/editor/CloudCreditsIndicator';
import { CloudWorkflowToolbar } from '@/features/workflows/components/editor/CloudWorkflowToolbar';
import { WorkflowAgentLayout } from '@/features/workflows/components/editor/WorkflowAgentLayout';
import { WorkflowEditorSectionTopbar } from '@/features/workflows/components/editor/WorkflowEditorSectionTopbar';
import { WorkflowRunPanel } from '@/features/workflows/components/WorkflowRunPanel';
import { useCloudWorkflow } from '@/features/workflows/hooks/useCloudWorkflow';
import { useWorkflowActionDefaults } from '@/features/workflows/hooks/useWorkflowActionDefaults';
import { cloudNodeTypes } from '@/features/workflows/nodes/merged-node-types';
import type { WorkflowNewTopbarProps } from '@/features/workflows/props/workflow-page-topbar.props';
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
function WorkflowNewTopbar({
  currentWorkflowId,
  graphChrome,
  isRunning,
  lifecycle,
  onArchive,
  onPublish,
  onRun,
  title,
}: WorkflowNewTopbarProps) {
  // A brand-new workflow with no nodes yet has never been saved — autosave,
  // Run, and Publish must not create it (#4664).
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
      title={title}
    />
  );
}

function buildMessagesAutomationSeed(
  searchParams: URLSearchParams,
): WorkflowSeed | null {
  if (searchParams.get('source') !== 'messages') {
    return null;
  }

  const conversationId = searchParams.get('conversationId');
  if (!conversationId) {
    return null;
  }

  const credentialId = searchParams.get('credentialId') ?? '';
  const platform = searchParams.get('platform') ?? 'youtube';
  const sourceContentId = searchParams.get('sourceContentId') ?? '';

  const nodes: WorkflowSeed['nodes'] = [
    {
      data: {
        config: {
          conversationId,
          credentialId,
          platform,
          sourceContentId,
        },
        conversationId,
        credentialId,
        label: 'Comment Trigger',
        platform,
        sourceContentId,
        status: 'idle',
        type: 'commentTrigger',
      },
      id: 'messages-comment-trigger',
      position: { x: 120, y: 160 },
      type: 'commentTrigger',
    },
  ];

  return {
    edges: [],
    nodes,
    workflowName: 'Social Comment Automation',
  };
}

/**
 * New workflow page - same inlined composition as the detail page,
 * but without a workflowId (creates a new workflow on first save).
 */
export default function WorkflowNewPageClient() {
  const searchParams = useSearchParams();
  const { replace } = useRouter();
  const { href } = useOrgUrl();
  const hasSeededMessagesAutomationRef = useRef(false);
  const [isRunning, setIsRunning] = useState(false);
  const [showExecutionPanel, setShowExecutionPanel] = useState(false);
  const [showRunPanel, setShowRunPanel] = useState(false);
  const [activeExecutionId, setActiveExecutionId] = useState<
    string | undefined
  >();
  const [workflowRunTracker] = useState(createEditorWorkflowRunTracker);
  const getWorkflowService = useAuthedService(createWorkflowApiService);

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
  } = useCloudWorkflow({ autoSave: true });
  const currentWorkflowId = useWorkflowStore((state) => state.workflowId);
  const workflowName = useWorkflowStore((state) => state.workflowName);
  const hasRunInputs = inputVariables.length > 0;
  const actionParameterDefaults = useWorkflowActionDefaults();

  // use-effect-audit: ignore redirects the route in the router
  useEffect(() => {
    if (!currentWorkflowId || isRunning) {
      return;
    }

    const editorPath = `${APP_ROUTES.AUTOMATION.WORKFLOWS}/${currentWorkflowId}`;
    const nextPath = activeExecutionId
      ? `${editorPath}?execution=${encodeURIComponent(activeExecutionId)}`
      : editorPath;
    replace(href(nextPath));
  }, [activeExecutionId, currentWorkflowId, href, isRunning, replace]);

  const messagesAutomationSeed = useMemo(
    () =>
      buildMessagesAutomationSeed(new URLSearchParams(searchParams.toString())),
    [searchParams],
  );

  // use-effect-audit: ignore seeds the workflow store once from the messages automation link
  useEffect(() => {
    if (
      isLoading ||
      hasSeededMessagesAutomationRef.current ||
      !messagesAutomationSeed
    ) {
      return;
    }

    const currentState = useWorkflowStore.getState();
    if (currentState.nodes.length > 0) {
      hasSeededMessagesAutomationRef.current = true;
      return;
    }

    useWorkflowStore.setState({
      edges: messagesAutomationSeed.edges,
      isDirty: true,
      nodes: messagesAutomationSeed.nodes,
      workflowName: messagesAutomationSeed.workflowName,
    });
    hasSeededMessagesAutomationRef.current = true;
  }, [isLoading, messagesAutomationSeed]);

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

  const checkGeometry = useGeometryRunGuard();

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

        const runnableWorkflowId = useWorkflowStore.getState().workflowId;
        if (!runnableWorkflowId) {
          throw new Error('Workflow must be saved before it can run');
        }

        if (options.saveDefaults) {
          await saveInputDefaults(inputValues);
        }

        workflowRunTracker.trackStarted();
        runStarted = true;

        const execution = await service.execute(runnableWorkflowId, {
          inputValues,
          metadata: { source: 'workflow-editor-run-panel' },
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
        logger.error('Failed to run workflow', {
          error,
          workflowId: currentWorkflowId ?? 'new',
        });
      } finally {
        setIsRunning(false);
      }
    },
    [
      checkGeometry,
      currentWorkflowId,
      getWorkflowService,
      saveInputDefaults,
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

  return (
    <WorkflowUIProvider config={workflowUiConfig}>
      <ReactFlowProvider>
        <div className="workflow-scope workflow-editor-shell flex h-full min-h-0 flex-col overflow-hidden bg-background text-foreground">
          <WorkflowNewTopbar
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
            title={workflowName || 'New workflow'}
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
                aria-label="Loading editor"
                className="min-h-0 flex-1 bg-background"
                data-testid="workflow-editor-loading-shell"
              />
            ) : (
              <LazyWorkflowEditorShell
                nodeTypes={cloudNodeTypes}
                rightPanel={
                  showRunPanel ? (
                    <WorkflowRunPanel
                      inputVariables={inputVariables}
                      isRunning={isRunning}
                      onClose={() => setShowRunPanel(false)}
                      onRun={handleRun}
                    />
                  ) : showExecutionPanel ? (
                    <ExecutionPanel
                      workflowId={currentWorkflowId ?? 'new'}
                      onClose={() => setShowExecutionPanel(false)}
                      onTerminalExecution={handleTerminalExecution}
                      runId={activeExecutionId}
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
        </div>
      </ReactFlowProvider>
    </WorkflowUIProvider>
  );
}

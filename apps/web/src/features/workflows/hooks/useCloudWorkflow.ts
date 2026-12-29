'use client';

import type { WorkflowLifecycle } from '@genfeedai/workflows/contracts';
import {
  selectIsDirty,
  selectIsSaving,
  useWorkflowStore,
} from '@genfeedai/workflows/ui/stores';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { EnvironmentService } from '@services/core/environment.service';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useCallback, useEffect, useRef } from 'react';
import type {
  WorkflowApiService,
  WorkflowInputVariable,
} from '@/features/workflows/services/workflow-api';
import { createWorkflowApiService } from '@/features/workflows/services/workflow-api';
import { selectCloudWorkflowEditKey } from '@/features/workflows/stores/cloud-workflow-snapshot';
import { useCloudWorkflowStore } from '@/features/workflows/stores/cloud-workflow-store';

interface UseCloudWorkflowOptions {
  /** Existing workflow ID to load from cloud */
  workflowId?: string;
  /** Template ID to use when creating a new workflow */
  templateId?: string;
  /** Enable auto-save when the shared store becomes dirty */
  autoSave?: boolean;
}

interface UseCloudWorkflowReturn {
  /** Whether the workflow is being loaded from the cloud */
  isLoading: boolean;
  /** Whether the workflow is being saved */
  isSaving: boolean;
  /** Cloud-specific error message, if any */
  error: string | null;
  /** Current lifecycle status */
  lifecycle: WorkflowLifecycle;
  /** Save the current workflow to the cloud */
  save: () => Promise<void>;
  /** Publish the workflow */
  publish: () => Promise<void>;
  /** Archive the workflow */
  archive: () => Promise<void>;
  /** Available brands for BrandNode */
  brands: Array<{
    id: string;
    label: string;
    slug: string;
    logoUrl?: string;
    primaryColor?: string;
  }>;
  /** Run-time input variables exposed by the workflow */
  inputVariables: WorkflowInputVariable[];
  /** Persist input values as defaults for scheduled executions */
  saveInputDefaults: (inputValues: Record<string, unknown>) => Promise<void>;
}

/**
 * Hook that initializes and manages the cloud workflow store.
 *
 * Handles:
 * - Loading an existing workflow from the cloud API on mount
 * - Auto-saving when the shared workflow store becomes dirty
 * - Providing lifecycle actions (publish, archive)
 * - Loading brands for the BrandNode
 * - Cleanup on unmount (cancel auto-save, reset state)
 *
 * @example
 * ```tsx
 * function WorkflowEditorPage({ params }: { params: { id: string } }) {
 *   const { isLoading, error, lifecycle, save, publish, archive, brands } =
 *     useCloudWorkflow({ workflowId: params.id, autoSave: true });
 *
 *   if (isLoading) return <LoadingSpinner />;
 *   if (error) return <ErrorDisplay message={error} />;
 *
 *   return <WorkflowEditor />;
 * }
 * ```
 */
export function useCloudWorkflow({
  workflowId,
  templateId,
  autoSave = true,
}: UseCloudWorkflowOptions = {}): UseCloudWorkflowReturn {
  const getService = useAuthedService(
    createWorkflowApiService,
    EnvironmentService.JWT_LABEL,
  );
  const { brandId } = useCollectionScope();
  const notificationsService = NotificationsService.getInstance();

  const bindSharedWorkflowApi = useCallback((service: WorkflowApiService) => {
    useWorkflowStore.setState({
      listWorkflows: async () => service.list(),
      loadWorkflowById: async (id: string) => {
        await useCloudWorkflowStore.getState().loadFromCloud(id, service);
      },
      saveWorkflow: async () => {
        await useCloudWorkflowStore.getState().saveToCloud(service);

        const workflowState = useWorkflowStore.getState();

        return {
          id: workflowState.workflowId ?? '',
          createdAt: undefined,
          edgeStyle: workflowState.edgeStyle,
          edges: workflowState.edges,
          groups: workflowState.groups,
          label: workflowState.workflowName,
          nodes: workflowState.nodes,
          updatedAt: undefined,
        };
      },
    });
  }, []);

  // Store ref to track if component is still mounted
  const mountedRef = useRef(true);

  // Store ref for service to avoid recreating callbacks
  const serviceRef = useRef<WorkflowApiService | null>(null);

  // Abort controller for cleanup
  const abortRef = useRef<AbortController | null>(null);
  const hasRequestedBrandsRef = useRef(false);

  // Cloud store selectors
  const isCloudLoading = useCloudWorkflowStore((s) => s.isCloudLoading);
  const isHydrated = useCloudWorkflowStore((s) => s.isHydrated);
  const cloudError = useCloudWorkflowStore((s) => s.cloudError);
  const lifecycle = useCloudWorkflowStore((s) => s.lifecycle);
  const brands = useCloudWorkflowStore((s) => s.brands);
  const isBrandsLoading = useCloudWorkflowStore((s) => s.isBrandsLoading);
  const inputVariables = useCloudWorkflowStore((s) => s.inputVariables);

  // Shared store selectors
  const isDirty = useWorkflowStore(selectIsDirty);
  const durableEditKey = useWorkflowStore(selectCloudWorkflowEditKey);
  const isSaving = useWorkflowStore(selectIsSaving);

  // use-effect-audit: ignore abortable request
  useEffect(() => {
    mountedRef.current = true;
    abortRef.current = new AbortController();
    hasRequestedBrandsRef.current = false;
    const { signal } = abortRef.current;

    // Handoff from /workflows/new: the shared store already holds this
    // workflow, including edits the route change interrupted. Keep it and let
    // autosave persist it instead of clearing the canvas and re-reading a
    // server copy that may predate those edits.
    const isHandoff =
      Boolean(workflowId) &&
      useWorkflowStore.getState().workflowId === workflowId &&
      useCloudWorkflowStore.getState().workflowId === workflowId;

    if (!isHandoff) {
      useCloudWorkflowStore.getState().resetCloudState();

      // Clear any stale workflow state before the async load completes.
      useWorkflowStore.getState().clearWorkflow();
    }

    const initialize = async () => {
      try {
        const service = await getService();
        serviceRef.current = service;
        bindSharedWorkflowApi(service);

        if (!mountedRef.current) {
          return;
        }

        // Load existing workflow if ID provided
        if (workflowId && !isHandoff) {
          await useCloudWorkflowStore
            .getState()
            .loadFromCloud(workflowId, service, signal);
        } else if (templateId) {
          useCloudWorkflowStore.getState().setPendingTemplateCreate(templateId);
        }
      } catch (error) {
        if (mountedRef.current) {
          logger.error('Failed to initialize cloud workflow', {
            error,
            workflowId,
          });
        }
      } finally {
        if (mountedRef.current) {
          useCloudWorkflowStore.getState().setHydrated(true);
        }
      }
    };

    initialize();

    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      useCloudWorkflowStore.getState().cancelAutoSave();

      // Unsaved or in-flight work stays in the stores so the next editor mount
      // can adopt it (see isHandoff); that mount resets the session otherwise.
      const { isDirty: hasUnsavedWork, isSaving: isSavingNow } =
        useWorkflowStore.getState();
      if (!hasUnsavedWork && !isSavingNow) {
        useCloudWorkflowStore.getState().resetCloudState();
      }
    };
  }, [workflowId, templateId, getService, bindSharedWorkflowApi]);

  // use-effect-audit: ignore publishes the brand to the cloud workflow store
  useEffect(() => {
    useCloudWorkflowStore.getState().setPendingBrandId(brandId || null);
  }, [brandId]);

  // use-effect-audit: ignore abortable request
  useEffect(() => {
    if (brands.length > 0 || isBrandsLoading || hasRequestedBrandsRef.current) {
      return;
    }

    const abortController = new AbortController();
    hasRequestedBrandsRef.current = true;

    const ensureBrandsLoaded = async () => {
      try {
        const service = serviceRef.current ?? (await getService());
        if (abortController.signal.aborted || !mountedRef.current) {
          return;
        }

        serviceRef.current = service;
        await useCloudWorkflowStore.getState().loadBrands(service);
      } catch (error) {
        if (!abortController.signal.aborted && mountedRef.current) {
          logger.error('Failed to load workflow brands', { error });
        }
      }
    };

    void ensureBrandsLoaded();

    return () => {
      abortController.abort();
    };
  }, [brands.length, getService, isBrandsLoading]);

  // use-effect-audit: ignore abortable request
  useEffect(() => {
    if (!autoSave || !isDirty || !mountedRef.current) {
      return;
    }

    const abortController = new AbortController();

    const scheduleAutoSave = async () => {
      try {
        const service = serviceRef.current ?? (await getService());
        if (
          abortController.signal.aborted ||
          selectCloudWorkflowEditKey(useWorkflowStore.getState()) !==
            durableEditKey
        ) {
          return;
        }

        serviceRef.current = service;
        useCloudWorkflowStore.getState().setPendingBrandId(brandId || null);
        useCloudWorkflowStore.getState().scheduleAutoSave(service, (error) => {
          logger.error('Workflow auto-save failed', { error });
        });
      } catch (error) {
        logger.error('Auto-save service initialization failed', { error });
      }
    };

    void scheduleAutoSave();

    return () => {
      abortController.abort();
      useCloudWorkflowStore.getState().cancelAutoSave();
    };
  }, [autoSave, brandId, durableEditKey, getService, isDirty]);

  const save = useCallback(async () => {
    try {
      const service = serviceRef.current ?? (await getService());
      serviceRef.current = service;
      useCloudWorkflowStore.getState().setPendingBrandId(brandId || null);
      await useCloudWorkflowStore.getState().saveToCloud(service);
    } catch (error) {
      logger.error('Manual save failed', { error });
      notificationsService.error(
        getJsonApiErrorMessage(error, 'Could not save workflow'),
      );
    }
  }, [brandId, getService, notificationsService]);

  const publish = useCallback(async () => {
    try {
      const service = serviceRef.current ?? (await getService());
      serviceRef.current = service;
      await useCloudWorkflowStore.getState().publishWorkflow(service);
    } catch (error) {
      logger.error('Publish failed', { error });
    }
  }, [getService]);

  const archive = useCallback(async () => {
    try {
      const service = serviceRef.current ?? (await getService());
      serviceRef.current = service;
      await useCloudWorkflowStore.getState().archiveWorkflow(service);
    } catch (error) {
      logger.error('Archive failed', { error });
    }
  }, [getService]);

  const saveInputDefaults = useCallback(
    async (inputValues: Record<string, unknown>) => {
      try {
        const service = serviceRef.current ?? (await getService());
        serviceRef.current = service;
        await useCloudWorkflowStore
          .getState()
          .updateInputVariableDefaults(service, inputValues);
      } catch (error) {
        logger.error('Save workflow input defaults failed', { error });
        throw error;
      }
    },
    [getService],
  );

  return {
    archive,
    brands,
    error: cloudError,
    inputVariables,
    isLoading: !isHydrated || isCloudLoading,
    isSaving,
    lifecycle,
    publish,
    save,
    saveInputDefaults,
  };
}

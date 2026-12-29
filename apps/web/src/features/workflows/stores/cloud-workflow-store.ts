import { WorkflowLifecycle } from '@genfeedai/contracts';
import { useWorkflowStore } from '@genfeedai/workflows/ui/stores';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { isCancelledRequest } from '@services/core/operation-error';
import { create } from 'zustand';
import { cloudNodeTypes } from '@/features/workflows/nodes/merged-node-types';
import {
  normalizeWorkflowNodeCollection,
  restoreWorkflowNodeTypes,
} from '@/features/workflows/nodes/node-type-normalization';
import type {
  BrandSummary,
  CloudWorkflowData,
  WorkflowApiService,
  WorkflowInputVariable,
} from '@/features/workflows/services/workflow-api';
import {
  getCloudWorkflowSnapshot,
  selectCloudWorkflowEditKey,
} from '@/features/workflows/stores/cloud-workflow-snapshot';

interface CloudWorkflowState {
  /** Cloud workflow ID (mirrors workflowStore.workflowId) */
  workflowId: string | null;
  /** Template to use when first creating a cloud workflow */
  pendingTemplateId: string | null;
  /** Metadata to attach when first creating a workflow */
  pendingCreateMetadata: Record<string, unknown> | null;
  /** Brand to attach on first create so the library brand filter can see it */
  pendingBrandId: string | null;
  /** Current lifecycle status */
  lifecycle: CloudWorkflowData['lifecycle'];
  /** Organization owning this workflow */
  organizationId: string | null;
  /**
   * Editor session epoch. Bumped when the session is reset or a load starts;
   * an async continuation that captured an older epoch belongs to a previous
   * session and must not write into either store.
   */
  sessionEpoch: number;
  /** Whether the cloud store is currently loading data */
  isCloudLoading: boolean;
  /** Whether the initial cloud hydration has completed */
  isHydrated: boolean;
  /** Cloud-specific error message */
  cloudError: string | null;
  /** Auto-save timer reference */
  autoSaveTimeoutId: ReturnType<typeof setTimeout> | null;
  /** Shared by autosave, explicit Save, Run and Publish until the latest edit lands. */
  pendingSave: Promise<void> | null;
  /** Available brands for BrandNode */
  brands: BrandSummary[];
  /** Whether brands are being loaded */
  isBrandsLoading: boolean;
  /** Input variables exposed by the workflow template/run contract */
  inputVariables: WorkflowInputVariable[];
}

interface CloudWorkflowActions {
  /** Load a workflow from the cloud API into the shared store */
  loadFromCloud: (
    workflowId: string,
    service: WorkflowApiService,
    signal?: AbortSignal,
  ) => Promise<void>;
  /** Save the current shared store state to the cloud API */
  saveToCloud: (service: WorkflowApiService) => Promise<void>;
  /** Publish the current workflow */
  publishWorkflow: (service: WorkflowApiService) => Promise<void>;
  /** Archive the current workflow */
  archiveWorkflow: (service: WorkflowApiService) => Promise<void>;
  /** Load brands for BrandNode */
  loadBrands: (service: WorkflowApiService) => Promise<void>;
  /** Persist current run values as the default values used by scheduled runs */
  updateInputVariableDefaults: (
    service: WorkflowApiService,
    inputValues: Record<string, unknown>,
  ) => Promise<void>;
  /** Schedule an auto-save after a debounce period */
  scheduleAutoSave: (
    service: WorkflowApiService,
    onError: (error: unknown) => void,
  ) => void;
  /** Cancel any pending auto-save */
  cancelAutoSave: () => void;
  /** Reset cloud state (for unmount / navigation) */
  resetCloudState: () => void;
  /** Set cloud error */
  setCloudError: (error: string | null) => void;
  /** Mark initial hydration as complete */
  setHydrated: (isHydrated: boolean) => void;
  /** Prime the next create call with template provenance */
  setPendingTemplateCreate: (
    templateId: string | null,
    metadata?: Record<string, unknown> | null,
  ) => void;
  /** Brand for the next create — matches the Automation library brand filter */
  setPendingBrandId: (brandId: string | null) => void;
}

export interface CloudWorkflowStore
  extends CloudWorkflowState,
    CloudWorkflowActions {}

const AUTO_SAVE_DEBOUNCE_MS = 2000;

/**
 * Cloud-specific workflow store.
 *
 * This store does NOT replace the shared useWorkflowStore. Instead it acts as
 * a companion store that manages cloud-specific concerns:
 *
 * - Lifecycle (draft / published / archived)
 * - API persistence (save/load via WorkflowApiService)
 * - Auto-save debouncing
 * - Brand list for BrandNode
 *
 * The actual workflow data (nodes, edges, groups) lives in the shared
 * useWorkflowStore from @genfeedai/workflows/ui.
 */
export const useCloudWorkflowStore = create<CloudWorkflowStore>()(
  (set, get) => ({
    archiveWorkflow: async (service) => {
      const { workflowId } = get();
      if (!workflowId) {
        set({ cloudError: 'Cannot archive: workflow has not been saved' });
        return;
      }

      try {
        const data = await service.archive(workflowId);
        set({ cloudError: null, lifecycle: data.lifecycle });
      } catch (error) {
        const message = getJsonApiErrorMessage(
          error,
          'Failed to archive workflow',
        );
        set({ cloudError: message });
        throw error;
      }
    },
    autoSaveTimeoutId: null,
    brands: [],
    inputVariables: [],

    cancelAutoSave: () => {
      const { autoSaveTimeoutId } = get();
      if (autoSaveTimeoutId) {
        clearTimeout(autoSaveTimeoutId);
        set({ autoSaveTimeoutId: null });
      }
    },
    cloudError: null,
    pendingSave: null,
    isBrandsLoading: false,
    isCloudLoading: false,
    isHydrated: false,
    lifecycle: WorkflowLifecycle.DRAFT,

    loadBrands: async (service) => {
      const { brands, isBrandsLoading } = get();
      if (isBrandsLoading || brands.length > 0) {
        return;
      }

      set({ isBrandsLoading: true });

      try {
        const brands = await service.listBrands();
        set({ brands, isBrandsLoading: false });
      } catch (error) {
        set({ isBrandsLoading: false });
        throw error;
      }
    },

    loadFromCloud: async (workflowId, service, signal) => {
      // A load starts a new editor session: an in-flight save or an older
      // load belongs to the previous one and is dropped when it settles.
      get().cancelAutoSave();
      useWorkflowStore.setState({ isSaving: false });
      const epoch = get().sessionEpoch + 1;
      const isSuperseded = () => get().sessionEpoch !== epoch;
      set({
        cloudError: null,
        pendingSave: null,
        isCloudLoading: true,
        sessionEpoch: epoch,
      });

      try {
        const data = await service.get(workflowId, signal);
        if (isSuperseded()) {
          return;
        }
        const supportedNodeTypes = new Set(Object.keys(cloudNodeTypes));
        const { nodes: normalizedNodes, repairs } =
          normalizeWorkflowNodeCollection(data.nodes ?? [], supportedNodeTypes);

        if (repairs.length > 0) {
          logger.warn('Cloud workflow repaired invalid node ids during load', {
            repairedNodes: repairs.map((repair) => ({
              index: repair.index,
              kind: repair.kind,
              nextId: repair.nextId || null,
              originalId: repair.originalId,
              type: repair.type,
            })),
            reportToSentry: false,
            workflowId,
          });
        }

        // Hydrate the shared workflow store with the fetched data
        const workflowStore = useWorkflowStore.getState();
        workflowStore.loadWorkflow({
          createdAt: data.createdAt,
          description: data.description ?? '',
          edgeStyle: data.edgeStyle as Parameters<
            typeof workflowStore.loadWorkflow
          >[0]['edgeStyle'],
          edges: (data.edges ?? []) as Parameters<
            typeof workflowStore.loadWorkflow
          >[0]['edges'],
          groups: data.groups,
          name: data.label,
          nodes: normalizedNodes as Parameters<
            typeof workflowStore.loadWorkflow
          >[0]['nodes'],
          updatedAt: data.updatedAt,
          version: 1,
        });

        // Set the workflowId on the shared store so execution/save knows the ID
        useWorkflowStore.setState({ isDirty: false, workflowId: data.id });

        set({
          inputVariables: data.inputVariables ?? [],
          isCloudLoading: false,
          lifecycle: data.lifecycle,
          organizationId: data.organizationId,
          workflowId: data.id,
        });
      } catch (error) {
        if (isSuperseded()) {
          return;
        }
        if (signal?.aborted || isCancelledRequest(error)) {
          set({ isCloudLoading: false });
          return;
        }
        const message = getJsonApiErrorMessage(
          error,
          'Failed to load workflow',
        );
        set({ cloudError: message, isCloudLoading: false });
        throw error;
      }
    },
    organizationId: null,
    pendingBrandId: null,
    pendingCreateMetadata: null,
    pendingTemplateId: null,

    publishWorkflow: async (service) => {
      const { workflowId, saveToCloud, sessionEpoch, pendingSave } = get();

      if (get().isCloudLoading) return;
      if (!workflowId || pendingSave || useWorkflowStore.getState().isDirty) {
        await saveToCloud(service);
      }

      if (get().sessionEpoch !== sessionEpoch) return;
      const id = get().workflowId;
      if (!id) {
        set({ cloudError: 'Cannot publish: workflow must be saved first' });
        return;
      }

      try {
        const data = await service.publish(id);
        if (get().sessionEpoch !== sessionEpoch) return;
        set({ cloudError: null, lifecycle: data.lifecycle });
      } catch (error) {
        if (get().sessionEpoch !== sessionEpoch) return;
        const message = getJsonApiErrorMessage(
          error,
          'Failed to publish workflow',
        );
        set({ cloudError: message });
        throw error;
      }
    },

    resetCloudState: () => {
      const { cancelAutoSave } = get();
      cancelAutoSave();

      set({
        autoSaveTimeoutId: null,
        cloudError: null,
        pendingSave: null,
        isCloudLoading: false,
        isHydrated: false,
        inputVariables: [],
        lifecycle: WorkflowLifecycle.DRAFT,
        organizationId: null,
        pendingBrandId: get().pendingBrandId,
        pendingCreateMetadata: null,
        pendingTemplateId: null,
        sessionEpoch: get().sessionEpoch + 1,
        workflowId: null,
      });
      // A save of the previous session never reports back (its continuation
      // is dropped), so it cannot clear the flag itself.
      useWorkflowStore.setState({ isSaving: false });
    },

    saveToCloud: async (service) => {
      const { pendingSave, sessionEpoch: epoch, cancelAutoSave } = get();
      if (pendingSave) return pendingSave;
      if (get().isCloudLoading) throw new Error('Workflow is still loading.');
      cancelAutoSave();

      const assertCurrent = () => {
        if (get().sessionEpoch !== epoch) {
          throw new DOMException('Workflow changed during save.', 'AbortError');
        }
      };
      const persist = async () => {
        for (;;) {
          const {
            inputVariables,
            pendingBrandId,
            pendingCreateMetadata,
            pendingTemplateId,
            workflowId,
          } = get();
          const workflowStore = useWorkflowStore.getState();

          // Never auto-create a workflow with no nodes: one that has never been
          // saved and currently has no nodes stays unsaved until a node is
          // added. An already-saved workflow (has a workflowId) emptied of
          // nodes still saves normally — existing empty rows are left alone.
          if (!workflowId && workflowStore.nodes.length === 0) {
            return;
          }

          useWorkflowStore.setState({ isSaving: true });
          const snapshot = getCloudWorkflowSnapshot(workflowStore);
          const snapshotKey = JSON.stringify(snapshot);
          const inputVariablesKey = JSON.stringify(inputVariables);

          const restoredNodes = restoreWorkflowNodeTypes(
            snapshot.nodes,
          ) as CloudWorkflowData['nodes'];

          const payload = {
            edgeStyle: snapshot.edgeStyle,
            edges: snapshot.edges,
            groups: snapshot.groups,
            inputVariables,
            label: snapshot.workflowName,
            nodes: restoredNodes,
          };

          let savedData: CloudWorkflowData;

          if (workflowId) {
            savedData = await service.update(workflowId, payload);
            assertCurrent();
          } else {
            savedData = await service.create({
              ...payload,
              ...(pendingBrandId ? { brandId: pendingBrandId } : {}),
              ...(pendingCreateMetadata
                ? { metadata: pendingCreateMetadata }
                : {}),
              label: payload.label || 'Untitled Workflow',
              ...(pendingTemplateId ? { templateId: pendingTemplateId } : {}),
            });

            assertCurrent();

            if (!savedData.id) {
              throw new Error('Workflow save did not return an id');
            }

            // Update IDs after first save
            set({
              pendingCreateMetadata: null,
              pendingTemplateId: null,
              workflowId: savedData.id,
            });
            useWorkflowStore.setState({ workflowId: savedData.id });
          }

          const hasConcurrentInputEdit =
            JSON.stringify(get().inputVariables) !== inputVariablesKey;
          const hasConcurrentEdit =
            selectCloudWorkflowEditKey(useWorkflowStore.getState()) !==
              snapshotKey || hasConcurrentInputEdit;

          useWorkflowStore.setState({
            isDirty: hasConcurrentEdit,
            isSaving: hasConcurrentEdit,
          });
          set({
            cloudError: null,
            inputVariables: hasConcurrentInputEdit
              ? get().inputVariables
              : (savedData.inputVariables ?? inputVariables),
          });

          if (!hasConcurrentEdit) return;
          assertCurrent();
        }
      };

      const saving = persist();
      set({ pendingSave: saving });
      try {
        await saving;
      } catch (error) {
        if (get().sessionEpoch === epoch) {
          const message = getJsonApiErrorMessage(
            error,
            'Failed to save workflow',
          );
          useWorkflowStore.setState({ isSaving: false });
          set({ cloudError: message });
        }
        throw error;
      } finally {
        if (get().pendingSave === saving) set({ pendingSave: null });
      }
    },

    scheduleAutoSave: (service, onError) => {
      const { autoSaveTimeoutId } = get();
      const workflowStore = useWorkflowStore.getState();

      if (!workflowStore.isDirty) {
        return;
      }

      // An active save already drains edits made during its request.
      if (get().pendingSave) return;

      // Clear any existing timer
      if (autoSaveTimeoutId) {
        clearTimeout(autoSaveTimeoutId);
      }

      const timeoutId = setTimeout(async () => {
        try {
          await get().saveToCloud(service);
        } catch (error) {
          if (!(error instanceof DOMException && error.name === 'AbortError'))
            onError(error);
        }
      }, AUTO_SAVE_DEBOUNCE_MS);

      set({ autoSaveTimeoutId: timeoutId });
    },

    sessionEpoch: 0,

    setCloudError: (error) => {
      set({ cloudError: error });
    },
    setHydrated: (isHydrated) => {
      set({ isHydrated });
    },
    setPendingBrandId: (brandId) => {
      set({ pendingBrandId: brandId });
    },
    setPendingTemplateCreate: (templateId, metadata = null) => {
      set({
        pendingCreateMetadata: metadata,
        pendingTemplateId: templateId,
      });
    },
    updateInputVariableDefaults: async (service, inputValues) => {
      const { inputVariables, workflowId } = get();

      if (!workflowId) {
        set({
          cloudError:
            'Cannot save workflow defaults: workflow has not been saved',
        });
        return;
      }

      const nextInputVariables = inputVariables.map((variable) => {
        if (!Object.hasOwn(inputValues, variable.key)) {
          return variable;
        }

        return {
          ...variable,
          defaultValue: inputValues[variable.key],
        };
      });

      set({ inputVariables: nextInputVariables });

      try {
        const data = await service.update(workflowId, {
          inputVariables: nextInputVariables,
        });
        set({
          cloudError: null,
          inputVariables: data.inputVariables ?? nextInputVariables,
        });
      } catch (error) {
        const message = getJsonApiErrorMessage(
          error,
          'Failed to save workflow defaults',
        );
        set({ cloudError: message, inputVariables });
        throw error;
      }
    },
    workflowId: null,
  }),
);

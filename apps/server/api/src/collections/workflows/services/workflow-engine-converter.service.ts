import type {
  WorkflowEdge,
  WorkflowInputVariable,
  WorkflowVisualNode,
} from '@api/collections/workflows/schemas/workflow.schema';
import { VISUAL_TRIGGER_NODE_TYPE_TO_EXECUTOR } from '@api/collections/workflows/services/workflow-executor.constants';
import {
  isHiddenSystemWorkflowMetadata,
  SYSTEM_WORKFLOW_PRINCIPAL_ID,
} from '@api/collections/workflows/system-workflow.contract';
import { withInnerWorkflowSteps } from '@api/collections/workflows/utils/inner-workflow-steps.util';
import {
  isMissingInputValue,
  withWorkflowBrandInput,
} from '@api/collections/workflows/utils/workflow-brand-input.util';
import { resolveWorkflowCreditCosts } from '@api/collections/workflows/utils/workflow-credit-estimate.util';
import { isWorkflowInputNodeType } from '@api/collections/workflows/workflow-node-predicates';
import { isPersistableWorkflowNodeType } from '@api/collections/workflows/workflow-version-definition';
import { WorkflowMissingInputException } from '@api/helpers/exceptions/workflow-missing-input/workflow-missing-input.exception';
import { getActionDefinition } from '@genfeedai/actions';
import type { WorkflowMissingInput } from '@genfeedai/contracts/interfaces';
import type {
  ExecutableEdge,
  ExecutableNode,
  ExecutableWorkflow,
} from '@genfeedai/workflows/engine';

import {
  InvalidWorkflowVariationsError,
  planWorkflowInputVariations,
} from '@genfeedai/workflows/engine';
import { BadRequestException } from '@nestjs/common';

export interface WorkflowDocumentShape {
  brandId?: string | null;
  currentVersion?: {
    organizationId?: string | null;
    userId?: string | null;
  } | null;
  id?: string;
  versionId?: string;
  nodes?: WorkflowVisualNode[];
  edges?: WorkflowEdge[];
  lockedNodeIds?: string[];
  metadata?: unknown;
  organizationId?: string;
  userId?: string;
}

const ENGINE_NATIVE_NODE_TYPE_TO_EXECUTOR: Record<string, string> = {
  'control-branch': 'condition',
  'control-delay': 'delay',
  'input-image': 'input-image',
  'input-video': 'input-video',
  ...VISUAL_TRIGGER_NODE_TYPE_TO_EXECUTOR,
};

const BRAND_ID_REQUIRED_NODE_TYPES = new Set([
  'aiAvatarVideo',
  'analyticsFeedback',
  'brandContext',
  'brandCover',
  'effect-captions',
  'imageGen',
  'imageGridSplit',
  'mentionTrigger',
  'motionControl',
  'musicSource',
  'newFollowerTrigger',
  'orbitBlockout',
  'postReply',
  'sendDm',
  'soundOverlay',
  'textToSpeech',
  'videoGen',
]);

/** An input of the run named inside a step's own settings, such as `${topic}`. */
const INPUT_PLACEHOLDER = /\$\{([^}]+)\}/g;

export class WorkflowEngineConverterService {
  convertToExecutableWorkflow(
    workflowDoc: WorkflowDocumentShape,
  ): ExecutableWorkflow {
    const primaryBrandId = workflowDoc.brandId ?? undefined;
    const nodes: ExecutableNode[] = (workflowDoc.nodes || []).map((node) => {
      const { variationIndex, ...persistedConfig } = this.mergeNodeConfig(node);
      const inputVariableKeys = (
        node.data as unknown as { inputVariableKeys?: unknown } | undefined
      )?.inputVariableKeys;
      const { config, executorType } = this.resolveExecutor(
        node,
        persistedConfig,
        primaryBrandId,
      );
      const nodeConfig = Array.isArray(inputVariableKeys)
        ? { ...config, inputVariableKeys }
        : config;

      return {
        cachedOutput: (node as unknown as { cachedOutput?: unknown })
          .cachedOutput,
        config: nodeConfig,
        id: node.id,
        inputs: (node as unknown as { inputs?: string[] }).inputs || [],
        isLocked: workflowDoc.lockedNodeIds?.includes(node.id) || false,
        // An action envelope's identity is its action id — falling back to the
        // `genfeedAction` wrapper type would label every node identically.
        label:
          node.data?.label ||
          (typeof nodeConfig.actionId === 'string'
            ? nodeConfig.actionId
            : node.type),
        type: executorType,
        ...(typeof variationIndex === 'number' ? { variationIndex } : {}),
      };
    });

    const edges: ExecutableEdge[] = (workflowDoc.edges || []).map((edge) => ({
      id: edge.id,
      source: edge.source,
      sourceHandle: edge.sourceHandle,
      target: edge.target,
      targetHandle: edge.targetHandle,
    }));

    const creditCosts = resolveWorkflowCreditCosts(workflowDoc.metadata);
    return {
      ...(typeof workflowDoc.brandId === 'string' && workflowDoc.brandId
        ? { brandId: workflowDoc.brandId }
        : {}),
      ...(creditCosts ? { creditCosts } : {}),
      edges,
      emitSharedEvents: !isHiddenSystemWorkflowMetadata(workflowDoc.metadata),
      id: workflowDoc.id || '',
      isCustomerWorkflow: this.resolveIsCustomerWorkflow(workflowDoc),
      lockedNodeIds: workflowDoc.lockedNodeIds || [],
      nodes,
      organizationId: workflowDoc.organizationId ?? '',
      userId: workflowDoc.userId ?? '',
      versionId: workflowDoc.versionId ?? '',
    };
  }

  private resolveIsCustomerWorkflow(
    workflowDoc: WorkflowDocumentShape,
  ): boolean {
    const versionOrganizationId = workflowDoc.currentVersion?.organizationId;
    const versionUserId = workflowDoc.currentVersion?.userId;
    if (
      versionOrganizationId === SYSTEM_WORKFLOW_PRINCIPAL_ID &&
      versionUserId === SYSTEM_WORKFLOW_PRINCIPAL_ID &&
      isHiddenSystemWorkflowMetadata(workflowDoc.metadata)
    ) {
      return false;
    }
    return true;
  }

  /**
   * Seed input nodes with the run's values and reject a run that lacks a
   * required one. Every missing required input is collected and raised at once
   * as a `WorkflowMissingInputException`, so the caller can ask for all of them.
   *
   * A selected-node run executes only the selected nodes and what they depend
   * on, so only the required inputs on that dependency graph can block it. A
   * required input the selection never reads is left out of the run instead of
   * stopping a free node because an unrelated generation branch wants a value.
   */
  applyRuntimeInputValues(
    workflowDoc: {
      inputVariables?: WorkflowInputVariable[];
      nodes?: WorkflowVisualNode[];
    },
    executableWorkflow: ExecutableWorkflow,
    inputValues: Record<string, unknown> = {},
    options: { selectedNodeIds?: readonly string[] } = {},
  ): ExecutableWorkflow {
    const workflowInputNodes = new Map(
      (workflowDoc.nodes ?? [])
        .filter((node) => isWorkflowInputNodeType(node.type))
        .map((node) => [node.id, node]),
    );
    const requiredInputs = new Set(
      (workflowDoc.inputVariables ?? [])
        .filter((variable) => variable.required)
        .map((variable) => variable.key),
    );
    const inputVariableDefaults = new Map(
      (workflowDoc.inputVariables ?? []).map((variable) => [
        variable.key,
        variable.defaultValue,
      ]),
    );
    const lockedNodeIds = new Set(executableWorkflow.lockedNodeIds);
    const reachableNodeIds = options.selectedNodeIds?.length
      ? this.collectUpstreamNodeIds(
          options.selectedNodeIds,
          executableWorkflow.edges,
        )
      : undefined;
    const missingInputs = new Map<string, WorkflowMissingInput>();
    // An input may be named like a property every object inherits.
    const readRunValue = (key: string): unknown =>
      Object.hasOwn(inputValues, key) ? inputValues[key] : undefined;
    const readInput = (key: string): unknown => {
      const value = readRunValue(key);
      return value !== undefined ? value : inputVariableDefaults.get(key);
    };
    const reportIfMissing = (key: string, value: unknown, nodeId: string) => {
      if (
        isMissingInputValue(value) &&
        requiredInputs.has(key) &&
        (!reachableNodeIds || reachableNodeIds.has(nodeId))
      ) {
        missingInputs.set(
          key,
          this.describeMissingInput(key, undefined, workflowDoc.inputVariables),
        );
      }
    };

    const nodes = executableWorkflow.nodes
      .filter((node) => {
        if (!isWorkflowInputNodeType(node.type)) {
          return true;
        }

        const sourceNode = workflowInputNodes.get(node.id);
        const inputName =
          this.readConfigString(sourceNode?.data?.config, 'inputName') ??
          node.id;
        const defaultValue =
          sourceNode?.data?.config?.defaultValue ??
          inputVariableDefaults.get(inputName);
        const runValue = readRunValue(inputName);
        const value = runValue !== undefined ? runValue : defaultValue;

        if (value !== undefined) {
          node.cachedOutput = value;
          node.isLocked = true;
          lockedNodeIds.add(node.id);
          return true;
        }

        const isRequired =
          requiredInputs.has(inputName) ||
          sourceNode?.data?.config?.required === true;

        if (
          isRequired &&
          (!reachableNodeIds || reachableNodeIds.has(node.id))
        ) {
          missingInputs.set(
            inputName,
            this.describeMissingInput(
              inputName,
              sourceNode,
              workflowDoc.inputVariables,
            ),
          );
        }

        return false;
      })
      .map((node) =>
        isWorkflowInputNodeType(node.type)
          ? { ...node }
          : this.fillStepInputs(node, executableWorkflow, {
              declared: inputVariableDefaults,
              readInput,
              reportIfMissing: (key, value) =>
                reportIfMissing(key, value, node.id),
            }),
      );

    if (missingInputs.size > 0) {
      throw new WorkflowMissingInputException([...missingInputs.values()]);
    }

    const nodeIds = new Set(nodes.map((node) => node.id));

    return {
      ...executableWorkflow,
      edges: executableWorkflow.edges.filter(
        (edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target),
      ),
      lockedNodeIds: Array.from(lockedNodeIds).filter((nodeId) =>
        nodeIds.has(nodeId),
      ),
      nodes,
    };
  }

  /** Gives a step the inputs its settings name and the ones it reads by key. */
  private fillStepInputs(
    node: ExecutableNode,
    workflow: ExecutableWorkflow,
    run: {
      declared: ReadonlyMap<string, unknown>;
      readInput: (key: string) => unknown;
      reportIfMissing: (key: string, value: unknown) => void;
    },
  ): ExecutableNode {
    const config = this.readRecord(
      this.fillInputPlaceholders(
        node.config,
        (key) => {
          const value = run.readInput(key);
          run.reportIfMissing(key, value);
          return value;
        },
        run.declared,
      ),
    );
    const nextNode = { ...node, config };
    const { inputVariableKeys } = node.config;
    for (const key of Array.isArray(inputVariableKeys)
      ? inputVariableKeys
      : []) {
      if (typeof key !== 'string') continue;
      const value = run.readInput(key);
      if (value !== undefined) config[key] = value;
      if (
        workflow.isCustomerWorkflow &&
        !this.isSuppliedElsewhere(nextNode, key, workflow.edges)
      ) {
        run.reportIfMissing(key, value);
      }
    }
    return nextNode;
  }

  private collectUpstreamNodeIds(
    nodeIds: readonly string[],
    edges: readonly ExecutableEdge[],
  ): Set<string> {
    const upstream = new Map<string, string[]>();
    for (const edge of edges) {
      upstream.set(edge.target, [
        ...(upstream.get(edge.target) ?? []),
        edge.source,
      ]);
    }

    const reachable = new Set<string>();
    const pending = [...nodeIds];
    for (let nodeId = pending.pop(); nodeId; nodeId = pending.pop()) {
      if (reachable.has(nodeId)) {
        continue;
      }
      reachable.add(nodeId);
      pending.push(...(upstream.get(nodeId) ?? []));
    }

    return reachable;
  }

  /**
   * Puts the values of the run where a step's settings name a declared input, at
   * any depth. A text that is only the placeholder takes the value as it is; an
   * input left out leaves nothing behind. Text in braces that names no input of
   * the workflow stays as written, and a filled-in value is never read again.
   */
  private fillInputPlaceholders(
    value: unknown,
    readInput: (key: string) => unknown,
    declared: ReadonlyMap<string, unknown>,
  ): unknown {
    if (typeof value === 'string') {
      const [match] = value.matchAll(INPUT_PLACEHOLDER);
      if (match?.[0] === value && declared.has(match[1])) {
        return readInput(match[1]);
      }
      return value.replace(INPUT_PLACEHOLDER, (placeholder, key: string) => {
        if (!declared.has(key)) return placeholder;
        const filled = readInput(key) ?? '';
        return typeof filled === 'object'
          ? JSON.stringify(filled)
          : String(filled);
      });
    }
    if (Array.isArray(value)) {
      return value
        .map((entry) => this.fillInputPlaceholders(entry, readInput, declared))
        .filter((entry) => entry !== undefined);
    }
    if (value !== null && typeof value === 'object') {
      // The run is stored as JSON, which has no undefined value.
      return Object.fromEntries(
        Object.entries(value)
          .map(([key, entry]): [string, unknown] => [
            key,
            this.fillInputPlaceholders(entry, readInput, declared),
          ])
          .filter(([, entry]) => entry !== undefined),
      );
    }
    return value;
  }

  /** Whether a step gets this value from its own settings or another step. */
  private isSuppliedElsewhere(
    node: ExecutableNode,
    key: string,
    edges: readonly ExecutableEdge[],
  ): boolean {
    return (
      [node.config, node.config.parameters, node.config.payload].some(
        (settings) => {
          const record = this.readRecord(settings);
          return (
            Object.hasOwn(record, key) && !isMissingInputValue(record[key])
          );
        },
      ) ||
      edges.some(
        ({ source, target, targetHandle }) =>
          target === node.id && (targetHandle ?? source) === key,
      )
    );
  }

  private describeMissingInput(
    inputName: string,
    sourceNode: WorkflowVisualNode | undefined,
    inputVariables: WorkflowInputVariable[] | undefined,
  ): WorkflowMissingInput {
    const variable = inputVariables?.find(
      (candidate) => candidate.key === inputName,
    );
    const config = sourceNode?.data?.config;
    const description =
      variable?.description ?? this.readConfigString(config, 'description');

    return {
      ...(description ? { description } : {}),
      label: variable?.label ?? sourceNode?.data?.label ?? inputName,
      name: inputName,
      type:
        variable?.type ?? this.readConfigString(config, 'inputType') ?? 'text',
      ...(variable?.validation ? { validation: variable.validation } : {}),
    };
  }

  private mergeNodeConfig(node: WorkflowVisualNode): Record<string, unknown> {
    return this.readRecord(node.data?.config);
  }

  private resolveExecutor(
    node: WorkflowVisualNode,
    persistedConfig: Record<string, unknown>,
    brandId: string | undefined,
  ): { config: Record<string, unknown>; executorType: string } {
    if (node.type === 'genfeedAction') {
      const actionId = persistedConfig.actionId;
      if (typeof actionId !== 'string' || !getActionDefinition(actionId)) {
        throw new Error(
          `Workflow node ${node.id} references unknown Genfeed action ${String(actionId)}`,
        );
      }

      return {
        config: {
          actionId,
          parameters: this.withWorkflowBrandId(
            actionId,
            this.readRecord(persistedConfig.parameters),
            brandId,
          ),
        },
        executorType: 'genfeedAction',
      };
    }

    if (!isPersistableWorkflowNodeType(node.type)) {
      throw new Error(
        `Workflow node ${node.id} uses unsupported product node type ${node.type}; use a registered Genfeed action node`,
      );
    }

    return {
      config: this.withWorkflowBrandId(node.type, persistedConfig, brandId),
      executorType: ENGINE_NATIVE_NODE_TYPE_TO_EXECUTOR[node.type] ?? node.type,
    };
  }

  private withWorkflowBrandId(
    nodeType: string,
    config: Record<string, unknown>,
    brandId: string | undefined,
  ): Record<string, unknown> {
    if (
      !brandId ||
      !BRAND_ID_REQUIRED_NODE_TYPES.has(nodeType) ||
      typeof config.brandId === 'string'
    ) {
      return config;
    }

    return { ...config, brandId };
  }

  private readConfigString(
    config: Record<string, unknown> | undefined,
    key: string,
  ): string | undefined {
    const value = config?.[key];
    return typeof value === 'string' ? value : undefined;
  }

  private readRecord(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }
}

/** Select branches on the pinned definition before missing inputs can remove nodes or edges. */
export function prepareWorkflowRunGraph(
  converter: Pick<
    WorkflowEngineConverterService,
    'convertToExecutableWorkflow' | 'applyRuntimeInputValues'
  >,
  savedDocument: WorkflowDocumentShape & {
    inputVariables?: WorkflowInputVariable[];
  },
  inputValues: Record<string, unknown>,
  options?: { selectedNodeIds?: readonly string[] },
) {
  const runInputs = withWorkflowBrandInput(savedDocument, inputValues);
  const document = withInnerWorkflowSteps(savedDocument, runInputs);
  const definition = converter.convertToExecutableWorkflow(document);
  try {
    const plan = planWorkflowInputVariations(definition, runInputs);
    return {
      workflow: converter.applyRuntimeInputValues(
        document,
        plan.workflow,
        runInputs,
        options,
      ),
      skippedNodes: definition.nodes.filter((node) =>
        plan.skippedNodeIds.has(node.id),
      ),
    };
  } catch (error: unknown) {
    if (error instanceof InvalidWorkflowVariationsError)
      throw new BadRequestException(error.message);
    throw error;
  }
}

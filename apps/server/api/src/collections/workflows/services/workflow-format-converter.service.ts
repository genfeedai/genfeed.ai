import { isPersistableWorkflowNodeType } from '@api/collections/workflows/workflow-version-definition';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import { getWorkflowActionIdForNodeType } from '@genfeedai/workflows/nodes';
import { Injectable } from '@nestjs/common';

interface CoreWorkflowNode {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: Record<string, unknown>;
}

interface CoreWorkflowEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
}

export interface CoreWorkflowFormat {
  name?: string;
  description?: string;
  nodes: CoreWorkflowNode[];
  edges: CoreWorkflowEdge[];
  version?: number;
}

interface CloudWorkflowNode {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: {
    label: string;
    config?: Record<string, unknown>;
    inputVariableKeys?: string[];
  };
}

export interface CloudWorkflowFormat {
  name?: string;
  description?: string;
  nodes: CloudWorkflowNode[];
  edges: CoreWorkflowEdge[];
}

export interface ConversionResult {
  workflow: CloudWorkflowFormat;
  warnings: string[];
  unmappedNodeTypes: string[];
}

const WORKFLOW_INPUT_TYPES = {
  audioInput: 'audio',
  imageInput: 'image',
  'input-prompt': 'text',
  videoInput: 'video',
} as const satisfies Readonly<Record<string, string>>;

const NODE_DATA_META_KEYS = new Set([
  'cachedOutput',
  'color',
  'comment',
  'config',
  'error',
  'inputVariableKeys',
  'isLocked',
  'label',
  'lockTimestamp',
  'progress',
  'status',
]);

function readInputVariableKeys(data: Record<string, unknown>): string[] {
  return Array.isArray(data.inputVariableKeys)
    ? data.inputVariableKeys.filter(
        (key): key is string => typeof key === 'string',
      )
    : [];
}

function extractParameters(
  data: Record<string, unknown>,
): Record<string, unknown> {
  const parameters = { ...readRecord(data.config) };
  for (const [key, value] of Object.entries(data)) {
    if (!NODE_DATA_META_KEYS.has(key) && value !== undefined) {
      parameters[key] = value;
    }
  }
  return parameters;
}

@Injectable()
export class WorkflowFormatConverterService {
  convertCoreToCloud(workflow: CoreWorkflowFormat): ConversionResult {
    return this.toActionGraph(workflow);
  }

  ensureCloudFormat(
    workflow: CoreWorkflowFormat | CloudWorkflowFormat,
  ): ConversionResult {
    return this.toActionGraph(workflow);
  }

  private toActionGraph(
    workflow: CoreWorkflowFormat | CloudWorkflowFormat,
  ): ConversionResult {
    return {
      unmappedNodeTypes: [],
      warnings: [],
      workflow: {
        description: workflow.description,
        edges: workflow.edges,
        name: workflow.name,
        nodes: workflow.nodes.map((node) => this.toActionNode(node)),
      },
    };
  }

  private toActionNode(
    node: CoreWorkflowNode | CloudWorkflowNode,
  ): CloudWorkflowNode {
    const data = readRecord(node.data);
    const label = typeof data.label === 'string' ? data.label : node.type;
    const inputVariableKeys = readInputVariableKeys(data);

    if (node.type === 'genfeedAction') {
      const config = readRecord(data.config);
      const actionId = config.actionId;
      if (
        typeof actionId !== 'string' ||
        !getWorkflowActionIdForNodeType(actionId)
      ) {
        throw new Error(
          `Workflow node ${node.id} references unknown Genfeed action ${String(actionId)}`,
        );
      }

      return {
        ...node,
        data: {
          ...(inputVariableKeys.length > 0 ? { inputVariableKeys } : {}),
          config: {
            actionId,
            parameters: readRecord(config.parameters),
          },
          label,
        },
        type: 'genfeedAction',
      };
    }

    const inputType = (
      WORKFLOW_INPUT_TYPES as Readonly<Record<string, string>>
    )[node.type];
    if (inputType) {
      const parameters = extractParameters(data);
      const defaultValue =
        parameters[inputType] ?? parameters.defaultValue ?? parameters.value;

      return {
        ...node,
        data: {
          config: {
            ...(defaultValue !== undefined ? { defaultValue } : {}),
            inputName:
              typeof parameters.inputName === 'string'
                ? parameters.inputName
                : node.id,
            inputType,
            required: parameters.required === true,
          },
          label,
        },
        type: 'workflowInput',
      };
    }

    if (isPersistableWorkflowNodeType(node.type)) {
      return {
        ...node,
        data: {
          ...(inputVariableKeys.length > 0 ? { inputVariableKeys } : {}),
          config: extractParameters(data),
          label,
        },
      };
    }

    const actionId = getWorkflowActionIdForNodeType(node.type);
    if (!actionId) {
      throw new Error(
        `Workflow node ${node.id} uses unsupported product node type ${node.type}; use a registered Genfeed action node`,
      );
    }

    return {
      ...node,
      data: {
        ...(inputVariableKeys.length > 0 ? { inputVariableKeys } : {}),
        config: {
          actionId,
          parameters: extractParameters(data),
        },
        label,
      },
      type: 'genfeedAction',
    };
  }
}

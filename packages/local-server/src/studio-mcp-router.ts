import {
  AGENT_EXTERNAL_RUNTIME_KEYS,
  isAgentExternalRuntimeKey,
} from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import type {
  DesktopCreativeDecisionKind,
  IDesktopCreativeDecisionItem,
  IDesktopCreativeDecisionOption,
  IDesktopLocalDelegateTaskRequest,
  IDesktopLocalDelegationRecord,
} from '@genfeedai/contracts/desktop';
import {
  getContentSpecialist,
  isContentSpecialistRole,
  listContentSpecialists,
} from './content-specialist-roster';
import type { CreateCreativeDecisionInput } from './local-run-store';

export interface StudioMcpHost {
  cancelDelegation: (taskId: string) => IDesktopLocalDelegationRecord | null;
  createDecision: (
    input: CreateCreativeDecisionInput,
  ) => IDesktopCreativeDecisionItem;
  delegateTask: (
    input: IDesktopLocalDelegateTaskRequest,
  ) => IDesktopLocalDelegationRecord;
  getDecision: (decisionId: string) => IDesktopCreativeDecisionItem | null;
  getDelegation: (taskId: string) => IDesktopLocalDelegationRecord | null;
  listDelegations: (parentThreadId?: string) => IDesktopLocalDelegationRecord[];
}

export interface StudioMcpCallerContext {
  readonly brandId?: string | null;
  readonly threadId: string;
  readonly turnId: string;
  readonly workspaceFolder?: string | null;
}

const STUDIO_MCP_PROTOCOL_VERSION = '2025-03-26';

const STUDIO_MCP_TOOLS = [
  {
    description:
      'List dedicated Genfeed content-creation specialist roles, their default workflows, and recommended local runtimes.',
    inputSchema: {
      additionalProperties: false,
      properties: {},
      type: 'object',
    },
    name: 'studio_list_specialists',
  },
  {
    description:
      'Delegate a content deliverable to an isolated specialist child thread bound to a catalog workflow.',
    inputSchema: {
      additionalProperties: false,
      properties: {
        brandId: { type: 'string' },
        brief: {
          description: 'Self-contained creative brief for the specialist.',
          type: 'string',
        },
        model: { type: 'string' },
        role: {
          enum: [
            'orchestrator',
            'discovery_hooks',
            'social_copywriter',
            'visual_thumbnail',
            'video_storyboard',
            'local_video_finisher',
            'long_form_seo',
            'brand_architect',
          ],
          type: 'string',
        },
        runtimeKey: { type: 'string' },
        title: { type: 'string' },
        workflowSlug: { type: 'string' },
        workspaceFolder: { type: 'string' },
      },
      required: ['role', 'title', 'brief'],
      type: 'object',
    },
    name: 'delegate_content_task',
  },
  {
    description:
      'Inspect a delegated content task by taskId, or list all child tasks for the current parent thread.',
    inputSchema: {
      additionalProperties: false,
      properties: {
        taskId: { type: 'string' },
      },
      type: 'object',
    },
    name: 'content_task_status',
  },
  {
    description: 'Cancel an active or queued delegated content task by taskId.',
    inputSchema: {
      additionalProperties: false,
      properties: {
        taskId: { type: 'string' },
      },
      required: ['taskId'],
      type: 'object',
    },
    name: 'content_task_cancel',
  },
  {
    description:
      'Open a structured Creative Decision Inbox item (3-up variation pick, storyboard approval before video credits, or publish confirmation). Pause dependent work and poll studio_decision_status until answered or withdrawn. Only proceed on explicit approval.',
    inputSchema: {
      additionalProperties: false,
      properties: {
        description: { type: 'string' },
        kind: {
          enum: [
            'variation_pick',
            'storyboard_approval',
            'publish_confirm',
            'tool_permission',
          ],
          type: 'string',
        },
        options: {
          items: {
            properties: {
              description: { type: 'string' },
              id: { type: 'string' },
              label: { type: 'string' },
              previewUrl: { type: 'string' },
              requireReason: { type: 'boolean' },
            },
            required: ['id', 'label'],
            type: 'object',
          },
          minItems: 1,
          type: 'array',
        },
        title: { type: 'string' },
      },
      required: ['kind', 'title', 'options'],
      type: 'object',
    },
    name: 'studio_request_decision',
  },
  {
    name: 'studio_decision_status',
    description:
      'Resume a decision requested by this turn. Wait while pending. Stop on withdrawal. Apply the selected option and reason when answered.',
    inputSchema: {
      additionalProperties: false,
      properties: { decisionId: { type: 'string' } },
      required: ['decisionId'],
      type: 'object',
    },
  },
] as const;

function parseDecisionKind(value: unknown): DesktopCreativeDecisionKind | null {
  if (
    value === 'publish_confirm' ||
    value === 'storyboard_approval' ||
    value === 'tool_permission' ||
    value === 'variation_pick'
  ) {
    return value;
  }
  return null;
}

function parseDecisionOptions(raw: unknown): IDesktopCreativeDecisionOption[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const options: IDesktopCreativeDecisionOption[] = [];
  const seenIds = new Set<string>();
  for (const entry of raw) {
    if (
      !isRecord(entry) ||
      typeof entry.id !== 'string' ||
      !entry.id.trim() ||
      typeof entry.label !== 'string' ||
      !entry.label.trim()
    ) {
      continue;
    }
    const optionId = entry.id.trim();
    if (seenIds.has(optionId)) {
      // Duplicate ids make an answer ambiguous; flag the whole request invalid.
      return [];
    }
    seenIds.add(optionId);
    options.push({
      ...(typeof entry.description === 'string' && entry.description.trim()
        ? { description: entry.description.trim() }
        : {}),
      id: entry.id.trim(),
      label: entry.label.trim(),
      ...(typeof entry.previewUrl === 'string' && entry.previewUrl.trim()
        ? { previewUrl: entry.previewUrl.trim() }
        : {}),
      ...(typeof entry.requireReason === 'boolean'
        ? { requireReason: entry.requireReason }
        : {}),
    });
  }
  return options;
}

function toolSuccess(
  structured: Record<string, unknown>,
): Record<string, unknown> {
  return {
    content: [{ text: JSON.stringify(structured), type: 'text' }],
    structuredContent: structured,
  };
}

function toolError(message: string): Record<string, unknown> {
  return {
    content: [{ text: message, type: 'text' }],
    isError: true,
  };
}

function executeToolCall(
  host: StudioMcpHost,
  caller: StudioMcpCallerContext,
  toolName: string,
  args: Record<string, unknown>,
): Record<string, unknown> {
  if (toolName === 'studio_list_specialists') {
    return toolSuccess({ specialists: listContentSpecialists() });
  }

  if (toolName === 'delegate_content_task') {
    if (!isContentSpecialistRole(args.role)) {
      return toolError('Invalid specialist role.');
    }
    const title = typeof args.title === 'string' ? args.title.trim() : '';
    const brief = typeof args.brief === 'string' ? args.brief.trim() : '';
    if (!title || !brief) {
      return toolError('`title` and `brief` are required.');
    }
    const runtimeKey = isAgentExternalRuntimeKey(args.runtimeKey)
      ? args.runtimeKey
      : undefined;
    const brandId = caller.brandId;
    if (
      typeof args.brandId === 'string' &&
      args.brandId.trim() &&
      args.brandId.trim() !== brandId
    ) {
      return toolError('A specialist must use the parent brand.');
    }
    const specialist = getContentSpecialist(args.role);
    const effectiveRuntimeKey = runtimeKey ?? specialist.defaultRuntimeKey;
    const canInheritWorkspace =
      specialist.requiresWorkspaceFolder ||
      effectiveRuntimeKey === AGENT_EXTERNAL_RUNTIME_KEYS.CLAUDE_CLI;
    const workspaceFolder =
      typeof args.workspaceFolder === 'string' && args.workspaceFolder.trim()
        ? args.workspaceFolder.trim()
        : canInheritWorkspace
          ? (caller.workspaceFolder ?? undefined)
          : undefined;
    try {
      const record = host.delegateTask({
        ...(brandId ? { brandId } : {}),
        brief,
        ...(typeof args.model === 'string' && args.model.trim()
          ? { model: args.model.trim() }
          : {}),
        parentThreadId: caller.threadId,
        role: args.role,
        ...(runtimeKey ? { runtimeKey } : {}),
        title,
        ...(typeof args.workflowSlug === 'string' && args.workflowSlug.trim()
          ? { workflowSlug: args.workflowSlug.trim() }
          : {}),
        ...(workspaceFolder ? { workspaceFolder } : {}),
      });
      return toolSuccess({ delegation: record });
    } catch {
      return toolError(
        'Unable to delegate. Check the catalog workflow and task parameters.',
      );
    }
  }

  if (toolName === 'content_task_status') {
    const taskId = typeof args.taskId === 'string' ? args.taskId.trim() : '';
    if (taskId) {
      const delegation = host.getDelegation(taskId);
      // Only expose delegations owned by the calling parent thread.
      if (!delegation || delegation.parentThreadId !== caller.threadId) {
        return toolError(`Delegated task "${taskId}" was not found.`);
      }
      return toolSuccess({ delegation });
    }
    return toolSuccess({
      delegations: host.listDelegations(caller.threadId),
    });
  }

  if (toolName === 'content_task_cancel') {
    const taskId = typeof args.taskId === 'string' ? args.taskId.trim() : '';
    if (!taskId) {
      return toolError('`taskId` is required.');
    }
    const owned = host.getDelegation(taskId);
    if (!owned || owned.parentThreadId !== caller.threadId) {
      return toolError(`Delegated task "${taskId}" was not found.`);
    }
    const cancelled = host.cancelDelegation(taskId);
    if (!cancelled) {
      return toolError(`Delegated task "${taskId}" was not found.`);
    }
    return toolSuccess({ delegation: cancelled });
  }

  if (toolName === 'studio_decision_status') {
    const decision =
      typeof args.decisionId === 'string'
        ? host.getDecision(args.decisionId.trim())
        : null;
    if (
      !decision ||
      decision.threadId !== caller.threadId ||
      decision.turnId !== caller.turnId
    ) {
      return toolError('Decision not found.');
    }
    return toolSuccess({ decision });
  }

  if (toolName === 'studio_request_decision') {
    const kind = parseDecisionKind(args.kind);
    const title = typeof args.title === 'string' ? args.title.trim() : '';
    const options = parseDecisionOptions(args.options);
    if (!kind || !title || options.length === 0) {
      return toolError(
        '`kind`, `title`, and at least one option with a unique `id` are required.',
      );
    }
    const decision = host.createDecision({
      ...(typeof args.description === 'string' && args.description.trim()
        ? { description: args.description.trim() }
        : {}),
      kind,
      options,
      threadId: caller.threadId,
      title,
      turnId: caller.turnId,
    });
    return toolSuccess({ decision });
  }

  return toolError(`Unknown studio tool "${toolName}".`);
}

/**
 * Handles JSON-RPC 2.0 MCP calls on `/mcp/studio` for thread-scoped local
 * content-creation orchestration and Creative Decision Inbox requests.
 */
export function handleStudioMcpJsonRpc(params: {
  bodyText: string;
  caller: StudioMcpCallerContext;
  host: StudioMcpHost;
}): { body: Record<string, unknown> | null; statusCode: number } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(params.bodyText);
  } catch {
    return {
      body: {
        error: { code: -32700, message: 'Invalid JSON payload.' },
        id: null,
        jsonrpc: '2.0',
      },
      statusCode: 400,
    };
  }

  if (!isRecord(parsed) || typeof parsed.method !== 'string') {
    return {
      body: {
        error: { code: -32600, message: 'Invalid JSON-RPC request.' },
        id: null,
        jsonrpc: '2.0',
      },
      statusCode: 400,
    };
  }

  const id =
    typeof parsed.id === 'string' || typeof parsed.id === 'number'
      ? parsed.id
      : null;

  if (parsed.method === 'notifications/initialized') {
    return { body: null, statusCode: 202 };
  }

  if (parsed.method === 'initialize') {
    return {
      body: {
        id,
        jsonrpc: '2.0',
        result: {
          capabilities: { tools: {} },
          protocolVersion: STUDIO_MCP_PROTOCOL_VERSION,
          serverInfo: {
            name: 'genfeed-studio',
            version: '0.1.0',
          },
        },
      },
      statusCode: 200,
    };
  }

  if (parsed.method === 'tools/list') {
    return {
      body: {
        id,
        jsonrpc: '2.0',
        result: { tools: STUDIO_MCP_TOOLS },
      },
      statusCode: 200,
    };
  }

  if (parsed.method === 'tools/call') {
    const callParams = isRecord(parsed.params) ? parsed.params : {};
    const toolName =
      typeof callParams.name === 'string' ? callParams.name.trim() : '';
    const args = isRecord(callParams.arguments) ? callParams.arguments : {};
    return {
      body: {
        id,
        jsonrpc: '2.0',
        result: executeToolCall(params.host, params.caller, toolName, args),
      },
      statusCode: 200,
    };
  }

  return {
    body: {
      error: {
        code: -32601,
        message: `Unsupported studio MCP method "${parsed.method}".`,
      },
      id,
      jsonrpc: '2.0',
    },
    statusCode: 200,
  };
}

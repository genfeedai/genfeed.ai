import { CODED_MOTION_RENDER_TOOLS } from '@api/services/agent-orchestrator/constants/coded-motion-guidance.constant';
import type { AgentChatRequest } from '@api/services/agent-orchestrator/interfaces/agent-chat.interface';
import { getToolDefinitions } from '@api/services/agent-orchestrator/tools/agent-tool-registry';
import {
  resolveAgentRoutingPlugins,
  resolveAgentRoutingPolicy,
} from '@api/services/agent-orchestrator/utils/agent-routing-policy.util';
import { THREAD_TITLE_INSTRUCTION } from '@api/services/agent-orchestrator/utils/agent-thread-title-tag.util';
import type {
  OpenRouterMessage,
  OpenRouterPlugin,
  OpenRouterTool,
} from '@api/services/integrations/openrouter/dto/openrouter.dto';
import type { CuratedActionName } from '@genfeedai/actions';
import { RouterPriority } from '@genfeedai/contracts';
import { AGENT_CHAT_MODEL_KEYS } from '@genfeedai/contracts/constants';
import { isRecord } from '@genfeedai/utils/data/extract.util';

const GEMINI_FUNCTION_SCHEMA_KEYS = new Set([
  '$defs',
  '$ref',
  'anyOf',
  'description',
  'enum',
  'format',
  'items',
  'nullable',
  'properties',
  'required',
  'type',
]);

/**
 * Gemini function declarations accept a documented OpenAPI subset. Keep the
 * canonical tool contract unchanged for runtime validation and remove only
 * provider-unsupported annotations/constraints from the declaration sent to
 * Gemini. Property names and definition names are data, not schema keywords.
 */
function toGeminiFunctionSchema(
  schema: Record<string, unknown>,
): Record<string, unknown> {
  const projected = Object.fromEntries(
    Object.entries(schema).flatMap(([key, value]) => {
      if (!GEMINI_FUNCTION_SCHEMA_KEYS.has(key)) return [];
      if (
        key === 'enum' &&
        Array.isArray(value) &&
        !value.every((entry) => typeof entry === 'string')
      )
        return [];

      if ((key === 'properties' || key === '$defs') && isRecord(value)) {
        return [
          [
            key,
            Object.fromEntries(
              Object.entries(value).map(([name, nestedSchema]) => [
                name,
                isRecord(nestedSchema)
                  ? toGeminiFunctionSchema(nestedSchema)
                  : nestedSchema,
              ]),
            ),
          ],
        ];
      }

      if (key === 'items' && isRecord(value)) {
        return [[key, toGeminiFunctionSchema(value)]];
      }

      if (key === 'anyOf' && Array.isArray(value)) {
        return [
          [
            key,
            value.map((candidate) =>
              isRecord(candidate)
                ? toGeminiFunctionSchema(candidate)
                : candidate,
            ),
          ],
        ];
      }

      return [[key, value]];
    }),
  );
  if (
    Array.isArray(schema.enum) &&
    !schema.enum.every((entry) => typeof entry === 'string')
  ) {
    projected.description = `${typeof schema.description === 'string' ? `${schema.description} ` : ''}Allowed values: ${schema.enum.map((entry) => JSON.stringify(entry)).join(', ')}.`;
  }
  return projected;
}

function resolveProviderToolDefinitions(
  model: string,
  tools: OpenRouterTool[],
): OpenRouterTool[] {
  if (!model.startsWith('google/gemini-')) return tools;

  return tools.map((tool) => ({
    ...tool,
    function: {
      ...tool.function,
      parameters: toGeminiFunctionSchema(tool.function.parameters),
    },
  }));
}

const ONBOARDING_ONLY_TOOLS: CuratedActionName[] = ['scan_brand_url'];

export function resolveBlockedTools(
  isCodedMotionAvailable = true,
): CuratedActionName[] | undefined {
  return [
    ...ONBOARDING_ONLY_TOOLS,
    ...(isCodedMotionAvailable ? [] : CODED_MOTION_RENDER_TOOLS),
  ];
}

export function buildToolDefinitions(
  allowedTools?: CuratedActionName[],
  blockedTools?: CuratedActionName[],
): OpenRouterTool[] {
  const all = getToolDefinitions();
  const allowed = allowedTools
    ? all.filter((t) => allowedTools.includes(t.name as CuratedActionName))
    : all;
  const filtered = blockedTools
    ? allowed.filter((tool) =>
        blockedTools.every((blockedTool) => blockedTool !== tool.name),
      )
    : allowed;

  return filtered.map((tool) => ({
    function: {
      description: tool.description,
      name: tool.name,
      parameters: tool.parameters,
    },
    type: 'function' as const,
  }));
}

export function mergeAllowedTools(
  preferred?: CuratedActionName[],
  scoped?: CuratedActionName[],
): CuratedActionName[] | undefined {
  if (preferred && scoped) {
    return preferred.filter((tool) => scoped.includes(tool));
  }

  return scoped ?? preferred;
}

/** Tools allowed when the user prompt looks like a turbo-run intent. */
export const TURBO_RUN_SCOPED_ALLOWED_TOOLS: CuratedActionName[] = [
  'generate_turbo_content',
  'review_turbo_items',
  'get_current_brand',
  'get_brands',
  'get_review_queue',
];

export function buildAgentChatCompletionParams(params: {
  autoAllowedModelKeys?: string[];
  defaultModelKey: string;
  /**
   * Concrete registry key the auto-routing decision chose (#4865). When set,
   * the round dispatches it directly and the gateway's `auto-router` plugin,
   * its `allowed_models` list and `session_id` are all left off — Genfeed has
   * already made the choice they exist to make. Unset keeps today's request
   * byte-for-byte.
   */
  dispatchModelKey?: string;
  /** Typed decision's web-search answer; unset keeps the keyword outcome. */
  isWebSearchNeeded?: boolean;
  messages: OpenRouterMessage[];
  model: string;
  prompt: string;
  prioritize?: RouterPriority;
  seedTitle?: string;
  source?: AgentChatRequest['source'];
  tools: OpenRouterTool[];
  sessionId?: string;
  /** `none` keeps the tool definitions but forbids calling them (wrap-up round). */
  toolChoice?: 'auto' | 'none';
}): {
  max_tokens: number;
  messages: OpenRouterMessage[];
  model: string;
  plugins?: OpenRouterPlugin[];
  temperature: number;
  tool_choice: 'auto' | 'none';
  tools: OpenRouterTool[];
} {
  // The web policy is judged on the model the turn REQUESTED, not on the key
  // the decision routed it to: routing to a concrete model must not silently
  // turn web search off for a turn that asked for the platform default.
  const routingPolicy = resolveAgentRoutingPolicy({
    defaultModelKey: params.defaultModelKey,
    isWebSearchNeeded: params.isWebSearchNeeded,
    model: params.model,
    prompt: params.prompt,
  });
  const routingPlugins = resolveAgentRoutingPlugins(routingPolicy) ?? [];
  const isGatewayAutoRouted =
    params.model === AGENT_CHAT_MODEL_KEYS.OPENROUTER_AUTO &&
    params.dispatchModelKey === undefined;
  const dispatchModel = params.dispatchModelKey ?? params.model;
  const plugins = isGatewayAutoRouted
    ? [
        ...routingPlugins,
        {
          allowed_models: params.autoAllowedModelKeys ?? [],
          cost_tier:
            params.prioritize === RouterPriority.QUALITY
              ? ('max' as const)
              : params.prioritize === RouterPriority.COST
                ? ('low' as const)
                : ('medium' as const),
          id: 'auto-router',
        },
      ]
    : routingPlugins;
  const titleInstruction = params.seedTitle?.trim()
    ? [
        {
          content: THREAD_TITLE_INSTRUCTION,
          role: 'system' as const,
        },
      ]
    : [];

  return {
    max_tokens: 4096,
    messages: [...titleInstruction, ...params.messages],
    model: dispatchModel,
    ...(plugins.length > 0 ? { plugins } : {}),
    ...(isGatewayAutoRouted && params.sessionId
      ? { session_id: params.sessionId }
      : {}),
    temperature: 0.7,
    tool_choice: params.toolChoice ?? 'auto',
    tools: resolveProviderToolDefinitions(dispatchModel, params.tools),
  };
}

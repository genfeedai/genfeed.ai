/**
 * Prompt caching for providers that only cache on request.
 *
 * OpenAI, DeepSeek and Gemini cache on their own. Anthropic models, direct or
 * through OpenRouter, cache nothing unless a block carries `cache_control`, so
 * every agent round would pay full price for the whole prompt again.
 *
 * https://openrouter.ai/docs/guides/best-practices/prompt-caching
 * and the prompt caching page of the Claude API docs.
 */

import type {
  OpenRouterCacheControl,
  OpenRouterChatCompletionParams,
  OpenRouterMessage,
  OpenRouterMessageContentPart,
} from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { AGENT_CHAT_MODEL_KEYS } from '@genfeedai/contracts/constants';

export const PROMPT_CACHE_CONTROL: OpenRouterCacheControl = {
  type: 'ephemeral',
};

/** Price of a cached token relative to an uncached input token. */
const CACHE_WRITE_RATE = 1.25;
const CACHE_READ_RATE = 0.1;
const DISCOUNTED_CACHE_READ_RATE = 0.05;
const DISCOUNTED_CACHE_READ_MODELS: readonly string[] = [
  AGENT_CHAT_MODEL_KEYS.CLAUDE_OPUS_5_5,
  AGENT_CHAT_MODEL_KEYS.CLAUDE_SONNET_5_5,
];

type PromptCacheRequest = Pick<
  OpenRouterChatCompletionParams,
  'messages' | 'model' | 'response_format' | 'tools'
>;

export interface PromptCacheUsage {
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  model: string;
  promptTokens: number;
}

function isAnthropicModel(model: string): boolean {
  return model.startsWith('anthropic/');
}

/**
 * A cache write costs more than a plain read of the same tokens, so only
 * requests that will be followed by another one are marked: tool loops and
 * conversations. A single-shot completion would pay the premium for nothing.
 */
export function needsExplicitPromptCache({
  messages,
  model,
  response_format,
  tools,
}: PromptCacheRequest): boolean {
  if (!isAnthropicModel(model)) {
    return false;
  }

  if (tools?.length) {
    return true;
  }

  return (
    !response_format &&
    messages.some(({ role }) => role === 'assistant' || role === 'tool')
  );
}

/** The content with a breakpoint on its last text, or null when it has none. */
function markContent(
  content: OpenRouterMessage['content'],
): OpenRouterMessageContentPart[] | null {
  const parts =
    typeof content === 'string'
      ? [{ text: content, type: 'text' }]
      : (content ?? []);
  const target = [...parts]
    .reverse()
    .find((part) => part.type === 'text' && part.text);

  if (!target) {
    return null;
  }

  return parts.map((part) =>
    part === target ? { ...part, cache_control: PROMPT_CACHE_CONTROL } : part,
  );
}

function markLastMessage(
  messages: OpenRouterMessage[],
  isCandidate: (message: OpenRouterMessage, index: number) => boolean,
): void {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!isCandidate(message, index)) {
      continue;
    }

    const content = markContent(message.content);
    if (content) {
      messages[index] = { ...message, content };
      return;
    }
  }
}

/**
 * OpenRouter request with up to three of Anthropic's four breakpoints: the
 * tool definitions, the system prompt, and the conversation so far. The next
 * round reads each prefix back instead of prefilling it again.
 */
export function applyOpenRouterPromptCache(
  params: OpenRouterChatCompletionParams,
): OpenRouterChatCompletionParams {
  if (!needsExplicitPromptCache(params)) {
    return params;
  }

  const messages = [...params.messages];
  const firstTurn = messages.findIndex(({ role }) => role !== 'system');
  const systemEnd = firstTurn === -1 ? messages.length : firstTurn;
  markLastMessage(messages, (_message, index) => index < systemEnd);
  markLastMessage(messages, ({ role }) => role !== 'system');

  const { tools } = params;
  return {
    ...params,
    messages,
    ...(tools?.length
      ? {
          tools: tools.map((tool, index) =>
            index === tools.length - 1
              ? { ...tool, cache_control: PROMPT_CACHE_CONTROL }
              : tool,
          ),
        }
      : {}),
  };
}

/**
 * Prompt tokens weighted by what each one costs, for token-priced models.
 * `promptTokens` is the whole prompt, cached tokens included.
 */
export function toBillablePromptTokens({
  cacheReadTokens = 0,
  cacheWriteTokens = 0,
  model,
  promptTokens,
}: PromptCacheUsage): number {
  if (!isAnthropicModel(model)) {
    return promptTokens;
  }

  const readRate = DISCOUNTED_CACHE_READ_MODELS.some((key) =>
    model.startsWith(key),
  )
    ? DISCOUNTED_CACHE_READ_RATE
    : CACHE_READ_RATE;

  return (
    Math.max(0, promptTokens - cacheReadTokens - cacheWriteTokens) +
    cacheWriteTokens * CACHE_WRITE_RATE +
    cacheReadTokens * readRate
  );
}

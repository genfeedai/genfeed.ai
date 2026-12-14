import {
  applyOpenRouterPromptCache,
  needsExplicitPromptCache,
  toBillablePromptTokens,
} from '@api/services/integrations/llm/prompt-cache.util';
import type { OpenRouterChatCompletionParams } from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { AGENT_CHAT_MODEL_KEYS } from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';

const CACHED = { type: 'ephemeral' };

const tool = (name: string) => ({
  function: { description: name, name, parameters: { type: 'object' } },
  type: 'function' as const,
});

const agentRound = (
  overrides: Partial<OpenRouterChatCompletionParams> = {},
): OpenRouterChatCompletionParams => ({
  messages: [
    { content: 'System prompt', role: 'system' },
    { content: 'Saved memories', role: 'system' },
    { content: 'Make a post', role: 'user' },
    {
      content: null,
      role: 'assistant',
      tool_calls: [
        {
          function: { arguments: '{}', name: 'lookup' },
          id: 'call-1',
          type: 'function',
        },
      ],
    },
    { content: '{"ok":true}', role: 'tool', tool_call_id: 'call-1' },
  ],
  model: AGENT_CHAT_MODEL_KEYS.CLAUDE_SONNET_5_5,
  tools: [tool('lookup'), tool('publish')],
  ...overrides,
});

describe('applyOpenRouterPromptCache', () => {
  it('marks the tools, the system prefix and the end of the conversation', () => {
    const cached = applyOpenRouterPromptCache(agentRound());

    expect(cached.tools).toEqual([
      tool('lookup'),
      { ...tool('publish'), cache_control: CACHED },
    ]);
    expect(cached.messages[0]).toEqual({
      content: 'System prompt',
      role: 'system',
    });
    expect(cached.messages[1]).toEqual({
      content: [
        { cache_control: CACHED, text: 'Saved memories', type: 'text' },
      ],
      role: 'system',
    });
    expect(cached.messages[4]).toEqual({
      content: [{ cache_control: CACHED, text: '{"ok":true}', type: 'text' }],
      role: 'tool',
      tool_call_id: 'call-1',
    });
    expect(JSON.stringify(cached).match(/cache_control/g)).toHaveLength(3);
  });

  it('keeps the system breakpoint on the leading prefix when a note arrives later', () => {
    const base = agentRound();
    const cached = applyOpenRouterPromptCache(
      agentRound({
        messages: [...base.messages, { content: 'Wrap up', role: 'system' }],
      }),
    );

    expect(cached.messages.at(-1)).toEqual({
      content: 'Wrap up',
      role: 'system',
    });
    expect(cached.messages[1]?.content).toEqual([
      { cache_control: CACHED, text: 'Saved memories', type: 'text' },
    ]);
    expect(cached.messages[4]?.content).toEqual([
      { cache_control: CACHED, text: '{"ok":true}', type: 'text' },
    ]);
  });

  it('marks the last text part of a multimodal turn', () => {
    const image = {
      image_url: { url: 'https://example.com/cat.jpg' },
      type: 'image_url',
    };
    const cached = applyOpenRouterPromptCache(
      agentRound({
        messages: [
          { content: 'System prompt', role: 'system' },
          { content: 'Earlier answer', role: 'assistant' },
          {
            content: [{ text: 'Describe this', type: 'text' }, image],
            role: 'user',
          },
        ],
      }),
    );

    expect(cached.messages[2]?.content).toEqual([
      { cache_control: CACHED, text: 'Describe this', type: 'text' },
      image,
    ]);
  });

  it('does not mutate the caller params', () => {
    const params = agentRound();
    const before = structuredClone(params);

    applyOpenRouterPromptCache(params);

    expect(params).toEqual(before);
  });

  it.each([
    AGENT_CHAT_MODEL_KEYS.DEEPSEEK_V4_1_FLASH,
    AGENT_CHAT_MODEL_KEYS.GPT_6_1_TERRA,
    AGENT_CHAT_MODEL_KEYS.OPENROUTER_AUTO,
  ])('leaves a %s request unchanged', (model) => {
    const params = agentRound({ model });

    expect(applyOpenRouterPromptCache(params)).toBe(params);
  });
});

describe('needsExplicitPromptCache', () => {
  const singleShot = {
    messages: [
      { content: 'System prompt', role: 'system' as const },
      { content: 'Hello', role: 'user' as const },
    ],
    model: AGENT_CHAT_MODEL_KEYS.CLAUDE_SONNET_5_5,
  };

  it('caches a tool round from the first call', () => {
    expect(
      needsExplicitPromptCache({ ...singleShot, tools: [tool('lookup')] }),
    ).toBe(true);
  });

  it('caches a conversation that already has a model turn', () => {
    expect(
      needsExplicitPromptCache({
        ...singleShot,
        messages: [
          ...singleShot.messages,
          { content: 'Hi', role: 'assistant' },
          { content: 'More', role: 'user' },
        ],
      }),
    ).toBe(true);
  });

  it('skips a single-shot call, which would pay the write and never read', () => {
    expect(needsExplicitPromptCache(singleShot)).toBe(false);
  });

  it('skips a structured-output repair', () => {
    expect(
      needsExplicitPromptCache({
        ...singleShot,
        messages: [
          ...singleShot.messages,
          { content: '{}', role: 'assistant' },
        ],
        response_format: {
          json_schema: { name: 'repair', schema: {}, strict: true },
          type: 'json_schema',
        },
      }),
    ).toBe(false);
  });
});

describe('toBillablePromptTokens', () => {
  const usage = {
    cacheReadTokens: 8_000,
    cacheWriteTokens: 1_000,
    promptTokens: 10_000,
  };

  it('prices a Claude 5.5 cache read at 5% and a write at 125% of input', () => {
    expect(
      toBillablePromptTokens({
        ...usage,
        model: AGENT_CHAT_MODEL_KEYS.CLAUDE_OPUS_5_5,
      }),
    ).toBe(1_000 + 1_250 + 400);
  });

  it('prices other Claude cache reads at 10% of input', () => {
    expect(
      toBillablePromptTokens({
        ...usage,
        model: 'anthropic/claude-sonnet-5',
      }),
    ).toBe(1_000 + 1_250 + 800);
  });

  it('leaves other providers at the reported prompt tokens', () => {
    expect(
      toBillablePromptTokens({
        ...usage,
        model: AGENT_CHAT_MODEL_KEYS.GPT_6_1_TERRA,
      }),
    ).toBe(10_000);
  });
});

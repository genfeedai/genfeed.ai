import { AgentCodedMotionAvailabilityService } from '@api/services/agent-orchestrator/agent-coded-motion-availability.service';
import { AgentOrchestratorContextService } from '@api/services/agent-orchestrator/agent-orchestrator-context.service';
import { AgentOrchestratorStreamLoopService } from '@api/services/agent-orchestrator/agent-orchestrator-stream-loop.service';
import { AgentOrchestratorSyncLoopService } from '@api/services/agent-orchestrator/agent-orchestrator-sync-loop.service';
import {
  FIND_TOOLS_TOOL_NAME,
  type TurnToolset,
} from '@api/services/agent-orchestrator/utils/agent-tool-discovery.util';
import type {
  OpenRouterChatCompletionParams,
  OpenRouterToolCallResponse,
} from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { testConversationModelChoice } from '@api/services/router/conversation-model-choice.fixture';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import { RouterPriority } from '@genfeedai/contracts';
import { describe, expect, it, vi } from 'vitest';

type Renderer = 'down' | 'error' | 'unprovisioned' | 'up';

const MOTION = 'Make a five-second animated logo for the launch';
const UNRELATED = 'Draft three posts about our coffee';
const CODED_MOTION_TOOLS = [
  'quote_visual_code_generation',
  'generate_visual_code',
];
const CONTEXT = { organizationId: 'org-1', userId: 'user-1' };

function createRenderer(renderer: Renderer) {
  return {
    availability: vi.fn(async () => {
      if (renderer === 'error') throw new Error('socket hang up');
      return { isAvailable: renderer === 'up' };
    }),
    configuration: () => {
      if (renderer === 'unprovisioned') {
        throw new Error('visual_code_renderer_unavailable');
      }
      return {};
    },
  };
}

function searchCall(toolName: string): OpenRouterToolCallResponse {
  return {
    function: {
      arguments: JSON.stringify({ query: toolName }),
      name: FIND_TOOLS_TOOL_NAME,
    },
    id: `find-${toolName}`,
    type: 'function',
  };
}

/**
 * Runs one chat turn whose model first searches for the coded-motion tools,
 * and returns what it was told and the tools it could call after the search.
 */
async function runTurn(
  loop: 'stream' | 'sync',
  renderer: Renderer,
  content: string,
) {
  const requests: OpenRouterChatCompletionParams[] = [];
  const complete = async (params: OpenRouterChatCompletionParams) => {
    requests.push(params);
    const isFirstRound = requests.length === 1;
    return {
      choices: [
        {
          message: {
            content: isFirstRound ? '' : 'Reply',
            role: 'assistant',
            tool_calls: isFirstRound ? CODED_MOTION_TOOLS.map(searchCall) : [],
          },
        },
      ],
      id: 'reply',
      usage: { completion_tokens: 1, prompt_tokens: 1, total_tokens: 2 },
    };
  };
  const client = createRenderer(renderer);
  const codedMotion = new AgentCodedMotionAvailabilityService(client as never);
  const messages = {
    addMessage: vi.fn(),
    getRecentMessages: vi.fn().mockResolvedValue([{ content, role: 'user' }]),
  };
  const none = {} as never;
  const context = new AgentOrchestratorContextService(
    none,
    none,
    none,
    none,
    none,
    messages as never,
    none,
    none,
    none,
    none,
    testConversationModelChoice(),
  );
  const logger = { error: vi.fn(), warn: vi.fn() };
  const registry = {
    calculateRoundProviderCostUsd: async () => 0.05,
    getAutoAllowedModelKeys: async () => [],
    getDefaultModelKey: async () => 'model',
    getMaximumRoundCredits: async () => 5,
    getRoundCredits: async () => 5,
    toRoundCredits: () => 5,
  };
  const provider = {
    chatCompletion: complete,
    streamChatCompletionAggregated: complete,
  };
  const threads = {
    findOne: async () => ({ title: 'Launch' }),
    updateThreadMetadata: vi.fn(),
  };
  const credits = {
    getOrganizationCreditsBalance: async () => 90,
    releaseReservation: vi.fn(),
    reserveCredits: async () => ({ id: 'reservation' }),
    settleReservation: vi.fn(),
  };
  const runner = {
    executeToolRound: async ({
      toolCalls,
      toolset,
    }: {
      toolCalls: OpenRouterToolCallResponse[];
      toolset: TurnToolset;
    }) => {
      for (const toolCall of toolCalls) toolset.answerFindTools(toolCall);
      return { isCancelled: false };
    },
    finalizeKnowledgeCitations: async (reply: string) => ({
      content: reply,
      metadata: {},
    }),
    recordAgentResponseModel: async () => 'model',
  };
  const turbo = { isTurboRunIntent: () => false };
  const cards = {
    buildAssistantUiActions: () => ({ suggestedActions: [], uiActions: [] }),
  };
  const routing = { resolve: async () => ({ mode: 'off' }) };

  if (loop === 'sync') {
    await new AgentOrchestratorSyncLoopService(
      provider as never,
      registry as never,
      threads as never,
      messages as never,
      credits as never,
      runner as never,
      turbo as never,
      context,
      cards as never,
      {
        recordAssistantFinalized: vi.fn(),
        recordRunCompleted: vi.fn(),
        recordRunFailed: vi.fn(),
        recordThreadTurnStarted: vi.fn(),
      } as never,
      routing as never,
      codedMotion,
      { findOneSelect: async () => ({ status: 'RUNNING' }) } as never,
    ).executeSynchronousChatLoop({
      context: CONTEXT,
      generationPriority: RouterPriority.QUALITY,
      model: 'model',
      policy: {} as never,
      request: { content, source: 'agent' },
      resolvedMemories: [],
      seedTitle: '',
      threadId: 'thread-1',
      turnCost: 5,
    });
  } else {
    await new AgentOrchestratorStreamLoopService(
      logger as never,
      registry as never,
      provider as never,
      threads as never,
      messages as never,
      credits as never,
      runner as never,
      turbo as never,
      context,
      cards as never,
      {
        publishStreamAssistantResponse: vi.fn(),
        publishStreamCompletion: vi.fn(),
        publishStreamFailure: vi.fn(),
        publishStreamLifecycleStarted: vi.fn(),
        publishStreamToken: vi.fn(),
      } as never,
      {
        findOne: async () => ({ status: 'RUNNING' }),
        findOneSelect: delegateFindOneSelect(),
      } as never,
      routing as never,
      codedMotion,
    ).runStreamLoop(
      { ...CONTEXT, executionId: 'run-1' },
      'thread-1',
      undefined,
      'model',
      5,
      {} as never,
      RouterPriority.BALANCED,
      [],
    );
  }

  const [firstRound, afterSearch] = requests;
  if (!firstRound || !afterSearch) {
    throw new Error('The model was not called twice');
  }
  return {
    healthChecks: client.availability.mock.calls.length,
    prompt: String(firstRound.messages[0]?.content),
    tools: (afterSearch.tools ?? []).map((tool) => tool.function.name),
  };
}

describe.each(['sync', 'stream'] as const)(
  'coded motion in a %s turn',
  (loop) => {
    it.each(['down', 'error', 'unprovisioned'] as const)(
      'is not offered while the renderer is %s',
      async (renderer) => {
        const { prompt, tools } = await runTurn(loop, renderer, MOTION);

        expect(prompt).toContain(
          'Coded motion is not available here right now',
        );
        expect(prompt).toContain('Never start a provider video in its place');
        expect(prompt).not.toContain('quote_visual_code_generation');
        expect(tools).not.toContain('quote_visual_code_generation');
        expect(tools).not.toContain('generate_visual_code');
        expect(tools).toContain('prepare_generation');
      },
    );

    it('is offered while the renderer is up', async () => {
      const { prompt, tools } = await runTurn(loop, 'up', MOTION);

      expect(prompt).toContain('Use `quote_visual_code_generation`');
      expect(prompt).not.toContain('Coded motion is not available');
      expect(tools).toContain('quote_visual_code_generation');
      expect(tools).toContain('generate_visual_code');
    });

    it('adds no health check to an unrelated turn', async () => {
      const { healthChecks } = await runTurn(loop, 'up', UNRELATED);

      expect(healthChecks).toBe(0);
    });

    it('is not offered on an unrelated turn when the renderer was never provisioned', async () => {
      const { prompt, tools } = await runTurn(loop, 'unprovisioned', UNRELATED);

      expect(prompt).not.toContain('quote_visual_code_generation');
      expect(tools).not.toContain('quote_visual_code_generation');
    });
  },
);

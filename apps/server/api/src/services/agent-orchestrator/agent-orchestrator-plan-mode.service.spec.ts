import { AgentOrchestratorPlanModeService } from '@api/services/agent-orchestrator/agent-orchestrator-plan-mode.service';
import type { OpenRouterChatCompletionParams } from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { mockAgentRoundCredits } from '@api-test/mocks/agent-round-credits.mocks';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import { testId } from '@helpers/testing/test-id.helper';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usesMeteredCredits: () => true,
}));

/**
 * #4672: the thread's `planModeEnabled` boolean became `mode` (an
 * `AgentThreadMode` string) — `tryHandlePlanModeTurn`/
 * `tryHandlePlanModeTurnStream` must gate on `thread.mode === 'plan'` and
 * nothing else.
 */
describe('AgentOrchestratorPlanModeService — #4672 mode field', () => {
  let agentThreadsService: {
    findOne: ReturnType<typeof vi.fn>;
    findOneSelect: ReturnType<typeof vi.fn>;
  };
  let llmDispatcher: { chatCompletion: ReturnType<typeof vi.fn> };
  let agentMessagesService: { addMessage: ReturnType<typeof vi.fn> };
  let creditsUtilsService: {
    getOrganizationCreditsBalance: ReturnType<typeof vi.fn>;
  };
  let threadEventRecorder: {
    recordPlanUpserted: ReturnType<typeof vi.fn>;
    recordAssistantFinalized: ReturnType<typeof vi.fn>;
    recordRunCompleted: ReturnType<typeof vi.fn>;
  };
  let streamEffects: {
    publishStreamDoneOnly: ReturnType<typeof vi.fn>;
    announceInputRequest: ReturnType<typeof vi.fn>;
    publishStreamInputRequestEvent: ReturnType<typeof vi.fn>;
  };
  let contextService: {
    resolveThreadMessages: ReturnType<typeof vi.fn>;
    buildMessageHistory: ReturnType<typeof vi.fn>;
  };
  let agentChatModelRegistry: {
    getDefaultModelKey: ReturnType<typeof vi.fn>;
    getRoundCredits: ReturnType<typeof vi.fn>;
    calculateRoundProviderCostUsd: ReturnType<typeof vi.fn>;
    toRoundCredits: ReturnType<typeof vi.fn>;
    getMaximumRoundCredits: ReturnType<typeof vi.fn>;
    getAutoAllowedModelKeys: ReturnType<typeof vi.fn>;
  };
  // #4865: `off` is the shipped default, so plan mode keeps today's request.
  let autoModelResolver: { resolve: ReturnType<typeof vi.fn> };
  let isCodedMotionAvailable: boolean;
  const execution = { status: 'RUNNING' };
  let service: AgentOrchestratorPlanModeService;

  const organizationId = testId('org');
  const userId = testId('user');
  const threadId = testId('thread');
  const host = { maybeUpdateThreadTitle: vi.fn().mockResolvedValue(null) };

  beforeEach(() => {
    execution.status = 'RUNNING';
    isCodedMotionAvailable = true;
    agentThreadsService = {
      findOne: vi.fn(),
      findOneSelect: delegateFindOneSelect(),
    };
    llmDispatcher = {
      chatCompletion: vi.fn().mockResolvedValue({
        choices: [
          {
            message: {
              content:
                '{"summary":"Plan drafted","content":"Do the thing","steps":[]}',
            },
          },
        ],
        model: 'test-model',
      }),
    };
    agentMessagesService = { addMessage: vi.fn() };
    creditsUtilsService = {
      getOrganizationCreditsBalance: vi.fn().mockResolvedValue(100),
    };
    threadEventRecorder = {
      recordPlanUpserted: vi.fn(),
      recordAssistantFinalized: vi.fn(),
      recordRunCompleted: vi.fn(),
    };
    streamEffects = {
      publishStreamDoneOnly: vi.fn(),
      announceInputRequest: vi.fn(),
      publishStreamInputRequestEvent: vi.fn(),
    };
    contextService = {
      resolveThreadMessages: vi
        .fn()
        .mockResolvedValue({ messages: [], compressedContext: undefined }),
      buildMessageHistory: vi.fn().mockReturnValue([]),
    };
    agentChatModelRegistry = {
      getDefaultModelKey: vi.fn().mockResolvedValue('test-model'),
      getRoundCredits: vi.fn().mockReturnValue(1),
      calculateRoundProviderCostUsd: vi.fn().mockResolvedValue(0.01),
      toRoundCredits: vi.fn().mockReturnValue(1),
      getMaximumRoundCredits: vi.fn().mockResolvedValue(10),
      getAutoAllowedModelKeys: vi.fn().mockResolvedValue([]),
    };
    autoModelResolver = {
      resolve: vi.fn().mockResolvedValue({ mode: 'off' }),
    };

    service = new AgentOrchestratorPlanModeService(
      agentThreadsService as never,
      llmDispatcher as never,
      agentMessagesService as never,
      creditsUtilsService as never,
      threadEventRecorder as never,
      streamEffects as never,
      contextService as never,
      agentChatModelRegistry as never,
      autoModelResolver as never,
      { isAvailableForTurn: async () => isCodedMotionAvailable } as never,
      { findOneSelect: async () => execution } as never,
    );
  });

  const baseParams = {
    context: { organizationId, userId },
    model: 'test-model',
    request: { content: 'What should I do next?', threadId },
    resolvedMemories: [],
    seedTitle: 'Thread',
    threadId,
    turnCost: 0,
  };

  it.each(['auto', 'manual'])(
    'does not intercept the turn when the thread mode is %s',
    async (mode) => {
      agentThreadsService.findOne.mockResolvedValue({ mode });

      const result = await service.tryHandlePlanModeTurn(
        baseParams as never,
        host,
      );

      expect(result).toBeNull();
      expect(llmDispatcher.chatCompletion).not.toHaveBeenCalled();
    },
  );

  it('drafts a plan and does not call any tool when the thread mode is plan', async () => {
    agentThreadsService.findOne.mockResolvedValue({ mode: 'plan' });

    const result = await service.tryHandlePlanModeTurn(
      baseParams as never,
      host,
    );

    expect(result).not.toBeNull();
    expect(result?.toolCalls).toEqual([]);
    expect(llmDispatcher.chatCompletion).toHaveBeenCalledTimes(1);
    expect(agentThreadsService.findOne).toHaveBeenCalledWith({
      id: threadId,
      organizationId,
    });
  });

  it('tells the planner to plan motion graphics as a coded visual project, not a provider video', async () => {
    agentThreadsService.findOne.mockResolvedValue({ mode: 'plan' });

    await service.tryHandlePlanModeTurn(baseParams as never, host);

    const [request] = llmDispatcher.chatCompletion.mock.calls[0];
    const instruction = request.messages[0].content as string;
    expect(instruction).toContain('quote_visual_code_generation');
    expect(instruction).toContain('generate_visual_code');
    expect(instruction).toContain('never as a provider video model');
  });

  it('tells the planner coded motion is unavailable while the renderer is down', async () => {
    isCodedMotionAvailable = false;
    agentThreadsService.findOne.mockResolvedValue({ mode: 'plan' });

    await service.tryHandlePlanModeTurn(baseParams as never, host);

    const [request] = llmDispatcher.chatCompletion.mock.calls[0];
    const instruction = request.messages[0].content as string;
    expect(instruction).toContain('is not available here right now');
    expect(instruction).not.toContain('generate_visual_code');
    expect(instruction).toContain(
      'never plan a provider video model in its place',
    );
  });

  it('does not charge a plan stopped after planning but before the message is saved', async () => {
    const credits = mockAgentRoundCredits(execution);
    Object.assign(creditsUtilsService, credits);
    Object.assign(agentMessagesService, {
      prepareReplyWrite: async () => async () => undefined,
    });
    host.maybeUpdateThreadTitle.mockImplementationOnce(async () => {
      execution.status = 'CANCELLED';
    });
    await expect(
      service.generatePlanModeResponse(
        {
          ...baseParams,
          turnCost: 1,
          context: { ...baseParams.context, executionId: 'run-1' },
        },
        host,
      ),
    ).rejects.toThrow('Agent run cancelled');
    expect(credits.settledAmounts).toEqual([]);
  });

  it('keeps a late plan off the bill when Stop wins during planning', async () => {
    const credits = mockAgentRoundCredits(execution);
    Object.assign(creditsUtilsService, credits);
    llmDispatcher.chatCompletion.mockImplementation(async () => {
      execution.status = 'CANCELLED';
      return {
        choices: [{ message: { content: 'A late plan' } }],
        model: 'test-model',
      };
    });
    await expect(
      service.generatePlanModeResponse(
        {
          ...baseParams,
          turnCost: 1,
          context: { ...baseParams.context, executionId: 'run-1' },
        },
        host,
      ),
    ).rejects.toThrow('Agent run cancelled');
    expect(credits.settledAmounts).toEqual([]);
    expect(agentMessagesService.addMessage).not.toHaveBeenCalled();
  });

  it('stops a silent planning call and does not retry or publish a plan', async () => {
    llmDispatcher.chatCompletion.mockImplementation(({ signal }) => {
      execution.status = 'CANCELLED';
      return new Promise((_, reject) => {
        signal.addEventListener(
          'abort',
          () => reject(new Error('transport closed')),
          { once: true },
        );
      });
    });
    await expect(
      service.generatePlanModeResponse(
        {
          ...baseParams,
          context: { ...baseParams.context, executionId: 'run-1' },
        },
        host,
      ),
    ).rejects.toThrow('Agent run cancelled');
    expect(agentMessagesService.addMessage).not.toHaveBeenCalled();
    expect(threadEventRecorder.recordPlanUpserted).not.toHaveBeenCalled();
  }, 3000);

  it('stamps the drafted plan reply with the run that produced it', async () => {
    agentThreadsService.findOne.mockResolvedValue({ mode: 'plan' });

    await service.tryHandlePlanModeTurn(
      {
        ...baseParams,
        context: { ...baseParams.context, executionId: 'run-1' },
      } as never,
      host,
    );

    expect(agentMessagesService.addMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ runId: 'run-1' }),
      }),
    );
  });

  it('stamps the drafted plan with the time it was created so clients can order plans', async () => {
    const result = await service.generatePlanModeResponse(baseParams, host);

    const plan = result.message.metadata?.proposedPlan as {
      createdAt: string;
      id: string;
      updatedAt: string;
    };
    expect(plan.id).toMatch(/^plan-\d+$/);
    expect(plan.createdAt).toBe(
      new Date(Number(plan.id.slice('plan-'.length))).toISOString(),
    );
    expect(plan.updatedAt).toBe(plan.createdAt);
    expect(agentMessagesService.addMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          proposedPlan: expect.objectContaining({
            createdAt: plan.createdAt,
            id: plan.id,
          }),
        }),
      }),
    );
  });

  it('preserves review history in both the persisted and returned plan', async () => {
    const reviewMetadata = {
      lastReviewAction: 'request_changes' as const,
      revisionNote: 'Keep the original budget',
    };
    const result = await service.generatePlanModeResponse(
      { ...baseParams, reviewMetadata },
      host,
    );

    expect(result.message.metadata?.proposedPlan).toEqual(
      expect.objectContaining(reviewMetadata),
    );
    expect(agentMessagesService.addMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          proposedPlan: expect.objectContaining(reviewMetadata),
        }),
      }),
    );
  });

  it('fails the turn instead of proposing a plan with nothing in it', async () => {
    agentThreadsService.findOne.mockResolvedValue({ mode: 'plan' });
    llmDispatcher.chatCompletion.mockResolvedValue({
      choices: [{ message: { content: '  ' } }],
      model: 'test-model',
    });

    await expect(
      service.tryHandlePlanModeTurn(baseParams as never, host),
    ).rejects.toMatchObject({
      attempts: 2,
      finishReason: null,
      message: 'The planner returned an empty plan. Send the request again.',
      model: 'test-model',
      name: 'AgentPlannerEmptyPlanError',
    });

    expect(threadEventRecorder.recordPlanUpserted).not.toHaveBeenCalled();
    expect(agentMessagesService.addMessage).not.toHaveBeenCalled();
  });

  it('fails the turn when the planner sends a JSON plan with nothing in it', async () => {
    agentThreadsService.findOne.mockResolvedValue({ mode: 'plan' });
    llmDispatcher.chatCompletion.mockResolvedValue({
      choices: [
        {
          message: {
            content:
              '{"title":"Launch video","summary":"Plan drafted","explanation":" ","content":"","steps":[{"step":""}]}',
          },
        },
      ],
      model: 'test-model',
    });

    await expect(
      service.tryHandlePlanModeTurn(baseParams as never, host),
    ).rejects.toMatchObject({
      attempts: 2,
      name: 'AgentPlannerEmptyPlanError',
    });

    expect(threadEventRecorder.recordPlanUpserted).not.toHaveBeenCalled();
    expect(agentMessagesService.addMessage).not.toHaveBeenCalled();
  });

  it.each([
    '<{"name":"generate","arguments":{"prompt":"SCENE: logo","mediaType":"video"}} />',
    '<tool_call>{"name":"generate","arguments":{"prompt":"SCENE: logo"}}</tool_call>',
    'On it. <tool_call>\n{"name": "generate", "arguments": {"prompt": "cut off',
  ])(
    'draws again when the planner writes out a tool call: %s',
    async (content) => {
      agentThreadsService.findOne.mockResolvedValue({ mode: 'plan' });
      llmDispatcher.chatCompletion
        .mockResolvedValueOnce({
          choices: [{ message: { content } }],
          model: 'test-model',
        })
        .mockResolvedValueOnce({
          choices: [
            {
              message: {
                content:
                  '{"summary":"Plan drafted","content":"Animate the brand logo"}',
              },
            },
          ],
          model: 'test-model',
        });

      const result = await service.tryHandlePlanModeTurn(
        baseParams as never,
        host,
      );

      expect(result?.message.metadata?.proposedPlan).toMatchObject({
        content: 'Animate the brand logo',
      });
    },
  );

  it('proposes the second draw when the first plan comes back empty', async () => {
    agentThreadsService.findOne.mockResolvedValue({ mode: 'plan' });
    llmDispatcher.chatCompletion
      .mockResolvedValueOnce({
        choices: [{ message: { content: '{"summary":"Plan drafted"}' } }],
        model: 'test-model',
      })
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content:
                '{"summary":"Plan drafted","content":"Draft three hooks"}',
            },
          },
        ],
        model: 'test-model',
      });

    const result = await service.tryHandlePlanModeTurn(
      baseParams as never,
      host,
    );

    expect(result?.message.metadata?.proposedPlan).toMatchObject({
      content: 'Draft three hooks',
      status: 'awaiting_approval',
    });
  });

  it('proposes a plan that lists only steps as those steps, not raw JSON', async () => {
    agentThreadsService.findOne.mockResolvedValue({ mode: 'plan' });
    llmDispatcher.chatCompletion.mockResolvedValue({
      choices: [
        {
          message: {
            content:
              '{"summary":"Checking pending drafts","steps":[{"step":"Fetch the review queue","status":"pending"},"Draft replies",{"step":" "}]}',
          },
        },
      ],
      model: 'test-model',
    });

    const result = await service.tryHandlePlanModeTurn(
      baseParams as never,
      host,
    );

    expect(result?.message.metadata?.proposedPlan).toMatchObject({
      content: '1. Fetch the review queue\n2. Draft replies',
      steps: [
        { status: 'pending', step: 'Fetch the review queue' },
        { status: 'pending', step: 'Draft replies' },
      ],
    });
  });

  it('leaves output budget for a visible plan on reasoning models', async () => {
    agentThreadsService.findOne.mockResolvedValue({ mode: 'plan' });
    llmDispatcher.chatCompletion.mockImplementation(
      async (params: OpenRouterChatCompletionParams) => ({
        model: 'test-model',
        choices: [
          {
            finish_reason:
              params.reasoning?.effort === 'low' ? 'stop' : 'length',
            message:
              params.reasoning?.effort === 'low'
                ? {
                    content:
                      '{"summary":"Plan drafted","content":"Star the existing blue cube","steps":[]}',
                  }
                : {
                    content: '',
                    reasoning_content: 'Output budget consumed by reasoning',
                  },
          },
        ],
      }),
    );
    const result = await service.tryHandlePlanModeTurn(
      baseParams as never,
      host,
    );
    expect(result?.message.content).toBe('Plan drafted');
    expect(result?.message.metadata?.proposedPlan).toMatchObject({
      content: 'Star the existing blue cube',
    });
  });

  it('draws the planner again when a model answers with no text first', async () => {
    agentThreadsService.findOne.mockResolvedValue({ mode: 'plan' });
    const answer =
      'Which do you want: a reply for the comment section, or a post?';
    llmDispatcher.chatCompletion
      .mockResolvedValueOnce({
        choices: [
          {
            finish_reason: 'length',
            message: { content: '', reasoning_content: 'Thinking it over' },
          },
        ],
        model: 'test-model',
      })
      .mockResolvedValueOnce({
        choices: [{ message: { content: answer } }],
        model: 'test-model',
      });

    const result = await service.tryHandlePlanModeTurn(
      baseParams as never,
      host,
    );

    expect(result?.message.content).toBe(answer);
    expect(llmDispatcher.chatCompletion).toHaveBeenCalledTimes(2);
  });

  it('answers when the first draw spent its whole output cap reasoning', async () => {
    agentThreadsService.findOne.mockResolvedValue({ mode: 'plan' });
    // This model blanks at the first request's cap and answers once the cap
    // is raised, so only a retry with more room gets a plan out of it.
    llmDispatcher.chatCompletion.mockImplementation(
      async (params: OpenRouterChatCompletionParams) => ({
        choices: [
          params.max_tokens !== undefined && params.max_tokens > 2048
            ? { finish_reason: 'stop', message: { content: 'Which post?' } }
            : {
                finish_reason: 'length',
                message: { content: '', reasoning_content: 'Thinking' },
              },
        ],
        model: 'test-model',
      }),
    );

    const result = await service.tryHandlePlanModeTurn(
      baseParams as never,
      host,
    );

    expect(result?.message.content).toBe('Which post?');
  });

  it('posts a prose answer as a normal reply instead of a plan awaiting approval', async () => {
    agentThreadsService.findOne.mockResolvedValue({ mode: 'plan' });
    const answer =
      "I can't verify Krea Ad Studio pricing. Which do you want: a reply, or a post?";
    llmDispatcher.chatCompletion.mockResolvedValue({
      choices: [{ message: { content: answer } }],
      model: 'test-model',
    });

    const result = await service.tryHandlePlanModeTurn(
      baseParams as never,
      host,
    );

    expect(result?.message.content).toBe(answer);
    expect(result?.message.metadata).not.toHaveProperty('proposedPlan');
    expect(result?.message.metadata).not.toHaveProperty('reviewRequired');
    expect(threadEventRecorder.recordPlanUpserted).not.toHaveBeenCalled();
    expect(agentMessagesService.addMessage).toHaveBeenCalledWith(
      expect.objectContaining({ content: answer }),
    );
  });

  it('still sends a reply cut off inside its JSON to review as a plan', async () => {
    agentThreadsService.findOne.mockResolvedValue({ mode: 'plan' });
    llmDispatcher.chatCompletion.mockResolvedValue({
      choices: [{ message: { content: '{"content":"Step one, then' } }],
      model: 'test-model',
    });

    const result = await service.tryHandlePlanModeTurn(
      baseParams as never,
      host,
    );

    expect(result?.message.metadata).toHaveProperty('proposedPlan');
    expect(threadEventRecorder.recordPlanUpserted).toHaveBeenCalledTimes(1);
  });

  it('does not plan on a thread started from the extension, even in plan mode', async () => {
    agentThreadsService.findOne.mockResolvedValue({
      mode: 'plan',
      source: 'extension',
    });

    const result = await service.tryHandlePlanModeTurn(
      baseParams as never,
      host,
    );

    expect(result).toBeNull();
    expect(llmDispatcher.chatCompletion).not.toHaveBeenCalled();
    expect(threadEventRecorder.recordPlanUpserted).not.toHaveBeenCalled();
  });

  it('treats a thread with no mode field as not plan-enabled', async () => {
    agentThreadsService.findOne.mockResolvedValue({});

    const result = await service.tryHandlePlanModeTurn(
      baseParams as never,
      host,
    );

    expect(result).toBeNull();
  });

  it('the streaming variant gates on the same mode check', async () => {
    agentThreadsService.findOne.mockResolvedValue({ mode: 'manual' });

    const handled = await service.tryHandlePlanModeTurnStream(
      { ...baseParams, startedAt: new Date().toISOString() } as never,
      host,
    );

    expect(handled).toBe(false);
    expect(streamEffects.publishStreamDoneOnly).not.toHaveBeenCalled();
  });

  describe('asking before planning', () => {
    const questionReply = JSON.stringify({
      title: 'Launch video',
      question: {
        title: 'Where does it take place?',
        prompt: 'Where does the opening scene take place?',
        options: [
          { id: 'studio', label: 'In a studio' },
          { id: 'street', label: 'On the street', description: 'Outdoors' },
        ],
        recommendedOptionId: 'studio',
      },
    });

    it('lets the planner ask a question and does not propose a plan', async () => {
      llmDispatcher.chatCompletion.mockResolvedValue({
        choices: [{ message: { content: questionReply } }],
        model: 'test-model',
      });

      const result = await service.generatePlanModeResponse(
        {
          ...baseParams,
          context: { ...baseParams.context, executionId: 'run-q1' },
        },
        host,
      );

      expect(result.message.content).toBe(
        'Where does the opening scene take place?',
      );
      expect(result.message.metadata).not.toHaveProperty('proposedPlan');
      expect(result.message.metadata).not.toHaveProperty('reviewRequired');
      expect(result.message.metadata.planQuestionRequestId).toBe(
        'plan-question:run-q1',
      );
      expect(threadEventRecorder.recordPlanUpserted).not.toHaveBeenCalled();
      expect(streamEffects.publishStreamInputRequestEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          allowFreeText: true,
          inputRequestId: 'plan-question:run-q1',
          recommendedOptionId: 'studio',
          threadId,
          title: 'Where does it take place?',
          userId,
        }),
      );
    });

    it('plans instead when the question card is unusable', async () => {
      llmDispatcher.chatCompletion.mockResolvedValue({
        choices: [
          {
            message: {
              content: JSON.stringify({
                question: { prompt: 'Which one?', options: [] },
                summary: 'Plan drafted',
                content: 'Do the thing',
              }),
            },
          },
        ],
        model: 'test-model',
      });

      const result = await service.generatePlanModeResponse(baseParams, host);

      expect(result.message.metadata).toHaveProperty('proposedPlan');
      expect(
        streamEffects.publishStreamInputRequestEvent,
      ).not.toHaveBeenCalled();
    });

    it('tells the planner what to check for a video before it plans', async () => {
      await service.generatePlanModeResponse(baseParams, host);

      const [request] = llmDispatcher.chatCompletion.mock.calls[0];
      const instruction = request.messages[0].content as string;
      expect(instruction).toContain('ask one question instead of planning');
      expect(instruction).toContain('scene or setting');
      expect(instruction).not.toContain('Do not ask another one');
    });

    it('stops asking after three questions in a row and plans with assumptions', async () => {
      const asked = {
        metadata: { planQuestionRequestId: 'plan-question:run-x' },
        role: 'assistant',
      };
      contextService.resolveThreadMessages.mockResolvedValue({
        compressedContext: undefined,
        messages: [
          asked,
          { role: 'user' },
          asked,
          { role: 'user' },
          asked,
          { role: 'user' },
        ],
      });
      llmDispatcher.chatCompletion.mockResolvedValue({
        choices: [{ message: { content: questionReply } }],
        model: 'test-model',
      });

      const result = await service.generatePlanModeResponse(baseParams, host);

      const [request] = llmDispatcher.chatCompletion.mock.calls[0];
      expect(request.messages[0].content).toContain('Do not ask another one');
      expect(result.message.metadata).toHaveProperty('proposedPlan');
      expect(
        (result.message.metadata.proposedPlan as { content: string }).content,
      ).toBe('Open question: Where does the opening scene take place?');
      expect(
        streamEffects.publishStreamInputRequestEvent,
      ).not.toHaveBeenCalled();
    });
  });
});

import { AgentStreamEffectsService } from '@api/services/agent-orchestrator/agent-stream-effects.service';
import type { AgentStreamPublisherService } from '@api/services/agent-orchestrator/agent-stream-publisher.service';
import {
  AgentTurnWorkflowExecutionService,
  type PreparedAgentTurnState,
} from '@api/services/agent-orchestrator/agent-turn-workflow-execution.service';
import { AgentGenerationMode } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';

const NOW = new Date('2026-09-10T09:00:00.000Z');
const STATE: PreparedAgentTurnState = {
  executionId: 'run-1',
  organizationId: 'org-1',
  request: { content: 'Hello', threadId: 'thread-1' },
  threadId: 'thread-1',
  userId: 'user-1',
};
const phase = (name: string) => ({
  organizationId: 'org-1',
  phase: name,
  runId: 'run-1',
  threadId: 'thread-1',
  timestamp: NOW.toISOString(),
  userId: 'user-1',
});

/** A turn whose steps are fakes that write down when they run. */
function createWorld() {
  /** What happened, oldest first: steps by name, and what the app was sent. */
  const timeline: unknown[] = [];
  const warnings: unknown[] = [];
  const publisher = {
    /** Runs before a phase goes out; throw to make that fail. */
    onPhase: (): void => undefined,
  };
  const step =
    <T>(name: string, result: T) =>
    async () => {
      timeline.push(name);
      return result;
    };
  const effects = new AgentStreamEffectsService(
    {
      publishStreamStart: async (event: { model: string; runId: string }) => {
        timeline.push({ model: event.model, started: event.runId });
      },
      publishTurnPhase: async (event: unknown) => {
        publisher.onPhase();
        timeline.push(event);
      },
      publishWorkEvent: async ({ label }: { label: string }) => {
        timeline.push({ label });
      },
    } as unknown as AgentStreamPublisherService,
    createMockLogger({
      warn: (...line: unknown[]) => warnings.push(line),
    }),
    {} as unknown as ConstructorParameters<typeof AgentStreamEffectsService>[2],
  );
  const service = Reflect.construct(AgentTurnWorkflowExecutionService, [
    { workflowExecution: { findFirst: async () => null } },
    { findOneSelect: step('read settings', null) },
    {
      findOne: async () => ({ brandId: 'brand-1', contextVersion: 0 }),
      findOneSelect: async () => ({ title: 'Hello', userId: 'user-1' }),
    },
    {
      addMessage: async () => undefined,
      countMessages: async () => 0,
      getMessagesByRoom: async () => [
        { content: 'Hello back', role: 'assistant' },
      ],
    },
    { checkOrganizationCreditsAvailable: async () => true },
    {
      getDefaultModelKey: async () => 'test-model',
      getMaximumRoundCredits: async () => 1,
    },
    {
      resolveSystemPromptAndModel: step('build prompt', {
        model: 'test-model',
        policy: { generationPriority: 'speed' },
        preparedScope: {
          existingScope: { contextVersion: 0, organizationId: 'org-1' },
        },
        systemPrompt: 'Resolved prompt',
      }),
    },
    { tryHandlePlanModeTurnStream: async () => false },
    { tryHandleTurboRunTurnStream: async () => false },
    { tryHandleRecurringTaskDraftTurnStream: async () => false },
    {
      runStreamLoop: () =>
        effects.publishStreamLifecycleStarted({
          context: {
            executionId: 'run-1',
            organizationId: 'org-1',
            userId: 'user-1',
          },
          model: 'test-model',
          threadId: 'thread-1',
        }),
    },
    {},
    {
      handleThreadUiAction: async (
        { payload }: { payload: { requestedSkillSlugs?: string[] } },
        { requestedSkillSlugs }: { requestedSkillSlugs?: string[] },
      ) => {
        timeline.push({
          forAction: payload.requestedSkillSlugs,
          forContext: requestedSkillSlugs,
        });
        return {
          creditsUsed: 10,
          message: {
            content: 'Image generation accepted.',
            metadata: {},
            role: 'assistant',
          },
          threadId: 'thread-1',
          toolCalls: [],
        };
      },
    },
    effects,
    { recordThreadTurnRequested: async () => undefined },
    {
      runHostedTurn: async (_turn: unknown, run: () => Promise<void>) => {
        timeline.push('got a place');
        await run();
      },
    },
    { upsertBinding: async () => undefined },
    {},
  ]) as AgentTurnWorkflowExecutionService;
  return { publisher, service, timeline, warnings };
}

describe('the first signs of an agent turn', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('come before each wait: for the prompt, and for a free place', async () => {
    const world = createWorld();

    await expect(world.service.execute(STATE)).resolves.toMatchObject({
      content: 'Hello back',
      model: 'test-model',
      threadId: 'thread-1',
    });

    expect(world.timeline).toEqual([
      phase('preparing'),
      'read settings',
      'build prompt',
      phase('waiting_for_lane'),
      'got a place',
      { model: 'test-model', started: 'run-1' },
      { label: 'Agent started' },
    ]);
  });

  it('do not hold up the turn when they cannot be sent', async () => {
    const world = createWorld();
    world.publisher.onPhase = () => {
      throw new Error('Private request error');
    };

    await expect(world.service.execute(STATE)).resolves.toMatchObject({
      content: 'Hello back',
    });

    expect(world.timeline).toEqual([
      'read settings',
      'build prompt',
      'got a place',
      { model: 'test-model', started: 'run-1' },
      { label: 'Agent started' },
    ]);
    // The log says which phase failed, not what the request held.
    expect(world.warnings).toMatchObject([
      [expect.any(String), { phase: 'preparing', runId: 'run-1' }],
      [expect.any(String), { phase: 'waiting_for_lane', runId: 'run-1' }],
    ]);
    expect(JSON.stringify(world.warnings)).not.toContain('Private request');
  });

  it('are left out for media, which starts without a chat', async () => {
    const world = createWorld();

    await expect(
      world.service.execute({
        ...STATE,
        request: {
          ...STATE.request,
          generationMode: AgentGenerationMode.IMAGE,
          requestedSkillSlugs: ['cinema'],
        },
      }),
    ).resolves.toMatchObject({ content: 'Image generation accepted.' });

    expect(world.timeline).toEqual([
      { forAction: ['cinema'], forContext: ['cinema'] },
    ]);
  });
});

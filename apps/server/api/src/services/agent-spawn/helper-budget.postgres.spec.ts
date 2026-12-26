import {
  readRunSpend,
  SPEND_STRATEGY_METADATA_KEY,
} from '@api/collections/agent-strategies/services/agent-strategy-daily-spend.util';
import type { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import { withInheritedSpendStrategy } from '@api/collections/workflow-executions/services/run-spend-attribution.util';
import {
  currentWorkflowAccountingScope,
  runWithWorkflowAccounting,
} from '@api/collections/workflow-executions/services/workflow-accounting.context';
import { AGENT_RUNTIME_TURN_SOURCE } from '@api/collections/workflows/system-workflow-definition';
import type { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { AgentOrchestratorSyncLoopService } from '@api/services/agent-orchestrator/agent-orchestrator-sync-loop.service';
import { AgentTurnAcceptanceService } from '@api/services/agent-orchestrator/agent-turn-acceptance.service';
import { AgentTurnRoundRunnerService } from '@api/services/agent-orchestrator/agent-turn-round-runner.service';
import { AgentTurnWorkflowExecutionService } from '@api/services/agent-orchestrator/agent-turn-workflow-execution.service';
import type { AgentChatContext } from '@api/services/agent-orchestrator/interfaces/agent-chat.interface';
import { AgentSpawnToolHandler } from '@api/services/agent-orchestrator/tools/agent-spawn-tool-handler.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { AgentSpawnService } from '@api/services/agent-spawn/agent-spawn.service';
import { AgentStrategySpendFixture } from '@api-test/fixtures/agent-strategy-spend.fixture';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import {
  AgentAutonomyMode,
  AgentMessageRole,
  AgentThreadMode,
  RouterPriority,
} from '@genfeedai/contracts';
import { evaluateAgentAutoPublishPolicy } from '@genfeedai/contracts/api-types/contracts/agent-auto-publish.contract';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import { WorkflowExecutionStatus } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');
vi.unmock('pg');

const { orchestratorToken } = vi.hoisted(() => ({
  orchestratorToken: Symbol('AgentOrchestratorService'),
}));
vi.mock('@api/services/agent-orchestrator/agent-orchestrator.service', () => ({
  AgentOrchestratorService: orchestratorToken,
}));

// Explicit opt-in only: an isolated, fully migrated database, never
// DATABASE_URL.
const connectionString = process.env.AGENT_MASTER_THREAD_TEST_DATABASE_URL;

const ROUND_CREDITS = 5;
const TOOL_CREDITS = 10;

interface ToolCall {
  name: string;
  params: Record<string, unknown>;
}

/** What the model answers in each round of a turn; no tool calls ends it. */
type Script = (round: number) => ToolCall[];

const spawnHelper = (creditBudget?: number): ToolCall => ({
  name: 'spawn_content_agent',
  params: { agentType: 'x_content', creditBudget, task: 'Draft a post' },
});
/** A priced tool that charges on its own run, outside the turn's. */
const writeText: ToolCall = {
  name: 'generate_content',
  params: { type: 'text' },
};
const createPost: ToolCall = { name: 'create_post', params: {} };
const spendEverything: Script = () => [writeText];

/**
 * Real turns over real rows: trust, budget recount, loop, round runner, spawn
 * and acceptance are the shipped code. Stood in for: the model, the queue, the
 * credit wallet (each charge is a ledger row of the run in progress) and
 * prompt assembly.
 */
class HelperBudgetRuntime {
  private script: Script = () => [];
  private round = 0;
  /** The mode the organization gives a turn that brings none. */
  ownMode = AgentAutonomyMode.AUTO_PUBLISH;
  /** Whether each post a turn made waits for review. */
  readonly postReviews: boolean[] = [];
  private readonly prisma;
  private readonly turns: AgentTurnWorkflowExecutionService;
  private readonly spawnHandler: AgentSpawnToolHandler;

  constructor(private readonly agents: AgentStrategySpendFixture) {
    this.prisma = asPrismaService(agents.database);
    const prices = {
      calculateRoundProviderCostUsd: async () => 0,
      getAutoAllowedModelKeys: async () => [],
      getDefaultModelKey: async () => 'model',
      getMaximumRoundCredits: async () => ROUND_CREDITS,
      toRoundCredits: () => ROUND_CREDITS,
    };
    const credits = {
      checkOrganizationCreditsAvailable: async () => true,
      getOrganizationCreditsBalance: async () => 1_000,
      reserveCredits: async () => ({ amount: ROUND_CREDITS, id: 'hold' }),
      settleReservation: async ({ actualAmount }: { actualAmount: number }) =>
        this.charge(actualAmount),
    };
    const threads = {
      findOne: async () => ({ title: 'Agent', userId: agents.userId }),
      findOneSelect: delegateFindOneSelect(),
      resolveSavedMode: async () => AgentThreadMode.AUTO,
    } as unknown as AgentThreadsService;
    const messages = {
      addMessage: async () => ({}),
      countMessages: async () => 1,
      getMessagesByRoom: async () => [
        { content: 'Done', metadata: {}, role: AgentMessageRole.ASSISTANT },
      ],
    };
    const scope = {
      contextVersion: 1,
      organizationId: agents.organizationId,
      userId: agents.userId,
    };
    const ignore = async () => undefined;
    const logger = createMockLogger();

    this.spawnHandler = new AgentSpawnToolHandler(
      logger,
      { resolveAgentModeForContext: async () => AgentThreadMode.AUTO } as never,
      this.spawnService(prices, threads, credits, messages, scope),
    );
    const loop = new AgentOrchestratorSyncLoopService(
      {
        chatCompletion: async () => {
          this.round += 1;
          const round = this.round;
          return {
            choices: [
              {
                message: {
                  content: 'Done',
                  role: 'assistant',
                  tool_calls: this.script(round).map(
                    ({ name, params }, index) => ({
                      function: { arguments: JSON.stringify(params), name },
                      id: `${round}-${index}`,
                      type: 'function',
                    }),
                  ),
                },
              },
            ],
            id: `round-${round}`,
            usage: { completion_tokens: 1, prompt_tokens: 1, total_tokens: 2 },
          };
        },
      } as never,
      prices as never,
      threads,
      messages as never,
      credits as never,
      new AgentTurnRoundRunnerService(
        logger,
        credits as never,
        {
          executeTool: (
            name: string,
            params: Record<string, unknown>,
            context: ToolExecutionContext,
          ) => this.runTool(name, params, context),
        } as never,
        {
          buildModelVisibleResult: (_name: string, result: unknown) => result,
          prepareToolCall: async ({ parameters }: { parameters: unknown }) => ({
            parameters,
          }),
        } as never,
        {
          evaluateToolResult: async ({ content }: { content: string }) => ({
            content,
          }),
        } as never,
      ),
      { isTurboRunIntent: () => false } as never,
      {
        buildMemoryEntriesForResponse: () => [],
        buildMemoryInfluenceMetadata: () => ({}),
        buildMessageHistory: () => [],
        resolveThreadMessages: async () => ({ messages: [] }),
      } as never,
      {
        buildAssistantUiActions: () => ({
          suggestedActions: [],
          uiActions: [],
        }),
      } as never,
      {
        recordAssistantFinalized: ignore,
        recordRunCompleted: ignore,
        recordRunFailed: ignore,
        recordThreadTurnStarted: ignore,
        recordToolCompleted: ignore,
        recordToolStarted: ignore,
      } as never,
      { resolve: ignore } as never,
      { isAvailableForTurn: async () => true } as never,
      { findOneSelect: async () => ({ status: 'RUNNING' }) } as never,
    );
    this.turns = Reflect.construct(AgentTurnWorkflowExecutionService, [
      this.prisma,
      { findOneSelect: ignore },
      threads,
      messages,
      credits,
      prices,
      {
        resolveSystemPromptAndModel: async () => ({
          memories: [],
          model: 'model',
          policy: { autonomyMode: this.ownMode },
          preparedScope: { existingScope: scope },
        }),
      },
      { tryHandlePlanModeTurnStream: async () => false },
      { tryHandleTurboRunTurnStream: async () => false },
      { tryHandleRecurringTaskDraftTurnStream: async () => false },
      {
        runStreamLoop: (
          context: AgentChatContext,
          threadId: string,
          _prompt: string,
          model: string,
          turnCost: number,
          policy: never,
        ) =>
          loop.executeSynchronousChatLoop({
            context,
            generationPriority: RouterPriority.BALANCED,
            model,
            policy,
            request: { content: 'Go', source: 'agent' },
            resolvedMemories: [],
            seedTitle: '',
            threadId,
            turnCost,
          }),
      },
      {},
      {},
      { publishTurnPhase: ignore },
      { recordThreadTurnRequested: ignore },
      { runHostedTurn: (_turn: object, run: () => Promise<void>) => run() },
      { upsertBinding: ignore },
      {},
    ]) as AgentTurnWorkflowExecutionService;
  }

  private spawnService(
    prices: object,
    threads: AgentThreadsService,
    credits: object,
    messages: object,
    scope: object,
  ): AgentSpawnService {
    const acceptance = new AgentTurnAcceptanceService(
      createMockLogger(),
      this.prisma,
      {
        prepareForTurn: async () => ({
          initialScopeFields: { contextVersion: 1 },
        }),
        resolveCreatedThreadScope: async () => scope,
      } as never,
      {
        enqueueWorkflow: (input: Parameters<typeof this.enqueue>[0]) =>
          this.enqueue(input),
      } as unknown as SystemWorkflowRunnerService,
      messages as never,
      {} as never,
      { publishTurnAccepted: async () => undefined } as never,
      { assertNotRunningLocally: async () => undefined } as never,
    );
    const service = new AgentSpawnService(
      createMockLogger(),
      { assembleContext: async () => null } as never,
      prices as never,
      threads,
      credits as never,
      this.prisma,
      {
        get: () => ({ chat: acceptance.accept.bind(acceptance) }),
      } as never,
    );
    return service;
  }

  async init(): Promise<this> {
    await Reflect.get(this.spawnHandler, 'agentSpawnService').onModuleInit();
    return this;
  }

  /** The row an enqueue writes, once per idempotency key. */
  private async enqueue(input: {
    canonicalId: string;
    idempotencyKey: string;
    inputValues: { request: Record<string, unknown> };
    metadata: Record<string, unknown>;
    source: string;
  }): Promise<{ executionId: string }> {
    const existing = await this.agents.database.workflowExecution.findFirst({
      select: { id: true },
      where: {
        idempotencyKey: input.idempotencyKey,
        isDeleted: false,
        organizationId: this.agents.organizationId,
      },
    });
    if (existing) return { executionId: existing.id };
    return {
      executionId: await this.agents.createRun({
        idempotencyKey: input.idempotencyKey,
        metadata: await withInheritedSpendStrategy(
          this.prisma,
          this.agents.organizationId,
          {
            ...input.metadata,
            canonicalId: input.canonicalId,
            source: input.source,
          },
        ),
        request: input.inputValues.request,
        status: WorkflowExecutionStatus.PENDING,
      }),
    };
  }

  private charge(amount: number): Promise<void> {
    return this.agents.charge(amount, {
      run: currentWorkflowAccountingScope()?.workflowExecutionId,
    });
  }

  private inRun<T>(run: string, work: () => Promise<T>): Promise<T> {
    return runWithWorkflowAccounting(
      {
        organizationId: this.agents.organizationId,
        workflowExecutionId: run,
        workflowNodeId: 'node',
        workflowOperationId: 'operation',
      },
      work,
    );
  }

  /** Every tool call is a run of its own, started from the turn's. */
  private async runTool(
    name: string,
    params: Record<string, unknown>,
    context: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const run = await this.agents.createRun({
      metadata: await withInheritedSpendStrategy(
        this.prisma,
        this.agents.organizationId,
        { canonicalId: `agent.tool.${name}` },
      ),
    });
    return this.inRun(run, async () => {
      if (name === 'spawn_content_agent')
        return this.spawnHandler.spawnContentAgent(params, context);
      if (name === 'create_post') {
        // The brand allows auto-publish, so the mode alone decides.
        const { requiresApproval } = evaluateAgentAutoPublishPolicy({
          autonomyMode: context.autonomyMode,
          brandAutoPublishEnabled: true,
          channel: 'instagram',
        });
        this.postReviews.push(requiresApproval);
        return { creditsUsed: 0, success: true };
      }
      if (TOOL_CREDITS > (context.creditBudget ?? 0))
        return { creditsUsed: 0, error: 'over budget', success: false };
      await this.charge(TOOL_CREDITS);
      return {
        creditsUsed: TOOL_CREDITS,
        isBillingDelegated: true,
        success: true,
      };
    });
  }

  async startParent(creditBudget: number): Promise<string> {
    const { database, organizationId, userId, strategyId } = this.agents;
    const thread = await database.agentThread.create({
      data: { organizationId, userId },
    });
    return this.agents.createRun({
      budget: creditBudget,
      metadata: {
        canonicalId: 'agent.turn.execute',
        source: AGENT_RUNTIME_TURN_SOURCE,
      },
      request: {
        autonomyMode: AgentAutonomyMode.SUPERVISED,
        content: 'Plan the week',
        strategyId,
        threadId: thread.id,
      },
      status: WorkflowExecutionStatus.RUNNING,
      strategy: strategyId,
    });
  }

  /** A person's chat turn: no strategy, no budget. */
  async startChat(): Promise<string> {
    const { database, organizationId, userId } = this.agents;
    const thread = await database.agentThread.create({
      data: { organizationId, userId },
    });
    return this.agents.createRun({
      metadata: { canonicalId: 'agent.turn.execute', source: 'agent' },
      request: { content: 'Plan the week', threadId: thread.id },
      status: WorkflowExecutionStatus.RUNNING,
    });
  }

  /** Runs one queued turn from its stored request; null when it ended well. */
  async runTurn(run: string, script: Script): Promise<string | null> {
    this.script = script;
    this.round = 0;
    const { organizationId, userId } = this.agents;
    const { result } = await this.agents.readRun(run);
    const { request } = (result as { inputValues: { request: unknown } })
      .inputValues;
    return this.inRun(run, async () => {
      const { state } = await this.turns.prepare(request, {
        executionId: run,
        organizationId,
        userId,
      });
      return this.turns.execute(state).then(
        () => null,
        (error: Error) => error.message,
      );
    });
  }
}

describe.skipIf(!connectionString)(
  'a budget shared with helpers against PostgreSQL',
  () => {
    let agents: AgentStrategySpendFixture;
    let runtime: HelperBudgetRuntime;

    const helpers = () =>
      agents.database.workflowExecution.findMany({
        orderBy: { idempotencyKey: 'asc' },
        select: { id: true },
        where: {
          canonicalId: 'agent.turn.execute',
          isDeleted: false,
          organizationId: agents.organizationId,
          result: {
            path: ['metadata', SPEND_STRATEGY_METADATA_KEY],
            equals: agents.strategyId,
          },
        },
      });

    const helperBudgets = async () =>
      Promise.all((await helpers()).map(({ id }) => agents.grantedBudget(id)));

    const spend = async () =>
      (
        await agents
          .spendService()
          .readSpend(agents.organizationId, { id: agents.strategyId })
      ).day;

    beforeAll(() => {
      agents = new AgentStrategySpendFixture(connectionString ?? '');
    });
    beforeEach(async () => {
      await agents.seed();
      await agents.useSystemWorkflow();
      runtime = await new HelperBudgetRuntime(agents).init();
    });
    afterAll(() => agents.database.$disconnect());

    it('keeps a run and its helpers inside the run’s budget, also when it is run again', async () => {
      const parent = await runtime.startParent(100);

      // Two helpers in one round, then an answer: 95 left, 40 and 35 given.
      await expect(
        runtime.runTurn(parent, (round) =>
          round === 1 ? [spawnHelper(40), spawnHelper(35)] : [],
        ),
      ).resolves.toBeNull();
      await expect(helperBudgets()).resolves.toEqual([40, 35]);
      await expect(spend()).resolves.toMatchObject({ spentCredits: 10 });

      // The run is still in progress when its worker takes it up again, asks
      // for more this time, and spends all it can.
      await expect(
        runtime.runTurn(parent, (round) =>
          round === 1 ? [spawnHelper(90)] : [writeText],
        ),
      ).resolves.toContain('credit budget exhausted');
      await expect(helperBudgets()).resolves.toEqual([40, 35]);
      expect((await spend()).spentCredits).toBeLessThanOrEqual(25);

      for (const { id } of await helpers()) {
        await agents.setStatus(id, WorkflowExecutionStatus.RUNNING);
        await expect(runtime.runTurn(id, spendEverything)).resolves.toContain(
          'credit budget exhausted',
        );
        // Taken up again, a helper has nothing more to spend.
        await runtime.runTurn(id, spendEverything);
      }

      const { spentCredits, committedCredits } = await spend();
      expect(spentCredits).toBeGreaterThan(75);
      expect(spentCredits).toBeLessThanOrEqual(100);
      expect(committedCredits).toBeGreaterThanOrEqual(spentCredits);
    });

    it('never gives the helpers of one round more than is left', async () => {
      const parent = await runtime.startParent(100);

      await runtime.runTurn(parent, () => [
        spawnHelper(60),
        spawnHelper(60),
        spawnHelper(60),
      ]);

      // The first answer cost 5; the third ask found nothing left.
      await expect(helperBudgets()).resolves.toEqual([60, 35]);
      await expect(
        readRunSpend(agents.database, agents.organizationId, {
          runId: parent,
          strategyId: agents.strategyId,
        }),
      ).resolves.toEqual({ allocated: 95, charged: 5 });
    });

    it('holds a helper to the supervised mode its parent ran in', async () => {
      const parent = await runtime.startParent(100);
      await expect(
        runtime.runTurn(parent, (round) =>
          round === 1 ? [spawnHelper()] : [],
        ),
      ).resolves.toBeNull();

      const [helper] = await helpers();
      await expect(agents.readRun(helper?.id ?? '')).resolves.toMatchObject({
        result: {
          inputValues: {
            request: { autonomyMode: AgentAutonomyMode.SUPERVISED },
          },
        },
      });
      // An even share of the 95 left after one answer.
      await expect(helperBudgets()).resolves.toEqual([19]);
    });

    const { SUPERVISED, AUTO_PUBLISH } = AgentAutonomyMode;
    it.each([
      [SUPERVISED, AUTO_PUBLISH, true],
      [AUTO_PUBLISH, SUPERVISED, true],
      [AUTO_PUBLISH, AUTO_PUBLISH, false],
    ])(
      'has the posts of a %s chat’s helper, in a %s organization, wait for review: %s',
      async (parentMode, organizationMode, requiresApproval) => {
        const chat = await runtime.startChat();
        const startHelper = () =>
          runtime.runTurn(chat, (round) =>
            round === 1 ? [spawnHelper()] : [],
          );
        const queuedHelpers = async () =>
          agents.database.workflowExecution.findMany({
            select: { id: true, result: true },
            where: {
              idempotencyKey: { contains: `sub-agent:${chat}:` },
              isDeleted: false,
              organizationId: agents.organizationId,
            },
          });

        runtime.ownMode = parentMode;
        await expect(startHelper()).resolves.toBeNull();
        const started = await queuedHelpers();
        expect(started).toHaveLength(1);

        // Run again in another mode, the chat gets the helper it already has.
        runtime.ownMode = organizationMode;
        await expect(startHelper()).resolves.toBeNull();
        await expect(queuedHelpers()).resolves.toEqual(started);

        await expect(
          runtime.runTurn(started[0]?.id ?? '', (round) =>
            round === 1 ? [createPost] : [],
          ),
        ).resolves.toBeNull();
        expect(runtime.postReviews).toEqual([requiresApproval]);
      },
    );
  },
);

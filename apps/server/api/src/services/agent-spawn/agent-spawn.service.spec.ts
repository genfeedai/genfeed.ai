import type { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import type { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import type { AgentContextAssemblyService } from '@api/services/agent-context-assembly/agent-context-assembly.service';
import type { AgentChatModelRegistryService } from '@api/services/agent-orchestrator/agent-chat-model-registry.service';
import { AgentSpawnService } from '@api/services/agent-spawn/agent-spawn.service';
import { AgentThreadMode, AgentType } from '@genfeedai/contracts';
import { DEFAULT_AGENT_CHAT_MODEL_KEY } from '@genfeedai/contracts/constants';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { ModuleRef } from '@nestjs/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockedAgentOrchestratorToken } = vi.hoisted(() => ({
  mockedAgentOrchestratorToken: Symbol('AgentOrchestratorService'),
}));

vi.mock('@api/services/agent-orchestrator/agent-orchestrator.service', () => ({
  AgentOrchestratorService: mockedAgentOrchestratorToken,
}));

interface ChatTurn {
  context: Record<string, unknown>;
  request: Record<string, unknown>;
}

interface BrandContext {
  brandId: string;
  brandName: string;
  defaultModel?: string;
  layersUsed: string[];
}

describe('AgentSpawnService', () => {
  const parentContext = { organizationId: 'org-1', userId: 'user-1' };
  const spawn = (
    overrides: Partial<Parameters<AgentSpawnService['spawnSubAgent']>[0]> = {},
  ) =>
    service.spawnSubAgent({
      agentType: AgentType.X_CONTENT,
      parentContext,
      task: 'Draft an X thread',
      ...overrides,
      parentLimits: { runId: 'run-1', ...overrides.parentLimits },
    });
  let savedMode: AgentThreadMode;
  let balance: number;
  let startedTurnKeys: string[];

  let brandContext: BrandContext;
  let contextRequests: Array<Record<string, unknown>>;
  let turns: ChatTurn[];
  let lookups: Array<{ options: unknown; token: unknown }>;
  let service: AgentSpawnService;

  beforeEach(async () => {
    brandContext = {
      brandId: 'brand-1',
      brandName: 'Brand',
      layersUsed: ['brandIdentity'],
    };
    contextRequests = [];
    turns = [];
    lookups = [];
    savedMode = AgentThreadMode.AUTO;
    balance = 100;
    startedTurnKeys = [];

    const orchestrator = {
      chat: async (
        request: Record<string, unknown>,
        context: Record<string, unknown>,
      ) => {
        // The real turn queue refuses a request without one.
        if (!request.clientRequestId) {
          throw new Error('clientRequestId is required.');
        }
        turns.push({ context, request });
        return {
          clientRequestId: 'client-request-1',
          contextId: 'context-1',
          contextVersion: 1,
          executionId: 'execution-123',
          queuedAt: '2026-08-29T00:00:00.000Z',
          status: 'queued',
          threadId: 'thread-123',
        };
      },
    };
    const moduleRef = {
      get: (token: unknown, options: unknown) => {
        lookups.push({ options, token });
        return token === mockedAgentOrchestratorToken ? orchestrator : null;
      },
    };

    service = new AgentSpawnService(
      createMockLogger(),
      {
        assembleContext: async (input: Record<string, unknown>) => {
          contextRequests.push(input);
          return brandContext;
        },
        buildSystemPrompt: (base: string, context: BrandContext) =>
          `${base}\n[brand:${context.brandName}]`,
      } as unknown as AgentContextAssemblyService,
      {
        getDefaultModelKey: async () => DEFAULT_AGENT_CHAT_MODEL_KEY,
        getMaximumRoundCredits: async () => 3,
      } as unknown as AgentChatModelRegistryService,
      {
        resolveSavedMode: async () => savedMode,
      } as unknown as AgentThreadsService,
      {
        checkOrganizationCreditsAvailable: async (
          organizationId: string,
          required: number,
        ) => organizationId === 'org-1' && balance >= required,
      } as unknown as CreditsUtilsService,
      asPrismaService({
        workflowExecution: {
          findFirst: async ({
            where,
          }: {
            where: { idempotencyKey: string; organizationId: string };
          }) =>
            where.organizationId === 'org-1' &&
            startedTurnKeys.includes(where.idempotencyKey)
              ? { id: 'execution-123' }
              : null,
        },
      }),
      moduleRef as unknown as ModuleRef,
    );
    await service.onModuleInit();
  });

  it('resolves the orchestrator non-strictly on module init', () => {
    expect(lookups).toEqual([
      { options: { strict: false }, token: mockedAgentOrchestratorToken },
    ]);
  });

  it('queues the task as a sub-agent turn and returns its thread', async () => {
    const result = await service.spawnSubAgent({
      agentType: AgentType.X_CONTENT,
      credentialId: 'credential-1',
      parentContext,
      parentLimits: { runId: 'run-1' },
      task: 'Draft an X thread',
    });

    expect(result).toEqual({
      creditsUsed: 0,
      data: {
        agentType: AgentType.X_CONTENT,
        executionId: 'execution-123',
        status: 'queued',
        threadId: 'thread-123',
      },
      success: true,
    });
    expect(turns).toEqual([
      {
        context: parentContext,
        request: expect.objectContaining({
          agentType: AgentType.X_CONTENT,
          content: 'Draft an X thread',
          model: DEFAULT_AGENT_CHAT_MODEL_KEY,
          source: 'agent',
          systemPromptOverride: expect.stringContaining('[brand:Brand]'),
        }),
      },
    ]);
  });

  it('assembles brand context with brandMemory + performancePatterns + recentPosts enabled (#3019)', async () => {
    await service.spawnSubAgent({
      agentType: AgentType.X_CONTENT,
      credentialId: 'credential-1',
      parentContext,
      parentLimits: { runId: 'run-1' },
      task: 'Draft an X thread',
    });

    expect(contextRequests).toEqual([
      expect.objectContaining({
        credentialId: 'credential-1',
        layers: {
          brandGuidance: true,
          brandIdentity: true,
          brandMemory: true,
          performancePatterns: true,
          ragContext: true,
          recentPosts: true,
        },
        organizationId: 'org-1',
        query: 'Draft an X thread',
        userId: 'user-1',
      }),
    ]);
  });

  it('uses the brand default model when the brand context provides one', async () => {
    brandContext = {
      ...brandContext,
      defaultModel: 'anthropic/claude-sonnet-5',
    };

    await service.spawnSubAgent({
      agentType: AgentType.X_CONTENT,
      parentContext,
      parentLimits: { runId: 'run-1' },
      task: 'Draft an X thread',
    });

    expect(turns[0]?.request.model).toBe('anthropic/claude-sonnet-5');
  });

  describe('the sub-agent is held to its parent', () => {
    const { AUTO, MANUAL, PLAN } = AgentThreadMode;

    it.each([
      [MANUAL, AUTO, MANUAL],
      [MANUAL, PLAN, MANUAL],
      [PLAN, AUTO, PLAN],
      [PLAN, MANUAL, MANUAL],
      [AUTO, MANUAL, MANUAL],
      [AUTO, PLAN, PLAN],
      [AUTO, AUTO, AUTO],
      [undefined, PLAN, PLAN],
    ])(
      'runs a %s parent with a %s default in %s mode',
      async (parent, saved, expected) => {
        savedMode = saved;

        await spawn({ parentLimits: { agentMode: parent } });

        expect(turns[0]?.request.agentMode).toBe(expected);
      },
    );

    it('starts in the brand of its parent', async () => {
      await spawn({
        parentContext: {
          ...parentContext,
          scope: { brandId: 'brand-7' } as never,
        },
      });

      expect(turns[0]?.request.brandId).toBe('brand-7');
    });

    it('tells the queued turn that an agent started it', async () => {
      await spawn();

      expect(turns[0]?.request.isSubAgent).toBe(true);
    });

    it('is not started by a run with a credit budget', async () => {
      const result = await spawn({ parentLimits: { creditBudget: 50 } });

      expect(result.success).toBe(false);
      expect(turns).toEqual([]);
    });

    it('cannot start a sub-agent of its own', async () => {
      const result = await spawn({ parentLimits: { isSubAgent: true } });

      expect(result.success).toBe(false);
      expect(turns).toEqual([]);
    });

    it('starts one when a person follows up in its thread, in their mode', async () => {
      savedMode = MANUAL;

      const result = await spawn({
        parentLimits: { agentMode: AUTO, subAgentAskCount: 0 },
      });

      expect(result.success).toBe(true);
      expect(turns[0]?.request.agentMode).toBe(MANUAL);
    });

    it.each([
      [4, true],
      [5, false],
      [6, false],
    ])(
      'after %s sub-agents, another starting is %s',
      async (subAgentAskCount, isStarted) => {
        const result = await spawn({
          parentLimits: { subAgentAskCount },
        });

        expect(result.success).toBe(isStarted);
        expect(turns).toHaveLength(isStarted ? 1 : 0);
      },
    );

    it('names each sub-agent by its run and place, so a re-run repeats it', async () => {
      await spawn();
      await spawn({ parentLimits: { subAgentAskCount: 1 } });
      // The turn run again, asking for its first sub-agent in other words.
      await spawn({ task: 'Draft it another way' });

      const [first, second, rerun] = turns.map(
        (turn) => turn.request.clientRequestId,
      );
      expect(second).not.toBe(first);
      expect(rerun).toBe(first);
    });

    it('is acknowledged again on a re-run after it spent the balance', async () => {
      balance = 0;
      startedTurnKeys = ['agent.turn.execute:org-1:user-1:sub-agent:run-1:0'];

      const rerun = await spawn();
      const next = await spawn({ parentLimits: { subAgentAskCount: 1 } });

      expect(rerun.success).toBe(true);
      expect(next.success).toBe(false);
      expect(turns).toHaveLength(1);
    });

    it('is not started outside an agent run', async () => {
      const result = await spawn({ parentLimits: { runId: undefined } });

      expect(result.success).toBe(false);
      expect(turns).toEqual([]);
    });

    it.each([
      [2, false],
      [3, true],
    ])(
      'with %s credits and a 3 credit turn, starting one is %s',
      async (credits, isStarted) => {
        balance = credits;

        const result = await spawn();

        expect(result.success).toBe(isStarted);
        expect(turns).toHaveLength(isStarted ? 1 : 0);
      },
    );
  });
});

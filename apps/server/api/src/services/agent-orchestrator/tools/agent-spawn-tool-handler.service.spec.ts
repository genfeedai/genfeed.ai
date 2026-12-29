import { AgentSpawnToolHandler } from '@api/services/agent-orchestrator/tools/agent-spawn-tool-handler.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { AgentType } from '@genfeedai/contracts';
import type { ValidatedAgentScope } from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const validatedScope: ValidatedAgentScope = {
  brandId: 'brand-1',
  contextVersion: 3,
  isLegacyFallback: false,
  isVersionExplicit: true,
  organizationId: 'org-1',
  source: 'explicit',
  threadId: 'thread-1',
  userId: 'user-1',
};

function createContext(
  overrides: Partial<ToolExecutionContext> = {},
): ToolExecutionContext {
  return {
    organizationId: 'org-1',
    userId: 'user-1',
    validatedScope,
    ...overrides,
  };
}

describe('AgentSpawnToolHandler', () => {
  let agentSpawnService: { spawnSubAgent: ReturnType<typeof vi.fn> };
  let handler: AgentSpawnToolHandler;

  beforeEach(() => {
    agentSpawnService = {
      spawnSubAgent: vi.fn().mockResolvedValue({
        creditsUsed: 0,
        data: { threadId: 'sub-thread-1' },
        success: true,
      }),
    };
    handler = new AgentSpawnToolHandler(
      createMockLogger(),
      {
        resolveAgentModeForContext: async () => 'manual',
      } as never,
      agentSpawnService as never,
    );
  });

  it('spawnContentAgent passes the tool context’s validated scope through to the sub-agent', async () => {
    await handler.spawnContentAgent(
      { agentType: AgentType.GENERAL, task: 'Draft a post' },
      createContext(),
    );

    expect(agentSpawnService.spawnSubAgent).toHaveBeenCalledWith(
      expect.objectContaining({
        parentContext: expect.objectContaining({
          organizationId: 'org-1',
          scope: validatedScope,
          userId: 'user-1',
        }),
      }),
    );
  });

  it('requestAsset passes the tool context’s validated scope through to the sub-agent', async () => {
    await handler.requestAsset(
      {
        assetType: 'image',
        prompt: 'A hero banner',
        targetAgentId: 'agent-2',
      },
      createContext(),
    );

    expect(agentSpawnService.spawnSubAgent).toHaveBeenCalledWith(
      expect.objectContaining({
        parentContext: expect.objectContaining({
          organizationId: 'org-1',
          scope: validatedScope,
          userId: 'user-1',
        }),
      }),
    );
  });

  it('spawnContentAgent forwards an undefined scope for an unscoped tool context', async () => {
    await handler.spawnContentAgent(
      { agentType: AgentType.GENERAL, task: 'Draft a post' },
      createContext({ validatedScope: undefined }),
    );

    expect(agentSpawnService.spawnSubAgent).toHaveBeenCalledWith(
      expect.objectContaining({
        parentContext: expect.objectContaining({ scope: undefined }),
      }),
    );
  });

  it.each([
    [
      'spawnContentAgent',
      { agentType: AgentType.IMAGE_CREATOR, task: 'Draw it' },
    ],
    [
      'requestAsset',
      { assetType: 'image', prompt: 'A hero banner', targetAgentId: 'agent-2' },
    ],
  ] as const)(
    '%s hands the parent’s identity and limits to the sub-agent',
    async (method, params) => {
      const apiKeyContext = { isApiKey: true, scopes: ['agent:chat'] };
      const initiatingPrincipal = { userId: 'user-1' };

      await handler[method](
        params,
        createContext({
          apiKeyContext: apiKeyContext as never,
          autonomyMode: 'SUPERVISED',
          creditBudget: 25,
          initiatingPrincipal: initiatingPrincipal as never,
          isSubAgent: true,
          subAgentAskCount: 2,
          runId: 'run-1',
          strategyId: 'strategy-1',
          threadId: 'thread-1',
          turnModel: 'model-1',
        }),
      );

      expect(agentSpawnService.spawnSubAgent.mock.calls[0]?.[0]).toMatchObject({
        parentContext: { apiKeyContext, initiatingPrincipal },
        parentLimits: {
          agentMode: 'manual',
          autonomyMode: 'SUPERVISED',
          creditBudget: 25,
          model: 'model-1',
          // Never the agent a tool call named.
          strategyId: 'strategy-1',
          isSubAgent: true,
          subAgentAskCount: 2,
          runId: 'run-1',
        },
      });

      agentSpawnService.spawnSubAgent.mockResolvedValue({
        allocatedCredits: 12,
        creditsUsed: 0,
        success: true,
      });
      const budgeted = createContext({ creditBudget: 25 });
      await expect(
        handler[method]({ ...params, creditBudget: 12 }, budgeted),
      ).resolves.toMatchObject({ allocatedCredits: 12, creditsUsed: 0 });
      expect(
        agentSpawnService.spawnSubAgent.mock.lastCall?.[0].requestedCredits,
      ).toBe(12);

      const asks = agentSpawnService.spawnSubAgent.mock.calls.length;
      for (const creditBudget of [0, -5, Number.NaN, '40'])
        await expect(
          handler[method]({ ...params, creditBudget }, budgeted),
        ).resolves.toMatchObject({ success: false });
      expect(agentSpawnService.spawnSubAgent.mock.calls).toHaveLength(asks);
    },
  );
});

import { AgentCampaignExecutionService } from '@api/collections/agent-campaigns/services/agent-campaign-execution.service';
import { AgentCampaignsService } from '@api/collections/agent-campaigns/services/agent-campaigns.service';
import { AgentStrategiesService } from '@api/collections/agent-strategies/services/agent-strategies.service';
import { AgentCreditLimitError } from '@api/collections/agent-strategies/services/agent-strategy-spend-limits.util';
import type { AutonomousProducerInstallService } from '@api/collections/workflows/autonomous-producers/autonomous-producer-install.service';
import type { WorkflowSchedulePrincipal } from '@api/collections/workflows/utils/workflow-schedule-actor.util';
import type { AgentRuntimeService } from '@api/services/agent-runtime/agent-runtime.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

vi.unmock('@genfeedai/prisma');

const NOW = new Date('2026-09-10T09:00:00.000Z');
const STARTER: WorkflowSchedulePrincipal = {
  isApiKey: false,
  organizationId: 'org-1',
  scopes: [],
  userId: 'user-1',
};

function createWorld(campaignValues: Row = {}) {
  const tables = createInMemoryTables({
    relations: {
      agentCampaign: {
        agents: {
          from: 'id',
          isMany: true,
          table: 'agentStrategy',
          to: 'programId',
        },
      },
      workflowExecutionNodeResult: {
        execution: {
          from: 'executionId',
          table: 'workflowExecution',
          to: 'id',
        },
      },
    },
  });
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      methods: { $queryRaw: async () => [] },
    }) as object,
  );
  const campaign = tables.insert('agentCampaign', {
    brandId: 'brand-1',
    config: { contentQuota: 20 },
    creditsAllocated: 100,
    creditsUsed: 40,
    description: 'Grow engagement',
    id: 'campaign-1',
    label: 'Spring Push',
    lastOrchestrationSummary: null,
    nextOrchestratedAt: null,
    organizationId: 'org-1',
    status: 'draft',
    ...campaignValues,
  });
  const addAgent = (id: string, values: Row = {}) =>
    tables.insert('agentStrategy', {
      agentType: 'general',
      config: {
        autonomyMode: 'supervised',
        dailyCreditBudget: 20,
        model: 'chosen/chat',
      },
      id,
      isActive: true,
      label: id,
      organizationId: 'org-1',
      policies: {},
      programId: 'campaign-1',
      ...values,
    });
  const turns: Row[] = [];
  const installed: unknown[] = [];
  /** What goes wrong when the turn of an agent starts. */
  const failures = new Map<string, Error>();
  const campaigns = new AgentCampaignsService(
    prisma,
    createMockLogger(),
    new AgentStrategiesService(prisma, createMockLogger()),
  );
  const service = new AgentCampaignExecutionService(
    createMockLogger(),
    campaigns,
    new AgentStrategiesService(prisma, createMockLogger()),
    prisma,
    {
      startTurn: async (turn: Row) => {
        const failure = failures.get(String(turn.strategyId));
        if (failure) throw failure;
        turns.push(turn);
        return { executionId: 'run-1', threadId: 'thread-1' };
      },
    } as unknown as AgentRuntimeService,
    {
      installOnOptIn: async (request: unknown) => {
        installed.push(request);
        return {};
      },
    } as unknown as AutonomousProducerInstallService,
  );
  return {
    addAgent,
    campaign,
    execute: (principal?: WorkflowSchedulePrincipal, organization = 'org-1') =>
      service.execute('campaign-1', organization, 'user-1', principal),
    failures,
    insert: tables.insert,
    installed,
    service,
    turns,
  };
}

const started = ({ turns }: ReturnType<typeof createWorld>) =>
  turns.map(({ strategyId }) => strategyId);

describe('AgentCampaignExecutionService', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('starting', () => {
    it('activates the campaign and starts a turn for its agent', async () => {
      const world = createWorld();
      world.addAgent('writer', { label: 'Writer' });

      await expect(world.execute()).resolves.toMatchObject({
        agents: ['writer'],
        status: 'active',
      });

      expect(world.campaign).toMatchObject({
        nextOrchestratedAt: NOW,
        status: 'active',
      });
      expect(world.turns).toEqual([
        {
          agentType: 'general',
          autonomyMode: 'supervised',
          brandId: 'brand-1',
          campaignId: 'campaign-1',
          creditBudget: 20,
          dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
          label: 'Campaign run: Spring Push - Writer',
          model: 'chosen/chat',
          objective: 'Grow engagement',
          organizationId: 'org-1',
          strategyId: 'writer',
          threadTitle: 'Spring Push · Writer',
          userId: 'user-1',
        },
      ]);
    });

    it('makes do with what the campaign and the agent have', async () => {
      const world = createWorld({ brandId: null, description: null });
      world.addAgent('writer', { config: {}, label: null });

      await world.execute();

      expect(world.turns).toMatchObject([
        {
          autonomyMode: undefined,
          brandId: undefined,
          creditBudget: undefined,
          model: undefined,
          objective: 'Execute campaign: Spring Push',
          threadTitle: 'Spring Push · writer',
        },
      ]);
    });

    it.each([
      ['paused', undefined],
      ['active', 'already active'],
      ['completed', 'completed campaign'],
    ])('of a campaign that is %s', async (status, refusal) => {
      const world = createWorld({ status });
      world.addAgent('writer');

      const run = world.execute(STARTER);

      if (!refusal) {
        await run;
        expect(started(world)).toEqual(['writer']);
        return;
      }
      await expect(run).rejects.toThrow(refusal);
      expect(world.campaign.status).toBe(status);
      expect(started(world)).toEqual([]);
      expect(world.installed).toEqual([]);
    });

    it('finds no campaign that is deleted or of another organization', async () => {
      const world = createWorld();

      await expect(world.execute(STARTER, 'org-2')).rejects.toThrow(
        'not found',
      );
      world.campaign.isDeleted = true;
      await expect(world.execute(STARTER)).rejects.toThrow('not found');
      expect(world.campaign.status).toBe('draft');
      expect(world.installed).toEqual([]);
    });

    it('switches its agents on in the name of whoever started it', async () => {
      const world = createWorld();
      const asleep = world.addAgent('asleep', { isActive: false });
      const awake = world.addAgent('awake', {
        scheduleInitiatingActor: { userId: 'colleague' },
      });

      await world.execute(STARTER);

      expect(asleep).toMatchObject({
        config: { nextRunAt: NOW },
        isActive: true,
        scheduleInitiatingActor: { userId: 'user-1' },
      });
      expect(awake.scheduleInitiatingActor).toEqual({ userId: 'colleague' });
      expect(started(world)).toEqual(['asleep', 'awake']);
      expect(world.installed).toEqual([
        {
          organizationId: 'org-1',
          principal: STARTER,
          producer: 'campaigns',
        },
      ]);
    });

    it('installs nothing without someone to do it for', async () => {
      const world = createWorld();

      await world.execute();

      expect(world.installed).toEqual([]);
    });

    it('leaves an orchestrator to its own schedule', async () => {
      const world = createWorld();
      const lead = world.addAgent('lead', {
        agentType: 'orchestrator',
        isActive: false,
      });
      world.addAgent('writer');

      await world.execute(STARTER);

      expect(lead.isActive).toBe(true);
      expect(started(world)).toEqual(['writer']);
    });

    it('goes on with the next agent when one fails or is gone', async () => {
      const world = createWorld();
      world.addAgent('broken');
      world.addAgent('deleted', { isDeleted: true });
      world.addAgent('writer');
      world.failures.set('broken', new Error('Queue is down'));

      await expect(world.execute()).resolves.toMatchObject({
        status: 'active',
      });

      expect(started(world)).toEqual(['writer']);
      expect(world.campaign.lastOrchestrationSummary).toBeNull();
    });

    it('stays active and says why when an agent has no credits left', async () => {
      const world = createWorld();
      world.addAgent('broke');
      world.addAgent('writer');
      world.failures.set(
        'broke',
        new AgentCreditLimitError('broke', {
          isHeldByActiveRuns: false,
          kind: 'monthly',
        }),
      );

      await world.execute();

      expect(started(world)).toEqual(['writer']);
      expect(world.campaign).toMatchObject({
        lastOrchestrationSummary:
          "Skipped 1 agent(s) with no credits left. broke: The agent's monthly credit limit is used up. It resumes next month.",
        status: 'active',
      });
    });
  });

  describe('pausing', () => {
    it('stops the campaign and its agents', async () => {
      const world = createWorld({ nextOrchestratedAt: NOW, status: 'active' });
      const agent = world.addAgent('writer', {
        config: { nextRunAt: NOW.toISOString() },
      });
      const other = world.addAgent('other', { programId: 'campaign-2' });

      await expect(
        world.service.pause('campaign-1', 'org-1'),
      ).resolves.toMatchObject({ agents: ['writer'], status: 'paused' });

      expect(world.campaign).toMatchObject({
        nextOrchestratedAt: null,
        status: 'paused',
      });
      expect(agent).toMatchObject({
        config: { nextRunAt: null },
        isActive: false,
      });
      expect(other.isActive).toBe(true);
    });

    it.each(['draft', 'paused', 'completed'])(
      'is refused while the campaign is %s',
      async (status) => {
        const world = createWorld({ status });
        const agent = world.addAgent('writer');

        await expect(
          world.service.pause('campaign-1', 'org-1'),
        ).rejects.toThrow('Only active campaigns');
        expect(agent.isActive).toBe(true);
      },
    );

    it('is refused for a campaign of another organization', async () => {
      const world = createWorld({ status: 'active' });

      await expect(world.service.pause('campaign-1', 'org-2')).rejects.toThrow(
        'not found',
      );
      expect(world.campaign.status).toBe('active');
    });
  });

  describe('the status', () => {
    it('counts the running agents and what they finished', async () => {
      const world = createWorld({ status: 'active' });
      world.addAgent('writer');
      world.addAgent('asleep', { isActive: false });
      world.addAgent('other', { programId: 'campaign-2' });
      const addResult = (id: string, run: Row = {}, status = 'COMPLETED') => {
        world.insert('workflowExecution', {
          campaignId: 'campaign-1',
          id,
          organizationId: 'org-1',
          ...run,
        });
        world.insert('workflowExecutionNodeResult', {
          executionId: id,
          organizationId: 'org-1',
          status,
        });
      };
      addResult('run-1');
      addResult('run-2');
      addResult('failed', {}, 'FAILED');
      addResult('deleted', { isDeleted: true });
      addResult('elsewhere', { campaignId: 'campaign-2' });

      await expect(
        world.service.getStatus('campaign-1', 'org-1'),
      ).resolves.toEqual({
        agentsRunning: 1,
        campaignId: 'campaign-1',
        contentProduced: 2,
        contentQuota: 20,
        creditsAllocated: 100,
        creditsUsed: 40,
        status: 'active',
      });
    });

    it('shows a campaign without agents, and an unknown status as draft', async () => {
      const world = createWorld({ creditsUsed: null, status: 'archived' });

      await expect(
        world.service.getStatus('campaign-1', 'org-1'),
      ).resolves.toMatchObject({
        agentsRunning: 0,
        contentProduced: 0,
        creditsUsed: 0,
        status: 'draft',
      });
      await expect(
        world.service.getStatus('campaign-1', 'org-2'),
      ).rejects.toThrow('not found');
    });
  });
});

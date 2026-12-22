import { AUTOMATION_ACTION_IDS } from '@api/collections/workflows/services/automation-action-ids';
import { ContentLearningWorkflowService } from '@api/collections/workflows/services/content-learning-workflow.service';
import { LivestreamBotWorkflowService } from '@api/collections/workflows/services/livestream-bot-workflow.service';
import { ReplyPollingWorkflowService } from '@api/collections/workflows/services/reply-polling-workflow.service';
import { TrendNotificationWorkflowService } from '@api/collections/workflows/services/trend-notification-workflow.service';
import { WorkflowAutomationExecutorRegistrarService } from '@api/collections/workflows/services/workflow-automation-executor-registrar.service';
import { CONTENT_LEARNING_ACTION_IDS } from '@api/collections/workflows/templates/content-learning-workflows.template';
import type { NodeExecutor } from '@genfeedai/workflows/engine';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';

function serviceDouble(): object {
  return new Proxy(
    {},
    {
      get: () => vi.fn(),
    },
  );
}

describe('WorkflowAutomationExecutorRegistrarService', () => {
  it('registers all six learning actions once and forwards authenticated scope and typed inputs', async () => {
    const execute = vi.fn().mockResolvedValue({ status: 'unavailable' });
    const moduleRef = await Test.createTestingModule({
      providers: [
        WorkflowAutomationExecutorRegistrarService,
        { provide: ContentLearningWorkflowService, useValue: { execute } },
      ],
    }).compile();
    try {
      const registrations = new Map<string, NodeExecutor>();
      const registerExecutor = vi.fn((id: string, executor: NodeExecutor) => {
        expect(registrations.has(id)).toBe(false);
        registrations.set(id, executor);
      });
      moduleRef.get(WorkflowAutomationExecutorRegistrarService).register({
        registerExecutor,
      } as never);
      expect([...registrations.keys()]).toEqual(
        Object.values(CONTENT_LEARNING_ACTION_IDS),
      );
      expect(registrations.size).toBe(6);
      for (const action of Object.values(CONTENT_LEARNING_ACTION_IDS)) {
        await registrations.get(action)?.(
          {
            config: { credentialId: 'credential', materializationOnly: false },
          } as never,
          new Map([['refreshBucket', 0]]),
          { organizationId: 'authenticated' } as never,
        );
        expect(execute).toHaveBeenLastCalledWith(action, 'authenticated', {
          credentialId: 'credential',
          materializationOnly: false,
          refreshBucket: 0,
        });
      }
      expect(execute).toHaveBeenCalledTimes(6);
    } finally {
      await moduleRef.close();
    }
  });
  it('polls a social trigger for the organization of the run', async () => {
    const executors = new Map<string, NodeExecutor>();
    const processSocialTriggerWorkflow = vi.fn(
      async (organizationId: string, input: Record<string, unknown>) => ({
        input,
        organizationId,
      }),
    );
    const moduleRef = await Test.createTestingModule({
      providers: [
        WorkflowAutomationExecutorRegistrarService,
        {
          provide: ReplyPollingWorkflowService,
          useValue: { processSocialTriggerWorkflow },
        },
      ],
    }).compile();
    try {
      moduleRef.get(WorkflowAutomationExecutorRegistrarService).register({
        registerExecutor: (id: string, executor: NodeExecutor) =>
          executors.set(id, executor),
      } as never);
      const item = { node: { id: 'node' }, workflow: { id: 'workflow' } };
      const result = await executors.get(
        AUTOMATION_ACTION_IDS.SOCIAL_PROCESS,
      )?.({ config: {} } as never, new Map([['item', item]]), {
        organizationId: 'authenticated',
      } as never);
      expect(result).toEqual({
        input: { item },
        organizationId: 'authenticated',
      });
    } finally {
      await moduleRef.close();
    }
  });
  it('pins authenticated organization when finalizing returned account results', async () => {
    const executors = new Map<string, NodeExecutor>();
    const finalizeCollection = vi.fn().mockResolvedValue({});
    const registrar = new WorkflowAutomationExecutorRegistrarService(
      undefined,
      undefined,
      { finalizeCollection } as never,
    );
    registrar.register({
      registerExecutor: (id: string, executor: NodeExecutor) =>
        executors.set(id, executor),
    } as never);
    const collection = { count: 0, results: [] };
    await executors.get('analytics.collection.finalize')?.(
      { config: {} } as never,
      new Map([['collection', collection]]),
      { organizationId: 'authenticated' } as never,
    );
    expect(finalizeCollection).toHaveBeenCalledWith('authenticated', {
      collection,
    });
  });
  it('hands the trusted execution context to analytics discovery and collection', async () => {
    const executors = new Map<string, NodeExecutor>();
    const analytics = {
      collectFacebook: vi.fn(),
      collectSocial: vi.fn(),
      collectThreads: vi.fn(),
      collectTwitter: vi.fn(),
      collectYouTube: vi.fn(),
      discoverPosts: vi.fn(),
    };
    const registrar = new WorkflowAutomationExecutorRegistrarService(
      undefined,
      undefined,
      analytics as never,
    );
    registrar.register({
      registerExecutor: (id: string, executor: NodeExecutor) =>
        executors.set(id, executor),
    } as never);
    const context = {
      executionId: 'run',
      organizationId: 'authenticated',
    } as never;
    const item = { id: 'post' };
    for (const [actionId, method] of [
      ['analytics.facebook.collect', analytics.collectFacebook],
      ['analytics.social.collect', analytics.collectSocial],
      ['analytics.threads.collect', analytics.collectThreads],
      ['analytics.twitter.collect', analytics.collectTwitter],
      ['analytics.youtube.collect', analytics.collectYouTube],
    ] as const) {
      await executors.get(actionId)?.(
        { config: {} } as never,
        new Map([['item', item]]),
        context,
      );
      expect(method).toHaveBeenCalledWith({ item }, context);
    }
    await executors.get('analytics.posts.discover')?.(
      { config: { platforms: ['twitter'] } } as never,
      new Map(),
      context,
    );
    expect(analytics.discoverPosts).toHaveBeenCalledWith(
      'authenticated',
      { platforms: ['twitter'] },
      context,
    );
  });
  it('runs the trend summary steps as the run, whatever the step is handed', async () => {
    const executors = new Map<string, NodeExecutor>();
    const step = async (...args: unknown[]) => args;
    const moduleRef = await Test.createTestingModule({
      providers: [
        WorkflowAutomationExecutorRegistrarService,
        {
          provide: TrendNotificationWorkflowService,
          useValue: {
            deliverTrendSummaryChannel: step,
            readTrendSummaryVideos: step,
            renderTrendSummaryNotifications: step,
          },
        },
      ],
    }).compile();
    try {
      moduleRef.get(WorkflowAutomationExecutorRegistrarService).register({
        registerExecutor: (id: string, executor: NodeExecutor) =>
          executors.set(id, executor),
      } as never);
      const context = { executionId: 'run', organizationId: 'authenticated' };
      const state = { organizationId: 'named-by-the-step' };
      const run = (actionId: string) =>
        executors.get(actionId)?.(
          { config: {} } as never,
          new Map([['state', state]]),
          context as never,
        );

      await expect(
        run(AUTOMATION_ACTION_IDS.TRENDS_READ_VIDEOS),
      ).resolves.toEqual(['authenticated', { state }]);
      await expect(run(AUTOMATION_ACTION_IDS.TRENDS_RENDER)).resolves.toEqual([
        context,
        { state },
      ]);
      for (const [actionId, channel] of [
        [AUTOMATION_ACTION_IDS.TRENDS_DELIVER_TELEGRAM, 'telegram'],
        [AUTOMATION_ACTION_IDS.TRENDS_DELIVER_EMAIL, 'email'],
        [AUTOMATION_ACTION_IDS.TRENDS_DELIVER_IN_APP, 'inApp'],
      ]) {
        await expect(run(actionId)).resolves.toEqual([
          channel,
          context,
          { state },
        ]);
      }
    } finally {
      await moduleRef.close();
    }
  });
  it('runs the livestream actions for the organization of the execution', async () => {
    const organizations: Array<[string, string]> = [];
    const record = (action: string) => async (organizationId: string) => {
      organizations.push([action, organizationId]);
      return {};
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        WorkflowAutomationExecutorRegistrarService,
        {
          provide: LivestreamBotWorkflowService,
          useValue: {
            discoverActiveSessionTargets: record('discover-targets'),
            syncActiveSessionRestream: record('sync-restream'),
            syncRestreamChat: record('sync-chat'),
          },
        },
      ],
    }).compile();
    try {
      const executors = new Map<string, NodeExecutor>();
      moduleRef.get(WorkflowAutomationExecutorRegistrarService).register({
        registerExecutor: (id: string, executor: NodeExecutor) =>
          executors.set(id, executor),
      } as never);
      for (const action of [
        AUTOMATION_ACTION_IDS.LIVESTREAM_SESSION_DISCOVER_TARGETS,
        AUTOMATION_ACTION_IDS.LIVESTREAM_SESSION_SYNC_RESTREAM,
        AUTOMATION_ACTION_IDS.RESTREAM_SYNC,
      ]) {
        await executors.get(action)?.(
          { config: {} } as never,
          new Map([['state', { organizationId: 'other' }]]),
          { organizationId: 'authenticated' } as never,
        );
      }
      expect(organizations).toEqual([
        ['discover-targets', 'authenticated'],
        ['sync-restream', 'authenticated'],
        ['sync-chat', 'authenticated'],
      ]);
    } finally {
      await moduleRef.close();
    }
  });
  it('registers every automation action exactly once', () => {
    const registered: string[] = [];
    const engine = {
      registerExecutor: vi.fn((actionId: string) => {
        registered.push(actionId);
      }),
    };
    const registrar = new WorkflowAutomationExecutorRegistrarService(
      undefined,
      serviceDouble() as never,
      undefined,
      serviceDouble() as never,
      serviceDouble() as never,
      serviceDouble() as never,
      serviceDouble() as never,
      serviceDouble() as never,
      serviceDouble() as never,
      undefined,
    );

    registrar.register(engine as never);

    expect(registered).toEqual(
      expect.arrayContaining(Object.values(AUTOMATION_ACTION_IDS)),
    );
    expect(new Set(registered).size).toBe(registered.length);
  });
});

it('registers scoped durable agent report delivery actions for all supported channels', async () => {
  const deliverAgentReport = vi
    .fn()
    .mockResolvedValue({ status: 'delivered', deliveryId: 'delivery' });
  const registerExecutor = vi.fn();
  const registrar = new WorkflowAutomationExecutorRegistrarService(
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    { deliverAgentReport } as never,
  );
  registrar.register({ registerExecutor } as never);
  for (const channel of ['telegram', 'discord', 'email']) {
    const registration = registerExecutor.mock.calls.find(
      ([name]) => name === `agent.report.deliver-${channel}`,
    );
    expect(registration).toBeDefined();
    const execute = registration?.[1];
    await execute(
      { config: {} },
      { deliveryId: 'delivery' },
      { organizationId: 'org' },
    );
    expect(deliverAgentReport).toHaveBeenCalledWith('org', 'delivery', channel);
  }
});

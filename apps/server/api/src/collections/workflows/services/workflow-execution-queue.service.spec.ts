import type { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { readStoredBrandLimit } from '@api/collections/workflow-executions/services/run-brand-limit.util';
import {
  WorkflowExecutionQueueService,
  workflowSchedulerId,
} from '@api/collections/workflows/services/workflow-execution-queue.service';
import type {
  DelayResumeJobData,
  TriggerEvent,
} from '@api/collections/workflows/services/workflow-executor.service';
import { buildSystemWorkflowMetadata } from '@api/collections/workflows/system-workflow.contract';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import {
  getOrganizationModuleExecutionContext,
  runWithOrganizationModule,
} from '@api/common/organization-modules/organization-module-execution.context';
import type { OrganizationPaidAccessService } from '@api/common/subscriptions/organization-paid-access.service';
import { runWithActionOrigin } from '@api/index';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ActionOrigin,
  WorkflowExecutionStatus,
  WorkflowStatus,
} from '@genfeedai/contracts';
import {
  AGENT_TURN_QUEUE,
  PLATFORM_SYSTEM_WORKFLOW_QUEUE,
  SCHEDULED_PUBLISH_QUEUE,
  SystemWorkflowDispatchClass,
  WORKFLOW_BACKGROUND_QUEUE,
} from '@genfeedai/contracts/queue';
import { createMockLogger } from '@libs/logger/logger.mock';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
import { afterEach, describe, expect, it, vi } from 'vitest';

type JobData = Record<string, unknown>;
type JobOptions = { delay?: number; jobId?: string } & JobData;
type StoredJob = {
  data: JobData;
  delay?: number;
  failedReason?: string;
  id: string;
  isLocked?: boolean;
  name: string;
  opts: JobOptions;
  returnvalue?: unknown;
  state: string;
};

/**
 * A BullMQ queue in memory: a second add under a live id changes nothing, and
 * a job a worker holds cannot be removed.
 */
function createQueue() {
  const jobs = new Map<string, StoredJob>();
  const schedulers = new Map<string, { repeat: unknown; template: unknown }>();
  const behaviour: {
    failedReason?: string;
    isStuck?: boolean;
    /** The state a freshly added job is already in when `add` returns. */
    stateOnAdd?: string;
  } = {};
  const handle = (job: StoredJob) => ({
    ...job,
    getState: async () => job.state,
    remove: async () => {
      if (job.isLocked) throw new Error('job is locked');
      jobs.delete(job.id);
    },
  });
  let added = 0;
  return {
    add: async (name: string, data: JobData, opts: JobOptions) => {
      if (behaviour.isStuck) return new Promise<never>(() => undefined);
      added += 1;
      const id = opts.jobId ?? `job-${added}`;
      const known = jobs.get(id);
      if (known) return handle(known);
      const job: StoredJob = {
        data,
        delay: opts.delay,
        failedReason: behaviour.failedReason,
        id,
        name,
        opts,
        state: behaviour.stateOnAdd ?? (opts.delay ? 'delayed' : 'waiting'),
      };
      jobs.set(id, job);
      return handle(job);
    },
    behaviour,
    getJob: async (id: string) => {
      const job = jobs.get(id);
      return job && handle(job);
    },
    getJobs: async (states: string[]) =>
      [...jobs.values()].filter((job) => states.includes(job.state)),
    jobs,
    removeJobScheduler: async (id: string) => schedulers.delete(id),
    /** Puts a job on the queue in the given state. */
    seed: (id: string, state: string, columns: Partial<StoredJob> = {}) => {
      const job = { data: {}, id, name: 'seeded', opts: {}, state, ...columns };
      jobs.set(id, job);
      return job;
    },
    schedulers,
    upsertJobScheduler: async (
      id: string,
      repeat: unknown,
      template: unknown,
    ) => {
      schedulers.set(id, { repeat, template });
    },
  };
}

function createSetUp() {
  const queues = {
    agentTurn: createQueue(),
    background: createQueue(),
    interactive: createQueue(),
    platform: createQueue(),
    scheduledPublish: createQueue(),
  };
  const flags: Record<string, boolean> = {};
  const policy = { isUnreachable: false, organizationId: 'org-1' };
  const access = new OrganizationModuleAccessService(
    {
      organization: {
        findFirst: async ({ where }: { where: { id: string } }) =>
          where.id === policy.organizationId
            ? { id: where.id, settings: { id: 'settings-1' } }
            : null,
      },
    } as unknown as PrismaService,
    {
      isSubscriptionGatedFresh: async () => false,
    } as unknown as OrganizationPaidAccessService,
    {
      getFeatureSettingsState: async () => {
        if (policy.isUnreachable) throw new Error('settings unreadable');
        return { isResolved: true, settings: { flags } };
      },
    } as unknown as PlatformSettingsService,
  );
  const logger = createMockLogger();
  const errors: unknown[] = [];
  logger.error = vi.fn((message: unknown) => {
    errors.push(message);
  });
  const create = () =>
    new WorkflowExecutionQueueService(
      ...([
        queues.interactive,
        queues.platform,
        queues.background,
        queues.agentTurn,
        queues.scheduledPublish,
        logger,
        access,
      ] as unknown as ConstructorParameters<
        typeof WorkflowExecutionQueueService
      >),
    );
  /** The queues that hold jobs, by name. */
  const filled = () =>
    Object.entries(queues)
      .filter(([, queue]) => queue.jobs.size > 0)
      .map(([name]) => name);
  const onlyJob = (queue = queues.interactive): StoredJob => {
    const [job, ...others] = queue.jobs.values();
    if (!job || others.length > 0) throw new Error('Expected one job');
    return job;
  };
  return {
    create,
    errors,
    filled,
    flags,
    onlyJob,
    policy,
    queues,
    service: create(),
  };
}

const triggerEvent = (): TriggerEvent => ({
  data: { postId: 'post-1' },
  organizationId: 'org-1',
  platform: 'twitter',
  type: 'mentionTrigger',
  userId: 'user-1',
});

const delayData = (): DelayResumeJobData => ({
  delayNodeId: 'delay-1',
  executionId: 'exec-1',
  nodeOutputCache: { 'trigger-1': { data: 'test' } },
  organizationId: 'org-1',
  remainingNodeIds: ['action-1'],
  triggerEvent: triggerEvent(),
  userId: 'user-1',
  workflowId: 'wf-1',
});

const run = (canonicalId = 'voice.generate') => ({
  actionType: canonicalId,
  canonicalId,
  organizationId: 'org-1',
  source: 'web',
  userId: 'user-1',
});

const interactive = {
  dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
};
const background = { dispatchClass: SystemWorkflowDispatchClass.BACKGROUND };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the brands of whoever queues a system run', () => {
  const queueRun = (canStandInForOwner?: boolean) => {
    const set = createSetUp();
    const queue = () =>
      set.service.queueSystemWorkflow(
        { ...run(), canStandInForOwner },
        'brand-job',
        interactive,
      );
    const stored = () => readStoredBrandLimit(set.onlyJob().data);
    return { queue, stored };
  };

  it('travel with the job', async () => {
    const { queue, stored } = queueRun();

    await runWithBrandLimit(['brand-1'], queue, 'org-1');

    expect(stored()).toEqual({
      brandIds: ['brand-1'],
      sharedCharactersIn: 'org-1',
    });
  });

  it('are left out of upkeep that covers the organization', async () => {
    const { queue, stored } = queueRun(true);

    await runWithBrandLimit(['brand-1'], queue);

    expect(stored()).toBeUndefined();
  });

  it('are left out when the caller has every brand', async () => {
    const { queue, stored } = queueRun();

    await queue();

    expect(stored()).toBeUndefined();
  });
});

describe('the module a queued job belongs to', () => {
  const inModule = <T>(moduleId: 'turbo' | 'clipper', work: () => Promise<T>) =>
    runWithOrganizationModule({ organizationId: 'org-1', moduleId }, work);

  it('is the one of the caller, whatever the input claims', async () => {
    const { onlyJob, service } = createSetUp();

    await inModule('turbo', () =>
      service.queueSystemWorkflow(
        {
          ...run(),
          metadata: {
            organizationModuleContext: {
              moduleId: 'playground',
              organizationId: 'org-1',
            },
          },
        },
        'scoped-job',
        interactive,
      ),
    );

    expect(onlyJob().data.organizationModuleContext).toEqual({
      moduleId: 'turbo',
      organizationId: 'org-1',
    });
  });

  it('refuses to queue for a module that is switched off', async () => {
    const { filled, flags, service } = createSetUp();
    flags.turbo = false;

    await expect(
      inModule('turbo', () =>
        service.queueSystemWorkflow(run(), 'scoped-job', interactive),
      ),
    ).rejects.toThrow();

    expect(filled()).toEqual([]);
  });

  it('is not borrowed for the work of another organization', async () => {
    const { filled, service } = createSetUp();

    await expect(
      runWithOrganizationModule(
        { organizationId: 'org-2', moduleId: 'turbo' },
        () => service.queueTriggerEvent(triggerEvent()),
      ),
    ).rejects.toThrow('Invalid queued organization module execution context');

    expect(filled()).toEqual([]);
  });

  it('travels with trigger and delayed jobs', async () => {
    const { queues, service } = createSetUp();

    await inModule('clipper', async () => {
      await service.queueTriggerEvent(triggerEvent());
      await service.queueDelayedResume(delayData(), 500);
    });

    const contexts = [...queues.interactive.jobs.values()].map(
      (job) => job.data.organizationModuleContext,
    );
    const clipper = { moduleId: 'clipper', organizationId: 'org-1' };
    expect(contexts).toEqual([clipper, clipper]);
  });

  const trigger = () => ({
    type: 'trigger' as const,
    triggerEvent: triggerEvent(),
  });
  const readContext = async () => getOrganizationModuleExecutionContext();
  const automation = { moduleId: 'automation', organizationId: 'org-1' };

  it('is Automation for a trigger saved without one, only while the work runs', async () => {
    const { service } = createSetUp();

    await expect(
      service.runWithQueuedOrganizationModule(trigger(), readContext),
    ).resolves.toEqual(automation);

    expect(getOrganizationModuleExecutionContext()).toBeUndefined();
  });

  it('is Automation for trigger work even when the job names Publishing', async () => {
    const { service } = createSetUp();

    await expect(
      service.runWithQueuedOrganizationModule(
        {
          ...trigger(),
          organizationModuleContext: {
            moduleId: 'publishing' as const,
            organizationId: 'org-1',
          },
        },
        readContext,
      ),
    ).resolves.toEqual(automation);
  });

  it('skips a trigger for good while Automation is switched off', async () => {
    const { flags, service } = createSetUp();
    const ran: string[] = [];
    const deliver = (event: string) =>
      service.runWithQueuedOrganizationModule(trigger(), async () =>
        ran.push(event),
      );

    flags.automation = false;
    await expect(deliver('while off')).resolves.toBeUndefined();
    flags.automation = true;
    await deliver('back on');

    expect(ran).toEqual(['back on']);
  });

  it.each([
    ['the organization is missing', { organizationId: 'org-2' }],
    ['the access policy cannot be read', { isUnreachable: true }],
  ])('fails a trigger instead of dropping it when %s', async (_why, change) => {
    const { policy, service } = createSetUp();
    Object.assign(policy, change);
    const ran: unknown[] = [];

    await expect(
      service.runWithQueuedOrganizationModule(trigger(), async () =>
        ran.push('ran'),
      ),
    ).rejects.toMatchObject({ status: 503 });

    expect(ran).toEqual([]);
  });

  it('refuses a trigger without an organization', async () => {
    const { service } = createSetUp();
    const ran: unknown[] = [];

    await expect(
      service.runWithQueuedOrganizationModule({ type: 'trigger' }, async () =>
        ran.push('ran'),
      ),
    ).rejects.toThrow('Workflow trigger is missing its organization identity');

    expect(ran).toEqual([]);
  });

  const delayJob = (contextOrganizationId = 'org-1') => ({
    type: 'delay-resume' as const,
    delayResumeData: delayData(),
    organizationModuleContext: {
      moduleId: 'clipper' as const,
      organizationId: contextOrganizationId,
    },
  });

  it('is checked again before each attempt', async () => {
    const { flags, service } = createSetUp();
    const ran: unknown[] = [];
    const attempt = () =>
      service.runWithQueuedOrganizationModule(delayJob(), async () => {
        ran.push(getOrganizationModuleExecutionContext());
      });

    await attempt();
    flags.clipper = false;
    await expect(attempt()).rejects.toThrow();

    expect(ran).toEqual([{ moduleId: 'clipper', organizationId: 'org-1' }]);
    expect(getOrganizationModuleExecutionContext()).toBeUndefined();
  });

  it('must agree with the organization of the delayed run', async () => {
    const { service } = createSetUp();
    const ran: unknown[] = [];
    const work = async () => ran.push('ran');
    const foreignTrigger = delayJob();
    foreignTrigger.delayResumeData.triggerEvent.organizationId = 'org-2';

    for (const job of [delayJob('org-2'), foreignTrigger])
      await expect(
        service.runWithQueuedOrganizationModule(job, work),
      ).rejects.toThrow('Invalid queued organization module execution context');

    expect(ran).toEqual([]);
  });
});

describe('queueing a trigger event', () => {
  it('queues the event once, with no retries', async () => {
    const { onlyJob, service } = createSetUp();

    const jobId = await service.queueTriggerEvent(triggerEvent());

    expect(onlyJob()).toMatchObject({
      data: {
        actionContext: { origin: ActionOrigin.UNKNOWN },
        triggerEvent: triggerEvent(),
        type: 'trigger',
      },
      id: jobId,
      name: 'trigger',
      opts: { attempts: 1, removeOnComplete: 200 },
    });
  });

  it('keeps who acted through MCP with the job', async () => {
    const { onlyJob, service } = createSetUp();
    const action = {
      actorUserId: 'user-1',
      apiKeyId: 'key-1',
      origin: ActionOrigin.MCP,
    };

    await runWithActionOrigin(action, () =>
      service.queueTriggerEvent(triggerEvent()),
    );

    expect(onlyJob().data.actionContext).toEqual(action);
  });

  it('keeps one job when a retry names the same job id', async () => {
    const { onlyJob, service } = createSetUp();
    const jobId = 'social-comment-trigger-org-1-message-1';

    await service.queueTriggerEvent(triggerEvent(), { jobId });
    await service.queueTriggerEvent(triggerEvent(), { jobId });

    expect(onlyJob().id).toBe(jobId);
  });
});

describe('queueing a system workflow', () => {
  it('queues the registered identity and input, without a graph, with retries', async () => {
    const { onlyJob, service } = createSetUp();
    const input = { ...run('clipper-continuity'), inputValues: { id: 'p-1' } };
    const failureWorkflow = {
      canonicalId: 'clipper.continuity.failure',
      inputValues: { id: 'p-1' },
    };

    await expect(
      service.queueSystemWorkflow(input, 'continuity-p-1', {
        ...interactive,
        failureWorkflow,
      }),
    ).resolves.toBe('continuity-p-1');

    expect(onlyJob()).toMatchObject({
      name: 'system-run',
      opts: { attempts: 3, jobId: 'continuity-p-1' },
    });
    expect(onlyJob().data).toEqual({
      actionContext: { origin: ActionOrigin.UNKNOWN },
      systemRun: { failureWorkflow, input },
      type: 'system-run',
    });
  });

  it('stamps the expiry of a run that must start within its cycle', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const { onlyJob, queues, service } = createSetUp();

    await service.queueSystemWorkflow(run(), 'cycle-1', {
      ...background,
      expireAfterMs: 600_000,
      usePlatformQueue: true,
    });

    expect(onlyJob(queues.platform).data.systemRun).toMatchObject({
      expiresAt: 1_600_000,
    });
  });

  it('delays a child run for as long as asked', async () => {
    const { onlyJob, service } = createSetUp();

    await service.queueSystemWorkflow(run(), 'child-1', {
      ...interactive,
      delayMs: 30_000,
    });

    expect(onlyJob()).toMatchObject({ delay: 30_000, state: 'delayed' });
  });

  it('carries the parent execution that was already created', async () => {
    const { onlyJob, service } = createSetUp();
    const priorExecution = {
      executionId: 'parent-execution',
      status: WorkflowExecutionStatus.PENDING,
      userId: 'user-1',
      workflowId: 'hidden-parent',
      workflowLabel: 'Execute Workflow Batch',
    };

    await service.queueSystemWorkflow(run(), 'parent-job', {
      ...interactive,
      priorExecution,
    });

    expect(onlyJob().data.systemRun).toEqual({ input: run(), priorExecution });
  });

  it.each([
    ['interactive', run(), interactive],
    ['background', run('rss-autopost-sweep'), background],
    [
      'platform',
      run('analytics-sync'),
      { ...background, usePlatformQueue: true },
    ],
    [
      'platform',
      run('agent.turn.execute'),
      { ...background, usePlatformQueue: true },
    ],
    [
      'scheduledPublish',
      run('scheduled-post.publish'),
      { dispatchClass: SystemWorkflowDispatchClass.SCHEDULED_PUBLISH },
    ],
    ['agentTurn', run('agent.turn.execute'), interactive],
    ['agentTurn', run('agent.thread.ui-action'), interactive],
    ['agentTurn', run('agent.thread.input-response'), interactive],
  ])('uses the %s queue for %o', async (queue, input, options) => {
    const { filled, service } = createSetUp();

    await service.queueSystemWorkflow(input, 'job-1', options);

    expect(filled()).toEqual([queue]);
  });

  it('publishes on time while the background queue is stuck (#5890)', async () => {
    const { queues, service } = createSetUp();
    queues.background.behaviour.isStuck = true;
    void service.queueSystemWorkflow(run(), 'background-1', background);

    await expect(
      service.queueSystemWorkflow(run(), 'post-1', {
        dispatchClass: SystemWorkflowDispatchClass.SCHEDULED_PUBLISH,
      }),
    ).resolves.toBe('post-1');
  });

  it.each([
    ['interactive', {}],
    ['platform', { usePlatformQueue: true }],
  ] as const)(
    'replaces a finished job under the same id on the %s queue (#5162)',
    async (name, options) => {
      const { onlyJob, queues, service } = createSetUp();
      queues[name].seed('exec-job', 'completed');

      await service.queueSystemWorkflow(run(), 'exec-job', {
        ...interactive,
        ...options,
      });

      expect(onlyJob(queues[name])).toMatchObject({
        name: 'system-run',
        state: 'waiting',
      });
    },
  );

  it.each(['active', 'waiting', 'delayed', 'prioritized'])(
    'leaves a job that is still %s under the same id',
    async (state) => {
      const { onlyJob, queues, service } = createSetUp();
      queues.interactive.seed('exec-job', state);

      await expect(
        service.queueSystemWorkflow(run(), 'exec-job', interactive),
      ).resolves.toBe('exec-job');

      expect(onlyJob()).toMatchObject({ name: 'seeded', state });
    },
  );

  it.each(['completed', 'failed'])(
    'accepts a job a worker has %s before the add returned',
    async (state) => {
      const { errors, queues, service } = createSetUp();
      queues.interactive.behaviour.stateOnAdd = state;
      queues.interactive.behaviour.failedReason = 'requires organizationId';

      await expect(
        service.queueSystemWorkflow(run(), 'fast-job', interactive),
      ).resolves.toBe('fast-job');

      expect(errors).toEqual([]);
    },
  );

  it('fails when the job lands where no worker will claim it (#5162)', async () => {
    const { errors, queues, service } = createSetUp();
    queues.interactive.behaviour.stateOnAdd = 'unknown';

    await expect(
      service.queueSystemWorkflow(run(), 'lost-job', interactive),
    ).rejects.toThrow(/unclaimable state "unknown"/);

    expect(errors).toHaveLength(1);
  });
});

describe('queueing the resume of a delayed run', () => {
  it('delays it, with retries that back off', async () => {
    const { onlyJob, service } = createSetUp();

    const jobId = await service.queueDelayedResume(delayData(), 1_800_000);

    expect(jobId).toMatch(/^workflow-delay-/);
    expect(onlyJob()).toMatchObject({
      delay: 1_800_000,
      id: jobId,
      name: 'delay-resume',
      opts: { attempts: 3, backoff: { delay: 5000, type: 'exponential' } },
    });
    expect(onlyJob().data).toEqual({
      actionContext: { origin: ActionOrigin.UNKNOWN },
      delayResumeData: delayData(),
      type: 'delay-resume',
    });
  });

  it.each([
    [AGENT_TURN_QUEUE, 'agentTurn'],
    [WORKFLOW_BACKGROUND_QUEUE, 'background'],
    [PLATFORM_SYSTEM_WORKFLOW_QUEUE, 'platform'],
    [SCHEDULED_PUBLISH_QUEUE, 'scheduledPublish'],
  ])('keeps the run on the %s queue (#5622)', async (queueName, queue) => {
    const { filled, service } = createSetUp();

    await service.queueDelayedResume(delayData(), 5000, queueName);

    expect(filled()).toEqual([queue]);
  });

  it.each(['active', 'completed', 'delayed', 'failed', 'waiting'])(
    'leaves the first resume job alone while it is %s, whichever queue holds it (#14345)',
    async (state) => {
      const { filled, onlyJob, queues, service } = createSetUp();
      const jobId = await service.queueDelayedResume(delayData(), 5000);
      queues.interactive.jobs.clear();
      queues.background.seed(jobId, state);

      await service.queueDelayedResume(delayData(), 5000);

      expect(filled()).toEqual(['background']);
      expect(onlyJob(queues.background)).toMatchObject({
        name: 'seeded',
        state,
      });
    },
  );
});

describe('waking a waiting step', () => {
  const wakeUp = {
    executionId: 'exec-1',
    nodeId: 'agent-run',
    organizationId: 'org-1',
    triggerEvent: triggerEvent(),
    userId: 'user-1',
    workflowId: 'wf-1',
  };

  it('resumes the run at once, with no output for the step', async () => {
    const { onlyJob, service } = createSetUp();

    await service.queueWaitingNodeWakeUp(wakeUp);

    expect(onlyJob().data).toMatchObject({
      delayResumeData: {
        delayNodeId: 'agent-run',
        executionId: 'exec-1',
        nodeOutputCache: {},
      },
    });
    expect(onlyJob().delay).toBe(0);
  });

  it('adds nothing while an earlier wake-up is still queued', async () => {
    const { onlyJob, service } = createSetUp();
    await service.queueWaitingNodeWakeUp(wakeUp);
    const first = onlyJob();

    await service.queueWaitingNodeWakeUp(wakeUp);

    expect(onlyJob()).toBe(first);
  });

  it('wakes the same step again once the last wake-up is done', async () => {
    const { onlyJob, service } = createSetUp();
    await service.queueWaitingNodeWakeUp(wakeUp);
    onlyJob().state = 'completed';

    await service.queueWaitingNodeWakeUp(wakeUp);

    expect(onlyJob().state).not.toBe('completed');
  });
});

describe('the schedule of a workflow', () => {
  const schedulerId = 'workflow-schedule:wf-1';
  const row = {
    id: 'wf-1',
    isDeleted: false,
    isScheduleEnabled: true,
    schedule: '0 7 * * *',
    status: WorkflowStatus.ACTIVE,
    timezone: 'Europe/Amsterdam',
  };

  it('keeps the shipped scheduler id, so production leases are not forked', () => {
    expect(workflowSchedulerId('wf-1')).toBe(schedulerId);
  });

  it('is one scheduler for the workflow, however many replicas upsert it', async () => {
    const { create, queues } = createSetUp();
    const upsert = {
      cronExpression: '*/5 * * * *',
      timezone: 'UTC',
      workflowId: 'wf-1',
    };

    await create().upsertWorkflowScheduler(upsert);
    await create().upsertWorkflowScheduler(upsert);

    expect([...queues.interactive.schedulers.keys()]).toEqual([schedulerId]);
  });

  it('fires the workflow at its cron time in its timezone', async () => {
    const { queues, service } = createSetUp();

    await service.syncWorkflowScheduler(row);

    expect(queues.interactive.schedulers.get(schedulerId)).toMatchObject({
      repeat: { pattern: '0 7 * * *', tz: 'Europe/Amsterdam' },
      template: {
        data: {
          actionContext: { origin: ActionOrigin.WORKFLOW },
          type: 'scheduled-fire',
          workflowId: 'wf-1',
        },
        name: 'scheduled-fire',
        opts: { attempts: 1 },
      },
    });
  });

  it('is removed on request', async () => {
    const { queues, service } = createSetUp();
    await service.syncWorkflowScheduler(row);

    await service.removeWorkflowScheduler('wf-1');

    expect(queues.interactive.schedulers.size).toBe(0);
  });

  it.each([
    ['is switched off', { isScheduleEnabled: false }],
    ['is deleted', { isDeleted: true }],
    ['has no cron expression', { schedule: null }],
    [
      'is a protected system workflow',
      {
        metadata: {
          systemWorkflow: buildSystemWorkflowMetadata({
            canonicalId: 'scheduled-post-publishing',
          }),
        },
      },
    ],
  ])('is removed once the workflow %s', async (_why, change) => {
    const { queues, service } = createSetUp();
    await service.syncWorkflowScheduler(row);

    await service.syncWorkflowScheduler({ ...row, ...change });

    expect(queues.interactive.schedulers.size).toBe(0);
  });
});

describe('looking up queued jobs', () => {
  it('lists the unfinished jobs of one workflow', async () => {
    const { queues, service } = createSetUp();
    const resume = (workflowId: string) => ({
      data: { delayResumeData: { workflowId }, type: 'delay-resume' },
    });
    queues.interactive.seed('job-1', 'delayed', resume('wf-1'));
    queues.interactive.seed('job-2', 'waiting', resume('wf-2'));
    queues.interactive.seed('job-3', 'completed', resume('wf-1'));
    queues.interactive.seed('job-4', 'active', resume('wf-1'));

    const jobs = await service.getPendingJobs('wf-1');

    expect(jobs.map((job) => [job.id, job.type])).toEqual([
      ['job-1', 'delay-resume'],
      ['job-4', 'delay-resume'],
    ]);
  });

  it.each([
    ['interactive', 'waiting'],
    ['platform', 'active'],
    ['background', 'delayed'],
    ['agentTurn', 'waiting'],
  ] as const)(
    'finds a claimable system job on the %s queue',
    async (name, state) => {
      const { queues, service } = createSetUp();
      queues[name].seed('exec-job', state);

      await expect(
        service.hasClaimableSystemWorkflowJob('exec-job'),
      ).resolves.toBe(true);
    },
  );

  it.each([[undefined], ['completed']])(
    'reports no claimable job when the job is %s (#5162)',
    async (state) => {
      const { queues, service } = createSetUp();
      if (state) queues.interactive.seed('exec-job', state);

      await expect(
        service.hasClaimableSystemWorkflowJob('exec-job'),
      ).resolves.toBe(false);
    },
  );
});

describe('withdrawing a system job that has not started (#5622)', () => {
  it.each(['agentTurn', 'interactive'] as const)(
    'removes a job still waiting on the %s queue',
    async (name) => {
      const { filled, queues, service } = createSetUp();
      queues[name].seed('exec-job', 'waiting');

      await expect(
        service.withdrawUnstartedSystemWorkflowJob('exec-job'),
      ).resolves.toBe('removed');

      expect(filled()).toEqual([]);
    },
  );

  it.each([
    ['a worker has started', 'active', false],
    ['a worker locks between the two calls', 'waiting', true],
  ])('leaves a job %s', async (_why, state, isLocked) => {
    const { filled, queues, service } = createSetUp();
    queues.agentTurn.seed('exec-job', state, { isLocked });

    await expect(
      service.withdrawUnstartedSystemWorkflowJob('exec-job'),
    ).resolves.toBe('started');

    expect(filled()).toEqual(['agentTurn']);
  });

  it('reports a finished job as absent', async () => {
    const { queues, service } = createSetUp();
    queues.interactive.seed('exec-job', 'failed');

    await expect(
      service.withdrawUnstartedSystemWorkflowJob('exec-job'),
    ).resolves.toBe('absent');
  });
});

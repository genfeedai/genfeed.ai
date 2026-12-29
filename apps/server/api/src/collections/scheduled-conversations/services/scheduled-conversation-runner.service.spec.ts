import { ScheduledConversationRunnerService } from '@api/collections/scheduled-conversations/services/scheduled-conversation-runner.service';
import {
  createLogger,
  createScheduledConversationStore,
} from '@api/collections/scheduled-conversations/services/scheduled-conversations.fixture';
import { ScheduledConversationsService } from '@api/collections/scheduled-conversations/services/scheduled-conversations.service';
import { isScheduledFireRequestId } from '@api/collections/scheduled-conversations/utils/scheduled-turn-request-id.util';
import { ModuleSwitchedOffException } from '@api/common/organization-modules/module-access-denial.util';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type {
  AgentChatContext,
  AgentChatRequest,
} from '@api/services/agent-orchestrator/interfaces/agent-chat.interface';
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const runtime = vi.hoisted(() => ({ cloud: false }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => runtime.cloud,
}));

const ORG = 'org-1';
const BRAND = 'brand-1';
const owner = {
  isApiKey: false,
  organizationId: ORG,
  scopes: [],
  userId: 'user-1',
};

describe('ScheduledConversationRunnerService', () => {
  let store: ReturnType<typeof createScheduledConversationStore>;
  let schedules: ScheduledConversationsService;
  let runner: ScheduledConversationRunnerService;
  let brandAccess: {
    assert: ReturnType<typeof vi.fn>;
    resolve: ReturnType<typeof vi.fn>;
  };
  let moduleAccess: { assertAccess: ReturnType<typeof vi.fn> };
  let turns: Array<{ context: AgentChatContext; request: AgentChatRequest }>;
  let acceptFailure: Error | undefined;

  beforeEach(() => {
    runtime.cloud = false;
    store = createScheduledConversationStore();
    turns = [];
    acceptFailure = undefined;
    brandAccess = {
      assert: vi.fn().mockResolvedValue(undefined),
      resolve: vi.fn().mockResolvedValue({}),
    };
    moduleAccess = { assertAccess: vi.fn().mockResolvedValue(undefined) };
    schedules = new ScheduledConversationsService(
      store.prisma as never,
      store.queue as never,
    );
    // Acceptance creates the thread when none is named, like the real one.
    const turnAcceptance = {
      accept: vi.fn(
        async (request: AgentChatRequest, context: AgentChatContext) => {
          if (acceptFailure) throw acceptFailure;
          turns.push({ context, request });
          const threadId = request.threadId ?? `thread-${turns.length}`;
          if (!store.threads.has(threadId)) {
            store.threads.set(threadId, {
              id: threadId,
              isDeleted: false,
              organizationId: context.organizationId,
              status: 'active',
              title: request.content,
              userId: context.userId,
            });
          }
          return {
            clientRequestId: request.clientRequestId,
            executionId: `exec-${turns.length}`,
            threadId,
          };
        },
      ),
    };
    runner = new ScheduledConversationRunnerService(
      store.prisma as never,
      createLogger() as never,
      schedules,
      turnAcceptance as never,
      brandAccess as never,
      moduleAccess as never,
    );
  });

  async function sundayPlan(isEnabled = true) {
    return schedules.create({
      brandId: BRAND,
      dto: {
        isEnabled,
        label: 'Weekly content plan',
        prompt: "Plan this week's content",
        schedule: '0 18 * * 0',
        timezone: 'Europe/Paris',
      },
      organizationId: ORG,
      principal: owner,
      userId: owner.userId,
    });
  }

  it('sends the prompt into one persistent thread on every fire', async () => {
    const schedule = await sundayPlan();

    await runner.executeScheduledFire(schedule.id, ORG, 'repeat:tick-1');
    await runner.executeScheduledFire(schedule.id, ORG, 'repeat:tick-2');

    expect(turns).toHaveLength(2);
    expect(turns[0].request).toMatchObject({
      brandId: BRAND,
      clientRequestId: `scheduled-conversation:${schedule.id}:repeat:tick-1`,
      content: "Plan this week's content",
    });
    expect(turns[0].request.threadId).toBeUndefined();
    expect(turns[0].context).toMatchObject({
      initiatingPrincipal: owner,
      organizationId: ORG,
      userId: 'user-1',
    });
    expect(turns[1].request.threadId).toBe('thread-1');
    expect(store.threads.get('thread-1')?.title).toBe('Weekly content plan');

    const [listed] = await schedules.list({ organizationId: ORG });
    expect(listed).toMatchObject({
      lastExecutionId: 'exec-2',
      lastError: null,
      threadId: 'thread-1',
    });
    expect(listed.lastRunAt).toBeInstanceOf(Date);
  });

  it('marks its own fires, not Run now, as turns no person started', async () => {
    const schedule = await sundayPlan();

    await runner.executeScheduledFire(schedule.id, ORG, 'repeat:tick-1');
    await runner.runNow(schedule.id, { organizationId: ORG }, owner);

    expect(
      turns.map(({ request }) =>
        isScheduledFireRequestId(request.clientRequestId),
      ),
    ).toEqual([true, false]);
  });

  it('sends nothing while Automation is switched off, then goes on with the next fire', async () => {
    const schedule = await sundayPlan();
    const before = structuredClone(store.rows.get(schedule.id));
    const flags = { automation: false };
    const access = new OrganizationModuleAccessService(
      {
        organization: {
          findFirst: async () => ({ id: ORG, settings: { id: 'settings-1' } }),
        },
      } as never,
      {} as never,
      {
        getFeatureSettingsState: async () => ({
          isResolved: true,
          settings: { flags },
        }),
      } as never,
    );
    moduleAccess.assertAccess.mockImplementation(
      access.assertAccess.bind(access),
    );

    await runner.executeScheduledFire(schedule.id, ORG, 'tick-1');

    expect(turns).toEqual([]);
    expect(store.rows.get(schedule.id)).toEqual(before);

    flags.automation = true;
    await runner.executeScheduledFire(schedule.id, ORG, 'tick-2');

    expect(turns.map(({ request }) => request.clientRequestId)).toEqual([
      `scheduled-conversation:${schedule.id}:tick-2`,
    ]);
  });

  it('fails the fire when something else is missing', async () => {
    const schedule = await sundayPlan();
    moduleAccess.assertAccess.mockRejectedValueOnce(
      new NotFoundException('Organization', ORG),
    );

    await expect(
      runner.executeScheduledFire(schedule.id, ORG, 'tick-1'),
    ).rejects.toThrow("Organization with identifier 'org-1' not found");

    expect(turns).toEqual([]);
  });

  it('answers a person who starts a run while the module is switched off', async () => {
    const schedule = await sundayPlan();
    acceptFailure = new ModuleSwitchedOffException('automation');

    await expect(
      runner.runNow(schedule.id, { organizationId: ORG }, owner),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('still sends the prompt when access could not be verified for a moment (#14198)', async () => {
    const schedule = await sundayPlan();
    moduleAccess.assertAccess.mockRejectedValueOnce(
      new HttpException('Module access unavailable', 503),
    );

    vi.useFakeTimers();
    try {
      const fire = runner.executeScheduledFire(schedule.id, ORG, 'tick-1');
      fire.catch(() => undefined);
      await vi.runAllTimersAsync();
      await fire;
    } finally {
      vi.useRealTimers();
    }

    expect(turns).toHaveLength(1);
  });

  it.each([
    ['paused', { isEnabled: false }, []],
    ['edited', { prompt: 'Plan next month' }, ['Plan next month']],
  ])(
    'acts on the current schedule when it was %s during the access check',
    async (_change, dto, sent) => {
      const schedule = await sundayPlan();
      moduleAccess.assertAccess.mockImplementationOnce(async () => {
        await schedules.update(
          schedule.id,
          { organizationId: ORG },
          dto,
          owner,
        );
      });

      await runner.executeScheduledFire(schedule.id, ORG, 'tick-1');

      expect(turns.map(({ request }) => request.content)).toEqual(sent);
    },
  );

  it('starts a new thread when the schedule thread was archived', async () => {
    const schedule = await sundayPlan();
    await runner.executeScheduledFire(schedule.id, ORG, 'tick-1');
    const thread = store.threads.get('thread-1');
    if (thread) thread.status = 'archived';

    await runner.executeScheduledFire(schedule.id, ORG, 'tick-2');

    expect(turns[1].request.threadId).toBeUndefined();
    const [listed] = await schedules.list({ organizationId: ORG });
    expect(listed.threadId).toBe('thread-2');
  });

  it('does nothing for a paused schedule and drops its cron', async () => {
    const schedule = await sundayPlan(false);

    await runner.executeScheduledFire(schedule.id, ORG, 'tick-1');

    expect(turns).toEqual([]);
    expect(
      store.queue.removeScheduledConversationScheduler,
    ).toHaveBeenCalledWith(schedule.id);
  });

  it('holds a Cloud schedule whose actor lost access instead of running it', async () => {
    runtime.cloud = true;
    const schedule = await sundayPlan();
    brandAccess.resolve.mockRejectedValue(
      new ForbiddenException('Brand access denied'),
    );

    await runner.executeScheduledFire(schedule.id, ORG, 'tick-1');

    expect(turns).toEqual([]);
    const [listed] = await schedules.list({ organizationId: ORG });
    expect(listed.isEnabled).toBe(false);
    expect(listed.lastError).toMatch(/no longer has access/);
    expect(store.schedulers.has(schedule.id)).toBe(false);
    expect(store.rows.get(schedule.id)?.scheduleInitiatingActor).toBeNull();
  });

  it('records why a run could not start and keeps the schedule on', async () => {
    const schedule = await sundayPlan();
    acceptFailure = new BadRequestException('Insufficient credits');

    await runner.executeScheduledFire(schedule.id, ORG, 'tick-1');

    const [listed] = await schedules.list({ organizationId: ORG });
    expect(listed).toMatchObject({
      isEnabled: true,
      lastError: 'Insufficient credits',
      lastStatus: 'failed',
    });
    expect(store.schedulers.has(schedule.id)).toBe(true);
  });

  it('does not leak an internal error message to the page', async () => {
    const schedule = await sundayPlan();
    acceptFailure = new Error('connect ECONNREFUSED 10.0.0.12:6379');

    await runner.executeScheduledFire(schedule.id, ORG, 'tick-1');

    const [listed] = await schedules.list({ organizationId: ORG });
    expect(listed.lastError).toBe('The conversation could not be started.');
  });

  it('runs now as the person who clicked, even while paused', async () => {
    const schedule = await sundayPlan(false);
    const clicker = { ...owner, userId: 'user-2' };

    const acknowledgement = await runner.runNow(
      schedule.id,
      { organizationId: ORG },
      clicker,
    );

    expect(acknowledgement?.threadId).toBe('thread-1');
    expect(turns[0].context).toMatchObject({
      initiatingPrincipal: clicker,
      userId: 'user-2',
    });
    expect(
      await runner.runNow(schedule.id, { organizationId: 'org-2' }, clicker),
    ).toBeNull();
  });
});

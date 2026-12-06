import type { CreateScheduledConversationDto } from '@api/collections/scheduled-conversations/dto/create-scheduled-conversation.dto';
import { createScheduledConversationStore } from '@api/collections/scheduled-conversations/services/scheduled-conversations.fixture';
import { ScheduledConversationsService } from '@api/collections/scheduled-conversations/services/scheduled-conversations.service';
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it } from 'vitest';

const ORG = 'org-1';
const BRAND = 'brand-1';
const principal = {
  isApiKey: false,
  organizationId: ORG,
  scopes: [],
  userId: 'user-1',
};
const SUNDAY_PLAN: CreateScheduledConversationDto = {
  label: 'Weekly content plan',
  prompt: "Plan this week's content",
  schedule: '0 18 * * 0',
  timezone: 'Europe/Paris',
};

describe('ScheduledConversationsService', () => {
  let store: ReturnType<typeof createScheduledConversationStore>;
  let service: ScheduledConversationsService;

  beforeEach(() => {
    store = createScheduledConversationStore();
    service = new ScheduledConversationsService(
      store.prisma as never,
      store.queue as never,
    );
  });

  function create(dto: Partial<CreateScheduledConversationDto> = {}) {
    return service.create({
      brandId: BRAND,
      dto: { ...SUNDAY_PLAN, ...dto },
      organizationId: ORG,
      principal,
      userId: principal.userId,
    });
  }

  it('saves a Sunday 6 PM schedule, registers its cron and reports the next Sunday', async () => {
    const created = await create();

    expect(store.schedulers.get(created.id)).toEqual({
      cronExpression: '0 18 * * 0',
      timezone: 'Europe/Paris',
    });
    const nextRun = new Date(created.nextRunAt as string);
    const parisParts = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Europe/Paris',
      weekday: 'long',
    }).format(nextRun);
    expect(parisParts).toBe('Sunday 18:00');
    expect(created.agentType).toBe('general');
    expect(created.lastStatus).toBeNull();
    expect(created).not.toHaveProperty('scheduleInitiatingActor');
    expect(store.rows.get(created.id)?.scheduleInitiatingActor).toEqual({
      isApiKey: false,
      organizationId: ORG,
      scopes: [],
      userId: 'user-1',
    });
  });

  it('rejects an unknown timezone and an invalid cron without saving', async () => {
    await expect(create({ timezone: 'Mars/Olympus' })).rejects.toThrow(
      new BadRequestException(
        'Invalid timezone "Mars/Olympus". Use an IANA timezone name, for example "Europe/Berlin".',
      ),
    );
    await expect(create({ schedule: 'every sunday' })).rejects.toThrow(
      BadRequestException,
    );
    expect(store.rows.size).toBe(0);
    expect(store.schedulers.size).toBe(0);
  });

  it('saves a paused schedule with no cron and no actor', async () => {
    const created = await create({ isEnabled: false });

    expect(store.schedulers.has(created.id)).toBe(false);
    expect(created.nextRunAt).toBeNull();
    expect(store.rows.get(created.id)?.scheduleInitiatingActor).toBeNull();
  });

  it('pauses and resumes: the cron and actor go away and come back', async () => {
    const created = await create();
    await service.hold(
      created.id,
      ORG,
      'Paused: nobody is bound to run this schedule.',
    );

    const paused = await service.update(
      created.id,
      { organizationId: ORG },
      { isEnabled: false },
      principal,
    );
    expect(paused?.isEnabled).toBe(false);
    expect(paused?.nextRunAt).toBeNull();
    expect(store.schedulers.has(created.id)).toBe(false);
    expect(store.rows.get(created.id)?.scheduleInitiatingActor).toBeNull();

    const resumed = await service.update(
      created.id,
      { organizationId: ORG },
      { isEnabled: true, schedule: '30 9 * * 1' },
      principal,
    );
    expect(resumed?.isEnabled).toBe(true);
    expect(resumed?.lastError).toBeNull();
    expect(store.schedulers.get(created.id)?.cronExpression).toBe('30 9 * * 1');
    expect(store.rows.get(created.id)?.scheduleInitiatingActor).toMatchObject({
      userId: 'user-1',
    });
  });

  it('never reads or edits a schedule of another organization', async () => {
    const created = await create();

    expect(
      await service.findOne(created.id, { organizationId: 'org-2' }),
    ).toBeNull();
    expect(
      await service.update(
        created.id,
        { organizationId: 'org-2' },
        { label: 'Taken over' },
        { ...principal, organizationId: 'org-2' },
      ),
    ).toBeNull();
    expect(store.rows.get(created.id)?.label).toBe('Weekly content plan');
  });

  it("reports the last run's status from its agent-turn execution", async () => {
    const running = await create({ label: 'Running' });
    const done = await create({ label: 'Done' });
    const failed = await create({ label: 'Failed' });
    await service.recordRunStarted(running.id, ORG, {
      executionId: 'exec-running',
      threadId: 'thread-1',
    });
    await service.recordRunStarted(done.id, ORG, {
      executionId: 'exec-done',
      threadId: 'thread-2',
    });
    await service.recordRunFailed(failed.id, ORG, 'Insufficient credits');
    store.executions.set('exec-running', {
      id: 'exec-running',
      organizationId: ORG,
      status: 'RUNNING',
    });
    store.executions.set('exec-done', {
      id: 'exec-done',
      organizationId: ORG,
      status: 'COMPLETED',
    });

    const byLabel = new Map(
      (await service.list({ brandId: BRAND, organizationId: ORG })).map(
        (row) => [row.label, row],
      ),
    );

    expect(byLabel.get('Running')).toMatchObject({
      lastStatus: 'running',
      threadId: 'thread-1',
    });
    expect(byLabel.get('Done')?.lastStatus).toBe('completed');
    expect(byLabel.get('Failed')).toMatchObject({
      lastError: 'Insufficient credits',
      lastStatus: 'failed',
    });
  });

  it('deleting removes the cron and hides the schedule', async () => {
    const created = await create();

    await service.remove(created.id, { organizationId: ORG });

    expect(store.schedulers.has(created.id)).toBe(false);
    expect(await service.list({ brandId: BRAND, organizationId: ORG })).toEqual(
      [],
    );
  });
});

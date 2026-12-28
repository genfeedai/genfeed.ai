import {
  ChannelDeliveryError,
  EmailDeliveryError,
} from '@api/services/notifications/notifications.service';
import { formatAgentError } from '@genfeedai/agent/server';
import { WorkflowNotificationDeliveryService } from './workflow-notification-delivery.service';

const runtime = vi.hoisted(() => ({ cloud: false }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => runtime.cloud,
}));

describe('WorkflowNotificationDeliveryService', () => {
  it('marks delivery complete only after Resend returns its message id', async () => {
    const prisma = {
      organizationSetting: { findUnique: vi.fn().mockResolvedValue(null) },
      notificationDelivery: {
        findUnique: vi.fn().mockResolvedValue({
          attemptCount: 1,
          channel: 'email',
          topic: 'workflow.status',
          event: {
            sourceType: 'workflow_execution',
            payload: {
              error: null,
              executionId: 'execution-1',
              status: 'completed',
              trigger: 'agent',
              version: 1,
              workflowId: 'workflow-1',
              workflowLabel: 'Daily Posts',
            },
          },
          idempotencyKey: 'workflow-status/execution-1/completed',
          organizationId: 'org-1',
          user: { email: 'owner@example.com', isDeleted: false },
          userId: 'owner-1',
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      notificationPreference: {
        findFirst: vi.fn().mockResolvedValue({ isEnabled: true }),
      },
    };
    const notifications = {
      deliverEmail: vi.fn().mockResolvedValue('resend-message-1'),
    };
    const service = new WorkflowNotificationDeliveryService(
      prisma as never,
      notifications as never,
      { enqueue: vi.fn() } as never,
      { warn: vi.fn() } as never,
    );

    await service.deliver('delivery-1');

    expect(notifications.deliverEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: 'workflow-status/execution-1/completed',
        subject: 'Workflow completed: Daily Posts',
        to: 'owner@example.com',
      }),
    );
    expect(prisma.notificationDelivery.updateMany).toHaveBeenLastCalledWith({
      data: expect.objectContaining({
        providerMessageId: 'resend-message-1',
        status: 'delivered',
      }),
      where: {
        id: 'delivery-1',
        isDeleted: false,
        organizationId: 'org-1',
      },
    });
  });

  it('skips delivery when the owner disabled the topic', async () => {
    const prisma = {
      organizationSetting: { findUnique: vi.fn().mockResolvedValue(null) },
      notificationDelivery: {
        findUnique: vi.fn().mockResolvedValue({
          channel: 'email',
          topic: 'workflow.status',
          event: {
            sourceType: 'workflow_execution',
            payload: {},
          },
          organizationId: 'org-1',
          user: { email: 'owner@example.com', isDeleted: false },
          userId: 'owner-1',
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      notificationPreference: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const notifications = { deliverEmail: vi.fn() };
    const service = new WorkflowNotificationDeliveryService(
      prisma as never,
      notifications as never,
      { enqueue: vi.fn() } as never,
      { warn: vi.fn() } as never,
    );

    await service.deliver('delivery-1');

    expect(notifications.deliverEmail).not.toHaveBeenCalled();
    expect(prisma.notificationDelivery.updateMany).toHaveBeenLastCalledWith({
      data: expect.objectContaining({ status: 'skipped' }),
      where: {
        id: 'delivery-1',
        isDeleted: false,
        organizationId: 'org-1',
      },
    });
  });

  it('retries a transient notifications gateway failure', async () => {
    const prisma = {
      organizationSetting: { findUnique: vi.fn().mockResolvedValue(null) },
      notificationDelivery: {
        findUnique: vi.fn().mockResolvedValue({
          attemptCount: 1,
          channel: 'email',
          topic: 'workflow.status',
          event: {
            sourceType: 'workflow_execution',
            payload: {
              error: 'invalid recipient',
              executionId: 'execution-1',
              status: 'failed',
              trigger: 'agent',
              version: 1,
              workflowId: 'workflow-1',
              workflowLabel: 'Daily Posts',
            },
          },
          idempotencyKey: 'workflow-status/execution-1/failed',
          organizationId: 'org-1',
          user: { email: 'owner@example.com', isDeleted: false },
          userId: 'owner-1',
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      notificationPreference: {
        findFirst: vi.fn().mockResolvedValue({ isEnabled: true }),
      },
    };
    const notifications = {
      deliverEmail: vi
        .fn()
        .mockRejectedValue(new EmailDeliveryError(true, 502)),
    };
    const service = new WorkflowNotificationDeliveryService(
      prisma as never,
      notifications as never,
      { enqueue: vi.fn() } as never,
      { warn: vi.fn() } as never,
    );

    await service.deliver('delivery-1');

    expect(prisma.notificationDelivery.updateMany).toHaveBeenLastCalledWith({
      data: expect.objectContaining({
        nextAttemptAt: expect.any(Date),
        status: 'retry_pending',
      }),
      where: {
        id: 'delivery-1',
        isDeleted: false,
        organizationId: 'org-1',
      },
    });
  });

  it('marks a transient delivery failure final after retry exhaustion', async () => {
    const prisma = {
      organizationSetting: { findUnique: vi.fn().mockResolvedValue(null) },
      notificationDelivery: {
        findUnique: vi.fn().mockResolvedValue({
          attemptCount: 5,
          channel: 'email',
          topic: 'workflow.status',
          event: {
            sourceType: 'workflow_execution',
            payload: {
              error: 'provider unavailable',
              executionId: 'execution-1',
              status: 'failed',
              trigger: 'agent',
              version: 1,
              workflowId: 'workflow-1',
              workflowLabel: 'Daily Posts',
            },
          },
          idempotencyKey: 'workflow-status/execution-1/failed',
          organizationId: 'org-1',
          user: { email: 'owner@example.com', isDeleted: false },
          userId: 'owner-1',
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      notificationPreference: {
        findFirst: vi.fn().mockResolvedValue({ isEnabled: true }),
      },
    };
    const notifications = {
      deliverEmail: vi
        .fn()
        .mockRejectedValue(new EmailDeliveryError(true, 503)),
    };
    const service = new WorkflowNotificationDeliveryService(
      prisma as never,
      notifications as never,
      { enqueue: vi.fn() } as never,
      { warn: vi.fn() } as never,
    );

    await service.deliver('delivery-1');

    expect(prisma.notificationDelivery.updateMany).toHaveBeenLastCalledWith({
      data: expect.objectContaining({
        nextAttemptAt: expect.any(Date),
        status: 'failed',
      }),
      where: {
        id: 'delivery-1',
        isDeleted: false,
        organizationId: 'org-1',
      },
    });
  });

  it('does not resend a stale claim after the retry ceiling', async () => {
    const prisma = {
      organizationSetting: { findUnique: vi.fn().mockResolvedValue(null) },
      notificationDelivery: {
        findUnique: vi.fn().mockResolvedValue({
          attemptCount: 6,
          channel: 'email',
          topic: 'workflow.status',
          event: {
            sourceType: 'workflow_execution',
            payload: {
              error: 'provider unavailable',
              executionId: 'execution-1',
              status: 'failed',
              trigger: 'agent',
              version: 1,
              workflowId: 'workflow-1',
              workflowLabel: 'Daily Posts',
            },
          },
          idempotencyKey: 'workflow-status/execution-1/failed',
          organizationId: 'org-1',
          user: { email: 'owner@example.com', isDeleted: false },
          userId: 'owner-1',
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      notificationPreference: {
        findFirst: vi.fn().mockResolvedValue({ isEnabled: true }),
      },
    };
    const notifications = { deliverEmail: vi.fn() };
    const service = new WorkflowNotificationDeliveryService(
      prisma as never,
      notifications as never,
      { enqueue: vi.fn() } as never,
      { warn: vi.fn() } as never,
    );

    await service.deliver('delivery-1');

    expect(notifications.deliverEmail).not.toHaveBeenCalled();
    expect(prisma.notificationDelivery.updateMany).toHaveBeenLastCalledWith({
      data: expect.objectContaining({
        lastError: 'Retry limit exceeded after interrupted delivery',
        status: 'failed',
      }),
      where: {
        id: 'delivery-1',
        isDeleted: false,
        organizationId: 'org-1',
      },
    });
  });

  it('continues a recovery sweep when one queue publish fails', async () => {
    const prisma = {
      organizationSetting: { findUnique: vi.fn().mockResolvedValue(null) },
      notificationDelivery: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: 'delivery-1' },
            { id: 'delivery-2' },
            { id: 'delivery-3' },
          ]),
      },
    };
    const queue = {
      enqueue: vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('Redis unavailable'))
        .mockResolvedValueOnce(undefined),
    };
    const logger = { error: vi.fn(), warn: vi.fn() };
    const service = new WorkflowNotificationDeliveryService(
      prisma as never,
      { deliverEmail: vi.fn() } as never,
      queue as never,
      logger as never,
    );

    await expect(service.recoverDueDeliveries()).resolves.toBe(2);

    expect(prisma.notificationDelivery.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: { nextAttemptAt: 'asc' } }),
    );
    expect(queue.enqueue).toHaveBeenCalledTimes(3);
    expect(logger.error).toHaveBeenCalledWith(
      'Durable notification recovery enqueue failed',
      expect.objectContaining({ message: 'Redis unavailable' }),
      expect.objectContaining({ deliveryId: 'delivery-2' }),
    );
  });
});

describe('agent failure delivery', () => {
  function setup(
    enabled = true,
    topic = 'agent.status',
    sourceType = 'agent_run',
  ) {
    const prisma = {
      member: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ role: { key: 'owner' }, brands: [] }),
      },
      agentStrategy: {
        findFirst: vi.fn().mockResolvedValue({ id: 'strategy' }),
      },
      organizationSetting: { findUnique: vi.fn().mockResolvedValue(null) },
      notificationDelivery: {
        findUnique: vi.fn().mockResolvedValue({
          channel: 'email',
          topic,
          attemptCount: 1,
          event: {
            sourceType,
            payload: {
              version: 1,
              executionId: 'run',
              workflowId: 'workflow',
              workflowLabel: '<Daily>',
              status: 'failed',
              error: 'secret raw error',
              failure: formatAgentError('insufficient credits'),
            },
          },
          idempotencyKey: 'stable-key',
          organizationId: 'org',
          userId: 'owner',
          user: { email: 'owner@example.com', isDeleted: false },
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      notificationPreference: {
        findFirst: vi
          .fn()
          .mockResolvedValue(enabled ? { isEnabled: true } : null),
      },
    };
    const notifications = {
      deliverEmail: vi
        .fn<(input: { text: string }) => Promise<string>>()
        .mockResolvedValue('message'),
    };
    const service = new WorkflowNotificationDeliveryService(
      prisma as never,
      notifications as never,
      { enqueue: vi.fn() } as never,
      { warn: vi.fn() } as never,
    );
    return { prisma, notifications, service };
  }
  it('honors agent preference and renders classification without raw errors', async () => {
    const { prisma, notifications, service } = setup();
    await service.deliver('delivery');
    expect(prisma.notificationPreference.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ topic: 'agent.status' }),
      }),
    );
    expect(notifications.deliverEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: 'Agent run failed: <Daily>',
        text: expect.stringContaining('Not enough usage left'),
        idempotencyKey: 'stable-key',
      }),
    );
    expect(notifications.deliverEmail.mock.calls[0][0].text).not.toContain(
      'secret',
    );
  });
  it('preserves workflow email wording and error when classified data is present', async () => {
    const { prisma, notifications, service } = setup(
      true,
      'workflow.status',
      'workflow_execution',
    );
    await service.deliver('delivery');
    expect(prisma.notificationPreference.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ topic: 'workflow.status' }),
      }),
    );
    expect(notifications.deliverEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: 'Workflow failed: <Daily>',
        text: 'Your workflow <Daily> failed: secret raw error',
        html: expect.stringMatching(
          /&lt;Daily&gt;[\s\S]*Failed: secret raw error/,
        ),
      }),
    );
  });
  it('names the retired model in a workflow email that has no raw error', async () => {
    const { prisma, notifications, service } = setup(
      true,
      'workflow.status',
      'workflow_execution',
    );
    const delivery = await prisma.notificationDelivery.findUnique();
    delivery.event.payload.error = null;
    delivery.event.payload.failure = formatAgentError(
      'The model Old Flux was retired. Pick a new model, then run it again.',
    );
    prisma.notificationDelivery.findUnique.mockResolvedValue(delivery);
    await service.deliver('delivery');
    expect(notifications.deliverEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: 'Workflow failed: <Daily>',
        text: expect.stringContaining(
          'The model Old Flux was retired, so this run stopped before it started.',
        ),
      }),
    );
    expect(notifications.deliverEmail.mock.calls[0][0].text).toContain(
      'Pick a new model for this agent, workflow or default',
    );
  });
  it('skips opted-out agent notifications', async () => {
    const { prisma, notifications, service } = setup(false);
    await service.deliver('delivery');
    expect(notifications.deliverEmail).not.toHaveBeenCalled();
    expect(prisma.notificationDelivery.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'skipped' }),
      }),
    );
  });
  it('rejects a mismatched source and topic', async () => {
    const { prisma, notifications, service } = setup(true, 'workflow.status');
    await service.deliver('delivery');
    expect(notifications.deliverEmail).not.toHaveBeenCalled();
    expect(prisma.notificationDelivery.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'failed' }),
      }),
    );
  });
  it('keeps agent delivery retryable after a transient provider failure', async () => {
    const { prisma, notifications, service } = setup();
    notifications.deliverEmail.mockRejectedValue(
      new EmailDeliveryError(true, 503),
    );
    await service.deliver('delivery');
    expect(prisma.notificationDelivery.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'retry_pending' }),
      }),
    );
  });
});

describe('agent completion and review notifications', () => {
  function setup(
    payload: Record<string, unknown>,
    sourceType = 'agent_run',
    eventKey = 'workflow-execution-completed',
  ) {
    const prisma = {
      organizationSetting: { findUnique: vi.fn().mockResolvedValue(null) },
      notificationDelivery: {
        findUnique: vi.fn().mockResolvedValue({
          channel: 'email',
          topic: 'agent.status',
          attemptCount: 1,
          event: {
            sourceType,
            eventKey,
            sourceId: sourceType === 'agent_strategy' ? 'strategy' : 'run',
            payload,
          },
          idempotencyKey: 'stable',
          organizationId: 'org',
          userId: 'owner',
          user: { email: 'owner@example.com', isDeleted: false },
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      notificationPreference: {
        findFirst: vi.fn().mockResolvedValue({ isEnabled: true }),
      },
      member: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'selected-member',
          role: { key: 'member' },
          brands: [{ id: 'brand' }],
        }),
      },
      agentStrategy: {
        findFirst: vi.fn().mockResolvedValue({ id: 'strategy' }),
      },
    };
    const notifications = {
      deliverEmail: vi.fn().mockResolvedValue('message'),
    };
    const config = { get: vi.fn().mockReturnValue('https://app.example.com') };
    const service = new WorkflowNotificationDeliveryService(
      prisma as never,
      notifications as never,
      { enqueue: vi.fn() } as never,
      { warn: vi.fn() } as never,
      undefined,
      config as never,
    );
    return { prisma, notifications, service, config };
  }
  const completion = {
    version: 1,
    executionId: 'run',
    workflowId: 'workflow',
    workflowLabel: 'Agent <safe>',
    status: 'completed',
    failure: null,
    summary: '3 drafts <ready>',
    sourcePath: '/acme/main/automation/agents/strategy',
    strategyId: 'strategy',
  };
  it.each([
    { role: 'owner', assigned: true, restricted: false },
    { role: 'admin', assigned: true, restricted: false },
    { role: 'owner', assigned: false, restricted: false },
    { role: 'admin', assigned: false, restricted: false },
    { role: 'member', assigned: false, restricted: false },
    { role: 'member', assigned: true, restricted: true },
  ])(
    'bounds assignment evidence and preserves $role access (assigned=$assigned)',
    async ({ role, assigned, restricted }) => {
      const { service, prisma, notifications } = setup(completion);
      prisma.member.findFirst.mockResolvedValue({
        id: 'selected-member',
        role: { key: role },
        brands: assigned ? [{ id: 'brand' }] : [],
      });
      await service.deliver('delivery');
      expect(prisma.member.findFirst).toHaveBeenCalledExactlyOnceWith({
        where: {
          organizationId: 'org',
          userId: 'owner',
          isActive: true,
          isDeleted: false,
          organization: { is: { isDeleted: false } },
          user: { is: { isDeleted: false } },
        },
        select: {
          id: true,
          role: { select: { key: true } },
          brands: {
            where: { organizationId: 'org', isDeleted: false },
            select: { id: true },
            take: 1,
          },
        },
      });
      expect(prisma.agentStrategy.findFirst).toHaveBeenCalledExactlyOnceWith({
        where: {
          id: 'strategy',
          organizationId: 'org',
          isDeleted: false,
          userId: 'owner',
          OR: [
            { brandId: null },
            {
              brand: {
                is: {
                  organizationId: 'org',
                  isDeleted: false,
                  ...(restricted
                    ? {
                        members: {
                          some: {
                            id: 'selected-member',
                            organizationId: 'org',
                            isDeleted: false,
                          },
                        },
                      }
                    : {}),
                },
              },
            },
          ],
        },
        select: { id: true },
      });
      expect(notifications.deliverEmail).toHaveBeenCalledOnce();
    },
  );

  it('limits a hosted member with no assigned brand to brandless strategies', async () => {
    const { service, prisma } = setup(completion);
    prisma.member.findFirst.mockResolvedValue({
      id: 'selected-member',
      role: { key: 'member' },
      brands: [],
    });
    runtime.cloud = true;
    try {
      await service.deliver('delivery');
    } finally {
      runtime.cloud = false;
    }
    expect(prisma.agentStrategy.findFirst.mock.calls[0][0].where.OR).toEqual([
      { brandId: null },
      {
        brand: {
          is: {
            organizationId: 'org',
            isDeleted: false,
            members: {
              some: {
                id: 'selected-member',
                organizationId: 'org',
                isDeleted: false,
              },
            },
          },
        },
      },
    ]);
  });

  it.each([
    {
      label: 'deleted',
      assignments: [{ organizationId: 'org', isDeleted: true }],
    },
    {
      label: 'foreign organization',
      assignments: [{ organizationId: 'other-org', isDeleted: false }],
    },
  ])(
    'keeps zero-live-assignment access when only $label assignments exist',
    async ({ assignments }) => {
      const { service, prisma, notifications } = setup(completion);
      prisma.member.findFirst.mockImplementation(
        async ({
          select,
        }: {
          select: {
            brands: {
              where: { organizationId: string; isDeleted: boolean };
              take?: number;
            };
          };
        }) => ({
          id: 'selected-member',
          role: { key: 'member' },
          brands: assignments
            .filter(
              (assignment) =>
                assignment.organizationId ===
                  select.brands.where.organizationId &&
                assignment.isDeleted === select.brands.where.isDeleted,
            )
            .slice(0, select.brands.take)
            .map(() => ({ id: 'irrelevant-assignment' })),
        }),
      );
      await service.deliver('delivery');
      expect(prisma.member.findFirst.mock.calls[0][0].select.brands).toEqual({
        where: { organizationId: 'org', isDeleted: false },
        select: { id: true },
        take: 1,
      });
      const strategyWhere =
        prisma.agentStrategy.findFirst.mock.calls[0][0].where;
      expect(strategyWhere.OR).toEqual([
        { brandId: null },
        { brand: { is: { organizationId: 'org', isDeleted: false } } },
      ]);
      expect(notifications.deliverEmail).toHaveBeenCalledOnce();
    },
  );

  it('performs no strategy read when the recipient has no strategy or has lost membership', async () => {
    const withoutStrategy = setup({ ...completion, strategyId: undefined });
    await withoutStrategy.service.deliver('delivery');
    expect(withoutStrategy.prisma.member.findFirst).toHaveBeenCalledOnce();
    expect(
      withoutStrategy.prisma.agentStrategy.findFirst,
    ).not.toHaveBeenCalled();
    expect(withoutStrategy.notifications.deliverEmail).toHaveBeenCalledOnce();

    const revoked = setup(completion);
    revoked.prisma.member.findFirst.mockResolvedValue(null);
    await revoked.service.deliver('delivery');
    expect(revoked.prisma.member.findFirst).toHaveBeenCalledOnce();
    expect(revoked.prisma.agentStrategy.findFirst).not.toHaveBeenCalled();
    expect(revoked.notifications.deliverEmail).not.toHaveBeenCalled();
  });

  it('delivers a safe completed agent report using the agent preference and current scoped membership', async () => {
    const { service, notifications, prisma } = setup(completion);
    await service.deliver('delivery');
    expect(prisma.notificationPreference.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          topic: 'agent.status',
          userId: 'owner',
          isEnabled: true,
        }),
      }),
    );
    expect(prisma.agentStrategy.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'strategy',
          organizationId: 'org',
          userId: 'owner',
          isDeleted: false,
          OR: expect.arrayContaining([
            expect.objectContaining({
              brand: {
                is: {
                  members: {
                    some: {
                      id: 'selected-member',
                      organizationId: 'org',
                      isDeleted: false,
                    },
                  },
                  organizationId: 'org',
                  isDeleted: false,
                },
              },
            }),
          ]),
        }),
      }),
    );
    expect(notifications.deliverEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: 'Agent run completed: Agent <safe>',
        html: expect.stringContaining('3 drafts &lt;ready&gt;'),
        text: expect.stringContaining(
          'https://app.example.com/acme/main/automation/agents/strategy',
        ),
        idempotencyKey: 'stable',
      }),
    );
  });
  it.each(['preference', 'membership', 'strategy'] as const)(
    'skips after %s revocation without sending',
    async (kind) => {
      const { service, notifications, prisma } = setup(completion);
      if (kind === 'preference')
        prisma.notificationPreference.findFirst.mockResolvedValue(null);
      if (kind === 'membership')
        prisma.member.findFirst.mockResolvedValue(null);
      if (kind === 'strategy')
        prisma.agentStrategy.findFirst.mockResolvedValue(null);
      await service.deliver('delivery');
      expect(notifications.deliverEmail).not.toHaveBeenCalled();
      expect(prisma.notificationDelivery.updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'skipped' }),
        }),
      );
    },
  );
  it.each([
    '//evil.example/path',
    '/\n/evil.example/path',
    '/\\evil.example/path',
  ])(
    'does not render an external or control-character source path: %s',
    async (sourcePath) => {
      const { service, notifications } = setup({ ...completion, sourcePath });
      await service.deliver('delivery');
      expect(notifications.deliverEmail).toHaveBeenCalledOnce();
      expect(notifications.deliverEmail.mock.calls[0][0].html).not.toContain(
        'evil.example',
      );
    },
  );
  it.each([false, true])(
    'delivers genuine strategy review events without execution IDs (expired=%s)',
    async (expired) => {
      const payload = {
        version: 1,
        kind: 'agent_review',
        strategyId: 'strategy',
        strategyLabel: 'Daily agent',
        postId: 'post',
        platform: 'linkedin',
        autoPublishEnabled: !expired,
        approvalStreak: 5,
        expired,
        summary: expired
          ? 'Draft expired without publishing.'
          : 'Auto-publishing enabled.',
        sourcePath: '/acme/main/automation/agents/strategy',
      };
      const { service, notifications, prisma } = setup(
        payload,
        'agent_strategy',
        expired ? 'agent-review-expired' : 'agent-review-changed',
      );
      await service.deliver('delivery');
      expect(notifications.deliverEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          subject: `${expired ? 'Agent review expired' : 'Agent review updated'}: Daily agent`,
          text: expect.stringContaining(payload.summary),
        }),
      );
      expect(
        prisma.agentStrategy.findFirst.mock.calls[0][0].where,
      ).not.toHaveProperty('userId');
    },
  );
  it('rejects strategy payloads in an execution envelope', async () => {
    const { service, notifications, prisma } = setup({
      version: 1,
      kind: 'agent_review',
      strategyId: 'strategy',
      strategyLabel: 'Agent',
      postId: 'post',
      platform: 'linkedin',
      autoPublishEnabled: true,
      approvalStreak: 5,
      expired: false,
      summary: 'Enabled.',
    });
    await service.deliver('delivery');
    expect(notifications.deliverEmail).not.toHaveBeenCalled();
    expect(prisma.notificationDelivery.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'failed' }),
      }),
    );
  });
});

describe('agent messaging report delivery', () => {
  function setup(channel: 'telegram' | 'discord') {
    const payload = {
      version: 1,
      strategyId: 'strategy',
      summary: 'Two drafts ready.',
    };
    const prisma = {
      organizationSetting: { findUnique: vi.fn().mockResolvedValue(null) },
      notificationDelivery: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUnique: vi.fn().mockResolvedValue({
          channel,
          topic: 'agent.status',
          attemptCount: 1,
          organizationId: 'org',
          userId: 'owner',
          user: { email: null, isDeleted: false },
          idempotencyKey: `report/${channel}`,
          event: { sourceType: 'agent_run', payload },
        }),
      },
      notificationPreference: { findFirst: vi.fn() },
    };
    const notifications = { deliverEmail: vi.fn() };
    const reports = {
      deliver: vi.fn().mockResolvedValue({
        status: 'delivered',
        providerMessageId: 'provider-message',
      }),
    };
    const service = new WorkflowNotificationDeliveryService(
      prisma as never,
      notifications as never,
      { enqueue: vi.fn() } as never,
      { warn: vi.fn() } as never,
      undefined,
      undefined,
      reports as never,
    );
    return { service, prisma, notifications, reports, payload };
  }
  it.each(['telegram', 'discord'] as const)(
    'delivers %s through binding consent without requiring an email address',
    async (channel) => {
      const { service, prisma, notifications, reports, payload } =
        setup(channel);
      await service.deliver('delivery');
      expect(reports.deliver).toHaveBeenCalledWith({
        organizationId: 'org',
        userId: 'owner',
        channel,
        idempotencyKey: `report/${channel}`,
        payload,
      });
      expect(notifications.deliverEmail).not.toHaveBeenCalled();
      expect(prisma.notificationPreference.findFirst).not.toHaveBeenCalled();
      expect(prisma.notificationDelivery.updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ organizationId: 'org' }),
          data: expect.objectContaining({
            status: 'delivered',
            providerMessageId: 'provider-message',
          }),
        }),
      );
    },
  );
  it('records missing binding consent as skipped', async () => {
    const { service, prisma, reports } = setup('telegram');
    reports.deliver.mockResolvedValue({
      status: 'skipped',
      reason: 'binding_not_opted_in',
    });
    await service.deliver('delivery');
    expect(prisma.notificationDelivery.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'skipped',
          lastError: 'binding_not_opted_in',
        }),
      }),
    );
  });
  it('preserves durable retries when the messaging provider fails', async () => {
    const { service, prisma, reports } = setup('discord');
    reports.deliver.mockRejectedValue(
      new Error('Agent report delivery failed'),
    );
    await service.deliver('delivery');
    expect(prisma.notificationDelivery.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'retry_pending' }),
      }),
    );
  });
  it('does not call a provider without obtaining the lease', async () => {
    const { service, prisma, reports } = setup('telegram');
    prisma.notificationDelivery.updateMany.mockResolvedValue({ count: 0 });
    await service.deliver('delivery');
    expect(reports.deliver).not.toHaveBeenCalled();
    expect(prisma.notificationDelivery.findUnique).not.toHaveBeenCalled();
  });
});

describe('scoped agent report action', () => {
  it('refuses missing, cross-organization or wrong-channel deliveries before claiming', async () => {
    const prisma = {
      organizationSetting: { findUnique: vi.fn().mockResolvedValue(null) },
      notificationDelivery: {
        findFirst: vi.fn().mockResolvedValue(null),
        updateMany: vi.fn(),
      },
    };
    const service = new WorkflowNotificationDeliveryService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await expect(
      service.deliverAgentReport('org', 'delivery', 'telegram'),
    ).rejects.toThrow('Agent report delivery unavailable');
    expect(prisma.notificationDelivery.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'delivery',
          organizationId: 'org',
          isDeleted: false,
          topic: 'agent.status',
          channel: 'telegram',
          event: {
            sourceType: 'agent_run',
            organizationId: 'org',
            isDeleted: false,
          },
        }),
      }),
    );
    expect(prisma.notificationDelivery.updateMany).not.toHaveBeenCalled();
  });
  it('returns the persisted status after delivery instead of claiming success', async () => {
    const prisma = {
      organizationSetting: { findUnique: vi.fn().mockResolvedValue(null) },
      notificationDelivery: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce({ id: 'delivery' })
          .mockResolvedValueOnce({ status: 'skipped' }),
      },
    };
    const service = new WorkflowNotificationDeliveryService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const deliver = vi.spyOn(service, 'deliver').mockResolvedValue();
    await expect(
      service.deliverAgentReport('org', 'delivery', 'discord'),
    ).resolves.toEqual({ deliveryId: 'delivery', status: 'skipped' });
    expect(deliver).toHaveBeenCalledWith('delivery');
  });
});

describe('channel message delivery (#5197)', () => {
  const message = {
    action: 'revenue_notification',
    payload: {
      amountMinor: 4900,
      currency: 'usd',
      organizationId: 'org-1',
      source: 'subscription_invoice',
    },
    type: 'discord',
  };
  function setup(row: Record<string, unknown> = {}) {
    const prisma = {
      organizationSetting: { findUnique: vi.fn().mockResolvedValue(null) },
      notificationDelivery: {
        findUnique: vi.fn().mockResolvedValue({
          attemptCount: 1,
          channel: 'discord',
          destination: null,
          event: { payload: {}, sourceType: 'stripe_revenue' },
          idempotencyKey: 'revenue/in_1/discord/operator',
          message,
          organizationId: null,
          topic: 'operator.alerts',
          user: null,
          userId: null,
          ...row,
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const notifications = {
      deliverChannelMessage: vi
        .fn()
        .mockResolvedValue({ messageId: 'provider-1', status: 'delivered' }),
      deliverEmail: vi.fn(),
    };
    const service = new WorkflowNotificationDeliveryService(
      prisma as never,
      notifications as never,
      { enqueue: vi.fn() } as never,
      { warn: vi.fn() } as never,
    );
    return { notifications, prisma, service };
  }

  it('sends the stored message and records provider acceptance', async () => {
    const { notifications, prisma, service } = setup();

    await service.deliver('delivery-1');

    expect(notifications.deliverChannelMessage).toHaveBeenCalledWith({
      destination: null,
      idempotencyKey: 'revenue/in_1/discord/operator',
      message,
    });
    expect(notifications.deliverEmail).not.toHaveBeenCalled();
    expect(prisma.notificationDelivery.updateMany).toHaveBeenLastCalledWith({
      data: expect.objectContaining({
        providerMessageId: 'provider-1',
        status: 'delivered',
      }),
      where: { id: 'delivery-1', isDeleted: false, organizationId: null },
    });
  });

  it('records a skip when the channel is not configured', async () => {
    const { notifications, prisma, service } = setup();
    notifications.deliverChannelMessage.mockResolvedValue({
      reason: 'channel_not_configured',
      status: 'skipped',
    });

    await service.deliver('delivery-1');

    expect(prisma.notificationDelivery.updateMany).toHaveBeenLastCalledWith({
      data: expect.objectContaining({
        lastError: 'channel_not_configured',
        status: 'skipped',
      }),
      where: { id: 'delivery-1', isDeleted: false, organizationId: null },
    });
  });

  it('retries transient failures and fails permanent ones', async () => {
    const transient = setup();
    transient.notifications.deliverChannelMessage.mockRejectedValue(
      new ChannelDeliveryError(true, 503),
    );
    await transient.service.deliver('delivery-1');
    expect(
      transient.prisma.notificationDelivery.updateMany,
    ).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'retry_pending' }),
      }),
    );

    const permanent = setup();
    permanent.notifications.deliverChannelMessage.mockRejectedValue(
      new ChannelDeliveryError(false, 422),
    );
    await permanent.service.deliver('delivery-1');
    expect(
      permanent.prisma.notificationDelivery.updateMany,
    ).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'failed' }),
      }),
    );
  });

  it('fails a stored message whose type does not match its channel', async () => {
    const { notifications, prisma, service } = setup({ channel: 'telegram' });

    await service.deliver('delivery-1');

    expect(notifications.deliverChannelMessage).not.toHaveBeenCalled();
    expect(prisma.notificationDelivery.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          lastError: 'Invalid channel message',
          status: 'failed',
        }),
      }),
    );
  });

  it('fails a user delivery that lost its recipient', async () => {
    const { prisma, service } = setup({
      channel: 'email',
      message: null,
      topic: 'workflow.status',
    });

    await service.deliver('delivery-1');

    expect(prisma.notificationDelivery.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          lastError: 'Delivery has no recipient',
          status: 'failed',
        }),
      }),
    );
  });

  describe('review and mention emails (#9947)', () => {
    const collaborationDelivery = {
      attemptCount: 1,
      channel: 'email',
      event: {
        eventKey: 'asset-review-requested',
        payload: {
          event: 'review_requested',
          ingredientId: 'ingredient-1',
          kind: 'collaboration',
          label: 'Spring teaser',
          sourcePath: '/acme/main/library/assets?type=image&asset=ingredient-1',
          summary: 'Riley asked you to review “Spring teaser”.',
          version: 1,
        },
        sourceType: 'collaboration',
      },
      idempotencyKey: 'asset-review-requested/task-1/reviewer-1/email',
      message: null,
      organizationId: 'org-1',
      topic: 'collaboration.activity',
      user: { email: 'reviewer@example.com', isDeleted: false },
      userId: 'reviewer-1',
    };

    function setupCollaboration(options: {
      isMember?: boolean;
      preference: { isEnabled: boolean } | null;
    }) {
      const prisma = {
        member: {
          findFirst: vi
            .fn()
            .mockResolvedValue(options.isMember === false ? null : { id: 'm' }),
        },
        organizationSetting: { findUnique: vi.fn().mockResolvedValue(null) },
        notificationDelivery: {
          findUnique: vi.fn().mockResolvedValue(collaborationDelivery),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        notificationPreference: {
          findFirst: vi.fn().mockResolvedValue(options.preference),
        },
      };
      const notifications = {
        deliverEmail: vi.fn().mockResolvedValue('resend-message-2'),
      };
      const service = new WorkflowNotificationDeliveryService(
        prisma as never,
        notifications as never,
        { enqueue: vi.fn() } as never,
        { warn: vi.fn() } as never,
        undefined,
        { get: () => 'https://app.genfeed.test' } as never,
      );
      return { notifications, prisma, service };
    }

    it('emails a reviewer who never chose, because the topic is on by default', async () => {
      const { notifications, prisma, service } = setupCollaboration({
        preference: null,
      });

      await service.deliver('delivery-1');

      expect(notifications.deliverEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          subject: 'Review requested: Spring teaser',
          text: [
            'Review requested: Spring teaser',
            'Riley asked you to review “Spring teaser”.',
            'https://app.genfeed.test/acme/main/library/assets?type=image&asset=ingredient-1',
          ].join('\n'),
          to: 'reviewer@example.com',
        }),
      );
      expect(prisma.notificationDelivery.updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            providerMessageId: 'resend-message-2',
            status: 'delivered',
          }),
        }),
      );
    });

    it('sends nothing to a member who turned the email off', async () => {
      const { notifications, prisma, service } = setupCollaboration({
        preference: { isEnabled: false },
      });

      await service.deliver('delivery-1');

      expect(notifications.deliverEmail).not.toHaveBeenCalled();
      expect(prisma.notificationDelivery.updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'skipped' }),
        }),
      );
    });

    it('sends nothing once the recipient has left the organization', async () => {
      const { notifications, prisma, service } = setupCollaboration({
        isMember: false,
        preference: null,
      });

      await service.deliver('delivery-1');

      expect(notifications.deliverEmail).not.toHaveBeenCalled();
      expect(prisma.notificationDelivery.updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'skipped' }),
        }),
      );
    });
  });

  describe('publishing and channel alert emails', () => {
    function setupAlert(options: {
      payload: unknown;
      preference?: { isEnabled: boolean } | null;
      topic: string;
    }) {
      const delivery = {
        attemptCount: 1,
        channel: 'email',
        event: {
          eventKey: 'post-failed',
          payload: options.payload,
          sourceType: 'post',
        },
        idempotencyKey: 'post-failed/activity-1/owner-1/email',
        message: null,
        organizationId: 'org-1',
        topic: options.topic,
        user: { email: 'owner@example.com', isDeleted: false },
        userId: 'owner-1',
      };
      const prisma = {
        member: { findFirst: vi.fn().mockResolvedValue({ id: 'm' }) },
        organizationSetting: { findUnique: vi.fn().mockResolvedValue(null) },
        notificationDelivery: {
          findUnique: vi.fn().mockResolvedValue(delivery),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        notificationPreference: {
          findFirst: vi.fn().mockResolvedValue(options.preference ?? null),
        },
      };
      const notifications = {
        deliverEmail: vi.fn().mockResolvedValue('resend-message-3'),
      };
      const service = new WorkflowNotificationDeliveryService(
        prisma as never,
        notifications as never,
        { enqueue: vi.fn() } as never,
        { warn: vi.fn() } as never,
      );
      return { notifications, prisma, service };
    }

    it.each([
      {
        payload: {
          event: 'post_failed',
          kind: 'alert_email',
          label: 'Shipped the weekly batch',
          summary: 'It was not published to twitter: the account is gone.',
          version: 1,
        },
        subject: 'Post failed: Shipped the weekly batch',
        text: 'Post failed: Shipped the weekly batch\nIt was not published to twitter: the account is gone.',
        topic: 'publishing.status',
      },
      {
        payload: {
          event: 'publish_unverified',
          kind: 'alert_email',
          label: 'Shipped the weekly batch',
          summary:
            'We could not confirm whether this post went out to twitter. It may already be live. Check your twitter account before posting it again.',
          version: 1,
        },
        subject: 'Check this post before reposting: Shipped the weekly batch',
        text: 'Check this post before reposting: Shipped the weekly batch\nWe could not confirm whether this post went out to twitter. It may already be live. Check your twitter account before posting it again.',
        topic: 'publishing.status',
      },
      {
        payload: {
          event: 'channel_disconnected',
          kind: 'alert_email',
          label: '@vincentshipsit',
          summary: 'X refused to renew the connection (invalid_grant).',
          version: 1,
        },
        subject: 'Channel disconnected: @vincentshipsit',
        text: 'Channel disconnected: @vincentshipsit\nX refused to renew the connection (invalid_grant).',
        topic: 'integration.status',
      },
    ])(
      'emails the owner who never chose, because the alert is on by default ($subject)',
      async ({ payload, subject, text, topic }) => {
        const { notifications, prisma, service } = setupAlert({
          payload,
          topic,
        });

        await service.deliver('delivery-1');

        expect(notifications.deliverEmail).toHaveBeenCalledWith(
          expect.objectContaining({
            subject,
            text,
            to: 'owner@example.com',
          }),
        );
        expect(prisma.notificationDelivery.updateMany).toHaveBeenLastCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              providerMessageId: 'resend-message-3',
              status: 'delivered',
            }),
          }),
        );
      },
    );

    describe('about a connected account', () => {
      const payload = {
        credentialId: 'cred-1',
        event: 'channel_disconnected',
        kind: 'alert_email',
        label: '@genfeedai',
        summary: 'X ended the connection to Genfeed.',
        version: 1,
      };

      const owner = { brands: [], role: { key: 'owner' } };

      async function send(
        credential: unknown,
        alert: unknown = payload,
        member: unknown = owner,
      ) {
        const { notifications, prisma } = setupAlert({
          payload: alert,
          topic: 'integration.status',
        });
        prisma.member.findFirst.mockResolvedValue(member as never);
        const findFirst = vi.fn(() =>
          credential instanceof Error
            ? Promise.reject(credential)
            : Promise.resolve(credential),
        );
        const service = new WorkflowNotificationDeliveryService(
          {
            ...prisma,
            credential: { findFirst },
            post: {
              findFirst: vi.fn().mockResolvedValue({
                brand: { id: 'brand-1', slug: 'genfeed', isDeleted: false },
                organization: { slug: 'acme' },
              }),
            },
          } as never,
          notifications as never,
          { enqueue: vi.fn() } as never,
          { warn: vi.fn() } as never,
          undefined,
          { get: () => 'https://app.genfeed.ai' } as never,
          undefined,
          undefined,
          {
            avatarUrl: () => 'https://api.genfeed.ai/v1/email-media/avatar',
          } as never,
        );
        await service.deliver('delivery-1');
        return {
          email: notifications.deliverEmail.mock.calls[0][0],
          findFirst,
        };
      }

      const credential = {
        brand: { slug: 'genfeed' },
        brandId: 'brand-1',
        externalAvatar: 'https://cdn.genfeed.ai/ingredients/social-avatars/a',
        externalHandle: 'genfeedai',
        externalName: 'GenfeedAI',
        id: 'cred-1',
        label: null,
        organization: { slug: 'acme' },
        platform: 'TWITTER',
      };
      const reconnect =
        'https://app.genfeed.ai/acme/genfeed/publishing/overview?settings=brand%2Faccounts';

      it('shows its picture, network and handle, and links to reconnect it', async () => {
        const { email, findFirst } = await send(credential);

        expect(findFirst).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: 'cred-1', isDeleted: false, organizationId: 'org-1' },
          }),
        );
        expect(email.subject).toBe('X account disconnected: @genfeedai');
        expect(email.html).toContain(
          'src="https://api.genfeed.ai/v1/email-media/avatar"',
        );
        expect(email.html).toContain('/assets/email/platforms/x.png');
        expect(email.html).toContain('GenfeedAI');
        expect(email.html).toContain('@genfeedai');
        expect(email.html).toContain(`href="${reconnect}"`);
        expect(email.html).toContain('Reconnect X');
        expect(email.text).toContain(reconnect);
      });

      it('still names the account and sends when it was deleted since', async () => {
        const { email } = await send(null);

        expect(email.subject).toBe('Channel disconnected: @genfeedai');
        expect(email.html).toContain('@genfeedai</p>');
        expect(email.html).not.toContain('Reconnect');
      });

      it('still sends the plain alert when the account cannot be read', async () => {
        const { email } = await send(new Error('database unavailable'));

        expect(email.subject).toBe('Channel disconnected: @genfeedai');
      });

      it('shows the account to a member of its brand only', async () => {
        const memberOf = (id: string) => ({
          brands: [{ id }],
          role: { key: 'member' },
        });
        const allowed = await send(credential, payload, memberOf('brand-1'));
        const moved = await send(credential, payload, memberOf('brand-2'));

        expect(allowed.email.html).toContain('/v1/email-media/avatar');
        expect(moved.email.html).not.toContain('/v1/email-media/avatar');
        expect(moved.email.html).not.toContain('Reconnect X');
        expect(moved.email.subject).toBe('Channel disconnected: @genfeedai');
      });

      it('keeps the post link after disconnect only while the brand is accessible', async () => {
        const failed = {
          ...payload,
          event: 'post_failed',
          postId: 'post-1',
          headline: 'This post won’t go out on X',
          label: 'Weekly batch',
        };
        const { email } = await send(null, failed);
        expect(email.subject).toContain(failed.headline);
        expect(email.text).toContain('/acme/genfeed/publishing/posts/post-1');
        const moved = await send(null, failed, {
          brands: [{ id: 'brand-2' }],
          role: { key: 'member' },
        });
        expect(moved.email.text).not.toContain('publishing/posts');
      });

      it('shows the account and the post, without a reconnect button, for a failed post', async () => {
        const { email } = await send(credential, {
          ...payload,
          event: 'post_failed',
          postId: 'post-1',
          label: 'Shipped the weekly batch',
        });

        expect(email.html).toContain('/v1/email-media/avatar');
        expect(email.html).toContain('Shipped the weekly batch');
        expect(email.html).toContain(
          'href="https://app.genfeed.ai/acme/genfeed/publishing/posts/post-1"',
        );
        expect(email.text).toContain(
          'https://app.genfeed.ai/acme/genfeed/publishing/posts/post-1',
        );
        expect(email.html).not.toContain('Reconnect X');
      });
    });

    it('sends nothing to an owner who turned the email off', async () => {
      const { notifications, prisma, service } = setupAlert({
        payload: {
          event: 'post_failed',
          kind: 'alert_email',
          label: 'A post',
          summary: 'It failed.',
          version: 1,
        },
        preference: { isEnabled: false },
        topic: 'publishing.status',
      });

      await service.deliver('delivery-1');

      expect(notifications.deliverEmail).not.toHaveBeenCalled();
      expect(prisma.notificationDelivery.updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'skipped' }),
        }),
      );
    });

    it('fails an alert whose event carries no email payload', async () => {
      const { notifications, prisma, service } = setupAlert({
        payload: { kind: 'activity', version: 1 },
        topic: 'publishing.status',
      });

      await service.deliver('delivery-1');

      expect(notifications.deliverEmail).not.toHaveBeenCalled();
      expect(prisma.notificationDelivery.updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'failed' }),
        }),
      );
    });
  });
});

describe("the organization's notification switches", () => {
  const OFF = {
    isNotificationsEmailEnabled: false,
    isNotificationsTelegramEnabled: false,
  };
  const channelMessage = (channel: string) => ({
    destination: 'someone',
    message: { action: 'send', payload: {}, type: channel },
    user: null,
    userId: null,
  });

  function setup(
    settings: Partial<typeof OFF> | null,
    row: Record<string, unknown>,
  ) {
    const saved: Array<Record<string, unknown>> = [];
    const sent: string[] = [];
    const send = (channel: string) => async () => {
      sent.push(channel);
      return { messageId: 'provider-1', status: 'delivered' };
    };
    const prisma = {
      member: { findFirst: async () => ({ id: 'member-1' }) },
      notificationDelivery: {
        findUnique: async () => ({
          attemptCount: 1,
          idempotencyKey: 'key-1',
          message: null,
          organizationId: 'org-1',
          user: { email: 'member@example.test', isDeleted: false },
          userId: 'member-1',
          ...row,
        }),
        updateMany: async ({ data }: { data: Record<string, unknown> }) => {
          saved.push(data);
          return { count: 1 };
        },
      },
      notificationPreference: { findFirst: async () => ({ isEnabled: true }) },
      organizationSetting: {
        findUnique: async () =>
          settings && {
            isNotificationsEmailEnabled: true,
            isNotificationsTelegramEnabled: true,
            ...settings,
          },
      },
    };
    const service = new WorkflowNotificationDeliveryService(
      prisma as never,
      {
        deliverChannelMessage: send('message'),
        deliverEmail: send('email'),
      } as never,
      { enqueue: async () => undefined } as never,
      { warn: () => undefined } as never,
      undefined,
      undefined,
      { deliver: send('report') } as never,
      { deliver: send('push') } as never,
    );
    return { outcome: () => saved.at(-1), sent, service };
  }

  const workflowEmail = {
    channel: 'email',
    event: {
      payload: {
        error: null,
        executionId: 'execution-1',
        status: 'completed',
        trigger: 'agent',
        version: 1,
        workflowId: 'workflow-1',
        workflowLabel: 'Daily Posts',
      },
      sourceType: 'workflow_execution',
    },
    topic: 'workflow.status',
  };
  const trendSummary = (channel: string) => ({
    ...channelMessage(channel),
    channel,
    event: { payload: {}, sourceType: 'trend_summary' },
    topic: 'trends.summary',
  });
  const agentReport = {
    channel: 'telegram',
    event: { payload: {}, sourceType: 'agent_run' },
    topic: 'agent.status',
  };

  it.each([
    ['a workflow email', workflowEmail, 'email'],
    ['a trend summary email', trendSummary('email'), 'email'],
    ['a trend summary on Telegram', trendSummary('telegram'), 'telegram'],
    ['an agent report on Telegram', agentReport, 'telegram'],
  ])('holds back %s only while its channel is off', async (_, row, channel) => {
    const held = setup(OFF, row);
    await held.service.deliver('delivery-1');
    expect(held.sent).toEqual([]);
    expect(held.outcome()).toMatchObject({
      lastError: `organization_${channel}_disabled`,
      status: 'skipped',
    });

    const otherChannelOff =
      channel === 'email'
        ? { isNotificationsTelegramEnabled: false }
        : { isNotificationsEmailEnabled: false };
    for (const settings of [otherChannelOff, null]) {
      const open = setup(settings, row);
      await open.service.deliver('delivery-1');
      expect(open.sent).toHaveLength(1);
    }
  });

  it.each([
    [
      'an invitation, which shares its topic with optional emails',
      {
        ...channelMessage('email'),
        channel: 'email',
        event: { payload: {}, sourceType: 'invitation' },
        topic: 'lifecycle.onboarding',
      },
    ],
    [
      'a Telegram step a customer put in a workflow',
      {
        ...channelMessage('telegram'),
        channel: 'telegram',
        event: { payload: {}, sourceType: 'workflow_node' },
        topic: 'workflow.status',
      },
    ],
    ['a push notification', { ...workflowEmail, channel: 'push' }],
  ])('always delivers %s', async (_, row) => {
    const { sent, service } = setup(OFF, row);
    await service.deliver('delivery-1');
    expect(sent).toHaveLength(1);
  });
});

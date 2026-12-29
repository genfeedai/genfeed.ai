import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { OUTSIDE_CALLERS } from '@api/action-origin/youtube-app-only.testing';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { SOCIAL_REPLY_NOTIFICATION_TOPIC } from '@genfeedai/contracts/interfaces';
import { Test } from '@nestjs/testing';
import { NotificationInboxService } from './notification-inbox.service';

const runtime = vi.hoisted(() => ({ cloud: false }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => runtime.cloud,
}));

const member = {
  role: { key: 'owner' },
  brands: [],
  organization: { slug: 'acme' },
};
function fixture(index: number, overrides = {}) {
  return {
    id: `item-${index}`,
    topic: 'workflow.status',
    occurredAt: new Date('2026-09-05T10:00:00.000Z'),
    readAt: null,
    event: {
      sourceId: `run-${index}`,
      sourceType: 'workflow_execution',
      eventKey: 'workflow-execution-failed',
      payload: { error: 'secret_api_key', workflowLabel: 'private title' },
    },
    ...overrides,
  };
}
async function setup() {
  const prisma = {
    member: { findFirst: vi.fn().mockResolvedValue(member) },
    notificationInboxItem: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(2),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    workflowExecution: { findMany: vi.fn().mockResolvedValue([]) },
    agentThreadEvent: { findMany: vi.fn().mockResolvedValue([]) },
    agentStrategy: { findMany: vi.fn().mockResolvedValue([]) },
    brand: { findMany: vi.fn().mockResolvedValue([]) },
    mcpApproval: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const module = await Test.createTestingModule({
    providers: [
      NotificationInboxService,
      { provide: PrismaService, useValue: prisma },
    ],
  }).compile();
  return { prisma, service: module.get(NotificationInboxService) };
}

describe('NotificationInboxService', () => {
  it('links operator credit failures to the provider balances page', async () => {
    const { service, prisma } = await setup();
    const failure = {
      title: 'Replicate is out of credit',
      summary: 'Generations on Replicate are failing.',
      recovery: null,
    };
    prisma.notificationInboxItem.findMany.mockResolvedValue([
      fixture(1, {
        topic: 'operator.alerts',
        event: {
          sourceId: 'replicate',
          sourceType: 'provider_credit',
          eventKey: 'provider.credit.refused',
          payload: { failure },
        },
      }),
    ]);
    expect((await service.list('org', 'operator')).docs).toMatchObject([
      {
        outcome: 'failed',
        sourceHref: '/admin/economics/costs',
        failure,
      },
    ]);
  });

  it('rejects revoked membership for history, count, and both mutations', async () => {
    const { service, prisma } = await setup();
    prisma.member.findFirst.mockResolvedValue(null);
    for (const action of [
      () => service.list('org', 'recipient'),
      () => service.count('org', 'recipient'),
      () => service.markRead('org', 'recipient', ['item']),
      () => service.markRead('org', 'recipient', null),
    ])
      await expect(action()).rejects.toThrow('Active membership required');
    expect(prisma.notificationInboxItem.findMany).not.toHaveBeenCalled();
    expect(prisma.notificationInboxItem.count).not.toHaveBeenCalled();
    expect(prisma.notificationInboxItem.updateMany).not.toHaveBeenCalled();
  });
  it('bounds stable history and scopes counts to current recipient and membership', async () => {
    const { service, prisma } = await setup();
    prisma.notificationInboxItem.findMany.mockResolvedValue(
      Array.from({ length: 31 }, (_, i) => fixture(i)),
    );
    const page = await service.list('org', 'recipient');
    expect(page.docs).toHaveLength(30);
    expect(page.nextCursor).toBe('2026-09-05T10:00:00.000Z|item-29');
    await service.list('org', 'recipient', page.nextCursor ?? undefined);
    expect(prisma.notificationInboxItem.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        take: 31,
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        where: expect.objectContaining({
          organizationId: 'org',
          userId: 'recipient',
          isDeleted: false,
          OR: expect.any(Array),
          organization: expect.objectContaining({
            members: expect.any(Object),
          }),
        }),
      }),
    );
    await service.count('org', 'recipient');
    expect(prisma.notificationInboxItem.count).toHaveBeenCalledWith({
      where: expect.objectContaining({
        organizationId: 'org',
        userId: 'recipient',
        isDeleted: false,
        readAt: null,
      }),
    });
  });
  it('returns the unread count without re-joining the user and organization', async () => {
    const { service, prisma } = await setup();
    prisma.notificationInboxItem.count.mockResolvedValue(7);
    await expect(service.count('org', 'recipient')).resolves.toEqual({
      id: 'org',
      unreadCount: 7,
    });
    const { where } = prisma.notificationInboxItem.count.mock.calls[0][0];
    expect(where).toEqual({
      organizationId: 'org',
      userId: 'recipient',
      isDeleted: false,
      readAt: null,
      event: { organizationId: 'org', isDeleted: false },
    });
  });
  it('rejects malformed, oversized, and non-string cursors', async () => {
    const { service } = await setup();
    for (const cursor of [
      'bad',
      'x'.repeat(401),
      '2026-09-05|item',
      ['bad'] as never,
    ])
      await expect(service.list('org', 'recipient', cursor)).rejects.toThrow(
        'Invalid inbox cursor',
      );
  });
  it('does not expose raw payload or inaccessible labels and links', async () => {
    const { service, prisma } = await setup();
    prisma.notificationInboxItem.findMany.mockResolvedValue([fixture(1)]);
    const page = await service.list('org', 'recipient');
    expect(page.docs[0]).toMatchObject({
      sourceHref: '/acme/~/workspace/activity',
      sourceLabel: null,
      failure: null,
    });
    expect(JSON.stringify(page)).not.toMatch(/secret_api_key|private title/);
  });
  it('keeps safe shared agent guidance when the source is gone and excludes raw detail', async () => {
    const { service, prisma } = await setup();
    prisma.notificationInboxItem.findMany.mockResolvedValue([
      fixture(1, {
        topic: 'agent.status',
        event: {
          sourceId: 'run-1',
          sourceType: 'agent_run',
          eventKey: 'agent-run-failed',
          payload: {
            failure: {
              title: 'Run failed',
              summary: 'The run stopped.',
              recovery: null,
              detail: 'secret_api_key',
            },
          },
        },
      }),
    ]);
    const page = await service.list('org', 'recipient');
    expect(page.docs[0]).toMatchObject({
      sourceHref: '/acme/~/workspace/activity',
      sourceLabel: null,
      failure: {
        title: 'Run failed',
        summary: 'The run stopped.',
        recovery: null,
      },
    });
    expect(JSON.stringify(page)).not.toContain('secret_api_key');
  });
  it('links agent failures only through an owned accessible thread', async () => {
    const { service, prisma } = await setup();
    prisma.notificationInboxItem.findMany.mockResolvedValue([
      fixture(1, {
        topic: 'agent.status',
        event: {
          sourceId: 'run-1',
          sourceType: 'agent_run',
          eventKey: 'agent-run-failed',
          payload: {},
        },
      }),
    ]);
    prisma.agentThreadEvent.findMany.mockResolvedValue([
      {
        runId: 'run-1',
        thread: { id: 'thread-1', title: 'My task', brand: { slug: 'brand' } },
      },
    ]);
    expect((await service.list('org', 'recipient')).docs[0].sourceHref).toBe(
      '/acme/brand/agent/thread-1',
    );
    expect(prisma.agentThreadEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: 'org',
          isDeleted: false,
          runId: { in: ['run-1'] },
          thread: {
            is: expect.objectContaining({
              userId: 'recipient',
              organizationId: 'org',
              isDeleted: false,
            }),
          },
        }),
      }),
    );
  });
  it('does not link hidden or brandless workflow definitions', async () => {
    const { service, prisma } = await setup();
    prisma.notificationInboxItem.findMany.mockResolvedValue([fixture(1)]);
    prisma.workflowExecution.findMany.mockResolvedValue([
      {
        id: 'run-1',
        workflowId: 'workflow-1',
        workflow: {
          label: 'Internal agent workflow',
          metadata: { systemWorkflow: { visibility: 'hidden' } },
          brand: { slug: 'brand' },
        },
        ingredients: [],
      },
    ]);
    expect((await service.list('org', 'recipient')).docs[0]).toMatchObject({
      sourceHref: '/acme/brand/workspace/activity',
      sourceLabel: null,
    });
    prisma.workflowExecution.findMany.mockResolvedValue([
      {
        id: 'run-1',
        workflowId: 'workflow-1',
        workflow: { label: 'Brandless', metadata: null, brand: null },
        ingredients: [],
      },
    ]);
    expect((await service.list('org', 'recipient')).docs[0].sourceHref).toBe(
      '/acme/~/workspace/activity',
    );
  });

  it('opens the latest library asset for a hidden system workflow run', async () => {
    const { service, prisma } = await setup();
    prisma.notificationInboxItem.findMany.mockResolvedValue([
      fixture(1, {
        topic: 'agent.status',
        event: {
          sourceId: 'run-1',
          sourceType: 'agent_run',
          eventKey: 'agent-run-failed',
          payload: {},
        },
      }),
    ]);
    prisma.workflowExecution.findMany.mockResolvedValue([
      {
        id: 'run-1',
        workflowId: 'workflow-1',
        workflow: {
          label: 'Internal agent workflow',
          metadata: { systemWorkflow: { visibility: 'hidden' } },
          brand: { slug: 'brand' },
        },
        ingredients: [
          {
            id: 'img-1',
            category: 'IMAGE',
            brand: { slug: 'brand' },
          },
        ],
      },
    ]);
    const page = await service.list('org', 'recipient');
    expect(page.docs[0]).toMatchObject({
      sourceHref: '/acme/brand/library/assets?type=image&asset=img-1',
      sourceLabel: null,
    });
    expect(JSON.stringify(page)).not.toMatch(/Internal agent workflow/);
  });

  it('opens a visible workflow execution when no asset exists', async () => {
    const { service, prisma } = await setup();
    prisma.notificationInboxItem.findMany.mockResolvedValue([fixture(1)]);
    prisma.workflowExecution.findMany.mockResolvedValue([
      {
        id: 'run-1',
        workflowId: 'workflow-1',
        workflow: {
          label: 'Daily Posts',
          metadata: null,
          brand: { slug: 'brand' },
        },
        ingredients: [],
      },
    ]);
    expect((await service.list('org', 'recipient')).docs[0]).toMatchObject({
      sourceHref: '/acme/brand/automation/workflows/workflow-1?execution=run-1',
      sourceLabel: 'Daily Posts',
    });
  });

  it('loads executions for the actor or workflow owner, including agent runs', async () => {
    const { service, prisma } = await setup();
    prisma.notificationInboxItem.findMany.mockResolvedValue([
      fixture(1, {
        topic: 'agent.status',
        event: {
          sourceId: 'run-1',
          sourceType: 'agent_run',
          eventKey: 'agent-run-failed',
          payload: {},
        },
      }),
    ]);
    await service.list('org', 'recipient');
    expect(prisma.workflowExecution.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: 'org',
          isDeleted: false,
          id: { in: ['run-1'] },
          OR: [
            { userId: 'recipient' },
            {
              workflow: {
                is: {
                  userId: 'recipient',
                  organizationId: 'org',
                  isDeleted: false,
                },
              },
            },
          ],
        }),
      }),
    );
  });

  it('links a completed proactive notification to the currently accessible strategy instead of an unrelated asset brand', async () => {
    const { service, prisma } = await setup();
    prisma.notificationInboxItem.findMany.mockResolvedValue([
      fixture(1, {
        topic: 'agent.status',
        event: {
          sourceId: 'run-1',
          sourceType: 'agent_run',
          eventKey: 'agent-run-completed',
          payload: {
            strategyId: 'strategy',
            sourcePath: '//untrusted.example',
          },
        },
      }),
    ]);
    prisma.agentThreadEvent.findMany.mockResolvedValue([
      {
        runId: 'run-1',
        thread: {
          id: 'thread',
          title: 'Thread',
          agentStrategyId: 'strategy',
          brand: { slug: 'main' },
        },
      },
    ]);
    prisma.workflowExecution.findMany.mockResolvedValue([
      {
        id: 'run-1',
        workflowId: 'workflow',
        workflow: { metadata: null, brand: null },
        ingredients: [
          { id: 'asset', category: 'IMAGE', brand: { slug: 'other' } },
        ],
      },
    ]);
    prisma.agentStrategy.findMany.mockResolvedValue([
      { id: 'strategy', label: 'Daily Agent', brand: { slug: 'main' } },
    ]);
    expect((await service.list('org', 'recipient')).docs[0]).toMatchObject({
      outcome: 'completed',
      sourceLabel: 'Daily Agent',
      sourceHref: '/acme/main/automation/agents/strategy',
      failure: null,
    });
  });
  it.each([false, true])(
    'resolves review event strategy source without treating it as an execution (expired=%s)',
    async (expired) => {
      const { service, prisma } = await setup();
      prisma.notificationInboxItem.findMany.mockResolvedValue([
        fixture(1, {
          topic: 'agent.status',
          event: {
            sourceId: 'strategy',
            sourceType: 'agent_strategy',
            eventKey: expired ? 'agent-review-expired' : 'agent-review-changed',
            payload: { kind: 'agent_review', strategyId: 'strategy' },
          },
        }),
      ]);
      prisma.agentStrategy.findMany.mockResolvedValue([
        { id: 'strategy', label: 'Agent', brand: { slug: 'main' } },
      ]);
      expect((await service.list('org', 'recipient')).docs[0]).toMatchObject({
        outcome: expired ? 'failed' : 'completed',
        sourceHref: '/acme/main/automation/agents/strategy',
      });
      expect(prisma.workflowExecution.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: { in: [] } }),
        }),
      );
      expect(prisma.agentStrategy.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            organizationId: 'org',
            isDeleted: false,
            AND: [
              { OR: [{ userId: 'recipient' }, { id: { in: ['strategy'] } }] },
            ],
          }),
        }),
      );
    },
  );
  it('sends a low-credit agent pause to the top-up page', async () => {
    const { service, prisma } = await setup();
    prisma.notificationInboxItem.findMany.mockResolvedValue([
      fixture(1, {
        topic: 'billing.credits',
        event: {
          sourceId: 'strategy',
          sourceType: 'agent_strategy',
          eventKey: 'agent-paused-low-credits',
          payload: { strategyId: 'strategy' },
        },
      }),
    ]);
    prisma.agentStrategy.findMany.mockResolvedValue([
      { id: 'strategy', label: 'Agent', brand: { slug: 'main' } },
    ]);

    expect((await service.list('org', 'recipient')).docs[0]).toMatchObject({
      sourceHref: '/acme/~/agent?settings=organization%2Fcredits',
    });
  });
  it('does not use a revoked strategy or payload route to reveal its home', async () => {
    const { service, prisma } = await setup();
    prisma.notificationInboxItem.findMany.mockResolvedValue([
      fixture(1, {
        topic: 'agent.status',
        event: {
          sourceId: 'strategy',
          sourceType: 'agent_strategy',
          eventKey: 'agent-review-changed',
          payload: {
            strategyId: 'strategy',
            sourcePath: '/secret/main/automation/agents/strategy',
            summary: 'private summary',
          },
        },
      }),
    ]);
    expect((await service.list('org', 'recipient')).docs[0]).toMatchObject({
      sourceHref: '/acme/~/workspace/activity',
      sourceLabel: null,
    });
  });
  it('links social replies to their thread on an accessible brand', async () => {
    const { service, prisma } = await setup();
    prisma.notificationInboxItem.findMany.mockResolvedValue([
      fixture(1, {
        topic: 'social.reply',
        event: {
          sourceId: 'credential-1',
          sourceType: 'social_credential',
          eventKey: 'social.reply.received',
          payload: {
            version: 2,
            kind: 'social_reply',
            brandId: 'brand-1',
            accountHandle: 'acme',
            replyCount: 3,
            newestConversationId: 'conversation-1',
            conversationIds: ['conversation-1'],
          },
        },
      }),
    ]);
    prisma.brand.findMany.mockResolvedValue([
      { id: 'brand-1', slug: 'acme-brand' },
    ]);

    const page = await service.list('org', 'recipient');

    expect(prisma.brand.findMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['brand-1'] },
        isDeleted: false,
        organizationId: 'org',
      },
      select: { id: true, slug: true },
    });
    expect(page.docs).toEqual([
      expect.objectContaining({
        topic: 'social.reply',
        outcome: 'completed',
        sourceHref:
          '/acme/acme-brand/messages?socialConversation=conversation-1',
        sourceLabel: null,
        failure: null,
        socialReply: { accountHandle: 'acme', replyCount: 3 },
      }),
    ]);
  });
  it('deep-links a version 2 social reply to its newest conversation', async () => {
    const { service, prisma } = await setup();
    prisma.notificationInboxItem.findMany.mockResolvedValue([
      fixture(1, {
        topic: 'social.reply',
        event: {
          sourceId: 'credential-1',
          sourceType: 'social_credential',
          eventKey: 'social.reply.received',
          payload: {
            version: 2,
            kind: 'social_reply',
            brandId: 'brand-1',
            accountHandle: 'acme',
            replyCount: 2,
            newestConversationId: 'conversation/b',
            conversationIds: ['conversation/b', 'conversation-a'],
          },
        },
      }),
    ]);
    prisma.brand.findMany.mockResolvedValue([
      { id: 'brand-1', slug: 'acme-brand' },
    ]);

    const page = await service.list('org', 'recipient');

    expect(page.docs[0]).toEqual(
      expect.objectContaining({
        sourceHref:
          '/acme/acme-brand/messages?socialConversation=conversation%2Fb',
        socialReply: { accountHandle: 'acme', replyCount: 2 },
      }),
    );
  });
  it('links a breakout remix offer to the post to remix on an accessible brand', async () => {
    const { service, prisma } = await setup();
    prisma.notificationInboxItem.findMany.mockResolvedValue([
      fixture(1, {
        topic: 'breakout.remix',
        event: {
          sourceId: 'response-1',
          sourceType: 'breakout_response',
          eventKey: 'breakout-remix-offered',
          payload: {
            version: 1,
            kind: 'breakout_remix_offer',
            brandId: 'brand-1',
            platform: 'twitter',
            responseId: 'response-1',
            postId: 'post/1',
            sourcePostId: null,
          },
        },
      }),
    ]);
    prisma.brand.findMany.mockResolvedValue([
      { id: 'brand-1', slug: 'acme-brand' },
    ]);

    const page = await service.list('org', 'recipient');

    expect(page.docs[0]).toEqual(
      expect.objectContaining({
        topic: 'breakout.remix',
        outcome: 'completed',
        sourceHref: '/acme/acme-brand/analytics/posts?remixPostId=post%2F1',
        sourceLabel: null,
        failure: null,
        action: {
          href: '/acme/acme-brand/analytics/outliers?repurposePostId=post%2F1&repurposeFrom=twitter&repurposeTo=linkedin',
          kind: 'repurpose',
          platform: 'linkedin',
        },
      }),
    );
  });
  it('offers no LinkedIn repurpose for a breakout that is already on LinkedIn', async () => {
    const { service, prisma } = await setup();
    prisma.notificationInboxItem.findMany.mockResolvedValue([
      fixture(1, {
        topic: 'breakout.remix',
        event: {
          sourceId: 'response-3',
          sourceType: 'breakout_response',
          eventKey: 'breakout-remix-offered',
          payload: {
            version: 1,
            kind: 'breakout_remix_offer',
            brandId: 'brand-1',
            platform: 'linkedin',
            responseId: 'response-3',
            postId: 'post-3',
            sourcePostId: null,
          },
        },
      }),
    ]);
    prisma.brand.findMany.mockResolvedValue([
      { id: 'brand-1', slug: 'acme-brand' },
    ]);

    const [item] = (await service.list('org', 'recipient')).docs;

    expect(item.sourceHref).toBe(
      '/acme/acme-brand/analytics/posts?remixPostId=post-3',
    );
    expect(item).toHaveProperty('action', null);
  });
  it('links a settled digital twin to the twin page on an accessible brand', async () => {
    const { service, prisma } = await setup();
    prisma.notificationInboxItem.findMany.mockResolvedValue([
      fixture(1, {
        topic: 'generation.status',
        event: {
          sourceId: 'twin-1',
          sourceType: 'avatar_twin',
          eventKey: 'avatar-twin-training-completed',
          payload: {
            version: 1,
            kind: 'avatar_twin',
            brandId: 'brand-1',
            status: 'ready',
            twinId: 'twin-1',
          },
        },
      }),
    ]);
    prisma.brand.findMany.mockResolvedValue([
      { id: 'brand-1', slug: 'acme-brand' },
    ]);

    expect((await service.list('org', 'recipient')).docs[0]).toEqual(
      expect.objectContaining({
        outcome: 'completed',
        severity: 'success',
        sourceHref: '/acme/acme-brand/library/avatars/twin?twinId=twin-1',
        topic: 'generation.status',
      }),
    );

    prisma.brand.findMany.mockResolvedValue([]);

    expect((await service.list('org', 'recipient')).docs[0].sourceHref).toBe(
      null,
    );
  });
  it('links a native-account breakout offer by its source post and hides the link on an unreachable brand', async () => {
    const { service, prisma } = await setup();
    prisma.notificationInboxItem.findMany.mockResolvedValue([
      fixture(1, {
        topic: 'breakout.remix',
        event: {
          sourceId: 'response-2',
          sourceType: 'breakout_response',
          eventKey: 'breakout-remix-offered',
          payload: {
            version: 1,
            kind: 'breakout_remix_offer',
            brandId: 'brand-2',
            platform: 'twitter',
            responseId: 'response-2',
            postId: null,
            sourcePostId: 'source-1',
          },
        },
      }),
    ]);
    prisma.brand.findMany.mockResolvedValue([]);

    const [hidden] = (await service.list('org', 'recipient')).docs;
    expect(hidden.sourceHref).toBe(null);
    expect(hidden).toHaveProperty('action', null);

    prisma.brand.findMany.mockResolvedValue([
      { id: 'brand-2', slug: 'second' },
    ]);

    const [linked] = (await service.list('org', 'recipient')).docs;
    expect(linked.sourceHref).toBe(
      '/acme/second/analytics/posts?remixSourcePostId=source-1',
    );
    expect(linked).toHaveProperty('action', {
      href: '/acme/second/analytics/outliers?repurposeSourcePostId=source-1&repurposeFrom=twitter&repurposeTo=linkedin',
      kind: 'repurpose',
      platform: 'linkedin',
    });
  });
  it('does not render a payload without the social reply shape as a reply', async () => {
    const { service, prisma } = await setup();
    prisma.notificationInboxItem.findMany.mockResolvedValue([
      fixture(1, {
        topic: 'social.reply',
        event: {
          sourceId: 'credential-1',
          sourceType: 'social_credential',
          eventKey: 'social.reply.received',
          payload: {
            kind: 'social_reply',
            brandId: 'brand-1',
            accountHandle: 'acme',
            replyCount: 3,
          },
        },
      }),
    ]);
    prisma.brand.findMany.mockResolvedValue([
      { id: 'brand-1', slug: 'acme-brand' },
    ]);

    const page = await service.list('org', 'recipient');

    expect(page.docs[0]).not.toHaveProperty('socialReply');
  });
  it('does not link a social reply for a brand the member is not assigned to', async () => {
    const { service, prisma } = await setup();
    prisma.member.findFirst.mockResolvedValue({
      ...member,
      role: { key: 'member' },
      brands: [{ id: 'brand-other' }],
    });
    prisma.notificationInboxItem.findMany.mockResolvedValue([
      fixture(1, {
        topic: 'social.reply',
        event: {
          sourceId: 'credential-1',
          sourceType: 'social_credential',
          eventKey: 'social.reply.received',
          payload: {
            version: 2,
            kind: 'social_reply',
            brandId: 'brand-1',
            accountHandle: null,
            replyCount: 1,
            newestConversationId: 'conversation-1',
            conversationIds: ['conversation-1'],
          },
        },
      }),
    ]);

    const page = await service.list('org', 'recipient');

    expect(prisma.brand.findMany).not.toHaveBeenCalled();
    expect(page.docs[0]).toEqual(
      expect.objectContaining({
        sourceHref: null,
        socialReply: { accountHandle: null, replyCount: 1 },
      }),
    );
  });
  it('opens no brand to a hosted member with none assigned, keeping brandless work', async () => {
    const { service, prisma } = await setup();
    prisma.member.findFirst.mockResolvedValue({
      ...member,
      role: { key: 'member' },
      brands: [],
    });
    prisma.notificationInboxItem.findMany.mockResolvedValue([
      fixture(1),
      fixture(2, {
        topic: 'social.reply',
        event: {
          sourceId: 'credential-1',
          sourceType: 'social_credential',
          eventKey: 'social.reply.received',
          payload: {
            version: 2,
            kind: 'social_reply',
            brandId: 'brand-1',
            accountHandle: null,
            replyCount: 1,
            newestConversationId: 'conversation-1',
            conversationIds: ['conversation-1'],
          },
        },
      }),
    ]);

    runtime.cloud = true;
    try {
      await service.list('org', 'recipient');
    } finally {
      runtime.cloud = false;
    }

    expect(prisma.brand.findMany).not.toHaveBeenCalled();
    const where = prisma.workflowExecution.findMany.mock.calls[0]?.[0].where;
    expect(where.workflow.is.OR).toEqual([
      { brandId: null },
      {
        brand: {
          is: { organizationId: 'org', isDeleted: false, id: { in: [] } },
        },
      },
    ]);
  });

  it('writes only unread owned rows and propagates failed mutations', async () => {
    const { service, prisma } = await setup();
    await service.markRead('org', 'recipient', ['item-1']);
    expect(prisma.notificationInboxItem.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        organizationId: 'org',
        userId: 'recipient',
        readAt: null,
        id: { in: ['item-1'] },
      }),
      data: { readAt: expect.any(Date) },
    });
    prisma.notificationInboxItem.updateMany.mockRejectedValue(
      new Error('database unavailable'),
    );
    await expect(service.markRead('org', 'recipient', null)).rejects.toThrow(
      'database unavailable',
    );
  });

  describe('tool approval alerts', () => {
    const approvalItem = (id: string, readAt: Date | null = null) =>
      fixture(1, {
        id,
        topic: 'approval.requests',
        readAt,
        activity: {
          action: null,
          brandId: null,
          createdAt: new Date('2026-09-05T10:00:00.000Z'),
          data: { key: 'activity.approval.requested', value: 'generate' },
          entityId: 'apr-1',
          entityModel: 'McpApproval',
          id: 'activity-1',
          isDeleted: false,
          organizationId: 'org',
        },
        event: {
          sourceId: 'apr-1',
          sourceType: 'mcp_approval',
          eventKey: 'activity.approval.requested',
          payload: {},
        },
      });
    const approval = (overrides = {}) => ({
      arguments: { type: 'image', brandId: 'brand-1' },
      id: 'apr-1',
      status: 'PENDING',
      toolName: 'generate',
      ...overrides,
    });

    it('opens the pending approval in its brand approvals queue', async () => {
      const { service, prisma } = await setup();
      prisma.notificationInboxItem.findMany.mockResolvedValue([
        approvalItem('item-1'),
      ]);
      prisma.mcpApproval.findMany.mockResolvedValue([approval()]);
      prisma.brand.findMany.mockResolvedValue([
        { id: 'brand-1', slug: 'main' },
      ]);
      const [doc] = (await service.list('org', 'recipient')).docs;
      expect(doc.sourceHref).toBe(
        '/acme/main/publishing/approvals?approval=mcp_approval%3Aapr-1',
      );
      expect(doc.activity?.value).toBe('Generate image');
      expect(doc.activity?.value).not.toBe('generate');
      expect(prisma.mcpApproval.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            organizationId: 'org',
            isDeleted: false,
            userId: 'recipient',
          }),
        }),
      );
    });

    it('opens a brandless approval in the organization approvals queue', async () => {
      const { service, prisma } = await setup();
      prisma.notificationInboxItem.findMany.mockResolvedValue([
        approvalItem('item-1'),
      ]);
      prisma.mcpApproval.findMany.mockResolvedValue([
        approval({ arguments: { type: 'video' } }),
      ]);
      expect((await service.list('org', 'recipient')).docs[0].sourceHref).toBe(
        '/acme/~/publishing/approvals?approval=mcp_approval%3Aapr-1',
      );
    });

    it('leaves no link for a brand the member cannot open or a decided approval', async () => {
      const { service, prisma } = await setup();
      prisma.notificationInboxItem.findMany.mockResolvedValue([
        approvalItem('item-1'),
      ]);
      prisma.mcpApproval.findMany.mockResolvedValue([approval()]);
      expect((await service.list('org', 'recipient')).docs[0].sourceHref).toBe(
        null,
      );
      prisma.brand.findMany.mockResolvedValue([
        { id: 'brand-1', slug: 'main' },
      ]);
      prisma.mcpApproval.findMany.mockResolvedValue([
        approval({ status: 'APPROVED' }),
      ]);
      expect((await service.list('org', 'recipient')).docs[0].sourceHref).toBe(
        null,
      );
    });

    it('marks alerts read once their approval is decided or gone', async () => {
      const { service, prisma } = await setup();
      prisma.notificationInboxItem.findMany.mockResolvedValue([
        {
          id: 'pending-alert',
          event: { sourceId: 'apr-pending', sourceType: 'mcp_approval' },
        },
        {
          id: 'decided-alert',
          event: { sourceId: 'apr-decided', sourceType: 'mcp_approval' },
        },
        {
          id: 'gone-alert',
          event: { sourceId: 'apr-gone', sourceType: 'mcp_approval' },
        },
      ]);
      prisma.mcpApproval.findMany.mockResolvedValue([{ id: 'apr-pending' }]);
      await service.count('org', 'recipient');
      expect(prisma.mcpApproval.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            organizationId: 'org',
            isDeleted: false,
            status: 'PENDING',
            id: { in: ['apr-pending', 'apr-decided', 'apr-gone'] },
          }),
        }),
      );
      expect(prisma.notificationInboxItem.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({
          organizationId: 'org',
          userId: 'recipient',
          readAt: null,
          id: { in: ['decided-alert', 'gone-alert'] },
        }),
        data: { readAt: expect.any(Date) },
      });
    });

    it('keeps alerts unread while their approval still waits', async () => {
      const { service, prisma } = await setup();
      prisma.notificationInboxItem.findMany.mockResolvedValue([
        {
          id: 'pending-alert',
          event: { sourceId: 'apr-pending', sourceType: 'mcp_approval' },
        },
      ]);
      prisma.mcpApproval.findMany.mockResolvedValue([{ id: 'apr-pending' }]);
      await service.count('org', 'recipient');
      expect(prisma.notificationInboxItem.updateMany).not.toHaveBeenCalled();
    });
  });

  it('links a refusal to its post only in a visible brand', async () => {
    const { service, prisma } = await setup();
    prisma.notificationInboxItem.findMany.mockResolvedValue([
      fixture(1, {
        topic: 'publishing.status',
        event: {
          sourceId: 'activity-1',
          sourceType: 'activity',
          eventKey: 'content-publish-failed',
          payload: {
            kind: 'alert_email',
            event: 'post_failed',
            postId: 'p1',
            brandId: 'brand-1',
            version: 1,
            label: 'Launch',
            headline: 'This post won’t go out on X',
            summary: 'Needs approval.',
          },
        },
      }),
    ]);
    prisma.brand.findMany
      .mockResolvedValueOnce([{ id: 'brand-1', slug: 'main' }])
      .mockResolvedValueOnce([]);
    expect((await service.list('org', 'recipient')).docs[0]).toMatchObject({
      sourceHref: '/acme/main/publishing/posts/p1',
      failure: {
        title: 'This post won’t go out on X',
        summary: 'Needs approval.',
      },
    });
    expect(
      (await service.list('org', 'recipient')).docs[0].sourceHref,
    ).toBeNull();
  });

  it('opens the post the free check found something in', async () => {
    const { service, prisma } = await setup();
    prisma.notificationInboxItem.findMany.mockResolvedValue([
      fixture(1, {
        event: {
          eventKey: 'post-check-found',
          payload: {
            brandId: 'brand-1',
            kind: 'post_check',
            postId: 'post-7',
            version: 1,
          },
          sourceId: 'post-7',
          sourceType: 'post',
        },
        topic: 'publishing.status',
      }),
    ]);
    prisma.brand.findMany
      .mockResolvedValueOnce([{ id: 'brand-1', slug: 'main' }])
      .mockResolvedValueOnce([]);
    expect((await service.list('org', 'recipient')).docs[0].sourceHref).toBe(
      '/acme/main/publishing/posts/post-7',
    );
    // A member who lost the brand gets no link into it.
    expect(
      (await service.list('org', 'recipient')).docs[0].sourceHref,
    ).toBeNull();
  });

  describe('drafts ready alerts', () => {
    const draftsReadyItem = (
      id: string,
      payload: Record<string, unknown> = {
        brandId: 'brand-1',
        draftCount: 3,
        kind: 'drafts_ready',
        turboRunId: 'run-42',
        version: 1,
      },
    ) =>
      fixture(1, {
        id,
        topic: 'publishing.drafts_ready',
        event: {
          sourceId: 'brand-1',
          sourceType: 'brand_drafts_ready',
          eventKey: 'drafts-ready-for-review',
          payload,
        },
      });

    it('links publishing.drafts_ready items to the brand approvals queue', async () => {
      const { service, prisma } = await setup();
      prisma.notificationInboxItem.findMany.mockResolvedValue([
        draftsReadyItem('item-1'),
      ]);
      prisma.brand.findMany.mockResolvedValue([
        { id: 'brand-1', slug: 'main' },
      ]);

      const [doc] = (await service.list('org', 'recipient')).docs;
      expect(doc.topic).toBe('publishing.drafts_ready');
      expect(doc.outcome).toBe('completed');
      expect(doc.severity).toBe('info');
      expect(doc.sourceHref).toBe('/acme/main/publishing/approvals/run-42');
    });

    it('omits sourceHref when the member cannot access the brand', async () => {
      const { service, prisma } = await setup();
      prisma.notificationInboxItem.findMany.mockResolvedValue([
        draftsReadyItem('item-1'),
      ]);

      const [doc] = (await service.list('org', 'recipient')).docs;
      expect(doc.sourceHref).toBeNull();
    });
  });

  describe.each(OUTSIDE_CALLERS)('for %s', (_name, caller) => {
    it('leaves YouTube alerts out and keeps the page moving', async () => {
      const { service, prisma } = await setup();
      const tables = {
        breakoutResponse: { findMany: vi.fn().mockResolvedValue([]) },
        credential: {
          findMany: vi
            .fn()
            .mockResolvedValue([{ id: 'channel', platform: 'YOUTUBE' }]),
        },
        post: {
          findMany: vi.fn().mockResolvedValue([
            { credential: null, id: 'video', platform: 'youtube' },
            { credential: null, id: 'tweet', platform: 'twitter' },
          ]),
        },
        socialConversation: {
          findMany: vi.fn().mockResolvedValue([
            { id: 'yt-comments', platform: 'youtube' },
            { id: 'x-replies', platform: 'twitter' },
          ]),
        },
      };
      Object.assign(prisma, tables);
      const about = (entityModel: string, entityId: string, value = '') => ({
        activity: {
          data: { value },
          entityId,
          entityModel,
          organizationId: 'org',
        },
      });
      const replies = (newestConversationId: string) => ({
        event: {
          eventKey: 'social-reply',
          payload: {
            accountHandle: 'acme',
            brandId: 'brand',
            kind: 'social_reply',
            newestConversationId,
            replyCount: 1,
            version: 2,
          },
          sourceId: newestConversationId,
          sourceType: 'social_conversation',
        },
        topic: SOCIAL_REPLY_NOTIFICATION_TOPIC,
      });
      prisma.notificationInboxItem.findMany.mockResolvedValue([
        fixture(0, about('Post', 'video')),
        fixture(1, about('Post', 'tweet')),
        fixture(2, about('Credential', 'channel')),
        fixture(
          3,
          about('Post', 'gone', 'Published to YouTube: https://youtu.be/1'),
        ),
        fixture(4, replies('yt-comments')),
        fixture(5, replies('x-replies')),
        ...Array.from({ length: 25 }, (_, i) => fixture(6 + i)),
      ]);

      const page = await runWithActionOrigin(caller, () =>
        service.list('org', 'recipient'),
      );

      const ids = page.docs.map(({ id }) => id);
      expect(ids).toHaveLength(26);
      expect(ids.slice(0, 3)).toEqual(['item-1', 'item-5', 'item-6']);
      expect(page.nextCursor).toBe('2026-09-05T10:00:00.000Z|item-29');
    });
  });
});

import { AgentWakeDeliveryError } from '@api/services/notifications/agent-wake/agent-wake-delivery.error';
import type { AgentWakeDeliveryService } from '@api/services/notifications/agent-wake/agent-wake-delivery.service';
import {
  ChannelDeliveryError,
  EmailDeliveryError,
} from '@api/services/notifications/notifications.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { formatAgentError } from '@genfeedai/agent/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  APP_URL,
  BRAND,
  createNotificationWorld,
  ORG,
  OTHER_ORG,
  USER,
  workflowPayload,
} from './workflow-notification.world.testing';

vi.unmock('@genfeedai/prisma');

const runtime = vi.hoisted(() => ({ cloud: false }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => runtime.cloud,
}));

const NOW = new Date('2026-05-10T12:00:00.000Z');
const minutesAgo = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000);

let h: ReturnType<typeof createNotificationWorld>;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  runtime.cloud = false;
  h = createNotificationWorld();
});
afterEach(() => vi.useRealTimers());

const deliver = () => h.service.deliver('delivery-1');
const allow = (topic: string, isEnabled = true, channel = 'email') =>
  h.insert('notificationPreference', {
    channel,
    id: `preference-${topic}-${channel}`,
    isEnabled,
    topic,
    userId: USER,
  });
const skippedFor = (reason: string) => ({
  lastError: reason,
  skippedAt: NOW,
  status: 'skipped',
});
const failedFor = (reason: string) => ({
  lastError: reason,
  status: 'failed',
});

/** A workflow email the member asked for. */
function addWorkflowEmail(delivery: Row = {}, payload: Row = {}) {
  allow('workflow.status');
  h.addDelivery(delivery, { payload: workflowPayload(payload) });
}

describe('workflow status email', () => {
  it('sends the email and records the id the provider gave it', async () => {
    addWorkflowEmail();

    await deliver();

    expect(h.emails).toMatchObject([
      {
        idempotencyKey: 'key-1',
        subject: 'Workflow completed: Daily Posts',
        text: 'Your workflow Daily Posts completed successfully.',
        to: 'member@example.com',
      },
    ]);
    expect(h.delivery()).toMatchObject({
      attemptCount: 1,
      deliveredAt: NOW,
      lockedAt: null,
      providerMessageId: 'email-1',
      status: 'delivered',
    });
  });

  it('shows the error of a failed run, escaped in the HTML', async () => {
    addWorkflowEmail(
      {},
      {
        error: 'secret raw error',
        failure: formatAgentError('insufficient credits'),
        status: 'failed',
        workflowLabel: '<Daily>',
      },
    );

    await deliver();

    expect(h.emails[0]).toMatchObject({
      subject: 'Workflow failed: <Daily>',
      text: 'Your workflow <Daily> failed: secret raw error',
    });
    expect(h.emails[0]?.html).toMatch(
      /&lt;Daily&gt;[\s\S]*Failed: secret raw error/,
    );
  });

  it('names the retired model and the next step when there is no raw error', async () => {
    addWorkflowEmail(
      {},
      {
        failure: formatAgentError(
          'The model Old Flux was retired. Pick a new model, then run it again.',
        ),
        status: 'failed',
      },
    );

    await deliver();

    expect(h.emails[0]?.text).toContain(
      'The model Old Flux was retired, so this run stopped before it started.',
    );
    expect(h.emails[0]?.text).toContain(
      'Pick a new model for this agent, workflow or default',
    );
  });

  it.each<[string, () => void]>([
    ['never asked for it', () => undefined],
    ['turned it off', () => allow('workflow.status', false)],
    [
      'has no email address',
      () => {
        allow('workflow.status');
        h.find('user', USER).email = null;
      },
    ],
    [
      'was deleted',
      () => {
        allow('workflow.status');
        h.find('user', USER).isDeleted = true;
      },
    ],
  ])('skips a member who %s', async (_case, arrange) => {
    arrange();
    h.addDelivery();

    await deliver();

    expect(h.emails).toEqual([]);
    expect(h.delivery()).toMatchObject(
      skippedFor('recipient_disabled_or_unavailable'),
    );
  });

  it.each<[string, Row, Row]>([
    ['an agent run on the workflow topic', {}, { sourceType: 'agent_run' }],
    ['a topic with no email of its own', { topic: 'trends.summary' }, {}],
    ['a channel it cannot render', { channel: 'telegram' }, {}],
  ])('fails %s for good', async (_case, delivery, event) => {
    allow('workflow.status');
    h.addDelivery(delivery, event);

    await deliver();

    expect(h.emails).toEqual([]);
    expect(h.delivery()).toMatchObject(
      failedFor('Invalid notification source or topic'),
    );
  });

  it('fails an event it cannot read', async () => {
    allow('workflow.status');
    h.addDelivery({}, { payload: { version: 2 } });

    await deliver();

    expect(h.delivery()).toMatchObject(
      failedFor('Invalid workflow notification payload'),
    );
  });

  it.each<[string, Row, string]>([
    ['recipient', { userId: null }, 'Delivery has no recipient'],
    [
      'organization',
      { organizationId: null },
      'User delivery has no organization',
    ],
  ])('fails a user delivery without %s', async (_case, delivery, reason) => {
    h.addDelivery(delivery);

    await deliver();

    expect(h.emails).toEqual([]);
    expect(h.delivery()).toMatchObject(failedFor(reason));
  });
});

describe('retries and the lease', () => {
  it('tries again later, further out each time', async () => {
    addWorkflowEmail({ attemptCount: 1 });
    h.outside.emailError = new EmailDeliveryError(true, 502);

    await deliver();

    expect(h.delivery()).toMatchObject({
      attemptCount: 2,
      lastError: 'Email delivery failed (status 502)',
      lockedAt: null,
      nextAttemptAt: new Date(NOW.getTime() + 120_000),
      status: 'retry_pending',
    });
  });

  it('gives up after the fifth attempt', async () => {
    addWorkflowEmail({ attemptCount: 4 });
    h.outside.emailError = new EmailDeliveryError(true, 503);

    await deliver();

    expect(h.delivery()).toMatchObject({ attemptCount: 5, status: 'failed' });
  });

  it('does not retry what the provider refused for good', async () => {
    addWorkflowEmail();
    h.outside.emailError = new EmailDeliveryError(false, 422);

    await deliver();

    expect(h.delivery()).toMatchObject(
      failedFor('Email delivery failed (status 422)'),
    );
    expect(h.delivery().nextAttemptAt).toEqual(new Date(NOW.getTime() - 1000));
  });

  it('does not send again after interrupted attempts used up the limit', async () => {
    addWorkflowEmail({
      attemptCount: 5,
      lockedAt: minutesAgo(11),
      status: 'processing',
    });

    await deliver();

    expect(h.emails).toEqual([]);
    expect(h.delivery()).toMatchObject(
      failedFor('Retry limit exceeded after interrupted delivery'),
    );
  });

  it('sends once when the same job runs twice', async () => {
    addWorkflowEmail();

    await Promise.all([deliver(), deliver()]);
    await deliver();

    expect(h.emails).toHaveLength(1);
  });

  it.each<[string, Row]>([
    ['another worker holds', { lockedAt: minutesAgo(9), status: 'processing' }],
    ['not yet due', { nextAttemptAt: new Date(NOW.getTime() + 1000) }],
    ['deleted', { isDeleted: true }],
    ['already failed', { status: 'failed' }],
  ])('leaves a delivery %s alone', async (_case, delivery) => {
    addWorkflowEmail(delivery);
    const before = { ...h.delivery() };

    await deliver();

    expect(h.emails).toEqual([]);
    expect(h.delivery()).toEqual(before);
  });

  it('takes over a delivery whose lease ran out', async () => {
    addWorkflowEmail({ lockedAt: minutesAgo(10), status: 'processing' });

    await deliver();

    expect(h.delivery()).toMatchObject({ status: 'delivered' });
  });

  it('queues every due delivery, oldest first, past one that will not queue', async () => {
    const rows: [string, Row][] = [
      ['newer', { nextAttemptAt: minutesAgo(1), status: 'retry_pending' }],
      ['refused', { nextAttemptAt: minutesAgo(5) }],
      ['oldest', { nextAttemptAt: minutesAgo(9) }],
      ['stale', { lockedAt: minutesAgo(20), status: 'processing' }],
      ['held', { lockedAt: minutesAgo(1), status: 'processing' }],
      ['later', { nextAttemptAt: new Date(NOW.getTime() + 60_000) }],
      ['sent', { status: 'delivered' }],
      ['gone', { isDeleted: true }],
    ];
    for (const [id, row] of rows) h.addDelivery(row, {}, id);
    h.outside.queueRefuses.add('refused');

    await expect(h.service.recoverDueDeliveries()).resolves.toBe(3);

    expect(h.queued).toEqual(['oldest', 'newer', 'stale']);
    expect(h.logger.error.mock.calls.map(([, , details]) => details)).toEqual([
      expect.objectContaining({ deliveryId: 'refused' }),
    ]);
  });
});

const completion = {
  executionId: 'run',
  failure: null,
  sourcePath: '/acme/main/automation/agents/strategy',
  status: 'completed',
  strategyId: 'strategy',
  summary: '3 drafts <ready>',
  version: 1,
  workflowId: 'workflow',
  workflowLabel: 'Agent <safe>',
};

/** A finished agent run for a strategy of the member, on the brand. */
function addAgentEmail(payload: Row = {}, event: Row = {}) {
  allow('agent.status');
  h.insert('agentStrategy', {
    brandId: BRAND,
    id: 'strategy',
    organizationId: ORG,
    userId: USER,
  });
  h.addDelivery(
    { topic: 'agent.status' },
    {
      payload: { ...completion, ...payload },
      sourceId: 'run',
      sourceType: 'agent_run',
      ...event,
    },
  );
}

describe('agent run email', () => {
  it('reports the finished run with a link into the app', async () => {
    addAgentEmail();

    await deliver();

    expect(h.emails[0]).toMatchObject({
      subject: 'Agent run completed: Agent <safe>',
    });
    expect(h.emails[0]?.html).toContain('3 drafts &lt;ready&gt;');
    expect(h.emails[0]?.text).toContain(
      `${APP_URL}/acme/main/automation/agents/strategy`,
    );
  });

  it('explains a failed run without the raw error', async () => {
    addAgentEmail({
      error: 'secret raw error',
      failure: formatAgentError('insufficient credits'),
      status: 'failed',
    });

    await deliver();

    expect(h.emails[0]?.subject).toBe('Agent run failed: Agent <safe>');
    expect(h.emails[0]?.text).toContain('Not enough usage left');
    expect(h.emails[0]?.text).not.toContain('secret');
  });

  it('fails a failed run that was never classified', async () => {
    addAgentEmail({ error: 'secret raw error', status: 'failed' });

    await deliver();

    expect(h.emails).toEqual([]);
    expect(h.delivery()).toMatchObject(
      failedFor('Invalid workflow notification payload'),
    );
  });

  it.each([
    '//evil.example/path',
    '/\n/evil.example/path',
    '/\\evil.example/path',
  ])(
    'does not link to an outside or control-character path: %j',
    async (sourcePath) => {
      addAgentEmail({ sourcePath });

      await deliver();

      expect(h.emails).toHaveLength(1);
      expect(h.emails[0]?.html).not.toContain('evil.example');
      expect(h.emails[0]?.text).not.toContain('evil.example');
    },
  );

  it('skips a member who turned agent reports off', async () => {
    addAgentEmail();
    h.find(
      'notificationPreference',
      'preference-agent.status-email',
    ).isEnabled = false;

    await deliver();

    expect(h.emails).toEqual([]);
  });

  const revoked = 'recipient_membership_or_agent_access_revoked';
  it.each<[string, () => void]>([
    [
      'left the organization',
      () => {
        h.find('member', 'member-1').isDeleted = true;
      },
    ],
    [
      'was deactivated',
      () => {
        h.find('member', 'member-1').isActive = false;
      },
    ],
    [
      'belongs to a deleted organization',
      () => {
        h.find('organization', ORG).isDeleted = true;
      },
    ],
    [
      'no longer owns the agent',
      () => {
        h.find('agentStrategy', 'strategy').userId = 'someone-else';
      },
    ],
    [
      'names an agent of another organization',
      () => {
        h.find('agentStrategy', 'strategy').organizationId = OTHER_ORG;
      },
    ],
    [
      'names a deleted agent',
      () => {
        h.find('agentStrategy', 'strategy').isDeleted = true;
      },
    ],
    [
      'names an agent of a deleted brand',
      () => {
        h.find('brand', BRAND).isDeleted = true;
      },
    ],
    [
      'names an agent of a brand moved elsewhere',
      () => {
        h.find('brand', BRAND).organizationId = OTHER_ORG;
      },
    ],
  ])('skips a member who %s', async (_case, revoke) => {
    addAgentEmail();
    revoke();

    await deliver();

    expect(h.emails).toEqual([]);
    expect(h.delivery()).toMatchObject(skippedFor(revoked));
  });

  it('needs only the membership when the run names no agent', async () => {
    addAgentEmail({ strategyId: undefined });
    h.find('agentStrategy', 'strategy').isDeleted = true;

    await deliver();

    expect(h.emails).toHaveLength(1);
  });

  it.each<[string, string, string, boolean, boolean]>([
    ['owner', 'assigned to another brand', 'other', false, true],
    ['admin', 'assigned to another brand', 'other', false, true],
    ['owner', 'assigned nowhere', 'none', true, true],
    ['admin', 'assigned nowhere', 'none', true, true],
    ['member', 'assigned nowhere, self-hosted', 'none', false, true],
    ['member', 'assigned nowhere, hosted', 'none', true, false],
    ['member', 'assigned to the brand', 'brand', true, true],
    ['member', 'assigned to another brand', 'other', false, false],
    ['member', 'assigned to a deleted brand', 'deleted', false, true],
    ['member', 'assigned in another organization', 'foreign', false, true],
  ])(
    'reaches a %s %s as their brand access allows',
    async (roleId, _case, assignment, isCloud, isSent) => {
      runtime.cloud = isCloud;
      h.insert('brand', { id: 'other', organizationId: ORG });
      h.insert('brand', {
        id: 'deleted',
        isDeleted: true,
        organizationId: ORG,
      });
      h.insert('brand', { id: 'foreign', organizationId: OTHER_ORG });
      Object.assign(h.find('member', 'member-1'), {
        assignedBrandId:
          assignment === 'none'
            ? null
            : assignment === 'brand'
              ? BRAND
              : assignment,
        roleId,
      });
      addAgentEmail();

      await deliver();

      expect(h.delivery().status).toBe(isSent ? 'delivered' : 'skipped');
      expect(h.emails).toHaveLength(isSent ? 1 : 0);
    },
  );

  it('reaches a hosted member with no brand for an agent without one', async () => {
    runtime.cloud = true;
    h.find('member', 'member-1').roleId = 'member';
    addAgentEmail();
    h.find('agentStrategy', 'strategy').brandId = null;

    await deliver();

    expect(h.emails).toHaveLength(1);
  });

  const review = (expired: boolean): Row => ({
    approvalStreak: 5,
    autoPublishEnabled: !expired,
    expired,
    kind: 'agent_review',
    platform: 'linkedin',
    postId: 'post',
    sourcePath: '/acme/main/automation/agents/strategy',
    strategyId: 'strategy',
    strategyLabel: 'Daily agent',
    summary: expired
      ? 'Draft expired without publishing.'
      : 'Auto-publishing enabled.',
    version: 1,
  });
  const reviewEvent = (expired: boolean): Row => ({
    eventKey: expired ? 'agent-review-expired' : 'agent-review-changed',
    sourceId: 'strategy',
    sourceType: 'agent_strategy',
  });

  it.each([false, true])(
    'reports a review change to a member who does not own the agent (expired=%s)',
    async (expired) => {
      addAgentEmail(review(expired), reviewEvent(expired));
      h.find('agentStrategy', 'strategy').userId = 'someone-else';

      await deliver();

      expect(h.emails[0]?.subject).toBe(
        `${expired ? 'Agent review expired' : 'Agent review updated'}: Daily agent`,
      );
      expect(h.emails[0]?.text).toContain(review(expired).summary);
      expect(h.emails[0]?.text).toContain(`${APP_URL}/acme/main/automation`);
    },
  );

  it.each<[string, Row]>([
    ['in a run envelope', { ...reviewEvent(false), sourceType: 'agent_run' }],
    ['for another agent', { ...reviewEvent(false), sourceId: 'another' }],
    [
      'under the wrong event',
      { ...reviewEvent(false), eventKey: 'agent-review-expired' },
    ],
  ])('fails a review change %s', async (_case, event) => {
    addAgentEmail(review(false), event);

    await deliver();

    expect(h.emails).toEqual([]);
    expect(h.delivery()).toMatchObject(
      failedFor('Invalid workflow notification payload'),
    );
  });
});

describe('agent report in a chat', () => {
  function addReport(channel: string, config?: Row) {
    h.find('user', USER).email = null;
    h.insert('agentStrategy', {
      brandId: BRAND,
      id: 'strategy',
      organizationId: ORG,
    });
    h.insert('orgIntegration', {
      config: config ?? {
        agentReportBindings: [
          {
            brandId: BRAND,
            channelId: 'chat-42',
            enabled: true,
            userId: USER,
          },
        ],
      },
      encryptedToken: 'sealed:bot-token',
      id: 'integration',
      organizationId: ORG,
      platform: channel.toUpperCase(),
      status: 'ACTIVE',
    });
    h.addDelivery(
      { channel, topic: 'agent.status' },
      {
        payload: { strategyId: 'strategy', summary: 'Two drafts ready.' },
        sourceType: 'agent_run',
      },
    );
  }

  it.each([
    ['telegram', 'https://api.telegram.org/botbot-token/sendMessage', '7'],
    [
      'discord',
      'https://discord.com/api/v10/channels/chat-42/messages',
      'chat-1',
    ],
  ])(
    'goes to the %s chat the member opted into, with no email address needed',
    async (channel, url, providerMessageId) => {
      addReport(channel);

      await deliver();

      expect(h.chatPosts.map((post) => post.url)).toEqual([url]);
      expect(JSON.stringify(h.chatPosts[0]?.body)).toContain(
        'Two drafts ready.',
      );
      expect(h.emails).toEqual([]);
      expect(h.delivery()).toMatchObject({
        providerMessageId,
        status: 'delivered',
      });
    },
  );

  it('is skipped when the member did not opt the chat in', async () => {
    addReport('telegram', {});

    await deliver();

    expect(h.chatPosts).toEqual([]);
    expect(h.delivery()).toMatchObject(
      skippedFor('agent_report_channel_not_opted_in'),
    );
  });

  it('is not posted for a deleted member', async () => {
    addReport('telegram');
    h.find('user', USER).isDeleted = true;

    await deliver();

    expect(h.chatPosts).toEqual([]);
    expect(h.delivery()).toMatchObject(skippedFor('recipient_unavailable'));
  });

  it('is retried when the chat provider fails', async () => {
    addReport('discord');
    h.outside.chatFails = true;

    await deliver();

    expect(h.delivery()).toMatchObject({
      lastError: 'Agent report provider request failed',
      status: 'retry_pending',
    });
  });

  it('can be sent on request, and answers with the stored outcome', async () => {
    addReport('telegram', {});

    await expect(
      h.service.deliverAgentReport(ORG, 'delivery-1', 'telegram'),
    ).resolves.toEqual({ deliveryId: 'delivery-1', status: 'skipped' });
  });

  it.each<[string, string, string, () => void]>([
    ['another organization', OTHER_ORG, 'telegram', () => undefined],
    ['another channel', ORG, 'discord', () => undefined],
    [
      'a delivery filed under another organization',
      ORG,
      'telegram',
      () => {
        h.delivery().organizationId = OTHER_ORG;
      },
    ],
    [
      'a deleted delivery',
      ORG,
      'telegram',
      () => {
        h.delivery().isDeleted = true;
      },
    ],
    [
      'an event of another organization',
      ORG,
      'telegram',
      () => {
        h.find('notificationEvent', 'event-of-delivery-1').organizationId =
          OTHER_ORG;
      },
    ],
    [
      'a delivery that is no agent report',
      ORG,
      'telegram',
      () => {
        h.delivery().topic = 'workflow.status';
      },
    ],
  ])(
    'cannot be sent on request for %s',
    async (_case, organizationId, channel, arrange) => {
      addReport('telegram');
      arrange();

      await expect(
        h.service.deliverAgentReport(
          organizationId,
          'delivery-1',
          channel as 'telegram',
        ),
      ).rejects.toThrow('Agent report delivery unavailable');

      expect(h.delivery()).toMatchObject({
        attemptCount: 0,
        status: 'pending',
      });
      expect(h.chatPosts).toEqual([]);
    },
  );
});

describe('ready-made channel messages', () => {
  const message = {
    action: 'revenue_notification',
    payload: { amountMinor: 4900, currency: 'usd', organizationId: ORG },
    type: 'discord',
  };
  const addMessage = (delivery: Row = {}) =>
    h.addDelivery(
      {
        channel: 'discord',
        message,
        organizationId: null,
        topic: 'operator.alerts',
        userId: null,
        ...delivery,
      },
      { sourceType: 'stripe_revenue' },
    );

  it('sends the stored message and records that it was accepted', async () => {
    addMessage();

    await deliver();

    expect(h.messages).toEqual([
      { destination: null, idempotencyKey: 'key-1', message },
    ]);
    expect(h.emails).toEqual([]);
    expect(h.delivery()).toMatchObject({
      providerMessageId: 'message-1',
      status: 'delivered',
    });
  });

  it('is skipped when the channel is not configured', async () => {
    addMessage();
    h.outside.messageSkipReason = 'channel_not_configured';

    await deliver();

    expect(h.delivery()).toMatchObject(skippedFor('channel_not_configured'));
  });

  it.each([
    [true, 503, 'retry_pending'],
    [false, 422, 'failed'],
  ])(
    'follows whether the refusal can be retried (%s)',
    async (isRetryable, code, status) => {
      addMessage();
      h.outside.messageError = new ChannelDeliveryError(isRetryable, code);

      await deliver();

      expect(h.delivery().status).toBe(status);
    },
  );

  it.each<[string, Row]>([
    ['for another channel', { channel: 'telegram' }],
    ['without an action', { message: { payload: {}, type: 'discord' } }],
    ['without a payload', { message: { action: 'send', type: 'discord' } }],
  ])('is failed when it is written %s', async (_case, delivery) => {
    addMessage(delivery);

    await deliver();

    expect(h.messages).toEqual([]);
    expect(h.delivery()).toMatchObject(failedFor('Invalid channel message'));
  });
});

describe("a wake of the member's own agent", () => {
  const wake = async (deliverWake?: AgentWakeDeliveryService['deliver']) => {
    h.addDelivery({ channel: 'agent', topic: 'agent.status' });
    const agentWakes = deliverWake
      ? ({ deliver: deliverWake } as AgentWakeDeliveryService)
      : undefined;
    await h
      .serviceWith({ agentWakes })
      .deliver('delivery-1')
      .catch(() => undefined);
    return h.delivery();
  };

  it('is marked delivered once the agent accepts it', async () => {
    await expect(
      wake(async () => ({ providerMessageId: 'key-1', status: 'delivered' })),
    ).resolves.toMatchObject({
      providerMessageId: 'key-1',
      status: 'delivered',
    });
    expect(h.emails).toEqual([]);
  });

  it('is skipped when no agent is connected', async () => {
    await expect(
      wake(async () => ({ reason: 'no_connected_agent', status: 'skipped' })),
    ).resolves.toMatchObject(skippedFor('no_connected_agent'));
  });

  it('fails for good when refused and is tried again when the agent is busy', async () => {
    const refused = 'The agent answered with status 401';
    await expect(
      wake(async () => {
        throw new AgentWakeDeliveryError(refused, false);
      }),
    ).resolves.toMatchObject(failedFor(refused));

    h = createNotificationWorld();
    const busy = await wake(async () => {
      throw new AgentWakeDeliveryError(
        'The agent answered with status 503',
        true,
      );
    });
    expect(busy.status).not.toBe('failed');
    expect(busy.nextAttemptAt).toEqual(expect.any(Date));
    expect(Number(busy.nextAttemptAt)).toBeGreaterThan(NOW.getTime());
  });
});

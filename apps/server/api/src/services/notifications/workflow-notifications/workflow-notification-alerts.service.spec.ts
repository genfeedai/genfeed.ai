import {
  EmailDeliveryError,
  PushDeliveryError,
} from '@api/services/notifications/notifications.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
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

const NOW = new Date('2026-05-10T12:00:00.000Z');

let h: ReturnType<typeof createNotificationWorld>;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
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

describe('review and mention emails (#9947)', () => {
  const addRequest = () =>
    h.addDelivery(
      { topic: 'collaboration.activity' },
      {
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
    );

  it('emails a reviewer who never chose, because the topic is on by default', async () => {
    addRequest();

    await deliver();

    expect(h.emails[0]).toMatchObject({
      subject: 'Review requested: Spring teaser',
      text: [
        'Review requested: Spring teaser',
        'Riley asked you to review “Spring teaser”.',
        `${APP_URL}/acme/main/library/assets?type=image&asset=ingredient-1`,
      ].join('\n'),
      to: 'member@example.com',
    });
    expect(h.delivery()).toMatchObject({ status: 'delivered' });
  });

  it('sends nothing to a member who turned the email off', async () => {
    allow('collaboration.activity', false);
    addRequest();

    await deliver();

    expect(h.emails).toEqual([]);
    expect(h.delivery().status).toBe('skipped');
  });

  it('sends nothing once the recipient has left the organization', async () => {
    h.find('member', 'member-1').isDeleted = true;
    addRequest();

    await deliver();

    expect(h.emails).toEqual([]);
    expect(h.delivery()).toMatchObject(
      skippedFor('recipient_membership_revoked'),
    );
  });

  it.each([
    [true, 'retry_pending'],
    [false, 'failed'],
  ])(
    'follows whether the mail refusal can be retried (%s)',
    async (isRetryable, status) => {
      h.outside.emailError = new EmailDeliveryError(isRetryable, 500);
      addRequest();

      await deliver();

      expect(h.delivery().status).toBe(status);
    },
  );
});

describe('publishing and channel alert emails', () => {
  const addAlert = (topic: string, payload: Row) =>
    h.addDelivery(
      { topic },
      {
        payload: { kind: 'alert_email', version: 1, ...payload },
        sourceType: 'post',
      },
    );

  it.each([
    ['post_failed', 'publishing.status', 'Post failed: Weekly batch'],
    [
      'publish_unverified',
      'publishing.status',
      'Check this post before reposting: Weekly batch',
    ],
    [
      'channel_disconnected',
      'integration.status',
      'Channel disconnected: Weekly batch',
    ],
  ])(
    'emails a member who never chose about %s',
    async (event, topic, subject) => {
      addAlert(topic, {
        event,
        label: 'Weekly batch',
        summary: 'It was not published.',
      });

      await deliver();

      expect(h.emails[0]).toMatchObject({
        subject,
        text: `${subject}\nIt was not published.`,
      });
      expect(h.delivery().status).toBe('delivered');
    },
  );

  it('sends nothing to a member who turned the alert off', async () => {
    allow('publishing.status', false);
    addAlert('publishing.status', {
      event: 'post_failed',
      label: 'A post',
      summary: 'It failed.',
    });

    await deliver();

    expect(h.emails).toEqual([]);
    expect(h.delivery().status).toBe('skipped');
  });

  it('fails an alert whose event carries no email', async () => {
    addAlert('publishing.status', { kind: 'activity' });

    await deliver();

    expect(h.emails).toEqual([]);
    expect(h.delivery()).toMatchObject(
      failedFor('Invalid notification payload'),
    );
  });

  describe('about a connected account', () => {
    const disconnected = {
      credentialId: 'credential-1',
      event: 'channel_disconnected',
      label: '@genfeedai',
      summary: 'X ended the connection to Genfeed.',
    };
    const reconnect = `${APP_URL}/acme/genfeed/publishing/overview?settings=brand%2Faccounts`;
    const postUrl = `${APP_URL}/acme/genfeed/publishing/posts/post-1`;
    const addAccount = (credential: Row = {}) => {
      h.insert('credential', {
        brandId: BRAND,
        externalAvatar: 'https://cdn.example.com/ingredients/social-avatars/a',
        externalHandle: 'genfeedai',
        externalName: 'GenfeedAI',
        id: 'credential-1',
        label: null,
        organizationId: ORG,
        platform: 'TWITTER',
        ...credential,
      });
      h.insert('post', { brandId: BRAND, id: 'post-1', organizationId: ORG });
    };
    const send = async (payload: Row = disconnected) => {
      addAlert('integration.status', payload);
      await deliver();
      return h.emails[0] as { html: string; subject: string; text: string };
    };
    const failedPost = {
      ...disconnected,
      event: 'post_failed',
      headline: 'This post won’t go out on X',
      label: 'Weekly batch',
      postId: 'post-1',
    };

    it('shows its picture, network and handle, and links to reconnect it', async () => {
      addAccount();

      const email = await send();

      expect(email.subject).toBe('X account disconnected: @genfeedai');
      expect(email.html).toContain(
        'src="https://api.example.com/v1/email-media/',
      );
      expect(email.html).toContain('/assets/email/platforms/x.png');
      expect(email.html).toContain('GenfeedAI');
      expect(email.html).toContain(`href="${reconnect}"`);
      expect(email.html).toContain('Reconnect X');
      expect(email.text).toContain(reconnect);
    });

    it.each<[string, Row]>([
      ['was deleted since', { isDeleted: true }],
      ['belongs to another organization', { organizationId: OTHER_ORG }],
    ])(
      'sends the plain alert when the account %s',
      async (_case, credential) => {
        addAccount(credential);

        const email = await send();

        expect(email.subject).toBe('Channel disconnected: @genfeedai');
        expect(email.html).not.toContain('email-media');
        expect(email.html).not.toContain('Reconnect');
      },
    );

    it('still sends the plain alert when the account cannot be read', async () => {
      addAccount();
      h.failingQueries.add('credential.findFirst');

      const email = await send();

      expect(email.subject).toBe('Channel disconnected: @genfeedai');
      expect(h.delivery().status).toBe('delivered');
    });

    it.each([
      [BRAND, true],
      ['another-brand', false],
    ])(
      'shows the account to a member assigned to %s only if it is its brand',
      async (assignedBrandId, isShown) => {
        h.insert('brand', { id: 'another-brand', organizationId: ORG });
        Object.assign(h.find('member', 'member-1'), {
          assignedBrandId,
          roleId: 'member',
        });
        addAccount();

        const email = await send();

        expect(email.html.includes('/v1/email-media/')).toBe(isShown);
        expect(email.html.includes('Reconnect X')).toBe(isShown);
      },
    );

    it('shows the account and links the post, without a reconnect button, for a failed post', async () => {
      addAccount();

      const email = await send(failedPost);

      expect(email.subject).toContain(failedPost.headline);
      expect(email.html).toContain('/v1/email-media/');
      expect(email.html).toContain(`href="${postUrl}"`);
      expect(email.text).toContain(postUrl);
      expect(email.html).not.toContain('Reconnect X');
    });

    it('keeps the post link after the account is disconnected', async () => {
      addAccount({ isDeleted: true });

      const email = await send(failedPost);

      expect(email.text).toContain(postUrl);
    });

    it.each<[string, () => void]>([
      [
        'brand the member no longer reaches',
        () => {
          h.insert('brand', { id: 'another-brand', organizationId: ORG });
          Object.assign(h.find('member', 'member-1'), {
            assignedBrandId: 'another-brand',
            roleId: 'member',
          });
        },
      ],
      [
        'deleted brand',
        () => {
          h.find('brand', BRAND).isDeleted = true;
        },
      ],
      [
        'post of another organization',
        () => {
          h.find('post', 'post-1').organizationId = OTHER_ORG;
        },
      ],
    ])('does not link a %s', async (_case, arrange) => {
      addAccount();
      arrange();

      const email = await send(failedPost);

      expect(email.text).not.toContain('publishing/posts');
    });
  });
});

describe('push notification', () => {
  const addPush = () =>
    h.addDelivery({ channel: 'push', topic: 'publishing.status' });
  const addPhone = () =>
    h.insert('notificationDevice', {
      id: 'device',
      organizationId: ORG,
      token: 'phone-token',
      userId: USER,
    });

  it('reaches the phones of the member and is recorded', async () => {
    addPush();
    addPhone();

    await deliver();

    expect(h.pushes).toMatchObject([{ badge: 3, to: 'phone-token' }]);
    expect(h.delivery()).toMatchObject({
      providerMessageId: 'push-1',
      status: 'delivered',
    });
  });

  it('is skipped without a phone', async () => {
    addPush();

    await deliver();

    expect(h.delivery()).toMatchObject(skippedFor('no_registered_devices'));
  });

  it('is skipped on an installation without push', async () => {
    addPush();
    addPhone();

    await h.serviceWith({ isPushAvailable: false }).deliver('delivery-1');

    expect(h.pushes).toEqual([]);
    expect(h.delivery()).toMatchObject(skippedFor('push_delivery_unavailable'));
  });

  it.each([
    [true, 'retry_pending'],
    [false, 'failed'],
  ])(
    'follows whether the push refusal can be retried (%s)',
    async (isRetryable, status) => {
      addPush();
      addPhone();
      h.outside.pushError = new PushDeliveryError(isRetryable, 500);

      await deliver();

      expect(h.delivery().status).toBe(status);
    },
  );
});

describe("the organization's notification switches", () => {
  const turnOff = (columns: Row) =>
    h.insert('organizationSetting', {
      id: 'settings',
      isNotificationsEmailEnabled: true,
      isNotificationsTelegramEnabled: true,
      organizationId: ORG,
      ...columns,
    });
  const column = (channel: string) =>
    channel === 'email'
      ? 'isNotificationsEmailEnabled'
      : 'isNotificationsTelegramEnabled';
  const readyMade =
    (channel: string, sourceType: string, topic: string) => () =>
      h.addDelivery(
        {
          channel,
          message: { action: 'send', payload: {}, type: channel },
          topic,
          userId: null,
        },
        { sourceType },
      );
  const sent = () =>
    h.emails.length + h.messages.length + h.chatPosts.length + h.pushes.length;

  it.each<[string, string, () => void]>([
    ['a workflow email', 'email', () => addWorkflowEmail()],
    [
      'a trend summary email',
      'email',
      readyMade('email', 'trend_summary', 'trends.summary'),
    ],
    [
      'a trend summary on Telegram',
      'telegram',
      readyMade('telegram', 'trend_summary', 'trends.summary'),
    ],
    [
      'an agent report on Telegram',
      'telegram',
      () =>
        h.addDelivery(
          { channel: 'telegram', topic: 'agent.status' },
          { sourceType: 'agent_run' },
        ),
    ],
  ])('holds back %s while its channel is off', async (_case, channel, add) => {
    turnOff({ [column(channel)]: false });
    add();

    await deliver();

    expect(sent()).toBe(0);
    expect(h.delivery()).toMatchObject(
      skippedFor(`organization_${channel}_disabled`),
    );
  });

  it.each([
    ['email', 'telegram'],
    ['telegram', 'email'],
  ])('sends a %s notification while only %s is off', async (channel, other) => {
    turnOff({ [column(other)]: false });
    readyMade(channel, 'trend_summary', 'trends.summary')();

    await deliver();

    expect(sent()).toBe(1);
  });

  it.each<[string, () => void]>([
    [
      'an invitation, which shares its topic with optional emails',
      readyMade('email', 'invitation', 'lifecycle.onboarding'),
    ],
    [
      'a Telegram step a customer put in a workflow',
      readyMade('telegram', 'workflow_node', 'workflow.status'),
    ],
    ['billing mail', readyMade('email', 'trend_summary', 'billing.receipt')],
    [
      'a push notification',
      () => {
        h.addDelivery({ channel: 'push', topic: 'publishing.status' });
        h.insert('notificationDevice', {
          id: 'device',
          organizationId: ORG,
          token: 'phone-token',
          userId: USER,
        });
      },
    ],
  ])('always sends %s', async (_case, add) => {
    turnOff({
      isNotificationsEmailEnabled: false,
      isNotificationsTelegramEnabled: false,
    });
    add();

    await deliver();

    expect(sent()).toBe(1);
  });
});

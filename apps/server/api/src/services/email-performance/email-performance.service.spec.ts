import { emailIdentityHash } from '@api/services/email-performance/email-performance.security';
import {
  createEmailWorld,
  EMAIL,
  later,
  NOW,
} from '@api/services/email-performance/email-performance.world.testing';
import { EmailDeliveryError } from '@api/services/notifications/notifications.service';
import type { Row } from '@api/shared/testing/in-memory-tables';

vi.unmock('@genfeedai/prisma');

type World = ReturnType<typeof createEmailWorld>;

const stored = (world: World) =>
  ['notificationEvent', 'notificationDelivery', 'emailMessage'].map(
    (name) => world.tables.table(name).length,
  );

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('queueing a system email', () => {
  it('stores it for the worker, with a link that names nobody', async () => {
    const world = createEmailWorld();
    let storedBefore: number[] = [];
    world.queue.onAdd = () => {
      storedBefore = stored(world);
    };
    const id = await world.queueEmail({
      html: '<a href="{{emailActionUrl}}">A</a><a href="{{emailActionUrl}}">B</a>',
      policyData: { brandId: 'brand-1' },
      text: 'Open {{emailActionUrl}} or {{emailActionUrl}}',
    });

    const token = world.token();
    const link = `https://api.example.test/v1/email-performance/click/${token}`;
    const key = 'system-email/org-1/user-1/setup-1';
    expect(token).toHaveLength(43);
    expect(storedBefore).toEqual([1, 1, 1]);
    expect(world.queue.ids).toEqual([id]);
    expect(world.sender.sent).toEqual([]);
    expect(world.tables.table('notificationEvent')).toMatchObject([
      {
        actorUserId: 'user-1',
        deduplicationKey: key,
        eventKey: 'email.setup-reminder',
        occurredAt: NOW,
        organizationId: 'org-1',
        payload: {
          html: `<a href="${link}">A</a><a href="${link}">B</a>`,
          lifecycleDeliveryId: 'lifecycle-1',
          policyData: { brandId: 'brand-1' },
          subject: 'Finish setup',
          text: `Open ${link} or ${link}`,
        },
        sourceId: 'setup-1',
        sourceType: 'system_email',
      },
    ]);
    expect(world.delivery()).toMatchObject({
      channel: 'email',
      id,
      idempotencyKey: key,
      nextAttemptAt: NOW,
      organizationId: 'org-1',
      provider: 'resend',
      status: 'pending',
      topic: 'lifecycle.onboarding',
      userId: 'user-1',
    });
    expect(world.message()).toMatchObject({
      clickTokenHash: emailIdentityHash(token),
      deliveryId: id,
      destinationUrl: 'https://app.example.test/assets',
      goal: 'publish_content',
      organizationId: 'org-1',
      templateKey: 'setup-reminder',
      userId: 'user-1',
    });
    expect(JSON.stringify(world.message())).not.toContain(token);
  });

  it('keeps the version in the API address once, and a due time', async () => {
    const world = createEmailWorld();
    world.config.apiUrl = 'https://api.example.test/v1';
    await world.queueEmail({ dueAt: later(1) });
    const [{ payload }] = world.tables.table('notificationEvent');
    expect((payload as Row).html).toContain(
      '"https://api.example.test/v1/email-performance/',
    );
    expect(world.delivery().nextAttemptAt).toEqual(later(1));
  });

  it('stores the same email once, with the link it had', async () => {
    const world = createEmailWorld();
    const first = await world.queueEmail();
    const token = world.token();
    await expect(world.queueEmail({ subject: 'Again' })).resolves.toBe(first);
    expect(stored(world)).toEqual([1, 1, 1]);
    expect(world.token()).toBe(token);
    expect(world.message().clickTokenHash).toBe(emailIdentityHash(token));

    await world.queueEmail({ idempotencyKey: 'setup-2' });
    await world.queueEmail({ userId: 'user-2' });
    await world.queueEmail({ organizationId: 'org-2' });
    expect(stored(world)).toEqual([4, 4, 4]);
  });

  it('refuses a link to another site', async () => {
    const world = createEmailWorld();
    await expect(
      world.queueEmail({ destinationUrl: 'https://evil.test/assets' }),
    ).rejects.toThrow('must belong to the configured application');
    expect(stored(world)).toEqual([0, 0, 0]);
  });

  it('stores all of it or nothing', async () => {
    const world = createEmailWorld();
    world.beforeQuery.set('emailMessage.upsert', () => {
      throw new Error('Database unavailable');
    });
    await expect(world.queueEmail()).rejects.toThrow('Database unavailable');
    expect(stored(world)).toEqual([0, 0, 0]);
    expect(world.queue.ids).toEqual([]);
  });

  it('leaves it for recovery when the queue is down', async () => {
    const world = createEmailWorld();
    world.queue.onAdd = () => {
      throw new Error('Queue unavailable');
    };
    const id = await world.queueEmail();
    expect(world.delivery()).toMatchObject({ id, status: 'pending' });
    expect(world.logger.warn).toHaveBeenCalledExactlyOnceWith(
      'System email remains pending for durable recovery',
      { deliveryId: id },
    );
  });

  describe('when the database cannot start the transaction', () => {
    const failure = (message: string) =>
      Object.assign(new Error(`Transaction API error: ${message}`), {
        code: 'P2028',
      });

    it('still stores and queues it once a connection frees up', async () => {
      vi.useFakeTimers({ now: NOW });
      const world = createEmailWorld();
      const isBusy = 'Unable to start a transaction in the given time.';
      world.transactionErrors.push(failure(isBusy), failure(isBusy));
      const [id] = await Promise.all([
        world.queueEmail(),
        vi.runAllTimersAsync(),
      ]);
      expect(stored(world)).toEqual([1, 1, 1]);
      expect(world.queue.ids).toEqual([id]);
    });

    it('does not repeat one that may have been stored', async () => {
      const world = createEmailWorld();
      world.transactionErrors.push(failure('Transaction already closed'));
      await expect(world.queueEmail()).rejects.toThrow('already closed');
      expect(world.queue.ids).toEqual([]);
    });
  });
});

describe('delivering a claimed system email', () => {
  it('records it as sent only once the provider accepted it', async () => {
    const world = createEmailWorld();
    const id = await world.queueEmail({ text: 'Open {{emailActionUrl}}' });
    let during: Row[] = [];
    world.sender.onSend = () => {
      during = structuredClone([
        world.delivery(),
        world.message(),
        world.lifecycle(),
      ]);
    };
    Object.assign(world.delivery(), { lastError: 'email_delivery_retry' });
    Object.assign(world.lifecycle(), { failureReason: 'old' });

    await world.deliver();

    const [{ payload }] = world.tables.table('notificationEvent');
    const { html, text } = payload as Row;
    expect(world.sender.sent).toEqual([
      {
        html,
        idempotencyKey: `system-email/${id}`,
        subject: 'Finish setup',
        text,
        to: EMAIL,
      },
    ]);
    expect(during).toMatchObject([
      { status: 'processing' },
      { recipientHash: emailIdentityHash(EMAIL) },
      { status: 'queued' },
    ]);
    expect(during[1].acceptedAt ?? null).toBeNull();
    expect(world.delivery()).toMatchObject({
      deliveredAt: NOW,
      lastError: null,
      lockedAt: null,
      providerMessageId: 'provider-1',
      status: 'delivered',
    });
    expect(world.message()).toMatchObject({
      acceptedAt: NOW,
      providerMessageId: 'provider-1',
    });
    expect(world.message().deliveredAt ?? null).toBeNull();
    expect(world.lifecycle()).toMatchObject({
      failureReason: null,
      sentAt: NOW,
      status: 'sent',
    });
  });

  it('leaves out the text when there is none, and knows an address in any case', async () => {
    const world = createEmailWorld();
    world.tables.table('user')[0].email = ' Creator@Example.test ';
    await world.queueEmail();
    await world.deliver();
    expect(world.sender.sent[0]).not.toHaveProperty('text');
    expect(world.message().recipientHash).toBe(emailIdentityHash(EMAIL));
  });

  it('applies a receipt that came in before the email was recorded', async () => {
    const world = createEmailWorld();
    await world.queueEmail();
    await world.receive({
      created_at: NOW.toISOString(),
      data: { email_id: 'provider-1' },
      type: 'email.delivered',
    });
    await world.deliver();
    expect(world.message().deliveredAt).toEqual(NOW);
  });

  it('does not mark a message that was deleted meanwhile', async () => {
    const world = createEmailWorld();
    await world.queueEmail();
    world.sender.onSend = () => {
      world.message().isDeleted = true;
    };
    await world.deliver();
    expect(world.message().acceptedAt ?? null).toBeNull();
  });

  it('stays sent when its receipts cannot be read', async () => {
    const world = createEmailWorld();
    await world.queueEmail();
    world.beforeQuery.set('emailProviderEvent.updateMany', () => {
      throw new Error('Database unavailable');
    });
    await world.deliver(5);
    expect(world.delivery()).toMatchObject({
      lastError: null,
      status: 'delivered',
    });
    expect(world.lifecycle()).toMatchObject({ status: 'sent' });
  });

  it.each([{ isDeleted: true }, { status: 'pending' }, { id: 'other' }])(
    'does nothing for a delivery with %j',
    async (change) => {
      const world = createEmailWorld();
      const id = await world.queueEmail();
      Object.assign(world.delivery(), { status: 'processing', ...change });
      const before = structuredClone(world.delivery());
      await world.service.deliverClaimed(id);
      expect(world.delivery()).toEqual(before);
      expect(world.sender.sent).toEqual([]);
    },
  );

  it.each([{ organizationId: null }, { userId: null }, { userId: 'unknown' }])(
    'fails one with %j: it has no recipient',
    async (change) => {
      const world = createEmailWorld();
      await world.queueEmail();
      Object.assign(world.delivery(), change);
      await world.deliver();
      expect(world.delivery()).toMatchObject({
        lastError: 'System email has no recipient',
        lockedAt: null,
        status: 'failed',
      });
      expect(world.sender.sent).toEqual([]);
    },
  );

  describe('skips a recipient', () => {
    const NOT_ELIGIBLE = 'recipient_preference_or_eligibility';
    const change =
      (table: string, row: Row) =>
      ({ tables }: World) =>
        Object.assign(tables.table(table)[0], row);
    const add =
      (table: string, row: Row) =>
      ({ tables }: World) =>
        tables.insert(table, row);

    it.each([
      ['who left', change('member', { isDeleted: true })],
      ['who was deactivated', change('member', { isActive: false })],
      [
        'who is in another organization',
        change('member', { organizationId: 'org-2' }),
      ],
      ['who never joined', change('member', { userId: 'user-2' })],
      ['whose account was deleted', change('user', { isDeleted: true })],
      ['without an address', change('user', { email: null })],
      [
        'whose address bounced',
        add('emailSuppression', {
          reason: 'email.bounced',
          recipientHash: emailIdentityHash(EMAIL),
        }),
      ],
      [
        'who turned the topic off',
        add('notificationPreference', {
          channel: 'email',
          isEnabled: false,
          topic: 'lifecycle.onboarding',
          userId: 'user-1',
        }),
      ],
      [
        'who finished the setup',
        change('organization', { onboardingCompleted: true }),
      ],
      [
        'whose organization has email off',
        add('organizationSetting', {
          isNotificationsEmailEnabled: false,
          organizationId: 'org-1',
        }),
        'organization_email_disabled',
      ],
    ] as Array<[string, (world: World) => unknown, string?]>)(
      '%s',
      async (_name, prepare, lastError = NOT_ELIGIBLE) => {
        const world = createEmailWorld();
        await world.queueEmail();
        prepare(world);
        await world.deliver();
        expect(world.sender.sent).toEqual([]);
        expect(world.delivery()).toMatchObject({
          lastError,
          lockedAt: null,
          skippedAt: NOW,
          status: 'skipped',
        });
        expect(world.lifecycle()).toMatchObject({
          skippedAt: NOW,
          status: 'skipped',
        });
      },
    );

    it('by what the email was about when it was queued', async () => {
      for (const brandId of ['brand-1', undefined]) {
        const world = createEmailWorld();
        await world.queueEmail({
          policyData: brandId ? { brandId } : undefined,
          templateKey: 'publishing-connection',
        });
        world.tables.insert('ingredient', {
          brandId: 'brand-1',
          category: 'IMAGE',
          generationCompletedAt: NOW,
          organizationId: 'org-1',
          status: 'GENERATED',
          userId: 'user-1',
        });
        await world.deliver();
        expect(world.sender.sent).toHaveLength(brandId ? 1 : 0);
      }
    });
  });

  describe('billing mail', () => {
    /** Someone who pays for the organization without being a member of it. */
    const createOwner = async (topic: string) => {
      const world = createEmailWorld();
      const { insert, table } = world.tables;
      table('member').pop();
      Object.assign(table('organization')[0], {
        billingAccountId: 'account-1',
      });
      insert('billingAccount', { id: 'account-1' });
      insert('billingAccountMember', {
        billingAccountId: 'account-1',
        role: 'OWNER',
        userId: 'user-1',
      });
      await world.queueEmail({ templateKey: 'billing', topic });
      return world;
    };

    it.each([
      ['billing.credits', 1],
      ['billing.receipt', 1],
      ['lifecycle.onboarding', 0],
    ])('reaches the owner of the billing account: %s', async (topic, count) => {
      const world = await createOwner(topic);
      await world.deliver();
      expect(world.sender.sent).toHaveLength(count);
    });

    it.each([
      ['billingAccount', { isDeleted: true }],
      ['billingAccountMember', { billingAccountId: 'account-2' }],
      ['billingAccountMember', { isDeleted: true }],
      ['billingAccountMember', { role: 'MEMBER' }],
      ['billingAccountMember', { userId: 'user-2' }],
      ['organization', { id: 'org-2' }],
      ['organization', { isDeleted: true }],
    ])('does not reach them when %s has %j', async (table, change) => {
      const world = await createOwner('billing.receipt');
      Object.assign(world.tables.table(table)[0], change);
      await world.deliver();
      expect(world.sender.sent).toEqual([]);
      expect(world.delivery()).toMatchObject({ status: 'skipped' });
    });

    it.each([
      ['billing.credits', 0],
      ['billing.receipt', 1],
    ])('with email off: %s', async (topic, countWhenTopicIsOff) => {
      const world = createEmailWorld();
      const { insert } = world.tables;
      insert('organizationSetting', {
        isNotificationsEmailEnabled: false,
        organizationId: 'org-1',
      });
      await world.queueEmail({ templateKey: 'billing', topic });
      await world.deliver();
      expect(world.sender.sent).toHaveLength(1);

      insert('notificationPreference', {
        channel: 'email',
        isEnabled: false,
        topic,
        userId: 'user-1',
      });
      await world.deliver();
      expect(world.sender.sent).toHaveLength(1 + countWhenTopicIsOff);
    });
  });

  describe('that fails', () => {
    it.each([
      [1, 60_000],
      [4, 480_000],
    ])(
      'at attempt %i is tried again after %i ms, without saying to whom',
      async (attempt, wait) => {
        const world = createEmailWorld();
        const deliveryId = await world.queueEmail();
        world.sender.onSend = () => {
          throw new Error(`Rejected ${EMAIL} token=secret`);
        };
        await world.deliver(attempt);
        expect(world.delivery()).toMatchObject({
          lastError: 'email_delivery_retry',
          lockedAt: null,
          nextAttemptAt: later(wait),
          status: 'retry_pending',
        });
        expect(world.lifecycle()).toMatchObject({ status: 'queued' });
        expect(world.message().acceptedAt ?? null).toBeNull();
        expect(world.logger.warn).toHaveBeenCalledExactlyOnceWith(
          'System email delivery requires recovery',
          { deliveryId, terminal: false },
        );
      },
    );

    const refuse = (isRetryable: boolean) => (world: World) => {
      world.sender.onSend = () => {
        throw new EmailDeliveryError(isRetryable, 422);
      };
    };
    it('is tried again when the provider says it may be', async () => {
      const world = createEmailWorld();
      await world.queueEmail();
      refuse(true)(world);
      await world.deliver();
      expect(world.delivery()).toMatchObject({ status: 'retry_pending' });
    });

    const withPayload = (payload: unknown) => (world: World) => {
      Object.assign(world.tables.table('notificationEvent')[0], { payload });
    };
    const intact = { html: 'Hello', subject: 'Finish setup' };
    it.each<[string, number, (world: World) => void]>([
      ['is refused for good', 1, refuse(false)],
      ['runs out of attempts', 5, refuse(true)],
      ['was claimed too often', 6, () => undefined],
      [
        'lost its message',
        1,
        ({ tables }) => tables.table('emailMessage').pop(),
      ],
      ['has no content', 1, withPayload({ ...intact, html: null })],
      ['has no subject', 1, withPayload({ ...intact, subject: null })],
      ['has a list as payload', 1, withPayload([])],
      ['has no payload', 1, withPayload(null)],
    ])('ends when it %s', async (_name, attempt, prepare) => {
      const world = createEmailWorld();
      const deliveryId = await world.queueEmail();
      prepare(world);
      const hasLifecycle = Boolean(
        (world.tables.table('notificationEvent')[0].payload as Row | null)
          ?.lifecycleDeliveryId,
      );
      await world.deliver(attempt);
      expect(world.sender.sent).toEqual([]);
      expect(world.delivery()).toMatchObject({
        lastError: 'email_delivery_failed',
        lockedAt: null,
        status: 'failed',
      });
      expect(world.lifecycle()).toMatchObject(
        hasLifecycle
          ? { failureReason: 'email_delivery_failed', status: 'failed' }
          : { status: 'queued' },
      );
      expect(world.logger.warn).toHaveBeenCalledExactlyOnceWith(
        'System email delivery requires recovery',
        { deliveryId, terminal: true },
      );
    });

    it('waits an hour at most', async () => {
      const world = createEmailWorld();
      await world.queueEmail();
      await world.deliver(9);
      expect(world.delivery().nextAttemptAt).toEqual(later(3_600_000));
    });

    it('does not reopen one that was settled meanwhile', async () => {
      const world = createEmailWorld();
      await world.queueEmail();
      world.sender.onSend = () => {
        Object.assign(world.delivery(), { status: 'skipped' });
        throw new Error('Timed out');
      };
      await world.deliver();
      expect(world.delivery()).toMatchObject({ status: 'skipped' });
    });
  });

  describe('leaves the lifecycle step alone', () => {
    const OUTCOMES: Array<[string, (world: World) => void]> = [
      ['sent', () => undefined],
      [
        'failed',
        ({ sender }) => {
          sender.onSend = () => {
            throw new EmailDeliveryError(false, 422);
          };
        },
      ],
      [
        'skipped',
        ({ tables }) => {
          tables.table('member').pop();
        },
      ],
    ];

    it.each(
      OUTCOMES.flatMap(([outcome, prepare]) =>
        [
          { status: 'canceled' },
          { status: 'sent' },
          { userId: 'user-2' },
          ...(outcome === 'skipped' ? [] : [{ status: 'skipped' }]),
        ].map((row): [string, Row, (world: World) => void] => [
          outcome,
          row,
          prepare,
        ]),
      ),
    )(
      'when the email is %s and the step has %j',
      async (status, row, prepare) => {
        const world = createEmailWorld();
        await world.queueEmail();
        prepare(world);
        world.tables.insert('lifecycleEmailDelivery', {
          id: 'lifecycle-2',
          status: 'queued',
          userId: 'user-1',
        });
        Object.assign(world.lifecycle(), row);
        const before = structuredClone(
          world.tables.table('lifecycleEmailDelivery'),
        );
        await world.deliver();
        expect(world.delivery().status).toBe(
          status === 'sent' ? 'delivered' : status,
        );
        expect(world.tables.table('lifecycleEmailDelivery')).toEqual(before);
      },
    );
  });
});

import { emailIdentityHash } from '@api/services/email-performance/email-performance.security';
import type { EmailConversionInput } from '@api/services/email-performance/email-performance.types';
import {
  createEmailWorld,
  EMAIL,
  later,
  NOW,
} from '@api/services/email-performance/email-performance.world.testing';
import type { Row } from '@api/shared/testing/in-memory-tables';

vi.unmock('@genfeedai/prisma');

const TOKEN = 'a'.repeat(43);
const DAY_MS = 86_400_000;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('a click on a system email', () => {
  it('opens the page the email was about, and counts each visit', async () => {
    const world = createEmailWorld();
    await world.queueEmail();
    await world.deliver();
    const other = world.addMessage({ providerMessageId: 'provider-2' });
    const token = world.token();
    for (const at of [NOW, later(1)]) {
      vi.setSystemTime(at);
      await expect(world.service.trackClick(token)).resolves.toBe(
        'https://app.example.test/assets',
      );
    }
    const visit = {
      messageId: world.message().id,
      organizationId: 'org-1',
      userId: 'user-1',
    };
    expect(world.tables.table('emailClick')).toMatchObject([
      { ...visit, occurredAt: NOW },
      { ...visit, occurredAt: later(1) },
    ]);
    expect(world.message().clickedAt).toEqual(later(1));
    expect(other.clickedAt ?? null).toBeNull();
  });

  it.each<[string, Row, string]>([
    ['an unknown link', {}, 'b'.repeat(43)],
    ['a link that is too short', {}, TOKEN.slice(1)],
    ['an email that was deleted', { isDeleted: true }, TOKEN],
    ['an email that was never sent', { acceptedAt: null }, TOKEN],
    ['a page that is not ours', { destinationUrl: 'https://evil.test' }, TOKEN],
  ])('leads nowhere for %s', async (_name, row, token) => {
    const world = createEmailWorld();
    world.addMessage({
      clickTokenHash: emailIdentityHash(
        token.length === TOKEN.length ? TOKEN : token,
      ),
      ...row,
    });
    await expect(world.service.trackClick(token)).rejects.toMatchObject({
      status: 404,
    });
    expect(world.tables.table('emailClick')).toEqual([]);
    expect(world.message().clickedAt ?? null).toBeNull();
  });
});

describe('a conversion after a system email', () => {
  const input = (
    change: Partial<EmailConversionInput> = {},
  ): EmailConversionInput => ({
    goal: 'publish_content',
    organizationId: 'org-1',
    sourceId: 'post-1',
    userId: 'user-1',
    ...change,
  });

  it('is credited once, to the last email clicked before it', async () => {
    const world = createEmailWorld();
    for (const [index, at] of [-2, -1, -1, 1].entries()) {
      const id = `message-${index}`;
      world.addMessage({
        clickTokenHash: id,
        deliveryId: id,
        id,
        providerMessageId: id,
      });
      world.addClick({
        id: `click-${index || 9}`,
        messageId: id,
        occurredAt: later(at),
      });
    }
    await expect(
      world.service.recordConversion(input({ value: 5 })),
    ).resolves.toBe('message-2');
    const conversion = {
      ...input(),
      messageId: 'message-2',
      occurredAt: NOW,
      value: 5,
    };
    expect(world.tables.table('emailConversion')).toMatchObject([conversion]);

    // Reported again after another click, it stays where it was.
    await expect(
      world.service.recordConversion(input({ occurredAt: later(1), value: 9 })),
    ).resolves.toBe('message-2');
    expect(world.tables.table('emailConversion')).toMatchObject([conversion]);
  });

  it.each([undefined, Number.NaN, Number.POSITIVE_INFINITY])(
    'has no value when it is %s',
    async (value) => {
      const world = createEmailWorld();
      world.addMessage();
      world.addClick();
      await world.service.recordConversion(input({ value }));
      expect(world.tables.table('emailConversion')).toMatchObject([
        { value: null },
      ]);
    },
  );

  it.each<[boolean, string, Row, Row, Partial<EmailConversionInput>]>([
    [
      true,
      'a click seven days before',
      { occurredAt: later(-7 * DAY_MS) },
      {},
      {},
    ],
    [false, 'an older click', { occurredAt: later(-7 * DAY_MS - 1) }, {}, {}],
    [false, 'a later click', { occurredAt: later(1) }, {}, {}],
    [false, 'a deleted click', { isDeleted: true }, {}, {}],
    [
      false,
      'a click in another organization',
      { organizationId: 'org-2' },
      {},
      {},
    ],
    [false, "another member's click", { userId: 'user-2' }, {}, {}],
    [false, 'an email about something else', {}, { goal: 'buy_credits' }, {}],
    [false, 'a deleted email', {}, { isDeleted: true }, {}],
    [false, 'an email that was never sent', {}, { acceptedAt: null }, {}],
    [
      false,
      'an email of another organization',
      {},
      { organizationId: 'org-2' },
      {},
    ],
    [false, "another member's email", {}, { userId: 'user-2' }, {}],
    [true, 'a clock a minute ahead', {}, {}, { occurredAt: later(60_000) }],
    [false, 'a time in the future', {}, {}, { occurredAt: later(60_001) }],
    [false, 'an unreadable time', {}, {}, { occurredAt: new Date('x') }],
  ])(
    'is credited (%s) for %s',
    async (isCredited, _name, click, message, change) => {
      const world = createEmailWorld();
      world.addMessage(message);
      world.addClick(click);
      await expect(world.service.recordConversion(input(change))).resolves.toBe(
        isCredited ? 'message-1' : null,
      );
      expect(world.tables.table('emailConversion')).toHaveLength(
        isCredited ? 1 : 0,
      );
    },
  );
});

describe('a provider receipt', () => {
  const receipt = (type: string, at = NOW, id = 'provider-1') => ({
    created_at: at.toISOString(),
    data: { email_id: id, to: [EMAIL] },
    type,
  });

  it.each([
    ['email.sent', 'acceptedAt'],
    ['email.delivered', 'deliveredAt'],
    ['email.opened', 'openedAt'],
    ['email.clicked', 'clickedAt'],
    ['email.bounced', 'bouncedAt'],
    ['email.complained', 'complainedAt'],
  ])('%s sets %s, without keeping the address', async (type, field) => {
    const world = createEmailWorld();
    world.addMessage({ acceptedAt: null });
    world.addMessage({
      clickTokenHash: 'other',
      deliveryId: 'delivery-2',
      id: 'message-2',
      providerMessageId: 'provider-2',
    });
    const other = structuredClone(world.tables.table('emailMessage')[1]);
    await world.receive(receipt(type, later(-1)));
    expect(world.message()[field]).toEqual(later(-1));
    expect(world.tables.table('emailMessage')[1]).toEqual(other);
    const [stored] = world.tables.table('emailProviderEvent');
    expect(stored).toMatchObject({
      eventType: type,
      id: 'receipt-1',
      occurredAt: later(-1),
      processedAt: NOW,
      providerMessageId: 'provider-1',
    });
    expect(JSON.stringify(stored)).not.toContain(EMAIL);
    // A provider click is no visit to our page.
    expect(world.tables.table('emailClick')).toEqual([]);
    const isRefusal = ['bouncedAt', 'complainedAt'].includes(field);
    expect(world.tables.table('emailSuppression')).toMatchObject(
      isRefusal
        ? [{ reason: type, recipientHash: emailIdentityHash(EMAIL) }]
        : [],
    );
  });

  it('counts once, and in any order: the first open and the last click', async () => {
    const world = createEmailWorld();
    world.addMessage();
    for (const [index, at] of [later(2), later(1), later(3)].entries())
      for (const type of ['email.opened', 'email.clicked'])
        await world.receive(receipt(type, at), `${type}-${index}`);
    await world.receive(receipt('email.opened', later(-9)), 'email.opened-0');
    expect(world.message()).toMatchObject({
      clickedAt: later(3),
      openedAt: later(1),
    });
    expect(world.tables.table('emailProviderEvent')).toHaveLength(6);
  });

  it('is applied once, and only to its own email', async () => {
    const world = createEmailWorld();
    world.addMessage();
    await world.receive(
      receipt('email.complained', NOW, 'provider-2'),
      'other',
    );
    await world.receive(receipt('email.bounced'), 'bounced');
    const settled = structuredClone(
      world.tables.table('emailProviderEvent').at(-1),
    );
    // An operator lets us write to the address again.
    world.tables.table('emailSuppression').pop();
    vi.setSystemTime(later(1));
    await world.receive(receipt('email.opened'), 'opened');
    expect(world.message()).toMatchObject({ bouncedAt: NOW, openedAt: NOW });
    expect(world.message().complainedAt ?? null).toBeNull();
    expect(world.tables.table('emailSuppression')).toEqual([]);
    expect(world.tables.table('emailProviderEvent')[1]).toEqual(settled);
  });

  it('keeps the latest reason not to write to an address', async () => {
    const world = createEmailWorld();
    world.addMessage();
    await world.receive(receipt('email.bounced'), 'one');
    await world.receive(receipt('email.complained'), 'two');
    expect(world.tables.table('emailSuppression')).toMatchObject([
      { reason: 'email.complained' },
    ]);
  });

  it('blocks nobody when the address is not known', async () => {
    const world = createEmailWorld();
    world.addMessage({ recipientHash: null });
    await world.receive(receipt('email.bounced'));
    expect(world.message().bouncedAt).toEqual(NOW);
    expect(world.tables.table('emailSuppression')).toEqual([]);
  });

  it('is applied in full or kept for later', async () => {
    const world = createEmailWorld();
    world.addMessage();
    world.beforeQuery.set('emailSuppression.upsert', () => {
      throw new Error('Database unavailable');
    });
    await expect(world.receive(receipt('email.bounced'))).rejects.toThrow(
      'Database unavailable',
    );
    expect(world.message().bouncedAt ?? null).toBeNull();
    await world.service.recoverProviderEvents();
    expect(world.message().bouncedAt).toEqual(NOW);
    expect(world.tables.table('emailSuppression')).toHaveLength(1);
  });

  it('does not change a deleted email', async () => {
    const world = createEmailWorld();
    world.addMessage({ isDeleted: true });
    await world.receive(receipt('email.opened'));
    expect(world.message().openedAt ?? null).toBeNull();
    const [stored] = world.tables.table('emailProviderEvent');
    expect(stored.processedAt ?? null).toBeNull();
  });

  it('of a newsletter goes to its recipient', async () => {
    const world = createEmailWorld();
    const recipient = world.tables.insert('newsletterSendRecipient', {
      organizationId: 'org-1',
      providerMessageId: 'provider-1',
      recipientHash: 'reader',
      subscriberId: 'subscriber-1',
    });
    await world.receive(receipt('email.delivered'));
    expect(recipient.deliveredAt).toEqual(NOW);
  });

  it('is refused when it is not signed by the provider', async () => {
    const world = createEmailWorld();
    world.addMessage();
    const body = Buffer.from(JSON.stringify(receipt('email.bounced')));
    const headers = {
      id: 'forged',
      signature: 'v1,forged',
      timestamp: String(NOW.getTime() / 1000),
    };
    await expect(
      world.service.receiveWebhook(body, headers),
    ).rejects.toMatchObject({ status: 401 });
    world.settings.RESEND_WEBHOOK_SECRET = undefined;
    await expect(world.receive(receipt('email.bounced'))).rejects.toMatchObject(
      { status: 401 },
    );
    expect(world.tables.table('emailProviderEvent')).toEqual([]);
  });

  it.each([
    '{',
    'null',
    '"text"',
    { created_at: NOW.toISOString(), type: 'email.sent' },
    { data: { email_id: 'provider-1' }, type: 'email.sent' },
    { ...receipt('email.sent'), created_at: 'yesterday' },
    { ...receipt('email.sent'), created_at: 5 },
  ])('is refused when it reads %j', async (body) => {
    const world = createEmailWorld();
    await expect(world.receive(body)).rejects.toMatchObject({ status: 400 });
    expect(world.tables.table('emailProviderEvent')).toEqual([]);
  });

  it.each([{}, { type: 'contact.created' }, { type: 5 }])(
    'is ignored when it is about something else: %j',
    async (body) => {
      const world = createEmailWorld();
      await world.receive(body);
      expect(world.tables.table('emailProviderEvent')).toEqual([]);
    },
  );
});

describe('recovering provider receipts', () => {
  const addReceipt = (
    { tables }: ReturnType<typeof createEmailWorld>,
    row: Row,
  ) =>
    tables.insert('emailProviderEvent', {
      eventType: 'email.opened',
      occurredAt: NOW,
      providerMessageId: 'provider-1',
      ...row,
    });

  it('gives up on one after three days and deletes it after thirty', async () => {
    const world = createEmailWorld();
    const { table } = world.tables;
    for (const [id, row] of Object.entries<Row>({
      abandoned: { createdAt: later(-3 * DAY_MS - 1) },
      pending: { createdAt: later(-3 * DAY_MS) },
      pruned: { processedAt: later(-30 * DAY_MS - 1) },
      settled: {
        createdAt: later(-31 * DAY_MS),
        processedAt: later(-30 * DAY_MS),
      },
    }))
      addReceipt(world, { id, ...row });
    await world.service.recoverProviderEvents();
    expect(
      table('emailProviderEvent').map(({ id, processedAt = null }) => [
        id,
        processedAt,
      ]),
    ).toEqual([
      ['abandoned', NOW],
      ['pending', null],
      ['settled', later(-30 * DAY_MS)],
    ]);
  });

  it('applies those whose email is known by now', async () => {
    const world = createEmailWorld();
    addReceipt(world, { id: 'one' });
    addReceipt(world, { id: 'two', occurredAt: later(-1) });
    world.addMessage();
    await world.service.recoverProviderEvents();
    expect(world.message().openedAt).toEqual(later(-1));
  });

  it('is not held up by receipts that are settled', async () => {
    const world = createEmailWorld();
    for (let index = 0; index < 100; index += 1)
      addReceipt(world, {
        id: `settled-${index}`,
        lastAttemptAt: later(-1),
        processedAt: NOW,
        providerMessageId: `settled-${index}`,
      });
    addReceipt(world, { id: 'retried', lastAttemptAt: NOW });
    world.addMessage();
    await world.service.recoverProviderEvents();
    expect(world.message().openedAt).toEqual(NOW);
  });

  it('gets to every email, a hundred at a time', async () => {
    const world = createEmailWorld();
    for (let index = 0; index < 100; index += 1)
      for (const type of ['email.sent', 'email.opened'])
        addReceipt(world, {
          eventType: type,
          id: `${type}-${index}`,
          lastAttemptAt: later(-1),
          providerMessageId: `unknown-${index}`,
        });
    addReceipt(world, {
      id: 'retried',
      lastAttemptAt: NOW,
      providerMessageId: 'provider-1',
    });
    world.addMessage();
    vi.setSystemTime(later(1));
    await world.service.recoverProviderEvents();
    expect(world.message().openedAt ?? null).toBeNull();
    await world.service.recoverProviderEvents();
    expect(world.message().openedAt).toEqual(NOW);

    // One never tried comes before all that were.
    world.addMessage({
      clickTokenHash: 'new',
      deliveryId: 'delivery-2',
      id: 'message-2',
      providerMessageId: 'provider-2',
    });
    addReceipt(world, { id: 'new', providerMessageId: 'provider-2' });
    await world.service.recoverProviderEvents();
    expect(world.tables.table('emailMessage')[1].openedAt).toEqual(NOW);
  });
});

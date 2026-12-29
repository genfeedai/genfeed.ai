import { CredentialCryptoService } from '@api/collections/credentials/services/credential-crypto.service';
import type { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { NotificationsService } from '@api/services/notifications/notifications.service';
import { SystemNotificationDeliveryError } from '@api/services/notifications/system-notification-delivery.error';
import {
  MAX_EVENT_AGE_MS,
  NO_DESTINATION_RETRY_MS,
  SystemEventDeliveryService,
} from '@api/services/system-events/system-event-delivery.service';
import {
  MAX_EVENT_ATTEMPTS,
  RECOVER_BATCH_SIZE,
  SystemEventsService,
} from '@api/services/system-events/system-events.service';
import { SystemNotificationDestinationsService } from '@api/services/system-events/system-notification-destinations.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { DEFAULT_PLATFORM_FEATURE_SETTINGS } from '@genfeedai/contracts/constants';
import { asConfigService } from '@libs/config/config.mock';
import {
  SYSTEM_EVENT_TYPES,
  type SystemEvent,
  type SystemNotificationTarget,
} from '@libs/interfaces/system-event.interface';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { BadRequestException } from '@nestjs/common';
import type Stripe from 'stripe';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const NOW = new Date('2026-09-23T12:00:00Z');
const SINCE = new Date('2026-09-23T00:00:00Z');
const later = (ms: number) => new Date(NOW.getTime() + ms);
const EVENT_ID = 'user.created/u1';
const LEASE = { leaseToken: null, leaseUntil: null };
const STATUS = {
  discord: { isReady: true },
  transportConfigured: true,
};

/** The real outbox, delivery and destinations on fake tables and a fake sender. */
function createWorld() {
  /** The database fills in when a new row is due. */
  const dueAtOnce = (row: Row) => ({
    nextAttemptAt: row.nextAttemptAt ?? new Date(),
  });
  const tables = createInMemoryTables({
    computed: { systemEventDelivery: dueAtOnce, systemEventWebhook: dueAtOnce },
    defaults: {
      systemEventDelivery: { attempts: 0 },
      systemEventWebhook: { attempts: 0 },
    },
    relations: {
      systemEventDelivery: {
        destination: {
          from: 'destinationId',
          table: 'systemNotificationDestination',
          to: 'id',
        },
        event: { from: 'eventId', table: 'systemEventWebhook', to: 'id' },
      },
      systemEventWebhook: {
        deliveries: {
          from: 'id',
          isMany: true,
          table: 'systemEventDelivery',
          to: 'eventId',
        },
      },
    },
    unique: {
      systemEventDelivery: ['eventId', 'destinationId'],
      systemEventWebhook: ['id'],
      systemNotificationSettings: ['id'],
    },
  });
  const events = () => tables.table('systemEventWebhook');
  const deliveries = () => tables.table('systemEventDelivery');

  /** What happens elsewhere just before a query, once. */
  const beforeQuery = new Map<string, () => void>();
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      methods: {
        $executeRaw: async () => 0,
        // The one raw query: accounts without a signup event, and deletion
        // requests without theirs.
        $queryRaw: async (_sql: TemplateStringsArray, since: Date) =>
          [
            { column: 'createdAt', type: 'user.created' },
            { column: 'deletionRequestedAt', type: 'user.deletion_requested' },
          ].flatMap(({ column, type }) =>
            tables
              .table('user')
              .filter(
                ({ [column]: at, id, isDeleted }) =>
                  !isDeleted &&
                  at instanceof Date &&
                  at >= since &&
                  !events().some((event) => event.id === `${type}/${id}`),
              )
              .map(({ id }) => ({ id, type })),
          ),
      },
      onQuery: (statement) => {
        const happen = beforeQuery.get(statement);
        beforeQuery.delete(statement);
        happen?.();
      },
    }) as object,
  );

  const sender = {
    /** Runs on each message; throw to make the provider refuse it. */
    onSend: (_target: SystemNotificationTarget): void => undefined,
    sent: [] as Array<{
      event: SystemEvent;
      key: string;
      target: SystemNotificationTarget;
    }>,
    status: async (): Promise<unknown> => STATUS,
  };
  const notifications = {
    deliverSystemNotification: async (
      event: SystemEvent,
      target: SystemNotificationTarget,
      key: string,
    ) => {
      sender.onSend(target);
      sender.sent.push({ event, key, target });
    },
    systemNotificationStatus: () => sender.status(),
  } as unknown as NotificationsService;

  const recording = { isResolved: true, since: SINCE as Date | null };
  const logger = createMockLogger();
  const destinations = new SystemNotificationDestinationsService(
    prisma,
    new CredentialCryptoService(
      asConfigService({ tokenEncryptionKey: 'a'.repeat(64) }),
    ),
    notifications,
  );
  const service = new SystemEventsService(
    new SystemEventDeliveryService(prisma, destinations, notifications, logger),
    destinations,
    prisma,
    {
      getFeatureSettingsState: async () => ({
        isResolved: recording.isResolved,
        settings: {
          ...DEFAULT_PLATFORM_FEATURE_SETTINGS,
          systemEventsEnabledAt: recording.since?.toISOString() ?? null,
        },
      }),
    } as unknown as PlatformSettingsService,
    logger,
    notifications,
  );

  return {
    addDelivery: (row: Row = {}) =>
      tables.insert('systemEventDelivery', {
        destinationId: 'dest-1',
        eventId: EVENT_ID,
        ...row,
      }),
    /** Adds an email destination that wants signups. */
    addDestination: (row: Row = {}) =>
      tables.insert('systemNotificationDestination', {
        address: 'ops@example.com',
        eventTypes: ['user.created'],
        id: 'dest-1',
        isEnabled: true,
        label: 'Ops',
        provider: 'email',
        ...row,
      }),
    addEvent: (row: Row = {}) => {
      const { id = EVENT_ID, occurredAt = NOW, type = 'user.created' } = row;
      return tables.insert('systemEventWebhook', {
        id,
        occurredAt,
        payload: JSON.stringify({
          data: { objectId: 'u1' },
          id,
          occurredAt,
          type,
          version: 1,
        }),
        type,
        ...row,
      });
    },
    beforeQuery,
    deliveries,
    destinations,
    events,
    logger,
    recording,
    sender,
    service,
    tables,
  };
}

const signup = (change: Partial<SystemEvent> = {}): SystemEvent => ({
  data: { objectId: 'u1' },
  id: EVENT_ID,
  occurredAt: NOW.toISOString(),
  type: 'user.created',
  version: 1,
  ...change,
});

describe('system event outbox', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('account deletion requests', () => {
    const old = new Date('2025-01-01T00:00:00Z');

    it('alerts the operator once about a request on an old account', async () => {
      const { addDestination, sender, service, tables } = createWorld();
      addDestination({ eventTypes: ['user.deletion_requested'] });
      tables.insert('user', {
        createdAt: old,
        deletionRequestedAt: NOW,
        email: 'leaving@example.com',
        id: 'u1',
      });
      tables.insert('user', { createdAt: old, id: 'u2' });
      await service.recover();
      await service.recover();
      expect(sender.sent.map(({ event }) => event)).toEqual([
        {
          data: { email: 'leaving@example.com', objectId: 'u1' },
          id: 'user.deletion_requested/u1',
          occurredAt: NOW.toISOString(),
          type: 'user.deletion_requested',
          version: 1,
        },
      ]);
    });

    it('stays silent about a request made before recording began', async () => {
      const { events, service, tables } = createWorld();
      tables.insert('user', {
        createdAt: old,
        deletionRequestedAt: new Date(SINCE.getTime() - 1),
        id: 'u1',
      });
      await service.recover();
      expect(events()).toHaveLength(0);
    });
  });

  describe('recording', () => {
    it('stores an event once, as it first came in', async () => {
      const { events, service } = createWorld();
      const first = signup({ occurredAt: SINCE.toISOString() });
      await service.record(first);
      await service.record(signup({ data: { objectId: 'other' } }));
      expect(events()).toHaveLength(1);
      expect(events()[0]).toMatchObject({
        id: EVENT_ID,
        occurredAt: SINCE,
        type: 'user.created',
      });
      expect(JSON.parse(String(events()[0].payload))).toEqual(first);
    });

    it.each([
      ['recording is off', true, null, 0],
      ['it happened before recording began', true, later(1), 0],
      ['it happened as recording began', true, NOW, 1],
      ['the switch cannot be read yet (#5468)', false, null, 1],
    ])('when %s', async (_name, isResolved, since, count) => {
      const { events, recording, service, tables } = createWorld();
      Object.assign(recording, { isResolved, since });
      tables.insert('user', { createdAt: NOW, id: 'u2' });
      await service.record(signup());
      await service.recordSignup('u2');
      expect(events()).toHaveLength(count * 2);
    });

    it.each([
      ['new@example.com', { email: 'new@example.com', objectId: 'u1' }],
      [null, { objectId: 'u1' }],
    ])('stores the signup of an account with email %s', async (email, data) => {
      const { events, service, tables } = createWorld();
      tables.insert('user', { createdAt: NOW, email, id: 'u1' });
      await service.recordSignup('u1');
      expect(JSON.parse(String(events()[0].payload))).toEqual(signup({ data }));
    });

    it('stores no signup of a deleted or unknown account', async () => {
      const { events, service, tables } = createWorld();
      tables.insert('user', { id: 'u1', isDeleted: true });
      await service.recordSignup('u1');
      await service.recordSignup('u2');
      expect(events()).toEqual([]);
    });

    it('stores live payment events and leaves test ones', async () => {
      const { events, service } = createWorld();
      const event = (id: string, livemode: boolean) =>
        ({
          created: NOW.getTime() / 1000,
          data: {
            object: { customer: 'cus_1', id: 'sub_1', status: 'active' },
          },
          id,
          livemode,
          type: 'customer.subscription.created',
        }) as unknown as Stripe.Event;
      await service.recordStripeEvent(event('evt_test', false));
      await service.recordStripeEvent(event('evt_live', true));
      expect(events()).toMatchObject([
        { id: 'evt_live', occurredAt: NOW, type: 'subscription.created' },
      ]);
    });

    it('picks up signups it missed, and only those since recording began', async () => {
      const { addDestination, events, sender, service, tables } = createWorld();
      addDestination();
      tables.insert('user', { createdAt: NOW, id: 'missed' });
      tables.insert('user', { createdAt: later(-MAX_EVENT_AGE_MS), id: 'old' });
      await service.recover();
      await service.recover();
      expect(events().map(({ id }) => id)).toEqual(['user.created/missed']);
      expect(sender.sent).toHaveLength(1);
    });
  });

  describe('a sweep', () => {
    it('sends an event to each destination that wants it, once', async () => {
      const world = createWorld();
      const webhookUrl = 'https://discord.com/api/webhooks/1234567890/token';
      const discord = await world.destinations.save({
        address: webhookUrl,
        eventTypes: ['user.created'],
        isEnabled: true,
        label: 'Alerts',
        provider: 'discord',
      });
      world.addDestination();
      world.addDestination({ eventTypes: ['payment.failed'], id: 'dest-2' });
      world.addDestination({ id: 'dest-3', isEnabled: false });
      world.addDestination({ id: 'dest-4', isDeleted: true });
      world.addEvent();

      await world.service.recover();
      await world.service.recover();

      const keys = world
        .deliveries()
        .map(({ destinationId, id }) => [destinationId, `system/${id}`]);
      expect(keys.map(([destinationId]) => destinationId)).toEqual([
        discord.id,
        'dest-1',
      ]);
      expect(world.sender.sent).toEqual([
        {
          event: signup(),
          key: keys[0][1],
          target: { provider: 'discord', webhookUrl },
        },
        {
          event: signup(),
          key: keys[1][1],
          target: { address: 'ops@example.com', provider: 'email' },
        },
      ]);
      expect(world.events()).toMatchObject([
        { ...LEASE, attempts: 1, deliveredAt: NOW, lastStatusCode: 200 },
      ]);
    });

    it('waits while the recording switch cannot be read (#5468)', async () => {
      const world = createWorld();
      world.addDestination();
      world.addEvent();
      world.tables.insert('user', { createdAt: NOW, id: 'u2' });
      world.recording.isResolved = false;
      const before = structuredClone(world.events());
      await world.service.recover();
      expect(world.events()).toEqual(before);
      expect(world.sender.sent).toEqual([]);
    });

    const NOT_DUE = [
      { deliveredAt: NOW },
      { failedAt: NOW },
      { isDeleted: true },
      { leaseToken: 'other', leaseUntil: later(1) },
      { skippedAt: NOW },
    ];
    it.each([...NOT_DUE, { nextAttemptAt: later(1) }])(
      'leaves an event with %j',
      async (change) => {
        const world = createWorld();
        world.addDestination();
        world.addEvent(change);
        const before = structuredClone(world.events());
        await world.service.recover();
        expect(world.events()).toEqual(before);
        expect(world.sender.sent).toEqual([]);
      },
    );

    it.each(NOT_DUE)(
      'leaves an event that gets %j just before it is claimed',
      async (change) => {
        const world = createWorld();
        world.addDestination();
        world.addEvent({ destinationsResolvedAt: SINCE });
        world.addDelivery();
        world.beforeQuery.set('systemEventWebhook.updateMany', () => {
          Object.assign(world.events()[0], change);
        });
        await world.service.recover();
        expect(world.events()).toMatchObject([{ attempts: 0, ...change }]);
        expect(world.sender.sent).toEqual([]);
      },
    );

    it.each(NOT_DUE)(
      'reaches a due event behind a whole batch with %j',
      async (change) => {
        const world = createWorld();
        world.addDestination();
        for (let index = 0; index < RECOVER_BATCH_SIZE; index += 1)
          world.addEvent({
            ...change,
            id: `event-${index}`,
            nextAttemptAt: SINCE,
          });
        world.addEvent();
        await world.service.recover();
        expect(world.sender.sent).toMatchObject([{ event: { id: EVENT_ID } }]);
      },
    );

    it('takes over an event whose lease ran out, and leases it for two minutes', async () => {
      const world = createWorld();
      world.addDestination();
      world.addEvent({ leaseToken: 'crashed', leaseUntil: NOW });
      let during: Row = {};
      world.sender.onSend = () => {
        during = structuredClone(world.events()[0]);
      };
      await world.service.recover();
      expect(during.leaseUntil).toEqual(later(120_000));
      expect(during.leaseToken).not.toBe('crashed');
      expect(world.events()).toMatchObject([{ ...LEASE, deliveredAt: NOW }]);
    });

    it('takes a bounded batch, longest due first', async () => {
      const world = createWorld();
      world.addDestination();
      for (let index = 0; index <= RECOVER_BATCH_SIZE; index += 1)
        world.addEvent({
          id: `event-${index}`,
          nextAttemptAt: later(index - RECOVER_BATCH_SIZE),
        });
      // The one due last comes first in the table.
      world.events().reverse();
      const waiting = () =>
        world
          .events()
          .filter(({ deliveredAt }) => !deliveredAt)
          .map(({ id }) => id);
      await world.service.recover();
      expect(waiting()).toEqual([`event-${RECOVER_BATCH_SIZE}`]);
      await world.service.recover();
      expect(waiting()).toEqual([]);
    });

    it('holds a fresh event until there is a destination', async () => {
      const world = createWorld();
      world.addEvent();
      await world.service.recover();
      expect(world.events()).toMatchObject([
        { ...LEASE, nextAttemptAt: later(NO_DESTINATION_RETRY_MS) },
      ]);
      world.addDestination();
      vi.setSystemTime(later(NO_DESTINATION_RETRY_MS));
      await world.service.recover();
      expect(world.sender.sent).toHaveLength(1);
    });

    it('drops an event that is too old to announce', async () => {
      const world = createWorld();
      world.recording.since = later(-2 * MAX_EVENT_AGE_MS);
      world.addDestination();
      world.addEvent({ occurredAt: later(-MAX_EVENT_AGE_MS - 1) });
      await world.service.recover();
      expect(world.sender.sent).toEqual([]);
      expect(world.events()).toMatchObject([{ ...LEASE, skippedAt: NOW }]);
      expect(world.events()[0].deliveredAt ?? null).toBeNull();
    });
  });

  describe('an event the operator does not want', () => {
    type World = ReturnType<typeof createWorld>;
    const REASONS: Array<[string, (world: World) => unknown]> = [
      [
        'notifications are off',
        ({ service }) =>
          service.configure({
            enabled: false,
            eventTypes: [...SYSTEM_EVENT_TYPES],
          }),
      ],
      [
        'its type is not chosen',
        ({ service }) =>
          service.configure({ enabled: true, eventTypes: ['payment.failed'] }),
      ],
      [
        'recording is off',
        ({ recording }) => {
          recording.since = null;
        },
      ],
      [
        'it happened before recording began',
        ({ recording }) => {
          recording.since = later(1);
        },
      ],
    ];

    it.each(REASONS)('is skipped when %s', async (_name, prepare) => {
      const world = createWorld();
      world.addDestination();
      world.addEvent();
      const untouched = [
        { deliveredAt: SINCE, destinationId: 'dest-2' },
        { destinationId: 'dest-3', skippedAt: SINCE },
        { destinationId: 'dest-4', isDeleted: true },
        { eventId: 'other' },
      ].map((row) => world.addDelivery(row));
      const before = structuredClone(untouched);
      const open = world.addDelivery({
        leaseToken: 'old',
        leaseUntil: later(1),
      });
      await prepare(world);

      await world.service.recover();

      expect(world.sender.sent).toEqual([]);
      expect(world.events()).toMatchObject([{ ...LEASE, skippedAt: NOW }]);
      expect(open).toMatchObject({ ...LEASE, skippedAt: NOW });
      expect(untouched).toEqual(before);
    });
  });

  describe('a failure', () => {
    it('keeps the status the provider gave, and tries again later', async () => {
      const world = createWorld();
      world.addDestination();
      world.addEvent();
      world.sender.onSend = () => {
        throw new SystemNotificationDeliveryError('rejected', 503);
      };
      await world.service.recover();
      expect(world.events()).toMatchObject([
        { ...LEASE, lastStatusCode: 503, nextAttemptAt: later(30_000) },
      ]);
      world.sender.onSend = () => undefined;
      vi.setSystemTime(later(30_000));
      await world.service.recover();
      expect(world.sender.sent).toHaveLength(1);
      expect(world.events()).toMatchObject([{ lastStatusCode: 200 }]);
    });

    it.each([
      [0, 30_000],
      [1, 60_000],
      [6, 1_920_000],
      [7, 3_600_000],
      [MAX_EVENT_ATTEMPTS - 2, 3_600_000],
    ])(
      'after %i attempts puts off an unreadable event by %i ms',
      async (attempts, wait) => {
        const world = createWorld();
        world.addDestination();
        world.addEvent({ attempts, lastStatusCode: 503, payload: 'secret {' });
        world.addEvent({ id: 'readable' });
        await world.service.recover();
        expect(world.events()).toMatchObject([
          {
            ...LEASE,
            attempts: attempts + 1,
            lastStatusCode: null,
            nextAttemptAt: later(wait),
          },
          { deliveredAt: NOW },
        ]);
        expect(world.events()[0].failedAt ?? null).toBeNull();
        // Neither the payload nor the error is logged.
        expect(world.logger.warn).toHaveBeenCalledExactlyOnceWith(
          'System event delivery will retry',
          { eventId: EVENT_ID, statusCode: null },
        );
      },
    );

    it('ends an event at the attempt cap, until an operator retries it (#6110)', async () => {
      const world = createWorld();
      world.addDestination();
      const event = world.addEvent({
        attempts: MAX_EVENT_ATTEMPTS - 1,
        lastStatusCode: 503,
        payload: '{',
      });
      await world.service.recover();
      expect(event).toMatchObject({
        ...LEASE,
        failedAt: NOW,
        lastStatusCode: null,
      });
      expect(event.skippedAt ?? null).toBeNull();
      expect(world.logger.warn).toHaveBeenCalledExactlyOnceWith(
        'System event delivery failed permanently',
        { eventId: EVENT_ID, statusCode: null },
      );

      event.payload = JSON.stringify(signup());
      vi.setSystemTime(later(MAX_EVENT_AGE_MS / 2));
      await world.service.recover();
      expect(world.sender.sent).toEqual([]);

      await world.service.retry(EVENT_ID);
      expect(event).toMatchObject({ ...LEASE, attempts: 0, failedAt: null });
      await world.service.recover();
      expect(world.sender.sent).toHaveLength(1);
    });

    it.each([
      ['delivered', 0, () => undefined],
      [
        'put off',
        0,
        () => {
          throw new Error('Database unavailable');
        },
      ],
      [
        'ended',
        MAX_EVENT_ATTEMPTS - 1,
        () => {
          throw new Error('Database unavailable');
        },
      ],
    ])(
      'an event another worker took over or deleted is not %s by the first',
      async (_name, attempts, happen) => {
        for (const change of [{ leaseToken: 'other' }, { isDeleted: true }]) {
          const world = createWorld();
          world.addDestination();
          const event = world.addEvent({ attempts });
          let taken: Row = {};
          world.beforeQuery.set('systemNotificationSettings.findUnique', () => {
            Object.assign(event, change);
            taken = structuredClone(event);
            happen();
          });
          await world.service.recover();
          expect(event).toEqual({ ...taken, updatedAt: event.updatedAt });
        }
      },
    );

    it.each([true, false])(
      'an event taken over or deleted is not skipped by the first (deleted: %s)',
      async (isDeleted) => {
        const world = createWorld();
        const event = world.addEvent();
        await world.service.configure({ enabled: false, eventTypes: [] });
        world.beforeQuery.set('systemEventDelivery.updateMany', () => {
          Object.assign(
            event,
            isDeleted ? { isDeleted } : { leaseToken: 'other' },
          );
        });
        await world.service.recover();
        expect(event.skippedAt ?? null).toBeNull();
      },
    );
  });

  describe('retrying by hand', () => {
    it.each([{ deliveredAt: SINCE }, { skippedAt: SINCE }])(
      'changes nothing about an event with %j',
      async (row) => {
        const world = createWorld();
        world.addEvent({ ...row, failedAt: SINCE });
        const before = structuredClone(world.events());
        await world.service.retry(EVENT_ID);
        expect(world.events()).toEqual(before);
      },
    );

    it('answers not found for an unknown or deleted event', async () => {
      const world = createWorld();
      world.addEvent({ isDeleted: true });
      for (const id of [EVENT_ID, 'unknown'])
        await expect(world.service.retry(id)).rejects.toBeInstanceOf(
          NotFoundException,
        );
    });

    it('makes a waiting event due, without touching its lease or others', async () => {
      const world = createWorld();
      const lease = { leaseToken: 'worker', leaseUntil: later(1) };
      world.addEvent({ ...lease, attempts: 3, nextAttemptAt: later(1) });
      world.addEvent({ id: 'other', nextAttemptAt: later(1) });
      await world.service.retry(EVENT_ID);
      expect(world.events()).toMatchObject([
        { ...lease, attempts: 3, nextAttemptAt: NOW },
        { nextAttemptAt: later(1) },
      ]);
    });

    it.each([
      { deliveredAt: SINCE },
      { failedAt: SINCE },
      { isDeleted: true },
      { skippedAt: SINCE },
    ])('leaves an event that just got %j', async (change) => {
      const world = createWorld();
      const event = world.addEvent({ nextAttemptAt: later(1) });
      world.beforeQuery.set('systemEventWebhook.updateMany', () => {
        Object.assign(event, change);
      });
      await world.service.retry(EVENT_ID);
      expect(event.nextAttemptAt).toEqual(later(1));
    });

    it('retries one delivery by its own id', async () => {
      const world = createWorld();
      world.addDestination();
      world.addEvent({ deliveredAt: SINCE, destinationsResolvedAt: SINCE });
      const { id } = world.addDelivery({ failedAt: SINCE });
      await world.service.retry(String(id));
      await world.service.recover();
      expect(world.sender.sent).toMatchObject([{ key: `system/${id}` }]);
    });

    it('reopens a failed event with its deliveries, or neither (#6110)', async () => {
      const world = createWorld();
      const event = world.addEvent({
        attempts: MAX_EVENT_ATTEMPTS,
        failedAt: SINCE,
      });
      const delivery = world.addDelivery({
        attempts: 3,
        leaseToken: 'stale',
        leaseUntil: later(1),
        nextAttemptAt: later(1),
      });
      const before = structuredClone([event, delivery]);
      world.beforeQuery.set('systemEventDelivery.updateMany', () => {
        throw new Error('Database unavailable');
      });
      await expect(world.service.retry(EVENT_ID)).rejects.toThrow(
        'Database unavailable',
      );
      expect([event, delivery]).toEqual(before);

      await world.service.retry(EVENT_ID);
      const reopened = { ...LEASE, attempts: 0, nextAttemptAt: NOW };
      expect(event).toMatchObject({ ...reopened, failedAt: null });
      expect(delivery).toMatchObject(reopened);
    });
  });

  describe('settings', () => {
    it.each([
      undefined,
      null,
      [],
      {},
      { enabled: 'yes', eventTypes: [] },
      { enabled: true },
      { enabled: true, eventTypes: 'user.created' },
      { enabled: true, eventTypes: ['user.created', 'not.an.event'] },
    ])('refuses %j', async (input) => {
      const { service, tables } = createWorld();
      await expect(service.configure(input)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(tables.table('systemNotificationSettings')).toEqual([]);
    });

    it('announces everything until they are saved, then what was chosen', async () => {
      const { service, tables } = createWorld();
      await expect(service.settings()).resolves.toEqual({
        enabled: true,
        eventTypes: [...SYSTEM_EVENT_TYPES],
      });
      await service.configure({
        enabled: true,
        eventTypes: ['user.created', 'user.created'],
      });
      await expect(service.settings()).resolves.toEqual({
        enabled: true,
        eventTypes: ['user.created'],
      });
      await service.configure({ enabled: false, eventTypes: [] });
      await expect(service.settings()).resolves.toEqual({
        enabled: false,
        eventTypes: [],
      });
      expect(tables.table('systemNotificationSettings')).toHaveLength(1);
    });
  });

  describe('the overview', () => {
    it('shows the settings, destinations and signups seen', async () => {
      const world = createWorld();
      world.addDestination();
      world.addEvent();
      world.addEvent({ id: 'user.created/u2', occurredAt: SINCE });
      world.addEvent({ id: 'gone', isDeleted: true, occurredAt: later(-1e9) });
      world.addEvent({
        id: 'evt_1',
        occurredAt: later(-1e9),
        type: 'payment.failed',
      });
      await expect(world.service.overview()).resolves.toEqual({
        configuration: {
          ...STATUS,
          enabled: true,
          eventTypes: [...SYSTEM_EVENT_TYPES],
          recordingEnabled: true,
        },
        deliveries: [],
        destinations: [
          {
            address: 'ops@example.com',
            eventTypes: ['user.created'],
            hasCredentials: false,
            id: 'dest-1',
            isEnabled: true,
            label: 'Ops',
            provider: 'email',
          },
        ],
        id: 'system-notifications',
        observedSignups: 2,
        signupObservationStart: SINCE.toISOString(),
      });
    });

    it('still opens when the sender cannot be reached', async () => {
      const { recording, sender, service } = createWorld();
      recording.since = null;
      sender.status = async () => {
        throw new Error('Unreachable');
      };
      await expect(service.overview()).resolves.toMatchObject({
        configuration: {
          discord: null,
          recordingEnabled: false,
          transportConfigured: false,
        },
        observedSignups: 0,
        signupObservationStart: null,
      });
    });

    it.each([
      ['pending', {}, {}],
      ['pending', { leaseUntil: NOW }, {}],
      ['sending', { attempts: 1, leaseUntil: later(1) }, {}],
      ['failed', { attempts: 1 }, {}],
      ['failed', { failedAt: NOW }, {}],
      ['failed', {}, { failedAt: NOW }],
      ['skipped', { attempts: 1, skippedAt: NOW }, {}],
      ['skipped', { skippedAt: NOW }, { failedAt: NOW }],
      ['delivered', { attempts: 1, deliveredAt: NOW }, { failedAt: NOW }],
    ])(
      'shows as %s a delivery with %j of an event with %j',
      async (status, delivery, event) => {
        const world = createWorld();
        world.addEvent(event);
        const { attempts, id } = world.addDelivery(delivery);
        const { deliveries } = await world.service.overview();
        // The payload, which holds the member's email, is not part of it.
        expect(deliveries).toEqual([
          {
            attempts,
            deliveredAt: status === 'delivered' ? NOW.toISOString() : null,
            destinationId: 'dest-1',
            eventId: EVENT_ID,
            id,
            occurredAt: NOW.toISOString(),
            status,
            type: 'user.created',
          },
        ]);
      },
    );

    it('shows a failed event that never got to a destination', async () => {
      const world = createWorld();
      world.addEvent({ attempts: MAX_EVENT_ATTEMPTS, failedAt: NOW });
      world.addDelivery({ isDeleted: true });
      world.addEvent({ failedAt: NOW, id: 'gone', isDeleted: true });
      world.addEvent({ id: 'waiting' });
      const { deliveries } = await world.service.overview();
      expect(deliveries).toEqual([
        {
          attempts: MAX_EVENT_ATTEMPTS,
          deliveredAt: null,
          destinationId: null,
          eventId: EVENT_ID,
          id: EVENT_ID,
          occurredAt: NOW.toISOString(),
          status: 'failed',
          type: 'user.created',
        },
      ]);
    });

    it('shows the 50 latest of both', async () => {
      const world = createWorld();
      for (let index = 0; index <= 50; index += 1) {
        world.addEvent({ failedAt: later(index), id: `failed-${index}` });
        world.addEvent({ id: `sent-${index}` });
        world.addDelivery({
          createdAt: later(index),
          eventId: `sent-${index}`,
        });
      }
      const { deliveries } = await world.service.overview();
      const latest = (name: string) =>
        Array.from({ length: 50 }, (_, index) => `${name}-${50 - index}`);
      expect(deliveries.map(({ eventId }) => eventId)).toEqual([
        ...latest('failed'),
        ...latest('sent'),
      ]);
    });
  });
});

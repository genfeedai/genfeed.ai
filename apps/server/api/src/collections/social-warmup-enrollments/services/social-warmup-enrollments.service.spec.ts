import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { SocialWarmupEnrollmentsService } from '@api/collections/social-warmup-enrollments/services/social-warmup-enrollments.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import {
  CredentialPlatform,
  SocialWarmupSignalSource as Source,
  SocialWarmupEnrollmentState as State,
  SocialWarmupSignalStatus as Status,
} from '@genfeedai/contracts';
import {
  instagramAuthorizedSignalEvidenceKeys,
  instagramAuthorizedSignalsSnapshotSchema,
} from '@genfeedai/contracts/api-types/contracts/instagram-authorized-signals.contract';
import {
  linkedinAuthorizedSignalEvidenceKeys,
  linkedinAuthorizedSignalsSnapshotSchema,
} from '@genfeedai/contracts/api-types/contracts/linkedin-authorized-signals.contract';
import {
  getCurrentSocialWarmupBlueprint,
  TIKTOK_SOCIAL_WARMUP_BLUEPRINT as TIKTOK,
} from '@genfeedai/contracts/api-types/contracts/social-warmup-blueprint.contract';
import {
  SOCIAL_WARMUP_TELEMETRY_EVENT as EVENT,
  listSocialWarmupJourneyChecks,
} from '@genfeedai/contracts/api-types/contracts/social-warmup-journey.contract';
import {
  tiktokAuthorizedSignalEvidenceKeys,
  tiktokAuthorizedSignalsSnapshotSchema,
} from '@genfeedai/contracts/api-types/contracts/tiktok-authorized-signals.contract';
import {
  twitterAuthorizedSignalEvidenceKeys,
  twitterAuthorizedSignalsSnapshotSchema,
} from '@genfeedai/contracts/api-types/contracts/twitter-authorized-signals.contract';
import {
  youtubeAuthorizedSignalEvidenceKeys,
  youtubeAuthorizedSignalsSnapshotSchema,
} from '@genfeedai/contracts/api-types/contracts/youtube-authorized-signals.contract';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

vi.unmock('@genfeedai/prisma');

const NOW = new Date('2026-08-11T09:00:00.000Z');
const OBSERVED_AT = '2026-08-11T08:00:00.000Z';
const STALE_AT = '2026-08-18T08:00:00.000Z';
const OWNER = { brandId: 'brand-1', organizationId: 'org-1' };
const CONTEXT = { ...OWNER, userId: 'user-1' };
const OUTSIDERS = [
  ['another organization', { ...CONTEXT, organizationId: 'org-2' }],
  ['another brand', { ...CONTEXT, brandId: 'brand-2' }],
] as const;
const DAY = 24 * 60 * 60 * 1000;
const ITEM = 'watch-niche-content';
/** What disconnecting a channel leaves of its row. */
const REMOVED = { isConnected: false, isDeleted: true };
const LIST = { isDeleted: false, limit: 10, page: 1, sort: 'createdAt: -1' };

/** The live rows of an enrollment or signal that may exist only once. */
const alive = (index: string, ...columns: string[]) => ({
  columns,
  index,
  where: { isDeleted: false },
});

function createWorld() {
  const child = (table: string) => ({
    from: 'id',
    isMany: true as const,
    shared: ['brandId', 'organizationId'],
    table,
    to: 'enrollmentId',
  });
  const tables = createInMemoryTables({
    computed: {
      socialWarmupEvent: ({ occurredAt }) => ({
        occurredAt: occurredAt ?? new Date(),
      }),
    },
    relations: {
      socialWarmupEnrollment: {
        credential: { from: 'credentialId', table: 'credential', to: 'id' },
        events: child('socialWarmupEvent'),
        signals: child('socialWarmupSignal'),
      },
    },
    unique: {
      socialWarmupEnrollment: alive(
        'social_warmup_enrollments_org_credential_alive_key',
        'organizationId',
        'credentialId',
      ),
      socialWarmupSignal: alive(
        'social_warmup_signals_enrollment_key_alive_key',
        'enrollmentId',
        'key',
      ),
    },
  });
  const log = vi.fn();
  const prisma = createInMemoryPrisma(tables, {
    methods: {
      $transaction: (writes: Promise<unknown>[]) => Promise.all(writes),
    },
  });
  const service = new SocialWarmupEnrollmentsService(
    asPrismaService(prisma as object),
    createMockLogger({ log }),
  );
  const addAccount = ({
    platform = CredentialPlatform.TIKTOK,
    ...values
  }: Row = {}): Row =>
    tables.insert('credential', {
      ...OWNER,
      id: 'account-1',
      isConnected: true,
      // As the database spells it.
      platform: String(platform).toUpperCase(),
      warmupSignals: {},
      ...values,
    });
  const enroll = (credentialId = 'account-1') =>
    service.enrollScoped({ credentialId }, CONTEXT);
  return {
    addAccount,
    enroll,
    enrollments: tables.table('socialWarmupEnrollment'),
    events: tables.table('socialWarmupEvent'),
    insert: tables.insert,
    log,
    service,
    signals: tables.table('socialWarmupSignal'),
  };
}

/** What a signal says of an account, without the row's own columns. */
const facts = (signal: Row) => ({
  key: signal.key,
  source: signal.source,
  status: signal.status,
});

describe('SocialWarmupEnrollmentsService', () => {
  let world: ReturnType<typeof createWorld>;

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    world = createWorld();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const later = (days: number) =>
    vi.setSystemTime(new Date(NOW.getTime() + days * DAY));

  describe('enrolling', () => {
    it('stores the account, the pinned blueprint, its first phase and the actor', async () => {
      world.addAccount();

      const enrollment = await world.enroll();

      const stored = {
        ...OWNER,
        blueprintId: TIKTOK.id,
        blueprintVersion: TIKTOK.version,
        credentialId: 'account-1',
        currentPhaseId: TIKTOK.phases[0].id,
        enrolledByUserId: 'user-1',
        startedAt: NOW,
        state: State.ENROLLED,
      };
      expect(world.enrollments).toEqual([expect.objectContaining(stored)]);
      expect(enrollment).toMatchObject({
        ...stored,
        completedItemIds: [],
        isCredentialConnected: true,
        signals: [],
      });
      expect(enrollment.reconnect).toBeUndefined();
      expect(world.log.mock.calls).toEqual([
        [
          EVENT.enrolled,
          {
            ...OWNER,
            blueprintId: TIKTOK.id,
            blueprintVersion: TIKTOK.version,
            credentialId: 'account-1',
            enrollmentId: enrollment.id,
            platform: CredentialPlatform.TIKTOK,
            state: State.ENROLLED,
          },
        ],
      ]);
    });

    it('keeps the first enrollment of an account, also when two start at once', async () => {
      world.addAccount();

      const [first, second] = await Promise.all([
        world.enroll(),
        world.enroll(),
      ]);
      await world.service.completeItemScoped(first.id, ITEM, {}, CONTEXT);
      const third = await world.enroll();

      expect(second.id).toBe(first.id);
      expect(third).toMatchObject({
        completedItemIds: [ITEM],
        id: first.id,
        state: State.IN_PROGRESS,
      });
      expect(world.enrollments).toHaveLength(1);
    });

    it('keeps two accounts of a brand apart', async () => {
      world.addAccount();
      world.addAccount({ id: 'account-2' });
      const first = await world.enroll();
      await world.enroll('account-2');

      await world.service.completeItemScoped(first.id, ITEM, {}, CONTEXT);

      expect(
        world.enrollments.map(({ credentialId, state }) => [
          credentialId,
          state,
        ]),
      ).toEqual([
        ['account-1', State.IN_PROGRESS],
        ['account-2', State.ENROLLED],
      ]);
      const second = await world.enroll('account-2');
      expect(second.completedItemIds).toEqual([]);
    });

    it.each([
      ['another organization', { organizationId: 'org-2' }],
      ['another brand', { brandId: 'brand-2' }],
      ['a removed channel', REMOVED],
    ])('refuses an account of %s', async (_, values) => {
      world.addAccount(values);

      await expect(world.enroll()).rejects.toBeInstanceOf(NotFoundException);
      expect(world.enrollments).toEqual([]);
    });

    it.each([
      [CredentialPlatform.FACEBOOK, /readiness-only/i],
      [CredentialPlatform.THREADS, /readiness-only/i],
      [CredentialPlatform.SNAPCHAT, /not supported/i],
      [CredentialPlatform.WORDPRESS, /not supported/i],
      [CredentialPlatform.SHOPIFY, /not supported/i],
      [CredentialPlatform.GOOGLE_ADS, /not supported/i],
    ])('refuses %s, which has no blueprint', async (platform, reason) => {
      world.addAccount({ platform });

      await expect(world.enroll()).rejects.toThrow(reason);
      expect(world.enrollments).toEqual([]);
    });

    it.each([
      CredentialPlatform.INSTAGRAM,
      CredentialPlatform.LINKEDIN,
      CredentialPlatform.TIKTOK,
      CredentialPlatform.TWITTER,
      CredentialPlatform.YOUTUBE,
    ])('gives %s its own blueprint', async (platform) => {
      world.addAccount({ platform });

      const { blueprintId } = await world.enroll();

      const blueprint = getCurrentSocialWarmupBlueprint(platform);
      expect(blueprint?.platform).toBe(platform);
      expect(blueprintId).toBe(blueprint?.id);
    });

    it('starts with what the account already told us', async () => {
      world.addAccount({
        platform: CredentialPlatform.TWITTER,
        warmupSignals: {
          twitterAuthorized: {
            evidence: [
              {
                fieldAvailability: { createdAt: 'available' },
                key: 'native-account-age',
                observedAt: OBSERVED_AT,
                provenance: 'platform_verified',
                reason: 'provider_error',
                scope: { missing: ['users.read'] },
                staleAt: STALE_AT,
                status: 'stale',
                value: { createdAt: '2018-01-01T00:00:00.000Z' },
              },
              { key: 'genfeed-activity', provenance: 'genfeed_observed' },
            ],
          },
        },
      });

      const enrollment = await world.enroll();

      expect(world.signals).toEqual([
        expect.objectContaining({
          ...OWNER,
          enrollmentId: enrollment.id,
          evidence: {
            fieldAvailability: { createdAt: 'available' },
            reason: 'provider_error',
            scope: { missing: ['users.read'] },
            value: { createdAt: '2018-01-01T00:00:00.000Z' },
          },
          key: 'native-account-age',
          observedAt: new Date(OBSERVED_AT),
          source: Source.PLATFORM,
          staleAt: new Date(STALE_AT),
          status: Status.STALE,
        }),
        expect.objectContaining({
          key: 'genfeed-activity',
          source: Source.GENFEED,
          status: Status.UNAVAILABLE,
        }),
      ]);
      expect(enrollment.signals.map((signal) => signal.key)).toEqual([
        'genfeed-activity',
        'native-account-age',
      ]);
    });
  });

  describe('checking items', () => {
    let id: string;

    beforeEach(async () => {
      world.addAccount();
      ({ id } = await world.enroll());
      world.log.mockClear();
    });

    it('keeps every confirmation and its undo, and reports the last one', async () => {
      const done = await world.service.completeItemScoped(
        id,
        ITEM,
        {},
        CONTEXT,
      );
      later(1);
      const undone = await world.service.reopenItemScoped(
        id,
        ITEM,
        { provenance: 'genfeed_observed' },
        { ...CONTEXT, userId: 'user-2' },
      );

      const event = { ...OWNER, enrollmentId: id, itemId: ITEM };
      const stored = [
        {
          ...event,
          action: 'COMPLETED',
          actorUserId: 'user-1',
          provenance: 'user_confirmed',
        },
        {
          ...event,
          action: 'REOPENED',
          actorUserId: 'user-2',
          provenance: 'genfeed_observed',
        },
      ];
      expect(world.events).toEqual(
        stored.map((row) => expect.objectContaining(row)),
      );
      expect(done).toMatchObject({
        completedItemIds: [ITEM],
        currentPhaseId: TIKTOK.phases[0].id,
        state: State.IN_PROGRESS,
      });
      expect(undone.completedItemIds).toEqual([]);
      expect(undone.events.map(({ action }) => action)).toEqual([
        'COMPLETED',
        'REOPENED',
      ]);
      expect(world.log.mock.calls).toEqual(
        [EVENT.checkCompleted, EVENT.checkReopened].map((name, index) => {
          const { brandId: _brandId, ...told } = stored[index];
          return [name, told];
        }),
      );
    });

    it('takes a graduation rule and refuses an item the blueprint lacks', async () => {
      const rule = 'genfeed-outcomes-reviewed';
      const enrollment = await world.service.completeItemScoped(
        id,
        rule,
        { provenance: 'user_confirmed' },
        CONTEXT,
      );
      expect(enrollment.completedItemIds).toEqual([rule]);
      expect(world.events[0].provenance).toBe('user_confirmed');

      await expect(
        world.service.completeItemScoped(id, 'made-up', {}, CONTEXT),
      ).rejects.toThrow(/'made-up' is not on blueprint/);
      expect(world.events).toHaveLength(1);
    });

    it.each(OUTSIDERS)('shows and changes nothing for %s', async (_, other) => {
      const signal = {
        key: 'x',
        source: Source.USER,
        status: Status.AVAILABLE,
      };
      for (const attempt of [
        () => world.service.findOneScoped(id, other),
        () => world.service.completeItemScoped(id, ITEM, {}, other),
        () => world.service.reopenItemScoped(id, ITEM, {}, other),
        () => world.service.upsertSignalScoped(id, signal, other),
      ])
        await expect(attempt()).rejects.toBeInstanceOf(NotFoundException);
      expect((await world.service.findAllScoped(other, LIST)).total).toBe(0);

      expect(world.events).toEqual([]);
      expect(world.signals).toEqual([]);
      expect(world.enrollments[0].state).toBe(State.ENROLLED);
    });
  });

  describe('signals', () => {
    const upsert = (id: string, values: Row = {}) =>
      world.service.upsertSignalScoped(
        id,
        {
          evidence: { accessToken: 'hidden', views: 1 },
          key: 'views',
          observedAt: OBSERVED_AT,
          source: Source.PLATFORM,
          staleAt: STALE_AT,
          status: Status.AVAILABLE,
          ...values,
        },
        CONTEXT,
      );

    it('stores one row per key without secrets and replaces it', async () => {
      world.addAccount();
      world.addAccount({ id: 'account-2' });
      const { id } = await world.enroll();
      const other = await world.enroll('account-2');
      await upsert(other.id);
      world.log.mockClear();

      const added = await upsert(id);

      const stored = {
        ...OWNER,
        enrollmentId: id,
        evidence: { views: 1 },
        key: 'views',
        observedAt: new Date(OBSERVED_AT),
        source: Source.PLATFORM,
        staleAt: new Date(STALE_AT),
        status: Status.AVAILABLE,
      };
      const before = { ...world.signals[0] };
      expect(world.signals[1]).toMatchObject(stored);
      expect(added.signals).toEqual([expect.objectContaining(stored)]);
      expect(world.log.mock.calls).toEqual([
        [
          EVENT.signalsRefreshed,
          {
            ...OWNER,
            credentialId: 'account-1',
            enrollmentId: id,
            key: 'views',
            source: Source.PLATFORM,
            status: Status.AVAILABLE,
          },
        ],
      ]);

      await upsert(id, {
        evidence: { views: 2 },
        observedAt: null,
        source: Source.GENFEED,
        staleAt: null,
        status: Status.EMPTY,
      });

      expect(world.signals).toHaveLength(2);
      expect(world.signals[0]).toEqual(before);
      expect(world.signals[1]).toMatchObject({
        evidence: { views: 2 },
        observedAt: null,
        source: Source.GENFEED,
        staleAt: null,
        status: Status.EMPTY,
      });
    });

    it('keeps one row when the same signal arrives twice at once', async () => {
      world.addAccount();
      const { id } = await world.enroll();

      await Promise.all([upsert(id), upsert(id)]);

      expect(world.signals).toHaveLength(1);
    });

    /** Every fact a platform must report; the first is blocked by a scope. */
    const evidence = (keys: readonly string[]) =>
      keys.map((key, index) => {
        const isOwn = key.startsWith('genfeed-');
        return {
          fieldAvailability: { id: 'available' },
          key,
          observedAt: OBSERVED_AT,
          provenance: isOwn ? 'genfeed_observed' : 'platform_verified',
          scope: { granted: [], missing: [], required: [] },
          staleAt: STALE_AT,
          status: index === 0 ? 'permission_limited' : 'empty',
          ...(index === 0 ? { reason: 'missing_scope' } : {}),
          ...(isOwn ? { value: { attempts: [] } } : {}),
        };
      });
    const KEYS: Partial<Record<CredentialPlatform, readonly string[]>> = {
      [CredentialPlatform.INSTAGRAM]: instagramAuthorizedSignalEvidenceKeys,
      [CredentialPlatform.LINKEDIN]: linkedinAuthorizedSignalEvidenceKeys,
      [CredentialPlatform.TIKTOK]: tiktokAuthorizedSignalEvidenceKeys,
      [CredentialPlatform.TWITTER]: twitterAuthorizedSignalEvidenceKeys,
      [CredentialPlatform.YOUTUBE]: youtubeAuthorizedSignalEvidenceKeys,
    };
    const snapshot = (platform: CredentialPlatform) => ({
      credentialId: 'account-1',
      evidence: evidence(KEYS[platform] ?? []),
      grantedScopes: [],
      platform,
      refreshAttemptedAt: OBSERVED_AT,
      state: 'partial',
    });
    type Sync = (
      service: SocialWarmupEnrollmentsService,
      scope: typeof OWNER & { credentialId: string },
    ) => Promise<void>;
    const PLATFORMS: Array<[CredentialPlatform, Sync]> = [
      [
        CredentialPlatform.INSTAGRAM,
        (service, scope) =>
          service.syncInstagramAuthorizedSnapshot({
            ...scope,
            snapshot: instagramAuthorizedSignalsSnapshotSchema.parse(
              snapshot(CredentialPlatform.INSTAGRAM),
            ),
          }),
      ],
      [
        CredentialPlatform.LINKEDIN,
        (service, scope) =>
          service.syncLinkedinAuthorizedSnapshot({
            ...scope,
            snapshot: linkedinAuthorizedSignalsSnapshotSchema.parse(
              snapshot(CredentialPlatform.LINKEDIN),
            ),
          }),
      ],
      [
        CredentialPlatform.TIKTOK,
        (service, scope) =>
          service.syncTikTokAuthorizedSnapshot({
            ...scope,
            snapshot: tiktokAuthorizedSignalsSnapshotSchema.parse(
              snapshot(CredentialPlatform.TIKTOK),
            ),
          }),
      ],
      [
        CredentialPlatform.TWITTER,
        (service, scope) =>
          service.syncTwitterAuthorizedSnapshot({
            ...scope,
            snapshot: twitterAuthorizedSignalsSnapshotSchema.parse(
              snapshot(CredentialPlatform.TWITTER),
            ),
          }),
      ],
      [
        CredentialPlatform.YOUTUBE,
        (service, scope) =>
          service.syncYoutubeAuthorizedSnapshot({
            ...scope,
            snapshot: youtubeAuthorizedSignalsSnapshotSchema.parse(
              snapshot(CredentialPlatform.YOUTUBE),
            ),
          }),
      ],
    ];

    it.each(PLATFORMS)(
      'stores what %s reports about the enrolled account only',
      async (platform, sync) => {
        const { [platform]: keys = [] } = KEYS;
        const scope = { ...OWNER, credentialId: 'account-1' };
        world.addAccount({ platform });
        await sync(world.service, scope);
        expect(world.signals).toEqual([]);

        const { id } = await world.enroll();
        for (const wrong of [
          { organizationId: 'org-2' },
          { brandId: 'brand-2' },
          { credentialId: 'account-2' },
        ])
          await sync(world.service, { ...scope, ...wrong });
        expect(world.signals).toEqual([]);

        await sync(world.service, scope);
        await sync(world.service, scope);

        expect(world.signals.map(facts)).toEqual(
          keys.map((key, index) => ({
            key,
            source: key.startsWith('genfeed-')
              ? Source.GENFEED
              : Source.PLATFORM,
            status: index === 0 ? Status.PERMISSION_LIMITED : Status.EMPTY,
          })),
        );
        expect(world.signals[0]).toMatchObject({
          ...OWNER,
          enrollmentId: id,
          evidence: {
            fieldAvailability: { id: 'available' },
            reason: 'missing_scope',
            scope: { granted: [], missing: [], required: [] },
          },
          observedAt: new Date(OBSERVED_AT),
          staleAt: new Date(STALE_AT),
        });
        expect(
          world.signals.find(({ key }) => String(key).startsWith('genfeed-'))
            ?.evidence,
        ).toMatchObject({ value: { attempts: [] } });
        expect(world.log).toHaveBeenLastCalledWith(EVENT.signalsRefreshed, {
          ...scope,
          enrollmentId: id,
          keys: [...keys],
          statuses: keys.map((_, index) =>
            index === 0 ? Status.PERMISSION_LIMITED : Status.EMPTY,
          ),
        });
      },
    );
  });

  describe('the journey', () => {
    let account: Row;
    let id: string;
    const checks = listSocialWarmupJourneyChecks(TIKTOK).filter(
      (check) => check.requirement !== 'optional',
    );
    const [reported, ...others] = checks.filter(
      (check) => check.provenance === 'platform_verified',
    );
    const { minimumElapsedDays } = TIKTOK.graduation;

    beforeEach(async () => {
      account = world.addAccount();
      ({ id } = await world.enroll());
      const row = { ...OWNER, enrollmentId: id };
      for (const check of checks.filter((entry) => entry !== reported))
        if (others.includes(check))
          world.insert('socialWarmupSignal', {
            ...row,
            key: check.completionKey,
            source: Source.PLATFORM,
            status: Status.AVAILABLE,
          });
        else
          world.insert('socialWarmupEvent', {
            ...row,
            action: 'COMPLETED',
            itemId: check.id,
          });
      world.log.mockClear();
    });

    const read = () => world.service.findOneScoped(id, CONTEXT);
    const fail = (check: { completionKey: string }) => {
      for (const signal of world.signals)
        if (signal.key === check.completionKey) signal.status = Status.FAILED;
    };
    /** The platform reports the last open check. */
    const report = () =>
      world.service.syncPlatformSnapshot({
        ...OWNER,
        credentialId: 'account-1',
        evidence: [
          {
            key: reported.completionKey,
            source: Source.PLATFORM,
            status: Status.AVAILABLE,
          },
        ],
      });

    it('graduates with every check done and enough days, and returns when one is undone', async () => {
      later(minimumElapsedDays - 1);
      expect((await read()).state).toBe(State.ENROLLED);
      later(minimumElapsedDays - 2);
      await report();
      expect(world.enrollments[0].state).toBe(State.ENROLLED);

      later(minimumElapsedDays - 1);
      world.log.mockClear();
      await report();

      expect(world.enrollments[0].state).toBe(State.GRADUATED);
      const told = { enrollmentId: id, organizationId: 'org-1' };
      expect(world.log.mock.calls.slice(1)).toEqual([
        [
          EVENT.readinessTransition,
          {
            ...told,
            from: State.ENROLLED,
            surface: 'enrollment',
            to: State.GRADUATED,
          },
        ],
        [
          EVENT.graduated,
          {
            ...told,
            blueprintId: TIKTOK.id,
            elapsedDays: minimumElapsedDays,
          },
        ],
      ]);
      world.log.mockClear();
      expect((await read()).state).toBe(State.GRADUATED);
      expect(world.log).not.toHaveBeenCalled();

      fail(reported);
      expect((await read()).state).toBe(State.IN_PROGRESS);
      expect(world.enrollments[0].state).toBe(State.IN_PROGRESS);
    });

    it('asks for missing permissions and does not wait for what they hide', async () => {
      later(minimumElapsedDays);
      account.warmupSignals = {
        tiktokAuthorized: { evidence: [], grantedScopes: ['user.info.basic'] },
      };

      expect(await read()).toMatchObject({
        hasPartialScopes: true,
        state: State.GRADUATED,
        isCredentialConnected: true,
        reconnect: {
          credentialId: 'account-1',
          isAvailable: true,
          platform: 'TIKTOK',
          reason: 'partial_scopes',
        },
      });
    });

    describe.each([
      ['whose access broke', { isConnected: false }],
      ['the member disconnected', REMOVED],
      ['deleted without a disconnect', { isDeleted: true }],
    ])('of an account %s', (_, broken) => {
      beforeEach(() => {
        later(minimumElapsedDays);
        for (const [key, source] of [
          ['own', Source.GENFEED],
          ['said', Source.USER],
        ])
          world.insert('socialWarmupSignal', {
            ...OWNER,
            enrollmentId: id,
            key,
            source,
            status: Status.AVAILABLE,
          });
        Object.assign(account, broken);
      });

      const expectDisconnected = () => {
        expect(world.enrollments[0].state).toBe(State.DISCONNECTED);
        for (const { source, staleAt, status } of world.signals)
          expect([source, status, staleAt ?? null]).toEqual(
            source === Source.PLATFORM
              ? [source, Status.STALE, new Date()]
              : [source, Status.AVAILABLE, null],
          );
      };

      it('stops, keeps its progress and ages what the platform said', async () => {
        const enrollment = await read();

        expectDisconnected();
        expect(enrollment).toMatchObject({
          isCredentialConnected: false,
          reconnect: {
            credentialId: 'account-1',
            isAvailable: true,
            platform: 'TIKTOK',
            reason: 'disconnected',
          },
          state: State.DISCONNECTED,
        });
        expect(enrollment.completedItemIds).toHaveLength(world.events.length);
        for (const { source, status } of enrollment.signals)
          expect(status).toBe(
            source === Source.PLATFORM ? Status.STALE : Status.AVAILABLE,
          );
      });

      it('says so in the list', async () => {
        const { docs } = await world.service.findAllScoped(CONTEXT, LIST);

        expectDisconnected();
        expect(docs).toEqual([
          expect.objectContaining({
            isCredentialConnected: false,
            state: State.DISCONNECTED,
          }),
        ]);
      });

      it('does not graduate on a late report', async () => {
        await report();

        expect(world.enrollments[0].state).toBe(State.DISCONNECTED);
      });

      it('still takes a confirmation and goes on once it is back', async () => {
        const enrollment = await world.service.completeItemScoped(
          id,
          ITEM,
          {},
          CONTEXT,
        );
        expect(enrollment.state).toBe(State.DISCONNECTED);

        Object.assign(account, { isConnected: true, isDeleted: false });
        fail(others[0]);
        expect(await read()).toMatchObject({
          isCredentialConnected: true,
          state: State.IN_PROGRESS,
        });
        expect(world.enrollments[0].state).toBe(State.IN_PROGRESS);
      });
    });

    it('leaves other enrollments alone when one account breaks', async () => {
      world.addAccount({ id: 'account-2' });
      const other = await world.enroll('account-2');
      world.insert('socialWarmupSignal', {
        ...OWNER,
        enrollmentId: other.id,
        key: 'views',
        source: Source.PLATFORM,
        status: Status.AVAILABLE,
      });
      account.isConnected = false;

      await read();

      expect(world.enrollments[1].state).toBe(State.ENROLLED);
      expect(world.signals.at(-1)?.status).toBe(Status.AVAILABLE);
    });
  });

  describe('the list', () => {
    beforeEach(async () => {
      for (const day of [1, 2, 3]) {
        later(day);
        world.addAccount({ id: `account-${day}` });
        await world.enroll(`account-${day}`);
      }
    });
    const list = async (query: Row = {}) => {
      const { docs, ...page } = await world.service.findAllScoped(CONTEXT, {
        ...LIST,
        ...query,
      });
      return { ...page, accounts: docs.map((doc) => doc.credentialId) };
    };

    it('is newest first, in pages', async () => {
      expect(await list({ limit: 2 })).toEqual({
        accounts: ['account-3', 'account-2'],
        limit: 2,
        page: 1,
        pages: 2,
        total: 3,
      });
      expect(await list({ limit: 2, page: 2 })).toMatchObject({
        accounts: ['account-1'],
        page: 2,
      });
      expect(await list({ limit: 1000, page: 0 })).toMatchObject({
        limit: 100,
        page: 1,
      });
    });

    it('can show one account and leaves removed enrollments out', async () => {
      expect(await list({ credential: 'account-2' })).toMatchObject({
        accounts: ['account-2'],
        total: 1,
      });
      world.enrollments[0].isDeleted = true;
      expect((await list()).accounts).toEqual(['account-3', 'account-2']);
    });
  });

  describe('YouTube accounts', () => {
    let id: string;
    let youtube: Row;

    beforeEach(async () => {
      world.addAccount();
      await world.enroll();
      later(1);
      youtube = world.addAccount({
        id: 'youtube-1',
        platform: CredentialPlatform.YOUTUBE,
      });
      ({ id } = await world.enroll('youtube-1'));
    });

    const list = async () => {
      const { docs, total } = await world.service.findAllScoped(CONTEXT, LIST);
      return [total, ...docs.map((doc) => doc.credentialId)];
    };

    describe.each(OUTSIDE_CALLERS)('for %s', (_, caller) => {
      const outside = <T>(call: () => Promise<T>) =>
        runWithActionOrigin(caller, call);

      it.each([
        ['connected', {}],
        ['removed', REMOVED],
      ])('stay hidden while %s', async (_state, values) => {
        Object.assign(youtube, values);

        expect(await outside(list)).toEqual([1, 'account-1']);
        for (const attempt of [
          () => world.service.findOneScoped(id, CONTEXT),
          () => world.service.completeItemScoped(id, 'any', {}, CONTEXT),
        ])
          await expect(outside(attempt)).rejects.toBeInstanceOf(
            YoutubeAppOnlyException,
          );
      });

      it('cannot be enrolled', async () => {
        world.addAccount({
          id: 'youtube-2',
          platform: CredentialPlatform.YOUTUBE,
        });

        await expect(
          outside(() => world.enroll('youtube-2')),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
        expect(world.enrollments).toHaveLength(2);
      });
    });

    it.each(IN_APP_CALLERS)('are shown to %s', async (_, caller) => {
      expect(await runWithActionOrigin(caller, list)).toEqual([
        2,
        'youtube-1',
        'account-1',
      ]);
    });
  });
});

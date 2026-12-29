import { ModuleSwitchedOffException } from '@api/common/organization-modules/module-access-denial.util';
import type { TrendRefreshHealth } from '@genfeedai/contracts/interfaces';
import { HttpException } from '@nestjs/common';
import {
  HEALTH_LOOKUP_CONCURRENCY,
  type PendingIngestionAlert,
  TrendIngestionHealthService,
} from '@workers/services/trend-ingestion-health.service';
import { pagedDelegate } from '@workers/testing/paged-delegate';

type Digest = {
  deduplicationKey: string;
  messages: {
    message: {
      payload: { card: { color: number; description: string; title: string } };
    };
  }[];
};

// This spec walks the incident logic one day at a time, so it runs it with
// one-day windows. The real three-day window is covered in
// trend-ingestion-health.interval.spec.ts.
vi.mock(
  '@api/collections/trends/services/modules/trend-refresh-health.service',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@api/collections/trends/services/modules/trend-refresh-health.service')
    >()),
    TREND_REFRESH_WINDOW_MS: 24 * 60 * 60 * 1000,
  }),
);

const enrollment = new Date('2026-09-28T00:15:00.000Z');
function setup() {
  const events = new Map<
    string,
    { deduplicationKey: string; occurredAt: Date; sourceId: string }
  >();
  const prisma = {
    $transaction: vi.fn(
      async (work: (transaction: unknown) => Promise<unknown>) => work(prisma),
    ),
    credential: { findMany: vi.fn().mockResolvedValue([]) },
    notificationEvent: {
      upsert: vi.fn().mockImplementation(
        (input: {
          create: {
            deduplicationKey: string;
            occurredAt: Date;
            sourceId: string;
          };
        }) => {
          const { deduplicationKey, occurredAt, sourceId } = input.create;
          if (deduplicationKey.endsWith('enrollment-v1'))
            return Promise.resolve({ id: 'enrollment' });
          events.set(deduplicationKey, {
            deduplicationKey,
            occurredAt,
            sourceId,
          });
          return Promise.resolve({ id: deduplicationKey });
        },
      ),
      findFirstOrThrow: vi.fn().mockResolvedValue({ occurredAt: enrollment }),
      findMany: vi.fn().mockImplementation(
        (input: {
          where: {
            deduplicationKey: {
              endsWith?: string;
              in?: string[];
              not?: unknown;
            };
            sourceId?: { startsWith: string };
          };
        }) => {
          const wanted = input.where.deduplicationKey.in;
          if (wanted)
            return Promise.resolve(
              wanted.flatMap((key) => {
                const event = events.get(key);
                return event ? [event] : [];
              }),
            );
          const startsWith = input.where.sourceId?.startsWith ?? '';
          const wantsRecovered =
            input.where.deduplicationKey.endsWith !== undefined;
          return Promise.resolve(
            [...events.values()].filter(
              (event) =>
                event.sourceId.startsWith(startsWith) &&
                event.deduplicationKey.endsWith('/recovered') ===
                  wantsRecovered,
            ),
          );
        },
      ),
      findFirst: vi
        .fn()
        .mockImplementation(
          (input: {
            where: { deduplicationKey?: unknown; sourceId: string };
          }) => {
            const exact = input.where.deduplicationKey;
            if (typeof exact === 'string')
              return Promise.resolve(events.get(exact) ?? null);
            return Promise.resolve(
              [...events.values()]
                .filter(
                  (event) =>
                    event.sourceId === input.where.sourceId &&
                    !event.deduplicationKey.endsWith('/recovered'),
                )
                .sort(
                  (a, b) => b.occurredAt.getTime() - a.occurredAt.getTime(),
                )[0] ?? null,
            );
          },
        ),
    },
  };
  const health = {
    getHealth: vi.fn().mockResolvedValue([]),
    getScrapeBreaker: vi.fn().mockResolvedValue({
      emptyDays: 0,
      isOpen: false,
      isPaused: false,
      lastRunAt: null,
      reason: null,
    }),
  };
  const recorder = {
    afterCommit: vi.fn().mockResolvedValue(undefined),
    dispatchInTransaction: vi
      .fn()
      .mockResolvedValue({ pendingDeliveryIds: [] }),
  };
  const moduleAccess = { assertAccess: vi.fn().mockResolvedValue(undefined) };
  const digests = (): Digest[] =>
    recorder.dispatchInTransaction.mock.calls.map(
      (args: unknown[]) => args[1] as Digest,
    );
  return {
    digests,
    events,
    health,
    moduleAccess,
    prisma,
    recorder,
    service: new TrendIngestionHealthService(
      prisma as never,
      health as never,
      recorder as never,
      moduleAccess as never,
    ),
  };
}

describe('TrendIngestionHealthService', () => {
  it('retains the earliest incident baseline without spreading a large outage into function arguments', async () => {
    const { service } = setup();
    const missed = {
      baseline: new Date('2026-09-29T00:15:00.000Z'),
      isMissed: true,
      successAt: null,
    };
    const evaluated = Array.from({ length: 150_000 }, () => missed);
    evaluated[75_000] = { ...missed, baseline: enrollment };
    const alerts: PendingIngestionAlert[] = [];

    // biome-ignore lint/complexity/useLiteralKeys: Isolate the private incident phase without running the quadratic sweep.
    await service['reconcileIncident']({
      alerts,
      brief: 'Large provider outage',
      description: 'Large provider outage',
      evaluated,
      recoveredDescription: () => 'Recovered',
      sourceId: 'youtube/trends/scoped',
    });

    expect(alerts).toEqual([
      expect.objectContaining({
        isRecovery: false,
        key: `trend-ingestion-health/youtube/trends/scoped/missed/${enrollment.toISOString()}`,
        sourceId: 'youtube/trends/scoped',
      }),
    ]);
  });

  it('waits for two closed scheduled windows, emits actionable alerts once, and deduplicates continued failure', async () => {
    const { service, recorder, events, prisma, digests } = setup();
    await service.checkMissedWindows(new Date('2026-09-29T00:15:00.000Z'));
    expect(prisma.$transaction).toHaveBeenCalledOnce();
    expect(prisma.notificationEvent.upsert).toHaveBeenCalledWith({
      create: expect.objectContaining({
        deduplicationKey: 'trend-ingestion-health/enrollment-v1',
        organizationId: null,
      }),
      update: {},
      where: {
        deduplicationKey: 'trend-ingestion-health/enrollment-v1',
        isDeleted: false,
        organizationId: null,
      },
    });
    expect(prisma.notificationEvent.findFirstOrThrow).toHaveBeenCalledWith({
      select: { occurredAt: true },
      where: { id: 'enrollment', isDeleted: false, organizationId: null },
    });
    await service.checkMissedWindows(new Date('2026-09-30T00:14:59.998Z'));
    expect(recorder.dispatchInTransaction).not.toHaveBeenCalled();
    await service.checkMissedWindows(new Date('2026-09-30T00:15:00.000Z'));
    expect(events.size).toBe(11);
    expect(digests()).toHaveLength(1);
    const [card] = digests()[0].messages.map(
      (entry) => entry.message.payload.card,
    );
    expect(card.title).toBe('Trend ingestion: 11 missed two scheduled windows');
    expect(card.description).toContain('Inspect the trend maintenance queue');
    expect(card.description).not.toContain('more');
    const keys = [...events.keys()];
    await service.checkMissedWindows(new Date('2026-10-01T00:15:00.000Z'));
    expect([...events.keys()]).toEqual(keys);
    expect(digests()).toHaveLength(1);
  });

  it('checks every incident key in one query and gives the digest transaction room for a large outage', async () => {
    const { service, prisma } = setup();
    await service.checkMissedWindows(new Date('2026-09-30T00:15:00.000Z'));
    const keyLookups = prisma.notificationEvent.findMany.mock.calls.filter(
      (args: unknown[]) =>
        (args[0] as { where: { deduplicationKey: { in?: string[] } } }).where
          .deduplicationKey.in !== undefined,
    );
    expect(keyLookups).toHaveLength(1);
    expect(
      (keyLookups[0][0] as { where: { deduplicationKey: { in: string[] } } })
        .where.deduplicationKey.in,
    ).toHaveLength(11);
    expect(prisma.$transaction).toHaveBeenLastCalledWith(expect.any(Function), {
      timeout: 30_000,
    });
  });

  it('posts one message for every incident found in a run, and a continuing outage stays silent', async () => {
    const { service, digests, events, health, recorder } = setup();
    await service.checkMissedWindows(new Date('2026-09-30T00:15:00.000Z'));
    expect(digests()).toHaveLength(1);
    expect(events.size).toBe(11);
    const recovered: TrendRefreshHealth[] = ['instagram', 'pinterest'].map(
      (platform) => ({
        completedAt: '2026-09-30T01:45:00.000Z',
        dataset: 'trends',
        lastAttemptAt: '2026-09-30T01:43:00.000Z',
        lastSuccessfulRefreshAt: '2026-09-30T01:45:00.000Z',
        outcome: 'native_available',
        platform,
        reason: null,
        scope: 'global',
      }),
    );
    health.getHealth.mockResolvedValue(recovered);
    await service.checkMissedWindows(new Date('2026-10-01T00:15:00.000Z'));
    expect(digests()).toHaveLength(2);
    const card = digests()[1].messages[0].message.payload.card;
    expect(card.title).toBe('Trend ingestion: 2 recovered');
    expect(card.color).toBe(0x22c55e);
    expect(card.description).toContain('instagram trends completed a refresh');
    expect(card.description).toContain('pinterest trends completed a refresh');
    expect(recorder.afterCommit).toHaveBeenCalledTimes(2);
  });

  it('does not call an incident closed without a success a recovery', () => {
    const { service } = setup();
    const closed: PendingIngestionAlert = {
      brief: 'twitter trends scope closed',
      description: 'closed without a successful refresh',
      isClosedWithoutSuccess: true,
      isRecovery: true,
      key: 'closed',
      sourceId: 'twitter/trends/scope-a',
      title: 'Trend ingestion incident closed',
    };
    // biome-ignore lint/complexity/useLiteralKeys: Exercise the card layout without a full run.
    const card = service['buildDigestCard']([closed, { ...closed, key: 'b' }]);
    expect(card.title).toBe(
      'Trend ingestion: 2 closed without a successful refresh',
    );
    expect(card.description).toContain(
      '**Closed without a successful refresh (2)**',
    );
    expect(card.description).not.toContain('Recovered');
  });

  it('leads a mixed digest with the counts and lists missed incidents before recoveries', () => {
    const { service } = setup();
    const alert = (
      isRecovery: boolean,
      label: string,
    ): PendingIngestionAlert => ({
      brief: label,
      description: `${label} (full)`,
      isRecovery,
      key: label,
      sourceId: label,
      title: label,
    });
    // biome-ignore lint/complexity/useLiteralKeys: Exercise the card layout without a full run.
    const card = service['buildDigestCard']([
      alert(true, 'instagram trends back'),
      alert(false, 'tiktok trends down'),
      alert(true, 'reddit trends back'),
    ]);
    expect(card.title).toBe('Trend ingestion: 1 need attention, 2 recovered');
    expect(card.color).toBe(0xef4444);
    expect(card.description.split('\n\n')[0]).toBe(
      '**Missed two scheduled windows (1)**\n• tiktok trends down',
    );
    expect(card.description).toContain(
      '**Recovered (2)**\n• instagram trends back\n• reddit trends back',
    );
  });

  it('keeps a single incident as the original card and caps a huge digest under the Discord limit', () => {
    const { service } = setup();
    const alert = (index: number): PendingIngestionAlert => ({
      brief: `dataset ${index}: ${'x'.repeat(200)}`,
      description: `dataset ${index} full text`,
      isRecovery: false,
      key: `key-${index}`,
      sourceId: `source-${index}`,
      title: 'Trend ingestion missed two scheduled windows',
    });
    // biome-ignore lint/complexity/useLiteralKeys: Exercise the card layout without a full run.
    const single = service['buildDigestCard']([alert(1)]);
    expect(single).toEqual({
      color: 0xef4444,
      description: 'dataset 1 full text',
      title: 'Trend ingestion missed two scheduled windows',
    });
    // biome-ignore lint/complexity/useLiteralKeys: Exercise the card layout without a full run.
    const huge = service['buildDigestCard'](
      Array.from({ length: 100 }, (_, index) => alert(index)),
    );
    expect(huge.description.length).toBeLessThan(4096);
    expect(huge.description).toMatch(/…and \d+ more/);
  });

  it('builds a copyable agent prompt for actionable incidents and omits it for pure recoveries', () => {
    const { service } = setup();
    const missed: PendingIngestionAlert = {
      brief:
        'youtube trends: no successful refresh for one connected tenant scope.',
      description: 'youtube trends missed two windows',
      isRecovery: false,
      key: 'missed-1',
      sourceId: 'youtube/trends/scope-abc',
      title: 'Trend ingestion missed two scheduled windows',
    };
    const recovered: PendingIngestionAlert = {
      brief: 'twitter trends completed a refresh.',
      description: 'twitter trends completed a refresh.',
      isRecovery: true,
      key: 'recovered-1',
      sourceId: 'twitter/trends',
      title: 'Trend ingestion recovered',
    };
    // biome-ignore lint/complexity/useLiteralKeys: Exercise prompt generation directly.
    const prompt = service['buildDigestPrompt']([missed, recovered]);
    expect(prompt).toContain('# Fix trend ingestion health');
    expect(prompt).toContain('[youtube/trends/scope-abc]');
    expect(prompt).toContain('Read first, prepare second.');
    // biome-ignore lint/complexity/useLiteralKeys: Exercise prompt generation directly.
    expect(service['buildDigestPrompt']([recovered])).toBeUndefined();
  });

  it.each([
    'native_empty',
    'fallback_empty',
    'native_available',
    'fallback_available',
  ] as const)(
    'treats %s as successful and emits one recovery per incident before rearming',
    async (outcome) => {
      const { service, events, health } = setup();
      await service.checkMissedWindows(new Date('2026-09-30T00:15:00.000Z'));
      const receipt: TrendRefreshHealth = {
        completedAt: '2026-09-30T01:45:00.000Z',
        dataset: 'trends',
        lastAttemptAt: '2026-09-30T01:43:00.000Z',
        lastSuccessfulRefreshAt: '2026-09-30T01:45:00.000Z',
        outcome,
        platform: 'youtube',
        reason: null,
        scope: 'global',
      };
      health.getHealth.mockResolvedValue([receipt]);
      await service.checkMissedWindows(new Date('2026-10-01T00:15:00.000Z'));
      expect(
        [...events.keys()].filter((key) => key.endsWith('/recovered')),
      ).toHaveLength(1);
      await service.checkMissedWindows(new Date('2026-10-02T00:15:00.000Z'));
      expect(
        [...events.keys()].filter((key) => key.endsWith('/recovered')),
      ).toHaveLength(1);
      await service.checkMissedWindows(new Date('2026-10-03T00:15:00.000Z'));
      expect(
        [...events.keys()].filter(
          (key) =>
            key.startsWith('trend-ingestion-health/youtube/trends/missed/') &&
            !key.endsWith('/recovered'),
        ),
      ).toHaveLength(2);
    },
  );
  it('reads connected credentials in bounded pages and checks a tenant on a later page', async () => {
    const { service, health, prisma } = setup();
    const credentials = pagedDelegate(
      Array.from({ length: 150 }, (_, index) => ({
        createdAt: enrollment,
        id: `credential-${String(index).padStart(3, '0')}`,
        organizationId: `org-${String(index).padStart(3, '0')}`,
        platform: 'YOUTUBE',
      })),
      'id',
    );
    prisma.credential.findMany.mockImplementation(credentials.findMany);

    await service.checkMissedWindows(new Date('2026-09-29T00:15:00.000Z'));

    expect(credentials.pageSizes).toEqual([100, 50]);
    expect(health.getHealth).toHaveBeenCalledWith({
      organizationId: 'org-149',
      platform: 'youtube',
    });
  });

  it('does not let healthy global fallbacks conceal missed connected-provider windows', async () => {
    const { service, health, prisma, events, recorder } = setup();
    prisma.credential.findMany.mockResolvedValue([
      {
        createdAt: enrollment,
        organizationId: 'private-org',
        platform: 'YOUTUBE',
      },
    ]);
    health.getHealth.mockResolvedValue([
      {
        completedAt: '2026-09-29T21:45:00.000Z',
        dataset: 'trends',
        lastAttemptAt: '2026-09-29T21:45:00.000Z',
        lastSuccessfulRefreshAt: '2026-09-29T21:45:00.000Z',
        outcome: 'fallback_available',
        platform: 'youtube',
        reason: 'native_failed',
        scope: 'global',
      },
    ]);
    await service.checkMissedWindows(new Date('2026-09-30T00:15:00.000Z'));
    expect(
      [...events.keys()].some(
        (key) =>
          key.includes('youtube/trends/scope-') && key.includes('/missed/'),
      ),
    ).toBe(true);
    expect(
      JSON.stringify(recorder.dispatchInTransaction.mock.calls),
    ).not.toContain('private-org');
  });
  const subscriptionRequired = new HttpException(
    {
      code: 'ORGANIZATION_MODULE_SUBSCRIPTION_REQUIRED',
      moduleId: 'discovery',
    },
    403,
  );
  it.each([
    ['has no paid Discovery', subscriptionRequired, 0],
    [
      'has Discovery switched off',
      new ModuleSwitchedOffException('discovery'),
      0,
    ],
    [
      'could not have its access verified',
      new HttpException(
        { code: 'ORGANIZATION_MODULE_UNAVAILABLE', moduleId: 'discovery' },
        503,
      ),
      1,
    ],
  ])('handles a connected scope that %s', async (_label, error, incidents) => {
    const { service, prisma, events, moduleAccess } = setup();
    prisma.credential.findMany.mockResolvedValue([
      { createdAt: enrollment, organizationId: 'org-a', platform: 'PINTEREST' },
      { createdAt: enrollment, organizationId: 'org-a', platform: 'LINKEDIN' },
    ]);
    moduleAccess.assertAccess.mockRejectedValue(error);
    await service.checkMissedWindows(new Date('2026-09-30T00:15:00.000Z'));
    // Both platforms are also missed globally, so scopes aggregate per platform.
    expect(
      [...events.keys()].filter((key) =>
        key.startsWith('trend-ingestion-health/linkedin/trends/scoped/missed/'),
      ),
    ).toHaveLength(incidents);
    expect(moduleAccess.assertAccess).toHaveBeenCalledOnce();
  });
  it('closes an open scope incident once the organization is refused Discovery', async () => {
    const { service, prisma, events, moduleAccess } = setup();
    prisma.credential.findMany.mockResolvedValue([
      { createdAt: enrollment, organizationId: 'org-a', platform: 'LINKEDIN' },
    ]);
    await service.checkMissedWindows(new Date('2026-09-30T00:15:00.000Z'));
    moduleAccess.assertAccess.mockRejectedValue(subscriptionRequired);
    await service.checkMissedWindows(new Date('2026-10-01T00:15:00.000Z'));
    expect(
      [...events.keys()].filter(
        (key) =>
          key.startsWith('trend-ingestion-health/linkedin/trends/scoped/') &&
          key.endsWith('/recovered'),
      ),
    ).toHaveLength(1);
  });
  it('counts a successful response exactly at a window boundary as evidence for that window', async () => {
    const { service, health, events } = setup();
    health.getHealth.mockResolvedValue([
      {
        completedAt: enrollment.toISOString(),
        dataset: 'trends',
        lastAttemptAt: enrollment.toISOString(),
        lastSuccessfulRefreshAt: enrollment.toISOString(),
        outcome: 'native_empty',
        platform: 'youtube',
        reason: null,
        scope: 'global',
      },
    ]);
    await service.checkMissedWindows(new Date('2026-09-30T00:15:00.000Z'));
    expect(
      [...events.keys()].some((key) =>
        key.startsWith('trend-ingestion-health/youtube/trends/missed/'),
      ),
    ).toBe(false);
    await service.checkMissedWindows(new Date('2026-10-01T00:15:00.000Z'));
    expect(
      [...events.keys()].filter((key) =>
        key.startsWith('trend-ingestion-health/youtube/trends/missed/'),
      ),
    ).toHaveLength(1);
  });

  it('never raises a per-tenant incident for a platform with no native trend feed', async () => {
    const { service, health, prisma, events, digests } = setup();
    prisma.credential.findMany.mockResolvedValue([
      { createdAt: enrollment, organizationId: 'org-a', platform: 'TIKTOK' },
    ]);
    // Global tiktok trends are healthy (Apify fallback); the tenant scope can
    // only ever record native_unavailable.
    const globalHealthy = {
      completedAt: '2026-10-01T23:45:00.000Z',
      dataset: 'trends',
      lastAttemptAt: '2026-10-01T23:45:00.000Z',
      lastSuccessfulRefreshAt: '2026-10-01T23:45:00.000Z',
      outcome: 'fallback_available',
      platform: 'tiktok',
      reason: 'native_unavailable',
      scope: 'global',
    };
    health.getHealth.mockImplementation(
      (input: { organizationId?: string } = {}) =>
        Promise.resolve(
          input.organizationId
            ? [
                {
                  ...globalHealthy,
                  lastSuccessfulRefreshAt: null,
                  outcome: 'native_empty',
                  scope: 'scoped',
                },
              ]
            : [globalHealthy],
        ),
    );
    await service.checkMissedWindows(new Date('2026-10-02T00:15:00.000Z'));
    await service.checkMissedWindows(new Date('2026-10-03T00:15:00.000Z'));
    expect(
      [...events.keys()].filter((key) => key.includes('tiktok/trends/scope-')),
    ).toEqual([]);
    expect(JSON.stringify(digests())).not.toContain('tenant scope');
    expect(health.getHealth).not.toHaveBeenCalledWith({
      organizationId: 'org-a',
      platform: 'tiktok',
    });
  });

  it('bounds concurrent per-scope health lookups', async () => {
    const { service, health, prisma } = setup();
    prisma.credential.findMany.mockResolvedValue(
      Array.from({ length: 50 }, (_, index) => ({
        createdAt: enrollment,
        organizationId: `org-${index}`,
        platform: 'YOUTUBE',
      })),
    );
    let inFlight = 0;
    let peak = 0;
    health.getHealth.mockImplementation(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setImmediate(resolve));
      inFlight -= 1;
      return [];
    });
    await service.checkMissedWindows(new Date('2026-09-30T00:15:00.000Z'));
    expect(health.getHealth).toHaveBeenCalledTimes(51);
    expect(peak).toBeLessThanOrEqual(HEALTH_LOOKUP_CONCURRENCY);
    expect(peak).toBeGreaterThan(1);
  });

  it('sends one alert per platform with the affected tenant count during an outage', async () => {
    const { service, health, prisma, events, recorder } = setup();
    prisma.credential.findMany.mockResolvedValue(
      Array.from({ length: 30 }, (_, index) => ({
        createdAt: enrollment,
        organizationId: `org-${index}`,
        platform: 'YOUTUBE',
      })),
    );
    health.getHealth.mockResolvedValue([]);
    await service.checkMissedWindows(new Date('2026-09-30T00:15:00.000Z'));
    const scoped = [...events.keys()].filter((key) =>
      key.startsWith('trend-ingestion-health/youtube/trends/scoped/missed/'),
    );
    expect(scoped).toHaveLength(1);
    const calls = JSON.stringify(recorder.dispatchInTransaction.mock.calls);
    expect(calls).toContain('30 of 30 connected tenant scopes');
    expect(calls).not.toContain('org-1');
    await service.checkMissedWindows(new Date('2026-10-01T00:15:00.000Z'));
    expect(
      [...events.keys()].filter((key) => key.includes('/scoped/missed/')),
    ).toEqual(scoped);
  });

  it('keeps one incident key while staggered scopes partially recover', async () => {
    const { service, health, prisma, events } = setup();
    const later = new Date('2026-09-29T00:15:00.000Z');
    prisma.credential.findMany.mockResolvedValue([
      { createdAt: enrollment, organizationId: 'org-a', platform: 'YOUTUBE' },
      { createdAt: later, organizationId: 'org-b', platform: 'YOUTUBE' },
    ]);
    health.getHealth.mockResolvedValue([]);
    await service.checkMissedWindows(new Date('2026-09-30T00:15:00.000Z'));
    const scopedKeys = () =>
      [...events.keys()].filter((key) => key.includes('/scoped/missed/'));
    expect(scopedKeys()).toHaveLength(1);
    // org-a recovers; org-b is still missed, so the outage continues.
    health.getHealth.mockImplementation(
      (input: { organizationId?: string } = {}) =>
        Promise.resolve(
          input.organizationId === 'org-a'
            ? [
                {
                  completedAt: '2026-09-30T00:25:00.000Z',
                  dataset: 'trends',
                  lastAttemptAt: '2026-09-30T00:25:00.000Z',
                  lastSuccessfulRefreshAt: '2026-09-30T00:25:00.000Z',
                  outcome: 'native_available',
                  platform: 'youtube',
                  reason: null,
                  scope: 'scoped',
                },
              ]
            : [],
        ),
    );
    await service.checkMissedWindows(new Date('2026-10-01T00:15:00.000Z'));
    expect(scopedKeys()).toHaveLength(1);
  });

  it('closes the incident when every affected scope disconnects, so a later outage alerts again', async () => {
    const { service, health, prisma, events } = setup();
    const credential = {
      createdAt: enrollment,
      organizationId: 'org-a',
      platform: 'YOUTUBE',
    };
    prisma.credential.findMany.mockResolvedValue([credential]);
    health.getHealth.mockResolvedValue([]);
    await service.checkMissedWindows(new Date('2026-09-30T00:15:00.000Z'));
    const outageKeys = () =>
      [...events.keys()].filter(
        (key) => key.includes('/scoped/missed/') && !key.endsWith('/recovered'),
      );
    expect(outageKeys()).toHaveLength(1);
    prisma.credential.findMany.mockResolvedValue([]);
    await service.checkMissedWindows(new Date('2026-10-01T00:15:00.000Z'));
    expect(
      [...events.keys()].filter((key) => key.endsWith('/recovered')),
    ).toHaveLength(1);
    prisma.credential.findMany.mockResolvedValue([
      { ...credential, createdAt: new Date('2026-10-01T01:45:00.000Z') },
    ]);
    await service.checkMissedWindows(new Date('2026-10-03T00:15:00.000Z'));
    await service.checkMissedWindows(new Date('2026-10-04T00:15:00.000Z'));
    expect(outageKeys()).toHaveLength(2);
  });

  it('gives a fresh incident key after recovery even when the credential createdAt is unchanged', async () => {
    const { service, health, prisma, events } = setup();
    const credential = {
      createdAt: enrollment,
      organizationId: 'org-a',
      platform: 'YOUTUBE',
    };
    prisma.credential.findMany.mockResolvedValue([credential]);
    health.getHealth.mockResolvedValue([]);
    await service.checkMissedWindows(new Date('2026-09-30T00:15:00.000Z'));
    prisma.credential.findMany.mockResolvedValue([]);
    await service.checkMissedWindows(new Date('2026-10-01T00:15:00.000Z'));
    prisma.credential.findMany.mockResolvedValue([credential]);
    await service.checkMissedWindows(new Date('2026-10-02T00:15:00.000Z'));
    expect(
      [...events.keys()].filter(
        (key) => key.includes('/scoped/missed/') && !key.endsWith('/recovered'),
      ),
    ).toHaveLength(2);
  });

  describe('while the global refresh is healthy', () => {
    const globalHealthy: TrendRefreshHealth = {
      completedAt: '2026-10-01T23:45:00.000Z',
      dataset: 'trends',
      lastAttemptAt: '2026-10-01T23:45:00.000Z',
      lastSuccessfulRefreshAt: '2026-10-01T23:45:00.000Z',
      outcome: 'native_available',
      platform: 'youtube',
      reason: null,
      scope: 'global',
    };
    const scopedHealthy: TrendRefreshHealth = {
      ...globalHealthy,
      scope: 'scoped',
    };
    const scopeKeys = (events: Map<string, unknown>) =>
      [...events.keys()].filter(
        (key) =>
          key.includes('youtube/trends/scope-') && !key.endsWith('/recovered'),
      );

    it('alerts for tenant B failing after tenant A, and recovers each scope on its own', async () => {
      const { service, health, prisma, events, recorder } = setup();
      const laterConnected = new Date('2026-09-29T00:15:00.000Z');
      prisma.credential.findMany.mockResolvedValue([
        { createdAt: enrollment, organizationId: 'org-a', platform: 'YOUTUBE' },
        {
          createdAt: laterConnected,
          organizationId: 'org-b',
          platform: 'YOUTUBE',
        },
      ]);
      health.getHealth.mockImplementation(
        (input: { organizationId?: string } = {}) =>
          Promise.resolve(input.organizationId ? [] : [globalHealthy]),
      );
      await service.checkMissedWindows(new Date('2026-09-30T00:15:00.000Z'));
      expect(scopeKeys(events)).toHaveLength(1);
      await service.checkMissedWindows(new Date('2026-10-01T00:15:00.000Z'));
      expect(scopeKeys(events)).toHaveLength(2);
      expect([...events.keys()].some((key) => key.includes('/scoped/'))).toBe(
        false,
      );
      expect(
        JSON.stringify(recorder.dispatchInTransaction.mock.calls),
      ).not.toContain('org-');
      // Tenant A recovers; only A's incident closes.
      health.getHealth.mockImplementation(
        (input: { organizationId?: string } = {}) =>
          Promise.resolve(
            input.organizationId === 'org-a'
              ? [scopedHealthy]
              : input.organizationId
                ? []
                : [globalHealthy],
          ),
      );
      await service.checkMissedWindows(new Date('2026-10-02T00:15:00.000Z'));
      expect(
        [...events.keys()].filter((key) => key.endsWith('/recovered')),
      ).toHaveLength(1);
      // Tenant B recovers too.
      health.getHealth.mockImplementation(
        (input: { organizationId?: string } = {}) =>
          Promise.resolve(
            input.organizationId ? [scopedHealthy] : [globalHealthy],
          ),
      );
      await service.checkMissedWindows(new Date('2026-10-03T00:15:00.000Z'));
      expect(
        [...events.keys()].filter((key) => key.endsWith('/recovered')),
      ).toHaveLength(2);
    });

    it.each([
      [
        'names the recorded failure reason',
        [
          {
            ...scopedHealthy,
            lastSuccessfulRefreshAt: null,
            outcome: 'native_failed',
            reason: 'authentication_required',
          },
        ],
        'Outcome: native_failed (authentication_required).',
      ],
      [
        'says when no scoped attempt was recorded',
        [],
        'No scoped refresh receipt is recorded for this scope',
      ],
    ] as const)(
      'the scope alert %s',
      async (_name, scopedReceipts, expected) => {
        const { service, health, prisma, digests } = setup();
        prisma.credential.findMany.mockResolvedValue([
          {
            createdAt: enrollment,
            organizationId: 'org-a',
            platform: 'YOUTUBE',
          },
        ]);
        health.getHealth.mockImplementation(
          (input: { organizationId?: string } = {}) =>
            Promise.resolve(
              input.organizationId ? [...scopedReceipts] : [globalHealthy],
            ),
        );
        await service.checkMissedWindows(new Date('2026-09-30T00:15:00.000Z'));
        const descriptions = digests()
          .flatMap((digest) => digest.messages)
          .map((entry) => entry.message.payload.card.description)
          .filter((text: string) => text.includes('tenant scope'));
        expect(descriptions).toHaveLength(1);
        expect(descriptions[0]).toContain(expected);
      },
    );

    it('ignores a global outage of an unrelated dataset', async () => {
      const { service, health, prisma, events } = setup();
      prisma.credential.findMany.mockResolvedValue([
        { createdAt: enrollment, organizationId: 'org-a', platform: 'YOUTUBE' },
        {
          createdAt: new Date('2026-09-29T00:15:00.000Z'),
          organizationId: 'org-b',
          platform: 'YOUTUBE',
        },
      ]);
      // Global youtube/videos has no receipt (outage); youtube/trends is healthy.
      health.getHealth.mockImplementation(
        (input: { organizationId?: string } = {}) =>
          Promise.resolve(input.organizationId ? [] : [globalHealthy]),
      );
      await service.checkMissedWindows(new Date('2026-09-30T00:15:00.000Z'));
      await service.checkMissedWindows(new Date('2026-10-01T00:15:00.000Z'));
      expect(
        [...events.keys()].some((key) =>
          key.startsWith('trend-ingestion-health/youtube/videos/missed/'),
        ),
      ).toBe(true);
      expect(scopeKeys(events)).toHaveLength(2);
      expect([...events.keys()].some((key) => key.includes('/scoped/'))).toBe(
        false,
      );
    });

    it('closes per-scope incidents when a global outage starts, and the aggregate when it ends', async () => {
      const { service, health, prisma, events, digests } = setup();
      prisma.credential.findMany.mockResolvedValue([
        { createdAt: enrollment, organizationId: 'org-a', platform: 'YOUTUBE' },
      ]);
      health.getHealth.mockImplementation(
        (input: { organizationId?: string } = {}) =>
          Promise.resolve(input.organizationId ? [] : [globalHealthy]),
      );
      await service.checkMissedWindows(new Date('2026-09-30T00:15:00.000Z'));
      expect(scopeKeys(events)).toHaveLength(1);
      // Global goes stale: scope folds into the aggregate incident.
      health.getHealth.mockResolvedValue([]);
      await service.checkMissedWindows(new Date('2026-10-04T00:15:00.000Z'));
      // The scope's incident closed because the aggregate now reports it, not
      // because a refresh succeeded, so the card must not say it recovered.
      const closedCard = digests().at(-1)?.messages[0].message.payload.card;
      expect(JSON.stringify(closedCard)).toContain(
        'closed without a successful refresh',
      );
      expect(JSON.stringify(closedCard)).not.toContain('no longer has');
      const aggregate = () =>
        [...events.keys()].filter(
          (key) =>
            key.includes('/scoped/missed/') && !key.endsWith('/recovered'),
        );
      expect(aggregate()).toHaveLength(1);
      expect(
        [...events.keys()].filter(
          (key) => key.includes('/scope-') && key.endsWith('/recovered'),
        ),
      ).toHaveLength(1);
      // Global recovers while the scope still fails: aggregate closes.
      health.getHealth.mockImplementation(
        (input: { organizationId?: string } = {}) =>
          Promise.resolve(
            input.organizationId
              ? []
              : [
                  {
                    ...globalHealthy,
                    lastSuccessfulRefreshAt: '2026-10-04T23:45:00.000Z',
                  },
                ],
          ),
      );
      await service.checkMissedWindows(new Date('2026-10-05T00:15:00.000Z'));
      expect(
        [...events.keys()].filter(
          (key) => key.includes('/scoped/') && key.endsWith('/recovered'),
        ),
      ).toHaveLength(1);
    });
  });

  describe('a paid scrape that returns nothing', () => {
    const emptyThreeNights = {
      emptyDays: 3,
      isOpen: true,
      isPaused: true,
      lastRunAt: '2026-09-29T12:15:00.000Z',
      reason: 'empty' as const,
    };
    const onlyTwitterTrends =
      (breaker: object) =>
      async (dataset: { dataset: string; platform: string }) =>
        dataset.platform === 'twitter' && dataset.dataset === 'trends'
          ? breaker
          : {
              emptyDays: 0,
              isOpen: false,
              isPaused: false,
              lastRunAt: null,
              reason: null,
            };
    const scrapeEvents = (events: Map<string, unknown>) =>
      [...events.keys()].filter((key) => key.includes('/scrape/missed/'));

    it('raises one incident naming the actor and the dataset, and stays silent while it continues', async () => {
      const { service, digests, events, health } = setup();
      health.getScrapeBreaker.mockImplementation(
        onlyTwitterTrends(emptyThreeNights),
      );
      await service.checkMissedWindows(new Date('2026-09-30T00:15:00.000Z'));

      const scrapeCards = digests()
        .map((digest) => digest.messages[0].message.payload.card)
        .filter((card) => card.description.includes('twitter trends'));
      expect(scrapeCards).toHaveLength(1);
      expect(scrapeCards[0].description).toContain(
        'automation-lab/twitter-trends-scraper',
      );
      expect(scrapeCards[0].description).toContain('3 scheduled runs in a row');
      expect(scrapeEvents(events)).toHaveLength(1);

      await service.checkMissedWindows(new Date('2026-10-01T00:15:00.000Z'));
      expect(scrapeEvents(events)).toHaveLength(1);
    });

    it('names an actor Apify no longer finds on its first night', async () => {
      const { service, digests, health } = setup();
      health.getScrapeBreaker.mockImplementation(
        onlyTwitterTrends({
          emptyDays: 0,
          isOpen: true,
          isPaused: true,
          lastRunAt: '2026-09-29T12:15:00.000Z',
          reason: 'actor_unavailable',
        }),
      );
      await service.checkMissedWindows(new Date('2026-09-30T00:15:00.000Z'));

      const description = digests()
        .map((digest) => digest.messages[0].message.payload.card.description)
        .join('\n');
      expect(description).toContain(
        'Apify no longer finds the actor automation-lab/twitter-trends-scraper',
      );
    });

    it('closes the incident when the scrape returns items again', async () => {
      const { service, digests, events, health } = setup();
      health.getScrapeBreaker.mockImplementation(
        onlyTwitterTrends(emptyThreeNights),
      );
      await service.checkMissedWindows(new Date('2026-09-30T00:15:00.000Z'));
      health.getScrapeBreaker.mockImplementation(
        onlyTwitterTrends({
          emptyDays: 0,
          isOpen: false,
          isPaused: false,
          lastRunAt: '2026-10-06T00:15:00.000Z',
          reason: null,
        }),
      );
      await service.checkMissedWindows(new Date('2026-10-06T00:15:00.000Z'));

      expect(
        [...events.keys()].filter(
          (key) =>
            key.includes('/scrape/missed/') && key.endsWith('/recovered'),
        ),
      ).toHaveLength(1);
      const last = digests().at(-1)?.messages[0].message.payload.card;
      expect(last?.description).toContain('returned items again');
    });

    it('raises nothing when the scrape is not in an incident', async () => {
      const { service, events } = setup();
      await service.checkMissedWindows(new Date('2026-09-30T00:15:00.000Z'));

      expect(scrapeEvents(events)).toHaveLength(0);
    });

    it('does not also report a paused scrape as a refresh that missed its windows', async () => {
      const { service, events, health } = setup();
      health.getScrapeBreaker.mockImplementation(
        onlyTwitterTrends(emptyThreeNights),
      );
      await service.checkMissedWindows(new Date('2026-09-30T00:15:00.000Z'));

      expect(
        [...events.keys()].filter((key) =>
          key.startsWith('trend-ingestion-health/twitter/trends/missed/'),
        ),
      ).toHaveLength(0);
    });
  });
});

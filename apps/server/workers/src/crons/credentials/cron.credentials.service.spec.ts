import {
  CredentialRefreshRejectedException,
  CredentialRefreshTargetMissingException,
} from '@api/collections/credentials/credential-refresh-rejected.exception';
import { CredentialRefresherRegistry } from '@api/collections/credentials/services/credential-refresher.registry';
import type { ServerCredentialStore } from '@api/index';
import { createMockLogger } from '@libs/logger/logger.mock';
import {
  buildLoggedErrorReport,
  SentryReportThrottle,
} from '@libs/logger/sentry-error-reporter';
import { CronCredentialsService } from '@workers/crons/credentials/cron.credentials.service';
import { workerSentryBeforeSend } from '@workers/monitoring/worker-sentry-before-send';

type Ctor = ConstructorParameters<typeof CronCredentialsService>;

interface CredentialRow {
  accessTokenExpiry: Date | null;
  brandId?: string;
  id: string;
  isConnected: boolean;
  isDeleted: boolean;
  organizationId?: string;
  platform: string;
}

const now = new Date('2026-11-06T12:00:00.000Z');
const inMinutes = (minutes: number) =>
  new Date(now.getTime() + minutes * 60 * 1000);
const inDays = (days: number) => inMinutes(days * 24 * 60);

interface QueuedJob {
  data: { credentialId: string };
  opts: { attempts: number; jobId: string };
}

describe('CronCredentialsService token refresh', () => {
  let credentials: CredentialRow[];
  let refreshed: Array<{ args: unknown[]; refresher: string }>;
  let refreshFailures: Map<string, Error>;
  let reportedErrors: unknown[];
  let sentToSentry: string[];
  let warnings: string[];
  let summaries: unknown[];
  let queued: QueuedJob[];
  let service: CronCredentialsService;

  const credential = (
    id: string,
    overrides: Partial<CredentialRow> = {},
  ): CredentialRow => ({
    accessTokenExpiry: inMinutes(30),
    brandId: 'brand-1',
    id,
    isConnected: true,
    isDeleted: false,
    organizationId: 'org-1',
    platform: 'TWITTER',
    ...overrides,
  });

  const refresher = (name: string) => ({
    refreshToken: async (...args: unknown[]) => {
      const error = refreshFailures.get(String(args[2]));
      if (error) throw error;
      refreshed.push({ args, refresher: name });
      return {};
    },
  });

  beforeEach(() => {
    vi.useFakeTimers({ now });
    credentials = [];
    refreshed = [];
    refreshFailures = new Map();
    reportedErrors = [];
    sentToSentry = [];
    warnings = [];
    summaries = [];
    queued = [];

    const throttle = new SentryReportThrottle();
    service = new CronCredentialsService(
      ...([
        createMockLogger({
          error: (message: string, trace: unknown) => {
            reportedErrors.push(trace);
            const report = buildLoggedErrorReport({ message, trace });
            if (report && throttle.shouldReport(report.fingerprint, Date.now()))
              sentToSentry.push(report.error.message);
          },
          log: (message: string, context?: unknown) => {
            if (message.endsWith('completed')) summaries.push(context);
          },
          warn: (message: string) => warnings.push(message),
        }),
        {
          findAll: async ({
            where,
          }: {
            where: {
              accessTokenExpiry: { lt: Date };
              isConnected: boolean;
              isDeleted: boolean;
              platform?: string;
            };
          }) => ({
            docs: credentials.filter(
              (row) =>
                row.accessTokenExpiry !== null &&
                row.accessTokenExpiry < where.accessTokenExpiry.lt &&
                row.isConnected === where.isConnected &&
                row.isDeleted === where.isDeleted &&
                (where.platform === undefined ||
                  row.platform.toLowerCase() === where.platform),
            ),
          }),
          findOne: async ({
            id,
            isConnected,
            isDeleted,
          }: {
            id: string;
            isConnected: boolean;
            isDeleted: boolean;
          }) =>
            credentials.find(
              (row) =>
                row.id === id &&
                row.isConnected === isConnected &&
                row.isDeleted === isDeleted,
            ) ?? null,
        } as unknown as ServerCredentialStore,
        new CredentialRefresherRegistry(
          ...([
            refresher('facebook'),
            refresher('fanvue'),
            refresher('google-ads'),
            refresher('google-business'),
            refresher('google-search-console'),
            refresher('instagram'),
            refresher('linkedin'),
            refresher('pinterest'),
            refresher('reddit'),
            refresher('snapchat'),
            refresher('threads'),
            refresher('tiktok'),
            refresher('twitter'),
            refresher('youtube'),
          ] as unknown as ConstructorParameters<
            typeof CredentialRefresherRegistry
          >),
        ),
        {
          addBulk: async (jobs: QueuedJob[]) => {
            queued.push(...jobs);
            return jobs;
          },
        },
      ] as unknown as Ctor),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** What the queue does: run each job, retrying one that throws. */
  const drainQueue = async (): Promise<unknown[]> => {
    const errors: unknown[] = [];
    for (const job of queued) {
      for (let attempt = 1; attempt <= job.opts.attempts; attempt += 1) {
        try {
          await service.refreshQueuedCredential(job.data.credentialId, {
            isFinalAttempt: attempt === job.opts.attempts,
          });
          break;
        } catch (error) {
          errors.push(error);
        }
      }
    }
    return errors;
  };

  const sweepAndDrain = async (): Promise<unknown[]> => {
    await service.refreshExpiringTokens();
    return drainQueue();
  };

  it('refreshes a Prisma SCREAMING twitter credential through the X refresher', async () => {
    credentials = [credential('cred-1')];

    await sweepAndDrain();

    expect(refreshed).toEqual([
      { args: ['org-1', 'brand-1', 'cred-1'], refresher: 'twitter' },
    ]);
  });

  it.each([
    ['SNAPCHAT', 'snapchat'],
    ['FANVUE', 'fanvue'],
  ])('refreshes an expiring %s credential', async (platform, name) => {
    credentials = [credential('cred-1', { platform })];

    await sweepAndDrain();

    expect(refreshed).toEqual([
      { args: ['org-1', 'brand-1', 'cred-1'], refresher: name },
    ]);
  });

  it('refreshes only the expiring Search Console credential', async () => {
    credentials = [
      credential('search', { platform: 'GOOGLE_SEARCH_CONSOLE' }),
      credential('later', {
        platform: 'GOOGLE_SEARCH_CONSOLE',
        accessTokenExpiry: inDays(1),
      }),
    ];
    await sweepAndDrain();
    expect(refreshed).toEqual([
      {
        args: ['org-1', 'brand-1', 'search'],
        refresher: 'google-search-console',
      },
    ]);
  });
  it('queues one job per expiring credential, once an hour', async () => {
    credentials = [credential('cred-a'), credential('cred-b')];

    await service.refreshExpiringTokens();

    expect(queued.map((job) => job.data)).toEqual([
      { credentialId: 'cred-a' },
      { credentialId: 'cred-b' },
    ]);
    expect(queued.map((job) => job.opts.jobId)).toEqual([
      `cred-a-${Math.floor(now.getTime() / 3_600_000)}`,
      `cred-b-${Math.floor(now.getTime() / 3_600_000)}`,
    ]);
    expect(summaries).toEqual([{ queued: 2 }]);
    expect(refreshed).toEqual([]);
  });

  it('refreshes a Google Business location through its own refresher', async () => {
    credentials = [credential('cred-gb', { platform: 'GOOGLE_BUSINESS' })];

    await sweepAndDrain();

    expect(refreshed).toEqual([
      { args: ['org-1', 'brand-1', 'cred-gb'], refresher: 'google-business' },
    ]);
  });

  it('refreshes each X account of a multi-account brand by its credential id', async () => {
    credentials = [credential('cred-a'), credential('cred-b')];

    await sweepAndDrain();

    expect(refreshed.map(({ args }) => args[2])).toEqual(['cred-a', 'cred-b']);
  });

  it.each([
    ['expires in more than an hour', { accessTokenExpiry: inMinutes(90) }],
    ['has no expiry', { accessTokenExpiry: null }],
    ['is disconnected', { isConnected: false }],
    ['is deleted', { isDeleted: true }],
  ])('leaves a credential that %s alone', async (_label, overrides) => {
    credentials = [credential('cred-1', overrides)];

    await sweepAndDrain();

    expect(queued).toEqual([]);
    expect(refreshed).toEqual([]);
    expect(summaries).toEqual([]);
  });

  it.each([
    ['disconnected', { isConnected: false }],
    ['deleted', { isDeleted: true }],
    ['refreshed by a peer', { accessTokenExpiry: inMinutes(600) }],
  ])(
    'skips a queued credential that was %s before its job ran',
    async (_label, overrides) => {
      credentials = [credential('cred-1')];
      await service.refreshExpiringTokens();
      credentials = [credential('cred-1', overrides)];

      const errors = await drainQueue();

      expect(refreshed).toEqual([]);
      expect(errors).toEqual([]);
    },
  );

  it('skips a queued credential that no longer exists', async () => {
    credentials = [credential('cred-1')];
    await service.refreshExpiringTokens();
    credentials = [];

    await expect(drainQueue()).resolves.toEqual([]);
    expect(refreshed).toEqual([]);
  });

  it.each([
    ['an X Ads credential', { platform: 'X_ADS' }],
    ['a credential without a workspace', { brandId: undefined }],
  ])(
    'does not retry %s, which can never refresh',
    async (_label, overrides) => {
      credentials = [credential('cred-1', overrides)];

      const errors = await sweepAndDrain();

      expect(refreshed).toEqual([]);
      expect(errors).toEqual([]);
    },
  );

  it('retries a refresh that failed for another reason, then succeeds', async () => {
    credentials = [credential('cred-flaky')];
    refreshFailures.set('cred-flaky', new Error('Refresh unavailable'));
    await service.refreshExpiringTokens();

    await expect(service.refreshQueuedCredential('cred-flaky')).rejects.toThrow(
      'Refresh unavailable',
    );
    refreshFailures.delete('cred-flaky');
    await service.refreshQueuedCredential('cred-flaky');

    expect(refreshed).toEqual([
      { args: ['org-1', 'brand-1', 'cred-flaky'], refresher: 'twitter' },
    ]);
  });

  it('gives a failing credential its attempts without holding up the rest', async () => {
    credentials = [
      credential('cred-bad'),
      credential('cred-yt', { platform: 'YOUTUBE' }),
    ];
    refreshFailures.set('cred-bad', new Error('Refresh unavailable'));

    const errors = await sweepAndDrain();

    expect(errors).toHaveLength(queued[0].opts.attempts);
    // Only the attempt that ends the job is an error report; the earlier ones
    // are warnings, so a provider blip that clears on retry reaches no one.
    expect(reportedErrors).toHaveLength(1);
    expect(warnings).toEqual(
      Array(queued[0].opts.attempts - 1).fill(
        expect.stringContaining('failed to refresh token, will retry'),
      ),
    );
    expect(refreshed).toEqual([
      { args: ['org-1', 'brand-1', 'cred-yt'], refresher: 'youtube' },
    ]);
  });

  it('reports a connect failure on the last attempt when the token ends before the next sweep', async () => {
    credentials = [
      credential('cred-offline', { accessTokenExpiry: inMinutes(30) }),
    ];
    refreshFailures.set(
      'cred-offline',
      Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' }),
    );

    await sweepAndDrain();

    expect(reportedErrors).toHaveLength(1);
  });

  it('fails each attempt with an error that names the platform and that Sentry does not get twice', async () => {
    credentials = [credential('cred-ads', { platform: 'GOOGLE_ADS' })];
    const unreachable = Object.assign(new Error('connect ETIMEDOUT'), {
      code: 'ETIMEDOUT',
    });
    refreshFailures.set('cred-ads', unreachable);

    const thrown = await sweepAndDrain();

    // Sentry's BullMQ hook captures each of these; the service's own report is
    // the only one that may leave the process.
    expect(thrown.map((error) => (error as Error).message)).toEqual(
      Array(queued[0].opts.attempts).fill(
        'GOOGLE_ADS token refresh failed: connect ETIMEDOUT',
      ),
    );
    expect(thrown.map((error) => (error as Error).cause)).toEqual(
      Array(queued[0].opts.attempts).fill(unreachable),
    );
    expect(
      thrown.filter((error) =>
        workerSentryBeforeSend(
          { type: undefined },
          { originalException: error },
        ),
      ),
    ).toEqual([]);
    expect(reportedErrors).toEqual([
      {
        credentialId: 'cred-ads',
        error: unreachable,
        platform: 'GOOGLE_ADS',
      },
    ]);
  });

  it('reports two platforms that fail together to Sentry separately', async () => {
    credentials = [
      credential('cred-ads', { platform: 'GOOGLE_ADS' }),
      credential('cred-yt', { platform: 'YOUTUBE' }),
    ];
    refreshFailures.set('cred-ads', new Error('Refresh unavailable'));
    refreshFailures.set('cred-yt', new Error('Refresh unavailable'));

    await sweepAndDrain();

    expect(sentToSentry).toEqual([
      expect.stringContaining('GOOGLE_ADS'),
      expect.stringContaining('YOUTUBE'),
    ]);
  });

  it('only warns about a connect failure on the last attempt when the token lasts past the next sweep', async () => {
    credentials = [
      credential('cred-threads', {
        accessTokenExpiry: inDays(3),
        platform: 'THREADS',
      }),
    ];
    // Node reports one error per address it tried, inside an AggregateError.
    refreshFailures.set(
      'cred-threads',
      Object.assign(
        new AggregateError([
          Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' }),
          Object.assign(new Error('connect ENETUNREACH'), {
            code: 'ENETUNREACH',
          }),
        ]),
        {},
      ),
    );

    await sweepAndDrain();

    expect(reportedErrors).toEqual([]);
    expect(warnings).toHaveLength(queued[0].opts.attempts);
  });

  it('only warns about an expired database transaction on the last attempt when the token lasts past the next sweep', async () => {
    credentials = [
      credential('cred-threads-db', {
        accessTokenExpiry: inDays(3),
        platform: 'THREADS',
      }),
    ];
    refreshFailures.set(
      'cred-threads-db',
      Object.assign(new Error('Transaction API error: transaction expired'), {
        code: 'P2028',
      }),
    );

    await sweepAndDrain();

    expect(reportedErrors).toEqual([]);
  });

  it('still reports a non-connect failure on the last attempt when the token lasts past the next sweep', async () => {
    credentials = [
      credential('cred-threads-bad', {
        accessTokenExpiry: inDays(3),
        platform: 'THREADS',
      }),
    ];
    refreshFailures.set('cred-threads-bad', new Error('Refresh unavailable'));

    await sweepAndDrain();

    expect(reportedErrors).toHaveLength(1);
  });

  it('does not retry a rejected grant, and logs reconnect guidance at warning level', async () => {
    credentials = [credential('cred-rejected')];
    refreshFailures.set(
      'cred-rejected',
      new CredentialRefreshRejectedException('Please reconnect your account'),
    );

    const errors = await sweepAndDrain();

    expect(errors).toEqual([]);
    expect(warnings).toEqual([
      expect.stringContaining('requires channel reconnection'),
    ]);
    expect(reportedErrors).toEqual([]);
  });

  it('does not retry a credential removed during the refresh, and raises no worker error', async () => {
    credentials = [credential('cred-gone', { platform: 'YOUTUBE' })];
    refreshFailures.set(
      'cred-gone',
      new CredentialRefreshTargetMissingException(
        'Youtube credential not found',
      ),
    );

    const errors = await sweepAndDrain();

    expect(errors).toEqual([]);
    expect(warnings).toEqual([
      expect.stringContaining('credential no longer exists, skipped'),
    ]);
    expect(reportedErrors).toEqual([]);
  });

  it('refreshes a Threads token days before it expires, so a failed run can be retried', async () => {
    credentials = [
      credential('cred-threads', {
        accessTokenExpiry: inDays(5),
        platform: 'THREADS',
      }),
    ];

    await sweepAndDrain();

    expect(refreshed).toEqual([
      { args: ['org-1', 'brand-1', 'cred-threads'], refresher: 'threads' },
    ]);
  });

  it.each([
    ['a Threads token with weeks left', { platform: 'THREADS' }, 30],
    ['an X token with days left', { platform: 'TWITTER' }, 5],
  ])('leaves %s alone', async (_label, overrides, days) => {
    credentials = [
      credential('cred-1', { ...overrides, accessTokenExpiry: inDays(days) }),
    ];

    await sweepAndDrain();

    expect(queued).toEqual([]);
    expect(refreshed).toEqual([]);
  });

  it('queues every expiring credential, however many there are', async () => {
    credentials = Array.from({ length: 130 }, (_, index) =>
      credential(`cred-${index}`, {
        accessTokenExpiry: inMinutes(59 - (index % 50)),
      }),
    );

    await sweepAndDrain();

    expect(queued).toHaveLength(130);
    expect(refreshed).toHaveLength(130);
    expect(summaries).toEqual([{ queued: 130 }]);
  });
});

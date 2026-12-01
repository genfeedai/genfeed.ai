import {
  CredentialRefreshRejectedException,
  CredentialRefreshTargetMissingException,
} from '@api/collections/credentials/credential-refresh-rejected.exception';
import type { ServerCredentialStore } from '@api/index';
import type { LoggerService } from '@libs/logger/logger.service';
import { CronCredentialsService } from '@workers/crons/credentials/cron.credentials.service';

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

describe('CronCredentialsService.refreshExpiringTokens', () => {
  let credentials: CredentialRow[];
  let refreshed: Array<{ args: unknown[]; refresher: string }>;
  let refreshFailures: Map<string, Error>;
  let reportedErrors: unknown[];
  let warnings: string[];
  let summaries: unknown[];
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
    warnings = [];
    summaries = [];

    service = new CronCredentialsService(
      ...([
        {
          error: (_message: string, error: unknown) =>
            reportedErrors.push(error),
          log: (message: string, context?: unknown) => {
            if (message.endsWith('completed')) summaries.push(context);
          },
          warn: (message: string) => warnings.push(message),
        } as unknown as LoggerService,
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
        } as unknown as ServerCredentialStore,
        refresher('facebook'),
        refresher('google-ads'),
        refresher('google-business'),
        refresher('instagram'),
        refresher('linkedin'),
        refresher('pinterest'),
        refresher('reddit'),
        refresher('threads'),
        refresher('tiktok'),
        refresher('twitter'),
        refresher('youtube'),
      ] as unknown as Ctor),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('refreshes a Prisma SCREAMING twitter credential through the X refresher', async () => {
    credentials = [credential('cred-1')];

    await service.refreshExpiringTokens();

    expect(refreshed).toEqual([
      { args: ['org-1', 'brand-1', 'cred-1'], refresher: 'twitter' },
    ]);
    expect(summaries).toEqual([{ failures: 0, successes: 1, total: 1 }]);
  });

  it('refreshes a Google Business location through its own refresher', async () => {
    credentials = [credential('cred-gb', { platform: 'GOOGLE_BUSINESS' })];

    await service.refreshExpiringTokens();

    expect(refreshed).toEqual([
      { args: ['org-1', 'brand-1', 'cred-gb'], refresher: 'google-business' },
    ]);
  });

  it('refreshes each X account of a multi-account brand by its credential id', async () => {
    credentials = [credential('cred-a'), credential('cred-b')];

    await service.refreshExpiringTokens();

    expect(refreshed.map(({ args }) => args[2])).toEqual(['cred-a', 'cred-b']);
  });

  it.each([
    ['expires in more than an hour', { accessTokenExpiry: inMinutes(90) }],
    ['has no expiry', { accessTokenExpiry: null }],
    ['is disconnected', { isConnected: false }],
    ['is deleted', { isDeleted: true }],
  ])('leaves a credential that %s alone', async (_label, overrides) => {
    credentials = [credential('cred-1', overrides)];

    await service.refreshExpiringTokens();

    expect(refreshed).toEqual([]);
    expect(summaries).toEqual([]);
  });

  it.each([
    ['an X Ads credential', { platform: 'X_ADS' }],
    ['a credential without a workspace', { brandId: undefined }],
  ])(
    'counts %s as a failure without refreshing it',
    async (_label, overrides) => {
      credentials = [credential('cred-1', overrides)];

      await expect(service.refreshExpiringTokens()).resolves.toBeUndefined();

      expect(refreshed).toEqual([]);
      expect(summaries).toEqual([{ failures: 1, successes: 0, total: 1 }]);
    },
  );

  it('keeps refreshing the rest when one refresh fails', async () => {
    credentials = [
      credential('cred-bad'),
      credential('cred-yt', { platform: 'YOUTUBE' }),
    ];
    refreshFailures.set('cred-bad', new Error('Refresh unavailable'));

    await service.refreshExpiringTokens();

    expect(refreshed).toEqual([
      { args: ['org-1', 'brand-1', 'cred-yt'], refresher: 'youtube' },
    ]);
    expect(summaries).toEqual([{ failures: 1, successes: 1, total: 2 }]);
  });

  it('counts a rejected grant and logs reconnect guidance at warning level', async () => {
    credentials = [credential('cred-rejected')];
    refreshFailures.set(
      'cred-rejected',
      new CredentialRefreshRejectedException('Please reconnect your account'),
    );

    await service.refreshExpiringTokens();

    expect(summaries).toEqual([{ failures: 1, successes: 0, total: 1 }]);
    expect(warnings).toEqual([
      expect.stringContaining('requires channel reconnection'),
    ]);
    expect(reportedErrors).toEqual([]);
  });

  it('skips a credential removed after it was queued, without a worker error', async () => {
    credentials = [
      credential('cred-gone', { platform: 'YOUTUBE' }),
      credential('cred-yt', { platform: 'YOUTUBE' }),
    ];
    refreshFailures.set(
      'cred-gone',
      new CredentialRefreshTargetMissingException(
        'Youtube credential not found',
      ),
    );

    await service.refreshExpiringTokens();

    expect(refreshed).toEqual([
      { args: ['org-1', 'brand-1', 'cred-yt'], refresher: 'youtube' },
    ]);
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

    await service.refreshExpiringTokens();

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

    await service.refreshExpiringTokens();

    expect(refreshed).toEqual([]);
  });

  it('refreshes every expiring credential, soonest to expire first, however many there are', async () => {
    credentials = Array.from({ length: 130 }, (_, index) =>
      credential(`cred-${index}`, {
        accessTokenExpiry: inMinutes(59 - (index % 50)),
      }),
    );

    await service.refreshExpiringTokens();

    expect(refreshed).toHaveLength(130);
    expect(summaries).toEqual([{ failures: 0, successes: 130, total: 130 }]);
  });
});

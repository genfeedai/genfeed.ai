import type { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import type { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import { XActivitySubscriptionService } from '@api/services/reply-bot/x-activity-subscription.service';
import { X_MENTION_MONTHLY_LIMIT } from '@api/services/reply-bot/x-mention.constants';
import type { XMentionAlertService } from '@api/services/reply-bot/x-mention-alert.service';
import { XMentionSubscriptionService } from '@api/services/reply-bot/x-mention-subscription.service';
import type {
  XMentionUsageService,
  XMentionUsageSnapshot,
} from '@api/services/reply-bot/x-mention-usage.service';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';

const NOW = new Date('2026-12-20T12:00:00.000Z');
const WEBHOOK_URL = 'https://api.example.test/v1/webhooks/x-activity';
const OURS = {
  event_type: 'post.mention.create',
  filter: { user_id: '42' },
  subscription_id: 'sub-ours',
  tag: 'genfeed-agent-mentions',
  webhook_id: 'hook-1',
};
/** Subscriptions on the same X app that Genfeed must leave alone. */
const OTHERS = [
  { ...OURS, event_type: 'post.create', subscription_id: 'sub-posts' },
  { ...OURS, subscription_id: 'sub-other-tag', tag: 'someone-else' },
  { ...OURS, subscription_id: 'sub-other-hook', webhook_id: 'hook-2' },
];

type Row = typeof OURS;

/** A small stand-in for the X endpoints the service calls. */
function fakeX(options: {
  deleteStatus?: number;
  isDeleteConfirmed?: boolean;
  listStatus?: number;
  pageSize?: number;
  rows: Row[];
  webhooks?: Array<{ id: string; url: string }>;
}) {
  const state = {
    /** Each call with the token it was sent with. */
    auth: [] as string[],
    calls: [] as string[],
    rows: [...options.rows],
    webhooks: options.webhooks ?? [{ id: 'hook-1', url: WEBHOOK_URL }],
  };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status });

  const handler = async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const method = init.method ?? 'GET';
    state.calls.push(`${method} ${url.pathname}`);
    const { Authorization } = (init.headers ?? {}) as Record<string, string>;
    state.auth.push(`${method} ${url.pathname} ${Authorization}`);
    if (url.pathname === '/2/webhooks') {
      if (method === 'GET') return json({ data: state.webhooks });
      state.webhooks.push({ id: 'hook-1', url: WEBHOOK_URL });
      return json({ data: { id: 'hook-1' } });
    }
    if (method === 'DELETE') {
      if (options.deleteStatus) return json({}, options.deleteStatus);
      if (options.isDeleteConfirmed === false) {
        return json({ data: { deleted: false } });
      }
      const id = url.pathname.split('/').at(-1);
      state.rows = state.rows.filter((row) => row.subscription_id !== id);
      return json({ data: { deleted: true } });
    }
    if (method === 'POST') {
      // Mentions are a private event: X refuses the app bearer here.
      if (Authorization !== 'Bearer user-token') {
        return json({ errors: [{ message: 'OauthAccessTokenRequired' }] }, 400);
      }
      const body = JSON.parse(String(init.body));
      state.rows.push({ ...body, subscription_id: 'sub-new' });
      return json({ data: { subscription_id: 'sub-new' } });
    }
    if (options.listStatus) return json({}, options.listStatus);
    const start = Number(url.searchParams.get('pagination_token') ?? 0);
    const end = start + (options.pageSize ?? 1000);
    return json({
      data: state.rows.slice(start, end),
      meta: end < state.rows.length ? { next_token: String(end) } : {},
    });
  };
  vi.stubGlobal('fetch', vi.fn(handler));
  return state;
}

function usageOf(deliveredMentions: number): XMentionUsageSnapshot {
  return {
    deliveredMentions,
    estimatedSpendUsd: deliveredMentions * 0.005,
    isAtLimit: deliveredMentions >= X_MENTION_MONTHLY_LIMIT,
    monthStart: new Date('2026-12-01T00:00:00.000Z'),
  };
}

function createHarness(
  options: {
    account?: { credentialId: string; organizationId: string } | null;
    brandId?: string | null;
    delivered?: number;
    externalId?: string | null;
    isFlagOn?: boolean;
    isIntakeOn?: boolean;
    isResolved?: boolean;
    /** The mentions account's stored token, or the error renewing it. */
    userToken?: Error | string | null;
  } = {},
) {
  const account =
    options.account === undefined
      ? { credentialId: 'credential-1', organizationId: 'org-1' }
      : options.account;
  const externalId =
    options.externalId === undefined ? '42' : options.externalId;
  const brandId = options.brandId === undefined ? 'brand-1' : options.brandId;
  const findCredential = vi
    .fn()
    .mockResolvedValue(externalId ? { brandId, externalId } : null);
  const userToken =
    options.userToken === undefined ? 'user-token' : options.userToken;
  const getValidCredential =
    userToken instanceof Error
      ? vi.fn().mockRejectedValue(userToken)
      : vi.fn().mockResolvedValue({
          accessToken: userToken ? EncryptionUtil.encrypt(userToken) : null,
        });
  const usage = usageOf(options.delivered ?? 0);
  const alerts = {
    limitReached: vi.fn().mockResolvedValue(undefined),
    unsubscribeFailed: vi.fn().mockResolvedValue(undefined),
  };
  const logger = createMockLogger();
  const env: Record<string, string> = {
    TWITTER_BEARER_TOKEN: 'app-token',
    X_ACTIVITY_WEBHOOK_ENABLED: String(options.isIntakeOn ?? true),
  };
  const service = new XMentionSubscriptionService(
    asPrismaService({ credential: { findFirst: findCredential } }),
    {
      getFeatureSettingsState: vi.fn().mockResolvedValue({
        isResolved: options.isResolved ?? true,
        settings: { flags: { x_mentions: options.isFlagOn ?? true } },
      }),
      getSingleton: vi.fn().mockResolvedValue({
        xMentionCredentialId: account?.credentialId ?? null,
        xMentionOrganizationId: account?.organizationId ?? null,
      }),
    } as unknown as PlatformSettingsService,
    new XActivitySubscriptionService(
      asConfigService({
        apiUrl: 'https://api.example.test',
        get: (key: string) => env[key],
      }),
      logger,
    ),
    { getValidCredential } as unknown as TwitterService,
    {
      currentMonth: vi.fn().mockResolvedValue(usage),
      recordDelivery: vi.fn().mockResolvedValue(usage),
    } as unknown as XMentionUsageService,
    alerts as unknown as XMentionAlertService,
    logger,
  );
  return { alerts, findCredential, getValidCredential, logger, service, usage };
}

const ids = (rows: Row[]) => rows.map((row) => row.subscription_id);

describe('XMentionSubscriptionService', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('reconcile', () => {
    it('never calls X while no account is set', async () => {
      const x = fakeX({ rows: [OURS] });
      await createHarness({ account: null }).service.reconcile(NOW);
      expect(x.calls).toEqual([]);
    });

    it('changes nothing while the platform settings are unknown', async () => {
      const x = fakeX({ rows: [OURS] });
      await createHarness({ isResolved: false }).service.reconcile(NOW);
      expect(x.calls).toEqual([]);
    });

    it('subscribes the connected account when mentions are on', async () => {
      const x = fakeX({ rows: [...OTHERS] });
      const { findCredential, service } = createHarness();
      await service.reconcile(NOW);

      expect(x.rows.at(-1)).toEqual({ ...OURS, subscription_id: 'sub-new' });
      expect(ids(x.rows)).toEqual([...ids(OTHERS), 'sub-new']);
      expect(findCredential).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'credential-1',
            isConnected: true,
            isDeleted: false,
            organizationId: 'org-1',
          }),
        }),
      );
    });

    it('subscribes with the account token and manages the rest with the app bearer', async () => {
      const x = fakeX({ rows: [OURS], webhooks: [] });
      const { getValidCredential, service } = createHarness({
        externalId: '77',
      });
      await service.reconcile(NOW);

      expect(x.auth).toEqual([
        'GET /2/webhooks Bearer app-token',
        'POST /2/webhooks Bearer app-token',
        'POST /2/activity/subscriptions Bearer user-token',
      ]);
      expect(getValidCredential).toHaveBeenCalledExactlyOnceWith(
        'org-1',
        'brand-1',
        'credential-1',
      );

      const moved = fakeX({ rows: [OURS] });
      await service.reconcile(NOW);
      expect(moved.auth).toEqual([
        'GET /2/webhooks Bearer app-token',
        'GET /2/activity/subscriptions Bearer app-token',
        'DELETE /2/activity/subscriptions/sub-ours Bearer app-token',
        'POST /2/activity/subscriptions Bearer user-token',
      ]);
    });

    it.each<[string, NonNullable<Parameters<typeof createHarness>[0]>]>([
      ['has no token', { userToken: null }],
      ['cannot be renewed', { userToken: new Error('refresh refused') }],
      ['belongs to no brand', { brandId: null }],
    ])(
      'skips subscribing, without registering a webhook, when the account %s',
      async (_label, options) => {
        const x = fakeX({ rows: [], webhooks: [] });
        const { alerts, logger, service } = createHarness(options);
        await service.reconcile(NOW);

        expect(x.calls).toEqual(['GET /2/webhooks']);
        expect(logger.error).toHaveBeenCalledExactlyOnceWith(
          expect.stringMatching(/^X mentions not subscribed: /),
          options.userToken instanceof Error ? options.userToken : undefined,
          expect.objectContaining({ credentialId: 'credential-1' }),
        );
        expect(alerts.unsubscribeFailed).not.toHaveBeenCalled();
      },
    );

    it('still unsubscribes with the app bearer when the account token is gone', async () => {
      const x = fakeX({ rows: [OURS] });
      const { getValidCredential, service } = createHarness({
        isFlagOn: false,
        userToken: new Error('refresh refused'),
      });
      await service.reconcile(NOW);

      expect(x.rows).toEqual([]);
      expect(x.auth.at(-1)).toBe(
        'DELETE /2/activity/subscriptions/sub-ours Bearer app-token',
      );
      expect(getValidCredential).not.toHaveBeenCalled();
    });

    it('registers the webhook first when X does not know it', async () => {
      const x = fakeX({ rows: [], webhooks: [] });
      await createHarness().service.reconcile(NOW);
      expect(x.calls).toEqual([
        'GET /2/webhooks',
        'POST /2/webhooks',
        'POST /2/activity/subscriptions',
      ]);
    });

    it('leaves a correct subscription alone', async () => {
      const x = fakeX({ rows: [...OTHERS, OURS] });
      await createHarness().service.reconcile(NOW);
      expect(x.calls).toEqual([
        'GET /2/webhooks',
        'GET /2/activity/subscriptions',
      ]);
    });

    it('finds its subscription on a later page', async () => {
      const x = fakeX({ pageSize: 2, rows: [...OTHERS, OURS] });
      await createHarness().service.reconcile(NOW);
      expect(ids(x.rows)).toEqual([...ids(OTHERS), 'sub-ours']);
      expect(x.calls).not.toContain('POST /2/activity/subscriptions');
    });

    it('moves the subscription when the account changes', async () => {
      const x = fakeX({ rows: [OURS] });
      await createHarness({ externalId: '77' }).service.reconcile(NOW);
      expect(x.rows).toEqual([
        { ...OURS, filter: { user_id: '77' }, subscription_id: 'sub-new' },
      ]);
    });

    it.each([
      ['the flag is off', { isFlagOn: false }],
      ['webhook intake is off', { isIntakeOn: false }],
      ['the account is disconnected', { externalId: null }],
    ])('removes only its own subscription when %s', async (_label, options) => {
      const x = fakeX({ rows: [...OTHERS, OURS] });
      const { alerts, service } = createHarness(options);
      await service.reconcile(NOW);
      expect(ids(x.rows)).toEqual(ids(OTHERS));
      expect(alerts.limitReached).not.toHaveBeenCalled();
    });

    it('does not register a webhook just to unsubscribe', async () => {
      const x = fakeX({ rows: [], webhooks: [] });
      await createHarness({ isFlagOn: false }).service.reconcile(NOW);
      expect(x.calls).toEqual(['GET /2/webhooks']);
    });

    it('unsubscribes and tells operators at the monthly limit', async () => {
      const x = fakeX({ rows: [...OTHERS, OURS] });
      const { alerts, service, usage } = createHarness({
        delivered: X_MENTION_MONTHLY_LIMIT,
      });
      await service.reconcile(NOW);
      expect(ids(x.rows)).toEqual(ids(OTHERS));
      expect(alerts.limitReached).toHaveBeenCalledExactlyOnceWith(usage);
    });

    it.each([
      ['X refuses the delete', { deleteStatus: 500 }],
      ['X does not confirm the delete', { isDeleteConfirmed: false }],
      ['X does not list the subscriptions', { listStatus: 503 }],
    ])('warns operators when %s', async (_label, options) => {
      fakeX({ rows: [OURS], ...options });
      const { alerts, service, usage } = createHarness({
        delivered: X_MENTION_MONTHLY_LIMIT,
      });
      await service.reconcile(NOW);
      expect(alerts.unsubscribeFailed).toHaveBeenCalledExactlyOnceWith(
        usage,
        NOW,
      );
      expect(alerts.limitReached).not.toHaveBeenCalled();
    });

    it('does not subscribe or warn about billing when X cannot be read', async () => {
      const x = fakeX({ listStatus: 503, rows: [] });
      const { alerts, service } = createHarness();
      await service.reconcile(NOW);
      expect(x.calls).not.toContain('POST /2/activity/subscriptions');
      expect(alerts.unsubscribeFailed).not.toHaveBeenCalled();
    });
  });

  describe('recordDelivery', () => {
    it('does not call X below the limit', async () => {
      const x = fakeX({ rows: [OURS] });
      const { service } = createHarness({
        delivered: X_MENTION_MONTHLY_LIMIT - 1,
      });
      await expect(service.recordDelivery(NOW)).resolves.toBe(true);
      expect(x.calls).toEqual([]);
    });

    it('unsubscribes on the delivery that reaches the limit', async () => {
      const x = fakeX({ rows: [...OTHERS, OURS] });
      const { alerts, service, usage } = createHarness({
        delivered: X_MENTION_MONTHLY_LIMIT,
      });
      await expect(service.recordDelivery(NOW)).resolves.toBe(false);
      expect(ids(x.rows)).toEqual(ids(OTHERS));
      expect(alerts.limitReached).toHaveBeenCalledExactlyOnceWith(usage);
    });

    it('retries every 100 deliveries past the limit, not on each one', async () => {
      const x = fakeX({ rows: [OURS] });
      await expect(
        createHarness({
          delivered: X_MENTION_MONTHLY_LIMIT + 99,
        }).service.recordDelivery(NOW),
      ).resolves.toBe(false);
      expect(x.calls).toEqual([]);
      await createHarness({
        delivered: X_MENTION_MONTHLY_LIMIT + 100,
      }).service.recordDelivery(NOW);
      expect(x.rows).toEqual([]);
    });

    it('still accepts the delivery when X cannot unsubscribe', async () => {
      fakeX({ deleteStatus: 500, rows: [OURS] });
      const { alerts, service } = createHarness({
        delivered: X_MENTION_MONTHLY_LIMIT,
      });
      await expect(service.recordDelivery(NOW)).resolves.toBe(false);
      expect(alerts.limitReached).not.toHaveBeenCalled();
    });
  });
});

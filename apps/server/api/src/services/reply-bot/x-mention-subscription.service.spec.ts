import type { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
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
    delivered?: number;
    externalId?: string | null;
    isFlagOn?: boolean;
    isIntakeOn?: boolean;
    isResolved?: boolean;
  } = {},
) {
  const account =
    options.account === undefined
      ? { credentialId: 'credential-1', organizationId: 'org-1' }
      : options.account;
  const externalId =
    options.externalId === undefined ? '42' : options.externalId;
  const findCredential = vi
    .fn()
    .mockResolvedValue(externalId ? { externalId } : null);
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
    {
      currentMonth: vi.fn().mockResolvedValue(usage),
      recordDelivery: vi.fn().mockResolvedValue(usage),
    } as unknown as XMentionUsageService,
    alerts as unknown as XMentionAlertService,
    logger,
  );
  return { alerts, findCredential, service, usage };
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

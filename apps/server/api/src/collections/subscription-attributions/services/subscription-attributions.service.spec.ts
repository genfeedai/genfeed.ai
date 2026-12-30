import type { TrackSubscriptionDto } from '@api/collections/subscription-attributions/dto/track-subscription.dto';
import type { SubscriptionAttribution } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SubscriptionAttributionsService } from './subscription-attributions.service';

type MockFn = ReturnType<typeof vi.fn>;

interface AttributionDelegate {
  create: MockFn;
  findUnique: MockFn;
  update: MockFn;
}

const ORGANIZATION_ID = 'org_1';

/**
 * Prisma types `metadata` as `JsonValue`; specs hand in loose records, so the
 * override drops the strict shape.
 */
type AttributionOverrides = Partial<
  Omit<SubscriptionAttribution, 'metadata'>
> & {
  metadata?: Record<string, unknown> | string | null;
};

function buildAttribution(
  overrides: AttributionOverrides = {},
): SubscriptionAttribution {
  const { metadata, ...rest } = overrides;

  return {
    channel: null,
    createdAt: new Date('2026-01-10T00:00:00.000Z'),
    id: 'attr_1',
    metadata: (metadata ?? null) as SubscriptionAttribution['metadata'],
    organizationId: ORGANIZATION_ID,
    referrer: null,
    sourceContentId: null,
    sourceLinkId: null,
    stripeSubscriptionId: null,
    updatedAt: new Date('2026-01-10T00:00:00.000Z'),
    userId: 'user_1',
    ...rest,
  };
}

function buildDto(
  overrides: Partial<TrackSubscriptionDto> = {},
): TrackSubscriptionDto {
  return {
    amount: 49,
    email: 'billing@example.com',
    plan: 'pro',
    stripeCustomerId: 'cus_1',
    stripeSubscriptionId: 'sub_1',
    userId: 'user_1',
    ...overrides,
  };
}

/** Reads back the `metadata` payload the service handed to Prisma. */
function metadataFromCall(call: unknown): Record<string, unknown> {
  const args = call as [{ data: { metadata: Record<string, unknown> } }];
  return args[0].data.metadata;
}

describe('SubscriptionAttributionsService', () => {
  let delegate: AttributionDelegate;
  let service: SubscriptionAttributionsService;

  beforeEach(() => {
    delegate = {
      create: vi.fn(),
      findUnique: vi.fn().mockResolvedValue(null),
      update: vi.fn(),
    };
    service = new SubscriptionAttributionsService(
      asPrismaService({
        subscriptionAttribution: delegate,
      }),
    );
    // Silence the Nest logger this service constructs internally.
    Object.defineProperty(service, 'logger', {
      configurable: true,
      value: { error: vi.fn(), log: vi.fn(), warn: vi.fn() },
    });
  });

  describe('trackSubscription', () => {
    it('creates a tenant-scoped attribution and normalizes the currency to upper case', async () => {
      delegate.create.mockImplementation(
        (args: { data: Record<string, unknown> }) =>
          Promise.resolve(
            buildAttribution({
              metadata: args.data.metadata as Record<string, unknown>,
            }),
          ),
      );

      const result = await service.trackSubscription(
        buildDto({ currency: 'eur' }),
        ORGANIZATION_ID,
      );

      expect(delegate.findUnique).toHaveBeenCalledWith({
        where: {
          organizationId_stripeSubscriptionId: {
            organizationId: ORGANIZATION_ID,
            stripeSubscriptionId: 'sub_1',
          },
        },
      });
      expect(delegate.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ stripeSubscriptionId: 'sub_1' }),
        }),
      );
      const metadata = metadataFromCall(delegate.create.mock.calls[0]);
      expect(metadata).toEqual(
        expect.objectContaining({
          amount: 49,
          currency: 'EUR',
          email: 'billing@example.com',
          plan: 'pro',
          status: 'active',
          stripeCustomerId: 'cus_1',
          stripeSubscriptionId: 'sub_1',
        }),
      );
      expect(typeof metadata.subscribedAt).toBe('string');
      expect(result.currency).toBe('EUR');
      expect(result.amount).toBe(49);
      expect(result.plan).toBe('pro');
      expect(result.stripeSubscriptionId).toBe('sub_1');
    });

    it('defaults the currency to USD when the DTO omits it', async () => {
      delegate.create.mockImplementation(
        (args: { data: Record<string, unknown> }) =>
          Promise.resolve(
            buildAttribution({
              metadata: args.data.metadata as Record<string, unknown>,
            }),
          ),
      );

      const result = await service.trackSubscription(
        buildDto(),
        ORGANIZATION_ID,
      );

      expect(result.currency).toBe('USD');
    });

    it('records the content source and UTM parameters on the created row', async () => {
      delegate.create.mockImplementation(
        (args: { data: Record<string, unknown> }) =>
          Promise.resolve(
            buildAttribution({
              metadata: args.data.metadata as Record<string, unknown>,
              sourceContentId: 'post_1',
            }),
          ),
      );

      const result = await service.trackSubscription(
        buildDto({
          sessionId: 'sess_1',
          sourceContentId: 'post_1',
          sourceContentType: 'post',
          sourceLinkId: 'link_1',
          sourcePlatform: 'instagram',
          utm: {
            campaign: 'spring',
            content: 'hero',
            medium: 'social',
            source: 'ig',
          },
        }),
        ORGANIZATION_ID,
      );

      const createArgs = delegate.create.mock.calls[0] as [
        { data: Record<string, unknown> },
      ];
      expect(createArgs[0].data).toEqual(
        expect.objectContaining({
          channel: 'instagram',
          organizationId: ORGANIZATION_ID,
          referrer: 'ig',
          sourceContentId: 'post_1',
          sourceLinkId: 'link_1',
          userId: 'user_1',
        }),
      );
      expect(result.source).toEqual({
        content: 'post_1',
        contentType: 'post',
        link: 'link_1',
        platform: 'instagram',
        sessionId: 'sess_1',
      });
      expect(result.utm).toEqual({
        campaign: 'spring',
        content: 'hero',
        medium: 'social',
        source: 'ig',
      });
    });

    it('falls back to an unknown source built from the session id', async () => {
      delegate.create.mockImplementation(
        (args: { data: Record<string, unknown> }) =>
          Promise.resolve(
            buildAttribution({
              metadata: args.data.metadata as Record<string, unknown>,
            }),
          ),
      );

      const result = await service.trackSubscription(
        buildDto({ sessionId: 'sess_9' }),
        ORGANIZATION_ID,
      );

      expect(result.source).toEqual({
        content: 'unknown',
        contentType: 'unknown',
        link: undefined,
        platform: 'unknown',
        sessionId: 'sess_9',
      });
    });

    it('drops an all-empty UTM block instead of persisting empty keys', async () => {
      delegate.create.mockImplementation(
        (args: { data: Record<string, unknown> }) =>
          Promise.resolve(
            buildAttribution({
              metadata: args.data.metadata as Record<string, unknown>,
            }),
          ),
      );

      const result = await service.trackSubscription(
        buildDto({ utm: {} }),
        ORGANIZATION_ID,
      );

      expect(result.utm).toBeUndefined();
    });

    it('is idempotent for a repeated Stripe subscription: updates in place and keeps the original subscribedAt', async () => {
      const existing = buildAttribution({
        channel: 'youtube',
        id: 'attr_existing',
        metadata: {
          amount: 10,
          currency: 'USD',
          stripeSubscriptionId: 'sub_1',
          subscribedAt: '2026-01-05T00:00:00.000Z',
        },
        referrer: 'yt',
        sourceContentId: 'post_old',
        sourceLinkId: 'link_old',
      });
      delegate.findUnique.mockResolvedValue(existing);
      delegate.update.mockImplementation(
        (args: { data: Record<string, unknown> }) =>
          Promise.resolve(
            buildAttribution({
              id: 'attr_existing',
              metadata: args.data.metadata as Record<string, unknown>,
            }),
          ),
      );

      const result = await service.trackSubscription(
        buildDto({ amount: 99 }),
        ORGANIZATION_ID,
      );

      expect(delegate.create).not.toHaveBeenCalled();
      const updateArgs = delegate.update.mock.calls[0] as [
        { data: Record<string, unknown>; where: { id: string } },
      ];
      expect(updateArgs[0].where).toEqual({
        id: 'attr_existing',
        organizationId: ORGANIZATION_ID,
      });
      // Unchanged DTO fields fall back to the stored attribution values.
      expect(updateArgs[0].data).toEqual(
        expect.objectContaining({
          channel: 'youtube',
          referrer: 'yt',
          sourceContentId: 'post_old',
          sourceLinkId: 'link_old',
        }),
      );
      const metadata = metadataFromCall(delegate.update.mock.calls[0]);
      expect(metadata.subscribedAt).toBe('2026-01-05T00:00:00.000Z');
      expect(metadata.amount).toBe(99);
      expect(result.amount).toBe(99);
    });

    it('stamps subscribedAt on an existing row that never had one', async () => {
      delegate.findUnique.mockResolvedValue(
        buildAttribution({
          id: 'attr_existing',
          metadata: { stripeSubscriptionId: 'sub_1' },
        }),
      );
      delegate.update.mockImplementation(
        (args: { data: Record<string, unknown> }) =>
          Promise.resolve(
            buildAttribution({
              metadata: args.data.metadata as Record<string, unknown>,
            }),
          ),
      );

      await service.trackSubscription(buildDto(), ORGANIZATION_ID);

      const metadata = metadataFromCall(delegate.update.mock.calls[0]);
      expect(typeof metadata.subscribedAt).toBe('string');
      expect(Number.isNaN(Date.parse(String(metadata.subscribedAt)))).toBe(
        false,
      );
    });

    it('creates a new row when no matching subscription exists', async () => {
      delegate.create.mockResolvedValue(buildAttribution());

      await service.trackSubscription(buildDto(), ORGANIZATION_ID);

      expect(delegate.create).toHaveBeenCalledTimes(1);
      expect(delegate.update).not.toHaveBeenCalled();
    });

    it('re-reads and updates the concurrent winner after a unique-key race', async () => {
      const conflict = Object.assign(new Error('Unique constraint failed'), {
        code: 'P2002',
      });
      const winner = buildAttribution({
        id: 'attr_winner',
        metadata: {
          amount: 49,
          currency: 'USD',
          stripeSubscriptionId: 'sub_1',
          subscribedAt: '2026-01-05T00:00:00.000Z',
        },
        stripeSubscriptionId: 'sub_1',
      });
      delegate.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(winner);
      delegate.create.mockRejectedValue(conflict);
      delegate.update.mockImplementation(
        (args: { data: Record<string, unknown> }) =>
          Promise.resolve(
            buildAttribution({
              id: 'attr_winner',
              metadata: args.data.metadata as Record<string, unknown>,
              stripeSubscriptionId: 'sub_1',
            }),
          ),
      );

      const result = await service.trackSubscription(
        buildDto({ amount: 99 }),
        ORGANIZATION_ID,
      );

      expect(delegate.findUnique).toHaveBeenCalledTimes(2);
      expect(delegate.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'attr_winner', organizationId: ORGANIZATION_ID },
        }),
      );
      expect(result).toMatchObject({
        amount: 99,
        id: 'attr_winner',
        stripeSubscriptionId: 'sub_1',
      });
    });
  });
});

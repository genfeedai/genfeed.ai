import { UserStandingService } from '@api/collections/users/services/user-standing.service';
import type { UserAccessCacheService } from '@api/common/services/user-access-cache.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { StripeService } from '@api/services/integrations/stripe/services/stripe.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { LoggerService } from '@libs/logger/logger.service';
import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface UserRow {
  banExpires: Date | null;
  banReason: string | null;
  banned: boolean;
  id: string;
  isDeleted: boolean;
  platformRole: string;
}
interface SubscriptionRow {
  cancelAtPeriodEnd: boolean;
  id: string;
  stripeSubscriptionId: string;
  userId: string;
}

/** Just the tables and queries the service touches, kept in memory. */
class FakeDatabase {
  users = new Map<string, UserRow>();
  sessions: Array<{ id: string; userId: string }> = [];
  apiKeys: Array<{
    id: string;
    isRevoked: boolean;
    revokedAt: Date | null;
    userId: string;
  }> = [];
  preferences = new Map<
    string,
    { marketingUnsubscribedAt: Date | null; unsubscribeToken: string }
  >();
  subscriptions: SubscriptionRow[] = [];
  userSubscriptions: SubscriptionRow[] = [];

  prisma = {
    $transaction: (operations: Array<Promise<unknown>>) =>
      Promise.all(operations),
    apiKey: {
      updateMany: async ({
        data,
        where,
      }: {
        data: { isRevoked: boolean; revokedAt: Date };
        where: { isRevoked: boolean; userId: string };
      }) => {
        for (const key of this.apiKeys) {
          if (
            key.userId === where.userId &&
            key.isRevoked === where.isRevoked
          ) {
            Object.assign(key, data);
          }
        }
      },
    },
    lifecycleEmailPreference: {
      updateMany: async ({
        data,
        where,
      }: {
        data: { marketingUnsubscribedAt: Date | null };
        where: { userId: string };
      }) => {
        const row = this.preferences.get(where.userId);
        if (row) Object.assign(row, data);
      },
      upsert: async ({
        create,
        update,
        where,
      }: {
        create: {
          marketingUnsubscribedAt: Date;
          unsubscribeToken: string;
          userId: string;
        };
        update: { marketingUnsubscribedAt: Date };
        where: { userId: string };
      }) => {
        const row = this.preferences.get(where.userId);
        if (row) Object.assign(row, update);
        else {
          this.preferences.set(create.userId, {
            marketingUnsubscribedAt: create.marketingUnsubscribedAt,
            unsubscribeToken: create.unsubscribeToken,
          });
        }
      },
    },
    session: {
      deleteMany: async ({ where }: { where: { userId: string } }) => {
        this.sessions = this.sessions.filter(
          (session) => session.userId !== where.userId,
        );
      },
    },
    subscription: this.subscriptionTable('subscriptions'),
    user: {
      findFirst: async ({ where }: { where: { id: string } }) => {
        const user = this.users.get(where.id);
        return user && !user.isDeleted ? user : null;
      },
      update: async ({
        data,
        where,
      }: {
        data: Partial<UserRow>;
        where: { id: string };
      }) => {
        const user = this.users.get(where.id);
        if (user) Object.assign(user, data);
      },
    },
    userSubscription: this.subscriptionTable('userSubscriptions'),
  };

  private subscriptionTable(table: 'subscriptions' | 'userSubscriptions') {
    return {
      findMany: async ({ where }: { where: { userId: string } }) =>
        this[table].filter(
          (row) => row.userId === where.userId && !row.cancelAtPeriodEnd,
        ),
      updateMany: async ({
        data,
        where,
      }: {
        data: { cancelAtPeriodEnd: boolean };
        where: { id: string };
      }) => {
        for (const row of this[table]) {
          if (row.id === where.id) Object.assign(row, data);
        }
      },
    };
  }
}

describe('UserStandingService', () => {
  let db: FakeDatabase;
  let invalidated: string[];
  let stripeCancelled: string[];
  let stripeRefuses: Set<string>;
  let service: UserStandingService;

  beforeEach(() => {
    db = new FakeDatabase();
    invalidated = [];
    stripeCancelled = [];
    stripeRefuses = new Set();
    db.users.set('user_1', {
      banExpires: null,
      banReason: null,
      banned: false,
      id: 'user_1',
      isDeleted: false,
      platformRole: 'USER',
    });
    db.users.set('admin_1', {
      banExpires: null,
      banReason: null,
      banned: false,
      id: 'admin_1',
      isDeleted: false,
      platformRole: 'SUPERADMIN',
    });
    db.sessions = [
      { id: 's1', userId: 'user_1' },
      { id: 's2', userId: 'user_1' },
      { id: 's3', userId: 'other' },
    ];
    db.apiKeys = [
      { id: 'k1', isRevoked: false, revokedAt: null, userId: 'user_1' },
      { id: 'k2', isRevoked: false, revokedAt: null, userId: 'other' },
    ];
    service = new UserStandingService(
      db.prisma as unknown as PrismaService,
      {
        invalidateAll: async (userId: string) => {
          invalidated.push(userId);
        },
      } as unknown as UserAccessCacheService,
      { error: vi.fn() } as unknown as LoggerService,
      {
        cancelSubscription: async (id: string) => {
          if (stripeRefuses.has(id)) throw new Error('stripe down');
          stripeCancelled.push(id);
        },
      } as unknown as StripeService,
    );
  });

  describe('ban', () => {
    it('bans for good, signs the user out and revokes only their API keys', async () => {
      await service.ban('user_1', { reason: ' prompt abuse ' }, 'admin_1');

      expect(db.users.get('user_1')).toMatchObject({
        banExpires: null,
        banReason: 'prompt abuse',
        banned: true,
      });
      expect(db.sessions.map((session) => session.id)).toEqual(['s3']);
      expect(db.apiKeys).toEqual([
        {
          id: 'k1',
          isRevoked: true,
          revokedAt: expect.any(Date),
          userId: 'user_1',
        },
        { id: 'k2', isRevoked: false, revokedAt: null, userId: 'other' },
      ]);
      expect(invalidated).toEqual(['user_1']);
    });

    it('sets an expiry when a number of days is given', async () => {
      const before = Date.now();

      await service.ban('user_1', { days: 7, reason: 'spam' }, 'admin_1');

      const expires = db.users.get('user_1')?.banExpires;
      expect(expires?.getTime()).toBeGreaterThanOrEqual(
        before + 7 * 24 * 60 * 60 * 1000,
      );
    });

    it('refuses to ban the operator themselves', async () => {
      await expect(
        service.ban('admin_1', { reason: 'x' }, 'admin_1'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(db.users.get('admin_1')?.banned).toBe(false);
    });

    it('refuses to ban another superadmin', async () => {
      db.users.set('admin_2', {
        ...(db.users.get('admin_1') as UserRow),
        id: 'admin_2',
      });

      await expect(
        service.ban('admin_2', { reason: 'x' }, 'admin_1'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(db.users.get('admin_2')?.banned).toBe(false);
    });

    it('answers not found for a missing or deleted user', async () => {
      await expect(
        service.ban('gone', { reason: 'x' }, 'admin_1'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  it('unban clears the ban fields and keeps revoked keys revoked', async () => {
    await service.ban('user_1', { days: 7, reason: 'spam' }, 'admin_1');

    await service.unban('user_1');

    expect(db.users.get('user_1')).toMatchObject({
      banExpires: null,
      banReason: null,
      banned: false,
    });
    expect(db.apiKeys[0]?.isRevoked).toBe(true);
    expect(invalidated).toEqual(['user_1', 'user_1']);
  });

  describe('markChurned', () => {
    it('unsubscribes the user, creating the preference when missing', async () => {
      const result = await service.markChurned('user_1');

      const preference = db.preferences.get('user_1');
      expect(preference?.marketingUnsubscribedAt).toBeInstanceOf(Date);
      expect(preference?.unsubscribeToken).toHaveLength(43);
      expect(result).toEqual({
        cancelledSubscriptions: 0,
        failedSubscriptions: [],
      });
    });

    it('keeps the existing unsubscribe token', async () => {
      db.preferences.set('user_1', {
        marketingUnsubscribedAt: null,
        unsubscribeToken: 'existing-token',
      });

      await service.markChurned('user_1');

      expect(db.preferences.get('user_1')).toMatchObject({
        marketingUnsubscribedAt: expect.any(Date),
        unsubscribeToken: 'existing-token',
      });
    });

    it('ends every live subscription at period end', async () => {
      db.subscriptions = [
        {
          cancelAtPeriodEnd: false,
          id: 'sub_row_1',
          stripeSubscriptionId: 'sub_stripe_1',
          userId: 'user_1',
        },
      ];
      db.userSubscriptions = [
        {
          cancelAtPeriodEnd: false,
          id: 'usub_row_1',
          stripeSubscriptionId: 'sub_stripe_2',
          userId: 'user_1',
        },
      ];

      const result = await service.markChurned('user_1');

      expect(stripeCancelled).toEqual(['sub_stripe_1', 'sub_stripe_2']);
      expect(db.subscriptions[0]?.cancelAtPeriodEnd).toBe(true);
      expect(db.userSubscriptions[0]?.cancelAtPeriodEnd).toBe(true);
      expect(result).toEqual({
        cancelledSubscriptions: 2,
        failedSubscriptions: [],
      });
    });

    it('keeps going and reports a subscription Stripe refused to cancel', async () => {
      db.subscriptions = [
        {
          cancelAtPeriodEnd: false,
          id: 'sub_row_1',
          stripeSubscriptionId: 'sub_stripe_1',
          userId: 'user_1',
        },
        {
          cancelAtPeriodEnd: false,
          id: 'sub_row_2',
          stripeSubscriptionId: 'sub_stripe_2',
          userId: 'user_1',
        },
      ];
      stripeRefuses.add('sub_stripe_1');

      const result = await service.markChurned('user_1');

      expect(result).toEqual({
        cancelledSubscriptions: 1,
        failedSubscriptions: ['sub_stripe_1'],
      });
      expect(db.subscriptions.map((row) => row.cancelAtPeriodEnd)).toEqual([
        false,
        true,
      ]);
    });

    it('fails and changes nothing when a subscription must end but Stripe is not available', async () => {
      db.subscriptions = [
        {
          cancelAtPeriodEnd: false,
          id: 'sub_row_1',
          stripeSubscriptionId: 'sub_stripe_1',
          userId: 'user_1',
        },
      ];
      const withoutStripe = new UserStandingService(
        db.prisma as unknown as PrismaService,
        {
          invalidateAll: async (userId: string) => {
            invalidated.push(userId);
          },
        } as unknown as UserAccessCacheService,
        { error: vi.fn() } as unknown as LoggerService,
      );

      await expect(withoutStripe.markChurned('user_1')).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );

      expect(db.preferences.has('user_1')).toBe(false);
      expect(db.subscriptions[0]?.cancelAtPeriodEnd).toBe(false);
    });

    it('marks a user without paid subscriptions churned even when Stripe is not available', async () => {
      const withoutStripe = new UserStandingService(
        db.prisma as unknown as PrismaService,
        {
          invalidateAll: async () => undefined,
        } as unknown as UserAccessCacheService,
        { error: vi.fn() } as unknown as LoggerService,
      );

      const result = await withoutStripe.markChurned('user_1');

      expect(result).toEqual({
        cancelledSubscriptions: 0,
        failedSubscriptions: [],
      });
      expect(
        db.preferences.get('user_1')?.marketingUnsubscribedAt,
      ).toBeInstanceOf(Date);
    });

    it("does not touch another user's subscriptions", async () => {
      db.subscriptions = [
        {
          cancelAtPeriodEnd: false,
          id: 'sub_row_9',
          stripeSubscriptionId: 'sub_stripe_9',
          userId: 'other',
        },
      ];

      await service.markChurned('user_1');

      expect(stripeCancelled).toEqual([]);
      expect(db.subscriptions[0]?.cancelAtPeriodEnd).toBe(false);
    });
  });

  it('reopen clears the unsubscribe', async () => {
    await service.markChurned('user_1');

    await service.reopen('user_1');

    expect(db.preferences.get('user_1')?.marketingUnsubscribedAt).toBeNull();
    expect(invalidated).toEqual(['user_1', 'user_1']);
  });
});

import { UsersStandingController } from '@api/collections/users/controllers/users-standing.controller';
import type { UserStandingService } from '@api/collections/users/services/user-standing.service';
import type { UsersService } from '@api/collections/users/services/users.service';
import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { beforeEach, describe, expect, it } from 'vitest';

interface FakeUser {
  banReason: string | null;
  banned: boolean;
  churned: boolean;
}

describe('UsersStandingController', () => {
  const admin = { id: 'admin_1', isSuperAdmin: true, userId: 'admin_1' };
  const regular = { id: 'user_9', isSuperAdmin: false, userId: 'user_9' };
  const request = {
    headers: {},
    protocol: 'https',
    get: () => 'api.example.test',
    originalUrl: '/users/target_1/ban',
  } as unknown as Request;

  let users: Map<string, FakeUser>;
  let bannedBy: string[];
  let churnResult: {
    cancelledSubscriptions: number;
    failedSubscriptions: string[];
  };
  let controller: UsersStandingController;

  beforeEach(() => {
    users = new Map([
      ['target_1', { banReason: null, banned: false, churned: false }],
    ]);
    bannedBy = [];
    churnResult = { cancelledSubscriptions: 0, failedSubscriptions: [] };
    const standing = {
      ban: async (
        id: string,
        dto: { reason: string },
        actorId: string,
      ): Promise<void> => {
        Object.assign(users.get(id) as FakeUser, {
          banReason: dto.reason,
          banned: true,
        });
        bannedBy.push(actorId);
      },
      markChurned: async (id: string) => {
        Object.assign(users.get(id) as FakeUser, { churned: true });
        return churnResult;
      },
      reopen: async (id: string) => {
        Object.assign(users.get(id) as FakeUser, { churned: false });
      },
      unban: async (id: string) => {
        Object.assign(users.get(id) as FakeUser, {
          banReason: null,
          banned: false,
        });
      },
    };
    const usersService = {
      findOne: async ({ id }: { id: string }) =>
        users.has(id) ? { id, ...users.get(id) } : null,
    };
    controller = new UsersStandingController(
      usersService as unknown as UsersService,
      standing as unknown as UserStandingService,
    );
  });

  it('refuses every action to a non-superadmin and changes nothing', async () => {
    await expect(
      controller.banUser(request, regular as never, 'target_1', {
        reason: 'x',
      }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      controller.unbanUser(request, regular as never, 'target_1'),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      controller.markUserChurned(request, regular as never, 'target_1'),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      controller.reopenUser(request, regular as never, 'target_1'),
    ).rejects.toThrow(ForbiddenException);

    expect(users.get('target_1')).toEqual({
      banReason: null,
      banned: false,
      churned: false,
    });
  });

  it('bans as the operator and answers with the banned user', async () => {
    const response = await controller.banUser(
      request,
      admin as never,
      'target_1',
      { days: 30, reason: 'prompt abuse' },
    );

    expect(users.get('target_1')).toMatchObject({
      banReason: 'prompt abuse',
      banned: true,
    });
    expect(bannedBy).toEqual(['admin_1']);
    expect(JSON.stringify(response)).toContain('prompt abuse');
  });

  it('unbans, marks churned and reopens', async () => {
    await controller.banUser(request, admin as never, 'target_1', {
      reason: 'spam',
    });
    await controller.unbanUser(request, admin as never, 'target_1');
    expect(users.get('target_1')).toMatchObject({
      banReason: null,
      banned: false,
    });

    await controller.markUserChurned(request, admin as never, 'target_1');
    expect(users.get('target_1')?.churned).toBe(true);

    await controller.reopenUser(request, admin as never, 'target_1');
    expect(users.get('target_1')?.churned).toBe(false);
  });

  it('tells the admin how many subscriptions ended and which still bill', async () => {
    churnResult = {
      cancelledSubscriptions: 1,
      failedSubscriptions: ['sub_stripe_2'],
    };

    const response = await controller.markUserChurned(
      request,
      admin as never,
      'target_1',
    );

    expect(response.meta?.churn).toEqual({
      cancelledSubscriptions: 1,
      failedSubscriptions: ['sub_stripe_2'],
    });
  });
});

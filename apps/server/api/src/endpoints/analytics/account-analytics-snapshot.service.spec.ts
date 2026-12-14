import { CredentialPlatform } from '@genfeedai/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AccountAnalyticsSnapshotService,
  extractProfileCounts,
} from './account-analytics-snapshot.service';

describe('extractProfileCounts', () => {
  it('reads follower and subscriber aliases from provider payloads', () => {
    expect(
      extractProfileCounts({
        followersCount: 1200,
        subscriberCount: 80,
      }),
    ).toEqual({ followers: 1200, subscribers: 80 });
  });

  it('ignores non-numeric payload fields', () => {
    expect(extractProfileCounts({ followers: 'many' })).toEqual({});
  });
});

describe('AccountAnalyticsSnapshotService', () => {
  const prisma = {
    accountAnalyticsSnapshot: {
      createMany: vi.fn(),
      create: vi.fn().mockResolvedValue(undefined),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  };

  let service: AccountAnalyticsSnapshotService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new AccountAnalyticsSnapshotService(prisma as never);
  });

  it('creates a daily snapshot for the exact credential', async () => {
    await service.upsertDailySnapshot({
      brandId: 'brand-1',
      credentialId: 'cred-1',
      followers: 1500,
      organizationId: 'org-1',
      platform: CredentialPlatform.INSTAGRAM,
      subscribers: null,
    });

    expect(prisma.accountAnalyticsSnapshot.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          credentialId: 'cred-1',
          followers: 1500,
          organizationId: 'org-1',
          platform: 'INSTAGRAM',
        }),
      }),
    );
  });

  const input = {
    brandId: 'brand-1',
    credentialId: 'cred-1',
    followers: 1500,
    organizationId: 'org-1',
    platform: CredentialPlatform.INSTAGRAM,
  };

  it('keeps the first measured count when a later payload has no statistics', async () => {
    let row = { followers: 0, metricAvailability: { followers: 'observed' } };
    prisma.accountAnalyticsSnapshot.updateMany.mockImplementationOnce(
      async ({ data }) => {
        row = { ...row, ...data };
        return { count: 1 };
      },
    );
    await service.upsertDailySnapshot({ ...input, followers: undefined });
    expect(row).toEqual({
      followers: 0,
      metricAvailability: { followers: 'observed' },
    });
    prisma.accountAnalyticsSnapshot.updateMany
      .mockReset()
      .mockResolvedValue({ count: 0 });
  });
  it('updates the existing snapshot without creating a second row', async () => {
    prisma.accountAnalyticsSnapshot.updateMany.mockResolvedValueOnce({
      count: 1,
    });

    await service.upsertDailySnapshot({ ...input, subscribers: undefined });

    expect(prisma.accountAnalyticsSnapshot.create).not.toHaveBeenCalled();
    const { data } =
      prisma.accountAnalyticsSnapshot.updateMany.mock.calls[0]?.[0] ?? {};
    expect(data).toMatchObject({ followers: 1500 });
    expect(data).not.toHaveProperty('subscribers');
  });

  it('folds into the row a concurrent writer created first', async () => {
    prisma.accountAnalyticsSnapshot.create.mockRejectedValueOnce(
      Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }),
    );
    prisma.accountAnalyticsSnapshot.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });

    await expect(service.upsertDailySnapshot(input)).resolves.toBeUndefined();

    expect(prisma.accountAnalyticsSnapshot.updateMany).toHaveBeenCalledTimes(2);
  });

  it('keeps the error when the colliding row is outside the organization', async () => {
    const collision = Object.assign(new Error('Unique constraint failed'), {
      code: 'P2002',
    });
    prisma.accountAnalyticsSnapshot.create.mockRejectedValueOnce(collision);

    await expect(service.upsertDailySnapshot(input)).rejects.toBe(collision);
  });

  it('does not swallow other write failures', async () => {
    const failure = new Error('connection lost');
    prisma.accountAnalyticsSnapshot.create.mockRejectedValueOnce(failure);

    await expect(service.upsertDailySnapshot(input)).rejects.toBe(failure);
    expect(prisma.accountAnalyticsSnapshot.updateMany).toHaveBeenCalledTimes(1);
  });
});

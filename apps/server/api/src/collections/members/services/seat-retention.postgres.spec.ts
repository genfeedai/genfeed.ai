import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@genfeedai/prisma';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { SeatRetentionService } from './seat-retention.service';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !url.pathname.includes('test')
  )
    throw new Error('Requires disposable local test database');
}

describe.skipIf(!connectionString)('Cloud seat retention', () => {
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  });
  const organizationId = randomUUID();
  const brandId = randomUUID();
  const owner = randomUUID();
  const second = randomUUID();
  const admin = randomUUID();
  const id = randomUUID();
  const invalidated: string[] = [];
  const service = new SeatRetentionService(db, {
    invalidateAll: async (user) => {
      invalidated.push(user);
    },
  });
  const when = new Date(Date.now() + 3600000);
  const choice = {
    effectiveAt: when.toISOString(),
    memberIds: [second, admin],
  };
  beforeEach(() => {
    vi.stubEnv('GENFEED_CLOUD', '1');
  });
  beforeAll(async () => {
    for (const userId of [owner, second, admin])
      await db.user.create({ data: { id: userId, handle: userId } });
    await db.organization.create({
      data: {
        id: organizationId,
        label: organizationId,
        slug: organizationId,
        userId: owner,
      },
    });
    await db.organizationSetting.create({
      data: { organizationId, seatsLimit: 2, subscriptionTier: 'team' },
    });
    await db.brand.create({
      data: {
        id: brandId,
        label: brandId,
        slug: brandId,
        userId: owner,
        organizationId,
      },
    });
    for (const userId of [owner, second, admin]) {
      const key = userId === admin ? 'admin' : 'owner';
      const role = await db.role.upsert({
        where: { key },
        update: {},
        create: { key, label: key },
      });
      await db.member.create({
        data: {
          id: userId,
          userId,
          organizationId,
          roleId: role.id,
          currentBrandId: brandId,
        },
      });
    }
    await db.subscription.create({
      data: {
        id,
        organizationId,
        userId: owner,
        currentPeriodEnd: when,
        cancelAtPeriodEnd: true,
      },
    });
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await db.$disconnect();
  });
  it('rejects schedule reads and choices under a conflicting request tenant', async () => {
    await runWithTenantContext({ organizationId: randomUUID() }, async () => {
      await expect(
        service.scheduled(organizationId, owner),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        service.scheduled(organizationId, owner, choice),
      ).rejects.toMatchObject({ status: 403 });
    });
    const plan = await runWithTenantContext({ organizationId }, () =>
      service.scheduled(organizationId, owner),
    );
    expect(plan?.memberIds).toEqual([]);
  });
  it('rejects non-owners, cross-tenant choices and stale periods, and suspends only at cancellation', async () => {
    await expect(
      service.scheduled(organizationId, admin, choice),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.scheduled(randomUUID(), owner, choice),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.scheduled(organizationId, owner, {
        ...choice,
        memberIds: [owner, randomUUID()],
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      service.scheduled(organizationId, owner, {
        ...choice,
        effectiveAt: new Date(0).toISOString(),
      }),
    ).rejects.toMatchObject({ status: 409 });
    await service.scheduled(organizationId, owner, choice);
    expect((await service.scheduled(organizationId, owner))?.memberIds).toEqual(
      choice.memberIds,
    );
    await service.apply(organizationId, 'team');
    expect(
      await db.member.count({ where: { organizationId, isActive: true } }),
    ).toBe(3);
    await db.subscription.update({
      where: { id },
      data: { isDeleted: true, status: 'CANCELLED' },
    });
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(when);
      await service.apply(organizationId, 'free', id);
      await service.apply(organizationId, 'free', id);
    } finally {
      vi.useRealTimers();
    }
    expect(invalidated).toEqual([owner]);
    expect(
      await db.member.count({ where: { organizationId, isActive: true } }),
    ).toBe(2);
    expect(await db.member.findUnique({ where: { id: owner } })).toMatchObject({
      isActive: false,
      isDeleted: false,
    });
    await expect(
      service.scheduled(organizationId, owner),
    ).rejects.toMatchObject({ status: 403 });
    expect(
      await db.organizationSetting.findUnique({ where: { organizationId } }),
    ).toMatchObject({ seatsLimit: 2, subscriptionTier: 'free' });
  });
});

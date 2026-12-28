import { randomUUID } from 'node:crypto';
import { BrandRelocationService } from '@api/collections/brands/services/brand-relocation.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import {
  acceptanceDatabaseUrl,
  openAcceptanceDatabase,
  silentLogger,
} from '@api/collections/outliers/services/breakout-acceptance.world.fixture';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const runtime = vi.hoisted(() => ({ isCloud: true }));
vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => runtime.isCloud,
}));
vi.setConfig({ testTimeout: 60_000 });

const connectionString = acceptanceDatabaseUrl();

describe.skipIf(!connectionString)('brand limit (PostgreSQL)', () => {
  const { close, db, prisma } = openAcceptanceDatabase(connectionString ?? '');
  afterAll(close);

  const unused = undefined as never;
  const caches = {
    invalidate: async () => undefined,
    invalidateByTags: async () => undefined,
    invalidateForOrganization: async () => undefined,
  } as never;
  const relocation = new BrandRelocationService(
    prisma,
    silentLogger,
    caches,
    caches,
  );
  const service = new BrandsService(
    prisma,
    silentLogger,
    caches,
    caches,
    caches,
    relocation,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
  );

  let organizationId: string;
  let userId: string;

  async function seedOrganization(brandsLimit: number): Promise<string> {
    const organization = await db.organization.create({
      data: {
        billingAccount: { create: {} },
        label: 'Brand limit',
        settings: { create: { brandsLimit } },
        slug: `org-${randomUUID()}`,
        user: { connect: { id: userId } },
      },
    });
    return organization.id;
  }
  const seedBrand = (inOrganization: string, isDeleted = false) =>
    db.brand.create({
      data: {
        isDeleted,
        label: 'Seeded',
        organizationId: inOrganization,
        slug: `brand-${randomUUID()}`,
        userId,
      },
    });
  const newBrand = () =>
    ({
      label: 'New brand',
      organizationId,
      slug: `new-${randomUUID()}`,
      userId,
    }) as never;
  const create = () => service.create(newBrand());
  const countBrands = () =>
    db.brand.count({ where: { isDeleted: false, organizationId } });
  const refusal = (limit: number) => ({
    response: {
      code: 'PLAN_LIMIT_EXCEEDED',
      detail: `This organization is limited to ${limit} brand kits. Contact support to raise the limit.`,
      meta: { limit, resource: 'brands', upgradeTier: null },
    },
    status: 403,
  });

  beforeEach(async () => {
    runtime.isCloud = true;
    userId = `brand-limit-${randomUUID()}`;
    await db.user.create({ data: { handle: userId, id: userId } });
    organizationId = await seedOrganization(2);
  });

  it('refuses a brand over the limit, and counts no deleted brand', async () => {
    await seedBrand(organizationId, true);
    await create();
    await create();

    await expect(create()).rejects.toMatchObject(refusal(2));
    expect(await countBrands()).toBe(2);
  });

  it('gives the last place to one of several simultaneous requests', async () => {
    await seedBrand(organizationId);

    const outcomes = await Promise.allSettled([create(), create(), create()]);

    expect(
      outcomes.filter(({ status }) => status === 'fulfilled'),
    ).toHaveLength(1);
    expect(await countBrands()).toBe(2);
  });

  it('follows the unlimited plan at 0, for staff and on a self-hosted install', async () => {
    organizationId = await seedOrganization(0);
    await create();
    await create();
    await create();
    expect(await countBrands()).toBe(3);

    await db.organizationSetting.update({
      data: { brandsLimit: 1 },
      where: { organizationId },
    });
    await service.createAsStaff(newBrand());
    runtime.isCloud = false;
    await create();
    expect(await countBrands()).toBe(5);
  });
});

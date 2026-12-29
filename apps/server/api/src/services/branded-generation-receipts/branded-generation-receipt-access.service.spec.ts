import { BrandedGenerationReceiptAccessService } from '@api/services/branded-generation-receipts/branded-generation-receipt-access.service';
import { brandAccessFixture } from '@api/shared/testing/brand-access.fixture';
import { createMemberTables } from '@api/shared/testing/member-tables.fixture';
import type { Prisma } from '@genfeedai/prisma';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const actor = { organizationId: 'org', brandId: 'brand', actorId: 'user' };
const access = new BrandedGenerationReceiptAccessService(brandAccessFixture());

function world() {
  const members = createMemberTables({
    brandId: actor.brandId,
    organizationId: actor.organizationId,
    userId: actor.actorId,
  });
  return {
    ...members,
    assert: () =>
      access.assertBrand(
        actor,
        members.delegates as unknown as Prisma.TransactionClient,
      ),
  };
}

describe('current branded receipt access', () => {
  afterEach(() => vi.unstubAllEnvs());

  describe.each([
    ['hosted', 'true'],
    ['self-hosted', ''],
  ])('%s', (_name, isCloud) => {
    beforeEach(() => vi.stubEnv('GENFEED_CLOUD', isCloud));

    it.each(['owner', 'admin'])(
      'accepts a current %s without assignment',
      async (role) => {
        const { assert, assignOtherBrand, rows } = world();
        rows.member.roleId = role;
        assignOtherBrand();

        await expect(assert()).resolves.toEqual({ isOwnerOrAdmin: true });
      },
    );

    it('holds a member to the brands assigned to them', async () => {
      const { assert, assignOtherBrand } = world();
      await expect(assert()).resolves.toEqual({ isOwnerOrAdmin: false });

      assignOtherBrand();

      await expect(assert()).rejects.toThrow('receipt_access_denied');
    });

    it.each(['organization', 'brand', 'member'] as const)(
      'denies a deleted %s without foreign details',
      async (field) => {
        const { assert, rows } = world();
        rows[field].isDeleted = true;

        await expect(assert()).rejects.toThrow('receipt_access_denied');
      },
    );

    it('denies a member who is no longer active', async () => {
      const { assert, rows } = world();
      rows.member.isActive = false;

      await expect(assert()).rejects.toThrow('receipt_access_denied');
    });
  });

  it('lets a member without any brand in on a self-hosted installation only', async () => {
    const { assert, rows } = world();
    vi.stubEnv('GENFEED_CLOUD', '');
    // The brand stays, but nobody has it assigned.
    rows.brand.assignedTo = null;
    await expect(assert()).resolves.toEqual({ isOwnerOrAdmin: false });

    vi.stubEnv('GENFEED_CLOUD', 'true');

    await expect(assert()).rejects.toThrow('receipt_access_denied');
  });
});

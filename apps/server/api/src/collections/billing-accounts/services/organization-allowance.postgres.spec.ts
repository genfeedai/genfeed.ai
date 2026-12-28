import { randomUUID } from 'node:crypto';
import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import { PlanLimitExceededException } from '@api/exceptions/business-logic.exception';
import { BillingAccountMemberRole, MemberRole } from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated migrated database, never DATABASE_URL.
// Every run uses fresh ids and its rows are not cleaned up.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

describe.skipIf(!connectionString)(
  'The organization limit of a billing account on PostgreSQL',
  () => {
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
    });
    const service = new BillingAccountsService(
      asPrismaService(prisma),
      createMockLogger(),
    );
    const id = randomUUID();
    const organizationIds = ['home', 'a', 'b', 'c', 'd', 'e'].map(
      (name) => `${name}-${id}`,
    );
    const [home, ...candidates] = organizationIds;

    beforeAll(async () => {
      vi.stubEnv('GENFEED_CLOUD', '1');
      await prisma.user.create({ data: { handle: id, id } });
      const role = await prisma.role.upsert({
        create: { key: MemberRole.OWNER, label: 'Owner' },
        update: {},
        where: { key: MemberRole.OWNER },
      });
      for (const organizationId of organizationIds) {
        await prisma.organization.create({
          data: {
            id: organizationId,
            label: organizationId,
            slug: organizationId,
            userId: id,
          },
        });
        await prisma.brand.create({
          data: {
            id: organizationId,
            label: organizationId,
            organizationId,
            slug: organizationId,
            userId: id,
          },
        });
        await prisma.member.create({
          data: {
            currentBrandId: organizationId,
            organizationId,
            roleId: role.id,
            userId: id,
          },
        });
      }
      await prisma.organizationSetting.create({
        data: { organizationId: home, subscriptionTier: 'team' },
      });
      await prisma.subscription.create({
        data: {
          currentPeriodEnd: new Date(Date.now() + 86_400_000),
          organizationId: home,
          plan: 'monthly',
          userId: id,
        },
      });
      await prisma.billingAccount.create({ data: { id, label: id } });
      await prisma.billingAccountMember.create({
        data: {
          billingAccountId: id,
          role: BillingAccountMemberRole.OWNER,
          userId: id,
        },
      });
      await service.linkOrganization({
        actorUserId: id,
        billingAccountId: id,
        organizationId: home,
      });
    });

    afterAll(async () => {
      vi.unstubAllEnvs();
      await prisma.$disconnect();
    });

    it('holds when five organizations are linked at once', async () => {
      const results = await Promise.allSettled(
        candidates.map((organizationId) =>
          service.linkOrganization({
            actorUserId: id,
            billingAccountId: id,
            organizationId,
          }),
        ),
      );

      const refusals = results.flatMap((result) =>
        result.status === 'rejected' ? [result.reason] : [],
      );
      expect(refusals).toEqual([
        expect.any(PlanLimitExceededException),
        expect.any(PlanLimitExceededException),
      ]);
      expect(
        await prisma.billingAccountOrganization.count({
          where: { billingAccountId: id, isDeleted: false },
        }),
      ).toBe(4);
    });
  },
);

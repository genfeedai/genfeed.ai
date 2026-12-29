import { randomUUID } from 'node:crypto';
import { AgentSignupClaimService } from '@api/agent-auth/services/agent-signup-claim.service';
import type { BetterAuthService } from '@api/auth/better-auth/better-auth.service';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { BillingPayerService } from '@api/collections/billing-accounts/services/billing-payer.service';
import type { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { OnboardingCreditGrantsService } from '@api/collections/credits/services/onboarding-credit-grants.service';
import type { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import type { RolesService } from '@api/collections/roles/services/roles.service';
import type { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import { TransactionUtil } from '@api/helpers/utils/transaction/transaction.util';
import { MemberRole } from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.CREDIT_BALANCE_TEST_DATABASE_URL;

describe.skipIf(!connectionString)(
  'claiming an agent workspace (PostgreSQL)',
  () => {
    const client = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;
    const database = () => {
      if (!client) throw new Error('A test database URL is required');
      return client;
    };

    beforeEach(() => {
      vi.stubEnv('GENFEED_CLOUD', '1');
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    afterAll(async () => {
      await client?.$disconnect();
    });

    /** A paid workspace with one seat, held by its placeholder account. */
    async function paidWorkspace() {
      const prisma = database();
      const suffix = randomUUID();
      const payerEmail = `payer-${suffix}@example.com`;
      const placeholder = await prisma.user.create({
        data: { handle: `agent-${suffix}` },
      });
      const person = await prisma.user.create({
        data: {
          email: payerEmail,
          emailVerified: true,
          handle: `person-${suffix}`,
        },
      });
      const role = await prisma.role.upsert({
        create: { key: MemberRole.OWNER, label: 'Owner' },
        update: {},
        where: { key: MemberRole.OWNER },
      });
      const billing = await prisma.billingAccount.create({ data: {} });
      const organization = await prisma.organization.create({
        data: {
          billingAccountId: billing.id,
          label: 'Acme',
          slug: `acme-${suffix}`,
          userId: placeholder.id,
        },
      });
      const organizationId = organization.id;
      await prisma.organizationSetting.create({
        data: { organizationId, seatsLimit: 1 },
      });
      const brand = await prisma.brand.create({
        data: {
          label: 'Main',
          organizationId,
          slug: `main-${suffix}`,
          userId: placeholder.id,
        },
      });
      await prisma.member.create({
        data: {
          currentBrandId: brand.id,
          organizationId,
          roleId: role.id,
          userId: placeholder.id,
        },
      });
      await prisma.billingAccountMember.create({
        data: {
          billingAccountId: billing.id,
          role: 'OWNER',
          userId: placeholder.id,
        },
      });
      await prisma.post.create({
        data: {
          brandId: brand.id,
          description: 'Draft',
          organizationId,
          userId: placeholder.id,
        },
      });
      const checkoutSessionId = `cs_${suffix}`;
      const signup = await prisma.agentSignup.create({
        data: {
          checkoutSessionId,
          claimTokenHash: suffix,
          expiresAt: new Date(Date.now() + 60_000),
          ipHash: suffix,
          organizationId,
          paidAt: new Date(),
          payerEmail,
          userId: placeholder.id,
        },
      });
      const key = (name: string, metadata: Record<string, string>) =>
        prisma.apiKey.create({
          data: {
            key: `${name}-${suffix}`,
            label: name,
            metadata,
            organizationId,
            userId: placeholder.id,
          },
        });
      await key('agent', { agentSignupId: signup.id });
      await key('other', {});
      return {
        billingAccountId: billing.id,
        checkoutSessionId,
        organizationId,
        payerEmail,
        person,
        role,
        workspacePath: `/${organization.slug}/${brand.slug}`,
      };
    }

    function buildService(role: { id: string; key: string }) {
      const prisma = asPrismaService(database());
      const sent: string[] = [];
      const granted: string[] = [];
      const nothing = async () => undefined;
      const service = new AgentSignupClaimService(
        {
          invalidateForOrganization: nothing,
          invalidateForUser: nothing,
        } as unknown as AccessBootstrapCacheService,
        { invalidateVerificationCache: nothing } as unknown as ApiKeysService,
        {
          isEnabled: true,
          requestMagicLink: async ({ email }: { email: string }) => {
            sent.push(email);
          },
        } as unknown as BetterAuthService,
        asConfigService({ get: () => 'https://app.example.com' }),
        new OnboardingCreditGrantsService(
          new TransactionUtil(prisma, createMockLogger()),
          {} as OrganizationSettingsService,
          {
            addPromotionalCreditsInTransaction: async (input: {
              options: { idempotencyKey: string };
            }) => {
              granted.push(input.options.idempotencyKey);
              return { wasApplied: true };
            },
            publishCreditAddition: nothing,
          } as unknown as CreditsUtilsService,
        ),
        prisma,
        { findOne: async () => role } as unknown as RolesService,
      );
      return { granted, sent, service };
    }

    it('sends one sign-in link for simultaneous requests', async () => {
      const { checkoutSessionId, payerEmail, role } = await paidWorkspace();
      const { sent, service } = buildService(role);
      const claim = { checkout_session: checkoutSessionId };

      await Promise.all([1, 2, 3].map(() => service.sendLink(claim)));

      expect(sent).toEqual([payerEmail]);
      await expect(service.inspect(claim)).resolves.toMatchObject({
        status: 'ready',
        workspace_name: 'Acme',
      });
    });

    it('hands everything to the payer once, also for simultaneous claims', async () => {
      const prisma = database();
      const { role, ...workspace } = await paidWorkspace();
      const { billingAccountId, organizationId, person } = workspace;
      const { granted, service } = buildService(role);
      const user = { userId: person.id } as AuthenticatedUser;
      const claim = { checkout_session: workspace.checkoutSessionId };

      const results = await Promise.all(
        [1, 2, 3].map(() => service.complete(user, claim)),
      );

      expect(results).toEqual(
        [1, 2, 3].map(() => ({
          has_login_bonus: true,
          status: 'claimed',
          workspace_path: workspace.workspacePath,
        })),
      );
      expect(new Set(granted)).toEqual(
        new Set([`agent-signup-claim:${person.id}`]),
      );
      const where = { organizationId };
      const owner = { userId: person.id };
      await expect(
        prisma.organization.findUnique({ where: { id: organizationId } }),
      ).resolves.toMatchObject(owner);
      await expect(
        prisma.member.findMany({ where: { ...where, isDeleted: false } }),
      ).resolves.toMatchObject([{ ...owner, isActive: true, roleId: role.id }]);
      await expect(
        prisma.billingAccountMember.findMany({
          where: { billingAccountId, isDeleted: false },
        }),
      ).resolves.toMatchObject([{ ...owner, role: 'OWNER' }]);
      // From here on the person pays for the workspace, and manages its cards.
      const payer = new BillingPayerService(asPrismaService(prisma));
      await expect(
        payer.requirePayer({
          billingAccountId,
          organizationId,
          userId: person.id,
        }),
      ).resolves.toBeUndefined();
      await expect(
        payer.canAdminister(billingAccountId, person.id),
      ).resolves.toBe(true);
      await expect(prisma.brand.findMany({ where })).resolves.toMatchObject([
        owner,
      ]);
      await expect(prisma.post.findMany({ where })).resolves.toMatchObject([
        owner,
      ]);
      await expect(
        prisma.apiKey.findMany({ orderBy: { label: 'asc' }, where }),
      ).resolves.toMatchObject([
        { isRevoked: true, label: 'agent' },
        { isRevoked: false, label: 'other' },
      ]);
    });
  },
);

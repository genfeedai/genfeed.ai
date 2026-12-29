import 'reflect-metadata';

import { randomUUID } from 'node:crypto';
import type { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { MemberRole } from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { OAuthJwtBearerGrant } from '../dto/token-exchange.dto';
import {
  buildIssuerFixture,
  FIXTURE_CLIENT_ID,
  FIXTURE_ISSUER,
} from './enterprise-assertion.fixture';
import { EnterpriseAssertionVerifier } from './enterprise-assertion.verifier';
import type { OAuthClientService } from './oauth-client.service';
import { OAuthEnterpriseAuthService } from './oauth-enterprise-auth.service';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: CI provisions this fully migrated, disposable database for the
// *.postgres.spec.ts suites. Never DATABASE_URL, never a shared server.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !/test/i.test(url.pathname)
  ) {
    throw new Error(
      'Enterprise sign-in proof needs a disposable local database',
    );
  }
}

describe.skipIf(!connectionString)(
  'enterprise-managed sign-in against PostgreSQL',
  () => {
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
    });
    const suffix = randomUUID().slice(0, 8);
    const domain = `${suffix}.example`;
    const issuer = `${FIXTURE_ISSUER}/${suffix}`;
    const organizationId = `ema-org-${suffix}`;
    const brandId = `ema-brand-${suffix}`;
    const userIds: string[] = [];

    async function addMember(email: string): Promise<string> {
      const id = `ema-user-${userIds.length}-${suffix}`;
      userIds.push(id);
      await prisma.user.create({
        data: { email, emailVerified: true, handle: id, id },
      });
      const role = await prisma.role.upsert({
        create: { key: MemberRole.CREATOR, label: 'Creator' },
        update: {},
        where: { key: MemberRole.CREATOR },
      });
      if (userIds.length === 1) {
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
            id: brandId,
            label: brandId,
            organizationId,
            slug: brandId,
            userId: id,
          },
        });
        await prisma.mcpEnterpriseAuthConfig.create({
          data: { isEnabled: true, organizationId, trustedIssuer: issuer },
        });
      }
      await prisma.member.create({
        data: {
          currentBrandId: brandId,
          isActive: true,
          organizationId,
          roleId: role.id,
          userId: id,
        },
      });
      return id;
    }

    /** The user the service issues a key to for an asserted address. */
    async function signIn(email: string): Promise<unknown> {
      const fixture = await buildIssuerFixture();
      let signedInUserId: unknown;
      const service = new OAuthEnterpriseAuthService(
        {
          createWithKey: async (input: {
            expiresAt: string;
            userId: string;
          }) => {
            signedInUserId = input.userId;
            return {
              apiKey: { expiresAt: new Date(input.expiresAt) },
              plainKey: 'gf_test_enterprise',
            };
          },
        } as unknown as ApiKeysService,
        {
          requireClient: async () => ({
            clientName: 'Claude',
            grantTypes: ['urn:ietf:params:oauth:grant-type:jwt-bearer'],
          }),
        } as unknown as OAuthClientService,
        asConfigService({
          get: (key: string) =>
            ({
              GENFEEDAI_API_PUBLIC_URL: 'https://api.genfeed.ai',
              GENFEEDAI_MCP_PUBLIC_URL: 'https://mcp.genfeed.ai/mcp',
            })[key],
        }),
        createMockLogger(),
        asPrismaService(prisma),
        new EnterpriseAssertionVerifier(fixture.issuerKeys),
      );
      await service.exchange({
        assertion: await fixture.sign({
          claims: { email, iss: issuer },
        }),
        client_id: FIXTURE_CLIENT_ID,
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        resource: 'https://mcp.genfeed.ai/mcp',
      } as OAuthJwtBearerGrant);
      return signedInUserId;
    }

    let plain = '';
    let mixedCase = '';

    beforeAll(async () => {
      plain = await addMember(`aXb@${domain}`.toLowerCase());
      mixedCase = await addMember(`Robin.Case@${domain}`);
    });

    afterAll(async () => {
      await prisma.apiKey.deleteMany({ where: { organizationId } });
      await prisma.mcpEnterpriseAuthAssertion.deleteMany({ where: { issuer } });
      await prisma.mcpEnterpriseAuthConfig.deleteMany({
        where: { organizationId },
      });
      await prisma.member.deleteMany({ where: { organizationId } });
      await prisma.brand.deleteMany({ where: { organizationId } });
      await prisma.organization.deleteMany({ where: { id: organizationId } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      await prisma.$disconnect();
    });

    it.each([
      ['an underscore', 'a_b'],
      ['a percent sign', '%'],
    ])(
      'reads %s in an asserted address as that character',
      async (_name, local) => {
        await expect(signIn(`${local}@${domain}`)).rejects.toMatchObject({
          response: { error: 'invalid_grant' },
        });
      },
    );

    it('signs a member in whatever case the address is stored or asserted in', async () => {
      await expect(signIn(`AXB@${domain.toUpperCase()}`)).resolves.toBe(plain);
      await expect(signIn(`robin.case@${domain}`)).resolves.toBe(mixedCase);
    });

    it('signs in the member with exactly the asserted address when another one resembles it', async () => {
      const underscored = await addMember(`a_b@${domain}`);

      await expect(signIn(`A_B@${domain}`)).resolves.toBe(underscored);
    });
  },
);

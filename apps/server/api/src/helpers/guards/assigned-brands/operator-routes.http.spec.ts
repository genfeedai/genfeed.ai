/**
 * An operator of the platform works in a customer's organization without being
 * a member of it. The brand limit must leave those routes to the operator check.
 */

import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { AdminAccessGuard } from '@api/endpoints/admin/guards/admin-access.guard';
import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import { AdminOrganizationMembersController } from '@api/endpoints/admin/organization-members/organization-members.controller';
import { AdminOrganizationMembersService } from '@api/endpoints/admin/organization-members/organization-members.service';
import { AssignedBrandsGuard } from '@api/helpers/guards/assigned-brands/assigned-brands.guard';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';

vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => true,
}));

const CUSTOMER = testId('customer');
const operator = { isActive: true };

describe('operator routes over HTTP', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AdminOrganizationMembersController],
      providers: [
        AdminAccessGuard,
        BrandAccessService,
        { provide: APP_GUARD, useClass: AssignedBrandsGuard },
        {
          provide: AdminOrganizationMembersService,
          useValue: {
            listMembers: async (organizationId: string) => [
              { email: 'member@example.com', organizationId },
            ],
          },
        },
        { provide: IpWhitelistGuard, useValue: { canActivate: () => false } },
        { provide: LoggerService, useValue: createMockLogger() },
        {
          provide: PrismaService,
          useValue: asPrismaService({
            member: { findFirst: async () => null },
            organization: {
              findFirst: async () => ({
                apiKeys: [{ metadata: null, scopes: ['admin'] }],
                id: CUSTOMER,
              }),
            },
            user: {
              findFirst: async () =>
                operator.isActive ? { id: 'operator-1' } : null,
            },
          }),
        },
        { provide: SuperAdminGuard, useValue: { canActivate: () => false } },
      ],
    }).compile();
    app = module.createNestApplication();
    app.use((req: Request, _res: Response, next: NextFunction) => {
      Object.assign(req, {
        user: {
          apiKeyId: 'key-1',
          id: 'operator-1',
          isApiKey: true,
          isSuperAdmin: false,
          mcpAccessMode: 'admin',
          organizationId: 'platform',
          scopes: ['admin'],
          userId: 'operator-1',
        },
      });
      next();
    });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  const list = () =>
    request(app.getHttpServer()).get(
      `/admin/organizations/${CUSTOMER}/members`,
    );

  it("lets an operator read a customer's member list", async () => {
    operator.isActive = true;

    const response = await list().expect(200);

    expect(response.body.data).toEqual([
      { email: 'member@example.com', organizationId: CUSTOMER },
    ]);
  });

  it('refuses somebody who is no longer an operator', async () => {
    operator.isActive = false;

    const response = await list().expect(403);

    expect(response.body.message).toBe('Platform operator access required');
  });
});

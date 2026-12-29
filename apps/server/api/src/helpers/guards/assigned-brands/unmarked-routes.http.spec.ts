/**
 * Product routes carry no mark for the brand limit: the default guard alone
 * refuses a member no brand is assigned to and lets a member with one through.
 */

import { DailyCoachController } from '@api/analytics/daily-coach.controller';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { AdWatchedAdvertisersController } from '@api/collections/ad-watched-advertisers/controllers/ad-watched-advertisers.controller';
import { AgentCampaignsController } from '@api/collections/agent-campaigns/controllers/agent-campaigns.controller';
import { AgentPublishAuditsController } from '@api/collections/agent-publish-audits/controllers/agent-publish-audits.controller';
import { AgentStrategiesController } from '@api/collections/agent-strategies/controllers/agent-strategies.controller';
import { AssignedBrandsGuard } from '@api/helpers/guards/assigned-brands/assigned-brands.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { MarketplacePurchaseController } from '@api/marketplace-integration/marketplace-purchase.controller';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { MemberRole } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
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

const NO_BRAND = 'No brand is assigned to you';

const STRATEGY = `/agent-strategies/${testId('strategy')}`;

const PURCHASES = '/marketplace-purchases';

const assigned = { brands: [] as { id: string }[] };

describe('routes without a mark', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [
        AdWatchedAdvertisersController,
        AgentCampaignsController,
        AgentPublishAuditsController,
        AgentStrategiesController,
        DailyCoachController,
        MarketplacePurchaseController,
      ],
      providers: [
        BrandAccessService,
        { provide: APP_GUARD, useClass: AssignedBrandsGuard },
        {
          provide: PrismaService,
          useValue: asPrismaService({
            // No record of another brand is named in these requests.
            brand: { findFirst: async () => null },
            credential: { findFirst: async () => null },
            ingredient: { findFirst: async () => null },
            post: { findFirst: async () => null },
            member: {
              findFirst: async () => ({
                ...assigned,
                role: { key: MemberRole.CREATOR },
              }),
            },
          }),
        },
      ],
    })
      // The routes' own services: which answer they give is not under test.
      .useMocker(() => new Proxy({}, { get: serviceMember }))
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication();
    app.use((req: Request, _res: Response, next: NextFunction) => {
      Object.assign(req, {
        user: {
          brandId: '',
          id: 'user-1',
          organizationId: 'org-1',
          userId: 'user-1',
        },
      });
      next();
    });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  describe.each([
    ['get', '/ad-watched-advertisers', 200],
    ['get', '/agent-campaigns', 200],
    ['get', '/agent-publish-audits', 200],
    ['get', '/agent-strategies', 200],
    ['get', STRATEGY, 200],
    ['post', '/agent-strategies', 201],
    ['delete', STRATEGY, 200],
    ['get', '/analytics/daily-brief', 200],
    ['get', `${PURCHASES}/listing-1/access?organizationId=org-1`, 200],
    ['post', `${PURCHASES}/requests/request-1/cancel`, 201],
  ] as const)('%s %s', (method, path, status) => {
    const send = () => request(app.getHttpServer())[method](path);

    it('refuses a member without a brand', async () => {
      assigned.brands = [];

      const response = await send().expect(403);

      expect(response.body.message).toContain(NO_BRAND);
    });

    it('lets a member with a brand reach the route', async () => {
      assigned.brands = [{ id: 'brand-1' }];

      await send().expect(status);
    });
  });
});

/** Nest awaits providers and looks for hooks, so those stay undefined. */
function serviceMember(_target: object, name: string | symbol) {
  if (typeof name === 'symbol' || name === 'then' || /^on[A-Z]/.test(name))
    return undefined;
  return async () => ({
    brandId: 'brand-1',
    docs: [],
    id: 'record-1',
    organizationId: 'org-1',
    userId: 'user-1',
  });
}

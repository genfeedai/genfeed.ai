import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import { ProviderCreditAlertsModule } from '@api/services/integrations/_shared/provider-credit-alerts.module';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { type INestApplication, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { AdminEconomicsModule } from './economics.module';
import { EconomicsService } from './economics.service';
import { ProviderBalancesService } from './provider-balances.service';

@Module({})
class OfflineAlertsModule {}

describe('GET /admin/economics/provider-balances', () => {
  let app: INestApplication;
  const path = '/admin/economics/provider-balances';
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AdminEconomicsModule],
    })
      .overrideModule(ProviderCreditAlertsModule)
      .useModule(OfflineAlertsModule)
      .overrideProvider(PrismaService)
      .useValue({})
      .overrideProvider(EconomicsService)
      .useValue({})
      .overrideProvider(ProviderBalancesService)
      .useValue({
        getBalances: async (refresh: boolean) => ({
          providers: [{ name: 'Replicate', balance: null, refresh }],
        }),
      })
      .overrideProvider(IpWhitelistGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(IpWhitelistGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication();
    app.use((req: Request, _res: Response, next: NextFunction) => {
      const actor = req.headers.actor;
      Object.assign(req, {
        context: {
          isSuperAdmin: actor === 'superadmin' || actor === 'key',
          role: actor,
        },
        user: { isApiKey: actor === 'key', scopes: ['admin'] },
      });
      next();
    });
    await app.init();
  });
  afterAll(async () => app.close());
  it.each(['member', 'admin', 'key'])('refuses %s', async (actor) => {
    await request(app.getHttpServer())
      .get(path)
      .set('actor', actor)
      .expect(403);
  });
  it('accepts a superadmin session and returns a non-cacheable JSON:API resource', async () => {
    const result = await request(app.getHttpServer())
      .get(`${path}?refresh=true`)
      .set('actor', 'superadmin')
      .expect(200)
      .expect('Cache-Control', 'private, no-store');
    expect(result.body.data.attributes.providers).toEqual([
      { name: 'Replicate', balance: null, refresh: true },
    ]);
  });
});

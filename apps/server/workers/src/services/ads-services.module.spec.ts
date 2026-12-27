import { AdCreativeMappingsService } from '@api/collections/ad-creative-mappings/services/ad-creative-mappings.service';
import { AdPerformanceService } from '@api/collections/ad-performance/services/ad-performance.service';
import { MetaAdsService } from '@api/services/integrations/meta-ads/services/meta-ads.service';
import { LoggerService } from '@libs/logger/logger.service';
import { PrismaService } from '@libs/prisma/prisma.service';
import { HttpService } from '@nestjs/axios';
import { Test } from '@nestjs/testing';
import { AdsServicesModule } from '@workers/services/ads-services.module';

describe('AdsServicesModule', () => {
  it('composes every extracted ads service without API domain modules', async () => {
    const module = await Test.createTestingModule({
      imports: [AdsServicesModule],
    })
      .overrideProvider(HttpService)
      .useValue({})
      .overrideProvider(LoggerService)
      .useValue({ error: vi.fn(), log: vi.fn(), warn: vi.fn() })
      .overrideProvider(PrismaService)
      .useValue({})
      .compile();

    for (const service of [
      AdCreativeMappingsService,
      AdPerformanceService,
      MetaAdsService,
    ]) {
      expect(module.get(service)).toBeDefined();
    }
  });
});

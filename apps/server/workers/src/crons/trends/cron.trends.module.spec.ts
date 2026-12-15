vi.mock('@api/services/cache/cache.module', () => ({
  CacheModule: class CacheModule {},
}));

import { OrganizationModuleAccessModule } from '@api/common/organization-modules/organization-module-access.module';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { CronTrendsModule } from '@workers/crons/trends/cron.trends.module';

describe('CronTrendsModule', () => {
  it('can obtain the Discovery access check from its imported module', () => {
    const imports: unknown[] =
      Reflect.getMetadata(MODULE_METADATA.IMPORTS, CronTrendsModule) ?? [];
    const exports: unknown[] =
      Reflect.getMetadata(
        MODULE_METADATA.EXPORTS,
        OrganizationModuleAccessModule,
      ) ?? [];
    expect(imports).toContain(OrganizationModuleAccessModule);
    expect(exports).toContain(OrganizationModuleAccessService);
  });
});

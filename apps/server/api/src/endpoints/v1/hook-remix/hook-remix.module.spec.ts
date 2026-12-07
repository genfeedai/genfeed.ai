import { CreditsModule } from '@api/collections/credits/credits.module';
import { ModelsModule } from '@api/collections/models/models.module';
import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { HookRemixModule } from '@api/endpoints/v1/hook-remix/hook-remix.module';
import { HookRemixCreditsGuard } from '@api/endpoints/v1/hook-remix/hook-remix-credits.guard';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { ByokModule } from '@api/services/byok/byok.module';
import { describe, expect, it } from 'vitest';

/**
 * The credits guard and interceptor on the hook remix routes are resolved from
 * this module, so it must provide them and import what they depend on.
 */
describe('HookRemixModule credit wiring', () => {
  const providers = Reflect.getMetadata('providers', HookRemixModule);
  const imports = Reflect.getMetadata('imports', HookRemixModule);

  it.each([CreditsGuard, CreditsInterceptor, HookRemixCreditsGuard])(
    'provides %o',
    (provider) => {
      expect(providers).toContain(provider);
    },
  );

  it.each([CreditsModule, ModelsModule, PlatformSettingsModule, ByokModule])(
    'imports %o for the credits guard',
    (module) => {
      expect(imports).toContain(module);
    },
  );
});

import { CreditsModule } from '@api/collections/credits/credits.module';
import { IngredientsModule } from '@api/collections/ingredients/ingredients.module';
import { ModelsModule } from '@api/collections/models/models.module';
import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { HookRemixController } from '@api/endpoints/v1/hook-remix/hook-remix.controller';
import { HookRemixService } from '@api/endpoints/v1/hook-remix/hook-remix.service';
import { HookRemixCreditsGuard } from '@api/endpoints/v1/hook-remix/hook-remix-credits.guard';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { ByokModule } from '@api/services/byok/byok.module';
import { ConfigModule } from '@libs/config/config.module';
import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';

@Module({
  controllers: [HookRemixController],
  exports: [HookRemixService],
  imports: [
    ByokModule,
    ConfigModule,
    CreditsModule,
    HttpModule.register({
      maxRedirects: 5,
      timeout: 30000,
    }),
    IngredientsModule,
    ModelsModule,
    PlatformSettingsModule,
  ],
  providers: [
    CreditsGuard,
    CreditsInterceptor,
    HookRemixCreditsGuard,
    HookRemixService,
  ],
})
export class HookRemixModule {}

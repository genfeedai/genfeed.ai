import { ModelsModule } from '@api/collections/models/models.module';
import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { NotificationsModule } from '@api/services/notifications/notifications.module';
import { TypedDecisionsModule } from '@api/services/typed-decisions/typed-decisions.module';
import { forwardRef, Module } from '@nestjs/common';
import { ConfigModule } from '@workers/config/config.module';
import { CronProviderCatalogWatchersService } from '@workers/crons/provider-catalog-watcher/cron.provider-catalog-watchers.service';
import { ModelDiscoveryService } from '@workers/services/model-discovery.service';

@Module({
  exports: [CronProviderCatalogWatchersService],
  imports: [
    forwardRef(() => ModelsModule),
    NotificationsModule,
    ConfigModule,
    PlatformSettingsModule,
    TypedDecisionsModule,
  ],
  providers: [CronProviderCatalogWatchersService, ModelDiscoveryService],
})
export class CronProviderCatalogWatchersModule {}

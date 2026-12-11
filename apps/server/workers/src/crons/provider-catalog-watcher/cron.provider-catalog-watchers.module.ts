import { ModelsModule } from '@api/collections/models/models.module';
import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { NotificationsModule } from '@api/services/notifications/notifications.module';
import { TypedDecisionsModule } from '@api/services/typed-decisions/typed-decisions.module';
import { forwardRef, Module } from '@nestjs/common';
import { ConfigModule } from '@workers/config/config.module';
import { CronBeatApiModelWatcherService } from '@workers/crons/provider-catalog-watcher/cron.beatapi-model-watcher.service';
import { CronOpenRouterModelWatcherService } from '@workers/crons/provider-catalog-watcher/cron.openrouter-model-watcher.service';
import { ModelDiscoveryService } from '@workers/services/model-discovery.service';

@Module({
  exports: [CronBeatApiModelWatcherService, CronOpenRouterModelWatcherService],
  imports: [
    forwardRef(() => ModelsModule),
    NotificationsModule,
    ConfigModule,
    PlatformSettingsModule,
    TypedDecisionsModule,
  ],
  providers: [
    CronBeatApiModelWatcherService,
    CronOpenRouterModelWatcherService,
    ModelDiscoveryService,
  ],
})
export class CronProviderCatalogWatchersModule {}

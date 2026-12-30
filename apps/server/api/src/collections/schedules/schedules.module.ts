/**
 * Schedules Module
 * Posting windows, account spacing and channel capabilities. Releases are scheduled
 * through post-groups.
 */

import { CredentialsCoreModule } from '@api/collections/credentials/credentials-core.module';
import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { SchedulesController } from '@api/collections/schedules/controllers/schedules.controller';
import { PostSpacingService } from '@api/collections/schedules/services/post-spacing.service';
import { SchedulesService } from '@api/collections/schedules/services/schedules.service';
import { ConfigModule } from '@libs/config/config.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [SchedulesController],
  exports: [SchedulesService],
  imports: [CredentialsCoreModule, PlatformSettingsModule, ConfigModule],
  providers: [SchedulesService, PostSpacingService],
})
export class SchedulesModule {}

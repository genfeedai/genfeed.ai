/**
 * Library auto-sort (#13075): its own module so the ingredients module, which
 * many others import, does not take on credits and the LLM dispatcher.
 */

import { CreditsModule } from '@api/collections/credits/credits.module';
import { LibraryAutoSortController } from '@api/collections/library-auto-sort/controllers/library-auto-sort.controller';
import { LibraryAutoSortService } from '@api/collections/library-auto-sort/services/library-auto-sort.service';
import { MembersModule } from '@api/collections/members/members.module';
import { ModelsModule } from '@api/collections/models/models.module';
import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { ByokModule } from '@api/services/byok/byok.module';
import { LlmDispatcherModule } from '@api/services/integrations/llm/llm-dispatcher.module';
import { MediaUrlsModule } from '@api/services/media-urls/media-urls.module';
import { ConfigModule } from '@libs/config/config.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [LibraryAutoSortController],
  imports: [
    ByokModule,
    ConfigModule,
    CreditsModule,
    LlmDispatcherModule,
    MediaUrlsModule,
    MembersModule,
    ModelsModule,
    PlatformSettingsModule,
  ],
  providers: [CreditsGuard, CreditsInterceptor, LibraryAutoSortService],
})
export class LibraryAutoSortModule {}

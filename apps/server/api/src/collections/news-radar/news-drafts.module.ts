import { ApiKeysModule } from '@api/collections/api-keys/api-keys.module';
import { BrandsCoreModule } from '@api/collections/brands/brands-core.module';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { MembersModule } from '@api/collections/members/members.module';
import { ModelsModule } from '@api/collections/models/models.module';
import { NewsDraftsController } from '@api/collections/news-radar/controllers/news-drafts.controller';
import { NewsDraftService } from '@api/collections/news-radar/services/news-draft.service';
import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { PostGenerationModule } from '@api/collections/posts/post-generation.module';
import { PostsCoreModule } from '@api/collections/posts/posts-core.module';
import { OrganizationModuleAccessModule } from '@api/common/organization-modules/organization-module-access.module';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { AgentGenerationGatewayModule } from '@api/services/agent-generation-gateway/agent-generation-gateway.module';
import { ByokModule } from '@api/services/byok/byok.module';
import { CacheModule } from '@api/services/cache/cache.module';
import { TurboRunModule } from '@api/services/turbo-run/turbo-run.module';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { ConfigModule } from '@libs/config/config.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

/** Apart from the read module, so the agent can read news without the generators. */
@Module({
  controllers: [NewsDraftsController],
  imports: [
    AgentGenerationGatewayModule,
    ApiKeysModule,
    BrandsCoreModule,
    ByokModule,
    CacheModule,
    ConfigModule,
    CreditsModule,
    LoggerModule,
    MembersModule,
    ModelsModule,
    OrganizationModuleAccessModule,
    PlatformSettingsModule,
    PostGenerationModule,
    PostsCoreModule,
    PrismaModule,
    TurboRunModule,
  ],
  providers: [CreditsGuard, CreditsInterceptor, NewsDraftService],
})
export class NewsDraftsModule {}

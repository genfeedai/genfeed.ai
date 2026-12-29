import { BrandsCoreModule } from '@api/collections/brands/brands-core.module';
import { CredentialsCoreModule } from '@api/collections/credentials/credentials-core.module';
import { SocialSourceHistoryImportModule } from '@api/collections/social-sources/social-source-history-import.module';
import { SocialWarmupEnrollmentsModule } from '@api/collections/social-warmup-enrollments/social-warmup-enrollments.module';
import { DEFAULT_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import { SERVER_TOKENS } from '@api/server.dependencies';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { FileQueueModule } from '@api/services/files-microservice/queue/file-queue.module';
import { YoutubeController } from '@api/services/integrations/youtube/controllers/youtube.controller';
import { YoutubeAnalyticsService } from '@api/services/integrations/youtube/services/modules/youtube-analytics.service';
import { YoutubeAuthService } from '@api/services/integrations/youtube/services/modules/youtube-auth.service';
import { YoutubeCommentsService } from '@api/services/integrations/youtube/services/modules/youtube-comments.service';
import { YoutubeMetadataService } from '@api/services/integrations/youtube/services/modules/youtube-metadata.service';
import { YoutubePostsService } from '@api/services/integrations/youtube/services/modules/youtube-posts.service';
import { YoutubeUploadService } from '@api/services/integrations/youtube/services/modules/youtube-upload.service';
import { YoutubeService } from '@api/services/integrations/youtube/services/youtube.service';
import { YoutubeAuthorizedSignalsService } from '@api/services/integrations/youtube/services/youtube-authorized-signals.service';
import { MediaUrlsModule } from '@api/services/media-urls/media-urls.module';
import { createServiceModule } from '@api/shared/service-module.factory';
import { TagResolutionModule } from '@api/shared/services/tag-resolution/tag-resolution.module';
import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';

const YOUTUBE_UPLOADS_PROVIDER = {
  provide: SERVER_TOKENS.youtubeUploads,
  useExisting: YoutubeUploadService,
};

const BaseModule = createServiceModule(YoutubeService, {
  additionalImports: [
    MediaUrlsModule,
    FileQueueModule,
    FilesClientModule,
    TagResolutionModule,
    BrandsCoreModule,
    CredentialsCoreModule,
    HttpModule.register({ timeout: DEFAULT_HTTP_TIMEOUT_MS }),
  ],
  additionalProviders: [
    YoutubeAuthService,
    YoutubeMetadataService,
    YoutubeUploadService,
    YOUTUBE_UPLOADS_PROVIDER,
    YoutubeAnalyticsService,
    YoutubeCommentsService,
    YoutubePostsService,
  ],
});

@Module({
  controllers: [YoutubeController],
  exports: [
    ...(BaseModule.exports ?? []),
    YoutubeAuthorizedSignalsService,
    YoutubeMetadataService,
  ],
  imports: [
    ...(BaseModule.imports ?? []),
    SocialWarmupEnrollmentsModule,
    SocialSourceHistoryImportModule,
  ],
  providers: [...(BaseModule.providers ?? []), YoutubeAuthorizedSignalsService],
})
export class YoutubeModule {}

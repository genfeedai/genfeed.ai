import { CredentialsCoreModule } from '@api/collections/credentials/credentials-core.module';
import { BreakoutRemixOfferModule } from '@api/collections/outliers/breakout-remix-offer.module';
import { OutliersCoreModule } from '@api/collections/outliers/outliers-core.module';
import { SourcePostsController } from '@api/collections/source-posts/controllers/source-posts.controller';
import { SourcePostLibraryService } from '@api/collections/source-posts/services/source-post-library.service';
import { SourcePostsService } from '@api/collections/source-posts/services/source-posts.service';
import { AgentSourceIngestModule } from '@api/services/agent-source-ingest/agent-source-ingest.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [SourcePostsController],
  exports: [SourcePostsService, SourcePostLibraryService],
  imports: [
    OutliersCoreModule,
    CredentialsCoreModule,
    BreakoutRemixOfferModule,
    AgentSourceIngestModule,
  ],
  providers: [SourcePostsService, SourcePostLibraryService],
})
export class SourcePostsModule {}

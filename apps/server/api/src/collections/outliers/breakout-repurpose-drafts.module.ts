import { BreakoutRepurposeDraftsListener } from '@api/collections/outliers/listeners/breakout-repurpose-drafts.listener';
import { PostsModule } from '@api/collections/posts/posts.module';
import { SourcePostsModule } from '@api/collections/source-posts/source-posts.module';
import { ActivityRecordingModule } from '@api/services/activity-recording/activity-recording.module';
import { CacheModule } from '@api/services/cache/cache.module';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

/**
 * Opt-in breakout drafts (#13088). A leaf module: it listens for the winner event, so
 * nothing on the collection path imports it and no module cycle forms.
 */
@Module({
  imports: [
    ActivityRecordingModule,
    CacheModule,
    LoggerModule,
    PostsModule,
    PrismaModule,
    SourcePostsModule,
  ],
  providers: [BreakoutRepurposeDraftsListener],
})
export class BreakoutRepurposeDraftsModule {}

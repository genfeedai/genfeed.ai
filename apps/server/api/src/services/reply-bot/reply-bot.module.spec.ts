import { InstagramCommentDmQueueService } from '@api/services/reply-bot/instagram-comment-dm-queue.service';
import { ReplyBotModule } from '@api/services/reply-bot/reply-bot.module';
import { INSTAGRAM_COMMENT_DM_QUEUE } from '@genfeedai/contracts/queue';
import { getQueueToken } from '@nestjs/bullmq';
import { MODULE_METADATA } from '@nestjs/common/constants';

describe('ReplyBotModule', () => {
  it('should be defined', () => {
    expect(ReplyBotModule).toBeDefined();
  });

  it('provides the queue for held-back Instagram comments', () => {
    const imports: Array<{ exports?: unknown[] }> = Reflect.getMetadata(
      MODULE_METADATA.IMPORTS,
      ReplyBotModule,
    );
    const providers: unknown[] = Reflect.getMetadata(
      MODULE_METADATA.PROVIDERS,
      ReplyBotModule,
    );

    expect(imports.flatMap((module) => module.exports ?? [])).toContainEqual(
      expect.objectContaining({
        provide: getQueueToken(INSTAGRAM_COMMENT_DM_QUEUE),
      }),
    );
    expect(providers).toContain(InstagramCommentDmQueueService);
  });
});

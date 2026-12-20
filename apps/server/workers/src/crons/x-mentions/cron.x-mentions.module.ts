import { ReplyBotModule } from '@api/services/reply-bot/reply-bot.module';
import { Module } from '@nestjs/common';
import { CronXMentionSubscriptionService } from '@workers/crons/x-mentions/cron.x-mention-subscription.service';

@Module({
  exports: [CronXMentionSubscriptionService],
  imports: [ReplyBotModule],
  providers: [CronXMentionSubscriptionService],
})
export class CronXMentionsModule {}

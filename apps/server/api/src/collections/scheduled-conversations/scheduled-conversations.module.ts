import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { ScheduledConversationsController } from '@api/collections/scheduled-conversations/controllers/scheduled-conversations.controller';
import { ScheduledConversationsCoreModule } from '@api/collections/scheduled-conversations/scheduled-conversations-core.module';
import { Module } from '@nestjs/common';

/**
 * Scheduled agent conversations: the CRUD and Run now routes of the Automation
 * Scheduled page.
 */
@Module({
  controllers: [ScheduledConversationsController],
  imports: [BrandAccessModule, ScheduledConversationsCoreModule],
})
export class ScheduledConversationsModule {}

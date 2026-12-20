import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { AgentOrchestratorModule } from '@api/services/agent-orchestrator/agent-orchestrator.module';
import { BotAccountLinksModule } from '@api/services/bot-account-links/bot-account-links.module';
import { TwitterModule } from '@api/services/integrations/twitter/twitter.module';
import { ReplyBotModule } from '@api/services/reply-bot/reply-bot.module';
import { XMentionAgentService } from '@api/services/x-mention-agent/x-mention-agent.service';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

/** Turns a linked person's X mention into an agent thread (#13965). */
@Module({
  imports: [
    AgentOrchestratorModule,
    BotAccountLinksModule,
    LoggerModule,
    PlatformSettingsModule,
    PrismaModule,
    ReplyBotModule,
    TwitterModule,
  ],
  providers: [XMentionAgentService],
})
export class XMentionAgentModule {}

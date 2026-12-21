import { CredentialsCoreModule } from '@api/collections/credentials/credentials-core.module';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { AgentGenerationGatewayModule } from '@api/services/agent-generation-gateway/agent-generation-gateway.module';
import { AgentOrchestratorModule } from '@api/services/agent-orchestrator/agent-orchestrator.module';
import { AgentThreadingCoreModule } from '@api/services/agent-threading/agent-threading-core.module';
import { BotAccountLinksModule } from '@api/services/bot-account-links/bot-account-links.module';
import { BotCallbackModule } from '@api/services/bot-gateway/bot-callback.module';
import { BotGatewayController } from '@api/services/bot-gateway/bot-gateway.controller';
import { BotGatewayService } from '@api/services/bot-gateway/bot-gateway.service';
import { BotMediaGenerationDispatcherService } from '@api/services/bot-gateway/bot-media-generation-dispatcher.service';
import { BotChatService } from '@api/services/bot-gateway/chat/bot-chat.service';
import { BotChatAnswersService } from '@api/services/bot-gateway/chat/bot-chat-answers.service';
import { BotChatButtonsService } from '@api/services/bot-gateway/chat/bot-chat-buttons.service';
import { BotChatDeliveryService } from '@api/services/bot-gateway/chat/bot-chat-delivery.service';
import { BotChatThreadsService } from '@api/services/bot-gateway/chat/bot-chat-threads.service';
import { BotChatTransportsService } from '@api/services/bot-gateway/chat/bot-chat-transports.service';
import { TelegramChatTransport } from '@api/services/bot-gateway/chat/telegram-chat.transport';
import { BotGenerationService } from '@api/services/bot-gateway/services/bot-generation.service';
import { BOT_MEDIA_GENERATION_DISPATCHER } from '@api/services/bot-gateway/services/bot-media-generation-dispatcher.interface';
import { DiscordChatCommandsService } from '@api/services/bot-gateway/services/discord-chat-commands.service';
import { DiscordChatInteractionsService } from '@api/services/bot-gateway/services/discord-chat-interactions.service';
import { MessengerEventsService } from '@api/services/bot-gateway/services/messenger-events.service';
import { SlackChatEventsService } from '@api/services/bot-gateway/services/slack-chat-events.service';
import { TelegramGroupConnectService } from '@api/services/bot-gateway/services/telegram-group-connect.service';
import { CacheModule } from '@api/services/cache/cache.module';
import { DiscordBotApiModule } from '@api/services/integrations/discord/discord-bot-api.module';
import { TelegramBotApiModule } from '@api/services/integrations/telegram/telegram-bot-api.module';
import { TelegramGroupLinkModule } from '@api/services/integrations/telegram/telegram-group-link.module';
import { MediaUrlsModule } from '@api/services/media-urls/media-urls.module';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { ConfigModule } from '@libs/config/config.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [BotGatewayController],
  exports: [BotGatewayService, BotGenerationService, MessengerEventsService],
  imports: [
    ConfigModule,
    AgentGenerationGatewayModule,
    AgentOrchestratorModule,
    AgentThreadingCoreModule,
    BotAccountLinksModule,
    BotCallbackModule,
    CacheModule,
    CredentialsCoreModule,
    CreditsModule,
    DiscordBotApiModule,
    MediaUrlsModule,
    PrismaModule,
    TelegramBotApiModule,
    TelegramGroupLinkModule,
  ],
  providers: [
    BotChatAnswersService,
    BotChatButtonsService,
    BotChatDeliveryService,
    BotChatService,
    BotChatThreadsService,
    BotChatTransportsService,
    BotGatewayService,
    BotGenerationService,
    BotMediaGenerationDispatcherService,
    DiscordChatCommandsService,
    DiscordChatInteractionsService,
    MessengerEventsService,
    SlackChatEventsService,
    TelegramChatTransport,
    TelegramGroupConnectService,
    {
      provide: BOT_MEDIA_GENERATION_DISPATCHER,
      useExisting: BotMediaGenerationDispatcherService,
    },
  ],
})
export class BotGatewayModule {}

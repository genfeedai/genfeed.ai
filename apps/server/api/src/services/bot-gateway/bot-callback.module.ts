import { DEFAULT_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import { DiscordBotAdapter } from '@api/services/bot-gateway/adapters/discord-bot.adapter';
import { MessengerBotAdapter } from '@api/services/bot-gateway/adapters/messenger-bot.adapter';
import { SlackBotAdapter } from '@api/services/bot-gateway/adapters/slack-bot.adapter';
import { TelegramBotAdapter } from '@api/services/bot-gateway/adapters/telegram-bot.adapter';
import { WhatsappBotAdapter } from '@api/services/bot-gateway/adapters/whatsapp-bot.adapter';
import { DiscordChatTransport } from '@api/services/bot-gateway/chat/discord-chat.transport';
import { MessengerChatTransport } from '@api/services/bot-gateway/chat/messenger-chat.transport';
import { SlackChatTransport } from '@api/services/bot-gateway/chat/slack-chat.transport';
import { WhatsappChatTransport } from '@api/services/bot-gateway/chat/whatsapp-chat.transport';
import { BotCallbackContextService } from '@api/services/bot-gateway/services/bot-callback-context.service';
import { BotCallbackResponderService } from '@api/services/bot-gateway/services/bot-callback-responder.service';
import { BotPlatformAdapterRegistryService } from '@api/services/bot-gateway/services/bot-platform-adapter-registry.service';
import { CacheModule } from '@api/services/cache/cache.module';
import { DiscordBotApiModule } from '@api/services/integrations/discord/discord-bot-api.module';
import { MessengerBotApiModule } from '@api/services/integrations/facebook/messenger-bot-api.module';
import { SlackBotApiModule } from '@api/services/integrations/slack/slack-bot-api.module';
import { WhatsappApiModule } from '@api/services/integrations/whatsapp/whatsapp-api.module';
import { ConfigModule } from '@libs/config/config.module';
import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';

/**
 * Leaf slice of the bot gateway: the platform adapters, the Redis-backed
 * callback store, and the responder that answers a bot interaction once its
 * generation finishes. The webhook media path imports this instead of
 * `BotGatewayModule`, whose generation dispatcher reaches back into the
 * images/videos/musics modules. Nothing here may import a collection module.
 */
@Module({
  exports: [
    BotCallbackContextService,
    BotCallbackResponderService,
    BotPlatformAdapterRegistryService,
    DiscordBotAdapter,
    DiscordChatTransport,
    MessengerBotAdapter,
    MessengerChatTransport,
    SlackBotAdapter,
    SlackChatTransport,
    TelegramBotAdapter,
    WhatsappBotAdapter,
    WhatsappChatTransport,
  ],
  imports: [
    CacheModule,
    ConfigModule,
    DiscordBotApiModule,
    HttpModule.register({ timeout: DEFAULT_HTTP_TIMEOUT_MS }),
    MessengerBotApiModule,
    SlackBotApiModule,
    WhatsappApiModule,
  ],
  providers: [
    BotCallbackContextService,
    BotCallbackResponderService,
    BotPlatformAdapterRegistryService,
    DiscordBotAdapter,
    DiscordChatTransport,
    MessengerBotAdapter,
    MessengerChatTransport,
    SlackBotAdapter,
    SlackChatTransport,
    TelegramBotAdapter,
    WhatsappBotAdapter,
    WhatsappChatTransport,
  ],
})
export class BotCallbackModule {}

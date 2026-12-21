import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { BotAccountLinksController } from '@api/services/bot-account-links/bot-account-links.controller';
import { BotAccountLinksService } from '@api/services/bot-account-links/bot-account-links.service';
import { DiscordBotApiModule } from '@api/services/integrations/discord/discord-bot-api.module';
import { SlackBotApiModule } from '@api/services/integrations/slack/slack-bot-api.module';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { ConfigModule } from '@libs/config/config.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [BotAccountLinksController],
  exports: [BotAccountLinksService],
  imports: [
    BrandAccessModule,
    ConfigModule,
    DiscordBotApiModule,
    PlatformSettingsModule,
    PrismaModule,
    SlackBotApiModule,
  ],
  providers: [BotAccountLinksService],
})
export class BotAccountLinksModule {}

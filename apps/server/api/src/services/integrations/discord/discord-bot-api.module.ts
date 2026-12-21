import { DEFAULT_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import { DiscordBotApiService } from '@api/services/integrations/discord/services/discord-bot-api.service';
import { ConfigModule } from '@libs/config/config.module';
import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';

@Module({
  exports: [DiscordBotApiService],
  imports: [
    ConfigModule,
    HttpModule.register({ timeout: DEFAULT_HTTP_TIMEOUT_MS }),
  ],
  providers: [DiscordBotApiService],
})
export class DiscordBotApiModule {}

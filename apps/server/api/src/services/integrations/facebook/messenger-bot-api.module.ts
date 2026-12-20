import { DEFAULT_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import { MessengerBotApiService } from '@api/services/integrations/facebook/services/messenger-bot-api.service';
import { ConfigModule } from '@libs/config/config.module';
import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';

@Module({
  exports: [MessengerBotApiService],
  imports: [
    ConfigModule,
    HttpModule.register({ timeout: DEFAULT_HTTP_TIMEOUT_MS }),
  ],
  providers: [MessengerBotApiService],
})
export class MessengerBotApiModule {}

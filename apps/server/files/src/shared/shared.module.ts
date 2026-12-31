import { ConfigModule } from '@files/config/config.module';
import { FileRuntimeSettingsService } from '@files/services/runtime-settings/file-runtime-settings.service';
import { Global, Module } from '@nestjs/common';

@Global()
@Module({
  providers: [FileRuntimeSettingsService],
  exports: [FileRuntimeSettingsService, ConfigModule],
  imports: [ConfigModule],
})
export class SharedModule {}

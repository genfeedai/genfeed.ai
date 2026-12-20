import { AgentAuthController } from '@api/agent-auth/controllers/agent-auth.controller';
import { AgentAuthService } from '@api/agent-auth/services/agent-auth.service';
import { AgentSignupService } from '@api/agent-auth/services/agent-signup.service';
import { BetterAuthModule } from '@api/auth/better-auth/better-auth.module';
import { ApiKeysModule } from '@api/collections/api-keys/api-keys.module';
import { BrandsModule } from '@api/collections/brands/brands.module';
import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { UserSetupModule } from '@api/collections/users/user-setup.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [AgentAuthController],
  imports: [
    ApiKeysModule,
    BetterAuthModule,
    BrandsModule,
    PlatformSettingsModule,
    UserSetupModule,
  ],
  providers: [AgentAuthService, AgentSignupService],
})
export class AgentAuthModule {}

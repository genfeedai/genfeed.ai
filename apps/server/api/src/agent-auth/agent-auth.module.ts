import { AgentAuthController } from '@api/agent-auth/controllers/agent-auth.controller';
import { AgentAuthService } from '@api/agent-auth/services/agent-auth.service';
import { AgentSignupService } from '@api/agent-auth/services/agent-signup.service';
import { AgentSignupClaimService } from '@api/agent-auth/services/agent-signup-claim.service';
import { AgentSignupPaymentService } from '@api/agent-auth/services/agent-signup-payment.service';
import { BetterAuthModule } from '@api/auth/better-auth/better-auth.module';
import { ApiKeysModule } from '@api/collections/api-keys/api-keys.module';
import { BrandsModule } from '@api/collections/brands/brands.module';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { MembersModule } from '@api/collections/members/members.module';
import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { RolesModule } from '@api/collections/roles/roles.module';
import { UserSetupModule } from '@api/collections/users/user-setup.module';
import { CommonModule } from '@api/common/common.module';
import { StripeModule } from '@api/services/integrations/stripe/stripe.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [AgentAuthController],
  imports: [
    ApiKeysModule,
    BetterAuthModule,
    BrandsModule,
    CommonModule,
    CreditsModule,
    MembersModule,
    PlatformSettingsModule,
    RolesModule,
    StripeModule,
    UserSetupModule,
  ],
  providers: [
    AgentAuthService,
    AgentSignupClaimService,
    AgentSignupPaymentService,
    AgentSignupService,
  ],
})
export class AgentAuthModule {}

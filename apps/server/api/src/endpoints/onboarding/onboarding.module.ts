import { BrandsModule } from '@api/collections/brands/brands.module';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { MembersModule } from '@api/collections/members/members.module';
import { ModelsModule } from '@api/collections/models/models.module';
import { OrganizationSettingsModule } from '@api/collections/organization-settings/organization-settings.module';
import { OrganizationsModule } from '@api/collections/organizations/organizations.module';
import { PostGenerationModule } from '@api/collections/posts/post-generation.module';
import { RolesModule } from '@api/collections/roles/roles.module';
import { UserSetupModule } from '@api/collections/users/user-setup.module';
import { UsersModule } from '@api/collections/users/users.module';
import { CommonModule } from '@api/common/common.module';
import { OnboardingController } from '@api/endpoints/onboarding/onboarding.controller';
import { OnboardingService } from '@api/endpoints/onboarding/onboarding.service';
import { OnboardingDraftRunsService } from '@api/endpoints/onboarding/services/onboarding-draft-runs.service';
import { OnboardingFirstDraftsService } from '@api/endpoints/onboarding/services/onboarding-first-drafts.service';
import { OnboardingReadinessService } from '@api/endpoints/onboarding/services/onboarding-readiness.service';
import { OnboardingTextCreditsService } from '@api/endpoints/onboarding/services/onboarding-text-credits.service';
import { AgentGenerationGatewayModule } from '@api/services/agent-generation-gateway/agent-generation-gateway.module';
import { ServerFunnelCaptureModule } from '@api/services/analytics/server-funnel-capture.module';
import { SignupPrefillModule } from '@api/services/signup-prefill/signup-prefill.module';
import { TextTaskModelModule } from '@api/services/text-task-model/text-task-model.module';
import { ConfigModule } from '@libs/config/config.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [OnboardingController],
  exports: [OnboardingService],
  imports: [
    TextTaskModelModule,
    AgentGenerationGatewayModule,
    BrandsModule,
    CommonModule,
    ConfigModule,
    // The text drafts check the wallet and price the model before they run.
    CreditsModule,
    MembersModule,
    ModelsModule,
    OrganizationSettingsModule,
    OrganizationsModule,
    PostGenerationModule,
    RolesModule,
    ServerFunnelCaptureModule,
    SignupPrefillModule,
    UserSetupModule,
    UsersModule,
  ],
  providers: [
    OnboardingDraftRunsService,
    OnboardingFirstDraftsService,
    OnboardingReadinessService,
    OnboardingService,
    OnboardingTextCreditsService,
  ],
})
export class OnboardingModule {}

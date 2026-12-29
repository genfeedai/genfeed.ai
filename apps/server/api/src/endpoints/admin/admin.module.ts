import { AdminAnnouncementsModule } from '@api/endpoints/admin/announcements/announcements.module';
import { AdminBrokenVideosModule } from '@api/endpoints/admin/broken-videos/broken-videos.module';
import { AdminCommunityModule } from '@api/endpoints/admin/community/community.module';
import { AdminCreditHoldsModule } from '@api/endpoints/admin/credit-holds/credit-holds.module';
import { AdminCustomerInstancesModule } from '@api/endpoints/admin/customer-instances/admin-customer-instances.module';
import { AdminEconomicsModule } from '@api/endpoints/admin/economics/economics.module';
import { AdminEventOrdersModule } from '@api/endpoints/admin/event-orders/event-orders.module';
import { AdminFeaturedWorkflowsModule } from '@api/endpoints/admin/featured-workflows/featured-workflows.module';
import { AdminHarnessActivationModule } from '@api/endpoints/admin/harness/harness-activation.module';
import { AdminModelPricingModule } from '@api/endpoints/admin/model-pricing/model-pricing.module';
import { AdminOnboardingFunnelModule } from '@api/endpoints/admin/onboarding-funnel/onboarding-funnel.module';
import { AdminOperatorKeysModule } from '@api/endpoints/admin/operator-keys/operator-keys.module';
import { AdminOrganizationApiKeysModule } from '@api/endpoints/admin/organization-api-keys/organization-api-keys.module';
import { AdminOrganizationAppsReportModule } from '@api/endpoints/admin/organization-apps-report/organization-apps-report.module';
import { AdminOrganizationBrandsModule } from '@api/endpoints/admin/organization-brands/organization-brands.module';
import { AdminOrganizationCreditsModule } from '@api/endpoints/admin/organization-credits/organization-credits.module';
import { AdminOrganizationMembersModule } from '@api/endpoints/admin/organization-members/organization-members.module';
import { AdminOrganizationsReportModule } from '@api/endpoints/admin/organizations-report/organizations-report.module';
import { AdminOutlierLibraryModule } from '@api/endpoints/admin/outlier-library/outlier-library.module';
import { AdminOutputChecksModule } from '@api/endpoints/admin/output-checks/output-checks.module';
import { AdminOutputQualityModule } from '@api/endpoints/admin/output-quality/output-quality.module';
import { AdminPlatformSettingsModule } from '@api/endpoints/admin/platform-settings/platform-settings.module';
import { AdminPublishPipelineModule } from '@api/endpoints/admin/publish-pipeline/publish-pipeline.module';
import { AdminSeedsModule } from '@api/endpoints/admin/seeds/seeds.module';
import { AdminSkillSyncModule } from '@api/endpoints/admin/skill-sync/skill-sync.module';
import { AdminSystemBrandModule } from '@api/endpoints/admin/system-brand/system-brand.module';
import { AdminSystemEmailsModule } from '@api/endpoints/admin/system-emails/system-emails.module';
import { AdminSystemNotificationsModule } from '@api/endpoints/admin/system-notifications/system-notifications.module';
import { AdminUnitEconomicsModule } from '@api/endpoints/admin/unit-economics/unit-economics.module';
import { AdminWaitlistModule } from '@api/endpoints/admin/waitlist/waitlist.module';
import { AdminWarmupAccountsModule } from '@api/endpoints/admin/warmup-accounts/warmup-accounts.module';
import { AdminWorkflowSyncModule } from '@api/endpoints/admin/workflow-sync/workflow-sync.module';
import { AdminXCommentBackfillModule } from '@api/endpoints/admin/x-comment-backfill/x-comment-backfill.module';
import { Module } from '@nestjs/common';

@Module({
  imports: [
    AdminBrokenVideosModule,
    AdminCreditHoldsModule,
    AdminCustomerInstancesModule,
    AdminEconomicsModule,
    AdminEventOrdersModule,
    AdminModelPricingModule,
    AdminSystemNotificationsModule,
    AdminAnnouncementsModule,
    AdminWarmupAccountsModule,
    AdminWaitlistModule,
    AdminPlatformSettingsModule,
    AdminFeaturedWorkflowsModule,
    AdminCommunityModule,
    AdminHarnessActivationModule,
    AdminOnboardingFunnelModule,
    AdminSystemEmailsModule,
    AdminSeedsModule,
    AdminSkillSyncModule,
    AdminWorkflowSyncModule,
    AdminSystemBrandModule,
    AdminOperatorKeysModule,
    AdminOrganizationApiKeysModule,
    AdminOrganizationAppsReportModule,
    AdminOrganizationBrandsModule,
    AdminOrganizationCreditsModule,
    AdminOrganizationMembersModule,
    AdminOrganizationsReportModule,
    AdminOutlierLibraryModule,
    AdminOutputChecksModule,
    AdminOutputQualityModule,
    AdminPublishPipelineModule,
    AdminUnitEconomicsModule,
    AdminXCommentBackfillModule,
  ],
})
export class AdminModule {}

import { ArticlesModule } from '@api/collections/articles/articles.module';
import { BrandsCoreModule } from '@api/collections/brands/brands-core.module';
import { ContentPreviewsModule } from '@api/collections/content-previews/content-previews.module';
import { MembersModule } from '@api/collections/members/members.module';
import { WorkflowsCoreModule } from '@api/collections/workflows/workflows-core.module';
import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { ProfileClaimService } from '@api/endpoints/admin/warmup-accounts/profile-claim.service';
import { PublicPreviewsController } from '@api/endpoints/admin/warmup-accounts/public-previews.controller';
import { PublicProfileClaimController } from '@api/endpoints/admin/warmup-accounts/public-profile-claim.controller';
import { WarmupAccountsController } from '@api/endpoints/admin/warmup-accounts/warmup-accounts.controller';
import { AdminWarmupAccountsService } from '@api/endpoints/admin/warmup-accounts/warmup-accounts.service';
import { WarmupPreparationService } from '@api/endpoints/admin/warmup-accounts/warmup-preparation.service';
import { WarmupPreviewsService } from '@api/endpoints/admin/warmup-accounts/warmup-previews.service';
import { Module } from '@nestjs/common';

@Module({
  controllers: [
    WarmupAccountsController,
    PublicProfileClaimController,
    PublicPreviewsController,
  ],
  imports: [
    MembersModule,
    BrandsCoreModule,
    ArticlesModule,
    WorkflowsCoreModule,
    ContentPreviewsModule,
  ],
  providers: [
    WarmupPreparationService,
    AdminWarmupAccountsService,
    ProfileClaimService,
    WarmupPreviewsService,
    SuperAdminGuard,
  ],
})
export class AdminWarmupAccountsModule {}

import { CredentialsCoreModule } from '@api/collections/credentials/credentials-core.module';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { PostGroupsController } from '@api/collections/post-groups/controllers/post-groups.controller';
import { PostGroupBatchService } from '@api/collections/post-groups/services/post-group-batch.service';
import { PostGroupContractService } from '@api/collections/post-groups/services/post-group-contract.service';
import { PostGroupIdempotencyService } from '@api/collections/post-groups/services/post-group-idempotency.service';
import { PostGroupPersistenceService } from '@api/collections/post-groups/services/post-group-persistence.service';
import { PostGroupPolicyPreviewService } from '@api/collections/post-groups/services/post-group-policy-preview.service';
import { PostGroupReadinessService } from '@api/collections/post-groups/services/post-group-readiness.service';
import { PostGroupRecurrenceService } from '@api/collections/post-groups/services/post-group-recurrence.service';
import { PostGroupReopenService } from '@api/collections/post-groups/services/post-group-reopen.service';
import { PostGroupsService } from '@api/collections/post-groups/services/post-groups.service';
import { PostLifecycleModule } from '@api/collections/posts/post-lifecycle.module';
import { PublishApprovalsModule } from '@api/collections/publish-approvals/publish-approvals.module';
import { PublishingProviderSetupModule } from '@api/collections/publishing-setup/publishing-provider-setup.module';
import { XPostingBillingGate } from '@api/common/subscriptions/x-posting-billing-gate.service';
import { QueuesModule } from '@api/queues/core/queues.module';
import { BrandPublishPolicyModule } from '@api/services/brand-publish-policy/brand-publish-policy.module';
import { BrandPublishPolicyService } from '@api/services/brand-publish-policy/brand-publish-policy.service';
import { BrandedPublishHoldService } from '@api/services/branded-text-generation/branded-publish-hold.service';
import { MediaUrlsModule } from '@api/services/media-urls/media-urls.module';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { Module } from '@nestjs/common';

@Module({
  controllers: [PostGroupsController],
  // PostGroupPersistenceService is exported for the post-repurpose flow, which
  // creates draft channel targets and needs the shared group-status recalc.
  exports: [
    PostGroupBatchService,
    PostGroupPersistenceService,
    PostGroupsService,
  ],
  imports: [
    // The brand Policy a release is previewed against before an MCP confirmation.
    BrandPublishPolicyModule,
    QueuesModule,
    // Readiness derivation is shared with every read surface. This is a
    // downward edge into a leaf, so it stays a plain import.
    CredentialsCoreModule,
    // The X posting gate reads the wallet before a release is
    // queued, so a script is refused on the request, not after a 200.
    CreditsModule,
    // Signs the media links a batch reviewer opens.
    MediaUrlsModule,
    PostLifecycleModule,
    PublishApprovalsModule,
    PublishingProviderSetupModule,
  ],
  providers: [
    PostGroupBatchService,
    PostGroupContractService,
    PostGroupIdempotencyService,
    PostGroupPersistenceService,
    {
      inject: [PrismaService, BrandPublishPolicyService],
      provide: PostGroupPolicyPreviewService,
      useFactory: (
        prisma: PrismaService,
        brandPublishPolicy: BrandPublishPolicyService,
      ) =>
        new PostGroupPolicyPreviewService(
          prisma,
          new BrandedPublishHoldService(prisma, brandPublishPolicy),
        ),
    },
    PostGroupReadinessService,
    PostGroupReopenService,
    PostGroupsService,
    PostGroupRecurrenceService,
    XPostingBillingGate,
  ],
})
export class PostGroupsModule {}

import { CredentialsCoreModule } from '@api/collections/credentials/credentials-core.module';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { OrganizationSettingsModule } from '@api/collections/organization-settings/organization-settings.module';
import { ConnectedAccountDraftsListener } from '@api/collections/posts/listeners/connected-account-drafts.listener';
import { PostLifecycleModule } from '@api/collections/posts/post-lifecycle.module';
import { AnalyticsAggregationService } from '@api/collections/posts/services/analytics-aggregation.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { WhatWorkedService } from '@api/collections/posts/services/what-worked.service';
import { PublishApprovalsModule } from '@api/collections/publish-approvals/publish-approvals.module';
import { QueuesModule } from '@api/queues/core/queues.module';
import { Module } from '@nestjs/common';

/** Post persistence + aggregation. Generation HTTP stays on PostsModule. */
@Module({
  exports: [
    AnalyticsAggregationService,
    PostsService,
    PostLifecycleModule,
    WhatWorkedService,
  ],
  imports: [
    CredentialsCoreModule,
    CreditsModule,
    OrganizationSettingsModule,
    PostLifecycleModule,
    PublishApprovalsModule,
    QueuesModule,
  ],
  providers: [
    AnalyticsAggregationService,
    ConnectedAccountDraftsListener,
    PostsService,
    WhatWorkedService,
  ],
})
export class PostsCoreModule {}

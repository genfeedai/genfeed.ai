import { VideoGenerationModule } from '@api/collections/videos/video-generation.module';
/**
 * MCP Approvals Module
 * Deferred human-approval queue for mutating MCP tool calls.
 * A PENDING row is created for every write-action; a human resolves it
 * (APPROVED/DECLINED) before the action is executed.
 */

import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { ApiKeysModule } from '@api/collections/api-keys/api-keys.module';
import { IngredientsModule } from '@api/collections/ingredients/ingredients.module';
import { InternalMcpApprovalCardSessionsController } from '@api/collections/mcp-approvals/controllers/internal-mcp-approval-card-sessions.controller';
import { McpApprovalsController } from '@api/collections/mcp-approvals/controllers/mcp-approvals.controller';
import { McpApprovalCardSessionsService } from '@api/collections/mcp-approvals/services/mcp-approval-card-sessions.service';
import { McpApprovalPolicyService } from '@api/collections/mcp-approvals/services/mcp-approval-policy.service';
import { McpApprovalPricingService } from '@api/collections/mcp-approvals/services/mcp-approval-pricing.service';
import { McpApprovalsService } from '@api/collections/mcp-approvals/services/mcp-approvals.service';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { ActivityRecordingModule } from '@api/services/activity-recording/activity-recording.module';
import { ByokModule } from '@api/services/byok/byok.module';
import { RouterModule } from '@api/services/router/router.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [
    McpApprovalsController,
    InternalMcpApprovalCardSessionsController,
  ],
  exports: [
    McpApprovalsService,
    McpApprovalPricingService,
    McpApprovalPolicyService,
  ],
  imports: [
    ApiKeysModule,
    IngredientsModule,
    ActivityRecordingModule,
    BrandAccessModule,
    RouterModule,
    ByokModule,
    VideoGenerationModule,
  ],
  providers: [
    McpApprovalCardSessionsService,
    McpApprovalsService,
    McpApprovalPricingService,
    McpApprovalPolicyService,
    RolesGuard,
  ],
})
export class McpApprovalsModule {}

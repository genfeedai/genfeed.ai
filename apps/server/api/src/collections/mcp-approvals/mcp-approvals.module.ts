/**
 * MCP Approvals Module
 * Deferred human-approval queue for mutating MCP tool calls.
 * A PENDING row is created for every write-action; a human resolves it
 * (APPROVED/DECLINED) before the action is executed.
 */

import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { IngredientsModule } from '@api/collections/ingredients/ingredients.module';
import { McpApprovalsController } from '@api/collections/mcp-approvals/controllers/mcp-approvals.controller';
import { McpApprovalPolicyService } from '@api/collections/mcp-approvals/services/mcp-approval-policy.service';
import { McpApprovalPricingService } from '@api/collections/mcp-approvals/services/mcp-approval-pricing.service';
import { McpApprovalsService } from '@api/collections/mcp-approvals/services/mcp-approvals.service';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { ActivityRecordingModule } from '@api/services/activity-recording/activity-recording.module';
import { ByokModule } from '@api/services/byok/byok.module';
import { RouterModule } from '@api/services/router/router.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [McpApprovalsController],
  exports: [
    McpApprovalsService,
    McpApprovalPricingService,
    McpApprovalPolicyService,
  ],
  imports: [
    IngredientsModule,
    ActivityRecordingModule,
    BrandAccessModule,
    RouterModule,
    ByokModule,
  ],
  providers: [
    McpApprovalsService,
    McpApprovalPricingService,
    McpApprovalPolicyService,
    RolesGuard,
  ],
})
export class McpApprovalsModule {}

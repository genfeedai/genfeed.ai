import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { FeatureFlag } from '@api/feature-flag/feature-flag.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { assertApiKeyAgentToolBaselineAccess } from '@api/helpers/utils/auth/api-key-baseline-scope.util';
import { assertMcpAccessModeAllowsTool } from '@api/helpers/utils/auth/mcp-access-mode.util';
import { ExecuteAgentToolDto } from '@api/services/agent-orchestrator/dto/execute-agent-tool.dto';
import { AgentPublishApprovalService } from '@api/services/agent-orchestrator/tools/agent-publish-approval.service';
import { keyDefaultBrandId } from '@api/services/agent-orchestrator/tools/agent-tool-key-brand.util';
import { canStartPublishing, isCuratedActionName } from '@genfeedai/actions';
import {
  BadRequestException,
  Body,
  Controller,
  Param,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

@ApiTags('Agent Tools')
@FeatureFlag('agent')
@AssignedBrandsOnly('content')
@Controller('agent-tools')
export class AgentPublishApprovalController {
  constructor(private readonly publishApproval: AgentPublishApprovalService) {}

  /**
   * Whether this call would publish, now or on a schedule. The MCP server asks
   * before it runs such a tool, and queues the call for the person's approval
   * when it would.
   */
  @Post(':name/publish-approval')
  @ApiKeyReadAccess()
  @ApiOperation({
    summary: 'Check whether a tool call needs publishing approval',
  })
  async readPublishApproval(
    @Param('name') name: string,
    @Body() body: ExecuteAgentToolDto,
    @CurrentUser() user: User,
  ) {
    const parameters = body.parameters ?? {};
    assertMcpAccessModeAllowsTool(user, name, 'agent');
    assertApiKeyAgentToolBaselineAccess(user, name, parameters);
    if (!isCuratedActionName(name) || !canStartPublishing(name)) {
      throw new BadRequestException(`Tool ${name} starts no publishing`);
    }
    if (!user.organizationId) {
      throw new UnauthorizedException(
        'Invalid organization context. Please sign in again.',
      );
    }
    const requirement = await this.publishApproval.resolve(name, parameters, {
      // Where the call would act when its parameters name no brand.
      ...(user.allowedBrandIds ? { brandId: keyDefaultBrandId(user) } : {}),
      organizationId: user.organizationId,
    });
    return {
      // A run that publishes nothing needs no approval.
      requiresApproval:
        requirement !== null && requirement.run?.isPublishing !== false,
      // Null when the call would start no run; the tool then says why.
      ...(name === 'execute_workflow'
        ? {
            isRunDestructive: requirement?.run?.isDestructive ?? null,
            isRunOpenWorld: requirement?.run?.isOpenWorld ?? null,
            runEffect: requirement?.run?.effect ?? null,
          }
        : {}),
      workflowFingerprint: requirement?.workflowFingerprint,
    };
  }
}

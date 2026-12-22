import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { FeatureFlag } from '@api/feature-flag/feature-flag.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { assertApiKeyAgentToolBaselineAccess } from '@api/helpers/utils/auth/api-key-baseline-scope.util';
import { assertMcpAccessModeAllowsTool } from '@api/helpers/utils/auth/mcp-access-mode.util';
import { ExecuteAgentToolDto } from '@api/services/agent-orchestrator/dto/execute-agent-tool.dto';
import { AgentScheduleApprovalService } from '@api/services/agent-orchestrator/tools/agent-schedule-approval.service';
import {
  canStartPublishingSchedule,
  isCuratedActionName,
} from '@genfeedai/actions';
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
@Controller('agent-tools')
export class AgentScheduleApprovalController {
  constructor(
    private readonly scheduleApproval: AgentScheduleApprovalService,
  ) {}

  /**
   * Whether this call would put publishing on a schedule. The MCP server asks
   * before it runs a tool that writes a schedule, and queues the call for the
   * person's approval when it would.
   */
  @Post(':name/schedule-approval')
  @ApiKeyReadAccess()
  @ApiOperation({
    summary: 'Check whether a tool call needs schedule approval',
  })
  async readScheduleApproval(
    @Param('name') name: string,
    @Body() body: ExecuteAgentToolDto,
    @CurrentUser() user: User,
  ) {
    const parameters = body.parameters ?? {};
    assertMcpAccessModeAllowsTool(user, name, 'agent');
    assertApiKeyAgentToolBaselineAccess(user, name, parameters);
    if (!isCuratedActionName(name) || !canStartPublishingSchedule(name)) {
      throw new BadRequestException(`Tool ${name} starts no schedule`);
    }
    if (!user.organizationId) {
      throw new UnauthorizedException(
        'Invalid organization context. Please sign in again.',
      );
    }
    const requirement = await this.scheduleApproval.resolve(name, parameters, {
      organizationId: user.organizationId,
    });
    return {
      requiresApproval: requirement !== null,
      workflowFingerprint: requirement?.workflowFingerprint,
    };
  }
}

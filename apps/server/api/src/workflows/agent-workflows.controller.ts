import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { AgentWorkflowsService } from '@api/workflows/agent-workflows.service';
import { CreateAgentWorkflowDto } from '@api/workflows/dto/create-agent-workflow.dto';
import { PatchAgentWorkflowDto } from '@api/workflows/dto/patch-agent-workflow.dto';
import { ApiKeyScope } from '@genfeedai/contracts';
import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

@AutoSwagger()
@ApiTags('agent-workflows')
@ApiBearerAuth()
@OrganizationModule('automation')
@AssignedBrandsOnly('content')
@Controller('agent-workflows')
export class AgentWorkflowsController {
  constructor(private readonly agentWorkflowsService: AgentWorkflowsService) {}

  @Post()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({ summary: 'Create an agent workflow state machine' })
  async createWorkflow(
    @Body() dto: CreateAgentWorkflowDto,
    @CurrentUser() user: User,
  ) {
    return this.agentWorkflowsService.createWorkflow(
      user.userId ?? user.id,
      user.organizationId,
      dto,
    );
  }

  @TenantReadPolicy('selected')
  @Get(':workflowId')
  @ApiOperation({ summary: 'Get an agent workflow state machine' })
  async getWorkflow(
    @Param('workflowId') workflowId: string,
    @CurrentUser() user: User,
  ) {
    return this.agentWorkflowsService.getWorkflow(
      workflowId,
      resolveTenantReadScope(user).organizationId,
    );
  }

  @Patch(':workflowId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({
    summary: 'Apply an event to an agent workflow state machine',
  })
  async applyEvent(
    @Param('workflowId') workflowId: string,
    @Body() dto: PatchAgentWorkflowDto,
    @CurrentUser() user: User,
  ) {
    return {
      workflow: await this.agentWorkflowsService.applyEvent(
        workflowId,
        user.organizationId,
        dto,
      ),
    };
  }
}

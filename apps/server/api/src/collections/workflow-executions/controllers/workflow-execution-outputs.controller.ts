import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { buildReadableExecutionWhere } from '@api/collections/workflow-executions/services/workflow-execution-query.util';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import {
  BatchWorkflowResultsService,
  WORKFLOW_RUN_OUTPUT_CATEGORIES,
} from '@api/collections/workflows/services/batch-workflow-results.service';
import {
  listWorkflowRunOutputIngredients,
  type WorkflowRunOutputIngredient,
} from '@api/collections/workflows/utils/workflow-run-output-ingredient.util';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { Controller, Get, Param, Req, UseGuards } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';

/** What a run made, so its page can show and link the media itself. */
@ApiTags('Workflow Executions')
@ApiBearerAuth()
@OrganizationModule('automation')
@AssignedBrandsOnly('content')
@Controller('workflow-executions')
@UseGuards(RolesGuard)
export class WorkflowExecutionOutputsController {
  constructor(
    private readonly workflowExecutionsService: WorkflowExecutionsService,
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
  ) {}

  @TenantReadPolicy('selected')
  @Get(':id/outputs')
  @ApiOperation({ summary: 'Get the library assets a run made' })
  @ApiParam({ description: 'Execution ID', name: 'id' })
  @ApiResponse({ description: 'Assets, final output first', status: 200 })
  @ApiResponse({ description: 'Execution not found', status: 404 })
  async getOutputs(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<{ data: WorkflowRunOutputIngredient[] }> {
    const organizationId = resolveTenantReadScope(user).organizationId;
    // Same visibility rule as reading the execution itself.
    const execution = await this.workflowExecutionsService.findOneSelect(
      getIsSuperAdmin(user, req)
        ? { organizationId, isDeleted: false, id }
        : buildReadableExecutionWhere(
            organizationId,
            user.userId ?? user.id,
            id,
          ),
      { createdAt: true, id: true },
    );
    if (!execution) {
      throw new NotFoundException('Execution');
    }

    // A run over a list makes its media in one child run per item.
    const batch = await this.moduleRef
      .get(BatchWorkflowResultsService, { strict: false })
      .read(organizationId, id);
    return {
      data: await listWorkflowRunOutputIngredients(
        this.prisma,
        organizationId,
        execution,
        WORKFLOW_RUN_OUTPUT_CATEGORIES,
        batch?.items.flatMap((item) => item.outputAssetId ?? []),
      ),
    };
  }
}

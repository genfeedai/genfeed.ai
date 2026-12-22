import { runWithGenerationEntry } from '@api/action-origin/action-origin.context';
import { isYoutubeHiddenFromChatApps } from '@api/action-origin/youtube-app-only.policy';
import {
  CreateWorkflowExecutionDto,
  UpdateWorkflowExecutionDto,
} from '@api/collections/workflow-executions/dto/create-workflow-execution.dto';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { serializeVisibleRun } from '@api/collections/workflow-executions/utils/hidden-youtube-run.util';
import { WorkflowExecutorService } from '@api/collections/workflows/services/workflow-executor.service';
import { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { AdminApiKeyGuard } from '@api/helpers/guards/admin-api-key/admin-api-key.guard';
import { InternalCallers } from '@api/helpers/guards/admin-api-key/internal-callers.decorator';
import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import {
  GenerationEntryAttribution,
  GenerationEntryChannel,
} from '@genfeedai/contracts/interfaces/content/generation-entry.interface';
import { Public } from '@libs/decorators/public.decorator';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { Request } from 'express';

@Controller('internal/orgs/:orgId/workflow-executions')
@Public()
@UseGuards(AdminApiKeyGuard)
@InternalCallers('discord', 'slack', 'telegram')
export class InternalWorkflowExecutionsController {
  constructor(
    private readonly moduleRef: ModuleRef,
    private readonly workflowExecutionsService: WorkflowExecutionsService,
    private readonly workflowsService: WorkflowsService,
  ) {}

  private get workflowExecutorService(): WorkflowExecutorService {
    const service = this.moduleRef.get(WorkflowExecutorService, {
      strict: false,
    });
    if (!service) {
      throw new Error('WorkflowExecutorService is not available');
    }
    return service;
  }

  @Post()
  async create(
    @Req() req: Request,
    @Param('orgId') orgId: string,
    @Body() dto: CreateWorkflowExecutionDto,
  ) {
    const workflow = await this.workflowsService.findOne({
      id: dto.workflowId,
      organizationId: orgId,
    });

    // An ownerless system template cannot be executed through this route.
    const userId = workflow?.userId;

    if (!userId) {
      throw new NotFoundException('Workflow');
    }

    // A linked chat app is outside the Genfeed app: the run keeps that.
    const result = await runWithGenerationEntry(
      {
        attribution: GenerationEntryAttribution.SERVER_VERIFIED,
        channel: GenerationEntryChannel.CHAT_APP,
      },
      () =>
        this.workflowExecutorService.executeManualWorkflow(
          dto.workflowId,
          userId,
          orgId,
          dto.inputValues ?? {},
          dto.metadata,
          dto.trigger,
        ),
    );
    const execution = await this.workflowExecutionsService.findOne({
      id: result.executionId,
      organizationId: orgId,
    });

    return serializeVisibleRun(req, execution, isYoutubeHiddenFromChatApps());
  }

  @Get(':id')
  async findOne(
    @Req() req: Request,
    @Param('orgId') orgId: string,
    @Param('id') id: string,
  ) {
    const execution = await this.workflowExecutionsService.findOne({
      id: id,
      organizationId: orgId,
    });

    if (!execution) {
      throw new NotFoundException('Execution');
    }

    return serializeVisibleRun(req, execution, isYoutubeHiddenFromChatApps());
  }

  @Patch(':id')
  async update(
    @Req() req: Request,
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @Body() dto: UpdateWorkflowExecutionDto,
  ) {
    const execution = await this.workflowExecutionsService.findOneSelect(
      { id: id, organizationId: orgId },
      { id: true },
    );

    if (!execution) {
      throw new NotFoundException('Execution');
    }

    // Collapsed from the former `POST /:id/cancel` RPC route (#1354), kept in
    // lockstep with the public controller. Only cancellation is supported.
    if (dto.status !== WorkflowExecutionStatus.CANCELLED) {
      throw new BadRequestException(
        'Only cancellation (status: cancelled) is supported',
      );
    }

    const cancelled = await this.workflowExecutionsService.cancelExecution(
      id,
      orgId,
    );
    return serializeVisibleRun(req, cancelled, isYoutubeHiddenFromChatApps());
  }
}

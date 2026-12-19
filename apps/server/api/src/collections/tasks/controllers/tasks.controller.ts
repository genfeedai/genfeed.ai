import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { toWorkflowActor } from '@api/authorization/brand-access/workflow-actor.util';
import { resolveKnowledgeActor } from '@api/collections/contexts/utils/knowledge-actor.util';
import { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import { TaskCountersService } from '@api/collections/task-counters/services/task-counters.service';
import { CreateTaskDto } from '@api/collections/tasks/dto/create-task.dto';
import {
  CheckoutTaskDto,
  ReleaseTaskDto,
} from '@api/collections/tasks/dto/task-lease.dto';
import { TaskQueryDto } from '@api/collections/tasks/dto/task-query.dto';
import { UpdateTaskDto } from '@api/collections/tasks/dto/update-task.dto';
import { UpdateTaskOutputDto } from '@api/collections/tasks/dto/update-task-output.dto';
import { type TaskDocument } from '@api/collections/tasks/schemas/task.schema';
import { TaskReviewAccessService } from '@api/collections/tasks/services/task-review-access.service';
import { TasksService } from '@api/collections/tasks/services/tasks.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { API_KEY_CONTENT_GENERATION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { buildSearchWhere } from '@api/helpers/utils/search-where/search-where.util';
import { handleQuerySort } from '@api/helpers/utils/sort/sort.util';
import { scopedWhere } from '@api/index';
import { WorkspaceTaskWorkflowQueueService } from '@api/services/task-orchestration/workspace-task-workflow-queue.service';
import { BaseCRUDController } from '@api/shared/controllers/base-crud/base-crud.controller';
import { ApiKeyScope } from '@genfeedai/contracts';
import type {
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
  SortObject,
} from '@genfeedai/contracts/interfaces';
import { buildReviewInboxItemId } from '@genfeedai/contracts/interfaces';
import { TaskSerializer } from '@genfeedai/serializers';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { LoggerService } from '@libs/logger/logger.service';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Optional,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@ApiTags('Tasks')
@AutoSwagger()
@Controller('tasks')
export class TasksController extends BaseCRUDController<
  TaskDocument,
  CreateTaskDto,
  UpdateTaskDto,
  TaskQueryDto
> {
  constructor(
    public readonly loggerService: LoggerService,
    private readonly tasksService: TasksService,
    private readonly taskCountersService: TaskCountersService,
    private readonly organizationsService: OrganizationsService,
    private readonly taskReviewAccess: TaskReviewAccessService,
    private readonly moduleRef: ModuleRef,
    @Optional()
    private readonly workspaceTaskWorkflowQueue?: WorkspaceTaskWorkflowQueueService,
  ) {
    super(loggerService, tasksService, TaskSerializer, 'Task');
  }

  @Post()
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  override async create(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() createDto: CreateTaskDto,
  ): Promise<JsonApiSingleResponse> {
    const organizationId = user.organizationId;
    const brandId = createDto.brandId ?? user.brandId;

    const org = await this.organizationsService.findOneSelect(
      { id: organizationId },
      { prefix: true },
    );

    if (!org?.prefix) {
      throw new BadRequestException(
        'Organization must have a prefix set before creating tasks',
      );
    }

    const taskNumber =
      await this.taskCountersService.getNextNumber(organizationId);
    const identifier = `${org.prefix}-${taskNumber}`;
    const extended = createDto as CreateTaskDto & {
      elevenlabsVoiceId?: string;
      heygenAvatarId?: string;
      outputType?: string;
      platforms?: string[];
      request?: string;
      voiceId?: string;
      voiceProvider?: string;
    };

    const doc = await this.tasksService.create({
      ...createDto,
      brandId,
      identifier,
      organizationId: organizationId,
      taskNumber,
      userId: user.userId ?? user.id,
    } as CreateTaskDto & {
      brandId?: string;
      identifier: string;
      organizationId: string;
      taskNumber: number;
      userId: string;
    });

    const response = serializeSingle(request, TaskSerializer, doc);

    // Fire-and-forget: enqueue AI tasks for orchestration
    if (this.workspaceTaskWorkflowQueue && extended.request) {
      const taskId = (response.data as { id?: string })?.id;

      if (taskId) {
        this.tasksService
          .recordTaskEvent(taskId, organizationId, user.userId ?? user.id, {
            payload: {
              executionPathUsed: doc.executionPathUsed,
              outputType: doc.outputType,
              request: extended.request,
            },
            type: 'task_queued',
          })
          .catch((error: unknown) => {
            this.loggerService.error(
              'TasksController: Failed to publish queued task event',
              error,
            );
          });

        this.workspaceTaskWorkflowQueue
          .enqueue({
            brandId,
            elevenlabsVoiceId: extended.elevenlabsVoiceId,
            heygenAvatarId: extended.heygenAvatarId,
            avatarRef: extended.avatarRef,
            voiceRef: extended.voiceRef,
            organizationId,
            outputType: extended.outputType,
            platforms: extended.platforms,
            request: extended.request,
            taskId,
            userId: user.userId ?? user.id,
            voiceId: extended.voiceId,
            voiceProvider: extended.voiceProvider,
          })
          .catch((error: unknown) => {
            this.loggerService.error(
              'TasksController: Failed to enqueue task for orchestration',
              error,
            );
          });
      }
    }

    return response;
  }

  public override buildFindAllQuery(user: User, query: TaskQueryDto) {
    const match: Record<string, unknown> = {
      isDeleted: query.isDeleted ?? false,
      organizationId: user.organizationId,
    };

    // Optional brand filter from the request only. Omit for org-wide inbox
    // (all brands under the org). Session brand must not force a filter —
    // brand-less `/~/workspace/inbox` is intentionally cross-brand.
    if (query.brandId) {
      match.brandId = query.brandId;
    }

    const equalityFilters = {
      assigneeAgentId: query.assigneeAgentId,
      assigneeUserId: query.assigneeUserId,
      goalId: query.goalId,
      parentId: query.parentId,
      priority: query.priority,
      projectId: query.projectId,
      reviewState: query.reviewState,
      status: query.status,
    };
    for (const [key, value] of Object.entries(equalityFilters)) {
      if (value) {
        match[key] = value;
      }
    }

    Object.assign(
      match,
      buildSearchWhere(query.search, {
        columns: ['title', 'description', 'identifier'],
      }),
    );

    if (query.view === 'in_progress') {
      match.status = { in: ['backlog', 'in_progress'] };
    }

    if (query.view === 'inbox') {
      match.OR = [
        { reviewState: { in: ['pending_approval', 'changes_requested'] } },
        { status: { in: ['done', 'failed'] } },
      ];
    }

    // Numeric direction (1 = asc, -1 = desc), mapped to Prisma by the BaseService
    // normalizer; reviewState asc then updatedAt desc, as the legacy /inbox route.
    // The SortObject[] annotation stops TS widening the mixed-key array literal to
    // a union that would break the base buildFindAllQuery return type.
    const sort: SortObject | SortObject[] =
      query.view === 'inbox'
        ? [{ reviewState: 1 }, { updatedAt: -1 }]
        : query.view === 'in_progress'
          ? { updatedAt: -1 }
          : handleQuerySort(query.sort);

    return {
      orderBy: sort,
      where: match,
    };
  }

  public override canUserModifyEntity(
    user: User,
    entity: TaskDocument,
  ): boolean {
    // Both ids must exist: `undefined === undefined` granted write access.
    const userOrgId = user.organizationId;
    return Boolean(userOrgId) && entity.organizationId === userOrgId;
  }

  @TenantReadPolicy('selected')
  @Get('by-identifier/:identifier')
  async findByIdentifier(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('identifier') identifier: string,
  ) {
    const organization = resolveTenantReadScope(user).organizationId;
    const doc = await this.tasksService.findByIdentifier(
      identifier,
      organization,
    );
    if (!doc) {
      throw new NotFoundException('Task', identifier);
    }
    return serializeSingle(request, TaskSerializer, doc);
  }

  @TenantReadPolicy('selected')
  @Get(':id')
  override async findOne(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<JsonApiSingleResponse> {
    const organization = resolveTenantReadScope(user).organizationId;
    const doc = await this.tasksService.findOne(
      scopedWhere(organization, { id: id }),
    );

    if (!doc) {
      throw new NotFoundException('Task');
    }

    return serializeSingle(request, TaskSerializer, doc);
  }

  @TenantReadPolicy('selected')
  @Get(':id/children')
  async findChildren(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<JsonApiCollectionResponse> {
    const children = await this.tasksService.findChildren(
      id,
      resolveTenantReadScope(user).organizationId,
    );
    return serializeCollection(request, TaskSerializer, {
      docs: children,
      totalDocs: children.length,
    });
  }

  @Patch(':id')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  override async patch(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() updateDto: UpdateTaskDto,
  ): Promise<JsonApiSingleResponse> {
    if (updateDto.reviewState) {
      return this.applyReviewTransition(request, user, id, updateDto);
    }

    await this.taskReviewAccess.assertCanPatchTask(
      user,
      id,
      updateDto,
      getIsSuperAdmin(user, request),
    );

    const result = await super.patch(request, user, id, updateDto);

    if (updateDto.status === 'done' || updateDto.status === 'cancelled') {
      const task = await this.tasksService.findOneSelect(
        scopedWhere(user.organizationId, { id }),
        { parentId: true },
      );

      if (task?.parentId) {
        const parentId = task.parentId.toString();
        const allDone = await this.tasksService.areAllChildrenDone(
          parentId,
          user.organizationId,
        );

        if (allDone) {
          this.loggerService.log(
            `All children of task ${parentId} are complete — parent ready for review`,
          );
        }
      }
    }

    return result;
  }

  /** Review transition driven by `reviewState` on `PATCH /tasks/:id`; exclusive with other field updates. */
  private async applyReviewTransition(
    request: Request,
    user: User,
    id: string,
    updateDto: UpdateTaskDto,
  ): Promise<JsonApiSingleResponse> {
    const { reviewState, reason, ...rest } = updateDto;
    // Fields the request left out still arrive as own `undefined` properties.
    if (Object.values(rest).some((value) => value !== undefined)) {
      throw new BadRequestException(
        'A reviewState transition cannot be combined with other field updates.',
      );
    }

    const organization = user.organizationId;
    const userId = user.userId ?? user.id;
    await this.taskReviewAccess.assertCanDecideTask(user, id, reviewState);

    const task = await this.tasksService.findOneSelect(
      scopedWhere(organization, { id }),
      { config: true },
    );
    const config = task?.config;
    if (isRecord(config) && config.source === 'review-gate') {
      const { workflowId, workflowExecutionId: executionId, nodeId } = config;
      if (
        typeof workflowId !== 'string' ||
        typeof executionId !== 'string' ||
        typeof nodeId !== 'string'
      ) {
        throw new BadRequestException('Missing workflow review link.');
      }
      // The workflow notifier already depends on tasks. Resolve the inbox
      // lazily so task-only workers need no dependency on the execution graph.
      const { ReviewInboxService } = await import(
        '@api/collections/review-inbox/services/review-inbox.service'
      );
      const { ReviewInboxDecisionService } = await import(
        '@api/collections/review-inbox/services/review-inbox-decision.service'
      );
      const inbox = this.moduleRef.get(ReviewInboxService, { strict: false });
      const decisions = this.moduleRef.get(ReviewInboxDecisionService, {
        strict: false,
      });
      const access = await inbox.resolveViewerAccess(
        Object.assign(request, { user }),
        resolveTenantReadScope(user),
      );
      const approved = reviewState === 'approved';
      const result = await decisions.decide(
        user,
        access,
        {
          decision: approved ? 'approve' : 'reject',
          itemId: buildReviewInboxItemId({
            kind: 'workflow_review_gate',
            executionId,
            nodeId,
          }),
          reason,
        },
        { taskId: id, workflowId },
      );
      // The gate owns task closure. Never apply a second task transition.
      const closed = await this.tasksService.findOne(
        scopedWhere(organization, { id }),
      );
      if (
        result.status !== (approved ? 'approved' : 'rejected') ||
        closed?.reviewState !== (approved ? 'approved' : 'dismissed')
      ) {
        throw new ConflictException(
          'Workflow and task review states do not match. Refresh before continuing.',
        );
      }
      return serializeSingle(request, TaskSerializer, closed);
    }

    let doc: TaskDocument;
    switch (reviewState) {
      case 'approved':
        doc = await this.tasksService.approve(
          id,
          organization,
          userId,
          toWorkflowActor(resolveKnowledgeActor(user)),
        );
        break;
      case 'changes_requested':
        doc = await this.tasksService.requestChanges(
          id,
          organization,
          userId,
          reason ?? '',
          toWorkflowActor(resolveKnowledgeActor(user)),
        );
        break;
      case 'dismissed':
        doc = await this.tasksService.dismiss(
          id,
          organization,
          userId,
          reason,
          toWorkflowActor(resolveKnowledgeActor(user)),
        );
        break;
      default:
        throw new BadRequestException('Unsupported reviewState transition.');
    }

    return serializeSingle(request, TaskSerializer, doc);
  }

  /** Keep or un-keep a task output: `isKept: true` marks an approved keeper. */
  @Patch(':id/outputs/:outputId')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async setOutputKept(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Param('outputId') outputId: string,
    @Body() body: UpdateTaskOutputDto,
  ) {
    const organization = user.organizationId;
    const userId = user.userId ?? user.id;
    const doc = body.isKept
      ? await this.tasksService.keepOutput(
          id,
          outputId,
          organization,
          userId,
          toWorkflowActor(resolveKnowledgeActor(user)),
        )
      : await this.tasksService.unkeepOutput(id, outputId, organization);
    return serializeSingle(request, TaskSerializer, doc);
  }

  /** Trash (soft-delete) a task output. */
  @Delete(':id/outputs/:outputId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async trashOutput(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Param('outputId') outputId: string,
  ) {
    const organization = user.organizationId;
    const userId = user.userId ?? user.id;
    const doc = await this.tasksService.trashOutput(
      id,
      outputId,
      organization,
      userId,
      toWorkflowActor(resolveKnowledgeActor(user)),
    );
    return serializeSingle(request, TaskSerializer, doc);
  }

  @Post(':id/checkout')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @HttpCode(HttpStatus.OK)
  async checkout(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() body: CheckoutTaskDto,
  ) {
    if (!body.agentId || !body.runId) {
      throw new BadRequestException('agentId and runId are required');
    }

    const organization = user.organizationId;
    const doc = await this.tasksService.checkout(
      id,
      body.agentId,
      body.runId,
      organization,
    );

    if (!doc) {
      throw new ConflictException(
        'Task is already checked out by another agent',
      );
    }

    return serializeSingle(request, TaskSerializer, doc);
  }

  @Post(':id/release')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @HttpCode(HttpStatus.OK)
  async release(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() body: ReleaseTaskDto,
  ) {
    if (!body.agentId) {
      throw new BadRequestException('agentId is required');
    }

    const organization = user.organizationId;
    const doc = await this.tasksService.release(id, body.agentId, organization);
    return serializeSingle(request, TaskSerializer, doc);
  }
}

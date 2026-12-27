import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { buildAgentThreadActor } from '@api/collections/agent-threads/utils/agent-thread-actor.util';
import {
  resolveAgentThreadDatabaseUserId,
  resolveAgentThreadOrganizationId,
} from '@api/collections/agent-threads/utils/agent-thread-identity.util';
import { CreateTaskCommentDto } from '@api/collections/task-comments/dto/create-task-comment.dto';
import { TaskCommentsService } from '@api/collections/task-comments/services/task-comments.service';
import { UsersService } from '@api/collections/users/services/users.service';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { API_KEY_MCP_ACTION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { ApiKeyScope } from '@genfeedai/contracts';
import { TaskCommentSerializer } from '@genfeedai/serializers';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@ApiTags('Task Comments')
@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('tasks/:taskId/comments')
export class TaskCommentsController {
  constructor(
    private readonly taskCommentsService: TaskCommentsService,
    private readonly usersService: UsersService,
  ) {}

  @TenantReadPolicy('selected')
  @Get()
  async findAll(
    @Req() request: Request,
    @Param('taskId') taskId: string,
    @CurrentUser() user: User,
  ) {
    const organization = resolveTenantReadScope(user).organizationId;
    const docs = await this.taskCommentsService.findByTaskWithMentions(
      taskId,
      organization,
    );
    return serializeCollection(request, TaskCommentSerializer, {
      docs,
    });
  }

  @Post()
  @RequiredScopes(...API_KEY_MCP_ACTION_SCOPES)
  async create(
    @Req() request: Request,
    @Param('taskId') taskId: string,
    @CurrentUser() user: User,
    @Body() createDto: CreateTaskCommentDto,
  ) {
    const doc = await this.taskCommentsService.createForTask(
      buildAgentThreadActor(
        user,
        resolveAgentThreadOrganizationId(user),
        await resolveAgentThreadDatabaseUserId(user, this.usersService),
      ),
      taskId,
      createDto,
    );

    return serializeSingle(request, TaskCommentSerializer, doc);
  }

  @Delete(':commentId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async remove(
    @Param('commentId') commentId: string,
    @CurrentUser() user: User,
  ) {
    const organization = user.organizationId;
    const comment = await this.taskCommentsService.findOneSelect(
      { id: commentId, organizationId: organization },
      { id: true },
    );

    if (!comment) {
      return { deleted: false };
    }

    await this.taskCommentsService.patch(commentId, { isDeleted: true });
    return { deleted: true };
  }
}

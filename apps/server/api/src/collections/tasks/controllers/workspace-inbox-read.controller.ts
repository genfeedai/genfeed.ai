import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { WorkspaceInboxReadDto } from '@api/collections/tasks/dto/workspace-inbox-read.dto';
import { WorkspaceInboxReadService } from '@api/collections/tasks/services/workspace-inbox-read.service';
import { AnyMemberWrite } from '@api/helpers/decorators/roles/roles.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { ApiKeyScope } from '@genfeedai/contracts';
import { WorkspaceInboxReadSerializer } from '@genfeedai/serializers';
import { Body, Controller, Get, Patch, Query, Req } from '@nestjs/common';
import type { Request } from 'express';

@AnyMemberWrite()
@AssignedBrandsOnly('content')
@Controller('tasks/inbox')
export class WorkspaceInboxReadController {
  constructor(private readonly inbox: WorkspaceInboxReadService) {}

  @TenantReadPolicy('owner')
  @Get('read-state')
  async list(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Query('countOnly') countOnly?: string,
  ) {
    return serializeSingle(
      request,
      WorkspaceInboxReadSerializer,
      await this.inbox.list(user.organizationId, user.userId ?? user.id, {
        countOnly: countOnly === 'true',
      }),
    );
  }

  @Patch('read-state')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async read(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: WorkspaceInboxReadDto,
  ) {
    return serializeSingle(
      request,
      WorkspaceInboxReadSerializer,
      await this.inbox.markRead(
        user.organizationId,
        user.userId ?? user.id,
        body.reads,
      ),
    );
  }

  @Patch('read-all')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async readAll(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return serializeSingle(
      request,
      WorkspaceInboxReadSerializer,
      await this.inbox.markAllRead(user.organizationId, user.userId ?? user.id),
    );
  }
}

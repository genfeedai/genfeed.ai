import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { USER_DETAIL_POPULATE } from '@api/collections/users/controllers/users-search.helpers';
import { BanUserDto } from '@api/collections/users/dto/ban-user.dto';
import { UserStandingService } from '@api/collections/users/services/user-standing.service';
import { UsersService } from '@api/collections/users/services/users.service';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import {
  returnNotFound,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { ApiKeyScope } from '@genfeedai/contracts';
import { UserSerializer } from '@genfeedai/serializers';
import {
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  Param,
  Post,
  Req,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

/**
 * Operator actions for a user who left (churn) or who abuses the platform
 * (ban). Superadmin only, and every one answers with the refreshed user.
 */
@Controller('users')
@UseGuards(RolesGuard)
export class UsersStandingController {
  constructor(
    private readonly usersService: UsersService,
    private readonly userStandingService: UserStandingService,
  ) {}

  private assertSuperAdmin(request: Request, currentUser: User): void {
    if (!getIsSuperAdmin(currentUser, request)) throw new ForbiddenException();
  }

  private async respond(request: Request, userId: string) {
    const data = await this.usersService.findOne(
      { id: userId, isDeleted: false },
      USER_DETAIL_POPULATE,
    );
    return data
      ? serializeSingle(request, UserSerializer, data)
      : returnNotFound(this.constructor.name, userId);
  }

  @Post(':userId/ban')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(200)
  @SetMetadata('roles', ['superadmin'])
  async banUser(
    @Req() request: Request,
    @CurrentUser() currentUser: User,
    @Param('userId') userId: string,
    @Body() dto: BanUserDto,
  ) {
    this.assertSuperAdmin(request, currentUser);
    await this.userStandingService.ban(
      userId,
      dto,
      currentUser.userId ?? currentUser.id,
    );
    return this.respond(request, userId);
  }

  @Post(':userId/unban')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(200)
  @SetMetadata('roles', ['superadmin'])
  async unbanUser(
    @Req() request: Request,
    @CurrentUser() currentUser: User,
    @Param('userId') userId: string,
  ) {
    this.assertSuperAdmin(request, currentUser);
    await this.userStandingService.unban(userId);
    return this.respond(request, userId);
  }

  @Post(':userId/churn')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(200)
  @SetMetadata('roles', ['superadmin'])
  async markUserChurned(
    @Req() request: Request,
    @CurrentUser() currentUser: User,
    @Param('userId') userId: string,
  ) {
    this.assertSuperAdmin(request, currentUser);
    const churn = await this.userStandingService.markChurned(userId);
    const response = await this.respond(request, userId);
    return { ...response, meta: { ...response.meta, churn } };
  }

  @Post(':userId/reopen')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(200)
  @SetMetadata('roles', ['superadmin'])
  async reopenUser(
    @Req() request: Request,
    @CurrentUser() currentUser: User,
    @Param('userId') userId: string,
  ) {
    this.assertSuperAdmin(request, currentUser);
    await this.userStandingService.reopen(userId);
    return this.respond(request, userId);
  }
}

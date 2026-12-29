import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { UsersService } from '@api/collections/users/services/users.service';
import { AnyMemberWrite } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { ApiKeyScope } from '@genfeedai/contracts';
import {
  Controller,
  ForbiddenException,
  HttpCode,
  Post,
  UseGuards,
} from '@nestjs/common';

/** Only the signed-in person can ask for this: no API key or agent may. */
@WithoutBrandLimit('own-account')
@Controller('users/me/deletion-request')
@UseGuards(RolesGuard)
export class UsersAccountDeletionController {
  constructor(private readonly usersService: UsersService) {}

  @AnyMemberWrite()
  @Post()
  @HttpCode(202)
  @RequiredScopes(ApiKeyScope.ADMIN)
  async requestAccountDeletion(@CurrentUser() user: AuthenticatedUser) {
    if (user.isApiKey || user.apiKeyId || user.mcpAccessMode || !user.userId)
      throw new ForbiddenException();
    return this.usersService.requestAccountDeletion(user.userId);
  }
}

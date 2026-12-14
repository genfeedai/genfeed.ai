import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { MembersService } from '@api/collections/members/services/members.service';
import type { RoleEntity } from '@api/collections/roles/entities/role.entity';
import {
  ANY_MEMBER_WRITE_KEY,
  ROLES_KEY,
  SKIP_ROLES_KEY,
} from '@api/helpers/decorators/roles/roles.decorator';
import { API_KEY_ROUTE_ACCESS_KEY } from '@api/helpers/guards/api-key/api-key.guard';
import { recordRequestMembership } from '@api/helpers/guards/roles/request-membership.util';
import { resolveApiKeyEffectiveMemberRole } from '@api/helpers/utils/auth/api-key-role.util';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { PopulateBuilder } from '@api/shared/utils/populate/populate.util';
import { MemberRole } from '@genfeedai/contracts';
import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const READ_ONLY_ROLES: readonly MemberRole[] = [
  MemberRole.ANALYTICS,
  MemberRole.SUPPORT,
];

type ReadOnlyRoleRequest = Omit<Request, 'user'> & {
  user?: AuthenticatedUser;
};

/**
 * Global guard: analytics and support members are read-only. A write request
 * from one of them is refused unless the route declares its own roles (and so
 * goes through `RolesGuard`), opts out with `@SkipRoles()`, is declared
 * `@ApiKeyReadAccess()` (a POST that changes no data), or carries
 * `@AnyMemberWrite()` for a member's own state.
 *
 * Requests with no signed-in user or no organization (webhooks, public and
 * platform routes) are left to the other guards.
 */
@Injectable()
export class ReadOnlyRoleGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly membersService: MembersService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const request = context
      .switchToHttp()
      .getRequest<ReadOnlyRoleRequest | undefined>();
    const method = request?.method?.toUpperCase();
    if (!request || !method || !WRITE_METHODS.has(method)) {
      return true;
    }

    const handler = context.getHandler();
    const declaresRoles =
      (this.reflector.get<string[] | undefined>(ROLES_KEY, handler) ?? [])
        .length > 0;
    const skipsRoles =
      this.reflector.get<boolean | undefined>(SKIP_ROLES_KEY, handler) === true;
    const anyMemberWrite =
      this.reflector.getAllAndOverride<boolean | undefined>(
        ANY_MEMBER_WRITE_KEY,
        [handler, context.getClass()],
      ) === true;
    // `@ApiKeyReadAccess()` already declares a non-GET route that changes no
    // tenant data (a query, a validation, a quote).
    const readsOnly =
      this.reflector.get<string | undefined>(
        API_KEY_ROUTE_ACCESS_KEY,
        handler,
      ) === 'read';
    if (declaresRoles || skipsRoles || anyMemberWrite || readsOnly) {
      return true;
    }

    const user = request.user;
    const organizationId = user?.organizationId;
    const userId = user?.userId ?? user?.id;
    if (
      !user ||
      typeof organizationId !== 'string' ||
      organizationId.length === 0 ||
      typeof userId !== 'string' ||
      userId.length === 0 ||
      getIsSuperAdmin(user, request)
    ) {
      return true;
    }

    const member = await this.membersService.findOne(
      {
        isActive: true,
        isDeleted: false,
        organizationId,
        userId,
      },
      [PopulateBuilder.withFields('role', ['id', 'key', 'label'])],
    );
    recordRequestMembership(request, organizationId, userId, member);
    const roleKey = (member as (typeof member & { role?: RoleEntity }) | null)
      ?.role?.key as MemberRole | undefined;
    if (!roleKey) {
      return true;
    }

    const effectiveRole = resolveApiKeyEffectiveMemberRole(user, roleKey);
    if (READ_ONLY_ROLES.includes(effectiveRole)) {
      throw new HttpException(
        {
          detail: `The ${effectiveRole} role is read-only in this organization`,
          title: 'Roles - Forbidden',
        },
        HttpStatus.FORBIDDEN,
      );
    }

    return true;
  }
}

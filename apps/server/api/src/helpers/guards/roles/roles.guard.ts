import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { MembersService } from '@api/collections/members/services/members.service';
import { RoleEntity } from '@api/collections/roles/entities/role.entity';
import {
  ALLOW_TARGET_ORGANIZATION_MEMBERSHIP_KEY,
  API_KEY_ROLE_GRANT_KEY,
  ROLES_KEY,
  SKIP_ROLES_KEY,
} from '@api/helpers/decorators/roles/roles.decorator';
import { readRequestMembership } from '@api/helpers/guards/roles/request-membership.util';
import { resolveApiKeyEffectiveMemberRole } from '@api/helpers/utils/auth/api-key-role.util';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { isEntityId } from '@api/helpers/validation/entity-id.validator';
import { PopulateBuilder } from '@api/shared/utils/populate/populate.util';
import { type ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

export interface RolesGuardRequest extends Omit<Request, 'user'> {
  user?: User;
}

export interface AssertRolesOptions {
  /**
   * When true for a signed-in user (never an API key), check membership and
   * required roles against the explicit target `:organizationId` rather than
   * requiring it to equal `user.organizationId` (#12762).
   */
  allowTargetOrganizationMembership?: boolean;
  /**
   * Scope that lets an API key be checked on its issuer's live membership role
   * instead of the capped one. Set from `@ApiKeyRoleGrant()`.
   */
  apiKeyRoleGrant?: ApiKeyScope;
  /**
   * Accept the membership an earlier guard read for this request. Only the
   * guard adapter sets it: in-process callers can run long after the guards,
   * so they read again.
   */
  canReuseRequestMembership?: boolean;
  /** Explicit target organization id when checking inside a controller handler. */
  targetOrganizationId?: string;
}

@Injectable()
export class RolesGuard implements CanActivate {
  private readonly verifiedTargetScopes = new WeakMap<object, Set<string>>();

  constructor(
    private readonly reflector: Reflector,
    private readonly membersService: MembersService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredRoles = this.reflector.get<(string | MemberRole)[]>(
      ROLES_KEY,
      context.getHandler(),
    );
    const skipRoles =
      this.reflector.get<boolean>(SKIP_ROLES_KEY, context.getHandler()) ===
      true;
    const allowTargetOrganizationMembership =
      this.reflector.get<boolean>(
        ALLOW_TARGET_ORGANIZATION_MEMBERSHIP_KEY,
        context.getHandler(),
      ) === true;
    const apiKeyRoleGrant = this.reflector.get<ApiKeyScope | undefined>(
      API_KEY_ROLE_GRANT_KEY,
      context.getHandler(),
    );

    return this.assertRoles(
      context.switchToHttp().getRequest<RolesGuardRequest>(),
      requiredRoles,
      skipRoles,
      {
        allowTargetOrganizationMembership,
        apiKeyRoleGrant,
        canReuseRequestMembership: true,
      },
    );
  }

  /**
   * Explicit-input role check. Shared by the HTTP guard adapter above and by the
   * in-process agent generation gateway, which has no Reflector metadata.
   */
  async assertRoles(
    req: RolesGuardRequest,
    requiredRoles: (string | MemberRole)[] | undefined,
    skipRoles = false,
    options?: AssertRolesOptions,
  ): Promise<boolean> {
    const user = req.user;

    if (!user) {
      throw new HttpException(
        {
          detail: 'Token is incorrect',
          title: 'Roles - Forbidden',
        },
        HttpStatus.FORBIDDEN,
      );
    }

    // Authenticated discovery/catalog handlers can opt out when they must run
    // before an active organization is known. Those handlers own their data
    // scoping and still pass through the authentication check above.
    if (skipRoles) {
      return true;
    }

    // SUPERADMIN BYPASS: Platform-level superadmin has access to everything
    if (getIsSuperAdmin(user, req)) {
      return true;
    }

    if (requiredRoles?.length === 1 && requiredRoles[0] === 'superadmin') {
      throw new HttpException(
        {
          detail: 'Only platform superadmins can access this resource',
          title: 'Roles - Forbidden',
        },
        HttpStatus.FORBIDDEN,
      );
    }

    const orgLevelRoles = requiredRoles
      ? requiredRoles.filter(
          (role): role is MemberRole => role !== 'superadmin',
        )
      : [];

    const organizationId = this.extractOrganizationId(req, user, options);

    if (!organizationId) {
      // If no org context and no roles required, allow (e.g., platform-level endpoints)
      if (!requiredRoles || requiredRoles.length === 0) {
        return true;
      }

      throw new HttpException(
        {
          detail: 'Organization context is required',
          title: 'Roles - Forbidden',
        },
        HttpStatus.FORBIDDEN,
      );
    }

    const scopeKey = options?.allowTargetOrganizationMembership
      ? this.buildVerifiedScopeKey(organizationId, orgLevelRoles)
      : null;
    if (scopeKey && this.verifiedTargetScopes.get(req)?.has(scopeKey)) {
      return true;
    }

    const authenticatedUserId = user.userId ?? user.id;
    if (
      typeof authenticatedUserId !== 'string' ||
      authenticatedUserId.length === 0
    ) {
      throw new HttpException(
        {
          detail: 'User context is invalid',
          title: 'Roles - Forbidden',
        },
        HttpStatus.FORBIDDEN,
      );
    }

    // MEMBERSHIP CHECK: Verify user is an active member of the organization.
    const member = await this.findMembership(
      req,
      organizationId,
      authenticatedUserId,
      options,
    );

    if (!member) {
      throw new HttpException(
        {
          detail: `User is not a member of organization ${organizationId}`,
          title: 'Roles - Forbidden',
        },
        HttpStatus.FORBIDDEN,
      );
    }

    // If no specific org-level roles required, membership check is sufficient
    // This allows endpoints accessible to "any member" without listing all roles
    if (orgLevelRoles.length === 0) {
      this.recordVerifiedTargetScope(req, scopeKey);
      return true;
    }

    // ROLE CHECK: Verify user has one of the required organization-level roles
    // Role is populated, so check if it has the expected structure
    const role = (member as typeof member & { role?: RoleEntity }).role;
    const memberRole = role?.key as MemberRole | undefined;

    if (!memberRole) {
      throw new HttpException(
        {
          detail: 'Member role not found',
          title: 'Roles - Forbidden',
        },
        HttpStatus.FORBIDDEN,
      );
    }

    this.assertOrganizationRole(user, memberRole, orgLevelRoles, options);

    this.recordVerifiedTargetScope(req, scopeKey);
    return true;
  }

  /**
   * Refuse unless the member's role is one of the required ones. An API key is
   * checked on its capped role, or on the live role when it holds the scope the
   * handler grants or carries the person's own verified review answer.
   */
  private assertOrganizationRole(
    user: User,
    memberRole: MemberRole,
    orgLevelRoles: readonly MemberRole[],
    options?: AssertRolesOptions,
  ): void {
    const grantScope = options?.apiKeyRoleGrant;
    const hasRoleGrant =
      grantScope !== undefined && user.scopes?.includes(grantScope) === true;
    const effectiveRole =
      hasRoleGrant || user.isVerifiedReviewAnswer === true
        ? memberRole
        : resolveApiKeyEffectiveMemberRole(user, memberRole);
    const hasRequiredRole = orgLevelRoles.includes(effectiveRole);

    if (!hasRequiredRole) {
      // The person's role is enough and only the key's cap refused it.
      if (grantScope && orgLevelRoles.includes(memberRole)) {
        throw new HttpException(
          {
            detail: `This API key needs the ${grantScope} scope`,
            title: 'Roles - Forbidden',
          },
          HttpStatus.FORBIDDEN,
        );
      }

      throw new HttpException(
        {
          detail: `Required roles: ${orgLevelRoles.join(', ')}. Your role: ${effectiveRole}`,
          title: 'Roles - Forbidden',
        },
        HttpStatus.FORBIDDEN,
      );
    }
  }

  /**
   * The user's active membership of the organization, with its role.
   * Target-organization checks run inside that organization's tenant context
   * so a check triggered from a handler (after TenantContextInterceptor) still
   * matches the Prisma tenant guard without touching crossOrgUnsafe.
   */
  private async findMembership(
    req: RolesGuardRequest,
    organizationId: string,
    userId: string,
    options?: AssertRolesOptions,
  ) {
    const recorded = options?.canReuseRequestMembership
      ? readRequestMembership(req, organizationId, userId)
      : undefined;
    if (recorded !== undefined) {
      return recorded;
    }
    const findMember = () =>
      this.membersService.findOne(
        { isActive: true, isDeleted: false, organizationId, userId },
        [PopulateBuilder.withFields('role', ['id', 'key', 'label'])],
      );
    return options?.allowTargetOrganizationMembership
      ? runWithTenantContext({ organizationId }, findMember)
      : findMember();
  }

  private buildVerifiedScopeKey(
    organizationId: string,
    orgLevelRoles: readonly MemberRole[],
  ): string {
    return `${organizationId}:${[...orgLevelRoles].sort().join(',')}`;
  }

  private recordVerifiedTargetScope(
    req: RolesGuardRequest,
    scopeKey: string | null,
  ): void {
    if (!scopeKey) {
      return;
    }
    let scopes = this.verifiedTargetScopes.get(req);
    if (!scopes) {
      scopes = new Set();
      this.verifiedTargetScopes.set(req, scopes);
    }
    scopes.add(scopeKey);
  }

  /**
   * Extract organization ID from request context
   * Priority: user > consistent explicit organizationId param/body
   *
   * IMPORTANT: Only looks for :organizationId param specifically.
   * Generic :id params (brandId, postId, etc.) should NOT be treated as org IDs.
   *
   * Explicit values that conflict with the session's organization are rejected
   * (403), not silently overridden; multi-org users must switch their active
   * organization first, except on routes decorated with
   * `@AllowTargetOrganizationMembership()` for signed-in users (#12762).
   */
  private extractOrganizationId(
    req: RolesGuardRequest,
    user: AuthenticatedUser,
    options?: AssertRolesOptions,
  ): string | null {
    const metadataOrganization = this.normalizeOrganizationId(
      user.organizationId,
    );
    const explicitOrganizationValues =
      this.extractExplicitOrganizationValues(req);

    if (options?.allowTargetOrganizationMembership && !user.isApiKey) {
      const explicitTarget =
        this.normalizeOrganizationId(options.targetOrganizationId) ??
        this.normalizeOrganizationId(
          (req.params as unknown as Record<string, unknown> | undefined)
            ?.organizationId,
        );
      if (explicitTarget) {
        this.assertExplicitOrganizationMatchesContext(
          explicitOrganizationValues,
          explicitTarget,
        );
        return explicitTarget;
      }
    }

    if (metadataOrganization) {
      this.assertExplicitOrganizationMatchesContext(
        explicitOrganizationValues,
        metadataOrganization,
      );
      return metadataOrganization;
    }

    return this.resolveFirstExplicitOrganizationId(explicitOrganizationValues);
  }

  private extractExplicitOrganizationValues(req: RolesGuardRequest): unknown[] {
    const params = (req.params as unknown as Record<string, unknown>) ?? {};
    const body = req.body as Record<string, unknown> | undefined;

    return [
      params.organizationId,
      params.orgId,
      this.normalizeOrganizationId(body?.organization),
      body?.organizationId,
      body?.orgId,
    ].filter((value) => value !== undefined && value !== null && value !== '');
  }

  private resolveFirstExplicitOrganizationId(
    explicitOrganizationValues: unknown[],
  ): string | null {
    if (explicitOrganizationValues.length === 0) {
      return null;
    }

    return this.normalizeOrganizationId(explicitOrganizationValues[0]);
  }

  private assertExplicitOrganizationMatchesContext(
    explicitOrganizationValues: unknown[],
    metadataOrganization: string,
  ): void {
    for (const explicitOrganizationValue of explicitOrganizationValues) {
      if (
        this.normalizeOrganizationId(explicitOrganizationValue) !==
        metadataOrganization
      ) {
        throw new HttpException(
          {
            detail: 'Organization context does not match authenticated session',
            title: 'Roles - Forbidden',
          },
          HttpStatus.FORBIDDEN,
        );
      }
    }
  }

  private normalizeOrganizationId(value: unknown): string | null {
    if (typeof value !== 'string') {
      return null;
    }

    const organizationId = value.trim();
    return isEntityId(organizationId) ? organizationId : null;
  }
}

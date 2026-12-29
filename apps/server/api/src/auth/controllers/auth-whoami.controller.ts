import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { MembersService } from '@api/collections/members/services/members.service';
import type { IRequestContext } from '@api/common/interfaces/request-context.interface';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { McpOperatorAccess } from '@api/endpoints/admin/guards/mcp-operator-access.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { McpIdentity } from '@api/helpers/guards/api-key/mcp-identity.decorator';
import { UnclaimedAgentAccess } from '@api/helpers/guards/api-key/unclaimed-agent-access.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { PopulateBuilder } from '@api/shared/utils/populate/populate.util';
import { hasExplicitApiKeyAdminScope, MemberRole } from '@genfeedai/contracts';
import type { Member } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Controller, Get, Req } from '@nestjs/common';

type AuthWhoamiUser = Partial<AuthenticatedUser> & {
  email?: string;
};

type AuthWhoamiRequest = {
  context?: IRequestContext;
  user?: AuthWhoamiUser;
};

/**
 * Auth controller for identity introspection.
 * Works with both Better Auth JWT and API key authentication.
 *
 * GET /auth/whoami — returns the authenticated user/org context.
 */
@WithoutBrandLimit('own-account')
@Controller('auth')
export class AuthWhoamiController {
  constructor(
    private readonly membersService: MembersService,
    private readonly logger: LoggerService,
    private readonly modules: OrganizationModuleAccessService,
  ) {}

  // The MCP server resolves every bearer token here, an operator key included.
  @McpIdentity()
  @McpOperatorAccess()
  @UnclaimedAgentAccess()
  @TenantReadPolicy('owner')
  @Get('whoami')
  @ApiKeyReadAccess()
  async whoami(@Req() req: AuthWhoamiRequest) {
    const user = req.user;
    const context = req.context;
    const contextUserId = context?.userId ?? user?.userId ?? user?.id;
    const contextOrganizationId =
      context?.organizationId ?? user?.organizationId;
    // `users.id` is opaque: production keeps legacy Better Auth base62 IDs
    // beside UUIDs, so any non-empty ID is the canonical user reference.
    const databaseUserId =
      typeof contextUserId === 'string' ? contextUserId : '';
    const authUserId = user?.id || '';

    const isApiKey = user?.isApiKey === true;
    const scopes = Array.isArray(user?.scopes) ? user.scopes : [];
    const membershipRole = await this.resolveOrganizationRole({
      organizationId: contextOrganizationId,
      userId: contextUserId,
    });
    const role =
      isApiKey && !hasExplicitApiKeyAdminScope(scopes)
        ? this.withoutImplicitAdminRole(membershipRole)
        : membershipRole;

    return {
      data: {
        // The key's own id, so the MCP server can name the session an approval
        // card answer is made for (#13248). Never the key itself.
        ...(isApiKey && user?.apiKeyId ? { apiKeyId: user.apiKeyId } : {}),
        canManageSettings: [MemberRole.ADMIN, MemberRole.OWNER].includes(
          membershipRole as MemberRole,
        ),
        canReadAds: [
          MemberRole.ADMIN,
          MemberRole.OWNER,
          MemberRole.ANALYTICS,
        ].includes(membershipRole as MemberRole),
        unavailableModules: await this.modules.unavailableModules(
          contextOrganizationId ?? '',
          user?.isSuperAdmin === true,
        ),
        canSwitchOrganizations: user?.canSwitchOrganizations === true,
        isApiKey,
        mcpAccessMode: user?.mcpAccessMode,
        organization: {
          id: user?.organizationId || '',
          name: '',
        },
        role,
        scopes,
        user: {
          authUserId,
          email: user?.emailAddresses?.[0]?.emailAddress || user?.email || '',
          id: databaseUserId,
          name: user?.firstName
            ? `${user.firstName} ${user.lastName || ''}`.trim()
            : '',
        },
      },
    };
  }

  /**
   * API keys must not advertise the issuer's org-admin membership as their
   * own role. Strip owner/admin/superadmin so downstream MCP tool gating
   * cannot treat a content-scoped key as an admin credential.
   */
  private withoutImplicitAdminRole(role: string): string {
    if (
      role === MemberRole.OWNER ||
      role === MemberRole.ADMIN ||
      role === 'superadmin'
    ) {
      return '';
    }
    return role;
  }

  /**
   * Resolve the caller's organization role key (a `MemberRole` value: owner |
   * admin | creator | analytics | user | support) from their active membership.
   * Returns `''` when membership/role can't be resolved so downstream role
   * gating (e.g. the MCP server's tool guard) denies by default rather than
   * silently elevating. Never throws — identity introspection must not 500 on a
   * membership-lookup hiccup.
   */
  private async resolveOrganizationRole(identity: {
    organizationId?: string;
    userId?: string;
  }): Promise<string> {
    const userId = identity.userId;
    const organizationId = identity.organizationId;

    if (!userId || !organizationId) {
      return '';
    }

    try {
      const member = (await this.membersService.findOne(
        {
          isActive: true,
          organizationId: String(organizationId),
          userId: String(userId),
        },
        [PopulateBuilder.withFields('role', ['id', 'key', 'label'])],
      )) as (Member & { role?: { key?: string } | null }) | null;

      return member?.role?.key ?? '';
    } catch (error: unknown) {
      // Fail closed: an unresolved role denies admin-gated tools downstream.
      // Log so a persistent membership-lookup failure (e.g. DB outage) is
      // visible rather than silently stripping everyone's role.
      this.logger.warn(
        'whoami: failed to resolve organization role, defaulting to none',
        {
          error: (error as Error)?.message,
          organizationId: String(organizationId),
          userId: String(userId),
        },
      );
      return '';
    }
  }
}

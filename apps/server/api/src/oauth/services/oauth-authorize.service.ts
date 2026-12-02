import { randomBytes } from 'node:crypto';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  buildCodeChallenge,
  hashToken,
  safeEqual,
  toBase64Url,
} from '@api/auth/shared/pkce.util';
import { platformOperatorUserWhere } from '@api/auth/shared/platform-operator.util';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { BRAND_OS_EDIT_ROLES } from '@api/collections/brands/constants/brand-os-edit-roles.constant';
import { buildMcpOAuthSessionMetadata } from '@api/oauth/mcp-oauth-session-metadata.util';
import {
  resolveAdvertisedMcpResource,
  resolveOAuthAppUrl,
  resolveOAuthIssuerUrl,
} from '@api/oauth/oauth-metadata.util';
import { clampMcpScopes } from '@api/oauth/oauth-scope.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ActionOrigin,
  ApiKeyCategory,
  ApiKeyScope,
  MemberRole,
} from '@genfeedai/contracts';
import { resolveMcpAccessModeForResource } from '@genfeedai/helpers/integrations/mcp-resource.helper';
import type { McpAccessMode } from '@genfeedai/mcp-kit';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { OAuthAuthorizeDecisionDto } from '../dto/authorize-decision.dto';
import type { OAuthAuthorizeRequestDto } from '../dto/authorize-request.dto';
import type { OAuthAuthorizationCodeGrant } from '../dto/token-exchange.dto';
import { OAuthClientService } from './oauth-client.service';
import {
  MCP_OAUTH_SESSION_TTL_MS,
  OAuthRefreshTokenService,
} from './oauth-refresh-token.service';

const MCP_OAUTH_CODE_TTL_MS = 60_000;

const ORGANIZATION_ADMIN_ROLE_KEYS: ReadonlySet<string> = new Set([
  MemberRole.OWNER,
  MemberRole.ADMIN,
]);

type McpOAuthAuthCodeRecord = {
  canSwitchOrganizations: boolean;
  clientId: string;
  codeChallenge: string;
  defaultBrandId: string | null;
  expiresAt: Date;
  id: string;
  organizationId: string;
  redirectUri: string;
  resource: string;
  scopes: string[];
  usedAt: Date | null;
  userId: string;
};

function oauthError(error: string, description: string): BadRequestException {
  return new BadRequestException({
    error,
    error_description: description,
  });
}

/**
 * Append redirect parameters, skipping any that were not supplied. `state`
 * is echoed only when the client sent one (RFC 6749 §4.1.2); an absent value
 * must never surface as `state=undefined` or an empty `state=`.
 */
function appendRedirectParams(
  redirectUri: string,
  params: Record<string, string | undefined>,
): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) {
      continue;
    }
    url.searchParams.set(key, value);
  }
  return url.toString();
}

/** A supplied `state` is echoed unchanged; a missing or empty one is absent. */
function suppliedState(state: string | undefined): string | undefined {
  return state ? state : undefined;
}

type ConsentOrganization = {
  members: Array<{ role: { key: string } }>;
};

/**
 * Brand Kit editing is a standard-endpoint opt-in. With no brand picked it
 * covers every brand. Each write still reads the live membership and role in
 * the organization it targets, so here it is enough that the user can edit
 * Brand Kits somewhere the connection reaches.
 */
function assertBrandKitConsent(
  dto: OAuthAuthorizeDecisionDto,
  accessMode: McpAccessMode,
  organization: ConsentOrganization,
  organizations: ConsentOrganization[],
): void {
  if (accessMode !== 'standard') {
    throw oauthError(
      'invalid_scope',
      'Brand Kit editing requires a standard MCP connection',
    );
  }
  if (dto.brandId) return;
  const reachable =
    dto.allowOrganizationSwitching === true ? organizations : [organization];
  const canEditKit = reachable.some(({ members }) =>
    members.some(({ role }) =>
      BRAND_OS_EDIT_ROLES.some((editRole) => editRole === role.key),
    ),
  );
  if (!canEditKit) {
    throw oauthError(
      'access_denied',
      'Only organization owners and admins can edit Brand Kits',
    );
  }
}

@Traced()
@Injectable()
export class OAuthAuthorizeService {
  constructor(
    private readonly apiKeysService: ApiKeysService,
    private readonly clientService: OAuthClientService,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
    private readonly refreshTokenService: OAuthRefreshTokenService,
    private readonly brandAccessService: BrandAccessService,
    private readonly logger: LoggerService,
  ) {}

  async buildAuthorizeRedirect(dto: OAuthAuthorizeRequestDto): Promise<string> {
    const client = await this.clientService.requireClient(
      dto.client_id,
      dto.redirect_uri,
    );
    const resource = this.assertResource(dto.resource);

    const consentUrl = new URL(
      '/oauth/consent',
      `${resolveOAuthAppUrl(this.configService)}/`,
    );
    for (const [key, value] of Object.entries(dto)) {
      if (typeof value === 'string') {
        consentUrl.searchParams.set(key, value);
      }
    }
    const accessMode = resolveMcpAccessModeForResource(resource);
    if (accessMode !== 'standard') {
      consentUrl.searchParams.set('access_mode', accessMode);
    }
    if (client.clientName) {
      consentUrl.searchParams.set('client_name', client.clientName);
    }
    return consentUrl.toString();
  }

  async decideAuthorization(
    user: User,
    dto: OAuthAuthorizeDecisionDto,
  ): Promise<{ redirectUrl: string }> {
    await this.clientService.requireClient(dto.client_id, dto.redirect_uri);
    const resource = this.assertResource(dto.resource);
    const state = suppliedState(dto.state);

    if (!dto.approved) {
      return {
        redirectUrl: appendRedirectParams(dto.redirect_uri, {
          error: 'access_denied',
          iss: resolveOAuthIssuerUrl(this.configService),
          state,
        }),
      };
    }

    const userId = user.userId;
    if (!userId) {
      throw new UnauthorizedException('User identity is incomplete');
    }

    // Discover only this canonical user's live memberships. Organization is
    // a root model, so this relation-filtered read does not inherit the active
    // request tenant or require a cross-organization bypass.
    const organizations = await this.prisma.organization.findMany({
      select: {
        id: true,
        members: {
          select: { role: { select: { key: true } } },
          where: { userId, isActive: true, isDeleted: false },
        },
      },
      orderBy: { createdAt: 'asc' },
      where: {
        isDeleted: false,
        members: { some: { userId, isActive: true, isDeleted: false } },
      },
    });
    // "All organizations" needs no starting choice: the connection begins in
    // the user's first organization and can name any other per call.
    const organizationId =
      dto.organizationId ??
      (organizations.length === 1 || dto.allowOrganizationSwitching === true
        ? organizations[0]?.id
        : undefined);
    const organization = organizations.find(
      (candidate) => candidate.id === organizationId,
    );
    if (!organizationId || !organization) {
      throw oauthError(
        'invalid_request',
        'Choose an organization where you have an active membership',
      );
    }

    if (dto.brandId && dto.allowOrganizationSwitching === true) {
      throw oauthError(
        'invalid_request',
        'A connection limited to one brand stays in that brand’s organization',
      );
    }
    const accessMode = resolveMcpAccessModeForResource(resource);
    const isAdminResource = accessMode === 'admin';
    const hasBrandKitConsent = dto.allowBrandKitEdits === true;
    if (hasBrandKitConsent) {
      assertBrandKitConsent(dto, accessMode, organization, organizations);
    }
    if (dto.brandId) {
      await this.assertBrandChoice(
        organizationId,
        userId,
        dto.brandId,
        hasBrandKitConsent,
      );
    }
    if (isAdminResource) {
      await this.assertAdminEndpointEligible(
        userId,
        organization.members.map((member) => member.role.key),
        Boolean(dto.brandId),
      );
    }
    const clampedScopes = this.clampScopes(dto.scope, resource);
    // The `admin` scope is issued on the admin endpoint only. It is never
    // requested, never inherited from the standard preset and never added to a
    // grant for any other resource.
    const scopes = isAdminResource
      ? [...clampedScopes, ApiKeyScope.ADMIN]
      : clampedScopes;
    if (hasBrandKitConsent) {
      scopes.push(ApiKeyScope.BRAND_KIT_WRITE);
    }
    // "All organizations": the connection may name any organization the user
    // belongs to on each call. Only meaningful with a second organization to
    // name. The Claude connector gets it too: its access mode stays `claude`
    // (no admin scope, no generation tools) whichever organization a call
    // acts in, and every switch re-checks live membership. The admin endpoint
    // stays in the one organization it was granted for.
    const canSwitchOrganizations =
      dto.allowOrganizationSwitching === true &&
      organizations.length > 1 &&
      !isAdminResource;
    const code = toBase64Url(randomBytes(32));
    const expiresAt = new Date(Date.now() + MCP_OAUTH_CODE_TTL_MS);
    const userName = [user.firstName, user.lastName].filter(Boolean).join(' ');

    // sql-risk-audit: ignore bulk-write-tenant-review -- Global TTL cleanup is restricted to expired/consumed one-time OAuth codes.
    // tenant-scope-ignore: global TTL cleanup of expired or used one-time OAuth codes
    await this.prisma.mcpOAuthAuthCode.deleteMany({
      where: {
        OR: [{ expiresAt: { lte: new Date() } }, { usedAt: { not: null } }],
      },
    });
    await this.prisma.mcpOAuthAuthCode.create({
      data: {
        canSwitchOrganizations,
        clientId: dto.client_id,
        codeChallenge: dto.code_challenge,
        codeChallengeMethod: dto.code_challenge_method,
        codeHash: hashToken(code),
        defaultBrandId: dto.brandId ?? null,
        expiresAt,
        organizationId,
        redirectUri: new URL(dto.redirect_uri).toString(),
        resource,
        scopes,
        stateHash: state ? hashToken(state) : null,
        userEmail: user.emailAddresses?.[0]?.emailAddress || undefined,
        userId,
        userName: userName || undefined,
      },
    });

    return {
      redirectUrl: appendRedirectParams(dto.redirect_uri, {
        code,
        iss: resolveOAuthIssuerUrl(this.configService),
        state,
      }),
    };
  }

  private assertBrandChoice(
    organizationId: string,
    userId: string,
    brandId: string,
    hasBrandKitConsent: boolean,
  ): Promise<void> {
    // The consent organization is already proven by the live membership read.
    return runWithTenantContext({ organizationId }, async () => {
      if (hasBrandKitConsent) {
        try {
          await this.brandAccessService.assert(
            { organizationId, userId },
            brandId,
          );
        } catch (error) {
          if (!(error instanceof ForbiddenException)) throw error;
          throw oauthError('access_denied', 'You cannot edit this brand');
        }
        return;
      }
      const brand = await this.prisma.brand.findFirst({
        select: { id: true },
        where: { id: brandId, isDeleted: false, organizationId },
      });
      if (!brand) {
        throw oauthError(
          'invalid_request',
          'Choose a brand that belongs to the selected organization',
        );
      }
    });
  }

  async exchangeToken(dto: OAuthAuthorizationCodeGrant) {
    const client = await this.clientService.requireClient(dto.client_id);
    const resource = this.assertResource(dto.resource);

    // tenant-scope-ignore: the one-time code hash is the lookup key; the grant runs before any tenant is chosen
    const persisted = await this.prisma.mcpOAuthAuthCode.findUnique({
      where: { codeHash: hashToken(dto.code) },
    });
    if (!persisted) {
      throw oauthError('invalid_grant', 'Invalid authorization grant');
    }

    const record = persisted as McpOAuthAuthCodeRecord;
    const verifierChallenge = buildCodeChallenge(dto.code_verifier);
    const hasValidBinding =
      !record.usedAt &&
      record.expiresAt > new Date() &&
      record.clientId === dto.client_id &&
      record.redirectUri === new URL(dto.redirect_uri).toString() &&
      record.resource === resource &&
      safeEqual(record.codeChallenge, verifierChallenge);
    if (!hasValidBinding) {
      throw oauthError('invalid_grant', 'Invalid authorization grant');
    }

    // Claim, key and refresh token commit together. A failure after the claim
    // rolls it back, so a transient error leaves the client a code it can still
    // present, not one burned with no tokens behind it.
    const expiresAt = new Date(Date.now() + MCP_OAUTH_SESSION_TTL_MS);
    const { apiKey, plainKey, refreshToken } = await this.prisma.$transaction(
      async (transaction) => {
        const consumeResult = await transaction.mcpOAuthAuthCode.updateMany({
          data: { usedAt: new Date() },
          where: {
            clientId: record.clientId,
            id: record.id,
            organizationId: record.organizationId,
            usedAt: null,
            userId: record.userId,
          },
        });
        if (consumeResult.count !== 1) {
          throw oauthError('invalid_grant', 'Invalid authorization grant');
        }

        const created = await this.apiKeysService.createWithKey(
          {
            // The brand picked at consent is the only brand this connection
            // reaches, and its default; no pick reaches every brand.
            ...(record.defaultBrandId
              ? { allowedBrandIds: [record.defaultBrandId] }
              : {}),
            category: ApiKeyCategory.GENFEEDAI,
            defaultBrandId: record.defaultBrandId ?? undefined,
            description: 'OAuth session for a remote MCP client',
            expiresAt: expiresAt.toISOString(),
            label: 'MCP OAuth',
            metadata: buildMcpOAuthSessionMetadata(record.resource, {
              canSwitchOrganizations: record.canSwitchOrganizations,
              clientName: client.clientName,
              grantId: record.id,
            }),
            organizationId: record.organizationId,
            rateLimit: 120,
            scopes: record.scopes,
            userId: record.userId,
          },
          ActionOrigin.MCP,
          transaction,
        );
        const issued = await this.refreshTokenService.issue(
          {
            apiKeyId: created.apiKey.id,
            clientId: record.clientId,
            organizationId: record.organizationId,
            resource: record.resource,
            scopes: record.scopes,
            userId: record.userId,
          },
          transaction,
        );
        return { ...created, refreshToken: issued.refreshToken };
      },
    );
    const persistedExpiry = apiKey.expiresAt ?? expiresAt;

    try {
      await this.apiKeysService.invalidateRotationCaches(
        record.organizationId,
        apiKey.id,
        apiKey.id,
      );
    } catch (error) {
      // Best effort: the session committed, and a cache failure must not turn
      // it into an error the client retries with a code that is now spent.
      this.logger.error('Failed to invalidate API key caches after exchange', {
        apiKeyId: apiKey.id,
        error,
      });
    }

    return {
      access_token: plainKey,
      expires_in: Math.max(
        0,
        Math.floor((persistedExpiry.getTime() - Date.now()) / 1000),
      ),
      refresh_token: refreshToken,
      scope: record.scopes.join(' '),
      token_type: 'Bearer',
    };
  }

  /** Returns the canonical resource the grant is bound to. */
  private assertResource(requested: string): string {
    const resource = resolveAdvertisedMcpResource(
      this.configService,
      requested,
    );
    if (!resource) {
      throw oauthError('invalid_target', 'Unsupported resource');
    }
    return resource;
  }

  /**
   * The admin endpoint's `admin` scope unlocks owner/admin standing for the
   * connection, so consent is refused unless the signed-in account is a
   * platform superadmin (`users.platformRole`, the same role the REST admin
   * routes check) that is an owner or admin of the selected organization. On
   * Genfeed Cloud the account also needs a verified `@genfeed.ai` email; a
   * self-hosted install has no staff domain, so its own superadmin qualifies.
   * The scope only unlocks what the live membership already allows: the role
   * is still resolved from the current membership row, so a demoted member's
   * key stops being privileged. A connection limited to one brand stays below
   * it.
   */
  private async assertAdminEndpointEligible(
    userId: string,
    roleKeys: readonly string[],
    isBrandLimited: boolean,
  ): Promise<void> {
    const refusal = oauthError(
      'access_denied',
      'The admin connection is only for platform superadmins who own or administer the selected organization',
    );
    if (
      isBrandLimited ||
      !roleKeys.some((key) => ORGANIZATION_ADMIN_ROLE_KEYS.has(key))
    ) {
      throw refusal;
    }
    const staffAccount = await this.prisma.user.findFirst({
      select: { id: true },
      where: platformOperatorUserWhere(userId),
    });
    if (!staffAccount) {
      throw refusal;
    }
  }

  private clampScopes(scope: string | undefined, resource: string): string[] {
    const granted = clampMcpScopes(scope, resource);
    if (granted.length === 0) {
      throw oauthError('invalid_scope', 'No supported scopes were requested');
    }
    return granted;
  }
}

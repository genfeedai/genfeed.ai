import type { DesktopKeyTarget } from '@api/collections/api-keys/interfaces/desktop-key-target.interface';
import type { ApiKeyDocument } from '@api/collections/api-keys/schemas/api-key.schema';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { MCP_OPERATOR_ACCESS_KEY } from '@api/endpoints/admin/guards/mcp-operator-access.decorator';
import { RateLimitError } from '@api/helpers/exceptions/api/api-error.exception';
import {
  DESKTOP_KEY_ORGANIZATION_KEY,
  type DesktopKeyOrganization,
} from '@api/helpers/guards/api-key/desktop-key-organization.decorator';
import { LOCAL_TURN_BUDGET_KEY } from '@api/helpers/guards/api-key/local-turn-budget.decorator';
import { MCP_IDENTITY_KEY } from '@api/helpers/guards/api-key/mcp-identity.decorator';
import { MEMBER_REVIEW_ANSWER_KEY } from '@api/helpers/guards/api-key/member-review-answer.decorator';
import { UNCLAIMED_AGENT_ACCESS_KEY } from '@api/helpers/guards/api-key/unclaimed-agent-access.decorator';
import {
  type ApiKeyRouteAccess,
  hasApiKeyBaselineAccess,
  resolveApiKeyRouteAccess,
} from '@api/helpers/utils/auth/api-key-baseline-scope.util';
import type { BrandNamingRequest } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import { assertRequestWithinKeyBrands } from '@api/helpers/utils/auth/assert-within-key-brands.util';
import {
  MCP_ACTION_ORIGIN_PROOF_HEADER,
  MCP_WORKFLOW_REVIEW_PROOF_HEADER,
} from '@genfeedai/contracts';
import {
  isAgentSignupApiKey,
  isOperatorApiKey,
  isReadOnlyOperatorApiKey,
  MCP_ORGANIZATION_HEADER,
  PARTNER_API_KEY_KIND,
  readApiKeyAllowedBrandIds,
} from '@genfeedai/contracts/constants';
import { parseAuthorizationHeader } from '@libs/auth/authorization-header';
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

export const API_KEY_SCOPES_KEY = 'apiKeyScopes';
export const API_KEY_ROUTE_ACCESS_KEY = 'apiKeyRouteAccess';
export const API_KEY_BRAND_LIMIT_REFUSED_KEY = 'apiKeyBrandLimitRefused';
export const API_KEY_PARTNER_REFUSED_KEY = 'apiKeyPartnerRefused';

function readApiKeyKind(metadata: unknown): string | undefined {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return undefined;
  }
  const kind = (metadata as Record<string, unknown>).kind;
  return typeof kind === 'string' ? kind : undefined;
}

@Injectable()
export class ApiKeyAuthGuard implements CanActivate {
  constructor(
    private apiKeysService: ApiKeysService,
    private reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const authHeader = request.headers.authorization;

    if (!authHeader) {
      throw new UnauthorizedException('API key required');
    }

    // Support both "Bearer" and "ApiKey" schemes, case-insensitively (RFC
    // 7235) — CombinedAuthGuard already accepts e.g. `bearer gf_...` and
    // routes it here, so this guard must recognize the same scheme casing.
    const parsed = parseAuthorizationHeader(authHeader);
    const normalizedType = parsed?.normalizedScheme;
    const key = parsed?.token;
    if (!key || (normalizedType !== 'bearer' && normalizedType !== 'apikey')) {
      throw new UnauthorizedException('Invalid authorization format');
    }

    // Check if it's an API key (starts with gf_)
    if (!key.startsWith('gf_')) {
      // Not an API key, let other guards handle it
      return true;
    }

    const apiKey = await this.apiKeysService.findByKey(key);
    if (!apiKey) {
      throw new UnauthorizedException('Invalid or expired API key');
    }

    if (
      this.apiKeysService.isMcpOAuthSession(apiKey) &&
      !this.apiKeysService.hasTrustedMcpOriginProof(
        request.headers[MCP_ACTION_ORIGIN_PROOF_HEADER],
        this.apiKeysService.readMcpAccessMode(apiKey) === 'claude',
      )
    ) {
      throw new UnauthorizedException(
        'MCP OAuth tokens are restricted to the MCP resource',
      );
    }

    const clientIp = request.ip || request.connection.remoteAddress;
    if (!this.apiKeysService.isIpAllowed(apiKey, clientIp)) {
      throw new UnauthorizedException('IP address not allowed');
    }

    // A switchable MCP session or a Desktop sign-in may be acting in another
    // of its user's organizations. The key row keeps its issued organization
    // (the action origin proof is signed against it); only the request
    // identity moves.
    const requestedOrganization = request.headers[MCP_ORGANIZATION_HEADER];
    const organizationId =
      await this.apiKeysService.resolveEffectiveOrganizationId(
        apiKey,
        typeof requestedOrganization === 'string' && requestedOrganization
          ? requestedOrganization
          : undefined,
        this.readDesktopTarget(request, context),
      );

    if (
      !(await this.apiKeysService.isActiveMember(apiKey.userId, organizationId))
    ) {
      throw new UnauthorizedException(
        'The owner of this API key is no longer a member of its organization',
      );
    }

    const effectiveKey =
      organizationId === apiKey.organizationId
        ? apiKey
        : { ...apiKey, organizationId };
    const proof = request.headers[MCP_ACTION_ORIGIN_PROOF_HEADER];
    const isMcpIdentity =
      proof &&
      this.reflector.getAllAndOverride<boolean>(MCP_IDENTITY_KEY, [
        context.getHandler(),
      ]) === true &&
      this.apiKeysService.hasTrustedMcpOriginProof(proof, true);
    const isLocalTurnUpdate =
      this.reflector.getAllAndOverride<boolean>(LOCAL_TURN_BUDGET_KEY, [
        context.getHandler(),
      ]) === true;
    const rateLimit = isMcpIdentity
      ? await this.apiKeysService.checkRateLimit(effectiveKey, 'mcp-identity')
      : isLocalTurnUpdate
        ? await this.apiKeysService.checkRateLimit(effectiveKey, 'local-turn')
        : await this.apiKeysService.checkRateLimit(effectiveKey);
    if (!rateLimit.allowed) {
      const response = context.switchToHttp().getResponse();
      response.setHeader('Retry-After', String(rateLimit.retryAfterSeconds));
      throw new RateLimitError(rateLimit.retryAfterSeconds);
    }

    this.assertRouteScopes(apiKey, request.method, context);

    const apiKeyId = apiKey.id;

    const { allowedBrandIds, brandId, defaultBrandId } =
      await this.resolveBrandReach(apiKey, organizationId, request);

    // Attach user info to request for downstream use
    request.user = {
      actionOrigin: this.apiKeysService.resolveActionOrigin(apiKey),
      ...(allowedBrandIds
        ? { allowedBrandIds, sharedCharactersIn: organizationId }
        : {}),
      ...(defaultBrandId ? { defaultBrandId } : {}),
      apiKeyId,
      canSwitchOrganizations:
        this.apiKeysService.canSwitchOrganizations(apiKey),
      // An operator key belongs to the admin connector and nothing else.
      mcpAccessMode: isOperatorApiKey(apiKey.metadata)
        ? 'admin'
        : this.apiKeysService.readMcpAccessMode(apiKey),
      brandId,
      id: apiKey.userId,
      isApiKey: true,
      ...(isAgentSignupApiKey(apiKey.metadata)
        ? { isUnclaimedAgent: true }
        : {}),
      ...(this.isVerifiedReviewAnswer(request, context)
        ? { isVerifiedReviewAnswer: true }
        : {}),
      isSuperAdmin: false,
      organizationId,
      scopes: apiKey.scopes,
      userId: apiKey.userId,
    };

    void Promise.resolve(
      this.apiKeysService.updateLastUsed(apiKeyId, clientIp),
    ).catch(() => undefined);

    return true;
  }

  /** Where a Desktop key acts on a route marked `@DesktopKeyActsIn()`. */
  private readDesktopTarget(
    request: Request,
    context: ExecutionContext,
  ): DesktopKeyTarget | undefined {
    const organization = this.reflector.getAllAndOverride<
      DesktopKeyOrganization | undefined
    >(DESKTOP_KEY_ORGANIZATION_KEY, [context.getHandler(), context.getClass()]);
    if (organization === 'current') {
      return { organization };
    }
    const threadId = request.params?.threadId;
    return organization === 'thread' && typeof threadId === 'string'
      ? { organization, threadId }
      : undefined;
  }

  /** Read only on the `@MemberReviewAnswer()` route, for the review it names. */
  private isVerifiedReviewAnswer(
    request: Request,
    context: ExecutionContext,
  ): boolean {
    return (
      this.reflector.get<boolean | undefined>(
        MEMBER_REVIEW_ANSWER_KEY,
        context.getHandler(),
      ) === true &&
      this.apiKeysService.isTrustedWorkflowReviewAnswer(
        {
          executionId: request.params?.executionId,
          isApproved: request.body?.approved,
          nodeId: request.body?.nodeId,
        },
        request.headers[MCP_WORKFLOW_REVIEW_PROOF_HEADER],
      )
    );
  }

  /**
   * A key limited to some brands (#9130) reaches only the ones still live
   * in this organization. Any brand the request names outside that list is
   * reported as missing, exactly like a brand of another organization. What is
   * shared with one of its brands may be read and used, as for a member.
   * `AuthenticatedUser.brandId` is a general request-scoping convenience
   * read by many non-generation endpoints, so it must always resolve to a
   * real brand — never the organizationId (a prior bug here) and never
   * undefined. This is NOT the #5219 generation-brand resolution: MCP
   * generation tools look up the key's validated `defaultBrandId`
   * separately (explicit param > key default > reject); they must not
   * trust this ambient value as if it were that stricter signal.
   */
  private async resolveBrandReach(
    apiKey: ApiKeyDocument,
    organizationId: string,
    request: BrandNamingRequest,
  ): Promise<{
    allowedBrandIds: string[] | undefined;
    brandId: string;
    defaultBrandId: string | undefined;
  }> {
    const keyAllowedBrandIds = readApiKeyAllowedBrandIds(apiKey.metadata);
    const [allowedBrandIds, defaultBrandId] = await Promise.all([
      keyAllowedBrandIds
        ? this.apiKeysService.resolveLiveAllowedBrandIds(
            organizationId,
            keyAllowedBrandIds,
          )
        : Promise.resolve(undefined),
      this.apiKeysService.resolveValidDefaultBrandId(
        organizationId,
        apiKey.defaultBrandId,
      ),
    ]);
    if (allowedBrandIds?.length === 0) {
      throw new UnauthorizedException('API key has no brand left to act on');
    }
    if (allowedBrandIds) {
      await assertRequestWithinKeyBrands(
        request,
        { brandIds: allowedBrandIds, sharedCharactersIn: organizationId },
        (ids, usable) =>
          this.apiKeysService.findRecordOutsideBrands(
            organizationId,
            allowedBrandIds,
            ids,
            usable,
          ),
      );
    }

    const keyDefaultBrandId =
      defaultBrandId && allowedBrandIds?.includes(defaultBrandId)
        ? defaultBrandId
        : undefined;
    const brandId = allowedBrandIds
      ? (keyDefaultBrandId ?? allowedBrandIds[0])
      : (defaultBrandId ??
        (await this.apiKeysService.resolveAnyBrandId(organizationId)));

    return {
      allowedBrandIds,
      brandId: brandId ?? '',
      defaultBrandId: keyDefaultBrandId,
    };
  }

  /**
   * An operator key holds the `admin` scope so the admin MCP tools unlock, but
   * that scope passes every route's baseline. So the key is held to the routes
   * reviewed for operators (`@McpOperatorAccess()`) and, while it is read-only,
   * to reads: it can never reach a route nobody marked for it, and revoking it
   * ends it on the next call.
   */
  private assertOperatorKeyReach(
    apiKey: ApiKeyDocument,
    method: string | undefined,
    context: ExecutionContext,
  ): void {
    if (!isOperatorApiKey(apiKey.metadata)) {
      return;
    }
    const isReviewed = this.reflector.getAllAndOverride<boolean | undefined>(
      MCP_OPERATOR_ACCESS_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (isReviewed !== true) {
      throw new UnauthorizedException(
        'Operator keys reach only the reviewed operator routes',
      );
    }
    if (
      isReadOnlyOperatorApiKey(apiKey.metadata) &&
      resolveApiKeyRouteAccess(method, undefined) !== 'read'
    ) {
      throw new ForbiddenException('This operator key is read-only');
    }
  }

  /**
   * The key of an agent nobody has signed in for (#6760) reaches only the
   * routes opened for it, so a new route stays closed until it is reviewed.
   */
  private assertUnclaimedAgentKeyReach(
    apiKey: ApiKeyDocument,
    context: ExecutionContext,
  ): void {
    if (!isAgentSignupApiKey(apiKey.metadata)) {
      return;
    }
    const isOpen = this.reflector.getAllAndOverride<boolean | undefined>(
      UNCLAIMED_AGENT_ACCESS_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (isOpen !== true) {
      throw new UnauthorizedException(
        'This key cannot use this route until a person claims the workspace',
      );
    }
  }

  /** A route marked `@RefuseBrandLimitedKeys()` answers only unrestricted keys. */
  private assertBrandLimitedKeyReach(
    apiKey: ApiKeyDocument,
    context: ExecutionContext,
  ): void {
    if (!readApiKeyAllowedBrandIds(apiKey.metadata)) {
      return;
    }
    const isRefused = this.reflector.getAllAndOverride<boolean | undefined>(
      API_KEY_BRAND_LIMIT_REFUSED_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (isRefused === true) {
      throw new ForbiddenException(
        'This API key is limited to certain brands. Billing data belongs to the whole organization, so use an unrestricted key.',
      );
    }
  }

  /** A partner key (#9200) never reaches a route marked closed to partners. */
  private assertPartnerKeyReach(
    apiKey: ApiKeyDocument,
    context: ExecutionContext,
  ): void {
    if (readApiKeyKind(apiKey.metadata) !== PARTNER_API_KEY_KIND) {
      return;
    }
    const isRefused = this.reflector.getAllAndOverride<boolean | undefined>(
      API_KEY_PARTNER_REFUSED_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (isRefused === true) {
      throw new UnauthorizedException('Insufficient permissions');
    }
  }

  private assertRouteScopes(
    apiKey: ApiKeyDocument,
    method: string | undefined,
    context: ExecutionContext,
  ): void {
    const targets = [context.getHandler(), context.getClass()];
    this.assertOperatorKeyReach(apiKey, method, context);
    this.assertUnclaimedAgentKeyReach(apiKey, context);
    this.assertBrandLimitedKeyReach(apiKey, context);
    this.assertPartnerKeyReach(apiKey, context);
    const requiredScopes = this.reflector.getAllAndOverride<
      string[] | undefined
    >(API_KEY_SCOPES_KEY, targets);

    if (requiredScopes && requiredScopes.length > 0) {
      const hasRequiredScope = requiredScopes.some((scope) =>
        this.apiKeysService.hasScope(apiKey, scope),
      );

      if (!hasRequiredScope) {
        throw new UnauthorizedException('Insufficient permissions');
      }
    } else if (readApiKeyKind(apiKey.metadata) === PARTNER_API_KEY_KIND) {
      // A partner key (#9200) is limited to the routes that name their scope.
      // It never falls back to the baseline below: one resource write scope
      // such as `images:create` would otherwise open every undecorated route.
      throw new UnauthorizedException('Insufficient permissions');
    } else {
      // Deny by default: a route without `@RequiredScopes` still needs a
      // read-capable scope to read and a write-capable scope to mutate, so a
      // read-only key cannot change tenant data through an undecorated route.
      const access = resolveApiKeyRouteAccess(
        method,
        this.reflector.getAllAndOverride<ApiKeyRouteAccess | undefined>(
          API_KEY_ROUTE_ACCESS_KEY,
          targets,
        ),
      );
      if (!hasApiKeyBaselineAccess(apiKey.scopes, access)) {
        throw new UnauthorizedException('Insufficient permissions');
      }
    }
  }
}

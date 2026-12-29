import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { MembersService } from '@api/collections/members/services/members.service';
import { RequestContextMiddleware } from '@api/common/middleware/request-context.middleware';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { runWithOrganizationModule } from '@api/common/organization-modules/organization-module-execution.context';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { ModelsGuard } from '@api/helpers/guards/models/models.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { SubscriptionGuard } from '@api/helpers/guards/subscription/subscription.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import type {
  AgentEndpoint,
  AgentEndpointCreditsAttribution,
  AgentEndpointInvocation,
  AgentEndpointPrincipal,
  AgentEndpointRequest,
} from '@api/services/agent-generation-gateway/agent-endpoint.interface';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { CreditsConfig } from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { ForbiddenException, Injectable, type Type } from '@nestjs/common';

/**
 * Runs one endpoint descriptor the way Nest runs the matching HTTP route.
 *
 * Agent turns and UI actions execute in the workers process, which holds no
 * HTTP session, so a loopback HTTP call to the API fails authentication. This
 * invoker is the in-process replacement: it synthesizes the request, hydrates
 * the request context, and drives the same guard, pipe, and credit-settlement
 * chain the controller would — using the guards' explicit-input methods, so
 * there is exactly one enforcement implementation for both paths.
 *
 * It is deliberately endpoint-agnostic. Gateways own the descriptors; this
 * class owns the sequence.
 */
@Traced()
@Injectable()
export class AgentEndpointInvoker {
  private readonly validationPipe = new ValidationPipe();

  constructor(
    private readonly creditsGuard: CreditsGuard,
    private readonly creditsInterceptor: CreditsInterceptor,
    private readonly membersService: MembersService,
    private readonly modelsGuard: ModelsGuard,
    private readonly prisma: PrismaService,
    private readonly requestContextMiddleware: RequestContextMiddleware,
    private readonly rolesGuard: RolesGuard,
    private readonly subscriptionGuard: SubscriptionGuard,
    private readonly moduleAccess: OrganizationModuleAccessService,
  ) {}

  /**
   * Enforce and run one endpoint, in Nest's order: class guards, then handler
   * guards, then the body pipe, then the handler, then credit settlement.
   */
  async invoke<TDto extends object, TResult>(
    endpoint: AgentEndpoint<TDto, TResult>,
    invocation: AgentEndpointInvocation,
  ): Promise<TResult> {
    this.assertCreditsSettlementIsWired(endpoint);
    if (
      invocation.approvedGenerationQuote &&
      (!['/v1/images', '/v1/videos'].includes(endpoint.originalUrl) ||
        endpoint.shouldDeferCreditsUntilModelResolution !== true)
    ) {
      throw new Error(
        'Approved model quotes require a supported deferred generation endpoint.',
      );
    }

    const request = await this.buildRequest(endpoint, invocation);
    const user = request.user;

    if (!user) {
      throw new ForbiddenException('Call principal could not be resolved');
    }

    if (endpoint.hasRolesGuard) {
      await this.rolesGuard.assertRoles(request, endpoint.requiredRoles);
    }

    if (!endpoint.organizationModule)
      throw new ForbiddenException('Endpoint module ownership is required');
    await this.moduleAccess.assertAccess(
      user.organizationId,
      endpoint.organizationModule.moduleId,
      endpoint.organizationModule.operation ?? 'write',
    );

    if (endpoint.isSubscriptionCheckSkipped !== true) {
      await this.subscriptionGuard.assertActive(
        request,
        endpoint.creditsConfig,
        endpoint.organizationModule.moduleId,
      );
    }

    await this.creditsGuard.admit(
      request,
      this.attributeCredits(
        endpoint.creditsConfig,
        invocation.creditsAttribution,
      ),
      endpoint.shouldDeferCreditsUntilModelResolution === true,
    );

    // The credits are held from here on, so every way out must settle or
    // release them, a refused model or body included.
    try {
      if (invocation.approvedGenerationQuote) {
        if (!request.creditsConfig?.deferred) {
          throw new Error('Approved model quote admission is unavailable.');
        }
        request.creditsConfig = {
          ...request.creditsConfig,
          approvedGenerationQuote: invocation.approvedGenerationQuote,
        };
      }

      await this.modelsGuard.validate(request, endpoint.modelValidation);

      const dto = await this.validateBody(request.body, endpoint.dto);

      const result = await runWithOrganizationModule(
        {
          organizationId: user.organizationId,
          moduleId: endpoint.organizationModule.moduleId,
        },
        () => endpoint.handle({ dto, request, user }),
      );

      if (endpoint.hasCreditsInterceptor) {
        await this.creditsInterceptor.settle(request, result);
      }

      return result;
    } catch (error: unknown) {
      if (endpoint.hasCreditsInterceptor) {
        await this.creditsInterceptor.release(request);
      }

      throw error;
    }
  }

  /**
   * Refuse to run an endpoint that would reserve credits it can never settle
   * or release. `CreditsGuard.admit` only ever unwinds through
   * `CreditsInterceptor.settle`/`.release`, both gated on
   * `hasCreditsInterceptor` below — a descriptor with `creditsConfig` but no
   * interceptor would hold a reservation for the full TTL with nothing to
   * clear it. This is the in-process analog of the controller-side guard in
   * `credits-settlement-coverage.spec.ts`; it must run before anything is
   * reserved, so it is the first thing `invoke` does.
   */
  private assertCreditsSettlementIsWired<TDto, TResult>(
    endpoint: AgentEndpoint<TDto, TResult>,
  ): void {
    if (endpoint.creditsConfig && !endpoint.hasCreditsInterceptor) {
      throw new Error(
        `Endpoint descriptor for ${endpoint.originalUrl} declares creditsConfig ` +
          'without hasCreditsInterceptor — credits would be reserved but never ' +
          'settled or released.',
      );
    }
  }

  /**
   * Relabel the endpoint's credits config for the calling surface. Price,
   * model, and enforcement are untouched — only the ledger's description and
   * activity source move, so bot spend stays separable from agent spend.
   */
  private attributeCredits(
    creditsConfig: CreditsConfig | undefined,
    attribution: AgentEndpointCreditsAttribution | undefined,
  ): CreditsConfig | undefined {
    if (!creditsConfig || !attribution) {
      return creditsConfig;
    }

    return {
      ...creditsConfig,
      ...(attribution.description
        ? { description: attribution.description }
        : {}),
      ...(attribution.source ? { source: attribution.source } : {}),
    };
  }

  /**
   * Build the request an HTTP call would have produced and hydrate its context
   * exactly as `RequestContextMiddleware` does for a real request — guards read
   * super-admin, subscription status, and tier off `request.context`.
   */
  private async buildRequest<TDto, TResult>(
    endpoint: AgentEndpoint<TDto, TResult>,
    invocation: AgentEndpointInvocation,
  ): Promise<AgentEndpointRequest> {
    const user = await this.resolvePrincipal(invocation.principal);

    const request = {
      body: { ...invocation.body },
      headers: {},
      method: 'POST',
      originalUrl: endpoint.originalUrl,
      params: endpoint.params ?? {},
      query: {},
      url: endpoint.originalUrl,
      user,
    } as unknown as AgentEndpointRequest;

    await this.requestContextMiddleware.hydrate(request);

    return request;
  }

  /**
   * Resolve the stated principal into a full authenticated identity.
   *
   * The principal arrives from a worker job rather than from a verified
   * session, so organization access is proved here with an active-membership
   * lookup before any guard sees the request. Platform super-admins bypass it,
   * exactly as they do on the HTTP path.
   */
  private async resolvePrincipal(
    principal: AgentEndpointPrincipal,
  ): Promise<AuthenticatedUser> {
    const userId = principal.userId?.trim();
    const organizationId = principal.organizationId?.trim();

    if (!userId || !organizationId) {
      throw new ForbiddenException(
        'A user and an organization are required to run this call',
      );
    }

    const user = await this.prisma.user.findFirst({
      select: { id: true },
      where: { id: userId, isDeleted: false },
    });

    if (!user) {
      throw new ForbiddenException('Call principal is not a known user');
    }

    // In-process calls carry no client IP, so super-admin (bound to
    // ADMIN_ALLOWED_IPS) never applies: every principal proves membership.
    const member = await this.membersService.findOneSelect(
      { isActive: true, isDeleted: false, organizationId, userId: user.id },
      { id: true },
    );

    if (!member) {
      throw new ForbiddenException(
        `User is not a member of organization ${organizationId}`,
      );
    }

    return {
      ...(principal.allowedBrandIds
        ? { allowedBrandIds: principal.allowedBrandIds }
        : {}),
      brandId: principal.brandId ?? '',
      id: user.id,
      isSuperAdmin: false,
      organizationId,
      userId: user.id,
    };
  }

  private async validateBody<TDto>(
    body: unknown,
    metatype: Type<TDto>,
  ): Promise<TDto> {
    const validated = await this.validationPipe.transform(body, {
      metatype,
      type: 'body',
    });

    return validated as TDto;
  }
}

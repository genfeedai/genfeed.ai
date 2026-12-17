import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { RequestWithContext } from '@api/common/middleware/request-context.middleware';
import type { OrganizationModuleEndpointPolicy } from '@api/common/organization-modules/organization-module.decorator';
import type { ModelValidationOptions } from '@api/helpers/guards/models/models.guard';
import type { RequestWithSelectedModel } from '@api/helpers/guards/models/request-with-selected-model.interface';
import type { ApprovedGenerationQuoteConstraint } from '@api/helpers/utils/credits/generation-credit-cost.util';
import type { ReservationCreditsConfig } from '@api/helpers/utils/credits/generation-credit-reservation.util';
import type { ActivitySource, MemberRole } from '@genfeedai/contracts';
import type { CreditsConfig } from '@genfeedai/contracts/interfaces';
import type { Type } from '@nestjs/common';

/**
 * The request object the invoker synthesizes for an in-process call. It carries
 * exactly the fields the shared guards, credits interceptor, and domain
 * services read off a real HTTP request.
 */
export interface AgentEndpointRequest extends RequestWithContext {
  creditsConfig?: ReservationCreditsConfig & {
    amount: number;
    deferred?: boolean;
    modelKey?: string;
    approvedGenerationQuote?: ApprovedGenerationQuoteConstraint;
  };
  creditsOutputCount?: number;
  selectedModel?: RequestWithSelectedModel['selectedModel'];
}

/**
 * Who an in-process call runs as. Worker turns hold no HTTP session, so the
 * caller states the principal and the invoker resolves the full authenticated
 * identity from it.
 */
export interface AgentEndpointPrincipal {
  /** Brands the calling API key is limited to; absent when it is not limited. */
  allowedBrandIds?: string[];
  brandId?: string;
  organizationId: string;
  userId: string;
}

/**
 * Per-call ledger attribution. It overrides only the description and source of
 * the endpoint's credits config, never its price or its enforcement.
 */
export interface AgentEndpointCreditsAttribution {
  description?: string;
  source?: ActivitySource;
}

/** One in-process call: the principal plus the body an HTTP client would POST. */
export interface AgentEndpointInvocation {
  /** Trusted in-process consent constraint; HTTP generation bodies cannot set it. */
  approvedGenerationQuote?: ApprovedGenerationQuoteConstraint;
  body: Record<string, unknown>;
  creditsAttribution?: AgentEndpointCreditsAttribution;
  principal: AgentEndpointPrincipal;
}

/** What a descriptor's `handle` receives once enforcement has passed. */
interface AgentEndpointCallContext<TDto> {
  dto: TDto;
  request: AgentEndpointRequest;
  user: AuthenticatedUser;
}

/**
 * Declarative mirror of one HTTP controller method's enforcement config. Every
 * field maps 1:1 onto a decorator on the matching controller method, so the
 * in-process path and the HTTP path enforce the same contract.
 *
 * Read as: "what would Nest do for this route?" — and nothing else. Endpoint
 * descriptors carry no behaviour of their own beyond `handle`.
 */
export interface AgentEndpoint<TDto, TResult> {
  /** Trusted adapter-owned module admission; never copied from invocation.body. */
  organizationModule: OrganizationModuleEndpointPolicy;
  /** `@Credits(...)`. Omitted for a route that is not billable. */
  creditsConfig?: CreditsConfig;
  /** `@Body()` DTO metatype. */
  dto: Type<TDto>;
  handle(context: AgentEndpointCallContext<TDto>): Promise<TResult>;
  /** `@UseInterceptors(CreditsInterceptor)` */
  hasCreditsInterceptor: boolean;
  /** `@UseGuards(RolesGuard)` on the controller class. */
  hasRolesGuard: boolean;
  /**
   * The route declares no `SubscriptionGuard`. The invoker otherwise applies
   * it to every call, so a route that is open to unsubscribed members (such as
   * the local video merge) must opt out to keep the same contract in-process.
   */
  isSubscriptionCheckSkipped?: boolean;
  /** `@ValidateModel(...)`. Omitted when the route has no `ModelsGuard`. */
  modelValidation?: ModelValidationOptions;
  /** Route the response serializer reports as the resource link. */
  originalUrl: string;
  /** `@Param(...)` values. */
  params?: Record<string, string>;
  /** `@SetMetadata('roles', [...])` on the handler. */
  requiredRoles?: (string | MemberRole)[];
  /** `@DeferCreditsUntilModelResolution()` */
  shouldDeferCreditsUntilModelResolution?: boolean;
}

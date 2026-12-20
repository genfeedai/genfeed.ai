import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import { readIsNeverPaid } from '@api/collections/credits/services/never-paid-state.util';
import { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import { CreateCheckoutSessionDto } from '@api/collections/subscriptions/dto/create-subscription.dto';
import { UsersService } from '@api/collections/users/services/users.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import {
  getCheckoutRedirectBaseUrls,
  isAllowedCheckoutUrl,
  resolveCheckoutRedirects,
} from '@api/helpers/utils/checkout-redirect/checkout-redirect.util';
import {
  returnBadRequest,
  returnNotFound,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { BillingPortalQueryDto } from '@api/services/integrations/stripe/dto/billing-portal-query.dto';
import { CreateCreditsCheckoutDto } from '@api/services/integrations/stripe/dto/create-credits-checkout.dto';
import {
  BillingAccountResolutionError,
  OrganizationBillingAccountService,
} from '@api/services/integrations/stripe/services/organization-billing-account.service';
import { StripeService } from '@api/services/integrations/stripe/services/stripe.service';
import { LifecycleEmailService } from '@api/services/lifecycle-emails/lifecycle-email.service';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ApiKeyScope, BillingAccountMemberRole } from '@genfeedai/contracts';
import {
  type ISubscriptionsService,
  SUBSCRIPTIONS_SERVICE,
} from '@genfeedai/contracts/interfaces/billing';
import { ONBOARDING_STARTER_OFFER } from '@genfeedai/pricing';
import { StripeUrlSerializer } from '@genfeedai/serializers';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpException,
  Inject,
  Post,
  Query,
  Req,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

/** The request's Origin header, when it is one of the app origins or loopback. */
function readRequestOrigin(
  request: Request,
  allowedBaseUrls: ReadonlyArray<string | undefined>,
): string | undefined {
  const origin = request.headers.origin;
  if (typeof origin !== 'string') {
    return undefined;
  }
  const trimmed = origin.trim();
  return isAllowedCheckoutUrl(trimmed, allowedBaseUrls) ? trimmed : undefined;
}

@AutoSwagger()
@Controller('services/stripe')
@UseGuards(RolesGuard)
export class StripeController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly stripeService: StripeService,
    @Inject(SUBSCRIPTIONS_SERVICE)
    private readonly subscriptionsService: ISubscriptionsService,
    private readonly usersService: UsersService,
    private readonly loggerService: LoggerService,
    private readonly organizationsService: OrganizationsService,
    private readonly lifecycleEmailService: LifecycleEmailService,
    private readonly billingAccountService: OrganizationBillingAccountService,
    private readonly billingAccountsService: BillingAccountsService,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * An organization owns exactly one Stripe customer. The subscription's
   * `stripeCustomerId` is a derived projection; the org's `customers` row is
   * authoritative. Treating a projection gap as "no Stripe customer" is what
   * duplicated org customers on Stripe.
   */
  private async resolveOrgStripeCustomerId(
    organizationId: string,
    subscription: { stripeCustomerId?: string | null },
  ): Promise<string | null> {
    const account = await this.billingAccountService.resolveExisting(
      organizationId,
      subscription,
    );
    return account.stripeCustomerId;
  }

  /**
   * The payment is for the organization the session is on. When the page showed
   * another one, the person would pay for the wrong organization.
   */
  private assertShownOrganization(
    { organizationId }: CreateCheckoutSessionDto,
    user: User,
  ): void {
    if (organizationId && organizationId !== user.organizationId) {
      throw new ForbiddenException(
        'You are working in another organization. Switch to the one you want to pay for and try again.',
      );
    }
  }

  /**
   * The $5 start is a first-payment offer: an organization that already paid,
   * or one where billing does not apply, buys credits at the normal rate.
   */
  private async refuseStarter(
    offer: CreateCheckoutSessionDto['offer'],
    organizationId: string,
  ): Promise<ReturnType<typeof returnBadRequest> | null> {
    if (offer !== ONBOARDING_STARTER_OFFER) return null;
    if (await readIsNeverPaid(this.prisma, organizationId)) return null;
    return returnBadRequest({
      message: 'The $5 start is only available for a first payment.',
      success: false,
    });
  }

  @RateLimit(RateLimitPresets.checkout)
  @Post('checkout')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async createCheckoutSession(
    @CurrentUser() user: User,
    @Body() createCheckoutSessionDto: CreateCheckoutSessionDto,
    @Req() request: Request,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(url, { ...createCheckoutSessionDto });

    this.assertShownOrganization(createCheckoutSessionDto, user);

    const origin = readRequestOrigin(
      request,
      getCheckoutRedirectBaseUrls(this.configService),
    );
    if (!origin) {
      return returnBadRequest({
        message: 'A valid origin is required',
        success: false,
      });
    }

    try {
      const { offer, stripePriceId, quantity } = createCheckoutSessionDto;
      const refusal = await this.refuseStarter(offer, user.organizationId);
      if (refusal) return refusal;

      const email = user.emailAddresses?.[0]?.emailAddress;

      if (!email) {
        return returnBadRequest({
          message: 'User email is required for checkout',
          success: false,
        });
      }

      // Load the current user's DB record by id.
      // Post-Better-Auth cutover, user.id is the Genfeed User.id (JWT sub),
      // not a legacy external auth-provider id.
      const dbUser = await this.usersService.findOneSelect(
        { id: user.id },
        { id: true },
      );
      if (!dbUser) {
        return returnNotFound('User', user.id);
      }

      const [fetchedSubscription, organization] = await Promise.all([
        this.subscriptionsService.findByOrganizationId(user.organizationId),
        this.organizationsService.findOne({
          id: user.organizationId,
          isDeleted: false,
        }),
      ]);
      let subscription = fetchedSubscription;
      if (!organization) {
        return returnNotFound('Organization', user.organizationId);
      }

      await this.billingAccountsService.ensureForOrganization({
        label: organization.label,
        organizationId: user.organizationId,
        userId: dbUser.id.toString(),
      });
      const domainAccount =
        await this.billingAccountsService.resolveForOrganization(
          user.organizationId,
        );
      await this.billingAccountsService.requireRole(
        domainAccount.id,
        dbUser.id.toString(),
        BillingAccountMemberRole.ADMINISTRATOR,
      );

      const billingAccount =
        await this.billingAccountService.resolveOrProvision({
          billingAccountId: domainAccount.id,
          billingEmail: email,
          organizationId: user.organizationId,
          organizationLabel: organization.label,
          stripeCustomerId: subscription?.stripeCustomerId,
          userId: dbUser.id.toString(),
        });

      if (!subscription) {
        subscription = await this.subscriptionsService.createForOrganization(
          organization,
          email,
          dbUser.id.toString(),
        );
      }

      const redirectUrls = resolveCheckoutRedirects(
        createCheckoutSessionDto,
        getCheckoutRedirectBaseUrls(this.configService),
      );

      const stripeCustomerId = billingAccount.stripeCustomerId;

      if (subscription.customerId !== billingAccount.customerId) {
        await this.subscriptionsService.patch(subscription.id, {
          customerId: billingAccount.customerId,
        });
      }

      if (!stripeCustomerId) {
        return returnBadRequest({
          message: 'Subscription is missing stripeCustomerId',
          success: false,
        });
      }

      const result = await this.stripeService.createPaymentSession(
        stripeCustomerId,
        stripePriceId,
        origin,
        quantity,
        redirectUrls,
        { organizationId: user.organizationId },
        offer,
      );

      await this.lifecycleEmailService.recordCheckoutStarted({
        checkoutSessionId: result.id,
        checkoutUrl: result.url,
        organizationId: user.organizationId,
        source: 'organization-checkout',
        userId: dbUser.id.toString(),
      });

      return serializeSingle(request, StripeUrlSerializer, result);
    } catch (error: unknown) {
      if (error instanceof HttpException) {
        throw error;
      }

      if (error instanceof BillingAccountResolutionError) {
        this.loggerService.warn(`${url} billing identity unavailable`, {
          category: error.category,
          code: error.code,
        });
      }
      return returnBadRequest({
        message: 'Failed to create checkout session',
        success: false,
      });
    }
  }

  @RateLimit(RateLimitPresets.checkout)
  @Post('credits/checkout')
  @RequiredScopes(
    ApiKeyScope.CREDITS_READ,
    ApiKeyScope.CREDITS_PROVISION,
    ApiKeyScope.ADMIN,
  )
  async createCreditsCheckoutSession(
    @CurrentUser() user: User,
    @Body() dto: CreateCreditsCheckoutDto,
    @Req() request: Request,
  ) {
    const stripePriceId = this.configService.get('STRIPE_PRICE_PAYG');
    const appUrl = this.configService.get('GENFEEDAI_APP_URL');

    if (!stripePriceId || !appUrl) {
      throw new ServiceUnavailableException(
        'Credit checkout is not configured for this deployment.',
      );
    }

    const dbUser = await this.usersService.findOneSelect(
      { id: user.id },
      { email: true },
    );
    if (!dbUser) {
      throw new NotFoundException('User', user.id);
    }

    const email =
      user.emailAddresses?.[0]?.emailAddress ?? dbUser.email ?? undefined;
    if (!email) {
      throw new BadRequestException('User email is required for checkout');
    }

    const checkoutRequest = Object.create(request) as Request;
    Object.defineProperty(checkoutRequest, 'headers', {
      configurable: true,
      enumerable: true,
      value: { ...request.headers, origin: appUrl },
    });

    return await this.createCheckoutSession(
      {
        ...user,
        emailAddresses: [{ emailAddress: email }],
      },
      {
        cancelUrl: `${appUrl}/settings/credits`,
        quantity: dto.credits,
        stripePriceId,
        successUrl: `${appUrl}/settings/credits?credits=success`,
      },
      checkoutRequest,
    );
  }

  @Get('portal')
  async getBillingPortalUrl(
    @CurrentUser() user: User,
    @Req() request: Request,
    @Query() query: BillingPortalQueryDto,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(url);

    if (!user.organizationId) {
      return returnNotFound('Organization', 'user');
    }

    const origin = readRequestOrigin(
      request,
      getCheckoutRedirectBaseUrls(this.configService),
    );
    if (!origin) {
      return returnBadRequest({
        message: 'A valid origin is required',
        success: false,
      });
    }

    try {
      const subscription = await this.subscriptionsService.findByOrganizationId(
        user.organizationId,
      );

      if (!subscription) {
        return returnNotFound('Subscription', user.organizationId);
      }
      const domainAccount =
        await this.billingAccountsService.resolveForOrganization(
          user.organizationId,
        );
      await this.billingAccountsService.requireRole(
        domainAccount.id,
        user.userId ?? user.id,
        BillingAccountMemberRole.ADMINISTRATOR,
      );
      const stripeCustomerId = await this.resolveOrgStripeCustomerId(
        user.organizationId,
        subscription,
      );
      if (!stripeCustomerId) {
        return returnBadRequest({
          message: 'Subscription is missing stripeCustomerId',
          success: false,
        });
      }

      const billingUrl = await this.stripeService.getBillingPortalUrl(
        stripeCustomerId,
        query.returnPath ? `${origin}${query.returnPath}` : origin,
      );

      return serializeSingle(request, StripeUrlSerializer, billingUrl);
    } catch (error: unknown) {
      if (error instanceof HttpException) {
        throw error;
      }
      const category =
        error instanceof BillingAccountResolutionError
          ? error.category
          : 'provider_rejected';
      this.loggerService.error(`${url} billing portal unavailable`, {
        category,
      });
      if (
        error instanceof BillingAccountResolutionError &&
        error.code !== 'billing_provider_unavailable'
      ) {
        return returnBadRequest({
          code: error.code,
          message: 'Billing account needs repair before the portal can open',
          success: false,
        });
      }
      throw new ServiceUnavailableException({
        code: 'billing_provider_unavailable',
        message: 'Billing portal is temporarily unavailable',
      });
    }
  }
}

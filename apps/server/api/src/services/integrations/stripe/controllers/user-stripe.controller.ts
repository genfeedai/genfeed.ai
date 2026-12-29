import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
/**
 * User Stripe Controller
 * Handles user-level Stripe payments for consumer apps (getshareable.app).
 * Users have their own Stripe customer IDs separate from organization billing.
 */

import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import { creatorOrganizationOfMemberWhere } from '@api/collections/organizations/utils/organization-membership.util';
import { UsersService } from '@api/collections/users/services/users.service';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import {
  returnBadRequest,
  returnInternalServerError,
  returnNotFound,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { CreateUserCheckoutDto } from '@api/services/integrations/stripe/dto/create-user-checkout.dto';
import { StripeService } from '@api/services/integrations/stripe/services/stripe.service';
import { classifyStripeFailure } from '@api/services/integrations/stripe/services/stripe-error.util';
import { LifecycleEmailService } from '@api/services/lifecycle-emails/lifecycle-email.service';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  type IUserSubscriptionsService,
  USER_SUBSCRIPTIONS_SERVICE,
} from '@genfeedai/contracts/interfaces/billing';
import { StripeUrlSerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import {
  Body,
  Controller,
  Get,
  HttpException,
  Inject,
  Post,
  Req,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@WithoutBrandLimit('billing')
@AutoSwagger()
@ApiTags('User Stripe')
@Controller('users/stripe')
export class UserStripeController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly stripeService: StripeService,
    private readonly usersService: UsersService,
    @Inject(USER_SUBSCRIPTIONS_SERVICE)
    private readonly userSubscriptionsService: IUserSubscriptionsService,
    private readonly creditsUtilsService: CreditsUtilsService,
    private readonly organizationsService: OrganizationsService,
    private readonly loggerService: LoggerService,
    private readonly lifecycleEmailService: LifecycleEmailService,
  ) {}

  @RateLimit(RateLimitPresets.checkout)
  @Post('checkout')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({ summary: 'Create checkout session for user credit purchase' })
  @ApiResponse({ description: 'Checkout session created', status: 200 })
  @ApiResponse({ description: 'Bad request', status: 400 })
  async createCheckoutSession(
    @CurrentUser() user: User,
    @Body() createCheckoutDto: CreateUserCheckoutDto,
    @Req() request: Request,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(url, { ...createCheckoutDto });

    const origin = request.headers.origin;
    if (!origin) {
      return returnBadRequest({
        message: 'Origin is required',
        success: false,
      });
    }

    try {
      const { stripePriceId, quantity } = createCheckoutDto;
      const { emailAddresses, firstName, lastName } = user;
      const email = emailAddresses?.[0]?.emailAddress;

      if (!email) {
        return returnBadRequest({
          message: 'User email is required for checkout',
          success: false,
        });
      }

      // Load the current user's DB record by id (Better Auth: user.id is the Genfeed User.id).
      const dbUser = await this.usersService.findOneSelect(
        { id: user.id },
        { id: true, stripeCustomerId: true },
      );
      if (!dbUser) {
        return returnNotFound('User', user.id);
      }

      // Get or create user's Stripe customer
      let stripeCustomerId = dbUser.stripeCustomerId;

      if (!stripeCustomerId) {
        const name = [firstName, lastName].filter(Boolean).join(' ');
        const stripeCustomer = await this.stripeService.createUserCustomer(
          dbUser.id.toString(),
          email,
          name || undefined,
        );
        stripeCustomerId = stripeCustomer.id;

        // Update user with Stripe customer ID
        await this.usersService.patch(dbUser.id.toString(), {
          stripeCustomerId,
        });
      }

      // Get or create user subscription record
      await this.userSubscriptionsService.getOrCreateSubscription(
        dbUser.id.toString(),
      );

      // Create checkout session
      const successUrl = `${origin}${APP_ROUTES.SETTINGS.CREDITS}&credits=success`;
      const cancelUrl = `${origin}${APP_ROUTES.SETTINGS.CREDITS}`;

      const session = await this.stripeService.createUserPaymentSession({
        cancelUrl,
        quantity,
        stripeCustomerId,
        stripePriceId,
        successUrl,
        userId: dbUser.id.toString(),
      });

      try {
        await this.lifecycleEmailService.recordCheckoutStarted({
          checkoutSessionId: session.id,
          checkoutUrl: session.url,
          source: 'user-checkout',
          userId: dbUser.id.toString(),
        });
      } catch (error: unknown) {
        this.loggerService.warn(
          `${url} lifecycle email checkout-started recording skipped`,
          {
            checkoutSessionId: session.id,
            error: error instanceof Error ? error.message : error,
          },
        );
      }

      return serializeSingle(request, StripeUrlSerializer, session);
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);

      if (error instanceof HttpException) {
        throw error;
      }

      return returnBadRequest({
        error: (error as Error)?.message,
        message: 'Failed to create checkout session',
        success: false,
      });
    }
  }

  @Get('portal')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({ summary: 'Get billing portal URL for user' })
  @ApiResponse({ description: 'Portal URL returned', status: 200 })
  @ApiResponse({ description: 'User or subscription not found', status: 404 })
  async getBillingPortalUrl(
    @CurrentUser() user: User,
    @Req() request: Request,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(url);

    const origin = request.headers.origin;
    if (!origin) {
      return returnBadRequest({
        message: 'Origin is required',
        success: false,
      });
    }

    try {
      // Load the current user's DB record by id (Better Auth: user.id is the Genfeed User.id).
      const dbUser = await this.usersService.findOneSelect(
        { id: user.id },
        { id: true, stripeCustomerId: true },
      );
      if (!dbUser) {
        return returnNotFound('User', user.id);
      }

      if (!dbUser.stripeCustomerId) {
        return returnBadRequest({
          code: 'billing_customer_missing',
          message: 'Billing account needs repair before the portal can open',
          success: false,
        });
      }

      const stripeCustomer = await this.stripeService.retrieveCustomer(
        dbUser.stripeCustomerId,
      );
      if (
        stripeCustomer?.metadata?.type !== 'user' ||
        stripeCustomer.metadata.userId !== String(dbUser.id)
      ) {
        return returnBadRequest({
          code: 'billing_customer_unverified',
          message: 'Billing account needs repair before the portal can open',
          success: false,
        });
      }

      const returnUrl = `${origin}${APP_ROUTES.SETTINGS.CREDITS}`;
      const billingUrl = await this.stripeService.getUserBillingPortalUrl(
        dbUser.stripeCustomerId,
        returnUrl,
      );

      return serializeSingle(request, StripeUrlSerializer, billingUrl);
    } catch (error: unknown) {
      if (error instanceof HttpException) {
        throw error;
      }
      this.loggerService.error(`${url} billing portal unavailable`, {
        category: classifyStripeFailure(error),
      });
      throw new ServiceUnavailableException({
        code: 'billing_provider_unavailable',
        message: 'Billing portal is temporarily unavailable',
      });
    }
  }

  @Get('subscription')
  @ApiKeyReadAccess()
  @ApiOperation({ summary: 'Get user subscription status' })
  @ApiResponse({ description: 'Subscription status returned', status: 200 })
  @ApiResponse({ description: 'User not found', status: 404 })
  async getSubscription(@CurrentUser() user: User, @Req() _request: Request) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(url);

    try {
      // Load the current user's DB record by id (Better Auth: user.id is the Genfeed User.id).
      const dbUser = await this.usersService.findOneSelect(
        { id: user.id },
        { id: true },
      );
      if (!dbUser) {
        return returnNotFound('User', user.id);
      }

      const subscription = await this.userSubscriptionsService.findByUser(
        dbUser.id.toString(),
      );

      // Get user's creator org credit balance
      let balance = 0;
      const creatorOrg = await this.organizationsService.findOneSelect(
        creatorOrganizationOfMemberWhere(dbUser.id),
        { id: true },
      );

      if (creatorOrg) {
        balance = await this.creditsUtilsService.getOrganizationCreditsBalance(
          creatorOrg.id.toString(),
        );
      }
      return {
        data: {
          credits: {
            balance,
          },
          hasSubscription: !!subscription,
          subscription: subscription
            ? {
                cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
                currentPeriodEnd: subscription.currentPeriodEnd,
                status: subscription.status,
                plan: subscription.plan,
              }
            : null,
        },
        success: true,
      };
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);

      if (error instanceof HttpException) {
        throw error;
      }

      return returnInternalServerError(
        `Failed to get subscription: ${(error as Error)?.message}`,
        error,
      );
    }
  }
}

import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';

const neverPaid = vi.hoisted(() => ({ value: true }));
vi.mock(
  '@api/collections/credits/services/never-paid-state.util',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@api/collections/credits/services/never-paid-state.util')
    >()),
    readIsNeverPaid: async () => neverPaid.value,
  }),
);

vi.mock('@api/helpers/utils/response/response.util', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@api/helpers/utils/response/response.util')
    >();
  return {
    ...actual,
    returnBadRequest: vi.fn((data: unknown) => {
      throw new HttpException(data as string, HttpStatus.BAD_REQUEST);
    }),
    returnInternalServerError: vi.fn((msg: string) => {
      throw new HttpException(msg, HttpStatus.INTERNAL_SERVER_ERROR);
    }),
    returnNotFound: vi.fn((name: string, id: string) => {
      throw new HttpException(
        { detail: `${name} ${id} doesn't exist`, title: `${name} not found` },
        HttpStatus.NOT_FOUND,
      );
    }),
    serializeSingle: vi.fn(
      (_req: unknown, _serializer: unknown, data: unknown) => data,
    ),
  };
});

import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import { BillingPayerService } from '@api/collections/billing-accounts/services/billing-payer.service';
import { CustomersService } from '@api/collections/customers/services/customers.service';
import { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import { UsersService } from '@api/collections/users/services/users.service';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { StripeController } from '@api/services/integrations/stripe/controllers/stripe.controller';
import { CheckoutCustomerService } from '@api/services/integrations/stripe/services/checkout-customer.service';
import { OrganizationBillingAccountService } from '@api/services/integrations/stripe/services/organization-billing-account.service';
import { StripeService } from '@api/services/integrations/stripe/services/stripe.service';
import { LifecycleEmailService } from '@api/services/lifecycle-emails/lifecycle-email.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { SUBSCRIPTIONS_SERVICE } from '@genfeedai/contracts/interfaces/billing';
import { testId } from '@helpers/testing/test-id.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import {
  HttpException,
  HttpStatus,
  type INestApplication,
} from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';

describe('StripeController', () => {
  let controller: StripeController;
  let moduleRef: TestingModule;
  let stripeService: {
    createOrganizationCustomer: ReturnType<typeof vi.fn>;
    createPaymentSession: ReturnType<typeof vi.fn>;
    getBillingPortalUrl: ReturnType<typeof vi.fn>;
    findOrganizationCustomers: ReturnType<typeof vi.fn>;
    retrieveCustomer: ReturnType<typeof vi.fn>;
  };
  let subscriptionsService: {
    createForOrganization: ReturnType<typeof vi.fn>;
    findByOrganizationId: ReturnType<typeof vi.fn>;
    patch: ReturnType<typeof vi.fn>;
  };
  let usersService: {
    findOne: ReturnType<typeof vi.fn>;
    findOneSelect: ReturnType<typeof vi.fn>;
  };
  let organizationsService: {
    findOne: ReturnType<typeof vi.fn>;
    findOneSelect: ReturnType<typeof vi.fn>;
  };
  let lifecycleEmailService: {
    recordCheckoutStarted: ReturnType<typeof vi.fn>;
  };
  let customersService: {
    findByOrganizationId: ReturnType<typeof vi.fn>;
    provisionForOrganization: ReturnType<typeof vi.fn>;
    upsertForOrganization: ReturnType<typeof vi.fn>;
  };
  let billingAccountService: {
    resolveExisting: ReturnType<typeof vi.fn>;
    resolveOrProvision: ReturnType<typeof vi.fn>;
  };
  let billingPayer: {
    canAdminister: ReturnType<typeof vi.fn>;
    requirePayer: ReturnType<typeof vi.fn>;
  };
  let billingAccountsService: {
    ensureForOrganization: ReturnType<typeof vi.fn>;
    requireRole: ReturnType<typeof vi.fn>;
    resolveForOrganization: ReturnType<typeof vi.fn>;
  };
  let configService: { get: ReturnType<typeof vi.fn> };

  const mockRequest = {
    headers: { origin: 'https://app.genfeed.ai' },
  } as unknown as Request;
  const mockRequestNoOrigin = { headers: {} } as unknown as Request;
  const orgId = testId('org');
  const userId = 'test-object-id';
  // Better Auth: request.user.id is the Genfeed User.id (JWT sub), not a
  // legacy external auth-provider id.
  const mockUser = {
    emailAddresses: [{ emailAddress: 'test@example.com' }],
    id: userId,
    organizationId: orgId,
    userId: userId.toString(),
  } as unknown as User;

  const mockSubscription = {
    id: 'test-object-id',
    customerId: 'cust_row_1',
    stripeCustomerId: 'cus_test123',
  };

  type Checkout = {
    customer: string;
    metadata: unknown;
    origin: string;
    price: string;
    quantity: number;
    redirects: unknown;
  };
  let checkouts: Checkout[];
  let portals: { customer: string; returnUrl: string }[];
  let checkoutsStarted: unknown[];
  let ensuredAccounts: unknown[];
  let subscriptionWrites: unknown[][];

  beforeEach(async () => {
    checkouts = [];
    portals = [];
    checkoutsStarted = [];
    ensuredAccounts = [];
    subscriptionWrites = [];
    stripeService = {
      createOrganizationCustomer: vi.fn().mockResolvedValue({
        id: 'cus_recreated',
      }),
      createPaymentSession: vi.fn(
        async (
          customer: string,
          price: string,
          origin: string,
          quantity: number,
          redirects: unknown,
          metadata: unknown,
        ) => {
          checkouts.push({
            customer,
            metadata,
            origin,
            price,
            quantity,
            redirects,
          });
          return { id: 'cs_org_1', url: 'https://checkout.stripe.com/session' };
        },
      ),
      getBillingPortalUrl: vi.fn(
        async (customer: string, returnUrl: string) => {
          portals.push({ customer, returnUrl });
          return { url: 'https://billing.stripe.com/portal' };
        },
      ),
      findOrganizationCustomers: vi.fn().mockResolvedValue([]),
      retrieveCustomer: vi.fn().mockResolvedValue({
        id: 'cus_test123',
        metadata: { organizationId: orgId, type: 'organization' },
      }),
    };

    subscriptionsService = {
      createForOrganization: vi.fn(async (...args: unknown[]) => {
        subscriptionWrites.push(['create', ...args]);
        return mockSubscription;
      }),
      findByOrganizationId: vi.fn().mockResolvedValue(mockSubscription),
      patch: vi.fn(async (...args: unknown[]) => {
        subscriptionWrites.push(['patch', ...args]);
        return mockSubscription;
      }),
    };

    usersService = {
      // Post-cutover identity is the canonical Genfeed user id.
      findOne: vi.fn(async (where: { id?: string }) =>
        where.id === userId ? { id: userId } : null,
      ),
      findOneSelect: delegateFindOneSelect(),
    };

    organizationsService = {
      findOne: vi.fn().mockResolvedValue({ id: orgId, label: 'Test Org' }),
      findOneSelect: delegateFindOneSelect(),
    };
    lifecycleEmailService = {
      recordCheckoutStarted: vi.fn(async (event: unknown) => {
        checkoutsStarted.push(event);
      }),
    };

    const findByOrganizationId = vi.fn(async (_organizationId: string) => ({
      id: 'cust_row_1',
      stripeCustomerId: 'cus_test123',
    }));
    const upsertForOrganization = vi.fn(
      async (_organizationId: string, stripeCustomerId: string) => ({
        id: 'cust_row_1',
        stripeCustomerId,
      }),
    );

    customersService = {
      findByOrganizationId,
      provisionForOrganization: vi.fn(
        async (
          organizationId: string,
          provision: (current: string | null) => Promise<string>,
        ) => {
          const current = await findByOrganizationId(organizationId);
          const stripeCustomerId = await provision(
            current?.stripeCustomerId ?? null,
          );
          return await upsertForOrganization(organizationId, stripeCustomerId);
        },
      ),
      upsertForOrganization,
    };

    billingAccountService = {
      resolveExisting: vi.fn().mockResolvedValue({
        customerId: 'cust_row_1',
        stripeCustomerId: 'cus_test123',
      }),
      resolveOrProvision: vi.fn().mockResolvedValue({
        customerId: 'cust_row_1',
        stripeCustomerId: 'cus_test123',
      }),
    };
    billingPayer = {
      canAdminister: vi.fn().mockResolvedValue(true),
      requirePayer: vi.fn().mockResolvedValue(undefined),
    };
    billingAccountsService = {
      ensureForOrganization: vi.fn(async (input: unknown) => {
        ensuredAccounts.push(input);
        return { id: 'ba_1' };
      }),
      requireRole: vi.fn().mockResolvedValue('OWNER'),
      resolveForOrganization: vi.fn().mockResolvedValue({ id: 'ba_1' }),
    };
    configService = {
      get: vi.fn((key: string) => {
        if (key === 'GENFEEDAI_APP_URL') return 'https://app.genfeed.ai';
        if (key === 'STRIPE_PRICE_PAYG') return 'price_payg';
        return undefined;
      }),
    };

    moduleRef = await Test.createTestingModule({
      controllers: [StripeController],
      providers: [
        CheckoutCustomerService,
        {
          provide: LoggerService,
          useValue: { error: vi.fn(), log: vi.fn(), warn: vi.fn() },
        },
        { provide: StripeService, useValue: stripeService },
        { provide: SUBSCRIPTIONS_SERVICE, useValue: subscriptionsService },
        { provide: CustomersService, useValue: customersService },
        { provide: UsersService, useValue: usersService },
        { provide: OrganizationsService, useValue: organizationsService },
        { provide: LifecycleEmailService, useValue: lifecycleEmailService },
        { provide: ConfigService, useValue: configService },
        { provide: PrismaService, useValue: {} },
        {
          provide: OrganizationBillingAccountService,
          useValue: billingAccountService,
        },
        {
          provide: BillingAccountsService,
          useValue: billingAccountsService,
        },
        { provide: BillingPayerService, useValue: billingPayer },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = moduleRef.get<StripeController>(StripeController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('createCheckoutSession', () => {
    const dto = { quantity: 1, stripePriceId: 'price_abc123' };

    it('should create a checkout session successfully', async () => {
      const result = await controller.createCheckoutSession(
        mockUser,
        dto,
        mockRequest,
      );
      expect(result).toEqual({
        id: 'cs_org_1',
        url: 'https://checkout.stripe.com/session',
      });
      // Regression (#1199): the users fake only knows the canonical Genfeed
      // User.id, so a successful checkout proves the lookup used it.
      expect(ensuredAccounts).toEqual([
        { label: 'Test Org', organizationId: orgId, userId },
      ]);
      expect(checkoutsStarted).toEqual([
        {
          checkoutSessionId: 'cs_org_1',
          checkoutUrl: 'https://checkout.stripe.com/session',
          organizationId: orgId,
          source: 'organization-checkout',
          userId,
        },
      ]);
      expect(checkouts).toEqual([
        {
          customer: 'cus_test123',
          metadata: { canManageBilling: true, organizationId: orgId },
          origin: 'https://app.genfeed.ai',
          price: 'price_abc123',
          quantity: 1,
          redirects: undefined,
        },
      ]);
    });

    it('charges the organization the payer was shown', async () => {
      await controller.createCheckoutSession(
        mockUser,
        { ...dto, organizationId: orgId },
        mockRequest,
      );
      expect(checkouts.map(({ metadata }) => metadata)).toEqual([
        { canManageBilling: true, organizationId: orgId },
      ]);
    });

    it('leaves the saved cards alone for an admin without a billing role', async () => {
      billingPayer.canAdminister.mockResolvedValue(false);

      await controller.createCheckoutSession(mockUser, dto, mockRequest);

      expect(checkouts.map(({ metadata }) => metadata)).toEqual([
        { canManageBilling: false, organizationId: orgId },
      ]);
    });

    it('refuses to charge one organization when the payer was shown another', async () => {
      await expect(
        controller.createCheckoutSession(
          mockUser,
          { ...dto, organizationId: testId('other-org') },
          mockRequest,
        ),
      ).rejects.toMatchObject({ status: 403 });
      expect(ensuredAccounts).toEqual([]);
      expect(checkouts).toEqual([]);
    });

    it('opens the $5 start for an organization that never paid', async () => {
      neverPaid.value = true;
      await controller.createCheckoutSession(
        mockUser,
        { offer: 'onboarding-starter', stripePriceId: 'price_payg' },
        mockRequest,
      );
      expect(stripeService.createPaymentSession).toHaveBeenLastCalledWith(
        'cus_test123',
        'price_payg',
        'https://app.genfeed.ai',
        undefined,
        undefined,
        { canManageBilling: true, organizationId: orgId },
        'onboarding-starter',
      );
    });

    it('refuses the $5 start once the organization paid', async () => {
      neverPaid.value = false;
      await expect(
        controller.createCheckoutSession(
          mockUser,
          { offer: 'onboarding-starter', stripePriceId: 'price_payg' },
          mockRequest,
        ),
      ).rejects.toThrow(HttpException);
      expect(checkouts).toEqual([]);
      neverPaid.value = true;
    });

    it('should throw BAD_REQUEST when origin header is missing', async () => {
      await expect(
        controller.createCheckoutSession(mockUser, dto, mockRequestNoOrigin),
      ).rejects.toThrow(HttpException);
    });

    it('should throw BAD_REQUEST when user has no email', async () => {
      const noEmailUser = {
        ...mockUser,
        emailAddresses: [],
      } as unknown as User;
      await expect(
        controller.createCheckoutSession(noEmailUser, dto, mockRequest),
      ).rejects.toThrow(HttpException);
    });

    it('should throw NOT_FOUND when db user does not exist', async () => {
      usersService.findOne.mockResolvedValueOnce(null);
      await expect(
        controller.createCheckoutSession(mockUser, dto, mockRequest),
      ).rejects.toThrow(HttpException);
    });

    it('should create subscription if none exists and org is found', async () => {
      subscriptionsService.findByOrganizationId.mockResolvedValueOnce(null);
      const result = await controller.createCheckoutSession(
        mockUser,
        dto,
        mockRequest,
      );
      expect(subscriptionWrites).toEqual([
        [
          'create',
          { id: orgId, label: 'Test Org' },
          'test@example.com',
          userId,
        ],
      ]);
      expect(result).toEqual({
        id: 'cs_org_1',
        url: 'https://checkout.stripe.com/session',
      });
    });

    it('never creates a second Stripe customer for an org that already has one', async () => {
      subscriptionsService.findByOrganizationId.mockResolvedValueOnce(null);
      subscriptionsService.createForOrganization.mockResolvedValueOnce({
        customerId: 'cust_row_1',
        id: 'test-object-id',
        stripeCustomerId: undefined,
      });

      await controller.createCheckoutSession(mockUser, dto, mockRequest);

      expect(stripeService.createOrganizationCustomer).not.toHaveBeenCalled();
      expect(checkouts).toEqual([
        expect.objectContaining({
          customer: 'cus_test123',
          price: 'price_abc123',
        }),
      ]);
    });

    it('rebinds the single org customer row when the Stripe customer is stale', async () => {
      subscriptionsService.findByOrganizationId.mockResolvedValueOnce({
        customerId: 'cust_row_old',
        id: 'test-object-id',
        stripeCustomerId: 'cus_stale',
      });
      billingAccountService.resolveOrProvision.mockResolvedValueOnce({
        customerId: 'cust_row_1',
        stripeCustomerId: 'cus_recreated',
      });

      await controller.createCheckoutSession(mockUser, dto, mockRequest);

      expect(subscriptionWrites).toEqual([
        ['patch', 'test-object-id', { customerId: 'cust_row_1' }],
      ]);
      expect(checkouts).toEqual([
        expect.objectContaining({
          customer: 'cus_recreated',
          price: 'price_abc123',
        }),
      ]);
    });

    it('should throw NOT_FOUND if subscription missing and org not found', async () => {
      subscriptionsService.findByOrganizationId.mockResolvedValueOnce(null);
      organizationsService.findOne.mockResolvedValueOnce(null);
      await expect(
        controller.createCheckoutSession(mockUser, dto, mockRequest),
      ).rejects.toThrow(HttpException);
    });

    it('should use custom redirect URLs on the app origin', async () => {
      const dtoWithUrls = {
        ...dto,
        cancelUrl: 'https://app.genfeed.ai/pricing',
        successUrl: 'https://app.genfeed.ai/welcome',
      };
      await controller.createCheckoutSession(
        mockUser,
        dtoWithUrls,
        mockRequest,
      );
      expect(checkouts).toEqual([
        expect.objectContaining({
          redirects: {
            cancel: 'https://app.genfeed.ai/pricing',
            success: 'https://app.genfeed.ai/welcome',
          },
        }),
      ]);
    });

    it('ignores redirect URLs on another origin', async () => {
      const dtoWithUrls = {
        ...dto,
        cancelUrl: 'https://cancel.example',
        successUrl: 'https://success.example',
      };
      await controller.createCheckoutSession(
        mockUser,
        dtoWithUrls,
        mockRequest,
      );
      expect(checkouts).toEqual([
        expect.objectContaining({ redirects: undefined }),
      ]);
    });

    it('refuses a request whose Origin header is not an app origin', async () => {
      await expect(
        controller.createCheckoutSession(mockUser, dto, {
          ...mockRequest,
          headers: { origin: 'https://evil.example' },
        } as unknown as Request),
      ).rejects.toThrow('A valid origin is required');
      expect(checkouts).toEqual([]);
    });

    it('should re-throw HttpExceptions from stripe service', async () => {
      stripeService.createPaymentSession.mockRejectedValueOnce(
        new HttpException('Stripe error', HttpStatus.PAYMENT_REQUIRED),
      );
      await expect(
        controller.createCheckoutSession(mockUser, dto, mockRequest),
      ).rejects.toThrow(HttpException);
    });
  });

  describe('createCreditsCheckoutSession', () => {
    it('creates server-priced checkout for an API-key identity', async () => {
      usersService.findOne.mockResolvedValue({
        email: 'api-key-user@example.com',
        id: userId,
      });
      const apiKeyUser = {
        ...mockUser,
        emailAddresses: [],
        isApiKey: true,
      } as unknown as User;

      const result = await controller.createCreditsCheckoutSession(
        apiKeyUser,
        { credits: 5_000 },
        mockRequestNoOrigin,
      );

      expect(result).toEqual({
        id: 'cs_org_1',
        url: 'https://checkout.stripe.com/session',
      });
      expect(checkouts).toEqual([
        {
          customer: 'cus_test123',
          metadata: { canManageBilling: true, organizationId: orgId },
          origin: 'https://app.genfeed.ai',
          price: 'price_payg',
          quantity: 5_000,
          redirects: {
            cancel:
              'https://app.genfeed.ai/agent?settings=organization%2Fcredits',
            success:
              'https://app.genfeed.ai/agent?settings=organization%2Fcredits&credits=success',
          },
        },
      ]);
    });

    it('rejects checkout when managed credit billing is unavailable', async () => {
      configService.get.mockReturnValue(undefined);

      await expect(
        controller.createCreditsCheckoutSession(
          mockUser,
          { credits: 5_000 },
          mockRequestNoOrigin,
        ),
      ).rejects.toMatchObject({ status: HttpStatus.SERVICE_UNAVAILABLE });

      expect(checkouts).toEqual([]);
    });

    it('rejects checkout when the authenticated user no longer exists', async () => {
      usersService.findOne.mockResolvedValueOnce(null);

      await expect(
        controller.createCreditsCheckoutSession(
          mockUser,
          { credits: 5_000 },
          mockRequestNoOrigin,
        ),
      ).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });

      expect(checkouts).toEqual([]);
    });

    it('rejects checkout when neither identity source has an email', async () => {
      usersService.findOne.mockResolvedValueOnce({ id: userId });
      const noEmailUser = {
        ...mockUser,
        emailAddresses: [],
      } as unknown as User;

      await expect(
        controller.createCreditsCheckoutSession(
          noEmailUser,
          { credits: 5_000 },
          mockRequestNoOrigin,
        ),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });

      expect(checkouts).toEqual([]);
    });
  });

  describe('getBillingPortalUrl', () => {
    describe('HTTP query contract', () => {
      let app: INestApplication;

      beforeEach(async () => {
        app = moduleRef.createNestApplication();
        app.use((req: Request, _res: Response, next: NextFunction): void => {
          (req as Request & { user: User }).user = mockUser;
          next();
        });
        app.useGlobalPipes(new ValidationPipe());
        await app.init();
      });

      afterEach(async () => {
        await app.close();
      });

      it('accepts a valid origin-relative returnPath', async () => {
        await request(app.getHttpServer())
          .get('/services/stripe/portal')
          .set('Origin', 'https://app.genfeed.ai')
          .query({
            returnPath: '/acme/~/agent?settings=organization%2Fsubscription',
          })
          .expect(HttpStatus.OK);

        expect(portals).toEqual([
          {
            customer: 'cus_test123',
            returnUrl:
              'https://app.genfeed.ai/acme/~/agent?settings=organization%2Fsubscription',
          },
        ]);
      });

      it('rejects a repeated type-confused returnPath before billing work', async () => {
        await request(app.getHttpServer())
          .get('/services/stripe/portal')
          .set('Origin', 'https://app.genfeed.ai')
          .query({ returnPath: ['/acme/~/settings', '/admin'] })
          .expect(HttpStatus.BAD_REQUEST);

        expect(
          subscriptionsService.findByOrganizationId,
        ).not.toHaveBeenCalled();
        expect(portals).toEqual([]);
      });

      it('rejects an off-origin returnPath before billing work', async () => {
        await request(app.getHttpServer())
          .get('/services/stripe/portal')
          .set('Origin', 'https://app.genfeed.ai')
          .query({ returnPath: 'https://evil.example.com' })
          .expect(HttpStatus.BAD_REQUEST);

        expect(
          subscriptionsService.findByOrganizationId,
        ).not.toHaveBeenCalled();
        expect(portals).toEqual([]);
      });
    });

    it('should return billing portal URL', async () => {
      const result = await controller.getBillingPortalUrl(
        mockUser,
        mockRequest,
        {},
      );
      expect(result).toEqual({ url: 'https://billing.stripe.com/portal' });
    });

    it('should return to the origin root when no returnPath is given', async () => {
      await controller.getBillingPortalUrl(mockUser, mockRequest, {});

      expect(portals).toEqual([
        { customer: 'cus_test123', returnUrl: 'https://app.genfeed.ai' },
      ]);
    });

    it('should append a relative returnPath to the request origin', async () => {
      await controller.getBillingPortalUrl(mockUser, mockRequest, {
        returnPath: '/acme/~/agent?settings=organization%2Fsubscription',
      });

      expect(portals).toEqual([
        {
          customer: 'cus_test123',
          returnUrl:
            'https://app.genfeed.ai/acme/~/agent?settings=organization%2Fsubscription',
        },
      ]);
    });

    it('should throw BAD_REQUEST when origin missing', async () => {
      await expect(
        controller.getBillingPortalUrl(mockUser, mockRequestNoOrigin, {}),
      ).rejects.toThrow(HttpException);
    });

    it('rejects a type-confused Origin header before billing work', async () => {
      const arrayOriginRequest = {
        headers: {
          origin: ['https://evil.example', 'https://app.genfeed.ai'],
        },
      } as unknown as Request;

      await expect(
        controller.getBillingPortalUrl(mockUser, arrayOriginRequest, {}),
      ).rejects.toThrow(HttpException);

      expect(subscriptionsService.findByOrganizationId).not.toHaveBeenCalled();
      expect(portals).toEqual([]);
    });

    it('should throw NOT_FOUND when subscription not found', async () => {
      subscriptionsService.findByOrganizationId.mockResolvedValueOnce(null);
      await expect(
        controller.getBillingPortalUrl(mockUser, mockRequest, {}),
      ).rejects.toThrow(HttpException);
    });

    it('should handle stripe service errors gracefully', async () => {
      stripeService.getBillingPortalUrl.mockRejectedValueOnce(
        new Error('raw provider payload'),
      );
      const error = await controller
        .getBillingPortalUrl(mockUser, mockRequest, {})
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(
        HttpStatus.SERVICE_UNAVAILABLE,
      );
      expect(
        JSON.stringify((error as HttpException).getResponse()),
      ).not.toContain('raw provider payload');
    });
  });
});

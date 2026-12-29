vi.mock('@genfeedai/config/deployment', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@genfeedai/config/deployment')>();

  return {
    ...actual,
    isSelfHostedDeployment: () => false,
  };
});

import { StripeService } from '@api/services/integrations/stripe/services/stripe.service';
import {
  StripeUpcomingInvoiceError,
  StripeUpcomingInvoiceErrorCode,
} from '@api/services/integrations/stripe/services/stripe-upcoming-invoice.error';
import { asConfigService } from '@libs/config/config.mock';
import { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import Stripe from 'stripe';

function stripeResponse<T extends object>(resource: T): Stripe.Response<T> {
  return {
    ...resource,
    lastResponse: {
      headers: {},
      requestId: 'req_test',
      statusCode: 200,
    },
  };
}

function checkoutSessionResponse(
  id: string,
  url: string | null = null,
): Stripe.Response<Stripe.Checkout.Session> {
  const session = {
    id,
    object: 'checkout.session',
    url,
  } as Stripe.Checkout.Session;
  return stripeResponse(session);
}

describe('StripeService', () => {
  let service: StripeService;
  let loggerService: LoggerService;

  beforeEach(async () => {
    const configGetMock = vi.fn((key: string) => {
      const map: Record<string, string> = {
        GENFEEDAI_APP_URL: 'http://localhost:3000',
        STRIPE_API_VERSION: '2026-11-18.endive',
        STRIPE_PRICE_PAYG: 'payg_id',
        STRIPE_PRICE_SUBSCRIPTION_ENTERPRISE_MONTHLY: 'enterprise_id',
        STRIPE_PRICE_SUBSCRIPTION_SCALE_MONTHLY: 'scale_id',
        STRIPE_SECRET_KEY: 'sk_test',
        STRIPE_WEBHOOK_SIGNING_SECRET: 'whsec_test_secret',
      };
      return map[key];
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StripeService,
        { provide: ConfigService, useValue: { get: configGetMock } },
        {
          provide: LoggerService,
          useValue: { error: vi.fn(), log: vi.fn(), warn: vi.fn() },
        },
      ],
    }).compile();

    service = module.get<StripeService>(StripeService);
    loggerService = module.get<LoggerService>(LoggerService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('pins the Stripe client to the endive API version', () => {
    expect(service.stripe.getApiField('version')).toBe('2026-11-18.endive');
  });

  describe('proxy environment', () => {
    const configService = asConfigService({
      get: (key: string) =>
        key === 'STRIPE_SECRET_KEY' ? 'sk_test' : undefined,
    });
    const logger = createMockLogger();

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it('builds the client without an agent when no proxy variable is set', () => {
      vi.stubEnv('NODE_USE_ENV_PROXY', '');
      vi.stubEnv('HTTPS_PROXY', '');

      const client = new StripeService(configService, logger).stripe;

      expect(client.getApiField('agent')).toBeNull();
    });

    it('sends Stripe calls through the proxy when Node proxy support is on', () => {
      vi.stubEnv('NODE_USE_ENV_PROXY', '1');
      vi.stubEnv('HTTPS_PROXY', 'http://127.0.0.1:8899');
      vi.stubEnv('NO_PROXY', 'localhost');

      const client = new StripeService(configService, logger).stripe;

      expect(client.getApiField('agent')).toMatchObject({
        proxy: { href: 'http://127.0.0.1:8899/' },
      });
    });
  });

  describe('createPaymentSession', () => {
    it('restricts checkout to cards via allowed_payment_method_types', async () => {
      const createSpy = vi
        .spyOn(service.stripe.checkout.sessions, 'create')
        .mockResolvedValue(checkoutSessionResponse('sess'));

      await service.createPaymentSession(
        'cust',
        'scale_id',
        'http://origin',
        1,
      );

      const params = createSpy.mock.calls[0]?.[0];
      expect(params).toEqual(
        expect.objectContaining({ allowed_payment_method_types: ['card'] }),
      );
      expect(params).not.toHaveProperty('payment_method_types');
    });

    it.each([
      ['lets', true, 'enabled', 'auto'],
      ['does not let', false, 'disabled', 'never'],
    ])(
      '%s a payer change the saved cards, name and tax IDs when managing billing is %s',
      async (_label, canManageBilling, removal, name) => {
        const createSpy = vi
          .spyOn(service.stripe.checkout.sessions, 'create')
          .mockResolvedValue(checkoutSessionResponse('sess'));

        await service.createPaymentSession(
          'cust',
          'payg_id',
          'http://origin',
          2_000,
          undefined,
          { canManageBilling, organizationId: 'org_1' },
        );

        expect(createSpy.mock.calls[0]?.[0]).toMatchObject({
          saved_payment_method_options: {
            payment_method_remove: removal,
            payment_method_save: 'enabled',
          },
          tax_id_collection: { enabled: canManageBilling },
          // Automatic tax needs the address whoever pays.
          customer_update: { address: 'auto', name },
        });
      },
    );

    it('should pass quantity to stripe checkout', async () => {
      const createSpy = vi
        .spyOn(service.stripe.checkout.sessions, 'create')
        .mockResolvedValue(checkoutSessionResponse('sess'));

      await service.createPaymentSession(
        'cust',
        'payg_id',
        'http://origin',
        2_000,
      );

      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          line_items: [expect.objectContaining({ quantity: 2_000 })],
        }),
      );
    });

    it('sells the agent workspace start at its price, with no bonus, until the given time', async () => {
      const createSpy = vi
        .spyOn(service.stripe.checkout.sessions, 'create')
        .mockResolvedValue(checkoutSessionResponse('sess'));

      await service.createPaymentSession(
        'cust',
        'payg_id',
        'http://origin',
        undefined,
        undefined,
        { organizationId: 'org-1' },
        'agent-signup',
        new Date('2026-12-21T11:00:00.000Z'),
      );

      expect(createSpy.mock.calls[0]?.[0]).toMatchObject({
        expires_at: Date.parse('2026-12-21T11:00:00.000Z') / 1000,
        line_items: [{ price: 'payg_id', quantity: 500 }],
        metadata: { credits: '500', offer: 'agent-signup' },
      });
    });

    it('stamps trusted organization identity on the session and subscription', async () => {
      const createSpy = vi
        .spyOn(service.stripe.checkout.sessions, 'create')
        .mockResolvedValue(checkoutSessionResponse('sess'));

      await service.createPaymentSession(
        'cust',
        'scale_id',
        'http://origin',
        1,
        undefined,
        { organizationId: 'org_1' },
      );

      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining({
            billing_account_type: 'organization',
            billing_organization_id: 'org_1',
          }),
          subscription_data: expect.objectContaining({
            metadata: expect.objectContaining({
              billing_account_type: 'organization',
              billing_organization_id: 'org_1',
            }),
          }),
        }),
      );
    });
  });

  describe('the $5 start', () => {
    it('charges 500 credits and grants 1,000 on the credits price', async () => {
      const createSpy = vi
        .spyOn(service.stripe.checkout.sessions, 'create')
        .mockResolvedValue(checkoutSessionResponse('sess'));

      await service.createPaymentSession(
        'cust',
        'payg_id',
        'http://origin',
        5_000,
        undefined,
        { organizationId: 'org_1' },
        'onboarding-starter',
      );

      const params = createSpy.mock.calls[0]?.[0];
      expect(params?.line_items).toEqual([
        expect.objectContaining({ price: 'payg_id', quantity: 500 }),
      ]);
      expect(params?.metadata).toEqual(
        expect.objectContaining({
          credits: '1000',
          offer: 'onboarding-starter',
          plan_type: 'payg',
        }),
      );
    });

    it('refuses the $5 start on a plan price', async () => {
      await expect(
        service.createPaymentSession(
          'cust',
          'scale_id',
          'http://origin',
          1,
          undefined,
          undefined,
          'onboarding-starter',
        ),
      ).rejects.toThrow('The $5 start is sold on the credits price only.');
    });
  });

  describe('PAYG metadata.credits (flat top-up, no bonus)', () => {
    it('sets metadata.credits to the preset amount for the $1,000 pack (100,000)', async () => {
      const createSpy = vi
        .spyOn(service.stripe.checkout.sessions, 'create')
        .mockResolvedValue(checkoutSessionResponse('sess'));

      await service.createPaymentSession(
        'cust',
        'payg_id',
        'http://origin',
        100_000,
      );

      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining({
            credits: '100000',
            plan_type: 'payg',
          }),
        }),
      );
    });

    it('sets metadata.credits to the preset amount for the $50 pack (5,000)', async () => {
      const createSpy = vi
        .spyOn(service.stripe.checkout.sessions, 'create')
        .mockResolvedValue(checkoutSessionResponse('sess'));

      await service.createPaymentSession(
        'cust',
        'payg_id',
        'http://origin',
        5_000,
      );

      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining({
            credits: '5000',
            plan_type: 'payg',
          }),
        }),
      );
    });

    it('sets metadata.credits equal to quantity for a custom (non-preset) amount', async () => {
      const createSpy = vi
        .spyOn(service.stripe.checkout.sessions, 'create')
        .mockResolvedValue(checkoutSessionResponse('sess'));

      await service.createPaymentSession(
        'cust',
        'payg_id',
        'http://origin',
        12_345,
      );

      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining({
            credits: '12345',
            plan_type: 'payg',
          }),
        }),
      );
    });

    it('opens no promotion codes and applies no discounts on a credit top-up', async () => {
      const createSpy = vi
        .spyOn(service.stripe.checkout.sessions, 'create')
        .mockResolvedValue(checkoutSessionResponse('sess'));

      await service.createPaymentSession(
        'cust',
        'payg_id',
        'http://origin',
        250_000,
      );

      const callArg = createSpy.mock.calls[0][0];
      expect(callArg).not.toHaveProperty('allow_promotion_codes');
      expect(callArg).not.toHaveProperty('discounts');
    });
  });

  describe('PAYG min/max enforcement', () => {
    it('rejects a below-minimum quantity (999 credits) without calling Stripe', async () => {
      const createSpy = vi
        .spyOn(service.stripe.checkout.sessions, 'create')
        .mockResolvedValue(checkoutSessionResponse('sess'));

      await expect(
        service.createPaymentSession('cust', 'payg_id', 'http://origin', 999),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(createSpy).not.toHaveBeenCalled();
    });

    it('accepts the minimum quantity (1,000 credits = $10)', async () => {
      const createSpy = vi
        .spyOn(service.stripe.checkout.sessions, 'create')
        .mockResolvedValue(checkoutSessionResponse('sess'));

      await service.createPaymentSession(
        'cust',
        'payg_id',
        'http://origin',
        1_000,
      );

      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          line_items: [expect.objectContaining({ quantity: 1_000 })],
        }),
      );
    });

    it('accepts the maximum quantity (1,000,000 credits = $10,000)', async () => {
      const createSpy = vi
        .spyOn(service.stripe.checkout.sessions, 'create')
        .mockResolvedValue(checkoutSessionResponse('sess'));

      await service.createPaymentSession(
        'cust',
        'payg_id',
        'http://origin',
        1_000_000,
      );

      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          line_items: [expect.objectContaining({ quantity: 1_000_000 })],
        }),
      );
    });

    it('rejects an above-maximum quantity (1,000,001 credits) without calling Stripe', async () => {
      const createSpy = vi
        .spyOn(service.stripe.checkout.sessions, 'create')
        .mockResolvedValue(checkoutSessionResponse('sess'));

      await expect(
        service.createPaymentSession(
          'cust',
          'payg_id',
          'http://origin',
          1_000_001,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(createSpy).not.toHaveBeenCalled();
    });

    it('enforces the same bounds on the managed PAYG checkout (below min)', async () => {
      const createSpy = vi
        .spyOn(service.stripe.checkout.sessions, 'create')
        .mockResolvedValue(checkoutSessionResponse('sess_managed'));

      await expect(
        service.createManagedPaymentSession({
          email: 'managed@example.com',
          quantity: 999,
          stripePriceId: 'payg_id',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(createSpy).not.toHaveBeenCalled();
    });

    it('enforces the same bounds on the managed PAYG checkout (above max)', async () => {
      const createSpy = vi
        .spyOn(service.stripe.checkout.sessions, 'create')
        .mockResolvedValue(checkoutSessionResponse('sess_managed'));

      await expect(
        service.createManagedPaymentSession({
          email: 'managed@example.com',
          quantity: 1_000_001,
          stripePriceId: 'payg_id',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(createSpy).not.toHaveBeenCalled();
    });
  });

  describe('promotion codes on subscription checkout', () => {
    it('always opens allow_promotion_codes and never force-applies discounts', async () => {
      const createSpy = vi
        .spyOn(service.stripe.checkout.sessions, 'create')
        .mockResolvedValue(checkoutSessionResponse('sess'));

      await service.createPaymentSession('cust', 'scale_id', 'http://origin');

      const callArg = createSpy.mock.calls[0][0];
      expect(callArg?.allow_promotion_codes).toBe(true);
      expect(callArg).not.toHaveProperty('discounts');
    });

    it('still opens the promo field when STRIPE_PROMOTION_CODE_LAUNCH is set', async () => {
      const configGetMock = vi.fn((key: string) => {
        const map: Record<string, string> = {
          GENFEEDAI_APP_URL: 'http://localhost:3000',
          STRIPE_API_VERSION: '2026-11-18.endive',
          STRIPE_PRICE_PAYG: 'payg_id',
          STRIPE_PRICE_SUBSCRIPTION_ENTERPRISE_MONTHLY: 'enterprise_id',
          STRIPE_PRICE_SUBSCRIPTION_SCALE_MONTHLY: 'scale_id',
          STRIPE_PROMOTION_CODE_LAUNCH: 'promo_launch123',
          STRIPE_SECRET_KEY: 'sk_test',
        };
        return map[key];
      });

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          StripeService,
          { provide: ConfigService, useValue: { get: configGetMock } },
          {
            provide: LoggerService,
            useValue: { error: vi.fn(), log: vi.fn() },
          },
        ],
      }).compile();

      const scopedService = module.get<StripeService>(StripeService);

      const createSpy = vi
        .spyOn(scopedService.stripe.checkout.sessions, 'create')
        .mockResolvedValue(checkoutSessionResponse('sess'));

      await scopedService.createPaymentSession(
        'cust',
        'scale_id',
        'http://origin',
      );

      const callArg = createSpy.mock.calls[0][0];
      expect(callArg?.allow_promotion_codes).toBe(true);
      expect(callArg).not.toHaveProperty('discounts');
    });

    it.each(['creator', 'team'])(
      'sells the %s price as a subscription and refuses an unconfigured one',
      async (tier) => {
        const configGetMock = vi.fn((key: string) => {
          const map: Record<string, string> = {
            GENFEEDAI_APP_URL: 'http://localhost:3000',
            STRIPE_API_VERSION: '2026-11-18.endive',
            STRIPE_PRICE_PAYG: 'payg_id',
            [`STRIPE_PRICE_SUBSCRIPTION_${tier.toUpperCase()}_MONTHLY`]: `price_${tier}`,
            STRIPE_SECRET_KEY: 'sk_test',
          };
          return map[key];
        });
        const module: TestingModule = await Test.createTestingModule({
          providers: [
            StripeService,
            { provide: ConfigService, useValue: { get: configGetMock } },
            {
              provide: LoggerService,
              useValue: { error: vi.fn(), log: vi.fn(), warn: vi.fn() },
            },
          ],
        }).compile();
        const tierService = module.get<StripeService>(StripeService);
        const createSpy = vi
          .spyOn(tierService.stripe.checkout.sessions, 'create')
          .mockResolvedValue(checkoutSessionResponse(`sess_${tier}`));

        await tierService.createPaymentSession(
          'cust',
          `price_${tier}`,
          'http://origin',
        );
        expect(createSpy.mock.calls[0][0]?.mode).toBe('subscription');

        createSpy.mockClear();
        await expect(
          tierService.createPaymentSession(
            'cust',
            'price_not_configured',
            'http://origin',
          ),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(createSpy).not.toHaveBeenCalled();
      },
    );

    describe('Pro launch code', () => {
      async function createProService(): Promise<StripeService> {
        const configGetMock = vi.fn((key: string) => {
          const map: Record<string, string> = {
            GENFEEDAI_APP_URL: 'http://localhost:3000',
            STRIPE_API_VERSION: '2026-11-18.endive',
            STRIPE_PRICE_PAYG: 'payg_id',
            STRIPE_PRICE_SUBSCRIPTION_PRO_MONTHLY: 'pro_id',
            STRIPE_PRICE_SUBSCRIPTION_SCALE_MONTHLY: 'scale_id',
            STRIPE_SECRET_KEY: 'sk_test',
          };
          return map[key];
        });

        const module: TestingModule = await Test.createTestingModule({
          providers: [
            StripeService,
            { provide: ConfigService, useValue: { get: configGetMock } },
            {
              provide: LoggerService,
              useValue: { error: vi.fn(), log: vi.fn(), warn: vi.fn() },
            },
          ],
        }).compile();

        return module.get<StripeService>(StripeService);
      }

      function promotionCodeList(
        ids: string[],
        restrictedIds: string[] = [],
      ): Stripe.Response<Stripe.ApiList<Stripe.PromotionCode>> {
        return stripeResponse({
          data: [
            ...restrictedIds.map(
              (id) => ({ customer: 'cus_other', id }) as Stripe.PromotionCode,
            ),
            ...ids.map(
              (id) => ({ customer: null, id }) as Stripe.PromotionCode,
            ),
          ],
          has_more: false,
          object: 'list' as const,
          url: '/v1/promotion_codes',
        });
      }

      it('applies the launch code to the Pro price and drops the entry box', async () => {
        const proService = await createProService();
        vi.spyOn(proService.stripe.promotionCodes, 'list').mockResolvedValue(
          promotionCodeList(['promo_early']) as never,
        );
        const createSpy = vi
          .spyOn(proService.stripe.checkout.sessions, 'create')
          .mockResolvedValue(checkoutSessionResponse('sess'));

        await proService.createPaymentSession(
          'cust',
          'pro_id',
          'http://origin',
        );

        const callArg = createSpy.mock.calls[0][0];
        expect(callArg?.discounts).toEqual([{ promotion_code: 'promo_early' }]);
        expect(callArg).not.toHaveProperty('allow_promotion_codes');
      });

      it('skips a launch code restricted to another customer', async () => {
        const proService = await createProService();
        vi.spyOn(proService.stripe.promotionCodes, 'list').mockResolvedValue(
          promotionCodeList(['promo_open'], ['promo_private']) as never,
        );
        const createSpy = vi
          .spyOn(proService.stripe.checkout.sessions, 'create')
          .mockResolvedValue(checkoutSessionResponse('sess'));

        await proService.createPaymentSession(
          'cust',
          'pro_id',
          'http://origin',
        );

        const callArg = createSpy.mock.calls[0][0];
        expect(callArg?.discounts).toEqual([{ promotion_code: 'promo_open' }]);
      });

      it('falls back to the entry box when only a restricted launch code exists', async () => {
        const proService = await createProService();
        vi.spyOn(proService.stripe.promotionCodes, 'list').mockResolvedValue(
          promotionCodeList([], ['promo_private']) as never,
        );
        const createSpy = vi
          .spyOn(proService.stripe.checkout.sessions, 'create')
          .mockResolvedValue(checkoutSessionResponse('sess'));

        await proService.createPaymentSession(
          'cust',
          'pro_id',
          'http://origin',
        );

        const callArg = createSpy.mock.calls[0][0];
        expect(callArg?.allow_promotion_codes).toBe(true);
        expect(callArg).not.toHaveProperty('discounts');
      });

      it('falls back to the entry box when the launch code is not active', async () => {
        const proService = await createProService();
        vi.spyOn(proService.stripe.promotionCodes, 'list').mockResolvedValue(
          promotionCodeList([]) as never,
        );
        const createSpy = vi
          .spyOn(proService.stripe.checkout.sessions, 'create')
          .mockResolvedValue(checkoutSessionResponse('sess'));

        await proService.createPaymentSession(
          'cust',
          'pro_id',
          'http://origin',
        );

        const callArg = createSpy.mock.calls[0][0];
        expect(callArg?.allow_promotion_codes).toBe(true);
        expect(callArg).not.toHaveProperty('discounts');
      });

      it('falls back to the entry box when the code lookup fails', async () => {
        const proService = await createProService();
        vi.spyOn(proService.stripe.promotionCodes, 'list').mockRejectedValue(
          new Error('stripe unavailable'),
        );
        const createSpy = vi
          .spyOn(proService.stripe.checkout.sessions, 'create')
          .mockResolvedValue(checkoutSessionResponse('sess'));

        await proService.createPaymentSession(
          'cust',
          'pro_id',
          'http://origin',
        );

        const callArg = createSpy.mock.calls[0][0];
        expect(callArg?.allow_promotion_codes).toBe(true);
        expect(callArg).not.toHaveProperty('discounts');
      });

      it('keeps the entry box on the Scale price', async () => {
        const proService = await createProService();
        const listSpy = vi.spyOn(proService.stripe.promotionCodes, 'list');
        const createSpy = vi
          .spyOn(proService.stripe.checkout.sessions, 'create')
          .mockResolvedValue(checkoutSessionResponse('sess'));

        await proService.createPaymentSession(
          'cust',
          'scale_id',
          'http://origin',
        );

        const callArg = createSpy.mock.calls[0][0];
        expect(callArg?.allow_promotion_codes).toBe(true);
        expect(callArg).not.toHaveProperty('discounts');
        expect(listSpy).not.toHaveBeenCalled();
      });
    });

    it('opens the promo field for the Creator subscription tier', async () => {
      const configGetMock = vi.fn((key: string) => {
        const map: Record<string, string> = {
          GENFEEDAI_APP_URL: 'http://localhost:3000',
          STRIPE_API_VERSION: '2026-11-18.endive',
          STRIPE_PRICE_PAYG: 'payg_id',
          STRIPE_PRICE_SUBSCRIPTION_CREATOR_MONTHLY: 'creator_id',
          STRIPE_PRICE_SUBSCRIPTION_SCALE_MONTHLY: 'scale_id',
          STRIPE_PROMOTION_CODE_LAUNCH: 'promo_launch123',
          STRIPE_SECRET_KEY: 'sk_test',
        };
        return map[key];
      });

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          StripeService,
          { provide: ConfigService, useValue: { get: configGetMock } },
          {
            provide: LoggerService,
            useValue: { error: vi.fn(), log: vi.fn() },
          },
        ],
      }).compile();

      const scopedService = module.get<StripeService>(StripeService);

      const createSpy = vi
        .spyOn(scopedService.stripe.checkout.sessions, 'create')
        .mockResolvedValue(checkoutSessionResponse('sess'));
      const listSpy = vi.spyOn(scopedService.stripe.promotionCodes, 'list');

      await scopedService.createPaymentSession(
        'cust',
        'creator_id',
        'http://origin',
      );

      const callArg = createSpy.mock.calls[0][0];
      expect(callArg?.mode).toBe('subscription');
      expect(callArg?.allow_promotion_codes).toBe(true);
      expect(callArg).not.toHaveProperty('discounts');
      expect(listSpy).not.toHaveBeenCalled();
    });

    it('opens the promo field for the enterprise subscription tier', async () => {
      const configGetMock = vi.fn((key: string) => {
        const map: Record<string, string> = {
          GENFEEDAI_APP_URL: 'http://localhost:3000',
          STRIPE_API_VERSION: '2026-11-18.endive',
          STRIPE_PRICE_PAYG: 'payg_id',
          STRIPE_PRICE_SUBSCRIPTION_ENTERPRISE_MONTHLY: 'enterprise_id',
          STRIPE_PRICE_SUBSCRIPTION_SCALE_MONTHLY: 'scale_id',
          STRIPE_PROMOTION_CODE_LAUNCH: 'promo_launch123',
          STRIPE_SECRET_KEY: 'sk_test',
        };
        return map[key];
      });

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          StripeService,
          { provide: ConfigService, useValue: { get: configGetMock } },
          {
            provide: LoggerService,
            useValue: { error: vi.fn(), log: vi.fn() },
          },
        ],
      }).compile();

      const scopedService = module.get<StripeService>(StripeService);

      const createSpy = vi
        .spyOn(scopedService.stripe.checkout.sessions, 'create')
        .mockResolvedValue(checkoutSessionResponse('sess'));

      await scopedService.createPaymentSession(
        'cust',
        'enterprise_id',
        'http://origin',
      );

      const callArg = createSpy.mock.calls[0][0];
      expect(callArg?.allow_promotion_codes).toBe(true);
      expect(callArg).not.toHaveProperty('discounts');
    });
  });

  describe('createManagedPaymentSession', () => {
    it('creates a public managed checkout with customer_email and managed metadata', async () => {
      const createSpy = vi
        .spyOn(service.stripe.checkout.sessions, 'create')
        .mockResolvedValue({
          ...checkoutSessionResponse(
            'sess_managed',
            'https://checkout.stripe.com/pay/managed',
          ),
        });

      await service.createManagedPaymentSession({
        email: 'managed@example.com',
        firstName: 'Vincent',
        quantity: 100_000,
        stripePriceId: 'payg_id',
      });

      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          customer_creation: 'always',
          customer_email: 'managed@example.com',
          line_items: [expect.objectContaining({ quantity: 100_000 })],
          metadata: expect.objectContaining({
            credits: '100000',
            email: 'managed@example.com',
            firstName: 'Vincent',
            plan_type: 'payg',
            type: 'managed_inference',
          }),
          mode: 'payment',
        }),
      );
    });
  });

  describe('constructWebhookEvent', () => {
    const webhookSecret = 'whsec_test_secret';
    const payload = JSON.stringify({
      api_version: '2026-11-18.endive',
      created: 1_700_000_000,
      data: { object: { id: 'in_test', object: 'invoice' } },
      id: 'evt_test_signed',
      livemode: false,
      object: 'event',
      pending_webhooks: 1,
      request: { id: null, idempotency_key: null },
      type: 'invoice.paid',
    });

    it('accepts a representative Stripe-signed payload', async () => {
      const signature = Stripe.webhooks.generateTestHeaderString({
        payload,
        secret: webhookSecret,
      });

      const event = await service.constructWebhookEvent(payload, signature);

      expect(event.id).toBe('evt_test_signed');
      expect(event.type).toBe('invoice.paid');
    });

    it('rejects an invalid signature as BadRequestException', async () => {
      await expect(
        service.constructWebhookEvent(payload, 't=1,v1=deadbeef'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects a missing signature as BadRequestException', async () => {
      await expect(
        service.constructWebhookEvent(payload, undefined),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('treats a missing signing secret as a retryable fault', async () => {
      const configGetMock = vi.fn((key: string) => {
        if (key === 'STRIPE_WEBHOOK_SIGNING_SECRET') {
          return undefined;
        }

        const map: Record<string, string> = {
          STRIPE_API_VERSION: '2026-11-18.endive',
          STRIPE_SECRET_KEY: 'sk_test',
        };
        return map[key];
      });

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          StripeService,
          { provide: ConfigService, useValue: { get: configGetMock } },
          {
            provide: LoggerService,
            useValue: { error: vi.fn(), log: vi.fn() },
          },
        ],
      }).compile();

      const unconfigured = module.get<StripeService>(StripeService);

      await expect(
        unconfigured.constructWebhookEvent(payload, 't=1,v1=deadbeef'),
      ).rejects.toThrow('Stripe webhook signing secret is not configured');
    });

    it('re-throws unexpected construction errors', async () => {
      const unexpected = new Error('sdk exploded');
      vi.spyOn(
        service.stripe.webhooks,
        'constructEventAsync',
      ).mockRejectedValue(unexpected);

      await expect(
        service.constructWebhookEvent(payload, 't=1,v1=deadbeef'),
      ).rejects.toBe(unexpected);
    });
  });

  describe('getUpcomingInvoice', () => {
    const customerId = 'cus_test';
    const subscriptionId = 'sub_test';
    const currentPriceId = 'price_current';
    const newPriceId = 'price_new';
    const previewInvoiceId = 'upcoming_in_test';

    function stripeLineItem(id: string): Stripe.InvoiceLineItem {
      return { id } as Stripe.InvoiceLineItem;
    }

    function upcomingInvoiceResponse(
      lineIds: string[],
      hasMore: boolean,
    ): Stripe.Response<Stripe.Invoice> {
      const invoice = {
        amount_due: 4_200,
        currency: 'usd',
        id: previewInvoiceId,
        lines: {
          data: lineIds.map(stripeLineItem),
          has_more: hasMore,
          object: 'list',
          url: `/v1/invoices/${previewInvoiceId}/lines`,
        },
      } as Stripe.Invoice;
      return stripeResponse(invoice);
    }

    function lineItemsPage(
      lineIds: string[],
      hasMore: boolean,
    ): Stripe.Response<Stripe.ApiList<Stripe.InvoiceLineItem>> {
      const page = {
        data: lineIds.map(stripeLineItem),
        has_more: hasMore,
        object: 'list',
        url: `/v1/invoices/${previewInvoiceId}/lines`,
      } as Stripe.ApiList<Stripe.InvoiceLineItem>;
      return stripeResponse(page);
    }

    beforeEach(() => {
      vi.spyOn(service.stripe.subscriptions, 'retrieve').mockResolvedValue(
        stripeResponse({
          customer: customerId,
          items: {
            data: [
              {
                id: 'si_test',
                price: { id: currentPriceId },
                quantity: 1,
              },
            ],
          },
        } as unknown as Stripe.Subscription),
      );
      vi.spyOn(service.stripe.prices, 'retrieve').mockResolvedValue(
        stripeResponse({
          id: newPriceId,
          recurring: { usage_type: 'licensed' },
        } as unknown as Stripe.Price),
      );
    });

    it('raises a typed customer_mismatch error before asking Stripe for a preview', async () => {
      vi.spyOn(service.stripe.subscriptions, 'retrieve').mockResolvedValue(
        stripeResponse({
          customer: 'cus_other',
          items: { data: [{ id: 'si_test', price: { id: currentPriceId } }] },
        } as unknown as Stripe.Subscription),
      );
      const createPreviewSpy = vi.spyOn(
        service.stripe.invoices,
        'createPreview',
      );
      const errorSpy = vi.spyOn(loggerService, 'error');

      const caught = await service
        .getUpcomingInvoice(
          customerId,
          subscriptionId,
          currentPriceId,
          newPriceId,
        )
        .catch((error: unknown) => error);

      expect(caught).toBeInstanceOf(StripeUpcomingInvoiceError);
      expect((caught as StripeUpcomingInvoiceError).code).toBe(
        StripeUpcomingInvoiceErrorCode.CUSTOMER_MISMATCH,
      );
      expect(createPreviewSpy).not.toHaveBeenCalled();
      // The failure log carries the classified code and ids, never the error.
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('failed'),
        expect.objectContaining({
          code: 'customer_mismatch',
          customerId,
          subscriptionId,
        }),
      );
    });

    it('returns a single-page preview unchanged when has_more is false', async () => {
      vi.spyOn(service.stripe.invoices, 'createPreview').mockResolvedValue(
        upcomingInvoiceResponse(['il_1', 'il_2'], false),
      );
      const listLineItemsSpy = vi.spyOn(
        service.stripe.invoices,
        'listLineItems',
      );

      const preview = await service.getUpcomingInvoice(
        customerId,
        subscriptionId,
        currentPriceId,
        newPriceId,
      );

      expect(listLineItemsSpy).not.toHaveBeenCalled();
      expect(preview.lines.data.map((line) => line.id)).toEqual([
        'il_1',
        'il_2',
      ]);
      expect(preview.lines.has_more).toBe(false);
    });

    it('pages through invoices.listLineItems and sums every proration line when the preview is truncated', async () => {
      vi.spyOn(service.stripe.invoices, 'createPreview').mockResolvedValue(
        upcomingInvoiceResponse(['il_1', 'il_2'], true),
      );
      const listLineItemsSpy = vi
        .spyOn(service.stripe.invoices, 'listLineItems')
        .mockResolvedValueOnce(lineItemsPage(['il_3', 'il_4'], true))
        .mockResolvedValueOnce(lineItemsPage(['il_5'], false));

      const preview = await service.getUpcomingInvoice(
        customerId,
        subscriptionId,
        currentPriceId,
        newPriceId,
      );

      expect(listLineItemsSpy).toHaveBeenCalledTimes(2);
      expect(listLineItemsSpy).toHaveBeenNthCalledWith(
        1,
        previewInvoiceId,
        expect.objectContaining({ limit: 100, starting_after: 'il_2' }),
      );
      expect(listLineItemsSpy).toHaveBeenNthCalledWith(
        2,
        previewInvoiceId,
        expect.objectContaining({ limit: 100, starting_after: 'il_4' }),
      );
      expect(preview.lines.data.map((line) => line.id)).toEqual([
        'il_1',
        'il_2',
        'il_3',
        'il_4',
        'il_5',
      ]);
      expect(preview.lines.has_more).toBe(false);
    });

    it('stops paginating and logs a warning if has_more never resolves to false', async () => {
      vi.spyOn(service.stripe.invoices, 'createPreview').mockResolvedValue(
        upcomingInvoiceResponse(['il_1'], true),
      );
      const warnSpy = vi.spyOn(loggerService, 'warn');
      vi.spyOn(service.stripe.invoices, 'listLineItems').mockResolvedValue(
        lineItemsPage(['il_runaway'], true),
      );

      const preview = await service.getUpcomingInvoice(
        customerId,
        subscriptionId,
        currentPriceId,
        newPriceId,
      );

      expect(preview.lines.has_more).toBe(true);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('has more proration lines'),
        expect.objectContaining({ customerId, subscriptionId }),
      );
    });
  });
});

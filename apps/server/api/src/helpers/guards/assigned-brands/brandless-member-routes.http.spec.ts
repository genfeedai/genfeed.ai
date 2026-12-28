/**
 * What a signed-in member without a brand can still do through the routes that
 * leave the brand limit for a payment or a purchase receipt: the real guard,
 * payer check and receipt lookup, over HTTP.
 */

import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import { BillingPayerService } from '@api/collections/billing-accounts/services/billing-payer.service';
import { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import { SkillsService } from '@api/collections/skills/services/skills.service';
import { UsersService } from '@api/collections/users/services/users.service';
import { AssignedBrandsGuard } from '@api/helpers/guards/assigned-brands/assigned-brands.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { StripeController } from '@api/services/integrations/stripe/controllers/stripe.controller';
import { CheckoutCustomerService } from '@api/services/integrations/stripe/services/checkout-customer.service';
import { OrganizationBillingAccountService } from '@api/services/integrations/stripe/services/organization-billing-account.service';
import { StripeService } from '@api/services/integrations/stripe/services/stripe.service';
import { LifecycleEmailService } from '@api/services/lifecycle-emails/lifecycle-email.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { SkillDownloadController } from '@api/skills-pro/controllers/skill-download.controller';
import { SkillDownloadService } from '@api/skills-pro/services/skill-download.service';
import { SkillRegistryService } from '@api/skills-pro/services/skill-registry.service';
import { BillingAccountMemberRole, MemberRole } from '@genfeedai/contracts';
import { SUBSCRIPTIONS_SERVICE } from '@genfeedai/contracts/interfaces/billing';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';

vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => true,
}));

const APP_URL = 'https://app.genfeed.ai';
const NO_BRAND = 'No brand is assigned to you';
const SKILL = {
  name: 'Image Gen Pro',
  s3Key: 'skills/image-gen-pro.zip',
  slug: 'image-gen-pro',
  version: '1.0.0',
};
const RECEIPTS = [
  { organizationId: 'org-1', receiptId: 'sk_rcpt_own' },
  { organizationId: 'org-2', receiptId: 'sk_rcpt_foreign' },
].map((receipt) => ({
  ...receipt,
  data: { email: 'buyer@example.com' },
  expiresAt: null,
  id: `row-${receipt.receiptId}`,
  productType: 'skill',
  skillSlugs: [SKILL.slug],
}));

const billing = { role: null as BillingAccountMemberRole | null };
const payments: string[] = [];

describe('a member without a brand', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const account = { id: 'account-1', stripeCustomerId: 'cus_1' };
    const module = await Test.createTestingModule({
      controllers: [SkillDownloadController, StripeController],
      providers: [
        BillingPayerService,
        BrandAccessService,
        CheckoutCustomerService,
        SkillDownloadService,
        { provide: APP_GUARD, useClass: AssignedBrandsGuard },
        {
          provide: BillingAccountsService,
          useValue: {
            ensureForOrganization: async () => account,
            resolveForOrganization: async () => account,
          },
        },
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) =>
              ({ GENFEEDAI_APP_URL: APP_URL, STRIPE_PRICE_PAYG: 'price_payg' })[
                key
              ],
          },
        },
        {
          provide: FilesClientService,
          useValue: {
            getPresignedDownloadUrl: async (key: string) =>
              `https://files.example.com/${key}`,
          },
        },
        {
          provide: LifecycleEmailService,
          useValue: { recordCheckoutStarted: async () => undefined },
        },
        {
          provide: LoggerService,
          useValue: { error: vi.fn(), log: vi.fn(), warn: vi.fn() },
        },
        {
          provide: OrganizationBillingAccountService,
          useValue: {
            resolveOrProvision: async () => ({
              customerId: 'customer-1',
              stripeCustomerId: 'cus_1',
            }),
          },
        },
        {
          provide: OrganizationsService,
          useValue: {
            findOne: async () => ({
              billingAccountId: 'account-1',
              id: 'org-1',
              label: 'Acme',
            }),
          },
        },
        {
          provide: PrismaService,
          useValue: asPrismaService({
            billingAccountMember: {
              findFirst: async () => (billing.role ? billing : null),
            },
            member: {
              findFirst: async () => ({
                brands: [],
                role: { key: MemberRole.CREATOR },
              }),
            },
            skillReceipt: {
              findFirst: async ({
                where,
              }: {
                where: { id?: string; OR?: { receiptId?: string }[] };
              }) =>
                RECEIPTS.find(
                  (receipt) =>
                    receipt.id === where.id ||
                    receipt.receiptId === where.OR?.[0]?.receiptId,
                ) ?? null,
              updateMany: async () => ({ count: 1 }),
            },
          }),
        },
        {
          provide: SkillRegistryService,
          useValue: {
            getRegistry: async () => ({ skills: [SKILL] }),
            getSkillBySlug: () => SKILL,
          },
        },
        { provide: SkillsService, useValue: {} },
        {
          provide: StripeService,
          useValue: {
            createPaymentSession: async (customer: string) => {
              payments.push(customer);
              return { id: 'cs_1', url: 'https://checkout.stripe.com/cs_1' };
            },
          },
        },
        {
          provide: SUBSCRIPTIONS_SERVICE,
          useValue: {
            findByOrganizationId: async () => ({
              customerId: 'customer-1',
              id: 'subscription-1',
              stripeCustomerId: 'cus_1',
            }),
          },
        },
        {
          provide: UsersService,
          useValue: {
            findOneSelect: async () => ({
              email: 'member@example.com',
              id: 'user-1',
            }),
          },
        },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication();
    app.use((req: Request, _res: Response, next: NextFunction) => {
      Object.assign(req, {
        user: {
          brandId: '',
          emailAddresses: [{ emailAddress: 'member@example.com' }],
          id: 'user-1',
          organizationId: 'org-1',
          userId: 'user-1',
        },
      });
      next();
    });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    billing.role = null;
    payments.length = 0;
  });

  const post = (path: string, body: object) =>
    request(app.getHttpServer()).post(path).set('Origin', APP_URL).send(body);

  describe.each([
    ['/services/stripe/checkout', { quantity: 1, stripePriceId: 'price_1' }],
    ['/services/stripe/credits/checkout', { credits: 5_000 }],
  ])('%s', (path, body) => {
    it('refuses one without a billing role', async () => {
      const response = await post(path, body).expect(403);

      expect(response.body.message).toBe(
        'An owner or admin of this workspace can do this.',
      );
      expect(payments).toEqual([]);
    });

    it('lets one who administers the billing account pay', async () => {
      billing.role = BillingAccountMemberRole.ADMINISTRATOR;

      await post(path, body).expect(201);

      expect(payments).toEqual(['cus_1']);
    });
  });

  it('verifies and downloads a skill with a valid receipt', async () => {
    const verified = await post('/skills-pro/verify', {
      receiptId: 'sk_rcpt_own',
    }).expect(201);
    expect(verified.body).toMatchObject({ skills: [SKILL.slug], valid: true });

    const downloaded = await post('/skills-pro/download', {
      receiptId: 'sk_rcpt_own',
      skillSlug: SKILL.slug,
    }).expect(201);
    expect(downloaded.body.downloadUrl).toContain(SKILL.s3Key);
  });

  it("refuses another organization's receipt", async () => {
    const verified = await post('/skills-pro/verify', {
      receiptId: 'sk_rcpt_foreign',
    }).expect(201);
    expect(verified.body).toMatchObject({ skills: [], valid: false });

    await post('/skills-pro/download', {
      receiptId: 'sk_rcpt_foreign',
      skillSlug: SKILL.slug,
    }).expect(404);
  });

  it.each([
    ['/skills-pro/install', { receiptId: 'sk_rcpt_own' }],
    ['/skills-pro/rollback', {}],
  ])('cannot use %s', async (path, body) => {
    const response = await post(path, {
      ...body,
      skillSlug: SKILL.slug,
    }).expect(403);

    expect(response.body.message).toContain(NO_BRAND);
  });
});

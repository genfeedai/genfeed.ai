import { randomUUID } from 'node:crypto';
import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import {
  CLAIM_BONUS_REFERENCE_TYPE,
  CreditPaymentReversalService,
} from '@api/collections/credits/services/credit-payment-reversal.service';
import { CreditReservationService } from '@api/collections/credits/services/credit-reservation.service';
import { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import type { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import type { ReferralsService } from '@api/collections/referrals/services/referrals.service';
import type { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import type { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import { StripePaymentWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-payment-webhook.handler';
import type { StripeWebhookSupportService } from '@api/endpoints/webhooks/stripe/handlers/stripe-webhook-support.service';
import { TransactionUtil } from '@api/helpers/utils/transaction/transaction.util';
import type {
  StripeCharge,
  StripeDispute,
} from '@api/services/integrations/stripe/services/stripe.service';
import type { StripePaymentRevenueReferenceService } from '@api/services/integrations/stripe/services/stripe-payment-revenue-reference.service';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { ActivitySource, BillingRevenueSource } from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.CREDIT_BALANCE_TEST_DATABASE_URL;

/** What every test payment cost, in cents. */
const GROSS_CENTS = 10_000;

type Workspace = {
  billingAccountId: string;
  organizationId: string;
  userId: string;
};

describe.skipIf(!connectionString)(
  'a reversed payment takes back its unspent credits only (PostgreSQL)',
  () => {
    const prisma = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;
    const database = () => {
      if (!prisma) throw new Error('A test database URL is required');
      return prisma;
    };
    const logger = createMockLogger();
    let suffix: string;
    let owner: Workspace;
    /** A second organization that can share the owner's billing account. */
    let sibling: Workspace;
    let credits: CreditsUtilsService;
    let handler: StripePaymentWebhookHandler;
    /** Checkout session that settled each payment, as Stripe reports it. */
    let payments: Map<string, string>;
    /** What Stripe holds for each payment intent: its charge and disputes. */
    let charges: Map<string, StripeCharge>;
    let chargeDisputes: StripeDispute[];

    function workspace(role: string): Workspace {
      return {
        billingAccountId: `pr-${role}-billing-${suffix}`,
        organizationId: `pr-${role}-org-${suffix}`,
        userId: `pr-${role}-user-${suffix}`,
      };
    }

    async function seedWorkspace(seed: {
      balance: number;
      earnedBalance?: number;
      heldAmount?: number;
    }): Promise<void> {
      const db = database();
      await db.user.create({
        data: { handle: owner.userId, id: owner.userId },
      });
      await db.billingAccount.create({ data: { id: owner.billingAccountId } });
      await db.organization.create({
        data: {
          billingAccountId: owner.billingAccountId,
          id: owner.organizationId,
          label: owner.organizationId,
          slug: owner.organizationId,
          userId: owner.userId,
        },
      });
      await db.organizationSetting.create({
        data: { organizationId: owner.organizationId },
      });
      await db.creditBalance.create({
        data: {
          balance: seed.balance,
          billingAccountId: owner.billingAccountId,
          earnedBalance: seed.earnedBalance ?? 0,
          heldAmount: seed.heldAmount ?? 0,
          organizationId: owner.organizationId,
          version: 0,
        },
      });
    }

    async function linkSibling(): Promise<void> {
      const db = database();
      await db.organization.create({
        data: {
          billingAccountId: sibling.billingAccountId,
          id: sibling.organizationId,
          label: sibling.organizationId,
          slug: sibling.organizationId,
          userId: sibling.userId,
        },
      });
      await db.organizationSetting.create({
        data: { organizationId: sibling.organizationId },
      });
    }

    const wallet = () =>
      database().creditBalance.findFirstOrThrow({
        select: { balance: true, earnedBalance: true, heldAmount: true },
        where: { isDeleted: false, organizationId: owner.organizationId },
      });

    beforeEach(() => {
      vi.stubEnv('GENFEED_CLOUD', '1');
      suffix = randomUUID();
      owner = workspace('owner');
      sibling = {
        ...workspace('sibling'),
        billingAccountId: owner.billingAccountId,
        userId: owner.userId,
      };
      const prismaService = asPrismaService(database());
      const transaction = new TransactionUtil(prismaService, logger);
      const balance = new CreditBalanceService(prismaService, logger);
      const ledger = new CreditTransactionsService(
        prismaService,
        logger,
        balance,
        {
          invalidate: vi.fn().mockResolvedValue(undefined),
        } as unknown as CacheInvalidationService,
      );
      const socket = {
        emit: vi.fn().mockResolvedValue(undefined),
      } as unknown as NotificationsPublisherService;
      const cache = {
        invalidateForOrganization: vi.fn().mockResolvedValue(undefined),
      } as unknown as AccessBootstrapCacheService;
      const settings = {
        findOneSelect: (
          where: { organizationId: string },
          select: { hasEverHadCredits: true; id: true },
        ) => database().organizationSetting.findFirst({ select, where }),
        patch: (id: string, data: { hasEverHadCredits: boolean }) =>
          database().organizationSetting.update({ data, where: { id } }),
      } as unknown as OrganizationSettingsService;
      const billingAccounts = new BillingAccountsService(prismaService, logger);
      credits = new CreditsUtilsService(
        logger,
        prismaService,
        billingAccounts,
        balance,
        new CreditReservationService(
          prismaService,
          logger,
          balance,
          ledger,
          transaction,
        ),
        ledger,
        settings,
        socket,
        cache,
        transaction,
      );
      payments = new Map();
      charges = new Map();
      chargeDisputes = [];
      handler = new StripePaymentWebhookHandler(
        {
          applyPaymentReversal: async () => undefined,
        } as unknown as ReferralsService,
        logger,
        {
          findCharge: async (payment: { paymentIntentId?: string }) =>
            charges.get(payment.paymentIntentId ?? '') ?? null,
          listDisputes: async (chargeId: string) =>
            chargeDisputes.filter((dispute) => dispute.charge === chargeId),
          resolve: async (paymentIntentId: string) => {
            const revenueObjectId = payments.get(paymentIntentId);
            return revenueObjectId
              ? { grossAmountMinor: GROSS_CENTS, revenueObjectId }
              : null;
          },
        } as unknown as StripePaymentRevenueReferenceService,
        {
          recordRevenueAdjustment: async () => undefined,
        } as unknown as StripeWebhookSupportService,
        new CreditPaymentReversalService(
          prismaService,
          billingAccounts,
          balance,
          ledger,
          transaction,
          socket,
          cache,
          logger,
        ),
      );
    });

    afterEach(async () => {
      vi.unstubAllEnvs();
      const db = database();
      const organizationIds = [owner.organizationId, sibling.organizationId];
      await db.billingRevenueEvent.deleteMany({
        where: { organizationId: { in: organizationIds } },
      });
      await db.activity.deleteMany({
        where: { organizationId: { in: organizationIds } },
      });
      await db.creditTransaction.deleteMany({
        where: { organizationId: { in: organizationIds } },
      });
      await db.creditReservation.deleteMany({
        where: { organizationId: { in: organizationIds } },
      });
      await db.creditBalance.deleteMany({
        where: { organizationId: { in: organizationIds } },
      });
      await db.organizationSetting.deleteMany({
        where: { organizationId: { in: organizationIds } },
      });
      await db.organization.deleteMany({
        where: { id: { in: organizationIds } },
      });
      await db.billingAccount.deleteMany({
        where: {
          id: owner.billingAccountId,
        },
      });
      await db.user.deleteMany({
        where: { id: owner.userId },
      });
    });

    afterAll(async () => {
      await prisma?.$disconnect();
    });

    const inAYear = () => new Date(Date.now() + 365 * 24 * 3_600_000);

    /** A credit pack bought through Checkout, as the webhook grants it. */
    async function buy(
      payment: string,
      amount: number,
      options: { expiresAt?: Date; organizationId?: string } = {},
    ): Promise<void> {
      const sessionId = `cs_${payment}_${suffix}`;
      payments.set(`pi_${payment}`, sessionId);
      await database().billingRevenueEvent.create({
        data: {
          amountMinor: GROSS_CENTS,
          currency: 'usd',
          occurredAt: new Date(),
          organizationId: options.organizationId ?? owner.organizationId,
          source: BillingRevenueSource.CREDIT_PURCHASE,
          stripeObjectId: sessionId,
        },
      });
      await credits.addOrganizationCreditsWithExpiration(
        options.organizationId ?? owner.organizationId,
        amount,
        ActivitySource.PAY_AS_YOU_GO,
        'Credit pack purchase',
        options.expiresAt ?? inAYear(),
        {
          referenceId: sessionId,
          referenceType: 'stripe-checkout-session:organization-payment',
        },
      );
    }

    /** The bonus for claiming the workspace that the payment opened. */
    const addClaimBonus = (payment: string, amount: number) =>
      credits.addOrganizationCreditsWithExpiration(
        owner.organizationId,
        amount,
        CLAIM_BONUS_REFERENCE_TYPE,
        'Bonus for connecting your email',
        new Date(inAYear().getTime() + 60_000),
        {
          referenceId: `cs_${payment}_${suffix}`,
          referenceType: CLAIM_BONUS_REFERENCE_TYPE,
        },
      );

    const refund = (payment: string, refundedCents: number) =>
      handler.handleChargeRefunded({
        amount_refunded: refundedCents,
        id: `ch_${payment}_${suffix}`,
        payment_intent: `pi_${payment}`,
      } as unknown as StripeCharge);

    const disputeOf = (payment: string, status: string, cents: number) =>
      ({
        amount: cents,
        charge: `ch_${payment}_${suffix}`,
        id: `dp_${payment}_${suffix}`,
        payment_intent: `pi_${payment}`,
        status,
      }) as unknown as StripeDispute;

    const openDispute = (
      payment: string,
      status = 'needs_response',
      cents = GROSS_CENTS,
    ) => handler.handleDisputeCreated(disputeOf(payment, status, cents));

    const closeDispute = (
      payment: string,
      status: string,
      cents = GROSS_CENTS,
    ) => handler.handleDisputeClosed(disputeOf(payment, status, cents));

    const spend = (amount: number) =>
      credits.deductCreditsFromOrganization(
        owner.organizationId,
        owner.userId,
        amount,
        'Generation',
      );

    const renewPlan = (amount: number) =>
      credits.resetOrganizationCredits(
        owner.organizationId,
        amount,
        'monthly',
        'Monthly plan renewal',
      );

    const balanceNow = async () => (await wallet()).balance;

    describe('refunds', () => {
      it('takes back every unspent credit on a full refund', async () => {
        await seedWorkspace({ balance: 0 });
        await buy('a', 1000);

        await refund('a', GROSS_CENTS);
        expect(await balanceNow()).toBe(0);
      });

      it('takes back the refunded share, and only the difference as it grows', async () => {
        await seedWorkspace({ balance: 0 });
        await buy('a', 1000);

        await refund('a', 2_500);
        expect(await balanceNow()).toBe(750);
        await refund('a', 6_000);
        expect(await balanceNow()).toBe(400);
        // An older event delivered late changes nothing.
        await refund('a', 2_500);
        expect(await balanceNow()).toBe(400);
      });

      it('changes nothing when the same refund is delivered again', async () => {
        await seedWorkspace({ balance: 0 });
        await buy('a', 1000);

        await refund('a', 4_000);
        await refund('a', 4_000);
        expect(await balanceNow()).toBe(600);
      });

      it('takes the credits once when the same refund arrives twice at the same time', async () => {
        await seedWorkspace({ balance: 0 });
        await buy('a', 1000);

        await Promise.all([refund('a', 4_000), refund('a', 4_000)]);
        expect(await balanceNow()).toBe(600);
      });

      it('takes only what is left when part was spent, and never goes below zero', async () => {
        await seedWorkspace({ balance: 0 });
        await buy('a', 1000);
        await spend(700);

        await refund('a', GROSS_CENTS);
        expect(await balanceNow()).toBe(0);

        await buy('b', 500);
        await refund('a', GROSS_CENTS);
        expect(await balanceNow()).toBe(500);
      });

      it('takes back the unspent part of the bonus that came with the payment', async () => {
        await seedWorkspace({ balance: 0 });
        await buy('a', 1000);
        await addClaimBonus('a', 500);
        await spend(1200);

        await refund('a', GROSS_CENTS);
        await refund('a', GROSS_CENTS);
        expect(await balanceNow()).toBe(0);
      });

      it('leaves the bonus when another payment is refunded', async () => {
        await seedWorkspace({ balance: 0 });
        await buy('a', 1000);
        await addClaimBonus('a', 500);
        await buy('b', 300, {
          expiresAt: new Date(inAYear().getTime() + 120_000),
        });

        await refund('b', GROSS_CENTS);
        expect(await balanceNow()).toBe(1500);
      });

      it('leaves another purchase alone', async () => {
        await seedWorkspace({ balance: 0 });
        await buy('a', 1000);
        await buy('b', 300, {
          expiresAt: new Date(inAYear().getTime() + 60_000),
        });

        await refund('a', GROSS_CENTS);
        expect(await balanceNow()).toBe(300);
      });

      it('leaves plan credits and earned credits alone', async () => {
        await seedWorkspace({ balance: 0 });
        await renewPlan(2000);
        await database().creditBalance.updateMany({
          data: { balance: { increment: 400 }, earnedBalance: 400 },
          where: { organizationId: owner.organizationId },
        });
        await buy('a', 1000);

        await refund('a', GROSS_CENTS);
        expect(await wallet()).toMatchObject({
          balance: 2400,
          earnedBalance: 400,
        });
      });

      it('leaves credits that running work holds', async () => {
        await seedWorkspace({ balance: 0 });
        await buy('a', 1000);
        await database().creditBalance.updateMany({
          data: { heldAmount: 300 },
          where: { organizationId: owner.organizationId },
        });

        await refund('a', GROSS_CENTS);
        expect(await wallet()).toMatchObject({ balance: 300, heldAmount: 300 });
      });

      it('takes back a pack that a plan renewal carried over', async () => {
        await seedWorkspace({ balance: 0 });
        await buy('a', 1000);
        await renewPlan(2000);
        expect(await balanceNow()).toBe(3000);

        await refund('a', GROSS_CENTS);
        expect(await balanceNow()).toBe(2000);
      });

      it('does not carry withdrawn credits into the next plan renewal', async () => {
        await seedWorkspace({ balance: 0 });
        await renewPlan(2000);
        await buy('a', 1000);
        await refund('a', GROSS_CENTS);

        await renewPlan(2000);
        expect(await balanceNow()).toBe(2000);
      });

      it('takes back a pack bought by another organization on the same wallet', async () => {
        await seedWorkspace({ balance: 0 });
        await linkSibling();
        await buy('a', 1000, { organizationId: sibling.organizationId });
        expect(await balanceNow()).toBe(1000);

        await refund('a', GROSS_CENTS);
        expect(await balanceNow()).toBe(0);
      });
    });

    describe('disputes', () => {
      it('takes the credits when it opens, and no more when it is lost', async () => {
        await seedWorkspace({ balance: 0 });
        await buy('a', 1000);
        await buy('b', 300, {
          expiresAt: new Date(inAYear().getTime() + 60_000),
        });

        await openDispute('a');
        expect(await balanceNow()).toBe(300);
        await closeDispute('a', 'lost');
        expect(await balanceNow()).toBe(300);
      });

      it('returns the credits once when it is won', async () => {
        await seedWorkspace({ balance: 0 });
        await buy('a', 1000);
        await spend(400);

        await openDispute('a');
        expect(await balanceNow()).toBe(0);
        await closeDispute('a', 'won');
        await closeDispute('a', 'won');
        expect(await balanceNow()).toBe(600);
        // Its opening, delivered again late, does not take them twice.
        await openDispute('a');
        expect(await balanceNow()).toBe(600);
      });

      it('returns the pack and its bonus once when it is won', async () => {
        await seedWorkspace({ balance: 0 });
        await buy('a', 1000);
        await addClaimBonus('a', 500);
        await spend(400);

        await openDispute('a');
        expect(await balanceNow()).toBe(0);
        await closeDispute('a', 'won');
        await closeDispute('a', 'won');
        expect(await balanceNow()).toBe(1100);
        await openDispute('a');
        expect(await balanceNow()).toBe(1100);
      });

      it('keeps returned credits through the next plan renewal', async () => {
        await seedWorkspace({ balance: 0 });
        await buy('a', 1000);
        await openDispute('a');
        await renewPlan(2000);
        expect(await balanceNow()).toBe(2000);

        await closeDispute('a', 'won');
        await renewPlan(2000);
        expect(await balanceNow()).toBe(3000);
      });

      it('returns nothing when it took nothing', async () => {
        await seedWorkspace({ balance: 0 });
        await buy('a', 1000);

        await closeDispute('a', 'won');
        expect(await balanceNow()).toBe(1000);
        // Its opening, delivered after the win, does not take them either.
        await openDispute('a');
        expect(await balanceNow()).toBe(1000);
      });

      it('leaves the credits during an inquiry, and takes them if that is lost', async () => {
        await seedWorkspace({ balance: 0 });
        await buy('a', 1000);

        await openDispute('a', 'warning_needs_response');
        await closeDispute('a', 'warning_closed');
        expect(await balanceNow()).toBe(1000);

        await closeDispute('a', 'lost');
        expect(await balanceNow()).toBe(0);
      });

      it('takes only what a partial refund before it left', async () => {
        await seedWorkspace({ balance: 0 });
        await buy('a', 1000);

        await refund('a', 5_000);
        await openDispute('a', 'needs_response', 5_000);
        expect(await balanceNow()).toBe(0);
      });
    });

    describe('reversals that arrive before the payment is recorded', () => {
      const stripeHas = (
        payment: string,
        charge: { amountRefunded?: number; dispute?: StripeDispute },
      ) => {
        charges.set(`pi_${payment}`, {
          amount_refunded: charge.amountRefunded ?? 0,
          disputed: Boolean(charge.dispute),
          id: `ch_${payment}_${suffix}`,
          payment_intent: `pi_${payment}`,
        } as unknown as StripeCharge);
        if (charge.dispute) chargeDisputes.push(charge.dispute);
      };
      const recordPayment = async (payment: string, amount: number) => {
        await buy(payment, amount);
        await handler.applyEarlierReversals({
          paymentIntentId: `pi_${payment}`,
        });
      };

      it('takes the credits of a dispute opened first, once, and returns them if it is won', async () => {
        await seedWorkspace({ balance: 0 });
        const dispute = disputeOf('a', 'needs_response', GROSS_CENTS);
        stripeHas('a', { dispute });

        await openDispute('a');
        await recordPayment('a', 1000);
        expect(await balanceNow()).toBe(0);

        await handler.applyEarlierReversals({ paymentIntentId: 'pi_a' });
        expect(await balanceNow()).toBe(0);

        await closeDispute('a', 'won');
        expect(await balanceNow()).toBe(1000);
      });

      it('takes the credits of a refund made first, once', async () => {
        await seedWorkspace({ balance: 0 });
        stripeHas('a', { amountRefunded: GROSS_CENTS });

        await refund('a', GROSS_CENTS);
        await recordPayment('a', 1000);
        expect(await balanceNow()).toBe(0);

        await refund('a', GROSS_CENTS);
        await handler.applyEarlierReversals({ paymentIntentId: 'pi_a' });
        expect(await balanceNow()).toBe(0);
      });
    });
  },
);

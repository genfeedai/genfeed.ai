import { randomUUID } from 'node:crypto';
import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import { CreditReservationService } from '@api/collections/credits/services/credit-reservation.service';
import { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { CreditTransfersService } from '@api/collections/credits/services/credit-transfers.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import type { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import type { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import type { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import { TransactionUtil } from '@api/helpers/utils/transaction/transaction.util';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import {
  ActivitySource,
  CreditTransactionCategory,
  CreditTransferKind,
} from '@genfeedai/contracts';
import { CREATOR_PAYMENT_FEE_BPS } from '@genfeedai/contracts/constants';
import { CreditReservationStatus, PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import * as fc from 'fast-check';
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
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

/** Fixed, so a red CI run can be replayed; the second test draws its own. */
const FIXED_SEED = 11695;
const NUM_RUNS = 25;
const MAX_COMMANDS = 24;
const FUNDER_BALANCE = 1_000_000;
const OPENING_BALANCE = 200;
const REFUND_EXPIRY = new Date('2030-01-01T00:00:00Z');
const PLAN_SOURCE = ActivitySource.SUBSCRIPTION;
const GRANT_SOURCES = [
  PLAN_SOURCE,
  'top-up',
  'promotional',
  'referral',
] as const;

type Workspace = {
  billingAccountId: string;
  organizationId: string;
  userId: string;
};

type ModelReservation = {
  amount: number;
  /** Created already past its expiry, so the expiry sweep takes it. */
  due: boolean;
  id: string;
  settledAmount: number | null;
  status: CreditReservationStatus;
};

type Replay = { label: string; run: () => Promise<void> };

/** What the wallet must hold, written down from the rules and not from the code. */
type Model = {
  balance: number;
  /**
   * Granted outside the plan and not yet replaced by a reset. Spends take plan
   * credits first, so a reset keeps this much, up to what is left unearned.
   */
  besidesPlan: number;
  earned: number;
  earnedSpent: number;
  held: number;
  replays: Replay[];
  reservations: ModelReservation[];
  /**
   * How far under zero resets left the spendable credits (#11691): a reset
   * replaces the balance even when it is less than the open holds. Nothing
   * else lowers spendable credits, so it only shrinks until the next reset.
   */
  shortfall: number;
};

type Real = {
  credits: CreditsUtilsService;
  db: PrismaClient;
  funder: Workspace;
  reservations: CreditReservationService;
  runId: string;
  sequence: { next: () => number };
  subject: Workspace;
  transfers: CreditTransfersService;
};

function isOpen(reservation: ModelReservation): boolean {
  return reservation.status === CreditReservationStatus.RESERVED;
}

function openReservations(model: Model): ModelReservation[] {
  return model.reservations.filter(isOpen);
}

function available(model: Model): number {
  return model.balance - model.held;
}

/** Settlement debt must be repaid before any earned credit is available. */
function credit(model: Model, amount: number, earned: number): void {
  model.balance += amount;
  model.earned = Math.min(model.earned + earned, Math.max(0, model.balance));
}

/** A spend takes earned credits last, so the earned part is clamped to what is left. */
function spend(model: Model, amount: number): void {
  const balance = model.balance - amount;
  const earned = Math.max(0, Math.min(model.earned, balance));
  model.earnedSpent += model.earned - earned;
  model.balance = balance;
  model.earned = earned;
}

class Step implements fc.AsyncCommand<Model, Real, false> {
  constructor(
    private readonly label: string,
    private readonly applicable: (model: Model) => boolean,
    private readonly apply: (model: Model, real: Real) => Promise<void>,
  ) {}

  check(model: Readonly<Model>): boolean {
    return this.applicable(model);
  }

  async run(model: Model, real: Real): Promise<void> {
    await this.apply(model, real);
    await assertInvariants(model, real);
    // Only a reset adds to the shortfall; every other step can only repay it.
    model.shortfall = Math.min(model.shortfall, Math.max(0, -available(model)));
  }

  toString(): string {
    return this.label;
  }
}

async function readWallet(real: Real) {
  return real.db.creditBalance.findFirstOrThrow({
    select: {
      balance: true,
      earnedBalance: true,
      earnedSpent: true,
      heldAmount: true,
    },
    where: { isDeleted: false, organizationId: real.subject.organizationId },
  });
}

async function readLedger(real: Real) {
  return real.db.creditTransaction.findMany({
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      amount: true,
      balanceAfter: true,
      category: true,
      referenceId: true,
      referenceType: true,
    },
    where: { isDeleted: false, organizationId: real.subject.organizationId },
  });
}

/** What the ledger alone says the balance is: signed rows, anchored at each reset. */
function balanceFromLedger(
  rows: Awaited<ReturnType<typeof readLedger>>,
): number {
  let balance = 0;
  for (const row of rows) {
    switch (row.category) {
      case CreditTransactionCategory.ADD:
      case CreditTransactionCategory.REFUND:
      case CreditTransactionCategory.TRANSFER_IN:
        balance += row.amount;
        break;
      case CreditTransactionCategory.DEDUCT:
      case CreditTransactionCategory.EXPIRE:
      case CreditTransactionCategory.TRANSFER_OUT:
        balance -= row.amount;
        break;
      case CreditTransactionCategory.RESET:
        balance = row.balanceAfter ?? Number.NaN;
        break;
      default:
        throw new Error(
          `The model does not know ledger category ${row.category}`,
        );
    }
  }
  return balance;
}

async function assertInvariants(model: Model, real: Real): Promise<void> {
  const wallet = await readWallet(real);
  const reservations = await real.db.creditReservation.findMany({
    where: { isDeleted: false, organizationId: real.subject.organizationId },
  });
  const ledger = await readLedger(real);

  // heldAmount equals the sum of open reservations.
  const openSum = reservations
    .filter((row) => row.status === CreditReservationStatus.RESERVED)
    .reduce((sum, row) => sum + row.amount, 0);
  expect(wallet.heldAmount, 'held amount against open reservations').toBe(
    openSum,
  );

  // Balance equals the sum of the ledger.
  expect(wallet.balance, 'balance against the ledger').toBe(
    balanceFromLedger(ledger),
  );

  // Nothing is spendable below zero, except by what a reset took under the
  // open holds. Settling such a hold takes the balance below zero too (the
  // organization owes it), where the earned part, which sits inside the
  // balance, stays at 0.
  expect(
    wallet.balance - wallet.heldAmount,
    'spendable credits are never negative beyond what a reset took',
  ).toBeGreaterThanOrEqual(-model.shortfall);
  expect(wallet.earnedBalance).toBeGreaterThanOrEqual(0);
  expect(wallet.earnedBalance).toBeLessThanOrEqual(Math.max(0, wallet.balance));

  // The wallet is exactly what the rules say.
  expect(
    {
      balance: wallet.balance,
      earnedBalance: wallet.earnedBalance,
      earnedSpent: wallet.earnedSpent,
      heldAmount: wallet.heldAmount,
    },
    'wallet against the model',
  ).toEqual({
    balance: model.balance,
    earnedBalance: model.earned,
    earnedSpent: model.earnedSpent,
    heldAmount: model.held,
  });
  await expect(
    real.credits.getOrganizationCreditsBalance(real.subject.organizationId),
  ).resolves.toBe(available(model));

  // Every reservation is in exactly one state, and only a settled one charged.
  expect(reservations).toHaveLength(model.reservations.length);
  for (const expected of model.reservations) {
    const row = reservations.find((candidate) => candidate.id === expected.id);
    expect(row?.status, `reservation ${expected.id}`).toBe(expected.status);
    expect(row?.settledAmount ?? null).toBe(expected.settledAmount);
    const charges = ledger.filter(
      (entry) =>
        entry.category === CreditTransactionCategory.DEDUCT &&
        entry.referenceType === 'credit_reservation' &&
        entry.referenceId === expected.id,
    );
    expect(charges, `charges for reservation ${expected.id}`).toHaveLength(
      expected.status === CreditReservationStatus.SETTLED ? 1 : 0,
    );
  }
}

/** Counts every row a replay could add, so "changes nothing" is checked directly. */
async function footprint(real: Real) {
  const [ledger, reservations, wallet, funderLedger] = await Promise.all([
    real.db.creditTransaction.count({
      where: { organizationId: real.subject.organizationId },
    }),
    real.db.creditReservation.count({
      where: { organizationId: real.subject.organizationId },
    }),
    readWallet(real),
    real.db.creditTransaction.count({
      where: { organizationId: real.funder.organizationId },
    }),
  ]);
  return { funderLedger, ledger, reservations, wallet };
}

function key(real: Real, kind: string): string {
  return `${real.runId}-${kind}-${real.sequence.next()}`;
}

const grant = (amount: number, source: (typeof GRANT_SOURCES)[number]) =>
  new Step(
    `grant ${amount} (${source})`,
    () => true,
    async (model, real) => {
      const idempotencyKey = key(real, 'grant');
      const add = () =>
        real.credits.addOrganizationCreditsWithExpiration(
          real.subject.organizationId,
          amount,
          source,
          `Grant ${source}`,
          REFUND_EXPIRY,
          { idempotencyKey },
        );
      await add();
      model.balance += amount;
      if (source !== PLAN_SOURCE) model.besidesPlan += amount;
      model.replays.push({ label: `grant ${idempotencyKey}`, run: add });
    },
  );

const tip = (amount: number) =>
  new Step(
    `tip ${amount} from another organization`,
    () => true,
    async (model, real) => {
      const input = {
        amount,
        idempotencyKey: key(real, 'tip'),
        kind: CreditTransferKind.TIP,
        payeeOrganizationId: real.subject.organizationId,
        payerOrganizationId: real.funder.organizationId,
        payerUserId: real.funder.userId,
      };
      await real.transfers.transfer(input);
      const net =
        amount - Math.floor((amount * CREATOR_PAYMENT_FEE_BPS) / 10_000);
      credit(model, net, net);
      model.replays.push({
        label: `tip ${input.idempotencyKey}`,
        run: async () => {
          await real.transfers.transfer(input);
        },
      });
    },
  );

const deduct = (amount: number) =>
  new Step(
    `deduct ${amount}`,
    () => true,
    async (model, real) => {
      const idempotencyKey = key(real, 'deduct');
      const charge = () =>
        real.credits.deductCreditsFromOrganization(
          real.subject.organizationId,
          real.subject.userId,
          amount,
          'Image generation',
          ActivitySource.SCRIPT,
          { idempotencyKey },
        );
      if (amount > available(model)) {
        await expect(charge()).rejects.toMatchObject({
          errorCode: 'INSUFFICIENT_CREDITS',
        });
        return;
      }
      await charge();
      spend(model, amount);
      model.replays.push({ label: `deduct ${idempotencyKey}`, run: charge });
    },
  );

const refund = (amount: number) =>
  new Step(
    `refund ${amount}`,
    () => true,
    async (model, real) => {
      const idempotencyKey = key(real, 'refund');
      const give = () =>
        real.credits.refundOrganizationCredits(
          real.subject.organizationId,
          amount,
          'generation-refund',
          'Generation failed',
          REFUND_EXPIRY,
          { idempotencyKey },
        );
      await give();
      // A refund puts back the earned credits that spends consumed, up to the refund.
      const restored = Math.min(amount, model.earnedSpent);
      credit(model, amount, restored);
      model.earnedSpent -= restored;
      model.replays.push({ label: `refund ${idempotencyKey}`, run: give });
    },
  );

const reserve = (amount: number, due: boolean) =>
  new Step(
    `reserve ${amount}${due ? ' (already past its expiry)' : ''}`,
    () => true,
    async (model, real) => {
      const idempotencyKey = key(real, 'hold');
      const hold = () =>
        real.credits.reserveCredits({
          actorUserId: real.subject.userId,
          amount,
          description: 'Image generation',
          ...(due ? { expiresAt: new Date(Date.now() - 60_000) } : {}),
          idempotencyKey,
          organizationId: real.subject.organizationId,
          source: ActivitySource.SCRIPT,
          workloadId: idempotencyKey,
          workloadType: 'credit-ledger-property',
        });
      if (amount > available(model)) {
        await expect(hold()).rejects.toMatchObject({
          errorCode: 'INSUFFICIENT_CREDITS',
        });
        return;
      }
      const created = await hold();
      model.held += amount;
      model.reservations.push({
        amount,
        due,
        id: created.id,
        settledAmount: null,
        status: CreditReservationStatus.RESERVED,
      });
      model.replays.push({
        label: `reserve ${idempotencyKey}`,
        run: async () => {
          const again = await hold();
          expect(again.id).toBe(created.id);
        },
      });
    },
  );

const settle = (pick: number, share: number) =>
  new Step(
    `settle open reservation #${pick} at ${share}%`,
    (model) => openReservations(model).length > 0,
    async (model, real) => {
      const open = openReservations(model);
      const target = open[pick % open.length];
      const actualAmount = Math.floor((target.amount * share) / 100);
      const run = async () => {
        await real.credits.settleReservation({
          actorUserId: real.subject.userId,
          actualAmount,
          description: 'Image generation',
          organizationId: real.subject.organizationId,
          reservationId: target.id,
        });
      };
      await run();
      model.held -= target.amount;
      spend(model, actualAmount);
      target.status = CreditReservationStatus.SETTLED;
      target.settledAmount = actualAmount;
      model.replays.push({ label: `settle ${target.id}`, run });
    },
  );

const release = (pick: number) =>
  new Step(
    `release open reservation #${pick}`,
    (model) => openReservations(model).length > 0,
    async (model, real) => {
      const open = openReservations(model);
      const target = open[pick % open.length];
      await real.credits.releaseReservation({
        organizationId: real.subject.organizationId,
        reservationId: target.id,
      });
      model.held -= target.amount;
      target.status = CreditReservationStatus.RELEASED;
    },
  );

const expireDue = () =>
  new Step(
    'sweep the reservations past their expiry',
    (model) => model.reservations.some((entry) => isOpen(entry) && entry.due),
    async (model, real) => {
      await real.reservations.expireDue();
      for (const entry of model.reservations) {
        if (!isOpen(entry) || !entry.due) continue;
        model.held -= entry.amount;
        entry.status = CreditReservationStatus.EXPIRED;
      }
    },
  );

const reset = (plan: number) =>
  new Step(
    `reset to a plan of ${plan}`,
    () => true,
    async (model, real) => {
      const run = () =>
        real.credits.resetOrganizationCredits(
          real.subject.organizationId,
          plan,
          'renewal',
          'Plan renewal',
        );
      // A reset replaces what the plan holds. It keeps the earned credits and
      // what is left of the credits granted outside the plan. It applies under
      // open holds too (#11691): the holds stay, and the wallet is short until
      // they settle.
      const kept = Math.min(
        model.besidesPlan,
        Math.max(0, model.balance - model.earned),
      );
      const next = plan + model.earned + kept;
      await run();
      model.besidesPlan = kept;
      model.balance = next;
      model.shortfall = Math.max(0, model.held - next);
    },
  );

const replay = (pick: number) =>
  new Step(
    `replay earlier call #${pick}`,
    (model) => model.replays.length > 0,
    async (model, real) => {
      const earlier = model.replays[pick % model.replays.length];
      const before = await footprint(real);
      await earlier.run();
      expect(await footprint(real), `a replay of ${earlier.label}`).toEqual(
        before,
      );
    },
  );

const amount = (max: number) => fc.integer({ max, min: 1 });
const index = fc.nat({ max: 50 });

const stepArbitrary: fc.Arbitrary<Step> = fc.oneof(
  {
    arbitrary: fc
      .tuple(amount(500), fc.constantFrom(...GRANT_SOURCES))
      .map(([value, source]) => grant(value, source)),
    weight: 3,
  },
  { arbitrary: fc.integer({ max: 300, min: 10 }).map(tip), weight: 1 },
  { arbitrary: amount(400).map(deduct), weight: 4 },
  { arbitrary: amount(300).map(refund), weight: 2 },
  {
    arbitrary: fc
      .tuple(amount(400), fc.boolean())
      .map(([value, due]) => reserve(value, due)),
    weight: 4,
  },
  {
    arbitrary: fc
      .tuple(index, fc.integer({ max: 100, min: 0 }))
      .map(([pick, share]) => settle(pick, share)),
    weight: 3,
  },
  { arbitrary: index.map(release), weight: 2 },
  { arbitrary: fc.constant(expireDue()), weight: 2 },
  { arbitrary: fc.integer({ max: 600, min: 0 }).map(reset), weight: 2 },
  { arbitrary: index.map(replay), weight: 3 },
);

describe.skipIf(!connectionString)(
  'the credit ledger adds up after any sequence of operations (PostgreSQL)',
  () => {
    const prisma = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;
    const database = () => {
      if (!prisma) throw new Error('A test database URL is required');
      return prisma;
    };
    const logger = createMockLogger();
    let build: () => Pick<Real, 'credits' | 'reservations' | 'transfers'>;
    const workspaces: Workspace[] = [];

    async function seedWorkspace(
      role: string,
      runId: string,
      openingBalance: number,
    ): Promise<Workspace> {
      const db = database();
      const owner: Workspace = {
        billingAccountId: `cl-${role}-billing-${runId}`,
        organizationId: `cl-${role}-org-${runId}`,
        userId: `cl-${role}-user-${runId}`,
      };
      workspaces.push(owner);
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
          balance: openingBalance,
          billingAccountId: owner.billingAccountId,
          earnedBalance: 0,
          heldAmount: 0,
          organizationId: owner.organizationId,
          version: 0,
        },
      });
      // A paid plan grant, so the never-paid rules stay out of the way and a
      // reset replaces the opening balance.
      await db.creditTransaction.create({
        data: {
          amount: openingBalance,
          balanceAfter: openingBalance,
          billingAccountId: owner.billingAccountId,
          category: CreditTransactionCategory.ADD,
          organizationId: owner.organizationId,
          referenceType: 'stripe-invoice',
          source: PLAN_SOURCE,
        },
      });
      return owner;
    }

    async function removeWorkspaces(): Promise<void> {
      const db = database();
      const owners = workspaces.splice(0);
      const organizationIds = owners.map((owner) => owner.organizationId);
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
        where: { id: { in: owners.map((owner) => owner.billingAccountId) } },
      });
      await db.user.deleteMany({
        where: { id: { in: owners.map((owner) => owner.userId) } },
      });
    }

    beforeEach(() => {
      vi.stubEnv('GENFEED_CLOUD', '1');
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
      const reservations = new CreditReservationService(
        prismaService,
        logger,
        balance,
        ledger,
        transaction,
      );
      build = () => ({
        credits: new CreditsUtilsService(
          logger,
          prismaService,
          billingAccounts,
          balance,
          reservations,
          ledger,
          settings,
          socket,
          cache,
          transaction,
        ),
        reservations,
        transfers: new CreditTransfersService(
          billingAccounts,
          balance,
          ledger,
          transaction,
          socket,
          cache,
          logger,
        ),
      });
    });

    afterEach(async () => {
      vi.unstubAllEnvs();
      await removeWorkspaces();
    });

    afterAll(async () => {
      await prisma?.$disconnect();
    });

    async function runSequence(
      commands: Iterable<fc.AsyncCommand<Model, Real, false>>,
    ) {
      const runId = randomUUID();
      const counter = { value: 0 };
      const real: Real = {
        ...build(),
        db: database(),
        funder: await seedWorkspace('funder', runId, FUNDER_BALANCE),
        runId,
        sequence: { next: () => (counter.value += 1) },
        subject: await seedWorkspace('subject', runId, OPENING_BALANCE),
      };
      const model: Model = {
        balance: OPENING_BALANCE,
        besidesPlan: 0,
        earned: 0,
        earnedSpent: 0,
        held: 0,
        replays: [],
        reservations: [],
        shortfall: 0,
      };
      try {
        await fc.asyncModelRun(() => ({ model, real }), commands);
        // Whatever is still open ends in exactly one final state.
        for (const open of openReservations(model)) {
          await real.credits.releaseReservation({
            organizationId: real.subject.organizationId,
            reservationId: open.id,
          });
          model.held -= open.amount;
          open.status = CreditReservationStatus.RELEASED;
        }
        await assertInvariants(model, real);
        expect(model.held).toBe(0);
        return model;
      } finally {
        await removeWorkspaces();
      }
    }

    const sequenceProperty = fc.asyncProperty(
      fc.commands([stepArbitrary], { maxCommands: MAX_COMMANDS }),
      async (commands) => {
        await runSequence(commands);
      },
    );

    it('counts only the tip left after repaying settlement debt as earned', async () => {
      const model = await runSequence([
        reserve(2, false),
        reset(0),
        settle(0, 50),
        tip(10),
      ]);
      expect(model).toMatchObject({ balance: 9, earned: 9, earnedSpent: 0 });
    });

    it('keeps earned credits at zero when a tip and refund leave settlement debt', async () => {
      const model = await runSequence([
        reserve(20, false),
        reset(0),
        settle(0, 100),
        tip(10),
        refund(5),
      ]);
      expect(model).toMatchObject({ balance: -5, earned: 0, earnedSpent: 0 });
    });

    it('applies a reset under larger open holds and keeps the holds', async () => {
      const runId = randomUUID();
      const real: Real = {
        ...build(),
        db: database(),
        funder: await seedWorkspace('funder', runId, FUNDER_BALANCE),
        runId,
        sequence: { next: () => 1 },
        subject: await seedWorkspace('subject', runId, OPENING_BALANCE),
      };
      await real.credits.reserveCredits({
        actorUserId: real.subject.userId,
        amount: 150,
        description: 'Video generation',
        idempotencyKey: `${runId}-hold`,
        organizationId: real.subject.organizationId,
        source: ActivitySource.SCRIPT,
        workloadId: `${runId}-hold`,
        workloadType: 'credit-ledger-property',
      });

      // A renewal to 100 credits while 150 are held goes through (#11691): the
      // renewal is not retried by hand, and the open holds still settle.
      await real.credits.resetOrganizationCredits(
        real.subject.organizationId,
        100,
        'renewal',
        'Plan renewal',
      );
      expect(await readWallet(real)).toMatchObject({
        balance: 100,
        heldAmount: 150,
      });
    });

    it('lets a grant and a release through while the holds exceed the balance', async () => {
      const runId = randomUUID();
      const real: Real = {
        ...build(),
        db: database(),
        funder: await seedWorkspace('funder', runId, FUNDER_BALANCE),
        runId,
        sequence: { next: () => 1 },
        subject: await seedWorkspace('subject', runId, OPENING_BALANCE),
      };
      const hold = await real.credits.reserveCredits({
        actorUserId: real.subject.userId,
        amount: 150,
        description: 'Video generation',
        idempotencyKey: `${runId}-hold`,
        organizationId: real.subject.organizationId,
        source: ActivitySource.SCRIPT,
        workloadId: `${runId}-hold`,
        workloadType: 'credit-ledger-property',
      });
      await real.credits.resetOrganizationCredits(
        real.subject.organizationId,
        100,
        'renewal',
        'Plan renewal',
      );

      // Available is -50 here. A write that raises it, never lowers it, so the
      // overdraft floor must not refuse it: found by the random seed 600962907.
      await real.credits.addOrganizationCreditsWithExpiration(
        real.subject.organizationId,
        1,
        GRANT_SOURCES[0],
        'Grant while short',
        REFUND_EXPIRY,
        { idempotencyKey: `${runId}-grant` },
      );
      await real.credits.releaseReservation({
        organizationId: real.subject.organizationId,
        reservationId: hold.id,
      });

      expect(await readWallet(real)).toMatchObject({
        balance: 101,
        heldAmount: 0,
      });
    });

    describe('a hold settled after a reset left the balance under it', () => {
      async function settleAfterLowReset(
        held: number,
        plan: number,
        actual: number,
      ) {
        const runId = randomUUID();
        const real: Real = {
          ...build(),
          db: database(),
          funder: await seedWorkspace('funder', runId, FUNDER_BALANCE),
          runId,
          sequence: { next: () => 1 },
          subject: await seedWorkspace('subject', runId, OPENING_BALANCE),
        };
        const hold = await real.credits.reserveCredits({
          actorUserId: real.subject.userId,
          amount: held,
          description: 'Video generation',
          idempotencyKey: `${runId}-hold`,
          organizationId: real.subject.organizationId,
          source: ActivitySource.SCRIPT,
          workloadId: `${runId}-hold`,
          workloadType: 'credit-ledger-property',
        });
        await real.credits.resetOrganizationCredits(
          real.subject.organizationId,
          plan,
          'renewal',
          'Plan renewal',
        );
        await real.credits.settleReservation({
          actorUserId: real.subject.userId,
          actualAmount: actual,
          description: 'Video generation',
          organizationId: real.subject.organizationId,
          reservationId: hold.id,
        });
        return real;
      }

      // Decided 2026-11-30 (#11770): the organization owes the difference. The
      // earned part sits inside the balance only while it is positive.
      it('settles in full and leaves the balance negative, the debt repaid first by what is bought next', async () => {
        const real = await settleAfterLowReset(150, 100, 150);

        expect(await readWallet(real)).toMatchObject({
          balance: -50,
          earnedBalance: 0,
          heldAmount: 0,
        });
        await expect(
          real.credits.getOrganizationCreditsBalance(
            real.subject.organizationId,
          ),
        ).resolves.toBe(-50);

        await real.credits.addOrganizationCreditsWithExpiration(
          real.subject.organizationId,
          80,
          'top-up',
          'Top-up while in debt',
          REFUND_EXPIRY,
          { idempotencyKey: `${real.runId}-top-up` },
        );

        expect(await readWallet(real)).toMatchObject({
          balance: 30,
          earnedBalance: 0,
          heldAmount: 0,
        });
      });

      it('settles half of a hold after a reset to nothing (the shrunk counterexample)', async () => {
        const real = await settleAfterLowReset(2, 0, 1);

        expect(await readWallet(real)).toMatchObject({
          balance: -1,
          earnedBalance: 0,
          heldAmount: 0,
        });
      });
    });

    it('moves a balance by a fractional amount', async () => {
      const runId = randomUUID();
      const real: Real = {
        ...build(),
        db: database(),
        funder: await seedWorkspace('funder', runId, FUNDER_BALANCE),
        runId,
        sequence: { next: () => 1 },
        subject: await seedWorkspace('subject', runId, OPENING_BALANCE),
      };

      await real.credits.deductCreditsFromOrganization(
        real.subject.organizationId,
        real.subject.userId,
        0.5,
        'Fractional spend',
        ActivitySource.SCRIPT,
        { idempotencyKey: `${runId}-fraction` },
      );

      expect(await readWallet(real)).toMatchObject({
        balance: OPENING_BALANCE - 0.5,
      });
    });

    // A failure prints the seed and the shortest sequence that breaks a rule.
    it('keeps every rule for a fixed seed', { timeout: 600_000 }, async () => {
      await fc.assert(sequenceProperty, {
        numRuns: NUM_RUNS,
        seed: FIXED_SEED,
      });
    });

    it('keeps every rule for a random seed', { timeout: 600_000 }, async () => {
      await fc.assert(sequenceProperty, { numRuns: NUM_RUNS });
    });
  },
);

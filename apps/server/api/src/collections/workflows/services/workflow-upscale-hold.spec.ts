import type { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { GenerationBillingService } from '@api/collections/credits/services/generation-billing.service';
import type { GenerationHoldRecoveryService } from '@api/collections/credits/services/generation-hold-recovery.service';
import type { GenerationQuoteGroupService } from '@api/collections/credits/services/generation-quote-group.service';
import type { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import { WorkflowUpscaleFundingService } from '@api/collections/workflows/services/workflow-upscale-funding.service';
import type { CreditDeductionQueueService } from '@api/queues/credit-deduction/credit-deduction-queue.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import {
  CreditReservationStatus,
  IngredientCategory,
  IngredientStatus,
} from '@genfeedai/contracts';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config')>()),
  usesMeteredCredits: () => true,
}));

const MINUTE_MS = 60_000;
const OUTPUT = 'output-1';
const ORG = 'org-1';

interface Hold {
  actorUserId: string;
  amount: number;
  createdAt: Date;
  expiresAt: Date;
  id: string;
  metadata: Record<string, unknown>;
  organizationId: string;
  status: CreditReservationStatus;
  workloadId: string | null;
}

/** The real funding and billing services over an in-memory hold and output. */
describe('a workflow video upscale that outlives its two-hour hold', () => {
  let holds: Hold[];
  let output: { generationError: string | null; status: IngredientStatus };
  let charges: Map<string, number>;
  let billing: GenerationBillingService;
  let funding: WorkflowUpscaleFundingService;

  const addHold = (hold: Partial<Hold> & Pick<Hold, 'amount'>): Hold => {
    const row: Hold = {
      actorUserId: 'user-1',
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 120 * MINUTE_MS),
      id: `hold-${holds.length + 1}`,
      metadata: {},
      organizationId: ORG,
      status: CreditReservationStatus.RESERVED,
      workloadId: null,
      ...hold,
    };
    holds.push(row);
    return row;
  };
  const heldCredits = () =>
    holds
      .filter(({ status }) => status === CreditReservationStatus.RESERVED)
      .reduce((sum, { amount }) => sum + amount, 0);
  const minutesLater = (minutes: number) =>
    new Date(Date.now() + minutes * MINUTE_MS);

  beforeEach(async () => {
    holds = [];
    output = { generationError: null, status: IngredientStatus.PROCESSING };
    charges = new Map();
    const outputRow = () => ({
      ...output,
      id: OUTPUT,
      isDeleted: false,
      metadata: { duration: 12.5, height: 768, width: 1024 },
      organizationId: ORG,
      userId: 'user-1',
    });
    const logger = createMockLogger();
    const prisma = asPrismaService({
      $transaction: async () => undefined,
      creditReservation: {
        findMany: async ({ where }: { where: { status: unknown } }) =>
          holds.filter(
            (hold) => hold.workloadId && hold.status === where.status,
          ),
      },
      crunGenerationTask: {
        findFirst: async () => null,
        findMany: async () => [],
      },
      ingredient: {
        findFirst: async () => outputRow(),
        findMany: async ({ where }: { where: Record<string, unknown> }) =>
          where.generationBilling ? [] : [outputRow()],
        updateMany: async ({
          data,
          where,
        }: {
          data: Partial<typeof output>;
          where: { status: IngredientStatus };
        }) => {
          if (output.status !== where.status) return { count: 0 };
          output = { ...output, ...data };
          return { count: 1 };
        },
      },
    });

    billing = new GenerationBillingService(
      {
        bindReservationOutput: async (bind: {
          amount: number;
          expiresAt: Date;
          metadata: Record<string, unknown>;
          reservationId: string;
          workloadId: string;
        }) => {
          const pool = holds.find(({ id }) => id === bind.reservationId);
          if (pool) pool.amount -= bind.amount;
          return addHold({
            amount: bind.amount,
            expiresAt: bind.expiresAt,
            metadata: bind.metadata,
            workloadId: bind.workloadId,
          });
        },
        findReservationForWorkload: async ({
          workloadId,
        }: {
          workloadId: string;
        }) => holds.find((hold) => hold.workloadId === workloadId) ?? null,
        releaseReservation: async ({
          reason,
          reservationId,
        }: {
          reason?: string;
          reservationId: string;
        }) => {
          const hold = holds.find(({ id }) => id === reservationId);
          if (hold?.status === CreditReservationStatus.RESERVED)
            hold.status =
              reason === 'expiry'
                ? CreditReservationStatus.EXPIRED
                : CreditReservationStatus.RELEASED;
        },
        reserveCredits: async ({ amount }: { amount: number }) =>
          addHold({ amount }),
      } as unknown as CreditsUtilsService,
      {
        queueDeduction: async (job: {
          amount: number;
          idempotencyKey: string;
          reservationId?: string;
        }) => {
          charges.set(job.idempotencyKey, job.amount);
          const hold = holds.find(({ id }) => id === job.reservationId);
          if (hold) hold.status = CreditReservationStatus.SETTLED;
        },
      } as unknown as CreditDeductionQueueService,
      prisma,
      logger,
      {
        reconcile: async () => 0,
        reconcileOutput: async () => false,
      } as unknown as GenerationQuoteGroupService,
      {
        recoverAtCeiling: async () => undefined,
      } as unknown as GenerationHoldRecoveryService,
    );
    funding = new WorkflowUpscaleFundingService(
      billing,
      {
        quoteSnapshotByKey: async () => ({ credits: 13 }),
      } as unknown as ModelCreditQuoteService,
      prisma,
      logger,
      {
        copyInS3: async () => undefined,
        getPresignedDownloadUrlForObjectKey: async (key: string) =>
          `https://storage.test/${key}`,
      } as unknown as FilesClientService,
      asConfigService({ isAuthorizedMediaDeliveryEnabled: false }),
    );

    const dispatch = await funding.fund({
      brandId: 'brand-1',
      category: IngredientCategory.VIDEO,
      organizationId: ORG,
      scale: undefined,
      source: {
        category: IngredientCategory.VIDEO,
        id: 'source-1',
        objectKey: 'source-key',
        storageKey: 'source-key',
        storageType: 'videos',
      },
      targetFps: undefined,
      targetResolution: undefined,
      userId: 'user-1',
    });
    await dispatch.bind(OUTPUT);
    await dispatch.releasePool();
  });

  it('keeps the output processing and its credits held after two hours', async () => {
    await billing.reconcile(minutesLater(121));

    expect(output.status).toBe(IngredientStatus.PROCESSING);
    expect(heldCredits()).toBe(13);
    expect(charges.size).toBe(0);
  });

  it('charges the held price once when it finishes after two hours', async () => {
    await billing.reconcile(minutesLater(121));
    output.status = IngredientStatus.GENERATED;

    await billing.settleOutput(OUTPUT, ORG);
    await billing.settleOutput(OUTPUT, ORG);
    await billing.reconcile(minutesLater(130));

    expect([...charges]).toEqual([['media-generation-settle:hold-2', 13]]);
    expect(heldCredits()).toBe(0);
  });

  it('returns the credits without a charge when the provider fails after two hours', async () => {
    await billing.reconcile(minutesLater(121));
    expect(heldCredits()).toBe(13);
    output.status = IngredientStatus.FAILED;

    await billing.releaseOutput(OUTPUT, ORG);
    await billing.reconcile(minutesLater(130));

    expect(heldCredits()).toBe(0);
    expect(charges.size).toBe(0);
  });
});

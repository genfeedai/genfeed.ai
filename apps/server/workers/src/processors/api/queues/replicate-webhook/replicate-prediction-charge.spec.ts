import {
  NOW,
  ORG,
} from '@api/collections/credits/services/credits.world.testing';
import {
  createGenerationBillingWorld,
  type GenerationBillingWorld,
} from '@api/collections/credits/services/generation-billing.world.testing';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { ReplicateGenerationWebhookHandler } from '@api/endpoints/webhooks/replicate/handlers/replicate-generation-webhook.handler';
import { ReplicateWebhookProcessorService } from '@api/endpoints/webhooks/replicate/webhooks.replicate.processor.service';
import { ReplicateWebhookVerificationService } from '@api/endpoints/webhooks/replicate/webhooks.replicate.verification.service';
import { MetadataLookupService } from '@api/endpoints/webhooks/services/metadata-lookup.service';
import { WebhookGenerationSettlementService } from '@api/endpoints/webhooks/services/webhook-generation-settlement.service';
import { WebhooksService } from '@api/endpoints/webhooks/webhooks.service';
import { billableProfile } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  CreditReservationStatus,
  CreditTransactionCategory,
  IngredientCategory,
  IngredientStatus,
} from '@genfeedai/contracts';
import type { CreditDeductionJobData } from '@genfeedai/contracts/queue';
import { quoteModelBillablePricing } from '@genfeedai/pricing';
import { CreditDeductionProcessor } from '@workers/processors/api/queues/credit-deduction/credit-deduction.processor';
import { ReplicateWebhookProcessor } from '@workers/processors/api/queues/replicate-webhook/replicate-webhook.processor';
import type { Job } from 'bullmq';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const PREDICTION = 'prediction1';
const OUTPUT_URL = 'https://replicate.delivery/pbxt/abc/out.mp4';
const { RELEASED, RESERVED, SETTLED } = CreditReservationStatus;

/**
 * A Replicate callback from the queue to the ledger. The workers, the webhook
 * services, the library rows and the billing are real; Replicate's API, the
 * file store and what users are told are fakes.
 */
describe('the charge of a Replicate prediction', () => {
  let world: GenerationBillingWorld;
  let webhooks: ReplicateWebhookProcessor;
  let charges: CreditDeductionProcessor;
  /** What Replicate itself says about the prediction. */
  let prediction: Row;

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    world = createGenerationBillingWorld();
    prediction = { id: PREDICTION, status: 'processing' };
    const { logger, prisma } = world;
    const ignore = async () => undefined;

    const metadata = new MetadataService(prisma, logger);
    const ingredients = new IngredientsService(prisma, logger, {
      get: () => undefined,
    } as never);
    const publisher = {
      publishMediaFailed: ignore,
      publishVideoComplete: ignore,
    } as never;
    const assets = { findOne: async () => null } as never;
    const service = new WebhooksService(
      { updateFailureActivity: ignore, updateSuccessActivity: ignore } as never,
      assets,
      { triggerAutoMergeIfReady: ignore } as never,
      { invalidateByTags: ignore } as never,
      { ingredientsEndpoint: 'https://cdn.example.com' } as never,
      {} as never,
      new WebhookGenerationSettlementService(
        world.billing,
        { recordGenerationCost: ignore } as never,
        logger,
      ),
      ingredients,
      logger,
      {
        uploadAndUpdateMetadata: async (id: string) => ({
          s3Key: `ingredients/${id}`,
        }),
      } as never,
      new MetadataLookupService(metadata, ingredients, publisher, logger),
      metadata,
      { dispatch: ignore } as never,
      {
        findNotificationOwner: ignore,
        findStoryboardContext: async () => null,
        notifyBotGatewayFailureIfNeeded: ignore,
        notifyBotGatewayIfNeeded: ignore,
        triggerAutoEvaluationIfEnabled: ignore,
      } as never,
      publisher,
    );
    webhooks = new ReplicateWebhookProcessor(
      new ReplicateWebhookProcessorService(
        logger,
        { findOne: async () => null } as never,
        publisher,
        {} as never,
        new ReplicateGenerationWebhookHandler(
          logger,
          ingredients,
          metadata,
          {} as never,
          assets,
          service,
          publisher,
          {} as never,
          {} as never,
        ),
        new ReplicateWebhookVerificationService(
          {} as never,
          { get: () => 'key' } as never,
          logger,
          { getPrediction: async () => prediction } as never,
        ),
      ),
      logger,
    );
    charges = new CreditDeductionProcessor(
      world.service,
      {} as never,
      {} as never,
      {} as never,
      logger,
      prisma as never,
      { resolve: async () => ({ threshold: null }) } as never,
      { grantBestEffort: ignore } as never,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Replicate reports how the prediction ended, and reports it again. */
  const callBack = async (ending: Row) => {
    prediction = { id: PREDICTION, ...ending };
    for (let delivery = 0; delivery < 2; delivery += 1)
      await webhooks.process({
        data: {
          signedPayload: { ...prediction, model: 'owner/video' },
        },
        id: 'webhook',
      } as never);
  };
  /** The hold sweep, then the charge queue with each job delivered twice. */
  const workOff = async () => {
    await world.billing.reconcile(new Date(NOW.getTime() + 60_000));
    for (const data of [...world.jobs, ...world.jobs])
      await charges.process({
        attemptsMade: 0,
        data,
        id: data.jobId,
        opts: { attempts: 3 },
      } as unknown as Job<CreditDeductionJobData>);
  };
  const outputs = () => world.rows('ingredient');
  const holds = () => world.rows('creditReservation');
  const ledger = () => world.rows('creditTransaction');

  const seedVideo = (id: string, externalId: string, columns: Row = {}) =>
    world.seedOutput(
      id,
      {
        category: IngredientCategory.VIDEO,
        status: IngredientStatus.PROCESSING,
        ...columns,
      },
      { externalId, externalProvider: 'replicate' },
    );
  const seedSingle = () => {
    seedVideo('video', PREDICTION);
    world.seedOutputHold('video');
  };
  /** Two outputs of one prediction, paid from the hold of one quote. */
  const seedBatch = () => {
    const quote = quoteModelBillablePricing(
      billableProfile({ cost: 3 }),
      {
        modelKey: 'test/model',
        outputs: 2,
        provider: 'replicate',
        requests: 2,
      },
      1,
      NOW.toISOString(),
    );
    if (quote.status !== 'priced') throw new Error(quote.reason);
    for (const outputIndex of [0, 1])
      seedVideo(`video-${outputIndex}`, `${PREDICTION}_${outputIndex}`, {
        generationBilling: {
          kind: 'quote-group',
          outputIndex,
          reservationId: 'pool',
        },
      });
    world.seedOutputHold('batch', {
      amount: 6,
      id: 'pool',
      metadata: {
        boundOutputIds: ['video-0', 'video-1'],
        dispatchClosed: true,
        modelQuote: quote.snapshot,
      },
      workloadId: null,
      workloadType: 'media-generation-group',
    });
  };

  const endings: Array<[string, Row, string]> = [
    ['failed', { error: 'Out of memory', status: 'failed' }, 'Out of memory'],
    ['cancelled', { status: 'canceled' }, 'Generation was canceled'],
  ];

  describe.each([
    ['single output', seedSingle],
    ['batch', seedBatch],
  ])('of a %s', (_kind, seed) => {
    it.each(endings)(
      'is nothing when Replicate %s it',
      async (_case, ending, reason) => {
        seed();
        expect(holds()).toMatchObject([{ status: RESERVED }]);

        await callBack(ending);

        for (const output of outputs())
          expect(output).toMatchObject({
            generationError: reason,
            status: IngredientStatus.FAILED,
          });
        await workOff();
        expect(holds()).toMatchObject([{ status: RELEASED }]);
        expect(ledger()).toEqual([]);
        expect(world.wallet).toMatchObject({ balance: 100, heldAmount: 0 });
      },
    );
  });

  it('is taken once when the prediction succeeds', async () => {
    seedSingle();

    await callBack({ output: OUTPUT_URL, status: 'succeeded' });
    await workOff();

    expect(outputs()).toMatchObject([{ status: IngredientStatus.GENERATED }]);
    expect(holds()).toMatchObject([{ status: SETTLED }]);
    expect(ledger()).toMatchObject([
      {
        amount: 4,
        category: CreditTransactionCategory.DEDUCT,
        organizationId: ORG,
      },
    ]);
    expect(world.wallet).toMatchObject({ balance: 96, heldAmount: 0 });
  });
});

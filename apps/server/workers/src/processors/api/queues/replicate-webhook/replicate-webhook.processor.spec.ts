import type { ModelRegistrationService } from '@api/collections/models/services/model-registration.service';
import type { TrainingsService } from '@api/collections/trainings/services/trainings.service';
import type { ReplicateGenerationWebhookHandler } from '@api/endpoints/webhooks/replicate/handlers/replicate-generation-webhook.handler';
import { ReplicateWebhookProcessorService } from '@api/endpoints/webhooks/replicate/webhooks.replicate.processor.service';
import type { ReplicateWebhookVerificationService } from '@api/endpoints/webhooks/replicate/webhooks.replicate.verification.service';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { IngredientStatus, TrainingStatus } from '@genfeedai/contracts';
import type { ReplicateWebhookJobData } from '@genfeedai/contracts/queue';
import type { LoggerService } from '@libs/logger/logger.service';
import { ReplicateWebhookProcessor } from '@workers/processors/api/queues/replicate-webhook/replicate-webhook.processor';
import type { Job } from 'bullmq';
import { beforeEach, describe, expect, it } from 'vitest';

type Row = Record<string, unknown>;

describe('ReplicateWebhookProcessor', () => {
  let trainings: Row[];
  let completed: [Row, string | undefined][];
  let failed: [Row, string | undefined][];
  let deferred: Row[];
  let trainingStatuses: unknown[][];
  let warnings: unknown[][];
  let nextCompletionError: Error | null;
  let authoritativeRecords: Map<string, Row | null>;
  let processor: ReplicateWebhookProcessor;

  beforeEach(() => {
    trainings = [];
    completed = [];
    failed = [];
    deferred = [];
    trainingStatuses = [];
    warnings = [];
    nextCompletionError = null;
    authoritativeRecords = new Map();

    const logger = {
      error: () => undefined,
      log: () => undefined,
      warn: (...entry: unknown[]) => {
        warnings.push(entry);
      },
    } as unknown as LoggerService;

    const processorService = new ReplicateWebhookProcessorService(
      logger,
      {
        findOne: async ({ externalId }: Row) =>
          trainings.find((row) => row.externalId === externalId) ?? null,
        patch: async (id: string, data: Row) =>
          Object.assign(trainings.find((row) => row.id === id) as Row, data),
      } as unknown as TrainingsService,
      {
        publishTrainingStatus: async (...args: unknown[]) => {
          trainingStatuses.push(args);
        },
      } as unknown as NotificationsPublisherService,
      {
        createFromTraining: async () => undefined,
      } as unknown as ModelRegistrationService,
      {
        handleCompleted: async (payload: Row, continuation?: string) => {
          if (nextCompletionError) {
            throw nextCompletionError;
          }
          completed.push([payload, continuation]);
        },
        handleFailed: async (payload: Row, continuation?: string) => {
          failed.push([payload, continuation]);
        },
      } as unknown as ReplicateGenerationWebhookHandler,
      {
        deferUntrustedDelivery: async (payload: Row) => {
          deferred.push(payload);
        },
        resolveTrustedPayload: async (payload: Row) =>
          authoritativeRecords.has(String(payload.id))
            ? authoritativeRecords.get(String(payload.id))
            : payload,
      } as unknown as ReplicateWebhookVerificationService,
    );

    processor = new ReplicateWebhookProcessor(processorService, logger);
  });

  it('verifies and routes a queued prediction completion job', async () => {
    const job = {
      data: {
        signedPayload: {
          id: 'pred_worker_1',
          model: 'owner/model',
          output: ['https://replicate.delivery/out.png'],
          status: 'succeeded',
        },
        workflowContinuationId: 'wf-cont-42',
      },
      id: 'replicate-webhook-pred_worker_1-succeeded',
    } as unknown as Job<ReplicateWebhookJobData>;

    await processor.process(job);

    expect(completed).toEqual([
      [
        expect.objectContaining({ id: 'pred_worker_1', status: 'succeeded' }),
        'wf-cont-42',
      ],
    ]);
    expect(failed).toEqual([]);
  });

  it('routes a queued training job through training finalization', async () => {
    trainings = [
      {
        config: { steps: 500 },
        externalId: 'train_worker_1',
        id: 'train-row-1',
        stage: 'TRAINING',
        userId: 'user-7',
      },
    ];
    authoritativeRecords.set('train_worker_1', {
      id: 'train_worker_1',
      output: { version: 'owner/lora:v1' },
      status: 'succeeded',
    });

    await processor.process({
      data: {
        signedPayload: { id: 'train_worker_1', status: 'succeeded' },
      },
      id: 'replicate-webhook-train_worker_1-succeeded',
    } as unknown as Job<ReplicateWebhookJobData>);

    expect(trainings[0]).toMatchObject({
      config: {
        model: 'owner/lora:v1',
        status: TrainingStatus.COMPLETED,
        steps: 500,
        trainedModelVersion: 'owner/lora:v1',
      },
      stage: 'READY',
    });
    expect(trainingStatuses).toEqual([
      [
        'train-row-1',
        IngredientStatus.GENERATED,
        'user-7',
        expect.objectContaining({ status: TrainingStatus.COMPLETED }),
      ],
    ]);
  });

  it('re-throws transient finalization errors so BullMQ retries the job', async () => {
    nextCompletionError = new Error('S3 upload timed out');

    await expect(
      processor.process({
        data: {
          signedPayload: {
            id: 'pred_transient',
            model: 'owner/model',
            status: 'succeeded',
          },
        },
        id: 'replicate-webhook-pred_transient-succeeded',
      } as unknown as Job<ReplicateWebhookJobData>),
    ).rejects.toThrow('S3 upload timed out');
  });

  it('ignores malformed payloads without triggering retries', async () => {
    await expect(
      processor.process({
        data: {} as ReplicateWebhookJobData,
        id: 'bad-job-1',
      } as unknown as Job<ReplicateWebhookJobData>),
    ).resolves.toBeUndefined();

    expect(warnings).toHaveLength(1);
    expect(completed).toEqual([]);
    expect(failed).toEqual([]);
    expect(deferred).toEqual([]);
  });
});

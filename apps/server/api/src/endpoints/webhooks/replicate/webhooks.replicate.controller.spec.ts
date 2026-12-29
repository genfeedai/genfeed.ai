import { createHmac } from 'node:crypto';
import type { ModelRegistrationService } from '@api/collections/models/services/model-registration.service';
import type { TrainingsService } from '@api/collections/trainings/services/trainings.service';
import type { ReplicateGenerationWebhookHandler } from '@api/endpoints/webhooks/replicate/handlers/replicate-generation-webhook.handler';
import { ReplicateWebhookController } from '@api/endpoints/webhooks/replicate/webhooks.replicate.controller';
import { ReplicateWebhookProcessorService } from '@api/endpoints/webhooks/replicate/webhooks.replicate.processor.service';
import type { ReplicateWebhookVerificationService } from '@api/endpoints/webhooks/replicate/webhooks.replicate.verification.service';
import {
  buildReplicateWebhookJobId,
  ReplicateWebhookQueueService,
} from '@api/endpoints/webhooks/replicate/webhooks.replicate-queue.service';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { IngredientStatus, TrainingStatus } from '@genfeedai/contracts';
import type { ReplicateWebhookJobData } from '@genfeedai/contracts/queue';
import { asConfigService } from '@libs/config/config.mock';
import type { ReplicateWebhookPayload } from '@libs/interfaces/webhook-payload.interface';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { RawBodyRequest } from '@nestjs/common';
import type { JobsOptions, Queue } from 'bullmq';
import type { Request } from 'express';
import { beforeEach, describe, expect, it } from 'vitest';

type Row = Record<string, unknown>;

const KEY = Buffer.from('local-callback-test-key');
const SECRET = `whsec_${KEY.toString('base64')}`;
const TIMESTAMP = '1700000000';

/** A delivery signed with the endpoint secret, exactly as Replicate signs it. */
function signed(
  rawBody: string,
  { deliveryId = 'msg_abc', key = KEY, sentBytes = rawBody } = {},
): RawBodyRequest<Request> {
  const signature = createHmac('sha256', key)
    .update(`${deliveryId}.${TIMESTAMP}.${rawBody}`)
    .digest('base64');
  return {
    headers: {
      'webhook-id': deliveryId,
      'webhook-signature': `v1,${signature}`,
      'webhook-timestamp': TIMESTAMP,
    },
    rawBody: Buffer.from(sentBytes),
  } as unknown as RawBodyRequest<Request>;
}
const signedJson = (body: Row, options = {}) =>
  signed(JSON.stringify(body), options);

interface EnqueuedJobRecord {
  data: ReplicateWebhookJobData;
  name: string;
  opts: JobsOptions;
  state: 'waiting' | 'completed';
}

describe('ReplicateWebhookController', () => {
  let configuredSecret: string | undefined;
  let replicateRecords: Map<string, Row | null>;
  let seenDeliveries: Set<string>;
  let trainings: Row[];
  let verifiedAs: [unknown, string][];
  let deferred: unknown[];
  let completed: [Row, string | undefined][];
  let failed: [Row, string | undefined][];
  let trainingStatuses: unknown[][];
  let registered: Row[];
  let errors: unknown[][];
  let logs: unknown[][];
  let queuedJobs: Map<string, EnqueuedJobRecord>;
  let enqueueFailure: Error | null;
  let controller: ReplicateWebhookController;
  let processorService: ReplicateWebhookProcessorService;

  const deliver = (
    body: Row,
    request = signedJson(body),
    continuation?: string,
  ) =>
    controller.handleCallback(
      request,
      body as unknown as ReplicateWebhookPayload,
      continuation,
    );

  const drainQueue = async () => {
    for (const record of queuedJobs.values()) {
      if (record.state !== 'waiting') continue;
      // Verify the payload survives a Redis JSON round-trip.
      const deserialized = JSON.parse(
        JSON.stringify(record.data),
      ) as ReplicateWebhookJobData;
      record.state = 'completed';
      await processorService.processWebhook(
        deserialized.signedPayload as unknown as ReplicateWebhookPayload,
        deserialized.workflowContinuationId,
      );
    }
  };

  const training = () => trainings[0] as Row;

  beforeEach(() => {
    configuredSecret = SECRET;
    replicateRecords = new Map();
    seenDeliveries = new Set();
    trainings = [];
    verifiedAs = [];
    deferred = [];
    completed = [];
    failed = [];
    trainingStatuses = [];
    registered = [];
    errors = [];
    logs = [];
    queuedJobs = new Map();
    enqueueFailure = null;

    const logger = createMockLogger({
      error: (...entry: unknown[]) => {
        errors.push(entry);
      },
      log: (...entry: unknown[]) => {
        logs.push(entry);
      },
    });

    const verificationService = {
      deferUntrustedDelivery: async (payload: Row) => {
        deferred.push(payload);
      },
      isReplay: async (deliveryId: string) => {
        if (seenDeliveries.has(deliveryId)) return true;
        seenDeliveries.add(deliveryId);
        return false;
      },
      releaseReplay: async (deliveryId: string) => {
        seenDeliveries.delete(deliveryId);
      },
      resolveTrustedPayload: async (payload: Row, kind: string) => {
        verifiedAs.push([payload.id, kind]);
        return replicateRecords.has(String(payload.id))
          ? replicateRecords.get(String(payload.id))
          : payload;
      },
    } as unknown as ReplicateWebhookVerificationService;

    const fakeQueue = {
      add: async (
        name: string,
        data: ReplicateWebhookJobData,
        opts: JobsOptions = {},
      ) => {
        if (enqueueFailure) {
          throw enqueueFailure;
        }
        const id = String(opts.jobId ?? `auto-${queuedJobs.size + 1}`);
        if (id.includes(':')) {
          throw new Error('Custom Id cannot contain :');
        }
        queuedJobs.set(id, { data, name, opts, state: 'waiting' });
        return { id };
      },
      getJob: async (jobId: string) => {
        const record = queuedJobs.get(jobId);
        if (!record) return undefined;
        return {
          getState: async () => record.state,
          remove: async () => {
            queuedJobs.delete(jobId);
          },
        };
      },
    } as unknown as Queue<ReplicateWebhookJobData>;

    const webhookQueueService = new ReplicateWebhookQueueService(
      fakeQueue,
      logger,
    );

    processorService = new ReplicateWebhookProcessorService(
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
        createFromTraining: async (row: Row) => {
          registered.push({ ...row });
        },
      } as unknown as ModelRegistrationService,
      {
        handleCompleted: async (payload: Row, continuation?: string) => {
          completed.push([payload, continuation]);
        },
        handleFailed: async (payload: Row, continuation?: string) => {
          failed.push([payload, continuation]);
        },
      } as unknown as ReplicateGenerationWebhookHandler,
      verificationService,
    );

    controller = new ReplicateWebhookController(
      asConfigService({ get: () => configuredSecret }),
      logger,
      verificationService,
      webhookQueueService,
    );
  });

  it('logs which prediction called back, not what it was asked or made', async () => {
    const body = {
      id: 'pred_log',
      input: { prompt: 'private prompt' },
      output: ['https://files.test/private.png'],
      status: 'succeeded',
    };

    await deliver(body, signedJson(body));

    expect(JSON.stringify(logs)).toContain('pred_log');
    expect(JSON.stringify(logs)).not.toContain('private');
  });

  describe('signature', () => {
    it.each([
      [
        'pretty JSON',
        '{\n  "id": "pred_raw",\n  "status": "succeeded"\n}',
        { id: 'pred_raw', status: 'succeeded' },
      ],
      [
        'escaped Unicode',
        '{"id":"pred_raw","status":"succeeded","note":"\\u0061"}',
        { id: 'pred_raw', note: 'a', status: 'succeeded' },
      ],
      [
        'exponent notation',
        '{"id":"pred_raw","status":"succeeded","metric":1e+3}',
        { id: 'pred_raw', metric: 1000, status: 'succeeded' },
      ],
      [
        'a UTF-8 BOM',
        '﻿{"id":"pred_raw","status":"succeeded"}',
        { id: 'pred_raw', status: 'succeeded' },
      ],
    ])(
      'authenticates the original bytes for %s and enqueues a durable job',
      async (_case, rawBody, body) => {
        await expect(
          deliver(body, signed(rawBody, { deliveryId: 'msg_raw' })),
        ).resolves.toEqual({
          detail: 'Webhook processed',
        });

        expect(seenDeliveries.has('msg_raw')).toBe(true);
        expect(queuedJobs.size).toBe(1);
        expect(verifiedAs).toEqual([]);
      },
    );

    it.each([
      [
        'altered captured bytes',
        signed('{ "id": "pred_raw", "status": "succeeded" }', {
          sentBytes: '{ "id": "pred_raw", "status": "succeeded" } ',
        }),
      ],
      [
        'a signature made with another key',
        signedJson(
          { id: 'pred_raw', status: 'succeeded' },
          { key: Buffer.from('attacker-key') },
        ),
      ],
      [
        'no captured body bytes',
        {
          headers: { 'webhook-id': 'msg_abc' },
        } as unknown as RawBodyRequest<Request>,
      ],
    ])(
      'rejects %s with 401 before replay checks or queueing',
      async (_case, request) => {
        await expect(
          deliver({ id: 'pred_raw', status: 'succeeded' }, request),
        ).rejects.toMatchObject({ status: 401 });

        expect(seenDeliveries.size).toBe(0);
        expect(queuedJobs.size).toBe(0);
        expect(verifiedAs).toEqual([]);
      },
    );

    it.each([
      ['not configured', undefined],
      ['blank', '   '],
    ])('fails closed when the signing secret is %s', async (_case, secret) => {
      configuredSecret = secret;

      await expect(
        deliver({ id: 'pred_456', status: 'succeeded' }),
      ).rejects.toMatchObject({
        status: 401,
      });

      expect(seenDeliveries.size).toBe(0);
      expect(queuedJobs.size).toBe(0);
      expect(errors).toContainEqual([
        expect.stringContaining(
          'REPLICATE_WEBHOOK_SIGNING_SECRET is not configured',
        ),
      ]);
    });
  });

  describe('durable queueing', () => {
    it('enqueues with a deterministic colon-free jobId, bounded retries, and retention', async () => {
      const body = {
        id: 'pred:123/alpha',
        model: 'owner/model',
        status: 'succeeded',
      };

      await expect(
        deliver(body, signedJson(body), 'continuation-9'),
      ).resolves.toEqual({ detail: 'Webhook processed' });

      const expectedId = buildReplicateWebhookJobId(
        'pred:123/alpha',
        'succeeded',
      );
      expect(expectedId).toBe('replicate-webhook-pred_123_alpha-succeeded');
      expect(expectedId).not.toContain(':');

      const record = queuedJobs.get(expectedId);
      expect(record).toBeDefined();
      expect(record?.data).toEqual({
        signedPayload: body,
        workflowContinuationId: 'continuation-9',
      });
      expect(record?.opts).toMatchObject({
        attempts: 5,
        backoff: { delay: 3_000, type: 'exponential' },
        jobId: expectedId,
        removeOnComplete: { age: 86_400, count: 1000 },
        removeOnFail: { age: 604_800, count: 2000 },
      });
      // Processing must not happen inline via setImmediate before a worker runs.
      expect(completed).toEqual([]);
    });

    it('coalesces duplicate in-flight deliveries for the same prediction and status', async () => {
      const body = {
        id: 'pred_dup',
        model: 'owner/model',
        status: 'succeeded',
      };

      await deliver(body, signedJson(body, { deliveryId: 'msg_1' }));
      await deliver(body, signedJson(body, { deliveryId: 'msg_2' }));

      expect(queuedJobs.size).toBe(1);
    });

    it('propagates 503 and releases replay claim when queueing fails so the provider can retry', async () => {
      const body = {
        id: 'pred_retry',
        model: 'owner/model',
        status: 'succeeded',
      };
      enqueueFailure = new Error('Redis connection lost');

      await expect(
        deliver(body, signedJson(body, { deliveryId: 'msg_retry' })),
      ).rejects.toMatchObject({ status: 503 });

      expect(queuedJobs.size).toBe(0);
      expect(seenDeliveries.has('msg_retry')).toBe(false);

      // Provider retries with the exact same webhook-id once Redis recovers.
      enqueueFailure = null;
      await expect(
        deliver(body, signedJson(body, { deliveryId: 'msg_retry' })),
      ).resolves.toEqual({ detail: 'Webhook processed' });
      expect(queuedJobs.size).toBe(1);
    });
  });

  describe('predictions (queued -> processed)', () => {
    it('hands a trusted completed prediction to the generation handler with its continuation', async () => {
      const body = {
        id: 'pred_123',
        model: 'owner/model',
        output: ['result.png'],
        status: 'succeeded',
      };

      await expect(
        deliver(body, signedJson(body), 'continuation-1'),
      ).resolves.toEqual({
        detail: 'Webhook processed',
      });
      await drainQueue();

      expect(verifiedAs).toEqual([['pred_123', 'prediction']]);
      expect(completed).toEqual([[body, 'continuation-1']]);
    });

    it('suppresses a replayed delivery without processing it again', async () => {
      const body = {
        id: 'pred_replay',
        model: 'owner/model',
        status: 'succeeded',
      };

      await deliver(body);
      await drainQueue();
      await expect(deliver(body)).resolves.toEqual({
        detail: 'Webhook already processed',
      });
      await drainQueue();

      expect(completed).toHaveLength(1);
    });

    it('acts on Replicate’s own record, not the signed body', async () => {
      const body = {
        id: 'pred_forged',
        model: 'owner/model',
        output: ['https://evil.example.com/forged.png'],
        status: 'succeeded',
      };
      replicateRecords.set('pred_forged', {
        ...body,
        output: null,
        status: 'failed',
      });

      await deliver(body);
      await drainQueue();

      expect(completed).toEqual([]);
      expect(failed).toEqual([
        [
          expect.objectContaining({ id: 'pred_forged', status: 'failed' }),
          undefined,
        ],
      ]);
    });

    it.each(['canceled', 'aborted'])(
      'fails a %s prediction instead of leaving it processing',
      async (status) => {
        const body = { id: `pred_${status}`, model: 'owner/model', status };

        await deliver(body, signedJson(body), 'continuation-terminal');
        await drainQueue();

        expect(failed).toEqual([[body, 'continuation-terminal']]);
        expect(completed).toEqual([]);
      },
    );

    it('defers a delivery whose prediction cannot be read from Replicate', async () => {
      const body = {
        id: 'pred_untrusted',
        model: 'owner/model',
        status: 'succeeded',
      };
      replicateRecords.set('pred_untrusted', null);

      await deliver(body);
      await drainQueue();

      expect(deferred).toEqual([body]);
      expect([completed, failed]).toEqual([[], []]);
    });

    it('ignores a signed resource-kind claim when no training row exists', async () => {
      const body = {
        id: 'pred_123',
        resourceKind: 'training',
        status: 'succeeded',
      };

      await deliver(body);
      await drainQueue();

      expect(verifiedAs).toEqual([['pred_123', 'prediction']]);
    });
  });

  describe('trainings (queued -> processed)', () => {
    beforeEach(() => {
      trainings = [
        {
          config: { steps: 1000 },
          externalId: 'train_123',
          id: 'training_db',
          stage: 'TRAINING',
          userId: 'user_123',
        },
      ];
    });

    it('verifies against the training record, marks it ready and registers the model', async () => {
      const body = { id: 'train_123', status: 'succeeded' };
      replicateRecords.set('train_123', {
        ...body,
        output: { version: 'owner/trained:version' },
      });

      await deliver(body);
      await drainQueue();

      expect(verifiedAs).toEqual([['train_123', 'training']]);
      expect(training()).toMatchObject({
        config: {
          model: 'owner/trained:version',
          status: TrainingStatus.COMPLETED,
          steps: 1000,
          trainedModelVersion: 'owner/trained:version',
        },
        stage: 'READY',
      });
      expect(registered).toEqual([
        expect.objectContaining({ id: 'training_db', stage: 'READY' }),
      ]);
      expect(trainingStatuses).toEqual([
        [
          'training_db',
          IngredientStatus.GENERATED,
          'user_123',
          expect.objectContaining({ status: TrainingStatus.COMPLETED }),
        ],
      ]);
      expect(completed).toEqual([]);
    });

    it('defers untrusted training state without completion writes', async () => {
      replicateRecords.set('train_123', null);

      await deliver({ id: 'train_123', status: 'succeeded' });
      await drainQueue();

      expect(deferred).toEqual([{ id: 'train_123', status: 'succeeded' }]);
      expect(training().stage).toBe('TRAINING');
      expect(registered).toEqual([]);
    });

    it('uses the authoritative failed training status instead of signed success', async () => {
      const body = { id: 'train_123', status: 'succeeded' };
      replicateRecords.set('train_123', {
        ...body,
        error: 'remote failure',
        status: 'failed',
      });

      await deliver(body);
      await drainQueue();

      expect(training()).toMatchObject({
        config: {
          error: 'remote failure',
          status: TrainingStatus.FAILED,
          steps: 1000,
        },
        stage: 'FAILED',
      });
      expect(trainingStatuses).toEqual([
        [
          'training_db',
          IngredientStatus.FAILED,
          'user_123',
          expect.objectContaining({ error: 'remote failure' }),
        ],
      ]);
      expect(registered).toEqual([]);
      expect(failed).toEqual([]);
    });
  });
});

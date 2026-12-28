import {
  ACCOUNT,
  createCreditsWorld,
  MEMBER,
  NOW,
  ORG,
} from '@api/collections/credits/services/credits.world.testing';
import { GenerationBillingService } from '@api/collections/credits/services/generation-billing.service';
import { GenerationHoldRecoveryService } from '@api/collections/credits/services/generation-hold-recovery.service';
import { GenerationQuoteGroupService } from '@api/collections/credits/services/generation-quote-group.service';
import type { StuckHoldAlertService } from '@api/collections/credits/services/stuck-hold-alert.service';
import type { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import { CreditDeductionQueueService } from '@api/queues/credit-deduction/credit-deduction-queue.service';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import type { ApiKeyHelperService } from '@api/services/api-key/api-key-helper.service';
import type { ByokService } from '@api/services/byok/byok.service';
import type { MediaGenerationReceiptsService } from '@api/services/media-generation-receipts/media-generation-receipts.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  ActivitySource,
  CreditReservationStatus,
  IngredientStatus,
} from '@genfeedai/contracts';
import type { HttpService } from '@nestjs/axios';
import type { EventEmitter2 } from '@nestjs/event-emitter';
import type { Queue } from 'bullmq';
import { of } from 'rxjs';

const HOUR = 60 * 60 * 1000;
/** When the outputs and holds of a spec were made. */
const MADE = new Date(NOW.getTime() - HOUR);

/** What the video provider answers about one of its jobs. */
type ProviderVideo = { duration?: number; status: string };

/**
 * The credits world with the outputs that are paid from it. Billing, quote
 * groups, hold recovery and the queue service are real; the queue itself and
 * the video provider are fakes. Queued charges are recorded, not worked off.
 */
export function createGenerationBillingWorld() {
  const credits = createCreditsWorld();
  const { logger, prisma, reservations, seed, service, wallet } = credits;
  /** The queued charges and usage records, oldest first. */
  const jobs: Row[] = [];
  /** How each output ended, as the rest of the app was told. */
  const outcomes: Row[] = [];
  /** What the receipt of each output was set to. */
  const receipts: string[] = [];
  /** The provider's videos by job id; a job it does not know still runs. */
  const videos = new Map<string, ProviderVideo>();
  /** The provider jobs that were asked about, oldest first. */
  const polls: string[] = [];
  const hooks = {
    /** Runs before a job is queued; throw to make Redis fail. */
    onQueue: (_job: Row): void => {},
    /** Runs before listeners hear how an output ended. */
    onOutcome: (): void => {},
    /** Runs when operators are told about stuck holds. */
    onAlert: (_now: Date): void => {},
  };

  const queue = new CreditDeductionQueueService(
    {
      add: async (name: string, data: Row, { jobId }: { jobId: string }) => {
        hooks.onQueue(data);
        jobs.push({ ...data, jobId, name });
      },
      getJob: async (jobId: string) =>
        jobs.some((job) => job.jobId === jobId)
          ? { getState: async () => 'waiting' }
          : undefined,
    } as unknown as Queue,
    logger,
  );
  const quoteGroups = new GenerationQuoteGroupService(service, prisma, logger);
  const recovery = new GenerationHoldRecoveryService(
    prisma,
    reservations,
    {
      afterCommit: async () => undefined,
      recordInTransaction: async () => ({ commit: undefined }),
    } as unknown as ActivityRecorderService,
    {
      resolveApiKey: async () => ({ apiKey: 'key' }),
    } as unknown as ByokService,
    {} as unknown as ApiKeyHelperService,
    {
      get: (url: string) => {
        const jobId = url.split('/').at(-1) ?? '';
        polls.push(jobId);
        return of({
          data: { data: videos.get(jobId) ?? { status: 'processing' } },
        });
      },
    } as unknown as HttpService,
    logger,
    {
      invalidateForOrganization: async () => undefined,
    } as unknown as AccessBootstrapCacheService,
    queue,
    quoteGroups,
  );
  const billing = new GenerationBillingService(
    service,
    queue,
    prisma,
    logger,
    quoteGroups,
    recovery,
    {
      syncTerminal: (_organizationId: string, id: string, signal: string) => {
        receipts.push(`${id} ${signal}`);
        // A receipt that is never written must not hold a charge back.
        return new Promise<void>(() => undefined);
      },
    } as unknown as MediaGenerationReceiptsService,
    {
      emit: (_name: string, outcome: Row) => {
        hooks.onOutcome();
        outcomes.push(outcome);
      },
    } as unknown as EventEmitter2,
    {
      alertOperators: async (now: Date) => hooks.onAlert(now),
    } as unknown as StuckHoldAlertService,
  );

  return {
    ...credits,
    billing,
    hooks,
    jobs,
    outcomes,
    polls,
    queue,
    quoteGroups,
    receipts,
    /** Stores an output, with the columns of its metadata row. */
    seedOutput: (id: string, columns: Row = {}, metadata: Row = {}) => {
      seed('metadata', { id: `metadata-${id}`, ...metadata });
      return seed('ingredient', {
        createdAt: MADE,
        generationBilling: null,
        generationError: null,
        id,
        metadataId: `metadata-${id}`,
        organizationId: ORG,
        status: IngredientStatus.GENERATED,
        userId: MEMBER,
        ...columns,
      });
    },
    /** Stores the hold of one output; the wallet counts it while it is open. */
    seedOutputHold: (outputId: string, columns: Row = {}) => {
      const hold = seed('creditReservation', {
        actorUserId: MEMBER,
        amount: 4,
        billingAccountId: ACCOUNT,
        createdAt: MADE,
        description: 'Avatar video',
        expiresAt: new Date(NOW.getTime() + HOUR),
        id: `hold-${outputId}`,
        idempotencyKey: `media-generation:${outputId}`,
        metadata: { assetId: outputId },
        organizationId: ORG,
        source: ActivitySource.VIDEO_GENERATION,
        status: CreditReservationStatus.RESERVED,
        workloadId: outputId,
        workloadType: 'media-generation',
        ...columns,
      });
      if (hold.status === CreditReservationStatus.RESERVED)
        wallet.heldAmount = Number(wallet.heldAmount) + Number(hold.amount);
      return hold;
    },
    videos,
  };
}

export type GenerationBillingWorld = ReturnType<
  typeof createGenerationBillingWorld
>;

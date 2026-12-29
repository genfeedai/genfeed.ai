import { buildImageGenerationJobId } from '@api/collections/images/services/image-generation-job.util';
import { IngredientCategory } from '@genfeedai/contracts';
import type { ImageGenerationJobData } from '@genfeedai/contracts/queue';
import type {
  MediaGenerationDispatch,
  WorkflowNodeContinuation,
} from '@genfeedai/prisma';
import type { PrismaService } from '@libs/prisma/prisma.service';
import type { Queue } from 'bullmq';

/** What the alert needs to tell a lost webhook from a stall or a crash. */
export interface TimedOutIngredientDoc {
  category?: string | null;
  generationStage?: string | null;
  id: unknown;
  metadata?: {
    externalId?: string | null;
    externalProvider?: string | null;
    model?: string | null;
  } | null;
  modelUsed?: string | null;
  organizationId?: string | null;
  origin?: string | null;
  sourceActionId?: string | null;
}

/**
 * The last dispatch step that durable state confirms:
 * - `accepted`: the provider returned its job id.
 * - `outcome-unknown`: a provider request began and has no receipt. It may be
 *   running there, so it must not be sent again.
 * - `failed`: the request was recorded as failed and no job was accepted.
 * - `queued`: the output was admitted and no provider request began.
 * - `picked-up`: as `queued`, and a worker took the job, so it stalled in the
 *   worker and not in the queue.
 * - `claimed`: the request was claimed but stopped before this output was
 *   admitted.
 * - `unrecorded`: no durable state says how far it got.
 */
type IngredientDispatchState =
  | 'accepted'
  | 'claimed'
  | 'failed'
  | 'outcome-unknown'
  | 'picked-up'
  | 'queued'
  | 'unrecorded';

export interface IngredientDispatch {
  provider?: string;
  state: IngredientDispatchState;
}

type IngredientDispatchPrisma = Pick<
  PrismaService,
  'mediaGenerationDispatch' | 'workflowNodeContinuation'
>;

type ImageJobs = Pick<Queue<ImageGenerationJobData>, 'getJob'>;

type DispatchClaim = Pick<
  MediaGenerationDispatch,
  'category' | 'ingredientId' | 'ingredientIds' | 'state' | 'submission'
>;
type Continuation = Pick<
  WorkflowNodeContinuation,
  'externalId' | 'provider' | 'status'
>;

/** The row is written before the provider request, so it proves only intent. */
function fromContinuation(continuation: Continuation): IngredientDispatch {
  const { externalId, provider, status } = continuation;
  if (externalId) return { provider, state: 'accepted' };
  return {
    provider,
    state:
      status === 'FAILED' || status === 'PROVIDER_FAILED'
        ? 'failed'
        : 'outcome-unknown',
  };
}

function fromClaim(
  claim: DispatchClaim,
  ingredientId: string,
): IngredientDispatch {
  if (claim.state === 'failed') return { state: 'failed' };
  if (claim.submission === 'started') return { state: 'outcome-unknown' };
  if (claim.submission !== 'pending') return { state: 'unrecorded' };
  // The claim starts with its own output's id; admission appends it again.
  const mentions = claim.ingredientIds.filter((id) => id === ingredientId);
  const isAdmitted =
    mentions.length > (claim.ingredientId === ingredientId ? 1 : 0);
  return { state: isAdmitted ? 'queued' : 'claimed' };
}

/** Only image requests wait in a queue between admission and the provider. */
async function readPickedUpImages(
  jobs: ImageJobs,
  claims: readonly DispatchClaim[],
): Promise<Set<string>> {
  const waiting = claims.filter(
    (claim) =>
      claim.category === IngredientCategory.IMAGE &&
      claim.submission === 'pending',
  );
  const pickedUp = await Promise.all(
    waiting.map(async ({ ingredientId }) => {
      const job = await jobs.getJob(buildImageGenerationJobId(ingredientId));
      return job?.processedOn ? [ingredientId] : [];
    }),
  );
  return new Set(pickedUp.flat());
}

/** Reads how far each timed-out output got. Never changes or resends one. */
export async function readIngredientDispatches(
  prisma: IngredientDispatchPrisma,
  imageJobs: ImageJobs,
  docs: readonly TimedOutIngredientDoc[],
): Promise<Map<string, IngredientDispatch>> {
  const organizationIds = [
    ...new Set(docs.flatMap((doc) => doc.organizationId ?? [])),
  ];
  const sourceActionIds = [
    ...new Set(docs.flatMap((doc) => doc.sourceActionId ?? [])),
  ];
  const [continuations, claims] = await Promise.all([
    prisma.workflowNodeContinuation.findMany({
      select: {
        externalId: true,
        ingredientId: true,
        organizationId: true,
        provider: true,
        status: true,
      },
      where: {
        ingredientId: { in: docs.map((doc) => String(doc.id)) },
        organizationId: { in: organizationIds },
      },
    }),
    prisma.mediaGenerationDispatch.findMany({
      select: {
        category: true,
        ingredientId: true,
        ingredientIds: true,
        organizationId: true,
        sourceActionId: true,
        state: true,
        submission: true,
      },
      where: {
        organizationId: { in: organizationIds },
        sourceActionId: { in: sourceActionIds },
      },
    }),
  ]);

  const pickedUp = await readPickedUpImages(imageJobs, claims);

  return new Map(
    docs.map((doc): [string, IngredientDispatch] => {
      const id = String(doc.id);
      const continuation = continuations.find(
        (row) =>
          row.ingredientId === id && row.organizationId === doc.organizationId,
      );
      if (continuation) return [id, fromContinuation(continuation)];
      if (doc.metadata?.externalId) return [id, { state: 'accepted' }];
      const claim = claims.find(
        (row) =>
          row.organizationId === doc.organizationId &&
          row.sourceActionId === doc.sourceActionId &&
          row.category === doc.category &&
          row.ingredientIds.includes(id),
      );
      if (!claim) return [id, { state: 'unrecorded' }];
      const dispatch = fromClaim(claim, id);
      return [
        id,
        dispatch.state === 'queued' && pickedUp.has(claim.ingredientId)
          ? { state: 'picked-up' }
          : dispatch,
      ];
    }),
  );
}

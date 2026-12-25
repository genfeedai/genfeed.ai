import type {
  MediaGenerationDispatch,
  WorkflowNodeContinuation,
} from '@genfeedai/prisma';
import type { PrismaService } from '@libs/prisma/prisma.service';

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
 * - `claimed`: the request was claimed but stopped before this output was
 *   admitted.
 * - `unrecorded`: no durable state says how far it got.
 */
type IngredientDispatchState =
  | 'accepted'
  | 'claimed'
  | 'failed'
  | 'outcome-unknown'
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

type DispatchClaim = Pick<
  MediaGenerationDispatch,
  'ingredientId' | 'ingredientIds' | 'state' | 'submission'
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

/** Reads how far each timed-out output got. Never changes or resends one. */
export async function readIngredientDispatches(
  prisma: IngredientDispatchPrisma,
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
      return [id, claim ? fromClaim(claim, id) : { state: 'unrecorded' }];
    }),
  );
}

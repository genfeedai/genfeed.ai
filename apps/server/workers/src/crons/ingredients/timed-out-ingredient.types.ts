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
export type IngredientDispatchState =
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

export type IngredientDispatchPrisma = Pick<
  PrismaService,
  'mediaGenerationDispatch' | 'workflowNodeContinuation'
>;

import type { AgentReplySettlement } from '@api/collections/credits/services/credit-agent-round.util';
import type { CreditReservationAdmission } from '@api/collections/credits/services/credit-reservation.service';
import { AGENT_LLM_ROUND_WORKLOAD_TYPE } from '@api/collections/credits/services/credit-transaction-options';
import type { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import {
  hasReliableReportedCost,
  resolveBillableCompletionTokens,
} from '@api/helpers/utils/text-pricing/text-pricing.util';
import type { AgentRoundPricer } from '@api/services/agent-orchestrator/agent-chat-model-registry.service';
import { lockActiveAgentRun } from '@api/services/agent-orchestrator/utils/agent-model-request.util';
import { normalizeResponseModel } from '@api/services/agent-orchestrator/utils/agent-response-model.util';
import { toBillablePromptTokens } from '@api/services/integrations/llm/prompt-cache.util';
import type { OpenRouterChatCompletionResponse } from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { usesMeteredCredits } from '@genfeedai/config';
import { ActivitySource } from '@genfeedai/contracts';
import { getAgentChatModel } from '@genfeedai/contracts/constants';
import type { ISettleCreditReservationInput } from '@genfeedai/contracts/interfaces/billing';

type ReservationCreditsClient = Pick<
  CreditsUtilsService,
  | 'deductCreditsFromOrganization'
  | 'releaseReservation'
  | 'reserveCredits'
  | 'settleReservation'
>;

const AGENT_LLM_ROUND_OVERFLOW_REFERENCE_TYPE = 'agent_llm_round_overflow';

/** Where a settled round's provider USD came from. */
type AgentRoundCostSource = 'byok' | 'provider_reported' | 'token_price';

export interface PendingAgentReply extends Omit<AgentReplySettlement, 'write'> {
  input: ISettleCreditReservationInput & { reservationId: string };
  settleIntermediate: () => Promise<void>;
}

export interface AgentLlmRoundResult {
  pendingReply?: PendingAgentReply;
  /** Exact fractional credits billed for the round. */
  credits: number;
  /** Raw provider charge in USD (0 for BYOK or waived rounds). */
  providerCostUsd: number;
  response: OpenRouterChatCompletionResponse;
}

/**
 * Reserve → run → settle for one agent LLM round.
 *
 * The hold is the round's maximum estimate. After the round, the bill is the
 * *actual* provider cost × margin, as fractional credits, for every model:
 * the provider-reported `usage.cost` when present (OpenRouter), otherwise the
 * answering model's $/1M token list price × reported usage (native
 * Anthropic/OpenAI). A BYOK round bills zero. A round that outgrew its hold
 * settles the hold in full and deducts the remainder with a matching
 * overdraft allowance. For a final answer both debits commit with the reply.
 */
export async function runReservedAgentLlmRound(params: {
  actorUserId: string;
  /** Brand the round is attributed to; omit for brandless runs. */
  brandId?: string | null;
  credits: ReservationCreditsClient;
  executionId?: string;
  idempotencyKey: string;
  maximumCredits: number;
  organizationId: string;
  pricer: AgentRoundPricer;
  requestedModel: string;
  run: () => Promise<OpenRouterChatCompletionResponse>;
  waived: boolean;
}): Promise<AgentLlmRoundResult> {
  const maximumCredits = params.waived ? 0 : Math.max(0, params.maximumCredits);
  if (maximumCredits === 0) {
    return { credits: 0, providerCostUsd: 0, response: await params.run() };
  }

  const { executionId, organizationId } = params;
  const admission: CreditReservationAdmission | undefined = executionId
    ? (tx) => lockActiveAgentRun(tx, organizationId, executionId)
    : undefined;
  const reservation = await params.credits.reserveCredits(
    {
      actorUserId: params.actorUserId,
      amount: maximumCredits,
      ...(params.brandId ? { brandId: params.brandId } : {}),
      idempotencyKey: params.idempotencyKey,
      organizationId: params.organizationId,
      workloadId: executionId ?? params.idempotencyKey,
      workloadType: AGENT_LLM_ROUND_WORKLOAD_TYPE,
    },
    admission,
  );

  let response: OpenRouterChatCompletionResponse;
  try {
    response = await params.run();
  } catch (error: unknown) {
    await params.credits
      .releaseReservation({
        organizationId: params.organizationId,
        reservationId: reservation.id,
      })
      .catch(() => undefined);
    throw error;
  }

  const usage = response.usage;
  const promptTokens = usage?.prompt_tokens ?? 0;
  const cacheReadTokens = usage?.prompt_tokens_details?.cached_tokens;
  const cacheWriteTokens = usage?.prompt_tokens_details?.cache_write_tokens;
  const completionTokens = resolveBillableCompletionTokens(usage);
  const answeringModel = normalizeResponseModel(
    params.requestedModel,
    response.model,
  );
  const isFreeAnsweringModel =
    answeringModel.endsWith(':free') ||
    Boolean(getAgentChatModel(answeringModel)?.isFree);
  const costSource: AgentRoundCostSource =
    usage?.is_byok === true
      ? 'byok'
      : hasReliableReportedCost(usage, isFreeAnsweringModel)
        ? 'provider_reported'
        : 'token_price';
  const providerCostUsd =
    costSource === 'byok'
      ? 0
      : costSource === 'provider_reported'
        ? Math.max(0, usage.cost ?? 0)
        : await params.pricer.calculateRoundProviderCostUsd({
            completionTokens,
            organizationId: params.organizationId,
            // Cached tokens are priced apart from the rest of the prompt.
            promptTokens: toBillablePromptTokens({
              cacheReadTokens,
              cacheWriteTokens,
              model: answeringModel,
              promptTokens,
            }),
            requestedModel: params.requestedModel,
            responseModel: answeringModel,
          });
  const credits =
    costSource === 'byok' ? 0 : params.pricer.toRoundCredits(providerCostUsd);
  const heldCredits = reservation.amount ?? maximumCredits;
  const settledCredits = Math.min(credits, heldCredits);
  const overflowCredits = Number((credits - settledCredits).toFixed(6));
  const description = `Agent LLM round (${response.model ?? params.requestedModel})`;
  // Never prompt or completion text — model, tokens, and cost only.
  const metadata = {
    ...(cacheReadTokens === undefined ? {} : { cachedTokens: cacheReadTokens }),
    ...(cacheWriteTokens === undefined ? {} : { cacheWriteTokens }),
    completionTokens,
    costSource,
    exactCredits: credits,
    model: answeringModel,
    promptTokens,
    providerCostUsd,
    requestedModel: params.requestedModel,
    workloadType: AGENT_LLM_ROUND_WORKLOAD_TYPE,
  };

  const input = {
    actualAmount: settledCredits,
    actorUserId: params.actorUserId,
    description,
    metadata,
    organizationId,
    reservationId: reservation.id,
    source: ActivitySource.AGENT_CHAT,
  };
  const overflow =
    overflowCredits > 0
      ? {
          organizationId,
          userId: params.actorUserId,
          creditsToDeduct: overflowCredits,
          description: `${description} — beyond hold`,
          source: ActivitySource.AGENT_CHAT,
          url: 'Agent LLM round',
          options: {
            ...(params.brandId ? { brandId: params.brandId } : {}),
            idempotencyKey: `${params.idempotencyKey}:overflow`,
            maxOverdraftCredits: overflowCredits,
            metadata: { ...metadata, isOverflow: true },
            referenceId: reservation.id,
            referenceType: AGENT_LLM_ROUND_OVERFLOW_REFERENCE_TYPE,
          },
        }
      : undefined;
  const settleIntermediate = async () => {
    await params.credits.settleReservation(input, admission);
    if (overflow) {
      await params.credits.deductCreditsFromOrganization(
        organizationId,
        params.actorUserId,
        overflow.creditsToDeduct,
        overflow.description,
        overflow.source,
        overflow.options,
      );
    }
  };

  // A tool call completes a round immediately. A final answer is only
  // complete once saved. Stop can release its hold until that transaction.
  const choice = response.choices[0];
  if (
    admission &&
    usesMeteredCredits() &&
    choice &&
    !choice.message.tool_calls?.length
  ) {
    return {
      credits,
      providerCostUsd,
      response,
      pendingReply: { lockRun: admission, input, overflow, settleIntermediate },
    };
  }
  await settleIntermediate();
  return { credits, providerCostUsd, response };
}

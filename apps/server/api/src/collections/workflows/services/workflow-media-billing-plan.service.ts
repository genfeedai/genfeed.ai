import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import { findReviewedReplicateOutputContract } from '@api/collections/models/utils/model-reviewed-replicate-output-contract.util';
import { prepareRoutedVideoInput } from '@api/collections/videos/services/video-generation-routed-offer.util';
import { WorkflowMediaCredentialRouteService } from '@api/collections/workflows/services/workflow-media-credential-route.service';
import type { WorkflowMediaProviderPlan } from '@api/collections/workflows/services/workflow-media-provider-plan.interface';
import { WorkflowMediaProviderPlanService } from '@api/collections/workflows/services/workflow-media-provider-plan.service';
import { pendingGuideEvidence } from '@api/collections/workflows/utils/workflow-pending-guide.util';
import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import type { ModelCreditQuoteInput } from '@api/helpers/utils/credits/model-credit-quote.util';
import { normalizeModelProviderQuoteRequest } from '@api/helpers/utils/credits/model-provider-quote-request.util';
import { quoteSnapshotHash } from '@api/helpers/utils/credits/quote-snapshot.util';
import {
  workflowExecutionGenerationBillingSchema,
  workflowGenerationNodeAllocationSchema,
} from '@api/helpers/utils/credits/workflow-generation-billing.schema';
import {
  assertWorkflowFundingIdentity,
  workflowGenerationOperationId,
} from '@api/helpers/utils/credits/workflow-generation-evidence.util';
import {
  assertWorkflowMediaPricingUnits,
  projectWorkflowMediaProviderInput,
} from '@api/helpers/utils/credits/workflow-media-dispatch-input.util';
import type { ResolvedByokCredential } from '@api/services/byok/byok-credential-identity.interface';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ByokProvider } from '@genfeedai/contracts';
import type {
  ModelBillableQuoteSnapshot,
  ProviderQuoteDimensions,
} from '@genfeedai/contracts/interfaces';
import type {
  WorkflowExecutionGenerationBilling,
  WorkflowGenerationDispatch,
  WorkflowGenerationNodeAllocation,
  WorkflowMediaPreparationContract,
  WorkflowReviewedOutputContract,
} from '@genfeedai/contracts/interfaces/billing';
import type {
  ExecutableNode,
  ExecutionContext,
} from '@genfeedai/workflows/engine';
import { unwrapExecutableActionNode } from '@genfeedai/workflows/engine';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export interface WorkflowMediaAllocationInput {
  node: ExecutableNode;
  inputs: ReadonlyMap<string, unknown>;
  context: ExecutionContext;
  executionId: string;
  /** An earlier step of this run still has to make the motion control image. */
  isImagePending?: boolean;
  /** Seconds of the guide video an earlier step of this run still has to draw. */
  pendingGuideSeconds?: number;
}
/** Funding and graph context must come from the authoritative tenant-scoped execution row. */
export interface WorkflowMediaDispatchInput
  extends WorkflowMediaAllocationInput {
  funding: WorkflowExecutionGenerationBilling;
  operationId: string;
  context: ExecutionContext & { executionId: string };
}
export interface PreparedWorkflowMediaAllocation {
  allocation: WorkflowGenerationNodeAllocation;
  prepared: WorkflowMediaProviderPlan;
}
export interface ValidatedWorkflowMediaDispatch {
  executionId: string;
  operationId: string;
  manifestHash: string;
  prepared: WorkflowMediaProviderPlan;
  credential?: ResolvedByokCredential;
  dispatchFingerprint: string;
  /** Frozen platform price, with the supplier route it was made for. */
  quote?: ModelBillableQuoteSnapshot;
}
function unavailable(detail: string): never {
  throw new BusinessLogicException(detail);
}
/** Measured reference quantities a quote may add to what the provider input shows. */
function referenceQuoteEvidence(
  prepared: WorkflowMediaProviderPlan,
): ProviderQuoteDimensions {
  if (prepared.actionId === 'motionControl')
    return prepared.referenceQuoteEvidence;
  return prepared.provider === 'fal'
    ? (prepared.referenceQuoteEvidence ?? {})
    : {};
}
/**
 * A few image models have a prompt builder of their own instead of a brief
 * compiler. Their input is bound to the reviewed provider contract. A model
 * nobody registered is exempted for another reason and stays refused.
 */
function hasOwnPromptBuilder(prepared: WorkflowMediaProviderPlan): boolean {
  const brief = prepared.generationBriefEvidence;
  return (
    prepared.actionId === 'imageGen' &&
    brief.status === 'exempted' &&
    brief.reason === 'legacy_prompt_builder'
  );
}
function preparationContract(
  prepared: WorkflowMediaProviderPlan,
  output: WorkflowReviewedOutputContract,
): WorkflowMediaPreparationContract {
  const brief = prepared.generationBriefEvidence;
  if (
    brief.modelKey !== prepared.model ||
    (brief.status !== 'compiled' &&
      !hasOwnPromptBuilder(prepared) &&
      !(prepared.provider === 'fal' && brief.status === 'exempted')) ||
    (prepared.provider === 'fal' &&
      quoteSnapshotHash(output) !==
        quoteSnapshotHash(prepared.reviewedOutput)) ||
    output.modelKey !== prepared.model ||
    output.provider !== prepared.provider ||
    quoteSnapshotHash(output.target) !== quoteSnapshotHash(prepared.target)
  )
    unavailable(
      'Workflow preparation model or reviewed output identity is unresolved',
    );
  return {
    version: 1,
    preparationVersion: prepared.preparationVersion,
    actionId: prepared.actionId,
    brief:
      brief.status === 'compiled'
        ? {
            briefVersion: brief.briefVersion,
            compilerId: brief.compilerId,
            compilerVersion: brief.compilerVersion,
            profileId: brief.profileId,
            profileVersion: brief.profileVersion,
            modelKey: brief.modelKey,
            mediaKind: brief.mediaKind,
          }
        : prepared.provider === 'fal'
          ? prepared.schemaPreparation
          : {
              kind: 'provider-prompt-builder',
              modelKey: prepared.model,
              mediaKind: 'image',
              schemaVersion: output.version,
              adapterVersion: 1,
            },
    reviewedOutput: output,
  };
}

/** Server-owned single-operation compiler. It cannot create holds, outputs, continuations or provider jobs. */
@Traced()
@Injectable()
export class WorkflowMediaBillingPlanService {
  constructor(
    private readonly preparation: WorkflowMediaProviderPlanService,
    private readonly credentials: WorkflowMediaCredentialRouteService,
    private readonly prisma: PrismaService,
    private readonly quotes: ModelCreditQuoteService,
  ) {}

  async prepareAllocation(
    args: WorkflowMediaAllocationInput,
  ): Promise<PreparedWorkflowMediaAllocation> {
    const prepared = await this.preparation.prepareNode(
      args.node,
      args.inputs,
      args.context,
      {
        isImagePending: args.isImagePending,
        pendingGuideSeconds: args.pendingGuideSeconds,
      },
    );
    if (
      prepared.generationBriefEvidence.modelKey !== prepared.model ||
      (prepared.generationBriefEvidence.status !== 'compiled' &&
        !hasOwnPromptBuilder(prepared) &&
        !(
          prepared.provider === 'fal' &&
          prepared.generationBriefEvidence.status === 'exempted'
        ))
    )
      unavailable('Workflow generation brief contract is unresolved');
    const projection = projectWorkflowMediaProviderInput(prepared.input);
    const output =
      prepared.provider === 'fal'
        ? { status: 'reviewed' as const, contract: prepared.reviewedOutput }
        : await findReviewedReplicateOutputContract(
            this.prisma,
            prepared.model,
            prepared.input,
            args.context.organizationId,
          );
    if (output.status === 'unresolved')
      unavailable(
        `Workflow provider output contract is unresolved: ${output.reason}`,
      );
    const contract = preparationContract(prepared, output.contract);
    const route = await this.credentials.prepareRoute(
      args.context.organizationId,
      prepared.provider === 'fal' ? ByokProvider.FAL : ByokProvider.REPLICATE,
    );
    // A customer key is pinned to the exact provider input, which does not exist
    // yet. Refuse now, not after the earlier step has been paid for.
    if (args.isImagePending && route.kind !== 'platform')
      unavailable(
        'Motion control cannot use an image made earlier in the same run with your own Replicate key. Choose a finished image from the Library, or run it on credits',
      );
    if (args.pendingGuideSeconds !== undefined && route.kind !== 'platform')
      unavailable(
        'This video step cannot use a guide drawn earlier in the same run with your own provider key. Choose a finished guide from the Library, or run it on credits',
      );
    const quote =
      route.kind === 'platform'
        ? await this.quotes.quoteSnapshotByKey(
            prepared.model,
            {
              ...projection.dimensions,
              ...referenceQuoteEvidence(prepared),
              requests: 1,
              outputs: 1,
              provider: prepared.provider,
              providerInput: prepared.input,
              organizationId: args.context.organizationId,
            },
            prepared.provider === 'fal'
              ? prepared.nativeOutputQuoteEvidence
              : undefined,
          )
        : undefined;
    if (quote)
      assertWorkflowMediaPricingUnits(quote.pricingProfile, quote.quantities);
    const dispatch: WorkflowGenerationDispatch = {
      contractVersion: `workflow-media-v1:${quoteSnapshotHash(contract)}`,
      preparationContract: contract,
      projectionPolicy:
        route.kind === 'platform'
          ? { kind: 'frozen-pricing-profile', version: 1 }
          : {
              kind: 'exact-provider-input',
              version: 1,
              inputKeys: projection.inputKeys,
              inputFingerprint: projection.inputFingerprint,
            },
      provider: prepared.provider,
      modelKey: prepared.model,
      target: JSON.stringify(prepared.target),
      credentialRoute: route,
      quantities: quote
        ? { ...quote.quantities, requests: 1, outputs: 1 }
        : { ...projection.dimensions, requests: 1, outputs: 1 },
      billableFingerprint: '',
    };
    dispatch.billableFingerprint = quoteSnapshotHash({
      ...dispatch,
      billableFingerprint: undefined,
    });
    const allocation = workflowGenerationNodeAllocationSchema.parse({
      nodeId: args.node.id,
      actionId: prepared.actionId,
      operationId: workflowGenerationOperationId(
        args.executionId,
        args.node.id,
        prepared.actionId,
      ),
      owner: 'workflow-execution',
      billingMode: route.kind === 'platform' ? 'credits' : 'byok',
      dispatch,
      ...(quote ? { quote } : {}),
    });
    return { allocation, prepared };
  }

  async validateDispatch(
    args: WorkflowMediaDispatchInput,
  ): Promise<ValidatedWorkflowMediaDispatch> {
    const funding = workflowExecutionGenerationBillingSchema.parse(
      args.funding,
    );
    assertWorkflowFundingIdentity(funding);
    const manifest = funding.manifest;
    if (
      manifest.executionId !== args.executionId ||
      manifest.executionId !== args.context.executionId ||
      manifest.organizationId !== args.context.organizationId ||
      manifest.actorUserId !== args.context.userId ||
      manifest.workflowVersionId !== args.context.workflowVersionId ||
      !manifest.selectedNodeIds.includes(args.node.id)
    )
      unavailable('Workflow dispatch differs from its frozen execution owner');
    const frozen = manifest.allocations.find(
      (allocation) => allocation.operationId === args.operationId,
    );
    if (
      !frozen ||
      frozen.nodeId !== args.node.id ||
      frozen.operationId !==
        workflowGenerationOperationId(
          manifest.executionId,
          args.node.id,
          frozen.actionId,
        ) ||
      // The engine hands its executors the node already unwrapped.
      unwrapExecutableActionNode(args.node).type !== frozen.actionId
    )
      unavailable('Workflow operation differs from its frozen execution');
    const prepared = await this.preparation.prepareNode(
      args.node,
      args.inputs,
      args.context,
    );
    if (
      prepared.output.organizationId !== manifest.organizationId ||
      prepared.output.userId !== manifest.actorUserId
    )
      unavailable('Workflow prepared output differs from its frozen owner');
    const contract = preparationContract(
      prepared,
      frozen.dispatch.preparationContract.reviewedOutput,
    );
    if (
      quoteSnapshotHash(contract) !==
      quoteSnapshotHash(frozen.dispatch.preparationContract)
    )
      unavailable('Workflow generation compiler or output contract changed');
    const adapter = contract.reviewedOutput.output;
    if (
      'countInput' in adapter &&
      adapter.countInput &&
      (!Object.hasOwn(prepared.input, adapter.countInput) ||
        prepared.input[adapter.countInput] !== 1)
    )
      unavailable(
        'Workflow final output count differs from its reviewed contract',
      );
    const projection = projectWorkflowMediaProviderInput(prepared.input);
    let quantities: WorkflowGenerationDispatch['quantities'];
    if (frozen.dispatch.projectionPolicy.kind === 'frozen-pricing-profile') {
      if (!frozen.quote) unavailable('Workflow frozen pricing is missing');
      const {
        modelKey: _modelKey,
        provider: _provider,
        ...actual
      } = normalizeModelProviderQuoteRequest(
        frozen.quote.pricingProfile,
        prepared.model,
        await this.quotedRequest(prepared, frozen.quote, {
          ...projection.dimensions,
          ...referenceQuoteEvidence(prepared),
          requests: 1,
          outputs: 1,
          provider: prepared.provider,
          providerInput: prepared.input,
        }),
        prepared.provider === 'fal'
          ? prepared.nativeOutputQuoteEvidence
          : undefined,
      );
      quantities = { ...actual, requests: 1, outputs: 1 };
      // Funded before its guide was drawn: the hold names the run, the node and
      // the length instead of the file. Any other length keeps its own hash and
      // is refused below.
      if (actual.referenceEvidenceHash && actual.inputDuration) {
        const pending = pendingGuideEvidence({
          endpoint: contract.reviewedOutput.endpoint,
          executionId: args.executionId,
          nodeId: args.node.id,
          organizationId: args.context.organizationId,
          seconds: actual.inputDuration,
        });
        if (
          frozen.dispatch.quantities.referenceEvidenceHash ===
          pending.referenceEvidenceHash
        )
          quantities.referenceEvidenceHash = pending.referenceEvidenceHash;
      }
      assertWorkflowMediaPricingUnits(frozen.quote.pricingProfile, quantities);
    } else {
      const policy = frozen.dispatch.projectionPolicy;
      if (
        quoteSnapshotHash(projection.inputKeys) !==
          quoteSnapshotHash(policy.inputKeys) ||
        projection.inputFingerprint !== policy.inputFingerprint
      )
        unavailable('Workflow BYOK final provider input changed');
      quantities = { ...projection.dimensions, requests: 1, outputs: 1 };
    }
    if (
      quoteSnapshotHash(quantities) !==
      quoteSnapshotHash(frozen.dispatch.quantities)
    )
      unavailable('Workflow final billable quantities changed');
    const credential = await this.credentials.resolvePinnedCredential(
      args.context.organizationId,
      prepared.provider === 'fal' ? ByokProvider.FAL : ByokProvider.REPLICATE,
      frozen.dispatch.credentialRoute,
    );
    return {
      executionId: manifest.executionId,
      operationId: frozen.operationId,
      manifestHash: funding.manifestHash,
      prepared,
      credential,
      dispatchFingerprint: frozen.dispatch.billableFingerprint,
      ...(frozen.quote ? { quote: frozen.quote } : {}),
    };
  }

  /** The request as the quoted offer receives it, the way its quote was made. */
  private async quotedRequest(
    prepared: WorkflowMediaProviderPlan,
    quote: ModelBillableQuoteSnapshot,
    request: ModelCreditQuoteInput & { providerInput: Record<string, unknown> },
  ): Promise<ModelCreditQuoteInput> {
    const routed = quote.routedDispatch;
    if (
      prepared.actionId !== 'videoGen' ||
      !routed ||
      routed.executionModelKey === prepared.model
    )
      return request;
    const { input } = await prepareRoutedVideoInput({
      model: prepared.model,
      organizationId: prepared.output.organizationId,
      prisma: this.prisma,
      quoteRateVersion: quote.rateVersion,
      request,
      target: routed,
    });
    return { ...request, provider: routed.provider, providerInput: input };
  }
}

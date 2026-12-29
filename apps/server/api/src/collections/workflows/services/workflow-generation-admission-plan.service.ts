import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { WorkflowGenerationBillingService } from '@api/collections/credits/services/workflow-generation-billing.service';
import { WorkflowExecutionGraphService } from '@api/collections/workflows/services/workflow-execution-graph.service';
import { WorkflowLipSyncFundingService } from '@api/collections/workflows/services/workflow-lip-sync-funding.service';
import { WorkflowMediaBillingPlanService } from '@api/collections/workflows/services/workflow-media-billing-plan.service';
import {
  fixedStepCredits,
  isFixedPriceStep,
} from '@api/collections/workflows/utils/workflow-fixed-price-step.util';
import { assertWorkflowGenerationActorAdmission } from '@api/collections/workflows/utils/workflow-generation-actor-admission.util';
import {
  captureWorkflowGenerationAdmissionSource,
  type WorkflowGenerationAdmissionCaptureInput,
} from '@api/collections/workflows/utils/workflow-generation-admission-capture.util';
import { parseWorkflowGenerationAdmissionSource } from '@api/collections/workflows/utils/workflow-generation-admission-source.util';
import {
  listLipSyncSteps,
  resolveLipSyncEstimateBasis,
} from '@api/collections/workflows/utils/workflow-lip-sync-estimate.util';
import { resolveUpcomingGuide } from '@api/collections/workflows/utils/workflow-pending-guide.util';
import type { WorkflowAdmissionAvailableSourceV1 } from '@api/collections/workflows/workflow-generation-admission.interface';
import { isWorkflowInputNodeType } from '@api/collections/workflows/workflow-node-predicates';
import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import { ValidationException } from '@api/exceptions/validation.exception';
import { quoteSnapshotHash } from '@api/helpers/utils/credits/quote-snapshot.util';
import { replicateUsageBounds } from '@api/helpers/utils/credits/replicate-usage.util';
import { readHttpExceptionDetail } from '@api/helpers/utils/error-response/http-exception-detail.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  type GenerationKind,
  GenerationKindAccessService,
} from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import type { WorkflowGenerationNodeAllocation } from '@genfeedai/contracts/interfaces/billing';
import {
  type ExecutableNode,
  getExecutableNodeOperationId,
  unwrapExecutableActionNode,
} from '@genfeedai/workflows/engine';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

function unavailable(detail: string): never {
  throw new BusinessLogicException(detail);
}

function mediaActionId(
  node: ExecutableNode,
): 'imageGen' | 'motionControl' | 'videoGen' | null {
  try {
    const actionId = getExecutableNodeOperationId(node);
    return actionId === 'imageGen' ||
      actionId === 'motionControl' ||
      actionId === 'videoGen'
      ? actionId
      : null;
  } catch {
    return null;
  }
}

/**
 * What a step always generates. Reframe and upscale are missing because their
 * kind depends on the source file; those steps check it when they run.
 */
const STEP_GENERATION_KINDS: ReadonlyMap<string, GenerationKind> = new Map([
  ['aiAvatarVideo', 'video'],
  ['imageGen', 'image'],
  ['lipSync', 'video'],
  ['localizeSpeech', 'video'],
  ['motionControl', 'video'],
  ['story.generate-song', 'music'],
  ['videoGen', 'video'],
]);

/** The kinds of media the run's pending steps will ask a provider for. */
function pendingGenerationKinds(
  source: WorkflowAdmissionAvailableSourceV1,
): GenerationKind[] {
  const kinds = new Set<GenerationKind>();
  for (const node of source.workflow.nodes) {
    const actionId = node.config?.actionId;
    const kind =
      typeof actionId === 'string' && STEP_GENERATION_KINDS.get(actionId);
    if (
      kind &&
      source.selectedNodeIds.includes(node.id) &&
      !source.initiallyCompletedNodeIds.includes(node.id)
    )
      kinds.add(kind);
  }
  return [...kinds];
}

/**
 * An image or video node's prompt can come from an upstream node (a prompt
 * constructor) that has not run when the run is admitted, so its input is
 * still empty and the generation brief would be refused for a missing
 * objective. Admission only prices and checks the contract, which does not
 * depend on the prompt text; the dispatch validates again with the real prompt.
 */
const ADMISSION_PLACEHOLDER_PROMPT = 'Workflow generation';

function withAdmissionPrompt(
  node: ExecutableNode,
  edges: ReadonlyArray<{ target: string; targetHandle?: string }>,
  inputs: ReadonlyMap<string, unknown>,
): ReadonlyMap<string, unknown> {
  const actionId = mediaActionId(node);
  if (actionId !== 'imageGen' && actionId !== 'videoGen') return inputs;
  const hasText = (value: unknown): boolean =>
    typeof value === 'string' && value.trim().length > 0;
  if (
    hasText(inputs.get('prompt')) ||
    hasText(unwrapExecutableActionNode(node).config?.prompt)
  ) {
    return inputs;
  }
  const isFedByUpstream = edges.some(
    (edge) => edge.target === node.id && edge.targetHandle === 'prompt',
  );
  if (!isFedByUpstream) return inputs;
  return new Map(inputs).set('prompt', ADMISSION_PLACEHOLDER_PROMPT);
}

/**
 * A motion control image can come from an earlier step of the same run, so it
 * does not exist yet when the run is priced. The price depends only on the
 * reference video; the dispatch checks the real image. An image that no pending
 * step will deliver is not pending, and the node is refused for missing it.
 */
function isMotionImagePending(
  node: ExecutableNode,
  source: WorkflowAdmissionAvailableSourceV1,
  inputs: ReadonlyMap<string, unknown>,
): boolean {
  if (
    mediaActionId(node) !== 'motionControl' ||
    inputs.get('image') ||
    unwrapExecutableActionNode(node).config?.image
  )
    return false;
  return source.workflow.edges.some(
    (edge) =>
      edge.target === node.id &&
      edge.targetHandle === 'image' &&
      !source.initiallyCompletedNodeIds.includes(edge.source) &&
      source.workflow.nodes.some(
        ({ id, type }) => id === edge.source && !isWorkflowInputNodeType(type),
      ),
  );
}

// Fixed-price steps charge separately at execution. Include them in the preview
// without creating a second media allocation or promising a cap before admission.
function previewRun(
  allocations: WorkflowGenerationNodeAllocation[],
  source: WorkflowAdmissionAvailableSourceV1,
  lipSyncEstimates: ReadonlyMap<string, number | null>,
) {
  const breakdown: {
    credits: number | null;
    estimatedCredits?: number;
    nodeId: string;
  }[] = allocations.map(({ billingMode, nodeId, quote }) => ({
    nodeId,
    credits: billingMode === 'byok' ? 0 : (quote?.credits ?? null),
    ...(billingMode === 'credits' && replicateUsageBounds(quote)
      ? { estimatedCredits: quote?.credits }
      : {}),
  }));
  for (const node of source.workflow.nodes) {
    const actionId = node.config?.actionId;
    if (
      typeof actionId === 'string' &&
      isFixedPriceStep(actionId) &&
      source.selectedNodeIds.includes(node.id) &&
      !source.initiallyCompletedNodeIds.includes(node.id)
    ) {
      breakdown.push({ nodeId: node.id, credits: fixedStepCredits(actionId) });
    }
  }
  // Lip-sync holds its own credits when it starts, at the real voice length.
  for (const [nodeId, credits] of lipSyncEstimates) {
    breakdown.push({
      nodeId,
      credits,
      ...(credits ? { estimatedCredits: credits } : {}),
    });
  }
  const totalCredits = breakdown.reduce(
    (total, row) => total + (row.credits ?? 0),
    0,
  );
  return {
    breakdown,
    totalCredits,
    ...(breakdown.some((row) => row.estimatedCredits !== undefined)
      ? { estimatedCredits: totalCredits }
      : {}),
  };
}

/** Compiles static Replicate image/video allocations from frozen admission source. */
@Traced()
@Injectable()
export class WorkflowGenerationAdmissionPlanService {
  private readonly graph = new WorkflowExecutionGraphService();

  constructor(
    private readonly generationKinds: GenerationKindAccessService,
    private readonly prisma: PrismaService,
    private readonly billingPlan: WorkflowMediaBillingPlanService,
    private readonly generationBilling: WorkflowGenerationBillingService,
    private readonly brandAccess: BrandAccessService,
    private readonly lipSyncFunding: WorkflowLipSyncFundingService,
  ) {}

  /** Read-only preview; preparation has the same pricing path as funding. */
  async quoteVariations(input: WorkflowGenerationAdmissionCaptureInput) {
    const quote = (request: WorkflowGenerationAdmissionCaptureInput) =>
      this.quoteAllocations('variation-quote', request, true);
    const [all, single] = await Promise.all([
      quote(input),
      quote({
        ...input,
        trigger: {
          ...input.trigger,
          data: { ...input.trigger.data, variations: 1 },
        },
      }),
    ]);
    return { ...all, oneVariationCredits: single.totalCredits };
  }

  async quoteRun(input: WorkflowGenerationAdmissionCaptureInput) {
    return this.quoteAllocations('run-quote', input, false);
  }

  private async quoteAllocations(
    quoteId: string,
    request: WorkflowGenerationAdmissionCaptureInput,
    requireVariations: boolean,
  ) {
    const source = await captureWorkflowGenerationAdmissionSource(
      this.prisma,
      request,
    );
    if (
      source?.state !== 'available' ||
      (requireVariations &&
        !source.workflow.nodes.some(
          (node) => node.variationIndex !== undefined,
        ))
    )
      unavailable(
        requireVariations
          ? 'Workflow variation quote is unavailable'
          : 'Workflow quote is unavailable',
      );
    await assertWorkflowGenerationActorAdmission(
      this.brandAccess,
      source,
      this.prisma,
    );
    return previewRun(
      await this.compileAllocations(quoteId, source),
      source,
      await this.estimateLipSync(source),
    );
  }

  private async estimateLipSync(
    source: WorkflowAdmissionAvailableSourceV1,
  ): Promise<Map<string, number | null>> {
    const gatherInputs = this.inputReader(source);
    const estimates = new Map<string, number | null>();
    for (const node of listLipSyncSteps(source)) {
      const basis = resolveLipSyncEstimateBasis(node, source, gatherInputs);
      estimates.set(
        node.id,
        basis &&
          (await this.lipSyncFunding.estimateCredits(
            basis,
            source.organizationId,
          )),
      );
    }
    return estimates;
  }

  /** What each step receives from the values that exist before the run. */
  private inputReader(source: WorkflowAdmissionAvailableSourceV1) {
    const cache = new Map(Object.entries(source.initialNodeOutputs));
    const results = new Map(
      source.initiallyCompletedNodeIds.map((nodeId) => [
        nodeId,
        { status: 'completed' as const },
      ]),
    );
    return (target: ExecutableNode) =>
      this.graph.gatherInputs(target, source.workflow.edges, cache, results);
  }

  async fundExecution(
    executionId: string,
    organizationId: string,
  ): Promise<void> {
    const execution = await this.prisma.workflowExecution.findFirst({
      select: {
        generationAdmissionSource: true,
        generationBilling: true,
      },
      where: { id: executionId, isDeleted: false, organizationId },
    });
    if (!execution) unavailable('Workflow execution is unavailable');
    if (execution.generationBilling) {
      await this.generationBilling.recoverPreparation(
        executionId,
        organizationId,
      );
      return;
    }
    if (!execution.generationAdmissionSource) return;
    const source = parseWorkflowGenerationAdmissionSource(
      execution.generationAdmissionSource,
    );
    if (source.state === 'redacted')
      unavailable('Workflow admission source is no longer available');
    await assertWorkflowGenerationActorAdmission(
      this.brandAccess,
      source,
      this.prisma,
    );
    await this.generationKinds.assertGenerationKindAllowed(
      source.organizationId,
      ...pendingGenerationKinds(source),
    );
    const allocations = await this.compileAllocations(executionId, source);
    const lipSyncCredits = [
      ...(await this.estimateLipSync(source)).values(),
    ].reduce<number>((total, credits) => total + (credits ?? 0), 0);
    await this.generationBilling.assertRunAffordable(
      source.organizationId,
      allocations,
      lipSyncCredits,
    );
    await this.generationBilling.prepareFunding({
      actorUserId: source.actorUserId,
      allocations,
      executionId,
      graphFingerprint: quoteSnapshotHash({
        edges: source.workflow.edges.filter(
          (edge) =>
            source.selectedNodeIds.includes(edge.source) &&
            source.selectedNodeIds.includes(edge.target),
        ),
        nodes: source.workflow.nodes.filter((node) =>
          source.selectedNodeIds.includes(node.id),
        ),
        selectedNodeIds: source.selectedNodeIds,
      }),
      organizationId: source.organizationId,
      selectedNodeIds: source.selectedNodeIds,
      workflowVersionId: source.workflowVersionId,
    });
  }

  private async compileAllocations(
    executionId: string,
    source: WorkflowAdmissionAvailableSourceV1,
  ): Promise<WorkflowGenerationNodeAllocation[]> {
    const selected = source.workflow.nodes.filter((node) =>
      source.selectedNodeIds.includes(node.id),
    );
    const mediaNodes = selected.filter((node) => mediaActionId(node) !== null);
    const gatherInputs = this.inputReader(source);
    const allocations: WorkflowGenerationNodeAllocation[] = [];
    for (const node of mediaNodes) {
      const { inputs, pendingGuideSeconds } = resolveUpcomingGuide(
        node,
        source,
        withAdmissionPrompt(node, source.workflow.edges, gatherInputs(node)),
        gatherInputs,
      );
      try {
        const prepared = await this.billingPlan.prepareAllocation({
          context: {
            executionId,
            organizationId: source.organizationId,
            runId: executionId,
            userId: source.actorUserId,
            workflowId: source.workflowId,
            workflowVersionId: source.workflowVersionId,
          },
          executionId,
          inputs,
          isImagePending: isMotionImagePending(node, source, inputs),
          pendingGuideSeconds,
          node,
        });
        allocations.push(prepared.allocation);
      } catch (error: unknown) {
        if (
          error instanceof BusinessLogicException ||
          error instanceof ValidationException
        ) {
          // Keep the node's own reason: without it a model that cannot be
          // admitted looks the same as any other unresolved operation.
          const reason = readHttpExceptionDetail(error);
          unavailable(
            `Workflow selected media operations are unresolved: ${node.id}${reason ? ` (${reason})` : ''}`,
          );
        }
        throw error;
      }
    }
    if (mediaNodes.length > 0 && allocations.length === 0)
      unavailable('Workflow selected media operations are unresolved');
    return allocations;
  }
}
